const assert = require('node:assert/strict')
const fs = require('node:fs')
const fsp = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { test } = require('node:test')
const zlib = require('node:zlib')
const { pipeline } = require('node:stream/promises')

const {
  DEFAULT_MAX_DIRECTORY_BYTES,
  DEFAULT_MAX_FILE_SIZE_BYTES,
  DEFAULT_RETENTION_DAYS,
  createReactNativeLoggerHub,
  formatLocalDate,
} = require('../dist/index.js')
const { parseLineWithMeta } = require('../../core/dist/pure.js')

function shiftDate(days) {
  const today = formatLocalDate()
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(today)
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
  date.setDate(date.getDate() + days)
  return formatLocalDate(date)
}

function createMemoryFs(root = '/logs') {
  const files = new Map()
  const dirs = new Set([root])
  const api = {
    files,
    async mkdir(dir) {
      dirs.add(dir)
    },
    async exists(filePath) {
      return dirs.has(filePath) || files.has(filePath)
    },
    async readDir(dir) {
      const prefix = dir.endsWith('/') ? dir : `${dir}/`
      const found = []
      for (const [filePath, body] of files) {
        if (!filePath.startsWith(prefix)) continue
        const name = filePath.slice(prefix.length)
        if (!name || name.includes('/')) continue
        found.push({ name, path: filePath, size: body.length, isFile: () => true })
      }
      return found
    },
    async appendFile(filePath, contents) {
      const next = Buffer.from(String(contents), 'utf8')
      const prev = files.get(filePath) || Buffer.alloc(0)
      files.set(filePath, Buffer.concat([prev, next]))
    },
    async unlink(filePath) {
      files.delete(filePath)
    },
    async moveFile(source, dest) {
      const body = files.get(source)
      if (!body) throw new Error('missing')
      files.set(dest, body)
      files.delete(source)
    },
  }
  return api
}

function readAll(memory, root = '/logs') {
  return [...memory.files.entries()]
    .filter(([filePath]) => filePath.startsWith(`${root}/`))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([filePath, body]) => ({ filePath, text: body.toString('utf8'), size: body.length }))
}

function messages(text) {
  return text
    .split('\n')
    .filter(Boolean)
    .map((line) => parseLineWithMeta(line).entry)
}

function hub(memory, extra = {}) {
  return createReactNativeLoggerHub({
    logDirectory: '/logs',
    fs: memory,
    buffer: { maxCount: 50, flushIntervalMs: 200, maxLineLength: 100000 },
    ...extra,
  })
}

test('defaults are the mobile shard, retention and quota', () => {
  assert.equal(DEFAULT_MAX_FILE_SIZE_BYTES, 5 * 1024 * 1024)
  assert.equal(DEFAULT_RETENTION_DAYS, 7)
  assert.equal(DEFAULT_MAX_DIRECTORY_BYTES, 50 * 1024 * 1024)
})

test('reuses a module logger and writes short-key v2 with an explicit traceId', async () => {
  const memory = createMemoryFs()
  const loggerHub = hub(memory)
  const first = loggerHub.getModuleLogger('APP', 'init')
  const second = loggerHub.getModuleLogger('APP', 'init')
  assert.equal(first, second)
  assert.notEqual(first, loggerHub.getModuleLogger('APP'))
  const traceId = 'abc123abc123abc123abc123abc123ab'
  first.info('app.start', '应用启动', { hasValue: '是' }, traceId)
  await loggerHub.flush()
  const written = readAll(memory)
  assert.equal(written.length, 1)
  assert.equal(written[0].filePath, `/logs/${formatLocalDate()}.xlog`)
  assert.equal(written[0].size, Buffer.byteLength(written[0].text))
  assert.notEqual(written[0].text.length, written[0].size)
  const entry = messages(written[0].text)[0]
  assert.equal(entry.schemaVersion, 2)
  assert.equal(entry.module, 'APP')
  assert.equal(entry.scope, 'init')
  assert.equal(entry.event, 'app.start')
  assert.equal(entry.msg, '应用启动')
  assert.equal(entry.traceId, traceId)
  assert.equal(entry.data.hasValue, '是')
  assert.equal(written[0].text.includes('"v":2'), true)
  assert.equal(written[0].text.includes('"schemaVersion"'), false)
})

