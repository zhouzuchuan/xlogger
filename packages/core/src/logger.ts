/**
 * Node / Electron logger。落盘由 emitSink 注入，core 不做 IO。
 */
import { CreateLoggerOptions, Logger, LogEntry, LogSDKOptions, CURRENT_SCHEMA_VERSION, LogLevel, TaskPhase } from './types'
import { getCurrentContext, runWithTraceId } from './context'
import { runTask } from './taskLifecycle'
import { normalizeLogData } from './sanitizeArg'
import { getDefaultTaskManager, TaskEmitMeta, TaskManager } from './taskRegistry'

export type EmitSink = (entry: LogEntry) => void

export interface LoggerSdkOptions extends LogSDKOptions {
  taskManager?: TaskManager
}

/** 第 2 个参数是 string 时按 (event, msg, data?)，空 event 不写入；否则按 (msg, data?)。 */
function parseTextCall(
  first: string,
  second?: string | Record<string, unknown>,
  third?: Record<string, unknown>
): { event?: string; msg: string; data?: Record<string, unknown> } {
  if (typeof second === 'string') {
    return { event: first === '' ? undefined : first, msg: second, data: third }
  }
  return { msg: first, data: second }
}

export function createLogger(options: CreateLoggerOptions, emitSink: EmitSink, sdkOptions?: LoggerSdkOptions): Logger {
  const { module, owner, scope } = options
  const formatValue = sdkOptions?.formatValue
  const sanitize = sdkOptions?.sanitize
  const onEmit = sdkOptions?.onEmit
  const taskManager = sdkOptions?.taskManager ?? getDefaultTaskManager()

  function emit(
    level: LogLevel,
    event: string | undefined,
    msg: string,
    data?: Record<string, unknown>,
    durationMs?: number,
    taskPhase?: TaskPhase,
    meta?: TaskEmitMeta
  ) {
    const ctx = meta?.trace ?? getCurrentContext()
    const normalized = normalizeLogData(data, { formatValue })
    let entry: LogEntry = {
      schemaVersion: CURRENT_SCHEMA_VERSION,
      ts: Date.now(),
      level,
      module,
      msg,
      traceId: ctx?.traceId,
      spanId: ctx?.spanId,
      parentSpanId: ctx?.parentSpanId,
    }
    if (event) entry.event = event
    if (scope) entry.scope = scope
    const entryOwner = meta && 'owner' in meta ? meta.owner : owner
    if (entryOwner !== undefined) entry.owner = entryOwner
    if (normalized !== undefined) entry.data = normalized
    if (typeof durationMs === 'number') entry.durationMs = durationMs
    if (taskPhase !== undefined) entry.taskPhase = taskPhase
    if (sanitize) entry = sanitize(entry)
    if (onEmit) {
      try {
        onEmit(entry)
      } catch {
        // 监听失败不能挡住落盘
      }
    }
    emitSink(entry)
  }

  function write(level: LogLevel, first: string, second?: string | Record<string, unknown>, third?: Record<string, unknown>) {
    const parsed = parseTextCall(first, second, third)
    emit(level, parsed.event, parsed.msg, parsed.data)
  }

  function info(msg: string, data?: Record<string, unknown>): void
  function info(event: string, msg: string, data?: Record<string, unknown>): void
  function info(first: string, second?: string | Record<string, unknown>, third?: Record<string, unknown>): void {
    write('I', first, second, third)
  }

  function warn(msg: string, data?: Record<string, unknown>): void
  function warn(event: string, msg: string, data?: Record<string, unknown>): void
  function warn(first: string, second?: string | Record<string, unknown>, third?: Record<string, unknown>): void {
    write('W', first, second, third)
  }

  function error(msg: string, data?: Record<string, unknown>): void
  function error(event: string, msg: string, data?: Record<string, unknown>): void
  function error(first: string, second?: string | Record<string, unknown>, third?: Record<string, unknown>): void {
    write('E', first, second, third)
  }

  return {
    info,
    warn,
    error,
    task(key, fn, taskOptions) {
      return runTask(key, fn, emit, {
        owner: taskOptions?.owner ?? owner,
        module,
        id: taskOptions?.id,
        taskManager,
      })
    },
    startTask(key, taskOptions) {
      return taskManager.startManualTask(key, {
        id: taskOptions?.id,
        owner: taskOptions?.owner ?? owner,
        tag: taskOptions?.tag,
        startedAt: taskOptions?.startedAt,
        scope: taskOptions?.scope ?? scope ?? module,
        emit,
      })
    },
    withTraceId(traceId, fn) {
      return runWithTraceId(traceId, fn)
    },
  }
}
