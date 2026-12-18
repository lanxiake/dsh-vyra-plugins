/**
 * AI 辅助判定：调模型给商品分类，失败就退回 intent.js 的确定性规则。
 *
 * 为什么需要 AI：中文商品标题表达极不固定。手写规则试了四版都顾此失彼：
 *   - 关键词「闲鱼客服」扩展出「客服」后，微博会员标题里的「联系客服」话术让它判为相关
 *   - 要求整串「抖音下载」出现，导致「抖音视频批量下载」全被误杀
 *   - 只要抓到关键词就放行，微博会员标题里含「闲鱼」字样又绕过去
 * 这些是语义判断问题，规则写不完。
 *
 * 设计原则：
 *   1. AI 只做「分类」，不产出数字——避免编造
 *   2. AI 失败/超时/返回格式不对 → 自动退回确定性规则，绝不阻断采集
 *   3. 每条判定都带理由，人能复核
 *   4. 拆词与规则判定只在 intent.js，这里不再有第二套
 *
 * 两个入口：
 *   - judgeItems(llm, route, intent, items)：按课题完整意图三分类（direct / alternative / irrelevant）
 *   - classifyItems(llm, route, keyword, items)：旧的「相关 / 不相关」二分，供 items.filter 使用
 */

import { CLASSES, judgeByRule, ruleIntent } from './intent.js'

const BATCH_SIZE = 20 // 一次最多判多少条，控制 prompt 长度
const CLASSIFY_TIMEOUT_MS = 20_000

/** 模型通道是否可用 */
function canAsk(llm, route) {
  return Boolean(llm && typeof llm.stream === 'function' && route)
}

