# XLogger SDK 集成与使用指南

本文按 `0.2.1` 的 API 说明实际行为。npm 安装命令见下文；本地开发先在仓库根执行 `yarn install --frozen-lockfile && yarn build`。

包名为 `@xlogger/core`、`@xlogger/adapter-electron`。SDK 运行要求 Node.js 16+，仓库开发及完整回归使用 Node.js 20+；浏览器入口不要求 Node.js。TypeScript 示例中的顶层 await 需要宿主项目启用相应 ESM 配置；包本身输出 CommonJS，也支持 Node.js ESM 具名导入。

## 目录

1. [安装与入口](#安装与入口)
2. [Node.js 接入](#nodejs-接入)
3. [日志调用与数据](#日志调用与数据)
4. [任务和调用链](#任务和调用链)
5. [浏览器接入](#浏览器接入)
6. [Electron 主进程](#electron-主进程)
7. [Electron preload 与 renderer](#electron-preload-与-renderer)
8. [子进程日志](#子进程日志)
9. [配置参考](#配置参考)
10. [格式与解析](#格式与解析)
11. [刷盘与应用退出](#刷盘与应用退出)
12. [序列化和脱敏](#序列化和脱敏)
13. [常见问题](#常见问题)

Android 接入边界单独见 [Android 与跨平台复用](android.md)。发布操作见 [npm 发布](releasing.md)。

## 安装与入口

| 环境 | 安装 | 代码导入 | 数据写到哪里 |
| --- | --- | --- | --- |
| Node.js | `npm install @xlogger/core` | `@xlogger/core` | 由传入的 sink 决定 |
| 浏览器 | `npm install @xlogger/core` | `@xlogger/core/pure` | 由传入的 sink 决定 |
| Electron | `npm install @xlogger/adapter-electron` | `@xlogger/adapter-electron` | 主进程 hub 的 logDirectory |

adapter 会自动安装匹配版本的 core。业务代码如果也直接导入 core，建议显式将它列入自身 dependencies。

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
import { createLogBuffer, createLogger, createTaskManager } from '@xlogger/core'

const directory = join(process.cwd(), 'logs')
mkdirSync(directory, { recursive: true })
const filename = join(directory, 'app.log')

const buffer = createLogBuffer({
  sink: lines => appendFile(filename, lines.join('\n') + '\n', 'utf8'),
  syncSink: lines => appendFileSync(filename, lines.join('\n') + '\n', 'utf8'),
  format: 'ndjson',
  shortKeys: false,
  thresholdLimit: 20,
  thresholdDelayMs: 5000,
})
const taskManager = createTaskManager()
const logger = createLogger(
  { module: 'NET', scope: 'api' },
  entry => buffer.push(entry),
  { taskManager },
)

logger.info('开始请求', { url: '/users', attempt: 1 })
await logger.task('loadUsers', async mark => {
  mark('请求已发送')
  await Promise.resolve()
  logger.info('收到响应', { count: 2 })
})
await buffer.flush()
```

这个例子使用固定文件，不包含按日分片或清理；需要这些能力时，也可以在 Node.js 中使用 adapter 包的 `createFileSink`，它本身不依赖 Electron。

core 的三个对象各管一件事：logger 生成 LogEntry，buffer 管缓冲和编码，TaskManager 管任务状态。`createLogger` 的 sink 签名是 `(entry: LogEntry) => void`。不要把异步写盘直接当作 logger sink 并期待 logger 自动等待它，应使用 buffer 或宿主自己的写入队列。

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

### module、scope、owner

| 字段 | 含义 | 例子 |
| --- | --- | --- |
| module | 业务模块，自由命名 | NET、UI、DOWNLOAD、PAYMENT |
| scope | 模块内的子来源，可选 | api、main_view、downloadWorker |
| event | 稳定业务事件或任务名，可选 | app.start、request.failed、loadUsers |
| owner | 数值来源标识，当前主要用于 Electron webContents.id | 42 |

module 和 scope 由创建 logger 时绑定，不必每条重复传。模块名没有固定白名单。event 建议表达事件类型，动态业务标识放 data；任务名按传入的 key 保留。

## 任务和调用链

### 自动闭包任务

```ts
const result = await logger.task('syncUsers', async mark => {
  mark('读取缓存', { count: 10 })
  const users = await Promise.resolve([{ id: 1 }])
  mark('请求结束', { count: users.length })
  return users
}, { id: 'sync-request-42' })
```

task 返回回调结果。回调抛错时记录失败，并继续向调用者抛出同一个异常，业务仍需要处理它。正常短任务在结束时输出一条任务记录，包含 durationMs、taskPhase 和 data.marks；不会为了任务开始、每个 mark 各写一条日志。回调中主动调用 logger.info 的普通日志仍单独写入。

每个 mark 的 offsetMs 是相对任务开始的毫秒数，不是相对上一个 mark。mark 附带的数据位于该 mark 的 data。

Node.js 中嵌套任务自动继承 trace，并建立父子 span：

```ts
await logger.task('outer', async mark => {
  mark('准备子任务')
  await logger.task('inner', async () => {
    await Promise.resolve()
    logger.info('子任务内部日志')
  })
})
```

同一调用链共享 traceId；每个任务有自己的 spanId；子任务的 parentSpanId 指向父任务。Node.js 不同并发异步链通过 AsyncLocalStorage 隔离。

需要关联外部 requestId 时：

```ts
await logger.withTraceId('request-42', () =>
  logger.task('handleRequest', async () => { logger.info('处理中') }),
)
```

withTraceId 建立一条新链，不继承外层 trace。自动生成的短 ID 是日志关联标识，不作为安全令牌或全局业务主键。

### 手动任务

操作开始和结束分布在不同回调中时：

```ts
const task = logger.startTask('download', { id: 'file-42', tag: 'attachment' })
task.mark('收到响应', { status: 200 })
task.mark('写入完成', { bytes: 1024 })
task.end()
// 失败分支改为 task.end(new Error('连接中断'))
```

`end()`、`end(null)` 表示成功，`end(Error)` 或 `end({ code, message })` 表示失败。重复 end 不会重复输出同一个完成结果。手动任务不自动建立后续普通日志的异步上下文；需关联时由宿主显式使用 withTraceId 或任务回调。

`startTask` 可传 id、owner、tag、startedAt、scope。手动任务的重入判定按 owner + scope + id，scope 缺省使用 logger.scope，再退回 module。自动 Node task 的重入按 owner + module + id；不传 id 时不进行业务 ID 重入检测。Node 手动句柄的 taskId 是 SDK 内部任务 ID，不应当作传入的业务 id。

### 任务管理器和阶段

| taskPhase | 触发条件 |
| --- | --- |
| end / failed | 正常完成或失败 |
| stillRunning | 超过看门狗等待时间，补记仍在执行，不终止任务 |
| progress | mark 数达到阈值，先输出这一段并清空该段 marks |
| incomplete | 退出补记、重复业务 ID 或容量溢出导致的强制补记 |
| endAfterFlush / failedAfterFlush | 被标记 incomplete 后，原操作又实际完成或失败 |

event 始终是原任务 key，不添加 `.end` 等后缀。消费者应该读取 taskPhase 判断状态。

```ts
import { createTaskManager } from '@xlogger/core'

const manager = createTaskManager({ maxTasks: 2000, watchMs: 10000, maxMarks: 50 })
// 创建 logger 时通过第三个参数 { taskManager: manager } 注入。
manager.getActiveTaskCount()
manager.flushActiveTasks('窗口关闭', { owner: 42, level: 'error' })
```

maxTasks 超限时补记最早的任务；watchMs 到期只补记一次 stillRunning；maxMarks 达到阈值时输出 progress。被补记不等于实际业务已被取消，SDK 不取消 Promise 或网络请求。独立应用实例应各自使用自己的 manager。未注入时 core logger 使用进程内默认 manager；Electron hub 默认每个 hub 自建 manager。

## 浏览器接入

```ts
import { createBrowserLogger, createTaskManager, formatLine } from '@xlogger/core/pure'

const logger = createBrowserLogger(
  { module: 'WEB', scope: 'page' },
  entry => console.log(formatLine(entry)),
  { taskManager: createTaskManager() },
)

await logger.task('loadPage', async (mark, context) => {
  mark('开始渲染')
  logger.info('页面已就绪', { route: '/home' }, context)
  await logger.task('loadPanel', async (_mark, childContext) => {
    logger.warn('使用缓存', undefined, childContext)
  }, context)
})
```

浏览器没有 Node AsyncLocalStorage，必须显式传 context：普通文本形式放第三个参数，结构化事件形式放第四个参数。嵌套 task 的 parentContext 是第三个参数。

```ts
logger.withTraceId('web-request-42', context => {
  logger.info('request.sent', '请求已发送', { attempt: 1 }, context)
})
```

pure 也导出 createLogBuffer，可用于浏览器侧缓冲。浏览器本身没有 SDK 自动文件写入、自动上传、离线重传或页面关闭时的可靠投递；这些由宿主 sink 和生命周期策略决定。sink 负责网络发送时，应自行处理重试、限流和传输失败。

## Electron 主进程

### 创建共享 hub

一个应用的主进程通常创建一个 hub，让不同模块、窗口和 worker 共用文件和任务表：

```ts
import { app, ipcMain } from 'electron'
import { createElectronLoggerHub } from '@xlogger/adapter-electron'

await app.whenReady()
const hub = createElectronLoggerHub({
  logDirectory: app.getPath('logs'),
  format: 'ndjson',
  shortKeys: true,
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

getModuleLogger(module, scope?) 按 module + scope 缓存实例。要绑定固定 owner 时使用 `hub.createLogger({ module: 'UI', scope: 'window', owner: 42 })`。只需单个模块时也有 createElectronLogger 快捷入口；多模块和跨进程接入优先使用 hub。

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

setEnabled / setRealtime 不传参数表示切换。实时模式关闭缓冲合并，会增加磁盘 IO；preload 任务也会退化为逐条输出。

SDK 不读写宿主设置文件。如果宿主已有 setting store，直接在初始化时读取，在回调中写回：

```ts
// 创建 hub 时加入，settings 是宿主自己的配置对象。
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
})
```

页面仅拿到指定日志函数，不拿到 ipcRenderer：

```ts
// renderer/global.d.ts；仅类型导入，不会把 adapter 运行时代码打进页面。
import type { PreloadLogger } from '@xlogger/adapter-electron'

declare global {
  interface Window {
    appLog: Pick<PreloadLogger, 'info' | 'warn' | 'error'>
  }
}
export {}
```

```ts
// renderer 页面
window.appLog.info('页面加载完成', { route: '/home' })
window.appLog.error('view.loadFailed', '页面加载失败', { code: 'LOAD_FAILED' })
```

未显式配置 owner 时，主进程用发送者 webContents.id 绑定来源。

### preload 任务与控制

在 preload 内部可使用同样的任务接口：

```ts
await logger.task('prepareView', async mark => {
  mark('读取配置')
  await Promise.resolve()
  mark('准备完成')
}, { id: 'prepare-42' })

const task = logger.startTask('externalOperation', { id: 'operation-42' })
task.mark('收到回调')
task.end()
```

常规模式使用 sendSync 向主进程登记任务，marks / end 经 IPC 汇总。实时模式、缺少 sendSync 或登记失败时，会退化为普通开始 / mark / 结束日志；这些降级记录不具备完整的聚合 taskPhase、durationMs 和 marks 数组。preload 句柄的 taskId 是业务 id，和 core 手动句柄的内部 taskId 含义不同。

页面要驱动跨回调任务时，由宿主封装明确的开始、标记、结束方法及权限；上面的最小桥接只开放普通日志，未开放 task 或控制接口。

```ts
import { createPreloadLogControls } from '@xlogger/adapter-electron'

const controls = createPreloadLogControls(ipcRenderer)
controls.getEnabled()
controls.setRealtime(false)
controls.flush(true)
```

开关控制要求 sendSync；异步 flush 控制通过发送消息触发，没有“主进程已经写盘完成”的 Promise 确认。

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
logger.error('download.failed', '下载失败', { code: 'TIMEOUT' })
```

worker logger 目前只有 info / warn / error，没有 task、startTask 或自动跨进程 trace 传播。它将结构化数据交给主进程 logger 处理，但发送前仍须符合 process.send 或 utilityProcess 的序列化要求。无父进程或发送函数同步抛错时日志会被丢弃，不应把该通道当作有确认的可靠消息队列。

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
| shortKeys | false | 使用缩写字段 |
| console | false | 按级别额外输出控制台 |
| buffer.maxCount | 20 | 队列项数超过该值时尝试写出 |
| buffer.flushIntervalMs | 5000 | 静默间隔与异步失败重试间隔，毫秒 |
| buffer.maxLineLength | 1000 | msg 加编码 data 超过该长度时尝试写出；不是截断长度 |
| formatValue | 无 | 宿主对象值转换 |
| sanitize | 无 | 记录级脱敏 / 替换 |
| onEmit | 无 | 写入 buffer 前监听 |
| onEnabledChange | 无 | enabled 变更通知 |
| onRealtimeChange | 无 | realtime 变更通知 |
| taskManager | hub 自建 | 注入独立任务表 |

flushIntervalMs 是静默间隔，不是固定每 N 毫秒刷盘的调度器；持续输入时也会由条数或长度阈值触发。相邻重复项合并后只占一个队列项，因此该设置不是原始日志条数硬上限。

### core 对应配置

core logger 创建时的 options 是 `{ module, scope?, owner? }`，第三个 sdkOptions 是 `{ formatValue?, sanitize?, onEmit?, taskManager? }`。core logger 没有 minLevel、format、console 等选项；这些应配置在 buffer 或 sink。

| core BufferOptions | 对应 hub 配置 |
| --- | --- |
| thresholdLimit | buffer.maxCount |
| thresholdDelayMs | buffer.flushIntervalMs |
| thresholdStringSize | buffer.maxLineLength |
| format / shortKeys / minLevel / enabled / realtime | 同名配置 |
| sink / syncSink | hub 内部由 fileSink 提供 |

## 格式与解析

默认一行一个 JSON 对象，即 NDJSON。msg 中的真实换行编码为 JSON 转义，不会拆成多条物理日志行。hybrid 是“可读前缀 + 制表符 + JSON”，解析应交给 SDK，不要自行寻找第一个左花括号。

```ts
import { formatLine, parseLineWithMeta, type LogEntry } from '@xlogger/core/pure'

const entry: LogEntry = {
  schemaVersion: 1, ts: 1700000000000, level: 'I', module: 'NET',
  event: 'request.done', scope: 'api', msg: '完成', data: { count: 2 },
}
const line = formatLine(entry, { format: 'ndjson', shortKeys: true })
const result = parseLineWithMeta(line)
if (result) {
  console.log(result.entry.module, result.entry.msg)
  console.log(result.mergeInfo?.count)
}
```

编码示例：

```json
{"v":1,"t":1700000000000,"l":"I","m":"NET","e":"request.done","sc":"api","msg":"完成","data":{"count":2}}
```

| 长字段 | 短字段 | 含义 |
| --- | --- | --- |
| schemaVersion | v | 当前协议版本 1 |
| ts | t | Unix 毫秒时间戳 |
| level | l | I / W / E |
| module | m | 模块 |
| event | e | 可选事件 / 原始任务 key |
| scope | sc | 可选子来源 |
| msg | msg | 消息原文 |
| traceId / spanId / parentSpanId | tid / sid / psid | 调用链 |
| owner | o | 数值来源标识 |
| data | data | 结构化数据 |
| durationMs | dur | 毫秒耗时 |
| taskPhase | tph | 任务阶段 |
| sanitized | san | 宿主可设置的脱敏标记 |

只有字段存在时才写出对应可选值。parseLine 返回统一长字段名的 entry 或 null；parseLineWithMeta 同时返回合并元信息。解析支持部分历史编码，但不是严格的外部输入 schema 校验器；不可信输入还需调用方校验。

相邻普通日志只有 level、module、event、scope、owner、msg 和编码 data 相同时才合并；带 traceId、spanId 或 taskPhase 时不合并。合并行额外包含 cnt、gap、occurredAt，解析后由 mergeInfo.count / gapMs / occurredAt 返回，不属于 LogEntry 的业务字段。

## 刷盘与应用退出

| 操作 | 处理缓冲 | 补记活跃任务 | 等待已有异步写入 |
| --- | --- | --- | --- |
| buffer.flush / hub.flush | 是，异步 | 否 | 是 |
| buffer.flushSync / hub.flushSync | 是，同步 | 否 | 否 |
| manager.flushActiveTasks / hub.flushActiveTasks | 否，仅生成补记记录 | 是 | 否 |
| hub.shutdownSync | 是，同步 | 是 | 否 |

在可等待的正常退出流程中，先停止宿主新任务和日志输入，再补记、等待异步刷盘。Electron 中可在宿主已经控制的退出流程里执行：

```ts
hub.flushActiveTasks('应用退出')
await hub.flush()
hub.shutdownSync('应用退出') // 最后再尝试同步清空当前队列
detachIpc()
app.quit()
```

无法等待时，在 will-quit 中做同步补记和刷盘：

```ts
app.on('will-quit', () => {
  hub.shutdownSync('应用退出')
  detachIpc()
})
```

Node.js 的 exit 回调不能等待异步写入。SDK 不会自动注册退出信号；宿主负责协调停止输入、任务收尾与退出。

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

app.on('render-process-gone', (_event, contents, details) => {
  handleRenderProcessGone(systemLogger, {
    owner: contents.id, reason: details.reason, exitCode: details.exitCode,
  }, { logDirectory, hub })
  hub.flushSync()
})

app.on('will-quit', () => {
  hub.shutdownSync('应用退出')
  writeLastExitState(logDirectory, 'clean')
})
```

这是独立的生命周期接线示例，合入前面的主进程时应合并同类退出处理，不要重复登记。正常渲染进程退出等无需当作崩溃的情况，由宿主先按 details.reason 过滤，再调用 handler。

事件参数和退出钩子的宿主限制见 [Electron app API](https://www.electronjs.org/docs/latest/api/app#event-render-process-gone)。

handler 按 owner 补记对应任务并生成 crash.detected。若宿主提供 getLastCrashReportId 则使用其 ID 关联 trace；否则生成一个随机标识，不能据此假定存在对应 dump 文件。该方法不代替 Electron crashReporter，也不安装全局异常捕获。上次退出标记支持 clean、restart、exception-restart、running；需要重启语义时由宿主决定何时写入相应状态。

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
    return { ...entry, data, sanitized: true }
  },
  onEmit(entry: LogEntry): void {
    console.log(entry.module, entry.msg)
  },
}
```

这个例子只处理顶层 token，不是递归脱敏方案。嵌套字段、msg 文本以及其他敏感数据需要宿主自行处理。formatValue 返回 undefined 表示默认序列化，不代表删除字段；sanitize 需返回有效 LogEntry，不是通过返回 null 来过滤日志的接口。

onEmit 抛错不会挡住后续 sink。formatValue 和本地 logger 的 sanitize 抛错则可能向业务传播，应保持钩子可靠。外部 entry 的 sanitize 失败可能回退原记录，不能把“没有抛错”视为脱敏成功。

## 常见问题

| 问题 | 检查点 |
| --- | --- |
| 创建 logger 后没有文件 | core 不自动写文件；检查 sink，或使用 hub |
| 刚调用 info 文件还没变化 | 默认缓冲，等待静默间隔或 await flush |
| 普通 flush 后活跃任务还在 | 这是预期行为；任务补记用 flushActiveTasks |
| task 出现多条记录 | 检查是否 progress、stillRunning、incomplete 后补完成，或 preload 实时降级 |
| 事件名后没有 .end | 读 taskPhase / tph，不按后缀判断 |
| 浏览器报 async_hooks / fs 缺失 | core 改用 /pure；页面不要导入 adapter 运行时 |
| preload 在沙箱中 require 失败 | 当前 adapter 入口不支持直接在 sandbox:true preload 加载 |
| data 中 Error 字段不完整或 BigInt 失败 | 区分本地 normalize 与跨进程序列化；先转换为 JSON 安全值 |
| 重启后 enabled / realtime 未保留 | 接入宿主配置读取及变更回调 |
| 关闭日志后磁盘还出现少量记录 | 关闭前会尝试刷掉旧队列，已有异步 IO 也可能完成 |
| 日志目录无限增长 | 宿主必须调用 runMaintenance；SDK 没有自动周期调度 |
| await flush 后进程仍在等待 | 检查是否写入失败触发重试，或宿主仍持续产生输入 |
| 旧项目仍引用旧 scope | 更新 dependencies、import、打包外部依赖配置和 lockfile 后重装 |

本仓库验证覆盖核心行为、模拟 IPC、文件生命周期和压缩包独立安装；实际 Electron 安全配置、WebView、React Native 和 Android 原生环境需要各自运行验证。未实现自动上传服务、原生 Android SDK 或沙箱 preload 专用入口。
