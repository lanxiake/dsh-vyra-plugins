/**
 * 商机课题的「意图」：一句需求 → 结构化意图 → 搜索词 / 规则三分类。
 *
 * 为什么单独成文件：拆词与「判同类」原来散在 relevance.js、relevance.py、plan-ai.js、
 * writing-patterns.js 四处，各写一套，互相不一致（「微信小程序、APP、网站代发布」
 * 被机械切成前 2 字 + 余下，后缀「代发布」只留给最后一段）。现在全插件只认这里。
 *
 * 纯函数：不读文件、不调模型。模型版意图由 intake.js 解析后交给 normalizeIntent。
 */

export const FORMS = ['resource', 'tool', 'service', 'other']
export const CLASSES = ['direct', 'alternative', 'irrelevant']
export const MAX_KEYWORDS = 5

/** 末段以这些词结尾时，视为前面各段共享的「核心服务」。按长度降序，保证最长匹配。 */
const SERVICE_SUFFIXES = [
  '代发布', '代上架', '代上线', '代部署', '代提交', '代开发', '代运营', '代办', '代做', '代写', '代改',
  '自动发货', '自动回复',
  '开发', '制作', '搭建', '定制', '设计', '维护', '部署', '安装', '上架', '发布',
  '下载', '教程', '模板', '源码', '客服',
].sort((a, b) => b.length - a.length)

/** 规则模式下核心服务的同义说法（模型模式由模型给 coreSynonyms） */
const CORE_SYNONYMS = {
  代发布: ['代上架', '代上线', '代提交', '代审核', '帮上架'],
  代上架: ['代发布', '代上线', '代提交', '帮上架'],
  代上线: ['代发布', '代上架', '代部署'],
  下载: ['解析', '提取', '保存', '去水印'],
  客服: ['自动回复', '机器人', '智能体'],
  自动发货: ['自动回复', '发货机器人'],
  开发: ['定制', '制作', '搭建'],
}

/** 服务对象在标题里的常见别名（键是小写规整后的对象） */
const OBJECT_ALIASES = {
  微信小程序: ['小程序'],
  app: ['应用', '安卓', 'ios', '苹果', '应用商店'],
  网站: ['网页', '官网', '域名', '服务器'],
}

/** 与任何课题都无关的高频噪声品类（只看标题前段；需求本身含这些词时不算） */
const HARD_NOISE = [
  ['微博', ['微博', 'weibo']],
  ['影音会员', ['vip会员', '会员月卡', '会员年卡', '会员直充', '直充会员', '音乐会员', '视频会员']],
  ['话费流量', ['话费', '流量卡', '流量包', '手机充值']],
  ['快递外卖', ['菜鸟裹裹', '丰巢', '寄件券', '外卖券']],
  ['游戏点卡', ['q币', '点卡', '游戏充值']],
]

/** 只有服务对象、又出现这些词时，归为替代形态 */
const DEFAULT_ALTERNATIVES = ['教程', '源码', '模板', '课程', '资料', '软件']

/** 平台词：说明「在哪卖」，不单独作判据 */
const PLATFORM_WORDS = ['闲鱼', '淘宝', '拼多多', '抖音', '快手', '小红书']

/** 去空白 + 小写，标题与词表统一口径 */
export function norm(text) {
  return String(text || '').replace(/\s+/g, '').toLowerCase()
}

/** 字符串或数组 → 去空、去重（按 norm）的字符串数组 */
function toList(value) {
  const raw = Array.isArray(value) ? value : String(value ?? '').split(/[、，,/\n]+/)
  const seen = new Set()
  const out = []
  for (const v of raw) {
    const s = String(v ?? '').trim()
    if (!s || seen.has(norm(s))) continue
    seen.add(norm(s))
    out.push(s)
  }
  return out
}

/** 按核心服务猜商品形态 */
function guessForm(core) {
  if (!core) return 'other'
  if (core.startsWith('代') || ['开发', '制作', '搭建', '定制', '设计', '维护', '部署', '安装', '上架', '发布', '客服'].includes(core)) return 'service'
  if (['教程', '模板', '源码'].includes(core)) return 'resource'
  if (['下载', '自动发货', '自动回复'].includes(core)) return 'tool'
  return 'other'
}

/** 没给判定标准时的一句话默认值 */
function defaultMustHave(core, objects) {
  if (core && objects.length) return `标题同时体现「${core}」与任一服务对象（${objects.join('、')}）`
  if (core) return `标题体现「${core}」`
  if (objects.length) return `标题体现「${objects.join('、')}」`
  return ''
}

/**
 * 拆需求：按 、，,/|；和空白分段；末段以服务后缀结尾（或末段就是后缀）时，
 * 把后缀当作各段共享的核心服务，从每段末尾剥掉。
 * @param {string} need
 * @returns {{objects: string[], core: string}}
 */
