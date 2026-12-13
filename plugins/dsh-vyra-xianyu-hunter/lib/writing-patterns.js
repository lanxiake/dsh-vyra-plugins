/**
 * 从真实高想要商品里总结「怎么写」，交给模型做。
 *
 * 为什么不用正则：我试过手写规则匹配「【无需验证码】」「一、二、」这类句式，
 * 结果在工具类商品上一条都匹配不到——它们用的是 `｜` 分隔、`[跪了]` 表情前缀、
 * 「1元试一个月」这种体验承诺，跟充值类是两套完全不同的写法。
 * 预设正则等于预设「我知道商品怎么写」，而实际品类千变万化，写不完。
 *
 * 所以这里只做两件事：
 *   1. 挑出值得看的样本（按想要数排序，限定必须是同关键词的）
 *   2. 把原始标题/价格/标签原样交给模型，让它自己总结并输出结构化规律
 *
 * 模型输出会被校验：结构不对就退回「只有原始样本」的降级形态，
 * 绝不用我编的内容冒充「从数据总结出来的」。
 */

/** 从标题里取想要数（采集端各字段形态不统一，这里统一兜住） */
// pickSamples 已移到 plan-ai.js（那边带「详情优先」逻辑），这里重新导出保持接口不变。
export { pickSamples } from './plan-ai.js'

export function wantOf(item) {
  if (item && typeof item.want === 'number' && Number.isFinite(item.want)) return item.want
  const m = String(item?.extra || '').match(/(\d+)\s*人想要/)
  return m ? Number(m[1]) : 0
}

function num(v) {
  const n = Number(String(v ?? '').replace(/[¥,\s]/g, ''))
  return Number.isFinite(n) ? n : null
}

/**
 * 把关键词拆成用于判相关的词元。
 *
 * 踩过三次坑：
 *   1. 用整串「闲鱼自动回复」判 → 漏掉「闲鱼自动发货」，那是同一批商品
 *   2. 用 2 字滑窗 → 得到「自动」「回复」「客服」这种过泛词，几乎什么都能中
 *   3. 去掉平台词后只剩 2 个字（关键词「闲鱼客服」→ 只剩「客服」）→
 *      微博充值商品里一句「不用联系客服」就能通过过滤
 *
 * 现在的规则：
 *   - 平台词（闲鱼/淘宝/…）不作判据，但也别直接删——它说明「在哪个平台卖」
 *   - 去掉平台词后如果只剩 2 字，判据要求「核心词 + 平台词同时出现」
 *     或者该 2 字词出现在标题前段（不是正文里顺嘴提的「联系客服」）
 *   - 剩下 ≥3 字的才单独作判据
 */
const PLATFORM_WORDS = ['闲鱼', '淘宝', '拼多多', '抖音', '快手', '小红书']

/** 返回 { strict: string[], loose: string[] } */
function keywordTokens(keyword) {
  const kw = String(keyword || '').trim()
  if (!kw) return { strict: [], loose: [] }
  const parts = kw.split(/[、，,/\s|]+/).filter((t) => t.length >= 2)
  const strict = new Set()   // 单凭它就能判同类
  const loose = new Set()    // 需要配合平台词或出现在标题前段

  for (const p of parts.length ? parts : [kw]) {
    let core = p
    for (const w of PLATFORM_WORDS) core = core.split(w).join('')
    if (core.length >= 3) {
      strict.add(core)
      for (let i = 0; i + 3 <= core.length; i += 1) strict.add(core.slice(i, i + 3))
    } else if (core.length === 2) {
      // 「客服」这种 2 字词太泛，只能当弱判据
      loose.add(core)
    }
    // 原词（含平台名）始终算强判据
    if (p.length >= 3) strict.add(p)
  }
  return { strict: [...strict], loose: [...loose] }
}



/**
 * 构造「总结写法规律」的提示词。
 * 强调：只能基于给的标题说话，不许补充常识；要指出共同点而不是逐条复述。
 */
export function buildPatternMessages(keyword, samples) {
  const system = [
    '你是闲鱼商品文案研究员。我给你一批真实在售商品的标题，按「想要数」从高到低排列。',
    '你的任务：从这些标题里总结出「卖得动的商品是怎么写的」，供我参考写同品类的标题和描述。',
    '',
    '规则：',
    '1. 只根据我给的标题说话。不要引入你自己对商品或行业的了解。',
    '2. 必须指出「几条里几条这么做」，用数字说话；只出现过 1 次的不要当成规律。',
    '3. 总结共同的写法（结构、卖点放哪、用什么符号分隔、什么词反复出现），不要逐条复述。',
    '4. 如果这批商品的写法互相矛盾，直接说「没有统一写法」，不要硬凑。',
    '5. 不要建议任何平台不允许的做法（盗版、破解、账号交易）。',
    '',
    '只输出 JSON，不要解释文字：',
    '{"规律":[{"点":"一句话说这条规律","依据":"几条里几条这样，可引用具体词","例子":"从标题里摘的原词"}],',
    ' "标题骨架":"用占位符描述这批标题的通用结构，如 [卖点]|[对象]｜[承诺]",',
    ' "高频词":["反复出现的词"],',
    ' "不建议":"这批商品里看起来有效但风险高的写法，没有就空数组"}',
  ].join('\n')

  const body = samples
    .map((s, i) => {
      const parts = [`${i + 1}. 想要 ${s.want}｜价格 ${s.price ?? '—'}`]
      if (s.badge) parts.push(`标签 ${s.badge}`)
      if (s.labels && s.labels.length) parts.push(`角标 ${s.labels.join('/')}`)
      parts.push(`标题：${s.title}`)
      return parts.join('\n   ')
    })
    .join('\n\n')

  const user = `关键词：「${keyword}」\n共 ${samples.length} 条样本：\n\n${body}`
  return { system, user }
}

/**
 * 校验并规整模型输出。结构不对返回 null，由调用方降级。
 */
export function parsePatterns(raw) {
  const text = String(raw || '')
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  let obj
  try {
    obj = JSON.parse(text.slice(start, end + 1).replace(/```json|```/g, '').trim())
  } catch {
    return null
  }
  const rules = Array.isArray(obj.规律 || obj.rules) ? obj.规律 || obj.rules : []
  const cleaned = rules
    .map((r) => ({
      point: String(r.点 || r.point || '').trim(),
      basis: String(r.依据 || r.basis || '').trim(),
      example: String(r.例子 || r.example || '').trim(),
    }))
    .filter((r) => r.point)
  if (!cleaned.length) return null
  const words = Array.isArray(obj.高频词 || obj.words) ? (obj.高频词 || obj.words) : []
  const avoid = Array.isArray(obj.不建议 || obj.avoid) ? obj.不建议 || obj.avoid : []
  return {
    rules: cleaned,
    skeleton: String(obj.标题骨架 || obj.skeleton || '').trim(),
    words: words.map((w) => String(w).trim()).filter(Boolean).slice(0, 20),
    avoid: avoid.map((w) => String(w).trim()).filter(Boolean),
  }
}
