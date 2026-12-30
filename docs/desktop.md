# XLogger Desktop 下载与使用

XLogger Desktop 是 XLogger 的本地离线日志与崩溃转储查看器，可以导入 SDK 或应用写出的日志和 `.dmp` 崩溃文件。项目总览和日志接入方法见 [XLogger 官方文档](README.md)。

## 下载和安装

安装包统一发布在 SDK 仓的 GitHub Releases。打开对应版本的发布页，按系统和处理器选择文件，可下载的平台和架构以该版本列出的附件为准。[XLogger 下载页](https://github.com/zhouzuchuan/xlogger/releases)

| 平台 | 测试版安装文件（0.1.0 Preview 2） | 用法 |
| --- | --- | --- |
| macOS（Apple 芯片） | [`XLogger-0.1.0-arm64.dmg`](https://github.com/zhouzuchuan/xlogger/releases/download/desktop-v0.1.0-preview.2/XLogger-0.1.0-arm64.dmg) | 打开磁盘映像，把 XLogger 拖入「应用程序」。Release 中的更新 ZIP 供安装版在线更新使用。 |
| Windows（x64） | [`XLogger-0.1.0-win-x64-setup.exe`](https://github.com/zhouzuchuan/xlogger/releases/download/desktop-v0.1.0-preview.2/XLogger-0.1.0-win-x64-setup.exe) | 运行安装程序。若该版本提供便携版，也可以直接运行便携版，更新时手动换包。 |

### macOS Apple 芯片测试版

从 [0.1.0 Preview 2 发布页](https://github.com/zhouzuchuan/xlogger/releases/tag/desktop-v0.1.0-preview.2) 下载 `XLogger-0.1.0-arm64.dmg`。该安装包适用于 Apple 芯片（arm64）的 Mac，试装无需登录 Apple 账户。后续版本请手动下载并替换应用。

测试包使用临时签名，尚未使用 Developer ID 签名或提交苹果公证。把 XLogger 拖入「应用程序」后，macOS 首次打开时可能提示无法验证开发者。确认附件来自上方发布页后，如果系统允许，可在「系统设置 → 隐私与安全性」选择「仍要打开」。[苹果的首次打开说明](https://support.apple.com/zh-cn/102445)

### Windows x64 测试版

从同一个 [0.1.0 Preview 2 发布页](https://github.com/zhouzuchuan/xlogger/releases/tag/desktop-v0.1.0-preview.2) 下载并运行 `XLogger-0.1.0-win-x64-setup.exe`。安装包面向使用 Intel 或 AMD x64 处理器的 Windows 电脑。后续版本请手动下载安装。

测试包尚未做 Windows 代码签名，Microsoft Defender SmartScreen 可能对下载的安装包发出提示。请核对下载来源和发布页上的 SHA-256。[微软的应用与浏览器控制说明](https://support.microsoft.com/en-us/windows/security/windows-security/app-browser-control-in-the-windows-security-app)

## 核心能力

- **v1 / v2 混合解析**：统一使用 `@xlogger/core/pure` 的 `parseLineWithMeta` 按版本解析，在同一时间轴中混合查看 Schema v2 新日志与 Schema v1 历史日志（支持 `.xlog`、`.xlogz`、`.log` 和 `.log.gz`）；遇到高于 v2 的未知版本仍保留通用核心字段，不整行丢弃。
- **平铺调用链高亮与左侧连线**：选中带 `traceId` 的 v2 记录时，时间轴高亮整条平铺调用链并在已加载行的左侧绘制连续调用链连线，同时在详情面板实时计算整链总耗时与步间耗时差；v1 历史日志继续保留 Span 树与 Marks 展示。
- **离边悬浮时间预览导轨**：时间轴侧边提供离边悬浮的细长胶囊时间导轨，居中刻度在存在错误日志的位置以红色标出；拖动或滑动导轨时，导轨旁实时显示时间预览并松手定位到最近记录。
- **`.dmp` 崩溃解码**：支持直接导入 `.dmp` 崩溃转储查看崩溃摘要，并在「设置 → 崩溃符号化」配置 `minidump-stackwalk` 与符号源完成堆栈解码；配合 `traceId` 与 `dumpId` 关联，可快速定位崩溃前后日志上下文。

## 打开日志并开始排查

1. 拖入文件、目录或 ZIP，或点击「导入文件 / ZIP」「导入目录」。SDK 的 `.xlog` 和 `.xlogz` 可以直接导入，也支持常见的 `.log` 和 `.log.gz`。
2. 打开导入的日志集，用筛选栏按时间范围、级别、模块或文本缩小范围，也可直接拖动侧边的离边悬浮时间预览导轨快速定位故障时段。
3. 点开异常行查看原文、结构化 `data` 与前后上下文。选中带 `traceId` 的 v2 日志时，时间轴会自动高亮整条平铺调用链并显示左侧连线；v1 历史日志仍可查看原有任务标记与 span 信息。
4. 给关键记录加书签或备注，或者按当前筛选条件导出结果。要看持续写入的日志，可以从命令面板打开「实时监听文件」或「实时监听目录」。
5. 有 `.dmp` 文件时，导入后即可查看崩溃摘要，并在「设置 → 崩溃符号化」配置对应平台的符号化工具和符号源以获取解码后的堆栈信息。

导入的日志集及索引保存在本机。在「设置 → 存储与关于」可以查看当前日志库路径。删除日志集会清理客户端保存的内部副本和索引。

## 在线升级

带更新源的正式安装版可以从设置的「存储与关于 → 在线升级」点击「检查更新」。新版从 GitHub Releases 下载。下载完成后可以继续使用，选择「重启并安装」时会等当前导入任务结束。升级后的首次启动会重新打开原日志库。

## 客户端问题排查

遇到导入失败、界面异常或更新报错时，到「设置 → 存储与关于」选择「打开日志目录」或「导出诊断包」。诊断记录包含客户端版本、启动关闭、日志库错误和更新状态等摘要。日志查看和查询在本机完成，在线升级与所配置的符号源会使用网络。

反馈时可以提供应用版本、系统和处理器架构、复现步骤以及相关脱敏诊断信息。[提交问题](https://github.com/zhouzuchuan/xlogger/issues)

## 对接 Schema v2 日志

桌面端解析日志时使用 `@xlogger/core/pure` 的 `parseLineWithMeta`，不按单一 schema 写死字段：

- 返回值是 `{ entry: ParsedLogEntry, mergeInfo? }`，`entry.schemaVersion` 保留文件中的真实版本（`1`、`2` 或更高）。
- Schema v2 包含 9 个字段：必填 `schemaVersion`、`ts`、`level`、`module`、`msg`，以及可选 `event`、`scope`、`traceId`、`data`（短键分别为 `v`、`t`、`l`、`m`、`msg`、`e`、`sc`、`tid`、`d`）。
- 新日志默认短键。合并行在 v2 短键里用 `at`，长键和 v1 用 `occurredAt`，解析后统一为 `mergeInfo.occurredAt`。
- `v > 2` 时解析器仍返回通用字段，不把未知版本整行丢掉。
- 导出或重写一行时调用 `formatLine(entry)`，它接受 `LogEntry | ParsedLogEntry`；v1 会按 v1 键写回，v2 不会写出已删除字段。
- 崩溃关联看 `traceId` 是否等于 `dumpId`。新 SDK 不再写 `owner`，也不再补记未完成任务。

### v1 历史兼容说明

导入历史 Schema v1 日志时，解析器继续读取 `spanId`、`parentSpanId`、`taskPhase`、`durationMs`、`owner`、`sanitized` 和 `data.marks`（类型由 `ParsedLogEntry` 与 `TaskPhase` 导出），桌面端同步保留历史 Span 树与 Marks 时间线视图。