export function splitNeed(need) {
  const segments = String(need || '').split(/[、，,/|；;\s]+/).map((s) => s.trim()).filter(Boolean)
  if (!segments.length) return { objects: [], core: '' }
  const last = segments[segments.length - 1]
  if (SERVICE_SUFFIXES.includes(last)) {
    // 单独一个后缀词（如「代发布」）本身就是核心服务，不能再去剥更短的「发布」
    return { objects: segments.length > 1 ? toList(segments.slice(0, -1)) : [], core: last }
  }
  const core = SERVICE_SUFFIXES.find((s) => last.endsWith(s) && last.length > s.length) || ''
  if (!core) return { objects: toList(segments), core: '' }
  const objects = segments.map((s) => (s.endsWith(core) && s.length > core.length ? s.slice(0, -core.length) : s))
  return { objects: toList(objects), core }
}

/**
 * 规范化意图：模型输出（中英字段均可）或手改结果 → 固定形状。
 * @param {object} raw
 * @param {string} need 需求原话（永不改写）
 * @param {'ai'|'rule'|'manual'} fallbackSource raw 里没有合法 source 时用它
 */
export function normalizeIntent(raw, need, fallbackSource = 'ai') {
  const r = raw && typeof raw === 'object' ? raw : {}
  const core = String(r.core ?? r.核心服务 ?? '').trim()
  const objects = toList(r.objects ?? r.服务对象)
  return {
    need: String(need ?? r.need ?? '').trim(),
    core,
    coreSynonyms: toList(r.coreSynonyms ?? r.同义说法).filter((w) => norm(w) !== norm(core)),
    objects,
    form: FORMS.includes(r.form) ? r.form : guessForm(core),
    mustHave: String(r.mustHave ?? r.必须满足 ?? '').trim() || defaultMustHave(core, objects),
    alternatives: toList(r.alternatives ?? r.替代形态),
    exclude: toList(r.exclude ?? r.排除),
    buyer: String(r.buyer ?? r.目标买家 ?? '').trim(),
    source: ['ai', 'rule', 'manual'].includes(r.source) ? r.source : fallbackSource,
  }
}

/** 无模型时的意图：拆需求 + 同义词表 + 形态猜测 */
export function ruleIntent(need) {
  const text = String(need || '').trim()
  const { objects, core } = splitNeed(text)
  return normalizeIntent({ core, coreSynonyms: CORE_SYNONYMS[core] || [], objects, source: 'rule' }, text, 'rule')
}

/**
 * 搜索词规范化：去重、丢弃少于 2 字的、核心词排在相邻词前、最多 max 个。
 * @returns {Array<{word:string, role:'core'|'adjacent', reason:string, enabled:boolean}>}
 */
export function normalizeKeywordPlan(list, max = MAX_KEYWORDS) {
  const out = []
  const seen = new Set()
  for (const raw of Array.isArray(list) ? list : []) {
    const r = typeof raw === 'string' ? { word: raw } : raw || {}
    const word = String(r.word ?? r.词 ?? '').trim().slice(0, 20)
    if (word.length < 2 || seen.has(norm(word))) continue
    seen.add(norm(word))
    const roleRaw = r.role ?? r.角色
    const item = {
      word,
      role: roleRaw === 'adjacent' || roleRaw === '相邻' ? 'adjacent' : 'core',
      reason: String(r.reason ?? r.理由 ?? '').trim().slice(0, 60),
      enabled: r.enabled !== false,
    }
    // 预检结果（有货条数 / 供给量）随课题保存，立题页再打开仍能看到，不用每次重搜
    if (r.probe && typeof r.probe === 'object') {
      item.probe = {
        ok: r.probe.ok === true,
        count: Number.isFinite(Number(r.probe.count)) ? Number(r.probe.count) : 0,
        supply: Number.isFinite(Number(r.probe.supply)) ? Number(r.probe.supply) : null,
        note: String(r.probe.note || '').slice(0, 80),
      }
    }
    if (typeof r.exists === 'boolean') item.exists = r.exists
    out.push(item)
  }
  const core = out.filter((k) => k.role === 'core')
  const adjacent = out.filter((k) => k.role === 'adjacent')
  return [...core, ...adjacent].slice(0, max)
}

/** 规则搜索词：每个服务对象拼上核心服务；没有核心服务就用对象本身 */
export function ruleKeywords(intent) {
  const i = intent || {}
  const objects = Array.isArray(i.objects) ? i.objects : []
  const words = i.core
    ? objects.length
      ? objects.map((o) => `${o}${i.core}`)
      : [i.core]
    : objects.length
      ? objects
      : [i.need]
  return normalizeKeywordPlan(words.map((word) => ({ word, role: 'core', reason: '按需求原话拆分' })))
}

