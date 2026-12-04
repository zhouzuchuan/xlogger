/**
 * Electron 三端接线。本文件不 import 'electron'，只依赖鸭子类型，
 * 因此不跟宿主的 Electron 版本绑定。
 *
 * 渲染进程在 contextIsolation 下没有 AsyncLocalStorage，也不再使用 @electron/remote。
 * 普通日志和任务都发给主进程 hub：常规缓冲模式由主进程任务表合并成一行，
 * 实时写入模式由 preload 降级成逐行即时落盘。
 */
import {
  CURRENT_SCHEMA_VERSION,
  CreateLoggerOptions,
  LogEntry,
  LogLevel,
  Logger,
  TaskEndError,
  createLogger,
} from '@xlogger/core'
import type { ElectronLoggerHub } from './hub'

export const LOGGER_IPC_CHANNELS = {
  log: 'logger:log',
  taskStart: 'logger:task:start',
  taskMark: 'logger:task:mark',
  taskEnd: 'logger:task:end',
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
  owner?: number
  ts?: number
}

export interface PreloadLoggerOptions {
  module: string
  scope?: string
  owner?: number
}

export interface PreloadTaskOptions {
  id?: string
  tag?: string
}

export interface PreloadTaskHandle {
  /** 业务任务 id（传给主进程做 owner+scope+id 查找），不是主进程内部 span id。 */
  readonly taskId: string
  mark(text: string, data?: Record<string, unknown>): void
  end(error?: TaskEndError): void
}

