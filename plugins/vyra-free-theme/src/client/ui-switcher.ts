/**
 * Header utilities switcher: a small pill showing the active pack + its
 * wallpaper thumbnail; clicking it opens a 5-column grid of the packs known to
 * the client (built-in + installed). One click applies (locks auto rules for
 * 60 minutes, same as the settings grid).
 */
import { L } from './lang.js'
import { currentPack, currentWallpaper, orderedPacks, snap, subscribe, switchTo, wallpaperForPack, wallpaperThumbUrl } from './store.js'
import { esc } from './ui-settings.js'

type ReactLike = {
  createElement(type: string, props: Record<string, unknown>): unknown
  useRef<T>(initial: T): { current: T }
  useEffect(fn: () => void | (() => void), deps: unknown[]): void
}

function swatchGradient(pack: { tokens: { bgL: string; bgD: string } }): string {
  return `background:linear-gradient(135deg, ${esc(pack.tokens.bgL)} 50%, ${esc(pack.tokens.bgD)} 50%)`
}

function cellBg(packId: string): string {
  const wp = wallpaperForPack(snap.packs.get(packId))
  const thumb = wallpaperThumbUrl(wp)
  if (thumb) return `background-image:url(&quot;${esc(thumb)}&quot;);background-size:cover;background-position:center`
  const pack = snap.packs.get(packId)
  return pack ? swatchGradient(pack) : ''
}

function renderSwitcher(el: HTMLElement, open: boolean): void {
  const pack = currentPack()
  const wp = currentWallpaper()
  const packs = orderedPacks()
  const dotStyle = wp ? cellBg(pack?.id ?? '') : (pack ? swatchGradient(pack) : '')
  el.innerHTML = `<button type="button" class="vyra-switcher-btn" data-vyra-action="toggle" title="${esc(L('切换主题与壁纸（Vyra 主题壁纸商店）'))}">
      <span class="vyra-switcher-dot" style="${dotStyle}">${wp ? '' : esc(pack?.glyph ?? '')}</span>
      <span>${esc(pack?.name ?? '')}</span>
    </button>${open ? `<div class="vyra-switcher-panel" role="menu">
      <div class="vyra-switcher-grid">${packs.map(p => `<button type="button" class="vyra-switcher-cell${p.id === snap.state.active ? ' is-active' : ''}" data-vyra-action="pick" data-id="${esc(p.id)}" title="${esc(p.name)}${p.poem ? ` · ${esc(p.poem)}` : ''}">
          <span class="vyra-switcher-swatch" style="${cellBg(p.id)};border-color:${esc(p.tokens.accentL)}"></span>
          <span>${esc(p.name)}</span>
        </button>`).join('')}</div>
      <div class="vyra-switcher-foot"><span>壁纸、上传与自动切换：设置 › 主题与壁纸</span></div>
    </div>` : ''}`
}

export function createSwitcherComponent(React: ReactLike) {
  return function VyraThemeSwitcher() {
    const ref = React.useRef<HTMLElement | null>(null)
    React.useEffect(() => {
      const el = ref.current
      if (!el) return
      let open = false
      const render = () => renderSwitcher(el, open)
      el.onclick = ev => {
        const target = (ev.target as HTMLElement | null)?.closest?.('[data-vyra-action]') as HTMLElement | null
        if (!target || !el.contains(target)) return
        const action = target.dataset.vyraAction
        if (action === 'toggle') {
          open = !open
          render()
        } else if (action === 'pick' && target.dataset.id) {
          open = false
          void switchTo(target.dataset.id, { trigger: 'manual' })
          render()
        }
      }
      const onDocClick = (ev: MouseEvent) => {
        if (open && !el.contains(ev.target as Node)) {
          open = false
          render()
        }
      }
      document.addEventListener('click', onDocClick, true)
      render()
      const unsubscribe = subscribe(render)
      return () => {
        unsubscribe()
        document.removeEventListener('click', onDocClick, true)
      }
    }, [])
    return React.createElement('div', { ref, className: 'vyra-switcher' })
  }
}