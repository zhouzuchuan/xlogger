/**
 * 未知更高版本的兜底解析。只提取通用核心字段和合并元信息，
 * 避免旧客户端把未来版本日志整行丢掉。不读取 v1 已废弃字段。
 */
import type { ParsedLogEntry } from '../types'
import { isLogLevel } from '../types'
import { isDataRecord, readField, readMerge, type MergeInfo } from './fields'

export function parseFuture(parsed: Record<string, unknown>, schemaVersion: number): { entry: ParsedLogEntry; mergeInfo?: MergeInfo } {
  const ts = readField(parsed, 'ts', 't')
  const level = readField(parsed, 'level', 'l')
  const moduleName = readField(parsed, 'module', 'm')
  const entry: ParsedLogEntry = {
    schemaVersion,
    ts: typeof ts === 'number' ? ts : 0,
    level: isLogLevel(level) ? level : 'I',
    module: typeof moduleName === 'string' ? moduleName : '',
    msg: typeof parsed.msg === 'string' ? parsed.msg : '',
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
