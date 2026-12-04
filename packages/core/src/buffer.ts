/**
 * 缓冲、相邻去重和节流落盘。真正写文件由 sink / syncSink 注入。
 *
 * 写盘失败时把该批放回队列头部并安排重试。flush 有重入锁，避免并发落盘打乱顺序。
 * enabled 为 false 时 push 直接丢弃；关闭开关前会先尝试把队列写出去。
 * flush / flushSync 只负责缓冲区，不处理任务生命周期。
 */
import { LogEntry, LogLevel, shouldEmitLevel } from './types'
import { formatLine, LineFormat, MergeInfo, resolveLineFormat, ResolvedLineFormat } from './formatter'

export interface BufferOptions {
  /** 缓冲条数上限，超过立即写盘。默认 20。 */
  thresholdLimit?: number
  /** 静默多久后写盘，也是失败重试间隔。默认 5000ms。 */
  thresholdDelayMs?: number
  /** 单条内容长度超过该值立即写盘。默认 1000。 */
  thresholdStringSize?: number
  /** 异步落盘。失败应 throw，缓冲区会把记录放回队列。 */
  sink: (lines: string[]) => void | Promise<void>
  /** 同步落盘。提供后 flushSync 和 realtime 在函数返回时已经写完。 */
  syncSink?: (lines: string[]) => void
  /** 每条立即写出，不缓冲、不合并。默认 false。 */
  realtime?: boolean
  /** 默认 ndjson。 */
  format?: LineFormat
  /** 默认 false（完整字段名）。 */
  shortKeys?: boolean
  /** 低于该级别的记录直接丢弃。默认 I（全部写出）。 */
  minLevel?: LogLevel
  /** 总开关。默认 true。 */
  enabled?: boolean
}

interface BufferedItem {
  entry: LogEntry
  lastTs: number
  count: number
  timestamps: number[]
}

function resolveBufferFormat(options: BufferOptions): ResolvedLineFormat {
  return resolveLineFormat({ format: options.format, shortKeys: options.shortKeys })
}

function dataKey(data: unknown): string | null {
  if (data === undefined) return null
  try {
    return JSON.stringify(data) ?? ''
  } catch {
    return `\0unserializable:${Math.random()}`
  }
}

/**
 * 仅当 level/module/event/scope/msg 相同，且两边都没有 traceId、spanId、taskPhase，
 * 且两边都没有 data 或 data 序列化完全相同，才允许合并。
 * event 与 scope 允许两边都是 undefined。
 */
function isSameAsLast(entry: LogEntry, last: BufferedItem): boolean {
  if (last.entry.level !== entry.level) return false
  if (last.entry.module !== entry.module) return false
  if (last.entry.event !== entry.event) return false
  if (last.entry.scope !== entry.scope) return false
  if (last.entry.owner !== entry.owner) return false
  if (last.entry.msg !== entry.msg) return false
  if (entry.traceId || entry.spanId || entry.taskPhase) return false
  if (last.entry.traceId || last.entry.spanId || last.entry.taskPhase) return false
  return dataKey(entry.data) === dataKey(last.entry.data)
}

