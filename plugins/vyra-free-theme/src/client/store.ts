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
import { BUILTIN_BY_ID, BUILTIN_PACKS, DEFAULT_PACK_ID, OFFICIAL_PACKS } from '../shared/packs.js'
import { BUILTIN_WALLPAPERS, builtinWallpaper, wallpaperForTheme } from '../shared/wallpapers.js'
import { mergeMarket, mergeWallpaperMarket, isRevoked, resolveEntryUrl, type MarketRow, type WallpaperMarketRow } from '../shared/market.js'
import { currentSlotKey, decide, pickByMood, type RuleCandidate } from '../shared/rules.js'
import { defaultState, normalizeState, pushHistory, resolveActiveId } from '../shared/state.js'
import { buildThemeCss, buildThemeTokenOverrides } from '../shared/tokens.js'
import type { MarketIndex, Mood, PackManifest, ThemeMode, VyraState, WallpaperMeta } from '../shared/types.js'
import { PLUGIN_ID, PLUGIN_VERSION } from '../meta.js'

export interface Notice {
  kind: 'ok' | 'err'
  text: string
  at: number
}

export interface AppSnapshot {
  ready: boolean
  online: boolean
  state: VyraState
  packs: Map<string, PackManifest>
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

const OFFICIAL_ORDER = new Map(OFFICIAL_PACKS.map((p, i) => [p.id, i]))

/** Built-in packs in catalog order, then installed packs (official first, then by id). */
export function orderedPacks(): PackManifest[] {
  return [...snap.packs.values()].sort((a, b) => {
    const da = OFFICIAL_ORDER.get(a.id)
    const db = OFFICIAL_ORDER.get(b.id)
    if (da !== undefined || db !== undefined) return (da ?? 500) - (db ?? 500)
    return a.id.localeCompare(b.id)
  })
}

export function currentPack(): PackManifest | undefined {
  return snap.packs.get(snap.state.active) ?? snap.packs.get(DEFAULT_PACK_ID) ?? BUILTIN_BY_ID.get(DEFAULT_PACK_ID)
}

export function packName(id: string): string {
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

/** The wallpaper currently on screen: pinned id, or the active theme's recommended one. */
export function currentWallpaper(): WallpaperMeta | undefined {
  if (!snap.state.wallpaperEnabled) return undefined
  const st = snap.state
  if (st.wallpaperId) return wallpaperById(st.wallpaperId)
  const pack = currentPack()
  if (pack?.defaultWallpaper) {
    const hit = wallpaperById(pack.defaultWallpaper)
    if (hit) return hit
  }
  return wallpaperForTheme(st.active, snap.wallpapers)
}

/** Recommended wallpaper of a given theme pack (built-in pairing first). */
export function wallpaperForPack(pack: PackManifest | undefined): WallpaperMeta | undefined {
  if (!pack) return undefined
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
  const sig = packs.map(p => `${p.id}@${p.version}`).join('|')
  if (!force && sig === packsSignature) return
  packsSignature = sig
  ensureStyle().textContent = buildThemeCss(packs)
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
  const pack = currentPack()
  try {
    if (!pack) {
      if (hostTokenDispose) hostTokenDispose()
      hostTokenDispose = null
      hostTokenSig = ''
      return
    }
    const translucent = snap.state.wallpaperEnabled && Boolean(currentWallpaper())
    const sig = `${pack.id}@${pack.version}:${translucent ? 'wp' : 'opaque'}`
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
  renderWallpaper(currentWallpaper(), snap.state, false, currentPack())
}

/** Apply the active pack: body attribute (selects the CSS block) + wallpaper + host tokens. */
export function applyActive(): void {
  if (typeof document === 'undefined') return
  const pack = currentPack()
  const id = pack?.id ?? DEFAULT_PACK_ID
  if (document.body.dataset.vyraPack !== id) document.body.dataset.vyraPack = id
  renderWallpaper(currentWallpaper(), snap.state, false, pack)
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

function persistLocal(): void {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify({ state: snap.state, savedAt: new Date().toISOString() }))
  } catch { /* storage full / disabled */ }
}

// ── payload application ────────────────────────────────────────────────────

let lastSig = ''

function signature(state: VyraState = snap.state, packs: Map<string, PackManifest> = snap.packs, wallpapers: WallpaperMeta[] = snap.wallpapers): string {
  return JSON.stringify([
    state.active, state.themeMode, state.wallpaperEnabled, state.wallpaperId, state.wallpaperOpacity, state.auto, state.lockUntil, state.lastSlotKey, state.installed, state.installedWallpapers,
    [...packs.entries()].map(([id, p]) => `${id}@${p.version}`).sort(),
    wallpapers.map(w => `${w.id}@${w.version}:${w.kind}:${w.file}`).sort(),
  ])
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
  const map = new Map<string, PackManifest>()
  for (const pack of payload.official ?? BUILTIN_PACKS) map.set(pack.id, pack)
  for (const pack of payload.packs ?? []) map.set(pack.id, pack)
  const nextState = normalizeState(payload.state)
  nextState.active = resolveActiveId(nextState.active, map.keys(), DEFAULT_PACK_ID)
  // While an externally-adopted appearance is still being persisted, ignore stale host polls.
  if (adoptingThemeMode && nextState.themeMode !== adoptingThemeMode) nextState.themeMode = adoptingThemeMode
  snap.packs = map
  snap.state = nextState
  snap.wallpapers = payload.wallpapers && payload.wallpapers.length > 0 ? payload.wallpapers : [...BUILTIN_WALLPAPERS]
  lastSig = signature(snap.state, snap.packs, snap.wallpapers)
  rebuildCss()
  applyActive()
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
    const picked = pickByMood(orderedPacks(), mood, new Date().toISOString().slice(0, 13), [snap.state.active])
    if (!picked) return notify('err', L('没有可用的主题', 'No packs available'))
    id = picked.id
  }
  if (!snap.packs.has(id)) return notify('err', L(`主题未安装：${id}`, `Pack is not installed: ${id}`))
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
    ...(patchBody.wallpaperId !== undefined ? { wallpaperId: patchBody.wallpaperId } : {}),
    ...(patchBody.wallpaperOpacity !== undefined ? { wallpaperOpacity: patchBody.wallpaperOpacity } : {}),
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
  await patch({ wallpaperId: id, wallpaperEnabled: true })
  notify('ok', L(`已切换壁纸：${wp.name}`, `Wallpaper applied: ${wp.name}`))
}

export async function followThemeWallpaper(): Promise<void> {
  await patch({ wallpaperId: null, wallpaperEnabled: true })
  const wp = currentWallpaper()
  notify('ok', wp ? L(`已改为跟随主题：${wp.name}`, `Following theme: ${wp.name}`) : L('已改为跟随主题', 'Following theme'))
}

/** Live preview while dragging the opacity slider (no emit → does not re-render under the pointer). */
export function previewWallpaperOpacity(value: number): number {
  const opacity = Math.max(0, Math.min(100, Math.round(Number(value) || 0)))
  if (snap.state.wallpaperOpacity !== opacity) {
    snap.state = { ...snap.state, wallpaperOpacity: opacity }
  }
  renderWallpaper(currentWallpaper(), snap.state, true, currentPack())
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
  if (isBuiltinPack(active)) return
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
let polling = false

async function pollHost(): Promise<void> {
  if (polling || !snap.online) return
  polling = true
  try {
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
    for (const pack of payload.packs ?? []) map.set(pack.id, pack)
    const wallpapers = payload.wallpapers && payload.wallpapers.length > 0 ? payload.wallpapers : [...BUILTIN_WALLPAPERS]
    if (signature(payload.state, map, wallpapers) !== lastSig) applyPayload(payload)
  } finally {
    polling = false
  }
}

/**
 * Evaluate the auto rules once. `decide()` returns a decision only when the
 * current slot changed, so calling this repeatedly is cheap and idempotent.
 */
export async function tick(now: number = Date.now()): Promise<void> {
  if (!snap.ready) return
  const st = snap.state
  if (!st.auto.enabled) return
  if (st.lockUntil > now) return
  const candidates: RuleCandidate[] = orderedPacks().map(p => ({ id: p.id, tags: p.tags }))
  const decision = decide(st, candidates, now)
  if (!decision) return

  if (decision.id === st.active) {
    snap.state = { ...st, lastSlotKey: decision.slotKey }
    lastSig = signature()
    persistLocal()
    if (snap.online) void bridge.tick({ from: st.active, to: decision.id, slotKey: decision.slotKey, trigger: decision.trigger, reason: decision.reason })
    return
  }
  if (snap.online) {
    const res = await bridge.tick({ from: st.active, to: decision.id, slotKey: decision.slotKey, trigger: decision.trigger, reason: decision.reason })
    if (res && res.state) {
      applyPayload(res)
      notify('ok', L(`已按时段/规则切换为「${packName(decision.id)}」`, `Auto-switched to ${packName(decision.id)}`))
      return
    }
  }
  const next = pushHistory(
    { ...st, active: decision.id, lastSlotKey: decision.slotKey },
    { at: new Date(now).toISOString(), from: st.active, to: decision.id, trigger: `${decision.trigger}:${decision.reason}`, ok: true },
  )
  snap.state = next
  lastSig = signature()
  applyActive()
  persistLocal()
  emit()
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
      void pollHost()
      void tick()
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
  const local = readLocal()
  if (local) snap.state = local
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
}