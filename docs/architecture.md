# SDK 工程说明

## 模块边界

packages/core 负责记录模型、序列化、按版本解析、缓冲去重和 `traceId`。主入口通过 Node.js AsyncLocalStorage 自动传递当前 `traceId`；pure 入口只装载浏览器安全模块，由调用方把 `traceId` 传给每条日志。core 不访问文件系统，也不依赖 Electron。pure 不引用 Node 内置模块。

packages/adapter-electron 依赖 core。一个 hub 拥有自己的缓冲区和文件 sink。主进程、preload 与子进程的日志经 IPC 汇聚到该 hub，`traceId` 由调用方显式带上，主进程原样写入。Electron 对象由宿主注入，SDK 不绑定 Electron 版本。

packages/adapter-react-native 只依赖 core 的 pure 入口。文件和 gzip 由宿主注入，包内不引用 Node 内建模块或 React Native。traceId 沿用浏览器 logger 的显式参数。

业务脱敏、开关持久化、IPC 暴露范围和应用退出钩子均由宿主决定。查看器不属于本仓库。

## 数据流

```text
Node logger ─────────────────────┐
worker → message → main logger ──┴→ normalize → sanitize → 过滤 / onEmit → buffer → file sink
preload → IPC → external entry ────────────────┘
```

preload 普通日志和宿主直接转发完整 LogEntry 的入口 ingestExternalEntry 只经过 sanitize、过滤和缓冲，调用方需保证其 data 可序列化。worker 的传输数据也必须先满足自身通道要求，主进程接收后才经过 logger 的 normalize。浏览器 logger 由宿主注入 sink。

日志分为普通文本与结构化事件。scope 表示子来源，event 是稳定的业务事件名。同一次操作用 `traceId` 关联，不再使用 span 或任务阶段。

格式默认是 NDJSON + v2 短键，也可以显式输出长键或 hybrid 可读前缀。JSON 保留完整 msg。解析结果统一为长字段名，并保留文件里的真实 `schemaVersion`。相邻日志只在 level、module、event、scope、msg 和 data 都相同、且两边都没有 `traceId` 时合并。

## 版本化解析

`parseLineWithMeta` 做一次 `JSON.parse`，再按版本分发：

| 版本 | 解析器 | 行为 |
| --- | --- | --- |
| 1 | `packages/core/src/parsers/v1.ts` | 兼容 v1 长短键，保留 span、task、owner、marks |
| 2 | `packages/core/src/parsers/v2.ts` | 只读 v2 字段，忽略已删除字段 |
| 大于 2 | `packages/core/src/parsers/future.ts` | 提取通用核心字段，避免整行丢弃 |

写入类型是 `LogEntry`。解析类型是 `ParsedLogEntry`。桌面端应使用解析类型读取历史日志，不要假设每条记录都是 schema 2。

## 刷盘

flush、flushSync 和 shutdownSync 都只处理缓冲区。shutdownSync 同步刷出当前队列，不再补记任务。同步刷盘不会等待已发起的异步 IO；可以等待的退出路径先停止输入并 await flush。缓冲写入失败会报告并保留批次等待重试，宿主不能把 flush 返回视作失败批次已可靠写出的确认。

## 发布结构

发布三个包 @xlogger/core、@xlogger/adapter-electron、@xlogger/adapter-react-native，浏览器入口为 @xlogger/core/pure。workspace 根包始终 private。SDK 包通过 files 白名单仅发布构建产物、必要兼容入口和 npm 自动包含的说明 / 许可文件。

构建顺序为 core → adapter，避免干净环境下 adapter 找不到 core 的声明。纯浏览器入口导出 `createTraceId`、`createBrowserLogger` 和 v1 / v2 解析器，不导出 Node 上下文。React Native 适配层只从该入口导入。

核心测试针对当前接口回归，Electron 适配层集成测试模拟 IPC 和文件生命周期，React Native 适配层用注入的文件接口覆盖分片、失败和 gzip。打包验证把实际压缩包离线安装到独立项目，检查运行时和类型入口，避免 workspace 链接掩盖问题。

接入教程见 [使用指南](usage.md)；Android 原生与 JS 环境的复用边界见 [Android 与跨平台复用](android.md)。Android 原生 SDK 尚未实现，不增加预留的 adapter-android 模块。

## 开发与验证

在仓库根目录使用 Node.js 20+ 和 Yarn 1.22.22。

```bash
corepack enable
corepack prepare yarn@1.22.22 --activate
yarn install --frozen-lockfile
yarn run check
```

| 命令 | 作用 |
| --- | --- |
| `yarn build` | 先构建 core，再构建 Electron 和 React Native 适配层 |
| `yarn typecheck` | 生成 core 声明，然后检查各包的类型 |
| `yarn test` | 构建并运行核心回归和适配层集成测试 |
| `yarn test:package` | 将 npm 压缩包离线安装到独立项目，验证 CJS、ESM、浏览器入口及类型声明 |
| `yarn run check` | 执行类型检查、回归测试和打包验证 |
| `yarn pack:dry-run` | 查看 npm 包的发布文件清单 |
| `yarn clean` | 删除各包的构建产物 |

集成测试在系统临时目录中模拟 IPC，实际 Electron 窗口联调需在宿主应用中验证。CI 在 Node.js 20、22 和 24 上运行完整检查，并在 Node.js 16.0.0、16.14.2 和 18 上验证 npm 包安装、导入及日志集成。[查看 CI 配置](../.github/workflows/ci.yml)

## 工程结构

| 路径 | 职责 |
| --- | --- |
| [packages/core/](../packages/core/) | 日志模型、v1/v2 解析、序列化、格式和缓冲 |
| [packages/adapter-electron/](../packages/adapter-electron/) | IPC、日志汇聚、文件生命周期和崩溃处理 |
| [packages/adapter-react-native/](../packages/adapter-react-native/) | 注入式文件落盘、分片、配额和可选 gzip |
| [scripts/test-package.cjs](../scripts/test-package.cjs) | 独立验证 npm 包 |
| [.github/workflows/ci.yml](../.github/workflows/ci.yml) | 构建、测试及包兼容性验证 |
| [docs/releasing.md](releasing.md) | npm 发布流程 |

## 本次整理

移除旧查看器、示例日志、信号调试标记、过期手工脚本及旧设计稿，以当前源码为准重写说明。保留并归位现有适配层集成测试。

修复由新增回归测试复现的三个问题：跨 owner 合并丢失来源、共享对象误判为循环引用、并发 flush 提前返回。未修改业务项目接入代码或原始日志查看器仓库。
