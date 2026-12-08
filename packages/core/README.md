# @xlogger/core

结构化日志、调用链与任务管理核心。无第三方运行时依赖。Node.js 主入口使用 AsyncLocalStorage；浏览器使用 `@xlogger/core/pure`，不加载 Node.js 内置模块。

当前版本为 `0.2.1`，采用 [MIT 许可证](LICENSE)。SDK 运行要求 Node.js 16+；仓库开发及完整回归使用 Node.js 20+。

在桌面客户端离线打开 SDK 生成的 `.xlog` 和 `.xlogz` 日志，查看时间轴和调用链。[下载 XLogger Desktop](https://github.com/zhouzuchuan/xlogger/releases) · [XLogger 官方文档](https://github.com/zhouzuchuan/xlogger/blob/main/docs/README.md)

完整接入步骤见 [使用指南](https://github.com/zhouzuchuan/xlogger/blob/main/docs/usage.md)，下文为本包速查。

## Node.js

```ts
import { createLogger, createLogBuffer, createTaskManager } from '@xlogger/core'

const buffer = createLogBuffer({
  sink: lines => { console.log(lines.join('\n')) },
  syncSink: lines => { console.log(lines.join('\n')) },
  format: 'ndjson', shortKeys: true,
})
const taskManager = createTaskManager()
const logger = createLogger(
  { module: 'NET', scope: 'api' },
  entry => buffer.push(entry),
  { taskManager },
)
logger.info('请求开始', { url: '/users' })
logger.warn('request.retry', '准备重试', { attempt: 1 })
await logger.task('loadUsers', async mark => {
  mark('已发送')
  await Promise.resolve()
  logger.info('已收到响应')
})
await buffer.flush()
```

`createLogger(options, emitSink, sdkOptions?)` 的 sink 同步接收 LogEntry；异步写入应通过 createLogBuffer 或宿主队列承接。core 不决定文件路径或网络协议。

## 浏览器

```ts
import { createBrowserLogger, createTaskManager } from '@xlogger/core/pure'

const logger = createBrowserLogger(
  { module: 'WEB' }, entry => console.log(entry),
  { taskManager: createTaskManager() },
)
await logger.task('page', async (mark, context) => {
  mark('开始加载')
  logger.info('页面就绪', undefined, context)
  await logger.task('child', () => {}, context)
})
```

pure 是给打包器使用的 CommonJS 入口；嵌套任务和任务内普通日志需要显式传入 context。

## 任务

`logger.task(key, fn, { id?, owner? }?)` 返回 Promise，记录成功或失败，并保持回调的返回值和异常。Node.js 中的嵌套任务自动继承 trace 和父 span。

跨回调任务使用句柄：

```ts
const task = logger.startTask('download', { id: 'file-42' })
task.mark('收到响应', { status: 200 })
task.end() // 失败时传入 Error 或 { code, message }
```

任务名不追加阶段后缀。taskPhase 表示 `end` / `failed` / `incomplete` / `stillRunning` / `progress` / `endAfterFlush` / `failedAfterFlush`。

`createTaskManager({ maxTasks?, watchMs?, maxMarks? })` 默认上限分别为 2000 个任务、10000ms 看门狗、50 条 mark。看门狗只补记 stillRunning，不终止任务。退出时可调用 `taskManager.flushActiveTasks(reason, { owner?, level? })`，再刷缓冲。独立 SDK 实例应各自注入 TaskManager；不注入时使用进程内默认实例。

## 格式、缓冲与钩子

- `formatLine(entry, { format?, shortKeys? })` / `parseLine(line)` / `parseLineWithMeta(line)`：NDJSON 或 hybrid 格式往返。无效行解析为 null，合并元信息由 parseLineWithMeta 返回。
- createLogBuffer 默认阈值为 20 条、5000ms 静默间隔、单条 1000 字符；超过条数或长度阈值时尝试写出。minLevel 默认为 I。
- 只合并相邻且 level、module、event、scope、owner、msg 和 data 一致的普通日志；带 trace / span / taskPhase 的记录不合并。合并保留发生次数、时间跨度和每次时间戳。
- `setEnabled(false)` 丢弃后续输入，切换前先尝试同步刷缓冲。`setRealtime(true)` 每条同步写入；可靠同步落盘需要提供 syncSink。
- 异步 sink 失败时批次放回队列并安排重试；并发 flush 等待正在进行的写入及后续队列。写入错误由缓冲区报告并重试，flush 返回不代表失败的批次已成功写入。
- flushSync 处理当前队列，不等待已经开始的异步 sink；正常退出时应先停止输入并 await buffer.flush。无法等待的退出场景再使用同步刷盘。
- formatValue 为宿主对象提供转换，返回 undefined 时使用默认序列化；sanitize 替换完整记录；onEmit 监听记录，其抛错不会挡住 sink。

默认序列化限制 5 层深度、50 个条目、2000 字符和 12 行 Error 堆栈；普通 msg 不做该字符串截断。脱敏策略需由宿主通过钩子实现。

开发和发布文档见 [GitHub 仓库](https://github.com/zhouzuchuan/xlogger)。
