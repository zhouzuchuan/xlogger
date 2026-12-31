<script setup lang="ts">
import { computed, ref } from 'vue'

type BadgeLevel = 'info' | 'warn' | 'error' | 'mark' | 'crash'

interface DemoRow {
  id: string
  raw: Record<string, unknown>
  level: BadgeLevel
  levelLabel: string
  time: string
  delta?: string
  module: string
  scope?: string
  event?: string
  msg: string
  traceId?: string
  merge?: { cnt: number; gap: number; at: string[] }
  sanitizedNote?: string
  data?: Record<string, unknown>
}

interface Scenario {
  id: string
  label: string
  summary: string
  rows: DemoRow[]
}

const SCENARIOS: Scenario[] = [
  {
    id: 'trace-chain',
    label: 'traceId 跨模块链路',
    summary: 'Schema v2 以单一高熵 tid 串联全链路；Desktop 按时间平铺展示并实时算出步间耗时差与总耗时，零侵入、不丢上下文。',
    rows: [
      {
        id: 'tc-1',
        level: 'info',
        levelLabel: 'INFO',
        time: '14:22:08.100',
        delta: '起点',
        module: 'UI',
        scope: 'checkout',
        event: 'checkout.submit',
        msg: '用户提交结账请求',
        traceId: '7f34f8cb096a40d6',
        data: { orderId: 'ORD-1042', amount: 199 },
        raw: {
          v: 2, t: 1735539728100, l: 'I', m: 'UI', e: 'checkout.submit',
          sc: 'checkout', msg: '用户提交结账请求', tid: '7f34f8cb096a40d6',
          d: { orderId: 'ORD-1042', amount: 199 },
        },
      },
      {
        id: 'tc-2',
        level: 'warn',
        levelLabel: 'WARN',
        time: '14:22:08.285',
        delta: '+185ms',
        module: 'HTTP',
        scope: 'gateway',
        event: 'http.retry',
        msg: '支付网关响应缓慢，200ms 后自动重试',
        traceId: '7f34f8cb096a40d6',
        data: { attempt: 2, path: '/api/pay', status: 504 },
        raw: {
          v: 2, t: 1735539728285, l: 'W', m: 'HTTP', e: 'http.retry',
          sc: 'gateway', msg: '支付网关响应缓慢，200ms 后自动重试', tid: '7f34f8cb096a40d6',
          d: { attempt: 2, path: '/api/pay', status: 504 },
        },
      },
      {
        id: 'tc-3',
        level: 'error',
        levelLabel: 'ERROR',
        time: '14:22:08.540',
        delta: '+255ms',
        module: 'PAYMENT',
        scope: 'stripe',
        event: 'payment.timeout',
        msg: '扣款超时，事务已安全回滚',
        traceId: '7f34f8cb096a40d6',
        data: { code: 'ETIMEDOUT', totalMs: 440, orderId: 'ORD-1042' },
        raw: {
          v: 2, t: 1735539728540, l: 'E', m: 'PAYMENT', e: 'payment.timeout',
          sc: 'stripe', msg: '扣款超时，事务已安全回滚', tid: '7f34f8cb096a40d6',
          d: { code: 'ETIMEDOUT', totalMs: 440, orderId: 'ORD-1042' },
        },
      },
      {
        id: 'tc-4',
        level: 'mark',
        levelLabel: 'MARK',
        time: '14:22:08.562',
        delta: '+22ms',
        module: 'UI',
        scope: 'toast',
        event: 'checkout.fallback',
        msg: '已引导用户切换备用支付渠道',
        traceId: '7f34f8cb096a40d6',
        data: { channel: 'alipay', totalChainMs: 462 },
        raw: {
          v: 2, t: 1735539728562, l: 'I', m: 'UI', e: 'checkout.fallback',
          sc: 'toast', msg: '已引导用户切换备用支付渠道', tid: '7f34f8cb096a40d6',
          d: { channel: 'alipay', totalChainMs: 462 },
        },
      },
    ],
  },
  {
    id: 'adjacent-merge',
    label: '相邻重复自动合并',
    summary: '无 tid 且同缓冲批次 6 字段（l/m/e/sc/msg/d）完全一致时自动合并为单行（cnt / gap / at），防止轮询刷屏；带 tid 的记录绝不合并。',
    rows: [
      {
        id: 'am-1',
        level: 'warn',
        levelLabel: 'WARN',
        time: '14:25:10.012',
        module: 'NET',
        scope: 'ws-client',
        event: 'ws.ping.miss',
        msg: '心跳未在窗口内返回，等待重连',
        merge: {
          cnt: 6,
          gap: 3640,
          at: ['14:25:10.012', '14:25:10.740', '14:25:11.468', '14:25:12.196', '14:25:12.924', '14:25:13.652'],
        },
        data: { endpoint: 'wss://sync.xlogger.dev', timeoutMs: 700 },
        raw: {
          v: 2, t: 1735539910012, l: 'W', m: 'NET', e: 'ws.ping.miss',
          sc: 'ws-client', msg: '心跳未在窗口内返回，等待重连',
          d: { endpoint: 'wss://sync.xlogger.dev', timeoutMs: 700 },
          cnt: 6, gap: 3640,
          at: [1735539910012, 1735539910740, 1735539911468, 1735539912196, 1735539912924, 1735539913652],
        },
      },
      {
        id: 'am-2',
        level: 'info',
        levelLabel: 'INFO',
        time: '14:25:14.120',
        delta: '带 tid 不合并',
        module: 'NET',
        scope: 'ws-client',
        event: 'ws.reconnected',
        msg: '已重建长连接并恢复订阅队列',
        traceId: '9c11a4f2d8013e5b',
        data: { recoveredTopics: 4 },
        raw: {
          v: 2, t: 1735539914120, l: 'I', m: 'NET', e: 'ws.reconnected',
          sc: 'ws-client', msg: '已重建长连接并恢复订阅队列', tid: '9c11a4f2d8013e5b',
          d: { recoveredTopics: 4 },
        },
      },
    ],
  },
  {
    id: 'sanitize',
    label: '就地脱敏与崩溃关联',
    summary: 'sanitize 钩子在落盘前就地掩码敏感字段（严格保持 9 字段，不再写入旧 v1 的 san 标志）；Desktop 自动关联同 tid 现场与 .dmp 堆栈。',
    rows: [
      {
        id: 'sn-1',
        level: 'info',
        levelLabel: 'INFO',
        time: '14:30:02.044',
        module: 'AUTH',
        scope: 'session',
        event: 'auth.refresh',
        msg: '刷新访问令牌（敏感字段已脱敏）',
        traceId: '3e89c0ab15f47210',
        sanitizedNote: 'sanitize 就地掩码 authorization / phone',
        data: { authorization: '[REDACTED]', phone: '138****9012', region: 'cn-east' },
        raw: {
          v: 2, t: 1735540202044, l: 'I', m: 'AUTH', e: 'auth.refresh',
          sc: 'session', msg: '刷新访问令牌（敏感字段已脱敏）', tid: '3e89c0ab15f47210',
          d: { authorization: '[REDACTED]', phone: '138****9012', region: 'cn-east' },
        },
      },
      {
        id: 'sn-2',
        level: 'crash',
        levelLabel: 'CRASH',
        time: '14:30:02.418',
        delta: '+374ms',
        module: 'CRASH',
        scope: 'renderer',
        event: 'renderer.gone',
        msg: '渲染进程异常退出，已关联本地 minidump 转储',
        traceId: '3e89c0ab15f47210',
        sanitizedNote: '已关联同 tid 现场与 .dmp 转储',
        data: { reason: 'oom', exitCode: 137, dumpFile: 'crash-3e89c0ab.dmp' },
        raw: {
          v: 2, t: 1735540202418, l: 'E', m: 'CRASH', e: 'renderer.gone',
          sc: 'renderer', msg: '渲染进程异常退出，已关联本地 minidump 转储', tid: '3e89c0ab15f47210',
          d: { reason: 'oom', exitCode: 137, dumpFile: 'crash-3e89c0ab.dmp' },
        },
      },
    ],
  },
]

