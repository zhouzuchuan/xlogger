<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useScrollReveal } from '../composables/useScrollReveal'

interface GitHubAsset {
  name: string
  size: number
  browser_download_url: string
  digest?: string | null
}

interface GitHubRelease {
  tag_name: string
  name: string | null
  prerelease: boolean
  published_at: string | null
  html_url: string
  body: string | null
  assets: GitHubAsset[]
}

interface DownloadItem {
  id: string
  platform: 'macos-arm64' | 'win-x64' | 'other'
  title: string
  arch: string
  fileName: string
  sizeLabel: string
  downloadUrl: string
  sha256: string | null
  verifyCmd: string
}

const REPO = 'zhouzuchuan/xlogger'
const RELEASES_PAGE = `https://github.com/${REPO}/releases`
const API_URL = `https://api.github.com/repos/${REPO}/releases?per_page=10`
const CACHE_KEY = 'xlogger:desktop-releases:v1'
const CACHE_TTL_MS = 30 * 60 * 1000

const FALLBACK_RELEASE: GitHubRelease = {
  tag_name: 'desktop-v0.1.0-preview.1',
  name: 'XLogger Desktop 0.1.0 Preview 1',
  prerelease: true,
  published_at: null,
  html_url: `${RELEASES_PAGE}/tag/desktop-v0.1.0-preview.1`,
  body: null,
  assets: [
    {
      name: 'XLogger-0.1.0-arm64.dmg',
      size: 0,
      browser_download_url: `${RELEASES_PAGE}/download/desktop-v0.1.0-preview.1/XLogger-0.1.0-arm64.dmg`,
    },
    {
      name: 'XLogger-0.1.0-win-x64-setup.exe',
      size: 0,
      browser_download_url: `${RELEASES_PAGE}/download/desktop-v0.1.0-preview.1/XLogger-0.1.0-win-x64-setup.exe`,
    },
  ],
}

const dlRef = ref<HTMLElement | null>(null)
useScrollReveal(dlRef)

const loading = ref(true)
const degraded = ref(false)
const release = ref<GitHubRelease>(FALLBACK_RELEASE)
const detectedPlatform = ref<'macos-arm64' | 'win-x64' | 'unknown'>('unknown')
const copiedKey = ref<string | null>(null)
let copiedTimer: ReturnType<typeof setTimeout> | undefined

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '以 Release 附件为准'
  const mb = bytes / (1024 * 1024)
  return mb >= 100 ? `${mb.toFixed(0)} MB` : `${mb.toFixed(1)} MB`
}