/**
 * 意图指纹（FNV-1a 32 位）：判定相关字段的内容一变，判定缓存键就变。
 * 数组按规整后排序，顺序不同不算变化。
 */
export function intentHash(intent) {
  const i = intent || {}
  const sorted = (list) => toList(list).map(norm).sort()
  const body = JSON.stringify([
    norm(i.core), sorted(i.coreSynonyms), sorted(i.objects),
    String(i.mustHave || ''), sorted(i.alternatives), sorted(i.exclude),
  ])
  let h = 0x811c9dc5
  for (let k = 0; k < body.length; k += 1) {
    h ^= body.charCodeAt(k)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h.toString(16).padStart(8, '0')
}

/** 服务对象 → 标题里可能出现的全部写法（原词、别名、去平台词后的核心） */
function objectTerms(objects) {
  const out = new Set()
  for (const o of objects || []) {
    const n = norm(o)
    if (!n) continue
    out.add(n)
    for (const a of OBJECT_ALIASES[n] || []) out.add(norm(a))
    let bare = n
    for (const p of PLATFORM_WORDS) bare = bare.split(p).join('')
    if (bare !== n && bare.length >= 2) out.add(bare)
  }
  return [...out]
}

/**
 * 规则三分类（模型不可用或漏答时的兜底）。
 * 顺序：排除项 → 无关品类 → 核心+对象（直接竞品）→ 对象+替代词 → 只命中一边（存疑，归替代品）→ 都没命中（无关）。
 * @returns {{class:'direct'|'alternative'|'irrelevant', reason:string, hard?:boolean}}
 *   hard=true 表示高置信的「无关」（排除项 / 噪声品类），旧二分筛选只信这类结论
 */
export function judgeByRule(intent, title) {
  const i = intent || {}
  const t = norm(title)
  const head = t.slice(0, 30)
  const need = norm(i.need)
  for (const w of i.exclude || []) {
    if (w && t.includes(norm(w))) return { class: 'irrelevant', reason: `命中排除项「${w}」`, hard: true }
  }
  for (const [label, words] of HARD_NOISE) {
    for (const w of words) {
      if (need.includes(w)) continue
      if (head.includes(w)) return { class: 'irrelevant', reason: `无关品类：${label}`, hard: true }
    }
  }
  const coreTerms = toList([i.core, ...(i.coreSynonyms || [])]).map(norm)
  const objTerms = objectTerms(i.objects)
  const hitCore = coreTerms.find((w) => t.includes(w))
  const hitObj = objTerms.find((w) => t.includes(w))
  if (!coreTerms.length) {
    return hitObj
      ? { class: 'direct', reason: `命中「${hitObj}」` }
      : { class: 'irrelevant', reason: '没有命中需求里的任何词' }
  }
  if (hitCore && (hitObj || !objTerms.length)) {
    return { class: 'direct', reason: hitObj ? `同时命中「${hitCore}」与「${hitObj}」` : `命中「${hitCore}」` }
  }
  const alt = toList([...(i.alternatives || []), ...DEFAULT_ALTERNATIVES]).map(norm).find((w) => t.includes(w))
  if (hitObj && alt) return { class: 'alternative', reason: `替代形态：${alt}` }
  if (hitCore) return { class: 'alternative', reason: `存疑：有「${hitCore}」但没提服务对象` }
  if (hitObj) return { class: 'alternative', reason: `存疑：只提到「${hitObj}」，没体现「${i.core}」` }
  return { class: 'irrelevant', reason: '既没有核心服务也没有服务对象' }
}

/**
 * 写法参考挑样本用的词元（原 plan-ai.js 的 keywordTokens，行为不变）：
 * ≥3 字的作强判据；去掉平台词后只剩 2 字的作弱判据（要出现在标题前段）。
 * @returns {{strict: string[], loose: string[]}}
 */
export function titleTokens(keyword) {
  const kw = String(keyword || '').trim()
  if (!kw) return { strict: [], loose: [] }
  const parts = kw.split(/[、，,/\s|]+/).filter((t) => t.length >= 2)
  const strict = new Set()
  const loose = new Set()
  for (const p of parts.length ? parts : [kw]) {
    let core = p
    for (const w of PLATFORM_WORDS) core = core.split(w).join('')
    if (core.length >= 3) {
      strict.add(core)
      for (let i = 0; i + 3 <= core.length; i += 1) strict.add(core.slice(i, i + 3))
    } else if (core.length === 2) {
      loose.add(core)
    }
    if (p.length >= 3) strict.add(p)
  }
  return { strict: [...strict], loose: [...loose] }
}
