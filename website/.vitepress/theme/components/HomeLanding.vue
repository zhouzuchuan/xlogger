<script setup lang="ts">
import { computed, ref } from 'vue'
import { useData, withBase } from 'vitepress'
import { useScrollReveal } from '../composables/useScrollReveal'
import V2LogComparator from './V2LogComparator.vue'
import SdkQuickstartTabs from './SdkQuickstartTabs.vue'
import DesktopGallery from './DesktopGallery.vue'

const { isDark } = useData()
const homeRef = ref<HTMLElement | null>(null)
useScrollReveal(homeRef)

const downloadHref = withBase('/download/')
const usageHref = withBase('/docs/usage')
const docsHref = withBase('/docs/')

const heroLightSrc = withBase('/images/desktop-light.png')
const heroDarkSrc = withBase('/images/desktop-dark.png')
const heroImageSrc = computed(() => (isDark.value ? heroDarkSrc : heroLightSrc))
const heroImageAlt = computed(() =>
  isDark.value
    ? 'XLogger Desktop 深色外观实机界面：左侧日志集、中央竖向时间轴与调用链连线、右侧预览导轨与详情面板'
    : 'XLogger Desktop 浅色外观实机界面：左侧日志集、中央竖向时间轴与调用链连线、右侧预览导轨与详情面板',
)

const BENTO_METRICS = [
  {
    value: '9 字段',
    label: 'Schema v2',
    desc: '紧凑 NDJSON 短键协议，体积更小、零解析歧义。',
  },
  {
    value: '3 端适配',
    label: 'core / electron / react-native',
    desc: '三款官方包统一写入格式，跨进程无缝串链。',
  },
  {
    value: '0 依赖',
    label: '/pure 入口',
    desc: '严禁引入 node:* 模块，浏览器与渲染层直接可用。',
  },
  {
    value: '100% 离线',
    label: '本地 SQLite',
    desc: '大文件与压缩包秒建索引，业务日志绝不离开设备。',
  },
]

const BEFORE_ITEMS = [
  {
    title: '多行错位，文本检索失效',
    desc: 'console.log 与异常堆栈折成几十行，正则 grep 频频漏掉上下文，复制给同事也难以还原现场。',
  },
  {
    title: '并发与跨进程彻底断链',
    desc: '多路请求交错落盘，从界面交互、网络重试到主进程执行，只能靠人肉拼时间戳猜测因果。',
  },
  {
    title: '大文件一打开就卡死',
    desc: '数百 MB 的现场日志与 gzip 归档拖进文本编辑器瞬间无响应，重复心跳还把关键错误淹没。',
  },
]

const AFTER_ITEMS = [
  {
    title: 'Schema v2 九字段单行结构化',
    desc: '默认短键 v / t / l / m / msg + e / sc / tid / d，保留完整对象与换行，机器秒索引、人眼一眼读懂。',
  },
  {
    title: '单一 traceId 跨模块自动串链',
    desc: 'Node / Electron 通过 AsyncLocalStorage 自动透传，Web / RN 显式传 tid；Desktop 一键高亮链路并实时算耗时。',
  },
  {
    title: '离线 SQLite 引擎 + 重复自动合并',
    desc: '无 tid 重复日志按 cnt / gap / at 自动折叠防刷屏；拖入 .xlog / .xlogz / .dmp 本地秒开。',
  },
]

const OFFICIAL_PACKAGES = [
  { name: 'Node.js 服务端', pkg: '@xlogger/core', note: 'AsyncLocalStorage 自动透传 traceId' },
  { name: 'Web / 渲染层', pkg: '@xlogger/core/pure', note: '零 node:* 依赖 · 显式传 tid' },
  { name: 'Electron 客户端', pkg: '@xlogger/adapter-electron', note: '主进程 Hub · IPC & Worker 汇聚' },
  { name: 'React Native', pkg: '@xlogger/adapter-react-native', note: '注入宿主 fs · 自动轮转清理' },
]

const DESKTOP_PILLARS = [
  { label: 'SQLite 本地索引', desc: '秒开大文件与 .xlogz 压缩包' },
  { label: '竖向时间轴与导轨', desc: '5 色语义胶囊与离边悬浮预览定位' },
  { label: 'Live Tail 实时监听', desc: '跟随本地日志目录持续滚动排查' },
  { label: '.dmp 崩溃解码', desc: 'Minidump 摘要与符号源堆栈还原' },
]
</script>

