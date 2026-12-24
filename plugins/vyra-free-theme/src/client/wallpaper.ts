/**
 * Wallpaper layer: one fixed, pointer-events:none layer behind the app with
 * two stacked buffers for cross-fading, a single <video> for video wallpapers,
 * and a scrim whose opacity is driven by `state.wallpaperDim` (0–60).
 *
 * Anchoring: inserted as the FIRST child of `[data-shell-overlay]` when the
 * host provides it (the same anchor dsh-wallpaper-rotation uses), else the
 * first child of <body>. `position: fixed; inset: 0; z-index: 0` keeps it
 * behind app content; opaque base planes become translucent through the
 * tokens (see shared/tokens.ts, `translucent`).
 */
import { bridge } from './bridge.js'
import type { VyraState, WallpaperMeta } from '../shared/types.js'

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

function hide(): void {
  currentKey = ''
  if (layer) layer.classList.remove('is-on')
  stopVideo()
}

function clampDim(value: number): number {
  const n = Number(value)
  if (!Number.isFinite(n)) return 0
  return Math.max(0, Math.min(60, n)) / 100
}

/**
 * Render the wallpaper for `wp` according to `state` (enabled + dim).
 * Passing `undefined` hides the layer.
 */
export function renderWallpaper(wp: WallpaperMeta | undefined, state: Pick<VyraState, 'wallpaperEnabled' | 'wallpaperDim'>): void {
  if (typeof document === 'undefined') return
  if (!wp || !state.wallpaperEnabled) {
    hide()
    return
  }
  ensureLayer()
  if (!layer || !bufA || !bufB) return
  layer.style.setProperty('--vyra-scrim', String(clampDim(state.wallpaperDim)))

  const key = `${wp.id}@${wp.version}:${wp.kind}:${wp.file}`
  if (key === currentKey && layer.classList.contains('is-on')) return

  const next = activeBuf === 'a' ? bufB : bufA
  const prev = activeBuf === 'a' ? bufA : bufB
  next.replaceChildren()
  next.style.backgroundImage = ''
  next.style.backgroundColor = ''
  stopVideo()

  const url = bridge.assetUrl(wp.id, wp.version, wp.file)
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
    stopVideo()
    if (layer && layer.parentNode) layer.parentNode.removeChild(layer)
    layer = null
    bufA = null
    bufB = null
    currentKey = ''
  }
}

export const WALLPAPER_CSS = `
.vyra-wallpaper{position:fixed;inset:0;z-index:0;pointer-events:none;overflow:hidden;opacity:0;transition:opacity .45s ease;--vyra-scrim:.24}
.vyra-wallpaper.is-on{opacity:1}
.vyra-wp-buf{position:absolute;inset:0;background-position:center;background-repeat:no-repeat;background-size:cover;opacity:0;transition:opacity ${FADE_MS}ms ease}
.vyra-wp-buf.is-active{opacity:1}
.vyra-wp-video{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.vyra-wp-scrim{position:absolute;inset:0;background:var(--dsw-alias-bg-base,#0b0e14);opacity:var(--vyra-scrim,.24);transition:opacity .2s ease}
@media (prefers-reduced-motion: reduce){.vyra-wp-buf{transition:none}.vyra-wallpaper{transition:none}}
`