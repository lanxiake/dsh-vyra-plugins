/**
 * vyra-cardshop-ad · 配置与频控
 *
 * 所有状态都存放在调用方传入的 storage（默认 localStorage）里，
 * 键名前缀统一为 `vyra-cardshop-ad:`，插件的其它数据不受影响。
 *
 * 设计约束（对齐 modeladd 的 productNotice 与需求文档）：
 * - 永久关闭优先级最高（`off` 一关，横幅和对话卡片都不再自动出现）；
 * - 个性化可单独关闭，关掉后只按权重排序，不读兴趣；
 * - 对话收尾的卡片每个本地自然日最多展示 frequency.chat 条（默认 1，范围 1–3），
 *   且所有插件共用这一份额度；
 * - 插件市场横幅是常驻广告位，不占次数、不受每日额度限制；
 * - 曝光历史只保留最近 HISTORY_LIMIT 条。
 */

export const STORAGE_PREFIX = 'vyra-cardshop-ad:'
export const STATE_KEY = STORAGE_PREFIX + 'state'
export const HISTORY_LIMIT = 200
export const DEFAULT_FREQUENCY = 1
export const MIN_FREQUENCY = 1
export const MAX_FREQUENCY = 3

/** 默认配置 */
export const DEFAULT_CONFIG = Object.freeze({
  /** 永久关闭（true 时任何自动展示都不发生，主动搜索不受限） */
  off: false,
  /** 是否按兴趣/场景推荐；false 时只看热度 */
  personalized: true,
  /** 每日最多自动展示条数（旧字段，等价于 frequency.chat） */
  frequencyPerDay: DEFAULT_FREQUENCY,
  /**
   * 对话收尾卡片的每日上限。
   * 插件市场横幅是常驻广告位，不占次数，所以额度只有 chat 一份。
   */
  frequency: Object.freeze({ chat: DEFAULT_FREQUENCY }),
  /** 用户显式配置的偏好场景/兴趣标签（“根据场景推荐”） */
  interests: [],
})

/**
 * 曝光位置：
 * - `market`：插件市场面板里的常驻横幅（不占次数）
 * - `chat`：对话收尾时技能推的卡片式商品推荐（所有插件共用同一份额度）
 */
export const SURFACES = Object.freeze(['market', 'chat'])

/** 把任意输入收敛成合法 surface；旧数据没有 surface 一律算市场横幅 */
export function normalizeSurface(value) {
  return value === 'chat' ? 'chat' : 'market'
}

/** 本地自然日键，例如 2026-12-24 */
export function dayKey(date = new Date()) {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

/** 把频率夹紧到合法区间 */
export function clampFrequency(value) {
  const n = Number(value)
  if (!Number.isFinite(n)) return DEFAULT_FREQUENCY
  return Math.min(MAX_FREQUENCY, Math.max(MIN_FREQUENCY, Math.round(n)))
}

/** 规范化一份配置（宽松输入 → 合法输出） */
export function normalizeConfig(input = {}) {
  const legacy = clampFrequency(
    input.frequencyPerDay == null ? DEFAULT_FREQUENCY : input.frequencyPerDay,
  )
  const bySurface = input.frequency && typeof input.frequency === 'object' ? input.frequency : {}
  // 只有对话收尾限次数；旧数据里的 frequency.market 直接忽略（市场横幅已改为常驻）
  const chat = clampFrequency(bySurface.chat == null ? legacy : bySurface.chat)
  const frequency = { chat }
  return {
    off: input.off === true,
    personalized: input.personalized !== false,
    // 旧字段继续镜像写入，旧版插件读到的额度还在
    frequencyPerDay: chat,
    frequency,
    interests: Array.isArray(input.interests)
      ? input.interests.filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim().toLowerCase())
      : [],
  }
}

/** 内存兜底存储：在没有 localStorage 的环境（Node 测试）里使用 */
export function createMemoryStorage() {
  const map = new Map()
  return {
    getItem(key) {
      return map.has(key) ? map.get(key) : null
    },
    setItem(key, value) {
      map.set(key, String(value))
    },
    removeItem(key) {
      map.delete(key)
    },
  }
}

/** 读取持久状态（配置 + 曝光历史） */
export function loadState(storage) {
  const raw = storage.getItem(STATE_KEY)
  if (!raw) {
    return { config: normalizeConfig(DEFAULT_CONFIG), history: [] }
  }
  try {
    const parsed = JSON.parse(raw)
    return {
      config: normalizeConfig(parsed.config || {}),
      history: Array.isArray(parsed.history) ? parsed.history.slice(-HISTORY_LIMIT) : [],
    }
  } catch {
    return { config: normalizeConfig(DEFAULT_CONFIG), history: [] }
  }
}

/** 写入持久状态 */
export function saveState(storage, state) {
  const payload = {
    config: normalizeConfig(state.config),
    history: (state.history || []).slice(-HISTORY_LIMIT),
  }
  storage.setItem(STATE_KEY, JSON.stringify(payload))
  return payload
}

