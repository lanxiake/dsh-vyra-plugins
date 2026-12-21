/**
 * 鲸屋原型的嵌入桥（embed bridge）。
 *
 * 当原型被宿主层以 `index.html?embed=1&mode=...&scene=...` 作为背景 iframe 加载时：
 *   · 原型自己的全部 UI（顶栏 / Dock / HUD / 弹窗 / 名牌 / 提示）由 CSS 隐藏（html[data-embed]）；
 *   · 宿主通过 postMessage（source: 'whale-host'）驱动切换场景、同步状态、暂停、
 *     转发点击 / WASD / 道具聚焦 / 休息；
 *   · 原型通过 `send()` 向宿主回报 ready / scene 变化。
 *
 * 独立打开（开发 / 旧 e2e）时 `active=false`，一切行为与以前一致。
 */

const HOST_SOURCE = 'whale-host'
const FRAME_SOURCE = 'whale-frame'
const VALID_SCENES = new Set(['island', 'sky', 'glass-water'])

export function createEmbedBridge() {
  const params = new URLSearchParams(window.location.search)
  const active = params.has('embed')
  const initialMode = params.get('mode') === 'skin' ? 'skin' : 'immersive'
  const requestedScene = params.get('scene')
  const initialScene = VALID_SCENES.has(requestedScene) ? requestedScene : 'island'

  let mode = initialMode
  const handlers = new Map()

  function mark() {
    if (!active) return
    document.documentElement.dataset.embed = mode
    if (document.body) document.body.dataset.embed = mode
  }

  function on(type, handler) {
    if (!handlers.has(type)) handlers.set(type, new Set())
    handlers.get(type).add(handler)
    return () => handlers.get(type)?.delete(handler)
  }

  function send(type, payload = {}) {
    if (!active) return
    const target = window.parent
    if (!target || target === window) return
    try {
      target.postMessage({ source: FRAME_SOURCE, type, ...payload }, '*')
    } catch {
      /* 宿主页面已卸载时忽略 */
    }
  }

  function setMode(next) {
    mode = next === 'skin' ? 'skin' : 'immersive'
    mark()
  }

  if (active) {
    window.addEventListener('message', (event) => {
      const data = event.data
      if (!data || data.source !== HOST_SOURCE) return
      if (data.type === 'mode') {
        setMode(data.mode)
        return
      }
      const listeners = handlers.get(data.type)
      if (!listeners) return
      for (const handler of [...listeners]) {
        try {
          handler(data)
        } catch (error) {
          console.warn(`[whale-embed] handler "${data.type}" failed:`, error)
        }
      }
    })
    mark()
  }

  return {
    active,
    get mode() {
      return mode
    },
    initialScene,
    mark,
    setMode,
    on,
    send,
  }
}