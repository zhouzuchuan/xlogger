<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'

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

const loading = ref(true)
const degraded = ref(false)
const release = ref<GitHubRelease>(FALLBACK_RELEASE)
const detectedPlatform = ref<'macos-arm64' | 'win-x64' | 'unknown'>('unknown')
const copiedKey = ref<string | null>(null)
let copiedTimer: ReturnType<typeof setTimeout> | undefined

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '以 GitHub Release 附件为准'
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
        title: 'macOS 安装包',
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
        title: 'Windows 安装包',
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
    // 忽略 sessionStorage 受限环境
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
  <div class="dl">
    <section class="dl-hero xl-glass-card">
      <div class="dl-hero-meta">
        <span class="xl-pill" :class="release.prerelease ? 'xl-pill-warn' : 'xl-pill-info'">
          {{ release.prerelease ? 'PREVIEW 预览版' : 'STABLE 正式版' }}
        </span>
        <span class="dl-tag xl-mono">{{ release.tag_name }}</span>
        <span v-if="publishedDate" class="dl-date">发布于 {{ publishedDate }}</span>
        <span v-if="loading" class="dl-status">正在同步 GitHub Releases…</span>
      </div>

      <h1 class="dl-title">免费下载 XLogger Desktop</h1>
      <p class="dl-lead">
        100% 本地离线日志分析客户端。拖入 <code>.xlog</code> / <code>.xlogz</code> / <code>.dmp</code> 秒建 SQLite 索引，支持单 <code>traceId</code> 调用链、离边悬浮预览导轨与实时监听。
      </p>

      <div v-if="recommended" class="dl-primary-actions">
        <a class="xl-btn xl-btn-primary" :href="recommended.downloadUrl" rel="noopener">
          下载 {{ recommended.title }}（{{ recommended.fileName }}）
        </a>
        <a class="xl-btn xl-btn-secondary" :href="release.html_url" target="_blank" rel="noopener">
          查看全部 GitHub Releases ↗
        </a>
      </div>

      <p v-if="degraded" class="dl-degraded">
        当前未能实时连接 GitHub API，已自动切换为离线兜底清单；你也可以直接前往
        <a :href="RELEASES_PAGE" target="_blank" rel="noopener">GitHub Releases 页面</a>
        获取最新版与完整校验文件。
      </p>
    </section>

    <section class="dl-grid" aria-label="各平台安装包列表">
      <article
        v-for="item in downloads"
        :key="item.id"
        class="dl-card xl-surface-card"
        :class="{ 'is-recommended': item.platform === detectedPlatform }"
      >
        <div class="dl-card-head">
          <div>
            <div class="dl-card-title-row">
              <h2>{{ item.title }}</h2>
              <span v-if="item.platform === detectedPlatform" class="xl-pill xl-pill-info">推荐当前系统</span>
            </div>
            <p class="dl-card-arch xl-mono">{{ item.arch }}</p>
          </div>
          <span class="dl-size xl-mono">{{ item.sizeLabel }}</span>
        </div>

        <div class="dl-file xl-mono">{{ item.fileName }}</div>

        <div class="dl-sha-box">
          <div class="dl-sha-head">
            <span>SHA-256 校验</span>
            <button
              v-if="item.sha256"
              type="button"
              class="dl-copy-btn"
              @click="copyValue(item.id, item.sha256)"
            >
              {{ copiedKey === item.id ? '已复制 SHA-256' : '一键复制 SHA-256' }}
            </button>
            <button
              v-else
              type="button"
              class="dl-copy-btn"
              @click="copyValue(`cmd-${item.id}`, item.verifyCmd)"
            >
              {{ copiedKey === `cmd-${item.id}` ? '已复制校验命令' : '复制本地校验命令' }}
            </button>
          </div>
          <code class="dl-sha-val xl-mono">
            {{ item.sha256 ?? item.verifyCmd }}
          </code>
        </div>

        <div class="dl-card-actions">
          <a
            class="xl-btn"
            :class="item.platform === detectedPlatform ? 'xl-btn-primary' : 'xl-btn-secondary'"
            :href="item.downloadUrl"
            rel="noopener"
          >
            直接下载
          </a>
          <a class="dl-release-link" :href="release.html_url" target="_blank" rel="noopener">
            核对 Release 说明 ↗
          </a>
        </div>
      </article>
    </section>

    <section class="dl-trust xl-glass-card" aria-labelledby="first-open-heading">
      <div class="dl-trust-head">
        <span class="xl-pill xl-pill-warn">无签名预览版首次打开引导</span>
        <h2 id="first-open-heading">macOS 与 Windows 首次运行说明</h2>
        <p>
          当前预览版尚未接入商业代码签名证书与苹果公证，系统安全策略可能会弹出未知开发者提示。请先确认安装包来自
          <code>github.com/zhouzuchuan/xlogger/releases</code> 并核对 SHA-256，再按以下方式放行：
        </p>
      </div>

      <div class="dl-guides">
        <div class="dl-guide-box">
          <h3>macOS（Apple Silicon arm64）</h3>
          <ol>
            <li>双击打开 <code>.dmg</code>，将 <strong>XLogger</strong> 拖入「应用程序」文件夹。</li>
            <li>首次双击打开若提示“无法验证开发者”，先点击「取消 / 完成」。</li>
            <li>打开 <strong>系统设置 → 隐私与安全性</strong>，在底部找到 XLogger 拦截记录并点击 <strong>「仍要打开」</strong>，输入密码确认即可正常使用。</li>
          </ol>
          <a href="https://support.apple.com/zh-cn/102445" target="_blank" rel="noopener">
            Apple 官方首次打开说明 ↗
          </a>
        </div>

        <div class="dl-guide-box">
          <h3>Windows（x64 NSIS 安装包）</h3>
          <ol>
            <li>下载 <code>-win-x64-setup.exe</code> 并核对 SHA-256 哈希与 Release 页面一致。</li>
            <li>若出现 <strong>Microsoft Defender SmartScreen</strong>“已保护你的电脑”弹窗，点击 <strong>「更多信息」</strong>。</li>
            <li>确认发布文件无误后，点击底部的 <strong>「仍要运行」</strong> 完成向导安装。</li>
          </ol>
          <a
            href="https://support.microsoft.com/en-us/windows/security/windows-security/app-browser-control-in-the-windows-security-app"
            target="_blank"
            rel="noopener"
          >
            Microsoft SmartScreen 官方说明 ↗
          </a>
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.dl {
  display: flex;
  flex-direction: column;
  gap: 24px;
  padding-block: 44px 72px;
}

