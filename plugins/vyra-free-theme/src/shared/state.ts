/**
 * State model, defaults and migrations.
 *
 * state.json is the single source of truth for what is active, what is
 * installed and which rules run. Every read goes through `normalizeState`, so
 * a hand-edited, truncated or older file can never crash the plugin — it is
 * repaired to the closest valid state (unknown active pack falls back to the
 * built-in default).
 */
import { DEFAULT_PACK_ID } from './packs.js'
import { DEFAULT_WALLPAPER_ID } from './wallpapers.js'
import { isAutoTrigger } from './schema.js'
import {
  AUTO_TRIGGERS,
  INTERVAL_MINUTES,
  MOODS,
  type AutoTrigger,
  type BootAnimationConfig,
  type HistoryEntry,
  type ThemeMode,
  type VyraState,
} from './types.js'

export const STATE_SCHEMA_VERSION = 3 as const
export const MAX_HISTORY = 50
export const DEFAULT_INTERVAL_MINUTES = 60
export const DEFAULT_AVOID_RECENT = 3
export const DEFAULT_WALLPAPER_OPACITY = 80
export const MAX_WALLPAPER_OPACITY = 100
export const DEFAULT_TRIGGERS: AutoTrigger[] = ['time', 'season', 'interval']
/** Default boot animation: the bundled rain-window video, once per launch. */
export const DEFAULT_BOOT_ANIMATION_ID = 'wp.rain-window-video'
export const MAX_BOOT_PLAYS = 5
export const DEFAULT_BOOT_ANIMATION = (): BootAnimationConfig => ({ enabled: true, id: DEFAULT_BOOT_ANIMATION_ID, plays: 1, skippable: true })

const PACK_ID_RE = /^[a-z][a-z0-9-]*(\.[a-z0-9][a-z0-9-]*)+$/
const VERSION_RE = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/
const MODES: ThemeMode[] = ['system', 'light', 'dark']

