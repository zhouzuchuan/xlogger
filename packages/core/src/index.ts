export * from './types'
export * from './formatter'
export * from './buffer'
export * from './context'
export * from './sanitizeArg'
export * from './logger'
export * from './idGen'

// 浏览器写入端与 Node 版有同名的 EmitSink，这里加前缀避免 export * 冲突。
// 从 '@xlogger/core/pure' 导入时仍使用原名。
export { createBrowserLogger } from './browserLogger'
export type { EmitSink as BrowserEmitSink, BrowserLoggerSdkOptions } from './browserLogger'