/** 发一批 prompt 拿回全文；超时或异常一律返回空串，由调用方退回规则 */
async function askBatch(llm, route, { system, user }, timeoutMs) {
  let timer = null
  try {
    const controller = new AbortController()
    const timeout = new Promise((resolve) => {
      timer = setTimeout(() => {
        try { controller.abort() } catch { /* 已结束 */ }
        resolve('')
      }, timeoutMs)
      if (typeof timer?.unref === 'function') timer.unref()
    })
    const stream = llm.stream({
      provider: route.provider,
      model: route.model,
      messages: [{ role: 'user', content: [{ type: 'text', text: user }] }],
      system,
      signal: controller.signal,
    })
    const collect = (async () => {
      let text = ''
      for await (const chunk of stream) {
        if (chunk && chunk.type === 'text-delta') text += String(chunk.text ?? '')
      }
      return text
    })()
    return await Promise.race([collect, timeout])
  } catch {
    return ''
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/** 从模型输出里抠出 results 数组（模型常包 ```json 或加前言）；抠不到返回 null */
function extractResults(raw) {
  const text = String(raw || '')
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  try {
    const parsed = JSON.parse(text.slice(start, end + 1).replace(/```json|```/g, '').trim())
    const results = Array.isArray(parsed?.results) ? parsed.results : []
    return results.length ? results : null
  } catch {
    return null
  }
}

/**
 * 分批问模型并逐条合并；整批失败或漏答的条目用 fallback 补。
 * @param {{build:(batch:Array)=>{system:string,user:string}, parse:(raw:string)=>Array|null,
 *          fallback:(item:object)=>object, timeoutMs:number}} opts
 * @returns {Promise<Array<object>>} 每条 = 原 item + 结论 + judgeMode
 */
async function judgeInBatches(llm, route, items, { build, parse, fallback, timeoutMs }) {
  const out = []
  const viaRule = (it) => out.push({ ...it, ...fallback(it), judgeMode: 'rule' })
  if (!canAsk(llm, route)) {
    items.forEach(viaRule)
    return out
  }
  for (let offset = 0; offset < items.length; offset += BATCH_SIZE) {
    const batch = items.slice(offset, offset + BATCH_SIZE)
    const results = parse(await askBatch(llm, route, build(batch), timeoutMs))
    if (!results) {
      batch.forEach(viaRule)
      continue
    }
    const byIndex = new Map(results.map((r) => [r.i, r]))
    batch.forEach((it, k) => {
      const r = byIndex.get(k + 1)
      if (!r) return viaRule(it)
      const { i, ...verdict } = r
      out.push({ ...it, ...verdict, reason: verdict.reason || 'AI 判定', judgeMode: 'ai' })
    })
  }
  return out
}

/* ---------------- 旧二分：相关 / 不相关 ---------------- */

/** 旧二分的规则兜底：只剔除高置信噪声（排除项 / 无关品类），宁可漏杀不可错杀 */
function fallbackJudge(keyword, item) {
  const j = judgeByRule(ruleIntent(keyword), item.title)
  return j.hard ? { relevant: false, reason: j.reason } : { relevant: true, reason: `规则放行（${j.reason}）` }
}

/** 构造二分 prompt：要求模型只输出 JSON，且必须给理由 */
export function buildClassifyMessages(keyword, items) {
  const lines = items.map((it, i) => `${i + 1}. ${String(it.title || '').slice(0, 80)}`)
  const system = [
    '你是一个电商商品相关性判别器。',
    '任务：判断每条商品是否与搜索关键词属于同一类商品。',
    '',
    '判定标准：',
    '- 「相关」= 卖的是关键词所指的东西本身，或实现同样目的的直接替代品',
    '- 「不相关」= 只是标题里碰巧出现了关键词的字，但卖的是别的东西',
    '- 例：搜「闲鱼客服」，卖「闲鱼客服自动回复工具」= 相关；',
    '  卖「微博VIP会员」即使描述里提到客服 = 不相关',
    '- 例：搜「抖音下载」，卖「抖音视频批量下载软件」= 相关（中间夹字不影响）',
    '- 拿不准就判相关，并在 reason 里写「存疑」',
    '',
    '只输出 JSON，不要任何解释文字。格式：',
    '{"results":[{"i":1,"relevant":true,"reason":"一句话理由"}]}',
  ].join('\n')
  const user = `关键词：「${keyword}」\n\n待判定的商品标题：\n${lines.join('\n')}`
  return { system, user }
}

/** 解析二分结果 */
export function parseClassifyPayload(raw) {
  const results = extractResults(raw)
  if (!results) return null
  return results
    .map((r) => ({ i: Number(r.i), relevant: r.relevant === true, reason: String(r.reason || '').slice(0, 60) }))
    .filter((r) => Number.isFinite(r.i) && r.i > 0)
}

/**
 * 旧二分入口：给一批 item 打相关性标签。
 * @returns {Promise<{mode:'ai'|'rule', items:Array, stats:object}>}
 */
export async function classifyItems(llm, route, keyword, items, { timeoutMs = CLASSIFY_TIMEOUT_MS } = {}) {
  const list = Array.isArray(items) ? items : []
  const judged = await judgeInBatches(llm, route, list, {
    build: (batch) => buildClassifyMessages(keyword, batch),
    parse: parseClassifyPayload,
    fallback: (it) => fallbackJudge(keyword, it),
    timeoutMs,
  })
  const stats = { total: list.length, relevant: 0, dropped: 0, byAi: 0, byRule: 0 }
  for (const j of judged) {
    if (j.relevant) stats.relevant += 1
    else stats.dropped += 1
    if (j.judgeMode === 'ai') stats.byAi += 1
    else stats.byRule += 1
  }
  return { mode: stats.byAi > 0 ? 'ai' : 'rule', items: judged, stats }
}

/* ---------------- 课题三分类 ---------------- */

/** 构造三分类 prompt：输入是课题完整意图，不是单个搜索词 */
export function buildJudgeMessages(intent, items) {
  const i = intent || {}
  const list = (v) => (Array.isArray(v) && v.length ? v.join('、') : '（无）')
  const lines = items.map((it, k) => `${k + 1}. ${String(it.title || '').slice(0, 80)}`)
  const system = [
    '你是闲鱼商品分类员。我给你一个商机课题的意图和一批商品标题，逐条判断属于哪一类：',
    '- direct：卖的就是课题要做的这门生意（核心服务与服务对象都对得上）',
    '- alternative：同一批买家可能买它来替代（教程、源码、工具、相邻服务），或拿不准的',
    '- irrelevant：只是碰巧出现了字，卖的是别的东西',
    '命中「排除」的一律 irrelevant。拿不准时判 alternative，并在 reason 里写「存疑」。',
    '',
    '只输出 JSON，不要解释。格式：',
    '{"results":[{"i":1,"class":"direct","reason":"一句话理由"}]}',
  ].join('\n')
  const syn = Array.isArray(i.coreSynonyms) && i.coreSynonyms.length ? `（同义：${i.coreSynonyms.join('、')}）` : ''
  const user = [
    `需求原文：${i.need || ''}`,
    `核心服务：${i.core || '（无）'}${syn}`,
    `服务对象：${list(i.objects)}`,
    `判定标准：${i.mustHave || '（无）'}`,
    `替代形态：${list(i.alternatives)}`,
    `排除：${list(i.exclude)}`,
    '',
    '待判定的商品标题：',
    ...lines,
  ].join('\n')
  return { system, user }
}

/** 解析三分类结果；未知分类的条目丢弃，全部无效返回 null */
export function parseJudgePayload(raw) {
  const results = extractResults(raw)
  if (!results) return null
  const out = results
    .map((r) => ({ i: Number(r.i), class: String(r.class || '').trim(), reason: String(r.reason || '').slice(0, 60) }))
    .filter((r) => Number.isFinite(r.i) && r.i > 0 && CLASSES.includes(r.class))
  return out.length ? out : null
}

/**
 * 课题三分类入口。
 * @returns {Promise<{mode:'ai'|'rule', items:Array, stats:{total,direct,alternative,irrelevant,byAi,byRule}}>}
 */
export async function judgeItems(llm, route, intent, items, { timeoutMs = CLASSIFY_TIMEOUT_MS } = {}) {
  const list = Array.isArray(items) ? items : []
  const judged = await judgeInBatches(llm, route, list, {
    build: (batch) => buildJudgeMessages(intent, batch),
    parse: parseJudgePayload,
    fallback: (it) => {
      const j = judgeByRule(intent, it.title)
      return { class: j.class, reason: j.reason }
    },
    timeoutMs,
  })
  const stats = { total: list.length, direct: 0, alternative: 0, irrelevant: 0, byAi: 0, byRule: 0 }
  for (const j of judged) {
    stats[j.class] += 1
    if (j.judgeMode === 'ai') stats.byAi += 1
    else stats.byRule += 1
  }
  return { mode: stats.byAi > 0 ? 'ai' : 'rule', items: judged, stats }
}