<template>
  <div ref="homeRef" class="xl-home">
    <!-- Band 1｜居中电影级 Hero + 客户端首屏主视觉直出 -->
    <section class="hero-band">
      <div class="hero-ambient" aria-hidden="true" />
      <div class="xl-shell-wide hero-inner">
        <p class="hero-eyebrow">XLogger · Schema v2</p>

        <h1 class="hero-title">
          一条 <span class="hero-gradient xl-mono">traceId</span>，<br />
          把全端日志串成时间轴。
        </h1>

        <p class="hero-subtitle">
          面向 Node.js、Electron、React Native 与 Web 的轻量结构化日志 SDK，搭配 100% 离线桌面分析工具
          XLogger Desktop。
        </p>

        <div class="hero-actions">
          <a class="xl-btn xl-btn-primary" :href="downloadHref">下载 Desktop</a>
          <a class="xl-btn xl-btn-link" :href="usageHref">
            <span>5 分钟上手 SDK</span>
            <span class="xl-chevron" aria-hidden="true">›</span>
          </a>
        </div>

        <figure class="hero-visual">
          <div class="hero-window">
            <img
              :src="heroImageSrc"
              :alt="heroImageAlt"
              class="hero-img"
              width="1440"
              height="900"
              loading="eager"
              decoding="sync"
              fetchpriority="high"
            />
          </div>
        </figure>
      </div>
    </section>

    <!-- Band 2｜Apple Bento 核心指标 + Before / After 痛点对比 -->
    <section class="xl-band xl-band-alt" aria-labelledby="metrics-heading">
      <div class="xl-shell">
        <header class="xl-section-header" data-reveal>
          <p class="xl-eyebrow">设计哲学</p>
          <h2 id="metrics-heading" class="xl-section-title">为排查而生的 9 字段协议。</h2>
          <p class="xl-section-lead">
            日志真正的成本不在写入，而在事故发生后的十分钟。精简协议、统一串链、离线秒查。
          </p>
        </header>

        <div class="bento-metrics" data-reveal>
          <article v-for="metric in BENTO_METRICS" :key="metric.label" class="metric-card">
            <div class="metric-value">{{ metric.value }}</div>
            <div class="metric-label xl-mono">{{ metric.label }}</div>
            <p class="metric-desc">{{ metric.desc }}</p>
          </article>
        </div>

        <div class="ba-grid" data-reveal>
          <article class="ba-card ba-before">
            <header class="ba-head">
              <span class="ba-dot ba-dot-before" aria-hidden="true" />
              <h3>传统 console.log 与纯文本</h3>
            </header>
            <ul class="ba-list">
              <li v-for="item in BEFORE_ITEMS" :key="item.title">
                <strong>{{ item.title }}</strong>
                <p>{{ item.desc }}</p>
              </li>
            </ul>
          </article>

          <article class="ba-card ba-after">
            <header class="ba-head">
              <span class="ba-dot ba-dot-after" aria-hidden="true" />
              <h3>XLogger v2 + 离线 Desktop</h3>
            </header>
            <ul class="ba-list">
              <li v-for="item in AFTER_ITEMS" :key="item.title">
                <strong>{{ item.title }}</strong>
                <p>{{ item.desc }}</p>
              </li>
            </ul>
          </article>
        </div>
      </div>
    </section>

    <!-- Band 3｜全链路工作原理 + 互动「v2 短键日志 ↔ Desktop 解析视图」对照器 -->
    <section class="xl-band" aria-labelledby="pipeline-heading">
      <div class="xl-shell">
        <header class="xl-section-header" data-reveal>
          <p class="xl-eyebrow">全链路工作原理</p>
          <h2 id="pipeline-heading" class="xl-section-title">三包统一产出，一键还原现场。</h2>
          <p class="xl-section-lead">
            无需搭建 ELK 或上报云端。三款官方包按统一协议输出本地日志，拖入 Desktop 即可秒查时间轴。
          </p>
        </header>

        <div class="pipe-grid" data-reveal>
          <div class="pipe-col">
            <div class="pipe-col-label">01 · 全端 SDK 写入</div>
            <div class="pipe-stack">
              <div v-for="src in OFFICIAL_PACKAGES" :key="src.pkg" class="pipe-card">
                <div class="pipe-card-title">{{ src.name }}</div>
                <code class="pipe-card-pkg xl-mono">{{ src.pkg }}</code>
                <p class="pipe-card-note">{{ src.note }}</p>
              </div>
            </div>
          </div>

          <div class="pipe-connector" aria-hidden="true">
            <span class="pipe-arrow">›</span>
          </div>

          <div class="pipe-col">
            <div class="pipe-col-label">02 · Schema v2 统一产物</div>
            <div class="pipe-hub">
              <div class="pipe-hub-exts xl-mono">
                <span>.xlog</span>
                <span>.xlogz</span>
                <span>.dmp</span>
              </div>
              <h3 class="pipe-hub-title">9 字段开放协议</h3>
              <p class="pipe-hub-desc">
                核心短键 <code>v / t / l / m / msg / e / sc / tid / d</code>，支持批量缓冲、无 tid 相邻合并（<code>cnt / gap / at</code>）与 <code>sanitize</code> 就地脱敏。
              </p>
              <div class="pipe-hub-sample xl-mono">
                {"v":2,"t":1735539728100,"l":"E","m":"PAY","tid":"7f34f8cb…","msg":"扣款超时"}
              </div>
            </div>
          </div>

          <div class="pipe-connector" aria-hidden="true">
            <span class="pipe-arrow">›</span>
          </div>

          <div class="pipe-col">
            <div class="pipe-col-label">03 · 离线 Desktop 分析</div>
            <div class="pipe-stack">
              <div v-for="pillar in DESKTOP_PILLARS" :key="pillar.label" class="pipe-card">
                <div class="pipe-card-title">{{ pillar.label }}</div>
                <p class="pipe-card-note">{{ pillar.desc }}</p>
              </div>
            </div>
          </div>
        </div>

        <div class="comparator-wrap" data-reveal>
          <div class="comparator-intro">
            <h3 class="comparator-title">v2 短键日志 ↔ Desktop 解析视图</h3>
            <p class="comparator-sub">切换三个真实场景，悬停或点击任意行，实时查看同 traceId 链路联动。</p>
          </div>
          <V2LogComparator />
        </div>
      </div>
    </section>

    <!-- Band 4｜15 行接入 4 端 SDK -->
    <section class="xl-band xl-band-alt" aria-labelledby="quickstart-heading">
      <div class="xl-shell">
        <header class="xl-section-header" data-reveal>
          <p class="xl-eyebrow">极速接入</p>
          <h2 id="quickstart-heading" class="xl-section-title">15 行代码，覆盖四端。</h2>
          <p class="xl-section-lead">
            Node.js、Electron、React Native 与 Web 共享同一套 Schema v2 心智模型，复制即用。
          </p>
        </header>

        <div data-reveal>
          <SdkQuickstartTabs />
        </div>

        <div class="quickstart-foot" data-reveal>
          <a class="xl-btn xl-btn-link" :href="usageHref">
            <span>阅读完整 SDK 接入指南</span>
            <span class="xl-chevron" aria-hidden="true">›</span>
          </a>
        </div>
      </div>
    </section>

    <!-- Band 5｜Desktop 沉浸式深色影院画廊（始终暗夜剧场） -->
    <section class="xl-band xl-band-cinema" aria-labelledby="desktop-heading">
      <div class="xl-shell-wide">
        <header class="xl-section-header cinema-header" data-reveal>
          <p class="xl-eyebrow cinema-eyebrow">XLogger Desktop</p>
          <h2 id="desktop-heading" class="xl-section-title cinema-title">为高频排查，打磨每一像素。</h2>
          <p class="xl-section-lead cinema-lead">
            原生亮暗双外观、竖向时间轴连线、离边悬浮预览导轨与 .dmp 崩溃解码，全部离线运行于本机。
          </p>
        </header>

        <div data-reveal>
          <DesktopGallery />
        </div>
      </div>
    </section>

    <!-- Band 6｜极简底部收口 CTA -->
    <section class="xl-band xl-band-closing" aria-labelledby="closing-heading">
      <div class="xl-shell closing-inner" data-reveal>
        <h2 id="closing-heading" class="closing-title">把日志分析，交回本地。</h2>
        <p class="closing-sub">XLogger Desktop 免费离线使用，全端 SDK 基于 MIT 协议开源。</p>
        <div class="closing-actions">
          <a class="xl-btn xl-btn-primary" :href="downloadHref">下载 Desktop</a>
          <a class="xl-btn xl-btn-link" :href="docsHref">
            <span>浏览文档中心</span>
            <span class="xl-chevron" aria-hidden="true">›</span>
          </a>
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.xl-home {
  overflow-x: clip;
}

