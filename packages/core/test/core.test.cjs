const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const {
  createBrowserLogger,
  createLogBuffer,
  createLogger,
  createTraceId,
  formatLine,
  normalizeLogData,
  parseLine,
  parseLineWithMeta,
  resolveLineFormat,
} = require('..')

test('ndjson/hybrid and long/short fields preserve complete v1 messages and metadata', () => {
  const entry = {
    schemaVersion: 1, ts: 1700000000000, level: 'I', module: 'CUSTOM', scope: 'window',
    event: 'user.end', msg: '带有 {JSON} 和\t制表符\n多行内容',
    traceId: 'trace', spanId: 'span', parentSpanId: 'parent', owner: 42,
    data: { marks: [{ text: 'ready', offsetMs: 5 }], nested: { items: [1, 'two'] } },
    durationMs: 5, sanitized: true, taskPhase: 'end',
  }
  const mergeInfo = { count: 2, gapMs: 5, occurredAt: [entry.ts, entry.ts + 5] }
  for (const format of ['ndjson', 'hybrid']) {
    for (const shortKeys of [false, true]) {
      const line = formatLine(entry, { format, shortKeys }, mergeInfo)
      assert.equal(line.includes('\n'), false)
      assert.deepEqual(parseLine(line), entry)
      assert.deepEqual(parseLineWithMeta(line).mergeInfo, mergeInfo)
      const raw = JSON.parse(line.slice(line.lastIndexOf('\t{') + 1))
      assert.equal(raw.d, undefined)
      assert.equal(raw.at, undefined)
      if (shortKeys) {
        assert.equal(raw.sid, 'span')
        assert.equal(raw.psid, 'parent')
        assert.equal(raw.tph, 'end')
        assert.equal(raw.dur, 5)
        assert.equal(raw.o, 42)
        assert.equal(raw.san, true)
        assert.deepEqual(raw.occurredAt, mergeInfo.occurredAt)
      }
    }
  }
  assert.equal(parseLine('invalid'), null)
  assert.equal(parseLine('{broken'), null)
  assert.equal(parseLine('null'), null)
  assert.equal(parseLine(''), null)
  assert.equal(parseLine('{"v":0,"t":1,"l":"I","m":"M","msg":"x"}'), null)
})

test('v1 historical short keys, long keys and hybrid prefixes stay readable', () => {
  const short = '{"v":1,"t":1700000000000,"l":"I","m":"NET","e":"loadUsers","sc":"api","msg":"结束","tid":"trace","sid":"span","psid":"parent","o":7,"data":{"marks":[{"text":"ready","offsetMs":5}],"startedAt":1699999999000},"dur":25,"san":true,"tph":"end","cnt":2,"gap":4,"occurredAt":[1700000000000,1700000000004]}'
  const parsed = parseLineWithMeta(short)
  assert.equal(parsed.entry.schemaVersion, 1)
  assert.equal(parsed.entry.spanId, 'span')
  assert.equal(parsed.entry.parentSpanId, 'parent')
  assert.equal(parsed.entry.owner, 7)
  assert.equal(parsed.entry.durationMs, 25)
  assert.equal(parsed.entry.sanitized, true)
  assert.equal(parsed.entry.taskPhase, 'end')
  assert.equal(parsed.entry.data.marks[0].text, 'ready')
  assert.deepEqual(parsed.mergeInfo, { count: 2, gapMs: 4, occurredAt: [1700000000000, 1700000000004] })

  const long = '{"schemaVersion":1,"ts":1700000000000,"level":"W","module":"UI","scope":"window","event":"user.end","msg":"带有 {JSON} 和\\n换行","traceId":"trace","spanId":"span","parentSpanId":"parent","owner":42,"data":{"marks":[{"text":"click","offsetMs":1}]},"durationMs":5,"sanitized":false,"taskPhase":"failed"}'
  const longEntry = parseLine(long)
  assert.equal(longEntry.taskPhase, 'failed')
  assert.equal(longEntry.owner, 42)
  assert.equal(longEntry.spanId, 'span')
  assert.equal(longEntry.data.marks[0].text, 'click')
  assert.equal(longEntry.msg.includes('\n'), true)

  const hybrid = `2026-01-01 00:00:00:000 I [NET:api] loadUsers 结束 耗时=25ms\t${short}`
  assert.equal(parseLine(hybrid).spanId, 'span')
  assert.equal(parseLineWithMeta(hybrid).mergeInfo.count, 2)
})

