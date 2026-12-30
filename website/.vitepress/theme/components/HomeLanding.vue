<script setup lang="ts">
import { withBase } from 'vitepress'
import V2LogComparator from './V2LogComparator.vue'
import SdkQuickstartTabs from './SdkQuickstartTabs.vue'
import DesktopGallery from './DesktopGallery.vue'

const downloadHref = withBase('/download/')
const usageHref = withBase('/docs/usage')
const docsHref = withBase('/docs/')

const BEFORE_ITEMS = [
  {
    title: '多行错位，文本检索失效',
    desc: 'console.log 与异常堆栈折成几十行，正则 grep 经常漏掉上下文，复制给同事也难以复现现场。',
  },
  {
    title: '并发与跨进程彻底断链',
    desc: '多个请求交错写入同一文件，从界面点击到网络重试再到主进程落盘，只能靠人肉拼时间猜因果。',
  },
  {
    title: '大文件一打开就卡死',
    desc: '动辄几百 MB 的现场日志和 gzip 归档拖进文本编辑器瞬间无响应，重复心跳还把有效错误淹没。',
  },
]

const AFTER_ITEMS = [
  {
    title: 'Schema v2 九字段紧凑单行',
    desc: '默认 NDJSON 短键（v/t/l/m/msg + e/sc/tid/d），保留真实换行与结构化对象，体积更小、零解析歧义。',
  },
  {
    title: '单一 traceId 跨文件串链',
    desc: 'Node / Electron 通过 AsyncLocalStorage 自动透传，Web / RN 显式传递 tid；Desktop 一键高亮整条链路并实时算耗时。',
  },
  {
    title: '离线 SQLite 引擎 + 重复合并',
    desc: '无 tid 重复日志自动按 cnt / gap / at 折叠防刷屏；拖入 .xlog / .xlogz / .dmp 本地秒建索引，100% 离线隐私。',
  },
]

const SOURCES = [
  { name: 'Web / 渲染层', pkg: '@xlogger/core/pure', note: '零 node:* 依赖 · 显式传 tid' },
  { name: 'React Native', pkg: '@xlogger/adapter-react-native', note: '注入宿主 fs · 自动轮转清理' },
  { name: 'Electron', pkg: '@xlogger/adapter-electron', note: '主进程 Hub · IPC & Worker 汇聚' },
  { name: 'Node.js 服务', pkg: '@xlogger/core', note: 'AsyncLocalStorage 自动串链' },
]

const DESKTOP_PILLARS = [
  { label: 'SQLite 本地索引', desc: '秒开大文件与 .xlogz 压缩包' },
  { label: '竖向时间轴 + 预览导轨', desc: '5 色语义胶囊与离边悬浮变色定位' },
  { label: 'Live Tail 实时监听', desc: '跟随本地日志目录持续滚动排查' },
  { label: '.dmp 崩溃解码', desc: 'Minidump 摘要与符号源堆栈还原' },
]
</script>

