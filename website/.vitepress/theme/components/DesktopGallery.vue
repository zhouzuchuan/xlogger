<script setup lang="ts">
import { computed, ref } from 'vue'
import { withBase } from 'vitepress'

const previewTheme = ref<'dark' | 'light'>('dark')

const lightSrc = withBase('/images/desktop-light.png')
const darkSrc = withBase('/images/desktop-dark.png')

const currentSrc = computed(() => (previewTheme.value === 'dark' ? darkSrc : lightSrc))
const currentAlt = computed(() =>
  previewTheme.value === 'dark'
    ? 'XLogger Desktop 深色外观实机截图：竖向时间轴、离边悬浮变色预览导轨与停靠详情面板'
    : 'XLogger Desktop 浅色外观实机截图：竖向时间轴、离边悬浮变色预览导轨与停靠详情面板',
)

const CAPABILITIES = [
  {
    tone: '#2997ff',
    title: '竖向时间轴与毫秒对齐',
    desc: '等宽数字与 5 色语义胶囊呈现事件流，支持毫秒级时间窗筛选与重复折叠。',
  },
  {
    tone: '#5ac8fa',
    title: '单 traceId 调用链连线',
    desc: '点击任意日志即高亮跨进程整链，实时计算总耗时与步间耗时差，并兼容历史 v1 日志。',
  },
  {
    tone: '#ffd60a',
    title: '离边悬浮变色预览导轨',
    desc: '右侧密度导轨实时标记错误与告警热区，拖动浮现毛玻璃时间胶囊，百万行一秒定位。',
  },
  {
    tone: '#30d158',
    title: 'SQLite 本地索引 & Live Tail',
    desc: '拖入 .xlog / .xlogz / ZIP 秒建本地索引，也可实时监听目录变化持续滚动排查。',
  },
  {
    tone: '#bf5af2',
    title: '.dmp 崩溃转储解码',
    desc: '直接解析 Minidump 摘要，配置 minidump-stackwalk 与符号源即可还原原生堆栈。',
  },
  {
    tone: '#ff453a',
    title: '100% 离线隐私安全',
    desc: '导入、检索、书签与导出全在本机完成，无需搭建后端，敏感业务日志绝不出网。',
  },
] as const
</script>

<template>
  <div class="dg">
    <!-- Apple Dark Segmented Control -->
    <div class="dg-controls">
      <div
        class="dg-seg"
        role="group"
        aria-label="切换 Desktop 外观预览"
        :style="{ '--seg-idx': previewTheme === 'dark' ? 0 : 1 }"
      >
        <span class="dg-seg-thumb" aria-hidden="true" />
        <button
          type="button"
          class="dg-seg-btn xl-pressable"
          :class="{ 'is-active': previewTheme === 'dark' }"
          :aria-pressed="previewTheme === 'dark'"
          @click="previewTheme = 'dark'"
        >
          深色外观
        </button>
        <button
          type="button"
          class="dg-seg-btn xl-pressable"
          :class="{ 'is-active': previewTheme === 'light' }"
          :aria-pressed="previewTheme === 'light'"
          @click="previewTheme = 'light'"
        >
          浅色外观
        </button>
      </div>
    </div>

    <!-- Floating Cinema Stage with Ambient Glow -->
    <figure class="dg-stage">
      <div class="dg-glow" aria-hidden="true" />
      <div class="dg-frame">
        <img
          :src="currentSrc"
          :alt="currentAlt"
          class="dg-img"
          width="1440"
          height="900"
          loading="eager"
          decoding="sync"
        />
      </div>
      <figcaption class="dg-caption">
        实机运行画面 · 左侧日志集 · 中央竖向时间轴与调用链 · 右侧预览导轨与停靠详情
      </figcaption>
    </figure>

    <!-- 6 Minimalist Apple Bento Capability Cards (22px radius) -->
    <div class="dg-bento">
      <article v-for="item in CAPABILITIES" :key="item.title" class="dg-card">
        <span class="dg-dot" :style="{ background: item.tone }" aria-hidden="true" />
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
  gap: 36px;
}

.dg-controls {
  display: flex;
  justify-content: center;
}

.dg-seg {
  position: relative;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  padding: 4px;
  border-radius: 980px;
  background: rgba(255, 255, 255, 0.08);
  border: 1px solid rgba(255, 255, 255, 0.12);
  width: 248px;
}

.dg-seg-thumb {
  position: absolute;
  top: 4px;
  bottom: 4px;
  left: 4px;
  width: calc((100% - 8px) / 2);
  border-radius: 980px;
  background: #2c2c2e;
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.5), inset 0 1px 0 rgba(255, 255, 255, 0.12);
  transform: translateX(calc(var(--seg-idx, 0) * 100%));
  pointer-events: none;
}

@media (prefers-reduced-motion: no-preference) {
  .dg-seg-thumb {
    transition: transform 260ms var(--xl-ease-apple);
  }
}

.dg-seg-btn {
  position: relative;
  z-index: 1;
  padding: 9px 16px;
  border: none;
  border-radius: 980px;
  background: transparent;
  color: #a1a1a6;
  font-size: 13.5px;
  font-weight: 550;
  cursor: pointer;
}

.dg-seg-btn.is-active {
  color: #f5f5f7;
  font-weight: 600;
}

/* ── Cinema Floating Window ── */
.dg-stage {
  position: relative;
  margin: 0 auto;
  width: 100%;
  max-width: 1080px;
}

.dg-glow {
  position: absolute;
  inset: -32px 6% -20px;
  pointer-events: none;
  background: radial-gradient(65% 58% at 50% 42%, rgba(41, 151, 255, 0.22), rgba(90, 200, 250, 0.08) 48%, transparent 74%);
  filter: blur(28px);
}

.dg-frame {
  position: relative;
  border-radius: 18px;
  overflow: hidden;
  border: 1px solid rgba(255, 255, 255, 0.16);
  background: #0d0d0f;
  box-shadow:
    0 40px 100px -16px rgba(0, 0, 0, 0.9),
    0 0 0 0.5px rgba(255, 255, 255, 0.12);
}

@media (max-width: 640px) {
  .dg-frame {
    border-radius: 12px;
  }
}

.dg-img {
  display: block;
  width: 100%;
  height: auto;
}

.dg-caption {
  position: relative;
  margin-top: 18px;
  text-align: center;
  font-size: 13px;
  color: #86868b;
}

/* ── 6 Minimalist Apple Bento Cards (22px radius) ── */
.dg-bento {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 18px;
  max-width: 1120px;
  margin: 12px auto 0;
  width: 100%;
}

@media (max-width: 960px) {
  .dg-bento {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 600px) {
  .dg-bento {
    grid-template-columns: 1fr;
  }
}

.dg-card {
  padding: 28px 26px;
  border-radius: 22px;
  background: #161617;
  border: 1px solid rgba(255, 255, 255, 0.08);
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.dg-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  margin-bottom: 2px;
}

.dg-card-title {
  margin: 0;
  font-size: 17px;
  font-weight: 650;
  letter-spacing: -0.018em;
  color: #f5f5f7;
  border: none !important;
  padding: 0 !important;
}

.dg-card-desc {
  margin: 0;
  font-size: 14px;
  line-height: 1.58;
  color: #a1a1a6;
}
</style>