/** 更新部分配置并返回新状态 */
export function updateConfig(storage, patch = {}) {
  const state = loadState(storage)
  const next = { ...state.config, ...patch }
  // 旧的 frequencyPerDay 与新的 frequency.chat 是同一份额度（对话收尾）；
  // frequency 支持只给 {chat:2}，未提的字段保持原值。
  if (patch.frequencyPerDay != null && patch.frequency == null) {
    next.frequency = { ...state.config.frequency, chat: patch.frequencyPerDay }
  } else if (patch.frequency && typeof patch.frequency === 'object') {
    next.frequency = { ...state.config.frequency, ...patch.frequency }
  }
  const merged = normalizeConfig(next)
  const saved = saveState(storage, { ...state, config: merged })
  return saved.config
}

/**
 * 今天某个位置已经自动展示了几条（不给 surface 时按全部位置统计）。
 *
 * 只数 `source === 'auto'`：用户在对话里主动搜索/比价不该吃掉自动推荐的额度，
 * 否则「问了一次腾讯视频 → 今天横幅和收尾都没了」。
 */
export function todayCount(state, date = new Date(), surface = null) {
  const key = dayKey(date)
  const want = surface === null ? null : normalizeSurface(surface)
  return (state.history || []).filter((h) => {
    if (!h || h.day !== key) return false
    if (h.source !== undefined && h.source !== 'auto') return false
    if (want === null) return true
    return normalizeSurface(h.surface) === want
  }).length
}

/**
 * 是否允许在某个位置自动展示。
 * 返回 { allowed, reason }，reason ∈ off | frequency | ok
 *
 * - `off` 最高优先级：一关，横幅和对话卡片都不再自动出现；
 * - `market`（插件市场横幅）是常驻广告位：只要没被永久关闭就允许，不占次数；
 * - `chat`（对话收尾卡片）：每天最多 frequency.chat 条，所有插件共享这一份计数。
 */
export function canAutoShow(state, date = new Date(), surface = 'market') {
  if (state.config.off) return { allowed: false, reason: 'off' }
  const place = normalizeSurface(surface)
  if (place === 'market') return { allowed: true, reason: 'ok' }
  const limit = state.config.frequency?.chat ?? state.config.frequencyPerDay ?? DEFAULT_FREQUENCY
  if (todayCount(state, date, 'chat') >= limit) {
    return { allowed: false, reason: 'frequency' }
  }
  return { allowed: true, reason: 'ok' }
}

/** 记录一次曝光 */
export function recordExposure(storage, ad, { source = 'auto', date = new Date(), surface = 'market' } = {}) {
  const state = loadState(storage)
  const entry = {
    id: ad?.id ?? '',
    source,
    surface: normalizeSurface(surface),
    day: dayKey(date),
    at: date.toISOString(),
  }
  const history = [...state.history, entry].slice(-HISTORY_LIMIT)
  return saveState(storage, { ...state, history })
}

/**
 * 同步占一个自动展示名额（防并发重复弹）。
 *
 * 为什么需要：同一台机器上可能同时装了两个插件，它们各自 `next()`。
 * `next()` 里要先 await 目录加载，如果只在 await 之后才写曝光历史，
 * 两个插件会都通过频控、都弹一条，频率上限形同虚设。
 * 浏览器里 localStorage 同步读写 + 单线程，所以在 await 之前先落一条
 * `pending` 占位就等于原子操作。
 *
 * @returns {{allowed:boolean, reason:string, token:string|null}}
 */
export function reserveExposure(storage, { source = 'auto', date = new Date(), surface = 'market' } = {}) {
  const place = normalizeSurface(surface)
  const state = loadState(storage)
  const gate = canAutoShow(state, date, place)
  if (!gate.allowed) return { allowed: false, reason: gate.reason, token: null }
  const token = `${date.getTime()}-${Math.random().toString(36).slice(2, 8)}`
  const entry = { id: '', source, surface: place, day: dayKey(date), at: date.toISOString(), pending: token }
  saveState(storage, { ...state, history: [...state.history, entry] })
  return { allowed: true, reason: 'ok', token }
}

/** 把占位换成真实曝光记录（id 落定） */
export function commitExposure(storage, token, ad) {
  const state = loadState(storage)
  if (!token) return state
  let done = false
  const history = state.history.map((h) => {
    if (!done && h && h.pending === token) {
      done = true
      return { id: ad?.id ?? '', source: h.source, surface: h.surface, day: h.day, at: h.at }
    }
    return h
  })
  return saveState(storage, { ...state, history })
}

/** 撤销占位（没挑到广告时把名额还回去） */
export function releaseExposure(storage, token) {
  const state = loadState(storage)
  if (!token) return state
  return saveState(storage, {
    ...state,
    history: state.history.filter((h) => !(h && h.pending === token)),
  })
}

/**
 * 某个广告的最近曝光时间（毫秒），没有则返回 null。
 * 用于推荐算法里的重复惩罚。
 */
export function lastSeenAt(state, id) {
  for (let i = state.history.length - 1; i >= 0; i -= 1) {
    const h = state.history[i]
    if (h && h.id === id && h.at) {
      const t = Date.parse(h.at)
      if (Number.isFinite(t)) return t
    }
  }
  return null
}
