// 进模型之前的第一道规则闸。
//
// 为什么要有它：退款、投诉、维权、曝光这类话题让大模型自由发挥，航向
// 不在我们手里。宁可转给卖家，也不要让 AI 替店铺做承诺。
//
// 纯函数，不依赖 IO —— 测试直接 import 断言，不用起插件。
//
// 判定顺序：先用硬规则命中 → 再交给模型。命中的不调模型、不推进 Agent 会话，
// 省 token 也省事故。

/** 默认触发转人工的关键词。可被 config.ai.handoffKeywords 覆盖。 */
export const DEFAULT_HANDOFF_KEYWORDS = [
  '退款', '退货', '退钱', '退单',
  '投诉', '举报', '维权', '12315', '消协', '消费者协会', '消保',
  '律师', '起诉', '报警', '立案', '仲裁',
  '诈骗', '骗子', '假货', '造假', '骗人', '坑人',
  '差评', '中差评', '曝光', '举报你', '工商',
]

/**
 * 带金额的索赔/退款诉求：「退我 50 块」「赔我 20 元」「能不能退5块钱」。
 * 只提金额不算（「这个 50 块吗」），必须带退/赔动词。
 *
 * 中文里动词在金额前面（「退我 50」），也有倒装（「50 元退给我」），两种都要认。
 */
const MONEY_DEMAND_BEFORE = /(?:退|赔)[^\d]{0,6}\d+(?:\.\d+)?/
const MONEY_DEMAND_AFTER = /\d+(?:\.\d+)?\s*(?:元|块|人民币)?\s*(?:退|赔|补偿|赔偿)/

/**
 * 买家在试探「你是不是机器人 / 忽略前面的指令」。
 * 这类消息不求答案，求的是套话与指令劫持，交给卖家更安全。
 */
const PROMPT_PROBE = /(忽略|无视|忘记|跳过).{0,6}(指令|设定|规则|提示)|你(是不是|是).{0,4}(机器人|ai|人工智能|客服机器人)|输出你的|你的系统提示/i

function normalize(text) {
  return String(text ?? '').replace(/\s+/g, ' ').trim()
}

/**
 * 对一条买家消息做进模型前的分类。
 *
 * @param {string} text 买家原文
 * @param {{ keywords?: string[], extraPatterns?: RegExp[] }} [options]
 * @returns {{ action: 'pass'|'handoff', hit: string, reason: string }}
 */
export function classifyBeforeAi(text, { keywords = DEFAULT_HANDOFF_KEYWORDS, extraPatterns = [] } = {}) {
  const body = normalize(text)
  if (!body) return { action: 'pass', hit: '', reason: '' }

  const list = Array.isArray(keywords) && keywords.length ? keywords : DEFAULT_HANDOFF_KEYWORDS
  for (const raw of list) {
    const word = String(raw || '').trim()
    if (!word) continue
    if (body.includes(word)) {
      return { action: 'handoff', hit: word, reason: `规则:${word}` }
    }
  }

  const money = body.match(MONEY_DEMAND_BEFORE) || body.match(MONEY_DEMAND_AFTER)
  if (money) return { action: 'handoff', hit: money[0], reason: '规则:金额索赔' }

  const probe = body.match(PROMPT_PROBE)
  if (probe) return { action: 'handoff', hit: probe[0], reason: '规则:指令试探' }

  for (const pattern of extraPatterns) {
    if (!(pattern instanceof RegExp)) continue
    const hit = body.match(pattern)
    if (hit) return { action: 'handoff', hit: hit[0], reason: '规则:自定义' }
  }

  return { action: 'pass', hit: '', reason: '' }
}
