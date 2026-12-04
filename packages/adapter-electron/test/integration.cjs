/**
 * Node 端到端检查。临时目录在系统 tmp 下，结束时删除。
 * 运行前需要先 yarn build，本脚本读取 dist/。
 */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const zlib = require('node:zlib')
const { EventEmitter } = require('node:events')
const logger = require('../dist/index.js')
const core = require('@xlogger/core')

const {
  LOGGER_IPC_CHANNELS,
  cleanupAndCompressOldLogsSync,
  createElectronLogger,
  createElectronLoggerHub,
  createPreloadLogControls,
  createPreloadLogger,
  createRendererLogger,
  createWorkerLogger,
  formatLocalDate,
  handleRenderProcessGone,
  logLastExitStateOnStart,
  parseLogFileDate,
  parseLogFileName,
  runStartupLogMaintenance,
  writeLastExitState,
} = logger

function readEntries(dir) {
  if (!fs.existsSync(dir)) return []
  const names = fs.readdirSync(dir).filter((name) => (name.endsWith('.xlog') || name.endsWith('.log')) && !name.endsWith('.gz'))
  const entries = []
  for (const name of names) {
    const text = fs.readFileSync(path.join(dir, name), 'utf8')
    for (const line of text.split('\n')) {
      if (!line.trim()) continue
      entries.push(JSON.parse(line))
    }
  }
  return entries
}

