/**
 * React Native 适配层。
 *
 * 复用 @xlogger/core/pure 的记录、缓冲和 v2 行格式。文件读写、gzip 和前后台时机由宿主注入或调用。
 * 本包不引用 Node 内建模块、react-native 或具体文件系统库。
 */
export { createReactNativeLoggerHub } from './hub'
export type { ReactNativeLoggerHub, ReactNativeLoggerHubOptions } from './hub'
export type { ReactNativeGzipFile, ReactNativeLogDirEntry, ReactNativeLogFs } from './types'
export { DEFAULT_MAX_DIRECTORY_BYTES, DEFAULT_MAX_FILE_SIZE_BYTES, DEFAULT_RETENTION_DAYS, formatLocalDate } from './files'

export { createTraceId, CURRENT_SCHEMA_VERSION, XLOG_COMPRESSED_EXT, XLOG_FILE_EXT } from '@xlogger/core/pure'
export type { BrowserLogger, LogEntry, LogLevel } from '@xlogger/core/pure'
