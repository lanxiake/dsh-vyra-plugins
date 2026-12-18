// 状态与快照的读写层。
//
// 设计取舍：
// - 研究对象 / 监控规则 / 告警：数据量极小（几十到几百条），用单个 JSON 文件持久化，
//   避免引入 SQLite 原生依赖（插件要求零外部依赖）。
// - 采集快照：沿用 collect.py 写的 snapshots-YYYY-MM-DD.jsonl，按目录签名缓存，目录一变就重读。

import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const FILE_PATTERN = /^snapshots-(\d{4}-\d{2}-\d{2})\.jsonl$/
const DETAIL_PATTERN = /^details-(\d{4}-\d{2}-\d{2})\.jsonl$/
const MAX_TITLE_CHARS = 30

function readJson(file, fallback) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return fallback
  }
}

/**
 * 闲鱼搜索接口把「标题 + 简介摘要」拼在同一个 title 字段里（平台标题上限 30 字，
 * 中间用一个空格连接）。新快照由 collect.py 入库前拆开；这里兜底拆分旧快照。
 */
function splitSearchTitle(raw) {
  const text = String(raw || '').trim()
  if (!text) return { title: '', summary: '' }
  const maxCut = Math.min(MAX_TITLE_CHARS, text.length - 1)
  let cut = -1
  for (let i = 1; i <= maxCut; i += 1) {
    if (text[i] === ' ' && text.slice(0, i).trim().length >= 4) {
      cut = i
      break
    }
  }
  if (cut < 0) {
    const sp = text.lastIndexOf(' ', maxCut)
    if (sp > 0) cut = sp
    else if (text.length > MAX_TITLE_CHARS) {
      return { title: text.slice(0, MAX_TITLE_CHARS).trim(), summary: text.slice(MAX_TITLE_CHARS).trim() }
    } else return { title: text, summary: '' }
  }
  let summary = text.slice(cut + 1).trim()
  if (summary.endsWith('...')) summary = summary.slice(0, -3).trim()
  return { title: text.slice(0, cut).trim(), summary }
}

/**
 * 旧快照里抓过详情的商品：详情正文开头内嵌着真实标题（没有分隔符），
 * 用正文反推搜索 title 里标题与摘要的分界，比按空格猜更准。
 */
function splitLegacyDetailTitle(rawTitle, description) {
  const text = String(rawTitle || '').trim()
  const desc = String(description || '')
  const descNorm = desc.replace(/\s+/g, ' ').trim()
  if (!text || !descNorm) return null
  const maxCut = Math.min(MAX_TITLE_CHARS, text.length - 1)
  let found = -1
  for (let i = 4; i <= maxCut; i += 1) {
    if (text[i] !== ' ') continue
    const title = text.slice(0, i).trim()
    const rest = text.slice(i + 1).replace(/\s+/g, ' ').trim()
    if (!title || !descNorm.startsWith(title)) continue
    const tail = descNorm.slice(title.length).trimStart()
    if (rest && !tail.startsWith(rest.slice(0, Math.min(20, rest.length)))) continue
    found = i
  }
  if (found < 0) return null
  const title = text.slice(0, found).trim()
  let summary = text.slice(found + 1).trim()
  if (summary.endsWith('...')) summary = summary.slice(0, -3).trim()
  const cleanDesc = desc.startsWith(title) ? desc.slice(title.length).replace(/^\s+/, '') : desc
  return { title, summary, description: cleanDesc }
}

/**
 * 原始 payload（collect.py 写的）→ 契约里的 Snapshot 形状。
 *
 * 这是整个插件唯一的「形状适配点」：下游 metrics/subject/plan 只认契约字段，
 * 采集端字段变化（_ts → capturedAt 之类）只需要改这里。
 */
function normalizePayload(payload, day) {
  const items = Array.isArray(payload.items)
    ? payload.items.map((it) => {
        const detailFetched = it.detail_fetched === true
        let title = String(it.title ?? '')
        let summary = it.summary == null ? '' : String(it.summary)
        let description = String(it.description ?? '')
        if (it.summary == null) {
          const split = detailFetched && description
            ? splitLegacyDetailTitle(title, description) || splitSearchTitle(title)
            : splitSearchTitle(title)
          title = split.title
          summary = split.summary
          if (split.description != null) description = split.description
        } else if (detailFetched && title && description.startsWith(title)) {
          description = description.slice(title.length).replace(/^\s+/, '')
        }
        return {
          itemId: String(it.item_id ?? it.itemId ?? it.id ?? ''),
          title,
          summary,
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
          // 详情页补抓到的正文与分类（collect.py 只给相关高想要 Top N 补）
          description,
          category: String(it.category ?? ''),
          detailFetched,
        }
      })
    : []
  const supply = Number.isFinite(Number(payload.reported_match_count))
    ? Number(payload.reported_match_count)
    : payload.supply ?? null
  const elapsedRaw = Number(payload._elapsed_s ?? payload.elapsedS)
  return {
    subjectId: payload.subjectId ?? `keyword:${payload._keyword}`,
    day: day || String(payload.day || payload._day || payload._ts || '').slice(0, 10),
    capturedAt: payload._ts || payload.capturedAt || '',
    sortBy: payload.sortBy || payload._sortBy || 'default',
    // 哪个采集账号搜的、这一轮花了多久（采集端写在 payload 上，面板「各搜索词」用）
    account: String(payload._account ?? payload.account ?? ''),
    elapsedS: Number.isFinite(elapsedRaw) ? elapsedRaw : null,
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
    deliveryCache: join(dataDir, 'delivery-cache.json'),
    topicPlans: join(dataDir, 'topic-plans.json'),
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
    /** 交付方式 AI 归类：{ topicId: { 卖家名: { delivery, pitch[] } } } */
    deliveryCache: () => read('deliveryCache', { items: {} }).items || {},
    saveDeliveryCache: (items) => writeJson(files.deliveryCache, { items, updatedAt: new Date().toISOString() }),
    /** 课题方案（最近一次生成）：{ topicId: 方案 } —— 重新进入方案页不重复调模型 */
    topicPlans: () => read('topicPlans', { items: {} }).items || {},
    saveTopicPlans: (items) => writeJson(files.topicPlans, { items, updatedAt: new Date().toISOString() }),
  }
}

