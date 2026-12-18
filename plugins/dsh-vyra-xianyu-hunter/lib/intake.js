/**
 * 立题：一句需求 → 结构化意图 + 最多 5 个搜索词。
 *
 * 模型负责「懂行」（同义说法、相邻词、排除项），规则负责兜底：
 * 模型漏掉的服务对象 / 搜索词用 intent.js 的规则结果补齐，模型完全失败时整体退回规则。
 */

import { MAX_KEYWORDS, normalizeIntent, normalizeKeywordPlan, ruleIntent, ruleKeywords } from './intent.js'

/** 构造立题提示词：重点教共享后缀展开与核心服务不可拆 */
export function buildIntakeMessages(need) {
  const system = [
    '你是闲鱼商机研究员。用户给一句需求，你把它整理成结构化意图，并给出在闲鱼上搜索用的词。',
    '',
    '拆分规则（最重要）：',
    '1. 「A、B、C + 服务」这种并列写法，服务是共享的：「微信小程序、APP、网站代发布」= 对微信小程序、APP、网站三个对象做「代发布」，不是三件互不相干的东西。',
    '2. 核心服务不能被拆散：「代发布」不能变成「代」和「发布」。',
    '3. 搜索词要像买家在闲鱼会搜的说法，2–10 个字；不要把整句需求当搜索词。',
    `4. 搜索词最多 ${MAX_KEYWORDS} 个：role=core 直接对应需求；role=adjacent 是同一批买家会搜的相邻说法（同义、上下游）。`,
    '5. coreSynonyms 写闲鱼卖家真实在用的同义说法（例如 代发布 ≈ 代上架 ≈ 代上线）。',
    '6. exclude 写容易混进搜索结果、但不是这门生意的东西（例如源码出售、会员充值）。',
    '',
    '只输出 JSON，不要解释。格式：',
    '{"core":"代发布","coreSynonyms":["代上架"],"objects":["微信小程序","APP","网站"],"form":"service",',
    '"mustHave":"一句话：标题满足什么才算同一门生意","alternatives":["上架教程"],"exclude":["小程序源码"],"buyer":"目标买家",',
    '"keywords":[{"word":"小程序代上架","role":"core","reason":"一句话理由"}]}',
    'form 只能是 resource（资料资源）/ tool（工具软件）/ service（人工服务）/ other。',
  ].join('\n')
  return { system, user: `需求：「${String(need || '').trim()}」` }
}

/**
 * 解析模型输出。抠不出 JSON 返回 null（调用方退回 ruleIntake）。
 * @returns {{intent: object, keywords: Array}|null}
 */
export function parseIntake(raw, need) {
  const text = String(raw || '')
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  let parsed = null
  try {
    parsed = JSON.parse(text.slice(start, end + 1))
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== 'object') return null
  const rule = ruleIntent(need)
  const intent = normalizeIntent({
    ...parsed,
    core: String(parsed.core ?? parsed.核心服务 ?? '').trim() || rule.core,
    objects: Array.isArray(parsed.objects) && parsed.objects.length ? parsed.objects : rule.objects,
    source: 'ai',
  }, need, 'ai')
  const keywords = normalizeKeywordPlan(parsed.keywords ?? parsed.搜索词)
  return { intent, keywords: keywords.length ? keywords : ruleKeywords(intent) }
}

/** 模型不可用时的立题结果 */
export function ruleIntake(need) {
  const intent = ruleIntent(need)
  return { intent, keywords: ruleKeywords(intent) }
}
