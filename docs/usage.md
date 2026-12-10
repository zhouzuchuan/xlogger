# XLogger SDK 集成与使用指南

本文按 `1.0.0-beta.1` 的 API 说明实际行为。npm 安装命令见下文；本地开发先在仓库根执行 `yarn install --frozen-lockfile && yarn build`。

包名为 `@xlogger/core`、`@xlogger/adapter-electron`、`@xlogger/adapter-react-native`。SDK 运行要求 Node.js 16+，仓库开发及完整回归使用 Node.js 20+；浏览器和 React Native 入口不要求 Node.js。TypeScript 示例中的顶层 await 需要宿主项目启用相应 ESM 配置；包本身输出 CommonJS，也支持 Node.js ESM 具名导入。

## 目录

1. [安装与入口](#安装与入口)
2. [Node.js 接入](#nodejs-接入)
3. [日志调用与数据](#日志调用与数据)
4. [traceId](#traceid)
5. [浏览器接入](#浏览器接入)
6. [React Native](#react-native)
7. [Electron 主进程](#electron-主进程)
8. [Electron preload 与 renderer](#electron-preload-与-renderer)
9. [子进程日志](#子进程日志)
10. [配置参考](#配置参考)
11. [格式与解析](#格式与解析)
12. [刷盘与应用退出](#刷盘与应用退出)
13. [序列化和脱敏](#序列化和脱敏)
14. [常见问题](#常见问题)

Android 接入边界单独见 [Android 与跨平台复用](android.md)。发布操作见 [npm 发布](releasing.md)。

## 安装与入口

| 环境 | 安装 | 代码导入 | 数据写到哪里 |
| --- | --- | --- | --- |
| Node.js | `npm install @xlogger/core` | `@xlogger/core` | 由传入的 sink 决定 |
| 浏览器 | `npm install @xlogger/core` | `@xlogger/core/pure` | 由传入的 sink 决定 |
| Electron | `npm install @xlogger/adapter-electron` | `@xlogger/adapter-electron` | 主进程 hub 的 logDirectory |
| React Native | `npm install @xlogger/adapter-react-native` | `@xlogger/adapter-react-native` | 宿主注入的 logDirectory 与 fs |

adapter 会自动安装匹配版本的 core。业务代码如果也直接导入 core，建议显式将它列入自身 dependencies，并与 adapter 使用同一版本。

浏览器入口是给打包器使用的 CommonJS 模块，不是可以直接放入 HTML script 标签的独立脚本。Node.js 入口会加载 `node:async_hooks`；浏览器代码不能从包主入口导入来代替 pure。

CommonJS 调用示例：

```js
const { createLogger, formatLine } = require('@xlogger/core')
const logger = createLogger({ module: 'SYSTEM' }, entry => console.log(formatLine(entry)))
logger.info('应用启动')
```

## Node.js 接入

只需要控制台输出时，用上面的最小例子即可。需要缓冲后写入自有文件时，可以组合 core 和 Node.js 文件 API：

```ts
import { appendFileSync, mkdirSync } from 'node:fs'
import { appendFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createLogBuffer, createLogger } from '@xlogger/core'

const directory = join(process.cwd(), 'logs')
mkdirSync(directory, { recursive: true })
const filename = join(directory, 'app.xlog')

const buffer = createLogBuffer({
  sink: lines => appendFile(filename, lines.join('\n') + '\n', 'utf8'),
  syncSink: lines => appendFileSync(filename, lines.join('\n') + '\n', 'utf8'),
  format: 'ndjson',
  thresholdLimit: 20,
  thresholdDelayMs: 5000,
})
const logger = createLogger({ module: 'NET', scope: 'api' }, entry => buffer.push(entry))

logger.info('开始请求', { url: '/users', attempt: 1 })
logger.withTrace(traceId => {
  logger.info('request.sent', '请求已发送', { traceId })
})
await buffer.flush()
```

这个例子使用固定文件，不包含按日分片或清理；需要这些能力时，也可以在 Node.js 中使用 adapter 包的 `createFileSink`，它本身不依赖 Electron。

logger 生成 `LogEntry`，buffer 管缓冲和编码。`createLogger` 的 sink 签名是 `(entry: LogEntry) => void`。不要把异步写盘直接当作 logger sink 并期待 logger 自动等待它，应使用 buffer 或宿主自己的写入队列。缺省落盘是 NDJSON 短键；要长键时传 `shortKeys: false`。

## 日志调用与数据

### 普通文本和结构化事件

下列调用沿用上面的 logger：

```ts
logger.info('连接成功', { host: 'example.com' })
logger.warn('重试次数偏多', { attempt: 3 })
logger.error('连接断开', { reason: 'timeout' })

logger.info('connection.opened', '连接成功', { host: 'example.com' })
logger.error('request.failed', '请求失败', { error: new Error('timeout') })
```

三个级别都支持两种重载：

```ts
logger.info(msg, data?)
logger.info(event, msg, data?)
```

第二个参数是字符串时，按 event + msg 解释；第二个参数是对象或省略时，按普通文本解释。不要写 `logger.info('用户', 'alice')` 来拼接两个字符串，它会被记录为 event="用户"、msg="alice"。拼接文本应使用模板字符串，结构化值放到 data。

普通文本的 event 缺省；不需要人为填 `window.log` 等占位事件名。传入空 event 字符串时同样不写入 event。

### module 与 scope

| 字段 | 含义 | 例子 |
| --- | --- | --- |
| module | 业务模块，自由命名 | NET、UI、DOWNLOAD、PAYMENT |
| scope | 模块内的子来源，可选 | api、main_view、downloadWorker |
| event | 稳定业务事件名，可选 | app.start、request.failed |
| traceId | 一次操作的关联 id，可选 | 32 位十六进制，或宿主传入的 dumpId |

module 和 scope 由创建 logger 时绑定，不必每条重复传。模块名没有固定白名单。`CreateLoggerOptions` 是 `{ module, scope? }`。

## traceId

一条链路只有一个 `traceId`。Node 用 AsyncLocalStorage 传递，嵌套的 `info` / `warn` / `error` 自动带上当前 id。

```ts
const result = await logger.withTrace(async traceId => {
  logger.info('request.start', '开始处理', { traceId })
  await Promise.resolve()
  logger.info('request.done', '处理完成')
  return traceId
})
```

`withTrace` 总是生成新的 `traceId`，不沿用外层。`withTraceId` 使用调用方给出的 id，同样不沿用外层，适合 IPC 对端和崩溃 dump：

```ts
logger.withTraceId(dumpId, () => {
  logger.error('crash.detected', '渲染进程崩溃', { dumpId })
})
```

内层 `withTraceId` 结束后，外层 `withTrace` 的 id 会恢复。不在任何链路里时，普通日志不写 `traceId`。

`createTraceId()` 优先调用 `globalThis.crypto.randomUUID`，去掉连字符后得到 32 位十六进制。没有该 API 时用 `getRandomValues`，再不行则用时间戳加多段随机串。它不引用 Node 的 crypto 模块，浏览器和 `/pure` 可以一起用。这个 id 只用于日志关联，不是安全令牌。

带 `traceId` 的记录不参与相邻合并。

## 浏览器接入

```ts
import { createBrowserLogger, createTraceId, formatLine } from '@xlogger/core/pure'

const logger = createBrowserLogger(
  { module: 'WEB', scope: 'page' },
  entry => console.log(formatLine(entry)),
)

logger.withTrace(traceId => {
  logger.info('页面已就绪', { route: '/home' }, traceId)
  logger.info('request.sent', '请求已发送', { attempt: 1 }, traceId)
})

logger.withTraceId('web-request-42', traceId => {
  logger.warn('使用缓存', undefined, traceId)
})
```

浏览器没有 AsyncLocalStorage。`withTrace` / `withTraceId` 只把 id 交给回调；回调里的 `info` / `warn` / `error` 需要显式传入该 id。没有 data 时，traceId 前面要传 `undefined`，否则字符串会被当成 event 或 msg。

重载是：

```ts
logger.info(msg, data?, traceId?)
logger.info(event, msg, data?, traceId?)
```

pure 也导出 `createLogBuffer`、`parseLineWithMeta` 和 `createTraceId`。浏览器本身没有 SDK 自动文件写入、自动上传、离线重传或页面关闭时的可靠投递；这些由宿主 sink 和生命周期策略决定。

## React Native

`@xlogger/adapter-react-native` 只用 `@xlogger/core/pure`。它不导入 `react-native`、文件系统库或 Node 内建模块。宿主传入目录，以及与 `@dr.pogodin/react-native-fs` 同形的 `mkdir`、`readDir`、`appendFile`、`unlink`。方法调用会保留 `this`。显式压缩还要 `moveFile`、`read` 和 `gzipFile`。

```ts
import * as RNFS from '@dr.pogodin/react-native-fs'
import { createReactNativeLoggerHub } from '@xlogger/adapter-react-native'

const hub = createReactNativeLoggerHub({
  logDirectory: `${RNFS.DocumentDirectoryPath}/logs`,
  fs: {
    mkdir: (dir) => RNFS.mkdir(dir),
    exists: (path) => RNFS.exists(path),
    readDir: (path) => RNFS.readDir(path),
    appendFile: (path, contents, encoding) => RNFS.appendFile(path, contents, encoding),
    unlink: (path) => RNFS.unlink(path),
    moveFile: (source, dest) => RNFS.moveFile(source, dest),
    read: (path, length, position, encoding) => RNFS.read(path, length, position, encoding),
  },
})
hub.getModuleLogger('APP', 'init').info('深链', { hasValue: '是' })
await hub.flush()
```

同一模块和 scope 复用一个 logger。调用签名与浏览器 logger 相同，traceId 显式放在最后。默认短键 NDJSON、7 个日历日和 50 MiB 总量。分片默认 5 MiB：当前文件已有内容且加上本批 UTF-8 字节会超过上限时才换编号，空分片仍写下超过上限的一批。历史 `.log` 会列入导出，新的写入仍是 `.xlog`。`flush()` 失败时按原顺序保留批次并抛错。进入后台或导出前由宿主调用 `flush()`。只有 `runMaintenance({ compressOld: true })` 且宿主提供 `gzipFile` 时，才把已经关闭的分片压成 gzip `.xlogz`；SDK 只用 `read` 核对临时文件的 gzip 头，不内置解压器。业务包装、脱敏和加密 ZIP 留在应用里。包内示例见 [adapter-react-native/README.md](../packages/adapter-react-native/README.md)。

## Electron 主进程

### 创建共享 hub

一个应用的主进程通常创建一个 hub，让不同模块、窗口和 worker 共用同一份文件：

```ts
import { app, ipcMain } from 'electron'
import { createElectronLoggerHub } from '@xlogger/adapter-electron'

await app.whenReady()
const hub = createElectronLoggerHub({
  logDirectory: app.getPath('logs'),
  format: 'ndjson',
  console: !app.isPackaged,
  enabled: true,
  realtime: false,
  minLevel: 'I',
})
const detachIpc = hub.attachIpc(ipcMain)
const systemLogger = hub.getModuleLogger('SYSTEM')
systemLogger.info('app.start', '应用启动', { version: app.getVersion() })

await hub.runMaintenance({ retentionDays: 14, compressOld: true })
// 应在创建会发送日志的窗口之前完成 attachIpc。
```

不传 `shortKeys` 时与 core 一样默认短键。`getModuleLogger(module, scope?)` 按 module + scope 缓存实例。只需单个模块时也有 `createElectronLogger` 快捷入口；多模块和跨进程接入优先使用 hub。

同一 ipcMain 应由宿主协调安装一组接收器，避免反复 attach 导致重复日志或 handler 冲突。attachIpc 和 attachWorker 返回的函数用于解绑。

### 开关与宿主持久化

```ts
hub.setEnabled(false) // 暂停后续日志输入
hub.setEnabled(true)
hub.setRealtime(true) // 每条同步写入，适合临时排查
hub.setMinLevel('W') // 只保留 W / E
hub.getEnabled()
hub.getRealtime()
hub.getMinLevel()
```

setEnabled / setRealtime 不传参数表示切换。实时模式关闭缓冲合并，会增加磁盘 IO。

SDK 不读写宿主设置文件。如果宿主已有 setting store，直接在初始化时读取，在回调中写回：

```ts
const options = {
  enabled: settings.logEnabled ?? true,
  realtime: settings.logRealtime ?? false,
  onEnabledChange: (value: boolean) => { settings.logEnabled = value },
  onRealtimeChange: (value: boolean) => { settings.logRealtime = value },
}
```

回调是同步通知签名；需要异步持久化时由宿主接管 Promise 和错误。同步回调抛错不会回滚已经生效的开关。

## Electron preload 与 renderer

### 环境边界

当前 adapter 的主入口会加载 fs 和 async_hooks 等 Node 内置模块。下面的 preload 示例仅适用于宿主已有的支持这些模块的 preload 环境；**当前没有适用于 sandbox: true preload 的独立安全入口**。不要把 contextIsolation 与 sandbox 视为同一配置，也不要因为接入示例就改动已有的隔离策略。沙箱环境需要单独设计受限桥接或构建入口，尚未在本仓库实现。

Electron 的沙箱 preload 仅提供受限环境，不能按普通 Node.js 模块加载方式使用该入口，详见 [Electron 沙箱说明](https://www.electronjs.org/docs/latest/tutorial/sandbox)。

主进程先执行 hub.attachIpc，preload 再创建 logger。ipcRenderer 由宿主 Electron 提供：

```ts
// preload.ts
import { contextBridge, ipcRenderer } from 'electron'
import { createPreloadLogger } from '@xlogger/adapter-electron'

const logger = createPreloadLogger(ipcRenderer, { module: 'UI', scope: 'main_view' })
contextBridge.exposeInMainWorld('appLog', {
  info: logger.info,
  warn: logger.warn,
  error: logger.error,
  withTrace: logger.withTrace,
  withTraceId: logger.withTraceId,
})
```

页面仅拿到指定日志函数，不拿到 ipcRenderer：

```ts
// renderer 页面
window.appLog.info('页面加载完成', { route: '/home' })
window.appLog.withTrace(traceId => {
  window.appLog.info('view.ready', '视图就绪', { route: '/home' }, traceId)
})
window.appLog.withTraceId(requestId, traceId => {
  window.appLog.error('view.loadFailed', '页面加载失败', { code: 'LOAD_FAILED' }, traceId)
})
```

preload 的重载与浏览器相同：`info(msg, data?, traceId?)` 和 `info(event, msg, data?, traceId?)`。主进程收到 `logger:log` 后把 `traceId` 写入 v2 `LogEntry`，不再写入 webContents id。

```ts
import { createPreloadLogControls } from '@xlogger/adapter-electron'

const controls = createPreloadLogControls(ipcRenderer)
controls.getEnabled()
controls.setRealtime(false)
controls.flush(true)
```

开关控制要求 sendSync；异步 flush 控制通过发送消息触发，没有“主进程已经写盘完成”的 Promise 确认。

旧的 `createRendererLogger` 仍可用。它在渲染进程用 core logger 组装记录，经 `logger:emit` 发给主进程。这条路径能使用 Node 的 `withTrace` / `withTraceId`。新代码优先用 `createPreloadLogger`。

### 跨进程 data 的要求

preload 普通日志传给主进程的 external entry 路径不会再次调用 core 的 normalizeLogData。data 应在传输前转为 JSON 安全数据；Error 先提取 name / message / stack，BigInt 转字符串，避免循环引用。Electron 的结构化克隆成功，也不代表之后 JSON 编码一定成功。

例如页面需要记录异常时：

```ts
const error = new Error('load failed')
window.appLog.error('view.loadFailed', '加载失败', {
  error: { name: error.name, message: error.message, stack: error.stack },
})
```

## 子进程日志

child_process.fork 的父进程：

```ts
import { fork } from 'node:child_process'

const worker = fork('./download-worker.cjs')
const detachWorker = hub.attachWorker(worker)
worker.once('exit', () => { detachWorker() })
```

子进程 `download-worker.cjs`：

```js
const { createWorkerLogger } = require('@xlogger/adapter-electron')
const logger = createWorkerLogger(
  message => { process.send?.(message) },
  { module: 'DOWNLOAD', scope: 'worker' },
)
logger.info('下载已开始', { id: 'file-42' })
logger.withTrace(traceId => {
  logger.info('download.start', '开始下载', { id: 'file-42' }, traceId)
})
logger.withTraceId('file-42', traceId => {
  logger.error('download.failed', '下载失败', { code: 'TIMEOUT' }, traceId)
})
```

worker 把 `traceId` 放进消息，主进程用 `withTraceId` 写入同一条链路。发送前仍须符合 process.send 或 utilityProcess 的序列化要求。无父进程或发送函数同步抛错时日志会被丢弃，不应把该通道当作有确认的可靠消息队列。

## 配置参考

### ElectronLoggerHubOptions

| 配置 | 默认 | 说明 |
| --- | --- | --- |
| logDirectory | 必填 | 日志根目录 |
| maxFileSizeBytes | 20 × 1024 × 1024 | 单文件分片阈值，字节 |
| filePrefix | 空字符串 | 日志文件名前缀；同目录的 hub 可用不同前缀区分 |
| fileExtension | .xlog | 未压缩日志后缀 |
| compressedExtension | .xlogz | 显式开启压缩后的文件后缀，内容为 gzip |
| enabled | true | 总写入开关 |
| realtime | false | 每条同步写入，不缓冲合并 |
| minLevel | I | 最低级别，I / W / E |
| format | ndjson | ndjson / hybrid |
| shortKeys | true | v2 短键；显式 false 输出长键 |
| console | false | 按级别额外输出控制台 |
| buffer.maxCount | 20 | 队列项数超过该值时尝试写出 |
| buffer.flushIntervalMs | 5000 | 静默间隔与异步失败重试间隔，毫秒 |
| buffer.maxLineLength | 1000 | msg 加编码 data 超过该长度时尝试写出；不是截断长度 |
| formatValue | 无 | 宿主对象值转换 |
| sanitize | 无 | 记录级脱敏 / 替换 |
| onEmit | 无 | 写入 buffer 前监听 |
| onEnabledChange | 无 | enabled 变更通知 |
| onRealtimeChange | 无 | realtime 变更通知 |

flushIntervalMs 是静默间隔，不是固定每 N 毫秒刷盘的调度器；持续输入时也会由条数或长度阈值触发。相邻重复项合并后只占一个队列项，因此该设置不是原始日志条数硬上限。

### core 对应配置

core logger 创建时的 options 是 `{ module, scope? }`，第三个 sdkOptions 是 `{ formatValue?, sanitize?, onEmit? }`。core logger 没有 minLevel、format、console 等选项；这些应配置在 buffer 或 sink。

| core BufferOptions | 对应 hub 配置 |
| --- | --- |
| thresholdLimit | buffer.maxCount |
| thresholdDelayMs | buffer.flushIntervalMs |
| thresholdStringSize | buffer.maxLineLength |
| format / shortKeys / minLevel / enabled / realtime | 同名配置 |
| sink / syncSink | hub 内部由 fileSink 提供 |

## 格式与解析

默认一行一个 JSON 对象，即 NDJSON，并且使用 v2 短键。msg 中的真实换行编码为 JSON 转义，不会拆成多条物理日志行。hybrid 是“可读前缀 + 制表符 + JSON”，解析应交给 SDK，不要自行寻找第一个左花括号。

```ts
import { formatLine, parseLineWithMeta, type LogEntry } from '@xlogger/core/pure'

const entry: LogEntry = {
  schemaVersion: 2, ts: 1700000000000, level: 'I', module: 'NET',
  event: 'request.done', scope: 'api', msg: '完成', traceId: 'abc', data: { count: 2 },
}
const line = formatLine(entry)
const result = parseLineWithMeta(line)
if (result) {
  console.log(result.entry.schemaVersion, result.entry.module, result.entry.msg)
  console.log(result.mergeInfo?.count)
}
```

v2 短键示例：

```json
{"v":2,"t":1700000000000,"l":"I","m":"NET","e":"request.done","sc":"api","msg":"完成","tid":"abc","d":{"count":2}}
```

### v2 字段

| 长字段 | 短字段 | 必填 | 含义 |
| --- | --- | --- | --- |
| schemaVersion | v | 是 | 当前写入版本 2 |
| ts | t | 是 | Unix 毫秒时间戳 |
| level | l | 是 | I / W / E |
| module | m | 是 | 模块 |
| msg | msg | 是 | 消息原文，不缩短 |
| event | e | 否 | 业务事件名 |
| scope | sc | 否 | 子来源 |
| traceId | tid | 否 | 调用链 id |
| data | d | 否 | 结构化数据 |

只有字段不是 `undefined` 时才写出。`count > 1` 的相邻合并额外写出：

| 长字段 | v2 短字段 | 含义 |
| --- | --- | --- |
| cnt | cnt | 合并条数 |
| gap | gap | 首尾时间差，毫秒 |
| occurredAt | at | 每次发生的绝对时间戳 |

### 版本分发

`parseLineWithMeta` 读取 `schemaVersion` 或 `v` 后分发。长短键同时存在时以长键为准。

| 版本 | 行为 |
| --- | --- |
| 1 | 完整读取 v1 长短键，包括 `sid`/`spanId`、`psid`/`parentSpanId`、`tph`/`taskPhase`、`dur`/`durationMs`、`o`/`owner`、`san`/`sanitized`、`data` 和 `occurredAt` |
| 2 | 只读上面的 v2 字段。文件里如果还有旧字段，解析结果不会带上它们 |
| 大于 2 | 提取通用核心字段和合并元信息，保留真实 `schemaVersion`，避免整行丢弃 |

解析结果类型是 `ParsedLogEntry`。`schemaVersion` 不会被改写成 2。`TaskPhase` 仍导出，供桌面端识别 v1 的 `taskPhase`。`formatLine` 可以接收 `LogEntry | ParsedLogEntry`：schema 1 按 v1 键回写，schema 2 不写已删除字段。

相邻合并只比较 level、module、event、scope、msg 和 data。任意一方有 `traceId` 都不合并。合并信息不属于 `LogEntry` 的业务字段，由 `mergeInfo.count` / `gapMs` / `occurredAt` 返回。

v2 写入不再产生这些字段：`spanId`、`parentSpanId`、`taskPhase`、`durationMs`、`owner`、`sanitized`。

## 刷盘与应用退出

| 操作 | 处理缓冲 | 等待已有异步写入 |
| --- | --- | --- |
| buffer.flush / hub.flush | 是，异步 | 是 |
| buffer.flushSync / hub.flushSync | 是，同步 | 否 |
| hub.shutdownSync | 是，同步 | 否 |

在可等待的正常退出流程中，先停止新的日志输入，再等待异步刷盘：

```ts
await hub.flush()
hub.shutdownSync()
detachIpc()
app.quit()
```

无法等待时，在 will-quit 中做同步刷盘：

```ts
app.on('will-quit', () => {
  hub.shutdownSync()
  detachIpc()
})
```

Node.js 的 exit 回调不能等待异步写入。SDK 不会自动注册退出信号；宿主负责协调停止输入与退出。

异步 sink 失败会报告并把该批放回队列等待重试，flush 的 Promise 不因这类写入失败而 reject。因此 await flush 不等同于“失败记录已经成功写盘”的确认。同步刷盘也不等待已开始的异步批次；操作系统强杀、断电和文件系统持久化保证不属于该内存缓冲区的承诺。

### 文件维护

默认按本地日期写 YYYY-MM-DD.xlog，达到大小阈值后写 .1.xlog、.2.xlog。维护时默认删除超过保留期的日志，压缩默认关闭；显式设置 compressOld: true 后，将保留期内非当天的未压缩日志转为 gzip 内容的 .xlogz 文件。过期判断读取文件名日期，不依赖 mtime。

可在 hub 上配置 filePrefix、fileExtension 和 compressedExtension；runMaintenance 默认继承这些配置，也可单次覆盖。默认命名仍识别历史 .log / .log.gz / .xlog.gz。

从 0.1.0 升级时，若要保持旧文件名，在 hub 配置中设置 fileExtension: ".log"、compressedExtension: ".log.gz"，并在维护时显式传入 compressOld: true。

```ts
await hub.runMaintenance({ retentionDays: 14, compressOld: true })
```

创建 hub 不会自动启动周期清理；由宿主在启动或合适时机调用维护方法。

### 崩溃和上次退出状态

```ts
import { handleRenderProcessGone, logLastExitStateOnStart, writeLastExitState } from '@xlogger/adapter-electron'

const logDirectory = app.getPath('logs')
logLastExitStateOnStart(systemLogger, logDirectory) // 读取上次状态后写入 running

app.on('render-process-gone', (_event, _contents, details) => {
  handleRenderProcessGone(systemLogger, {
    reason: details.reason, exitCode: details.exitCode,
  }, { logDirectory, getLastCrashReportId })
  hub.flushSync()
})

app.on('will-quit', () => {
  hub.shutdownSync()
  writeLastExitState(logDirectory, 'clean')
})
```

这是独立的生命周期接线示例，合入前面的主进程时应合并同类退出处理，不要重复登记。正常渲染进程退出等无需当作崩溃的情况，由宿主先按 details.reason 过滤，再调用 handler。

事件参数和退出钩子的宿主限制见 [Electron app API](https://www.electronjs.org/docs/latest/api/app#event-render-process-gone)。

handler 用 dump id 作为 `traceId` 写一条 `crash.detected`。若宿主提供 getLastCrashReportId 则使用其 ID；否则生成一个随机标识，不能据此假定存在对应 dump 文件。该方法不代替 Electron crashReporter，也不安装全局异常捕获。上次退出标记支持 clean、restart、exception-restart、running；需要重启语义时由宿主决定何时写入相应状态。

## 序列化和脱敏

本地 core logger 的 data 默认保留对象、数组和嵌套结构。Error 转换为 name / message / stack，BigInt 转字符串，Date 转 ISO 字符串，Map 转 key/value 列表，Set 转数组；循环路径标记为 Circular，共享但不循环的对象分别保留。

默认限制为 5 层深度、每个容器最多 50 个条目、普通 data 字符串 2000 字符、Error 堆栈 12 行。这些是序列化约束，不是完整日志字节上限；msg 不按这个字符串阈值截断。data 应优先传关键诊断字段。

formatValue 处理宿主特有对象，sanitize 处理整条记录。例如创建 logger 的第三个参数或创建 hub 的配置中加入：

```ts
import type { LogEntry } from '@xlogger/core'

const hooks = {
  formatValue(value: unknown): unknown {
    if (value instanceof URL) return value.origin + value.pathname
    return undefined // 使用默认序列化
  },
  sanitize(entry: LogEntry): LogEntry {
    const data = entry.data ? { ...entry.data } : undefined
    if (data && 'token' in data) data.token = '[REDACTED]'
    return data ? { ...entry, data } : { ...entry, data: undefined }
  },
  onEmit(entry: LogEntry): void {
    console.log(entry.module, entry.msg)
  },
}
```

这个例子只处理顶层 token，不是递归脱敏方案。嵌套字段、msg 文本以及其他敏感数据需要宿主自行处理。formatValue 返回 undefined 表示默认序列化，不代表删除字段；sanitize 需返回有效 LogEntry。v2 没有 `sanitized` 字段，脱敏结果应写进 msg 或 data。

onEmit 抛错不会挡住后续 sink。formatValue 和本地 logger 的 sanitize 抛错则可能向业务传播，应保持钩子可靠。外部 entry 的 sanitize 失败可能回退原记录，不能把“没有抛错”视为脱敏成功。

## 常见问题

| 问题 | 检查点 |
| --- | --- |
| 创建 logger 后没有文件 | core 不自动写文件；检查 sink，或使用 hub |
| 刚调用 info 文件还没变化 | 默认缓冲，等待静默间隔或 await flush |
| 短键里找不到 module / data | v2 默认短键，字段是 `m` 和 `d`；用 `parseLine` 会还原成长字段 |
| 浏览器日志没有 traceId | 把 `withTrace` 给出的 id 传给 info / warn / error |
| 相同文本没有合并 | 任意一方带 traceId 都不合并 |
| 浏览器报 async_hooks / fs 缺失 | core 改用 /pure；页面不要导入 adapter 运行时 |
| preload 在沙箱中 require 失败 | 当前 adapter 入口不支持直接在 sandbox:true preload 加载 |
| data 中 Error 字段不完整或 BigInt 失败 | 区分本地 normalize 与跨进程序列化；先转换为 JSON 安全值 |
| 重启后 enabled / realtime 未保留 | 接入宿主配置读取及变更回调 |
| 关闭日志后磁盘还出现少量记录 | 关闭前会尝试刷掉旧队列，已有异步 IO 也可能完成 |
| 日志目录无限增长 | 宿主必须调用 runMaintenance；SDK 没有自动周期调度 |
| await flush 后进程仍在等待 | 检查是否写入失败触发重试，或宿主仍持续产生输入 |
| 旧项目仍引用 task 或 owner | 1.0.0-beta.1 已删除任务 API 和 owner；改用 traceId |

本仓库验证覆盖核心行为、模拟 IPC、文件生命周期和压缩包独立安装；实际 Electron 安全配置、WebView、React Native 和 Android 原生环境需要各自运行验证。未实现自动上传服务、原生 Android SDK 或沙箱 preload 专用入口。
