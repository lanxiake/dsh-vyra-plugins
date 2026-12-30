/**
 * Client-side store + lifecycle: the single place that knows what is active,
 * what is installed, what the market says, and when to switch.
 *
 * Data flow:
 *   boot → localStorage snapshot (instant first paint) → host GET /state (truth)
 *   actions → host POST → apply payload → rebuild CSS (if pack set changed)
 *           → flip body[data-vyra-pack] (O(1) switch) → wallpaper → host tokens
 *   loop  → every 2s poll host state (CLI / other window edits)
 *         → every 20s evaluate auto rules (decide() is pure & slot-based)
 * Offline (no host bridge): same code paths run against the in-memory state
 * and localStorage with the 8 built-in packs.
 */
import { bridge, type StatePatchBody } from './bridge.js'
import { L } from './lang.js'
import { clearDialogWallpaper, renderWallpaper } from './wallpaper.js'
import {
  AUTO_PACK_PLACEHOLDER,
  AUTO_THEME_ID,
  BUILTIN_BY_ID,
  BUILTIN_PACKS,
  CURATED_PACK_IDS,
  DEFAULT_PACK_ID,
  NATIVE_PACK,
  NATIVE_PACK_ID,
  SPECIAL_PACK_IDS,
} from '../shared/packs.js'
import { BUILTIN_WALLPAPERS, DEFAULT_WALLPAPER_ID, builtinWallpaper, wallpaperForTheme, wallpaperSourceOf } from '../shared/wallpapers.js'
import { moodsFromPalette, pickAutoWallpaper, pickRotatingWallpaper, resolveBootClipId, withInferredTags } from '../shared/mood-map.js'
import { makeWallpaperPack, samplePixels, samplePreview, type PaletteSample } from '../shared/palette.js'
import { buildNativeCss, buildInteractionCss } from '../shared/interactions.js'
import { mergeMarket, mergeWallpaperMarket, isRevoked, resolveEntryUrl, type MarketRow, type WallpaperMarketRow } from '../shared/market.js'
import { currentSlotKey, decide, pickByMood, type RuleCandidate } from '../shared/rules.js'
import { CARE_MAP, type CareEmotion } from '../shared/care.js'
import { defaultState, normalizeState, pushHistory, resolveActiveId } from '../shared/state.js'
import { buildThemeCss, buildThemeTokenOverrides } from '../shared/tokens.js'
import type { HistoryEntry, MarketIndex, Mood, PackManifest, ThemeMode, VyraState, WallpaperMeta } from '../shared/types.js'
import { PLUGIN_ID, PLUGIN_VERSION } from '../meta.js'

export interface Notice {
  kind: 'ok' | 'err'
  text: string
  at: number
}

/** A mood-care switch observed in state.history (`care:<emotion>`); rendered as a floating toast. */
export interface CareToast {
  id: string
  at: number
  emotion: CareEmotion
  label: string
  message: string
  themeId: string
  wallpaperId: string
}

export interface AppSnapshot {
  ready: boolean
  online: boolean
  state: VyraState
  packs: Map<string, PackManifest>
  /** Dynamically derived pack for 跟随壁纸 (`auto.wallpaper`), refreshed from the active wallpaper. */
  dynamicPack: PackManifest
  /** Every wallpaper the host can serve right now: built-in + market downloads + uploads. */
  wallpapers: WallpaperMeta[]
  marketIndex: MarketIndex | null
  /** Index URL that answered, used to resolve relative thumbnail URLs. */
  marketUrl: string | null
  market: MarketRow[] | null
  marketWallpapers: WallpaperMarketRow[] | null
  marketError: string | null
  marketFromCache: boolean
  marketLoading: boolean
  busy: string | null
  notice: Notice | null
  /** Latest automatic/CLI mood-care result for the floating toast; null before any care. */
  careToast: CareToast | null
  appVersion: string
}

const LS_KEY = 'vyra-theme:v1'
const STYLE_ID = 'vyra-theme-css'
const HOST_POLL_MS = 2000
const TICK_MS = 20_000

export const snap: AppSnapshot = {
  ready: false,
  online: false,
  state: defaultState(),
  packs: new Map(BUILTIN_PACKS.map(p => [p.id, p])),
  dynamicPack: makeWallpaperPack(samplePreview(builtinWallpaper(DEFAULT_WALLPAPER_ID)?.preview)),
  wallpapers: [...BUILTIN_WALLPAPERS],
  marketIndex: null,
  marketUrl: null,
  market: null,
  marketWallpapers: null,
  marketError: null,
  marketFromCache: false,
  marketLoading: false,
  busy: null,
  notice: null,
  careToast: null,
  appVersion: PLUGIN_VERSION,
}

const listeners = new Set<() => void>()
export function subscribe(fn: () => void): () => void {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}
function emit(): void {
  for (const fn of [...listeners]) {
    try { fn() } catch (err) { console.error('[vyra-theme] listener failed', err) }
  }
}
function notify(kind: Notice['kind'], text: string): void {
  snap.notice = { kind, text, at: Date.now() }
  emit()
}

// ── packs ordering / helpers ───────────────────────────────────────────────

const OFFICIAL_ORDER = new Map(CURATED_PACK_IDS.map((id, i) => [id, i]))

/** Curated built-in packs in display order (天青 → 青莲 → 琥珀 → 朱砂). */
export function orderedPacks(): PackManifest[] {
  return [...snap.packs.values()].sort((a, b) => {
    const da = OFFICIAL_ORDER.get(a.id)
    const db = OFFICIAL_ORDER.get(b.id)
    if (da !== undefined || db !== undefined) return (da ?? 500) - (db ?? 500)
    return a.id.localeCompare(b.id)
  })
}

export function isSpecialPack(id: string | undefined): boolean {
  return Boolean(id && SPECIAL_PACK_IDS.includes(id))
}

