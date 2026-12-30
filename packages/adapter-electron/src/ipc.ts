/**
 * Electron 三端接线。本文件不 import 'electron'，只依赖鸭子类型，
 * 因此不跟宿主的 Electron 版本绑定。
 *
 * 渲染进程在 contextIsolation 下没有 AsyncLocalStorage。
 * 普通日志发给主进程 hub，traceId 由调用方显式带上，主进程写入 LogEntry。
 */
import {
  CURRENT_SCHEMA_VERSION,
  CreateLoggerOptions,
  LogEntry,
  LogLevel,
  Logger,
  createLogger,
  createTraceId,
} from '@xlogger/core'
import type { ElectronLoggerHub } from './hub'

export const LOGGER_IPC_CHANNELS = {
  log: 'logger:log',
  control: 'logger:control',
  /** 旧通道：渲染进程直接转发已经组装好的 LogEntry。 */
  legacyEmit: 'logger:emit',
} as const

/** @deprecated 使用 LOGGER_IPC_CHANNELS.legacyEmit。保留给已有调用方。 */
export const LOG_IPC_CHANNEL = LOGGER_IPC_CHANNELS.legacyEmit

export const LOGGER_WORKER_KIND = 'worker-log'

export interface IpcMainEventLike {
  sender: { id: number }
  returnValue?: unknown
}

export interface IpcMainLike {
  on(channel: string, listener: (event: IpcMainEventLike, ...args: any[]) => void): void
  removeListener?(channel: string, listener: (event: IpcMainEventLike, ...args: any[]) => void): void
  handle?(channel: string, listener: (event: IpcMainEventLike, ...args: any[]) => any): void
  removeHandler?(channel: string): void
}

export interface IpcRendererLike {
  send(channel: string, ...args: unknown[]): void
  sendSync?(channel: string, ...args: unknown[]): unknown
  invoke?(channel: string, ...args: unknown[]): Promise<unknown>
}

export interface WorkerProcessLike {
  on(event: 'message', listener: (message: unknown) => void): void
  off?(event: 'message', listener: (message: unknown) => void): void
  removeListener?(event: 'message', listener: (message: unknown) => void): void
}

export interface RendererLogMessage {
  module: string
  level?: LogLevel | 'info' | 'warn' | 'warning' | 'error'
  /** 结构化事件名。自由文本不填。 */
  event?: string
  /** 子来源，如 window。自由文本只带 scope，不补假事件名。 */
  scope?: string
  msg: string
  data?: Record<string, unknown>
  traceId?: string
  ts?: number
}

export interface PreloadLoggerOptions {
  module: string
  scope?: string
}

export interface PreloadLogger {
  info(msg: string, data?: Record<string, unknown>, traceId?: string): void
  info(event: string, msg: string, data?: Record<string, unknown>, traceId?: string): void
  warn(msg: string, data?: Record<string, unknown>, traceId?: string): void
  warn(event: string, msg: string, data?: Record<string, unknown>, traceId?: string): void
  error(msg: string, data?: Record<string, unknown>, traceId?: string): void
  error(event: string, msg: string, data?: Record<string, unknown>, traceId?: string): void
  log(...args: unknown[]): void
  errorArgs(...args: unknown[]): void
  /** 生成 traceId 并传给 fn。fn 内写日志时要把该 id 传给 info/warn/error。 */
  withTrace<T>(fn: (traceId: string) => T): T
  /** 用指定 traceId 调用 fn。适用于页面已有的请求 id 或 dumpId。 */
  withTraceId<T>(traceId: string, fn: (traceId: string) => T): T
  flush(sync?: boolean): void
}

export interface PreloadLogControls {
  getEnabled(): boolean
  setEnabled(value?: boolean): boolean
  getRealtime(): boolean
  setRealtime(value?: boolean): boolean
  flush(sync?: boolean): void
}

