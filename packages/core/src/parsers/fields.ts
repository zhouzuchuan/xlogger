/** 解析器共用的字段读取。长短键同时存在时以长键为准。 */

/** 行级相邻合并元信息。只存在于行级，不写入 LogEntry。 */
export interface MergeInfo {
  count: number
  gapMs: number
  /** 每次发生的绝对时间戳。旧日志没有该字段时为空数组。 */
  occurredAt: number[]
}

export function readField(parsed: Record<string, unknown>, longName: string, shortName: string): unknown {
  return parsed[longName] !== undefined ? parsed[longName] : parsed[shortName]
}

export function numberList(value: unknown): number[] {
  if (!Array.isArray(value)) return []
  return value.filter((item): item is number => typeof item === 'number')
}

/** cnt 与 gap 都是数字时才视为合并元信息。 */
export function readMerge(parsed: Record<string, unknown>, occurredAt: unknown): MergeInfo | undefined {
  if (typeof parsed.cnt !== 'number' || typeof parsed.gap !== 'number') return undefined
  return { count: parsed.cnt, gapMs: parsed.gap, occurredAt: numberList(occurredAt) }
}

export function isDataRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}
