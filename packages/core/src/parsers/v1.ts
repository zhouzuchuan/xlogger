/**
 * v1 历史日志解析。兼容全部长短键，包括已从 v2 写入侧移除的 span / task / owner 字段。
 * data 只认 data，不认 v2 的短键 d；合并时间只认 occurredAt。
 */
import type { ParsedLogEntry } from '../types'
import { isDataRecord, readField, readMerge, type MergeInfo } from './fields'

export function parseV1(parsed: Record<string, unknown>): { entry: ParsedLogEntry; mergeInfo?: MergeInfo } {
  const entry: ParsedLogEntry = {
    schemaVersion: 1,
    ts: readField(parsed, 'ts', 't') as number,
    level: readField(parsed, 'level', 'l') as ParsedLogEntry['level'],
    module: readField(parsed, 'module', 'm') as string,
    msg: typeof parsed.msg === 'string' ? parsed.msg : '',
  }

  const event = readField(parsed, 'event', 'e')
  if (typeof event === 'string') entry.event = event
  const scope = readField(parsed, 'scope', 'sc')
  if (typeof scope === 'string') entry.scope = scope

  const traceId = readField(parsed, 'traceId', 'tid')
  if (traceId !== undefined) entry.traceId = traceId as string
  const spanId = readField(parsed, 'spanId', 'sid')
  if (spanId !== undefined) entry.spanId = spanId as string
  const parentSpanId = readField(parsed, 'parentSpanId', 'psid')
  if (parentSpanId !== undefined) entry.parentSpanId = parentSpanId as string
  const owner = readField(parsed, 'owner', 'o')
  if (owner !== undefined) entry.owner = owner as number
  if (isDataRecord(parsed.data)) entry.data = parsed.data
  const durationMs = readField(parsed, 'durationMs', 'dur')
  if (durationMs !== undefined) entry.durationMs = durationMs as number
  const sanitized = readField(parsed, 'sanitized', 'san')
  if (sanitized !== undefined) entry.sanitized = sanitized as boolean
  const taskPhase = readField(parsed, 'taskPhase', 'tph')
  if (taskPhase !== undefined) entry.taskPhase = taskPhase as ParsedLogEntry['taskPhase']

  const mergeInfo = readMerge(parsed, parsed.occurredAt)
  return mergeInfo ? { entry, mergeInfo } : { entry }
}