export function currentPack(): PackManifest | undefined {
  const active = snap.state.active
  if (active === NATIVE_PACK_ID) return NATIVE_PACK
  if (active === AUTO_THEME_ID) return snap.dynamicPack
  return snap.packs.get(active) ?? snap.packs.get(DEFAULT_PACK_ID) ?? BUILTIN_BY_ID.get(DEFAULT_PACK_ID)
}

export function packName(id: string): string {
  if (id === NATIVE_PACK_ID) return NATIVE_PACK.name
  if (id === AUTO_THEME_ID) return snap.dynamicPack.name
  return snap.packs.get(id)?.name ?? id
}

export function isBuiltinPack(id: string): boolean {
  return BUILTIN_BY_ID.has(id)
}

/** Versions considered installed: built-ins + state.installed. */
export function installedVersions(): Record<string, string> {
  const out: Record<string, string> = {}
  for (const p of BUILTIN_PACKS) out[p.id] = p.version
  return { ...out, ...snap.state.installed }
}

// ── wallpaper helpers ──────────────────────────────────────────────────────

export function wallpaperById(id: string | null | undefined): WallpaperMeta | undefined {
  if (!id) return undefined
  return snap.wallpapers.find(w => w.id === id) ?? builtinWallpaper(id)
}

/** The wallpaper chosen by the user / theme: pinned id, or the active theme's recommendation. */
export function currentWallpaper(): WallpaperMeta | undefined {
  if (!snap.state.wallpaperEnabled) return undefined
  if (snap.state.active === NATIVE_PACK_ID) return undefined
  const st = snap.state
  if (st.wallpaperId) return wallpaperById(st.wallpaperId)
  if (st.active === AUTO_THEME_ID) return wallpaperById(DEFAULT_WALLPAPER_ID) ?? snap.wallpapers[0]
  const pack = currentPack()
  if (pack?.defaultWallpaper) {
    const hit = wallpaperById(pack.defaultWallpaper)
    if (hit) return hit
  }
  return wallpaperForTheme(st.active, snap.wallpapers)
}

/** True when this plugin is allowed to take over the wallpaper (layer + dialog bg + translucent shell). */
export function isWallpaperTakeoverOn(state: Pick<VyraState, 'wallpaperTakeover'> = snap.state): boolean {
  return state.wallpaperTakeover !== false
}

/**
 * What is actually painted right now: 官方原版 never paints the wallpaper layer, and
 * 壁纸接管关闭 (wallpaperTakeover=false) leaves the wallpaper entirely to other plugins.
 */
export function effectiveWallpaper(): WallpaperMeta | undefined {
  if (!isWallpaperTakeoverOn()) return undefined
  if (snap.state.active === NATIVE_PACK_ID) return undefined
  return currentWallpaper()
}

/** Recommended wallpaper of a given theme pack (built-in pairing first). */
export function wallpaperForPack(pack: PackManifest | undefined): WallpaperMeta | undefined {
  if (!pack || isSpecialPack(pack.id)) return undefined
  if (pack.defaultWallpaper) {
    const hit = wallpaperById(pack.defaultWallpaper)
    if (hit) return hit
  }
  return wallpaperForTheme(pack.id, snap.wallpapers)
}

export function wallpaperThumbUrl(wp: WallpaperMeta | undefined): string | null {
  if (!wp) return null
  return bridge.assetUrl(wp.id, wp.version, wp.thumb ?? wp.file)
}

/** Absolute URL of a wallpaper's media file (video / image) — used by the boot animation. */
export function wallpaperMediaUrl(wp: WallpaperMeta | undefined): string | null {
  if (!wp) return null
  return bridge.assetUrl(wp.id, wp.version, wp.file)
}

/** Resolve the configured boot animation to a local video clip. */
export function bootAnimationWallpaper(): WallpaperMeta | undefined {
  const id = resolveBootClipId(snap.state.bootAnimation.id, snap.wallpapers)
  const wp = id ? wallpaperById(id) : undefined
  return wp?.kind === 'video' ? wp : undefined
}

/** True when the boot animation comes from the official market (downloaded on demand). */
export function bootAnimationNeedsDownload(): boolean {
  return wallpaperSourceOf(snap.state.bootAnimation.id) === 'market' && !wallpaperById(snap.state.bootAnimation.id)
}