export function defaultState(): VyraState {
  return {
    schemaVersion: STATE_SCHEMA_VERSION,
    active: DEFAULT_PACK_ID,
    themeMode: 'system',
    wallpaperEnabled: true,
    wallpaperTakeover: true,
    // v0.4.4: fresh installs start with the bundled 5s video wallpaper pinned.
    wallpaperId: DEFAULT_WALLPAPER_ID,
    wallpaperOpacity: DEFAULT_WALLPAPER_OPACITY,
    auto: {
      enabled: true,
      triggers: [...DEFAULT_TRIGGERS],
      mood: null,
      intervalMinutes: DEFAULT_INTERVAL_MINUTES,
      avoidRecent: DEFAULT_AVOID_RECENT,
    },
    lockUntil: 0,
    lastSlotKey: '',
    history: [],
    installed: {},
    installedWallpapers: {},
    moodCareEnabled: true,
    bootAnimation: DEFAULT_BOOT_ANIMATION(),
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

function normalizeHistoryEntry(raw: unknown): HistoryEntry | null {
  if (!isRecord(raw)) return null
  if (typeof raw.at !== 'string' || typeof raw.from !== 'string' || typeof raw.to !== 'string') return null
  if (typeof raw.trigger !== 'string' || typeof raw.ok !== 'boolean') return null
  if (raw.at.length > 40 || raw.from.length > 80 || raw.to.length > 80 || raw.trigger.length > 120) return null
  return { at: raw.at, from: raw.from, to: raw.to, trigger: raw.trigger, ok: raw.ok }
}

/** Migrations are applied in order; v3 is the current shape. */
const MIGRATIONS: Record<number, (raw: Record<string, unknown>) => Record<string, unknown>> = {
  // 0 → 1: legacy (pre-rewrite) state files had unrelated shapes; keep only what maps cleanly.
  0: raw => ({ ...raw, schemaVersion: 1 }),
  // 1 → 2: wallpapers became a first-class catalog. v1 shipped gradients with the
  // wallpaper layer off by default, so upgrade turns the layer on (follow-the-theme).
  1: raw => ({
    ...raw,
    schemaVersion: 2,
    wallpaperEnabled: true,
    wallpaperId: null,
    installedWallpapers: {},
  }),
  // 2 → 3: the scrim knob (`wallpaperDim`, 0-60) was replaced by a direct wallpaper
  // opacity (`wallpaperOpacity`, 0-100): the wallpaper layer now fades itself over the
  // theme base colour instead of dimming behind a scrim.
  2: raw => {
    const { wallpaperDim: _legacyDim, ...rest } = raw
    return { ...rest, schemaVersion: 3, wallpaperOpacity: DEFAULT_WALLPAPER_OPACITY }
  },
}

/** Repair any input into a valid VyraState. Never throws. */
export function normalizeState(raw: unknown): VyraState {
  const base = defaultState()
  if (!isRecord(raw)) return base

  let working: Record<string, unknown> = raw
  let version = typeof working.schemaVersion === 'number' ? working.schemaVersion : 0
  if (version !== STATE_SCHEMA_VERSION) {
    // Unknown / legacy: run migrations up to the current version, else start from defaults.
    let guard = 0
    while (version < STATE_SCHEMA_VERSION && guard < 8) {
      const step = MIGRATIONS[version]
      if (!step) break
      working = step(working)
      version = typeof working.schemaVersion === 'number' ? working.schemaVersion : version + 1
      guard += 1
    }
    if (version !== STATE_SCHEMA_VERSION) return base
  }

  const next: VyraState = { ...base }

  if (typeof working.active === 'string' && PACK_ID_RE.test(working.active) && working.active.length <= 64) next.active = working.active
  if (typeof working.themeMode === 'string' && (MODES as string[]).includes(working.themeMode)) next.themeMode = working.themeMode as ThemeMode
  if (typeof working.wallpaperEnabled === 'boolean') next.wallpaperEnabled = working.wallpaperEnabled
  if (typeof working.wallpaperTakeover === 'boolean') next.wallpaperTakeover = working.wallpaperTakeover
  if (working.wallpaperId === null) next.wallpaperId = null
  else if (typeof working.wallpaperId === 'string' && PACK_ID_RE.test(working.wallpaperId) && working.wallpaperId.length <= 64) next.wallpaperId = working.wallpaperId
  if (typeof working.wallpaperOpacity === 'number' && Number.isFinite(working.wallpaperOpacity)) {
    next.wallpaperOpacity = Math.max(0, Math.min(MAX_WALLPAPER_OPACITY, Math.round(working.wallpaperOpacity)))
  }
  if (typeof working.lockUntil === 'number' && Number.isFinite(working.lockUntil) && working.lockUntil >= 0) next.lockUntil = working.lockUntil
  if (typeof working.lastSlotKey === 'string' && working.lastSlotKey.length <= 200) next.lastSlotKey = working.lastSlotKey
  if (typeof working.marketUrl === 'string' && /^https?:\/\//.test(working.marketUrl) && working.marketUrl.length <= 300) next.marketUrl = working.marketUrl

  if (isRecord(working.auto)) {
    const a = working.auto
    if (typeof a.enabled === 'boolean') next.auto.enabled = a.enabled
    if (Array.isArray(a.triggers)) {
      // An explicit empty list means "no automatic trigger": keep it (the user turned everything off).
      next.auto.triggers = [...new Set(a.triggers.filter(isAutoTrigger))]
    }
    if (a.mood === null || (typeof a.mood === 'string' && (MOODS as readonly string[]).includes(a.mood))) {
      next.auto.mood = a.mood as VyraState['auto']['mood']
    }
    if (typeof a.intervalMinutes === 'number' && (INTERVAL_MINUTES as readonly number[]).includes(a.intervalMinutes)) {
      next.auto.intervalMinutes = a.intervalMinutes
    }
    if (typeof a.avoidRecent === 'number' && Number.isFinite(a.avoidRecent)) {
      next.auto.avoidRecent = Math.max(0, Math.min(20, Math.trunc(a.avoidRecent)))
    }
  }

  if (Array.isArray(working.history)) {
    next.history = working.history.map(normalizeHistoryEntry).filter((e): e is HistoryEntry => e !== null).slice(-MAX_HISTORY)
  }

  if (isRecord(working.installed)) {
    for (const [id, ver] of Object.entries(working.installed)) {
      if (PACK_ID_RE.test(id) && typeof ver === 'string' && VERSION_RE.test(ver)) next.installed[id] = ver
    }
  }

  if (isRecord(working.installedWallpapers)) {
    for (const [id, ver] of Object.entries(working.installedWallpapers)) {
      if (PACK_ID_RE.test(id) && typeof ver === 'string' && VERSION_RE.test(ver)) next.installedWallpapers[id] = ver
    }
  }

  if (typeof working.moodCareEnabled === 'boolean') next.moodCareEnabled = working.moodCareEnabled

  if (isRecord(working.bootAnimation)) {
    const b = working.bootAnimation
    if (typeof b.enabled === 'boolean') next.bootAnimation.enabled = b.enabled
    if (typeof b.id === 'string' && PACK_ID_RE.test(b.id) && b.id.length <= 64) next.bootAnimation.id = b.id
    if (typeof b.plays === 'number' && Number.isFinite(b.plays)) {
      next.bootAnimation.plays = Math.max(1, Math.min(MAX_BOOT_PLAYS, Math.round(b.plays)))
    }
    if (typeof b.skippable === 'boolean') next.bootAnimation.skippable = b.skippable
  }

  return next
}

/** Append an entry to a copied history (ring buffer capped at MAX_HISTORY). */
export function pushHistory(state: VyraState, entry: HistoryEntry): VyraState {
  return { ...state, history: [...state.history, entry].slice(-MAX_HISTORY) }
}

export function recordInstalled(state: VyraState, id: string, version: string): VyraState {
  return { ...state, installed: { ...state.installed, [id]: version } }
}

/**
 * Remove an installed pack; if it was active, fall back to `fallbackId`
 * (the built-in default) so the UI is never left pointing at a missing pack.
 */
export function recordUninstalled(state: VyraState, id: string, fallbackId: string = DEFAULT_PACK_ID): VyraState {
  const installed = { ...state.installed }
  delete installed[id]
  return { ...state, installed, active: state.active === id ? fallbackId : state.active }
}

/** Resolve a possibly-missing active id against the packs actually known. */
export function resolveActiveId(active: string, knownIds: Iterable<string>, fallbackId: string = DEFAULT_PACK_ID): string {
  const known = new Set(knownIds)
  return known.has(active) ? active : fallbackId
}

/** Resolve a pinned wallpaper id: unknown ids fall back to follow-the-theme (`null`). */
export function resolveWallpaperId(wallpaperId: string | null, knownIds: Iterable<string>): string | null {
  if (!wallpaperId) return null
  const known = new Set(knownIds)
  return known.has(wallpaperId) ? wallpaperId : null
}

/** True when `trigger` belongs to the closed trigger vocabulary (public helper for CLI args). */
export function parseTriggers(list: string[]): AutoTrigger[] {
  return list.filter(isAutoTrigger)
}

export { AUTO_TRIGGERS }