/**
 * 可实例化的任务表。自动闭包任务和手动句柄任务共用一份表、看门狗和重入检测。
 * 模块级函数委托给默认实例，保持原有导入路径可用。
 */
import { generateId } from './idGen'
import type { ManualTaskHandle, ManualTaskStartOptions, MarkFn, TaskEndError, TaskPhase } from './types'

export interface TaskTraceContext {
  traceId: string
  spanId: string
  parentSpanId?: string
}

export interface TaskEmitMeta {
  trace?: TaskTraceContext
  owner?: number
}

export interface TaskEmit {
  (
    level: 'I' | 'W' | 'E',
    event: string,
    msg: string,
    data?: Record<string, unknown>,
    durationMs?: number,
    taskPhase?: TaskPhase,
    meta?: TaskEmitMeta
  ): void
}

export interface FlushTasksOptions {
  /** 只补记该 owner 的任务；不传则补记全部。 */
  owner?: number
  /** 默认 info。error 时补记级别为 E。 */
  level?: 'info' | 'error'
}

export interface ActiveTaskInfo {
  key: string
  ctx: TaskTraceContext
  owner?: number
  startedAt: number
  /** 幂等。重复调用应直接返回。 */
  forceFinish: (statusText: string, isError?: boolean) => void
  /** 通常是 `${owner}|${scope}|${id}`。不传则不参与重入检测。 */
  reentryKey?: string
}

export interface TaskManagerOptions {
  /** 未结束任务上限，超出时补记最早的一条。默认 2000。 */
  maxTasks?: number
  /** 看门狗，超时写一条 stillRunning。默认 10000ms。 */
  watchMs?: number
  /** 单个任务内存中的 mark 上限，超出先切一段 progress。默认 50。 */
  maxMarks?: number
}

export interface StartManualTaskOptions extends ManualTaskStartOptions {
  emit: TaskEmit
}

export interface TaskManager {
  registerActiveTask(taskId: string, info: ActiveTaskInfo): void
  unregisterActiveTask(taskId: string): void
  flushActiveTasks(reason: string, options?: FlushTasksOptions): number
  getActiveTaskCount(): number
  startManualTask(key: string, options: StartManualTaskOptions): ManualTaskHandle
  /** 按 owner + scope + id 查找。找不到返回 false。 */
  markManualTask(owner: number | undefined, scope: string, id: string, text: string, data?: Record<string, unknown>, at?: number): boolean
  endManualTask(owner: number | undefined, scope: string, id: string, error?: TaskEndError, at?: number): boolean
}

export const TASK_MAX_COUNT = 2000
const DEFAULT_WATCH_MS = 10_000
const DEFAULT_MAX_MARKS = 50

interface MarkRecord {
  text: string
  offsetMs: number
  data?: Record<string, unknown>
}

interface TaskInternal {
  marks: MarkRecord[]
  settled: boolean
  flushed: boolean
  resultEmitted: boolean
  watchdog?: ReturnType<typeof setTimeout>
  emit: TaskEmit
  businessId?: string
  tag?: string
  scope?: string
  mode: 'auto' | 'manual'
}

interface TaskRecord {
  taskId: string
  key: string
  ctx: TaskTraceContext
  owner?: number
  startedAt: number
  forceFinish: (statusText: string, isError?: boolean) => void
  reentryKey?: string
  internal?: TaskInternal
}

interface TrackInput {
  taskId: string
  key: string
  ctx: TaskTraceContext
  owner?: number
  startedAt?: number
  businessId?: string
  scope?: string
  tag?: string
  emit: TaskEmit
  mode: 'auto' | 'manual'
}

interface TaskInternals {
  track(input: TrackInput): TaskRecord
  mark(record: TaskRecord, text: string, data?: Record<string, unknown>, at?: number): void
  complete(record: TaskRecord, failure: string | undefined, at?: number): void
}

const managerInternals = new WeakMap<TaskManager, TaskInternals>()

function positive(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback
}

function reentryKeyOf(owner: number | undefined, scope: string | undefined, id: string | undefined): string | undefined {
  if (id === undefined) return undefined
  return `${owner ?? ''}|${scope ?? ''}|${id}`
}

/** 失败文案。调用方只在确定失败时使用；空串也表示失败。 */
function taskFailureText(error: unknown): string {
  if (error instanceof Error) return error.message
  if (error && typeof error === 'object' && ('code' in error || 'message' in error)) {
    const record = error as { code?: unknown; message?: unknown }
    const hasCode = record.code !== undefined && record.code !== null && record.code !== ''
    const message = record.message == null ? '' : String(record.message)
    return hasCode ? `code=${String(record.code)} ${message}`.trim() : message
  }
  if (error == null) return 'unknown'
  return String(error)
}

function taskPrefix(record: TaskRecord): string {
  const internal = record.internal
  const tag = internal?.tag ? `${internal.tag} ` : ''
  const id = internal?.businessId !== undefined ? `[id=${internal.businessId}] ` : ''
  return `${tag}${id}`
}