export function createLogBuffer(options: BufferOptions) {
  const {
    thresholdLimit = 20,
    thresholdDelayMs = 5000,
    thresholdStringSize = 1000,
    sink,
    syncSink,
    realtime: initialRealtime = false,
    enabled: initialEnabled = true,
    minLevel: initialMinLevel = 'I',
  } = options
  const lineFormat = resolveBufferFormat(options)
  let list: BufferedItem[] = []
  let timer: ReturnType<typeof setTimeout> | undefined
  let realtime = initialRealtime
  let enabled = initialEnabled
  let minLevel: LogLevel = initialMinLevel
  let warnedNoSyncSink = false
  let writeFailedWarned = false
  let flushing: Promise<void> | undefined

  function formatBatch(batch: BufferedItem[]): string[] {
    return batch.map(({ entry, count, lastTs, timestamps }) => {
      if (count <= 1) return formatLine(entry, lineFormat)
      const merge: MergeInfo = { count, gapMs: Math.max(0, lastTs - entry.ts), occurredAt: timestamps }
      return formatLine(entry, lineFormat, merge)
    })
  }

  function warnMissingSyncSinkOnce() {
    if (warnedNoSyncSink) return
    warnedNoSyncSink = true
    // eslint-disable-next-line no-console
    console.error('[logger] 未提供 syncSink：flushSync()/realtime 无法保证同步落盘，已退化为异步写入。')
  }

  function warnWriteFailedOnce(err: unknown) {
    if (writeFailedWarned) return
    writeFailedWarned = true
    // eslint-disable-next-line no-console
    console.error('[logger] 写盘失败，记录已放回队列等待重试：', err)
  }

  function clearTimer() {
    if (timer) {
      clearTimeout(timer)
      timer = undefined
    }
  }

  function scheduleFlush(delayMs: number) {
    clearTimer()
    timer = setTimeout(() => void flush(), delayMs)
  }

  async function flush() {
    clearTimer()
    if (flushing) {
      await flushing
      if (list.length) await flush()
      return
    }
    if (!list.length) return
    const batch = list
    list = []
    // 延后调用 sink，确保同步抛错时 finally 也发生在 flushing 赋值之后。
    flushing = Promise.resolve()
      .then(() => sink(formatBatch(batch)))
      .then(() => { writeFailedWarned = false })
      .catch((err) => {
        warnWriteFailedOnce(err)
        list = batch.concat(list)
      })
      .finally(() => {
        flushing = undefined
        if (list.length && !timer) scheduleFlush(thresholdDelayMs)
      })
    await flushing
  }

  function flushSync() {
    clearTimer()
    if (!list.length) return
    const batch = list
    list = []
    const lines = formatBatch(batch)
    if (syncSink) {
      try {
        syncSink(lines)
        writeFailedWarned = false
      } catch (err) {
        warnWriteFailedOnce(err)
        list = batch.concat(list)
      }
    } else {
      warnMissingSyncSinkOnce()
      void sink(lines)
    }
  }

  function pushRealtime(entry: LogEntry) {
    const line = formatLine(entry, lineFormat)
    if (syncSink) {
      try {
        syncSink([line])
        writeFailedWarned = false
      } catch (err) {
        warnWriteFailedOnce(err)
        pushBuffered(entry)
      }
    } else {
      warnMissingSyncSinkOnce()
      void sink([line])
    }
  }

  function pushBuffered(entry: LogEntry) {
    const last = list[list.length - 1]
    if (last && isSameAsLast(entry, last)) {
      last.count += 1
      last.lastTs = entry.ts
      last.timestamps.push(entry.ts)
      return
    }
    list.push({ entry, lastTs: entry.ts, count: 1, timestamps: [entry.ts] })

    const content = entry.msg + JSON.stringify(entry.data ?? {})
    if (list.length > thresholdLimit || content.length > thresholdStringSize) {
      void flush()
      return
    }

    if (timer) clearTimeout(timer)
    timer = setTimeout(() => void flush(), thresholdDelayMs)
  }

  function push(entry: LogEntry) {
    if (!enabled || !shouldEmitLevel(entry.level, minLevel)) return
    if (realtime) pushRealtime(entry)
    else pushBuffered(entry)
  }

  function setRealtime(value?: boolean): boolean {
    const next = typeof value === 'boolean' ? value : !realtime
    if (next) flushSync()
    realtime = next
    return realtime
  }

  function getRealtime(): boolean {
    return realtime
  }

  function setEnabled(value?: boolean): boolean {
    const next = typeof value === 'boolean' ? value : !enabled
    if (!next) flushSync()
    enabled = next
    return enabled
  }

  function getEnabled(): boolean {
    return enabled
  }

  function getMinLevel(): LogLevel {
    return minLevel
  }

  function setMinLevel(level: LogLevel): LogLevel {
    minLevel = level
    return minLevel
  }

  return { push, flush, flushSync, setRealtime, getRealtime, setEnabled, getEnabled, getMinLevel, setMinLevel }
}
