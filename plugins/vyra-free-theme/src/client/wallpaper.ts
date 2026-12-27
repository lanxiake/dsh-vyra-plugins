/**
 * Wallpaper layer: one fixed, pointer-events:none layer behind the app with
 * two stacked buffers for cross-fading, a single <video> for video wallpapers,
 * and a direct opacity control driven by `state.wallpaperOpacity` (0–100).
 *
 * The layer paints the active theme's base colour itself, so lowering the
 * wallpaper opacity blends the picture into the theme colour (0% = theme
 * colour only) instead of revealing a blank canvas behind the app.
 *
 * Anchoring: inserted as the FIRST child of `[data-shell-overlay]` when the
 * host provides it (the same anchor dsh-wallpaper-rotation uses), else the
 * first child of <body>. `position: fixed; inset: 0; z-index: 0` keeps it
 * behind app content; the shell planes go clear/glass through the host
 * tokens (see shared/tokens.ts, `translucent`).
 */
import { bridge } from './bridge.js'
import { surfacePalette } from '../shared/tokens.js'
import type { PackManifest, VyraState, WallpaperMeta } from '../shared/types.js'

const LAYER_ID = 'vyra-theme-wallpaper'
const FADE_MS = 600

let layer: HTMLDivElement | null = null
let bufA: HTMLDivElement | null = null
let bufB: HTMLDivElement | null = null
let video: HTMLVideoElement | null = null
let activeBuf: 'a' | 'b' = 'a'
let currentKey = ''
let onVisibility: (() => void) | null = null

function anchor(): HTMLElement {
  const overlay = document.querySelector<HTMLElement>('[data-shell-overlay]')
  return overlay ?? document.body
}

function ensureLayer(): void {
  if (layer && layer.isConnected) return
  const el = document.createElement('div')
  el.id = LAYER_ID
  el.className = 'vyra-wallpaper'
  el.setAttribute('aria-hidden', 'true')
  const a = document.createElement('div')
  a.className = 'vyra-wp-buf'
  const b = document.createElement('div')
  b.className = 'vyra-wp-buf'
  const scrim = document.createElement('div')
  scrim.className = 'vyra-wp-scrim'
  el.append(a, b, scrim)
  const root = anchor()
  if (root === document.body) document.body.insertBefore(el, document.body.firstChild)
  else root.insertBefore(el, root.firstChild)
  layer = el
  bufA = a
  bufB = b
  activeBuf = 'a'
}

export function isDarkMode(): boolean {
  return document.body.hasAttribute('data-ds-dark-theme')
}

function stopVideo(): void {
  if (video) {
    try { video.pause() } catch { /* jsdom */ }
    video.removeAttribute('src')
    video.load?.()
    video.remove()
  }
  video = null
}

/**
 * Remove the layer from the DOM entirely (not just fade it out), so a disabled
 * takeover leaves no `.vyra-wallpaper` node or <video> behind for other plugins
 * to trip over. The next renderWallpaper() re-creates the layer on demand.
 */
function detachLayer(): void {
  currentKey = ''
  stopVideo()
  if (layer && layer.parentNode) layer.parentNode.removeChild(layer)
  layer = null
  bufA = null
  bufB = null
  activeBuf = 'a'
}

function hide(): void {
  detachLayer()
}

/** Drop the body-level dialog wallpaper state (class + CSS vars). */
export function clearDialogWallpaper(): void {
  if (typeof document === 'undefined') return
  // Guard the class write: classList.add/remove rewrites the class attribute even
  // when the token is already absent/present, and store.watchColorMode observes
  // body[class] → an unguarded toggle would loop renderWallpaper forever.
  if (document.body.classList.contains('vyra-wp-on')) document.body.classList.remove('vyra-wp-on')
  document.body.style.removeProperty('--vyra-dialog-image-light')
  document.body.style.removeProperty('--vyra-dialog-image-dark')
}

/**
 * DSH paints dialogs (settings, confirms…) with `--dsw-alias-bg-layer-2`.
 * In wallpaper mode we want the dialog window itself to sit on the wallpaper
 * picture: set `--vyra-dialog-image-*` to the active image layered under a
 * theme-coloured tint whose alpha follows `wallpaperOpacity`, so dragging the
 * opacity down fades the picture out of the dialog too and makes its text
 * easier to read. Video wallpapers keep the host's opaque dialog surface.
 */
function applyDialogBackground(wp: WallpaperMeta, opacityPct: number, pack: PackManifest | undefined, url: string): void {
  if (wp.kind !== 'image' || !pack) {
    clearDialogWallpaper()
    return
  }
  const k = opacityPct / 100
  const lightPct = Math.round((1 - 0.34 * k) * 100)
  const darkPct = Math.round((1 - 0.26 * k) * 100)
  const light = surfacePalette(pack.tokens, false).layer2
  const dark = surfacePalette(pack.tokens, true).layer2
  const gradient = (color: string, pct: number) => `linear-gradient(color-mix(in oklch, ${color} ${pct}%, transparent), color-mix(in oklch, ${color} ${pct}%, transparent)), url("${url}")`
  const nextLight = gradient(light, lightPct)
  const nextDark = gradient(dark, darkPct)
  if (document.body.style.getPropertyValue('--vyra-dialog-image-light') !== nextLight) document.body.style.setProperty('--vyra-dialog-image-light', nextLight)
  if (document.body.style.getPropertyValue('--vyra-dialog-image-dark') !== nextDark) document.body.style.setProperty('--vyra-dialog-image-dark', nextDark)
  // Same guard as clearDialogWallpaper(): body[class] is observed by watchColorMode.
  if (!document.body.classList.contains('vyra-wp-on')) document.body.classList.add('vyra-wp-on')
}