function taskMeta(record: TaskRecord): TaskEmitMeta {
  return { trace: record.ctx, owner: record.owner }
}

function buildTaskData(record: TaskRecord, includeMarks: boolean): Record<string, unknown> {
  const internal = record.internal
  const data: Record<string, unknown> = {}
  if (includeMarks && internal) {
    data.marks = internal.marks.map((mark) => {
      const item: Record<string, unknown> = { text: mark.text, offsetMs: mark.offsetMs }
      if (mark.data !== undefined) item.data = mark.data
      return item
    })
  }
  if (internal?.businessId !== undefined) data.id = internal.businessId
  if (internal?.mode === 'manual') {
    data.startedAt = record.startedAt
    if (internal.tag) data.tag = internal.tag
    if (internal.scope) data.scope = internal.scope
  }
  return data
}

export function createTaskManager(options: TaskManagerOptions = {}): TaskManager {
  const maxTasks = positive(options.maxTasks, TASK_MAX_COUNT)
  const watchMs = positive(options.watchMs, DEFAULT_WATCH_MS)
  const maxMarks = positive(options.maxMarks, DEFAULT_MAX_MARKS)
  const tasks = new Map<string, TaskRecord>()
  const reentryIndex = new Map<string, string>()

  function clearWatch(record: TaskRecord) {
    if (record.internal?.watchdog) {
      clearTimeout(record.internal.watchdog)
      record.internal.watchdog = undefined
    }
  }

  function remove(taskId: string) {
    const record = tasks.get(taskId)
    if (record?.reentryKey && reentryIndex.get(record.reentryKey) === taskId) {
      reentryIndex.delete(record.reentryKey)
    }
    tasks.delete(taskId)
  }

  function finishIncomplete(record: TaskRecord, statusText: string, isError = false) {
    const internal = record.internal
    if (!internal || internal.settled) return
    internal.settled = true
    internal.flushed = true
    clearWatch(record)
    internal.emit(
      isError ? 'E' : 'I',
      record.key,
      `${taskPrefix(record)}${statusText}`,
      buildTaskData(record, true),
      Date.now() - record.startedAt,
      'incomplete',
      taskMeta(record)
    )
  }

  function scheduleWatchdog(record: TaskRecord) {
    const internal = record.internal
    if (!internal) return
    const timer = setTimeout(() => {
      if (internal.settled) return
      internal.emit(
        'I',
        record.key,
        `${taskPrefix(record)}仍在执行`,
        buildTaskData(record, true),
        Date.now() - record.startedAt,
        'stillRunning',
        taskMeta(record)
      )
    }, watchMs)
    const unref = (timer as { unref?: () => void }).unref
    if (typeof unref === 'function') unref.call(timer)
    internal.watchdog = timer
  }

  function register(record: TaskRecord) {
    if (record.reentryKey) {
      const prevId = reentryIndex.get(record.reentryKey)
      if (prevId && prevId !== record.taskId) {
        const prev = tasks.get(prevId)
        if (prev) {
          prev.forceFinish('未完成(id重复)')
          remove(prevId)
        }
      }
    }

    if (tasks.size >= maxTasks) {
      const oldest = tasks.entries().next().value as [string, TaskRecord] | undefined
      if (oldest) {
        oldest[1].forceFinish('未完成(缓存溢出)')
        remove(oldest[0])
      }
    }

    tasks.set(record.taskId, record)
    if (record.reentryKey) reentryIndex.set(record.reentryKey, record.taskId)
  }

  function track(input: TrackInput): TaskRecord {
    const startedAt = input.startedAt ?? Date.now()
    const record: TaskRecord = {
      taskId: input.taskId,
      key: input.key,
      ctx: input.ctx,
      owner: input.owner,
      startedAt,
      reentryKey: reentryKeyOf(input.owner, input.scope, input.businessId),
      forceFinish: (statusText, isError) => finishIncomplete(record, statusText, isError),
      internal: {
        marks: [],
        settled: false,
        flushed: false,
        resultEmitted: false,
        emit: input.emit,
        businessId: input.businessId,
        tag: input.tag,
        scope: input.scope,
        mode: input.mode,
      },
    }
    register(record)
    scheduleWatchdog(record)
    return record
  }

  function mark(record: TaskRecord, text: string, data?: Record<string, unknown>, at?: number) {
    const internal = record.internal
    if (!internal || internal.settled) return
    internal.marks.push({ text, offsetMs: (at ?? Date.now()) - record.startedAt, data })
    if (internal.marks.length >= maxMarks) {
      const payload = buildTaskData(record, true)
      internal.marks = []
      internal.emit('I', record.key, `${taskPrefix(record)}进行中(分段)`, payload, undefined, 'progress', taskMeta(record))
    }
  }

  function complete(record: TaskRecord, failure: string | undefined, at?: number) {
    const internal = record.internal
    if (!internal) return
    clearWatch(record)
    const durationMs = Math.max(0, (at ?? Date.now()) - record.startedAt)
    const failed = failure !== undefined
    const meta = taskMeta(record)

    if (internal.flushed) {
      if (internal.resultEmitted) return
      internal.resultEmitted = true
      internal.settled = true
      remove(record.taskId)
      if (failed) {
        internal.emit(
          'E',
          record.key,
          `${taskPrefix(record)}实际已失败(此前已被标记未完成) ${failure}`,
          buildTaskData(record, false),
          durationMs,
          'failedAfterFlush',
          meta
        )
      } else {
        internal.emit(
          'I',
          record.key,
          `${taskPrefix(record)}实际已结束(此前已被标记未完成)`,
          buildTaskData(record, false),
          durationMs,
          'endAfterFlush',
          meta
        )
      }
      return
    }

    if (internal.settled) return
    internal.settled = true
    remove(record.taskId)
    if (failed) {
      internal.emit('E', record.key, `${taskPrefix(record)}失败 ${failure}`, buildTaskData(record, true), durationMs, 'failed', meta)
    } else {
      internal.emit('I', record.key, `${taskPrefix(record)}结束`, buildTaskData(record, true), durationMs, 'end', meta)
    }
  }

  function findManual(owner: number | undefined, scope: string, id: string): TaskRecord | undefined {
    const taskId = reentryIndex.get(reentryKeyOf(owner, scope, id) as string)
    const record = taskId ? tasks.get(taskId) : undefined
    if (!record?.internal) return undefined
    return record
  }

  const manager: TaskManager = {
    registerActiveTask(taskId, info) {
      register({
        taskId,
        key: info.key,
        ctx: info.ctx,
        owner: info.owner,
        startedAt: info.startedAt,
        forceFinish: info.forceFinish,
        reentryKey: info.reentryKey,
      })
    },
    unregisterActiveTask(taskId) {
      const record = tasks.get(taskId)
      if (record) clearWatch(record)
      remove(taskId)
    },
    flushActiveTasks(reason, flushOptions = {}) {
      const statusText = `未完成(${reason})`
      const isError = flushOptions.level === 'error'
      const toRemove: string[] = []
      tasks.forEach((task, taskId) => {
        if (flushOptions.owner !== undefined && task.owner !== flushOptions.owner) return
        task.forceFinish(statusText, isError)
        toRemove.push(taskId)
      })
      toRemove.forEach((id) => remove(id))
      return toRemove.length
    },
    getActiveTaskCount() {
      return tasks.size
    },
    startManualTask(key, startOptions) {
      const taskId = generateId('s')
      const record = track({
        taskId,
        key,
        ctx: { traceId: generateId('t'), spanId: taskId },
        owner: startOptions.owner,
        startedAt: startOptions.startedAt,
        businessId: startOptions.id,
        scope: startOptions.scope,
        tag: startOptions.tag,
        emit: startOptions.emit,
        mode: 'manual',
      })
      return {
        taskId,
        mark(text, data, at) {
          mark(record, text, data, at)
        },
        end(error, at) {
          complete(record, error == null ? undefined : taskFailureText(error), at)
        },
      }
    },
    markManualTask(owner, scope, id, text, data, at) {
      const record = findManual(owner, scope, id)
      if (!record) return false
      mark(record, text, data, at)
      return true
    },
    endManualTask(owner, scope, id, error, at) {
      const record = findManual(owner, scope, id)
      if (!record) return false
      complete(record, error == null ? undefined : taskFailureText(error), at)
      return true
    },
  }

  managerInternals.set(manager, { track, mark, complete })
  return manager
}

