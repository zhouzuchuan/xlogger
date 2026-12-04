# Android 与跨平台复用

目前 Loglens 只有 JavaScript / TypeScript SDK 和 Electron 适配层，没有 Android 原生 SDK，也没有在 React Native 或 Android WebView 中执行过验证。下面说明可以复用的边界和后续实现路线，不表示这些平台已支持。

## 是否必须重写

取决于 Android 应用中产生日志的是原生代码还是 JavaScript：

| 应用形态 | 当前 TS 实现的复用范围 | 仍需实现和验证 |
| --- | --- | --- |
| Kotlin / Java 原生应用 | 复用协议、字段、阶段语义、日志样例和解析工具；不直接复用 npm 代码 | 原生日志 API、序列化、缓冲、任务、调用链、文件和生命周期 |
| React Native 的 JS 代码 | 可以评估复用 @xlogger/core/pure 的日志、格式、缓冲、显式任务上下文 | Metro / JS 引擎兼容性、原生文件桥接、生命周期、原生侧日志 |
| Android WebView 中的页面 | 可以评估在打包后的页面中复用 /pure | WebView JS 兼容性、受限桥接、文件写入、应用生命周期 |
| Flutter 的 Dart 业务 | 复用协议和语义；Dart 不直接导入该 npm SDK | Dart 实现或平台插件，以及原生写入部分 |

原生 Kotlin / Java 运行在 Android 运行时，不能直接把 npm 中的 CommonJS / JavaScript 文件当作本地库调用；需额外引入 JS 引擎才可能执行。对普通日志 SDK 来说，建议优先采用原生实现，避免仅为复用这些逻辑引入额外运行时。这是工程取舍建议，不是说嵌入 JS 引擎技术上不可行。

React Native 和 WebView 已有 JS 环境，因而可尝试复用 pure；pure 没有 Node 内置依赖，但“没有 Node 依赖”不等同于“已经通过所有移动端引擎验证”。Electron adapter 使用 Node 文件系统和 Electron IPC，不能直接移到 Android。

## 原生实现可以保留什么

### 统一日志协议

原生 SDK 也输出相同 NDJSON 记录，既有解析器和查看器就能继续读取基础日志。首版建议采用长字段，先把一致性验证清楚，再增加短键和 hybrid。

```json
{"schemaVersion":1,"ts":1700000000000,"level":"I","module":"NET","scope":"api","event":"loadUsers","msg":"结束","traceId":"request-42","spanId":"span-1","durationMs":25,"taskPhase":"end","data":{"marks":[{"text":"响应返回","offsetMs":20}]}}
```

需要保持的含义：

- ts 使用 Unix 毫秒；durationMs 和 mark.offsetMs 使用毫秒。原生实现可以用单调时钟计算耗时，再保持相同输出单位。
- 级别为 I / W / E，module 自由命名；event 与 scope 可选，不制造占位事件。
- 原始任务 key 放 event，任务阶段只放 taskPhase；不添加 .end 等后缀。
- 正常短任务聚合输出一条记录；marks 中 offsetMs 相对任务开始。
- traceId / spanId / parentSpanId 保持相同关联语义；不要求不同语言使用同一 ID 生成算法，但需避免冲突。
- owner 当前主要表示 Electron 数值窗口来源。Android 没有对应含义时应省略，不要随意改成线程名或另一种字符串字段。
- msg 和 data 保持 JSON 单行编码。Throwable、循环对象、长字符串等用明确且可测试的规则转换，不直接序列化整个原生运行时对象。

### 统一任务语义与工具

自动 / 手动任务、mark 分段、重复业务 ID、未完成补记等可以采用同一份行为约定。Kotlin 协程切换线程时不能简单照搬 Node AsyncLocalStorage 或仅靠 ThreadLocal；应先选择显式上下文，或实现适合协程的上下文传递。

解析器可以复用，调用树也能基于统一 trace/span 字段展示。Android tombstone、ANR 和原生崩溃报告有不同生命周期和文件格式，现有 Electron dump 关联功能仍需单独适配。

适合共用的验证样例包括：完整与短键 NDJSON、多行消息、嵌套 data、成功 / 失败任务、marks 耗时、未完成任务和重复日志合并。这些是后续实现时的验收输入，不必现在为未启动的平台新增框架或预留模块。

## 两条实际接入路线

### 原生 Kotlin / Java 应用

后续单独做一个 Android library，通过 Gradle / Maven 体系分发，而不是期待 Android 原生工程安装 npm 包。可以保留相近的 info / warn / error / task / startTask 使用概念，但类型、协程、文件写入和线程调度都用原生实现。

首版可以先完成“记录模型 + NDJSON + 基础日志 + 文件写入 + 任务标记”，用同样样例验证既有查看器能读。确认有需求后再补压缩、轮转、多进程和崩溃接线，不要求一次复刻 Electron 的所有 API。

Android 的 Logcat 可作为附加输出，但仅输出到 Logcat 不等于实现了文件留存、上传或任务恢复。应用后台和进程终止策略也不能照搬 Electron 的 will-quit；需要按 Android 实际生命周期设计定期写入与恢复策略。

### React Native / WebView 的 JS 业务

先用 pure 生成记录，把 sink 接到宿主已经提供的原生文件或传输通道：

```ts
import { createBrowserLogger, formatLine } from '@xlogger/core/pure'

// appendLine 是宿主实现的桥接接口，不是本 SDK 已提供的 API。
declare const appendLine: (line: string) => void

const logger = createBrowserLogger(
  { module: 'MOBILE', scope: 'screen' },
  entry => appendLine(formatLine(entry)),
)
logger.info('页面打开', { name: 'home' })
```

这只是接口边界示意，不是已经可运行的 Android 示例。桥接 API、线程、原生存储路径、投递确认、错误和生命周期都要实现；如果桥接是异步的，还要定义队列和刷盘语义。JS 侧任务仍显式传递 context。

原生 Kotlin 业务的日志不会自动被 JS logger 捕获。需要收集原生代码日志时，仍要有原生生产端，或将受控的原生事件转发给 JS；应根据稳定性、启动时机和 JS 引擎不可用时的行为选择。

## 当前工程应如何准备

现在保留 pure 与平台 adapter 的边界，稳定日志协议和行为测试即可。等 Android 的真实技术栈确定后再选择原生 SDK或 JS 桥接。无须为未来复用将当前日志核心重写为 C++，也无须预先创建空的 adapter-android 包。

平台能力依据：[Android WebView 与 JavaScript](https://developer.android.com/develop/ui/views/layout/webapps/webview)、[React Native 原生模块](https://reactnative.dev/docs/native-platform)、[Android Log API](https://developer.android.com/reference/android/util/Log)。本文关于 Loglens 复用范围的判断来自当前源码与这些运行环境的差异，移动端兼容性尚待实际验证。
