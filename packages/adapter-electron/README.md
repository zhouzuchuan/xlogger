# @xlogger/adapter-electron

Electron 日志汇聚与落盘适配层。包含主进程 hub、preload / 子进程 IPC、按日及大小分片、gzip 清理和崩溃关联。依赖 @xlogger/core，不直接依赖 Electron，宿主注入所需对象。

当前版本为 `1.0.0-beta.2`，采用 [MIT 许可证](LICENSE)。SDK 运行要求 Node.js 16+；仓库开发及完整回归使用 Node.js 20+。

在桌面客户端离线打开 SDK 生成的 `.xlog` 和 `.xlogz` 日志，查看时间轴和调用链。[下载 XLogger Desktop](https://github.com/zhouzuchuan/xlogger/releases) · [XLogger 官方文档](https://github.com/zhouzuchuan/xlogger/blob/main/docs/README.md)

完整主进程、preload、renderer 和 worker 接线见 [使用指南](https://github.com/zhouzuchuan/xlogger/blob/main/docs/usage.md)，下文为本包速查。

## 主进程

```ts
import { app, ipcMain } from 'electron'
import { createElectronLoggerHub } from '@xlogger/adapter-electron'

const hub = createElectronLoggerHub({
  logDirectory: app.getPath('logs'),
  format: 'ndjson',
  enabled: true, realtime: false, minLevel: 'I',
  buffer: { maxCount: 20, flushIntervalMs: 5000, maxLineLength: 1000 },
})
const detachIpc = hub.attachIpc(ipcMain)
hub.getModuleLogger('UI', 'window').info('页面加载', { windowName: 'main' })
hub.getModuleLogger('SYSTEM').info('app.start', '应用启动')
await hub.runMaintenance({ retentionDays: 14, compressOld: true })
app.on('will-quit', () => {
  hub.shutdownSync()
  detachIpc()
})
```

同一 hub 持有一个文件 sink 和一个缓冲区。getModuleLogger(module, scope?) 会复用 logger。不传 shortKeys 时默认 v2 短键。

## preload 与渲染进程

本包主入口会加载 Node.js 内置模块，下面的 preload 示例要求宿主已有支持这些模块的 preload 环境；当前入口不支持直接用于 sandbox: true 的 preload。普通浏览器页面应使用 @xlogger/core/pure，并由宿主接入传输。

```ts
import { contextBridge, ipcRenderer } from 'electron'
import { createPreloadLogger } from '@xlogger/adapter-electron'

const logger = createPreloadLogger(ipcRenderer, { module: 'UI', scope: 'main_view' })
contextBridge.exposeInMainWorld('appLog', {
  info: logger.info, warn: logger.warn, error: logger.error,
  withTrace: logger.withTrace, withTraceId: logger.withTraceId,
})
```

`info(msg, data?, traceId?)` 和 `info(event, msg, data?, traceId?)` 会把 traceId 发给主进程。主进程写入 v2 LogEntry，不再附加 webContents id。

createPreloadLogControls(ipcRenderer) 提供 enabled / realtime 开关和刷盘；是否向页面开放这些控制由宿主决定。

## 子进程

```ts
const detachWorker = hub.attachWorker(worker)

import { createWorkerLogger } from '@xlogger/adapter-electron'
const logger = createWorkerLogger(message => { process.send?.(message) }, { module: 'DOWNLOAD' })
logger.withTrace(traceId => {
  logger.info('download.start', '收到下载请求', { id: 'file-42' }, traceId)
})
```

worker 的 traceId 会保留到主进程日志。结构化 data 在主进程重新经过 logger 的序列化、脱敏和过滤。发送前仍须满足传输通道的序列化要求。调用返回的 detach 函数可移除接收器。

## 刷盘、退出与文件

| API | 行为 |
| --- | --- |
| hub.flush() | 异步刷缓冲，等待进行中的写入 |
| hub.flushSync() | 同步刷当前队列，不等待已经开始的异步写入 |
| hub.shutdownSync() | 同步刷当前队列，供退出或崩溃路径使用 |
| hub.runMaintenance(options?) | 清理过期日志并按需压缩历史日志 |

可以等待的正常退出路径应先停止新输入并 await hub.flush。无法保证被操作系统强杀时仍在内存中的日志落盘。

崩溃关联使用 `handleRenderProcessGone`。它用 dump id 作为 traceId 写 `crash.detected`，并记录上次退出状态。
