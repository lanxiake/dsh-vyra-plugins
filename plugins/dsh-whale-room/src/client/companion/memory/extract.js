/**
 * 从对话里抽取记忆。
 *
 * ## 无模型模式（默认）
 *
 * 不调用任何 LLM，只用关键词和句式判断：
 *   · 命中高重要度的词（deadline / 考试 / 上线）→ importance 7~9
 *   · 命中计划类的词（明天 / 下周 / 计划）→ kind = 'schedule'
 *   · 其余 → importance 3
 *
 * 调研结论支持这条路：RisuAI 用 token 预算、SillyTavern 用关键词触发、
 * airi 干脆让模型自己决定「大多数轮次不保存」。
 * **纯规则版先跑一周真实数据，看命中率够不够，再决定要不要加模型。**
 *
 * ## 有模型时
 *
 * 用 Memobase 的中文摘要 prompt（`zh_summary_entry_chats.py`），
 * 那是调研里见过最成熟的中文记忆摘要 prompt。它的核心是三标签：
 *
 *   - 用户在赶 deadline。[提及于 11/29，计划在 11/30] // schedule
 *   - 用户偏好深夜工作。                                // info
 *   - 用户提交了 PR。                                   // event
 *
 * 这三个标签直接对应我们的 `kind` 字段。
 */

/** 高重要度：这些词出现说明这事值得记住。 */
const HIGH = /deadline|截止|考试|面试|上线|发布|汇报|答辩|截止日期|due|提交|交付/i

/** 中重要度：有些分量但不紧急。 */
const MID = /计划|准备|想要|决定|开始|下周|明天|后天|下周|这个月|月底/i

/** 计划类：带时间承诺，要能跟进。 */
const SCHEDULE = /明天|后天|下周|下个月|周末|今晚|稍后|回头|到时候|\d+\s*[点时]|\d+\s*月\s*\d+\s*[日号]/i

/** 疑问 / 待办：用户表达了一个需求。 */
const REQUEST = /帮我|能不能|可以帮|需要你|麻烦你|请帮/i

/** 寒暄、语气词、应答。这些不该进记忆库。 */
const FILLER = /^(嗯+|哦+|啊+|额+|好的?|行|可以|收到|谢谢|感谢|哈哈+|嘿嘿+|ok|okay|yes|no|thx|thanks)[。！？.!?~～\s]*$/i

/**
 * 判断一句话有没有记忆价值。
 *
 * 大部分对话**不该记**——「嗯」「好的」「哈哈」这些存下来只会让记忆变噪声。
 * Memobase 的 README 里那句 `We don't memoize users in hot path.` 说的就是这件事。
 *
 * **不能用长度阈值判断**：中文四个字就能表达完整意思
 * （「明天上线」），而英文要用二十个字符。用正则匹配「纯寒暄」更准。
 */
export function isWorthRemembering(text) {
  if (!text || typeof text !== 'string') return false
  const t = text.trim()
  // 空
  if (!t) return false
  // 纯标点 / 表情
  if (!/[一-龥a-zA-Z0-9]/.test(t)) return false
  // 纯寒暄
  if (FILLER.test(t)) return false
  return true
}

/**
 * 给一句话打标。
 *
 * @returns { text, kind, importance } 或 null（不值得记）
 */
export function extract(text, now = Date.now()) {
  if (!isWorthRemembering(text)) return null

  const t = String(text).trim()
  // 单条记忆不该太长——太长的截断并加省略号，
  // 保持「一句话」的粒度，检索和展示都更方便
  const body = t.length > 120 ? t.slice(0, 117) + '…' : t

  let kind = 'event'
  let importance = 3

  if (SCHEDULE.test(t)) {
    kind = 'schedule'
    importance = 7
  }
  if (MID.test(t)) importance = Math.max(importance, 5)
  if (HIGH.test(t)) importance = Math.max(importance, 8)
  if (REQUEST.test(t)) importance = Math.max(importance, 6)

  return { text: body, kind, importance }
}

/**
 * 批量抽取。过滤掉不值得记的。
 */
export function extractAll(texts) {
  const out = []
  for (const t of texts ?? []) {
    const e = extract(t)
    if (e) out.push(e)
  }
  return out
}

/**
 * 从一段对话里找出「可能已解决」的 schedule。
 *
 * 这是「她问『那个 deadline 跑完了吗』，用户说『搞定了』，
 * 她就该标记掉」的实现——**完全靠关键词，不需要语义理解**。
 */
const RESOLVED = /搞定了|做完了|完成了|弄好了|已经好|结束了|交付了|提交了|上线了|通过了|done/i

export function looksResolved(text) {
  if (!text) return false
  return RESOLVED.test(String(text))
}

/**
 * 简单的关键词提取，用于检索时的 overlap 打分。
 *
 * 不做分词（中文分词要额外依赖），用「连续汉字 2~4 字」的切法：
 *   「我在赶 deadline」→ ['我在赶', '在赶', '赶'] + ['deadline']
 *
 * 粗糙但够用——`recall.js` 里它只占 2/5 的权重，其余靠重要性和时间。
 */
export function keywordsOf(text) {
  if (!text) return []
  const t = String(text)
  const out = new Set()

  // 英文单词
  for (const m of t.matchAll(/[a-zA-Z]{3,}/g)) out.add(m[0].toLowerCase())

  // 中文：连续汉字串滑动切 2~3 字
  for (const m of t.matchAll(/[一-龥]{2,}/g)) {
    const s = m[0]
    for (let n = 2; n <= 3; n++) {
      for (let i = 0; i + n <= s.length; i++) out.add(s.slice(i, i + n))
    }
  }

  return [...out]
}