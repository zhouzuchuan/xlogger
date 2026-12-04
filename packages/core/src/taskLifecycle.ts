/**
 * logger.task() 的 Node 入口：用 AsyncLocalStorage 建立 span，任务状态放进 TaskManager。
 * 开始时不落盘；结束、失败、看门狗和 flush 补记由 TaskManager 写出。
 */
import { MarkFn, ModuleType, TaskCallOptions, TaskPhase } from './types'
import { runInNewSpan, getCurrentContext } from './context'
import { getDefaultTaskManager, runTrackedTask, TaskEmit, TaskManager } from './taskRegistry'

export interface EmitFn {
  (
    level: 'I' | 'W' | 'E',
    event: string,
    msg: string,
    data?: Record<string, unknown>,
    durationMs?: number,
    taskPhase?: TaskPhase,
    meta?: Parameters<TaskEmit>[6]
  ): void
}

export interface RunTaskOptions {
  owner?: number
  module?: ModuleType
  id?: TaskCallOptions['id']
  taskManager?: TaskManager
}

export async function runTask<T>(key: string, fn: (mark: MarkFn) => Promise<T> | T, emit: EmitFn, options: RunTaskOptions = {}): Promise<T> {
  const manager = options.taskManager ?? getDefaultTaskManager()
  return runInNewSpan((ctx) =>
    runTrackedTask(manager, key, fn, emit, {
      taskId: ctx.spanId,
      ctx,
      owner: options.owner,
      businessId: options.id,
      scope: options.module,
    })
  )
}

/** 当前异步上下文里的 span；不在 task() 内时为 undefined。 */
export function getActiveSpanContext() {
  return getCurrentContext()
}
