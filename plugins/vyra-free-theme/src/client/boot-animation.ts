/**
 * Boot animation (开机动画): one full-screen layer that plays the chosen
 * video clip once when DSH opens.
 *
 * The layer is a plain DOM overlay — the same pattern as the mood-care toast —
 * so it needs no React slot. It mounts immediately on plugin load, before
 * wallpaper / theme work, using the last known local state. A launch plays at
 * most once per page load (`sessionStorage`). Settings can preview the clip
 * once after the user picks a video, without consuming the launch marker.
 */
import { L } from './lang.js'
import { bootAnimationWallpaper, snap, subscribe, wallpaperMediaUrl } from './store.js'
import type { BootAnimationConfig, WallpaperMeta } from '../shared/types.js'

const SEEN_KEY = 'vyra-theme:boot-played'
/** If the page never fires the first READY, stop waiting instead of hanging over the UI. */
const READY_TIMEOUT_MS = 10_000

let playedThisLoad = false
let layer: HTMLDivElement | null = null
let stop: (() => void) | null = null
let unsubscribe: (() => void) | null = null
let readyTimer: ReturnType<typeof setTimeout> | null = null
let disposed = false
let previewing = false

function alreadyPlayed(): boolean {
  if (playedThisLoad) return true
  try { if (sessionStorage.getItem(SEEN_KEY) === '1') return true } catch { /* storage blocked */ }
  return false
}

function markPlayed(): void {
  playedThisLoad = true
  try { sessionStorage.setItem(SEEN_KEY, '1') } catch { /* noop */ }
}

function isBootConfig(b: BootAnimationConfig | undefined): b is BootAnimationConfig {
  return Boolean(b && b.enabled)
}

/** While the layer is up the app sits underneath it; make it inert for a11y. */
function setAppInert(on: boolean): void {
  const root = document.getElementById('root')
  if (!root) return
  if (on) root.setAttribute('aria-hidden', 'true')
  else root.removeAttribute('aria-hidden')
}

/** Paint one frame of the boot layer: a dark stage with the video clip centred. */
function buildLayer(wp: WallpaperMeta, url: string, cfg: BootAnimationConfig, onDone: () => void): () => void {
  const el = document.createElement('div')
  el.id = 'vyra-boot-overlay'
  el.className = 'vyra-boot-overlay'
  el.setAttribute('role', 'dialog')
  el.setAttribute('aria-modal', 'true')
  el.setAttribute('aria-label', L('开机动画', 'Boot animation'))

  const inner = document.createElement('div')
  inner.className = 'vyra-boot-inner'
  el.appendChild(inner)

  const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
  let media: HTMLVideoElement | null = null
  let rendersLeft = cfg.plays
  let finished = false
  let fadeTimer: ReturnType<typeof setTimeout> | null = null
  let guardTimer: ReturnType<typeof setTimeout> | null = null

  const finish = () => {
    if (finished) return
    finished = true
    if (fadeTimer !== null) clearTimeout(fadeTimer)
    if (guardTimer !== null) clearTimeout(guardTimer)
    fadeTimer = setTimeout(() => onDone(), 380)
  }

  const v = document.createElement('video')
  v.className = 'vyra-boot-video'
  v.muted = true
  v.setAttribute('muted', '')
  v.playsInline = true
  v.setAttribute('playsinline', '')
  v.preload = 'auto'
  v.src = url
  v.addEventListener('ended', () => {
    rendersLeft -= 1
    if (rendersLeft <= 0) { finish(); return }
    try { v.currentTime = 0; void v.play().catch(() => finish()) } catch { finish() }
  })
  v.addEventListener('error', () => finish())
  const duration = wp.duration ?? 8
  if (reduced) {
    setTimeout(finish, 1200)
  } else {
    guardTimer = setTimeout(() => finish(), Math.max(3000, duration * cfg.plays * 1000 + 2000))
  }
  media = v
  inner.appendChild(v)
  if (!reduced) {
    try { void v.play().catch(() => { v.autoplay = false; v.setAttribute('autoplay', ''); v.muted = true; void v.play().catch(() => {}) }) } catch { /* guard timer finishes it */ }
  }

  if (cfg.skippable) {
    const skip = document.createElement('button')
    skip.type = 'button'
    skip.className = 'vyra-boot-skip'
    skip.textContent = L('跳过开机动画', 'Skip')
    skip.addEventListener('click', (ev) => { ev.stopPropagation(); finish() })
    el.appendChild(skip)
    el.addEventListener('click', (ev) => { if (ev.target === el || ev.target === inner) finish() })
  }

  document.body.appendChild(el)
  layer = el
  setAppInert(true)
  requestAnimationFrame(() => el.classList.add('is-ready'))

  return () => {
    if (fadeTimer !== null) clearTimeout(fadeTimer)
    if (guardTimer !== null) clearTimeout(guardTimer)
    finished = true
    if (media) {
      try { media.pause() } catch { /* noop */ }
      media.removeAttribute('src')
      media.load?.()
    }
    el.remove()
    layer = null
    setAppInert(false)
  }
}

