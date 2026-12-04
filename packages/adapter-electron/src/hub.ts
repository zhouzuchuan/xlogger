/**
 * 主进程日志枢纽。一个 hub 持有一份文件流、一份缓冲区和一份任务表。
 * flush / flushSync 只落盘，不结束任务。退出或崩溃请用 shutdownSync / flushActiveTasks。
 * 开关不写宿主配置目录，变更通过 onEnabledChange / onRealtimeChange 交给宿主自己持久化。
 */
import {
  CreateLoggerOptions,
  FlushTasksOptions,
  LineFormat,
  LogEntry,
  LogLevel,
  LogSDKOptions,
  Logger,
  TaskManager,
  createLogBuffer,
  createLogger,
  createTaskManager,
  shouldEmitLevel,
} from '@xlogger/core'
import { CleanupOptions, FileSinkOptions, cleanupAndCompressOldLogs, createFileSink } from './fileSink'
import { IpcMainLike, WorkerProcessLike, attachMainLoggerIpc, attachWorkerLogger } from './ipc'

export interface ElectronLoggerHubOptions {
  logDirectory: string
  maxFileSizeBytes?: FileSinkOptions['maxFileSizeBytes']
  /** 文件名前缀，默认空。同一目录的不同 hub 用不同前缀避免互相清理。 */
  filePrefix?: FileSinkOptions['filePrefix']
  fileExtension?: FileSinkOptions['fileExtension']
  compressedExtension?: FileSinkOptions['compressedExtension']
  /** 没有宿主记录时的实时开关初值。默认 false。 */
  realtime?: boolean
  /** 没有宿主记录时的总开关初值。默认 true。 */
  enabled?: boolean
  /** setEnabled 生效后通知宿主。宿主自己决定是否落盘；抛错不影响开关。 */
  onEnabledChange?: (enabled: boolean) => void
  /** setRealtime 生效后通知宿主。宿主自己决定是否落盘；抛错不影响开关。 */
  onRealtimeChange?: (realtime: boolean) => void
  format?: LineFormat
  shortKeys?: boolean
  formatValue?: LogSDKOptions['formatValue']
  sanitize?: LogSDKOptions['sanitize']
  onEmit?: LogSDKOptions['onEmit']
  /**
   * 为 true 时按级别打印到控制台：
   * error -> console.error，warn -> console.warn，其余 -> console.log。
   * 默认 false。被 enabled / minLevel 过滤的记录不会打印。
   */
  console?: boolean
  /** 低于该级别的记录直接丢弃。默认 I。 */
  minLevel?: LogLevel
  /**
   * 缓冲区阈值，分别对应 createLogBuffer 的条数、静默间隔和单条长度。
   * 不传则使用 core 的默认值。
   */
  buffer?: {
    maxCount?: number
    flushIntervalMs?: number
    maxLineLength?: number
  }
  /** 不传则本 hub 创建自己的 TaskManager，不会占用全局单例。 */
  taskManager?: TaskManager
}

export interface ElectronLoggerHub {
  readonly taskManager: TaskManager
  createLogger(options: CreateLoggerOptions): Logger
  /**
   * 同一 module + scope 复用同一个 logger。
   * scope 可省略，例如 getModuleLogger('UI', 'window')。
   */
  getModuleLogger(module: string, scope?: string): Logger
  /** 写入外部进程已经组装好的记录，并走本 hub 的 sanitize / onEmit。 */
  ingestExternalEntry(entry: LogEntry): void
  /** 异步落盘。不结束任何任务。 */
  flush(): Promise<void>
  /** 同步落盘。不调用 flushActiveTasks。 */
  flushSync(): void
  /** 把本 hub 未完成的任务补记进缓冲区。返回补记条数。 */
  flushActiveTasks(reason: string, options?: FlushTasksOptions): number
  /**
   * 退出或崩溃专用：先补记未完成任务，再同步落盘。
   * 缺省原因是「应用退出」。
   */
  shutdownSync(reason?: string, options?: FlushTasksOptions): void
  getRealtime(): boolean
  setRealtime(value?: boolean): boolean
  getEnabled(): boolean
  setEnabled(value?: boolean): boolean
  getMinLevel(): LogLevel
  setMinLevel(level: LogLevel): LogLevel
  /** 按本 hub 的日志目录清理过期文件。压缩默认关闭，传入 compressOld 才压非当天日志。 */
  runMaintenance(
    options?: Pick<CleanupOptions, 'retentionDays' | 'compressOld' | 'filePrefix' | 'fileExtension' | 'compressedExtension'>,
  ): Promise<void>
  /** 挂上主进程 IPC，返回解绑函数。 */
  attachIpc(ipcMain: IpcMainLike): () => void
  /** 接收子进程 process.send 转发的日志，返回解绑函数。 */
  attachWorker(worker: WorkerProcessLike): () => void
}

function printConsole(entry: LogEntry): void {
  const head = entry.scope ? `[${entry.module}:${entry.scope}]` : `[${entry.module}]`
  const text = entry.event ? `${head} ${entry.event} ${entry.msg}` : `${head} ${entry.msg}`
  const extra = entry.data === undefined ? [] : [entry.data]
  if (entry.level === 'E') console.error(text, ...extra)
  else if (entry.level === 'W') console.warn(text, ...extra)
  else console.log(text, ...extra)
}

