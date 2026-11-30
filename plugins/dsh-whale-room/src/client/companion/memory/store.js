/**
 * 长期记忆的存储。
 *
 * ## 三层结构（来自 Memobase 的设计）
 *
 *   画像 profile    几十条，长期。她「知道」关于用户的事
 *   事件 event      几百条，30 天滚动。发生过什么
 *   反思 reflection 十几条，可选。从多条事件推出来的结论
 *
 * ## 为什么用单文件 JSON
 *
 * 调研了 Generative Agents（三份 JSON 存档）、basic-memory（文件即真相）、
 * airi（IndexedDB 全量索引）——**几百条量级不需要任何数据库或向量索引**。
 * 全量读入内存 + 线性打分，单次 < 1ms。
 *
 * 更重要的是：**用户能看、能改**。这不是个黑盒，
 * 她记错了什么，用户可以打开文件改掉。
 *
 * ## 版本号
 *
 * 结构变了就换 key（`:v1` → `:v2`），旧数据自然失效。
 * 不写迁移逻辑——丢一次记忆比读到不兼容的数据好。
 */

import { safeLocalStorage } from '../../config/storage.js'

export const MEMORY_KEY = 'dsh-whale-room:memory:v1'

/** 事件保留多久（30 天）。 */
const EVENT_TTL_MS = 30 * 24 * 60 * 60 * 1000

/** 硬上限：超过就按重要性淘汰。防止无限增长。 */
const MAX_EVENTS = 500
const MAX_PROFILES = 80
const MAX_REFLECTIONS = 30

/**
 * 空的记忆库。
 *
 * 每次 load 失败都返回这个——**记忆坏了不该让房间打不开**。
 */
export function emptyMemory() {
  return { version: 1, profiles: [], events: [], reflections: [] }
}

/**
 * 创建一个记忆库。
 *
 * @param backend  { getItem, setItem, removeItem }，默认 localStorage
 * @param warn     警告回调（测试用）
 * @param now      可注入时钟
 */