const defaultTaskManager = createTaskManager()

export function getDefaultTaskManager(): TaskManager {
  return defaultTaskManager
}

export async function runTrackedTask<T>(
  manager: TaskManager,
  key: string,
  fn: (mark: MarkFn) => Promise<T> | T,
  emit: TaskEmit,
  input: Omit<TrackInput, 'key' | 'emit' | 'mode'>
): Promise<T> {
  const internals = managerInternals.get(manager)
  if (!internals) throw new Error('runTrackedTask requires a task manager created by createTaskManager')
  const record = internals.track({ ...input, key, emit, mode: 'auto' })
  try {
    const result = await fn((text, data) => internals.mark(record, text, data))
    internals.complete(record, undefined)
    return result
  } catch (err) {
    internals.complete(record, taskFailureText(err))
    throw err
  }
}

export function registerActiveTask(taskId: string, info: ActiveTaskInfo): void {
  defaultTaskManager.registerActiveTask(taskId, info)
}

export function unregisterActiveTask(taskId: string): void {
  defaultTaskManager.unregisterActiveTask(taskId)
}

export function flushAllActiveTasks(reason: string, options: FlushTasksOptions = {}): number {
  return defaultTaskManager.flushActiveTasks(reason, options)
}

export function getActiveTaskCount(): number {
  return defaultTaskManager.getActiveTaskCount()
}