<template>
  <div class="xl-home">
    <!-- 1. Hero 首屏 -->
    <section class="hero">
      <div class="hero-glow" aria-hidden="true" />
      <div class="xl-shell hero-inner">
        <div class="xl-eyebrow">
          <span class="hero-dot" aria-hidden="true" />
          <span>Schema v2 · JS / TS 全端结构化日志 + 离线桌面端</span>
        </div>

        <h1 class="hero-title">
          一条高熵 <span class="hero-accent xl-mono">traceId</span>，<br />
          把全端日志串成可秒查的时间轴。
        </h1>

        <p class="hero-subtitle">
          XLogger 是一套面向 Node.js、Electron、React Native 与 Web 的轻量结构化日志 SDK，搭配原生质感的免费离线桌面分析工具
          <strong>XLogger Desktop</strong>，让问题排查告别满屏散乱的 <code>console.log</code>。
        </p>

        <div class="hero-actions">
          <a class="xl-btn xl-btn-primary" :href="downloadHref">下载 Desktop 客户端</a>
          <a class="xl-btn xl-btn-secondary" :href="usageHref">5 分钟上手 SDK</a>
        </div>

        <div class="hero-pills" aria-label="核心特性与 5 色日志语义">
          <span class="xl-pill xl-pill-info">INFO</span>
          <span class="xl-pill xl-pill-warn">WARN</span>
          <span class="xl-pill xl-pill-error">ERROR</span>
          <span class="xl-pill xl-pill-mark">MARK</span>
          <span class="xl-pill xl-pill-crash">CRASH</span>
          <span class="hero-sep" aria-hidden="true" />
          <span class="hero-stat xl-mono">9 字段 Schema v2</span>
          <span class="hero-stat xl-mono">100% 本地离线</span>
          <span class="hero-stat xl-mono">MIT 开源</span>
        </div>
      </div>
    </section>

    <!-- 2. 痛点对比区（Before vs After） -->
    <section class="xl-section xl-band-soft" aria-labelledby="compare-heading">
      <div class="xl-shell">
        <div class="xl-eyebrow">为什么需要 XLogger</div>
        <h2 id="compare-heading" class="xl-section-title">告别断链与卡顿，从写入第一行就开始为排查设计</h2>
        <p class="xl-section-lead">
          日志真正的成本不在写入，而在事故发生后的 10 分钟内能否还原上下文。XLogger 把协议精简到 9 个字段，让机器秒索引、人眼一眼看懂。
        </p>

        <div class="ba-grid">
          <article class="ba-card ba-before xl-surface-card">
            <header class="ba-head">
              <span class="xl-pill xl-pill-error">BEFORE</span>
              <h3>传统 console.log 与纯文本日志</h3>
            </header>
            <ul class="ba-list">
              <li v-for="item in BEFORE_ITEMS" :key="item.title">
                <strong>{{ item.title }}</strong>
                <p>{{ item.desc }}</p>
              </li>
            </ul>
          </article>

          <article class="ba-card ba-after xl-glass-card">
            <header class="ba-head">
              <span class="xl-pill xl-pill-info">AFTER</span>
              <h3>XLogger Schema v2 + 离线 Desktop</h3>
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

    <!-- 3. 全链路工作原理图 -->
    <section class="xl-section" aria-labelledby="pipeline-heading">
      <div class="xl-shell">
        <div class="xl-eyebrow">全链路工作原理</div>
        <h2 id="pipeline-heading" class="xl-section-title">四端统一产出 Schema v2，同一款桌面端离线通吃</h2>
        <p class="xl-section-lead">
          无需搭建 ELK 或上报云端。应用在本地按统一协议输出 <code>.xlog</code> / <code>.xlogz</code> 与崩溃 <code>.dmp</code>，拖入 XLogger Desktop 即刻开始排查。
        </p>

        <div class="pipe-grid">
          <div class="pipe-col">
            <div class="pipe-col-label">1. 全端 SDK 写入</div>
            <div class="pipe-stack">
              <div v-for="src in SOURCES" :key="src.name" class="pipe-node xl-surface-card">
                <div class="pipe-node-title">{{ src.name }}</div>
                <code class="pipe-node-pkg xl-mono">{{ src.pkg }}</code>
                <div class="pipe-node-note">{{ src.note }}</div>
              </div>
            </div>
          </div>

          <div class="pipe-arrow" aria-hidden="true">→</div>

          <div class="pipe-col pipe-center">
            <div class="pipe-col-label">2. 统一日志与崩溃产物</div>
            <div class="pipe-hub xl-glass-card">
              <div class="pipe-hub-badges">
                <span class="xl-pill xl-pill-info">.xlog</span>
                <span class="xl-pill xl-pill-mark">.xlogz</span>
                <span class="xl-pill xl-pill-crash">.dmp</span>
              </div>
              <h3 class="pipe-hub-title">Schema v2 开放协议</h3>
              <p class="pipe-hub-desc">
                9 个核心短键字段（<code>v / t / l / m / msg / e / sc / tid / d</code>），支持缓冲批量写入、相邻重复合并（<code>cnt / gap / at</code>）与 <code>sanitize</code> 就地脱敏。
              </p>
              <div class="pipe-hub-code xl-mono">
                {"v":2,"t":1735539728100,"l":"E","m":"PAY","tid":"7f34f8cb…","msg":"扣款超时"}
              </div>
            </div>
          </div>

          <div class="pipe-arrow" aria-hidden="true">→</div>

          <div class="pipe-col">
            <div class="pipe-col-label">3. XLogger Desktop 离线分析</div>
            <div class="pipe-stack">
              <div v-for="pillar in DESKTOP_PILLARS" :key="pillar.label" class="pipe-node xl-surface-card">
                <div class="pipe-node-title">{{ pillar.label }}</div>
                <div class="pipe-node-note">{{ pillar.desc }}</div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>

    <!-- 4. 互动组件 1：v2 短键原始日志 ↔ Desktop 解析视图 -->
    <section class="xl-section xl-band-soft" aria-labelledby="comparator-heading">
      <div class="xl-shell">
        <div class="xl-eyebrow">实时交互体验</div>
        <h2 id="comparator-heading" class="xl-section-title">v2 短键原始日志 ↔ Desktop 解析视图</h2>
        <p class="xl-section-lead">
          切换三个真实生产场景，悬停或点击任意一行，直观感受紧凑的 Schema v2 NDJSON 如何在 XLogger Desktop 中还原为清晰的时间轴与调用链。
        </p>

        <div class="section-body">
          <V2LogComparator />
        </div>
      </div>
    </section>

    <!-- 5. 4 端 SDK 极速上手代码切换 -->
    <section class="xl-section" aria-labelledby="quickstart-heading">
      <div class="xl-shell">
        <div class="xl-eyebrow">极速接入</div>
        <h2 id="quickstart-heading" class="xl-section-title">15 行以内，接入 Node / Electron / RN / Web</h2>
        <p class="xl-section-lead">
          同一套 Schema v2 心智模型覆盖桌面、服务端、移动端与浏览器。复制下方代码即可开始输出标准 <code>.xlog</code> 日志。
        </p>

        <div class="section-body">
          <SdkQuickstartTabs />
        </div>

        <div class="quickstart-foot">
          <a class="xl-inline-link" :href="usageHref">阅读完整 SDK 接入指南（缓冲、脱敏、多进程与刷盘策略）→</a>
        </div>
      </div>
    </section>

    <!-- 6. 互动组件 2：Desktop 亮 / 暗双主题能力画廊 -->
    <section class="xl-section xl-band-soft" aria-labelledby="desktop-heading">
      <div class="xl-shell">
        <div class="xl-eyebrow">XLogger Desktop</div>
        <h2 id="desktop-heading" class="xl-section-title">原生亮暗毛玻璃体验，为高频排查打磨每一像素</h2>
        <p class="xl-section-lead">
          下方为 XLogger Desktop 实机运行画面：自动跟随官网亮/暗主题切换，也可手动预览两种外观，感受时间轴、离边悬浮预览导轨与停靠详情的协同。
        </p>

        <div class="section-body">
          <DesktopGallery />
        </div>

        <div class="closing-cta xl-glass-card">
          <div>
            <h3>准备好用 XLogger 升级你的日志排查体验了吗？</h3>
            <p>客户端完全免费且 100% 本地运行，SDK 基于 MIT 协议开源发布于 npm。</p>
          </div>
          <div class="closing-actions">
            <a class="xl-btn xl-btn-primary" :href="downloadHref">前往下载中心</a>
            <a class="xl-btn xl-btn-secondary" :href="docsHref">浏览文档中心</a>
          </div>
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.xl-home {
  overflow-x: clip;
}

