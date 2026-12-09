/**
 * v2 解析。只认协议字段：短键 v/t/l/m/msg/e/sc/tid/d + cnt/gap/at，
 * 以及对应长键。不读取 spanId、parentSpanId、taskPhase、durationMs、owner、sanitized。
 */
import type { ParsedLogEntry } from '../types'
import { isLogLevel } from '../types'
import { isDataRecord, readField, readMerge, type MergeInfo } from './fields'

export function parseV2(parsed: Record<string, unknown>): { entry: ParsedLogEntry; mergeInfo?: MergeInfo } | null {
  const ts = readField(parsed, 'ts', 't')
  const level = readField(parsed, 'level', 'l')
  const moduleName = readField(parsed, 'module', 'm')
  if (typeof ts !== 'number' || !isLogLevel(level) || typeof moduleName !== 'string' || typeof parsed.msg !== 'string') {
    return null
  }

  const entry: ParsedLogEntry = {
    schemaVersion: 2,
    ts,
    level,
    module: moduleName,
    msg: parsed.msg,
  }

  const event = readField(parsed, 'event', 'e')
  if (typeof event === 'string') entry.event = event
  const scope = readField(parsed, 'scope', 'sc')
  if (typeof scope === 'string') entry.scope = scope
  const traceId = readField(parsed, 'traceId', 'tid')
  if (typeof traceId === 'string') entry.traceId = traceId
  const data = readField(parsed, 'data', 'd')
  if (isDataRecord(data)) entry.data = data

  const occurredAt = parsed.occurredAt !== undefined ? parsed.occurredAt : parsed.at
  const mergeInfo = readMerge(parsed, occurredAt)
  return mergeInfo ? { entry, mergeInfo } : { entry }
}