/** Absolute URL for a market asset (thumbnail / media), resolved against the index URL. */
export function marketAssetUrl(entry: { url?: string; thumb?: string }): string | null {
  const indexUrl = snap.marketUrl
  if (!indexUrl) return null
  const rel = entry.thumb ?? entry.url
  if (!rel) return null
  if (/^https?:\/\//i.test(rel)) return rel
  try {
    return resolveEntryUrl(snap.marketIndex ?? {}, { url: rel }, indexUrl)
  } catch {
    return null
  }
}

/** Saved (downloaded) market wallpaper on disk, if any. */
export function localMarketWallpaper(id: string): WallpaperMeta | undefined {
  return snap.wallpapers.find(w => w.id === id && w.source === 'market')
}

// ── stylesheet + host token layer ──────────────────────────────────────────

interface HostThemeService {
  overrideTokens?: (source: string, tokens: Record<string, string | { light: string; dark: string }>) => (() => void) | void
  /** DSH theme service: switch the host's light/dark preference (`system` | `light` | `dark`). */
  setTheme?: (id: string) => void
  getTheme?: () => { preference?: string; active?: { colorScheme?: string } }
}

let hostThemeService: HostThemeService | null = null
let hostTokenDispose: (() => void) | null = null
let hostTokenSig = ''
let packsSignature = ''
let adoptingThemeMode: ThemeMode | null = null

function isThemeMode(value: unknown): value is ThemeMode {
  return value === 'system' || value === 'light' || value === 'dark'
}

/**
 * Push `state.themeMode` into the host theme service (`ctx.theme.setTheme`).
 * DSH owns the actual appearance: it flips `body[data-ds-dark-theme]`, swaps its
 * own tokens and emits `theme/change`. Without the host (offline preview) this
 * is a no-op and the stored mode is simply kept for the next online session.
 */
function syncHostThemeMode(): void {
  if (!hostThemeService || typeof hostThemeService.setTheme !== 'function') return
  const mode = snap.state.themeMode
  if (!isThemeMode(mode)) return
  try {
    const current = typeof hostThemeService.getTheme === 'function' ? hostThemeService.getTheme()?.preference : undefined
    if (current === mode) return
    hostThemeService.setTheme(mode)
  } catch { /* host theme service optional */ }
}

/**
 * Mirror a preference change made outside our UI (e.g. DSH 设置 › 通用设置 › 外观)
 * back into plugin state so the settings page and the header switcher stay in sync
 * and the next host poll does not flip the appearance back.
 */
export function adoptHostThemePreference(pref: unknown): void {
  if (!isThemeMode(pref) || !snap.ready) return
  if (snap.state.themeMode === pref) return
  snap.state = { ...snap.state, themeMode: pref }
  lastSig = signature()
  persistLocal()
  emit()
  if (!snap.online) return
  adoptingThemeMode = pref
  void bridge.patchState({ themeMode: pref }).then(res => {
    adoptingThemeMode = null
    if (res && res.ok === true && res.state) applyPayload(res)
  }).catch(() => { adoptingThemeMode = null })
}

function ensureStyle(): HTMLStyleElement {
  let style = document.getElementById(STYLE_ID) as HTMLStyleElement | null
  if (!style) {
    style = document.createElement('style')
    style.id = STYLE_ID
    document.head.appendChild(style)
  }
  return style
}

function rebuildCss(force = false): void {
  const packs = orderedPacks()
  const dyn = snap.dynamicPack
  const sig = `${packs.map(p => `${p.id}@${p.version}`).join('|')}||dyn:${dyn.tokens.accentL}:${dyn.tokens.bgL}:${dyn.tokens.bgD}:${dyn.poem}`
  if (!force && sig === packsSignature) return
  packsSignature = sig
  ensureStyle().textContent = `${buildThemeCss([...packs, dyn])}\n${buildNativeCss()}\n${buildInteractionCss()}`
}

/**
 * Push the active pack's surface tokens into the host theme layer
 * (`ctx.theme.overrideTokens`). Idempotent on purpose: `overrideTokens()`
 * publishes a new host snapshot and emits `theme/change` synchronously, so
 * re-calling it for an unchanged pack (or disposing before re-overriding)
 * would bounce against our own `theme/change` listener forever. We therefore
 * only call it when the (pack, wallpaper-translucent) signature changes, and
 * replace the layer in place on the same source instead of dispose+override.
 */
function pushHostTokens(): void {
  if (!hostThemeService || typeof hostThemeService.overrideTokens !== 'function') return
  try {
    // 官方原版: hand appearance back to DSH by releasing our token layer entirely.
    if (snap.state.active === NATIVE_PACK_ID) {
      if (hostTokenSig !== 'native') {
        hostTokenSig = 'native'
        try { hostTokenDispose?.() } catch { /* noop */ }
        hostTokenDispose = null
      }
      return
    }
    const pack = currentPack()
    if (!pack) {
      if (hostTokenDispose) hostTokenDispose()
      hostTokenDispose = null
      hostTokenSig = ''
      return
    }
    const translucent = isWallpaperTakeoverOn() && snap.state.wallpaperEnabled && Boolean(effectiveWallpaper())
    const sig = `${pack.id}@${pack.version}:${pack.tokens.accentL}:${pack.tokens.bgL}:${translucent ? 'wp' : 'opaque'}`
    if (sig === hostTokenSig) return
    hostTokenSig = sig
    const dispose = hostThemeService.overrideTokens(PLUGIN_ID, buildThemeTokenOverrides(pack.tokens, translucent) as never)
    hostTokenDispose = typeof dispose === 'function' ? dispose : null
  } catch { /* host theme service optional */ }
}

/** Called by the client entry once `ctx.theme` is available. */
export function setHostThemeService(service: HostThemeService | null): () => void {
  hostThemeService = service
  hostTokenSig = ''
  syncHostThemeMode()
  pushHostTokens()
  return () => {
    try { hostTokenDispose?.() } catch { /* noop */ }
    hostTokenDispose = null
    hostTokenSig = ''
    hostThemeService = null
  }
}

/** Re-render only the wallpaper (after DSH theme/change or OS dark-mode flip). Never touches host tokens. */
export function refreshWallpaper(): void {
  if (typeof document === 'undefined') return
  renderWallpaper(effectiveWallpaper(), snap.state, false, currentPack())
}

// ── 跟随壁纸 (auto.wallpaper): live palette derivation ──────────────────────

let dynamicWallpaperKey = ''
let dynamicSampleKey = ''
let dynamicSampleSeq = 0

function dynamicKeyOf(wp: WallpaperMeta): string {
  return `${wp.id}@${wp.version}:${wp.kind}:${wp.file}`
}

/** Instant seed from the wallpaper's two preview colours (also the offline fallback). */
function syncDynamicSeed(wp: WallpaperMeta | undefined): boolean {
  if (!wp) return false
  const key = dynamicKeyOf(wp)
  if (key === dynamicWallpaperKey) return false
  dynamicWallpaperKey = key
  dynamicSampleKey = ''
  dynamicSampleSeq += 1
  const prev = snap.dynamicPack
  const next = makeWallpaperPack(samplePreview(wp.preview))
  snap.dynamicPack = next
  return next.tokens.accentL !== prev.tokens.accentL || next.tokens.bgL !== prev.tokens.bgL
}

function loadVideoFrame(url: string): Promise<{ el: HTMLVideoElement; cleanup: () => void }> {
  return new Promise((resolve, reject) => {
    const v = document.createElement('video')
    v.muted = true
    v.playsInline = true
    v.preload = 'auto'
    if (!url.startsWith(location.origin)) v.crossOrigin = 'anonymous'
    let settled = false
    const cleanup = () => {
      try { v.pause() } catch { /* noop */ }
      v.removeAttribute('src')
      try { v.load() } catch { /* noop */ }
    }
    const finish = (err?: Error) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (err) { cleanup(); reject(err) } else resolve({ el: v, cleanup })
    }
    const timer = window.setTimeout(() => finish(new Error('video frame timeout')), 3500)
    v.addEventListener('loadeddata', () => {
      try {
        if (Number.isFinite(v.duration) && v.duration > 0.2) v.currentTime = Math.min(0.6, v.duration * 0.1)
        else finish()
      } catch { finish() }
    }, { once: true })
    v.addEventListener('seeked', () => finish(), { once: true })
    v.addEventListener('error', () => finish(new Error('video load failed')), { once: true })
    v.src = url
  })
}