export interface PreloadLogger {
  info(msg: string, data?: Record<string, unknown>): void
  info(event: string, msg: string, data?: Record<string, unknown>): void
  warn(msg: string, data?: Record<string, unknown>): void
  warn(event: string, msg: string, data?: Record<string, unknown>): void
  error(msg: string, data?: Record<string, unknown>): void
  error(event: string, msg: string, data?: Record<string, unknown>): void
  log(...args: unknown[]): void
  errorArgs(...args: unknown[]): void
  task<T>(key: string, fn: (mark: (text: string, data?: Record<string, unknown>) => void) => Promise<T> | T, opts?: PreloadTaskOptions): Promise<T>
  startTask(key: string, opts?: PreloadTaskOptions): PreloadTaskHandle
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
  info(msg: string, data?: Record<string, unknown>): void
  info(event: string, msg: string, data?: Record<string, unknown>): void
  warn(msg: string, data?: Record<string, unknown>): void
  warn(event: string, msg: string, data?: Record<string, unknown>): void
  error(msg: string, data?: Record<string, unknown>): void
  error(event: string, msg: string, data?: Record<string, unknown>): void
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function normalizeLevel(level: unknown): LogLevel {
  if (level === 'W' || level === 'warn' || level === 'warning') return 'W'
  if (level === 'E' || level === 'error') return 'E'
  return 'I'
}

function isLogEntry(value: unknown): value is LogEntry {
  if (!isRecord(value)) return false
  const eventOk = value.event === undefined || typeof value.event === 'string'
  const scopeOk = value.scope === undefined || typeof value.scope === 'string'
  return (
    typeof value.schemaVersion === 'number' &&
    typeof value.module === 'string' &&
    eventOk &&
    scopeOk &&
    typeof value.msg === 'string' &&
    (value.level === 'I' || value.level === 'W' || value.level === 'E')
  )
}

/** 第 2 个参数是 string 时按 (event, msg, data?)，空 event 不写入；否则按 (msg, data?)。 */
function parseTextCall(
  first: string,
  second?: string | Record<string, unknown>,
  third?: Record<string, unknown>
): { event?: string; msg: string; data?: Record<string, unknown> } {
  if (typeof second === 'string') {
    return { event: first === '' ? undefined : first, msg: second, data: third }
  }
  return { msg: first, data: second }
}

function optionalText(value: unknown): string | undefined {
  return typeof value === 'string' && value ? value : undefined
}

function asData(value: unknown): Record<string, unknown> | undefined {
  return isRecord(value) ? value : undefined
}

function errorText(error: unknown): string {
  if (error instanceof Error) return error.message
  if (isRecord(error) && 'message' in error && error.message != null) return String(error.message)
  if (error == null) return ''
  return String(error)
}

function asTaskError(error: unknown): TaskEndError {
  if (error == null) return null
  if (error instanceof Error) return error
  if (isRecord(error)) return error as { message?: unknown; code?: unknown }
  return { message: String(error) }
}

function ownerOf(explicit: unknown, senderId: number): number {
  return typeof explicit === 'number' ? explicit : senderId
}

function buildEntry(input: {
  module: string
  level: LogLevel
  event?: string
  scope?: string
  msg: string
  data?: Record<string, unknown>
  owner?: number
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
  if (input.owner !== undefined) entry.owner = input.owner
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
 * 主进程一次挂上全部日志通道，返回解绑函数。
 * `logger:task:start` 和 `logger:control` 通过 event.returnValue 同步返回，preload 不必再依赖 remote。
 */
export function attachMainLoggerIpc(ipcMain: IpcMainLike, hub: ElectronLoggerHub): () => void {
  const onLog = (event: IpcMainEventLike, payload: unknown) => {
    if (isLogEntry(payload)) {
      const owner = payload.owner ?? event.sender.id
      const next = payload.owner === owner ? payload : { ...payload, owner }
      if (!next.event) delete next.event
      hub.ingestExternalEntry(next)
      return
    }
    if (!isRecord(payload) || typeof payload.module !== 'string' || typeof payload.msg !== 'string') return
    if (payload.event !== undefined && typeof payload.event !== 'string') return
    if (payload.scope !== undefined && typeof payload.scope !== 'string') return
    hub.ingestExternalEntry(
      buildEntry({
        module: payload.module,
        level: normalizeLevel(payload.level),
        event: optionalText(payload.event),
        scope: optionalText(payload.scope),
        msg: payload.msg,
        data: asData(payload.data),
        owner: ownerOf(payload.owner, event.sender.id),
        ts: typeof payload.ts === 'number' ? payload.ts : undefined,
      })
    )
  }

  const onTaskStart = (event: IpcMainEventLike, payload: unknown) => {
    if (!hub.getEnabled()) {
      event.returnValue = true
      return
    }
    if (!isRecord(payload) || typeof payload.module !== 'string' || typeof payload.key !== 'string' || typeof payload.id !== 'string') {
      event.returnValue = false
      return
    }
    if (hub.getRealtime()) {
      event.returnValue = false
      return
    }
    const owner = ownerOf(payload.owner, event.sender.id)
    const scope = typeof payload.scope === 'string' && payload.scope ? payload.scope : payload.module
    hub.getModuleLogger(payload.module, scope).startTask(payload.key, {
      id: payload.id,
      owner,
      scope,
      tag: typeof payload.tag === 'string' ? payload.tag : undefined,
      startedAt: typeof payload.startedAt === 'number' ? payload.startedAt : undefined,
    })
    event.returnValue = true
  }

  const onTaskMark = (event: IpcMainEventLike, payload: unknown) => {
    if (!isRecord(payload) || typeof payload.id !== 'string') return
    const owner = ownerOf(payload.owner, event.sender.id)
    const moduleName = typeof payload.module === 'string' && payload.module ? payload.module : 'RENDERER'
    const scope = typeof payload.scope === 'string' && payload.scope ? payload.scope : moduleName
    const text = typeof payload.text === 'string' ? payload.text : ''
    const marked = hub.taskManager.markManualTask(
      owner,
      scope,
      payload.id,
      text,
      asData(payload.data),
      typeof payload.at === 'number' ? payload.at : undefined
    )
    if (marked || !hub.getEnabled()) return
    hub.ingestExternalEntry(
      buildEntry({
        module: moduleName,
        level: 'I',
        scope,
        msg: text,
        data: { ...asData(payload.data), id: payload.id },
        owner,
        ts: typeof payload.at === 'number' ? payload.at : undefined,
      })
    )
  }

  const onTaskEnd = (event: IpcMainEventLike, payload: unknown) => {
    if (!isRecord(payload)) return
    const owner = ownerOf(payload.owner, event.sender.id)
    const moduleName = typeof payload.module === 'string' && payload.module ? payload.module : 'RENDERER'
    const scope = typeof payload.scope === 'string' && payload.scope ? payload.scope : moduleName
    const key = typeof payload.key === 'string' && payload.key ? payload.key : 'task'
    if (typeof payload.id === 'string') {
      const ended = hub.taskManager.endManualTask(
        owner,
        scope,
        payload.id,
        asTaskError(payload.error),
        typeof payload.at === 'number' ? payload.at : undefined
      )
      if (ended || !hub.getEnabled()) return
    }
    if (!hub.getEnabled()) return
    const failed = payload.error != null
    hub.ingestExternalEntry(
      buildEntry({
        module: moduleName,
        level: failed ? 'E' : 'I',
        scope,
        msg: failed ? `结束失败 ${errorText(payload.error)}` : '结束',
        data: { id: payload.id, key },
        owner,
        ts: typeof payload.at === 'number' ? payload.at : undefined,
      })
    )
  }

  const onLegacy = (event: IpcMainEventLike, entry: LogEntry) => {
    if (!isLogEntry(entry)) return
    const owner = entry.owner ?? event.sender.id
    hub.ingestExternalEntry(entry.owner === owner ? entry : { ...entry, owner })
  }

  const onControl = (event: IpcMainEventLike, request: unknown) => {
    event.returnValue = applyControl(hub, request)
  }

  const onControlHandle = (_event: IpcMainEventLike, request: unknown) => applyControl(hub, request)

  ipcMain.on(LOGGER_IPC_CHANNELS.log, onLog)
  ipcMain.on(LOGGER_IPC_CHANNELS.taskStart, onTaskStart)
  ipcMain.on(LOGGER_IPC_CHANNELS.taskMark, onTaskMark)
  ipcMain.on(LOGGER_IPC_CHANNELS.taskEnd, onTaskEnd)
  ipcMain.on(LOGGER_IPC_CHANNELS.control, onControl)
  ipcMain.on(LOGGER_IPC_CHANNELS.legacyEmit, onLegacy)
  ipcMain.handle?.(LOGGER_IPC_CHANNELS.control, onControlHandle)

  return () => {
    ipcMain.removeListener?.(LOGGER_IPC_CHANNELS.log, onLog)
    ipcMain.removeListener?.(LOGGER_IPC_CHANNELS.taskStart, onTaskStart)
    ipcMain.removeListener?.(LOGGER_IPC_CHANNELS.taskMark, onTaskMark)
    ipcMain.removeListener?.(LOGGER_IPC_CHANNELS.taskEnd, onTaskEnd)
    ipcMain.removeListener?.(LOGGER_IPC_CHANNELS.control, onControl)
    ipcMain.removeListener?.(LOGGER_IPC_CHANNELS.legacyEmit, onLegacy)
    ipcMain.removeHandler?.(LOGGER_IPC_CHANNELS.control)
  }
}

let preloadSeq = 0

function nextPreloadId(): string {
  preloadSeq += 1
  return `r${Date.now().toString(36)}${preloadSeq.toString(36)}${Math.random().toString(36).slice(2, 8)}`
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
  const scope = options.scope || options.module

  function emit(level: LogLevel, event: string | undefined, msg: string, data?: Record<string, unknown>) {
    const payload: RendererLogMessage = {
      module: options.module,
      level,
      msg,
      ts: Date.now(),
    }
    if (event) payload.event = event
    if (options.scope) payload.scope = options.scope
    if (data !== undefined) payload.data = data
    if (options.owner !== undefined) payload.owner = options.owner
    ipcRenderer.send(LOGGER_IPC_CHANNELS.log, payload)
  }

  function write(level: LogLevel, first: string, second?: string | Record<string, unknown>, third?: Record<string, unknown>) {
    const parsed = parseTextCall(first, second, third)
    emit(level, parsed.event, parsed.msg, parsed.data)
  }

  function info(msg: string, data?: Record<string, unknown>): void
  function info(event: string, msg: string, data?: Record<string, unknown>): void
  function info(first: string, second?: string | Record<string, unknown>, third?: Record<string, unknown>) {
    write('I', first, second, third)
  }
  function warn(msg: string, data?: Record<string, unknown>): void
  function warn(event: string, msg: string, data?: Record<string, unknown>): void
  function warn(first: string, second?: string | Record<string, unknown>, third?: Record<string, unknown>) {
    write('W', first, second, third)
  }
  function error(msg: string, data?: Record<string, unknown>): void
  function error(event: string, msg: string, data?: Record<string, unknown>): void
  function error(first: string, second?: string | Record<string, unknown>, third?: Record<string, unknown>) {
    write('E', first, second, third)
  }

  function startTask(key: string, opts?: PreloadTaskOptions): PreloadTaskHandle {
    const id = opts?.id || nextPreloadId()
    let tracked = false
    if (typeof ipcRenderer.sendSync === 'function') {
      tracked =
        ipcRenderer.sendSync(LOGGER_IPC_CHANNELS.taskStart, {
          module: options.module,
          scope,
          id,
          key,
          owner: options.owner,
          tag: opts?.tag,
          startedAt: Date.now(),
        }) === true
    }
    if (!tracked) {
      info(key, '开始', { id })
      return {
        taskId: id,
        mark(text, data) {
          info(key, text, { id, ...data })
        },
        end(taskError) {
          if (taskError) error(key, errorText(taskError), { id })
          else info(key, '结束', { id })
        },
      }
    }
    return {
      taskId: id,
      mark(text, data) {
        ipcRenderer.send(LOGGER_IPC_CHANNELS.taskMark, {
          module: options.module,
          scope,
          id,
          key,
          owner: options.owner,
          text,
          data,
          at: Date.now(),
        })
      },
      end(taskError) {
        ipcRenderer.send(LOGGER_IPC_CHANNELS.taskEnd, {
          module: options.module,
          scope,
          id,
          key,
          owner: options.owner,
          error: taskError == null ? null : asTaskError(taskError),
          at: Date.now(),
        })
      },
    }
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
    async task(key, fn, opts) {
      const handle = startTask(key, opts)
      try {
        const result = await fn((text, data) => handle.mark(text, data))
        handle.end(null)
        return result
      } catch (err) {
        handle.end(asTaskError(err))
        throw err
      }
    },
    startTask,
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
 * 新代码请用 createPreloadLogger，这样 contextIsolation 渲染进程不需要 AsyncLocalStorage。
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
  ipcMain.on(LOG_IPC_CHANNEL, (event, entry) => {
    if (entry && entry.owner === undefined) entry.owner = event.sender.id
    ingestEntry(entry)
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
  ts: number
}

export function createWorkerLogger(sendFn: (message: unknown) => void, options: { module: string; scope?: string }): WorkerLogger {
  function emit(level: LogLevel, event: string | undefined, msg: string, data?: Record<string, unknown>) {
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
    try {
      sendFn(message)
    } catch {
      // 没有父进程或通道已断时静默丢弃，不能把子进程打崩。
    }
  }
  function write(level: LogLevel, first: string, second?: string | Record<string, unknown>, third?: Record<string, unknown>) {
    const parsed = parseTextCall(first, second, third)
    emit(level, parsed.event, parsed.msg, parsed.data)
  }
  function info(msg: string, data?: Record<string, unknown>): void
  function info(event: string, msg: string, data?: Record<string, unknown>): void
  function info(first: string, second?: string | Record<string, unknown>, third?: Record<string, unknown>) {
    write('I', first, second, third)
  }
  function warn(msg: string, data?: Record<string, unknown>): void
  function warn(event: string, msg: string, data?: Record<string, unknown>): void
  function warn(first: string, second?: string | Record<string, unknown>, third?: Record<string, unknown>) {
    write('W', first, second, third)
  }
  function error(msg: string, data?: Record<string, unknown>): void
  function error(event: string, msg: string, data?: Record<string, unknown>): void
  function error(first: string, second?: string | Record<string, unknown>, third?: Record<string, unknown>) {
    write('E', first, second, third)
  }
  return { info, warn, error }
}

/** 父进程接收 child_process.fork / utilityProcess 转发来的日志，写入同一个 hub。 */
export function attachWorkerLogger(worker: WorkerProcessLike, hub: ElectronLoggerHub): () => void {
  const listener = (message: unknown) => {
    if (!isRecord(message) || message.__loggerIpc !== LOGGER_WORKER_KIND) return
    const moduleName = typeof message.module === 'string' && message.module ? message.module : 'WORKER'
    const event = optionalText(message.event)
    const scope = optionalText(message.scope)
    const msg = typeof message.msg === 'string' ? message.msg : ''
    const data = asData(message.data)
    const logger = hub.getModuleLogger(moduleName, scope)
    const level = normalizeLevel(message.level)
    if (event) {
      if (level === 'E') logger.error(event, msg, data)
      else if (level === 'W') logger.warn(event, msg, data)
      else logger.info(event, msg, data)
    } else if (level === 'E') logger.error(msg, data)
    else if (level === 'W') logger.warn(msg, data)
    else logger.info(msg, data)
  }
  worker.on('message', listener)
  return () => {
    if (typeof worker.off === 'function') worker.off('message', listener)
    else worker.removeListener?.('message', listener)
  }
}