const activeScenarioId = ref<string>(SCENARIOS[0].id)
const selectedRowId = ref<string>(SCENARIOS[0].rows[2].id)
const hoveredTraceId = ref<string | null>(null)

const activeIndex = computed(() => {
  const idx = SCENARIOS.findIndex((item) => item.id === activeScenarioId.value)
  return idx >= 0 ? idx : 0
})

const activeScenario = computed(() => SCENARIOS[activeIndex.value])

const selectedRow = computed(
  () => activeScenario.value.rows.find((row) => row.id === selectedRowId.value) ?? activeScenario.value.rows[0],
)

const activeTraceId = computed(() => hoveredTraceId.value ?? selectedRow.value?.traceId ?? null)

function selectScenario(id: string) {
  activeScenarioId.value = id
  const next = SCENARIOS.find((item) => item.id === id)
  if (next?.rows.length) {
    selectedRowId.value = next.id === 'trace-chain' ? next.rows[2].id : next.rows[0].id
  }
}

function onTabKeydown(event: KeyboardEvent, index: number) {
  if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return
  event.preventDefault()
  const delta = event.key === 'ArrowRight' ? 1 : -1
  const nextIndex = (index + delta + SCENARIOS.length) % SCENARIOS.length
  selectScenario(SCENARIOS[nextIndex].id)
}

