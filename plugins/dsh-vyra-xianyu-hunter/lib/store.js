// 状态与快照的读写层。
//
// 设计取舍：
// - 研究对象 / 监控规则 / 告警：数据量极小（几十到几百条），用单个 JSON 文件持久化，
//   避免引入 SQLite 原生依赖（插件要求零外部依赖）。
// - 采集快照：沿用 collect.py 写的 snapshots-YYYY-MM-DD.jsonl，按目录签名缓存，目录一变就重读。

import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const FILE_PATTERN = /^snapshots-(\d{4}-\d{2}-\d{2})\.jsonl$/

function readJson(file, fallback) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return fallback
  }
}

/**
 * 原始 payload（collect.py 写的）→ 契约里的 Snapshot 形状。
 *
 * 这是整个插件唯一的「形状适配点」：下游 metrics/subject/plan 只认契约字段，
 * 采集端字段变化（_ts → capturedAt 之类）只需要改这里。
 */
function normalizePayload(payload, day) {
  const items = Array.isArray(payload.items)
    ? payload.items.map((it) => ({
        itemId: String(it.item_id ?? it.itemId ?? it.id ?? ''),
        title: String(it.title ?? ''),
        price: it.price ?? null,
        // 「N人想要」在采集端可能在 extra 字符串或 labels 里，原样带上让 parseWant 解析
        want: it.want ?? null,
        extra: it.extra ?? '',
        labels: Array.isArray(it.labels) ? it.labels : [],
        seller: String(it.seller_nick ?? it.seller ?? ''),
        region: String(it.location ?? it.region ?? ''),
        url: String(it.url ?? ''),
        // 下面三项原来被白名单丢掉了，导致面板拿不到；现在原样透传，由上层统一规整
        rank: it.rank ?? null,
        original_price: it.original_price ?? null,
        badge: it.badge ?? '',
      }))
    : []
  const supply = Number.isFinite(Number(payload.reported_match_count))
    ? Number(payload.reported_match_count)
    : payload.supply ?? null
  return {
    subjectId: payload.subjectId ?? `keyword:${payload._keyword}`,
    day: day || String(payload.day || payload._day || payload._ts || '').slice(0, 10),
    capturedAt: payload._ts || payload.capturedAt || '',
    sortBy: payload.sortBy || payload._sortBy || 'default',
    supply,
    sampled: items.length,
    items,
    source: payload.source || 'goofish-cli',
  }
}

function writeJson(file, value) {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
}

/* ------------------------------------------------------------------ *
 * 状态文件：研究对象 / 监控规则 / 告警 / 交接记录
 * ------------------------------------------------------------------ */

export function createState({ dataDir }) {
  const files = {
    subjects: join(dataDir, 'subjects.json'),
    watches: join(dataDir, 'watches.json'),
    alerts: join(dataDir, 'alerts.json'),
    handoffs: join(dataDir, 'handoffs.json'),
    collect: join(dataDir, 'collect-state.json'),
    relevance: join(dataDir, 'relevance-cache.json'),
    itemOverrides: join(dataDir, 'item-overrides.json'),
    assistant: join(dataDir, 'assistant.json'),
    topics: join(dataDir, 'topics.json'),
    judgeCache: join(dataDir, 'judge-cache.json'),
    judgeOverrides: join(dataDir, 'judge-overrides.json'),
  }

  const read = (key, fallback) => readJson(files[key], fallback)

  return {
    files,
    subjects: () => read('subjects', { items: [] }).items || [],
    saveSubjects: (items) => writeJson(files.subjects, { items, updatedAt: new Date().toISOString() }),
    watches: () => read('watches', { items: [] }).items || [],
    saveWatches: (items) => writeJson(files.watches, { items }),
    alerts: () => read('alerts', { items: [] }).items || [],
    saveAlerts: (items) => writeJson(files.alerts, { items: items.slice(-500) }),
    handoffs: () => read('handoffs', { items: [] }).items || [],
    saveHandoffs: (items) => writeJson(files.handoffs, { items: items.slice(-500) }),
    collectState: () => read('collect', { lastScanAt: 0, perSubject: {} }),
    saveCollectState: (value) => writeJson(files.collect, value),
    /**
     * AI 相关性判定缓存：键是 `对象id::标题hash`。
     * 同一批商品标题不会每次都重新调模型（一次 30 条约 5-10 秒）。
     */
    relevanceCache: () => read('relevance', { items: {} }).items || {},
    saveRelevanceCache: (items) => writeJson(files.relevance, { items, updatedAt: new Date().toISOString() }),
    /**
     * 样本商品的手动增删。快照是采集端写的、只读，用户改动单独存这里，
     * 读的时候合并——这样重新采集不会冲掉用户的手动修改。
     * 结构：{ removed: { 对象id: { itemId: 时间 } }, added: { 对象id: [item...] } }
     */
    itemOverrides: () => {
      const raw = read('itemOverrides', { removed: {}, added: {} })
      return { removed: raw.removed || {}, added: raw.added || {} }
    },
    saveItemOverrides: (value) => writeJson(files.itemOverrides, {
      removed: value.removed || {},
      added: value.added || {},
      updatedAt: new Date().toISOString(),
    }),
    /** 问 AI 浮窗绑定的 DSH 会话，以及面板当前选中的研究对象。 */
    assistant: () => read('assistant', { sessionId: '', context: null }),
    saveAssistant: (value) => {
      const prev = readJson(files.assistant, { sessionId: '', context: null })
      writeJson(files.assistant, {
        ...prev,
        ...(value && typeof value === 'object' ? value : {}),
        updatedAt: new Date().toISOString(),
      })
    },
    /** 商机课题；文件不存在时由 index.js 触发一次性迁移 */
    hasTopics: () => existsSync(files.topics),
    topics: () => read('topics', { items: [] }).items || [],
    saveTopics: (items) => writeJson(files.topics, { items, updatedAt: new Date().toISOString() }),
    /** 课题三分类缓存：键 `topicId::intentHash::itemId` → { class, reason, judgeMode } */
    judgeCache: () => read('judgeCache', { items: {} }).items || {},
    saveJudgeCache: (items) => writeJson(files.judgeCache, { items, updatedAt: new Date().toISOString() }),
    /** 手动改判：{ topicId: { itemId: { class, reason, at } } }，跨意图修改保留 */
    judgeOverrides: () => read('judgeOverrides', { items: {} }).items || {},
    saveJudgeOverrides: (items) => writeJson(files.judgeOverrides, { items, updatedAt: new Date().toISOString() }),
  }
}

