<script setup lang="ts">
import { computed, ref } from 'vue'

interface SdkTab {
  id: string
  label: string
  pkg: string
  installCmd: string
  runtimeNote: string
  code: string
}

const TABS: SdkTab[] = [
  {
    id: 'node',
    label: 'Node.js',
    pkg: '@xlogger/core',
    installCmd: 'npm install @xlogger/core',
    runtimeNote: '内置 AsyncLocalStorage，withTrace 内的异步调用自动继承同一 traceId',
    code: `import { appendFileSync } from 'node:fs'
import { createLogger, formatLine } from '@xlogger/core'

const logger = createLogger(
  { module: 'API', scope: 'checkout' },
  (entry) => appendFileSync('app.xlog', formatLine(entry) + '\\n'),
)

await logger.withTrace(async (traceId) => {
  logger.info('order.submit', '提交订单', { orderId: 'ORD-1042' })
  await chargePayment(traceId)
  logger.info('order.done', 'done')
})`,
  },
  {
    id: 'electron',
    label: 'Electron',
    pkg: '@xlogger/adapter-electron',
    installCmd: 'npm install @xlogger/adapter-electron',
    runtimeNote: '主进程共享 Hub + IPC / 子进程汇聚，自动按日分片、保留清理与退出同步刷盘',
    code: `import { app, ipcMain } from 'electron'
import { createElectronLoggerHub } from '@xlogger/adapter-electron'

const hub = createElectronLoggerHub({
  logDirectory: app.getPath('logs'),
  shortKeys: true,
})
hub.attachIpc(ipcMain)

const net = hub.getModuleLogger('NET', 'main')
net.withTrace(() => {
  net.info('app.ready', '主进程日志枢纽已就绪')
})
app.on('will-quit', () => hub.shutdownSync())`,
  },
  {
    id: 'rn',
    label: 'React Native',
    pkg: '@xlogger/adapter-react-native',
    installCmd: 'npm install @xlogger/adapter-react-native',
    runtimeNote: '零 Node 依赖，注入宿主文件系统即可落盘 .xlog / .xlogz 并显式透传 traceId',
    code: `import { createReactNativeLoggerHub } from '@xlogger/adapter-react-native'

const hub = createReactNativeLoggerHub({
  logDirectory: \`\${DocumentDir}/xlogger\`,
  fs: nativeLogFs,
  retentionDays: 7,
})

const ui = hub.getModuleLogger('UI', 'checkout')
ui.withTrace((tid) => {
  ui.info('pay.tap', '点击支付', { sku: 'pro-annual' }, tid)
  ui.warn('pay.retry', '弱网重试', { attempt: 2 }, tid)
})
await hub.flush()`,
  },
  {
    id: 'web',
    label: 'Web (/pure)',
    pkg: '@xlogger/core/pure',
    installCmd: 'npm install @xlogger/core',
    runtimeNote: '纯浏览器安全入口，严禁引入 node:async_hooks，显式传递 traceId 给每条日志',
    code: `import { createBrowserLogger, createLogBuffer } from '@xlogger/core/pure'

const buffer = createLogBuffer({
  sink: (lines) => sendLogs(lines),
  thresholdLimit: 20,
})
const logger = createBrowserLogger(
  { module: 'WEB', scope: 'studio' },
  (entry) => buffer.push(entry),
)

logger.withTrace((tid) => {
  logger.info('route.enter', '打开结账页', { path: '/checkout' }, tid)
})`,
  },
]

const activeId = ref<string>(TABS[0].id)
const copiedType = ref<'install' | 'code' | null>(null)
let resetTimer: ReturnType<typeof setTimeout> | undefined

const activeTab = computed(() => TABS.find((t) => t.id === activeId.value) ?? TABS[0])

async function copyText(text: string, type: 'install' | 'code') {
  if (typeof navigator === 'undefined' || !navigator.clipboard) return
  try {
    await navigator.clipboard.writeText(text)
    copiedType.value = type
    if (resetTimer) clearTimeout(resetTimer)
    resetTimer = setTimeout(() => {
      copiedType.value = null
    }, 1800)
  } catch {
    copiedType.value = null
  }
}

