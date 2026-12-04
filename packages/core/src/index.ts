export * from './types'
export * from './formatter'
export * from './buffer'
export * from './context'
export * from './sanitizeArg'
export * from './taskLifecycle'
export * from './logger'
export * from './idGen'
export {
  createTaskManager,
  getDefaultTaskManager,
  flushAllActiveTasks,
  registerActiveTask,
  unregisterActiveTask,
  getActiveTaskCount,
  TASK_MAX_COUNT,
} from './taskRegistry'
export type {
  FlushTasksOptions,
  ActiveTaskInfo,
  TaskManager,
  TaskManagerOptions,
  TaskEmit,
  TaskEmitMeta,
  TaskTraceContext,
  StartManualTaskOptions,
} from './taskRegistry'

// 浏览器写入端与 Node 版有同名的 TraceContext / EmitSink，这里加前缀避免 export * 冲突。
// 从 '@xlogger/core/pure' 导入时仍使用原名。
export { createRootContext, createChildContext, createContextWithTraceId } from './browserContext'
export type { TraceContext as BrowserTraceContext } from './browserContext'
export { runBrowserTask } from './browserTaskLifecycle'
export type { BrowserEmitFn } from './browserTaskLifecycle'
export { createBrowserLogger } from './browserLogger'
export type { EmitSink as BrowserEmitSink, BrowserLoggerSdkOptions } from './browserLogger'