test('v2 writes short keys by default and round-trips long keys, hybrid and merge metadata', () => {
  assert.deepEqual(resolveLineFormat(), { format: 'ndjson', shortKeys: true })
  const entry = {
    schemaVersion: 2, ts: 1700000000000, level: 'E', module: 'NET', scope: 'api',
    event: 'request.done', msg: '完成\n下一行', traceId: 'abc', data: { count: 2 },
  }
  const mergeInfo = { count: 3, gapMs: 9, occurredAt: [1, 2, 3] }
  const line = formatLine(entry, undefined, mergeInfo)
  const raw = JSON.parse(line)
  assert.equal(raw.v, 2)
  assert.equal(raw.t, entry.ts)
  assert.equal(raw.l, 'E')
  assert.equal(raw.m, 'NET')
  assert.equal(raw.e, 'request.done')
  assert.equal(raw.sc, 'api')
  assert.equal(raw.msg, '完成\n下一行')
  assert.equal(raw.tid, 'abc')
  assert.deepEqual(raw.d, { count: 2 })
  assert.deepEqual(raw.at, mergeInfo.occurredAt)
  assert.equal(raw.occurredAt, undefined)
  assert.equal(raw.data, undefined)
  assert.equal(raw.sid, undefined)
  assert.deepEqual(parseLine(line), entry)
  assert.deepEqual(parseLineWithMeta(line).mergeInfo, mergeInfo)

  const longLine = formatLine(entry, { shortKeys: false }, mergeInfo)
  const longRaw = JSON.parse(longLine)
  assert.equal(longRaw.schemaVersion, 2)
  assert.equal(longRaw.traceId, 'abc')
  assert.deepEqual(longRaw.data, { count: 2 })
  assert.deepEqual(longRaw.occurredAt, mergeInfo.occurredAt)
  assert.equal(longRaw.at, undefined)
  assert.equal(longRaw.v, undefined)
  assert.deepEqual(parseLine(longLine), entry)

  const hybrid = formatLine(entry, { format: 'hybrid' }, mergeInfo)
  assert.equal(hybrid.includes('\n'), false)
  assert.ok(hybrid.includes('\t{'))
  assert.ok(hybrid.includes('**** ×3 9ms ****'))
  assert.equal(hybrid.includes('耗时='), false)
  assert.deepEqual(parseLine(hybrid), entry)

  const dirty = { ...entry, spanId: 'x', parentSpanId: 'y', owner: 1, durationMs: 8, sanitized: true, taskPhase: 'end' }
  const dirtyRaw = JSON.parse(formatLine(dirty, { shortKeys: false }))
  assert.equal(dirtyRaw.spanId, undefined)
  assert.equal(dirtyRaw.owner, undefined)
  assert.equal(dirtyRaw.taskPhase, undefined)
  assert.equal(dirtyRaw.durationMs, undefined)
  assert.equal(dirtyRaw.sanitized, undefined)
})

