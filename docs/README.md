# XLogger 官方文档

XLogger 帮助开发者把应用事件、任务耗时和调用链记录下来，再用桌面客户端还原问题发生时的上下文。SDK 接进应用，XLogger Desktop 打开应用写出的日志和崩溃转储。

已有日志可直接用客户端打开。准备接入应用可先跑本页的 Node.js 示例。[客户端使用说明](desktop.md) · [完整 SDK 接入指南](usage.md)

## SDK 能做什么

| 使用环境 | 接入入口 | 主要能力 |
| --- | --- | --- |
| Node.js | `@xlogger/core` | 记录信息、警告和错误。为异步任务关联 `traceId` 和 `spanId`，记录耗时和阶段标记。 |
| 浏览器 | `@xlogger/core/pure` | 复用格式化、解析、缓冲和任务能力。通过显式上下文关联记录，由宿主决定如何输出。 |
| Electron | `@xlogger/adapter-electron` | 在主进程汇聚日志，接收 preload 和子进程的记录，按日期和大小分片，并按保留策略清理或压缩。 |

SDK 默认用 NDJSON 表示结构化记录，可以用完整字段名或短键，也可以生成带可读前缀的 hybrid 格式。业务数据可附在 `data` 中。宿主可以配置缓冲、相邻重复合并和脱敏规则。

`0.2.1` 的两个 npm 包支持 Node.js 16 及以上版本。Electron 项目同时使用 core 和 adapter 时，应对齐两个包的版本。浏览器接入走 `/pure`。React Native、WebView 和 Android 原生接入的边界见[跨平台说明](android.md)。

## 在 Desktop 分析日志

- 导入本地日志、目录或 ZIP。常见输入包括 `.xlog`、gzip 压缩的 `.xlogz`、`.log` 和 `.log.gz`。
- 用时间轴看错误和事件出现的时间，再按级别、模块或文本缩小范围。选中一条记录可以查看原文、前后上下文和任务标记。有 trace 与 span 字段的日志可以沿调用链查看。
- 用书签和备注记录调查线索，按当前筛选条件导出结果。实时监听入口可以跟随本地文件或目录新增的记录。
- 打开 `.dmp` 查看崩溃摘要，并用配置的 `minidump-stackwalk` 和符号源做堆栈符号化。客户端自身的启动、导入失败和更新问题可通过诊断包排查。[Desktop 下载、安装与排障](desktop.md)

## 从写日志到打开日志

在空目录安装核心 SDK。

```bash
npm install @xlogger/core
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

await logger.task('loadConfig', async mark => {
  mark('开始加载配置')
  logger.info('config.loaded', '配置已就绪')
})
```

运行 `node example.mjs`，然后在 Desktop 点击「导入文件 / ZIP」，打开 `example.xlog`。按模块 `DEMO` 筛选，选中加载配置的任务即可查看耗时和标记。

## 继续阅读

- [完整 SDK 接入指南](usage.md)涵盖浏览器、Electron、任务、日志格式和退出刷盘。
- [模块架构](architecture.md)介绍 core 与平台适配层的边界。
- [SDK 发布说明](releasing.md)记录 npm 包的版本与发布流程。
- [Desktop 客户端说明](desktop.md)提供下载、安装、更新和排障入口。