/* ── Band 1: Centered Cinematic Hero ── */
.hero-band {
  position: relative;
  width: 100%;
  background: var(--xl-canvas);
  padding: 88px 0 96px;
}

@media (max-width: 768px) {
  .hero-band {
    padding: 56px 0 64px;
  }
}

.hero-ambient {
  position: absolute;
  inset: 0 0 auto;
  height: 520px;
  pointer-events: none;
  background: radial-gradient(60% 52% at 50% 6%, rgba(0, 113, 227, 0.08), transparent 72%);
}

:global(html.dark) .hero-ambient {
  background: radial-gradient(60% 52% at 50% 10%, rgba(41, 151, 255, 0.14), transparent 72%);
}

.hero-inner {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
}

.hero-eyebrow {
  margin: 0 0 16px;
  font-size: 14px;
  font-weight: 600;
  letter-spacing: 0.015em;
  color: var(--xl-link);
}

.hero-title {
  margin: 0;
  max-width: 900px;
  font-size: clamp(40px, 6vw, 72px);
  font-weight: 700;
  line-height: 1.06;
  letter-spacing: -0.035em;
  color: var(--xl-text-bright);
}

.hero-gradient {
  background: var(--xl-display-gradient);
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
}

.hero-subtitle {
  margin: 22px auto 0;
  max-width: 620px;
  font-size: clamp(17px, 1.8vw, 21px);
  line-height: 1.48;
  letter-spacing: -0.012em;
  color: var(--xl-text-secondary);
}