function clampOpacity(value: number): number {
  const n = Number(value)
  if (!Number.isFinite(n)) return 0
  return Math.max(0, Math.min(100, n)) / 100
}

/**
 * Render the wallpaper for `wp` according to `state` (enabled + opacity).
 * `scrubbing` disables the buffer transition while the opacity slider is dragged.
 * Passing `undefined` hides the layer.
 */
export function renderWallpaper(wp: WallpaperMeta | undefined, state: Pick<VyraState, 'wallpaperEnabled' | 'wallpaperTakeover' | 'wallpaperOpacity'>, scrubbing = false, pack?: PackManifest): void {
  if (typeof document === 'undefined') return
  if (!wp || !state.wallpaperEnabled || state.wallpaperTakeover === false) {
    clearDialogWallpaper()
    hide()
    return
  }
  ensureLayer()
  if (!layer || !bufA || !bufB) return
  const opacityPct = Math.round(clampOpacity(state.wallpaperOpacity) * 100)
  layer.style.setProperty('--vyra-wp-opacity', String(clampOpacity(state.wallpaperOpacity)))
  layer.classList.toggle('is-scrubbing', scrubbing)
  const url = bridge.assetUrl(wp.id, wp.version, wp.file)
  applyDialogBackground(wp, opacityPct, pack, url)

  const key = `${wp.id}@${wp.version}:${wp.kind}:${wp.file}`
  if (key === currentKey && layer.classList.contains('is-on')) return

  const next = activeBuf === 'a' ? bufB : bufA
  const prev = activeBuf === 'a' ? bufA : bufB
  next.replaceChildren()
  next.style.backgroundImage = ''
  next.style.backgroundColor = ''
  stopVideo()
  // Two-stop placeholder from the catalog while the real asset loads / decodes.
  if (wp.preview) {
    next.style.backgroundColor = wp.preview.bottom
    next.style.backgroundImage = `linear-gradient(180deg, ${wp.preview.top}, ${wp.preview.bottom})`
  }

  if (wp.kind === 'video') {
    const v = document.createElement('video')
    v.className = 'vyra-wp-video'
    v.muted = true
    v.loop = true
    v.playsInline = true
    v.preload = 'auto'
    v.setAttribute('muted', '')
    v.setAttribute('playsinline', '')
    v.src = url
    next.style.backgroundImage = ''
    next.style.backgroundColor = ''
    next.appendChild(v)
    video = v
    const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
    if (!reduced && document.visibilityState !== 'hidden') {
      void v.play().catch(() => { /* autoplay blocked → first frame stays */ })
    }
  } else {
    const img = new Image()
    img.onload = () => { next.style.backgroundImage = `url("${url}")` }
    img.src = url
    next.style.backgroundImage = `url("${url}")`
  }

  next.classList.add('is-active')
  prev.classList.remove('is-active')
  activeBuf = activeBuf === 'a' ? 'b' : 'a'
  currentKey = key
  layer.classList.add('is-on')
  layer.dataset.wallpaper = wp.id
  syncVideoPlayback()
}

/** Pause video while the tab is hidden (battery / CPU). */
export function syncVideoPlayback(): void {
  if (!video) return
  const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
  if (document.visibilityState === 'hidden' || reduced) {
    try { video.pause() } catch { /* noop */ }
  } else {
    void video.play().catch(() => { /* ignore */ })
  }
}

export function mountWallpaper(): () => void {
  if (typeof document === 'undefined') return () => {}
  onVisibility = () => syncVideoPlayback()
  document.addEventListener('visibilitychange', onVisibility)
  return () => {
    if (onVisibility) document.removeEventListener('visibilitychange', onVisibility)
    onVisibility = null
    detachLayer()
    clearDialogWallpaper()
  }
}

export const WALLPAPER_CSS = `
.vyra-wallpaper{position:fixed;inset:0;z-index:0;pointer-events:none;overflow:hidden;opacity:0;transition:opacity .45s ease;background:var(--dsw-alias-bg-layer-2,#fff);--vyra-wp-opacity:.8}
.vyra-wallpaper.is-on{opacity:1}
.vyra-wp-buf{position:absolute;inset:0;background-position:center;background-repeat:no-repeat;background-size:cover;opacity:0;transition:opacity ${FADE_MS}ms ease}
.vyra-wp-buf.is-active{opacity:var(--vyra-wp-opacity,.8)}
.vyra-wallpaper.is-scrubbing .vyra-wp-buf{transition:none}
.vyra-wp-video{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.vyra-wp-scrim{position:absolute;inset:0;background:var(--dsw-alias-bg-layer-2,#fff);opacity:.08;transition:opacity .2s ease}
body[data-ds-dark-theme] .vyra-wp-scrim{opacity:.45}
body.vyra-wp-on [role="dialog"]{background-image:var(--vyra-dialog-image-light) !important;background-size:cover !important;background-position:center !important;background-repeat:no-repeat !important;background-attachment:fixed !important}
body.vyra-wp-on[data-ds-dark-theme] [role="dialog"]{background-image:var(--vyra-dialog-image-dark) !important}
@media (prefers-reduced-motion: reduce){.vyra-wp-buf,.vyra-wallpaper,.vyra-wp-scrim{transition:none}}
`