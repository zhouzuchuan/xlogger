# Loglens

结构化日志 SDK，支持 Node.js、浏览器和 Electron。提供日志格式化与解析、缓冲合并、任务耗时与调用链，以及 Electron 跨进程汇聚和文件落盘。

本仓库只维护 SDK；离线日志查看器和业务项目接入代码独立维护。当前版本为 `0.2.1`。包名为 `@xlogger/*`，采用 [MIT 许可证](LICENSE)。

**完整接入教程：[使用指南](docs/usage.md)**。覆盖 Node.js、浏览器、Electron 主进程 / preload / renderer / worker、任务、配置、日志格式、退出和常见问题。Android 路线见 [Android 与跨平台复用](docs/android.md)。

## 包与入口

| 包 / 入口 | 用途 | 运行时依赖 |
| --- | --- | --- |
| `@xlogger/core` | Node.js 日志、AsyncLocalStorage 调用链、任务管理、格式化和缓冲 | Node.js 内置模块 |
| `@xlogger/core/pure` | 浏览器日志、显式调用链、格式化、解析和任务管理 | 无 Node.js 内置模块；通过打包器使用 |
| `@xlogger/adapter-electron` | 主进程 hub、preload / 子进程 IPC、文件分片、压缩清理和崩溃补记 | `@xlogger/core`；不安装或绑定 Electron |

SDK 运行要求 Node.js 16+；仓库开发及完整回归使用 Node.js 20+。构建输出为 CommonJS，附带 TypeScript 类型；Node.js ESM 可以使用具名导入。浏览器代码必须从 `/pure` 导入，避免引入 `node:async_hooks`。

## 快速使用

安装：

```bash
npm install @xlogger/core
# Electron 宿主：
npm install @xlogger/adapter-electron
```

Node.js 中由调用方提供写入函数，core 本身不写文件：

```ts
import { createLogger, formatLine } from '@xlogger/core'

const logger = createLogger(
  { module: 'NET', scope: 'api' },
  entry => console.log(formatLine(entry)),
)
logger.info('开始请求', { url: '/users' })
logger.warn('request.retry', '准备重试', { attempt: 1 })
await logger.task('loadUsers', async mark => {
  mark('请求已发送')
  await Promise.resolve()
  logger.info('收到响应') // 自动关联当前任务的 traceId / spanId
})
```

浏览器中使用显式上下文：

```ts
import { createBrowserLogger } from '@xlogger/core/pure'

const logger = createBrowserLogger({ module: 'WEB' }, entry => console.log(entry))
await logger.task('loadPage', async (mark, context) => {
  mark('开始渲染')
  logger.info('页面就绪', undefined, context)
})
```

Electron 主进程创建一个 hub，共享文件和任务表：

```ts
import { app, ipcMain } from 'electron'
import { createElectronLoggerHub } from '@xlogger/adapter-electron'

const hub = createElectronLoggerHub({
  logDirectory: app.getPath('logs'), format: 'ndjson', shortKeys: true,
})
const detach = hub.attachIpc(ipcMain)
hub.getModuleLogger('SYSTEM').info('app.start', '应用启动')
await hub.runMaintenance({ retentionDays: 14 })
app.on('will-quit', () => {
  hub.shutdownSync('应用退出')
  detach()
})
```

更完整的 API 与接线示例见 [core](packages/core/README.md)、[Electron 适配层](packages/adapter-electron/README.md)。

## 日志契约

- 级别为 `I` / `W` / `E`，模块由宿主自由命名，`scope` 是可选子来源。
- 普通文本：`info(msg, data?)`；结构化事件：`info(event, msg, data?)`。`warn` / `error` 同样支持。普通文本不制造事件名。
- 默认格式为 NDJSON、完整字段名；`shortKeys: true` 使用短键。`hybrid` 在 JSON 前增加可读前缀，用制表符分隔。完整 `msg` 始终保存在 JSON 中。
- 任务的 `event` 保持原始 key；阶段只由 `taskPhase`（短键 `tph`）表示，不添加 `.end` / `.failed` 等后缀。正常完成通常只输出一条记录；分段和超时会另外补记。
- `data` 保留嵌套对象和数组，并处理 Error、BigInt、循环引用等。默认限制深度、条目数和字符串长度，不自动脱敏；宿主可通过 `formatValue` / `sanitize` 定义规则。
- `flush` / `flushSync` 只刷缓冲；`flushActiveTasks` 补记未完成任务；`shutdownSync` 先补记再同步刷盘。开关持久化由宿主回调负责。

## 开发与验证

```bash
corepack enable
corepack prepare yarn@1.22.22 --activate
yarn install --frozen-lockfile
yarn run check
```

| 命令 | 作用 |
| --- | --- |
| `yarn build` | 按 core → adapter 顺序构建 |
| `yarn typecheck` | 检查两个包的类型，先生成 core 声明 |
| `yarn test` | 构建并运行核心回归及适配层集成测试 |
| `yarn test:package` | 打包、离线安装到临时项目，验证 CJS / ESM、浏览器依赖和 TypeScript 类型 |
| `yarn run check` | 完整验证；显式使用 run，避免 Yarn 自带的 check 命令 |
| `yarn pack:dry-run` | 查看两个包的 npm 发布文件清单 |
| `yarn clean` | 删除两个包的构建产物 |

集成测试使用模拟 IPC 和系统临时目录，不需要安装 Electron。它覆盖接线协议，不替代真实 Electron 窗口内的联调。CI 在 Node.js 20 / 22 / 24 上运行完整验证，并在 Node.js 16.0.0 / 16.14.2 / 18 上验证真实压缩包的严格引擎安装、导入和日志集成。

## 工程结构

```text
packages/core/              日志、任务、序列化、格式和缓冲
packages/adapter-electron/  IPC、hub、文件生命周期和崩溃处理
scripts/test-package.cjs   npm 压缩包的独立消费验证
docs/architecture.md       模块边界和运行语义
docs/releasing.md          发布步骤与待确认项
.github/workflows/ci.yml   构建、测试和打包验证
```

发布说明见 [docs/releasing.md](docs/releasing.md)。