test('UTF-8 bytes rotate shards and a new hub continues the open shard', async () => {
  const memory = createMemoryFs()
  const loggerHub = hub(memory, { maxFileSizeBytes: 1 })
  loggerHub.getModuleLogger('APP').info('第一条', { text: '中文' })
  await loggerHub.flush()
  loggerHub.getModuleLogger('APP').info('第二条')
  await loggerHub.flush()
  const names = readAll(memory).map((file) => path.posix.basename(file.filePath)).sort()
  assert.deepEqual(names, [`${formatLocalDate()}.1.xlog`, `${formatLocalDate()}.xlog`])
  const firstText = memory.files.get(`/logs/${formatLocalDate()}.xlog`).toString('utf8')
  assert.equal(messages(firstText)[0].msg, '第一条')
  assert.equal(memory.files.get(`/logs/${formatLocalDate()}.xlog`).length, Buffer.byteLength(firstText))

  const resumed = hub(memory, { maxFileSizeBytes: 1024 * 1024 })
  resumed.getModuleLogger('APP').info('续写')
  await resumed.flush()
  const open = memory.files.get(`/logs/${formatLocalDate()}.1.xlog`).toString('utf8')
  assert.deepEqual(messages(open).map((entry) => entry.msg), ['第二条', '续写'])
})

test('retention and quota keep the active shard and understand xlogz', async () => {
  const memory = createMemoryFs()
  const today = formatLocalDate()
  const expired = shiftDate(-8)
  const kept = shiftDate(-3)
  memory.files.set(`/logs/${expired}.xlog`, Buffer.alloc(30, 0x61))
  memory.files.set(`/logs/${expired}.xlogz`, Buffer.alloc(20, 0x62))
  memory.files.set(`/logs/${kept}.xlog`, Buffer.alloc(40, 0x63))
  memory.files.set(`/logs/${today}.xlog`, Buffer.alloc(30, 0x64))
  const loggerHub = hub(memory, { maxDirectoryBytes: 50, retentionDays: 7 })
  await loggerHub.runMaintenance()
  const names = readAll(memory).map((file) => path.posix.basename(file.filePath))
  assert.deepEqual(names, [`${today}.xlog`])
  const listed = await loggerHub.listLogFiles()
  assert.deepEqual(listed, [`/logs/${today}.xlog`])
})

test('flush surfaces a failed batch once, keeps order, and does not retry on a timer', async () => {
  const memory = createMemoryFs()
  let attempts = 0
  let fail = true
  const baseAppend = memory.appendFile.bind(memory)
  memory.appendFile = async (filePath, contents) => {
    attempts += 1
    if (fail) throw new Error(`disk ${contents}`)
    await baseAppend(filePath, contents)
  }
  const errors = []
  const original = console.error
  console.error = (...args) => {
    errors.push(args.map(String).join(' '))
  }
  try {
    const loggerHub = hub(memory)
    const logger = loggerHub.getModuleLogger('APP', 'order')
    logger.info('first')
    logger.info('second')
    await assert.rejects(loggerHub.flush(), /日志写入失败/)
    const afterFailure = attempts
    await new Promise((resolve) => setTimeout(resolve, 250))
    assert.equal(attempts, afterFailure)
    assert.equal(errors.join('\n').includes('first'), false)
    fail = false
    logger.info('third')
    await loggerHub.flush()
    const written = readAll(memory).map((file) => file.text).join('')
    assert.deepEqual(messages(written).map((entry) => entry.msg), ['first', 'second', 'third'])
  } finally {
    console.error = original
  }
})

test('a torn append is not extended; the retry writes the batch on the next shard', async () => {
  const memory = createMemoryFs()
  let attempts = 0
  const baseAppend = memory.appendFile.bind(memory)
  memory.appendFile = async (filePath, contents) => {
    await baseAppend(filePath, contents)
    attempts += 1
    if (attempts <= 2) throw new Error('torn')
  }
  const loggerHub = hub(memory, { maxFileSizeBytes: 1024 * 1024 })
  loggerHub.getModuleLogger('APP').info('only')
  await assert.rejects(loggerHub.flush(), /日志写入失败/)
  const torn = `/logs/${formatLocalDate()}.xlog`
  const tornSize = memory.files.get(torn).length
  assert.equal(memory.files.get(`/logs/${formatLocalDate()}.1.xlog`).length, tornSize)
  await loggerHub.flush()
  assert.equal(memory.files.get(torn).length, tornSize)
  const recovered = memory.files.get(`/logs/${formatLocalDate()}.2.xlog`).toString('utf8')
  assert.deepEqual(messages(recovered).map((entry) => entry.msg), ['only'])
})

test('sanitize failure does not persist or print the original record', async () => {
  const memory = createMemoryFs()
  const seen = []
  const originals = { log: console.log, warn: console.warn, error: console.error }
  for (const name of Object.keys(originals)) {
    console[name] = (...args) => {
      seen.push(args.map((item) => (typeof item === 'string' ? item : JSON.stringify(item))).join(' '))
    }
  }
  try {
    const loggerHub = hub(memory, {
      console: true,
      sanitize() {
        throw new Error('super-secret-token')
      },
    })
    loggerHub.getModuleLogger('PAY', 'card').info('payment', { password: 'super-secret-token' })
    await loggerHub.flush()
  } finally {
    Object.assign(console, originals)
  }
  const written = readAll(memory).map((file) => file.text).join('')
  assert.equal(written.includes('super-secret-token'), false)
  assert.equal(written.includes('payment'), false)
  assert.equal(messages(written)[0].msg, '日志脱敏失败')
  assert.equal(seen.join('\n').includes('super-secret-token'), false)
})

