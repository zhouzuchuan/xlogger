/**
 * 按本地日历日写 .xlog，超限后写 .N.xlog。
 * 文件能力全部由宿主注入，这里不引用 Node 或 React Native。
 */
import type { ReactNativeGzipFile, ReactNativeLogFs } from './types'

export const DEFAULT_MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024
export const DEFAULT_RETENTION_DAYS = 7
export const DEFAULT_MAX_DIRECTORY_BYTES = 50 * 1024 * 1024
const PARTIAL_MARKER = '.xlogz.partial'
const MIN_GZIP_BYTES = 20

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
  legacy: boolean
}

interface DirSnapshot {
  files: ListedFile[]
  partials: Array<{ path: string; size: number }>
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

function assertByteLimit(name: string, value: number): void {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new TypeError(`${name} must be a finite number >= 0`)
  }
}

function assertRetentionDays(value: number): void {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    throw new TypeError('retentionDays must be an integer >= 0')
  }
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

function parseStem(stem: string): { date: string; index: number } | null {
  const match = /^(\d{4}-\d{2}-\d{2})(?:\.(\d+))?$/.exec(stem)
  if (!match || !isCalendarDate(match[1])) return null
  const index = match[2] === undefined ? 0 : Number(match[2])
  if (!Number.isInteger(index) || index < 0) return null
  return { date: match[1], index }
}

function isOwnPartial(name: string, prefix: string): boolean {
  if (!name.startsWith(prefix) || !name.endsWith(PARTIAL_MARKER)) return false
  const stem = name.slice(prefix.length, name.length - PARTIAL_MARKER.length)
  return parseStem(stem) !== null
}

function parseListedName(name: string, prefix: string): { date: string; index: number; compressed: boolean; legacy: boolean } | null {
  if (!name.startsWith(prefix) || name.endsWith(PARTIAL_MARKER)) return null
  const rest = name.slice(prefix.length)
  const match = /^(\d{4}-\d{2}-\d{2})(?:\.(\d+))?\.(xlog|xlogz|log)$/.exec(rest)
  if (!match || !isCalendarDate(match[1])) return null
  const index = match[2] === undefined ? 0 : Number(match[2])
  if (!Number.isInteger(index) || index < 0) return null
  return { date: match[1], index, compressed: match[3] === 'xlogz', legacy: match[3] === 'log' }
}

function isFile(item: { isFile?: () => boolean }): boolean {
  return typeof item.isFile === 'function' ? item.isFile() : true
}

function fileSize(item: { size: number }): number {
  const size = Number(item.size)
  return Number.isFinite(size) && size > 0 ? size : 0
}

