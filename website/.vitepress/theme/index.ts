import DefaultTheme from 'vitepress/theme'
import { useData } from 'vitepress'
import { onMounted, watch } from 'vue'
import type { EnhanceAppContext } from 'vitepress'
import V2LogComparator from './components/V2LogComparator.vue'
import SdkQuickstartTabs from './components/SdkQuickstartTabs.vue'
import DesktopGallery from './components/DesktopGallery.vue'
import DownloadCenter from './components/DownloadCenter.vue'
import HomeLanding from './components/HomeLanding.vue'
import './custom.css'

export default {
  extends: DefaultTheme,
  enhanceApp({ app }: EnhanceAppContext) {
    app.component('HomeLanding', HomeLanding)
    app.component('V2LogComparator', V2LogComparator)
    app.component('SdkQuickstartTabs', SdkQuickstartTabs)
    app.component('DesktopGallery', DesktopGallery)
    app.component('DownloadCenter', DownloadCenter)
  },
  setup() {
    const { isDark } = useData()
    onMounted(() => {
      watch(
        isDark,
        (dark) => {
          document.getElementById('xl-icon-light')?.setAttribute('media', dark ? 'not all' : 'all')
          document.getElementById('xl-icon-dark')?.setAttribute('media', dark ? 'all' : 'not all')
        },
        { immediate: true },
      )
    })
  },
}
