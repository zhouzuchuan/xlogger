/**
 * 浏览器任务入口。上下文由调用方显式传入，状态与 Node 版共用 TaskManager，
 * 因此 taskPhase、看门狗和 flush 补记的记录形状一致。
 */
import { MarkFn, ModuleType, TaskCallOptions, TaskPhase } from './types'
import { TraceContext, createChildContext, createRootContext } from './browserContext'
import { getDefaultTaskManager, runTrackedTask, TaskManager } from './taskRegistry'

export interface BrowserEmitFn {
  (
    level: 'I' | 'W' | 'E',
    event: string,
    msg: string,
    ctx: TraceContext,
    data?: Record<string, unknown>,
    durationMs?: number,
    taskPhase?: TaskPhase,
    owner?: number
  ): void
}

export interface BrowserRunTaskOptions {
  owner?: number
  module?: ModuleType
  id?: TaskCallOptions['id']
  taskManager?: TaskManager
}

export async function runBrowserTask<T>(
  key: string,
  fn: (mark: MarkFn, ctx: TraceContext) => Promise<T> | T,
  emit: BrowserEmitFn,
  parentContext?: TraceContext,
  options: BrowserRunTaskOptions = {}
): Promise<T> {
  const ctx = parentContext ? createChildContext(parentContext) : createRootContext()
  const manager = options.taskManager ?? getDefaultTaskManager()
  return runTrackedTask(
    manager,
    key,
    (mark) => fn(mark, ctx),
    (level, event, msg, data, durationMs, taskPhase, meta) => {
      emit(level, event, msg, meta?.trace ?? ctx, data, durationMs, taskPhase, meta && 'owner' in meta ? meta.owner : options.owner)
    },
    {
      taskId: ctx.spanId,
      ctx,
      owner: options.owner,
      businessId: options.id,
      scope: options.module,
    }
  )
}
