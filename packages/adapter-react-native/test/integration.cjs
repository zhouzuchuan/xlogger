const assert = require('node:assert/strict')
const fs = require('node:fs')
const fsp = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
let test
try {
  ;({ test } = require('node:test'))
} catch {
  // Node 16.0.0 / 16.14.2 不含 node:test，使用顺序执行兜底，保证 CI 运行时兼容矩阵可执行全部用例。
  const queue = []
  let scheduled = false
  test = (name, fn) => {
    queue.push({ name, fn })
    if (!scheduled) {
      scheduled = true
      setImmediate(async () => {
        for (const item of queue) {
          try {
            await item.fn()
            console.log(`ok - ${item.name}`)
          } catch (error) {
            console.error(`not ok - ${item.name}`)
            console.error(error)
            process.exitCode = 1
          }
        }
        console.log(`1..${queue.length}`)
      })
    }
  }
}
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
    async read(filePath, length, position, encoding) {
      const body = files.get(filePath)
      if (!body) throw new Error('missing')
      const slice = body.subarray(position, position + length)
      return encoding === 'base64' ? slice.toString('base64') : slice.toString('utf8')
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
    async moveFile(source, dest) {
      await fsp.rename(source, dest)
    },
    async read(filePath, length, position, encoding) {
      const handle = await fsp.open(filePath, 'r')
      try {
        const buffer = Buffer.alloc(length)
        const { bytesRead } = await handle.read(buffer, 0, length, position)
        const slice = buffer.subarray(0, bytesRead)
        return encoding === 'base64' ? slice.toString('base64') : slice.toString('utf8')
      } finally {
        await handle.close()
      }
    },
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

test('overlapping flushes keep a failed batch ahead of the next one', async () => {
  const memory = createMemoryFs()
  let attempts = 0
  let notify
  let release
  const retryEntered = new Promise((resolve) => {
    notify = resolve
  })
  const retryGate = new Promise((resolve) => {
    release = resolve
  })
  const baseAppend = memory.appendFile.bind(memory)
  memory.appendFile = async (filePath, contents) => {
    attempts += 1
    if (attempts === 2) {
      notify()
      await retryGate
      throw new Error('retry inventory blocked')
    }
    if (attempts <= 3) throw new Error('synthetic failure')
    await baseAppend(filePath, contents)
  }
  const loggerHub = hub(memory, { buffer: { maxCount: 50, flushIntervalMs: 60000, maxLineLength: 100000 } })
  const logger = loggerHub.getModuleLogger('QA')
  logger.info('first')
  const firstFlush = loggerHub.flush().then(() => 'ok', () => 'failed')
  await retryEntered
  logger.info('second')
  const secondFlush = loggerHub.flush().then(() => 'ok', () => 'failed')
  await new Promise((resolve) => setImmediate(resolve))
  release()
  const outcomes = await Promise.all([firstFlush, secondFlush])
  await loggerHub.flush()
  const written = readAll(memory).map((file) => file.text).join('')
  assert.equal(outcomes[0], 'failed')
  assert.deepEqual(messages(written).map((entry) => entry.msg), ['first', 'second'])
})

test('a denied unlink still occupies quota and flush keeps the original', async () => {
  const memory = createMemoryFs()
  const older = `/logs/${shiftDate(-1)}.xlog`
  memory.files.set(older, Buffer.alloc(175, 0x61))
  memory.unlink = async (filePath) => {
    if (filePath === older) throw new Error('synthetic EACCES')
    memory.files.delete(filePath)
  }
  const loggerHub = hub(memory, { maxDirectoryBytes: 200 })
  loggerHub.getModuleLogger('QA').info('new synthetic message')
  await assert.rejects(loggerHub.flush(), /LOG_DIRECTORY_CAPACITY/)
  assert.equal(memory.files.has(older), true)
  assert.equal([...memory.files.keys()].join(','), older)
  const actual = [...memory.files.values()].reduce((sum, body) => sum + body.length, 0)
  assert.equal(actual, 175)
})

test('invalid limits are rejected before any file is removed', async () => {
  const memory = createMemoryFs()
  const filePath = `/logs/${shiftDate(-8)}.xlog`
  memory.files.set(filePath, Buffer.from('keep'))
  let unlinks = 0
  const baseUnlink = memory.unlink.bind(memory)
  memory.unlink = async (target) => {
    unlinks += 1
    await baseUnlink(target)
  }
  assert.throws(() => hub(memory, { maxDirectoryBytes: Number.NaN }), /maxDirectoryBytes/)
  assert.throws(() => hub(memory, { maxFileSizeBytes: -1 }), /maxFileSizeBytes/)
  assert.throws(() => hub(memory, { retentionDays: -1 }), /retentionDays/)
  const loggerHub = hub(memory)
  await assert.rejects(loggerHub.runMaintenance({ maxDirectoryBytes: Number.NaN }), /maxDirectoryBytes/)
  await assert.rejects(loggerHub.runMaintenance({ retentionDays: 1.5 }), /retentionDays/)
  assert.equal(unlinks, 0)
  assert.equal(memory.files.has(filePath), true)
})

test('maintenance only removes partials for its own prefix', async () => {
  const memory = createMemoryFs()
  const day = shiftDate(-1)
  const ownPartial = `/logs/own-${day}.xlogz.partial`
  const otherPartial = `/logs/other-${day}.xlogz.partial`
  memory.files.set(ownPartial, Buffer.from('own temp'))
  memory.files.set(otherPartial, Buffer.from('a different hub'))
  const loggerHub = hub(memory, { filePrefix: 'own-' })
  await loggerHub.runMaintenance()
  assert.equal(memory.files.has(ownPartial), false)
  assert.equal(memory.files.has(otherPartial), true)
})

test('listLogFiles dedupes without deleting and includes legacy log shards', async () => {
  const memory = createMemoryFs()
  memory.read = async function read(filePath, length, position, encoding) {
    const body = memory.files.get(filePath)
    if (!body) throw new Error('missing')
    const slice = body.subarray(position, position + length)
    return encoding === 'base64' ? slice.toString('base64') : slice.toString('utf8')
  }
  const day = shiftDate(-1)
  const plain = Buffer.from('plain-body')
  const legacy = `/logs/${day}.log`
  const legacyIndexed = `/logs/${day}.1.log`
  const archived = `/logs/${day}.xlogz`
  const uncompressed = `/logs/${day}.xlog`
  const foreign = `/logs/other-${day}.xlogz.partial`
  memory.files.set(legacy, Buffer.from('{"v":2,"l":"I","m":"QA","msg":"synthetic old"}\n'))
  memory.files.set(legacyIndexed, Buffer.from('indexed legacy'))
  memory.files.set(uncompressed, plain)
  memory.files.set(archived, zlib.gzipSync(plain))
  memory.files.set(foreign, Buffer.from('leave me'))
  const loggerHub = hub(memory)
  const listed = await loggerHub.listLogFiles()
  assert.deepEqual(listed.sort(), [legacy, legacyIndexed, archived].sort())
  assert.equal(memory.files.has(uncompressed), true)
  assert.equal(memory.files.has(archived), true)
  assert.equal(memory.files.has(legacy), true)
  assert.equal(memory.files.has(foreign), true)
  await loggerHub.runMaintenance()
  assert.equal(memory.files.has(legacy), true)
  assert.equal(memory.files.has(legacyIndexed), true)
  assert.equal(memory.files.has(uncompressed), false)
  assert.equal(memory.files.has(archived), true)
  loggerHub.getModuleLogger('QA').info('new')
  await loggerHub.flush()
  assert.equal(memory.files.has(`/logs/${formatLocalDate()}.xlog`), true)
  assert.equal(memory.files.has(legacy), true)
})

test('a resolved gzip that is not gzip is not published', async () => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'xlogger-rn-bad-gzip-'))
  const day = shiftDate(-1)
  const raw = path.join(root, `${day}.xlog`)
  const known = '{"v":2,"l":"I","m":"QA","msg":"synthetic old"}\n'
  const api = {
    marker: true,
    async mkdir(dir) {
      if (!this.marker) throw new Error('lost this')
      await fsp.mkdir(dir, { recursive: true })
    },
    async exists(filePath) {
      if (!this.marker) throw new Error('lost this')
      try {
        await fsp.access(filePath)
        return true
      } catch {
        return false
      }
    },
    async readDir(dir) {
      if (!this.marker) throw new Error('lost this')
      const names = await fsp.readdir(dir)
      const items = []
      for (const name of names) {
        const filePath = path.join(dir, name)
        const stat = await fsp.stat(filePath)
        items.push({ name, path: filePath, size: stat.size, isFile: () => stat.isFile() })
      }
      return items
    },
    async appendFile(filePath, contents, encoding) {
      if (!this.marker) throw new Error('lost this')
      await fsp.appendFile(filePath, contents, encoding || 'utf8')
    },
    async unlink(filePath) {
      if (!this.marker) throw new Error('lost this')
      await fsp.unlink(filePath)
    },
    async moveFile(source, dest) {
      if (!this.marker) throw new Error('lost this')
      await fsp.rename(source, dest)
    },
    async read(filePath, length, position, encoding) {
      if (!this.marker) throw new Error('lost this')
      const handle = await fsp.open(filePath, 'r')
      try {
        const buffer = Buffer.alloc(length)
        const { bytesRead } = await handle.read(buffer, 0, length, position)
        const slice = buffer.subarray(0, bytesRead)
        return encoding === 'base64' ? slice.toString('base64') : slice.toString('utf8')
      } finally {
        await handle.close()
      }
    },
  }
  try {
    await fsp.writeFile(raw, known)
    const loggerHub = createReactNativeLoggerHub({
      logDirectory: root,
      fs: api,
      gzipFile: async (source, target) => {
        await fsp.writeFile(target, 'not gz')
      },
    })
    await assert.rejects(loggerHub.runMaintenance({ compressOld: true }), /日志压缩失败/)
    assert.equal(await fsp.readFile(raw, 'utf8'), known)
    assert.equal((await fsp.readdir(root)).includes(`${day}.xlogz`), false)
    assert.equal((await fsp.readdir(root)).some((name) => name.endsWith('.partial')), false)

    const short = Buffer.alloc(10)
    short[0] = 0x1f
    short[1] = 0x8b
    short[2] = 0x08
    const shortHub = createReactNativeLoggerHub({
      logDirectory: root,
      fs: api,
      gzipFile: async (source, target) => {
        await fsp.writeFile(target, short)
      },
    })
    await assert.rejects(shortHub.runMaintenance({ compressOld: true }), /日志压缩失败/)
    assert.equal(await fsp.readFile(raw, 'utf8'), known)
    assert.equal((await fsp.readdir(root)).includes(`${day}.xlogz`), false)

    const good = createReactNativeLoggerHub({
      logDirectory: root,
      fs: api,
      gzipFile: (source, dest) => pipeline(fs.createReadStream(source), zlib.createGzip(), fs.createWriteStream(dest)),
    })
    await good.runMaintenance({ compressOld: true })
    assert.equal(fs.existsSync(raw), false)
    const published = zlib.gunzipSync(await fsp.readFile(path.join(root, `${day}.xlogz`)))
    assert.equal(published.toString('utf8'), known)
  } finally {
    await fsp.rm(root, { recursive: true, force: true })
  }
})

