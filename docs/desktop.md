# XLogger Desktop 下载与使用

XLogger Desktop 是 XLogger 的本地日志查看器，可以导入 SDK 或应用已经写出的日志和崩溃转储。项目总览和日志接入方法见 [XLogger 官方文档](README.md)。

## 下载和安装

安装包发布在 SDK 仓的 GitHub Releases。打开带 Desktop 安装附件的发布，按系统和处理器选择文件。可下载的平台和架构以该版本列出的附件为准。[XLogger 下载页](https://github.com/zhouzuchuan/xlogger/releases)

| 平台 | 安装文件 | 用法 |
| --- | --- | --- |
| macOS | 对应架构的 `.dmg` | 打开磁盘映像，把 XLogger 拖入「应用程序」。Release 中的更新 ZIP 供安装版在线更新使用。 |
| Windows | NSIS 安装包 `.exe` | 运行安装程序。若该版本提供便携版，也可以直接运行便携版，更新时手动换包。 |

### macOS Apple 芯片测试版

从 [0.1.0 Preview 1 发布页](https://github.com/zhouzuchuan/xlogger/releases/tag/desktop-v0.1.0-preview.1) 下载 `XLogger-0.1.0-arm64.dmg`。该安装包适用于 Apple 芯片（arm64）的 Mac，试装无需登录 Apple 账户。后续版本请手动下载并替换应用。

测试包使用临时签名，尚未使用 Developer ID 签名或提交苹果公证。把 XLogger 拖入「应用程序」后，macOS 首次打开时可能提示无法验证开发者。确认附件来自上方发布页后，如果系统允许，可在「系统设置 → 隐私与安全性」选择「仍要打开」。[苹果的首次打开说明](https://support.apple.com/zh-cn/102445)

### Windows x64 测试版

从同一个 [0.1.0 Preview 1 发布页](https://github.com/zhouzuchuan/xlogger/releases/tag/desktop-v0.1.0-preview.1) 下载并运行 `XLogger-0.1.0-win-x64-setup.exe`。安装包面向使用 Intel 或 AMD x64 处理器的 Windows 电脑。后续版本请手动下载安装。

测试包尚未做 Windows 代码签名，Microsoft Defender SmartScreen 可能对下载的安装包发出提示。请核对下载来源和发布页上的 SHA-256。[微软的应用与浏览器控制说明](https://support.microsoft.com/en-us/windows/security/windows-security/app-browser-control-in-the-windows-security-app)

## 打开日志并开始排查

1. 拖入文件、目录或 ZIP，或点击「导入文件 / ZIP」「导入目录」。SDK 的 `.xlog` 和 `.xlogz` 可以直接导入，也支持常见的 `.log` 和 `.log.gz`。
2. 打开导入的日志集，选一个时间范围，再按级别、模块或文本筛选。点开异常行查看原文和前后上下文。带 `traceId` 的记录可以按同一次操作串起来看。schema 1 的历史日志仍可能带有任务标记和 span，桌面端应继续能筛选和展示这些旧字段。
3. 给关键记录加书签或备注，或者导出当前筛选的结果。要看持续写入的日志，可以从命令面板打开「实时监听文件」或「实时监听目录」。
4. 有 `.dmp` 文件时，导入后可以看崩溃信息。在设置的「崩溃符号化」页配置对应平台的符号化工具和符号源，获得更详细的堆栈信息。

导入的日志集及索引保存在本机。在「设置 → 存储与关于」可以查看当前日志库路径。删除日志集会清理客户端保存的内部副本和索引。

## 在线升级

带更新源的正式安装版可以从设置的「存储与关于 → 在线升级」点击「检查更新」。新版从 GitHub Releases 下载。下载完成后可以继续使用，选择「重启并安装」时会等当前导入任务结束。升级后的首次启动会重新打开原日志库。

## 客户端问题排查

遇到导入失败、界面异常或更新报错时，到「设置 → 存储与关于」选择「打开日志目录」或「导出诊断包」。诊断记录包含客户端版本、启动关闭、日志库错误和更新状态等摘要。日志查看和查询在本机完成，在线升级与所配置的符号源会使用网络。

反馈时可以提供应用版本、系统和处理器架构、复现步骤以及相关脱敏诊断信息。[提交问题](https://github.com/zhouzuchuan/xlogger/issues)

## 对接 SDK 1.0.0-beta.1

桌面端解析日志时使用 `@xlogger/core/pure` 的 `parseLineWithMeta`，不要自己按单一 schema 写死字段。

- 返回值是 `{ entry: ParsedLogEntry, mergeInfo? }`。`entry.schemaVersion` 是文件里的真实版本，可能是 1、2 或更高。
- schema 2 只有 `schemaVersion`、`ts`、`level`、`module`、`msg`，以及可选的 `event`、`scope`、`traceId`、`data`。短键分别是 `v`、`t`、`l`、`m`、`msg`、`e`、`sc`、`tid`、`d`。
- schema 1 仍要读取 `spanId`、`parentSpanId`、`taskPhase`、`durationMs`、`owner`、`sanitized` 和 `data.marks`。这些字段的类型从 `ParsedLogEntry` 和 `TaskPhase` 导出。
- 新日志默认短键。合并行在 v2 短键里用 `at`，长键和 v1 用 `occurredAt`。解析后统一为 `mergeInfo.occurredAt`。
- `v > 2` 时解析器仍返回通用字段，不要把未知版本整行丢掉。
- 导出或重写一行时可以调用 `formatLine(entry)`。它接受 `LogEntry | ParsedLogEntry`；schema 1 会按 v1 键写回，schema 2 不会写出已删除字段。
- 崩溃关联看 `traceId` 是否等于 dump id。新 SDK 不再写 `owner`，也不再补记未完成任务。