function loadImageElement(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    if (!url.startsWith(location.origin)) img.crossOrigin = 'anonymous'
    const timer = window.setTimeout(() => reject(new Error('image timeout')), 3000)
    img.onload = () => { clearTimeout(timer); resolve(img) }
    img.onerror = () => { clearTimeout(timer); reject(new Error('image load failed')) }
    img.src = url
  })
}

/** Sample a 32×20 thumbnail of the wallpaper (image bitmap or video first frame) into a palette seed. */
async function sampleDynamicFromPixels(wp: WallpaperMeta): Promise<PaletteSample | null> {
  if (typeof document === 'undefined') return null
  const url = bridge.assetUrl(wp.id, wp.version, wp.kind === 'image' ? (wp.thumb ?? wp.file) : wp.file)
  if (!url) return null
  const canvas = document.createElement('canvas')
  canvas.width = 32
  canvas.height = 20
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return null
  let cleanup: () => void = () => {}
  let bitmap: ImageBitmap | null = null
  try {
    if (wp.kind === 'video') {
      const frame = await loadVideoFrame(url)
      cleanup = frame.cleanup
      ctx.drawImage(frame.el, 0, 0, 32, 20)
    } else {
      let source: CanvasImageSource | null = null
      try {
        const res = await fetch(url, { credentials: 'same-origin' })
        if (res.ok) {
          const blob = await res.blob()
          if (typeof createImageBitmap === 'function') {
            bitmap = await createImageBitmap(blob)
            source = bitmap
          }
        }
      } catch { /* fall back to <img> */ }
      if (!source) source = await loadImageElement(url)
      ctx.drawImage(source, 0, 0, 32, 20)
    }
    const pixels = ctx.getImageData(0, 0, 32, 20).data
    return samplePixels(pixels, 32, 20)
  } catch {
    return null
  } finally {
    try { bitmap?.close() } catch { /* noop */ }
    cleanup()
  }
}

/** Refine the preview seed with real pixels once per wallpaper (no-op after the first try). */
function refineDynamicPalette(wp: WallpaperMeta): void {
  const key = dynamicKeyOf(wp)
  if (key === dynamicSampleKey) return
  dynamicSampleKey = key
  const seq = dynamicSampleSeq
  void sampleDynamicFromPixels(wp).then(sample => {
    if (!sample || seq !== dynamicSampleSeq || key !== dynamicWallpaperKey) return
    if (snap.state.active !== AUTO_THEME_ID) return
    const next = makeWallpaperPack(sample)
    const prev = snap.dynamicPack
    if (next.tokens.accentL === prev.tokens.accentL && next.tokens.bgL === prev.tokens.bgL) return
    snap.dynamicPack = next
    rebuildCss(true)
    if (snap.ready) {
      applyActive()
      emit()
    }
  }).catch(() => { /* preview palette stays */ })
}

/** Apply the active pack: body attribute (selects the CSS block) + wallpaper + host tokens. */
export function applyActive(): void {
  if (typeof document === 'undefined') return
  const st = snap.state
  if (st.active === AUTO_THEME_ID) {
    const wp = currentWallpaper()
    if (wp) {
      if (syncDynamicSeed(wp)) rebuildCss(true)
      refineDynamicPalette(wp)
    }
  }
  const pack = currentPack()
  const id = st.active === NATIVE_PACK_ID || st.active === AUTO_THEME_ID ? st.active : (pack?.id ?? DEFAULT_PACK_ID)
  if (document.body.dataset.vyraPack !== id) document.body.dataset.vyraPack = id
  renderWallpaper(effectiveWallpaper(), st, false, pack)
  // Apply appearance before overriding tokens: overrideTokens emits `theme/change`
  // with the host's current preference, which must already match `state.themeMode`.
  syncHostThemeMode()
  pushHostTokens()
  try {
    window.dispatchEvent(new CustomEvent('vyra-theme:change', { detail: { id } }))
  } catch { /* noop */ }
}

// ── local snapshot (first paint + offline fallback) ─────────────────────────

function readLocal(): VyraState | null {
  try {
    const raw = JSON.parse(localStorage.getItem(LS_KEY) ?? 'null') as { state?: unknown } | null
    return raw && typeof raw === 'object' ? normalizeState(raw.state) : null
  } catch {
    return null
  }
}

/** 插件 apply() 最前面调用：先把 localStorage 快照读进内存，开机动画才能立刻播放。 */
export function hydrateLocalSnapshot(): void {
  const local = readLocal()
  if (local) snap.state = local
  const bootId = resolveBootClipId(snap.state.bootAnimation.id, snap.wallpapers)
  if (bootId) snap.state = { ...snap.state, bootAnimation: { ...snap.state.bootAnimation, id: bootId } }
}

function persistLocal(): void {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify({ state: snap.state, savedAt: new Date().toISOString() }))
  } catch { /* storage full / disabled */ }
}

// ── payload application ────────────────────────────────────────────────────

let lastSig = ''

