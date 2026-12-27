/**
 * Header utilities switcher: a small pill showing the active pack + its
 * wallpaper thumbnail; clicking it opens a quick panel with:
 *   · 4 curated theme cells (click applies + closes)
 *   · a horizontally scrollable wallpaper strip (all built-in + market + uploads;
 *     click applies the wallpaper immediately and keeps the panel open for rapid
 *     switching; 跟随主题 resets to the theme's recommended wallpaper)
 *   · the two special modes (官方原版 / 跟随壁纸), the wallpaper opacity slider and
 *     the light/dark/system appearance buttons.
 */
import { L } from './lang.js'
import { modeLabel } from './labels.js'
import {
  applyWallpaper,
  currentPack,
  currentWallpaper,
  effectiveWallpaper,
  followThemeWallpaper,
  isWallpaperSelected,
  isWallpaperTakeoverOn,
  orderedPacks,
  patch,
  previewWallpaperOpacity,
  snap,
  subscribe,
  switchTo,
  wallpaperForPack,
  wallpaperThumbUrl,
} from './store.js'
import { esc } from './ui-settings.js'
import { AUTO_THEME_ID, NATIVE_PACK_ID } from '../shared/packs.js'
import type { ThemeMode } from '../shared/types.js'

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

function thumbBg(wp: { thumb?: string; id: string; version: string; file: string; preview?: { top: string; bottom: string } }): string {
  const url = wallpaperThumbUrl(wp as never)
  if (url) return `background-image:url(&quot;${esc(url)}&quot;);background-size:cover;background-position:center`
  if (wp.preview) return `background:linear-gradient(135deg,${esc(wp.preview.top)},${esc(wp.preview.bottom)})`
  return ''
}

