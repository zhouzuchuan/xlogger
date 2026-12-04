/**
 * 按本地日历日分文件，单文件超限后滚动分片。
 *
 * 默认使用 XLogger 专属后缀 `.xlog`。前缀与后缀可配置：
 *
 *   2026-11-27.xlog
 *   2026-11-27.1.xlog
 *   main-2026-11-27.mylog
 *
 * 压缩默认关闭。显式开启后，非当天未压缩文件换成单后缀 `.xlogz`
 * （例如 `2026-11-27.xlog` -> `2026-11-27.xlogz`，`main-2026-11-27.mylog` -> `main-2026-11-27.xlogz`）。
 * 默认命名仍兼容历史 `.log` / `.log.gz` / `.xlog.gz`。
 *
 * 异步 sink 走 fs.promises，目录创建标记和当前分片字节数留在内存里。
 * 只有第一次定位某个日历日的分片时才 statSync 一次。
 */
import * as fs from 'node:fs'
import * as path from 'node:path'
import * as zlib from 'node:zlib'
import { XLOG_COMPRESSED_EXT, XLOG_FILE_EXT } from '@xlogger/core'

export type LogFileExtension = '.xlog' | '.log'

export interface FileSinkOptions {
  /** 日志根目录，通常是 Electron app.getPath('logs')。 */
  logDirectory: string
  /** 单文件大小上限（字节）。默认 20MB。超过后滚动到下一个分片。 */
  maxFileSizeBytes?: number
  /** 文件名前缀，默认空字符串。拒绝 `/`、`\`、NUL、`..` 和换行。 */
  filePrefix?: string
  /** 日志文件后缀，默认 '.xlog'。'xlog' 会规范成 '.xlog'。 */
  fileExtension?: string
  /** 压缩后的单后缀，默认 '.xlogz'。规范化规则与 fileExtension 相同。 */
  compressedExtension?: string
}

interface ShardState {
  date: string
  index: number
  currentBytes: number
}

export interface ParsedLogFileName {
  dateStr: string
  /** 本地日历日零点的时间戳。 */
  timestamp: number
  /** 0 表示没有额外序号。 */
  shardIndex: number
  /** 命中的后缀，例如 '.xlog'、'.log'、'.xlogz' 或自定义 '.mylog'。 */
  extension: string
  isGzip: boolean
}

export interface ParseLogFileNameOptions {
  filePrefix?: string
  fileExtension?: string
  compressedExtension?: string
}

interface ResolvedLogNames {
  filePrefix: string
  fileExtension: string
  compressedExtension: string
  /** 默认 `.xlog` 时额外识别历史 `.log` / `.log.gz` / `.xlog.gz`。 */
  recognizeLegacy: boolean
}

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

