/**
 * 轻量 ID 生成器：用于 traceId / spanId。
 * 不追求全局唯一的 UUID 强度（日志场景不需要），追求足够短、足够快、肉眼可读。
 */
let counter = 0

/** 生成形如 "t-k3j8x2-7" 的短ID，prefix建议传 't'(trace) 或 's'(span) */
export function generateId(prefix: string): string {
  counter = (counter + 1) % 1_000_000
  const rand = Math.random().toString(36).slice(2, 8)
  return `${prefix}-${rand}-${counter}`
}