function composeOnEmit(options: ElectronLoggerHubOptions): LogSDKOptions['onEmit'] {
  const user = options.onEmit
  if (!user && !options.console) return undefined
  return (entry) => {
    if (options.console) {
      try {
        printConsole(entry)
      } catch {
        // 控制台失败不能挡住落盘。
      }
    }
    if (user) user(entry)
  }
}

function pickMaintenanceOption<K extends 'filePrefix' | 'fileExtension' | 'compressedExtension'>(
  maintenance: Pick<CleanupOptions, K> | undefined,
  key: K,
  fallback: CleanupOptions[K],
): CleanupOptions[K] {
  if (maintenance && Object.prototype.hasOwnProperty.call(maintenance, key)) return maintenance[key]
  return fallback
}

function notifyToggle(listener: ((value: boolean) => void) | undefined, value: boolean): void {
  if (!listener) return
  try {
    listener(value)
  } catch {
    // 宿主持久化失败不能回滚已经生效的开关。
  }
}

export function createElectronLoggerHub(options: ElectronLoggerHubOptions): ElectronLoggerHub {
  const logDirectory = options.logDirectory
  const fileSink = createFileSink({
    logDirectory,
    maxFileSizeBytes: options.maxFileSizeBytes,
    filePrefix: options.filePrefix,
    fileExtension: options.fileExtension,
    compressedExtension: options.compressedExtension,
  })
  const formatValue = options.formatValue
  const sanitize = options.sanitize
  const onEmit = composeOnEmit(options)
  const taskManager = options.taskManager ?? createTaskManager()
  const moduleLoggers = new Map<string, Logger>()

  const buffer = createLogBuffer({
    sink: (lines) => fileSink.sink(lines),
    syncSink: (lines) => fileSink.sinkSync(lines),
    realtime: options.realtime ?? false,
    enabled: options.enabled ?? true,
    minLevel: options.minLevel,
    format: options.format,
    shortKeys: options.shortKeys,
    thresholdLimit: options.buffer?.maxCount,
    thresholdDelayMs: options.buffer?.flushIntervalMs,
    thresholdStringSize: options.buffer?.maxLineLength,
  })

  function publish(entry: LogEntry) {
    if (!buffer.getEnabled() || !shouldEmitLevel(entry.level, buffer.getMinLevel())) return
    if (onEmit) {
      try {
        onEmit(entry)
      } catch {
        // 监听失败不能挡住落盘。
      }
    }
    buffer.push(entry)
  }

  function publishExternal(entry: LogEntry) {
    let next = entry
    if (sanitize) {
      try {
        next = sanitize(entry)
      } catch {
        next = entry
      }
    }
    if (!next) return
    publish(next)
  }

  const loggerSdk = { formatValue, sanitize, taskManager }

  const hub: ElectronLoggerHub = {
    taskManager,
    createLogger(loggerOptions) {
      return createLogger(loggerOptions, publish, loggerSdk)
    },
    getModuleLogger(module, scope) {
      const cacheKey = `${module}\0${scope ?? ''}`
      const cached = moduleLoggers.get(cacheKey)
      if (cached) return cached
      const logger = createLogger({ module, scope }, publish, loggerSdk)
      moduleLoggers.set(cacheKey, logger)
      return logger
    },
    ingestExternalEntry(entry) {
      publishExternal(entry)
    },
    flush() {
      return buffer.flush()
    },
    flushSync() {
      buffer.flushSync()
    },
    flushActiveTasks(reason, flushOptions) {
      return taskManager.flushActiveTasks(reason, flushOptions)
    },
    shutdownSync(reason, flushOptions) {
      taskManager.flushActiveTasks(reason ?? '应用退出', flushOptions)
      buffer.flushSync()
    },
    getRealtime() {
      return buffer.getRealtime()
    },
    setRealtime(value) {
      const next = buffer.setRealtime(value)
      notifyToggle(options.onRealtimeChange, next)
      return next
    },
    getEnabled() {
      return buffer.getEnabled()
    },
    setEnabled(value) {
      const next = buffer.setEnabled(value)
      notifyToggle(options.onEnabledChange, next)
      return next
    },
    getMinLevel() {
      return buffer.getMinLevel()
    },
    setMinLevel(level) {
      return buffer.setMinLevel(level)
    },
    runMaintenance(maintenance) {
      return cleanupAndCompressOldLogs({
        logDirectory,
        retentionDays: maintenance?.retentionDays,
        compressOld: maintenance?.compressOld,
        filePrefix: pickMaintenanceOption(maintenance, 'filePrefix', options.filePrefix),
        fileExtension: pickMaintenanceOption(maintenance, 'fileExtension', options.fileExtension),
        compressedExtension: pickMaintenanceOption(maintenance, 'compressedExtension', options.compressedExtension),
      })
    },
    attachIpc(ipcMain) {
      return attachMainLoggerIpc(ipcMain, hub)
    },
    attachWorker(worker) {
      return attachWorkerLogger(worker, hub)
    },
  }

  return hub
}