/* ------------------------------------------------------------------ *
 * 快照：只读 jsonl，按目录签名缓存
 * ------------------------------------------------------------------ */

function signatureOf(dir, pattern = FILE_PATTERN) {
  try {
    const files = readdirSync(dir).filter((n) => pattern.test(n)).sort()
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
 * 商品详情：collect.py --details 写的 details-YYYY-MM-DD.jsonl，同一商品取最近一次
 * ------------------------------------------------------------------ */

/** 数字字段：空 / 非数字 → null（不补 0，缺就是缺） */
function numOrNull(value) {
  if (value === null || value === undefined || value === '') return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

/**
 * 详情行 → detail。键名与 collect.py 的 parse_detail 一致，外加 fetchedAt / account。
 * 这是详情的唯一形状适配点，详情接口字段变化只改 collect.py 与这里。
 */
export function normalizeDetail(row) {
  const r = row && typeof row === 'object' ? row : {}
  const text = (v) => String(v ?? '')
  const optText = (v) => (v === null || v === undefined || v === '' ? null : String(v))
  return {
    itemId: text(r.itemId ?? r.item_id),
    title: text(r.title),
    publishedAt: text(r.publishedAt),
    browse: numOrNull(r.browse),
    want: numOrNull(r.want),
    collect: numOrNull(r.collect),
    sold: optText(r.sold),
    soldNum: numOrNull(r.soldNum),
    rating: optText(r.rating),
    reviews: numOrNull(r.reviews),
    sellerNick: text(r.sellerNick),
    sellerId: text(r.sellerId),
    sellerItemCount: numOrNull(r.sellerItemCount),
    sellerSoldTotal: numOrNull(r.sellerSoldTotal),
    sellerRegisterAt: text(r.sellerRegisterAt),
    sellerRegDays: numOrNull(r.sellerRegDays),
    sellerGood: numOrNull(r.sellerGood),
    sellerBad: numOrNull(r.sellerBad),
    sellerCredit: text(r.sellerCredit),
    category: text(r.category),
    skillName: text(r.skillName),
    description: text(r.description),
    status: text(r.status),
    fetchedAt: text(r._ts ?? r.fetchedAt),
    account: text(r._account ?? r.account),
  }
}

/**
 * 详情读取器：按目录签名缓存，目录一变就重读。
 * @returns {{ get(itemId: string): object|null, all(): Map<string, object>, meta(): object }}
 */
export function createDetails({ dir }) {
  let cache = { signature: null, data: null }

  function parse() {
    const signature = signatureOf(dir, DETAIL_PATTERN)
    if (signature === null) return { byId: new Map(), files: 0, missing: true }
    if (cache.signature === signature && cache.data) return cache.data
    const files = readdirSync(dir).filter((n) => DETAIL_PATTERN.test(n)).sort()
    const byId = new Map()
    for (const name of files) {
      let body = ''
      try {
        body = readFileSync(join(dir, name), 'utf8')
      } catch {
        continue
      }
      for (const line of body.split(/\r?\n/)) {
        const text = line.trim()
        if (!text) continue
        let row
        try {
          row = JSON.parse(text)
        } catch {
          continue
        }
        if (!row || row._kind !== 'detail') continue
        const detail = normalizeDetail(row)
        if (!detail.itemId) continue
        const prev = byId.get(detail.itemId)
        // 同一商品抓过多次：取最近一次（复查头部商品时浏览、想要会更新）
        if (!prev || detail.fetchedAt >= prev.fetchedAt) byId.set(detail.itemId, detail)
      }
    }
    const data = { byId, files: files.length, missing: false }
    cache = { signature, data }
    return data
  }

  return {
    get(itemId) {
      return parse().byId.get(String(itemId || '')) || null
    },
    all() {
      return parse().byId
    },
    meta() {
      const data = parse()
      return { dir, files: data.files, count: data.byId.size, missing: Boolean(data.missing) }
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