.xl-band-soft {
  background: var(--xl-sidebar);
  border-top: 1px solid var(--xl-border);
  border-bottom: 1px solid var(--xl-border);
}

.section-body {
  margin-top: 28px;
}

/* ── 1. Hero ── */
.hero {
  position: relative;
  padding: 88px 0 76px;
}

@media (max-width: 768px) {
  .hero {
    padding: 56px 0 48px;
  }
}

.hero-glow {
  position: absolute;
  inset: -40px 0 auto;
  height: 460px;
  pointer-events: none;
  background:
    radial-gradient(640px 280px at 28% 20%, var(--xl-hero-glow-1), transparent 70%),
    radial-gradient(520px 260px at 74% 35%, var(--xl-hero-glow-2), transparent 72%);
}

.hero-inner {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
}

.hero-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--xl-accent);
}

.hero-title {
  margin: 4px 0 18px;
  font-size: clamp(2.15rem, 4.8vw, 3.6rem);
  font-weight: 760;
  line-height: 1.12;
  letter-spacing: -0.03em;
  color: var(--xl-text-bright);
  max-width: 860px;
}

.hero-accent {
  color: var(--xl-accent);
}

.hero-subtitle {
  margin: 0;
  max-width: 680px;
  font-size: clamp(1rem, 1.5vw, 1.12rem);
  line-height: 1.7;
  color: var(--xl-text-secondary);
}

