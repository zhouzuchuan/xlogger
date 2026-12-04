/**
 * 浏览器 trace/span。没有异步上下文，嵌套任务必须把父 context 显式传给下一次 task()。
 * 这样并发任务不会互相覆盖。
 */
import { generateId } from './idGen'

export interface TraceContext {
  traceId: string
  spanId: string
  /** 若当前 span 是被另一个 span 触发的（嵌套场景），记录发起者的 spanId */
  parentSpanId?: string
}

/** 创建一条全新链路的根 context（没有上游任务时使用，比如页面上一次独立的用户操作） */
export function createRootContext(): TraceContext {
  return { traceId: generateId('t'), spanId: generateId('s') }
}

/**
 * 基于一个已有的 context，创建它的子 context（嵌套任务场景）。
 * 子 context 继承父的 traceId，生成自己的 spanId，并把父的 spanId 记为 parentSpanId。
 */
export function createChildContext(parent: TraceContext): TraceContext {
  return { traceId: parent.traceId, spanId: generateId('s'), parentSpanId: parent.spanId }
}

/**
 * 用一个精确指定的 traceId 创建根 context（崩溃关联场景对应 Node 版的 withTraceId）。
 */
export function createContextWithTraceId(traceId: string): TraceContext {
  return { traceId, spanId: generateId('s') }
}
