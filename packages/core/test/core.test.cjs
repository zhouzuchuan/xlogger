const assert = require('node:assert/strict')
const { test } = require('node:test')
const {
  createBrowserLogger,
  createLogBuffer,
  createLogger,
  createTaskManager,
  formatLine,
  normalizeLogData,
  parseLine,
  parseLineWithMeta,
} = require('..')

test('ndjson/hybrid and long/short fields preserve complete messages and metadata', () => {
  const entry = {
    schemaVersion: 1, ts: 1700000000000, level: 'I', module: 'CUSTOM', scope: 'window',
    event: 'user.end', msg: '带有 {JSON} 和\t制表符\n多行内容',
    traceId: 'trace', spanId: 'span', owner: 42,
    data: { nested: { items: [1, 'two'] } }, durationMs: 5, taskPhase: 'end',
  }
  const mergeInfo = { count: 2, gapMs: 5, occurredAt: [entry.ts, entry.ts + 5] }
  for (const format of ['ndjson', 'hybrid']) {
    for (const shortKeys of [false, true]) {
      const line = formatLine(entry, { format, shortKeys }, mergeInfo)
      assert.equal(line.includes('\n'), false)
      assert.deepEqual(parseLine(line), entry)
      assert.deepEqual(parseLineWithMeta(line).mergeInfo, mergeInfo)
    }
  }
  assert.equal(parseLine('invalid'), null)
  assert.equal(parseLine('{broken'), null)
  assert.equal(parseLine('null'), null)
})

