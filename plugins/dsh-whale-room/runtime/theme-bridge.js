/**
 * 宿主层主题桥：把 DSH 客户端的深色/浅色状态与设计 token 同步给鲸屋 iframe。
 *
 * DSH 通过 `body[data-ds-dark-theme]` 与 `--dsw-alias-*` CSS 变量表达主题；
 * 这里监听 html/body 的属性变化，把主题打包成 `{ dark, tokens }` 通过 postMessage 下发。
 * 深色主题在原型里会驱动晴海小岛进入夜晚（银河、星座、暖色灯光、夜行动物）。
 */
import { HOST_SOURCE } from './constants.js'

const TOKEN_VARS = {
  bgBase: ['--dsw-alias-bg-base'],
  bgLayer1: ['--dsw-alias-bg-layer-1'],
  bgLayer2: ['--dsw-alias-bg-layer-2'],
  bgLayer3: ['--dsw-alias-bg-layer-3'],
  bgModulePlatform: ['--dsw-alias-bg-module-platform', '--dsw-specific-module-platform'],
  bgDocumentPreview: ['--dsw-alias-bg-document-preview', '--dsw-alias-bg-layer-2'],
  overlay: ['--dsw-alias-bg-overlay', '--dsw-alias-bg-layer-3'],
  sidebarFill: ['--dsw-specific-sidebar-fill'],
  borderL2: ['--dsw-alias-border-l2'],
  borderL3: ['--dsw-alias-border-l3'],
  labelPrimary: ['--dsw-alias-label-primary'],
  labelSecondary: ['--dsw-alias-label-secondary'],
  labelTertiary: ['--dsw-alias-label-tertiary'],
  accent: ['--dsw-alias-brand-primary-new-colorprimary-new-color', '--dsw-alias-brand-primary'],
  accentHover: ['--dsw-alias-brand-primary-hover'],
  onAccent: ['--dsw-alias-label-on-color'],
  hover: ['--dsw-alias-interactive-bg-hover'],
  success: ['--dsw-alias-state-success-primary'],
  error: ['--dsw-alias-state-error-primary'],
  bubble: ['--dsw-alias-bubble'],
  mask: ['--dsw-alias-mask'],
}

function cleanValue(value) {
  const v = String(value ?? '').trim()
  if (!v || v.includes('var(') || v.includes('--whale')) return ''
  return v
}

function readVar(names) {
  if (typeof document === 'undefined' || typeof getComputedStyle !== 'function') return ''
  const rootStyle = getComputedStyle(document.documentElement)
  const bodyStyle = document.body ? getComputedStyle(document.body) : null
  for (const name of names) {
    const fromRoot = cleanValue(rootStyle.getPropertyValue(name))
    if (fromRoot) return fromRoot
    const fromBody = cleanValue(bodyStyle?.getPropertyValue(name))
    if (fromBody) return fromBody
  }
  return ''
}

function readDark() {
  if (typeof document === 'undefined') return false
  const html = document.documentElement
  const body = document.body
  const attrs = [
    html?.getAttribute('data-ds-dark-theme'),
    body?.getAttribute('data-ds-dark-theme'),
    html?.getAttribute('data-ds-theme'),
    body?.getAttribute('data-ds-theme'),
    html?.getAttribute('data-theme'),
    body?.getAttribute('data-theme'),
  ]
  if (html?.hasAttribute('data-ds-dark-theme') || body?.hasAttribute('data-ds-dark-theme')) return true
  if (attrs.some((v) => typeof v === 'string' && /^(true|on|dark|1)$/i.test(v))) return true
  if (html?.classList?.contains('dark') || body?.classList?.contains('dark')) return true
  return false
}

export function readHostTheme() {
  const tokens = {}
  for (const [key, names] of Object.entries(TOKEN_VARS)) {
    const value = readVar(names)
    if (value) tokens[key] = value
  }
  return { dark: readDark(), tokens }
}

export function createThemeBridge({ onChange } = {}) {
  let lastKey = ''
  let disposed = false
  let timer = 0

  const current = () => readHostTheme()

  const sync = ({ force = false } = {}) => {
    if (disposed) return null
    const theme = current()
    const key = JSON.stringify(theme)
    if (!force && key === lastKey) return null
    lastKey = key
    onChange?.(theme)
    return theme
  }

  const schedule = () => {
    if (disposed || timer) return
    timer = setTimeout(() => {
      timer = 0
      sync()
    }, 40)
  }

  const observer = typeof MutationObserver === 'function' ? new MutationObserver(schedule) : null
  try {
    if (observer) {
      observer.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['data-ds-dark-theme', 'data-ds-theme', 'data-theme', 'class', 'style'],
      })
      if (document.body) {
        observer.observe(document.body, {
          attributes: true,
          attributeFilter: ['data-ds-dark-theme', 'data-ds-theme', 'data-theme', 'class', 'style'],
        })
      }
    }
  } catch {
    /* 页面早期 body 尚未就绪时忽略，稍后 interval 兜底 */
  }
  const media = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null
  media?.addEventListener?.('change', schedule)
  // 兜底：DSH 可能通过样式或 canvas 间接切主题，每 2s 轻量对拍一次（只有变化才下发）
  const interval = setInterval(sync, 2000)

  return {
    current,
    sync,
    dispose() {
      disposed = true
      if (timer) clearTimeout(timer)
      clearInterval(interval)
      observer?.disconnect()
      media?.removeEventListener?.('change', schedule)
    },
  }
}

export function postHostTheme(target, theme) {
  try {
    target?.postMessage({ source: HOST_SOURCE, type: 'theme', theme }, '*')
  } catch {
    /* iframe 卸载时忽略 */
  }
}