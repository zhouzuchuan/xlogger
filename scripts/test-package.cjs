// 使用真正的 npm 压缩包验证发布边界，不能依赖 workspace 链接或源码目录。
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const vm = require('node:vm')
const { execFileSync } = require('node:child_process')
const { createRequire } = require('node:module')

const root = path.resolve(__dirname, '..')
const temporary = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'xlogger-package-')))
const consumer = path.join(temporary, 'consumer')
const tsc = path.join(root, 'node_modules/typescript/bin/tsc')

try {
  const tarballs = []
  for (const directory of ['core', 'adapter-electron', 'adapter-react-native']) {
    const manifest = JSON.parse(fs.readFileSync(path.join(root, 'packages', directory, 'package.json'), 'utf8'))
    const output = execFileSync('npm', ['pack', path.join(root, 'packages', directory), '--json', '--silent'], {
      cwd: temporary, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'],
    })
    // 兼容旧版 npm 将 prepack 标题写到 JSON 数组前的输出。
    const [pack] = JSON.parse(output.slice(output.indexOf('[\n')))
    const files = pack.files.map(file => file.path)
    assert.equal(pack.name, manifest.name)
    assert.equal(pack.version, manifest.version)
    assert.ok(files.includes('README.md'), `${manifest.name}: missing README`)
    assert.ok(files.includes('dist/index.js'), `${manifest.name}: missing runtime`)
    assert.ok(files.includes('dist/index.d.ts'), `${manifest.name}: missing types`)
    assert.ok(files.every(file => file === 'package.json' || file === 'README.md' || /^LICEN[CS]E/.test(file) ||
      /^dist\/.*\.(js|d\.ts|js\.map)$/.test(file) || (directory === 'core' && ['pure.js', 'pure.d.ts'].includes(file))),
    `${manifest.name}: unexpected packed files`)
    // npm 8 的 scoped 包 JSON 文件名可能保留 @scope/，实际落盘时使用 scope-name。
    tarballs.push(path.join(temporary, pack.filename.replace(/^@/, '').replace('/', '-')))
    console.log(`${manifest.name}: ${files.length} packed files, ${pack.size} bytes`)
  }

  fs.mkdirSync(consumer)
  fs.writeFileSync(path.join(consumer, 'package.json'), JSON.stringify({ name: 'xlogger-package-consumer', private: true }))
  execFileSync('npm', ['install', '--offline', '--engine-strict', '--ignore-scripts', '--no-audit', '--no-fund', '--no-package-lock', ...tarballs], {
    cwd: consumer, stdio: 'inherit',
  })
  const requireConsumer = createRequire(path.join(consumer, 'package.json'))
  for (const directory of ['core', 'adapter-electron', 'adapter-react-native']) {
    const name = directory === 'core' ? '@xlogger/core' : `@xlogger/${directory}`
    assert.ok(fs.realpathSync(requireConsumer.resolve(name)).startsWith(consumer + path.sep), 'must load installed tarball')
  }

  fs.writeFileSync(path.join(consumer, 'smoke.cjs'), `
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const core = require('@xlogger/core')
const pure = require('@xlogger/core/pure')
const { createElectronLoggerHub, formatLocalDate, XLOG_COMPRESSED_EXT } = require('@xlogger/adapter-electron')
const entries = []
core.createLogger({ module: 'NODE' }, entry => entries.push(entry)).info('installed')
assert.equal(entries[0].msg, 'installed')
assert.equal(entries[0].schemaVersion, 2)
assert.equal(typeof pure.createBrowserLogger, 'function')
assert.equal(typeof pure.createTraceId, 'function')
assert.equal(typeof core.createTraceId, 'function')
assert.equal(pure.createTaskManager, undefined)
assert.match(core.createTraceId(), /^[0-9a-f]{32}$/)
assert.equal(core.XLOG_COMPRESSED_EXT, '.xlogz')
assert.equal(pure.XLOG_COMPRESSED_EXT, '.xlogz')
assert.equal(XLOG_COMPRESSED_EXT, '.xlogz')
const logDirectory = path.join(__dirname, 'logs')
const hub = createElectronLoggerHub({ logDirectory, realtime: true })
hub.getModuleLogger('INSTALLED').info('package.test', 'written')
hub.shutdownSync()
const writtenPath = path.join(logDirectory, formatLocalDate() + '.xlog')
const written = fs.readFileSync(writtenPath)
assert.equal(written[0], 0x7b)
const packed = JSON.parse(written.toString('utf8'))
assert.equal(packed.msg, 'written')
assert.equal(packed.v, 2)
assert.equal(packed.m, 'INSTALLED')
assert.equal(packed.module, undefined)
assert.equal(fs.existsSync(path.join(logDirectory, formatLocalDate() + '.xlogz')), false)
assert.equal(fs.existsSync(writtenPath + '.gz'), false)
const { createReactNativeLoggerHub } = require('@xlogger/adapter-react-native')
const rnDirectory = path.join(__dirname, 'rn-logs')
const rnFs = {
  async mkdir(dir) { fs.mkdirSync(dir, { recursive: true }) },
  async exists(file) { return fs.existsSync(file) },
  async readDir(dir) {
    return fs.readdirSync(dir).map((name) => {
      const filePath = path.join(dir, name)
      const stat = fs.statSync(filePath)
      return { name, path: filePath, size: stat.size, isFile: () => stat.isFile() }
    })
  },
  async appendFile(file, contents, encoding) { fs.appendFileSync(file, contents, encoding || 'utf8') },
  async unlink(file) { fs.unlinkSync(file) },
  async moveFile(source, dest) { fs.renameSync(source, dest) },
}
const rnHub = createReactNativeLoggerHub({ logDirectory: rnDirectory, fs: rnFs, buffer: { flushIntervalMs: 60000 } })
rnHub.getModuleLogger('APP', 'init').info('深链', { hasValue: '是' })
rnHub.flush().then(() => {
  const rnFile = fs.readdirSync(rnDirectory).find((name) => name.endsWith('.xlog'))
  const rnLine = JSON.parse(fs.readFileSync(path.join(rnDirectory, rnFile), 'utf8'))
  assert.equal(rnLine.v, 2)
  assert.equal(rnLine.m, 'APP')
  assert.equal(rnLine.sc, 'init')
  assert.equal(rnLine.msg, '深链')
  assert.equal(rnLine.d.hasValue, '是')
  assert.equal(fs.readdirSync(rnDirectory).some((name) => name.endsWith('.xlogz')), false)
}).catch((error) => {
  console.error(error)
  process.exit(1)
})
`)
  execFileSync(process.execPath, ['smoke.cjs'], { cwd: consumer, stdio: 'inherit' })
  fs.writeFileSync(path.join(consumer, 'smoke.mjs'), `
import assert from 'node:assert/strict'
import { createLogger, XLOG_COMPRESSED_EXT } from '@xlogger/core'
import { createBrowserLogger } from '@xlogger/core/pure'
import { createElectronLoggerHub, XLOG_COMPRESSED_EXT as ADAPTER_XLOGZ } from '@xlogger/adapter-electron'
import { createReactNativeLoggerHub } from '@xlogger/adapter-react-native'
assert.equal(typeof createLogger, 'function')
assert.equal(typeof createBrowserLogger, 'function')
assert.equal(typeof createElectronLoggerHub, 'function')
assert.equal(typeof createReactNativeLoggerHub, 'function')
assert.equal(XLOG_COMPRESSED_EXT, '.xlogz')
assert.equal(ADAPTER_XLOGZ, '.xlogz')
`)
  execFileSync(process.execPath, ['smoke.mjs'], { cwd: consumer, stdio: 'inherit' })

  // 模拟浏览器的 CommonJS 打包环境：递归加载 pure，遇到 Node 内置模块立即失败。
  const modules = new Map()
  const sandbox = vm.createContext({ setTimeout, clearTimeout })
  function loadBrowserModule(filename) {
    if (modules.has(filename)) return modules.get(filename).exports
    const module = { exports: {} }
    modules.set(filename, module)
    const localRequire = createRequire(filename)
    const source = fs.readFileSync(filename, 'utf8')
    const factory = vm.runInContext(`(function(require, module, exports) { ${source}\n})`, sandbox, { filename })
    factory(request => {
      assert.ok(request.startsWith('.'), `pure entry imports a platform module: ${request}`)
      return loadBrowserModule(localRequire.resolve(request))
    }, module, module.exports)
    return module.exports
  }
  const browser = loadBrowserModule(requireConsumer.resolve('@xlogger/core/pure'))
  const browserEntries = []
  browser.createBrowserLogger({ module: 'WEB' }, entry => browserEntries.push(entry)).info('browser-safe')
  assert.equal(browserEntries[0].msg, 'browser-safe')
  assert.equal(browserEntries[0].schemaVersion, 2)
  assert.equal(typeof browser.createTraceId, 'function')
  assert.equal(browser.createTaskManager, undefined)

  function loadAdapterModule(filename) {
    if (modules.has(filename)) return modules.get(filename).exports
    const adapterModule = { exports: {} }
    modules.set(filename, adapterModule)
    const localRequire = createRequire(filename)
    const source = fs.readFileSync(filename, 'utf8')
    const factory = vm.runInContext(`(function(require, module, exports) { ${source}\n})`, sandbox, { filename })
    factory((request) => {
      if (request === '@xlogger/core/pure') return browser
      assert.ok(request.startsWith('.'), `react native adapter imports a platform module: ${request}`)
      return loadAdapterModule(localRequire.resolve(request))
    }, adapterModule, adapterModule.exports)
    return adapterModule.exports
  }
  const rnAdapter = loadAdapterModule(requireConsumer.resolve('@xlogger/adapter-react-native'))
  assert.equal(typeof rnAdapter.createReactNativeLoggerHub, 'function')
  const adapterCore = createRequire(requireConsumer.resolve('@xlogger/adapter-react-native')).resolve('@xlogger/core/package.json')
  assert.equal(JSON.parse(fs.readFileSync(adapterCore, 'utf8')).version, '1.0.0-beta.1')

  const types = `
import { createLogger, createTraceId, type LogEntry, type ParsedLogEntry, XLOG_COMPRESSED_EXT } from '@xlogger/core'
import { createBrowserLogger, parseLineWithMeta } from '@xlogger/core/pure'
import { createElectronLoggerHub, type ParseLogFileNameOptions } from '@xlogger/adapter-electron'
import { createReactNativeLoggerHub, type ReactNativeLogFs } from '@xlogger/adapter-react-native'
const sink = (entry: LogEntry) => { console.log(entry.msg) }
createLogger({ module: 'NODE' }, sink).withTrace((traceId: string) => {
  sink({ schemaVersion: 2, ts: 1, level: 'I', module: 'NODE', msg: traceId })
})
createLogger({ module: 'NODE' }, sink).withTraceId(createTraceId(), () => {
  createLogger({ module: 'NODE' }, sink).info('text', { nested: { id: 1 } })
})
const browser = createBrowserLogger({ module: 'WEB' }, sink)
browser.withTrace((traceId: string) => { browser.info('event', 'text', { ok: true }, traceId) })
const parsed: ParsedLogEntry | null = parseLineWithMeta('{"v":1,"t":1,"l":"I","m":"M","msg":"x","sid":"s"}')?.entry ?? null
if (parsed) console.log(parsed.schemaVersion, parsed.spanId)
const naming: ParseLogFileNameOptions = { filePrefix: '', fileExtension: '.xlog', compressedExtension: XLOG_COMPRESSED_EXT }
createElectronLoggerHub({ logDirectory: './logs', ...naming }).getModuleLogger('UI').info('text')
createElectronLoggerHub({ logDirectory: './logs' }).shutdownSync()
const rnfs: ReactNativeLogFs = {
  mkdir: async () => undefined,
  exists: async () => false,
  readDir: async () => [],
  appendFile: async () => undefined,
  unlink: async () => undefined,
  moveFile: async () => undefined,
}
createReactNativeLoggerHub({ logDirectory: './logs', fs: rnfs }).getModuleLogger('APP', 'init').info('深链', { hasValue: '是' })
`
  for (const extension of ['cts', 'mts']) {
    fs.writeFileSync(path.join(consumer, `consumer.${extension}`), types)
  }
  execFileSync(process.execPath, [tsc, '--strict', '--noEmit', '--target', 'ES2020', '--module', 'Node16',
    '--moduleResolution', 'Node16', '--typeRoots', path.join(root, 'node_modules/@types'), '--types', 'node',
    'consumer.cts', 'consumer.mts'], { cwd: consumer, stdio: 'inherit' })
  fs.writeFileSync(path.join(consumer, 'consumer.ts'), types)
  execFileSync(process.execPath, [tsc, '--strict', '--noEmit', '--target', 'ES2020', '--module', 'commonjs',
    '--moduleResolution', 'node', '--typeRoots', path.join(root, 'node_modules/@types'), '--types', 'node',
    'consumer.ts'], { cwd: consumer, stdio: 'inherit' })

  fs.writeFileSync(path.join(consumer, 'browser.ts'), `
import { createBrowserLogger, createTraceId } from '@xlogger/core/pure'
const browser = createBrowserLogger({ module: 'WEB' }, entry => console.log(entry.msg, createTraceId()))
browser.info('event', 'text')
`)
  fs.writeFileSync(path.join(consumer, 'tsconfig.json'), JSON.stringify({
    compilerOptions: { strict: true, noEmit: true, target: 'ES2020', module: 'NodeNext', moduleResolution: 'NodeNext', lib: ['ES2020', 'DOM'], types: [] },
    files: ['browser.ts'],
  }))
  execFileSync(process.execPath, [tsc, '-p', 'tsconfig.json'], { cwd: consumer, stdio: 'inherit' })
  console.log(`Package checks passed (${process.version}): strict-engine offline install, CJS/ESM, browser runtime and TypeScript consumers.`)
} finally {
  fs.rmSync(temporary, { recursive: true, force: true })
}