function escapeRegExp(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function extractSha256(asset: GitHubAsset, body: string | null): string | null {
  if (typeof asset.digest === 'string' && asset.digest.trim()) {
    const clean = asset.digest.trim().replace(/^sha256:/i, '')
    if (/^[a-f0-9]{64}$/i.test(clean)) return clean.toLowerCase()
  }
  if (!body) return null
  const escaped = escapeRegExp(asset.name)
  const patterns = [
    new RegExp(`([a-f0-9]{64})[\\s*\\|:]+\\\`?${escaped}\\\`?`, 'i'),
    new RegExp(`\\\`?${escaped}\\\`?[^\\n]{0,80}?([a-f0-9]{64})`, 'i'),
  ]
  for (const regex of patterns) {
    const match = body.match(regex)
    if (match?.[1]) return match[1].toLowerCase()
  }
  return null
}

function pickDesktopRelease(list: GitHubRelease[]): GitHubRelease | null {
  if (!Array.isArray(list)) return null
  const desktopTagged = list.find(
    (item) => /^desktop-v/i.test(item.tag_name) && Array.isArray(item.assets) && item.assets.length > 0,
  )
  if (desktopTagged) return desktopTagged
  return list.find((item) => item.assets?.some((a) => /\.(dmg|exe)$/i.test(a.name))) ?? null
}

function detectVisitorPlatform(): 'macos-arm64' | 'win-x64' | 'unknown' {
  if (typeof navigator === 'undefined') return 'unknown'
  const ua = navigator.userAgent || ''
  const platformHint = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform || navigator.platform || ''
  if (/win/i.test(platformHint) || /Windows/i.test(ua)) return 'win-x64'
  if (/mac/i.test(platformHint) || /Macintosh|Mac OS X/i.test(ua)) return 'macos-arm64'
  return 'unknown'
}

const downloads = computed<DownloadItem[]>(() => {
  const current = release.value
  const items: DownloadItem[] = []
  for (const asset of current.assets) {
    const lower = asset.name.toLowerCase()
    if (lower.endsWith('.dmg')) {
      items.push({
        id: asset.name,
        platform: 'macos-arm64',
        title: 'macOS',
        arch: lower.includes('x64') ? 'Intel (x64) · .dmg' : 'Apple Silicon (arm64) · .dmg',
        fileName: asset.name,
        sizeLabel: formatBytes(asset.size),
        downloadUrl: asset.browser_download_url,
        sha256: extractSha256(asset, current.body),
        verifyCmd: `shasum -a 256 ~/Downloads/${asset.name}`,
      })
    } else if (lower.endsWith('.exe')) {
      items.push({
        id: asset.name,
        platform: 'win-x64',
        title: 'Windows',
        arch: 'Windows x64 (NSIS) · .exe',
        fileName: asset.name,
        sizeLabel: formatBytes(asset.size),
        downloadUrl: asset.browser_download_url,
        sha256: extractSha256(asset, current.body),
        verifyCmd: `Get-FileHash "$env:USERPROFILE\\Downloads\\${asset.name}" -Algorithm SHA256`,
      })
    }
  }
  return items.sort((a, b) => {
    if (a.platform === detectedPlatform.value) return -1
    if (b.platform === detectedPlatform.value) return 1
    return 0
  })
})

const recommended = computed(
  () => downloads.value.find((item) => item.platform === detectedPlatform.value) ?? downloads.value[0] ?? null,
)

const publishedDate = computed(() => {
  if (!release.value.published_at) return null
  const date = new Date(release.value.published_at)
  if (Number.isNaN(date.getTime())) return null
  return date.toLocaleDateString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' })
})

async function copyValue(key: string, value: string) {
  if (typeof navigator === 'undefined' || !navigator.clipboard) return
  try {
    await navigator.clipboard.writeText(value)
    copiedKey.value = key
    if (copiedTimer) clearTimeout(copiedTimer)
    copiedTimer = setTimeout(() => {
      copiedKey.value = null
    }, 1800)
  } catch {
    copiedKey.value = null
  }
}

async function loadReleases() {
  loading.value = true
  try {
    const cachedRaw = window.sessionStorage.getItem(CACHE_KEY)
    if (cachedRaw) {
      const cached = JSON.parse(cachedRaw) as { fetchedAt: number; release: GitHubRelease }
      if (cached?.release && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
        release.value = cached.release
        degraded.value = false
        loading.value = false
        return
      }
    }
  } catch {
    // 忽略受限存储环境
  }

  try {
    const res = await fetch(API_URL, {
      headers: { Accept: 'application/vnd.github+json' },
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const data = (await res.json()) as GitHubRelease[]
    const picked = pickDesktopRelease(data)
    if (!picked) throw new Error('No desktop release found')
    release.value = picked
    degraded.value = false
    try {
      window.sessionStorage.setItem(CACHE_KEY, JSON.stringify({ fetchedAt: Date.now(), release: picked }))
    } catch {
      // 忽略缓存写入失败
    }
  } catch {
    degraded.value = true
    release.value = FALLBACK_RELEASE
  } finally {
    loading.value = false
  }
}

onMounted(() => {
  detectedPlatform.value = detectVisitorPlatform()
  void loadReleases()
})
</script>

<template>
  <div ref="dlRef" class="dl">
    <!-- 1. Apple 风格居中头部 -->
    <section class="xl-band dl-hero-band">
      <div class="xl-shell dl-hero">
        <p class="dl-eyebrow">
          <span>XLogger Desktop</span>
          <span class="dl-sep" aria-hidden="true">·</span>
          <span class="xl-mono">{{ release.tag_name }}</span>
          <template v-if="publishedDate">
            <span class="dl-sep" aria-hidden="true">·</span>
            <span>{{ publishedDate }}</span>
          </template>
        </p>

        <h1 class="dl-title">下载 XLogger Desktop。</h1>

        <p class="dl-lead">
          100% 本地离线日志分析客户端。拖入 <code>.xlog</code>、<code>.xlogz</code> 或 <code>.dmp</code> 秒建 SQLite 索引，免费使用。
        </p>

        <div v-if="recommended" class="dl-actions">
          <a class="xl-btn xl-btn-primary" :href="recommended.downloadUrl" rel="noopener">
            下载 {{ recommended.title }} 版
          </a>
          <a class="xl-btn xl-btn-link" :href="release.html_url" target="_blank" rel="noopener">
            <span>查看 GitHub Releases</span>
            <span class="xl-chevron" aria-hidden="true">›</span>
          </a>
        </div>

        <p v-if="loading" class="dl-meta-note">正在同步最新 desktop-v* 发布信息…</p>
        <p v-else-if="degraded" class="dl-meta-note dl-meta-warn">
          当前使用离线发布清单，可前往
          <a :href="RELEASES_PAGE" target="_blank" rel="noopener">GitHub Releases</a>
          核对最新版本与校验文件。
        </p>
      </div>
    </section>

    <!-- 2. 双平台大圆角下载卡（24px） -->
    <section class="xl-band xl-band-alt" aria-label="各平台安装包列表">
      <div class="xl-shell">
        <div class="dl-grid" data-reveal>
          <article
            v-for="item in downloads"
            :key="item.id"
            class="dl-card"
            :class="{ 'is-recommended': item.platform === detectedPlatform }"
          >
            <div class="dl-card-top">
              <div>
                <div class="dl-card-heading">
                  <h2>{{ item.title }}</h2>
                  <span v-if="item.platform === detectedPlatform" class="dl-rec-tag">当前系统</span>
                </div>
                <p class="dl-card-arch xl-mono">{{ item.arch }}</p>
              </div>
              <span class="dl-size xl-mono">{{ item.sizeLabel }}</span>
            </div>

            <div class="dl-file xl-mono">{{ item.fileName }}</div>

            <div class="dl-sha">
              <div class="dl-sha-head">
                <span>SHA-256 校验</span>
                <button
                  v-if="item.sha256"
                  type="button"
                  class="dl-copy xl-pressable"
                  @click="copyValue(item.id, item.sha256)"
                >
                  {{ copiedKey === item.id ? '已复制 ✓' : '复制 SHA-256' }}
                </button>
                <button
                  v-else
                  type="button"
                  class="dl-copy xl-pressable"
                  @click="copyValue(`cmd-${item.id}`, item.verifyCmd)"
                >
                  {{ copiedKey === `cmd-${item.id}` ? '已复制 ✓' : '复制校验命令' }}
                </button>
              </div>
              <code class="dl-sha-val xl-mono">{{ item.sha256 ?? item.verifyCmd }}</code>
            </div>

            <div class="dl-card-foot">
              <a
                class="xl-btn"
                :class="item.platform === detectedPlatform ? 'xl-btn-primary' : 'xl-btn-outline'"
                :href="item.downloadUrl"
                rel="noopener"
              >
                直接下载
              </a>
              <a class="dl-release-link" :href="release.html_url" target="_blank" rel="noopener">
                Release 说明 ›
              </a>
            </div>
          </article>
        </div>
      </div>
    </section>

    <!-- 3. 简洁清晰的首次打开折叠指引（原生 details 手风琴） -->
    <section class="xl-band" aria-labelledby="first-open-heading">
      <div class="xl-shell dl-guide-shell" data-reveal>
        <header class="dl-guide-header">
          <p class="xl-eyebrow">首次运行说明</p>
          <h2 id="first-open-heading" class="dl-guide-title">系统安全提示与校验指引</h2>
          <p class="dl-guide-lead">
            预览版尚未接入商业代码签名证书。请先确认下载链接来自 <code>github.com/zhouzuchuan/xlogger/releases</code> 并核对 SHA-256，再展开下方对应平台指引：
          </p>
        </header>

        <div class="dl-accordion">
          <details class="dl-details" open>
            <summary class="dl-summary">macOS 首次打开指引（Apple Silicon arm64）</summary>
            <div class="dl-details-body">
              <ol>
                <li>双击打开 <code>.dmg</code>，将 <strong>XLogger</strong> 拖入「应用程序」文件夹。</li>
                <li>首次打开若系统提示“无法验证开发者”，先点击「取消 / 完成」。</li>
                <li>打开 <strong>系统设置 → 隐私与安全性</strong>，在底部找到 XLogger 记录并点击 <strong>「仍要打开」</strong>，确认密码后即可正常使用。</li>
              </ol>
              <a class="dl-ext-link" href="https://support.apple.com/zh-cn/102445" target="_blank" rel="noopener">
                查看 Apple 官方安全打开说明 ›
              </a>
            </div>
          </details>

          <details class="dl-details">
            <summary class="dl-summary">Windows SmartScreen 首次运行指引（x64 NSIS）</summary>
            <div class="dl-details-body">
              <ol>
                <li>下载 <code>-win-x64-setup.exe</code> 并通过 PowerShell 核对 SHA-256 哈希与 Release 页面一致。</li>
                <li>若出现 <strong>Microsoft Defender SmartScreen</strong>“已保护你的电脑”弹窗，点击 <strong>「更多信息」</strong>。</li>
                <li>核对文件名无误后，点击底部的 <strong>「仍要运行」</strong> 完成向导安装。</li>
              </ol>
              <a
                class="dl-ext-link"
                href="https://support.microsoft.com/en-us/windows/security/windows-security/app-browser-control-in-the-windows-security-app"
                target="_blank"
                rel="noopener"
              >
                查看 Microsoft SmartScreen 官方说明 ›
              </a>
            </div>
          </details>
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.dl {
  overflow-x: clip;
}

/* ── 1. Centered Apple Hero ── */
.dl-hero-band {
  padding: 96px 0 84px;
}

@media (max-width: 768px) {
  .dl-hero-band {
    padding: 64px 0 56px;
  }
}

.dl-hero {
  text-align: center;
  max-width: 760px;
}

.dl-eyebrow {
  margin: 0 0 14px;
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 8px;
  font-size: 14px;
  font-weight: 600;
  color: var(--xl-link);
}

.dl-sep {
  color: var(--xl-text-muted);
}

.dl-title {
  margin: 0;
  font-size: clamp(38px, 5.4vw, 64px);
  font-weight: 700;
  line-height: 1.06;
  letter-spacing: -0.034em;
  color: var(--xl-text-bright);
}

.dl-lead {
  margin: 20px auto 0;
  max-width: 600px;
  font-size: clamp(17px, 1.8vw, 20px);
  line-height: 1.5;
  color: var(--xl-text-secondary);
}

.dl-actions {
  margin-top: 30px;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 12px;
}

.dl-meta-note {
  margin: 20px 0 0;
  font-size: 13px;
  color: var(--xl-text-muted);
}

.dl-meta-warn {
  color: var(--xl-warn);
}

.dl-meta-warn a {
  color: inherit;
  font-weight: 600;
  text-decoration: underline;
}

/* ── 2. Dual Platform Cards (border-radius: 24px) ── */
.dl-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 20px;
}

@media (max-width: 820px) {
  .dl-grid {
    grid-template-columns: 1fr;
  }
}

.dl-card {
  padding: 34px 32px;
  border-radius: 24px;
  background: var(--xl-elevated);
  box-shadow: var(--xl-shadow-sm);
  display: flex;
  flex-direction: column;
  gap: 18px;
}

@media (max-width: 640px) {
  .dl-card {
    padding: 26px 22px;
  }
}

.dl-card.is-recommended {
  box-shadow: var(--xl-shadow-md), 0 0 0 1px var(--xl-selected-border);
}

.dl-card-top {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 12px;
}

.dl-card-heading {
  display: flex;
  align-items: center;
  gap: 10px;
}

.dl-card-heading h2 {
  margin: 0;
  font-size: 26px;
  font-weight: 700;
  letter-spacing: -0.025em;
  color: var(--xl-text-bright);
  border: none !important;
  padding: 0 !important;
}

.dl-rec-tag {
  font-size: 12px;
  font-weight: 600;
  color: var(--xl-link);
  background: var(--xl-accent-soft);
  padding: 3px 10px;
  border-radius: 999px;
}

.dl-card-arch {
  margin: 6px 0 0;
  font-size: 13px;
  color: var(--xl-text-secondary);
}

.dl-size {
  font-size: 12.5px;
  color: var(--xl-text-muted);
  padding: 4px 10px;
  border-radius: 999px;
  background: var(--xl-band-alt);
  white-space: nowrap;
}

.dl-file {
  font-size: 13px;
  color: var(--xl-text-bright);
  padding: 11px 14px;
  border-radius: 12px;
  background: var(--xl-band-alt);
  word-break: break-all;
}

.dl-sha {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 14px 16px;
  border-radius: 14px;
  background: var(--xl-band-alt);
}

.dl-sha-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  font-size: 12px;
  font-weight: 600;
  color: var(--xl-text-muted);
}

.dl-copy {
  padding: 4px 11px;
  border-radius: 980px;
  border: 1px solid var(--xl-border-strong);
  background: var(--xl-elevated);
  color: var(--xl-text-bright);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}

.dl-copy:hover {
  border-color: var(--xl-accent);
  color: var(--xl-link);
}

.dl-sha-val {
  font-size: 11.8px;
  line-height: 1.55;
  color: var(--xl-text-secondary);
  word-break: break-all;
  background: transparent;
  padding: 0;
}

.dl-card-foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 16px;
  margin-top: auto;
  padding-top: 6px;
}

