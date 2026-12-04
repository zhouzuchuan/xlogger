/**
 * 浏览器安全入口：类型、parseLineWithMeta / formatLine、BrowserLogger。
 * 不加载 Node 内置模块。自动传递调用链的 logger 从包主入口导入。
 */
export * from './types'
export * from './formatter'
export * from './idGen'
export * from './buffer'
export * from './sanitizeArg'
export * from './browserContext'
export * from './browserTaskLifecycle'
export * from './browserLogger'
export { createTaskManager, getDefaultTaskManager, flushAllActiveTasks, getActiveTaskCount } from './taskRegistry'
export type { TaskManager, TaskManagerOptions, FlushTasksOptions } from './taskRegistry'
