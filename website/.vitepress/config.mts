import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitepress'

const websitePkg = fileURLToPath(new URL('../package.json', import.meta.url))
const repository = 'https://github.com/zhouzuchuan/xlogger'
const base = '/xlogger/'

export default defineConfig({
  base,
  lang: 'zh-CN',
  title: 'XLogger',
  description: '面向 JavaScript / TypeScript 全端的结构化日志 SDK 与离线桌面分析工具',
  // 直接挂载仓库根 docs/ 作为单一数据源，不复制 Markdown 文件
  srcDir: '..',
  srcExclude: [
    'README.md',
    'packages/**',
    'scripts/**',
    '.github/**',
    'node_modules/**',
    'website/node_modules/**',
    'website/.vitepress/**',
    'website/.yarn/**',
  ],
  rewrites: {
    'website/index.md': 'index.md',
    'website/download.md': 'download/index.md',
    'docs/README.md': 'docs/index.md',
    'CHANGELOG.md': 'docs/changelog.md',
  },
  vite: {
    publicDir: fileURLToPath(new URL('../public/', import.meta.url)),
    plugins: [
      {
        name: 'xlogger-resolve-from-website',
        resolveId(source, _importer, options) {
          if (source === 'vue' || source === 'vue/server-renderer') {
            return this.resolve(source, websitePkg, { ...options, skipSelf: true })
          }
        },
      },
    ],
  },
  head: [
    ['meta', { name: 'color-scheme', content: 'light dark' }],
    ['meta', { name: 'theme-color', content: '#ffffff', media: '(prefers-color-scheme: light)' }],
    ['meta', { name: 'theme-color', content: '#000000', media: '(prefers-color-scheme: dark)' }],
    ['link', { rel: 'icon', type: 'image/svg+xml', href: `${base}icon-light.svg`, media: '(prefers-color-scheme: light)', id: 'xl-icon-light' }],
    ['link', { rel: 'icon', type: 'image/svg+xml', href: `${base}icon-dark.svg`, media: '(prefers-color-scheme: dark)', id: 'xl-icon-dark' }],
  ],
  markdown: {
    config(md) {
      const renderLink = md.renderer.rules.link_open!
      md.renderer.rules.link_open = (tokens, index, options, env, renderer) => {
        const token = tokens[index]
        const href = token.attrGet('href') ?? ''
        // 保持 docs/ 仓内相对链接在文档站中的语义一致
        if (href === 'README.md' || href === './README.md') token.attrSet('href', '/docs/')
        else if (href === '../CHANGELOG.md') token.attrSet('href', '/docs/changelog.md')
        else if (/^\.\.\/(?:packages|scripts|\.github)\//.test(href)) {
          const path = href.slice(3)
          token.attrSet('href', `${repository}/${path.endsWith('/') ? 'tree' : 'blob'}/main/${path}`)
        }
        return renderLink(tokens, index, options, env, renderer)
      }
    },
  },
  themeConfig: {
    logo: {
      light: '/icon-light.svg',
      dark: '/icon-dark.svg',
      alt: 'XLogger',
    },
    nav: [
      { text: '首页', link: '/' },
      { text: '快速上手', link: '/docs/usage' },
      { text: '文档中心', link: '/docs/' },
      { text: '客户端下载', link: '/download/' },
      { text: 'GitHub', link: repository },
    ],
    sidebar: {
      '/docs/': [
        {
          text: '开始使用',
          items: [
            { text: '项目概览', link: '/docs/' },
            { text: 'SDK 接入指南', link: '/docs/usage' },
            { text: 'Desktop 下载与使用', link: '/docs/desktop' },
          ],
        },
        {
          text: '工程参考',
          items: [
            { text: 'SDK 架构', link: '/docs/architecture' },
            { text: 'Android 与跨平台', link: '/docs/android' },
            { text: 'npm 发布', link: '/docs/releasing' },
            { text: '变更记录', link: '/docs/changelog' },
          ],
        },
      ],
    },
    socialLinks: [
      { icon: 'github', link: repository },
    ],
    outline: { level: [2, 3], label: '本页目录' },
    docFooter: { prev: '上一页', next: '下一页' },
    langMenuLabel: '切换语言',
    darkModeSwitchLabel: '外观',
    lightModeSwitchTitle: '切换到浅色主题',
    darkModeSwitchTitle: '切换到深色主题',
    sidebarMenuLabel: '文档菜单',
    returnToTopLabel: '返回顶部',
    footer: {
      message: 'XLogger · Schema v2 结构化日志 SDK 与离线桌面分析工具',
      copyright: 'MIT Licensed · zhouzuchuan/xlogger',
    },
    search: {
      provider: 'local',
      options: {
        translations: {
          button: { buttonText: '搜索文档', buttonAriaLabel: '搜索文档' },
          modal: {
            displayDetails: '显示详细结果',
            resetButtonTitle: '清除查询',
            backButtonTitle: '关闭搜索',
            noResultsText: '未找到相关文档',
            footer: {
              selectText: '选择',
              selectKeyAriaLabel: '回车',
              navigateText: '切换结果',
              navigateUpKeyAriaLabel: '上箭头',
              navigateDownKeyAriaLabel: '下箭头',
              closeText: '关闭',
              closeKeyAriaLabel: 'Esc',
            },
          },
        },
      },
    },
  },
})
