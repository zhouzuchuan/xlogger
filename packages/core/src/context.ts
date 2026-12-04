/**
 * 基于 AsyncLocalStorage 的调用链上下文传递。
 * 嵌套/并发任务关联（traceId + spanId + parentSpanId）。
 *
 * parentSpanId 存在于上下文本身里（而不是只在 runInNewSpan 的返回值里临时算一次），
 * 这样同一个 span 内调用的 info/warn/error（不经过 task()）也能自动带上正确的 parentSpanId。
 *
 * 核心思路：task() 执行时把 {traceId, spanId} 写入当前异步上下文；
 * 如果 task() 嵌套调用了另一个 task()，内层 task 能从上下文里读到"当前父任务是谁"，
 * 自动把自己的 parentSpanId 设置为外层的 spanId，业务代码不需要手动传参。
 *
 * 注意：AsyncLocalStorage 是 Node.js API，Electron 渲染进程若未开启 nodeIntegration
 * 则不可用——这种场景下 adapter-electron 层需要退化为"手动透传trace信息"的方案
 * （比如通过 IPC 把当前 traceId 一起传给主进程），这是 adapter 层的职责，core 包不处理。
 */
import { AsyncLocalStorage } from 'node:async_hooks'
import { generateId } from './idGen'

export interface TraceContext {
  traceId: string
  spanId: string
  /** 若当前 span 是被另一个 span 触发的（嵌套场景），记录发起者的 spanId */
  parentSpanId?: string
}

const storage = new AsyncLocalStorage<TraceContext>()

/** 获取当前异步上下文里的 trace 信息；不在任何 task() 内时返回 undefined */
export function getCurrentContext(): TraceContext | undefined {
  return storage.getStore()
}

/**
 * 在一个新的 span 上下文中运行 fn。
 * - 如果当前已经处于某个 span 内（嵌套场景），新 span 会继承外层的 traceId，
 *   并把外层 spanId 作为新 span 的 parentSpanId 存入上下文（而不只是传给 fn 的参数）。
 * - 如果当前不在任何 span 内（链路起点），生成一个新的 traceId。
 */
export function runInNewSpan<T>(fn: (ctx: TraceContext) => T): T {
  const parent = getCurrentContext()
  const ctx: TraceContext = {
    traceId: parent?.traceId ?? generateId('t'),
    spanId: generateId('s'),
    parentSpanId: parent?.spanId,
  }
  return storage.run(ctx, () => fn(ctx))
}

/**
 * 在一个强制指定 traceId 的新 span 上下文中运行 fn，不继承任何外层上下文
 * （即视为一条全新的、独立的链路起点）。
 *
 * 用途：崩溃关联场景——崩溃发生时希望这条 CRASH 日志的
 * traceId 精确等于 .dmp 崩溃转储文件的 UUID，而不是 runInNewSpan 随机生成的ID，
 * 这样查看器才能靠 traceId 直接找到对应的 dump 文件。
 */
export function runWithTraceId<T>(traceId: string, fn: (ctx: TraceContext) => T): T {
  const ctx: TraceContext = { traceId, spanId: generateId('s') }
  return storage.run(ctx, () => fn(ctx))
}
