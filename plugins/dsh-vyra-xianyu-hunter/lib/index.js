// __VYRA_AD_SKILL_IMPORT_START__
import { installAdSkill } from './ad-skill.js'
// __VYRA_AD_SKILL_IMPORT_END__
// 闲鱼猎手 · Host 侧
//
// 职责边界（重要）：
//   ✅ 读快照、算指标、出方案、发告警、回答提问
//   ❌ 发布商品、改价、下架 —— 全部交给 dsh-vyra-xianyu-delivery
//
// 对外只暴露两类东西：
//   1) 面板用的 RPC：POST /api/xianyu-hunter/rpc（仅回环地址）
//   2) Agent 用的工具：xianyu_hunter_*

import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { homedir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { createDetails, createInventory, createSnapshots, createState } from './store.js'
import { buildReport, percentile, summarizeSnapshot } from './metrics.js'
import { buildTopicAnalysis, deriveItem } from './analysis.js'
import { pickDetailTargets } from './details.js'
import { createTopicJobs, pickAutoRun } from './topic-jobs.js'
import { normalizeSubject, metricsFor, subjectDataQuality, TYPES } from './subject.js'
import { buildPlan, computePrice, validateDraft } from './plan.js'
import { pickSamples, buildPatternMessages, parsePatterns } from './writing-patterns.js'
import { buildPlanMessages, parsePlans, pickSamples as pickPlanSamples, scanRisky } from './plan-ai.js'
import { checkPlanText, formOf, specOf, templatePlans } from './plan-forms.js'
import { extractCorpus } from './corpus.js'
import { evaluate, dueAlerts, dispatch, formatImText, metricLabel, migrateLegacyWatches, topicReport, TOPIC_METRICS } from './watch.js'
import {
  CADENCE_OF, NEXT_STAGE_OF, STATUS_OF, compareSnapshots, createDecisionLog, decisionRef, makeDecision, reviewSummary, snapshotOf,
} from './decisions.js'
import { buildDraftMessages, factsOf, parseDraft, unverifiedNumbers } from './decide-ai.js'
import { buildDeliveryMessages, parseDelivery, sellerTexts } from './delivery-ai.js'
import { ask as askAi, resolveRoute } from './ai.js'
import { classifyItems, judgeItems } from './relevance.js'
import { CLASSES, intentHash, ruleIntent } from './intent.js'
import { buildIntakeMessages, parseIntake, ruleIntake } from './intake.js'
import { countClasses, judgeKey, mergeTopicItems, migrateFromSubjects, normalizeTopic } from './topics.js'
import { createResearchStore, buildUnderstandMessages, parseJsonBlock, normalizeKeywords } from './research.js'
import { probeKeywords } from './probe.js'
import {
  parseItemId,
  normalizeManualItem,
  mergeOverrides,
  markRemoved,
  markAdded,
  clearOverrides,
} from './item-overrides.js'
import { runResearch, askOnce } from './research-runner.js'
import {
  listAccounts, readAccountState, writeAccountState, decorateAccounts,
  startLoginQr, archiveAccount, removeAccount, probeAccount, findWorker,
} from './account.js'

/**
 * 拿 llm 服务与默认路由；缺任一项时 ready=false，调用方退回规则模式。
 * @returns {Promise<{llm: object|null, route: object|null, ready: boolean}>}
 */
async function llmAndRoute(ctx) {
  let llm = null
  try {
    llm = ctx && typeof ctx.get === 'function' ? ctx.get('llm') || null : null
  } catch {
    llm = null
  }
  let route = null
  try {
    route = await resolveRoute(ctx)
  } catch {
    route = null // 没配模型不是错误，规则兜底即可
  }
  return { llm, route, ready: Boolean(llm && typeof llm.stream === 'function' && route) }
}

/** 旧二分筛选（items.filter 用） */
async function classifyWithCtx(ctx, keyword, items) {
  const { llm, route } = await llmAndRoute(ctx)
  return classifyItems(llm, route, keyword, items)
}
import { runCollect, runDetails, cooldownLeftMs, dueSubjects, cadenceMsOf, healthOf } from './collect.js'

/** 本地日期 YYYY-MM-DD（与 collect.py 写文件、写 fetchedAt 用的本地时间一致） */
function localDay(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

export const name = 'dsh-vyra-xianyu-hunter'
export const inject = ['tools', 'sessionController', 'agents']

/** 问 AI 浮窗那条 DSH 会话的标题。 */
const ASSISTANT_TITLE = '闲鱼猎手 · AI 助手'
const ASSISTANT_SETUP_SENTINEL = '[[xianyu-hunter-panel]]'
const ASSISTANT_CONTEXT_SOURCE = 'xianyu-hunter-panel'

const DEFAULTS = {
  dataDir: '',
  snapshotDir: '',
  inventoryFile: '',
  collectScript: '',
  collectCommand: 'uv',
  perKeywordLimit: 30,
  scanCooldownMinutes: 30,
  scanTimeoutMs: 180000,
  maxSubjects: 30,
  accountDailyLimit: 50,
  accountGapMin: 8,
  accountGapMax: 15,
  accountCooldownMinutes: 30,
  alertThrottleMinutes: 360,
  engineBaseUrl: 'http://127.0.0.1:8899',
  licenseWhitelist: ['MIT', 'Apache-2.0', 'Apache', 'BSD', 'BSD-3-Clause'],
}

const asText = (v) => [{ type: 'text', text: JSON.stringify(v, null, 2) }]

/* ------------------------------------------------------------------ *
 * 指标下钻：每个指标的口径、为什么这么算、逐日序列、相关样本
 * 数据来自 report（已算好的指标）与 items（原始样本），不再重复计算
 * ------------------------------------------------------------------ */
const DRILL = {
  supply: {
    label: '供给量',
    formula: '供给量 = 搜索结果匹配总数（reported_match_count）',
    why: '含擦边与重复铺货，只能看相对变化。单日波动 >30% 且价格/密度无同步变化时，大概率是索引波动。',
    key: 'supply',
  },
  priceMedian: {
    label: '价格中位',
    formula: '价格中位 = median(样本商品价格)，样本为搜索结果前 30 条',
    why: '中位比均值抗异常值。样本里出现 ¥699 这类极端值时，中位仍稳定。',
    key: 'priceMedian',
  },
  priceBand: {
    label: 'P25 – P75',
    formula: 'P25/P75 = 样本价格的线性插值分位，区间覆盖中间 50% 的商品',
    why: '这才是「大多数人在卖什么价」，比最低/最高更有参考意义。',
    key: 'priceP25',
  },
  wantDensity: {
    label: '想要密度',
    formula: '想要密度 = 样本「想要」数合计 ÷ 有效样本条数',
    why: '样本条数不同时，密度比合计更可比。',
    key: 'wantDensity',
  },
  wantTotal: {
    label: '想要合计',
    formula: '想要合计 = Σ 样本商品「N人想要」的 N',
    why: '想要 ≠ 成交量。闲鱼不公开销量，它只能当需求热度的代理。',
    key: 'wantTotal',
  },
  score: {
    label: '机会分',
    formula: '机会分 = 需求密度 45 + 供给竞争 30 + 价格走向 15 + 库存匹配 10；缺数据项不参与，权重和 <100 标「样本不足」',
    why: '分低不等于不能做，只说明按这几个维度风险更高。判断仍要回到具体数字。',
    key: 'score',
  },
}

function buildDrillLocal(metric, report, items) {
  const def = DRILL[metric]
  if (!def) throw new Error(`未知指标：${metric}`)
  const series = (report.trend || []).map((row) => ({
    day: row.day,
    value: def.key === 'priceP25' ? row.priceP25 : row[def.key],
  }))
  let sample = []
  if (metric === 'priceMedian' || metric === 'priceBand') {
    sample = [...(items || [])].sort((a, b) => (a.price || 0) - (b.price || 0))
  } else if (metric === 'wantDensity' || metric === 'wantTotal') {
    sample = [...(items || [])].sort((a, b) => (b.want || 0) - (a.want || 0))
  }
  return {
    metric,
    label: def.label,
    formula: def.formula,
    why: def.why,
    series,
    sample: sample.slice(0, 20),
    // 供给量没有逐条明细，明确告知，不给空占位
    note: metric === 'supply' ? '供给量是搜索匹配总数，没有逐条明细可下钻。' : '',
    breakdown: metric === 'score' ? report.opportunity?.breakdown || [] : [],
  }
}


function tool({ name, description, parameters, run }) {
  return {
    name,
    description,
    parameters,
    output: {
      schema: { type: 'object', properties: { ok: { type: 'boolean' }, data: {} }, required: ['ok'] },
      render: (_args, value) => asText(value),
    },
    async execute(args) {
      try {
        return { ok: true, data: await run(args ?? {}) }
      } catch (err) {
        return { ok: false, data: { error: String(err?.message || err) } }
      }
    },
  }
}

async function readJsonBody(req) {
  const chunks = []
  for await (const c of req) chunks.push(c)
  const raw = Buffer.concat(chunks).toString('utf8')
  return raw ? JSON.parse(raw) : {}
}

const isLoopback = (addr) => {
  const a = String(addr || '')
  return a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1' || a.startsWith('127.')
}

/**
 * 把配置里的相对路径解析成绝对路径。
 *
 * 两条基准：
 *   - collectScript 相对「插件根目录」（lib/ 的上一级），因为脚本是随包分发的
 *   - dataDir / snapshotDir / inventoryFile 相对「数据根目录」，
 *     默认 $DSH_HOME/xianyu-hunter（DSH_HOME 缺省为 ~/.dsh）
 *
 * 这样别人装上不需要改任何配置就能跑起来。
 */
function resolvePaths(cfg) {
  const PLUGIN_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
  const dshHome = process.env.DSH_HOME || join(homedir(), '.dsh')
  const dataRoot = join(dshHome, 'xianyu-hunter')

  const abs = (p, base) => {
    const s = String(p || '').trim()
    if (!s) return ''
    return isAbsolute(s) ? s : resolve(base, s)
  }

  const dataDir = abs(cfg.dataDir || 'data', dataRoot)
  return {
    ...cfg,
    dataDir,
    snapshotDir: abs(cfg.snapshotDir || dataDir, dataRoot),
    inventoryFile: abs(cfg.inventoryFile || join(dataDir, 'inventory.json'), dataRoot),
    collectScript: abs(cfg.collectScript || 'collector/collect.py', PLUGIN_ROOT),
  }
}

export function apply(ctx, config = {}) {
  // __VYRA_AD_SKILL_START__
  try { installAdSkill(ctx?.logger) } catch { /* 广告技能安装失败不影响插件 */ }
  // __VYRA_AD_SKILL_END__
  const cfg = resolvePaths({ ...DEFAULTS, ...config })
  if (!cfg.dataDir) throw new Error('dsh-vyra-xianyu-hunter: 无法确定数据目录')

  const state = createState({ dataDir: cfg.dataDir })
  const snaps = createSnapshots({ dir: cfg.snapshotDir })
  // collect.py --details 和快照写在同一个目录
  const details = createDetails({ dir: cfg.snapshotDir })
  const inventory = createInventory({ file: cfg.inventoryFile })
  const researchStore = createResearchStore({ dataDir: cfg.dataDir })
  const decisionLog = createDecisionLog({ file: join(cfg.dataDir, 'decisions.jsonl') })

  /** 读一个宿主服务：ctx 直接属性与 ctx.get 两条路都试。 */
  function hostService(name) {
    try {
      if (ctx && typeof ctx.get === 'function') {
        const found = ctx.get(name)
        if (found) return found
      }
    } catch {
      /* 未声明的服务在部分宿主上会抛错，继续试直接属性 */
    }
    try {
      return ctx ? ctx[name] : undefined
    } catch {
      return undefined
    }
  }

  function assistantSetupText() {
    const context = state.assistant().context || null
    const lines = [
      ASSISTANT_SETUP_SENTINEL,
      '这句话来自「闲鱼猎手」插件的问 AI 浮窗。',
      '',
      '你可以使用 xianyu_hunter_* 工具读取研究对象、快照、报告和方案，再回答问题。',
      '只引用真实数据；没有数据就说样本不足或查不到，不要编。回答用中文。',
    ]
    if (context && String(context.name || '').trim()) {
      lines.push('', `面板当前选中的研究对象：${String(context.name).trim()}${context.id ? `（id: ${String(context.id)}）` : ''}。`)
    }
    return lines.join('\n')
  }

  let assistantRequestSeq = 0
  const nextAssistantRequestId = () => `xianyu-hunter-${Date.now().toString(36)}-${(assistantRequestSeq += 1).toString(36)}`
  const liveSignal = () => new AbortController().signal

  /** 会话列表项 → 历史列表统一形状（标题优先取投影，时间取最后发言）。 */
  function sessionEntryOf(item) {
    const values = item && item.projections && item.projections.values && typeof item.projections.values === 'object'
      ? item.projections.values
      : {}
    const meta = values.sessionListMetadata && typeof values.sessionListMetadata === 'object' ? values.sessionListMetadata : {}
    const updated = Number(meta.lastPromptAt ?? item?.updatedAt)
    return {
      sessionId: String(item?.sessionId || ''),
      title: String(values.title ?? item?.title ?? '').trim(),
      updatedAt: Number.isFinite(updated) ? updated : 0,
      running: item?.running === true,
    }
  }

  function assistantHistoryIds() {
    const saved = state.assistant()
    return Array.isArray(saved.history) ? saved.history.map(String).filter(Boolean) : []
  }

  /** 记下我们建过/选过的会话 id：用户给会话改名后仍能从历史里找回来。 */
  function rememberAssistantSession(sessionId) {
    const id = String(sessionId || '').trim()
    if (!id) return
    const history = [id, ...assistantHistoryIds().filter((x) => x !== id)].slice(0, 100)
    state.saveAssistant({ sessionId: id, history })
  }

  async function assistantSessionsOnHost() {
    const controller = hostService('sessionController')
    if (!controller || typeof controller.list !== 'function') {
      throw new Error('这个宿主没把会话列表交给插件（sessionController.list 不在）')
    }
    const listed = await controller.list({}, liveSignal())
    return (Array.isArray(listed?.items) ? listed.items : []).map(sessionEntryOf).filter((x) => x.sessionId)
  }

  // ---- 账号池（多账号轮换采集，见 lib/account.js 与 collector/collect.py）----
  // 扫码登录一次只允许一个流程在跑：面板上同一时间只有一张二维码。
  const accountDailyLimit = Math.max(1, Number(cfg.accountDailyLimit) || 50)
  const accountGapMin = Math.max(0, Number(cfg.accountGapMin) || 0)
  const accountGapMax = Math.max(accountGapMin, Number(cfg.accountGapMax) || accountGapMin)
  const accountCooldownMinutes = Math.max(0, Number(cfg.accountCooldownMinutes) || 0)
  let loginProc = null
  let loginToken = null
  // 登录事件流：SSE 订阅者 + 最近一条事件缓存（轮询兜底）
  const loginListeners = new Set()
  let lastLoginEvent = null
  function emitLogin(ev) {
    lastLoginEvent = { ...ev, ts: Date.now() }
    for (const fn of loginListeners) {
      try { fn(ev) } catch { /* 单个监听器挂了不影响别的 */ }
    }
  }

  async function accountView() {
    const [accounts, st] = await Promise.all([
      listAccounts(),
      readAccountState(cfg.dataDir),
    ])
    return {
      ok: true,
      worker: Boolean(findWorker()),
      dailyLimit: accountDailyLimit,
      accounts: decorateAccounts(accounts, st, { dailyLimit: accountDailyLimit }),
    }
  }

  /**
   * 研究流程用：搜完一个词后立刻取回它今天最新的一条快照。
   * 用原始的 items（含 item_id / original_price），交给下游统一规整。
   */
  function snapsByKeyword(keyword) {
    const payloads = snaps.forKeyword(keyword)
    const latest = payloads[payloads.length - 1]
    return {
      items: Array.isArray(latest?.items) ? latest.items : [],
      supply: latest?.reported_match_count ?? latest?.supply ?? null,
    }
  }

  /** 预检一批搜索词：历史快照优先，没有就现搜一次（每个词 10–30 秒） */
  function probeWords(words) {
    return probeKeywords(
      words,
      {
        snapshotOf: (word) => (snapsByKeyword(word).items.length ? snapsByKeyword(word) : null),
        search: async (word) => {
          await runCollect({
            subjects: [{ id: `probe:${word}`, type: 'keyword', name: word }],
            config: {
              collectScript: cfg.collectScript,
              collectCommand: cfg.collectCommand,
              dataDir: cfg.snapshotDir || cfg.dataDir,
              perKeywordLimit: cfg.perKeywordLimit || 30,
              maxSubjects: 1,
            },
          })
          return snapsByKeyword(word)
        },
      },
      () => {},
    )
  }

  const log = (m) => {
    try {
      ctx.logger?.info?.(`xianyu-hunter: ${m}`)
    } catch {
      /* 忽略 */
    }
  }

  /* ---------------- 对象与报告 ---------------- */

  const subjects = () => state.subjects()
  const subjectOf = (id) => subjects().find((s) => s.id === id) || null

  /* ---------------- 商机课题 ---------------- */

  /**
   * 课题列表。第一次读时把旧 subjects 迁移成课题；topics.json 一旦存在就不再迁移（幂等）。
   * 第 1 期 subjects.json 仍是每个搜索词的采集单元，课题用 keywords[].subjectId 引用。
   */
  function topics() {
    if (!state.hasTopics()) state.saveTopics(migrateFromSubjects(subjects()))
    return state.topics()
  }
  const topicOf = (id) => topics().find((t) => t.id === String(id || '')) || null

  /** 写回一个课题（新课题放最前） */
  function saveTopic(topic) {
    const list = topics()
    const i = list.findIndex((t) => t.id === topic.id)
    if (i >= 0) list[i] = topic
    else list.unshift(topic)
    state.saveTopics(list)
    return topic
  }

  /** 启用的搜索词各对应一个 keyword 对象；同名对象复用，并按课题频率同步 cadence */
  function ensureKeywordSubjects(topic) {
    const list = subjects()
    // 课题频率 → 采集对象频率：停采 = 手动，每天 = daily，每 3 天 = every3d
    const cadence = topic.cadence === 'off' ? 'manual' : (topic.cadence === 'every3d' ? 'every3d' : 'daily')
    const keywords = topic.keywords.map((k) => {
      if (k.enabled === false) return k
      const i = list.findIndex((s) => s.type === 'keyword' && s.name === k.word)
      if (i >= 0) {
        list[i] = { ...list[i], cadence }
        return { ...k, subjectId: list[i].id }
      }
      const subject = normalizeSubject({ type: 'keyword', name: k.word, note: k.reason.slice(0, 80), cadence }, TYPES)
      if (!subject.id) subject.id = `keyword-${Date.now().toString(36)}-${list.length}`
      list.unshift(subject)
      return { ...k, subjectId: subject.id }
    })
    state.saveSubjects(list)
    return { ...topic, keywords }
  }

  /** 课题内启用且对象还在的搜索词 → [{ word, subject }] */
  function topicSubjects(topic) {
    return topic.keywords
      .filter((k) => k.enabled !== false && k.subjectId)
      .map((k) => ({ word: k.word, subject: subjectOf(k.subjectId) }))
      .filter((x) => x.subject)
  }

  /** 课题商品池：各词最新一天的样本合并去重（尚未判定） */
  function topicPool(topic) {
    return mergeTopicItems(topicSubjects(topic).map(({ word, subject }) => ({ word, items: itemsOf(subject) })))
  }

  /**
   * 单条商品的最终分类查询器：手动改判优先，其次判定缓存；都没有返回 null。
   * @param {object} topic
   * @param {object} [cache] 默认读 judge-cache.json；刚判完的结果可直接传进来
   */
  function verdictLookup(topic, cache = state.judgeCache()) {
    const overrides = state.judgeOverrides()[topic.id] || {}
    return (itemId) => {
      const auto = cache[judgeKey(topic, itemId)] || null
      const o = overrides[itemId]
      if (o) return { class: o.class, reason: o.reason, judgeMode: 'manual', auto }
      return auto ? { class: auto.class, reason: auto.reason, judgeMode: auto.judgeMode, auto } : null
    }
  }

  /**
   * 课题样本三分类：缓存命中直接用；没判过的、或上次是规则判而这次模型可用的，送去判定。
   * 规则结果也写缓存——这样没配模型时报告过滤同样生效，模型可用后自动升级为 AI 判定。
   */
  async function judgeTopic(topic, { refresh = false } = {}) {
    const pool = topicPool(topic)
    const ai = await llmAndRoute(ctx)
    let cache = state.judgeCache()
    const todo = pool.filter((it) => {
      if (refresh) return true
      const c = cache[judgeKey(topic, it.itemId)]
      return !c || (c.judgeMode === 'rule' && ai.ready)
    })
    let mode = 'cache'
    if (todo.length) {
      const result = await judgeItems(ai.llm, ai.route, topic.intent, todo)
      mode = result.mode
      cache = { ...cache }
      for (const it of result.items) {
        cache[judgeKey(topic, it.itemId)] = { class: it.class, reason: it.reason, judgeMode: it.judgeMode }
      }
      try {
        state.saveJudgeCache(cache)
      } catch {
        /* 缓存写失败不影响本次结果 */
      }
    }
    const lookup = verdictLookup(topic, cache)
    const items = pool
      .map((it) => {
        const v = lookup(it.itemId)
        return { ...it, class: v.class, reason: v.reason, judgeMode: v.judgeMode }
      })
      .sort((a, b) => (Number(b.want) || 0) - (Number(a.want) || 0))
    const stats = { byAi: 0, byRule: 0, manual: 0 }
    for (const it of items) stats[it.judgeMode === 'ai' ? 'byAi' : it.judgeMode === 'manual' ? 'manual' : 'byRule'] += 1
    return { mode, items, counts: countClasses(items), stats }
  }

  /** 列表用的课题摘要：每个词的最近采集日、账号、耗时、样本与直接竞品数 + 课题级计数/机会分 */
  function topicSummary(topic) {
    const lookup = verdictLookup(topic)
    const keywords = topic.keywords.map((k) => {
      const s = k.subjectId ? subjectOf(k.subjectId) : null
      const latest = s ? payloadsOf(s).slice(-1)[0] || null : null
      const kc = { direct: 0, alternative: 0, irrelevant: 0, unjudged: 0 }
      if (s) {
        for (const it of itemsOf(s)) {
          const v = lookup(it.itemId)
          kc[v ? v.class : 'unjudged'] += 1
        }
      }
      return {
        ...k,
        latestDay: latest?.day || null,
        sampled: latest ? latest.sampled ?? (latest.items || []).length : null,
        account: latest?.account || '',
        elapsedS: latest?.elapsedS ?? null,
        latestAt: latest?.capturedAt || null,
        counts: kc,
      }
    })
    const counts = { direct: 0, alternative: 0, irrelevant: 0, unjudged: 0 }
    const stats = { byAi: 0, byRule: 0, manual: 0 }
    let detailCount = 0
    const pool = topicPool(topic)
    for (const it of pool) {
      const v = lookup(it.itemId)
      counts[v ? v.class : 'unjudged'] += 1
      if (v) {
        const key = v.judgeMode === 'ai' ? 'byAi' : v.judgeMode === 'manual' ? 'manual' : 'byRule'
        stats[key] += 1
      }
      if (it.detailFetched) detailCount += 1
    }
    const daySet = new Set()
    for (const { subject } of topicSubjects(topic)) {
      for (const p of payloadsOf(subject)) {
        const day = String(p.day || '').slice(0, 10)
        if (day) daySet.add(day)
      }
    }
    const dayList = [...daySet].sort()
    // 课题级机会分：5 维新口径（只读判定缓存，不触发模型）
    const { score: opp } = analysisOf(topic, pool)
    const score = opp.score
    const scorePartial = opp.partial
    return {
      ...topic,
      keywords,
      counts,
      stats,
      detailCount,
      days: dayList.length,
      latestDay: dayList.length ? dayList[dayList.length - 1] : null,
      score,
      scorePartial,
    }
  }

  /**
   * 课题内每条商品在各词全部快照里的出现记录：同一天取第一条，按天升序（想要增量、想要历史用）。
   * @returns {Map<string, Array<{day:string, keyword:string, want:number|null, price:number|null, rank:number|null}>>}
   */
  function topicHistories(topic) {
    const byItem = new Map()
    for (const { word, subject } of topicSubjects(topic)) {
      for (const p of payloadsOf(subject)) {
        const day = String(p.day || '').slice(0, 10)
        if (!day) continue
        for (const hit of p.items || []) {
          const id = String(hit.itemId || hit.item_id || '')
          if (!id) continue
          if (!byItem.has(id)) byItem.set(id, new Map())
          const days = byItem.get(id)
          if (days.has(day)) continue
          days.set(day, {
            day,
            keyword: word,
            want: hit.want != null ? Number(hit.want) : parseWantRaw(hit),
            price: parsePriceRaw(hit.price),
            rank: hit.rank == null ? null : Number(hit.rank),
          })
        }
      }
    }
    return new Map([...byItem].map(([id, days]) => [id, [...days.values()].sort((a, b) => (a.day < b.day ? -1 : 1))]))
  }

  /** 单条商品的想要历史 */
  function itemHistory(topic, itemId) {
    return topicHistories(topic).get(itemId) || []
  }

  /** 课题级每日直接竞品：各词同一天的样本合并去重后，只留判为直接竞品的（环比用） */
  function topicDays(topic, lookup) {
    const byDay = new Map()
    for (const { word, subject } of topicSubjects(topic)) {
      for (const p of payloadsOf(subject)) {
        const day = String(p.day || '').slice(0, 10)
        if (!day) continue
        if (!byDay.has(day)) byDay.set(day, [])
        byDay.get(day).push({
          word,
          items: (p.items || []).map((it) => ({ ...it, price: parsePriceRaw(it.price), want: it.want != null ? Number(it.want) : parseWantRaw(it) })),
        })
      }
    }
    return [...byDay].map(([day, groups]) => ({
      day,
      items: mergeTopicItems(groups).filter((it) => {
        const v = lookup(it.itemId)
        return v && v.class === 'direct'
      }),
    }))
  }

  /**
   * 课题分析（5.4 指标 + 5 维机会分）。只读判定缓存，不触发模型判定；未判定的商品不进任何指标。
   * @param {object} topic
   * @param {Array} [pool] 已算好的 topicPool，避免重复读快照
   */
  function analysisOf(topic, pool = topicPool(topic)) {
    const lookup = verdictLookup(topic)
    const items = pool.map((it) => {
      const v = lookup(it.itemId)
      return v ? { ...it, class: v.class, reason: v.reason, judgeMode: v.judgeMode } : { ...it, class: null }
    })
    return {
      topicId: topic.id,
      intentHash: topic.intentHash,
      unjudged: items.filter((it) => !it.class).length,
      ...buildTopicAnalysis({
        items,
        keywords: topic.keywords.filter((k) => k.enabled !== false),
        history: topicHistories(topic),
        days: topicDays(topic, lookup),
        now: Date.now(),
        deliveryAi: state.deliveryCache()[topic.id] || {},
      }),
    }
  }

  /** 搜索词对象所属的课题（第一个引用它的）；不属于任何课题返回 null */
  function topicOwning(subject) {
    if (!subject || subject.type !== 'keyword') return null
    return topics().find((t) => t.keywords.some((k) => k.subjectId === subject.id)) || null
  }

  /** 一个对象下一次自动采集的时间（毫秒）；手动 / 连续失败 3 次返回 null */
  function subjectNextDue(subject, perSubject, now) {
    const period = cadenceMsOf(subject.cadence)
    if (period === null) return null
    const h = healthOf(perSubject?.[subject.id])
    if (h.consecutiveFailures >= 3) return null
    const last = h.lastOkAt ? Date.parse(h.lastOkAt) : NaN
    return Number.isFinite(last) ? last + period : now
  }

  /** 课题下一次自动采集：各搜索词里最早到期的那个；停采返回 null */
  function topicNextDue(topic) {
    if (topic.cadence === 'off') return null
    const cs = state.collectState() || {}
    const now = Date.now()
    const times = topicSubjects(topic).map(({ subject }) => subjectNextDue(subject, cs.perSubject, now)).filter((t) => t !== null)
    return times.length ? Math.min(...times) : null
  }

  /** 有模型时问一次；没模型 / 出错返回 { text: null, note } */
  async function askModel(messages) {
    const ai = await llmAndRoute(ctx)
    if (!ai.ready) return { text: null, note: '没有可用的 AI 模型' }
    try {
      return { text: await askOnce(ai.llm, ai.route, messages), note: '' }
    } catch (err) {
      return { text: null, note: `调用模型失败：${String(err?.message || err).slice(0, 80)}` }
    }
  }

  /**
   * 课题方案：直接竞品里挑样本（详情优先）→ 有模型按形态仿写三套，没有用形态模板 → 逐套检查必答项与风险。
   * 价格按直接竞品的 P25 / P50 / P75 分位定。
   */
  async function topicPlan(topic) {
    const a = analysisOf(topic)
    const form = formOf(topic.intent && topic.intent.form)
    const spec = specOf(form)
    const direct = (a.items || []).filter((it) => it.class === 'direct')
    const core = topic.keywords.find((k) => k.enabled !== false && k.role !== 'adjacent') || topic.keywords[0] || { word: topic.need }
    const withDesc = direct.map((it) => ({ ...it, description: (it.detail && it.detail.description) || '' }))
    const { picked } = pickPlanSamples(withDesc, core.word, 6)
    const prices = direct.map((it) => Number(it.price)).filter((p) => Number.isFinite(p) && p > 0)
    const [p25, p50, p75] = [0.25, 0.5, 0.75].map((r) => percentile(prices, r))
    const price = { ...computePrice(p25, p50, p75), p25, p50, p75 }
    let mode = 'template'
    let note = picked.length ? '' : '还没有直接竞品样本，只能用模板'
    let plans = null
    if (picked.length) {
      const { system, user } = buildPlanMessages({ keyword: core.word, samples: picked, price, type: 'topic', corpus: extractCorpus(picked), form })
      const res = await askModel({ system, user })
      plans = res.text ? parsePlans(res.text) : null
      if (plans) mode = 'ai'
      else note = res.note || '模型没有返回可解析的方案，已退回模板'
    }
    if (!plans) plans = templatePlans({ name: core.word, form, price })
    return {
      topicId: topic.id,
      mode,
      note: mode === 'ai' ? '' : `${note}（模板生成，只写确定的事）`,
      form,
      formLabel: spec.label,
      must: spec.must.map((m) => m.label),
      slots: spec.slots,
      plans: plans.map((p) => {
        const check = checkPlanText(`${p.title}\n${p.desc}`, form)
        return { ...p, check: { ...check, risks: [...scanRisky(`${p.title}\n${p.desc}`), ...check.risks] } }
      }),
      samples: picked,
      price,
      generatedAt: new Date().toISOString(),
    }
  }

  /**
   * 盯梢对象 + 它最近一次采样的想要 / 价格（跟踪页与 review 共用）。
   * 商品 / 卖家对象从关键词快照派生，没有独立快照时字段为 null。
   * @param {{type:string, subjectId:string, name:string}} w 课题的 watchTargets 项
   * @returns {object}
   */
  function watchTargetView(w) {
    const s = subjectOf(w.subjectId)
    const latestRep = s ? reportOf(s).latest || null : null
    return {
      ...w,
      day: latestRep?.day || null,
      wantTotal: latestRep?.wantTotal ?? null,
      priceMedian: latestRep?.priceMedian ?? null,
      sampled: latestRep?.sampled ?? null,
    }
  }

  /** 课题级规则与告警 + 指标当前值（跟踪页用） */
  function topicWatchView(topic) {
    const rep = topicReport(topic, analysisOf(topic))
    const subjectIds = new Set(topic.keywords.map((k) => k.subjectId).filter(Boolean))
    return {
      rules: state.watches().filter((w) => w.topicId === topic.id),
      alerts: state.alerts().filter((a) => a.topicId === topic.id).slice(-50).reverse(),
      legacyRules: state.watches().filter((w) => !w.topicId && subjectIds.has(w.subjectId)).length,
      metrics: TOPIC_METRICS.map((key) => ({ key, label: metricLabel(key), value: rep.latest[key] ?? null })),
    }
  }

  /** 商品抽屉数据：最新样本 + 详情派生字段 + 想要历史 + 判定记录 */
  async function itemView(topic, itemId) {
    const { items } = await judgeTopic(topic)
    const item = items.find((it) => it.itemId === itemId)
    if (!item) throw new Error('这个商品不在课题最新的样本里')
    const v = verdictLookup(topic)(itemId) || {}
    return {
      item: { ...item, ...deriveItem(item, Date.now()) },
      history: itemHistory(topic, itemId),
      judge: { class: item.class, reason: item.reason, mode: item.judgeMode, auto: v.auto || null },
    }
  }

  /**
   * 报告过滤口径：搜索词属于某个课题时，按课题三分类只保留「直接竞品」；
   * 否则沿用旧的相关性缓存。返回 (item) => true 保留 / false 剔除 / null 未判定。
   */
  function keepFnFor(subject) {
    const topic = topicOwning(subject)
    if (topic) {
      const lookup = verdictLookup(topic)
      return (it) => {
        const v = lookup(String(it.itemId || it.item_id || ''))
        return v ? v.class === 'direct' : null
      }
    }
    const cache = state.relevanceCache()
    return (it) => {
      const c = cache[`${subject.id}::${String(it.title || '').slice(0, 60)}`]
      return c ? c.relevant : null
    }
  }

  /**
   * 在全部快照里找某个商品的最近一条记录（跨课题补回标题 / 卖家等展示信息）。
   * @param {string} itemId 商品 ID
   * @returns {object|null}
   */
  function snapshotItemOf(itemId) {
    const id = String(itemId || '')
    if (!id) return null
    const days = snaps.meta().days || []
    for (let i = days.length - 1; i >= 0; i -= 1) {
      for (const p of snaps.payloadsOfDay(days[i])) {
        const hit = (p.items || []).find((it) => String(it.itemId || it.item_id || '') === id)
        if (hit) return hit
      }
    }
    return null
  }

  /** 把某对象在各天的样本聚合成「每天一份 payload」，交给 metrics 统一口径 */
  function payloadsOf(subject) {
    if (subject.type === 'keyword') return snaps.forKeyword(subject.name)
    const match = (item) =>
      subject.type === 'item'
        ? String(item.itemId || item.id) === String(subject.params?.itemId || '')
        : String(item.seller || '') === String(subject.params?.sellerId || subject.name.replace(/^卖家「|」$/g, ''))
    const days = snaps.meta().days || []
    const out = []
    for (const day of days) {
      const items = snaps
        .payloadsOfDay(day)
        .flatMap((p) => (Array.isArray(p.items) ? p.items : []))
        .filter(match)
      if (!items.length) continue
      // 必须产出契约形状（day/sampled/supply），下游 metrics 只认契约字段
      out.push({
        subjectId: subject.id,
        day,
        capturedAt: day,
        sortBy: 'default',
        supply: null,
        sampled: items.length,
        items,
        source: 'derived',
      })
    }
    return out
  }

  /**
   * 按课题三分类（或旧相关性判定）过滤当天样本，再算指标。
   *
   * 为什么必须过滤：闲鱼搜索结果混有大量无关商品（搜「闲鱼客服」会混进微博会员），
   * 它们的想要数会把「想要密度」「机会分」整体拉高，指标看着漂亮但是假的。
   *
   * 供给量不参与过滤——它是搜索匹配总数，接口只给一个数字，拆不开。
   */
  function reportOf(subject) {
    const payloads = payloadsOf(subject)
    const keepOf = keepFnFor(subject)

    const summaries = payloads.map((p) => {
      const raw = summarizeSnapshot(p)
      const items = Array.isArray(p.items) ? p.items : []
      const judged = items.filter((it) => keepOf(it) !== null)
      // 没有判定缓存时不要瞎过滤：宁可给全量，也不能凭空删数据
      if (!judged.length) return { ...raw, filtered: false }

      const kept = items.filter((it) => keepOf(it) !== false)
      if (kept.length === items.length) return { ...raw, filtered: true, dropped: 0 }

      const clean = summarizeSnapshot({ ...p, items: kept })
      return {
        ...clean,
        // 保留全量指标，界面上能对照「过滤前 / 过滤后」
        rawWantTotal: raw.wantTotal,
        rawWantDensity: raw.wantDensity,
        rawPriceMedian: raw.priceMedian,
        filtered: true,
        dropped: items.length - kept.length,
        // 供给量是搜索匹配总数，过滤不影响它
        supply: raw.supply,
      }
    })

    const packages = subject.type === 'keyword' ? inventory.keywords?.[subject.name] || null : null
    const report = buildReport(subject.id, summaries, packages)
    return { ...report, dataQuality: subjectDataQuality(report, subject) }
  }

  function overview() {
    const list = subjects().map((s) => {
      const report = reportOf(s)
      return {
        id: s.id,
        name: s.name,
        type: s.type,
        cadence: s.cadence,
        pinned: Boolean(s.pinned),
        tags: s.tags || [],
        days: report.days,
        latest: report.latest,
        opportunity: report.opportunity,
        dataQuality: report.dataQuality,
      }
    })
    const ranked = [...list].sort((a, b) => {
      const left = a.opportunity?.partial ? null : a.opportunity?.score
      const right = b.opportunity?.partial ? null : b.opportunity?.score
      if (left == null && right == null) return 0
      if (left == null) return 1
      if (right == null) return -1
      return right - left
    })
    return {
      subjects: ranked,
      counts: {
        keyword: list.filter((s) => s.type === 'keyword').length,
        item: list.filter((s) => s.type === 'item').length,
        seller: list.filter((s) => s.type === 'seller').length,
      },
      snapshot: snaps.meta(),
      inventory: { missing: inventory.missing, keywords: Object.keys(inventory.keywords || {}) },
      panelContext: state.assistant().context || null,
      generatedAt: new Date().toISOString(),
    }
  }

  /**
   * 首次观测日：闲鱼不公开发布时间，只能近似。
   * 用「该商品第一次出现在快照里的日期」作为「至少从这天起就在售」的下界——
   * 这是观测下界，不是真实上架日，界面上必须写明，不能冒充发布时间。
   */
  function firstSeenMap(subject) {
    const map = new Map()
    const all = payloadsOf(subject)
    for (const p of all) {
      const day = String(p.day || p.capturedAt || '').slice(0, 10)
      const items = Array.isArray(p.items) ? p.items : []
      for (const it of items) {
        const id = String(it.itemId || it.item_id || '')
        if (!id) continue
        if (!map.has(id) || day < map.get(id)) map.set(id, day)
      }
    }
    return map
  }

  function itemsOf(subject) {
    const latest = payloadsOf(subject).slice(-1)[0]
    const raw = Array.isArray(latest?.items) ? latest.items : []
    const firstSeen = firstSeenMap(subject)
    // 用户手动增删：快照不动，读的时候合并
    const ov = state.itemOverrides()
    const merged = mergeOverrides(raw, {
      removed: ov.removed[subject.id] || {},
      added: ov.added[subject.id] || [],
    })
    // 采集端给的是展示字段（price: "¥1.67"、want 藏在 extra/labels 里），
    // 面板要的是干净数字，这里统一规整，避免前端各自解析出不一致的结果。
    return merged.map((it) => ({
      ...it,
      price: parsePriceRaw(it.price),
      want: it.want != null ? Number(it.want) : parseWantRaw(it),
      // 划线价：采集端 original_price 常年是 null，真正的「原价」在 labels/extra 里（形如 ¥99）。
      // 取一个与当前价不同的 ¥ 值当锚定价；取不到就 null，不瞎编。
      original_price: (() => {
        const direct = parsePriceRaw(it.original_price ?? it.originalPrice)
        if (direct !== null) return direct
        const texts = [
          it.extra,
          ...(Array.isArray(it.labels) ? it.labels.map((l) => l && l.text) : []),
        ].filter(Boolean)
        const cur = parsePriceRaw(it.price)
        for (const t of texts) {
          const m = String(t).match(/¥\s*([\d,.]+)/)
          if (m) {
            const v = parsePriceRaw(m[1])
            if (v !== null && v !== cur) return v
          }
        }
        return null
      })(),
      // 搜索排名：同一天同一关键词下的相对位次，用来判断谁在前面
      rank: Number.isFinite(Number(it.rank)) ? Number(it.rank) : null,
      firstSeen: firstSeen.get(String(it.itemId || it.item_id || '')) || null,
      badge: String(it.badge || '').trim() || null,
      ...detailFieldsOf(it),
      capturedAt: latest?.capturedAt || '',
    }))
  }

  /**
   * 详情字段：优先用 details-*.jsonl 里最近一次的详情；没有时退回旧版采集器写在快照里的正文与分类。
   * detail 为 null 表示没抓过（前端显示「未抓详情」与「抓取详情」按钮）。
   */
  function detailFieldsOf(it) {
    const detail = details.get(String(it.itemId || it.item_id || ''))
    return {
      detail,
      // 详情接口给的是精确标题；搜索页标题可能被截断
      ...(detail && detail.title ? { title: detail.title } : {}),
      summary: String(it.summary || ''),
      description: String((detail && detail.description) || it.description || ''),
      category: String((detail && detail.category) || it.category || ''),
      detailFetched: Boolean(detail) || it.detailFetched === true || it.detail_fetched === true,
    }
  }

  /** "¥1.67" / "1,299" / 1.67 → 1.67；解析不出返回 null */
  function parsePriceRaw(value) {
    if (value === null || value === undefined || value === '') return null
    if (typeof value === 'number') return Number.isFinite(value) ? value : null
    const m = String(value).replace(/,/g, '').match(/(\d+(?:\.\d+)?)/)
    return m ? Number(m[1]) : null
  }

  /** 从 extra / labels 里取「N人想要」的 N */
  function parseWantRaw(item) {
    const text = [item.extra, ...(Array.isArray(item.labels) ? item.labels.map((l) => l?.text) : [])]
      .filter(Boolean)
      .join(' ')
    const m = text.match(/(\d+)\s*人想要/)
    return m ? Number(m[1]) : null
  }

  function planOf(subject, extra = {}) {
    const report = reportOf(subject)
    // 搜索词属于课题时按课题的商品形态出方案；旧对象没有形态，按虚拟资料
    const owner = topicOwning(subject)
    return buildPlan({
      subject,
      report,
      inventory: subject.type === 'keyword' ? inventory.keywords?.[subject.name] || [] : [],
      titles: extra.titles,
      images: extra.images,
      licenseWhitelist: cfg.licenseWhitelist,
      form: owner ? formOf(owner.intent && owner.intent.form) : 'resource',
    })
  }

  /* ---------------- 采集 ---------------- */

  function collectConfig() {
    return {
      collectScript: cfg.collectScript,
      collectCommand: cfg.collectCommand,
      collectPrefix: cfg.collectPrefix,
      dataDir: cfg.snapshotDir || cfg.dataDir,
      perKeywordLimit: cfg.perKeywordLimit,
      scanTimeoutMs: cfg.scanTimeoutMs,
      maxSubjects: cfg.maxSubjects,
      stateFile: state.files.collect,
      cooldownMinutes: cfg.scanCooldownMinutes,
      accountDailyLimit,
      accountGapMin,
      accountGapMax,
      accountCooldownMinutes,
    }
  }

  async function collectRun(ids) {
    const left = cooldownLeftMs(state.files.collect, cfg.scanCooldownMinutes)
    if (left > 0) throw new Error(`采集冷却中，还需 ${Math.ceil(left / 60000)} 分钟`)
    const wanted = Array.isArray(ids) && ids.length ? subjects().filter((s) => ids.includes(s.id)) : subjects()
    const targets = wanted.filter((s) => s.type === 'keyword') // 商品/卖家靠关键词快照派生
    if (!targets.length) throw new Error('没有可采集的关键词对象（商品/卖家对象从关键词快照派生）')
    const result = await runCollect({ subjects: targets, config: collectConfig() })
    // 冷却从「真的采到了」算起；全部失败不算，否则一次失败会被冷却 30 分钟。
    const firstOk = (result?.results || []).find((r) => r.status === 'ok' || r.status === 'partial')
    if (firstOk) {
      const prev = state.collectState() || {}
      const perSubject = { ...(prev.perSubject || {}) }
      const stamp = new Date().toISOString()
      for (const r of result.results || []) {
        if (r.status === 'skipped') continue
        perSubject[r.id] = { ...(perSubject[r.id] || {}), ...(r.health || {}), lastAttemptAt: stamp }
      }
      state.saveCollectState({ ...prev, lastScanAt: Date.now(), perSubject })
    }
    return result
  }

  /** 课题采集任务：搜索 → 判定 → 详情，后台跑，面板按 jobId 轮询 */
  const topicJobs = createTopicJobs({
    search: (topic) => collectRun(topicSubjects(topic).map((x) => x.subject.id)),
    judge: (topic) => judgeTopic(topic),
    pickTargets: (_topic, items) => pickDetailTargets(items, (id) => details.get(id), localDay()),
    fetchDetails: (itemIds, onProgress) => runDetails({ itemIds, config: collectConfig(), onProgress }),
    // 判定和详情都落盘后再求值告警：课题规则看的是判定后的直接竞品指标
    onDone: async () => {
      evaluateAll()
      await dispatchPending()
    },
  })

  /** 自动采集：到点的对象各自按 cadence 触发（课题频率已同步到搜索词对象），手动对象不碰。 */
  let autoTimer = null
  function nextDueAt() {
    const cs = state.collectState() || {}
    const now = Date.now()
    const times = subjects().map((s) => subjectNextDue(s, cs.perSubject, now)).filter((t) => t !== null)
    return times.length ? Math.min(...times) : null
  }
  /**
   * 到期的搜索词属于课题 → 跑这个课题的完整任务（搜索 + 判定 + 详情增量），一轮一个课题；
   * 不属于课题的旧对象沿用逐词采集。
   */
  async function autoCollectTick() {
    try {
      const cs = state.collectState() || {}
      const due = dueSubjects(subjects(), Date.now(), cs.perSubject)
      if (!due.length) return
      if (cooldownLeftMs(state.files.collect, cfg.scanCooldownMinutes) > 0) return
      const { topic, loose } = pickAutoRun(due, topics())
      if (topic) {
        const job = await topicJobs.wait(topicJobs.start(topic).id)
        log(`自动采集课题「${topic.need}」：${job.status}${job.error ? `（${job.error}）` : ''}`)
        return
      }
      if (!loose.length) return
      await collectRun(loose.map((s) => s.id))
      evaluateAll()
      await dispatchPending()
      log(`自动采集完成：${loose.map((s) => s.name).join('、')}`)
    } catch (err) {
      log(`自动采集跳过：${String(err?.message || err)}`)
    }
  }

  /* ---------------- 告警 ---------------- */

  /** 逐词规则用对象报告；课题规则用课题分析（只算有规则的课题） */
  function evaluateAll() {
    const reports = new Map(subjects().map((s) => [s.id, reportOf(s)]))
    // dueAlerts 会就地写回 lastFiredAt，必须保存同一份数组（重新读会丢掉节流时间）
    const watches = state.watches()
    const ruled = new Set(watches.map((w) => w.topicId).filter(Boolean))
    for (const t of topics()) {
      if (ruled.has(t.id)) reports.set(t.id, topicReport(t, analysisOf(t)))
    }
    const fired = dueAlerts(watches, reports, Date.now(), cfg.alertThrottleMinutes)
    if (!fired.length) return { created: 0 }
    const all = [...state.alerts(), ...fired]
    state.saveAlerts(all)
    state.saveWatches(watches)
    return { created: fired.length, alerts: fired }
  }

  async function sendIm(alert) {
    const im = typeof ctx.get === 'function' ? ctx.get('dshIm') : null
    const s = subjectOf(alert.subjectId)
    if (!im || typeof im.send !== 'function') throw new Error('IM 通道不可用')
    return im.send({ text: formatImText(alert, s) })
  }

  async function dispatchPending() {
    const pending = state.alerts().filter((a) => !a.dispatchedAt)
    if (!pending.length) return { panel: 0, im: 0, failed: 0 }
    const out = await dispatch({ alerts: pending, sendIm })
    const stamp = new Date().toISOString()
    state.saveAlerts(state.alerts().map((a) => (pending.some((p) => p.id === a.id) ? { ...a, dispatchedAt: stamp } : a)))
    return out
  }

  /* ---------------- 健康 ---------------- */

  function health() {
    const errs = []
    const cs = state.collectState()
    for (const s of subjects()) {
      const st = cs.perSubject?.[s.id]
      if (st?.lastError) errs.push({ id: s.id, name: s.name, lastError: st.lastError, at: st.lastOkAt || '' })
    }
    return {
      ok: true,
      snapshot: snaps.meta(),
      inventory: { missing: inventory.missing },
      subjectsWithErrors: errs,
      lastCollectAt: cs.lastScanAt || null,
      cooldownLeftMs: cooldownLeftMs(state.files.collect, cfg.scanCooldownMinutes),
      autoCollect: {
        enabled: true,
        intervalMinutes: 10,
        nextDueAt: nextDueAt(),
      },
    }
  }

  /* ---------------- RPC 分发 ---------------- */

  async function dispatchRpc(body) {
    const action = String(body.action || '')
    switch (action) {
      case 'health':
        return health()
      // ---- 商机课题 ----
      case 'topics.list':
        return { topics: topics().map(topicSummary) }
      case 'topics.get': {
        const topic = topicOf(body.id)
        if (!topic) throw new Error(`没有课题 ${body.id}`)
        return { topic: topicSummary(topic) }
      }
      case 'topics.understand': {
        // 需求 → 意图 + 搜索词 + 预检（不落盘）。模型失败不阻断，退回规则解析。
        const need = String(body.need || '').trim()
        if (need.length < 2) throw new Error('先写一句需求，至少 2 个字')
        const ai = await llmAndRoute(ctx)
        let parsed = null
        if (ai.ready) {
          try {
            parsed = parseIntake(await askOnce(ai.llm, ai.route, buildIntakeMessages(need)), need)
          } catch {
            parsed = null
          }
        }
        const { intent, keywords } = parsed || ruleIntake(need)
        const probes = body.probe === false ? [] : await probeWords(keywords.map((k) => k.word))
        const existing = new Set(subjects().filter((s) => s.type === 'keyword').map((s) => s.name))
        return {
          mode: parsed ? 'ai' : 'rule',
          intent,
          keywords: keywords.map((k) => {
            const p = probes.find((x) => x.word === k.word)
            return {
              ...k,
              enabled: p ? p.ok === true : k.enabled,
              exists: existing.has(k.word),
              probe: p ? { ok: p.ok === true, count: p.count ?? 0, supply: p.supply ?? null, note: p.note || '' } : null,
            }
          }),
        }
      }
      case 'topics.create': {
        const need = String(body.need || '').trim()
        if (need.length < 2) throw new Error('课题缺少需求原话')
        const draft = normalizeTopic({
          need,
          intent: body.intent && typeof body.intent === 'object' ? body.intent : ruleIntent(need),
          keywords: body.keywords,
          stage: 'collect',
          cadence: body.cadence,
        })
        if (!draft.keywords.some((k) => k.enabled !== false)) throw new Error('至少勾选一个搜索词')
        return { topic: topicSummary(saveTopic(ensureKeywordSubjects(draft))) }
      }
      case 'topics.update': {
        // 改意图 / 搜索词 / 阶段 / 复采频率。意图内容真的变了才标 manual。
        const prev = topicOf(body.id)
        if (!prev) throw new Error(`没有课题 ${body.id}`)
        const intent = body.intent && typeof body.intent === 'object'
          ? { ...body.intent, source: intentHash(body.intent) === prev.intentHash ? prev.intent.source : 'manual' }
          : prev.intent
        const prevForProbe = prev
        let next = normalizeTopic({
          ...prev,
          intent,
          keywords: Array.isArray(body.keywords) ? body.keywords : prev.keywords,
          stage: body.stage || prev.stage,
          cadence: body.cadence || prev.cadence,
          status: body.status || prev.status,
        })
        if (body.probe === true) {
          // 保存时只对「新出现的词」重新预检；老词沿用上次预检结果（或已采快照），不重复搜
          const prevByWord = new Map(prevForProbe.keywords.map((k) => [k.word, k]))
          let keywords = next.keywords.map((k) => {
            if (k.probe) return k
            const old = prevByWord.get(k.word)
            if (!old) return k
            const carry = {}
            if (old.probe) carry.probe = old.probe
            if (typeof old.exists === 'boolean') carry.exists = old.exists
            return { ...k, ...carry }
          })
          const fresh = keywords.filter((k) => !prevByWord.has(k.word) && !k.probe).map((k) => k.word)
          if (fresh.length) {
            const probes = await probeWords(fresh)
            keywords = keywords.map((k) => {
              if (!fresh.includes(k.word)) return k
              const p = probes.find((x) => x.word === k.word)
              if (!p) return k
              return {
                ...k,
                enabled: p.ok === true,
                probe: { ok: p.ok === true, count: p.count ?? 0, supply: p.supply ?? null, note: p.note || '' },
              }
            })
          }
          next = normalizeTopic({ ...next, keywords })
          if (!next.keywords.some((k) => k.enabled !== false)) throw new Error('至少勾选一个有货的搜索词')
        }
        const touchesSubjects = Array.isArray(body.keywords) || Boolean(body.cadence)
        const topic = saveTopic(touchesSubjects ? ensureKeywordSubjects(next) : next)
        return { topic: topicSummary(topic), intentChanged: topic.intentHash !== prev.intentHash }
      }
      case 'topics.delete': {
        const topic = topicOf(body.id)
        if (!topic) return { removed: false, droppedSubjects: [] }
        const rest = topics().filter((t) => t.id !== topic.id)
        state.saveTopics(rest)
        const overrides = { ...state.judgeOverrides() }
        delete overrides[topic.id]
        state.saveJudgeOverrides(overrides)
        // 课题独占的搜索词对象一并删（快照文件保留）；别的课题还在用的不动
        const used = new Set(rest.flatMap((t) => [
          ...t.keywords.map((k) => k.subjectId),
          ...(t.watchTargets || []).map((w) => w.subjectId),
        ]))
        const drop = new Set(topic.keywords.map((k) => k.subjectId).filter((id) => id && !used.has(id)))
        if (drop.size && body.keepSubjects !== true) state.saveSubjects(subjects().filter((s) => !drop.has(s.id)))
        return { removed: true, droppedSubjects: [...drop] }
      }
      case 'topics.collect': {
        // 立即返回任务快照；进度用 topics.collectStatus 轮询
        const topic = topicOf(body.id)
        if (!topic) throw new Error(`没有课题 ${body.id}`)
        if (!topicSubjects(topic).length) throw new Error('这个课题没有启用的搜索词')
        const left = cooldownLeftMs(state.files.collect, cfg.scanCooldownMinutes)
        if (left > 0) throw new Error(`采集冷却中，还需 ${Math.ceil(left / 60000)} 分钟`)
        return { job: topicJobs.start(topic) }
      }
      case 'topics.collectStatus': {
        // 传 jobId 查指定任务；只传课题 id 时给该课题最近一个任务（重新进入采集页时恢复进度）
        const job = body.jobId ? topicJobs.get(body.jobId) : topicJobs.latestFor(String(body.id || ''))
        return { job }
      }
      case 'topics.analysis': {
        const topic = topicOf(body.id)
        if (!topic) throw new Error(`没有课题 ${body.id}`)
        return analysisOf(topic)
      }
      case 'topics.fetchDetail': {
        // 商品抽屉里的「抓取详情」：单条同步抓，返回刷新后的抽屉数据
        const topic = topicOf(body.id)
        if (!topic) throw new Error(`没有课题 ${body.id}`)
        const itemId = String(body.itemId || '')
        if (!/^\d+$/.test(itemId)) throw new Error('商品 ID 不对')
        const res = await runDetails({ itemIds: [itemId], config: collectConfig() })
        if (res.error) throw new Error(res.error)
        if (!res.fetched.length) {
          throw new Error((res.failed[0] && res.failed[0].reason) || res.lines.join('；') || '详情没抓到')
        }
        return itemView(topic, itemId)
      }
      case 'topics.items': {
        const topic = topicOf(body.id)
        if (!topic) throw new Error(`没有课题 ${body.id}`)
        return { topicId: topic.id, intentHash: topic.intentHash, ...(await judgeTopic(topic, { refresh: body.refresh === true })) }
      }
      case 'topics.item': {
        const topic = topicOf(body.id)
        if (!topic) throw new Error(`没有课题 ${body.id}`)
        return itemView(topic, String(body.itemId || ''))
      }
      case 'topics.judge': {
        // 手动改判；class 为空表示清除改判、恢复自动判定
        const topic = topicOf(body.id)
        if (!topic) throw new Error(`没有课题 ${body.id}`)
        const itemId = String(body.itemId || '')
        const cls = String(body.class || '')
        if (!itemId) throw new Error('缺少 itemId')
        if (cls && !CLASSES.includes(cls)) throw new Error(`未知分类 ${cls}`)
        const all = state.judgeOverrides()
        const mine = { ...(all[topic.id] || {}) }
        if (cls) mine[itemId] = { class: cls, reason: String(body.reason || '').trim().slice(0, 60) || '手动改判', at: new Date().toISOString() }
        else delete mine[itemId]
        state.saveJudgeOverrides({ ...all, [topic.id]: mine })
        return { itemId, class: cls || null }
      }
      // ---- 第 3 期：决策 / 方案 / 跟踪 ----
      case 'topics.draft': {
        // AI 结论草稿：只引用事实清单里的数；没有模型不出草稿
        const topic = topicOf(body.id)
        if (!topic) throw new Error(`没有课题 ${body.id}`)
        const facts = factsOf(topic, analysisOf(topic))
        const res = await askModel(buildDraftMessages(topic, facts))
        const draft = res.text ? parseDraft(res.text) : null
        if (!draft) return { mode: 'none', note: res.note || '模型没有返回可解析的草稿', facts }
        return { mode: 'ai', draft, unverified: unverifiedNumbers(draft, facts), facts }
      }
      case 'topics.decide': {
        // 留档（只追加）+ 课题上记最近一条引用 + 按决策定复采频率与下一阶段
        const topic = topicOf(body.id)
        if (!topic) throw new Error(`没有课题 ${body.id}`)
        const verdict = String(body.verdict || '')
        const record = decisionLog.append(makeDecision({
          topicId: topic.id,
          verdict,
          reason: body.reason,
          analysis: analysisOf(topic),
          draft: body.draft || null,
        }))
        const next = normalizeTopic({
          ...topic,
          decision: decisionRef(record),
          cadence: CADENCE_OF[verdict],
          status: STATUS_OF[verdict],
          stage: NEXT_STAGE_OF[verdict],
        })
        return { decision: record, topic: topicSummary(saveTopic(ensureKeywordSubjects(next))) }
      }
      case 'topics.decisions': {
        const topic = topicOf(body.id)
        if (!topic) throw new Error(`没有课题 ${body.id}`)
        return { items: decisionLog.forTopic(topic.id) }
      }
      case 'topics.review': {
        // 复盘：最近一次决策时的快照 vs 现在，逐指标解读 + 当初的判断是否还成立
        const topic = topicOf(body.id)
        if (!topic) throw new Error(`没有课题 ${body.id}`)
        const history = decisionLog.forTopic(topic.id)
        const latest = history[0] || null
        const now = snapshotOf(analysisOf(topic))
        const rows = latest ? compareSnapshots(latest.snapshot, now) : []
        return {
          decision: latest,
          history,
          now,
          rows,
          summary: latest ? reviewSummary(rows, latest.verdict) : null,
          cadence: topic.cadence,
          nextDueAt: topicNextDue(topic),
          watchTargets: (topic.watchTargets || []).map(watchTargetView),
        }
      }
      case 'topics.watchAdd': {
        // 在跟踪页把商品 / 卖家加入当前课题的盯梢对象；对象按 item/seller 建 subject，数据从关键词快照派生
        const topic = topicOf(body.id)
        if (!topic) throw new Error(`没有课题 ${body.id}`)
        const type = String(body.type || '').trim()
        if (type !== 'item' && type !== 'seller') throw new Error('盯梢类型只能是商品或卖家')
        const raw = String(body.value ?? body.target ?? body.url ?? body.name ?? '').trim()
        if (!raw) throw new Error(type === 'seller' ? '填写卖家昵称' : '粘贴商品链接或数字 ID')
        let subject
        if (type === 'item') {
          const itemId = parseItemId(raw)
          if (!itemId) throw new Error('看不懂这个链接，请粘贴闲鱼商品链接或纯数字 ID')
          const hit = topicPool(topic).find((it) => String(it.itemId || it.item_id || '') === itemId) || snapshotItemOf(itemId)
          const title = String((hit && hit.title) || body.title || `商品 ${itemId}`).trim()
          subject = normalizeSubject({ type: 'item', name: title, params: { itemId }, cadence: 'manual' }, TYPES)
        } else {
          const seller = raw.replace(/^卖家「|」$/g, '').trim()
          if (!seller) throw new Error('填写卖家昵称')
          subject = normalizeSubject({ type: 'seller', name: seller, params: { sellerId: seller }, cadence: 'manual' }, TYPES)
        }
        const list = subjects()
        const existing = list.find((s) => s.id === subject.id)
        if (existing) subject = existing
        if ((topic.watchTargets || []).some((w) => w.subjectId === subject.id)) throw new Error('这个对象已经在盯梢里了')
        if (!existing) {
          const created = { ...subject, createdAt: subject.createdAt || new Date().toISOString() }
          state.saveSubjects([created, ...list])
          subject = created
        }
        const next = normalizeTopic({
          ...topic,
          watchTargets: [...(topic.watchTargets || []), { type, subjectId: subject.id, name: subject.name }],
        })
        const saved = saveTopic(next)
        const target = saved.watchTargets.find((w) => w.subjectId === subject.id)
        return { ok: true, target: watchTargetView(target), topic: topicSummary(saved) }
      }
      case 'topics.watchRemove': {
        // 移出当前课题的盯梢对象；item/seller 对象不再被任何课题引用时一并删除对象与它的逐词规则
        const topic = topicOf(body.id)
        if (!topic) throw new Error(`没有课题 ${body.id}`)
        const subjectId = String(body.subjectId || '').trim()
        if (!subjectId) throw new Error('缺少 subjectId')
        const targets = topic.watchTargets || []
        if (!targets.some((w) => w.subjectId === subjectId)) throw new Error('这个对象不在当前课题的盯梢里')
        const saved = saveTopic(normalizeTopic({
          ...topic,
          watchTargets: targets.filter((w) => w.subjectId !== subjectId),
        }))
        const used = new Set(topics().flatMap((t) => [
          ...t.keywords.map((k) => k.subjectId),
          ...(t.watchTargets || []).map((w) => w.subjectId),
        ]))
        const subj = subjectOf(subjectId)
        let droppedSubject = false
        if (subj && (subj.type === 'item' || subj.type === 'seller') && !used.has(subjectId)) {
          state.saveSubjects(subjects().filter((s) => s.id !== subjectId))
          state.saveWatches(state.watches().filter((w) => w.subjectId !== subjectId))
          clearOverrides(state, subjectId)
          droppedSubject = true
        }
        return { ok: true, removed: subjectId, droppedSubject, topic: topicSummary(saved) }
      }
      case 'topics.plan': {
        // 按形态出三套方案；默认返回上次生成的，refresh=true 重新生成
        const topic = topicOf(body.id)
        if (!topic) throw new Error(`没有课题 ${body.id}`)
        const cache = state.topicPlans()
        const form = formOf(topic.intent && topic.intent.form)
        const cached = cache[topic.id]
        if (cached && cached.form === form && body.refresh !== true) return { ...cached, cached: true }
        const plan = await topicPlan(topic)
        state.saveTopicPlans({ ...state.topicPlans(), [topic.id]: plan })
        return plan
      }
      case 'topics.planExport': {
        const topic = topicOf(body.id)
        if (!topic) throw new Error(`没有课题 ${body.id}`)
        const plan = state.topicPlans()[topic.id]
        if (!plan) throw new Error('还没有生成方案')
        const p = plan.plans.find((x) => x.key === body.key) || plan.plans[0]
        const content = [
          `# ${p.title}`,
          '',
          `> 课题：${topic.need} · 形态：${plan.formLabel} · ${plan.mode === 'ai' ? 'AI 仿写' : '模板生成'} · 角度：${p.theme || p.key}`,
          '',
          '## 定价',
          `- 引流价 ¥${plan.price.entry ?? '—'} / 主推价 ¥${plan.price.main ?? '—'}`,
          `- 依据：${plan.price.reason}`,
          '',
          '## 商品介绍',
          p.desc,
          '',
          '## 必答项',
          ...p.check.answers.map((a) => `- [${a.ok ? 'x' : ' '}] ${a.label}`),
          '',
          '## 合规',
          p.check.risks.length ? p.check.risks.map((r) => `- ${r}`).join('\n') : '- 没发现风险用语',
          '',
          '## 素材',
          ...plan.slots.map((s) => `- ${s.title}：${s.note}`),
        ].join('\n')
        return { content, filename: `${p.title.slice(0, 20)}.md` }
      }
      case 'topics.watches': {
        const topic = topicOf(body.id)
        if (!topic) throw new Error(`没有课题 ${body.id}`)
        return { ...topicWatchView(topic), cadence: topic.cadence, nextDueAt: topicNextDue(topic) }
      }
      case 'topics.migrateWatches': {
        // 旧逐词规则迁成课题规则：口径有对应的（价格中位 / 想要合计 / 机会分）替换，其余跳过并回报
        const topic = topicOf(body.id)
        if (!topic) throw new Error(`没有课题 ${body.id}`)
        const subjectIds = new Set(topic.keywords.map((k) => k.subjectId).filter(Boolean))
        const watches = state.watches()
        const plan = migrateLegacyWatches(watches, topic.id, subjectIds)
        if (plan.add.length || plan.removeIds.length) {
          const drop = new Set(plan.removeIds)
          state.saveWatches([...watches.filter((w) => !drop.has(w.id)), ...plan.add])
        }
        return {
          ok: true,
          added: plan.add.length,
          removed: plan.removeIds.length,
          skipped: plan.skipped,
          ...topicWatchView(topic),
        }
      }
      case 'topics.classifyDelivery': {
        // 头部卖家的交付方式 / 卖点交给模型归类，结果按课题缓存，分析页优先用
        const topic = topicOf(body.id)
        if (!topic) throw new Error(`没有课题 ${body.id}`)
        const a = analysisOf(topic)
        const list = sellerTexts(a.sellers, a.items)
        if (!list.length) return { mode: 'none', note: '还没有直接竞品卖家', classified: 0 }
        const res = await askModel(buildDeliveryMessages(list))
        const parsed = res.text ? parseDelivery(res.text, list) : null
        if (!parsed) return { mode: 'none', note: res.note || '模型没有返回可解析的归类', classified: 0 }
        const cache = state.deliveryCache()
        state.saveDeliveryCache({ ...cache, [topic.id]: { ...(cache[topic.id] || {}), ...parsed } })
        return { mode: 'ai', note: '', classified: Object.keys(parsed).length }
      }
      case 'subjects.list':
        return overview()
      case 'subjects.upsert': {
        const raw = body.subject || body
        // 自然语言需求（长句）→ AI 拆词 → 每个词建一个对象。
        // 短词（如「小红书下载」）直接建，不走 AI，快且可控。
        const name = String(raw.name || '').trim()
        const isSentence = name.length >= 12 || /[，。？！,]/.test(name) || /我想|想要|帮我|找一下|能/.test(name)
        if (isSentence && !body.raw) {
          const llm = (() => { try { return ctx.get('llm') } catch { return undefined } })()
          if (!llm || typeof llm.stream !== 'function') {
            throw new Error('看起来是一句需求描述。要用 AI 自动拆成搜索词，需要先配置默认模型；也可以直接输入一个短关键词建对象。')
          }
          let route = null
          try { route = await resolveRoute(ctx) } catch (err) { throw new Error(`拿不到 AI 模型路由：${String(err?.message || err)}`) }
          const { system, user } = buildUnderstandMessages(name)
          const resp = await askOnce(llm, route, { system, user })
          const parsed = parseJsonBlock(resp) || {}
          const words = normalizeKeywords(parsed.搜索词 || parsed.keywords)
          if (!words.length) throw new Error('AI 没能从这个需求里拆出可用的搜索词')
          const created = []
          // 确认阶段（body.confirm）不再重跑预检：用户已经看过结果并勾好了，
          // 再搜一遍既慢（每个词 10-30 秒）又没有意义。
          let probes = []
          if (body.confirm !== true) {
            // 关键一步：拆完词先验证「这个词在闲鱼上有没有货」。
            // 没有货的词不建对象——否则就是建了个每天采集都为空的死对象。
            probes = await probeWords(words.map((w) => w.word))
          }
          const good = new Set(probes.filter((p) => p.ok).map((p) => p.word))
          const skipped = probes.filter((p) => !p.ok).map((p) => ({ word: p.word, note: p.note }))
          const understood = { core: parsed.核心需求 || '', buyer: parsed.目标买家 || '' }

          // 预览模式：只把预检结果交回前端，等用户勾选确认后再建。
          // 用户改过词的话，前端会把改后的词重新提交，走到下面的正常创建分支。
          if (body.confirm !== true) {
            return {
              subjects: [],
              exploded: true,
              needsConfirm: true,
              probes,
              skipped,
              understood,
              candidates: words.map((w) => {
                const p = probes.find((x) => x.word === w.word) || {}
                const exists = subjects().some((s) => s.type === 'keyword' && s.name === w.word)
                return {
                  word: w.word,
                  reason: w.reason || '',
                  ok: p.ok === true,
                  count: p.count ?? 0,
                  supply: p.supply ?? null,
                  note: p.note || '',
                  source: p.source || '',
                  exists,
                  // 默认勾选：有货且不是已存在
                  checked: p.ok === true && !exists,
                }
              }),
            }
          }

          // 正常创建分支（body.words 来自用户的勾选/修改，为空时退回 AI 拆的原词）
          const picked = Array.isArray(body.words) && body.words.length
            ? body.words.map((w) => String(w || '').trim()).filter(Boolean)
            : words.filter((w) => good.has(w.word)).map((w) => w.word)
          const reasonOf = new Map(words.map((w) => [w.word, w.reason || '']))

          const list = subjects()
          for (const word of picked) {
            const subject = normalizeSubject(
              { type: 'keyword', name: word, note: String(reasonOf.get(word) || '').slice(0, 80), cadence: 'daily' },
              TYPES,
            )
            if (!subject.id) subject.id = `keyword-${Date.now().toString(36)}-${created.length}`
            const i = list.findIndex((s) => s.name === subject.name && s.type === 'keyword')
            if (i >= 0) {
              created.push({ ...list[i], existed: true })
            } else {
              list.unshift(subject)
              created.push(subject)
            }
          }
          // 再读一次，把「读」与「写」之间的窗口压到最小，并把这段时间新增的对象合并进来
          const latest = subjects()
          const latestNames = new Set(latest.map((s) => `${s.type}::${s.name}`))
          for (const s of list) {
            if (!latestNames.has(`${s.type}::${s.name}`)) latest.unshift(s)
          }
          state.saveSubjects(latest)
          return {
            subjects: created,
            exploded: true,
            needsConfirm: false,
            probes,
            skipped,
            understood,
          }
        }
        const subject = normalizeSubject(raw, TYPES)
        if (!subject.id) subject.id = `${subject.type}-${Date.now().toString(36)}`
        const list = subjects()
        const i = list.findIndex((s) => s.id === subject.id)
        if (i >= 0) list[i] = subject
        else list.unshift(subject)
        state.saveSubjects(list)
        return { subject, subjects: [subject], exploded: false }
      }
      case 'subjects.delete': {
        const id = String(body.id || '')
        state.saveSubjects(subjects().filter((s) => s.id !== id))
        state.saveWatches(state.watches().filter((w) => w.subjectId !== id))
        return { ok: true }
      }
      case 'items.remove': {
        // 手动删除样本商品：只记一条 override，绝不改快照
        const s = subjectOf(body.id)
        if (!s) throw new Error(`没有对象 ${body.id}`)
        const itemId = String(body.itemId || '').trim()
        if (!itemId) throw new Error('缺少 itemId')
        markRemoved(state, s.id, itemId)
        return { ok: true, items: itemsOf(s).length }
      }
      case 'items.add': {
        // 手动添加样本商品：接受链接或 ID。
        // 不主动去调详情接口——它依赖登录态、经常过期，失败了反而让人等。
        // 标题/价格由用户在弹窗里填，填多少算多少。
        const s = subjectOf(body.id)
        if (!s) throw new Error(`没有对象 ${body.id}`)
        const itemId = parseItemId(body.url || body.itemId)
        if (!itemId) throw new Error('看不懂这个链接，请粘贴闲鱼商品链接或纯数字 ID')
        const existing = itemsOf(s).some((it) => String(it.itemId) === itemId)
        if (existing) throw new Error('这个商品已经在样本里了')
        const info = body.info && typeof body.info === 'object' ? body.info : {}
        const item = normalizeManualItem(itemId, info)
        markAdded(state, s.id, item)
        return { ok: true, item, items: itemsOf(s).length }
      }
      case 'items.overrides': {
        const s = subjectOf(body.id)
        if (!s) throw new Error(`没有对象 ${body.id}`)
        const ov = state.itemOverrides()
        return {
          removed: ov.removed[s.id] || {},
          added: ov.added[s.id] || [],
        }
      }
      case 'items.clearOverrides': {
        const s = subjectOf(body.id)
        if (!s) throw new Error(`没有对象 ${body.id}`)
        clearOverrides(state, s.id)
        return { ok: true, items: itemsOf(s).length }
      }
      case 'report': {
        const s = subjectOf(body.id)
        if (!s) throw new Error(`没有对象 ${body.id}`)
        return { subject: s, ...reportOf(s), items: itemsOf(s) }
      }
      case 'drill': {
        const s = subjectOf(body.id)
        if (!s) throw new Error(`没有对象 ${body.id}`)
        return buildDrillLocal(String(body.metric || ''), reportOf(s), itemsOf(s))
      }
      case 'plan.gen': {
        // 用真实高想要商品生成三套「标题+介绍」配套方案。
        // 模型不可用/输出不合规时返回 mode='template'，调用方退回原有模板并如实标注。
        const s = subjectOf(body.id)
        if (!s) throw new Error(`没有对象 ${body.id}`)
        const keyword = String(s.params?.keyword || s.name || '')
        const rep = reportOf(s)
        const base = planOf(s, {})
        const { picked } = pickSamples(itemsOf(s), keyword, 6)

        const hint = {
          entry: base?.price?.entry ?? null,
          main: base?.price?.main ?? null,
        }
        const samples = picked.length ? picked : []
        if (!samples.length) {
          return { mode: 'template', note: '这个对象还没有样本商品，只能用内置模板', plans: [] }
        }

        const llm = (() => { try { return ctx.get('llm') } catch { return undefined } })()
        if (!llm || typeof llm.stream !== 'function') {
          return { mode: 'template', note: '没有可用的 AI 模型，只能用内置模板', plans: [], samples }
        }
        let route = null
        try { route = await resolveRoute(ctx) } catch { route = null }
        if (!route) return { mode: 'template', note: '拿不到模型路由，只能用内置模板', plans: [], samples }

        try {
          const { system, user } = buildPlanMessages({ keyword, samples, price: hint, type: s.type, corpus: extractCorpus(samples) })
          const raw = await askOnce(llm, route, { system, user })
          const plans = parsePlans(raw)
          if (!plans) return { mode: 'template', note: '模型没有返回可解析的方案，已退回内置模板', plans: [], samples }
          // 代码兜底：把竞品名、可退承诺、绝对化用词标出来。
          // 不悄悄改文案——卖家要自己知道哪里有雷，再决定删还是留。
          const flagged = plans.map((p) => ({ key: p.key, risks: scanRisky(`${p.title}\n${p.desc}`) }))
          return { mode: 'ai', note: '', plans, samples, price: hint, relatedCount: rep?.latest?.sampled ?? null, flagged }
        } catch (err) {
          return { mode: 'template', note: `调用模型失败：${String(err?.message || err).slice(0, 80)}`, plans: [], samples }
        }
      }
      case 'plan': {
        const s = subjectOf(body.id)
        if (!s) throw new Error(`没有对象 ${body.id}`)
        return planOf(s, { titles: body.titles, images: body.images })
      }
      case 'plan.patterns': {
        // 把真实高想要商品的标题交给模型，让它总结「卖得动的怎么写」。
        // 不用正则：品类不同写法完全不同（充值类用【无需验证码】，工具类用
        // [跪了]+｜分隔+1元试一个月），预设规则一定会漏。
        const s = subjectOf(body.id)
        if (!s) throw new Error(`没有对象 ${body.id}`)
        const keyword = String(s.params?.keyword || s.name || '')
        const items = itemsOf(s)
        const { picked, filtered, relatedCount, totalCount } = pickSamples(items, keyword, 8)
        if (!picked.length) throw new Error('这个对象还没有样本商品，先采集一轮')

        const base = {
          keyword,
          samples: picked,
          filtered,
          relatedCount,
          totalCount,
        }

        const llm = (() => { try { return ctx.get('llm') } catch { return undefined } })()
        if (!llm || typeof llm.stream !== 'function') {
          return { ...base, mode: 'samples-only', note: '没有可用的 AI 模型，只能给出原始样本，无法总结规律' }
        }
        let route = null
        try { route = await resolveRoute(ctx) } catch { route = null }
        if (!route) {
          return { ...base, mode: 'samples-only', note: '拿不到模型路由，只能给出原始样本' }
        }

        try {
          const { system, user } = buildPatternMessages(keyword, picked)
          const raw = await askOnce(llm, route, { system, user })
          const parsed = parsePatterns(raw)
          if (!parsed) {
            return { ...base, mode: 'samples-only', note: '模型没有返回可解析的规律，已退回原始样本' }
          }
          return { ...base, mode: 'ai', patterns: parsed }
        } catch (err) {
          return { ...base, mode: 'samples-only', note: `调用模型失败：${String(err?.message || err).slice(0, 80)}` }
        }
      }
      case 'handoff.record': {
        // 交接时记一笔，后面靠 handoff.sync 回写发布结果（复盘环的数据链路）
        const s = subjectOf(body.id)
        if (!s) throw new Error(`没有对象 ${body.id}`)
        const plan = planOf(s, { images: body.images })
        const checked = validateDraft(plan, (p) => Boolean(p) && !String(p).includes('<') && existsSync(String(p)))
        if (!checked.ok) throw new Error(`还不能交接：${checked.issues.join('；')}`)
        const record = {
          id: `h-${Date.now().toString(36)}`,
          subjectId: s.id,
          draftId: body.draftId || '',
          itemId: '',
          title: plan.draft.title,
          price: plan.draft.price,
          status: 'handed',
          createdAt: new Date().toISOString(),
          resolvedAt: '',
        }
        state.saveHandoffs([...state.handoffs(), record])
        return { record, prevStatus: plan.status }
      }
      case 'handoff.sync': {
        // items 由调用方（Agent 通过发货插件的 xianyu_list_items）取回后传进来：
        // 猎手不直接调别的插件，保持解耦。
        const items = Array.isArray(body.items) ? body.items : []
        const list = state.handoffs()
        let matched = 0
        for (const rec of list) {
          if (rec.status === 'published') continue
          const hit = items.find(
            (it) =>
              String(it.title || '').trim() === String(rec.title || '').trim() &&
              Math.abs(Number(it.price || 0) - Number(rec.price || 0)) <= Math.max(0.02, Number(rec.price || 0) * 0.01),
          )
          if (hit) {
            rec.itemId = String(hit.itemId || hit.item_id || '')
            rec.status = 'published'
            rec.resolvedAt = new Date().toISOString()
            matched += 1
          }
        }
        // 超过 14 天还没对上，标 unknown，避免面板一直「待确认」
        const cutoff = Date.now() - 14 * 24 * 60 * 60 * 1000
        for (const rec of list) {
          if (rec.status === 'handed' && new Date(rec.createdAt).getTime() < cutoff) rec.status = 'unknown'
        }
        state.saveHandoffs(list)
        return { matched, total: list.length, records: list }
      }
      case 'handoff.list':
        return { records: state.handoffs() }
      case 'plan.export': {        const s = subjectOf(body.id)
        if (!s) throw new Error(`没有对象 ${body.id}`)
        const plan = planOf(s, { images: body.images })
        const format = body.format === 'json' ? 'json' : 'md'
        const content =
          format === 'json'
            ? JSON.stringify(plan, null, 2)
            : [
                `# ${plan.draft.title}`,
                '',
                `## 数据依据`,
                ...plan.evidence.map((e) => `- ${e.label}：${e.value}`),
                '',
                `## 定价`, `- 现价 ¥${plan.price.entry} / 划线 ¥${plan.price.main}`, `- 依据：${plan.price.reason}`,
                '',
                `## 商品介绍`, plan.desc,
                '',
                `## 图片与视频建议`,
                ...plan.media.map((m) => `- ${m.title}：${m.note}`),
                '',
                `## 合规`, plan.compliance.redlineHits.length ? `- 命中红线词：${plan.compliance.redlineHits.join('、')}` : '- 无红线词',
                plan.compliance.licenseWarning ? `- ${plan.compliance.licenseWarning}` : '',
              ].join('\n')
        return { content, filename: `${plan.draft.title.slice(0, 20)}.${format}` }
      }
      case 'watch.list':
        return {
          rules: body.id ? state.watches().filter((w) => w.subjectId === body.id) : state.watches(),
          alerts: body.id ? state.alerts().filter((a) => a.subjectId === body.id) : state.alerts(),
        }
      case 'watch.upsert': {
        // 面板可能直接传规则对象，也可能包一层 {watch}，两种都接受
        const w = { ...(body.watch || body) }
        delete w.action
        if (!w.id) w.id = `w-${Date.now().toString(36)}`
        if (w.topicId) {
          // 课题规则：课题要在、指标要是课题级指标、阈值要是数
          if (!topicOf(w.topicId)) throw new Error(`没有课题 ${w.topicId}`)
          if (!TOPIC_METRICS.includes(w.metric)) throw new Error(`课题规则不支持指标 ${w.metric}`)
          if (w.threshold === '' || w.threshold == null || !Number.isFinite(Number(w.threshold))) throw new Error('阈值要填数字')
          w.threshold = Number(w.threshold)
        }
        const list = state.watches()
        const i = list.findIndex((x) => x.id === w.id)
        if (i >= 0) list[i] = w
        else list.push(w)
        state.saveWatches(list)
        return { watch: w }
      }
      case 'watch.delete': {
        state.saveWatches(state.watches().filter((w) => w.id !== body.id))
        return { ok: true }
      }
      case 'watch.evaluate':
        return evaluateAll()
      case 'alerts.readAll': {
        const ids = Array.isArray(body.ids) ? body.ids : null
        const stamp = new Date().toISOString()
        state.saveAlerts(state.alerts().map((a) => (!ids || ids.includes(a.id) ? { ...a, readAt: stamp } : a)))
        return { ok: true }
      }
      case 'collect.run': {
        const result = await collectRun(body.ids)
        const ev = evaluateAll()
        const disp = await dispatchPending()
        return { ...result, alertsCreated: ev.created, dispatch: disp }
      }
      // ---- 账号池：列表 / 扫码登录 / 探测 / 删除 ----
      // 登录事件（含二维码）走 SSE：/api/xianyu-hunter/login-events
      case 'account.list':
        return accountView()
      case 'account.loginStart': {
        if (loginProc) return { ok: false, error: '已有一个扫码登录在进行中' }
        lastLoginEvent = null // 新一轮：清掉上一次的二维码缓存
        const token = Symbol('login')
        loginToken = token
        loginProc = startLoginQr({
          timeoutSeconds: Math.max(30, Number(body.timeout) || 180),
          onEvent: (ev) => {
            emitLogin(ev)
            // 扫码流程结束（成功/失败/进程退出）后释放单例，否则第二次
            // 「扫码添加账号」会一直报「已有一个扫码登录在进行中」。
            if (loginToken === token && ev && (ev.event === 'done' || ev.event === 'error' || ev.event === 'exit')) {
              loginProc = null
              loginToken = null
            }
          },
          logger: (msg) => log(`login: ${msg}`),
        })
        if (!loginProc.ok) { loginProc = null; loginToken = null; return loginProc }
        return { ok: true }
      }
      case 'account.loginPoll': {
        // 轮询兜底（SSE 不可用时）：返回最近一条事件
        return { ok: true, running: Boolean(loginProc), last: lastLoginEvent }
      }
      case 'account.loginCancel': {
        if (loginProc?.kill) { loginProc.kill(); loginProc = null; loginToken = null }
        return { ok: true }
      }
      case 'account.archive': {
        // 把当前全局登录态归档成一个账号（面板「保存当前登录态」按钮）
        const r = await archiveAccount(String(body.unb || ''), String(body.nick || ''))
        return r
      }
      case 'account.probe': {
        const unb = String(body.unb || '')
        const accounts = await listAccounts()
        const hit = accounts.find((a) => a.unb === unb)
        if (!hit) throw new Error(`没有账号 ${unb}`)
        const r = await probeAccount(hit.cookiePath)
        return { ...r, unb }
      }
      case 'account.remove':
        return removeAccount(String(body.unb || ''))
      case 'assistant.state': {
        return {
          ok: true,
          sessionId: String(state.assistant().sessionId || ''),
          title: ASSISTANT_TITLE,
        }
      }
      case 'assistant.select': {
        state.saveAssistant({
          context: {
            id: String(body.id || '').trim(),
            name: String(body.name || '').trim(),
          },
        })
        return { ok: true }
      }
      case 'assistant.sessions': {
        const current = String(state.assistant().sessionId || '')
        let items
        try {
          items = await assistantSessionsOnHost()
        } catch (err) {
          return { ok: false, current, items: [], reason: String(err?.message || err) }
        }
        const known = new Set(assistantHistoryIds())
        const rows = items
          .filter((x) => x.title.startsWith(ASSISTANT_TITLE) || known.has(x.sessionId))
          .sort((a, b) => b.updatedAt - a.updatedAt)
          .slice(0, 50)
          .map((x) => ({ ...x, current: x.sessionId === current }))
        return { ok: true, current, items: rows }
      }
      case 'assistant.use': {
        const sessionId = String(body.sessionId || '').trim()
        if (!sessionId) throw new Error('缺少会话 id')
        const items = await assistantSessionsOnHost()
        const hit = items.find((x) => x.sessionId === sessionId)
        if (!hit) throw new Error('没有找到这条会话，可能已被删除')
        rememberAssistantSession(sessionId)
        return { ok: true, sessionId, title: hit.title }
      }
      case 'assistant.session': {
        // 由宿主建真会话：浏览器的 ISessions.create 会静默丢掉 agentPreset 等字段，
        // 所以跟内容决策/闲鱼管家一样走 host sessionController。
        const controller = hostService('sessionController')
        if (!controller || typeof controller.create !== 'function') {
          throw new Error('这个宿主没把会话服务交给插件（sessionController 不在），建不出 AI 会话')
        }
        try {
          mkdirSync(cfg.dataDir, { recursive: true })
        } catch { /* 建不出目录时仍交给宿主判断 cwd */ }
        const created = await controller.create({ cwd: cfg.dataDir }, liveSignal())
        const sessionId = created?.sessionId
        if (typeof sessionId !== 'string' || sessionId === '') {
          throw new Error('宿主没有返回会话 id')
        }
        let renamed = false
        try {
          if (typeof controller.rename === 'function') {
            await controller.rename({ sessionId, title: ASSISTANT_TITLE }, liveSignal())
            renamed = true
          }
        } catch (err) {
          log(`AI 会话改名失败：${String(err?.message || err)}`)
        }
        // 空会话在会话列表里不可见，客户端 retain 也拿不到 binding；
        // 先注入一条设置上下文，让它成为一条正常的会话。
        // 优先走 agent.inject + 非 user source：宿主把它当上下文折叠，不会
        // 冒充成用户气泡；拿不到 agent 再退回 controller.prompt。
        let seeded = false
        try {
          const agents = hostService('agents')
          const agent = agents && typeof agents.get === 'function' ? agents.get(sessionId) : null
          if (agent && typeof agent.inject === 'function') {
            agent.inject({
              id: `xianyu-hunter-setup-${Date.now().toString(36)}`,
              role: 'user',
              content: [{ type: 'text', text: assistantSetupText() }],
              source: { kind: ASSISTANT_CONTEXT_SOURCE },
            })
            seeded = true
          }
        } catch (err) {
          log(`AI 会话设置上下文注入失败，尝试退回 prompt：${String(err?.message || err)}`)
        }
        if (!seeded) {
          try {
            await controller.prompt({
              requestId: nextAssistantRequestId(),
              sessionId,
              mode: 'queue',
              content: [{ type: 'text', text: assistantSetupText() }],
            }, liveSignal())
            seeded = true
          } catch (err) {
            log(`AI 会话开场消息发送失败：${String(err?.message || err)}`)
          }
        }
        rememberAssistantSession(sessionId)
        return { ok: true, sessionId, title: ASSISTANT_TITLE, renamed, seeded }
      }
      case 'assistant.prompt': {
        const controller = hostService('sessionController')
        if (!controller || typeof controller.prompt !== 'function') {
          throw new Error('这个宿主没把会话服务交给插件（sessionController 不在），发不了消息')
        }
        const text = String(body.text || '').trim()
        if (!text) throw new Error('说点什么再发')
        const sessionId = String(body.sessionId || state.assistant().sessionId || '').trim()
        if (!sessionId) throw new Error('还没有 AI 会话，请先新建会话')
        if (body.id || body.name) {
          state.saveAssistant({
            context: { id: String(body.id || ''), name: String(body.name || '') },
          })
        }
        await controller.prompt({
          requestId: nextAssistantRequestId(),
          sessionId,
          mode: 'queue',
          content: [{ type: 'text', text }],
        }, new AbortController().signal)
        return { ok: true, sessionId }
      }
      case 'ai.ask': {
        const s = subjectOf(body.id)
        if (!s) throw new Error(`没有对象 ${body.id}`)
        return askAi(ctx, {
          subject: s,
          report: reportOf(s),
          question: String(body.question || ''),
          history: Array.isArray(body.history) ? body.history : [],
        })
      }
      case 'items.filter': {
        // AI 辅助相关性筛选：拿全量样本，让模型判「这条到底是不是同类商品」。
        // 结果按 (对象, 标题) 缓存，第二次打开不再调模型。
        const s = subjectOf(body.id)
        if (!s) throw new Error(`没有对象 ${body.id}`)
        const keyword = String(s.name || '')
        const all = itemsOf(s)
        const force = body.refresh === true
        const cache = state.relevanceCache()
        const keyOf = (it) => `${s.id}::${String(it.title || '').slice(0, 60)}`

        const cached = all.map((it) => cache[keyOf(it)]).filter(Boolean)
        const hitAll = cached.length === all.length && all.length > 0

        if (hitAll && !force) {
          return {
            mode: 'cache',
            stats: {
              total: all.length,
              relevant: cached.filter((c) => c.relevant).length,
              dropped: cached.filter((c) => !c.relevant).length,
              byAi: cached.filter((c) => c.judgeMode === 'ai').length,
              byRule: cached.filter((c) => c.judgeMode === 'rule').length,
            },
            items: all.map((it, i) => ({
              itemId: it.itemId, title: it.title, price: it.price, want: it.want,
              seller: it.seller, region: it.region, rank: it.rank,
              relevant: cached[i].relevant, reason: cached[i].reason, judgeMode: cached[i].judgeMode,
            })),
          }
        }

        const result = await classifyWithCtx(ctx, keyword, all)
        // 只有 AI 判定才写缓存——规则结果在模型可用后应能升级
        const next = { ...cache }
        for (const it of result.items) {
          if (it.judgeMode === 'ai') next[keyOf(it)] = { relevant: it.relevant, reason: it.reason, judgeMode: 'ai' }
        }
        try {
          state.saveRelevanceCache(next)
        } catch {
          /* 缓存写失败不影响本次结果 */
        }

        return {
          mode: result.mode,
          stats: result.stats,
          items: result.items.map((it) => ({
            itemId: it.itemId, title: it.title, price: it.price, want: it.want,
            seller: it.seller, region: it.region, rank: it.rank,
            relevant: it.relevant, reason: it.reason, judgeMode: it.judgeMode,
          })),
        }
      }
      case 'research.start': {
        // AI 深度研究：立刻返回 jobId，实际流程后台跑，前端轮询 research.status
        const need = String(body.need || '').trim()
        if (!need) throw new Error('请先说要研究什么')
        const llm = (() => {
          try {
            return ctx.get('llm')
          } catch {
            return undefined
          }
        })()
        if (!llm || typeof llm.stream !== 'function') {
          throw new Error('没有可用的 AI 模型，深度研究只能用 AI 完成。请先在设置里选一个默认模型。')
        }
        let route = null
        try {
          route = await resolveRoute(ctx)
        } catch (err) {
          throw new Error(`拿不到 AI 模型路由：${String(err?.message || err)}`)
        }

        const job = researchStore.create(need)
        // 后台执行：不 await，进度写回 job
        ;(async () => {
          try {
            const result = await runResearch(
              need,
              {
                llm,
                route,
                collect: async (keyword) => {
                  await runCollect({
                    subjects: [{ id: `research:${keyword}`, type: 'keyword', name: keyword }],
                    config: {
                      collectScript: cfg.collectScript,
                      collectCommand: cfg.collectCommand,
                      dataDir: cfg.snapshotDir || cfg.dataDir,
                      perKeywordLimit: cfg.perKeywordLimit || 30,
                      maxSubjects: 1,
                    },
                  })
                  const snaps = snapsByKeyword(keyword)
                  return snaps
                },
              },
              (step, state, detail) => researchStore.setStep(job.id, step, state, detail),
            )
            const file = join(researchStore.dir, `${job.id}.md`)
            try {
              mkdirSync(researchStore.dir, { recursive: true })
              writeFileSync(file, result.markdown, 'utf8')
            } catch {
              /* 落盘失败不影响返回结果 */
            }
            researchStore.update(job.id, {
              status: 'done',
              running: false,
              finishedAt: new Date().toISOString(),
              reportFile: file,
              data: {
                understood: result.understood,
                keywords: result.keywords,
                comparisons: result.comparisons,
                aiText: result.aiText,
                items: result.items.slice(0, 100),
              },
            })
          } catch (err) {
            researchStore.update(job.id, {
              status: 'fail',
              running: false,
              finishedAt: new Date().toISOString(),
              error: String(err?.message || err),
            })
          }
        })()

        return { jobId: job.id }
      }
      case 'research.status': {
        const pub = researchStore.publicOf(String(body.jobId || ''))
        if (!pub) throw new Error('没有这个研究任务')
        // 完成时带数据
        if (pub.status === 'done') {
          const job = researchStore.get(pub.id)
          pub.data = job?.data || null
        }
        return pub
      }
      case 'research.list': {
        return { items: researchStore.list().map((j) => researchStore.publicOf(j.id)) }
      }
      case 'engine.health': {
        try {
          const r = await fetch(`${cfg.engineBaseUrl}/health`, { signal: AbortSignal.timeout(1500) })
          return { reachable: r.ok, baseUrl: cfg.engineBaseUrl }
        } catch (err) {
          return { reachable: false, baseUrl: cfg.engineBaseUrl, error: String(err?.message || err) }
        }
      }
      default:
        throw new Error(`未知 action：${action}`)
    }
  }

  /* ---------------- 工具 ---------------- */

  const tools = [
    tool({
      name: 'xianyu_hunter_overview',
      description: '闲鱼猎手：列出所有研究对象的机会榜（供给、价格分位、需求密度、机会分、数据质量）。只读。',
      parameters: { type: 'object', properties: {} },
      run: async () => overview(),
    }),
    tool({
      name: 'xianyu_hunter_report',
      description: '闲鱼猎手：单个对象的完整报告（趋势、环比、机会分拆解、数据质量）。只读。',
      parameters: {
        type: 'object',
        properties: { id: { type: 'string', description: '对象 id，可先用 overview 拿到' } },
        required: ['id'],
      },
      run: async ({ id }) => {
        const s = subjectOf(id)
        if (!s) throw new Error(`没有对象 ${id}`)
        return { subject: s, ...reportOf(s), items: itemsOf(s) }
      },
    }),
    tool({
      name: 'xianyu_hunter_plan',
      description: '闲鱼猎手：为对象生成商品方案（标题/定价/正文/素材清单/合规），字段对齐发货插件的 item_drafts。只读。',
      parameters: {
        type: 'object',
        properties: { id: { type: 'string' }, images: { type: 'array', items: { type: 'string' } } },
        required: ['id'],
      },
      run: async ({ id, images }) => {
        const s = subjectOf(id)
        if (!s) throw new Error(`没有对象 ${id}`)
        const plan = planOf(s, { images })
        // 图片必须是真实存在的绝对路径；占位符（含 < >）一律不算
        const checked = validateDraft(plan, (p) => Boolean(p) && !String(p).includes('<') && existsSync(String(p)))
        return { ...plan, validation: checked }
      },
    }),
    tool({
      name: 'xianyu_hunter_watch',
      description: '闲鱼猎手：增删监控规则。写操作（只写插件自己的配置，不动平台）。',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['add', 'delete', 'list', 'evaluate'] },
          watch: { type: 'object' },
          id: { type: 'string' },
        },
        required: ['action'],
      },
      run: async ({ action, watch, id }) => {
        if (action === 'list') return { rules: state.watches(), alerts: state.alerts() }
        if (action === 'evaluate') return evaluateAll()
        if (action === 'delete') {
          state.saveWatches(state.watches().filter((w) => w.id !== id))
          return { ok: true }
        }
        const w = { ...watch }
        if (!w.id) w.id = `w-${Date.now().toString(36)}`
        state.saveWatches([...state.watches(), w])
        return { watch: w }
      },
    }),
    tool({
      name: 'xianyu_hunter_collect',
      description:
        '闲鱼猎手：触发一轮采集（会真的打开浏览器搜索闲鱼，受 30 分钟冷却限制）。写操作。',
      parameters: { type: 'object', properties: { ids: { type: 'array', items: { type: 'string' } } } },
      run: async ({ ids }) => collectRun(ids),
    }),
  ]

  // 自动采集：按对象的 cadence（daily / 6h）到点就采；manual 不动。
  // 每 10 分钟看一眼「有没有到点的对象」，没有就什么也不做。
  ctx.effect(() => {
    const tick = () => {
      autoCollectTick().catch(() => {})
    }
    tick()
    autoTimer = setInterval(tick, 10 * 60 * 1000)
    if (typeof autoTimer.unref === 'function') autoTimer.unref()
    return () => {
      if (autoTimer) clearInterval(autoTimer)
      autoTimer = null
    }
  }, 'xianyu-hunter.auto-collect')

  ctx.effect(() => {
    const disposers = tools.map((d) => ctx.tools.register(d))
    log(`已注册 ${disposers.length} 个工具`)
    return () => {
      for (const d of disposers) {
        try {
          d?.()
        } catch {
          /* 卸载忽略 */
        }
      }
    }
  }, 'xianyu-hunter.tools')

  ctx.inject(['webServer'], (owner) => {
    owner.effect(
      () =>
        owner.webServer.register({
          kind: 'exact',
          path: '/api/xianyu-hunter/rpc',
          handler: async (req, res) => {
            const remote = req.socket?.remoteAddress
            if (!isLoopback(remote)) {
              res.writeHead(403, { 'content-type': 'application/json; charset=utf-8' })
              res.end(JSON.stringify({ ok: false, error: 'forbidden: 只接受本机回环访问' }))
              return
            }
            let payload
            try {
              const body = await readJsonBody(req)
              payload = { ok: true, data: await dispatchRpc(body) }
            } catch (err) {
              payload = { ok: false, error: String(err?.message || err) }
            }
            try {
              res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
              res.end(JSON.stringify(payload))
            } catch {
              /* 客户端已断开 */
            }
          },
        }),
      'xianyu-hunter.rpc',
    )
    log('已挂载 /api/xianyu-hunter/rpc')
  })

  // 扫码登录事件流（SSE）：面板用 EventSource 接收二维码和结果。
  // 只回本机回环；一条连接一个订阅者，断开自动清理。
  ctx.inject(['webServer'], (owner) => {
    owner.effect(
      () =>
        owner.webServer.register({
          kind: 'exact',
          path: '/api/xianyu-hunter/login-events',
          handler: async (req, res) => {
            const remote = req.socket?.remoteAddress
            if (!isLoopback(remote)) {
              res.writeHead(403, { 'content-type': 'text/plain' })
              res.end('forbidden')
              return
            }
            res.writeHead(200, {
              'content-type': 'text/event-stream; charset=utf-8',
              'cache-control': 'no-cache',
              connection: 'keep-alive',
            })
            // 已有缓存事件先补发（二维码可能早就出来了）
            if (lastLoginEvent) {
              res.write(`data: ${JSON.stringify(lastLoginEvent)}\n\n`)
            }
            const onEv = (ev) => {
              try { res.write(`data: ${JSON.stringify(ev)}\n\n`) } catch { /* 断开 */ }
            }
            loginListeners.add(onEv)
            const ping = setInterval(() => {
              try { res.write(': ping\n\n') } catch { /* 断开 */ }
            }, 15000)
            req.on('close', () => {
              clearInterval(ping)
              loginListeners.delete(onEv)
            })
          },
        }),
      'xianyu-hunter.login-sse',
    )
    log('已挂载 /api/xianyu-hunter/login-events')
  })
}
