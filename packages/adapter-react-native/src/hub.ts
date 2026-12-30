/**
 * React Native 日志枢纽。缓冲和 v2 行格式来自 @xlogger/core/pure。
 * createLogBuffer 在 sink 抛错时会把批次放回队列并在静默间隔后自动重试，
 * 同时让 flush() 正常结束。这里捕获写入失败、保住批次顺序，并在调用方的 flush() 上抛出。
 * 脱敏回调抛错时只写一条不含原文的失败记录，不把异常或原始字段打到控制台。
 */
import {
  CURRENT_SCHEMA_VERSION,
  createBrowserLogger,
  createLogBuffer,
  type BrowserLogger,
  type LogEntry,
  type LogLevel,
  type LogSDKOptions,
} from '@xlogger/core/pure'
import { createLogFileStore, type MaintenanceOptions } from './files'
import type { ReactNativeGzipFile, ReactNativeLogFs } from './types'

export interface ReactNativeLoggerHubOptions {
  logDirectory: string
  fs: ReactNativeLogFs
  /** 显式 runMaintenance({ compressOld: true }) 时用来生成 .xlogz。 */
  gzipFile?: ReactNativeGzipFile
  filePrefix?: string
  /** 单个未压缩分片的 UTF-8 字节上限。默认 5 MiB。 */
  maxFileSizeBytes?: number
  /** 保留的本地日历日数量。默认 7，当天算在内。 */
  retentionDays?: number
  /** 目录内日志文件的总字节上限。默认 50 MiB。 */
  maxDirectoryBytes?: number
  format?: 'ndjson' | 'hybrid'
  /** 默认 true，写 v2 短键。 */
  shortKeys?: boolean
  formatValue?: LogSDKOptions['formatValue']
  sanitize?: LogSDKOptions['sanitize']
  onEmit?: LogSDKOptions['onEmit']
  /** 为 true 时把已经脱敏的记录打印到控制台。默认 false。 */
  console?: boolean
  minLevel?: LogLevel
  buffer?: {
    maxCount?: number
    flushIntervalMs?: number
    maxLineLength?: number
  }
}

export interface ReactNativeLoggerHub {
  /** 同一 module + scope 返回同一个 logger。traceId 由调用方显式传入。 */
  getModuleLogger(module: string, scope?: string): BrowserLogger
  /** 写出缓冲区。已知写入失败会抛出，批次仍留到下一次 flush。 */
  flush(): Promise<void>
  /** 删除过期和超量文件。compressOld 为 true 时才压缩已经关闭的分片。 */
  runMaintenance(options?: MaintenanceOptions): Promise<void>
  /** 保留期内可导出的 .xlog、.xlogz 和历史 .log。不删除文件；同一 .xlog/.xlogz 只返回一份。 */
  listLogFiles(): Promise<string[]>
}

function failedSanitized(entry: LogEntry): LogEntry {
  const safe: LogEntry = {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    ts: entry.ts,
    level: 'W',
    module: entry.module,
    msg: '日志脱敏失败',
  }
  if (entry.scope) safe.scope = entry.scope
  return safe
}

function guardSanitize(sanitize: LogSDKOptions['sanitize']): LogSDKOptions['sanitize'] {
  if (!sanitize) return undefined
  return (entry) => {
    try {
      const next = sanitize(entry)
      if (!next || next.schemaVersion !== CURRENT_SCHEMA_VERSION || typeof next.msg !== 'string' || typeof next.module !== 'string' || (next.level !== 'I' && next.level !== 'W' && next.level !== 'E')) {
        return failedSanitized(entry)
      }
      return next
    } catch {
      return failedSanitized(entry)
    }
  }
}

function guardFormatValue(formatValue: LogSDKOptions['formatValue']): LogSDKOptions['formatValue'] {
  if (!formatValue) return undefined
  return (value) => {
    try {
      return formatValue(value)
    } catch {
      return '[unreadable]'
    }
  }
}

function printConsole(entry: LogEntry): void {
  const head = entry.scope ? `[${entry.module}:${entry.scope}]` : `[${entry.module}]`
  const text = entry.event ? `${head} ${entry.event} ${entry.msg}` : `${head} ${entry.msg}`
  const extra = entry.data === undefined ? [] : [entry.data]
  if (entry.level === 'E') console.error(text, ...extra)
  else if (entry.level === 'W') console.warn(text, ...extra)
  else console.log(text, ...extra)
}

function requireFs(fsApi: ReactNativeLogFs): void {
  const required: Array<keyof ReactNativeLogFs> = ['mkdir', 'readDir', 'appendFile', 'unlink']
  for (const name of required) {
    if (typeof fsApi?.[name] !== 'function') throw new TypeError(`fs.${name} is required`)
  }
}

export function createReactNativeLoggerHub(options: ReactNativeLoggerHubOptions): ReactNativeLoggerHub {
  if (!options || typeof options.logDirectory !== 'string' || !options.logDirectory) {
    throw new TypeError('logDirectory is required')
  }
  requireFs(options.fs)
  const store = createLogFileStore(options)
  const loggers = new Map<string, BrowserLogger>()
  let pending: string[] | null = null
  let pendingError: unknown = null
  let gate: Promise<void> = Promise.resolve()

  function serialize<T>(work: () => Promise<T>): Promise<T> {
    const run = gate.then(work, work)
    gate = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }

  async function takeAndWrite(extra: string[]): Promise<void> {
    const batch = pending ? pending.concat(extra) : extra
    pending = null
    pendingError = null
    try {
      await store.writeLines(batch)
    } catch (error) {
      pending = batch
      pendingError = error
      throw error
    }
  }

  const onEmit = (entry: LogEntry) => {
    if (options.console) {
      try {
        printConsole(entry)
      } catch {
        // 控制台失败不能挡住落盘，也不再打印原始记录。
      }
    }
    if (options.onEmit) options.onEmit(entry)
  }

  const buffer = createLogBuffer({
    sink: (lines) => serialize(async () => {
      try {
        await takeAndWrite(lines)
      } catch {
        // 不向外抛。buffer 收到异常后会无限按静默间隔重试，并且 flush 仍返回成功。
      }
    }),
    format: options.format,
    shortKeys: options.shortKeys,
    minLevel: options.minLevel,
    thresholdLimit: options.buffer?.maxCount,
    thresholdDelayMs: options.buffer?.flushIntervalMs,
    thresholdStringSize: options.buffer?.maxLineLength,
  })

  const sdkOptions: LogSDKOptions = {
    formatValue: guardFormatValue(options.formatValue),
    sanitize: guardSanitize(options.sanitize),
    onEmit: options.console || options.onEmit ? onEmit : undefined,
  }

  function flushPending(): Promise<void> {
    return serialize(async () => {
      if (!pending) return
      await takeAndWrite([])
    })
  }

  return {
    getModuleLogger(module, scope) {
      const key = `${module}\0${scope ?? ''}`
      const cached = loggers.get(key)
      if (cached) return cached
      const logger = createBrowserLogger({ module, scope }, (entry) => buffer.push(entry), sdkOptions)
      loggers.set(key, logger)
      return logger
    },
    async flush() {
      await buffer.flush()
      await buffer.flush()
      await flushPending()
      if (pending) throw pendingError instanceof Error ? pendingError : new Error('日志写入失败')
    },
    runMaintenance(request) {
      return store.runMaintenance(request)
    },
    listLogFiles() {
      return store.listLogFiles(options.retentionDays)
    },
  }
}
