/**
 * 浏览器 logger。没有异步上下文，traceId 由参数显式传入。
 */
import { BrowserLogger, CreateLoggerOptions, LogEntry, LogLevel, LogSDKOptions, CURRENT_SCHEMA_VERSION } from './types'
import { createTraceId } from './idGen'
import { normalizeLogData } from './sanitizeArg'

export type EmitSink = (entry: LogEntry) => void

export type BrowserLoggerSdkOptions = LogSDKOptions

function isData(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

/**
 * 第 2 个参数是 string 时按 (event, msg, data?, traceId?)，空 event 不写入；
 * 否则按 (msg, data?, traceId?)。traceId 不能占 data 的位置，没有 data 时传 undefined。
 */
function parseBrowserCall(
  first: string,
  second?: string | Record<string, unknown>,
  third?: Record<string, unknown> | string,
  fourth?: string
): { event?: string; msg: string; data?: Record<string, unknown>; traceId?: string } {
  if (typeof second === 'string') {
    return {
      event: first === '' ? undefined : first,
      msg: second,
      data: isData(third) ? third : undefined,
      traceId: typeof third === 'string' ? third : typeof fourth === 'string' ? fourth : undefined,
    }
  }
  return {
    msg: first,
    data: isData(second) ? second : undefined,
    traceId: typeof third === 'string' ? third : undefined,
  }
}

export function createBrowserLogger(options: CreateLoggerOptions, emitSink: EmitSink, sdkOptions?: BrowserLoggerSdkOptions): BrowserLogger {
  const { module, scope } = options
  const formatValue = sdkOptions?.formatValue
  const sanitize = sdkOptions?.sanitize
  const onEmit = sdkOptions?.onEmit

  function emit(level: LogLevel, event: string | undefined, msg: string, data?: Record<string, unknown>, traceId?: string) {
    const normalized = normalizeLogData(data, { formatValue })
    let entry: LogEntry = {
      schemaVersion: CURRENT_SCHEMA_VERSION,
      ts: Date.now(),
      level,
      module,
      msg,
    }
    if (event) entry.event = event
    if (scope) entry.scope = scope
    if (traceId !== undefined) entry.traceId = traceId
    if (normalized !== undefined) entry.data = normalized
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
    third?: Record<string, unknown> | string,
    fourth?: string
  ) {
    const parsed = parseBrowserCall(first, second, third, fourth)
    emit(level, parsed.event, parsed.msg, parsed.data, parsed.traceId)
  }

  function info(msg: string, data?: Record<string, unknown>, traceId?: string): void
  function info(event: string, msg: string, data?: Record<string, unknown>, traceId?: string): void
  function info(first: string, second?: string | Record<string, unknown>, third?: Record<string, unknown> | string, fourth?: string): void {
    write('I', first, second, third, fourth)
  }

  function warn(msg: string, data?: Record<string, unknown>, traceId?: string): void
  function warn(event: string, msg: string, data?: Record<string, unknown>, traceId?: string): void
  function warn(first: string, second?: string | Record<string, unknown>, third?: Record<string, unknown> | string, fourth?: string): void {
    write('W', first, second, third, fourth)
  }

  function error(msg: string, data?: Record<string, unknown>, traceId?: string): void
  function error(event: string, msg: string, data?: Record<string, unknown>, traceId?: string): void
  function error(first: string, second?: string | Record<string, unknown>, third?: Record<string, unknown> | string, fourth?: string): void {
    write('E', first, second, third, fourth)
  }

  return {
    info,
    warn,
    error,
    withTrace(fn) {
      return fn(createTraceId())
    },
    withTraceId(traceId, fn) {
      return fn(traceId)
    },
  }
}
