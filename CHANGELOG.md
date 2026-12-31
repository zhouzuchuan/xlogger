# Changelog

## 1.0.0-beta.2（2026-12-31）

三包统一准备 Schema v2 预发布版本，纳入 `@xlogger/adapter-react-native` 并完成工程、边界修复与文档/官网收口。

### 新增

- 新增 `@xlogger/adapter-react-native`：复用 `@xlogger/core/pure`，由宿主注入异步文件接口与可选 gzip，支持按本地日期与 5 MiB 分片写入 Schema v2 `.xlog`、7 天保留、50 MiB 目录配额、`runMaintenance({ compressOld: true })` 安全归档 `.xlogz`。

### 修复

- 修复同日已归档分片续写边界：新 hub 写入或重启恢复时同时扫描 `.xlog` 与 `.xlogz` 最高编号，避免覆写或误删同日已归档分片。
- 修复 React Native 批量落盘与归档边界：并发 `flush()` 保持失败批次顺序、半写入分片自动切分重试、删文件失败配额回计、非法参数前置拒绝及 gzip 临时产物头校验。

### 工程与文档

- 完成 Yarn 4 工作区迁移（保留 `.yarnrc.yml` `nodeLinker: node-modules`、移除根 `packageManager` 锁定、CI 覆盖全部三包及 Node 16/18 运行时兼容验证）。
- 清理根包与三包元数据及工程脚本中的历史 `loglens` 残留，统一仓库地址至 `zhouzuchuan/xlogger`。
- 全面对齐 `README.md`、`docs/` 与 VitePress 官网至 Schema v2，补齐 React Native 接入、三包发布顺序及 XLogger Desktop Preview 2 核心能力说明。

## 1.0.0-beta.1（2026-12-10）

写入侧切换到 schema 2，并用一条高熵 `traceId` 关联调用链。解析器按版本拆开，历史 schema 1 日志仍可完整读出。

### 协议

- `CURRENT_SCHEMA_VERSION = 2`。新日志只有 5 个必填字段和 4 个可选字段。
- 必填：`schemaVersion`/`v`、`ts`/`t`、`level`/`l`、`module`/`m`、`msg`。
- 可选：`event`/`e`、`scope`/`sc`、`traceId`/`tid`、`data`/`d`。`msg` 与合并键 `cnt`、`gap` 不缩短。
- v2 短键合并时间是 `at`，长键仍是 `occurredAt`。解析器两种都认。
- 缺省落盘改为 NDJSON + 短键。显式 `shortKeys: false` 输出长键，`format: 'hybrid'` 仍可用。
- hybrid 前缀只保留时间、级别、模块、scope、event、msg，以及合并后缀 `**** ×N Xms ****`。
- 写入侧不再产出 `spanId`、`parentSpanId`、`taskPhase`、`durationMs`、`owner`、`sanitized`。

### 兼容

- `@xlogger/core/pure` 的 `parseLineWithMeta` 按 `v` / `schemaVersion` 分发。
- `v === 1` 走 `parsers/v1.ts`，保留 span、task、owner、marks 等历史字段。
- `v === 2` 走 `parsers/v2.ts`，不读取已删除字段。
- `v > 2` 只提取通用核心字段和合并元信息，避免未来版本被整行丢弃。
- 解析结果是 `ParsedLogEntry`，`schemaVersion` 保留文件中的真实版本。`formatLine` 可以安全格式化 `LogEntry | ParsedLogEntry`；schema 1 会按 v1 键回写。

### Breaking

- 删除 `task()`、`startTask()`、`createTaskManager`、`flushAllActiveTasks`、`TaskManager` 以及 preload 的任务通道。
- `CreateLoggerOptions` 不再接受 `owner`。Electron 不再把 webContents.id 写进日志。
- `shutdownSync()` 只同步刷缓冲。崩溃处理不再补记活跃任务，只保留 `logger.withTraceId(dumpId, ...)`。
- 相邻合并只比较 `level`、`module`、`event`、`scope`、`msg`、`data`。任意一方有 `traceId` 都不合并。

### 调用链

- `createTraceId()` 优先使用 `globalThis.crypto.randomUUID`，不引用 Node 的 `crypto` 模块。
- Node：`logger.withTrace(fn)` 开启新链路，`logger.withTraceId(traceId, fn)` 沿用外部 id。嵌套 `info` / `warn` / `error` 自动继承。
- 浏览器、preload、worker 没有异步上下文，把 `traceId` 传给 `info` / `warn` / `error`。主进程原样写入。

## 0.2.1（2026-12-03）

- 修正两个发布包的 Node.js 运行要求为 `>=16`，解决 Node.js 16 宿主因 `engines: >=20` 在安装或打包阶段失败的问题；仓库开发及完整回归仍使用 Node.js 20+。
- 压缩包独立安装验证启用 `--engine-strict`，并兼容 npm 8 的打包输出。
- CI 新增 Node.js 16.0.0 / 16.14.2 / 18 的真实包安装、导入和日志集成验证。

## 0.2.0（2026-12-02）

- **行为变更**：Electron 默认日志后缀从 `.log` 改为 `.xlog`，历史日志压缩从默认开启改为默认关闭。
- 新增 `filePrefix`、`fileExtension`、`compressedExtension` 配置，hub 的维护操作默认继承自身命名配置。
- 显式开启压缩后，默认使用 gzip 内容和单后缀 `.xlogz`；默认命名仍识别历史 `.log` / `.log.gz` / `.xlog.gz`。
- core、pure 与 Electron 入口导出 XLog 后缀常量和 `isXLogFileName`，补充文件命名、压缩及打包消费验证。
- 迁移：依赖旧 `.log` 命名和自动压缩的宿主，应设置 `fileExtension: ".log"`、`compressedExtension: ".log.gz"`，并在维护时显式传入 `compressOld: true`。

## 0.1.0（2026-12-01）

- 采用 MIT 许可证，仓库及两个发布包均包含 LICENSE。
- 发布包名统一为 `@xlogger/core` / `@xlogger/adapter-electron`，补充详细使用教程和 Android 复用说明。
- 独立维护 core 与 Electron 适配包，移除查看器及旧调试产物。
- 提供日志格式化 / 解析、缓冲合并、结构化参数、调用链与自动 / 手动任务。
- 提供 Electron hub、preload / worker IPC、按日分片、gzip 清理与崩溃补记。
- 补齐包入口、发布文件白名单、使用文档、自动测试、压缩包独立安装验证和 CI。
- 浏览器 pure 入口补充 TaskManager 创建与管理导出。
- 修复不同 owner 的日志误合并、共享对象误判为循环引用，以及并发 flush 提前返回。