.dl-release-link {
  font-size: 14px;
  font-weight: 500;
  color: var(--xl-link);
  text-decoration: none;
}

.dl-release-link:hover {
  text-decoration: underline;
}

/* ── 3. Collapsible First-Open Accordion ── */
.dl-guide-shell {
  max-width: 820px;
}

.dl-guide-header {
  text-align: center;
  margin-bottom: 36px;
}

.dl-guide-title {
  margin: 0 0 12px;
  font-size: clamp(26px, 3.2vw, 38px);
  font-weight: 700;
  letter-spacing: -0.025em;
  color: var(--xl-text-bright);
  border: none !important;
  padding: 0 !important;
}

.dl-guide-lead {
  margin: 0 auto;
  max-width: 640px;
  font-size: 15.5px;
  line-height: 1.6;
  color: var(--xl-text-secondary);
}

.dl-accordion {
  display: flex;
  flex-direction: column;
  border-top: 1px solid var(--xl-border);
}

.dl-details {
  border-bottom: 1px solid var(--xl-border);
}

.dl-summary {
  list-style: none;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 22px 4px;
  font-size: 17px;
  font-weight: 600;
  letter-spacing: -0.015em;
  color: var(--xl-text-bright);
  cursor: pointer;
  user-select: none;
}

.dl-summary::-webkit-details-marker {
  display: none;
}

