/**
 * 宿主层偏好存储：模式 / 场景 / 不透明度 / 蒙版 / 暂停 / 工位 / Dock 展开 / 待办。
 *
 * 双层持久化：
 *   ① localStorage（同步、首屏即用；桌面自定义协议下可能不可用，失败静默回退内存）；
 *   ② Host `/plugins/dsh-whale-room/prefs`（异步读，debounce 写；跨重启稳定，同 dsh-video-skin 落盘思路）。
 */
import {
  CAMERA_MODES,
  CAMERA_VIEW_LIMITS,
  DEFAULT_AGENTS,
  DEFAULT_PREFS,
  DEFAULT_TASKS,
  DEFAULT_TODOS,
  DOCK_PLACEMENTS,
  HUD_POSITION_MAX,
  MODES,
  PREFS_STORAGE_KEY,
  SCENE_IDS,
  TIME_PHASES,
} from './constants.js'

/** 落盘字段白名单：瞬态字段不入库（cameraAutoFollow / sceneOnly / paused）。 */
const PERSIST_KEYS = [
  'mode',
  'scene',
  'timePhase',
  'surfaceAlpha',
  'veil',
  'officeOpen',
  'dockExpanded',
  'dockPlacement',
  'dockOffset',
  'hudVisible',
  'hudPosition',
  'cameraMode',
  'fixedCameraViews',
  'todos',
]

export function serializePrefs(state) {
  const out = {}
  for (const key of PERSIST_KEYS) out[key] = state[key]
  return out
}

const TODO_STATES = new Set(['doing', 'todo', 'done'])
const SAVE_DEBOUNCE_MS = 350

const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v)
const round2 = (n) => Math.round(n * 100) / 100
const round4 = (n) => Math.round(n * 10000) / 10000
const clamp = (n, min, max) => Math.min(max, Math.max(min, n))

/** HUD 位置归一化：{ x, y } 有限数值（视口 px）；其他一律回退默认（null）。 */
export function normalizeHudPosition(value) {
  if (!isObject(value)) return null
  const x = Number(value.x)
  const y = Number(value.y)
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null
  return {
    x: Math.round(clamp(x, 0, HUD_POSITION_MAX)),
    y: Math.round(clamp(y, 0, HUD_POSITION_MAX)),
  }
}

/** 固定机位视角归一化：仅允许合法场景 + 有限数值，并夹到安全范围。 */
export function normalizeFixedCameraViews(value) {
  if (!isObject(value)) return {}
  const out = {}
  for (const [scene, view] of Object.entries(value)) {
    if (!SCENE_IDS.has(scene) || !isObject(view)) continue
    const yaw = Number(view.yaw)
    const pitch = Number(view.pitch)
    const zoom = Number(view.zoom)
    if (!Number.isFinite(yaw) || !Number.isFinite(pitch) || !Number.isFinite(zoom)) continue
    out[scene] = {
      yaw: round4(clamp(yaw, -CAMERA_VIEW_LIMITS.yaw, CAMERA_VIEW_LIMITS.yaw)),
      pitch: round4(clamp(pitch, -CAMERA_VIEW_LIMITS.pitch, CAMERA_VIEW_LIMITS.pitch)),
      zoom: round4(clamp(zoom, CAMERA_VIEW_LIMITS.zoomMin, CAMERA_VIEW_LIMITS.zoomMax)),
    }
  }
  return out
}

function normalizeTodos(list) {
  if (!Array.isArray(list)) return DEFAULT_TODOS.map((t) => ({ ...t }))
  return list.slice(0, 20).flatMap((item) => {
    if (!isObject(item)) return []
    const text = String(item.text ?? '').trim().slice(0, 80)
    if (!text) return []
    return [{ text, state: TODO_STATES.has(item.state) ? item.state : 'todo' }]
  })
}

/** 归一化完整偏好（非法字段回退 base）。 */
export function normalizePrefs(raw, base = DEFAULT_PREFS) {
  const input = isObject(raw) ? raw : {}
  const pick = (key) => (Object.hasOwn(input, key) ? input[key] : base[key])
  const mode = pick('mode')
  const scene = pick('scene')
  const alpha = pick('surfaceAlpha')
  const veil = pick('veil')
  const cameraMode = pick('cameraMode')
  const dockPlacement = pick('dockPlacement')
  const dockOffset = pick('dockOffset')
  const timePhase = pick('timePhase')
  return {
    mode: MODES.includes(mode) ? mode : base.mode,
    scene: SCENE_IDS.has(scene) ? scene : base.scene,
    timePhase: TIME_PHASES.has(timePhase) ? timePhase : (base.timePhase ?? 'auto'),
    surfaceAlpha: round2(clamp(typeof alpha === 'number' && Number.isFinite(alpha) ? alpha : base.surfaceAlpha, 0.05, 1)),
    veil: round2(clamp(typeof veil === 'number' && Number.isFinite(veil) ? veil : base.veil, 0, 0.6)),
    paused: typeof pick('paused') === 'boolean' ? pick('paused') : base.paused,
    officeOpen: typeof pick('officeOpen') === 'boolean' ? pick('officeOpen') : base.officeOpen,
    dockExpanded: typeof pick('dockExpanded') === 'boolean' ? pick('dockExpanded') : base.dockExpanded,
    dockPlacement: DOCK_PLACEMENTS.includes(dockPlacement) ? dockPlacement : (base.dockPlacement ?? 'bottom'),
    dockOffset: round4(
      clamp(
        typeof dockOffset === 'number' && Number.isFinite(dockOffset) ? dockOffset : Number(base.dockOffset ?? 0.5),
        0,
        1,
      ),
    ),
    hudVisible: typeof pick('hudVisible') === 'boolean' ? pick('hudVisible') : (base.hudVisible ?? true),
    hudPosition: normalizeHudPosition(Object.hasOwn(input, 'hudPosition') ? input.hudPosition : base.hudPosition),
    cameraMode: CAMERA_MODES.includes(cameraMode) ? cameraMode : (base.cameraMode ?? 'fixed'),
    fixedCameraViews: normalizeFixedCameraViews(
      Object.hasOwn(input, 'fixedCameraViews') ? input.fixedCameraViews : base.fixedCameraViews,
    ),
    cameraAutoFollow: typeof pick('cameraAutoFollow') === 'boolean' ? pick('cameraAutoFollow') : (base.cameraAutoFollow ?? false),
    sceneOnly: typeof pick('sceneOnly') === 'boolean' ? pick('sceneOnly') : (base.sceneOnly ?? false),
    todos: Object.hasOwn(input, 'todos') ? normalizeTodos(input.todos) : normalizeTodos(base.todos),
  }
}

