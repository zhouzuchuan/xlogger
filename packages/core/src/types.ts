/**
 * 日志 Schema。落盘细节在 formatter.ts；这里只定义逻辑记录和公开调用契约。
 */
import type { TraceContext } from './browserContext'

/** 当前 Schema 版本。字段变更时递增。 */
export const CURRENT_SCHEMA_VERSION = 1 as const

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
 * 任务阶段。formatter 用它决定可读前缀里的展示后缀；解析只读 JSON，不反推前缀。
 */
export type TaskPhase = 'end' | 'failed' | 'incomplete' | 'stillRunning' | 'progress' | 'endAfterFlush' | 'failedAfterFlush'

/** 一条结构化日志。msg 始终是完整原文，换行不折叠。 */
export interface LogEntry {
  schemaVersion: typeof CURRENT_SCHEMA_VERSION
  /** 毫秒时间戳 */
  ts: number
  level: LogLevel
  module: ModuleType
  /** 结构化事件名，如 connectStatus.changed。普通文本日志不填。 */
  event?: string
  /** 可选子来源，如 window、main_view、downloadWorker。 */
  scope?: string
  traceId?: string
  spanId?: string
  parentSpanId?: string
  /** 窗口 / webContents id */
  owner?: number
  data?: Record<string, unknown>
  durationMs?: number
  msg: string
  sanitized?: boolean
  taskPhase?: TaskPhase
}

export function isModuleType(value: unknown): value is ModuleType {
  return typeof value === 'string' && value.length > 0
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
  /** Electron 多窗口场景的 webContents id */
  owner?: number
  /** 绑定到该 logger 的默认子来源，写入每条记录的 scope。 */
  scope?: string
}

export type MarkFn = (text: string, data?: Record<string, unknown>) => void

/** logger.task() 的可选参数。id 用于同一 owner+module 下的重入检测。 */
export interface TaskCallOptions {
  id?: string
  owner?: number
}

/** startTask() 的可选参数。scope 参与 owner+scope+id 查找，缺省时用 logger 的 scope，再退回 module。 */
export interface ManualTaskStartOptions {
  id?: string
  owner?: number
  tag?: string
  startedAt?: number
  scope?: string
}

/** 手动任务结束时的失败描述。null / undefined 表示成功。 */
export type TaskEndError = { code?: unknown; message?: unknown } | Error | null

export interface ManualTaskHandle {
  readonly taskId: string
  mark(text: string, data?: Record<string, unknown>, at?: number): void
  end(error?: TaskEndError, at?: number): void
}

/** Node / Electron logger。上下文由 AsyncLocalStorage 自动传递。 */
export interface Logger {
  info(msg: string, data?: Record<string, unknown>): void
  info(event: string, msg: string, data?: Record<string, unknown>): void
  warn(msg: string, data?: Record<string, unknown>): void
  warn(event: string, msg: string, data?: Record<string, unknown>): void
  error(msg: string, data?: Record<string, unknown>): void
  error(event: string, msg: string, data?: Record<string, unknown>): void
  /**
   * 自动闭包任务。Node 下走 AsyncLocalStorage。
   * 正常结束只落一行；崩溃补偿由 TaskManager.flushActiveTasks 补记。
   */
  task<T>(key: string, fn: (mark: MarkFn) => Promise<T> | T, options?: TaskCallOptions): Promise<T>
  /** 手动三步任务，供跨进程 IPC 驱动。与 task() 共享同一个 TaskManager。 */
  startTask(key: string, options?: ManualTaskStartOptions): ManualTaskHandle
  /** 在指定 traceId 的新链路里运行 fn，不继承外层上下文。 */
  withTraceId<T>(traceId: string, fn: () => T): T
}

/**
 * 浏览器 logger。没有 AsyncLocalStorage，嵌套任务必须显式传递 context。
 * 产出的 LogEntry 字段与 Node 版一致（含 taskPhase）。
 */
export interface BrowserLogger {
  info(msg: string, data?: Record<string, unknown>, ctx?: TraceContext): void
  info(event: string, msg: string, data?: Record<string, unknown>, ctx?: TraceContext): void
  warn(msg: string, data?: Record<string, unknown>, ctx?: TraceContext): void
  warn(event: string, msg: string, data?: Record<string, unknown>, ctx?: TraceContext): void
  error(msg: string, data?: Record<string, unknown>, ctx?: TraceContext): void
  error(event: string, msg: string, data?: Record<string, unknown>, ctx?: TraceContext): void
  task<T>(key: string, fn: (mark: MarkFn, ctx: TraceContext) => Promise<T> | T, parentContext?: TraceContext): Promise<T>
  startTask(key: string, options?: ManualTaskStartOptions): ManualTaskHandle
  withTraceId<T>(traceId: string, fn: (ctx: TraceContext) => T): T
}