function onTabKeydown(event: KeyboardEvent, index: number) {
  if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return
  event.preventDefault()
  const delta = event.key === 'ArrowRight' ? 1 : -1
  activeId.value = TABS[(index + delta + TABS.length) % TABS.length].id
}
</script>

<template>
  <div class="sdk-card xl-glass-card">
    <div class="sdk-header">
      <div class="sdk-tabs" role="tablist" aria-label="4 端 SDK 接入示例">
        <button
          v-for="(tab, idx) in TABS"
          :key="tab.id"
          type="button"
          role="tab"
          class="sdk-tab"
          :aria-selected="activeId === tab.id"
          @click="activeId = tab.id"
          @keydown="onTabKeydown($event, idx)"
        >
          {{ tab.label }}
        </button>
      </div>
      <span class="sdk-pkg xl-mono">{{ activeTab.pkg }}</span>
    </div>

    <div class="sdk-install">
      <code class="sdk-install-cmd xl-mono">$ {{ activeTab.installCmd }}</code>
      <button type="button" class="sdk-copy-btn" @click="copyText(activeTab.installCmd, 'install')">
        {{ copiedType === 'install' ? '已复制命令' : '复制安装命令' }}
      </button>
    </div>

    <div class="sdk-code-wrap">
      <div class="sdk-code-meta">
        <span class="sdk-note">{{ activeTab.runtimeNote }}</span>
        <button type="button" class="sdk-copy-btn" @click="copyText(activeTab.code, 'code')">
          {{ copiedType === 'code' ? '已复制代码' : '复制示例' }}
        </button>
      </div>
      <pre class="sdk-pre xl-mono"><code>{{ activeTab.code }}</code></pre>
    </div>
  </div>
</template>

<style scoped>
.sdk-card {
  overflow: hidden;
}

.sdk-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 16px 0;
  border-bottom: 1px solid var(--xl-border);
  background: var(--xl-surface);
}

.sdk-tabs {
  display: flex;
  gap: 4px;
  overflow-x: auto;
}

.sdk-tab {
  position: relative;
  flex: none;
  padding: 10px 14px 12px;
  border: none;
  background: transparent;
  color: var(--xl-text-secondary);
  font-size: 13.5px;
  font-weight: 600;
  cursor: pointer;
  transition: color 140ms var(--xl-spring-ease);
}

.sdk-tab:hover {
  color: var(--xl-text-bright);
}

.sdk-tab[aria-selected='true'] {
  color: var(--xl-accent);
}

.v2c-tab:focus-visible,
.sdk-tab:focus-visible,
.sdk-copy-btn:focus-visible {
  outline: 2px solid var(--xl-active-ring);
  outline-offset: 2px;
}

.sdk-tab[aria-selected='true']::after {
  content: '';
  position: absolute;
  inset: auto 8px 0;
  border-bottom: 2.5px solid var(--xl-accent);
}

.sdk-pkg {
  font-size: 12px;
  color: var(--xl-accent);
  background: var(--xl-accent-soft);
  border: 1px solid var(--xl-selected-border);
  padding: 3px 10px;
  border-radius: 999px;
  margin-bottom: 10px;
}

.sdk-install {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 16px;
  background: var(--xl-well);
  border-bottom: 1px solid var(--xl-border);
}

.sdk-install-cmd {
  font-size: 12.5px;
  color: var(--xl-text-bright);
  background: transparent;
  padding: 0;
}

.sdk-code-wrap {
  background: var(--xl-code-bg);
}

.sdk-code-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 16px 0;
}

.sdk-note {
  font-size: 12.5px;
  color: var(--xl-text-secondary);
}

.sdk-copy-btn {
  padding: 5px 11px;
  border-radius: 8px;
  border: 1px solid var(--xl-border-strong);
  background: var(--xl-elevated);
  color: var(--xl-text);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition: border-color 140ms ease, color 140ms ease;
}

.sdk-copy-btn:hover {
  border-color: var(--xl-accent);
  color: var(--xl-accent);
}

.sdk-pre {
  margin: 0;
  padding: 14px 18px 18px;
  font-size: 13px;
  line-height: 1.65;
  color: var(--xl-text-bright);
  overflow-x: auto;
}
</style>
