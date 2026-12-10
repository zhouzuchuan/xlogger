# Android 与跨平台复用

目前 SDK 有 JavaScript / TypeScript 核心、Electron 适配层和 React Native 适配层，没有 Android 原生 SDK。React Native 适配层在 JS 里通过宿主注入的文件接口写日志，不包含原生模块。下面的原生和 WebView 路线仍未实现。

## 是否必须重写

取决于 Android 应用中产生日志的是原生代码还是 JavaScript：

| 应用形态 | 当前 TS 实现的复用范围 | 仍需实现和验证 |
| --- | --- | --- |
| Kotlin / Java 原生应用 | 复用 v2 协议、字段、日志样例和解析工具；不直接复用 npm 代码 | 原生日志 API、序列化、缓冲、traceId、文件和生命周期 |
| React Native 的 JS 代码 | `@xlogger/adapter-react-native` 复用 pure 的日志、格式、缓冲和显式 traceId，并由宿主注入已有文件接口 | 目标应用自己的 Metro / Hermes 打包、真机落盘和前后台 flush |
| Android WebView 中的页面 | 可以评估在打包后的页面中复用 /pure | WebView JS 兼容性、受限桥接、文件写入、应用生命周期 |
| Flutter 的 Dart 业务 | 复用协议和语义；Dart 不直接导入该 npm SDK | Dart 实现或平台插件，以及原生写入部分 |

原生 Kotlin / Java 运行在 Android 运行时，不能直接把 npm 中的 CommonJS / JavaScript 文件当作本地库调用；需额外引入 JS 引擎才可能执行。对普通日志 SDK 来说，建议优先采用原生实现，避免仅为复用这些逻辑引入额外运行时。这是工程取舍建议，不是说嵌入 JS 引擎技术上不可行。

React Native 和 WebView 已有 JS 环境，因而可尝试复用 pure；pure 没有 Node 内置依赖，但“没有 Node 依赖”不等同于“已经通过所有移动端引擎验证”。Electron adapter 使用 Node 文件系统和 Electron IPC，不能直接移到 Android。

## 原生实现可以保留什么

### 统一日志协议

原生 SDK 也输出相同 NDJSON 记录，既有解析器和查看器就能继续读取基础日志。`1.0.0-beta.1` 起新日志使用 schema 2。首版可以用长字段，确认一致后再使用短键和 hybrid。历史 schema 1 日志仍要能解析，包括其中的 span 和 task 字段。

```json
{"schemaVersion":2,"ts":1700000000000,"level":"I","module":"NET","scope":"api","event":"loadUsers","msg":"结束","traceId":"request-42","data":{"count":2}}
```

需要保持的含义：

- ts 使用 Unix 毫秒。
- 级别为 I / W / E，module 自由命名；event 与 scope 可选，不制造占位事件。
- 同一次操作用一个 traceId 关联。新日志不再写 spanId、parentSpanId、taskPhase、durationMs、owner、sanitized。
- 不要求不同语言使用同一 ID 生成算法，但需避免冲突。traceId 建议使用 32 位十六进制或宿主已有的请求 id。
- msg 和 data 保持 JSON 单行编码。Throwable、循环对象、长字符串等用明确且可测试的规则转换，不直接序列化整个原生运行时对象。

### 调用链

同一次操作用一个 traceId 关联。Kotlin 协程切换线程时不能简单照搬 Node AsyncLocalStorage 或仅靠 ThreadLocal；应先选择显式传递 traceId，或实现适合协程的上下文。

解析器可以复用。schema 2 按 traceId 关联；schema 1 历史日志仍带 span 和 task 字段。Android tombstone、ANR 和原生崩溃报告有不同生命周期和文件格式，现有 Electron dump 关联功能仍需单独适配。

适合共用的验证样例包括：v2 长短键 NDJSON、v1 历史行、多行消息、嵌套 data、带 traceId 的记录和重复日志合并。这些是后续实现时的验收输入，不必现在为未启动的平台新增框架或预留模块。

## 两条实际接入路线

### 原生 Kotlin / Java 应用

后续单独做一个 Android library，通过 Gradle / Maven 体系分发，而不是期待 Android 原生工程安装 npm 包。可以保留相近的 info / warn / error 和 traceId 用法，但类型、协程、文件写入和线程调度都用原生实现。

首版可以先完成“记录模型 + NDJSON + 基础日志 + 文件写入 + traceId”，用同样样例验证既有查看器能读。确认有需求后再补压缩、轮转、多进程和崩溃接线，不要求一次复刻 Electron 的所有 API。

Android 的 Logcat 可作为附加输出，但仅输出到 Logcat 不等于实现了文件留存、上传或任务恢复。应用后台和进程终止策略也不能照搬 Electron 的 will-quit；需要按 Android 实际生命周期设计定期写入与恢复策略。

### React Native / WebView 的 JS 业务

React Native 业务使用 `@xlogger/adapter-react-native`。调用示例和文件、压缩边界见该包 README，以及[使用指南](usage.md)的 React Native 一节。宿主继续提供现成的文件实现和后台时的 `flush()`，不需要为日志再写一个原生模块。

WebView 页面仍只评估 `@xlogger/core/pure`。页面里没有适配层的文件 hub：

```ts
import { createBrowserLogger, formatLine } from '@xlogger/core/pure'

declare const appendLine: (line: string) => void

const logger = createBrowserLogger(
  { module: 'MOBILE', scope: 'screen' },
  entry => appendLine(formatLine(entry)),
)
logger.info('页面打开', { name: 'home' })
```

`appendLine` 仍是页面宿主自己的桥，不是 SDK 已提供的 WebView API。JS 侧把 traceId 显式传给 info / warn / error。

原生 Kotlin 业务的日志不会自动被 JS logger 捕获。需要收集原生代码日志时，仍要有原生生产端，或将受控的原生事件转发给 JS；应根据稳定性、启动时机和 JS 引擎不可用时的行为选择。

## 当前工程应如何准备

现在保留 pure 与平台 adapter 的边界。React Native 落盘走 `@xlogger/adapter-react-native`。等 Android 原生技术栈确定后再做原生 SDK。无须为未来复用将当前日志核心重写为 C++，也无须预先创建空的 adapter-android 包。

平台能力依据：[Android WebView 与 JavaScript](https://developer.android.com/develop/ui/views/layout/webapps/webview)、[React Native 原生模块](https://reactnative.dev/docs/native-platform)、[Android Log API](https://developer.android.com/reference/android/util/Log)。本文关于 Loglens 复用范围的判断来自当前源码与这些运行环境的差异，移动端兼容性尚待实际验证。
