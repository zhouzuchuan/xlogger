/**
 * 按本地日历日写 .xlog，超限后写 .N.xlog。
 * 文件能力全部由宿主注入，这里不引用 Node 或 React Native。
 */
import type { ReactNativeGzipFile, ReactNativeLogFs } from './types'

export const DEFAULT_MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024
export const DEFAULT_RETENTION_DAYS = 7
export const DEFAULT_MAX_DIRECTORY_BYTES = 50 * 1024 * 1024
const PARTIAL_SUFFIX = '.xlogz.partial'

export interface LogFileStoreOptions {
  logDirectory: string
  fs: ReactNativeLogFs
  gzipFile?: ReactNativeGzipFile
  filePrefix?: string
  maxFileSizeBytes?: number
  retentionDays?: number
  maxDirectoryBytes?: number
}

export interface MaintenanceOptions {
  retentionDays?: number
  maxDirectoryBytes?: number
  compressOld?: boolean
}

interface Shard {
  date: string
  index: number
  bytes: number
  path: string
}

interface ListedFile {
  name: string
  path: string
  size: number
  date: string
  index: number
  compressed: boolean
}

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

export function formatLocalDate(date = new Date()): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`
}

export function utf8Bytes(text: string): number {
  let bytes = 0
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i)
    if (code < 0x80) bytes += 1
    else if (code < 0x800) bytes += 2
    else if (code >= 0xd800 && code <= 0xdbff && text.charCodeAt(i + 1) >= 0xdc00 && text.charCodeAt(i + 1) <= 0xdfff) {
      bytes += 4
      i += 1
    } else bytes += 3
  }
  return bytes
}

function assertPrefix(filePrefix: string): void {
  if (typeof filePrefix !== 'string') throw new TypeError('filePrefix must be a string')
  if (/[\\/\0\r\n]|\.\./.test(filePrefix)) throw new Error('filePrefix contains invalid characters')
}

function joinPath(directory: string, name: string): string {
  if (directory.endsWith('/') || directory.endsWith('\\')) return directory + name
  const slash = directory.includes('\\') && !directory.includes('/') ? '\\' : '/'
  return `${directory}${slash}${name}`
}

function baseName(filePath: string): string {
  const slash = Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\'))
  return slash === -1 ? filePath : filePath.slice(slash + 1)
}

function isCalendarDate(dateStr: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr)
  if (!match) return false
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const date = new Date(year, month - 1, day)
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day
}

function shiftCalendarDays(dateStr: string, days: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr)
  if (!match) return dateStr
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
  date.setDate(date.getDate() + days)
  return formatLocalDate(date)
}

function shardFileName(prefix: string, date: string, index: number): string {
  return index === 0 ? `${prefix}${date}.xlog` : `${prefix}${date}.${index}.xlog`
}

function compressedFileName(name: string): string {
  return name.endsWith('.xlog') ? `${name.slice(0, -'.xlog'.length)}.xlogz` : `${name}.xlogz`
}

function parseListedName(name: string, prefix: string): { date: string; index: number; compressed: boolean } | null {
  if (!name.startsWith(prefix) || name.endsWith(PARTIAL_SUFFIX)) return null
  const rest = name.slice(prefix.length)
  const match = /^(\d{4}-\d{2}-\d{2})(?:\.(\d+))?\.(xlog|xlogz)$/.exec(rest)
  if (!match || !isCalendarDate(match[1])) return null
  const index = match[2] === undefined ? 0 : Number(match[2])
  if (!Number.isInteger(index) || index < 0) return null
  return { date: match[1], index, compressed: match[3] === 'xlogz' }
}

function isFile(item: { isFile?: () => boolean }): boolean {
  return typeof item.isFile === 'function' ? item.isFile() : true
}

export function createLogFileStore(options: LogFileStoreOptions) {
  const logDirectory = options.logDirectory
  const fsApi = options.fs
  const filePrefix = options.filePrefix ?? ''
  const maxFileSizeBytes = options.maxFileSizeBytes ?? DEFAULT_MAX_FILE_SIZE_BYTES
  const defaultRetentionDays = options.retentionDays ?? DEFAULT_RETENTION_DAYS
  const defaultMaxDirectoryBytes = options.maxDirectoryBytes ?? DEFAULT_MAX_DIRECTORY_BYTES
  assertPrefix(filePrefix)
  if (!logDirectory) throw new TypeError('logDirectory is required')

  let tail: Promise<void> = Promise.resolve()
  let dirReady = false
  let uncertainPath = ''
  let active: Shard | null = null

  function lock<T>(work: () => Promise<T>): Promise<T> {
    const run = tail.then(work, work)
    tail = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }

  function filePath(date: string, index: number): string {
    return joinPath(logDirectory, shardFileName(filePrefix, date, index))
  }

  async function readEntries(): Promise<ListedFile[]> {
    if (typeof fsApi.exists === 'function' && !(await fsApi.exists(logDirectory))) return []
    const items = await fsApi.readDir(logDirectory)
    const files: ListedFile[] = []
    for (const item of items) {
      if (!isFile(item)) continue
      const name = item.name || baseName(item.path)
      const parsed = parseListedName(name, filePrefix)
      if (!parsed) continue
      files.push({
        name,
        path: item.path,
        size: Number(item.size) || 0,
        date: parsed.date,
        index: parsed.index,
        compressed: parsed.compressed,
      })
    }
    files.sort((a, b) => a.date.localeCompare(b.date) || a.index - b.index || Number(a.compressed) - Number(b.compressed))
    return files
  }

  async function ensureDir(): Promise<void> {
    if (dirReady) return
    await fsApi.mkdir(logDirectory)
    dirReady = true
  }

  async function removePartialFiles(): Promise<void> {
    if (typeof fsApi.exists === 'function' && !(await fsApi.exists(logDirectory))) return
    const items = await fsApi.readDir(logDirectory)
    for (const item of items) {
      const name = item.name || baseName(item.path)
      if (!name.endsWith(PARTIAL_SUFFIX) || !isFile(item)) continue
      await fsApi.unlink(item.path).catch(() => undefined)
    }
  }

  function protectedPaths(files: ListedFile[]): Set<string> {
    const today = formatLocalDate()
    const paths = new Set<string>()
    if (active?.path && active.path !== uncertainPath) paths.add(active.path)
    const todayFiles = files.filter((file) => file.date === today)
    let maxIndex = -1
    for (const file of todayFiles) if (file.index > maxIndex) maxIndex = file.index
    if (maxIndex < 0) return paths
    const plain = todayFiles.find((file) => file.index === maxIndex && !file.compressed)
    if (!plain || plain.path === uncertainPath) return paths
    const bytes = active?.path === plain.path ? Math.max(active.bytes, plain.size) : plain.size
    if (bytes < maxFileSizeBytes) paths.add(plain.path)
    return paths
  }

  async function collapsePublishedPairs(files: ListedFile[], protect: Set<string>): Promise<ListedFile[]> {
    const grouped = new Map<string, { plain?: ListedFile; gzip?: ListedFile }>()
    for (const file of files) {
      const key = `${file.date}:${file.index}`
      const group = grouped.get(key) ?? {}
      if (file.compressed) group.gzip = file
      else group.plain = file
      grouped.set(key, group)
    }
    const removed = new Set<string>()
    for (const group of grouped.values()) {
      if (!group.plain || !group.gzip) continue
      const drop = protect.has(group.plain.path) ? group.gzip : group.plain
      await fsApi.unlink(drop.path).catch(() => undefined)
      removed.add(drop.path)
    }
    return files.filter((file) => !removed.has(file.path))
  }

  async function enforceLimits(reserveBytes: number, retentionDays: number, maxDirectoryBytes: number): Promise<void> {
    await removePartialFiles()
    let files = await collapsePublishedPairs(await readEntries(), protectedPaths(await readEntries()))
    const protect = protectedPaths(files)
    const cutoff = shiftCalendarDays(formatLocalDate(), -retentionDays)
    for (const file of files) {
      if (file.date > cutoff || protect.has(file.path)) continue
      await fsApi.unlink(file.path).catch(() => undefined)
      file.size = 0
    }
    files = files.filter((file) => file.size > 0 && (file.date > cutoff || protect.has(file.path)))
    let total = files.reduce((sum, file) => sum + file.size, 0)
    for (const file of files) {
      if (total + reserveBytes <= maxDirectoryBytes) break
      if (protect.has(file.path)) continue
      await fsApi.unlink(file.path).catch(() => undefined)
      total -= file.size
      file.size = 0
    }
    if (total + reserveBytes > maxDirectoryBytes) throw new Error('LOG_DIRECTORY_CAPACITY')
  }

  async function selectResume(): Promise<Shard> {
    const today = formatLocalDate()
    const files = await readEntries()
    let maxIndex = -1
    for (const file of files) {
      if (file.date === today && file.index > maxIndex) maxIndex = file.index
    }
    if (maxIndex < 0) return { date: today, index: 0, bytes: 0, path: filePath(today, 0) }
    const plain = files.find((file) => file.date === today && file.index === maxIndex && !file.compressed)
    if (plain && plain.path !== uncertainPath) {
      const bytes = active?.path === plain.path ? Math.max(active.bytes, plain.size) : plain.size
      if (bytes < maxFileSizeBytes) return { date: today, index: maxIndex, bytes, path: plain.path }
    }
    return { date: today, index: maxIndex + 1, bytes: 0, path: filePath(today, maxIndex + 1) }
  }

  async function writeLines(lines: string[]): Promise<void> {
    if (!lines.length) return
    const text = `${lines.join('\n')}\n`
    const bytes = utf8Bytes(text)
    await ensureDir()
    await enforceLimits(0, defaultRetentionDays, defaultMaxDirectoryBytes)
    let target = await selectResume()
    if (target.path === uncertainPath || (target.bytes > 0 && target.bytes + bytes > maxFileSizeBytes)) {
      target = { date: target.date, index: target.index + 1, bytes: 0, path: filePath(target.date, target.index + 1) }
    }
    active = target
    try {
      await enforceLimits(bytes, defaultRetentionDays, defaultMaxDirectoryBytes)
    } catch (error) {
      if (error instanceof Error && error.message === 'LOG_DIRECTORY_CAPACITY') throw error
      throw new Error('日志写入失败')
    }
    try {
      await fsApi.appendFile(target.path, text, 'utf8')
    } catch {
      uncertainPath = target.path
      throw new Error('日志写入失败')
    }
    uncertainPath = ''
    active = { ...target, bytes: target.bytes + bytes }
  }

  async function compressClosed(): Promise<void> {
    const gzipFile = options.gzipFile
    const moveFile = fsApi.moveFile
    if (!gzipFile || !moveFile) throw new Error('压缩已关闭分片需要宿主提供 gzipFile 和 moveFile')
    const files = await readEntries()
    const protect = protectedPaths(files)
    for (const file of files) {
      if (file.compressed || protect.has(file.path)) continue
      const finalPath = joinPath(logDirectory, compressedFileName(file.name))
      const tempPath = `${finalPath}.partial`
      try {
        await gzipFile(file.path, tempPath)
        const written = (await readEntriesRaw()).find((item) => item.path === tempPath || item.name === baseName(tempPath))
        if (!written || !isFile(written) || !(Number(written.size) > 0)) throw new Error('压缩结果不可用')
        await moveFile(tempPath, finalPath)
      } catch {
        await fsApi.unlink(tempPath).catch(() => undefined)
        throw new Error('日志压缩失败')
      }
      await fsApi.unlink(file.path).catch(() => undefined)
    }
  }

  async function readEntriesRaw(): Promise<Array<{ name: string; path: string; size: number; isFile?: () => boolean }>> {
    if (typeof fsApi.exists === 'function' && !(await fsApi.exists(logDirectory))) return []
    return fsApi.readDir(logDirectory)
  }

  async function listExportable(retentionDays: number): Promise<string[]> {
    await removePartialFiles()
    const files = await collapsePublishedPairs(await readEntries(), protectedPaths(await readEntries()))
    const cutoff = shiftCalendarDays(formatLocalDate(), -retentionDays)
    return files.filter((file) => file.date > cutoff).map((file) => file.path)
  }

  return {
    writeLines(lines: string[]) {
      return lock(() => writeLines(lines))
    },
    runMaintenance(request: MaintenanceOptions = {}) {
      return lock(async () => {
        await ensureDir()
        await enforceLimits(0, request.retentionDays ?? defaultRetentionDays, request.maxDirectoryBytes ?? defaultMaxDirectoryBytes)
        if (request.compressOld) await compressClosed()
      })
    },
    listLogFiles(retentionDays?: number) {
      return lock(() => listExportable(retentionDays ?? defaultRetentionDays))
    },
  }
}