function signature(state: VyraState = snap.state, packs: Map<string, PackManifest> = snap.packs, wallpapers: WallpaperMeta[] = snap.wallpapers): string {
  return JSON.stringify([
    state.active, state.themeMode, state.wallpaperEnabled, state.wallpaperTakeover, state.wallpaperId, state.wallpaperOpacity, state.auto, state.lockUntil, state.lastSlotKey, state.installed, state.installedWallpapers, state.moodCareEnabled, state.bootAnimation,
    [...packs.entries()].map(([id, p]) => `${id}@${p.version}`).sort(),
    wallpapers.map(w => `${w.id}@${w.version}:${w.kind}:${w.file}`).sort(),
  ])
}

/** Baseline markers for detecting newly appended `care:<emotion>` history entries. */
let careSeenCount = -1
let careSeenLast = ''

function careToastFor(entry: HistoryEntry, wallpaperId: string | null): CareToast | null {
  if (!entry.trigger.startsWith('care:')) return null
  const emotion = entry.trigger.slice(5) as CareEmotion
  const mapping = CARE_MAP.find(c => c.emotion === emotion)
  if (!mapping) return null
  const at = Date.parse(entry.at)
  // Ignore stale history (e.g. old entries replayed after reconnecting); live poll is within seconds.
  if (Number.isFinite(at) && Date.now() - at > 10 * 60_000) return null
  return {
    id: `${entry.at}|${entry.trigger}`,
    at: Date.now(),
    emotion: mapping.emotion,
    label: mapping.label,
    message: mapping.message,
    themeId: mapping.theme,
    wallpaperId: wallpaperId ?? mapping.wallpaper,
  }
}

interface StateLike {
  ok?: boolean
  error?: string
  state?: VyraState
  packs?: PackManifest[]
  official?: PackManifest[]
  wallpapers?: WallpaperMeta[]
}

function applyPayload(payload: StateLike): void {
  if (!payload.state) return
  // v0.4.4: only the 4 curated official themes plus the two special modes are surfaced.
  const map = new Map<string, PackManifest>()
  for (const pack of payload.official ?? BUILTIN_PACKS) map.set(pack.id, pack)
  const nextState = normalizeState(payload.state)
  nextState.active = resolveActiveId(nextState.active, [...map.keys(), ...SPECIAL_PACK_IDS], DEFAULT_PACK_ID)
  // While an externally-adopted appearance is still being persisted, ignore stale host polls.
  if (adoptingThemeMode && nextState.themeMode !== adoptingThemeMode) nextState.themeMode = adoptingThemeMode
  snap.packs = map
  snap.state = nextState
  snap.wallpapers = (payload.wallpapers && payload.wallpapers.length > 0 ? payload.wallpapers : [...BUILTIN_WALLPAPERS]).map(withInferredTags)
  const bootId = resolveBootClipId(snap.state.bootAnimation.id, snap.wallpapers)
  if (bootId) snap.state = { ...snap.state, bootAnimation: { ...snap.state.bootAnimation, id: bootId } }
  if (nextState.active === AUTO_THEME_ID) syncDynamicSeed(currentWallpaper())
  lastSig = signature(snap.state, snap.packs, snap.wallpapers)
  rebuildCss()
  applyActive()

  // Mood-care toast: history is the single source of truth, so auto-detected chat care
  // (host session/event listener) and `vft care` both surface the same floating card.
  const hist = nextState.history
  const lastEntry = hist[hist.length - 1]
  const lastKey = lastEntry ? `${lastEntry.at}|${lastEntry.trigger}` : ''
  let newToast: CareToast | null = null
  if (careSeenCount < 0) {
    // First payload = baseline; never toast for pre-existing history on load.
    careSeenCount = hist.length
    careSeenLast = lastKey
  } else {
    let fresh: HistoryEntry[] = []
    if (hist.length > careSeenCount) fresh = hist.slice(careSeenCount)
    else if (hist.length === careSeenCount && lastKey !== careSeenLast && lastEntry) fresh = [lastEntry]
    careSeenCount = hist.length
    careSeenLast = lastKey
    for (const entry of fresh) {
      const toast = careToastFor(entry, nextState.wallpaperId)
      if (toast) newToast = toast
    }
  }
  if (newToast) snap.careToast = newToast

  if (snap.marketIndex) {
    snap.market = mergeMarket(snap.marketIndex, installedVersions())
    snap.marketWallpapers = mergeWallpaperMarket(snap.marketIndex, nextState.installedWallpapers)
  }
  persistLocal()
  emit()
}

// ── actions ────────────────────────────────────────────────────────────────

export async function refreshFromHost(): Promise<boolean> {
  const payload = await bridge.getState()
  if (!payload || payload.ok !== true) {
    snap.online = false
    return false
  }
  snap.online = true
  applyPayload(payload)
  return true
}

/** Manual switch (`official.ripple`) or mood switch (`mood:calm`). */
export async function switchTo(spec: string, opts: { trigger?: string; lockMinutes?: number; mood?: Mood } = {}): Promise<void> {
  const lockMinutes = opts.lockMinutes ?? 60
  if (snap.online) {
    // No trigger → the host derives it: `mood:<m>` for mood picks, `manual` otherwise.
    const res = await bridge.apply(spec, { trigger: opts.trigger, lockMinutes })
    if (res && res.ok === true && res.state) {
      applyPayload(res)
      return
    }
    if (res && res.error) notify('err', res.error)
  }
  // Offline fallback (built-in packs only).
  let id = spec
  let mood: Mood | undefined = opts.mood
  if (spec.startsWith('mood:')) {
    mood = spec.slice(5) as Mood
    const seed = new Date().toISOString().slice(0, 13)
    const picked = pickByMood(orderedPacks(), mood, seed, [snap.state.active])
    if (!picked) return notify('err', L('没有可用的主题', 'No packs available'))
    id = picked.id
    const wp = pickRotatingWallpaper(snap.state, snap.wallpapers, [mood], Date.now(), `mood|${seed}`)
    if (wp) snap.state = { ...snap.state, wallpaperId: wp.id, wallpaperEnabled: true }
  }
  if (!snap.packs.has(id) && !SPECIAL_PACK_IDS.includes(id)) return notify('err', L(`主题未安装：${id}`, `Pack is not installed: ${id}`))
  const now = Date.now()
  const from = snap.state.active
  let next: VyraState = {
    ...snap.state,
    active: id,
    auto: mood ? { ...snap.state.auto, mood } : snap.state.auto,
    lockUntil: lockMinutes > 0 ? now + lockMinutes * 60_000 : 0,
  }
  next.lastSlotKey = currentSlotKey(next, now)
  if (id !== from) next = pushHistory(next, { at: new Date(now).toISOString(), from, to: id, trigger: opts.trigger ?? (mood ? `mood:${mood}` : 'manual'), ok: true })
  snap.state = next
  lastSig = signature()
  applyActive()
  persistLocal()
  emit()
}

