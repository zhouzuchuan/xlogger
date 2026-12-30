/**
 * 落盘行格式。
 *
 * - ndjson：整行一个 JSON 对象。
 * - hybrid：人类可读前缀 + `\t` + JSON。前缀里的换行换成 `⏎`、制表符换成空格，避免和分隔符冲突。
 *
 * msg 始终完整写在 JSON 里（保留真实换行）。解析只读 JSON，不从前缀反推 msg。
 * 缺省为 ndjson + v2 短键。schemaVersion 为 1 的记录仍按 v1 长短键写出，便于回放历史日志。
 */
import { LogEntry, ParsedLogEntry } from './types'
import { readField, type MergeInfo } from './parsers/fields'
import { parseV1 } from './parsers/v1'
import { parseV2 } from './parsers/v2'
import { parseFuture } from './parsers/future'

export type { MergeInfo } from './parsers/fields'

export const XLOG_FILE_EXT = '.xlog' as const
export const XLOG_COMPRESSED_EXT = '.xlogz' as const
export const XLOG_GZ_EXT = '.xlog.gz' as const
export const XLOG_EXTENSIONS = [XLOG_FILE_EXT, XLOG_COMPRESSED_EXT, XLOG_GZ_EXT] as const

/** 判断文件名是否属于 XLogger 专属后缀（.xlog / .xlogz / .xlog.gz，大小写不敏感）。 */
export function isXLogFileName(fileName: string): boolean {
  const lower = fileName.trim().toLowerCase()
  return lower.endsWith(XLOG_GZ_EXT) || lower.endsWith(XLOG_COMPRESSED_EXT) || lower.endsWith(XLOG_FILE_EXT)
}

export type LineFormat = 'ndjson' | 'hybrid'

export interface LineFormatOptions {
  format?: LineFormat
  shortKeys?: boolean
}

export interface ResolvedLineFormat {
  format: LineFormat
  shortKeys: boolean
}

/** 缺省为 ndjson + v2 短键。 */
export function resolveLineFormat(input?: LineFormatOptions): ResolvedLineFormat {
  return {
    format: input?.format ?? 'ndjson',
    shortKeys: input?.shortKeys ?? true,
  }
}

const pad2 = (n: number) => String(n).padStart(2, '0')
const pad3 = (n: number) => String(n).padStart(3, '0')

/** YYYY-MM-DD HH:mm:ss:SSS */
export function formatTimestamp(ts: number): string {
  const d = new Date(ts)
  return (
    `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ` +
    `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}:${pad3(d.getMilliseconds())}`
  )
}

function sanitizePrefix(text: string): string {
  return text.replace(/\r?\n/g, '⏎').replace(/\t/g, ' ')
}

function mergeSuffixText(merge: MergeInfo): string {
  return ` **** ×${merge.count} ${merge.gapMs}ms ****`
}

type FormattableEntry = LogEntry | ParsedLogEntry

function assignOptional(obj: Record<string, unknown>, key: string, value: unknown) {
  if (value !== undefined) obj[key] = value
}

function buildJsonObject(entry: FormattableEntry, shortKeys: boolean, merge?: MergeInfo): Record<string, unknown> {
  const v1 = entry.schemaVersion === 1
  const obj: Record<string, unknown> = shortKeys
    ? { v: entry.schemaVersion, t: entry.ts, l: entry.level, m: entry.module }
    : {
        schemaVersion: entry.schemaVersion,
        ts: entry.ts,
        level: entry.level,
        module: entry.module,
      }
  assignOptional(obj, shortKeys ? 'e' : 'event', entry.event)
  assignOptional(obj, shortKeys ? 'sc' : 'scope', entry.scope)
  obj.msg = entry.msg
  assignOptional(obj, shortKeys ? 'tid' : 'traceId', entry.traceId)

  if (v1) {
    const legacy = entry as ParsedLogEntry
    const key = shortKeys
      ? { spanId: 'sid', parentSpanId: 'psid', owner: 'o', durationMs: 'dur', sanitized: 'san', taskPhase: 'tph' }
      : {
          spanId: 'spanId',
          parentSpanId: 'parentSpanId',
          owner: 'owner',
          durationMs: 'durationMs',
          sanitized: 'sanitized',
          taskPhase: 'taskPhase',
        }
    assignOptional(obj, key.spanId, legacy.spanId)
    assignOptional(obj, key.parentSpanId, legacy.parentSpanId)
    assignOptional(obj, key.owner, legacy.owner)
    if (legacy.data !== undefined) obj.data = legacy.data
    assignOptional(obj, key.durationMs, legacy.durationMs)
    assignOptional(obj, key.sanitized, legacy.sanitized)
    assignOptional(obj, key.taskPhase, legacy.taskPhase)
  } else if (entry.data !== undefined) {
    obj[shortKeys ? 'd' : 'data'] = entry.data
  }

  if (merge && merge.count > 1) {
    obj.cnt = merge.count
    obj.gap = merge.gapMs
    // v2 短键用 at；v1 以及 v2 长键仍写 occurredAt。
    obj[shortKeys && !v1 ? 'at' : 'occurredAt'] = merge.occurredAt
  }

  return obj
}

/**
 * 格式化一行。可接收 v2 写入记录，也可接收解析后的历史记录。
 * 缺省 ndjson + 短键。hybrid 前缀只保留时间、级别、模块、scope、event、msg 和合并后缀。
 */
export function formatLine(entry: FormattableEntry, options?: LineFormatOptions, merge?: MergeInfo): string {
  const resolved = resolveLineFormat(options)
  const json = JSON.stringify(buildJsonObject(entry, resolved.shortKeys, merge))
  if (resolved.format === 'ndjson') return json

  const moduleLabel = entry.scope ? `[${entry.module}:${entry.scope}]` : `[${entry.module}]`
  let prefix = [formatTimestamp(entry.ts), entry.level, moduleLabel, entry.event, entry.msg].filter(Boolean).join(' ')
  if (merge && merge.count > 1) prefix += mergeSuffixText(merge)
  return `${sanitizePrefix(prefix)}\t${json}`
}

function extractJsonText(line: string): string | null {
  if (line.startsWith('{')) return line
  const tabAt = line.lastIndexOf('\t{')
  if (tabAt !== -1) return line.slice(tabAt + 1)
  const idx = line.indexOf('{')
  if (idx === -1) return null
  return line.slice(idx)
}

/**
 * 一次 JSON.parse，按 schemaVersion 分发到 v1 / v2 / 未来版本解析器。
 * 以 `{` 开头的行整行解析；否则优先用最后一个 `\t{` 切开，没有制表符时退回第一个 `{`（旧日志）。
 */
export function parseLineWithMeta(line: string): { entry: ParsedLogEntry; mergeInfo?: MergeInfo } | null {
  const trimmed = line.trim()
  if (!trimmed) return null
  const jsonText = extractJsonText(trimmed)
  if (!jsonText) return null

  let parsed: Record<string, unknown>
  try {
    const raw = JSON.parse(jsonText)
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
    parsed = raw as Record<string, unknown>
  } catch {
    return null
  }

  const version = readField(parsed, 'schemaVersion', 'v')
  if (typeof version !== 'number') return null
  if (version === 1) return parseV1(parsed)
  if (version === 2) return parseV2(parsed)
  if (version > 2) return parseFuture(parsed, version)
  return null
}

export function parseLine(line: string): ParsedLogEntry | null {
  return parseLineWithMeta(line)?.entry ?? null
}

export function parseMergeInfo(line: string): MergeInfo | undefined {
  return parseLineWithMeta(line)?.mergeInfo
}
