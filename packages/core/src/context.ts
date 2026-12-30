/**
 * Node 调用链。AsyncLocalStorage 只保存当前 traceId。
 * 嵌套 info/warn/error 自动带上该 id。浏览器 /pure 不加载本文件。
 */
import { AsyncLocalStorage } from 'node:async_hooks'
import { createTraceId } from './idGen'

const storage = new AsyncLocalStorage<string>()

/** 当前异步上下文里的 traceId。不在 withTrace / withTraceId 内时为 undefined。 */
export function getCurrentTraceId(): string | undefined {
  return storage.getStore()
}

/** 开启一条新链路并生成 traceId，不沿用外层。 */
export function runWithTrace<T>(fn: (traceId: string) => T): T {
  const traceId = createTraceId()
  return storage.run(traceId, () => fn(traceId))
}

/** 用调用方指定的 traceId 运行，不沿用外层。 */
export function runWithTraceId<T>(traceId: string, fn: () => T): T {
  return storage.run(traceId, () => fn())
}