function ymd(offsetDays) {
  const date = new Date()
  date.setDate(date.getDate() + offsetDays)
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

async function waitFor(predicate, label) {
  const start = Date.now()
  while (Date.now() - start < 1000) {
    if (predicate()) return
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error(`timeout: ${label}`)
}

function createIpc(senderId) {
  const listeners = new Map()
  const handlers = new Map()
  const ipcMain = {
    on(channel, listener) {
      const list = listeners.get(channel) ?? []
      list.push(listener)
      listeners.set(channel, list)
    },
    removeListener(channel, listener) {
      const list = listeners.get(channel) ?? []
      listeners.set(
        channel,
        list.filter((item) => item !== listener)
      )
    },
    handle(channel, listener) {
      handlers.set(channel, listener)
    },
    removeHandler(channel) {
      handlers.delete(channel)
    },
  }

  function dispatch(channel, args) {
    const event = { sender: { id: senderId }, returnValue: undefined }
    for (const listener of listeners.get(channel) ?? []) listener(event, ...args)
    return event.returnValue
  }

  const ipcRenderer = {
    send(channel, ...args) {
      dispatch(channel, args)
    },
    sendSync(channel, ...args) {
      return dispatch(channel, args)
    },
    invoke(channel, ...args) {
      const handler = handlers.get(channel)
      if (!handler) return Promise.reject(new Error(`no handler for ${channel}`))
      return Promise.resolve(handler({ sender: { id: senderId } }, ...args))
    },
  }

  return { ipcMain, ipcRenderer }
}

async function testFlushDoesNotEndTasks(root) {
  const dir = path.join(root, 'flush')
  const hub = createElectronLoggerHub({ logDirectory: dir, format: 'ndjson' })
  const other = createElectronLoggerHub({ logDirectory: path.join(root, 'flush-other'), format: 'ndjson' })
  const appLogger = hub.createLogger({ module: 'APP' })
  const otherLogger = other.createLogger({ module: 'OTHER' })

  let releaseJob
  const job = appLogger.task(
    'job',
    async (mark) => {
      mark('mid')
      await new Promise((resolve) => {
        releaseJob = resolve
      })
      return 'done'
    },
    { id: 'job1', owner: 9 }
  )

  let releaseOther
  const otherJob = otherLogger.task('other', async () => {
    await new Promise((resolve) => {
      releaseOther = resolve
    })
  })

  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(hub.taskManager.getActiveTaskCount(), 1)
  assert.equal(other.taskManager.getActiveTaskCount(), 1)
  assert.equal(core.getActiveTaskCount(), 0)
  assert.notEqual(hub.taskManager, other.taskManager)
  assert.notEqual(hub.taskManager, core.getDefaultTaskManager())

  hub.flushSync()
  await hub.flush()
  assert.equal(hub.taskManager.getActiveTaskCount(), 1)
  assert.equal(readEntries(dir).some((entry) => String(entry.msg).includes('未完成')), false)

  const flushed = hub.flushActiveTasks('显式补记')
  assert.equal(flushed, 1)
  assert.equal(hub.taskManager.getActiveTaskCount(), 0)
  assert.equal(other.taskManager.getActiveTaskCount(), 1)
  hub.flushSync()
  const incomplete = readEntries(dir).find((entry) => entry.event === 'job' && entry.taskPhase === 'incomplete')
  assert.ok(incomplete)
  assert.equal(incomplete.taskPhase, 'incomplete')
  assert.match(incomplete.msg, /未完成\(显式补记\)/)
  assert.equal(other.taskManager.getActiveTaskCount(), 1)

  let releaseBye
  const bye = appLogger.task('bye', async () => {
    await new Promise((resolve) => {
      releaseBye = resolve
    })
  })
  await new Promise((resolve) => setImmediate(resolve))
  hub.shutdownSync()
  assert.equal(hub.taskManager.getActiveTaskCount(), 0)
  const shutdownLine = readEntries(dir).find((entry) => entry.event === 'bye' && entry.taskPhase === 'incomplete')
  assert.ok(shutdownLine)
  assert.match(shutdownLine.msg, /未完成\(应用退出\)/)
  assert.equal(other.taskManager.getActiveTaskCount(), 1)

  releaseJob()
  releaseBye()
  releaseOther()
  await job
  await bye
  await otherJob
  hub.flushSync()
  other.flushActiveTasks('收尾')
  other.flushSync()
}

async function testIpc(root) {
  const dir = path.join(root, 'ipc')
  const seen = []
  const hub = createElectronLoggerHub({
    logDirectory: dir,
    format: 'ndjson',
    sanitize: (entry) => ({ ...entry, msg: entry.msg.replace(/token/g, '***'), sanitized: entry.msg.includes('token') }),
    onEmit: (entry) => seen.push(entry.msg),
  })
  const ipc = createIpc(42)
  const detach = hub.attachIpc(ipc.ipcMain)
  const preload = createPreloadLogger(ipc.ipcRenderer, { module: 'UI', scope: 'UI' })
  const controls = createPreloadLogControls(ipc.ipcRenderer)

  assert.equal(hub.getModuleLogger('UI'), hub.getModuleLogger('UI'))
  assert.equal(controls.getEnabled(), true)
  assert.equal(controls.getRealtime(), false)
  assert.equal(await ipc.ipcRenderer.invoke(LOGGER_IPC_CHANNELS.control, { action: 'getEnabled' }), true)

  preload.info('click', 'ok', { a: 1 })
  preload.warn('click', 'careful')
  preload.error('click', 'bad token')
  hub.flushSync()
  const plain = readEntries(dir)
  assert.equal(plain[0].owner, 42)
  assert.equal(plain[0].module, 'UI')
  assert.equal(plain[0].event, 'click')
  assert.equal(plain[0].level, 'I')
  assert.equal(plain[0].data.a, 1)
  assert.equal(plain.find((entry) => entry.level === 'E').msg, 'bad ***')
  assert.ok(seen.includes('bad ***'))

  ipc.ipcRenderer.send(LOGGER_IPC_CHANNELS.log, {
    schemaVersion: 1,
    ts: Date.now(),
    level: 'W',
    module: 'NET',
    event: 'ping',
    msg: 'slow',
  })
  const renderer = createRendererLogger({ module: 'OLD' }, ipc.ipcRenderer)
  renderer.info('legacy', 'still-works')
  hub.flushSync()
  const forwarded = readEntries(dir)
  assert.equal(forwarded.find((entry) => entry.event === 'ping').owner, 42)
  assert.equal(forwarded.find((entry) => entry.event === 'legacy').owner, 42)
  assert.equal(forwarded.find((entry) => entry.event === 'legacy').module, 'OLD')

  // 常规缓冲模式（realtime=false）：主进程任务表合并为 1 行，并保留 scope
  assert.equal(hub.getRealtime(), false)
  const taskResult = await preload.task(
    'load',
    async (mark) => {
      mark('fetched', { n: 1 })
      return 7
    },
    { id: 't1', tag: 'page' }
  )
  assert.equal(taskResult, 7)
  hub.flushSync()
  const merged = readEntries(dir).find((entry) => entry.event === 'load' && entry.taskPhase === 'end')
  assert.ok(merged)
  assert.equal(merged.owner, 42)
  assert.equal(merged.scope, 'UI')
  assert.equal(merged.taskPhase, 'end')
  assert.equal(merged.data.marks[0].text, 'fetched')
  assert.equal(merged.data.marks[0].data.n, 1)
  assert.equal(merged.data.id, 't1')
  assert.equal(merged.data.tag, 'page')
  assert.equal(readEntries(dir).filter((entry) => entry.event === 'load').length, 1)

  const handle = preload.startTask('nav', { id: 'c1' })
  handle.mark('click')
  const crashed = hub.flushActiveTasks('进程崩溃', { owner: 42, level: 'error' })
  assert.equal(crashed, 1)
  assert.equal(hub.taskManager.getActiveTaskCount(), 0)
  hub.flushSync()
  const crashLine = readEntries(dir).find((entry) => entry.event === 'nav' && entry.taskPhase === 'incomplete')
  assert.ok(crashLine)
  assert.equal(crashLine.level, 'E')
  assert.equal(crashLine.owner, 42)
  assert.equal(crashLine.scope, 'UI')
  assert.match(crashLine.msg, /未完成\(进程崩溃\)/)

  ipc.ipcRenderer.send(LOGGER_IPC_CHANNELS.taskMark, {
    module: 'UI',
    scope: 'UI',
    id: 'missing',
    key: 'orphan',
    text: 'kept',
  })
  ipc.ipcRenderer.send(LOGGER_IPC_CHANNELS.taskEnd, {
    module: 'UI',
    scope: 'UI',
    id: 'missing-end',
    key: 'orphan',
    error: { message: 'boom' },
  })
  hub.flushSync()
  const fallback = readEntries(dir)
  const orphanMark = fallback.find((entry) => entry.msg === 'kept')
  assert.ok(orphanMark)
  assert.equal(orphanMark.event, undefined)
  assert.equal(orphanMark.scope, 'UI')
  assert.equal(orphanMark.data.id, 'missing')
  const orphanFailed = fallback.find((entry) => typeof entry.msg === 'string' && entry.msg.includes('boom'))
  assert.ok(orphanFailed)
  assert.equal(orphanFailed.event, undefined)
  assert.equal(orphanFailed.scope, 'UI')
  assert.equal(orphanFailed.level, 'E')

  // 实时写入模式（realtime=true）：降级为逐行即时落盘，不缓存合并
  assert.equal(controls.setRealtime(true), true)
  assert.equal(hub.getRealtime(), true)
  await preload.task(
    'slow',
    async (mark) => {
      mark('a')
      mark('b')
    },
    { id: 'd1' }
  )
  const degraded = readEntries(dir).filter((entry) => entry.event === 'slow')
  assert.deepEqual(
    degraded.map((entry) => entry.msg),
    ['开始', 'a', 'b', '结束']
  )
  assert.equal(degraded.every((entry) => entry.taskPhase === undefined), true)
  assert.equal(degraded.every((entry) => entry.owner === 42), true)
  assert.equal(controls.setRealtime(false), false)

  const beforeDisable = JSON.stringify(readEntries(dir))
  const seenBeforeDisable = seen.length
  assert.equal(controls.setEnabled(false), false)
  assert.equal(controls.getEnabled(), false)
  assert.equal(hub.getEnabled(), false)
  let ran = false
  const skipped = await preload.task('hidden-task', async () => {
    ran = true
    return 1
  })
  assert.equal(ran, true)
  assert.equal(skipped, 1)
  preload.info('hidden', 'nope')
  hub.flushSync()
  assert.equal(JSON.stringify(readEntries(dir)), beforeDisable)
  assert.equal(seen.length, seenBeforeDisable)

  assert.equal(controls.setEnabled(true), true)
  detach()
  preload.info('after', 'unbind')
  hub.flushSync()
  assert.equal(readEntries(dir).some((entry) => entry.event === 'after'), false)
  await assert.rejects(ipc.ipcRenderer.invoke(LOGGER_IPC_CHANNELS.control, { action: 'getEnabled' }))
}

async function testWorker(root) {
  const dir = path.join(root, 'worker')
  const hub = createElectronLoggerHub({ logDirectory: dir, format: 'ndjson', realtime: true })
  const child = new EventEmitter()
  const detach = hub.attachWorker(child)
  const workerLogger = createWorkerLogger((message) => child.emit('message', message), { module: 'JOB', scope: 'batch' })
  workerLogger.info('boot', 'started', { pid: 7 })
  workerLogger.warn('boot', 'slow')
  workerLogger.error('boot', 'failed')
  child.emit('message', { hello: 'ignore me' })
  child.emit('message', null)
  const entries = readEntries(dir)
  assert.equal(entries.filter((entry) => entry.module === 'JOB').length, 3)
  assert.equal(entries[0].event, 'boot')
  assert.equal(entries[0].scope, 'batch')
  assert.equal(entries[0].msg, 'started')
  assert.equal(entries[0].data.pid, 7)
  assert.equal(entries[2].level, 'E')

  detach()
  workerLogger.info('boot', 'after-unbind')
  assert.equal(readEntries(dir).some((entry) => entry.msg === 'after-unbind'), false)

  createWorkerLogger(() => {
    throw new Error('no parent')
  }, { module: 'JOB' }).info('boot', 'orphan')
}

async function testTogglesLevelAndBuffer(root) {
  const enabledChanges = []
  const realtimeChanges = []
  const seen = []
  const logs = []
  const originalLog = console.log
  const originalWarn = console.warn
  const originalError = console.error
  console.log = (...args) => logs.push(['log', args[0]])
  console.warn = (...args) => logs.push(['warn', args[0]])
  console.error = (...args) => logs.push(['error', args[0]])
  try {
    const dir = path.join(root, 'level')
    const hub = createElectronLoggerHub({
      logDirectory: dir,
      format: 'ndjson',
      realtime: true,
      minLevel: 'W',
      console: true,
      onEmit: (entry) => seen.push(entry.msg),
      onEnabledChange(value) {
        enabledChanges.push(value)
      },
      onRealtimeChange(value) {
        realtimeChanges.push(value)
      },
    })
    assert.equal(hub.getMinLevel(), 'W')
    const logger = hub.createLogger({ module: 'APP' })
    logger.info('skip', 'hidden-info')
    logger.warn('keep', 'shown-warn')
    logger.error('keep', 'shown-error')
    const first = readEntries(dir)
    assert.equal(first.some((entry) => entry.msg === 'hidden-info'), false)
    assert.equal(first.find((entry) => entry.msg === 'shown-warn').level, 'W')
    assert.equal(first.find((entry) => entry.msg === 'shown-error').level, 'E')
    assert.deepEqual(seen, ['shown-warn', 'shown-error'])
    assert.deepEqual(
      logs.map((item) => item[0]),
      ['warn', 'error']
    )

    assert.equal(hub.setMinLevel('E'), 'E')
    assert.equal(hub.getMinLevel(), 'E')
    logger.warn('skip', 'hidden-warn')
    logger.error('keep', 'only-error')
    assert.equal(readEntries(dir).some((entry) => entry.msg === 'hidden-warn'), false)
    assert.equal(readEntries(dir).some((entry) => entry.msg === 'only-error'), true)
    assert.equal(seen.includes('hidden-warn'), false)
    assert.equal(seen.includes('only-error'), true)

    assert.equal(hub.setEnabled(false), false)
    assert.deepEqual(enabledChanges, [false])
    assert.equal(hub.setRealtime(true), true)
    assert.deepEqual(realtimeChanges, [true])
    const before = seen.length
    const consoleBefore = logs.length
    logger.error('keep', 'while-off')
    assert.equal(readEntries(dir).some((entry) => entry.msg === 'while-off'), false)
    assert.equal(seen.length, before)
    assert.equal(logs.length, consoleBefore)

    assert.equal(hub.setEnabled(true), true)
    assert.deepEqual(enabledChanges, [false, true])
    assert.equal(hub.setRealtime(false), false)
    assert.deepEqual(realtimeChanges, [true, false])
  } finally {
    console.log = originalLog
    console.warn = originalWarn
    console.error = originalError
  }

  let thrown = 0
  const noisy = createElectronLoggerHub({
    logDirectory: path.join(root, 'toggle-throw'),
    format: 'ndjson',
    onEnabledChange() {
      thrown += 1
      throw new Error('enabled persist failed')
    },
    onRealtimeChange() {
      thrown += 1
      throw new Error('realtime persist failed')
    },
  })
  assert.equal(noisy.setEnabled(false), false)
  assert.equal(noisy.getEnabled(), false)
  assert.equal(noisy.setRealtime(true), true)
  assert.equal(noisy.getRealtime(), true)
  assert.equal(thrown, 2)

  const defaults = createElectronLoggerHub({ logDirectory: path.join(root, 'defaults'), format: 'ndjson' })
  assert.equal(defaults.getEnabled(), true)
  assert.equal(defaults.getRealtime(), false)
  assert.equal(defaults.getMinLevel(), 'I')

  const countDir = path.join(root, 'buf-count')
  const countHub = createElectronLoggerHub({
    logDirectory: countDir,
    format: 'ndjson',
    buffer: { maxCount: 1 },
  })
  const countLogger = countHub.createLogger({ module: 'BUF' })
  countLogger.info('a', 'one')
  assert.equal(readEntries(countDir).length, 0)
  countLogger.info('b', 'two')
  await waitFor(() => readEntries(countDir).length >= 2, 'maxCount flush')

  const delayDir = path.join(root, 'buf-delay')
  const delayHub = createElectronLoggerHub({
    logDirectory: delayDir,
    format: 'ndjson',
    buffer: { flushIntervalMs: 30 },
  })
  delayHub.createLogger({ module: 'BUF' }).info('tick', 'soon')
  assert.equal(readEntries(delayDir).length, 0)
  await waitFor(() => readEntries(delayDir).some((entry) => entry.msg === 'soon'), 'flushIntervalMs')

  const longDir = path.join(root, 'buf-long')
  const longHub = createElectronLoggerHub({
    logDirectory: longDir,
    format: 'ndjson',
    buffer: { maxLineLength: 10, flushIntervalMs: 60000 },
  })
  longHub.createLogger({ module: 'BUF' }).info('long', 'x'.repeat(20))
  await waitFor(() => readEntries(longDir).some((entry) => entry.event === 'long'), 'maxLineLength')
}

async function testFreeText(root) {
  const textDir = path.join(root, 'free-text')
  const textHub = createElectronLoggerHub({ logDirectory: textDir, format: 'ndjson', realtime: true })
  assert.equal(textHub.getModuleLogger('UI', 'window'), textHub.getModuleLogger('UI', 'window'))
  assert.notEqual(textHub.getModuleLogger('UI'), textHub.getModuleLogger('UI', 'window'))
  textHub.getModuleLogger('UI', 'window').info('页面开始加载', { windowName: 'IM视图' })
  textHub.getModuleLogger('SYSTEM').info('app.start', '应用启动')
  const textEntries = readEntries(textDir)
  const page = textEntries.find((entry) => entry.msg === '页面开始加载')
  assert.equal(page.module, 'UI')
  assert.equal(page.scope, 'window')
  assert.equal(page.event, undefined)
  assert.equal(page.data.windowName, 'IM视图')
  const started = textEntries.find((entry) => entry.msg === '应用启动')
  assert.equal(started.module, 'SYSTEM')
  assert.equal(started.event, 'app.start')
  assert.equal(started.scope, undefined)

  const shortDir = path.join(root, 'free-short')
  const shortHub = createElectronLoggerHub({
    logDirectory: shortDir,
    format: 'ndjson',
    shortKeys: true,
    realtime: true,
  })
  shortHub.getModuleLogger('UI', 'window').info('页面开始加载', { windowName: 'IM视图' })
  shortHub.getModuleLogger('SYSTEM').info('app.start', '应用启动')
  const raw = fs
    .readFileSync(path.join(shortDir, `${formatLocalDate()}.xlog`), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
  assert.equal(raw[0].m, 'UI')
  assert.equal(raw[0].sc, 'window')
  assert.equal('e' in raw[0], false)
  assert.equal(raw[0].event, undefined)
  assert.equal(raw[0].msg, '页面开始加载')
  assert.equal(raw[1].m, 'SYSTEM')
  assert.equal(raw[1].e, 'app.start')
  assert.equal('sc' in raw[1], false)

  const ipcDir = path.join(root, 'free-ipc')
  const ipcHub = createElectronLoggerHub({ logDirectory: ipcDir, format: 'ndjson', realtime: true })
  const ipc = createIpc(7)
  ipcHub.attachIpc(ipc.ipcMain)
  const preload = createPreloadLogger(ipc.ipcRenderer, { module: 'UI', scope: 'window' })
  preload.log('渲染进程自由文本')
  preload.errorArgs('渲染进程错误文本')
  preload.info('页面开始加载', { windowName: 'IM视图' })
  preload.info('click', '按钮点击', { id: 1 })
  const renderer = createRendererLogger({ module: 'OLD', scope: 'legacy' }, ipc.ipcRenderer)
  renderer.info('旧通道自由文本')
  const ipcEntries = readEntries(ipcDir)
  const preloadFree = ipcEntries.find((entry) => entry.msg === '渲染进程自由文本')
  assert.equal(preloadFree.event, undefined)
  assert.equal(preloadFree.scope, 'window')
  assert.equal(preloadFree.level, 'I')
  const preloadErr = ipcEntries.find((entry) => entry.msg === '渲染进程错误文本')
  assert.equal(preloadErr.event, undefined)
  assert.equal(preloadErr.scope, 'window')
  assert.equal(preloadErr.level, 'E')
  const preloadPage = ipcEntries.find((entry) => entry.msg === '页面开始加载')
  assert.equal(preloadPage.event, undefined)
  assert.equal(preloadPage.scope, 'window')
  assert.equal(preloadPage.data.windowName, 'IM视图')
  const click = ipcEntries.find((entry) => entry.msg === '按钮点击')
  assert.equal(click.event, 'click')
  assert.equal(click.scope, 'window')
  const legacyFree = ipcEntries.find((entry) => entry.msg === '旧通道自由文本')
  assert.equal(legacyFree.event, undefined)
  assert.equal(legacyFree.scope, 'legacy')
  assert.equal(legacyFree.module, 'OLD')

  const workerDir = path.join(root, 'free-worker')
  const workerHub = createElectronLoggerHub({ logDirectory: workerDir, format: 'ndjson', realtime: true })
  const child = new EventEmitter()
  workerHub.attachWorker(child)
  const workerLogger = createWorkerLogger((message) => child.emit('message', message), { module: 'JOB', scope: 'batch' })
  workerLogger.info('子进程自由文本', { n: 1 })
  workerLogger.info('boot', 'started')
  const workerEntries = readEntries(workerDir)
  const workerFree = workerEntries.find((entry) => entry.msg === '子进程自由文本')
  assert.equal(workerFree.event, undefined)
  assert.equal(workerFree.scope, 'batch')
  assert.equal(workerFree.data.n, 1)
  const workerBoot = workerEntries.find((entry) => entry.msg === 'started')
  assert.equal(workerBoot.event, 'boot')
  assert.equal(workerBoot.scope, 'batch')
}

async function testHubMaintenance(root) {
  const today = ymd(0)
  const recent = ymd(-1)
  const expired = ymd(-30)

  const keepDir = path.join(root, 'hub-keep')
  fs.mkdirSync(keepDir, { recursive: true })
  fs.writeFileSync(path.join(keepDir, `${today}.xlog`), 'today\n')
  fs.writeFileSync(path.join(keepDir, `${recent}.xlog`), 'recent\n')
  fs.writeFileSync(path.join(keepDir, `${expired}.xlog`), 'old\n')
  const keepHub = createElectronLoggerHub({ logDirectory: keepDir, format: 'ndjson' })
  await keepHub.runMaintenance({ retentionDays: 14, compressOld: false })
  assert.equal(fs.readFileSync(path.join(keepDir, `${today}.xlog`), 'utf8'), 'today\n')
  assert.equal(fs.readFileSync(path.join(keepDir, `${recent}.xlog`), 'utf8'), 'recent\n')
  assert.equal(fs.existsSync(path.join(keepDir, `${recent}.xlogz`)), false)
  assert.equal(fs.existsSync(path.join(keepDir, `${expired}.xlog`)), false)

  const zipDir = path.join(root, 'hub-zip')
  fs.mkdirSync(zipDir, { recursive: true })
  fs.writeFileSync(path.join(zipDir, `${today}.xlog`), 'today\n')
  fs.writeFileSync(path.join(zipDir, `${recent}.xlog`), 'zip-me\n')
  fs.writeFileSync(path.join(zipDir, `${expired}.xlog`), 'old\n')
  fs.writeFileSync(path.join(zipDir, `${ymd(-40)}.xlogz`), 'expired-z')
  fs.writeFileSync(path.join(zipDir, `${ymd(-40)}.log.gz`), 'expired-gz')
  const zipHub = createElectronLoggerHub({ logDirectory: zipDir, format: 'ndjson' })
  await zipHub.runMaintenance({ retentionDays: 14, compressOld: true })
  assert.equal(fs.readFileSync(path.join(zipDir, `${today}.xlog`), 'utf8'), 'today\n')
  assert.equal(fs.existsSync(path.join(zipDir, `${recent}.xlog`)), false)
  const zipped = fs.readFileSync(path.join(zipDir, `${recent}.xlogz`))
  assert.equal(zipped[0], 0x1f)
  assert.equal(zipped[1], 0x8b)
  assert.equal(zlib.gunzipSync(zipped).toString(), 'zip-me\n')
  assert.equal(fs.existsSync(path.join(zipDir, `${expired}.xlog`)), false)
  assert.equal(fs.existsSync(path.join(zipDir, `${ymd(-40)}.xlogz`)), false)
  assert.equal(fs.existsSync(path.join(zipDir, `${ymd(-40)}.log.gz`)), false)
  assert.equal(fs.readdirSync(zipDir).some((name) => name.endsWith('.partial')), false)
}

function testParse() {
  const plain = parseLogFileName('2026-01-02.log')
  assert.equal(plain.shardIndex, 0)
  assert.equal(plain.isGzip, false)
  assert.equal(plain.dateStr, '2026-01-02')
  assert.equal(plain.timestamp, new Date(2026, 0, 2).getTime())
  const parsedDate = new Date(plain.timestamp)
  assert.equal(parsedDate.getFullYear(), 2026)
  assert.equal(parsedDate.getMonth(), 0)
  assert.equal(parsedDate.getDate(), 2)
  assert.equal(parsedDate.getHours(), 0)
  assert.equal(parseLogFileDate('2026-01-02.log'), plain.timestamp)

  const shard = parseLogFileName('/var/log/2026-01-02.1.log')
  assert.equal(shard.shardIndex, 1)
  assert.equal(shard.isGzip, false)
  const gz = parseLogFileName('2026-01-02.log.gz')
  assert.equal(gz.shardIndex, 0)
  assert.equal(gz.isGzip, true)
  const shardGz = parseLogFileName('2026-01-02.2.log.gz')
  assert.equal(shardGz.shardIndex, 2)
  assert.equal(shardGz.isGzip, true)
  assert.equal(parseLogFileDate('2026-01-02.2.log.gz'), plain.timestamp)
  assert.equal(parseLogFileName('2026-01-02.10.log').shardIndex, 10)

  const xlogPlain = parseLogFileName('2026-01-02.xlog')
  assert.equal(xlogPlain.extension, '.xlog')
  assert.equal(xlogPlain.shardIndex, 0)
  assert.equal(xlogPlain.isGzip, false)
  const xlogShardGz = parseLogFileName('2026-01-02.3.xlog.gz')
  assert.equal(xlogShardGz.extension, '.xlog')
  assert.equal(xlogShardGz.shardIndex, 3)
  assert.equal(xlogShardGz.isGzip, true)

  const xlogz = parseLogFileName('2026-01-02.xlogz')
  assert.equal(xlogz.extension, '.xlogz')
  assert.equal(xlogz.shardIndex, 0)
  assert.equal(xlogz.isGzip, true)
  assert.equal(parseLogFileName('2026-01-02.4.xlogz').shardIndex, 4)
  assert.equal(parseLogFileDate('2026-01-02.xlogz'), plain.timestamp)

  const custom = parseLogFileName('main-2026-01-02.1.mylog', { filePrefix: 'main-', fileExtension: '.mylog' })
  assert.equal(custom.extension, '.mylog')
  assert.equal(custom.shardIndex, 1)
  assert.equal(custom.isGzip, false)
  const customGzip = parseLogFileName('main-2026-01-02.mylog.gz', { filePrefix: 'main-', fileExtension: 'mylog' })
  assert.equal(customGzip.extension, '.mylog')
  assert.equal(customGzip.isGzip, true)
  const customCompressed = parseLogFileName('main-2026-01-02.xlogz', { filePrefix: 'main-', fileExtension: '.mylog' })
  assert.equal(customCompressed.extension, '.xlogz')
  assert.equal(customCompressed.isGzip, true)
  assert.equal(parseLogFileName('other-2026-01-02.mylog', { filePrefix: 'main-', fileExtension: '.mylog' }), null)
  assert.equal(parseLogFileName('main-2026-01-02.log', { filePrefix: 'main-', fileExtension: '.mylog' }), null)
  assert.equal(parseLogFileName('2026-01-02.xlog', { filePrefix: 'main-' }), null)
  assert.equal(parseLogFileName('main+2026-01-02.xlog', { filePrefix: 'main+' }).dateStr, '2026-01-02')
  assert.equal(parseLogFileName('mainX2026-01-02.xlog', { filePrefix: 'main+' }), null)

  for (const name of ['nope.txt', '2026-13-01.log', '2026-02-31.log', '2026-01-02.log.bak', '2026-01-02.x.log', '2026-01-02.x.xlog', 'notes.log', 'notes.xlog']) {
    assert.equal(parseLogFileName(name), null, name)
    assert.equal(Number.isNaN(parseLogFileDate(name)), true, name)
  }
}

async function testMaintenance(root) {
  const today = ymd(0)
  const recent = ymd(-1)
  const shardDay = ymd(-2)
  const expired = ymd(-30)

  const dir = path.join(root, 'maintain')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, `${today}.xlog`), 'today-xlog\n')
  fs.writeFileSync(path.join(dir, `${recent}.xlog`), 'recent-xlog\n')
  fs.writeFileSync(path.join(dir, `${expired}.xlog`), 'old-xlog\n')
  fs.writeFileSync(path.join(dir, `${recent}.log`), 'recent-log\n')
  fs.writeFileSync(path.join(dir, `${expired}.log`), 'old-log\n')
  fs.writeFileSync(path.join(dir, `${ymd(-40)}.xlogz`), 'expired-z')
  fs.writeFileSync(path.join(dir, `${ymd(-40)}.log.gz`), 'older-gz')
  fs.writeFileSync(path.join(dir, 'notes.xlog'), 'keep\n')

  const pending = runStartupLogMaintenance({ logDirectory: dir, retentionDays: 14 })
  assert.equal(typeof pending.then, 'function')
  await pending

  assert.equal(fs.readFileSync(path.join(dir, `${today}.xlog`), 'utf8'), 'today-xlog\n')
  assert.equal(fs.readFileSync(path.join(dir, `${recent}.xlog`), 'utf8'), 'recent-xlog\n')
  assert.equal(fs.existsSync(path.join(dir, `${recent}.xlogz`)), false)
  assert.equal(fs.readFileSync(path.join(dir, `${recent}.log`), 'utf8'), 'recent-log\n')
  assert.equal(fs.existsSync(path.join(dir, `${expired}.xlog`)), false)
  assert.equal(fs.existsSync(path.join(dir, `${expired}.log`)), false)
  assert.equal(fs.existsSync(path.join(dir, `${ymd(-40)}.xlogz`)), false)
  assert.equal(fs.existsSync(path.join(dir, `${ymd(-40)}.log.gz`)), false)
  assert.equal(fs.readFileSync(path.join(dir, 'notes.xlog'), 'utf8'), 'keep\n')

  const zipDir = path.join(root, 'maintain-zip')
  fs.mkdirSync(zipDir, { recursive: true })
  fs.writeFileSync(path.join(zipDir, `${today}.xlog`), 'today-xlog\n')
  fs.writeFileSync(path.join(zipDir, `${recent}.xlog`), 'recent-xlog\n')
  fs.writeFileSync(path.join(zipDir, `${shardDay}.1.xlog`), 'shard-xlog\n')
  fs.writeFileSync(path.join(zipDir, `${expired}.xlog`), 'old-xlog\n')
  fs.writeFileSync(path.join(zipDir, `${ymd(-40)}.xlogz`), 'expired-z')
  fs.writeFileSync(path.join(zipDir, `${ymd(-41)}.log.gz`), 'older-gz')
  fs.writeFileSync(path.join(zipDir, 'notes.xlog'), 'keep\n')
  await runStartupLogMaintenance({ logDirectory: zipDir, retentionDays: 14, compressOld: true })
  assert.equal(fs.readFileSync(path.join(zipDir, `${today}.xlog`), 'utf8'), 'today-xlog\n')
  assert.equal(fs.existsSync(path.join(zipDir, `${recent}.xlog`)), false)
  const recentZ = fs.readFileSync(path.join(zipDir, `${recent}.xlogz`))
  assert.equal(recentZ[0], 0x1f)
  assert.equal(recentZ[1], 0x8b)
  assert.equal(zlib.gunzipSync(recentZ).toString(), 'recent-xlog\n')
  assert.equal(zlib.gunzipSync(fs.readFileSync(path.join(zipDir, `${shardDay}.1.xlogz`))).toString(), 'shard-xlog\n')
  assert.equal(fs.existsSync(path.join(zipDir, `${expired}.xlog`)), false)
  assert.equal(fs.existsSync(path.join(zipDir, `${ymd(-40)}.xlogz`)), false)
  assert.equal(fs.existsSync(path.join(zipDir, `${ymd(-41)}.log.gz`)), false)
  assert.equal(fs.readFileSync(path.join(zipDir, 'notes.xlog'), 'utf8'), 'keep\n')
  assert.equal(fs.readdirSync(zipDir).some((name) => name.endsWith('.partial')), false)

  const customDir = path.join(root, 'maintain-custom')
  const customHub = createElectronLoggerHub({
    logDirectory: customDir,
    format: 'ndjson',
    realtime: true,
    maxFileSizeBytes: 300,
    filePrefix: 'main-',
    fileExtension: '.mylog',
  })
  const customLogger = customHub.createLogger({ module: 'FS' })
  customLogger.info('a', 'A'.repeat(400))
  customLogger.info('b', 'B'.repeat(400))
  assert.ok(fs.existsSync(path.join(customDir, `main-${today}.mylog`)))
  assert.ok(fs.existsSync(path.join(customDir, `main-${today}.1.mylog`)))
  fs.writeFileSync(path.join(customDir, `main-${recent}.mylog`), 'main-recent\n')
  fs.writeFileSync(path.join(customDir, `other-${recent}.mylog`), 'other-recent\n')
  fs.writeFileSync(path.join(customDir, `main-${expired}.mylog`), 'main-old\n')
  fs.writeFileSync(path.join(customDir, 'notes.xlog'), 'notes\n')
  await customHub.runMaintenance({ retentionDays: 14, compressOld: true })
  assert.equal(fs.existsSync(path.join(customDir, `main-${recent}.mylog`)), false)
  assert.equal(zlib.gunzipSync(fs.readFileSync(path.join(customDir, `main-${recent}.xlogz`))).toString(), 'main-recent\n')
  assert.equal(fs.readFileSync(path.join(customDir, `other-${recent}.mylog`), 'utf8'), 'other-recent\n')
  assert.equal(fs.existsSync(path.join(customDir, `main-${expired}.mylog`)), false)
  assert.equal(fs.readFileSync(path.join(customDir, 'notes.xlog'), 'utf8'), 'notes\n')
  assert.ok(fs.existsSync(path.join(customDir, `main-${today}.mylog`)))

  const bareExtDir = path.join(root, 'maintain-bare-ext')
  const bareHub = createElectronLoggerHub({
    logDirectory: bareExtDir,
    format: 'ndjson',
    realtime: true,
    fileExtension: 'mylog',
  })
  bareHub.createLogger({ module: 'FS' }).info('bare', 'ext')
  assert.ok(fs.existsSync(path.join(bareExtDir, `${today}.mylog`)))

  assert.throws(() => createElectronLoggerHub({ logDirectory: path.join(root, 'bad-prefix'), filePrefix: 'a/b' }), /filePrefix/)
  assert.throws(() => createElectronLoggerHub({ logDirectory: path.join(root, 'bad-prefix'), filePrefix: '..' }), /filePrefix/)
  assert.throws(() => createElectronLoggerHub({ logDirectory: path.join(root, 'bad-prefix'), filePrefix: 'a\nb' }), /filePrefix/)
  assert.throws(() => createElectronLoggerHub({ logDirectory: path.join(root, 'bad-ext'), fileExtension: 'my log' }), /fileExtension/)
  assert.throws(() => createElectronLoggerHub({ logDirectory: path.join(root, 'bad-ext'), fileExtension: '' }), /fileExtension/)
  assert.throws(() => createElectronLoggerHub({ logDirectory: path.join(root, 'bad-zext'), compressedExtension: '.x/z' }), /compressedExtension/)

  const overrideDir = path.join(root, 'maintain-override')
  fs.mkdirSync(overrideDir, { recursive: true })
  fs.writeFileSync(path.join(overrideDir, `main-${recent}.xlog`), 'mine\n')
  fs.writeFileSync(path.join(overrideDir, `${recent}.xlog`), 'other\n')
  const overrideHub = createElectronLoggerHub({ logDirectory: overrideDir, format: 'ndjson' })
  await overrideHub.runMaintenance({ retentionDays: 14, compressOld: true, filePrefix: 'main-' })
  assert.equal(fs.existsSync(path.join(overrideDir, `main-${recent}.xlog`)), false)
  assert.equal(zlib.gunzipSync(fs.readFileSync(path.join(overrideDir, `main-${recent}.xlogz`))).toString(), 'mine\n')
  assert.equal(fs.readFileSync(path.join(overrideDir, `${recent}.xlog`), 'utf8'), 'other\n')

  const syncDir = path.join(root, 'maintain-sync')
  fs.mkdirSync(syncDir, { recursive: true })
  fs.writeFileSync(path.join(syncDir, `${recent}.xlog`), 'sync-me\n')
  fs.writeFileSync(path.join(syncDir, `${shardDay}.xlog`), 'leave-me\n')
  cleanupAndCompressOldLogsSync({ logDirectory: syncDir, retentionDays: 14 })
  assert.equal(fs.readFileSync(path.join(syncDir, `${recent}.xlog`), 'utf8'), 'sync-me\n')
  assert.equal(fs.existsSync(path.join(syncDir, `${recent}.xlogz`)), false)
  cleanupAndCompressOldLogsSync({ logDirectory: syncDir, retentionDays: 14, compressOld: true })
  assert.equal(zlib.gunzipSync(fs.readFileSync(path.join(syncDir, `${recent}.xlogz`))).toString(), 'sync-me\n')
  assert.equal(zlib.gunzipSync(fs.readFileSync(path.join(syncDir, `${shardDay}.xlogz`))).toString(), 'leave-me\n')
  assert.equal(fs.existsSync(path.join(syncDir, `${recent}.xlog`)), false)
  assert.equal(fs.existsSync(path.join(syncDir, `${shardDay}.xlog`)), false)
}

async function testCrashAndFormat(root) {
  const dir = path.join(root, 'crash')
  const hub = createElectronLoggerHub({ logDirectory: dir, format: 'ndjson' })
  const crashLogger = hub.createLogger({ module: 'CRASH' })
  writeLastExitState(dir, 'exception-restart')
  logLastExitStateOnStart(crashLogger, dir)
  hub.flushSync()
  const exitLine = readEntries(dir).find((entry) => entry.event === 'lastExit.state')
  assert.ok(exitLine)
  assert.match(exitLine.msg, /异常后主动重启/)
  assert.equal(fs.readFileSync(path.join(dir, 'last-exit-state'), 'utf8'), 'running')

  const customDir = path.join(root, 'crash-custom')
  const customHub = createElectronLoggerHub({ logDirectory: customDir, format: 'ndjson', realtime: true })
  const customLogger = customHub.createLogger({ module: 'CRASH' })
  writeLastExitState(customDir, 'clean')
  logLastExitStateOnStart(customLogger, customDir, { stateLabels: { clean: '自定义正常' } })
  assert.equal(readEntries(customDir).find((entry) => entry.event === 'lastExit.state').msg, '自定义正常')

  const handle = crashLogger.startTask('render', { id: 'r1', owner: 3 })
  handle.mark('paint')
  handleRenderProcessGone(crashLogger, { reason: 'crashed', exitCode: 5, owner: 3 }, { logDirectory: dir, hub, getLastCrashReportId: () => 'dump-1' })
  hub.flushSync()
  assert.equal(hub.taskManager.getActiveTaskCount(), 0)
  const incomplete = readEntries(dir).find((entry) => entry.event === 'render' && entry.taskPhase === 'incomplete')
  assert.ok(incomplete)
  assert.equal(incomplete.level, 'E')
  assert.equal(incomplete.owner, 3)
  assert.match(incomplete.msg, /未完成\(进程崩溃 crashed\)/)
  const detected = readEntries(dir).find((entry) => entry.event === 'crash.detected')
  assert.equal(detected.traceId, 'dump-1')
  assert.equal(detected.data.exitCode, 5)
  assert.equal(fs.readFileSync(path.join(dir, 'last-exit-state'), 'utf8'), 'exception-restart')

  const globalHub = createElectronLoggerHub({ logDirectory: path.join(root, 'global-crash'), format: 'ndjson' })
  const globalLogger = globalHub.createLogger({ module: 'CRASH' })
  const outside = core.getDefaultTaskManager()
  const outsideHandle = outside.startManualTask('stray', {
    id: 's1',
    owner: 8,
    scope: 'CRASH',
    emit: () => {},
  })
  outsideHandle.mark('x')
  const before = outside.getActiveTaskCount()
  handleRenderProcessGone(globalLogger, { reason: 'gone', owner: 3 }, { logDirectory: path.join(root, 'global-crash'), hub: globalHub })
  assert.equal(outside.getActiveTaskCount(), before)
  outside.flushActiveTasks('清理测试')

  const shortDir = path.join(root, 'short')
  const shortHub = createElectronLoggerHub({ logDirectory: shortDir, format: 'ndjson', shortKeys: true, realtime: true })
  shortHub.createLogger({ module: 'NET' }).info('up', 'ok')
  const raw = fs.readFileSync(path.join(shortDir, `${formatLocalDate()}.xlog`), 'utf8').trim()
  const shortEntry = JSON.parse(raw)
  assert.equal(shortEntry.m, 'NET')
  assert.equal(shortEntry.module, undefined)
  assert.equal(shortEntry.msg, 'ok')

  const rollDir = path.join(root, 'roll')
  const rollHub = createElectronLoggerHub({
    logDirectory: rollDir,
    format: 'ndjson',
    realtime: true,
    maxFileSizeBytes: 300,
  })
  const rollLogger = rollHub.createLogger({ module: 'FS' })
  rollLogger.info('a', 'A'.repeat(400))
  rollLogger.info('b', 'B'.repeat(400))
  const names = fs.readdirSync(rollDir)
  assert.ok(names.includes(`${formatLocalDate()}.xlog`))
  assert.ok(names.includes(`${formatLocalDate()}.1.xlog`))
  const firstLines = fs.readFileSync(path.join(rollDir, `${formatLocalDate()}.xlog`), 'utf8').trim().split('\n')
  assert.equal(core.parseLine(firstLines[0])?.event, 'a')

  const legacyDir = path.join(root, 'legacy-ext')
  const legacyHub = createElectronLoggerHub({
    logDirectory: legacyDir,
    fileExtension: '.log',
    format: 'ndjson',
    realtime: true,
  })
  legacyHub.createLogger({ module: 'LEGACY' }).info('old', 'compat')
  assert.ok(fs.existsSync(path.join(legacyDir, `${formatLocalDate()}.log`)))

  const asyncDir = path.join(root, 'async-sink')
  const asyncHub = createElectronLoggerHub({ logDirectory: asyncDir, format: 'ndjson', realtime: false })
  asyncHub.createLogger({ module: 'FS' }).info('queued', 'from-async')
  await asyncHub.flush()
  assert.equal(readEntries(asyncDir).find((entry) => entry.event === 'queued').msg, 'from-async')

  const singleDir = path.join(root, 'single')
  const single = createElectronLogger({ module: 'ONE', logDirectory: singleDir, format: 'ndjson', realtime: true })
  single.info('boot', 'ready')
  assert.equal(readEntries(singleDir)[0].msg, 'ready')

  const logs = []
  const originalLog = console.log
  const originalWarn = console.warn
  const originalError = console.error
  console.log = (...args) => logs.push(['log', args[0]])
  console.warn = (...args) => logs.push(['warn', args[0]])
  console.error = (...args) => logs.push(['error', args[0]])
  try {
    const consoleHub = createElectronLoggerHub({
      logDirectory: path.join(root, 'console'),
      format: 'ndjson',
      realtime: true,
      console: true,
    })
    const consoleLogger = consoleHub.createLogger({ module: 'C' })
    consoleLogger.info('hi', 'there')
    consoleLogger.warn('hi', 'careful')
    consoleLogger.error('hi', 'bad')
    consoleHub.getModuleLogger('UI', 'window').info('页面开始加载')
    consoleHub.getModuleLogger('SYSTEM').info('app.start', '应用启动')
  } finally {
    console.log = originalLog
    console.warn = originalWarn
    console.error = originalError
  }
  assert.deepEqual(logs, [
    ['log', '[C] hi there'],
    ['warn', '[C] hi careful'],
    ['error', '[C] hi bad'],
    ['log', '[UI:window] 页面开始加载'],
    ['log', '[SYSTEM] app.start 应用启动'],
  ])
}

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'logger-adapter-e2e-'))
  try {
    await testFlushDoesNotEndTasks(root)
    await testIpc(root)
    await testWorker(root)
    await testTogglesLevelAndBuffer(root)
    await testFreeText(root)
    await testHubMaintenance(root)
    testParse()
    await testMaintenance(root)
    await testCrashAndFormat(root)
    console.log('e2e ok')
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
}

main().catch((err) => {
  console.error(err)
  process.exitCode = 1
})