function decodeBase64(input: string): number[] {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
  const bytes: number[] = []
  let buffer = 0
  let bits = 0
  for (let i = 0; i < input.length; i += 1) {
    const char = input.charCodeAt(i)
    if (char === 61) break
    if (char === 9 || char === 10 || char === 13 || char === 32) continue
    const value = alphabet.indexOf(input.charAt(i))
    if (value < 0) return []
    buffer = (buffer << 6) | value
    bits += 6
    if (bits >= 8) {
      bits -= 8
      bytes.push((buffer >> bits) & 0xff)
    }
  }
  return bytes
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
  assertByteLimit('maxFileSizeBytes', maxFileSizeBytes)
  assertRetentionDays(defaultRetentionDays)
  assertByteLimit('maxDirectoryBytes', defaultMaxDirectoryBytes)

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

  function requireCompressTools(): void {
    if (typeof options.gzipFile !== 'function' || typeof fsApi.moveFile !== 'function' || typeof fsApi.read !== 'function') {
      throw new Error('压缩已关闭分片需要宿主提供 gzipFile、moveFile 和 read')
    }
  }

  async function readSnapshot(): Promise<DirSnapshot> {
    if (typeof fsApi.exists === 'function' && !(await fsApi.exists(logDirectory))) {
      return { files: [], partials: [] }
    }
    const items = await fsApi.readDir(logDirectory)
    const files: ListedFile[] = []
    const partials: Array<{ path: string; size: number }> = []
    for (const item of items) {
      if (!isFile(item)) continue
      const name = item.name || baseName(item.path)
      if (isOwnPartial(name, filePrefix)) {
        partials.push({ path: item.path, size: fileSize(item) })
        continue
      }
      const parsed = parseListedName(name, filePrefix)
      if (!parsed) continue
      files.push({
        name,
        path: item.path,
        size: fileSize(item),
        date: parsed.date,
        index: parsed.index,
        compressed: parsed.compressed,
        legacy: parsed.legacy,
      })
    }
    files.sort((a, b) => a.date.localeCompare(b.date) || a.index - b.index || Number(a.compressed) - Number(b.compressed) || Number(a.legacy) - Number(b.legacy))
    return { files, partials }
  }

  async function ensureDir(): Promise<void> {
    if (dirReady) return
    await fsApi.mkdir(logDirectory)
    dirReady = true
  }

  async function confirmedGone(filePath: string): Promise<boolean> {
    try {
      await fsApi.unlink(filePath)
      return true
    } catch {
      if (typeof fsApi.exists !== 'function') return false
      try {
        return !(await fsApi.exists(filePath))
      } catch {
        return false
      }
    }
  }

  async function deleteOwnPartials(partials: Array<{ path: string; size: number }>): Promise<number> {
    let stuck = 0
    for (const partial of partials) {
      if (await confirmedGone(partial.path)) continue
      stuck += partial.size
    }
    return stuck
  }

  function protectedPaths(files: ListedFile[]): Set<string> {
    const today = formatLocalDate()
    const paths = new Set<string>()
    if (active?.path && active.path !== uncertainPath) paths.add(active.path)
    const todayFiles = files.filter((file) => file.date === today && !file.legacy && !file.compressed)
    let maxIndex = -1
    for (const file of todayFiles) if (file.index > maxIndex) maxIndex = file.index
    if (maxIndex < 0) return paths
    const plain = todayFiles.find((file) => file.index === maxIndex)
    if (!plain || plain.path === uncertainPath) return paths
    const bytes = active?.path === plain.path ? Math.max(active.bytes, plain.size) : plain.size
    if (bytes < maxFileSizeBytes) paths.add(plain.path)
    return paths
  }

  async function gzipBytesUsable(filePath: string): Promise<boolean> {
    if (typeof fsApi.read !== 'function') return false
    try {
      const encoded = await fsApi.read(filePath, MIN_GZIP_BYTES, 0, 'base64')
      const bytes = decodeBase64(typeof encoded === 'string' ? encoded : '')
      return bytes.length >= MIN_GZIP_BYTES && bytes[0] === 0x1f && bytes[1] === 0x8b && bytes[2] === 0x08
    } catch {
      return false
    }
  }

  async function collapsePairs(files: ListedFile[], protect: Set<string>): Promise<ListedFile[]> {
    const grouped = new Map<string, { plain?: ListedFile; gzip?: ListedFile }>()
    for (const file of files) {
      if (file.legacy) continue
      const key = `${file.date}:${file.index}`
      const group = grouped.get(key) ?? {}
      if (file.compressed) group.gzip = file
      else group.plain = file
      grouped.set(key, group)
    }
    const removed = new Set<string>()
    for (const group of grouped.values()) {
      if (!group.plain || !group.gzip) continue
      if (protect.has(group.plain.path)) {
        if (await confirmedGone(group.gzip.path)) removed.add(group.gzip.path)
        continue
      }
      if (!(await gzipBytesUsable(group.gzip.path))) continue
      if (await confirmedGone(group.plain.path)) removed.add(group.plain.path)
    }
    return files.filter((file) => !removed.has(file.path))
  }

  async function applyLimits(files: ListedFile[], reserveBytes: number, retentionDays: number, maxDirectoryBytes: number, stuckBytes: number): Promise<ListedFile[]> {
    assertByteLimit('maxDirectoryBytes', maxDirectoryBytes)
    assertRetentionDays(retentionDays)
    const protect = protectedPaths(files)
    let current = await collapsePairs(files, protect)
    const cutoff = shiftCalendarDays(formatLocalDate(), -retentionDays)
    const aged: ListedFile[] = []
    for (const file of current) {
      if (file.date > cutoff || protect.has(file.path)) {
        aged.push(file)
        continue
      }
      if (!(await confirmedGone(file.path))) aged.push(file)
    }
    let total = stuckBytes
    for (const file of aged) total += file.size
    const remain: ListedFile[] = []
    for (const file of aged) {
      if (protect.has(file.path) || total + reserveBytes <= maxDirectoryBytes) {
        remain.push(file)
        continue
      }
      if (await confirmedGone(file.path)) {
        total -= file.size
        continue
      }
      remain.push(file)
    }
    if (total + reserveBytes > maxDirectoryBytes) throw new Error('LOG_DIRECTORY_CAPACITY')
    return remain
  }

  function selectResume(files: ListedFile[]): Shard {
    const today = formatLocalDate()
    let maxIndex = -1
    for (const file of files) {
      if (file.date === today && !file.legacy && !file.compressed && file.index > maxIndex) maxIndex = file.index
    }
    if (maxIndex < 0) return { date: today, index: 0, bytes: 0, path: filePath(today, 0) }
    const plain = files.find((file) => file.date === today && !file.legacy && !file.compressed && file.index === maxIndex)
    if (plain && plain.path !== uncertainPath) {
      const bytes = active?.path === plain.path ? Math.max(active.bytes, plain.size) : plain.size
      if (bytes < maxFileSizeBytes) return { date: today, index: maxIndex, bytes, path: plain.path }
    }
    return { date: today, index: maxIndex + 1, bytes: 0, path: filePath(today, maxIndex + 1) }
  }

  async function usableGzipPaths(files: ListedFile[]): Promise<Set<string>> {
    const usable = new Set<string>()
    for (const file of files) {
      if (file.compressed && (await gzipBytesUsable(file.path))) usable.add(file.path)
    }
    return usable
  }

  function logicalFiles(files: ListedFile[], protect: Set<string>, usable: Set<string>): ListedFile[] {
    const grouped = new Map<string, { plain?: ListedFile; gzip?: ListedFile }>()
    for (const file of files) {
      if (file.legacy) continue
      const key = `${file.date}:${file.index}`
      const group = grouped.get(key) ?? {}
      if (file.compressed) group.gzip = file
      else group.plain = file
      grouped.set(key, group)
    }
    const hidden = new Set<string>()
    for (const group of grouped.values()) {
      if (!group.plain || !group.gzip) continue
      if (protect.has(group.plain.path) || !usable.has(group.gzip.path)) hidden.add(group.gzip.path)
      else hidden.add(group.plain.path)
    }
    return files.filter((file) => !hidden.has(file.path))
  }

  async function writeLines(lines: string[]): Promise<void> {
    if (!lines.length) return
    const text = `${lines.join('\n')}\n`
    const bytes = utf8Bytes(text)
    await ensureDir()
    const snapshot = await readSnapshot()
    const stuckBytes = await deleteOwnPartials(snapshot.partials)
    let files = await applyLimits(snapshot.files, 0, defaultRetentionDays, defaultMaxDirectoryBytes, stuckBytes)
    let target = selectResume(files)
    if (target.path === uncertainPath || (target.bytes > 0 && target.bytes + bytes > maxFileSizeBytes)) {
      target = { date: target.date, index: target.index + 1, bytes: 0, path: filePath(target.date, target.index + 1) }
    }
    active = target
    try {
      await applyLimits(files, bytes, defaultRetentionDays, defaultMaxDirectoryBytes, stuckBytes)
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
    requireCompressTools()
    const snapshot = await readSnapshot()
    const protect = protectedPaths(snapshot.files)
    const gzipFile = options.gzipFile as ReactNativeGzipFile
    for (const file of snapshot.files) {
      if (file.legacy || file.compressed || protect.has(file.path)) continue
      const finalPath = joinPath(logDirectory, compressedFileName(file.name))
      const tempPath = `${finalPath}.partial`
      try {
        await gzipFile(file.path, tempPath)
        if (!(await gzipBytesUsable(tempPath))) throw new Error('压缩结果不可用')
        await fsApi.moveFile!(tempPath, finalPath)
        if (!(await gzipBytesUsable(finalPath))) {
          await fsApi.unlink(finalPath).catch(() => undefined)
          throw new Error('压缩结果不可用')
        }
      } catch {
        await fsApi.unlink(tempPath).catch(() => undefined)
        throw new Error('日志压缩失败')
      }
      await confirmedGone(file.path)
    }
  }

  async function listExportable(retentionDays: number): Promise<string[]> {
    assertRetentionDays(retentionDays)
    const snapshot = await readSnapshot()
    const protect = protectedPaths(snapshot.files)
    const usable = await usableGzipPaths(snapshot.files)
    const cutoff = shiftCalendarDays(formatLocalDate(), -retentionDays)
    return logicalFiles(snapshot.files, protect, usable)
      .filter((file) => file.date > cutoff)
      .map((file) => file.path)
  }

  return {
    writeLines(lines: string[]) {
      return lock(() => writeLines(lines))
    },
    runMaintenance(request: MaintenanceOptions = {}) {
      return lock(async () => {
        const retentionDays = request.retentionDays ?? defaultRetentionDays
        const maxDirectoryBytes = request.maxDirectoryBytes ?? defaultMaxDirectoryBytes
        assertRetentionDays(retentionDays)
        assertByteLimit('maxDirectoryBytes', maxDirectoryBytes)
        if (request.compressOld) requireCompressTools()
        await ensureDir()
        const snapshot = await readSnapshot()
        const stuckBytes = await deleteOwnPartials(snapshot.partials)
        await applyLimits(snapshot.files, 0, retentionDays, maxDirectoryBytes, stuckBytes)
        if (request.compressOld) await compressClosed()
      })
    },
    listLogFiles(retentionDays?: number) {
      return lock(() => listExportable(retentionDays ?? defaultRetentionDays))
    },
  }
}
