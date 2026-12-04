/**
 * 默认安全序列化。保留对象和数组，限制深度、条目数和字符串长度，
 * 并处理循环引用、BigInt、Date、Map、Set、Error。
 * 宿主专有对象通过 formatValue 提取；返回 undefined 则走默认逻辑。
 */

export const DEFAULT_MAX_DEPTH = 5
export const DEFAULT_MAX_ITEMS = 50
export const DEFAULT_MAX_STRING_LENGTH = 2000
export const DEFAULT_MAX_STACK_LINES = 12

export interface NormalizeOptions {
  maxDepth?: number
  maxItems?: number
  maxStringLength?: number
  formatValue?: (value: unknown) => unknown
}

interface ResolvedNormalizeOptions {
  maxDepth: number
  maxItems: number
  maxStringLength: number
  formatValue?: (value: unknown) => unknown
}

function resolveOptions(options?: NormalizeOptions): ResolvedNormalizeOptions {
  return {
    maxDepth: options?.maxDepth ?? DEFAULT_MAX_DEPTH,
    maxItems: options?.maxItems ?? DEFAULT_MAX_ITEMS,
    maxStringLength: options?.maxStringLength ?? DEFAULT_MAX_STRING_LENGTH,
    formatValue: options?.formatValue,
  }
}

function truncate(text: string, max: number): string {
  if (text.length <= max) return text
  return `${text.slice(0, max)}…(${text.length})`
}

function errorToObject(err: Error, maxString: number): Record<string, unknown> {
  const out: Record<string, unknown> = {
    name: err.name,
    message: truncate(err.message, maxString),
  }
  if (typeof err.stack === 'string' && err.stack.length > 0) {
    out.stack = err.stack.split('\n').slice(0, DEFAULT_MAX_STACK_LINES).join('\n')
  }
  return out
}

function normalizeValue(
  value: unknown,
  opts: ResolvedNormalizeOptions,
  depth: number,
  seen: WeakSet<object>,
  applyFormat = true
): unknown {
  if (value === null || value === undefined) return value

  const kind = typeof value
  if (kind === 'string') return truncate(value as string, opts.maxStringLength)
  if (kind === 'number') return Number.isFinite(value as number) ? value : String(value)
  if (kind === 'boolean') return value
  if (kind === 'bigint') return (value as bigint).toString()
  if (kind === 'symbol') return (value as symbol).toString()
  if (kind === 'function') return '[Function]'
  if (kind !== 'object') return String(value)

  const obj = value as object
  if (seen.has(obj)) return '[Circular]'

  // 只记录当前递归路径。同一对象出现在不同字段中并不构成循环引用。
  seen.add(obj)
  try {
    // 替换结果本身不再套一次 formatValue，避免钩子对提取结果反复匹配。
    if (applyFormat && opts.formatValue) {
      const custom = opts.formatValue(value)
      if (custom !== undefined && custom !== value) {
        return normalizeValue(custom, opts, depth, seen, false)
      }
    }

    if (value instanceof Error) {
      return errorToObject(value, opts.maxStringLength)
    }
    if (value instanceof Date) {
      return Number.isNaN(value.getTime()) ? null : value.toISOString()
    }
    if (depth >= opts.maxDepth) return '[MaxDepth]'

    if (value instanceof Map) {
      const entries: Array<{ key: unknown; value: unknown }> = []
      let count = 0
      for (const [key, item] of value) {
        if (count >= opts.maxItems) break
        count += 1
        entries.push({
          key: normalizeValue(key, opts, depth + 1, seen),
          value: normalizeValue(item, opts, depth + 1, seen),
        })
      }
      return entries
    }

    if (value instanceof Set) {
      const items: unknown[] = []
      let count = 0
      for (const item of value) {
        if (count >= opts.maxItems) break
        count += 1
        items.push(normalizeValue(item, opts, depth + 1, seen))
      }
      return items
    }

    if (Array.isArray(value)) {
      const limit = Math.min(value.length, opts.maxItems)
      const items: unknown[] = []
      for (let i = 0; i < limit; i += 1) {
        items.push(normalizeValue(value[i], opts, depth + 1, seen))
      }
      return items
    }

    const out: Record<string, unknown> = {}
    let count = 0
    for (const key of Object.keys(value as Record<string, unknown>)) {
      if (count >= opts.maxItems) break
      count += 1
      out[key] = normalizeValue((value as Record<string, unknown>)[key], opts, depth + 1, seen)
    }
    return out
  } finally {
    seen.delete(obj)
  }
}

/** 序列化 data。传入 undefined 时原样返回 undefined。 */
export function normalizeLogData(data?: Record<string, unknown>, options?: NormalizeOptions): Record<string, unknown> | undefined {
  if (data === undefined) return undefined
  const normalized = normalizeValue(data, resolveOptions(options), 0, new WeakSet())
  if (normalized && typeof normalized === 'object' && !Array.isArray(normalized)) {
    return normalized as Record<string, unknown>
  }
  return { value: normalized }
}