.hero-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  margin-top: 28px;
}

.hero-pills {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-top: 30px;
  padding: 10px 14px;
  border-radius: 14px;
  background: var(--xl-glass-subtle);
  border: 1px solid var(--xl-border);
  backdrop-filter: blur(14px) saturate(160%);
  -webkit-backdrop-filter: blur(14px) saturate(160%);
}

.hero-sep {
  width: 1px;
  height: 16px;
  background: var(--xl-border-strong);
  margin-inline: 4px;
}

.hero-stat {
  font-size: 12px;
  color: var(--xl-text-secondary);
  padding: 2px 6px;
}

/* ── 2. Before vs After ── */
.ba-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 18px;
  margin-top: 28px;
}

@media (max-width: 820px) {
  .ba-grid {
    grid-template-columns: 1fr;
  }
}

.ba-card {
  padding: 24px;
}

.ba-after {
  border-color: var(--xl-selected-border);
}

.ba-head {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 18px;
}

.ba-head h3 {
  margin: 0;
  font-size: 17px;
  font-weight: 650;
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
  gap: 14px;
}

.ba-list li {
  padding-top: 14px;
  border-top: 1px solid var(--xl-border);
}

.ba-list li:first-child {
  padding-top: 0;
  border-top: none;
}

.ba-list strong {
  display: block;
  font-size: 14.5px;
  color: var(--xl-text-bright);
  margin-bottom: 4px;
}

.ba-list p {
  margin: 0;
  font-size: 13.5px;
  line-height: 1.6;
  color: var(--xl-text-secondary);
}

/* ── 3. Pipeline ── */
.pipe-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1.15fr) auto minmax(0, 1fr);
  align-items: center;
  gap: 14px;
  margin-top: 28px;
}

@media (max-width: 980px) {
  .pipe-grid {
    grid-template-columns: 1fr;
  }
  .pipe-arrow {
    transform: rotate(90deg);
    justify-self: center;
  }
}

.pipe-col {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.pipe-col-label {
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.03em;
  color: var(--xl-text-muted);
  text-transform: uppercase;
}

.pipe-stack {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.pipe-node {
  padding: 13px 15px;
  border-radius: 13px;
}

.pipe-node-title {
  font-size: 14px;
  font-weight: 650;
  color: var(--xl-text-bright);
}

.pipe-node-pkg {
  display: inline-block;
  margin-top: 4px;
  font-size: 11.5px;
  color: var(--xl-accent);
  background: var(--xl-accent-soft);
  padding: 1px 7px;
  border-radius: 6px;
}

.pipe-node-note {
  margin-top: 4px;
  font-size: 12.5px;
  color: var(--xl-text-secondary);
  line-height: 1.5;
}

.pipe-arrow {
  font-size: 20px;
  font-weight: 600;
  color: var(--xl-accent);
  padding-top: 20px;
}

.pipe-hub {
  padding: 22px;
  border-color: var(--xl-selected-border);
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.pipe-hub-badges {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.pipe-hub-title {
  margin: 0;
  font-size: 18px;
  font-weight: 700;
  color: var(--xl-text-bright);
  border: none !important;
  padding: 0 !important;
}

.pipe-hub-desc {
  margin: 0;
  font-size: 13.5px;
  line-height: 1.65;
  color: var(--xl-text-secondary);
}

.pipe-hub-code {
  padding: 10px 12px;
  border-radius: 10px;
  background: var(--xl-code-bg);
  border: 1px solid var(--xl-border);
  font-size: 11.5px;
  line-height: 1.5;
  color: var(--xl-text);
  word-break: break-all;
}

/* ── 5. Quickstart footer ── */
.quickstart-foot {
  margin-top: 16px;
}

.xl-inline-link {
  font-size: 14px;
  font-weight: 600;
  color: var(--xl-accent);
  text-decoration: none;
}

.xl-inline-link:hover {
  text-decoration: underline;
}

/* ── 6. Closing CTA ── */
.closing-cta {
  margin-top: 32px;
  padding: 26px 28px;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 18px;
}

.closing-cta h3 {
  margin: 0 0 6px;
  font-size: 19px;
  font-weight: 700;
  color: var(--xl-text-bright);
  border: none !important;
  padding: 0 !important;
}

.closing-cta p {
  margin: 0;
  font-size: 14px;
  color: var(--xl-text-secondary);
}

.closing-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
}
</style>
