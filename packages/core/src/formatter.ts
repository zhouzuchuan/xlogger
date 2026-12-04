/**
 * 落盘行格式。
 *
 * - ndjson：整行一个 JSON 对象。
 * - hybrid：人类可读前缀 + `\t` + JSON。前缀里的换行换成 `⏎`、制表符换成空格，避免和分隔符冲突。
 *
 * msg 始终完整写在 JSON 里（保留真实换行）。解析只读 JSON，不从前缀反推 msg。
 * event / scope 只在记录上有值时写入，解析时缺失则保持 undefined。
 */
import { LogEntry } from './types'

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

/** 合并重复行的统计。只存在于行级元信息，不写入 LogEntry。 */
export interface MergeInfo {
  count: number
  gapMs: number
  /** 每次发生的绝对时间戳。旧日志没有该字段时为空数组。 */
  occurredAt: number[]
}

/** 缺省为 ndjson + 完整字段名。 */
export function resolveLineFormat(input?: LineFormatOptions): ResolvedLineFormat {
  return {
    format: input?.format ?? 'ndjson',
    shortKeys: input?.shortKeys ?? false,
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

/** hybrid 前缀里的任务展示文字。只用于人读，解析不依赖它。 */
function buildTaskSuffix(entry: LogEntry): string {
  if (!entry.taskPhase) return ''
  const data = entry.data as { marks?: Array<{ text: string; offsetMs: number }>; startedAt?: number } | undefined
  const marks = data?.marks ?? []
  const marksText = marks.length ? marks.map((m) => `${m.text}(+${m.offsetMs}ms)`).join(' | ') : ''
  const startedAtText = typeof data?.startedAt === 'number' ? `开始=${formatTimestamp(data.startedAt)} ` : ''

  switch (entry.taskPhase) {
    case 'end':
    case 'failed':
      return ` ${startedAtText}耗时=${entry.durationMs}ms${marksText ? ' | ' + marksText : ''}`
    case 'incomplete':
    case 'stillRunning':
      return ` ${startedAtText}已耗时=${entry.durationMs}ms${marksText ? ' | ' + marksText : ''}`
    case 'progress':
      return startedAtText || marksText ? ` ${startedAtText}${marksText}`.trimEnd() : ''
    case 'endAfterFlush':
    case 'failedAfterFlush':
      return ` ${startedAtText}耗时=${entry.durationMs}ms`
    default:
      return ''
  }
}

function buildJsonObject(entry: LogEntry, shortKeys: boolean, merge?: MergeInfo): Record<string, unknown> {
  const obj: Record<string, unknown> = shortKeys
    ? { v: entry.schemaVersion, t: entry.ts, l: entry.level, m: entry.module }
    : {
        schemaVersion: entry.schemaVersion,
        ts: entry.ts,
        level: entry.level,
        module: entry.module,
      }
  if (entry.event !== undefined) obj[shortKeys ? 'e' : 'event'] = entry.event
  if (entry.scope !== undefined) obj[shortKeys ? 'sc' : 'scope'] = entry.scope
  obj.msg = entry.msg

  const key = shortKeys
    ? { traceId: 'tid', spanId: 'sid', parentSpanId: 'psid', owner: 'o', durationMs: 'dur', sanitized: 'san', taskPhase: 'tph' }
    : {
        traceId: 'traceId',
        spanId: 'spanId',
        parentSpanId: 'parentSpanId',
        owner: 'owner',
        durationMs: 'durationMs',
        sanitized: 'sanitized',
        taskPhase: 'taskPhase',
      }

  if (entry.traceId !== undefined) obj[key.traceId] = entry.traceId
  if (entry.spanId !== undefined) obj[key.spanId] = entry.spanId
  if (entry.parentSpanId !== undefined) obj[key.parentSpanId] = entry.parentSpanId
  if (entry.owner !== undefined) obj[key.owner] = entry.owner
  if (entry.data !== undefined) obj.data = entry.data
  if (entry.durationMs !== undefined) obj[key.durationMs] = entry.durationMs
  if (entry.sanitized !== undefined) obj[key.sanitized] = entry.sanitized
  if (entry.taskPhase !== undefined) obj[key.taskPhase] = entry.taskPhase

  if (merge && merge.count > 1) {
    obj.cnt = merge.count
    obj.gap = merge.gapMs
    obj.occurredAt = merge.occurredAt
  }

  return obj
}

/**
 * 格式化一行。第二参为 `{ format, shortKeys }`。
 * 缺省 ndjson、完整字段名。
 */
export function formatLine(entry: LogEntry, options?: LineFormatOptions, merge?: MergeInfo): string {
  const resolved = resolveLineFormat(options)
  const json = JSON.stringify(buildJsonObject(entry, resolved.shortKeys, merge))
  if (resolved.format === 'ndjson') return json

  const moduleLabel = entry.scope ? `[${entry.module}:${entry.scope}]` : `[${entry.module}]`
  let prefix = [formatTimestamp(entry.ts), entry.level, moduleLabel, entry.event, entry.msg].filter(Boolean).join(' ')
  if (entry.taskPhase) prefix += buildTaskSuffix(entry)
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

function readField(parsed: Record<string, unknown>, longName: string, shortName: string): unknown {
  return parsed[longName] !== undefined ? parsed[longName] : parsed[shortName]
}

function toMergeInfo(parsed: Record<string, unknown>): MergeInfo | undefined {
  if (typeof parsed.cnt !== 'number' || typeof parsed.gap !== 'number') return undefined
  const occurredAt = Array.isArray(parsed.occurredAt) ? parsed.occurredAt.filter((v): v is number => typeof v === 'number') : []
  return { count: parsed.cnt, gapMs: parsed.gap, occurredAt }
}

function toEntry(parsed: Record<string, unknown>): LogEntry | null {
  const schemaVersion = readField(parsed, 'schemaVersion', 'v')
  if (schemaVersion === undefined) return null

  const entry: LogEntry = {
    schemaVersion: schemaVersion as LogEntry['schemaVersion'],
    ts: readField(parsed, 'ts', 't') as number,
    level: readField(parsed, 'level', 'l') as LogEntry['level'],
    module: readField(parsed, 'module', 'm') as LogEntry['module'],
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
  if (parsed.data !== undefined) entry.data = parsed.data as Record<string, unknown>
  const durationMs = readField(parsed, 'durationMs', 'dur')
  if (durationMs !== undefined) entry.durationMs = durationMs as number
  const sanitized = readField(parsed, 'sanitized', 'san')
  if (sanitized !== undefined) entry.sanitized = sanitized as boolean
  const taskPhase = readField(parsed, 'taskPhase', 'tph')
  if (taskPhase !== undefined) entry.taskPhase = taskPhase as LogEntry['taskPhase']

  return entry
}

/**
 * 一次 JSON.parse，同时得到记录和合并元信息。
 * 以 `{` 开头的行整行解析；否则优先用最后一个 `\t{` 切开，没有制表符时退回第一个 `{`（旧日志）。
 */
export function parseLineWithMeta(line: string): { entry: LogEntry; mergeInfo?: MergeInfo } | null {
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

  const entry = toEntry(parsed)
  if (!entry) return null
  const mergeInfo = toMergeInfo(parsed)
  return mergeInfo ? { entry, mergeInfo } : { entry }
}

export function parseLine(line: string): LogEntry | null {
  return parseLineWithMeta(line)?.entry ?? null
}

export function parseMergeInfo(line: string): MergeInfo | undefined {
  return parseLineWithMeta(line)?.mergeInfo
}
