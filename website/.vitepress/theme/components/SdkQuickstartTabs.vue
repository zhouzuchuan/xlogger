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

const activeIndex = computed(() => {
  const idx = TABS.findIndex((t) => t.id === activeId.value)
  return idx >= 0 ? idx : 0
})

const activeTab = computed(() => TABS[activeIndex.value])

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
  <div class="sdk">
    <!-- Apple Segmented Control -->
    <div class="sdk-seg-wrap">
      <div
        class="sdk-seg"
        role="tablist"
        aria-label="4 端 SDK 接入示例"
        :style="{ '--seg-idx': activeIndex, '--seg-count': TABS.length }"
      >
        <span class="sdk-seg-thumb" aria-hidden="true" />
        <button
          v-for="(tab, idx) in TABS"
          :key="tab.id"
          type="button"
          role="tab"
          class="sdk-seg-btn xl-pressable"
          :aria-selected="activeId === tab.id"
          @click="activeId = tab.id"
          @keydown="onTabKeydown($event, idx)"
        >
          {{ tab.label }}
        </button>
      </div>
    </div>

    <!-- Rounded 20px Precision Dark Code Surface -->
    <div class="sdk-stage">
      <div class="sdk-top">
        <div class="sdk-top-left">
          <span class="sdk-lights" aria-hidden="true">
            <i class="is-r" /><i class="is-y" /><i class="is-g" />
          </span>
          <code class="sdk-pkg xl-mono">{{ activeTab.pkg }}</code>
        </div>
        <div class="sdk-install">
          <code class="sdk-install-cmd xl-mono">$ {{ activeTab.installCmd }}</code>
          <button
            type="button"
            class="sdk-copy xl-pressable"
            :class="{ 'is-copied': copiedType === 'install' }"
            @click="copyText(activeTab.installCmd, 'install')"
          >
            {{ copiedType === 'install' ? '已复制 ✓' : '复制命令' }}
          </button>
        </div>
      </div>

      <div class="sdk-meta">
        <span class="sdk-note">{{ activeTab.runtimeNote }}</span>
        <button
          type="button"
          class="sdk-copy xl-pressable"
          :class="{ 'is-copied': copiedType === 'code' }"
          @click="copyText(activeTab.code, 'code')"
        >
          {{ copiedType === 'code' ? '已复制代码 ✓' : '复制代码' }}
        </button>
      </div>

      <pre class="sdk-pre xl-mono"><code>{{ activeTab.code }}</code></pre>
    </div>
  </div>
</template>

<style scoped>
.sdk {
  display: flex;
  flex-direction: column;
  gap: 24px;
  max-width: 920px;
  margin: 0 auto;
}

/* ── Apple Segmented Control ── */
.sdk-seg-wrap {
  display: flex;
  justify-content: center;
}

.sdk-seg {
  position: relative;
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  padding: 4px;
  border-radius: 980px;
  background: var(--xl-well);
  width: 100%;
  max-width: 560px;
}

.sdk-seg-thumb {
  position: absolute;
  top: 4px;
  bottom: 4px;
  left: 4px;
  width: calc((100% - 8px) / var(--seg-count, 4));
  border-radius: 980px;
  background: var(--xl-elevated);
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.08), 0 0 0 0.5px rgba(0, 0, 0, 0.05);
  transform: translateX(calc(var(--seg-idx, 0) * 100%));
  pointer-events: none;
}

:global(html.dark) .sdk-seg-thumb {
  background: #2c2c2e;
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.45), inset 0 1px 0 rgba(255, 255, 255, 0.08);
}

@media (prefers-reduced-motion: no-preference) {
  .sdk-seg-thumb {
    transition: transform 280ms var(--xl-ease-apple);
  }
}

.sdk-seg-btn {
  position: relative;
  z-index: 1;
  padding: 10px 12px;
  border: none;
  border-radius: 980px;
  background: transparent;
  color: var(--xl-text-secondary);
  font-size: 13.5px;
  font-weight: 550;
  letter-spacing: -0.01em;
  cursor: pointer;
  white-space: nowrap;
}

.sdk-seg-btn[aria-selected='true'] {
  color: var(--xl-text-bright);
  font-weight: 600;
}

@media (max-width: 540px) {
  .sdk-seg {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    border-radius: 18px;
  }
  .sdk-seg-thumb {
    display: none;
  }
  .sdk-seg-btn[aria-selected='true'] {
    background: var(--xl-elevated);
    box-shadow: var(--xl-shadow-sm);
  }
}

/* ── Dark Precision Code Card (border-radius: 20px) ── */
.sdk-stage {
  color-scheme: only dark;
  border-radius: 20px;
  background: #161618;
  color: #f5f5f7;
  border: 1px solid rgba(255, 255, 255, 0.09);
  box-shadow: var(--xl-shadow-lg);
  overflow: hidden;
}

.sdk-top {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 14px 20px;
  background: #1c1c1e;
  border-bottom: 1px solid rgba(255, 255, 255, 0.08);
}

.sdk-top-left {
  display: inline-flex;
  align-items: center;
  gap: 12px;
}

.sdk-lights {
  display: inline-flex;
  gap: 6px;
}

.sdk-lights i {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  display: block;
}

.sdk-lights .is-r { background: #ff5f57; }
.sdk-lights .is-y { background: #febc2e; }
.sdk-lights .is-g { background: #28c840; }

.sdk-pkg {
  font-size: 12.5px;
  font-weight: 500;
  color: #2997ff;
  background: rgba(41, 151, 255, 0.14);
  padding: 3px 10px;
  border-radius: 999px;
}

.sdk-install {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}

.sdk-install-cmd {
  font-size: 12.5px;
  color: #d1d1d6;
  background: transparent;
  padding: 0;
}

.sdk-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 14px 22px 0;
}

.sdk-note {
  font-size: 13px;
  color: #a1a1a6;
  line-height: 1.5;
}

.sdk-copy {
  padding: 6px 13px;
  border-radius: 980px;
  border: 1px solid rgba(255, 255, 255, 0.16);
  background: rgba(255, 255, 255, 0.06);
  color: #f5f5f7;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
}

.sdk-copy:hover {
  background: rgba(255, 255, 255, 0.12);
  border-color: rgba(255, 255, 255, 0.28);
}

.sdk-copy.is-copied {
  color: #30d158;
  border-color: rgba(48, 209, 88, 0.45);
  background: rgba(48, 209, 88, 0.12);
}

.sdk-pre {
  margin: 0;
  padding: 18px 22px 24px;
  font-size: 13.5px;
  line-height: 1.7;
  color: #f5f5f7;
  overflow-x: auto;
}
</style>