function rawLineText(row: DemoRow): string {
  return JSON.stringify(row.raw)
}
</script>

<template>
  <div class="v2c">
    <!-- Apple Segmented Control -->
    <div class="v2c-seg-wrap">
      <div
        class="v2c-seg"
        role="tablist"
        aria-label="Schema v2 对比场景"
        :style="{ '--seg-idx': activeIndex, '--seg-count': SCENARIOS.length }"
      >
        <span class="v2c-seg-thumb" aria-hidden="true" />
        <button
          v-for="(item, idx) in SCENARIOS"
          :key="item.id"
          type="button"
          role="tab"
          class="v2c-seg-btn xl-pressable"
          :aria-selected="activeScenarioId === item.id"
          @click="selectScenario(item.id)"
          @keydown="onTabKeydown($event, idx)"
        >
          {{ item.label }}
        </button>
      </div>
    </div>

    <p class="v2c-summary">{{ activeScenario.summary }}</p>

    <div class="v2c-grid">
      <!-- 左侧：深色精密终端代码块 -->
      <section class="v2c-pane v2c-pane-code" aria-label="Schema v2 原始短键 NDJSON">
        <header class="v2c-pane-head v2c-code-head">
          <span class="v2c-lights" aria-hidden="true">
            <i class="is-r" /><i class="is-y" /><i class="is-g" />
          </span>
          <span class="v2c-pane-title xl-mono">app-2026-12-30.xlog</span>
          <span class="v2c-pane-meta xl-mono">NDJSON · v2</span>
        </header>
        <div class="v2c-raw-list">
          <button
            v-for="(row, index) in activeScenario.rows"
            :key="row.id"
            type="button"
            class="v2c-raw-row xl-mono"
            :class="{
              'is-selected': selectedRow.id === row.id,
              'is-linked': Boolean(activeTraceId && row.traceId === activeTraceId),
            }"
            @click="selectedRowId = row.id"
            @mouseenter="hoveredTraceId = row.traceId ?? null"
            @mouseleave="hoveredTraceId = null"
          >
            <span class="v2c-ln">{{ index + 1 }}</span>
            <span class="v2c-code">{{ rawLineText(row) }}</span>
          </button>
        </div>
      </section>

      <!-- 右侧：模拟 XLogger Desktop 时间轴与 traceId 左侧连线 -->
      <section class="v2c-pane v2c-pane-desktop" aria-label="XLogger Desktop 解析时间轴视图">
        <header class="v2c-pane-head">
          <span class="v2c-pane-title">XLogger Desktop · 时间轴</span>
          <span v-if="activeTraceId" class="v2c-trace-chip xl-mono">
            tid {{ activeTraceId.slice(0, 10) }}…
          </span>
        </header>
        <div class="v2c-timeline">
          <button
            v-for="row in activeScenario.rows"
            :key="row.id"
            type="button"
            class="v2c-entry"
            :class="{
              'is-selected': selectedRow.id === row.id,
              'is-linked': Boolean(activeTraceId && row.traceId === activeTraceId),
            }"
            @click="selectedRowId = row.id"
            @mouseenter="hoveredTraceId = row.traceId ?? null"
            @mouseleave="hoveredTraceId = null"
          >
            <span class="v2c-rail" aria-hidden="true">
              <span class="v2c-node" :class="`is-${row.level}`" />
            </span>
            <span class="v2c-entry-body">
              <span class="v2c-entry-meta">
                <span class="xl-pill" :class="`xl-pill-${row.level}`">{{ row.levelLabel }}</span>
                <span class="v2c-time xl-mono">{{ row.time }}</span>
                <span v-if="row.delta" class="v2c-delta xl-mono">{{ row.delta }}</span>
                <span class="v2c-mod xl-mono">{{ row.module }}<template v-if="row.scope">:{{ row.scope }}</template></span>
                <span v-if="row.merge" class="v2c-merge-pill xl-mono">×{{ row.merge.cnt }} · {{ (row.merge.gap / 1000).toFixed(2) }}s</span>
              </span>
              <span class="v2c-entry-msg">{{ row.msg }}</span>
            </span>
          </button>
        </div>
      </section>
    </div>

    <!-- 停靠详情检查器 -->
    <div v-if="selectedRow" class="v2c-inspector">
      <div class="v2c-inspector-head">
        <span class="xl-pill" :class="`xl-pill-${selectedRow.level}`">{{ selectedRow.levelLabel }}</span>
        <strong class="v2c-inspector-title">{{ selectedRow.msg }}</strong>
        <span v-if="selectedRow.event" class="v2c-event-chip xl-mono">{{ selectedRow.event }}</span>
        <span v-if="selectedRow.sanitizedNote" class="v2c-san-note">{{ selectedRow.sanitizedNote }}</span>
      </div>
      <div class="v2c-inspector-grid">
        <div class="v2c-kv-box">
          <div class="v2c-kv-title">解析字段（Schema v2）</div>
          <dl class="v2c-kv xl-mono">
            <div><dt>module / scope</dt><dd>{{ selectedRow.module }} / {{ selectedRow.scope ?? '—' }}</dd></div>
            <div><dt>traceId (tid)</dt><dd>{{ selectedRow.traceId ?? '无（允许相邻合并）' }}</dd></div>
            <div v-if="selectedRow.merge"><dt>cnt / gap</dt><dd>{{ selectedRow.merge.cnt }} 次 · {{ selectedRow.merge.gap }} ms</dd></div>
          </dl>
        </div>
        <div class="v2c-kv-box">
          <div class="v2c-kv-title">
            {{ selectedRow.merge ? '结构化 data + 合并时间点 (at)' : '结构化 data (d)' }}
          </div>
          <pre class="v2c-json xl-mono">{{ JSON.stringify(selectedRow.merge ? { data: selectedRow.data, at: selectedRow.merge.at } : selectedRow.data, null, 2) }}</pre>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.v2c {
  display: flex;
  flex-direction: column;
  gap: 20px;
}

