/**
 * 日志 Schema。落盘细节在 formatter.ts；这里只定义逻辑记录和公开调用契约。
 *
 * LogEntry 是 v2 写入模型（9 个字段）。ParsedLogEntry 是解析结果，
 * 保留真实 schemaVersion，并带上 v1 历史可选字段，供桌面端读取旧日志。
 */

/** 当前写入 Schema 版本。字段变更时递增。 */
export const CURRENT_SCHEMA_VERSION = 2 as const

/** I=信息，W=警告，E=错误 */
export type LogLevel = 'I' | 'W' | 'E'

/** 级别从低到高。minLevel 用它决定是否写出。 */
export const LOG_LEVEL_PRIORITY: Record<LogLevel, number> = { I: 0, W: 1, E: 2 }

/** level 不低于 minLevel 时才写出。 */
export function shouldEmitLevel(level: LogLevel, minLevel: LogLevel): boolean {
  return LOG_LEVEL_PRIORITY[level] >= LOG_LEVEL_PRIORITY[minLevel]
}

/**
 * 模块名由调用方自由传入，不是编译期枚举。
 * LOG_MODULES 只是常见默认名，不是白名单。
 */
export const LOG_MODULES = ['NET', 'IM', 'UI', 'SYNC', 'PERF', 'CRASH', 'SYSTEM'] as const
export type ModuleType = string

/**
 * v1 任务阶段。v2 写入不再产生该字段；解析 v1 历史日志时仍原样保留。
 */
export type TaskPhase = 'end' | 'failed' | 'incomplete' | 'stillRunning' | 'progress' | 'endAfterFlush' | 'failedAfterFlush'

/** v1 / v2 都有的业务字段。schemaVersion 由具体类型收窄。 */
interface LogFields {
  /** 毫秒时间戳 */
  ts: number
  level: LogLevel
  module: ModuleType
  /** 结构化事件名，如 connectStatus.changed。普通文本日志不填。 */
  event?: string
  /** 可选子来源，如 window、main_view、downloadWorker。 */
  scope?: string
  traceId?: string
  data?: Record<string, unknown>
  /** 完整原文，换行不折叠。 */
  msg: string
}

/** v2 写入记录。只有这 9 个字段会进入新日志。 */
export interface LogEntry extends LogFields {
  schemaVersion: typeof CURRENT_SCHEMA_VERSION
}

/**
 * 解析结果。schemaVersion 保留文件里的真实版本。
 * spanId / parentSpanId / taskPhase / durationMs / owner / sanitized 只来自 v1 历史日志。
 */
export interface ParsedLogEntry extends LogFields {
  schemaVersion: number
  spanId?: string
  parentSpanId?: string
  /** 窗口 / webContents id。仅 v1。 */
  owner?: number
  durationMs?: number
  sanitized?: boolean
  taskPhase?: TaskPhase
}

/** v1 历史记录的解析视图。 */
export type LogEntryV1 = ParsedLogEntry & { schemaVersion: 1 }

/** v2 记录的解析视图，与写入类型字段相同。 */
export type LogEntryV2 = LogEntry

export function isModuleType(value: unknown): value is ModuleType {
  return typeof value === 'string' && value.length > 0
}

export function isLogLevel(value: unknown): value is LogLevel {
  return value === 'I' || value === 'W' || value === 'E'
}

/**
 * 宿主注入的行为钩子。
 * formatValue 返回 undefined 表示该值交给默认序列化。
 * sanitize 在 emit 组装完记录后执行，可替换整条记录。
 * onEmit 在写入 sink 之前触发，供控制台或外部监听使用。
 */
export interface LogSDKOptions {
  formatValue?: (value: unknown) => unknown
  sanitize?: (entry: LogEntry) => LogEntry
  onEmit?: (entry: LogEntry) => void
}

export interface CreateLoggerOptions {
  module: ModuleType
  /** 绑定到该 logger 的默认子来源，写入每条记录的 scope。 */
  scope?: string
}

/** Node / Electron logger。traceId 由 AsyncLocalStorage 自动传递。 */
export interface Logger {
  info(msg: string, data?: Record<string, unknown>): void
  info(event: string, msg: string, data?: Record<string, unknown>): void
  warn(msg: string, data?: Record<string, unknown>): void
  warn(event: string, msg: string, data?: Record<string, unknown>): void
  error(msg: string, data?: Record<string, unknown>): void
  error(event: string, msg: string, data?: Record<string, unknown>): void
  /** 开启新链路，生成高熵 traceId 传给 fn。嵌套 info/warn/error 自动带上该 id。 */
  withTrace<T>(fn: (traceId: string) => T): T
  /** 用指定 traceId 运行，不沿用外层。适用于 IPC 接收端和崩溃 dumpId 关联。 */
  withTraceId<T>(traceId: string, fn: () => T): T
}

/**
 * 浏览器 / RN logger。没有 AsyncLocalStorage，traceId 由调用方显式传入。
 */
export interface BrowserLogger {
  info(msg: string, data?: Record<string, unknown>, traceId?: string): void
  info(event: string, msg: string, data?: Record<string, unknown>, traceId?: string): void
  warn(msg: string, data?: Record<string, unknown>, traceId?: string): void
  warn(event: string, msg: string, data?: Record<string, unknown>, traceId?: string): void
  error(msg: string, data?: Record<string, unknown>, traceId?: string): void
  error(event: string, msg: string, data?: Record<string, unknown>, traceId?: string): void
  /** 生成高熵 traceId 并传给 fn。fn 内的日志需要把该 id 传给 info/warn/error。 */
  withTrace<T>(fn: (traceId: string) => T): T
  /** 用指定 traceId 调用 fn。fn 内的日志需要把该 id 传给 info/warn/error。 */
  withTraceId<T>(traceId: string, fn: (traceId: string) => T): T
}