test('maintenance gzips closed shards, drops partials, and lists one copy', async () => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'xlogger-rn-gzip-'))
  const nodeFs = {
    async mkdir(dir) {
      await fsp.mkdir(dir, { recursive: true })
    },
    async exists(filePath) {
      try {
        await fsp.access(filePath)
        return true
      } catch {
        return false
      }
    },
    async readDir(dir) {
      const names = await fsp.readdir(dir)
      const items = []
      for (const name of names) {
        const filePath = path.join(dir, name)
        const stat = await fsp.stat(filePath)
        items.push({ name, path: filePath, size: stat.size, isFile: () => stat.isFile() })
      }
      return items
    },
    appendFile: (filePath, contents, encoding) => fsp.appendFile(filePath, contents, encoding || 'utf8'),
    unlink: (filePath) => fsp.unlink(filePath),
    moveFile: (source, dest) => fsp.rename(source, dest),
  }
  const gzipFile = (source, dest) => pipeline(fs.createReadStream(source), zlib.createGzip(), fs.createWriteStream(dest))
  try {
    const loggerHub = createReactNativeLoggerHub({
      logDirectory: root,
      fs: nodeFs,
      gzipFile,
      maxFileSizeBytes: 1,
      buffer: { maxCount: 1, flushIntervalMs: 60000, maxLineLength: 100000 },
    })
    loggerHub.getModuleLogger('APP', 'gzip').info('closed', { n: 1 })
    await loggerHub.flush()
    loggerHub.getModuleLogger('APP', 'gzip').info('open', { n: 2 })
    await loggerHub.flush()
    const closedPath = path.join(root, `${formatLocalDate()}.xlog`)
    const original = await fsp.readFile(closedPath)
    const staleDay = shiftDate(-2)
    await fsp.writeFile(path.join(root, `${staleDay}.xlog`), original)
    await fsp.writeFile(path.join(root, `${staleDay}.xlogz`), zlib.gzipSync(original))
    await fsp.writeFile(path.join(root, `${staleDay}.xlogz.partial`), Buffer.from([1, 2, 3]))

    await loggerHub.runMaintenance({ compressOld: true })
    const names = (await fsp.readdir(root)).sort()
    assert.equal(names.includes(`${formatLocalDate()}.xlog`), false)
    assert.equal(names.includes(`${formatLocalDate()}.xlogz`), true)
    assert.equal(names.includes(`${formatLocalDate()}.1.xlog`), true)
    assert.equal(names.includes(`${staleDay}.xlog`), false)
    assert.equal(names.includes(`${staleDay}.xlogz.partial`), false)
    assert.equal(names.filter((name) => name.startsWith(staleDay)).join(','), `${staleDay}.xlogz`)
    const restored = zlib.gunzipSync(await fsp.readFile(path.join(root, `${formatLocalDate()}.xlogz`)))
    assert.deepEqual(restored, original)
    assert.equal(restored[0], 0x7b)
    const listed = (await loggerHub.listLogFiles()).map((filePath) => path.basename(filePath)).sort()
    assert.deepEqual(listed, [`${formatLocalDate()}.1.xlog`, `${formatLocalDate()}.xlogz`, `${staleDay}.xlogz`].sort())

    const broken = createReactNativeLoggerHub({
      logDirectory: root,
      fs: nodeFs,
      gzipFile: async (source, dest) => {
        await fsp.writeFile(dest, Buffer.from('not-gzip'))
        throw new Error('gzip backend failed')
      },
      maxFileSizeBytes: 1,
    })
    const before = await fsp.readFile(path.join(root, `${formatLocalDate()}.1.xlog`))
    await assert.rejects(broken.runMaintenance({ compressOld: true }), /日志压缩失败/)
    assert.deepEqual(await fsp.readFile(path.join(root, `${formatLocalDate()}.1.xlog`)), before)
    assert.equal((await fsp.readdir(root)).some((name) => name.endsWith('.partial')), false)
  } finally {
    await fsp.rm(root, { recursive: true, force: true })
  }
})

test('built files do not import node builtins or react-native', () => {
  const dist = path.join(__dirname, '../dist')
  const files = fs.readdirSync(dist).filter((name) => name.endsWith('.js'))
  assert.ok(files.includes('index.js'))
  const text = files.map((name) => fs.readFileSync(path.join(dist, name), 'utf8')).join('\n')
  assert.equal(/require\(["']node:/.test(text), false)
  assert.equal(/require\(["'](?:fs|path|zlib|crypto|react-native)["']\)/.test(text), false)
  assert.equal(text.includes('@dr.pogodin/react-native-fs'), false)
  assert.match(text, /@xlogger\/core\/pure/)
})
