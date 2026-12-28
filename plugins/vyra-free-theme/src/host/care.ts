/**
 * 情绪关怀（mood care）宿主实现。
 *
 * 两条入口共用同一套逻辑：
 *   1. 对话自动觉察：宿主监听 `session/event` 里用户亲手发的 `user/message`，
 *      用共享的 `detectCareFromMessage()` 识别明显情绪，直接换主题 + 壁纸并写一条
 *      `care:<emotion>` 历史；浏览器半侧轮询到这条历史后弹出关怀提示。
 *   2. 内置技能 / CLI：`vft care <情绪词>` 仍走同一个 `applyCare()`。
 *
 * 自动觉察默认开启，可在 设置 › 主题与壁纸 › 自动切换 里关闭（`moodCareEnabled`）。
 * 「官方原版」模式视为用户主动回到原生外观，不自动换肤；同一情绪 30 分钟内不重复触发。
 */
import { detectCareFromMessage, type CareMapping } from '../shared/care.js'
import { pickWallpaperForCare } from '../shared/mood-map.js'
import { NATIVE_PACK_ID } from '../shared/packs.js'
import { pushHistory } from '../shared/state.js'
import type { VyraState } from '../shared/types.js'
import { applyPackById, localWallpapers, patchState, readState, writeState } from './store.js'

export const CARE_LOCK_MINUTES = 90
export const CARE_SAME_EMOTION_COOLDOWN_MS = 30 * 60_000

export interface CareApplyOptions {
  /** Minutes the care choice is protected from scheduled auto rules. Default 90. */
  lockMinutes?: number
  /** Auto mode: if the user had switched the wallpaper layer off, keep it off (only swap the pinned id). */
  preserveDisabledWallpaper?: boolean
  now?: number
}

export interface CareApplyResult {
  mapping: CareMapping
  state: VyraState
  from: string
  to: string
  fromWallpaper: string | null
  toWallpaper: string | null
  wallpaperChanged: boolean
}

/** Pull plain text out of a DSH message content (string or `{ type: 'text', text }[]`). */
export function extractMessageText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  let out = ''
  for (const block of content) {
    if (block && typeof block === 'object' && (block as { type?: unknown }).type === 'text') {
      const text = (block as { text?: unknown }).text
      if (typeof text === 'string') out += text
    }
  }
  return out
}

/** True only for a message the user actually typed in chat (not runtime-context / skill-catalog / time-context). */
export function isUserAuthoredMessage(event: unknown): boolean {
  if (!event || typeof event !== 'object') return false
  const e = event as { type?: unknown; surfaceOp?: unknown; data?: { source?: { kind?: unknown }; role?: unknown } }
  if (e.type !== 'user/message') return false
  if (e.surfaceOp !== undefined && e.surfaceOp !== 'append') return false
  if (e.data?.source?.kind !== 'user') return false
  return true
}

/**
 * Apply a mood-care mapping: theme + recommended wallpaper + a `care:<emotion>` history entry
 * (even when the theme was already active, so the client can show a toast for a wallpaper-only switch).
 */
export function applyCare(dir: string, mapping: CareMapping, opts: CareApplyOptions = {}): CareApplyResult {
  const now = opts.now ?? Date.now()
  const before = readState(dir)
  const lockMinutes = opts.lockMinutes ?? CARE_LOCK_MINUTES
  const applied = applyPackById(dir, mapping.theme, {
    trigger: `care:${mapping.emotion}`,
    lockMinutes: Number.isFinite(lockMinutes) ? lockMinutes : CARE_LOCK_MINUTES,
    now,
  })

  const picked = pickWallpaperForCare(mapping, localWallpapers(dir))
  let state: VyraState
  if (picked) {
    // patchState({ wallpaperId }) turns both the wallpaper layer and takeover on; restore the
    // user's explicit off choices (disabled layer / takeover handed to another plugin).
    const patch: { wallpaperId: string; wallpaperEnabled: boolean; wallpaperTakeover: boolean } = {
      wallpaperId: picked.id,
      wallpaperEnabled: !(opts.preserveDisabledWallpaper && before.wallpaperEnabled === false),
      wallpaperTakeover: before.wallpaperTakeover !== false,
    }
    state = patchState(dir, patch)
  } else {
    state = readState(dir)
  }

  const careTrigger = `care:${mapping.emotion}`
  const nowIso = new Date(now).toISOString()
  const last = state.history[state.history.length - 1]
  // applyPackById() already records a history entry when the theme changed (even at
  // the 50-entry cap, where length stops growing) — detect it by timestamp, not length.
  const recorded = last?.trigger === careTrigger && last?.at === nowIso
  if (!recorded) {
    state = writeState(dir, pushHistory(state, {
      at: nowIso,
      from: before.active,
      to: state.active,
      trigger: careTrigger,
      ok: true,
    }))
  }

  return {
    mapping,
    state,
    from: before.active,
    to: state.active,
    fromWallpaper: before.wallpaperId,
    toWallpaper: state.wallpaperId,
    wallpaperChanged:
      before.wallpaperId !== state.wallpaperId ||
      before.wallpaperEnabled !== state.wallpaperEnabled ||
      before.wallpaperTakeover !== state.wallpaperTakeover,
  }
}

/**
 * Automatic care for one session event. Returns the result when a switch happened, else null.
 * Never throws for ordinary non-matching events.
 */
export function maybeAutoCare(dir: string, event: unknown, now: number = Date.now()): CareApplyResult | null {
  if (!isUserAuthoredMessage(event)) return null
  const data = (event as { data?: { content?: unknown } }).data
  const text = extractMessageText(data?.content).trim()
  if (!text) return null
  const mapping = detectCareFromMessage(text)
  if (!mapping) return null

  const state = readState(dir)
  if (state.moodCareEnabled === false) return null
  // 官方原版 = 用户主动要求回到 DSH 原生外观，不打断。
  if (state.active === NATIVE_PACK_ID) return null

  const careTrigger = `care:${mapping.emotion}`
  for (let i = state.history.length - 1; i >= 0; i -= 1) {
    const entry = state.history[i]
    if (!entry || !entry.trigger.startsWith('care:')) continue
    if (entry.trigger === careTrigger) {
      const at = Date.parse(entry.at)
      if (Number.isFinite(at) && now - at >= 0 && now - at < CARE_SAME_EMOTION_COOLDOWN_MS) return null
    }
    break
  }

  return applyCare(dir, mapping, {
    lockMinutes: CARE_LOCK_MINUTES,
    preserveDisabledWallpaper: state.wallpaperEnabled === false,
    now,
  })
}