/* ------------------------------------------------------------------ *
 * 快照：只读 jsonl，按目录签名缓存
 * ------------------------------------------------------------------ */

function signatureOf(dir) {
  try {
    const files = readdirSync(dir).filter((n) => FILE_PATTERN.test(n)).sort()
    return files
      .map((name) => {
        try {
          const st = statSync(join(dir, name))
          return `${name}:${st.mtimeMs}:${st.size}`
        } catch {
          return `${name}:?`
        }
      })
      .join('|')
  } catch {
    return null
  }
}

export function createSnapshots({ dir }) {
  let cache = { signature: null, data: null }

  function parse() {
    const signature = signatureOf(dir)
    if (signature === null) return { bySubject: new Map(), days: [], files: 0, missing: true }
    if (cache.signature === signature && cache.data) return cache.data

    const files = readdirSync(dir).filter((n) => FILE_PATTERN.test(n)).sort()
    const byKeywordDay = new Map() // keyword -> day -> payload

    for (const name of files) {
      const day = name.match(FILE_PATTERN)?.[1] || ''
      let body = ''
      try {
        body = readFileSync(join(dir, name), 'utf8')
      } catch {
        continue
      }
      for (const line of body.split(/\r?\n/)) {
        const text = line.trim()
        if (!text) continue
        let payload
        try {
          payload = JSON.parse(text)
        } catch {
          continue
        }
        if (!payload || !payload._keyword) continue
        if (payload._kind && payload._kind !== 'search') continue
        const keyword = String(payload._keyword)
        const key = day || String(payload._ts || '').slice(0, 10)
        if (!byKeywordDay.has(keyword)) byKeywordDay.set(keyword, new Map())
        const prev = byKeywordDay.get(keyword).get(key)
        const row = normalizePayload({ ...payload, _keyword: keyword }, key)
        // 同一天同一关键词被采多次时，取「当天第一条」而不是最后一条：
        // 一天算一次采样，后采的会覆盖掉早晨基线，日环比就失真了。
        if (!prev) byKeywordDay.get(keyword).set(key, row)
      }
    }

    const data = {
      byKeywordDay,
      days: [...new Set([...byKeywordDay.values()].flatMap((m) => [...m.keys()]))].sort(),
      files: files.length,
      missing: false,
    }
    cache = { signature, data }
    return data
  }

  return {
    /** 关键词 → 按天升序的原始 payload 数组（含 _day / _ts） */
    forKeyword(keyword) {
      const map = parse().byKeywordDay.get(String(keyword))
      if (!map) return []
      return [...map.values()].sort((a, b) => (a._day < b._day ? -1 : a._day > b._day ? 1 : 0))
    },
    /** 单条最新 payload（商品/卖家对象从关键词快照里筛 item 用） */
    latestFor(keyword) {
      const rows = this.forKeyword(keyword)
      return rows[rows.length - 1] || null
    },
    /** 所有出现过的关键词 */
    keywords() {
      return [...parse().byKeywordDay.keys()].sort()
    },
    /** 某天的全部 payload（跨关键词），商品/卖家对象聚合用 */
    payloadsOfDay(day) {
      const out = []
      for (const [, map] of parse().byKeywordDay) {
        const hit = map.get(day)
        if (hit) out.push(hit)
      }
      return out
    },
    meta() {
      const data = parse()
      return { dir, files: data.files, days: data.days, missing: Boolean(data.missing) }
    },
  }
}

/* ------------------------------------------------------------------ *
 * 库存映射（可选）：关键词 → 我手里的包，带 license，用于库存匹配与许可校验
 * ------------------------------------------------------------------ */

export function createInventory({ file }) {
  if (!file || !existsSync(file)) return { keywords: {}, missing: true }
  const raw = readJson(file, null)
  if (!raw) return { keywords: {}, invalid: true }
  return { keywords: raw.keywords || {}, updatedAt: raw.updatedAt || '', missing: false }
}
