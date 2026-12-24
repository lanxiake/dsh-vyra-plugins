/**
 * Auto-switch rule engine (pure, deterministic, timezone-local).
 *
 * Triggers, in priority order: manual/agent lock → mood → time → season →
 * interval. `decide()` answers "should the active pack change right now?";
 * it returns null when the current slot was already evaluated, which is what
 * keeps a reload (or a wake-from-sleep) from re-rolling the theme.
 */
import type { AutoTrigger, Mood, PackTags, Season, TimeOfDay, VyraState } from './types.js'

export interface RuleCandidate {
  id: string
  tags: PackTags
}

export interface Decision {
  id: string
  trigger: AutoTrigger
  /** Human readable rule trace stored in history, e.g. `time=day,mood=focus`. */
  reason: string
  slotKey: string
}

/** 06–11 morning · 11–17 day · 17–20 dusk · else night (local clock). */
export function periodOf(date: Date): TimeOfDay {
  const h = date.getHours()
  if (h >= 6 && h < 11) return 'morning'
  if (h >= 11 && h < 17) return 'day'
  if (h >= 17 && h < 20) return 'dusk'
  return 'night'
}

/** Meteorological seasons (northern hemisphere), month based. */
export function seasonOf(date: Date): Season {
  const m = date.getMonth()
  if (m >= 2 && m <= 4) return 'spring'
  if (m >= 5 && m <= 7) return 'summer'
  if (m >= 8 && m <= 10) return 'autumn'
  return 'winter'
}

/** Absolute-time slot for interval rotation: never accumulates drift. */
export function intervalSlot(now: number, minutes: number): number {
  const span = Math.max(1, Math.min(24 * 60, Math.round(minutes))) * 60_000
  return Math.floor(now / span)
}

/** FNV-1a 32-bit — stable seed across client / CLI / host. */
export function hashSeed(input: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

/** mulberry32 PRNG: same seed → same sequence everywhere. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Slot identity for the triggers that are enabled; changes only when a trigger fires. */
export function currentSlotKey(state: Pick<VyraState, 'auto'>, now: number | Date): string {
  const date = typeof now === 'number' ? new Date(now) : now
  const t = state.auto.triggers
  const parts: string[] = []
  if (t.includes('mood')) parts.push(`m${state.auto.mood ?? '-'}`)
  if (t.includes('time')) parts.push(`t${periodOf(date)}`)
  if (t.includes('season')) parts.push(`s${seasonOf(date)}`)
  if (t.includes('interval')) parts.push(`i${intervalSlot(date.getTime(), state.auto.intervalMinutes)}`)
  return parts.join('|') || 'none'
}

function seededPick<T extends { id: string }>(items: T[], key: string): T {
  const rand = mulberry32(hashSeed(key))()
  const index = Math.min(items.length - 1, Math.floor(rand * items.length))
  return items[index]
}

/**
 * Next automatic decision, or null when there is nothing to do.
 * Pure: never mutates `state`; the caller persists `slotKey` + history.
 */
export function decide(state: Pick<VyraState, 'auto' | 'active' | 'history' | 'lastSlotKey'>, candidates: RuleCandidate[], now: number | Date): Decision | null {
  const date = typeof now === 'number' ? new Date(now) : now
  const enabled = state.auto.triggers
  if (!enabled.length) return null
  const pool = candidates
  if (!pool.length) return null

  const key = currentSlotKey(state, date)
  if (key === state.lastSlotKey) return null

  const dims: Array<{ trigger: AutoTrigger; ids: Set<string>; label: string }> = []
  if (enabled.includes('mood') && state.auto.mood) {
    const mood = state.auto.mood
    dims.push({ trigger: 'mood', ids: new Set(pool.filter(c => c.tags.mood.includes(mood)).map(c => c.id)), label: `mood=${mood}` })
  }
  if (enabled.includes('time')) {
    const period = periodOf(date)
    dims.push({ trigger: 'time', ids: new Set(pool.filter(c => c.tags.time.includes(period)).map(c => c.id)), label: `time=${period}` })
  }
  if (enabled.includes('season')) {
    const season = seasonOf(date)
    dims.push({ trigger: 'season', ids: new Set(pool.filter(c => c.tags.season.includes(season)).map(c => c.id)), label: `season=${season}` })
  }

  // Interval-only rotation: every slot rotates over the whole pool.
  let matched: RuleCandidate[] = pool
  if (dims.length > 0) {
    matched = pool.filter(c => dims.every(d => d.ids.has(c.id)))
    if (matched.length === 0) matched = pool.filter(c => dims.some(d => d.ids.has(c.id)))
    if (matched.length === 0) matched = pool
  }

  // Avoid the most recent N picks unless that would leave nothing to choose from.
  const avoid = Math.max(0, Math.min(20, Math.trunc(state.auto.avoidRecent)))
  if (avoid > 0) {
    const recent = new Set(state.history.slice(-avoid).map(h => h.to))
    const fresh = matched.filter(c => !recent.has(c.id))
    if (fresh.length > 0) matched = fresh
  }
  // Prefer a different pack than the one already active when there is a choice.
  if (matched.length > 1) {
    const others = matched.filter(c => c.id !== state.active)
    if (others.length > 0) matched = others
  }

  const picked = seededPick(matched, `${key}|${matched.map(c => c.id).join(',')}`)
  const primary = dims.length > 0 ? dims[0].trigger : 'interval'
  return {
    id: picked.id,
    trigger: primary,
    reason: dims.length > 0 ? dims.map(d => d.label).join(',') : `interval=${state.auto.intervalMinutes}m`,
    slotKey: key,
  }
}

/**
 * Pick a pack for an explicit mood request (Agent / CLI `apply mood:<m>`).
 * Mood hits first; if nothing is tagged with that mood, falls back to the
 * pool minus recently used ids. Deterministic for a given salt.
 */
export function pickByMood(candidates: RuleCandidate[], mood: Mood, salt = '', exclude: string[] = []): RuleCandidate | null {
  if (!candidates.length) return null
  let pool = candidates.filter(c => c.tags.mood.includes(mood))
  if (pool.length === 0) pool = candidates
  if (exclude.length > 0 && pool.length > exclude.length) {
    const excluded = new Set(exclude)
    pool = pool.filter(c => !excluded.has(c.id))
  }
  return seededPick(pool, `mood|${mood}|${salt}|${pool.map(c => c.id).join(',')}`)
}