/* ── Apple Segmented Control ── */
.v2c-seg-wrap {
  display: flex;
  justify-content: center;
}

.v2c-seg {
  position: relative;
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  padding: 4px;
  border-radius: 980px;
  background: var(--xl-band-alt);
  border: 1px solid var(--xl-border);
  width: 100%;
  max-width: 600px;
}

.v2c-seg-thumb {
  position: absolute;
  top: 4px;
  bottom: 4px;
  left: 4px;
  width: calc((100% - 8px) / var(--seg-count, 3));
  border-radius: 980px;
  background: var(--xl-elevated);
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.08), 0 0 0 0.5px rgba(0, 0, 0, 0.05);
  transform: translateX(calc(var(--seg-idx, 0) * 100%));
  pointer-events: none;
}

:global(html.dark) .v2c-seg-thumb {
  background: #2c2c2e;
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.45), inset 0 1px 0 rgba(255, 255, 255, 0.08);
}

@media (prefers-reduced-motion: no-preference) {
  .v2c-seg-thumb {
    transition: transform 280ms var(--xl-ease-apple);
  }
}

.v2c-seg-btn {
  position: relative;
  z-index: 1;
  padding: 10px 14px;
  border: none;
  border-radius: 980px;
  background: transparent;
  color: var(--xl-text-secondary);
  font-size: 13.5px;
  font-weight: 550;
  letter-spacing: -0.01em;
  cursor: pointer;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.v2c-seg-btn[aria-selected='true'] {
  color: var(--xl-text-bright);
  font-weight: 600;
}

@media (max-width: 560px) {
  .v2c-seg {
    grid-template-columns: 1fr;
    border-radius: 18px;
  }
  .v2c-seg-thumb {
    display: none;
  }
  .v2c-seg-btn[aria-selected='true'] {
    background: var(--xl-elevated);
    box-shadow: var(--xl-shadow-sm);
  }
}

.v2c-summary {
  margin: 0 auto;
  max-width: 720px;
  text-align: center;
  font-size: 14.5px;
  line-height: 1.6;
  color: var(--xl-text-secondary);
}

/* ── Split Panes ── */
.v2c-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.04fr) minmax(0, 1fr);
  gap: 18px;
}

