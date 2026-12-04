# Changelog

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
