# SDK 工程说明

## 模块边界

packages/core 负责记录模型、序列化、格式化 / 解析、缓冲去重和任务状态。主入口通过 Node.js AsyncLocalStorage 自动传递 trace；pure 入口只装载浏览器安全模块，使用显式 context。core 不访问文件系统，也不依赖 Electron。

packages/adapter-electron 依赖 core。一个 hub 拥有自己的 TaskManager、缓冲区和文件 sink。主进程、preload 与子进程的日志经 IPC 汇聚到该 hub。Electron 对象由宿主注入，SDK 不绑定 Electron 版本。

业务脱敏、开关持久化、IPC 暴露范围和应用退出钩子均由宿主决定。查看器不属于本仓库。

## 数据流

```text
Node logger ─────────────────────┐
worker → message → main logger ──┴→ normalize → sanitize → 过滤 / onEmit → buffer → file sink
preload → IPC → external entry ────────────────┘
```

preload 普通日志和宿主直接转发完整 LogEntry 的入口 ingestExternalEntry 只经过 sanitize、过滤和缓冲，调用方需保证其 data 可序列化。worker 的传输数据也必须先满足自身通道要求，主进程接收后才经过 logger 的 normalize。浏览器 logger 由宿主注入 sink。

日志分为普通文本与结构化事件。scope 表示来源，event 是业务事件或原始任务名。阶段从 taskPhase 读取，不通过字符串后缀推断。

格式默认为 NDJSON，可选 hybrid 可读前缀；JSON 保留完整 msg。短键开关只影响编码，解析结果统一为长字段名。相邻普通日志可以合并，带调用链或任务阶段的记录不合并，不同 owner 的记录也不合并。

## 任务生命周期

自动 task 和手动 startTask 共用 TaskManager。正常完成输出一条记录；达到 mark 阈值时写 progress；看门狗补记 stillRunning；重入、容量溢出或显式 flushActiveTasks 补记 incomplete。被强制补记的任务若后来完成，会追加 endAfterFlush / failedAfterFlush。

普通刷盘只处理缓冲区。shutdownSync 则先补记活跃任务，再同步刷缓冲。同步刷盘不会等待已发起的异步 IO；可以等待的退出路径先停止输入并 await flush。缓冲写入失败会报告并保留批次等待重试，宿主不能把 flush 返回视作失败批次已可靠写出的确认。

## 发布结构

发布两个包 @xlogger/core、@xlogger/adapter-electron，浏览器入口为 @xlogger/core/pure。workspace 根包始终 private。两个 SDK 包通过 files 白名单仅发布构建产物、必要兼容入口和 npm 自动包含的说明 / 许可文件。

构建顺序为 core → adapter，避免干净环境下 adapter 找不到 core 的声明。纯浏览器入口同时导出创建独立 TaskManager 的能力。

核心测试针对当前接口回归，适配层集成测试模拟 IPC 和文件生命周期；打包验证把两个实际压缩包离线安装到独立项目，检查运行时和类型入口，避免 workspace 链接掩盖问题。

接入教程见 [使用指南](usage.md)；Android 原生与 JS 环境的复用边界见 [Android 与跨平台复用](android.md)。Android 尚未实现，本次仅记录后续路线，不增加预留平台模块。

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
| `yarn build` | 先构建 core，再构建 Electron 适配层 |
| `yarn typecheck` | 生成 core 声明，然后检查两个包的类型 |
| `yarn test` | 构建并运行核心回归和适配层集成测试 |
| `yarn test:package` | 将 npm 压缩包离线安装到独立项目，验证 CJS、ESM、浏览器入口及类型声明 |
| `yarn run check` | 执行类型检查、回归测试和打包验证 |
| `yarn pack:dry-run` | 查看两个 npm 包的发布文件清单 |
| `yarn clean` | 删除两个包的构建产物 |

集成测试在系统临时目录中模拟 IPC，实际 Electron 窗口联调需在宿主应用中验证。CI 在 Node.js 20、22 和 24 上运行完整检查，并在 Node.js 16.0.0、16.14.2 和 18 上验证 npm 包安装、导入及日志集成。[查看 CI 配置](../.github/workflows/ci.yml)

## 工程结构

| 路径 | 职责 |
| --- | --- |
| [packages/core/](../packages/core/) | 日志模型、任务、序列化、格式和缓冲 |
| [packages/adapter-electron/](../packages/adapter-electron/) | IPC、日志汇聚、文件生命周期和崩溃处理 |
| [scripts/test-package.cjs](../scripts/test-package.cjs) | 独立验证 npm 包 |
| [.github/workflows/ci.yml](../.github/workflows/ci.yml) | 构建、测试及包兼容性验证 |
| [docs/releasing.md](releasing.md) | npm 发布流程 |

## 本次整理

移除旧查看器、示例日志、信号调试标记、过期手工脚本及旧设计稿，以当前源码为准重写说明。保留并归位现有适配层集成测试。

修复由新增回归测试复现的三个问题：跨 owner 合并丢失来源、共享对象误判为循环引用、并发 flush 提前返回。未修改业务项目接入代码或原始日志查看器仓库。
