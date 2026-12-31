# @xlogger/adapter-react-native

React Native 日志落盘适配层。复用 `@xlogger/core/pure` 的记录、缓冲和 schema 2 行格式，把日志写成按日分片的 `.xlog`。文件系统和 gzip 都由宿主注入，本包不依赖 `react-native`、`react-native-fs`、压缩库或 Node 内建模块。

当前版本为 `1.0.0-beta.2`，与 `@xlogger/core` 对齐，采用 [MIT 许可证](LICENSE)。业务侧的 `event` / `reset`、路由上下文、脱敏规则和加密 ZIP 仍由应用自己包装。

## 接入

宿主传入与 `@dr.pogodin/react-native-fs` 同形的异步方法。切到后台或导出前调用 `flush()`。

```ts
import * as RNFS from '@dr.pogodin/react-native-fs'
import { createReactNativeLoggerHub } from '@xlogger/adapter-react-native'

const hub = createReactNativeLoggerHub({
  logDirectory: `${RNFS.DocumentDirectoryPath}/logs`,
  fs: {
    mkdir: (path) => RNFS.mkdir(path),
    exists: (path) => RNFS.exists(path),
    readDir: (path) => RNFS.readDir(path),
    appendFile: (path, contents, encoding) => RNFS.appendFile(path, contents, encoding),
    unlink: (path) => RNFS.unlink(path),
    moveFile: (source, dest) => RNFS.moveFile(source, dest),
    read: (path, length, position, encoding) => RNFS.read(path, length, position, encoding),
  },
})

const logger = hub.getModuleLogger('APP', 'init')
logger.info('深链', { hasValue: '是' })
logger.info('app.start', '应用启动', undefined, traceId)
await hub.flush()
const paths = await hub.listLogFiles()
```

`getModuleLogger(module, scope?)` 会复用同一个 logger。`info` / `warn` / `error` 与 pure 的浏览器 logger 相同：`(msg, data?, traceId?)` 或 `(event, msg, data?, traceId?)`。没有 AsyncLocalStorage，traceId 必须显式传入。

默认短键 NDJSON、保留 7 个本地日历日、目录合计 50 MiB。分片上限默认 5 MiB，按 UTF-8 字节计。当前分片已经有内容，并且加上这一批会超过上限时，才换到下一个 `.N.xlog`。空分片仍会收下超过上限的一批，避免这一批没有地方可写。当前写入分片不会被清理。进程重启后，当天最高编号同时看 `.xlog` 和 `.xlogz`。只有这个最高编号仍是未写满的 `.xlog` 才继续追加；它若已经归档，下一笔写到下一个编号。历史日期分片 `.log` 和 `.N.log` 会进入导出并参与同样的日龄和容量规则，但不会当成 `.xlog` / `.xlogz` 的副本，新的写入也不会续到 `.log`。

`flush()` 会等待缓冲区落盘。写入失败时批次按原顺序保留，这次 `flush()` 会抛错，不会按静默间隔无限重试，也不会把失败报成成功。重叠的 `flush()` 和失败重试走同一条队列，失败批次的取出、合并和写回不会被另一次 flush 拆开。若追加已经写出一部分再失败，下一次从新的分片重写这批完整记录，避免把同一批再拼到可能写了一半的文件上。删文件失败时仍按文件还在计算占用；清不掉且空间不够时 `flush()` 抛错，已经在盘上的日志保留。`NaN`、负数和其他非法的大小或日龄会在删除文件之前被拒绝。

`sanitize` 沿用 core 的记录级回调。回调抛错或返回无效记录时，只落一条“日志脱敏失败”，不把原始字段或异常文本写进文件和控制台。

## 维护与压缩

平时只写 `.xlog`。需要压缩已经轮转、不再续写的分片时，由宿主提供文件到文件的 gzip，并显式打开维护。这时 `fs` 还要提供 `moveFile` 和 `read(path, length, position, encoding)`。`read` 用来以 `base64` 查看临时文件开头，只有显式压缩才需要：

```ts
await hub.runMaintenance({ compressOld: true })
```

gzip 先写到当前前缀下的 `*.xlogz.partial`。SDK 不解压文件，只确认临时结果达到 gzip 的最小长度并且文件头是 gzip，然后用 `moveFile` 发布为 `.xlogz`，最后才删除原来的 `.xlog`。完整的 gzip 内容仍由宿主的压缩实现负责。长度不够、文件头不对或发布失败时保留原文件，并删掉这次的半成品。再次维护只会清掉当前前缀能识别的 `.xlogz.partial`。同一 `.xlog` / `.xlogz` 要在确认归档可用之后才删除未压缩的那份。`listLogFiles()` 只做逻辑去重并返回路径，不借导出去删文件；物理清理留在写入和维护里。返回值包含保留期内的 `.xlog`、`.xlogz` 和历史 `.log`。

应用被系统杀掉时，尚未 flush 的缓冲区会丢失。前后台监听由宿主在进入后台时 `await hub.flush()`。