@media (max-width: 920px) {
  .v2c-grid {
    grid-template-columns: 1fr;
  }
}

.v2c-pane {
  display: flex;
  flex-direction: column;
  border-radius: 20px;
  overflow: hidden;
}

.v2c-pane-code {
  color-scheme: only dark;
  background: #161618;
  color: #e5e5ea;
  border: 1px solid rgba(255, 255, 255, 0.08);
  box-shadow: var(--xl-shadow-md);
}

.v2c-pane-desktop {
  background: var(--xl-elevated);
  border: 1px solid var(--xl-border);
  box-shadow: var(--xl-shadow-md);
}

.v2c-pane-head {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 13px 16px;
  border-bottom: 1px solid var(--xl-border);
  background: var(--xl-band-alt);
}

.v2c-code-head {
  background: #1c1c1e;
  border-bottom-color: rgba(255, 255, 255, 0.08);
}

.v2c-lights {
  display: inline-flex;
  gap: 6px;
}

.v2c-lights i {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  display: block;
}

.v2c-lights .is-r { background: #ff5f57; }
.v2c-lights .is-y { background: #febc2e; }
.v2c-lights .is-g { background: #28c840; }

.v2c-pane-title {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--xl-text-bright);
}

.v2c-code-head .v2c-pane-title {
  color: #f5f5f7;
}

.v2c-pane-meta {
  margin-left: auto;
  font-size: 11px;
  color: #8e8e93;
}

.v2c-trace-chip {
  margin-left: auto;
  font-size: 11.5px;
  font-weight: 500;
  padding: 2px 9px;
  border-radius: 999px;
  color: var(--xl-link);
  background: var(--xl-accent-soft);
}

/* ── Left: Dark Precision Raw Lines ── */
.v2c-raw-list {
  display: flex;
  flex-direction: column;
  padding: 10px;
  gap: 6px;
  flex: 1;
}

.v2c-raw-row {
  display: grid;
  grid-template-columns: 20px minmax(0, 1fr);
  gap: 10px;
  text-align: left;
  padding: 10px 12px;
  border-radius: 12px;
  border: 1px solid transparent;
  background: transparent;
  color: #d1d1d6;
  font-size: 11.8px;
  line-height: 1.58;
  cursor: pointer;
  transition: background-color 140ms ease, border-color 140ms ease;
}

.v2c-raw-row:hover {
  background: rgba(255, 255, 255, 0.05);
}

.v2c-raw-row.is-linked {
  background: rgba(41, 151, 255, 0.09);
}

.v2c-raw-row.is-selected {
  background: rgba(41, 151, 255, 0.16);
  border-color: rgba(41, 151, 255, 0.42);
  color: #ffffff;
}

.v2c-ln {
  color: #636366;
  text-align: right;
  user-select: none;
}

.v2c-code {
  word-break: break-all;
}

/* ── Right: Desktop Timeline with traceId Rail ── */
.v2c-timeline {
  display: flex;
  flex-direction: column;
  padding: 10px 12px;
  gap: 4px;
  flex: 1;
}

.v2c-entry {
  display: grid;
  grid-template-columns: 22px minmax(0, 1fr);
  gap: 10px;
  text-align: left;
  padding: 11px 12px;
  border-radius: 13px;
  border: 1px solid transparent;
  background: transparent;
  cursor: pointer;
  transition: background-color 140ms ease, border-color 140ms ease;
}

.v2c-entry:hover {
  background: var(--xl-hover);
}

.v2c-entry.is-linked .v2c-rail::before {
  background: var(--xl-accent);
  width: 2.5px;
}

.v2c-entry.is-selected {
  background: var(--xl-selected-bg);
  border-color: var(--xl-selected-border);
}

.v2c-rail {
  position: relative;
  display: flex;
  justify-content: center;
  padding-top: 5px;
}

.v2c-rail::before {
  content: '';
  position: absolute;
  top: -11px;
  bottom: -11px;
  width: 1.5px;
  background: var(--xl-axis-line);
  transition: background-color 160ms ease, width 160ms ease;
}

.v2c-entry:first-child .v2c-rail::before {
  top: 8px;
}

.v2c-entry:last-child .v2c-rail::before {
  bottom: calc(100% - 14px);
}

.v2c-node {
  position: relative;
  z-index: 1;
  width: 10px;
  height: 10px;
  border-radius: 50%;
  border: 2px solid var(--xl-elevated);
  box-shadow: 0 0 0 1px var(--xl-border-strong);
}

.v2c-node.is-info { background: var(--xl-info); }
.v2c-node.is-warn { background: var(--xl-warn); }
.v2c-node.is-error { background: var(--xl-error); }
.v2c-node.is-mark { background: var(--xl-mark); }
.v2c-node.is-crash { background: var(--xl-crash); }

.v2c-entry-body {
  display: flex;
  flex-direction: column;
  gap: 5px;
  min-width: 0;
}

.v2c-entry-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.v2c-time {
  font-size: 11.5px;
  color: var(--xl-text-muted);
}

.v2c-delta {
  font-size: 11px;
  font-weight: 500;
  color: var(--xl-link);
  padding: 1px 6px;
  border-radius: 6px;
  background: var(--xl-accent-soft);
}

.v2c-mod {
  font-size: 11.5px;
  color: var(--xl-text-secondary);
}

.v2c-merge-pill {
  font-size: 11px;
  font-weight: 600;
  color: var(--xl-warn);
  background: var(--xl-warn-bg);
  border: 1px solid var(--xl-warn-border);
  border-radius: 999px;
  padding: 1px 7px;
}

.v2c-entry-msg {
  font-size: 13.5px;
  font-weight: 500;
  color: var(--xl-text-bright);
  line-height: 1.45;
}

/* ── Inspector ── */
.v2c-inspector {
  border-radius: 20px;
  background: var(--xl-band-alt);
  padding: 18px 20px;
}

.v2c-inspector-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  margin-bottom: 14px;
}

.v2c-inspector-title {
  font-size: 14.5px;
  font-weight: 600;
  color: var(--xl-text-bright);
}

.v2c-event-chip {
  font-size: 11.5px;
  padding: 2px 9px;
  border-radius: 999px;
  background: var(--xl-elevated);
  color: var(--xl-text-secondary);
  box-shadow: var(--xl-shadow-sm);
}

.v2c-san-note {
  margin-left: auto;
  font-size: 12px;
  color: var(--xl-mark);
}

.v2c-inspector-grid {
  display: grid;
  grid-template-columns: minmax(0, 0.9fr) minmax(0, 1.1fr);
  gap: 14px;
}

@media (max-width: 768px) {
  .v2c-inspector-grid {
    grid-template-columns: 1fr;
  }
}

.v2c-kv-box {
  background: var(--xl-elevated);
  border-radius: 14px;
  padding: 14px 16px;
  box-shadow: var(--xl-shadow-sm);
}

.v2c-kv-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--xl-text-muted);
  margin-bottom: 10px;
}

.v2c-kv {
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
  font-size: 12.5px;
}

.v2c-kv > div {
  display: flex;
  justify-content: space-between;
  gap: 12px;
}

.v2c-kv dt {
  color: var(--xl-text-muted);
}

.v2c-kv dd {
  margin: 0;
  color: var(--xl-text-bright);
  text-align: right;
  word-break: break-all;
}

.v2c-json {
  margin: 0;
  font-size: 12px;
  line-height: 1.55;
  color: var(--xl-text);
  overflow-x: auto;
}
</style>