test('an archived same-day shard keeps its index and the next write uses the following one', async () => {
  const memory = createMemoryFs()
  const date = formatLocalDate()
  const history = Buffer.from('synthetic history\n')
  memory.files.set(`/logs/${date}.xlog`, history)
  const gzipFile = async (source, target) => {
    const body = memory.files.get(source)
    if (!body) throw new Error('missing')
    memory.files.set(target, zlib.gzipSync(body))
  }
  const loggerHub = hub(memory, { maxFileSizeBytes: history.length, gzipFile })
  await loggerHub.runMaintenance({ compressOld: true })
  assert.equal(memory.files.has(`/logs/${date}.xlog`), false)
  assert.deepEqual(zlib.gunzipSync(memory.files.get(`/logs/${date}.xlogz`)), history)
  loggerHub.getModuleLogger('QA').info('after archive')
  await loggerHub.flush()
  const listed = (await loggerHub.listLogFiles()).map((filePath) => path.posix.basename(filePath)).sort()
  assert.deepEqual(listed, [`${date}.1.xlog`, `${date}.xlogz`])
  await loggerHub.runMaintenance()
  const after = readAll(memory).map((file) => path.posix.basename(file.filePath)).sort()
  assert.deepEqual(after, [`${date}.1.xlog`, `${date}.xlogz`])
  assert.deepEqual(zlib.gunzipSync(memory.files.get(`/logs/${date}.xlogz`)), history)
  assert.equal(messages(memory.files.get(`/logs/${date}.1.xlog`).toString('utf8'))[0].msg, 'after archive')

  const gap = createMemoryFs()
  const archived = zlib.gzipSync(Buffer.from('older shard\n'))
  const duplicate = Buffer.from('closed copy\n')
  gap.files.set(`/logs/${date}.1.xlog`, duplicate)
  gap.files.set(`/logs/${date}.1.xlogz`, zlib.gzipSync(duplicate))
  gap.files.set(`/logs/${date}.4.xlogz`, archived)
  gap.files.set(`/logs/${date}.9.log`, Buffer.from('legacy\n'))
  const gapHub = hub(gap, { maxFileSizeBytes: duplicate.length })
  gapHub.getModuleLogger('QA').info('after gap')
  await gapHub.flush()
  await gapHub.runMaintenance()
  const gapNames = readAll(gap).map((file) => path.posix.basename(file.filePath)).sort()
  assert.deepEqual(gapNames, [`${date}.1.xlogz`, `${date}.4.xlogz`, `${date}.5.xlog`, `${date}.9.log`])
  const gapListed = (await gapHub.listLogFiles()).map((filePath) => path.posix.basename(filePath)).sort()
  assert.deepEqual(gapListed, gapNames)
  assert.equal(messages(gap.files.get(`/logs/${date}.5.xlog`).toString('utf8'))[0].msg, 'after gap')
  assert.deepEqual(zlib.gunzipSync(gap.files.get(`/logs/${date}.4.xlogz`)), Buffer.from('older shard\n'))
  assert.deepEqual(zlib.gunzipSync(gap.files.get(`/logs/${date}.1.xlogz`)), duplicate)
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