test('v2 parser ignores removed fields and future versions keep core fields', () => {
  const dropped = parseLine('{"v":2,"t":10,"l":"I","m":"M","msg":"x","sid":"nope","spanId":"nope","psid":"p","o":9,"dur":3,"san":true,"tph":"end","tid":"t","d":{"a":1}}')
  assert.equal(dropped.schemaVersion, 2)
  assert.equal(dropped.traceId, 't')
  assert.deepEqual(dropped.data, { a: 1 })
  assert.equal(dropped.spanId, undefined)
  assert.equal(dropped.parentSpanId, undefined)
  assert.equal(dropped.owner, undefined)
  assert.equal(dropped.durationMs, undefined)
  assert.equal(dropped.sanitized, undefined)
  assert.equal(dropped.taskPhase, undefined)
  assert.equal(parseLine('{"v":2,"t":"bad","l":"I","m":"M","msg":"x"}'), null)

  const both = parseLine('{"schemaVersion":2,"v":9,"ts":2,"t":1,"level":"W","l":"I","module":"B","m":"A","msg":"hi","data":{"from":"long"},"d":{"from":"short"}}')
  assert.equal(both.schemaVersion, 2)
  assert.equal(both.ts, 2)
  assert.equal(both.level, 'W')
  assert.equal(both.module, 'B')
  assert.deepEqual(both.data, { from: 'long' })

  const future = parseLineWithMeta('{"v":3,"t":11,"l":"W","m":"FUTURE","msg":"later","e":"next","sc":"s","tid":"abc","d":{"n":1},"sid":"drop","o":4,"cnt":2,"gap":4,"at":[1,2]}')
  assert.equal(future.entry.schemaVersion, 3)
  assert.equal(future.entry.level, 'W')
  assert.equal(future.entry.module, 'FUTURE')
  assert.equal(future.entry.event, 'next')
  assert.equal(future.entry.scope, 's')
  assert.equal(future.entry.traceId, 'abc')
  assert.deepEqual(future.entry.data, { n: 1 })
  assert.equal(future.entry.spanId, undefined)
  assert.equal(future.entry.owner, undefined)
  assert.deepEqual(future.mergeInfo, { count: 2, gapMs: 4, occurredAt: [1, 2] })

  const futureLong = parseLineWithMeta('{"schemaVersion":4,"ts":12,"level":"E","module":"NEXT","msg":"keep","event":"later","traceId":"z","data":{"ok":true},"occurredAt":[8],"cnt":2,"gap":1}')
  assert.equal(futureLong.entry.schemaVersion, 4)
  assert.equal(futureLong.entry.event, 'later')
  assert.deepEqual(futureLong.entry.data, { ok: true })
  assert.deepEqual(futureLong.mergeInfo.occurredAt, [8])
})

test('text overloads keep event optional and preserve scope', () => {
  const entries = []
  const logger = createLogger({ module: 'UI', scope: 'window' }, entry => entries.push(entry))
  logger.info('页面加载', { nested: { id: 1 } })
  logger.warn('app.start', '启动', { version: '1' })
  logger.error('', '失败')
  assert.equal(entries[0].schemaVersion, 2)
  assert.equal(entries[0].event, undefined)
  assert.equal(entries[0].scope, 'window')
  assert.equal(entries[0].traceId, undefined)
  assert.deepEqual(entries[0].data, { nested: { id: 1 } })
  assert.equal(entries[1].event, 'app.start')
  assert.equal(entries[2].event, undefined)
  assert.deepEqual(entries.map(entry => entry.level), ['I', 'W', 'E'])
})

test('withTrace starts a new chain and nested logs inherit it', async () => {
  const entries = []
  const logger = createLogger({ module: 'APP', scope: 'api' }, entry => entries.push(entry))
  const outer = await logger.withTrace(async (traceId) => {
    logger.info('outer')
    await Promise.resolve()
    logger.info('after-await')
    logger.withTraceId('fixed-id', () => {
      logger.warn('pinned', 'inside')
    })
    logger.info('restored')
    return traceId
  })
  logger.info('outside')
  assert.match(outer, /^[0-9a-f]{32}$/)
  assert.equal(entries[0].traceId, outer)
  assert.equal(entries[0].scope, 'api')
  assert.equal(entries[0].msg, 'outer')
  assert.equal(entries[1].traceId, outer)
  assert.equal(entries[2].traceId, 'fixed-id')
  assert.equal(entries[2].event, 'pinned')
  assert.equal(entries[3].traceId, outer)
  assert.equal(entries[4].traceId, undefined)
  assert.equal(entries[0].spanId, undefined)
})

test('browser logger passes traceId explicitly', () => {
  const entries = []
  const logger = createBrowserLogger({ module: 'WEB', scope: 'page' }, entry => entries.push(entry))
  const first = logger.withTrace((traceId) => {
    logger.info('plain', { n: 1 }, traceId)
    logger.info('click', 'button', { id: 2 }, traceId)
    logger.info('no-trace')
    return traceId
  })
  logger.withTraceId('external', (traceId) => {
    logger.error('failed', 'boom', undefined, traceId)
  })
  assert.match(first, /^[0-9a-f]{32}$/)
  assert.equal(entries[0].traceId, first)
  assert.equal(entries[0].event, undefined)
  assert.equal(entries[0].scope, 'page')
  assert.deepEqual(entries[0].data, { n: 1 })
  assert.equal(entries[1].event, 'click')
  assert.equal(entries[1].traceId, first)
  assert.equal(entries[2].traceId, undefined)
  assert.equal(entries[3].traceId, 'external')
  assert.equal(entries[3].level, 'E')
  assert.equal(entries[0].spanId, undefined)
})

