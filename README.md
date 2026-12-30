# XLogger

XLogger 是面向 JavaScript 和 TypeScript 应用的结构化日志 SDK，配套离线桌面查看器。SDK 写入含 9 个字段的 Schema v2，用一个 `traceId` 关联同一次操作的日志。XLogger Desktop 可以混合读取 v1 / v2 的 `.xlog`、`.xlogz`，也可以导入 `.dmp` 崩溃转储。

## 下载桌面客户端

| 平台 | 测试版安装包 |
| --- | --- |
| macOS（Apple 芯片） | [下载 DMG](https://github.com/zhouzuchuan/xlogger/releases/download/desktop-v0.1.0-preview.2/XLogger-0.1.0-arm64.dmg) |
| Windows（x64） | [下载安装程序](https://github.com/zhouzuchuan/xlogger/releases/download/desktop-v0.1.0-preview.2/XLogger-0.1.0-win-x64-setup.exe) |

当前提供 **0.1.0 Preview 2**。[试装说明与文件校验](https://github.com/zhouzuchuan/xlogger/releases/tag/desktop-v0.1.0-preview.2) · [客户端使用指南](docs/desktop.md) · [所有版本](https://github.com/zhouzuchuan/xlogger/releases)

## SDK 快速上手

在 Node.js 16 或以上版本安装核心 SDK。

```bash
npm install @xlogger/core@1.0.0-beta.1
```

将示例保存为 `example.mjs`。

```js
import { appendFileSync } from 'node:fs'
import { createLogger, formatLine } from '@xlogger/core'

const logger = createLogger(
  { module: 'APP' },
  entry => appendFileSync('app.xlog', formatLine(entry) + '\n'),
)

logger.withTrace(() => {
  logger.info('app.start', '应用启动')
  logger.info('config.loaded', '配置已就绪')
})
```

运行 `node example.mjs`，再把生成的 `app.xlog` 拖入桌面客户端。

| 接入环境 | 入口 | 用途 |
| --- | --- | --- |
| Node.js | `@xlogger/core` | 结构化记录，以及用 AsyncLocalStorage 自动带上 `traceId` |
| 浏览器 | `@xlogger/core/pure` | 格式化、按 v1 / v2 解析，以及显式传入 `traceId` |
| Electron | `@xlogger/adapter-electron` | 主进程汇聚、跨进程 `traceId` 和文件归档 |
| React Native | `@xlogger/adapter-react-native` | 通过宿主注入的文件接口写入日志、分片和清理。参见 [React Native 接入](docs/usage.md#react-native)。 |

## 文档

[官方文档](docs/README.md) · [SDK 接入与日志格式](docs/usage.md) · [SDK 工程说明](docs/architecture.md) · [MIT 许可证](LICENSE)