.dl-summary::before {
  content: '';
  width: 8px;
  height: 8px;
  flex-shrink: 0;
  border-right: 2px solid var(--xl-link);
  border-bottom: 2px solid var(--xl-link);
  transform: rotate(-45deg);
  margin-inline: 2px;
}

.dl-details[open] > .dl-summary::before {
  transform: rotate(45deg);
}

@media (prefers-reduced-motion: no-preference) {
  .dl-summary::before {
    transition: transform 220ms var(--xl-ease-apple);
  }

  .dl-details::details-content {
    interpolate-size: allow-keywords;
    overflow: clip;
    contain: layout;
    transition: block-size 260ms var(--xl-ease-apple), content-visibility 260ms ease, display 260ms ease;
    transition-behavior: allow-discrete;
  }

  .dl-details:not([open])::details-content {
    block-size: 0;
  }
}

.dl-details-body {
  padding: 0 4px 24px 26px;
}

.dl-details-body ol {
  margin: 0 0 14px;
  padding-left: 18px;
  font-size: 14.5px;
  line-height: 1.7;
  color: var(--xl-text-secondary);
}

.dl-details-body li + li {
  margin-top: 8px;
}

.dl-ext-link {
  font-size: 14px;
  font-weight: 500;
  color: var(--xl-link);
  text-decoration: none;
}

.dl-ext-link:hover {
  text-decoration: underline;
}
</style>
