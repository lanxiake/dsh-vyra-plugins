/**
 * 宿主层 UI 小工具：DOM 构造器 + 图标加载。
 *
 * 图标单一来源：直接复用 `prototype/src/icons.js` 的 DOCK_ICONS（Apple 风 squircle 图标），
 * 动态 import 失败时退回简单占位图标，保证浮窗不会因为图标加载失败而不显示。
 */

/** 极简 DOM 构造器：class / text / html / dataset / style / on* 事件 / aria-* / 普通属性。 */
export function el(tag, props = {}, children = []) {
  const node = document.createElement(tag)
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue
    if (key === 'class') node.className = value
    else if (key === 'text') node.textContent = value
    else if (key === 'html') node.innerHTML = value
    else if (key === 'dataset') Object.assign(node.dataset, value)
    else if (key === 'style' && typeof value === 'object') Object.assign(node.style, value)
    else if (key.startsWith('on') && typeof value === 'function') {
      node.addEventListener(key.slice(2).toLowerCase(), value)
    } else if (key === 'hidden' || key === 'disabled') {
      node[key] = !!value
    } else if (key === 'tabIndex') {
      node.tabIndex = value
    } else if (key === 'type' || key === 'role' || key === 'title' || key.startsWith('aria-') || key.startsWith('data-')) {
      node.setAttribute(key, value === true ? '' : String(value))
    } else {
      node.setAttribute(key, String(value))
    }
  }
  for (const child of Array.isArray(children) ? children : [children]) {
    if (child === undefined || child === null || child === false) continue
    node.append(child instanceof Node ? child : document.createTextNode(String(child)))
  }
  return node
}

function fallbackIcon(key) {
  const hue = [...String(key)].reduce((sum, ch) => sum + ch.charCodeAt(0), 0) % 360
  return (
    `<svg viewBox="0 0 48 48" aria-hidden="true">` +
    `<defs><linearGradient id="whale-fb-${hue}" x1="0" y1="0" x2="0" y2="1">` +
    `<stop offset="0" stop-color="hsl(${hue} 82% 62%)"/><stop offset="1" stop-color="hsl(${hue} 72% 42%)"/></linearGradient></defs>` +
    `<rect x="2" y="2" width="44" height="44" rx="12.6" fill="url(#whale-fb-${hue})"/>` +
    `<circle cx="24" cy="24" r="8.6" fill="none" stroke="#fff" stroke-width="2.6"/>` +
    `</svg>`
  )
}

/** 动态加载原型图标表；失败返回 null（调用方走 fallback）。 */
export async function loadDockIcons() {
  try {
    const mod = await import('../prototype/src/icons.js')
    if (mod?.DOCK_ICONS && typeof mod.DOCK_ICONS === 'object') return mod.DOCK_ICONS
  } catch (error) {
    console.warn('[dsh-whale-room] icons load failed, using fallback:', error)
  }
  return null
}

export function iconHtml(icons, key) {
  return icons?.[key] ?? icons?.scene ?? icons?.default ?? fallbackIcon(key)
}

/** 轻量 toast（#whale-toast 由 main 创建后传入）。 */
export function createToast(node) {
  let timer = 0
  return {
    show(text, ms = 1700) {
      if (!node) return
      node.textContent = text
      node.dataset.show = 'true'
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => {
        node.dataset.show = 'false'
        timer = 0
      }, ms)
    },
    dispose() {
      if (timer) clearTimeout(timer)
      timer = 0
    },
  }
}