export interface WorkerLogger {
  info(msg: string, data?: Record<string, unknown>, traceId?: string): void
  info(event: string, msg: string, data?: Record<string, unknown>, traceId?: string): void
  warn(msg: string, data?: Record<string, unknown>, traceId?: string): void
  warn(event: string, msg: string, data?: Record<string, unknown>, traceId?: string): void
  error(msg: string, data?: Record<string, unknown>, traceId?: string): void
  error(event: string, msg: string, data?: Record<string, unknown>, traceId?: string): void
  withTrace<T>(fn: (traceId: string) => T): T
  withTraceId<T>(traceId: string, fn: (traceId: string) => T): T
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function normalizeLevel(level: unknown): LogLevel {
  if (level === 'W' || level === 'warn' || level === 'warning') return 'W'
  if (level === 'E' || level === 'error') return 'E'
  return 'I'
}

function isStrictLevel(level: unknown): level is LogLevel {
  return level === 'I' || level === 'W' || level === 'E'
}

/** 把外部记录收成 v2 LogEntry。丢弃 span / task / owner 等已移除字段。 */
function toV2Entry(value: unknown): LogEntry | null {
  if (!isRecord(value)) return null
  if (!isStrictLevel(value.level) || typeof value.module !== 'string' || typeof value.msg !== 'string') return null
  if (value.event !== undefined && typeof value.event !== 'string') return null
  if (value.scope !== undefined && typeof value.scope !== 'string') return null
  if (value.traceId !== undefined && typeof value.traceId !== 'string') return null
  const entry: LogEntry = {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    ts: typeof value.ts === 'number' ? value.ts : Date.now(),
    level: value.level,
    module: value.module,
    msg: value.msg,
  }
  if (typeof value.event === 'string' && value.event) entry.event = value.event
  if (typeof value.scope === 'string' && value.scope) entry.scope = value.scope
  if (typeof value.traceId === 'string' && value.traceId) entry.traceId = value.traceId
  if (isRecord(value.data)) entry.data = value.data
  return entry
}

function isLogEntry(value: unknown): value is LogEntry {
  return isRecord(value) && value.schemaVersion === CURRENT_SCHEMA_VERSION && toV2Entry(value) !== null
}

/**
 * 第 2 个参数是 string 时按 (event, msg, data?, traceId?)，空 event 不写入；
 * 否则按 (msg, data?, traceId?)。没有 data 时 traceId 前要传 undefined。
 */
function parseTracedCall(
  first: string,
  second?: string | Record<string, unknown>,
  third?: Record<string, unknown> | string,
  fourth?: string
): { event?: string; msg: string; data?: Record<string, unknown>; traceId?: string } {
  if (typeof second === 'string') {
    return {
      event: first === '' ? undefined : first,
      msg: second,
      data: isRecord(third) ? third : undefined,
      traceId: typeof third === 'string' ? third : typeof fourth === 'string' ? fourth : undefined,
    }
  }
  return {
    msg: first,
    data: isRecord(second) ? second : undefined,
    traceId: typeof third === 'string' ? third : undefined,
  }
}

function optionalText(value: unknown): string | undefined {
  return typeof value === 'string' && value ? value : undefined
}

function asData(value: unknown): Record<string, unknown> | undefined {
  return isRecord(value) ? value : undefined
}

function buildEntry(input: {
  module: string
  level: LogLevel
  event?: string
  scope?: string
  msg: string
  data?: Record<string, unknown>
  traceId?: string
  ts?: number
}): LogEntry {
  const entry: LogEntry = {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    ts: typeof input.ts === 'number' ? input.ts : Date.now(),
    level: input.level,
    module: input.module,
    msg: input.msg,
  }
  if (input.event) entry.event = input.event
  if (input.scope) entry.scope = input.scope
  if (input.traceId) entry.traceId = input.traceId
  if (input.data !== undefined) entry.data = input.data
  return entry
}

function applyControl(hub: ElectronLoggerHub, request: unknown): unknown {
  if (!isRecord(request)) return undefined
  const value = typeof request.value === 'boolean' ? request.value : undefined
  switch (request.action) {
    case 'getEnabled':
      return hub.getEnabled()
    case 'setEnabled':
      return hub.setEnabled(value)
    case 'getRealtime':
      return hub.getRealtime()
    case 'setRealtime':
      return hub.setRealtime(value)
    case 'flushSync':
      hub.flushSync()
      return true
    case 'flush':
      void hub.flush()
      return true
    default:
      return undefined
  }
}

/**
 * 主进程挂上日志通道，返回解绑函数。
 * `logger:control` 通过 event.returnValue 同步返回，preload 不必再依赖 remote。
 */
export function attachMainLoggerIpc(ipcMain: IpcMainLike, hub: ElectronLoggerHub): () => void {
  const onLog = (_event: IpcMainEventLike, payload: unknown) => {
    if (isRecord(payload) && payload.schemaVersion === CURRENT_SCHEMA_VERSION) {
      const entry = toV2Entry(payload)
      if (entry) hub.ingestExternalEntry(entry)
      return
    }
    if (!isRecord(payload) || typeof payload.module !== 'string' || typeof payload.msg !== 'string') return
    if (payload.event !== undefined && typeof payload.event !== 'string') return
    if (payload.scope !== undefined && typeof payload.scope !== 'string') return
    if (payload.traceId !== undefined && typeof payload.traceId !== 'string') return
    hub.ingestExternalEntry(
      buildEntry({
        module: payload.module,
        level: normalizeLevel(payload.level),
        event: optionalText(payload.event),
        scope: optionalText(payload.scope),
        msg: payload.msg,
        data: asData(payload.data),
        traceId: optionalText(payload.traceId),
        ts: typeof payload.ts === 'number' ? payload.ts : undefined,
      })
    )
  }

  const onLegacy = (_event: IpcMainEventLike, entry: unknown) => {
    if (!isLogEntry(entry)) return
    const next = toV2Entry(entry)
    if (next) hub.ingestExternalEntry(next)
  }

  const onControl = (event: IpcMainEventLike, request: unknown) => {
    event.returnValue = applyControl(hub, request)
  }

  const onControlHandle = (_event: IpcMainEventLike, request: unknown) => applyControl(hub, request)

  ipcMain.on(LOGGER_IPC_CHANNELS.log, onLog)
  ipcMain.on(LOGGER_IPC_CHANNELS.control, onControl)
  ipcMain.on(LOGGER_IPC_CHANNELS.legacyEmit, onLegacy)
  ipcMain.handle?.(LOGGER_IPC_CHANNELS.control, onControlHandle)

  return () => {
    ipcMain.removeListener?.(LOGGER_IPC_CHANNELS.log, onLog)
    ipcMain.removeListener?.(LOGGER_IPC_CHANNELS.control, onControl)
    ipcMain.removeListener?.(LOGGER_IPC_CHANNELS.legacyEmit, onLegacy)
    ipcMain.removeHandler?.(LOGGER_IPC_CHANNELS.control)
  }
}

function joinArgs(args: unknown[]): string {
  return args
    .map((arg) => {
      if (typeof arg === 'string') return arg
      if (arg instanceof Error) return arg.stack || arg.message
      try {
        return JSON.stringify(arg)
      } catch {
        return String(arg)
      }
    })
    .join(' ')
}

function callControl(ipcRenderer: IpcRendererLike, action: string, value?: boolean): unknown {
  if (typeof ipcRenderer.sendSync !== 'function') {
    throw new Error('ipcRenderer.sendSync is required for logger controls')
  }
  return ipcRenderer.sendSync(LOGGER_IPC_CHANNELS.control, value === undefined ? { action } : { action, value })
}

export function createPreloadLogControls(ipcRenderer: IpcRendererLike): PreloadLogControls {
  return {
    getEnabled() {
      return callControl(ipcRenderer, 'getEnabled') === true
    },
    setEnabled(value) {
      return callControl(ipcRenderer, 'setEnabled', value) === true
    },
    getRealtime() {
      return callControl(ipcRenderer, 'getRealtime') === true
    },
    setRealtime(value) {
      return callControl(ipcRenderer, 'setRealtime', value) === true
    },
    flush(sync) {
      if (sync) callControl(ipcRenderer, 'flushSync')
      else ipcRenderer.send(LOGGER_IPC_CHANNELS.control, { action: 'flush' })
    },
  }
}

export function createPreloadLogger(ipcRenderer: IpcRendererLike, options: PreloadLoggerOptions): PreloadLogger {
  function emit(level: LogLevel, event: string | undefined, msg: string, data?: Record<string, unknown>, traceId?: string) {
    const payload: RendererLogMessage = {
      module: options.module,
      level,
      msg,
      ts: Date.now(),
    }
    if (event) payload.event = event
    if (options.scope) payload.scope = options.scope
    if (data !== undefined) payload.data = data
    if (traceId) payload.traceId = traceId
    ipcRenderer.send(LOGGER_IPC_CHANNELS.log, payload)
  }

  function write(
    level: LogLevel,
    first: string,
    second?: string | Record<string, unknown>,
    third?: Record<string, unknown> | string,
    fourth?: string
  ) {
    const parsed = parseTracedCall(first, second, third, fourth)
    emit(level, parsed.event, parsed.msg, parsed.data, parsed.traceId)
  }

  function info(msg: string, data?: Record<string, unknown>, traceId?: string): void
  function info(event: string, msg: string, data?: Record<string, unknown>, traceId?: string): void
  function info(first: string, second?: string | Record<string, unknown>, third?: Record<string, unknown> | string, fourth?: string) {
    write('I', first, second, third, fourth)
  }
  function warn(msg: string, data?: Record<string, unknown>, traceId?: string): void
  function warn(event: string, msg: string, data?: Record<string, unknown>, traceId?: string): void
  function warn(first: string, second?: string | Record<string, unknown>, third?: Record<string, unknown> | string, fourth?: string) {
    write('W', first, second, third, fourth)
  }
  function error(msg: string, data?: Record<string, unknown>, traceId?: string): void
  function error(event: string, msg: string, data?: Record<string, unknown>, traceId?: string): void
  function error(first: string, second?: string | Record<string, unknown>, third?: Record<string, unknown> | string, fourth?: string) {
    write('E', first, second, third, fourth)
  }

  return {
    info,
    warn,
    error,
    log(...args) {
      emit('I', undefined, joinArgs(args))
    },
    errorArgs(...args) {
      emit('E', undefined, joinArgs(args))
    },
    withTrace(fn) {
      return fn(createTraceId())
    },
    withTraceId(traceId, fn) {
      return fn(traceId)
    },
    flush(sync) {
      if (sync) {
        if (typeof ipcRenderer.sendSync === 'function') callControl(ipcRenderer, 'flushSync')
        else ipcRenderer.send(LOGGER_IPC_CHANNELS.control, { action: 'flush' })
        return
      }
      ipcRenderer.send(LOGGER_IPC_CHANNELS.control, { action: 'flush' })
    },
  }
}

/**
 * 旧渲染进程 API：在渲染进程里用 core logger 组装 LogEntry，再经 legacy 通道发给主进程。
 * 新代码请用 createPreloadLogger。traceId 仍由 Node AsyncLocalStorage 或 withTraceId 带上。
 */
export function createRendererLogger(options: CreateLoggerOptions, ipcRenderer: IpcRendererLike): Logger {
  return createLogger(options, (entry) => {
    ipcRenderer.send(LOG_IPC_CHANNEL, entry)
  })
}

/** 旧主进程 API。新代码请用 attachMainLoggerIpc / hub.attachIpc，它已经包含这条通道。 */
export function registerMainLogIpcReceiver(
  ipcMain: { on(channel: string, listener: (event: { sender: { id: number } }, entry: LogEntry) => void): void },
  ingestEntry: (entry: LogEntry) => void
): void {
  ipcMain.on(LOG_IPC_CHANNEL, (_event, entry) => {
    const next = toV2Entry(entry)
    if (next) ingestEntry(next)
  })
}

export interface WorkerLogMessage {
  __loggerIpc: typeof LOGGER_WORKER_KIND
  module: string
  scope?: string
  level: LogLevel
  event?: string
  msg: string
  data?: Record<string, unknown>
  traceId?: string
  ts: number
}

export function createWorkerLogger(sendFn: (message: unknown) => void, options: { module: string; scope?: string }): WorkerLogger {
  function emit(level: LogLevel, event: string | undefined, msg: string, data?: Record<string, unknown>, traceId?: string) {
    const message: WorkerLogMessage = {
      __loggerIpc: LOGGER_WORKER_KIND,
      module: options.module,
      level,
      msg,
      ts: Date.now(),
    }
    if (event) message.event = event
    if (options.scope) message.scope = options.scope
    if (data !== undefined) message.data = data
    if (traceId) message.traceId = traceId
    try {
      sendFn(message)
    } catch {
      // 没有父进程或通道已断时静默丢弃，不能把子进程打崩。
    }
  }
  function write(
    level: LogLevel,
    first: string,
    second?: string | Record<string, unknown>,
    third?: Record<string, unknown> | string,
    fourth?: string
  ) {
    const parsed = parseTracedCall(first, second, third, fourth)
    emit(level, parsed.event, parsed.msg, parsed.data, parsed.traceId)
  }
  function info(msg: string, data?: Record<string, unknown>, traceId?: string): void
  function info(event: string, msg: string, data?: Record<string, unknown>, traceId?: string): void
  function info(first: string, second?: string | Record<string, unknown>, third?: Record<string, unknown> | string, fourth?: string) {
    write('I', first, second, third, fourth)
  }
  function warn(msg: string, data?: Record<string, unknown>, traceId?: string): void
  function warn(event: string, msg: string, data?: Record<string, unknown>, traceId?: string): void
  function warn(first: string, second?: string | Record<string, unknown>, third?: Record<string, unknown> | string, fourth?: string) {
    write('W', first, second, third, fourth)
  }
  function error(msg: string, data?: Record<string, unknown>, traceId?: string): void
  function error(event: string, msg: string, data?: Record<string, unknown>, traceId?: string): void
  function error(first: string, second?: string | Record<string, unknown>, third?: Record<string, unknown> | string, fourth?: string) {
    write('E', first, second, third, fourth)
  }
  return {
    info,
    warn,
    error,
    withTrace(fn) {
      return fn(createTraceId())
    },
    withTraceId(traceId, fn) {
      return fn(traceId)
    },
  }
}

function writeOnLogger(
  logger: Logger,
  level: LogLevel,
  event: string | undefined,
  msg: string,
  data?: Record<string, unknown>
) {
  if (event) {
    if (level === 'E') logger.error(event, msg, data)
    else if (level === 'W') logger.warn(event, msg, data)
    else logger.info(event, msg, data)
    return
  }
  if (level === 'E') logger.error(msg, data)
  else if (level === 'W') logger.warn(msg, data)
  else logger.info(msg, data)
}

/** 父进程接收 child_process.fork / utilityProcess 转发来的日志，写入同一个 hub。traceId 原样保留。 */
export function attachWorkerLogger(worker: WorkerProcessLike, hub: ElectronLoggerHub): () => void {
  const listener = (message: unknown) => {
    if (!isRecord(message) || message.__loggerIpc !== LOGGER_WORKER_KIND) return
    const moduleName = typeof message.module === 'string' && message.module ? message.module : 'WORKER'
    const event = optionalText(message.event)
    const scope = optionalText(message.scope)
    const msg = typeof message.msg === 'string' ? message.msg : ''
    const data = asData(message.data)
    const traceId = optionalText(message.traceId)
    const logger = hub.getModuleLogger(moduleName, scope)
    const level = normalizeLevel(message.level)
    if (traceId) logger.withTraceId(traceId, () => writeOnLogger(logger, level, event, msg, data))
    else writeOnLogger(logger, level, event, msg, data)
  }
  worker.on('message', listener)
  return () => {
    if (typeof worker.off === 'function') worker.off('message', listener)
    else worker.removeListener?.('message', listener)
  }
}