.dl-hero {
  padding: 32px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

@media (max-width: 640px) {
  .dl-hero {
    padding: 22px;
  }
}

.dl-hero-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}

.dl-tag {
  font-size: 13px;
  font-weight: 600;
  color: var(--xl-text-bright);
  padding: 2px 9px;
  border-radius: 8px;
  background: var(--xl-well);
}

.dl-date,
.dl-status {
  font-size: 12.5px;
  color: var(--xl-text-muted);
}

.dl-title {
  margin: 0;
  font-size: clamp(1.9rem, 3.6vw, 2.75rem);
  font-weight: 750;
  letter-spacing: -0.025em;
  line-height: 1.15;
  color: var(--xl-text-bright);
}

.dl-lead {
  margin: 0;
  max-width: 720px;
  font-size: 15.5px;
  line-height: 1.65;
  color: var(--xl-text-secondary);
}

.dl-primary-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  margin-top: 4px;
}

.dl-degraded {
  margin: 0;
  padding: 10px 14px;
  border-radius: 10px;
  font-size: 13px;
  color: var(--xl-warn);
  background: var(--xl-warn-bg);
  border: 1px solid var(--xl-warn-border);
}

.dl-degraded a {
  color: inherit;
  font-weight: 600;
  text-decoration: underline;
}