function renderSwitcher(el: HTMLElement, open: boolean): void {
  const pack = currentPack()
  const wp = currentWallpaper()
  const wpShown = effectiveWallpaper()
  const packs = orderedPacks()
  const wallpapers = snap.wallpapers
  const dotStyle = wpShown ? cellBg(pack?.id ?? '') : (pack ? swatchGradient(pack) : '')
  const opacity = snap.state.wallpaperOpacity
  const modes: Array<{ id: string; label: string; hint: string }> = [
    { id: NATIVE_PACK_ID, label: '官方原版', hint: '回到 DSH 原生外观，不染色、不叠加壁纸' },
    { id: AUTO_THEME_ID, label: '跟随壁纸', hint: '按当前壁纸的主色自动生成主题配色' },
  ]
  const wpsBlock = `<div class="vyra-switcher-wps">
      <div class="vyra-switcher-wps-head">
        <span class="vyra-switcher-mode-lab">${esc(L('壁纸'))}</span>
        <span class="vyra-switcher-wps-count">${esc(L(`${wallpapers.length} 张 · 点选即换`, `${wallpapers.length} · click to switch`))}</span>
        <button type="button" class="vyra-switcher-link" data-vyra-action="follow" title="${esc(L('跟随当前主题自动推荐壁纸', 'Follow the active theme recommendation'))}">${esc(L('跟随主题', 'Follow theme'))}</button>
      </div>
      <div class="vyra-switcher-wps-strip" role="group" aria-label="${esc(L('快速切换壁纸'))}">${wallpapers.map(w => `<button type="button" class="vyra-switcher-wp${isWallpaperSelected(w.id) ? ' is-active' : ''}" data-vyra-action="wallpaper" data-wp="${esc(w.id)}" title="${esc(w.name)}${w.poem ? ` · ${esc(w.poem)}` : ''}${w.kind === 'video' ? ` · ${esc(L('视频壁纸'))}` : ''}" aria-pressed="${isWallpaperSelected(w.id)}">
          <span class="vyra-switcher-wp-thumb" style="${thumbBg(w)}">${w.kind === 'video' ? '<i class="vyra-switcher-wp-play">▶</i>' : ''}</span>
          <span class="vyra-switcher-wp-name">${esc(w.name)}</span>
        </button>`).join('')}</div>
    </div>`
  el.innerHTML = `<button type="button" class="vyra-switcher-btn" data-vyra-action="toggle" title="${esc(L('切换主题与壁纸（Vyra 主题壁纸商店）'))}">
      <span class="vyra-switcher-dot" style="${dotStyle}">${wpShown ? '' : esc(pack?.glyph ?? '')}</span>
      <span>${esc(pack?.name ?? '')}</span>
    </button>${open ? `<div class="vyra-switcher-panel" role="menu">
      <div class="vyra-switcher-grid">${packs.map(p => `<button type="button" class="vyra-switcher-cell${p.id === snap.state.active ? ' is-active' : ''}" data-vyra-action="pick" data-id="${esc(p.id)}" title="${esc(p.name)}${p.poem ? ` · ${esc(p.poem)}` : ''}">
          <span class="vyra-switcher-swatch" style="${cellBg(p.id)};border-color:${esc(p.tokens.accentL)}"></span>
          <span>${esc(p.name)}</span>
        </button>`).join('')}</div>
      ${wpsBlock}
      <div class="vyra-switcher-modes">
        <span class="vyra-switcher-mode-lab">${esc(L('模式'))}</span>
        <div class="vyra-switcher-seg" role="group" aria-label="${esc(L('主题模式'))}">${modes.map(m => `<button type="button" class="vyra-switcher-mode-btn${snap.state.active === m.id ? ' is-active' : ''}" data-vyra-action="pick" data-id="${m.id}" title="${esc(m.hint)}" aria-pressed="${snap.state.active === m.id}">${esc(m.label)}</button>`).join('')}</div>
      </div>
      <label class="vyra-switcher-opacity" title="${esc(L('调低壁纸透明度可让对话和弹窗里的文字更清晰'))}">
        <span>${esc(L('壁纸透明度'))}</span>
        <input type="range" min="0" max="100" step="2" value="${opacity}" data-vyra-opacity aria-label="${esc(L('壁纸透明度'))}"${wpShown ? '' : ' disabled'}/>
        <b class="vyra-switcher-op-val">${opacity}%</b>
      </label>
      <div class="vyra-switcher-mode">
        <span class="vyra-switcher-mode-lab">${esc(L('外观'))}</span>
        <div class="vyra-switcher-seg" role="group" aria-label="${esc(L('外观'))}">${(['system', 'light', 'dark'] as const).map(m => `<button type="button" class="vyra-switcher-mode-btn${snap.state.themeMode === m ? ' is-active' : ''}" data-vyra-action="mode" data-mode="${m}" aria-pressed="${snap.state.themeMode === m}">${esc(modeLabel(m))}</button>`).join('')}</div>
      </div>
      <div class="vyra-switcher-foot"><span>${esc(!isWallpaperTakeoverOn() ? L('壁纸接管已关闭 · 设置 › 主题与壁纸') : wp ? L('更多壁纸与上传：设置 › 主题与壁纸') : L('壁纸已关闭 · 设置 › 主题与壁纸'))}</span></div>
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
        } else if (action === 'wallpaper' && target.dataset.wp) {
          // Keep the panel open so the user can click through several wallpapers quickly.
          void applyWallpaper(target.dataset.wp)
        } else if (action === 'follow') {
          void followThemeWallpaper()
        } else if (action === 'mode' && target.dataset.mode) {
          // Keep the panel open so the user sees the three-way state update in place.
          void patch({ themeMode: target.dataset.mode as ThemeMode })
        }
      }
      const onInput = (ev: Event) => {
        const input = ev.target as HTMLInputElement | null
        if (!input || input.dataset.vyraOpacity === undefined) return
        const v = previewWallpaperOpacity(Number(input.value))
        const label = el.querySelector<HTMLElement>('.vyra-switcher-op-val')
        if (label) label.textContent = `${v}%`
      }
      const onChange = (ev: Event) => {
        const input = ev.target as HTMLInputElement | null
        if (!input || input.dataset.vyraOpacity === undefined) return
        void patch({ wallpaperOpacity: Number(input.value) })
      }
      el.addEventListener('input', onInput)
      el.addEventListener('change', onChange)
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
        el.removeEventListener('input', onInput)
        el.removeEventListener('change', onChange)
        document.removeEventListener('click', onDocClick, true)
      }
    }, [])
    return React.createElement('div', { ref, className: 'vyra-switcher' })
  }
}