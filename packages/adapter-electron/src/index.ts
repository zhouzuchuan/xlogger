/**
 * Electron 适配层。
 *
 * 主进程创建 hub，渲染进程用 preload logger 经 IPC 写入，worker 用 process.send 转发。
 * 三者落在同一份文件流上。traceId 由调用方显式带上，主进程原样写入 LogEntry。
 * 本包不直接依赖 electron。
 */
import { CreateLoggerOptions, Logger } from '@xlogger/core'
import { ElectronLoggerHubOptions, createElectronLoggerHub } from './hub'

export {
  createFileSink,
  cleanupAndCompressOldLogs,
  cleanupAndCompressOldLogsSync,
  parseLogFileName,
  parseLogFileDate,
  formatLocalDate,
  localDateStartMs,
  runStartupLogMaintenance,
} from './fileSink'
export type { FileSinkOptions, CleanupOptions, ParsedLogFileName, ParseLogFileNameOptions, LogFileExtension } from './fileSink'

export { createElectronLoggerHub } from './hub'
export type { ElectronLoggerHubOptions, ElectronLoggerHub } from './hub'

export {
  LOG_IPC_CHANNEL,
  LOGGER_IPC_CHANNELS,
  LOGGER_WORKER_KIND,
  createRendererLogger,
  registerMainLogIpcReceiver,
  createPreloadLogger,
  createPreloadLogControls,
  createWorkerLogger,
  attachMainLoggerIpc,
  attachWorkerLogger,
} from './ipc'
export type {
  IpcMainLike,
  IpcMainEventLike,
  IpcRendererLike,
  WorkerProcessLike,
  PreloadLogger,
  PreloadLoggerOptions,
  PreloadLogControls,
  RendererLogMessage,
  WorkerLogger,
  WorkerLogMessage,
} from './ipc'

export { writeLastExitState, logLastExitStateOnStart, handleRenderProcessGone } from './crash'
export type { LastExitState, LastExitStateOptions, RenderProcessGoneDetails, CrashHandlerOptions } from './crash'

export {
  createTraceId,
  CURRENT_SCHEMA_VERSION,
  XLOG_FILE_EXT,
  XLOG_GZ_EXT,
  XLOG_COMPRESSED_EXT,
  XLOG_EXTENSIONS,
  isXLogFileName,
} from '@xlogger/core'
export type {
  LogEntry,
  ParsedLogEntry,
  LogEntryV1,
  LogEntryV2,
  TaskPhase,
  LineFormat,
  LogLevel,
  MergeInfo,
} from '@xlogger/core'

export interface CreateElectronLoggerOptions extends ElectronLoggerHubOptions, CreateLoggerOptions {}

/**
 * 单模块快捷入口。需要多模块或跨进程共用一份文件流时，请改用 createElectronLoggerHub。
 */
export function createElectronLogger(options: CreateElectronLoggerOptions): Logger {
  const { module, scope, ...hubOptions } = options
  return createElectronLoggerHub(hubOptions).createLogger({ module, scope })
}
