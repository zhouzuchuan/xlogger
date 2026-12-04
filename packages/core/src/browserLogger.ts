/**
 * 浏览器 logger。上下文显式传递，LogEntry 字段与 Node 版一致。
 */
import { BrowserLogger, CreateLoggerOptions, LogEntry, LogLevel, LogSDKOptions, CURRENT_SCHEMA_VERSION, TaskPhase } from './types'
import { TraceContext, createContextWithTraceId } from './browserContext'
import { runBrowserTask } from './browserTaskLifecycle'
import { normalizeLogData } from './sanitizeArg'
import { getDefaultTaskManager, TaskManager } from './taskRegistry'

export type EmitSink = (entry: LogEntry) => void

export interface BrowserLoggerSdkOptions extends LogSDKOptions {
  taskManager?: TaskManager
}

/** 第 2 个参数是 string 时按 (event, msg, data?, ctx?)，空 event 不写入；否则按 (msg, data?, ctx?)。 */
function parseBrowserCall(
  first: string,
  second?: string | Record<string, unknown>,
  third?: Record<string, unknown> | TraceContext,
  fourth?: TraceContext
): { event?: string; msg: string; data?: Record<string, unknown>; ctx?: TraceContext } {
  if (typeof second === 'string') {
    return { event: first === '' ? undefined : first, msg: second, data: third as Record<string, unknown> | undefined, ctx: fourth }
  }
  return { msg: first, data: second, ctx: third as TraceContext | undefined }
}

export function createBrowserLogger(options: CreateLoggerOptions, emitSink: EmitSink, sdkOptions?: BrowserLoggerSdkOptions): BrowserLogger {
  const { module, owner, scope } = options
  const formatValue = sdkOptions?.formatValue
  const sanitize = sdkOptions?.sanitize
  const onEmit = sdkOptions?.onEmit
  const taskManager = sdkOptions?.taskManager ?? getDefaultTaskManager()

  function emit(
    level: LogLevel,
    event: string | undefined,
    msg: string,
    ctx: TraceContext | undefined,
    data?: Record<string, unknown>,
    durationMs?: number,
    taskPhase?: TaskPhase,
    ownerOverride?: number
  ) {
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
    const entryOwner = ownerOverride !== undefined ? ownerOverride : owner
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

  function write(
    level: LogLevel,
    first: string,
    second?: string | Record<string, unknown>,
    third?: Record<string, unknown> | TraceContext,
    fourth?: TraceContext
  ) {
    const parsed = parseBrowserCall(first, second, third, fourth)
    emit(level, parsed.event, parsed.msg, parsed.ctx, parsed.data)
  }

  function info(msg: string, data?: Record<string, unknown>, ctx?: TraceContext): void
  function info(event: string, msg: string, data?: Record<string, unknown>, ctx?: TraceContext): void
  function info(first: string, second?: string | Record<string, unknown>, third?: Record<string, unknown> | TraceContext, fourth?: TraceContext): void {
    write('I', first, second, third, fourth)
  }

  function warn(msg: string, data?: Record<string, unknown>, ctx?: TraceContext): void
  function warn(event: string, msg: string, data?: Record<string, unknown>, ctx?: TraceContext): void
  function warn(first: string, second?: string | Record<string, unknown>, third?: Record<string, unknown> | TraceContext, fourth?: TraceContext): void {
    write('W', first, second, third, fourth)
  }

  function error(msg: string, data?: Record<string, unknown>, ctx?: TraceContext): void
  function error(event: string, msg: string, data?: Record<string, unknown>, ctx?: TraceContext): void
  function error(first: string, second?: string | Record<string, unknown>, third?: Record<string, unknown> | TraceContext, fourth?: TraceContext): void {
    write('E', first, second, third, fourth)
  }

  return {
    info,
    warn,
    error,
    task(key, fn, parentContext) {
      return runBrowserTask(key, fn, (level, event, msg, ctx, data, durationMs, taskPhase, taskOwner) => {
        emit(level, event, msg, ctx, data, durationMs, taskPhase, taskOwner)
      }, parentContext, { owner, module, taskManager })
    },
    startTask(key, taskOptions) {
      return taskManager.startManualTask(key, {
        id: taskOptions?.id,
        owner: taskOptions?.owner ?? owner,
        tag: taskOptions?.tag,
        startedAt: taskOptions?.startedAt,
        scope: taskOptions?.scope ?? scope ?? module,
        emit: (level, event, msg, data, durationMs, taskPhase, meta) => {
          emit(level, event, msg, meta?.trace, data, durationMs, taskPhase, meta && 'owner' in meta ? meta.owner : undefined)
        },
      })
    },
    withTraceId(traceId, fn) {
      return fn(createContextWithTraceId(traceId))
    },
  }
}