export async function patch(patchBody: StatePatchBody): Promise<void> {
  if (snap.online) {
    const res = await bridge.patchState(patchBody)
    if (res && res.ok === true && res.state) {
      applyPayload(res)
      return
    }
  }
  const merged: VyraState = {
    ...snap.state,
    ...(patchBody.themeMode !== undefined ? { themeMode: patchBody.themeMode } : {}),
    ...(patchBody.wallpaperEnabled !== undefined ? { wallpaperEnabled: patchBody.wallpaperEnabled } : {}),
    ...(patchBody.wallpaperTakeover !== undefined ? { wallpaperTakeover: patchBody.wallpaperTakeover } : {}),
    ...(patchBody.wallpaperId !== undefined ? { wallpaperId: patchBody.wallpaperId } : {}),
    ...(patchBody.wallpaperOpacity !== undefined ? { wallpaperOpacity: patchBody.wallpaperOpacity } : {}),
    ...(patchBody.moodCareEnabled !== undefined ? { moodCareEnabled: patchBody.moodCareEnabled } : {}),
    ...(patchBody.bootAnimation !== undefined ? { bootAnimation: { ...snap.state.bootAnimation, ...patchBody.bootAnimation } } : {}),
    auto: patchBody.auto ? { ...snap.state.auto, ...patchBody.auto } : snap.state.auto,
  }
  snap.state = normalizeState(merged)
  lastSig = signature()
  applyActive()
  persistLocal()
  emit()
}

// ── wallpaper actions ──────────────────────────────────────────────────────

export async function applyWallpaper(id: string): Promise<void> {
  const wp = wallpaperById(id)
  if (!wp) {
    notify('err', L(`壁纸不存在：${id}`, `Unknown wallpaper: ${id}`))
    return
  }
  await patch({ wallpaperId: id, wallpaperEnabled: true, wallpaperTakeover: true })
  notify('ok', L(`已切换壁纸：${wp.name}`, `Wallpaper applied: ${wp.name}`))
}

/** True when this card is the wallpaper currently in effect (pinned or follow-theme recommendation). */
export function isWallpaperSelected(id: string): boolean {
  const st = snap.state
  if (!isWallpaperTakeoverOn(st)) return false
  if (!st.wallpaperEnabled) return false
  if (st.wallpaperId !== null) return st.wallpaperId === id
  return effectiveWallpaper()?.id === id
}

/**
 * Click on a wallpaper card: inactive → apply & pin it; active → uncheck it
 * (turn the wallpaper layer off). Fixes the v0.4.3 bug where clicking the
 * active video wallpaper card re-applied the same id and never unchecked.
 */
export async function toggleWallpaperSelection(id: string): Promise<void> {
  const wp = wallpaperById(id)
  if (!wp) {
    notify('err', L(`壁纸不存在：${id}`, `Unknown wallpaper: ${id}`))
    return
  }
  if (isWallpaperSelected(id)) {
    await patch({ wallpaperEnabled: false })
    notify('ok', L(`已取消勾选壁纸：${wp.name}`, `Wallpaper unchecked: ${wp.name}`))
    return
  }
  await applyWallpaper(id)
}

export async function followThemeWallpaper(): Promise<void> {
  await patch({ wallpaperId: null, wallpaperEnabled: true, wallpaperTakeover: true })
  const wp = currentWallpaper()
  notify('ok', wp ? L(`已改为跟随主题：${wp.name}`, `Following theme: ${wp.name}`) : L('已改为跟随主题', 'Following theme'))
}

/** Live preview while dragging the opacity slider (no emit → does not re-render under the pointer). */
export function previewWallpaperOpacity(value: number): number {
  const opacity = Math.max(0, Math.min(100, Math.round(Number(value) || 0)))
  if (snap.state.wallpaperOpacity !== opacity) {
    snap.state = { ...snap.state, wallpaperOpacity: opacity }
  }
  renderWallpaper(effectiveWallpaper(), snap.state, true, currentPack())
  return opacity
}

export async function uploadWallpaper(file: File): Promise<boolean> {
  if (!snap.online) {
    notify('err', L('离线模式：无法上传壁纸', 'Offline: cannot upload'))
    return false
  }
  if (file.size > 64 * 1024 * 1024) {
    notify('err', L('文件超过 64 MB 上限', 'File is larger than 64 MB'))
    return false
  }
  snap.busy = `upload:${file.name}`
  emit()
  try {
    const buf = await file.arrayBuffer()
    const res = await bridge.upload(file.name, buf, true)
    if (res && res.ok === true && res.state) {
      applyPayload(res)
      if (res.wallpaper) void refineUploadedTags(res.wallpaper, file)
      notify('ok', L(`已上传并应用壁纸：${res.wallpaper?.name ?? file.name}`, `Uploaded and applied: ${res.wallpaper?.name ?? file.name}`))
      return true
    }
    notify('err', res?.error ?? L('上传失败，请确认文件是 JPG/PNG/WebP 图片或 MP4/WebM 视频', 'Upload failed'))
    return false
  } catch {
    notify('err', L('读取文件失败', 'Failed to read the file'))
    return false
  } finally {
    snap.busy = null
    emit()
  }
}

