# @xlogger/adapter-react-native

React Native 日志落盘适配层。复用 `@xlogger/core/pure` 的记录、缓冲和 schema 2 行格式，把日志写成按日分片的 `.xlog`。文件系统和 gzip 都由宿主注入，本包不依赖 `react-native`、`react-native-fs`、压缩库或 Node 内建模块。

当前版本为 `1.0.0-beta.1`，与 `@xlogger/core` 对齐，采用 [MIT 许可证](LICENSE)。业务侧的 `event` / `reset`、路由上下文、脱敏规则和加密 ZIP 仍由应用自己包装。

## 接入

宿主传入与 `@dr.pogodin/react-native-fs` 同形的异步方法。切到后台或导出前调用 `flush()`。

```ts
import * as RNFS from '@dr.pogodin/react-native-fs'
import { createReactNativeLoggerHub } from '@xlogger/adapter-react-native'

const hub = createReactNativeLoggerHub({
  logDirectory: `${RNFS.DocumentDirectoryPath}/logs`,
  fs: {
    mkdir: (path) => RNFS.mkdir(path),
    exists: RNFS.exists,
    readDir: RNFS.readDir,
    appendFile: RNFS.appendFile,
    unlink: RNFS.unlink,
    moveFile: RNFS.moveFile,
  },
})

const logger = hub.getModuleLogger('APP', 'init')
logger.info('深链', { hasValue: '是' })
logger.info('app.start', '应用启动', undefined, traceId)
await hub.flush()
const paths = await hub.listLogFiles()
```

`getModuleLogger(module, scope?)` 会复用同一个 logger。`info` / `warn` / `error` 与 pure 的浏览器 logger 相同：`(msg, data?, traceId?)` 或 `(event, msg, data?, traceId?)`。没有 AsyncLocalStorage，traceId 必须显式传入。

默认短键 NDJSON、5 MiB 分片、保留 7 个本地日历日、目录合计 50 MiB。当前写入分片和接下来要续写的分片不会被清理。进程重启后从当天未写满的最后一个 `.xlog` 继续追加。

`flush()` 会等待缓冲区落盘。写入失败时批次按原顺序保留，这次 `flush()` 会抛错，不会按静默间隔无限重试，也不会把失败报成成功。若追加已经写出一部分再失败，下一次从新的分片重写这批完整记录，避免把同一批再拼到可能写了一半的文件上。

`sanitize` 沿用 core 的记录级回调。回调抛错或返回无效记录时，只落一条“日志脱敏失败”，不把原始字段或异常文本写进文件和控制台。

## 维护与压缩

平时只写 `.xlog`。需要压缩已经轮转、不再续写的分片时，由宿主提供文件到文件的 gzip，并显式打开维护：

```ts
await hub.runMaintenance({ compressOld: true })
```

gzip 先写到 `*.xlogz.partial`，确认结果非空并改成最终 `.xlogz` 之后才删除原来的 `.xlog`。失败时保留原文件并删掉半成品。再次维护会清掉残留的 `.xlogz.partial`；同一分片若同时留下 `.xlog` 和 `.xlogz`，只保留并列出一份。`listLogFiles()` 返回保留期内可导出的路径，能识别 `.xlogz`。

应用被系统杀掉时，尚未 flush 的缓冲区会丢失。前后台监听由宿主在进入后台时 `await hub.flush()`。
