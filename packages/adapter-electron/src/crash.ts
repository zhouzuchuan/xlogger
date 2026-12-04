/**
 * 崩溃关联和上次退出状态。
 * 渲染进程崩溃时优先用 hub 自己的 TaskManager 补记未完成任务，没有 hub 时才回落到全局表。
 */
import * as fs from 'node:fs'
import * as path from 'node:path'
import { randomUUID } from 'node:crypto'
import { Logger, flushAllActiveTasks, TaskManager } from '@xlogger/core'
import type { ElectronLoggerHub } from './hub'

export type LastExitState = 'clean' | 'restart' | 'exception-restart' | 'running'

const DEFAULT_STATE_LABELS: Record<string, string> = {
  clean: '上次退出状态：正常退出',
  restart: '上次退出状态：预期重启',
  'exception-restart': '上次退出状态：异常后主动重启',
}

export interface LastExitStateOptions {
  /** 覆盖默认中文文案。未提供的状态仍用默认文案。 */
  stateLabels?: Record<string, string>
}

function lastExitStateFilePath(baseDir: string): string {
  return path.join(baseDir, 'last-exit-state')
}

export function writeLastExitState(baseDir: string, state: LastExitState): void {
  try {
    fs.mkdirSync(baseDir, { recursive: true })
    fs.writeFileSync(lastExitStateFilePath(baseDir), state)
  } catch {
    // 标记写失败不能挡住启动或退出。
  }
}

export function logLastExitStateOnStart(logger: Logger, baseDir: string, options?: LastExitStateOptions): void {
  let state = ''
  try {
    state = fs.readFileSync(lastExitStateFilePath(baseDir), 'utf-8').trim()
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') {
      logger.error('lastExit.readFailed', '读取退出标记失败', { err: String(err) })
    }
  }

  const stateLabels = { ...DEFAULT_STATE_LABELS, ...options?.stateLabels }
  if (state && state in stateLabels) {
    logger.info('lastExit.state', stateLabels[state], { state })
  } else if (!state) {
    logger.warn('lastExit.state', '上次可能异常退出：无退出标记（可能为首次启动）', { state: 'unknown' })
  } else {
    logger.warn('lastExit.state', `上次可能异常退出：标记=${state}`, { state })
  }

  writeLastExitState(baseDir, 'running')
}

export interface RenderProcessGoneDetails {
  reason: string
  exitCode?: number
  /** 通常是 webContents.id。提供后只补记这个 owner 的未完成任务。 */
  owner?: number
}

export interface CrashHandlerOptions {
  logDirectory: string
  getLastCrashReportId?: () => string | undefined
  /** 优先使用 hub.taskManager，避免误伤别的 hub 或全局任务表。 */
  hub?: ElectronLoggerHub
  /** 没有 hub 时使用的任务表。两者都没有则回落 flushAllActiveTasks。 */
  taskManager?: TaskManager
}

export function handleRenderProcessGone(logger: Logger, details: RenderProcessGoneDetails, options: CrashHandlerOptions): void {
  if (details.owner !== undefined) {
    const reason = `进程崩溃 ${details.reason}`.trim()
    const flushOptions = { owner: details.owner, level: 'error' as const }
    const taskManager = options.hub?.taskManager ?? options.taskManager
    if (taskManager) taskManager.flushActiveTasks(reason, flushOptions)
    else flushAllActiveTasks(reason, flushOptions)
  }

  const dumpId = options.getLastCrashReportId?.() ?? randomUUID()
  logger.withTraceId(dumpId, () => {
    logger.error('crash.detected', `渲染进程崩溃 reason=${details.reason}`, {
      dumpId,
      reason: details.reason,
      exitCode: details.exitCode,
    })
  })
  writeLastExitState(options.logDirectory, 'exception-restart')
}