.dl-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px;
}

@media (max-width: 820px) {
  .dl-grid {
    grid-template-columns: 1fr;
  }
}

.dl-card {
  padding: 22px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.dl-card.is-recommended {
  border-color: var(--xl-selected-border);
  box-shadow: var(--xl-shadow-md), 0 0 0 1px var(--xl-selected-border);
}

.dl-card-head {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 12px;
}

.dl-card-title-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.dl-card-title-row h2 {
  margin: 0;
  font-size: 18px;
  font-weight: 650;
  color: var(--xl-text-bright);
  border: none !important;
  padding: 0 !important;
}

.dl-card-arch {
  margin: 4px 0 0;
  font-size: 12.5px;
  color: var(--xl-text-muted);
}

.dl-size {
  font-size: 12.5px;
  color: var(--xl-text-secondary);
  padding: 3px 9px;
  border-radius: 8px;
  background: var(--xl-well);
  white-space: nowrap;
}

.dl-file {
  font-size: 13px;
  color: var(--xl-text-bright);
  padding: 8px 12px;
  border-radius: 10px;
  background: var(--xl-code-bg);
  border: 1px solid var(--xl-border);
  word-break: break-all;
}

.dl-sha-box {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px;
  border-radius: 12px;
  background: var(--xl-elevated);
  border: 1px solid var(--xl-border);
}

.dl-sha-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
  font-weight: 600;
  color: var(--xl-text-muted);
}

.dl-copy-btn {
  padding: 4px 10px;
  border-radius: 7px;
  border: 1px solid var(--xl-border-strong);
  background: var(--xl-surface);
  color: var(--xl-text);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}

.dl-copy-btn:hover {
  border-color: var(--xl-accent);
  color: var(--xl-accent);
}

.dl-copy-btn:focus-visible {
  outline: 2px solid var(--xl-active-ring);
  outline-offset: 2px;
}

.dl-sha-val {
  font-size: 11.8px;
  line-height: 1.5;
  color: var(--xl-text-secondary);
  word-break: break-all;
  background: transparent;
  padding: 0;
}

.dl-card-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 14px;
  margin-top: auto;
}

.dl-release-link {
  font-size: 13px;
  color: var(--xl-text-secondary);
  text-decoration: none;
}

.dl-release-link:hover {
  color: var(--xl-accent);
}

.dl-trust {
  padding: 28px;
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.dl-trust-head h2 {
  margin: 12px 0 8px;
  font-size: 20px;
  font-weight: 700;
  color: var(--xl-text-bright);
  border: none !important;
  padding: 0 !important;
}

.dl-trust-head p {
  margin: 0;
  font-size: 14px;
  line-height: 1.65;
  color: var(--xl-text-secondary);
}

.dl-guides {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px;
}

@media (max-width: 820px) {
  .dl-guides {
    grid-template-columns: 1fr;
  }
}

.dl-guide-box {
  padding: 18px 20px;
  border-radius: 14px;
  background: var(--xl-elevated);
  border: 1px solid var(--xl-border);
}

.dl-guide-box h3 {
  margin: 0 0 10px;
  font-size: 15.5px;
  font-weight: 650;
  color: var(--xl-text-bright);
  border: none !important;
  padding: 0 !important;
}

.dl-guide-box ol {
  margin: 0 0 12px;
  padding-left: 18px;
  font-size: 13.5px;
  line-height: 1.65;
  color: var(--xl-text-secondary);
}

.dl-guide-box li + li {
  margin-top: 6px;
}

.dl-guide-box a {
  font-size: 13px;
  font-weight: 600;
  color: var(--xl-accent);
  text-decoration: none;
}

.dl-guide-box a:hover {
  text-decoration: underline;
}
</style>