test('normalization keeps structured data, shared references and actual cycles distinct', () => {
  const shared = { id: 1 }
  const cycle = { name: 'cycle' }
  cycle.self = cycle
  const error = new Error('boom')
  const result = normalizeLogData({
    first: shared, second: shared, cycle, error, repeatedError: error, bigint: 12n,
    date: new Date('2026-01-01T00:00:00Z'), map: new Map([['a', shared]]), set: new Set([1, 2]),
  })
  assert.deepEqual(result.first, shared)
  assert.deepEqual(result.second, shared)
  assert.equal(result.cycle.self, '[Circular]')
  assert.equal(result.error.message, 'boom')
  assert.match(result.error.stack, /Error: boom/)
  assert.deepEqual(result.repeatedError, result.error)
  assert.equal(result.bigint, '12')
  assert.equal(result.date, '2026-01-01T00:00:00.000Z')
  assert.deepEqual(result.map, [{ key: 'a', value: shared }])
  assert.deepEqual(result.set, [1, 2])
  assert.doesNotThrow(() => JSON.stringify(result))
})

test('formatValue and sanitize run before onEmit, whose errors do not block the sink', () => {
  const entries = []
  const logger = createLogger({ module: 'TEST' }, entry => entries.push(entry), {
    formatValue: value => value.secret ? { redacted: true } : undefined,
    sanitize: entry => ({ ...entry, msg: 'safe' }),
    onEmit: entry => { assert.equal(entry.msg, 'safe'); throw new Error('listener failed') },
  })
  logger.info('raw', { account: { secret: 'token' } })
  assert.equal(entries[0].msg, 'safe')
  assert.deepEqual(entries[0].data, { account: { redacted: true } })
})

test('buffer merges six v2 fields and never merges when either side has traceId', async () => {
  const lines = []
  const buffer = createLogBuffer({ sink: batch => lines.push(...batch), thresholdDelayMs: 60000 })
  const base = { schemaVersion: 2, ts: 100, level: 'I', module: 'UI', event: 'tick', scope: 'window', msg: 'same', data: { id: 1 } }
  buffer.push(base)
  buffer.push({ ...base, ts: 105 })
  buffer.push({ ...base, ts: 110, traceId: 'a' })
  buffer.push({ ...base, ts: 115, traceId: 'a' })
  buffer.push({ ...base, ts: 120, scope: 'other' })
  buffer.push({ ...base, ts: 125, data: { id: 2 } })
  buffer.push({ ...base, ts: 130, msg: 'other' })
  await buffer.flush()
  assert.equal(lines.length, 6)
  assert.deepEqual(parseLineWithMeta(lines[0]).mergeInfo, { count: 2, gapMs: 5, occurredAt: [100, 105] })
  const merged = JSON.parse(lines[0])
  assert.equal(merged.v, 2)
  assert.deepEqual(merged.at, [100, 105])
  assert.equal(merged.cnt, 2)
  assert.equal(parseLine(lines[1]).traceId, 'a')
  assert.equal(parseLineWithMeta(lines[1]).mergeInfo, undefined)
  assert.equal(parseLine(lines[2]).traceId, 'a')
})

test('buffer filters levels, flushes queued records on disable and writes realtime synchronously', async () => {
  const lines = []
  const buffer = createLogBuffer({ sink: batch => lines.push(...batch), syncSink: batch => lines.push(...batch), minLevel: 'W' })
  const base = { schemaVersion: 2, ts: 100, level: 'I', module: 'TEST', msg: 'message' }
  buffer.push(base)
  buffer.push({ ...base, level: 'W' })
  buffer.setEnabled(false)
  assert.equal(lines.length, 1)
  buffer.push({ ...base, level: 'E' })
  assert.equal(lines.length, 1)
  buffer.setEnabled(true)
  buffer.setRealtime(true)
  buffer.push({ ...base, level: 'E' })
  assert.equal(lines.length, 2)
  await buffer.flush()
})

