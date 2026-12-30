<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useData, withBase } from 'vitepress'

const { isDark } = useData()
const manualTheme = ref<'light' | 'dark' | null>(null)

watch(isDark, () => {
  manualTheme.value = null
})

const previewTheme = computed<'light' | 'dark'>(() => manualTheme.value ?? (isDark.value ? 'dark' : 'light'))
const isFollowingSite = computed(() => manualTheme.value === null)

const lightSrc = withBase('/images/desktop-light.png')
const darkSrc = withBase('/images/desktop-dark.png')

const CAPABILITIES = [
  {
    badge: 'INFO',
    tone: 'info',
    title: '竖向时间轴与毫秒对齐',
    desc: '采用等宽数字与 5 色语义胶囊呈现事件流，支持毫秒级时间窗筛选、级别过滤与一键折叠重复项。',
  },
  {
    badge: 'TRACE',
    tone: 'mark',
    title: '单 traceId 调用链连线',
    desc: '选中任意日志即高亮整条跨模块、跨进程链路，客户端实时算出总耗时与步间耗时差，同时向后兼容解析历史 v1 日志。',
  },
  {
    badge: 'RAIL',
    tone: 'warn',
    title: '离边悬浮变色预览导轨',
    desc: '右侧全局密度导轨实时标记错误与告警热区，拖动时浮现毛玻璃时间预览胶囊，百万行日志一秒定位。',
  },
  {
    badge: 'SQLITE',
    tone: 'info',
    title: 'SQLite 本地索引 & Live Tail',
    desc: '支持拖入 .xlog、.xlogz、.log 与 ZIP 自动建索引，亦可直接开启本地文件或目录的实时监听（Live Tail）。',
  },
  {
    badge: 'CRASH',
    tone: 'crash',
    title: '.dmp 崩溃转储解码',
    desc: '直接打开 Minidump 查看崩溃摘要，并可配置 minidump-stackwalk 与符号源还原原生 C++ / Electron 堆栈。',
  },
  {
    badge: 'LOCAL',
    tone: 'error',
    title: '100% 离线隐私安全',
    desc: '日志导入、全文检索、书签备注与结果导出全部在本机完成，无需部署服务端，业务敏感日志绝不离开设备。',
  },
] as const
</script>

<template>
  <div class="dg">
    <div class="dg-toolbar">
      <div class="dg-switch" role="group" aria-label="切换 Desktop 预览主题">
        <button
          type="button"
          class="dg-switch-btn"
          :class="{ 'is-active': previewTheme === 'light' }"
          :aria-pressed="previewTheme === 'light'"
          @click="manualTheme = 'light'"
        >
          浅色外观
        </button>
        <button
          type="button"
          class="dg-switch-btn"
          :class="{ 'is-active': previewTheme === 'dark' }"
          :aria-pressed="previewTheme === 'dark'"
          @click="manualTheme = 'dark'"
        >
          深色外观
        </button>
      </div>
      <span class="dg-hint">
        <template v-if="isFollowingSite">当前已自动跟随官网主题</template>
        <template v-else>
          手动预览中 ·
          <button type="button" class="dg-reset" @click="manualTheme = null">恢复跟随官网主题</button>
        </template>
      </span>
    </div>

    <figure class="dg-stage" :class="`is-${previewTheme}`">
      <div class="dg-frame">
        <img
          :src="previewTheme === 'dark' ? darkSrc : lightSrc"
          :alt="previewTheme === 'dark' ? 'XLogger Desktop 深色主题实测截图：竖向时间轴、离边悬浮变色预览导轨与停靠详情面板' : 'XLogger Desktop 浅色主题实测截图：竖向时间轴、离边悬浮变色预览导轨与停靠详情面板'"
          class="dg-img"
          width="1440"
          height="900"
          loading="eager"
          decoding="async"
        />
      </div>
      <figcaption class="dg-caption">
        <span>实机运行画面：左侧日志集 · 中央竖向时间轴与调用链连线 · 右侧离边悬浮变色预览导轨与停靠详情面板</span>
      </figcaption>
    </figure>

    <div class="dg-cards">
      <article v-for="item in CAPABILITIES" :key="item.title" class="dg-card xl-surface-card">
        <span class="xl-pill" :class="`xl-pill-${item.tone}`">{{ item.badge }}</span>
        <h3 class="dg-card-title">{{ item.title }}</h3>
        <p class="dg-card-desc">{{ item.desc }}</p>
      </article>
    </div>
  </div>
</template>

<style scoped>
.dg {
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.dg-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.dg-switch {
  display: inline-flex;
  padding: 4px;
  border-radius: 12px;
  background: var(--xl-well);
  border: 1px solid var(--xl-border);
}

.dg-switch-btn {
  padding: 7px 14px;
  border-radius: 9px;
  border: none;
  background: transparent;
  color: var(--xl-text-secondary);
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  transition: background-color 140ms var(--xl-spring-ease), color 140ms var(--xl-spring-ease), box-shadow 140ms var(--xl-spring-ease);
}

.dg-switch-btn.is-active {
  background: var(--xl-elevated);
  color: var(--xl-text-bright);
  box-shadow: var(--xl-shadow-sm);
}

.dg-switch-btn:focus-visible,
.dg-reset:focus-visible {
  outline: 2px solid var(--xl-active-ring);
  outline-offset: 2px;
}

.dg-hint {
  font-size: 13px;
  color: var(--xl-text-muted);
}

.dg-reset {
  border: none;
  background: transparent;
  color: var(--xl-accent);
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  padding: 0;
  text-decoration: underline;
}

.dg-stage {
  margin: 0;
  border-radius: 20px;
  padding: 12px;
  border: 1px solid var(--xl-border-strong);
  background: var(--xl-glass);
  backdrop-filter: blur(22px) saturate(180%);
  -webkit-backdrop-filter: blur(22px) saturate(180%);
  box-shadow: var(--xl-shadow-float), var(--xl-glass-edge);
}

.dg-frame {
  border-radius: 12px;
  overflow: hidden;
  border: 1px solid var(--xl-border);
  background: var(--xl-canvas);
}

.dg-img {
  display: block;
  width: 100%;
  height: auto;
}

.dg-caption {
  padding: 10px 6px 2px;
  font-size: 12.5px;
  color: var(--xl-text-muted);
  text-align: center;
}

.dg-cards {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 14px;
}

@media (max-width: 960px) {
  .dg-cards {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 600px) {
  .dg-cards {
    grid-template-columns: 1fr;
  }
}

.dg-card {
  padding: 18px;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 10px;
}

.dg-card-title {
  margin: 0;
  font-size: 15.5px;
  font-weight: 650;
  letter-spacing: -0.015em;
  color: var(--xl-text-bright);
  border: none !important;
  padding: 0 !important;
}

.dg-card-desc {
  margin: 0;
  font-size: 13.5px;
  line-height: 1.6;
  color: var(--xl-text-secondary);
}
</style>
