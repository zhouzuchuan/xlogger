# XLogger 官方文档

XLogger 帮助开发者把应用事件和调用链记录下来，再用桌面客户端还原问题发生时的上下文。SDK 接进应用，XLogger Desktop 打开应用写出的日志和崩溃转储。

已有日志可直接用客户端打开。准备接入应用可先跑本页的 Node.js 示例。[客户端使用说明](desktop.md) · [完整 SDK 接入指南](usage.md)

## SDK 能做什么

| 使用环境 | 接入入口 | 主要能力 |
| --- | --- | --- |
| Node.js | `@xlogger/core` | 记录信息、警告和错误。用一条 `traceId` 把同一次操作串起来。 |
| 浏览器 | `@xlogger/core/pure` | 复用格式化、v1 / v2 解析和缓冲。通过显式 `traceId` 关联记录，由宿主决定如何输出。 |
| Electron | `@xlogger/adapter-electron` | 在主进程汇聚日志，接收 preload 和子进程的记录，按日期和大小分片，并按保留策略清理或压缩。 |
| React Native | `@xlogger/adapter-react-native` | 用宿主注入的文件接口写 schema 2 的 `.xlog`。默认 5 MiB 分片、7 个日历日和 50 MiB 总量，显式维护时才把已关闭分片压成 `.xlogz`。 |

SDK 默认写入 9 个字段的 Schema v2 NDJSON 短键格式，也可以输出长键或带可读前缀的 hybrid 格式。业务数据可附在 `data` 中。`withTrace` 创建新 `traceId`，`withTraceId` 接入外部已有的 id。缓冲合并的时间列表在短键格式中写作 `at`。

`1.0.0-beta.1` 的 npm 包支持 Node.js 16 及以上版本。同一应用里的 core 和 adapter 使用同一版本。WebView 和 Android 原生接入的边界见[跨平台说明](android.md)。

## 在 Desktop 分析日志

- 导入本地日志、目录或 ZIP。常见输入包括 `.xlog`、gzip 压缩的 `.xlogz`、`.log` 和 `.log.gz`。
- 在同一时间轴混合解析 Schema v2 和 v1 历史日志，按级别、模块或文本筛选，或通过离边悬浮时间预览导轨快速定位时段。选中带 `traceId` 的 v2 记录可高亮整条平铺调用链并显示左侧连线，同时查看原文与前后上下文。
- 用书签和备注记录调查线索，按当前筛选条件导出结果。实时监听入口可以跟随本地文件或目录新增的记录。
- 打开 `.dmp` 查看崩溃摘要，并用配置的 `minidump-stackwalk` 和符号源做堆栈符号化。客户端自身的启动、导入失败和更新问题可通过诊断包排查。[Desktop 下载、安装与排障](desktop.md)

## 从写日志到打开日志

在空目录安装核心 SDK。

```bash
npm install @xlogger/core@1.0.0-beta.1
```

把以下内容保存为 `example.mjs`。这个示例把记录追加到当前目录的 `example.xlog`。

```js
import { appendFileSync } from 'node:fs'
import { createLogger, formatLine } from '@xlogger/core'

const logger = createLogger(
  { module: 'DEMO', scope: 'quickstart' },
  entry => appendFileSync('example.xlog', formatLine(entry) + '\n'),
)

logger.info('app.start', '应用启动')

logger.withTrace(() => {
  logger.info('config.loaded', '配置已就绪')
})
```

运行 `node example.mjs`，然后在 Desktop 点击「导入文件 / ZIP」，打开 `example.xlog`。按模块 `DEMO` 筛选，带有相同 `traceId` 的记录属于同一次操作。

## 继续阅读

- [完整 SDK 接入指南](usage.md)涵盖浏览器、Electron、React Native、traceId、日志格式和退出刷盘。
- [模块架构](architecture.md)介绍 core 与平台适配层的边界。
- [SDK 发布说明](releasing.md)记录 npm 包的版本与发布流程。
- [Desktop 客户端说明](desktop.md)提供下载、安装、更新和排障入口。
