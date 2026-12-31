import { onBeforeUnmount, onMounted, type Ref } from 'vue'

/**
 * 轻量 Apple 风格滚屏渐显（translateY(20px) -> 0, opacity: 0 -> 1）
 * - SSR 与无 JS 环境默认立即可见；
 * - 严格尊重 prefers-reduced-motion: reduce；
 * - 首屏视口内元素立即呈现，避免阻塞 LCP。
 */
export function useScrollReveal(rootRef: Ref<HTMLElement | null>) {
  let observer: IntersectionObserver | null = null
  let mediaQuery: MediaQueryList | null = null
  let onMediaChange: (() => void) | null = null

  function showAll(elements: HTMLElement[]) {
    for (const el of elements) {
      el.classList.remove('xl-reveal-pending')
      el.classList.add('xl-reveal-visible')
    }
  }

  onMounted(() => {
    const root = rootRef.value
    if (!root || typeof window === 'undefined') return

    const elements = Array.from(root.querySelectorAll<HTMLElement>('[data-reveal]'))
    if (!elements.length) return

    mediaQuery = window.matchMedia('(prefers-reduced-motion: reduce)')
    if (mediaQuery.matches || typeof IntersectionObserver === 'undefined') {
      showAll(elements)
      return
    }

    onMediaChange = () => {
      if (mediaQuery?.matches) {
        observer?.disconnect()
        showAll(elements)
      }
    }
    mediaQuery.addEventListener?.('change', onMediaChange)

    const viewportLimit = window.innerHeight * 0.96
    const pending: HTMLElement[] = []

    for (const el of elements) {
      const rect = el.getBoundingClientRect()
      if (rect.top < viewportLimit) {
        el.classList.add('xl-reveal-visible')
      } else {
        el.classList.add('xl-reveal-pending')
        pending.push(el)
      }
    }

    if (!pending.length) return

    observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting || entry.boundingClientRect.top < window.innerHeight) {
            const target = entry.target as HTMLElement
            target.classList.add('xl-reveal-ready', 'xl-reveal-visible')
            target.classList.remove('xl-reveal-pending')
            observer?.unobserve(target)
          }
        }
      },
      {
        threshold: 0.06,
        rootMargin: '0px 0px -24px 0px',
      },
    )

    for (const el of pending) {
      observer.observe(el)
    }
  })

  onBeforeUnmount(() => {
    observer?.disconnect()
    if (mediaQuery && onMediaChange) {
      mediaQuery.removeEventListener?.('change', onMediaChange)
    }
  })
}