/** 本地日历日 YYYY-MM-DD。不用 toISOString，避免 UTC 把凌晨写成昨天。 */
export function formatLocalDate(date = new Date()): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`
}

function todayStr(): string {
  return formatLocalDate()
}

/** 本地日历日零点。非法日期返回 null。 */
export function localDateStartMs(dateStr: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr)
  if (!match) return null
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const date = new Date(year, month - 1, day)
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null
  return date.getTime()
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function normalizeExtension(extension: string, optionName: string): string {
  if (typeof extension !== 'string') throw new TypeError(`${optionName} must be a string`)
  if (extension.length === 0) throw new Error(`${optionName} must be non-empty`)
  const normalized = extension.startsWith('.') ? extension : `.${extension}`
  if (normalized.length < 2) throw new Error(`${optionName} must be non-empty`)
  if (/[\\/\0\s]|\.\./.test(normalized)) throw new Error(`${optionName} contains invalid characters`)
  return normalized
}

function resolveLogFileNames(options?: ParseLogFileNameOptions): ResolvedLogNames {
  const filePrefix = options?.filePrefix ?? ''
  if (typeof filePrefix !== 'string') throw new TypeError('filePrefix must be a string')
  if (/[\\/\0\r\n]|\.\./.test(filePrefix)) throw new Error('filePrefix contains invalid characters')
  const fileExtension = normalizeExtension(options?.fileExtension ?? XLOG_FILE_EXT, 'fileExtension')
  const compressedExtension = normalizeExtension(options?.compressedExtension ?? XLOG_COMPRESSED_EXT, 'compressedExtension')
  return {
    filePrefix,
    fileExtension,
    compressedExtension,
    recognizeLegacy: fileExtension === XLOG_FILE_EXT,
  }
}

function classifySuffix(suffix: string, naming: ResolvedLogNames): { extension: string; isGzip: boolean } | null {
  const { fileExtension, compressedExtension, recognizeLegacy } = naming
  if (suffix === `${fileExtension}.gz`) return { extension: fileExtension, isGzip: true }
  if (suffix === compressedExtension && suffix !== fileExtension) return { extension: compressedExtension, isGzip: true }
  if (suffix === fileExtension) return { extension: fileExtension, isGzip: false }
  if (!recognizeLegacy) return null
  if (suffix === '.log.gz') return { extension: '.log', isGzip: true }
  if (suffix === '.log') return { extension: '.log', isGzip: false }
  return null
}

export function parseLogFileName(fileName: string, options?: ParseLogFileNameOptions): ParsedLogFileName | null {
  const naming = resolveLogFileNames(options)
  const base = path.basename(fileName)
  const match = new RegExp(`^${escapeRegExp(naming.filePrefix)}(\\d{4}-\\d{2}-\\d{2})(?:\\.(\\d+))?(\\..+)$`).exec(base)
  if (!match) return null
  const dateStr = match[1]
  const timestamp = localDateStartMs(dateStr)
  if (timestamp === null) return null
  const shardIndex = match[2] === undefined ? 0 : Number(match[2])
  if (!Number.isInteger(shardIndex) || shardIndex < 0) return null
  const classified = classifySuffix(match[3], naming)
  if (!classified) return null
  return {
    dateStr,
    timestamp,
    shardIndex,
    extension: classified.extension,
    isGzip: classified.isGzip,
  }
}

/** 解析失败时返回 NaN。 */
export function parseLogFileDate(fileName: string, options?: ParseLogFileNameOptions): number {
  return parseLogFileName(fileName, options)?.timestamp ?? Number.NaN
}

function shardFileName(date: string, index: number, prefix: string, ext: string): string {
  return index === 0 ? `${prefix}${date}${ext}` : `${prefix}${date}.${index}${ext}`
}

function findLatestExistingShardIndex(dir: string, date: string, prefix: string, ext: string): number {
  let index = 0
  try {
    while (fs.existsSync(path.join(dir, shardFileName(date, index + 1, prefix, ext)))) index += 1
  } catch {
    // 目录还不存在时从 0 号分片开始。
  }
  return index
}

export function createFileSink(options: FileSinkOptions) {
  const { logDirectory, maxFileSizeBytes = 20 * 1024 * 1024 } = options
  const { filePrefix, fileExtension } = resolveLogFileNames(options)
  let state: ShardState | null = null
  let dirEnsured = false

  async function ensureDirAsync(): Promise<void> {
    if (dirEnsured) return
    await fs.promises.mkdir(logDirectory, { recursive: true })
    dirEnsured = true
  }

  function ensureDirSync(): void {
    if (dirEnsured) return
    fs.mkdirSync(logDirectory, { recursive: true })
    dirEnsured = true
  }

  function ensureState(): ShardState {
    const date = todayStr()
    if (state && state.date === date) return state
    const index = findLatestExistingShardIndex(logDirectory, date, filePrefix, fileExtension)
    const filePath = path.join(logDirectory, shardFileName(date, index, filePrefix, fileExtension))
    let currentBytes = 0
    try {
      currentBytes = fs.statSync(filePath).size
    } catch {
      currentBytes = 0
    }
    state = { date, index, currentBytes }
    return state
  }

  function currentFilePath(shard: ShardState): string {
    return path.join(logDirectory, shardFileName(shard.date, shard.index, filePrefix, fileExtension))
  }

  function prepareWrite(lines: string[]): { filePath: string; content: string } {
    const shard = ensureState()
    const body = `${lines.join('\n')}\n`
    const bodyBytes = Buffer.byteLength(body, 'utf-8')
    const overSize = shard.currentBytes + bodyBytes > maxFileSizeBytes
    // 当前分片还是空的时候，单批内容再大也先写进去，避免空转滚动。
    if (overSize && shard.currentBytes > 0) {
      shard.index += 1
      shard.currentBytes = 0
    }
    shard.currentBytes += bodyBytes
    return { filePath: currentFilePath(shard), content: body }
  }

  async function sink(lines: string[]): Promise<void> {
    if (!lines.length) return
    await ensureDirAsync()
    const { filePath, content } = prepareWrite(lines)
    await fs.promises.appendFile(filePath, content, 'utf-8')
  }

  function sinkSync(lines: string[]): void {
    if (!lines.length) return
    ensureDirSync()
    const { filePath, content } = prepareWrite(lines)
    fs.appendFileSync(filePath, content, 'utf-8')
  }

  return { sink, sinkSync }
}

export interface CleanupOptions {
  logDirectory: string
  /** 保留天数，超出后删除。默认 14。按文件名里的本地日历日计算，不看 mtime。 */
  retentionDays?: number
  /** 是否压缩非当天、尚未压缩的日志。默认 false。 */
  compressOld?: boolean
  /** 只处理此前缀的文件，默认空字符串。 */
  filePrefix?: string
  /** 未压缩后缀，默认 '.xlog'。 */
  fileExtension?: string
  /** 压缩后的单后缀，默认 '.xlogz'。 */
  compressedExtension?: string
}

interface CleanupPlanItem {
  action: 'delete' | 'compress'
  filePath: string
  extension: string
  compressedExtension: string
}

function planCleanup(options: CleanupOptions, files: string[]): CleanupPlanItem[] {
  const naming = resolveLogFileNames(options)
  const { logDirectory, retentionDays = 14, compressOld = false } = options
  const today = todayStr()
  const deadline = Date.now() - retentionDays * 24 * 60 * 60 * 1000
  const plan: CleanupPlanItem[] = []
  for (const file of files) {
    const parsed = parseLogFileName(file, naming)
    if (!parsed) continue
    const filePath = path.join(logDirectory, path.basename(file))
    if (parsed.timestamp < deadline) {
      plan.push({ action: 'delete', filePath, extension: parsed.extension, compressedExtension: naming.compressedExtension })
      continue
    }
    if (compressOld && parsed.dateStr !== today && !parsed.isGzip) {
      plan.push({ action: 'compress', filePath, extension: parsed.extension, compressedExtension: naming.compressedExtension })
    }
  }
  return plan
}

function compressedPathFor(filePath: string, extension: string, compressedExtension: string): string {
  if (extension && filePath.endsWith(extension)) return filePath.slice(0, -extension.length) + compressedExtension
  return filePath + compressedExtension
}

function compressFileSync(filePath: string, extension: string, compressedExtension: string): void {
  const finalCompressed = compressedPathFor(filePath, extension, compressedExtension)
  const partial = `${finalCompressed}.partial`
  try {
    const compressed = zlib.gzipSync(fs.readFileSync(filePath))
    fs.writeFileSync(partial, compressed)
    fs.renameSync(partial, finalCompressed)
    if (finalCompressed !== filePath) fs.unlinkSync(filePath)
  } catch {
    try {
      fs.unlinkSync(partial)
    } catch {
      // 临时文件可能还没创建出来。
    }
  }
}

async function compressFile(filePath: string, extension: string, compressedExtension: string): Promise<void> {
  const finalCompressed = compressedPathFor(filePath, extension, compressedExtension)
  const partial = `${finalCompressed}.partial`
  try {
    await new Promise<void>((resolve, reject) => {
      const input = fs.createReadStream(filePath)
      const gzip = zlib.createGzip()
      const output = fs.createWriteStream(partial)
      let settled = false
      const fail = (err: Error) => {
        if (settled) return
        settled = true
        input.destroy()
        gzip.destroy()
        output.destroy()
        reject(err)
      }
      input.on('error', fail)
      gzip.on('error', fail)
      output.on('error', fail)
      output.on('finish', () => {
        if (settled) return
        settled = true
        resolve()
      })
      input.pipe(gzip).pipe(output)
    })
    await fs.promises.rename(partial, finalCompressed)
    if (finalCompressed !== filePath) await fs.promises.unlink(filePath)
  } catch {
    await fs.promises.unlink(partial).catch(() => undefined)
  }
}

/**
 * 异步清理并按需流式压缩历史日志。
 * 压缩先写 `*.partial`，完成后再改成目标单后缀并删除原文，避免崩溃留下半截文件。
 * compressOld 默认 false。
 */
export async function cleanupAndCompressOldLogs(options: CleanupOptions): Promise<void> {
  let files: string[]
  try {
    files = await fs.promises.readdir(options.logDirectory)
  } catch {
    return
  }
  for (const item of planCleanup(options, files)) {
    if (item.action === 'delete') {
      await fs.promises.unlink(item.filePath).catch(() => undefined)
    } else {
      await compressFile(item.filePath, item.extension, item.compressedExtension)
    }
  }
}

/** 同步版本。启动路径请用异步的 `cleanupAndCompressOldLogs`。 */
export function cleanupAndCompressOldLogsSync(options: CleanupOptions): void {
  let files: string[]
  try {
    files = fs.readdirSync(options.logDirectory)
  } catch {
    return
  }
  for (const item of planCleanup(options, files)) {
    if (item.action === 'delete') {
      try {
        fs.unlinkSync(item.filePath)
      } catch {
        // 单个文件失败不影响其余清理。
      }
    } else {
      compressFileSync(item.filePath, item.extension, item.compressedExtension)
    }
  }
}

/** 启动时调用一次：删除过期分片。compressOld 默认 false，显式开启后才压缩非当天日志。 */
export async function runStartupLogMaintenance(options: CleanupOptions): Promise<void> {
  await cleanupAndCompressOldLogs(options)
}