/** 上传后按像素主色补心情标签，让新壁纸能进入自动映射。 */
async function refineUploadedTags(wp: WallpaperMeta, file: File): Promise<void> {
  if (typeof document === 'undefined' || !snap.online) return
  try {
    const url = URL.createObjectURL(file)
    const canvas = document.createElement('canvas')
    canvas.width = 32
    canvas.height = 20
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) { URL.revokeObjectURL(url); return }
    if (wp.kind === 'video') {
      const frame = await loadVideoFrame(url)
      ctx.drawImage(frame.el, 0, 0, 32, 20)
      frame.cleanup()
    } else {
      const img = await loadImageElement(url)
      ctx.drawImage(img, 0, 0, 32, 20)
    }
    URL.revokeObjectURL(url)
    const sample = samplePixels(ctx.getImageData(0, 0, 32, 20).data, 32, 20)
    const moods = moodsFromPalette(sample)
    const tags = {
      mood: [...new Set([...(wp.tags.mood ?? []), ...moods])].slice(0, 3),
      time: wp.tags.time ?? [],
      season: wp.tags.season ?? [],
    }
    await updateWallpaperTags(wp.id, tags)
  } catch { /* filename tags already stored on the host */ }
}

/** 手动改用户上传壁纸的心情标签。 */
export async function updateWallpaperTags(id: string, tags: WallpaperMeta['tags']): Promise<void> {
  if (!snap.online) return
  const res = await bridge.wpTags(id, tags)
  if (res && res.ok === true && res.state) applyPayload(res)
}

export async function installMarketWallpaper(id: string): Promise<boolean> {
  if (!snap.online) {
    notify('err', L('离线模式：无法访问壁纸市场', 'Offline: market is unavailable'))
    return false
  }
  snap.busy = id
  emit()
  let res
  try {
    res = await bridge.wpInstall(id, true)
  } finally {
    snap.busy = null
  }
  if (res && res.ok === true && res.state) {
    applyPayload(res)
    notify('ok', L(`已下载并应用壁纸：${res.wallpaper?.name ?? id}`, `Downloaded and applied: ${res.wallpaper?.name ?? id}`))
    return true
  }
  notify('err', res?.error ?? L('壁纸下载失败', 'Wallpaper download failed'))
  emit()
  return false
}

export async function removeWallpaperById(id: string): Promise<boolean> {
  if (!snap.online) {
    notify('err', L('离线模式：无法删除壁纸', 'Offline: cannot delete'))
    return false
  }
  const name = wallpaperById(id)?.name ?? id
  snap.busy = id
  emit()
  let res
  try {
    res = await bridge.wpRemove(id)
  } finally {
    snap.busy = null
  }
  if (res && res.ok === true && res.state) {
    applyPayload(res)
    notify('ok', L(`已删除壁纸：${name}`, `Deleted: ${name}`))
    return true
  }
  notify('err', res?.error ?? L('删除壁纸失败', 'Delete failed'))
  emit()
  return false
}

export async function installPack(id: string): Promise<boolean> {
  if (!snap.online) {
    notify('err', L('离线模式：无法访问市场', 'Offline: market is unavailable'))
    return false
  }
  snap.busy = id
  emit()
  const res = await bridge.install(id)
  snap.busy = null
  if (res && res.ok === true && res.state) {
    applyPayload(res)
    notify('ok', L(`已安装：${packName(id)}`, `Installed: ${packName(id)}`))
    return true
  }
  notify('err', res?.error ?? L('安装失败', 'Install failed'))
  return false
}

export async function uninstallPack(id: string): Promise<boolean> {
  if (!snap.online) {
    notify('err', L('离线模式：无法卸载', 'Offline: cannot uninstall'))
    return false
  }
  snap.busy = id
  emit()
  const res = await bridge.uninstall(id)
  snap.busy = null
  if (res && res.ok === true && res.state) {
    applyPayload(res)
    notify('ok', L(`已卸载：${packName(id)}`, `Uninstalled: ${id}`))
    return true
  }
  notify('err', res?.error ?? L('卸载失败', 'Uninstall failed'))
  return false
}

export async function loadMarket(force = false): Promise<void> {
  if (!snap.online) {
    snap.marketError = L('离线模式：无法访问市场', 'Offline: market is unavailable')
    emit()
    return
  }
  snap.marketLoading = true
  snap.marketError = null
  emit()
  const res = await bridge.market(force)
  snap.marketLoading = false
  if (res && res.ok === true && res.index) {
    snap.marketIndex = res.index
    snap.marketUrl = res.url ?? snap.marketUrl
    snap.market = mergeMarket(res.index, installedVersions())
    snap.marketWallpapers = mergeWallpaperMarket(res.index, snap.state.installedWallpapers)
    snap.marketFromCache = Boolean(res.fromCache)
    if (res.error) snap.marketError = res.error
    await enforceRevocations()
  } else {
    snap.marketError = res?.error ?? L('市场索引加载失败', 'Failed to load the market index')
  }
  emit()
}

/** A revoked pack that is currently installed is removed; the host falls back to the default. */
async function enforceRevocations(): Promise<void> {
  const revoked = snap.marketIndex?.revoked
  if (!revoked || revoked.length === 0) return
  const active = snap.state.active
  if (isSpecialPack(active)) return
  const version = snap.state.installed[active]
  if (!isRevoked(revoked, active, version)) return
  try {
    await uninstallPack(active)
  } catch { /* best effort */ }
}

// ── loops: host poll + auto tick ───────────────────────────────────────────

let pollTimer: ReturnType<typeof setInterval> | null = null
let tickTimer: ReturnType<typeof setInterval> | null = null
let visibilityHandler: (() => void) | null = null
let polling: Promise<void> | null = null
let ticking = false

/** Pull the host state; concurrent callers share the in-flight request. */
function pollHost(): Promise<void> {
  if (polling) return polling
  if (!snap.online) return Promise.resolve()
  polling = syncFromHost().finally(() => { polling = null })
  return polling
}

