/**
 * 浏览器 / RN 没有异步上下文，也不再维护 span。
 * 调用方把 createTraceId() 的结果显式传给 info/warn/error，或使用 logger.withTrace。
 */
export { createTraceId } from './idGen'