.hero-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 12px;
  margin-top: 30px;
}

.hero-visual {
  width: 100%;
  max-width: 1080px;
  margin: 56px auto 0;
}

@media (max-width: 768px) {
  .hero-visual {
    margin-top: 36px;
  }
}

.hero-window {
  border-radius: 18px;
  overflow: hidden;
  border: 1px solid var(--xl-border);
  background: var(--xl-elevated);
  box-shadow: var(--xl-shadow-float);
}

@media (max-width: 640px) {
  .hero-window {
    border-radius: 12px;
  }
}

.hero-img {
  display: block;
  width: 100%;
  height: auto;
}

/* ── Band 2: Apple Bento Metrics + Before / After ── */
.bento-metrics {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 18px;
}

@media (max-width: 960px) {
  .bento-metrics {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 560px) {
  .bento-metrics {
    grid-template-columns: 1fr;
  }
}

.metric-card {
  padding: 28px 26px;
  border-radius: 24px;
  background: var(--xl-elevated);
  box-shadow: var(--xl-shadow-sm);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.metric-value {
  font-size: clamp(28px, 2.75vw, 38px);
  font-weight: 700;
  line-height: 1.1;
  letter-spacing: -0.03em;
  white-space: nowrap;
  background: var(--xl-display-gradient);
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
}

.metric-label {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--xl-text-bright);
  line-height: 1.4;
}

.metric-desc {
  margin: 4px 0 0;
  font-size: 14px;
  line-height: 1.55;
  color: var(--xl-text-secondary);
}

.ba-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 20px;
  margin-top: 24px;
}

@media (max-width: 820px) {
  .ba-grid {
    grid-template-columns: 1fr;
  }
}

.ba-card {
  padding: 36px 34px;
  border-radius: 24px;
}

@media (max-width: 640px) {
  .ba-card {
    padding: 26px 22px;
  }
}

.ba-before {
  background: rgba(0, 0, 0, 0.03);
}

:global(html.dark) .ba-before {
  background: #161618;
}

.ba-after {
  background: var(--xl-elevated);
  box-shadow: var(--xl-shadow-md);
}

.ba-head {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 24px;
}

.ba-dot {
  width: 9px;
  height: 9px;
  border-radius: 50%;
  flex-shrink: 0;
}

.ba-dot-before {
  background: var(--xl-text-muted);
}

.ba-dot-after {
  background: var(--xl-accent);
}

.ba-head h3 {
  margin: 0;
  font-size: 20px;
  font-weight: 650;
  letter-spacing: -0.02em;
  color: var(--xl-text-bright);
  border: none !important;
  padding: 0 !important;
}

.ba-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.ba-list li {
  padding-top: 18px;
  border-top: 1px solid var(--xl-border);
}

.ba-list li:first-child {
  padding-top: 0;
  border-top: none;
}

.ba-list strong {
  display: block;
  font-size: 15.5px;
  font-weight: 600;
  letter-spacing: -0.01em;
  color: var(--xl-text-bright);
  margin-bottom: 6px;
}

.ba-list p {
  margin: 0;
  font-size: 14.5px;
  line-height: 1.6;
  color: var(--xl-text-secondary);
}

