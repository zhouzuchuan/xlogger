# @xlogger/adapter-electron

Electron 日志汇聚与落盘适配层。包含主进程 hub、preload / 子进程 IPC、按日及大小分片、gzip 清理和崩溃补记。依赖 @xlogger/core，不直接依赖 Electron，宿主注入所需对象。

当前版本为 `0.2.1`，采用 [MIT 许可证](LICENSE)。SDK 运行要求 Node.js 16+；仓库开发及完整回归使用 Node.js 20+。

在桌面客户端离线打开 SDK 生成的 `.xlog` 和 `.xlogz` 日志，查看时间轴和调用链。[下载 XLogger Desktop](https://github.com/zhouzuchuan/xlogger/releases) · [XLogger 官方文档](https://github.com/zhouzuchuan/xlogger/blob/main/docs/README.md)

完整主进程、preload、renderer 和 worker 接线见 [使用指南](https://github.com/zhouzuchuan/xlogger/blob/main/docs/usage.md)，下文为本包速查。

## 主进程

```ts
import { app, ipcMain } from 'electron'
import { createElectronLoggerHub } from '@xlogger/adapter-electron'

const hub = createElectronLoggerHub({
  logDirectory: app.getPath('logs'),
  format: 'ndjson', shortKeys: true,
  enabled: true, realtime: false, minLevel: 'I',
  buffer: { maxCount: 20, flushIntervalMs: 5000, maxLineLength: 1000 },
  // onEnabledChange / onRealtimeChange 用于宿主持久化开关。
})
const detachIpc = hub.attachIpc(ipcMain)
hub.getModuleLogger('UI', 'window').info('页面加载', { windowName: 'main' })
hub.getModuleLogger('SYSTEM').info('app.start', '应用启动')
await hub.runMaintenance({ retentionDays: 14, compressOld: true })
app.on('will-quit', () => {
  hub.shutdownSync('应用退出')
  detachIpc()
})
```

同一 hub 持有一个文件 sink、一个缓冲区和一个任务管理器。getModuleLogger(module, scope?) 会复用 logger；createLogger({ module, scope?, owner? }) 可绑定窗口 owner。

## preload 与渲染进程

本包主入口会加载 Node.js 内置模块，下面的 preload 示例要求宿主已有支持这些模块的 preload 环境；当前入口不支持直接用于 sandbox: true 的 preload。普通浏览器页面应使用 @xlogger/core/pure，并由宿主接入传输。

```ts
// preload 中：不要把 ipcRenderer 本身暴露给页面。
import { contextBridge, ipcRenderer } from 'electron'
import { createPreloadLogger } from '@xlogger/adapter-electron'

const logger = createPreloadLogger(ipcRenderer, { module: 'UI', scope: 'main_view' })
contextBridge.exposeInMainWorld('appLog', {
  info: logger.info, warn: logger.warn, error: logger.error,
})
```

preload 内部可直接使用 logger.task(key, fn) 和 logger.startTask(key, { id?, tag? })。普通模式由主进程任务表汇总为一条完成日志；实时模式或缺少同步任务握手能力时退化为逐条日志。跨 contextBridge 使用任务时，由宿主明确封装暴露的调用和生命周期。

createPreloadLogControls(ipcRenderer) 提供 enabled / realtime 开关和刷盘；是否向页面开放这些控制由宿主决定。

## 子进程

```ts
// 父进程：worker 为 child_process.fork 或兼容的对象。
const detachWorker = hub.attachWorker(worker)

// 子进程：
import { createWorkerLogger } from '@xlogger/adapter-electron'
const logger = createWorkerLogger(message => { process.send?.(message) }, { module: 'DOWNLOAD' })
logger.info('收到下载请求', { id: 'file-42' })
```

worker 的结构化 data 在主进程重新经过 logger 的序列化、脱敏和过滤。发送前仍须满足传输通道的序列化要求；preload 普通日志走外部记录入口，data 应由调用方转换为 JSON 安全值。调用返回的 detach 函数可移除接收器。

## 刷盘、退出与文件

| API | 行为 |
| --- | --- |
| hub.flush() | 异步刷缓冲，等待进行中的写入，不结束任务 |
| hub.flushSync() | 同步刷当前队列，不等待已经开始的异步写入，不结束任务 |
| hub.flushActiveTasks(reason, options?) | 补记未完成任务，支持 owner / level 过滤 |
| hub.shutdownSync(reason?, options?) | 先补记任务，再同步刷当前队列 |
| hub.runMaintenance(options?) | 清理过期日志并按需压缩历史日志 |

可以等待的正常退出路径应先停止新输入并 await hub.flush；强制退出或崩溃路径使用同步补记。无法保证被操作系统强杀时仍在内存中的日志落盘。

默认文件名为 YYYY-MM-DD.xlog，超过默认 20MiB 后写入 .1.xlog / .2.xlog。日期按本地日历日计算。维护默认保留 14 天、关闭压缩；显式设置 compressOld: true 后将非当天日志压成 gzip 内容的 .xlogz 文件。清理依据文件名日期而不是 mtime。maxFileSizeBytes 可调整大小阈值；filePrefix、fileExtension、compressedExtension 可配置命名，维护默认继承 hub 的命名配置。

从 0.1.0 升级时，若要保持旧命名，在 hub 配置中设置 fileExtension: ".log"、compressedExtension: ".log.gz"，并在 runMaintenance 中显式设置 compressOld: true。默认命名仍识别历史 .log / .log.gz / .xlog.gz 文件。

handleRenderProcessGone / writeLastExitState / logLastExitStateOnStart 可由宿主接入异常退出标记。SDK 不自动注册进程信号或 Electron 生命周期回调。

开发和发布文档见 [GitHub 仓库](https://github.com/zhouzuchuan/xlogger)。