export function createMemoryStore(backend = safeLocalStorage(), warn = () => {}, now = () => Date.now()) {
  let data = emptyMemory()

  /** 从存储读。任何异常都返回空记忆，不抛错。 */
  function load() {
    try {
      const raw = backend.getItem(MEMORY_KEY)
      if (!raw) return (data = emptyMemory())
      const parsed = JSON.parse(raw)
      if (!parsed || typeof parsed !== 'object') {
        warn('记忆不是一个对象，忽略')
        return (data = emptyMemory())
      }
      // 缺字段时补齐——可能是更早版本写的
      data = {
        version: 1,
        profiles: Array.isArray(parsed.profiles) ? parsed.profiles : [],
        events: Array.isArray(parsed.events) ? parsed.events : [],
        reflections: Array.isArray(parsed.reflections) ? parsed.reflections : [],
      }
      return data
    } catch (error) {
      warn(`读取记忆失败: ${error?.message ?? error}`)
      return (data = emptyMemory())
    }
  }

  /** 写盘。失败返回 false，界面要提示，不能假装存好了。 */
  function save() {
    try {
      backend.setItem(MEMORY_KEY, JSON.stringify(data))
      return true
    } catch (error) {
      warn(`保存记忆失败: ${error?.message ?? error}`)
      return false
    }
  }

  /**
   * 裁掉过期和过多的条目。
   *
   * 两个维度都管：
   *   · 时间：30 天前的事件没意义了（但 schedule 未解决的例外）
   *   · 数量：超上限时按重要性淘汰，不按时间——
   *     重要性 9 的旧事件比重要性 1 的新事件更值得留
   */
  function prune() {
    const t = now()
    const cutoff = t - EVENT_TTL_MS

    data.events = data.events.filter((e) => {
      // 未解决的 schedule 事件不因时间淘汰——
      // 「三周前承诺的事还没做」恰恰是最该记住的
      if (e.kind === 'schedule' && e.resolvedAt === null) return true
      return e.ts >= cutoff
    })

    if (data.events.length > MAX_EVENTS) {
      data.events.sort((a, b) => (b.importance ?? 0) - (a.importance ?? 0))
      data.events.length = MAX_EVENTS
    }
    if (data.profiles.length > MAX_PROFILES) {
      // 钉住的不淘汰，其余按更新时间
      data.profiles.sort((a, b) => {
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1
        return (b.updatedAt ?? 0) - (a.updatedAt ?? 0)
      })
      data.profiles.length = MAX_PROFILES
    }
    if (data.reflections.length > MAX_REFLECTIONS) {
      data.reflections.sort((a, b) => (b.ts ?? 0) - (a.ts ?? 0))
      data.reflections.length = MAX_REFLECTIONS
    }
  }

  let seq = 0
  const nextId = (prefix) => {
    seq += 1
    return `${prefix}_${now().toString(36)}_${seq}`
  }

  return {
    load,
    save,
    get: () => data,

    /**
     * 记一条事件。
     *
     * @param e.text       一句话描述
     * @param e.kind       'event' | 'info' | 'schedule'
     * @param e.importance 1~10
     * @param e.resolvedAt schedule 专用：什么时候解决的
     */
    addEvent(e) {
      if (!e?.text) return null
      const event = {
        id: nextId('e'),
        ts: e.ts ?? now(),
        text: String(e.text),
        kind: e.kind ?? 'event',
        importance: clampImportance(e.importance),
        lastAccessed: e.ts ?? now(),
        // schedule 才有 resolvedAt；其余为 null
        resolvedAt: e.kind === 'schedule' ? (e.resolvedAt ?? null) : null,
      }
      data.events.push(event)
      prune()
      save()
      return event
    },

    /** 记一条画像。同一个 topic+subTopic 会覆盖而不是新增。 */
    upsertProfile(p) {
      if (!p?.content) return null
      const existing = data.profiles.find(
        (x) => x.topic === p.topic && x.subTopic === p.subTopic,
      )
      if (existing) {
        // 覆盖内容但保留钉住状态——用户钉住的不该因为更新而解除
        existing.content = String(p.content)
        existing.updatedAt = now()
        save()
        return existing
      }
      const profile = {
        id: nextId('p'),
        topic: p.topic ?? 'misc',
        subTopic: p.subTopic ?? '',
        content: String(p.content),
        updatedAt: now(),
        pinned: Boolean(p.pinned),
      }
      data.profiles.push(profile)
      prune()
      save()
      return profile
    },

    /** 记一条反思。 */
    addReflection(r) {
      if (!r?.text) return null
      const item = {
        id: nextId('r'),
        ts: now(),
        text: String(r.text),
        derivedFrom: Array.isArray(r.derivedFrom) ? r.derivedFrom : [],
      }
      data.reflections.push(item)
      prune()
      save()
      return item
    },

    /**
     * 标记一条 schedule 已解决。
     *
     * 这是「她记得你昨天在赶 deadline，今天问结果」的收尾——
     * 用户说了「做完了」，就该把它标记掉，否则她一直问。
     */
    resolveEvent(id) {
      const e = data.events.find((x) => x.id === id)
      if (!e) return false
      e.resolvedAt = now()
      save()
      return true
    },

    /** 更新访问时间。检索命中时调用，让常被想起的记忆更靠前。 */
    touch(ids) {
      const t = now()
      const set = new Set(ids)
      for (const e of data.events) {
        if (set.has(e.id)) e.lastAccessed = t
      }
      save()
    },

    /** 清空（用户主动「让她忘掉」）。 */
    clear() {
      data = emptyMemory()
      try { backend.removeItem(MEMORY_KEY) } catch { /* ignore */ }
      return true
    },

    /** 统计（调试用）。 */
    stats: () => ({
      profiles: data.profiles.length,
      events: data.events.length,
      reflections: data.reflections.length,
    }),
  }
}

function clampImportance(v) {
  const n = Number(v)
  if (!Number.isFinite(n)) return 3
  return Math.max(1, Math.min(10, Math.round(n)))
}