/* ── Band 3: 3-Column Horizontal Architecture + Comparator ── */
.pipe-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 28px minmax(0, 1.12fr) 28px minmax(0, 1fr);
  align-items: center;
  gap: 12px;
}

@media (max-width: 980px) {
  .pipe-grid {
    grid-template-columns: 1fr;
    gap: 18px;
  }
  .pipe-connector {
    transform: rotate(90deg);
    padding: 0;
  }
}

.pipe-col {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.pipe-col-label {
  font-size: 12.5px;
  font-weight: 600;
  letter-spacing: 0.02em;
  color: var(--xl-text-muted);
}

.pipe-stack {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.pipe-card {
  padding: 16px 18px;
  border-radius: 18px;
  background: var(--xl-band-alt);
}

.pipe-card-title {
  font-size: 15px;
  font-weight: 600;
  letter-spacing: -0.01em;
  color: var(--xl-text-bright);
}

.pipe-card-pkg {
  display: inline-block;
  margin-top: 6px;
  font-size: 12px;
  color: var(--xl-link);
  background: var(--xl-accent-soft);
  padding: 2px 8px;
  border-radius: 6px;
}

.pipe-card-note {
  margin: 6px 0 0;
  font-size: 13px;
  line-height: 1.5;
  color: var(--xl-text-secondary);
}

.pipe-connector {
  display: flex;
  align-items: center;
  justify-content: center;
  padding-top: 22px;
}

.pipe-arrow {
  font-size: 26px;
  font-weight: 300;
  color: var(--xl-text-muted);
  line-height: 1;
}

.pipe-hub {
  padding: 28px 26px;
  border-radius: 24px;
  background: var(--xl-band-alt);
  border: 1px solid var(--xl-border);
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.pipe-hub-exts {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.pipe-hub-exts span {
  font-size: 12px;
  font-weight: 600;
  padding: 3px 10px;
  border-radius: 999px;
  background: var(--xl-elevated);
  color: var(--xl-text-bright);
  box-shadow: var(--xl-shadow-sm);
}

.pipe-hub-title {
  margin: 0;
  font-size: 21px;
  font-weight: 700;
  letter-spacing: -0.02em;
  color: var(--xl-text-bright);
  border: none !important;
  padding: 0 !important;
}

.pipe-hub-desc {
  margin: 0;
  font-size: 14px;
  line-height: 1.62;
  color: var(--xl-text-secondary);
}

.pipe-hub-sample {
  color-scheme: only dark;
  padding: 12px 14px;
  border-radius: 12px;
  background: #161618;
  color: #e5e5ea;
  font-size: 11.5px;
  line-height: 1.55;
  word-break: break-all;
}

.comparator-wrap {
  margin-top: 72px;
  padding-top: 64px;
  border-top: 1px solid var(--xl-border);
}

.comparator-intro {
  text-align: center;
  margin-bottom: 32px;
}

.comparator-title {
  margin: 0 0 10px;
  font-size: clamp(24px, 3vw, 34px);
  font-weight: 700;
  letter-spacing: -0.025em;
  color: var(--xl-text-bright);
  border: none !important;
  padding: 0 !important;
}

.comparator-sub {
  margin: 0;
  font-size: 16px;
  color: var(--xl-text-secondary);
}

/* ── Band 4: Quickstart Footer ── */
.quickstart-foot {
  margin-top: 28px;
  text-align: center;
}

/* ── Band 5: Dark Cinema Gallery Header Overrides ── */
.cinema-eyebrow {
  color: #2997ff;
}

.cinema-title {
  color: #f5f5f7;
}

.cinema-lead {
  color: #a1a1a6;
}

/* ── Band 6: Closing CTA ── */
.xl-band-closing {
  background: var(--xl-canvas);
  padding: 112px 0;
}

:global(html.dark) .xl-band-closing {
  background: #111113;
}

@media (max-width: 768px) {
  .xl-band-closing {
    padding: 80px 0;
  }
}

.closing-inner {
  text-align: center;
  max-width: 680px;
}

.closing-title {
  margin: 0;
  font-size: clamp(32px, 4.4vw, 56px);
  font-weight: 700;
  line-height: 1.08;
  letter-spacing: -0.03em;
  color: var(--xl-text-bright);
  border: none !important;
  padding: 0 !important;
}

.closing-sub {
  margin: 18px 0 0;
  font-size: clamp(17px, 1.8vw, 19px);
  line-height: 1.5;
  color: var(--xl-text-secondary);
}

.closing-actions {
  margin-top: 30px;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 12px;
}
</style>