test('failed async writes retain their batch and order for a later flush', async () => {
  const lines = []
  const warnings = []
  const originalError = console.error
  console.error = (...args) => warnings.push(args)
  let fail = true
  const buffer = createLogBuffer({
    thresholdDelayMs: 60000,
    sink: batch => { if (fail) throw new Error('disk full'); lines.push(...batch) },
  })
  try {
    buffer.push({ schemaVersion: 2, ts: 100, level: 'I', module: 'TEST', msg: 'first' })
    await buffer.flush()
    await buffer.flush()
    assert.equal(lines.length, 0)
    assert.equal(warnings.length, 1)
    fail = false
    buffer.push({ schemaVersion: 2, ts: 101, level: 'I', module: 'TEST', msg: 'second' })
    await buffer.flush()
    assert.deepEqual(lines.map(line => parseLine(line).msg), ['first', 'second'])
  } finally {
    fail = false
    await buffer.flush()
    console.error = originalError
  }
})

test('concurrent flush callers wait for queued writes to finish', async () => {
  const lines = []
  let release
  const gate = new Promise(resolve => { release = resolve })
  const buffer = createLogBuffer({ thresholdDelayMs: 60000, sink: async batch => { await gate; lines.push(...batch) } })
  buffer.push({ schemaVersion: 2, ts: 100, level: 'I', module: 'TEST', msg: 'first' })
  const first = buffer.flush()
  buffer.push({ schemaVersion: 2, ts: 101, level: 'I', module: 'TEST', msg: 'second' })
  const second = buffer.flush()
  release()
  try {
    await second
    assert.deepEqual(lines.map(line => parseLine(line).msg), ['first', 'second'])
  } finally {
    await first
    await buffer.flush()
  }
})

test('createTraceId is unique and pure does not import node builtins', () => {
  const ids = new Set()
  for (let i = 0; i < 200; i += 1) ids.add(createTraceId())
  assert.equal(ids.size, 200)
  for (const id of ids) assert.match(id, /^[0-9a-f]{32}$/)

  const builtins = new Set(['fs', 'path', 'crypto', 'async_hooks', 'os', 'child_process', 'module', 'vm', 'buffer', 'stream', 'util'])
  const seen = new Set()
  function walk(file) {
    if (seen.has(file)) return
    seen.add(file)
    const source = fs.readFileSync(file, 'utf8')
    assert.equal(/node:/.test(source), false, file)
    for (const match of source.matchAll(/require\((['"])([^'"]+)\1\)/g)) {
      const request = match[2]
      assert.equal(builtins.has(request), false, `${file} -> ${request}`)
      assert.equal(request.startsWith('node:'), false, `${file} -> ${request}`)
      if (!request.startsWith('.')) continue
      const resolved = path.resolve(path.dirname(file), request.endsWith('.js') ? request : `${request}.js`)
      walk(resolved)
    }
  }
  walk(path.join(__dirname, '../dist/pure.js'))
  const pure = require('../dist/pure')
  assert.equal(typeof pure.createTraceId, 'function')
  assert.equal(typeof pure.createBrowserLogger, 'function')
  assert.equal(typeof pure.parseLineWithMeta, 'function')
  assert.equal(pure.createTaskManager, undefined)
  assert.equal(pure.CURRENT_SCHEMA_VERSION, 2)
})

test('xlog file extension constants', () => {
  const {
    XLOG_FILE_EXT,
    XLOG_COMPRESSED_EXT,
    XLOG_GZ_EXT,
    XLOG_EXTENSIONS,
    isXLogFileName,
  } = require('../dist/pure')

  assert.equal(XLOG_FILE_EXT, '.xlog')
  assert.equal(XLOG_COMPRESSED_EXT, '.xlogz')
  assert.equal(XLOG_GZ_EXT, '.xlog.gz')
  assert.deepEqual(XLOG_EXTENSIONS, ['.xlog', '.xlogz', '.xlog.gz'])
  assert.equal(isXLogFileName('2026-12-02.xlog'), true)
  assert.equal(isXLogFileName('2026-12-02.xlogz'), true)
  assert.equal(isXLogFileName('2026-12-02.1.XLOG.GZ'), true)
  assert.equal(isXLogFileName('2026-12-02.XLOGZ'), true)
  assert.equal(isXLogFileName('2026-12-02.log'), false)
  assert.equal(isXLogFileName('notes.txt'), false)
})