/** Attempt to start the boot animation for the current state. Returns true when it started. */
function tryStart(opts: { preview?: boolean } = {}): boolean {
  if (stop) return false
  if (!opts.preview && alreadyPlayed()) return false
  const cfg = snap.state.bootAnimation
  if (!opts.preview && !isBootConfig(cfg)) return false
  const wp = bootAnimationWallpaper()
  const url = wallpaperMediaUrl(wp)
  if (!wp || wp.kind !== 'video' || !url) return false
  if (!opts.preview) markPlayed()
  if (readyTimer !== null) clearTimeout(readyTimer)
  readyTimer = null
  if (unsubscribe) { unsubscribe(); unsubscribe = null }
  const playCfg = { ...cfg, enabled: true, plays: opts.preview ? 1 : cfg.plays }
  const cleanup = buildLayer(wp, url, playCfg, () => {
    if (stop === cleanup) { stop = null; layer = null }
    previewing = false
    cleanup()
  })
  stop = cleanup
  return true
}

/** Remove the layer and stop listening (used on teardown / disable). */
function teardown(): void {
  if (readyTimer !== null) { clearTimeout(readyTimer); readyTimer = null }
  if (unsubscribe) { unsubscribe(); unsubscribe = null }
  const s = stop
  stop = null
  if (s) s()
}

/**
 * Mount the boot animation once per page load. Safe to call in any environment:
 * a browser without sessionStorage / requestAnimationFrame simply plays once.
 * Starts from hydrated local state immediately so the overlay is the first
 * thing the plugin paints.
 */
export function mountBootAnimation(): () => void {
  if (typeof document === 'undefined') return () => {}
  playedThisLoad = false
  disposed = false
  previewing = false
  teardown()

  const begin = () => {
    if (disposed || tryStart()) return
    if (!unsubscribe) {
      unsubscribe = subscribe(() => {
        if (disposed || previewing || !tryStart()) return
        const u = unsubscribe
        unsubscribe = null
        if (u) u()
      })
    }
    readyTimer = setTimeout(() => {
      if (!stop) teardown()
    }, READY_TIMEOUT_MS)
  }

  begin()
  return () => { disposed = true; teardown() }
}

/** 设置页选中一段开机视频后立刻全屏预览播放一次（不占用本次启动的防重播标记）。 */
export function previewBootAnimation(): boolean {
  if (typeof document === 'undefined') return false
  previewing = true
  if (stop) {
    const s = stop
    stop = null
    s()
  }
  const started = tryStart({ preview: true })
  if (!started) previewing = false
  return started
}

export const BOOT_ANIMATION_CSS = `
.vyra-boot-overlay{position:fixed;inset:0;z-index:2147483400;display:flex;align-items:center;justify-content:center;background:#08090d;opacity:0;transition:opacity .38s ease;overflow:hidden}
.vyra-boot-overlay.is-ready{opacity:1}
.vyra-boot-inner{position:absolute;inset:0;display:flex;align-items:center;justify-content:center}
.vyra-boot-video{width:100%;height:100%;object-fit:cover}
.vyra-boot-skip{position:absolute;right:20px;bottom:20px;z-index:1;padding:7px 14px;border-radius:999px;border:1px solid rgba(255,255,255,.32);background:rgba(10,12,18,.46);color:#fff;font:inherit;font-size:12px;cursor:pointer;backdrop-filter:blur(8px)}
.vyra-boot-skip:hover{background:rgba(10,12,18,.72);border-color:rgba(255,255,255,.55)}
@media (prefers-reduced-motion: reduce){.vyra-boot-overlay{transition:none}}
`