test('text overloads keep event optional and preserve scope', () => {
  const entries = []
  const logger = createLogger({ module: 'UI', scope: 'window' }, entry => entries.push(entry))
  logger.info('页面加载', { nested: { id: 1 } })
  logger.warn('app.start', '启动', { version: '1' })
  logger.error('', '失败')
  assert.equal(entries[0].event, undefined)
  assert.equal(entries[0].scope, 'window')
  assert.deepEqual(entries[0].data, { nested: { id: 1 } })
  assert.equal(entries[1].event, 'app.start')
  assert.equal(entries[2].event, undefined)
  assert.deepEqual(entries.map(entry => entry.level), ['I', 'W', 'E'])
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

test('nested async tasks inherit trace and parent span without changing task keys', async () => {
  const entries = []
  const manager = createTaskManager()
  const logger = createLogger({ module: 'TASK' }, entry => entries.push(entry), { taskManager: manager })
  const result = await logger.withTraceId('external-trace', () => logger.task('outer.end', async mark => {
    mark('ready', { count: 1 })
    await logger.task('inner', async () => { await Promise.resolve(); logger.info('inside') })
    return 42
  }))
  assert.equal(result, 42)
  const outer = entries.find(entry => entry.event === 'outer.end')
  const inner = entries.find(entry => entry.event === 'inner')
  const inside = entries.find(entry => entry.msg === 'inside')
  assert.equal(outer.taskPhase, 'end')
  assert.equal(outer.traceId, 'external-trace')
  assert.equal(inner.traceId, outer.traceId)
  assert.equal(inner.parentSpanId, outer.spanId)
  assert.equal(inside.spanId, inner.spanId)
  assert.equal(outer.data.marks[0].text, 'ready')
  assert.deepEqual(outer.data.marks[0].data, { count: 1 })
  assert.equal(manager.getActiveTaskCount(), 0)
  await assert.rejects(logger.task('failed', () => { throw new Error('failure') }), /failure/)
  assert.equal(entries.at(-1).event, 'failed')
  assert.equal(entries.at(-1).taskPhase, 'failed')
})

test('manual task reentry, segmented marks and isolated manager shutdown', () => {
  const entries = []
  const manager = createTaskManager({ maxMarks: 2 })
  const other = createTaskManager()
  const logger = createLogger({ module: 'TASK', owner: 1 }, entry => entries.push(entry), { taskManager: manager })
  const otherLogger = createLogger({ module: 'TASK' }, () => {}, { taskManager: other })
  const isolated = otherLogger.startTask('isolated')
  const first = logger.startTask('original', { id: 'request' })
  const replacement = logger.startTask('replacement', { id: 'request', startedAt: 100 })
  assert.equal(entries[0].event, 'original')
  assert.equal(entries[0].taskPhase, 'incomplete')
  replacement.mark('first', { value: 1 }, 105)
  replacement.mark('second', undefined, 110)
  assert.equal(entries.at(-1).taskPhase, 'progress')
  assert.deepEqual(entries.at(-1).data.marks.map(mark => mark.offsetMs), [5, 10])
  assert.equal(manager.flushActiveTasks('shutdown', { owner: 1, level: 'error' }), 1)
  assert.equal(entries.at(-1).level, 'E')
  assert.equal(entries.at(-1).taskPhase, 'incomplete')
  replacement.end(null, 120)
  replacement.end(null, 130)
  assert.equal(entries.at(-1).taskPhase, 'endAfterFlush')
  assert.equal(entries.at(-1).durationMs, 20)
  first.end()
  assert.equal(other.getActiveTaskCount(), 1)
  isolated.end()
})

test('browser tasks pass explicit context into nested tasks', async () => {
  const entries = []
  const manager = createTaskManager()
  const logger = createBrowserLogger({ module: 'WEB' }, entry => entries.push(entry), { taskManager: manager })
  await logger.task('outer', async (mark, context) => {
    mark('ready')
    await logger.task('inner', (childMark, childContext) => {
      childMark('inside')
      logger.info('message', undefined, childContext)
    }, context)
  })
  const outer = entries.find(entry => entry.event === 'outer')
  const inner = entries.find(entry => entry.event === 'inner')
  assert.equal(inner.traceId, outer.traceId)
  assert.equal(inner.parentSpanId, outer.spanId)
  assert.equal(entries[0].spanId, inner.spanId)
  assert.equal(manager.getActiveTaskCount(), 0)
})

test('buffer merges equal data but keeps owners, scopes, data and tasks separate', async () => {
  const lines = []
  const buffer = createLogBuffer({ sink: batch => lines.push(...batch), thresholdDelayMs: 60000 })
  const base = { schemaVersion: 1, ts: 100, level: 'I', module: 'UI', msg: 'same', owner: 1, data: { id: 1 } }
  buffer.push(base)
  buffer.push({ ...base, ts: 105 })
  buffer.push({ ...base, ts: 110, owner: 2 })
  buffer.push({ ...base, ts: 115, owner: 2, scope: 'other' })
  buffer.push({ ...base, ts: 120, data: { id: 2 } })
  buffer.push({ ...base, ts: 125, taskPhase: 'end' })
  buffer.push({ ...base, ts: 130, taskPhase: 'end' })
  await buffer.flush()
  assert.equal(lines.length, 6)
  assert.deepEqual(parseLineWithMeta(lines[0]).mergeInfo, { count: 2, gapMs: 5, occurredAt: [100, 105] })
  assert.equal(parseLine(lines[1]).owner, 2)
})

test('buffer filters levels, flushes queued records on disable and writes realtime synchronously', async () => {
  const lines = []
  const buffer = createLogBuffer({ sink: batch => lines.push(...batch), syncSink: batch => lines.push(...batch), minLevel: 'W' })
  const base = { schemaVersion: 1, ts: 100, level: 'I', module: 'TEST', msg: 'message' }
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
    buffer.push({ schemaVersion: 1, ts: 100, level: 'I', module: 'TEST', msg: 'first' })
    await buffer.flush()
    await buffer.flush()
    assert.equal(lines.length, 0)
    assert.equal(warnings.length, 1)
    fail = false
    buffer.push({ schemaVersion: 1, ts: 101, level: 'I', module: 'TEST', msg: 'second' })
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
  buffer.push({ schemaVersion: 1, ts: 100, level: 'I', module: 'TEST', msg: 'first' })
  const first = buffer.flush()
  buffer.push({ schemaVersion: 1, ts: 101, level: 'I', module: 'TEST', msg: 'second' })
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