/** 当前生效的镜头模式：自动跟随优先，否则取用户手动设置。 */
export function effectiveCameraMode(prefs) {
  return prefs.cameraAutoFollow ? 'follow' : prefs.cameraMode
}

/** 把偏好里的 todos 与默认 Agent/任务合成原型 `setStatus` 需要的结构。 */
export function prefsToStatus(prefs) {
  const todos = prefs.todos ?? DEFAULT_TODOS
  const doing = todos.filter((t) => t.state === 'doing').length
  const todo = todos.filter((t) => t.state === 'todo').length
  const done = todos.filter((t) => t.state === 'done').length
  const running = DEFAULT_AGENTS.filter((a) => a.state === 'running').length
  return {
    busy: running > 0 || doing > 0,
    agents: DEFAULT_AGENTS.map((a) => ({ ...a })),
    tasks: { ...DEFAULT_TASKS, doing, todo, done },
    todos: todos.map((t) => ({ ...t })),
  }
}

function readLocal() {
  try {
    const raw = localStorage.getItem(PREFS_STORAGE_KEY)
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

function writeLocal(prefs) {
  try {
    localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs))
  } catch {
    /* 自定义协议 / 隐私模式禁用 Web Storage 时忽略 */
  }
}

/**
 * @param {{ boot?: { defaultMode?: string, prefsUrl?: string } }} options
 */
export function createStore({ boot = {} } = {}) {
  const base = { ...DEFAULT_PREFS, mode: boot.defaultMode || DEFAULT_PREFS.mode }
  // paused 是瞬态：旧版本落盘过的 paused:true 不应在重启后把场景冻住（否则 WASD / 固定视角全被锁死）
  const local = readLocal()
  if (local && typeof local === 'object' && !Array.isArray(local)) delete local.paused
  let state = normalizePrefs(local, base)
  const listeners = new Set()
  let saveTimer = 0
  let dirty = false
  let saving = Promise.resolve()

  const notify = (meta) => {
    for (const listener of listeners) {
      try {
        listener(state, meta)
      } catch (error) {
        console.warn('[dsh-whale-room] store listener failed:', error)
      }
    }
  }

  const postPrefs = (payload, { keepalive = false } = {}) => {
    if (!boot.prefsUrl || typeof fetch !== 'function') return Promise.resolve(false)
    try {
      return fetch(boot.prefsUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
        cache: 'no-store',
        keepalive,
      })
        .then((res) => res.ok)
        .catch(() => false)
    } catch {
      return Promise.resolve(false)
    }
  }

  const scheduleSave = (payload) => {
    dirty = true
    if (saveTimer) clearTimeout(saveTimer)
    saveTimer = setTimeout(() => {
      saveTimer = 0
      dirty = false
      saving = saving.then(() => postPrefs(payload)).catch(() => false)
    }, SAVE_DEBOUNCE_MS)
  }

  return {
    get: () => state,

    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },

    /** 合并并归一化；meta.persist=false 表示仅瞬态变更（不写本地 / 不提交 Host）。 */
    patch(partial, meta = {}) {
      const next = normalizePrefs({ ...state, ...partial }, base)
      const changed = JSON.stringify(next) !== JSON.stringify(state)
      state = next
      if (!changed) return state
      if (meta.persist !== false) {
        const payload = serializePrefs(state)
        writeLocal(payload)
        scheduleSave(payload)
      }
      notify(meta)
      return state
    },

    /** 首屏后向 Host 拉一次落盘偏好；文件里有的字段覆盖本地。 */
    async loadRemote() {
      if (!boot.prefsUrl || typeof fetch !== 'function') return state
      try {
        const res = await fetch(boot.prefsUrl, { cache: 'no-store' })
        if (!res.ok) return state
        const data = await res.json()
        const remote = isObject(data?.prefs) ? { ...data.prefs } : null
        if (!remote || Object.keys(remote).length === 0) return state
        delete remote.paused
        return this.patch(remote, { source: 'remote', persist: false })
      } catch {
        return state
      }
    },

    /** 立刻把未落盘的改动写回去（测试 / 页面隐藏时用）。 */
    async flush() {
      if (saveTimer) {
        clearTimeout(saveTimer)
        saveTimer = 0
      }
      if (!dirty) return saving
      dirty = false
      const payload = serializePrefs(state)
      saving = saving.then(() => postPrefs(payload)).catch(() => false)
      return saving
    },

    /** pagehide 兜底：keepalive 发送最后一次改动。 */
    flushOnPageHide() {
      if (!dirty) return
      dirty = false
      if (saveTimer) clearTimeout(saveTimer)
      saveTimer = 0
      void postPrefs(serializePrefs(state), { keepalive: true })
    },

    dispose() {
      if (saveTimer) clearTimeout(saveTimer)
      listeners.clear()
    },
  }
}