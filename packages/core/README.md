# @xlogger/core

结构化日志与调用链核心。无第三方运行时依赖。Node.js 主入口使用 AsyncLocalStorage 传递 `traceId`；浏览器使用 `@xlogger/core/pure`，不加载 Node.js 内置模块。

当前版本为 `1.0.0-beta.1`，采用 [MIT 许可证](LICENSE)。SDK 运行要求 Node.js 16+；仓库开发及完整回归使用 Node.js 20+。

在桌面客户端离线打开 SDK 生成的 `.xlog` 和 `.xlogz` 日志，查看时间轴和调用链。[下载 XLogger Desktop](https://github.com/zhouzuchuan/xlogger/releases) · [XLogger 官方文档](https://github.com/zhouzuchuan/xlogger/blob/main/docs/README.md)

完整接入步骤见 [使用指南](https://github.com/zhouzuchuan/xlogger/blob/main/docs/usage.md)，下文为本包速查。

## Node.js

```ts
import { createLogger, createLogBuffer } from '@xlogger/core'

const buffer = createLogBuffer({
  sink: lines => { console.log(lines.join('\n')) },
  syncSink: lines => { console.log(lines.join('\n')) },
  format: 'ndjson',
})
const logger = createLogger({ module: 'NET', scope: 'api' }, entry => buffer.push(entry))
logger.info('请求开始', { url: '/users' })
logger.warn('request.retry', '准备重试', { attempt: 1 })
logger.withTrace(traceId => {
  logger.info('request.sent', '请求已发送', { traceId })
})
await buffer.flush()
```

`createLogger(options, emitSink, sdkOptions?)` 的 sink 同步接收 LogEntry；异步写入应通过 createLogBuffer 或宿主队列承接。core 不决定文件路径或网络协议。options 是 `{ module, scope? }`。

## 浏览器

```ts
import { createBrowserLogger, createTraceId } from '@xlogger/core/pure'

const logger = createBrowserLogger({ module: 'WEB' }, entry => console.log(entry))
logger.withTrace(traceId => {
  logger.info('页面就绪', { route: '/home' }, traceId)
  logger.info('request.sent', '请求已发送', undefined, traceId)
})
console.log(createTraceId())
```

pure 是给打包器使用的 CommonJS 入口。浏览器没有异步上下文，traceId 要传给 info / warn / error。没有 data 时，traceId 前传 `undefined`。

## traceId

`logger.withTrace(fn)` 生成新的 32 位十六进制 id，并传给 fn。Node 中嵌套的 info / warn / error 自动带上它。`logger.withTraceId(traceId, fn)` 使用外部 id，不沿用外层，适合 IPC 对端和崩溃 dump。

`createTraceId()` 优先使用 `globalThis.crypto.randomUUID`，不引用 Node 内置 crypto。

## 格式、缓冲与解析

- 缺省 `{ format: 'ndjson', shortKeys: true }`。v2 短键是 `v/t/l/m/msg/e/sc/tid/d`，合并时间短键是 `at`。
- `formatLine(entry, { format?, shortKeys? })` 接受 `LogEntry | ParsedLogEntry`。schema 1 按 v1 键回写。
- `parseLineWithMeta(line)` 按版本分发：v1 保留 span / task / owner，v2 只读当前字段，更高版本提取通用字段。
- createLogBuffer 默认阈值为 20 条、5000ms 静默间隔、单条 1000 字符。minLevel 默认为 I。
- 只合并相邻且 level、module、event、scope、msg 和 data 一致的日志。任意一方有 traceId 都不合并。
- `setEnabled(false)` 丢弃后续输入，切换前先尝试同步刷缓冲。`setRealtime(true)` 每条同步写入；可靠同步落盘需要提供 syncSink。
- 异步 sink 失败时批次放回队列并安排重试；并发 flush 等待正在进行的写入及后续队列。
- flushSync 处理当前队列，不等待已经开始的异步 sink。可以等待的退出路径应先停止输入并 await buffer.flush。
- formatValue 为宿主对象提供转换，返回 undefined 时使用默认序列化；sanitize 替换完整记录；onEmit 监听记录，其抛错不会挡住 sink。

默认序列化限制 5 层深度、50 个条目、2000 字符和 12 行 Error 堆栈；普通 msg 不做该字符串截断。脱敏策略需由宿主通过钩子实现。

开发和发布文档见 [GitHub 仓库](https://github.com/zhouzuchuan/xlogger)。