/** Fetch the host state once and apply it when it changed. */
async function syncFromHost(): Promise<void> {
  const payload = await bridge.getState()
  if (!payload || payload.ok !== true || !payload.state) {
    if (snap.online) {
      snap.online = false
      emit()
    }
    return
  }
  const map = new Map<string, PackManifest>()
  for (const pack of payload.official ?? BUILTIN_PACKS) map.set(pack.id, pack)
  const wallpapers = payload.wallpapers && payload.wallpapers.length > 0 ? payload.wallpapers : [...BUILTIN_WALLPAPERS]
  if (signature(payload.state, map, wallpapers) !== lastSig) applyPayload(payload)
}

/**
 * Evaluate the auto rules once. `decide()` returns a decision only when the
 * current slot changed, so calling this repeatedly is cheap and idempotent.
 * Overlapping calls (e.g. timer + wake-from-lock) are dropped while one is in flight.
 */
export async function tick(now: number = Date.now()): Promise<void> {
  if (!snap.ready || ticking) return
  ticking = true
  try {
    await runTick(now)
  } finally {
    ticking = false
  }
}

/** Apply one auto-rule decision, persisting it through the host when online. */
async function runTick(now: number): Promise<void> {
  const st = snap.state
  if (!st.auto.enabled) return
  if (st.lockUntil > now) return
  const candidates: RuleCandidate[] = orderedPacks().map(p => ({ id: p.id, tags: p.tags }))
  const decision = decide(st, candidates, now)
  if (!decision) return

  if (decision.id === st.active) {
    let next: VyraState = { ...st, lastSlotKey: decision.slotKey }
    if (!snap.online) next = rematchClientWallpaper(next, now)
    snap.state = next
    lastSig = signature()
    persistLocal()
    if (!snap.online) {
      applyActive()
      emit()
      return
    }
    const res = await bridge.tick({ from: st.active, to: decision.id, slotKey: decision.slotKey, trigger: decision.trigger, reason: decision.reason })
    if (res && res.state) applyPayload(res)
    return
  }
  if (snap.online) {
    const res = await bridge.tick({ from: st.active, to: decision.id, slotKey: decision.slotKey, trigger: decision.trigger, reason: decision.reason })
    if (res && res.state) {
      applyPayload(res)
      if (snap.state.active === decision.id) notify('ok', L(`已按时段/规则切换为「${packName(decision.id)}」`, `Auto-switched to ${packName(decision.id)}`))
      return
    }
  }
  const next = rematchClientWallpaper(pushHistory(
    { ...st, active: decision.id, lastSlotKey: decision.slotKey },
    { at: new Date(now).toISOString(), from: st.active, to: decision.id, trigger: `${decision.trigger}:${decision.reason}`, ok: true },
  ), now)
  snap.state = next
  lastSig = signature()
  applyActive()
  persistLocal()
  emit()
}

/** 离线自动换肤时同步改壁纸，让心情 / 时段和画面保持一致。 */
function rematchClientWallpaper(state: VyraState, now: number): VyraState {
  const wp = pickAutoWallpaper(state, snap.wallpapers, snap.packs.get(state.active)?.tags.mood, now)
  return wp ? { ...state, wallpaperId: wp.id } : state
}

export function stopLoops(): void {
  if (pollTimer !== null) clearInterval(pollTimer)
  if (tickTimer !== null) clearInterval(tickTimer)
  pollTimer = null
  tickTimer = null
  if (visibilityHandler) document.removeEventListener('visibilitychange', visibilityHandler)
  visibilityHandler = null
}

export function startLoops(): void {
  stopLoops()
  pollTimer = setInterval(() => { if (document.visibilityState === 'visible') void pollHost() }, HOST_POLL_MS)
  tickTimer = setInterval(() => { if (document.visibilityState === 'visible') void tick() }, TICK_MS)
  visibilityHandler = () => {
    if (document.visibilityState === 'visible') {
      refreshWallpaper()
      // 先拿到宿主最新状态，再判断是否需要自动换肤。
      void pollHost().then(() => tick())
    }
  }
  document.addEventListener('visibilitychange', visibilityHandler)
}

let modeObserver: MutationObserver | null = null

/** Re-render wallpaper when DSH flips light/dark (body[data-ds-dark-theme]). */
export function watchColorMode(): () => void {
  if (typeof MutationObserver === 'undefined') return () => {}
  modeObserver = new MutationObserver(() => {
    // Only the wallpaper depends on light/dark (host tokens already carry both modes).
    if (snap.ready) refreshWallpaper()
  })
  modeObserver.observe(document.body, { attributes: true, attributeFilter: ['data-ds-dark-theme', 'class'] })
  return () => {
    modeObserver?.disconnect()
    modeObserver = null
  }
}

/** Boot: local snapshot → first paint → host truth → loops. */
export async function init(): Promise<void> {
  if (snap.ready) return
  hydrateLocalSnapshot()
  snap.ready = true
  rebuildCss(true)
  applyActive()
  emit()
  await refreshFromHost()
  if (snap.online) void loadMarket(false)
  startLoops()
  window.setTimeout(() => { void tick() }, 1200)
}

/** Full unload: stop timers, drop injected styles and the body attribute. */
export function teardown(): void {
  stopLoops()
  snap.ready = false
  try {
    document.getElementById(STYLE_ID)?.remove()
    document.body.removeAttribute('data-vyra-pack')
    clearDialogWallpaper()
  } catch { /* noop */ }
  try { hostTokenDispose?.() } catch { /* noop */ }
  hostTokenDispose = null
  hostTokenSig = ''
  packsSignature = ''
  lastSig = ''
  careSeenCount = -1
  careSeenLast = ''
  snap.careToast = null
  dynamicWallpaperKey = ''
  dynamicSampleKey = ''
  dynamicSampleSeq += 1
  snap.dynamicPack = makeWallpaperPack(samplePreview(builtinWallpaper(DEFAULT_WALLPAPER_ID)?.preview))
}