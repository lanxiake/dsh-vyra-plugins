/**
 * AI 辅助相关性筛选。
 *
 * 为什么需要 AI：中文商品标题表达极不固定。手写规则试了四版都顾此失彼：
 *   - 关键词「闲鱼客服」扩展出「客服」后，微博会员标题里的「联系客服」话术让它判为相关
 *   - 要求整串「抖音下载」出现，导致「抖音视频批量下载」全被误杀
 *   - 只要抓到关键词就放行，微博会员标题里含「闲鱼」字样又绕过去
 * 这些是语义判断问题，规则写不完。
 *
 * 设计原则（很重要）：
 *   1. AI 只做「分类」，不产出数字——避免编造
 *   2. AI 失败/超时/返回格式不对 → 自动退回确定性规则，绝不阻断采集
 *   3. 每条判定都带理由，人能复核
 *   4. 结果缓存，同一批标题不重复调用
 */

const BATCH_SIZE = 20 // 一次最多判多少条，控制 prompt 长度
const CLASSIFY_TIMEOUT_MS = 20_000

/** 无 AI 时的确定性兜底（保守：只剔除高置信噪声） */
const HARD_NOISE = [
  ['微博', ['微博', 'weibo']],
  ['影音会员', ['vip会员', '会员月卡', '会员年卡', '会员直充', '直充会员', '音乐会员', '视频会员']],
  ['话费流量', ['话费', '流量卡', '流量包', '手机充值']],
  ['快递外卖', ['菜鸟裹裹', '丰巢', '寄件券', '外卖券']],
  ['游戏点卡', ['q币', '点卡', '游戏充值']],
]

function norm(text) {
  return String(text || '').replace(/\s+/g, '').toLowerCase()
}

/** 确定性兜底：只按「标题前段出现无关品类」判定，宁可漏杀不可错杀 */
function fallbackJudge(keyword, item) {
  const title = norm(item.title)
  const kw = norm(keyword)
  const head = title.slice(0, 24)
  for (const [label, words] of HARD_NOISE) {
    for (const w of words) {
      if (kw.includes(w)) continue // 关键词本身就要求这个品类时不算噪声
      if (head.includes(w)) return { relevant: false, reason: `无关品类：${label}` }
    }
  }
  const tokens = splitKeyword(keyword)
  const missing = tokens.filter((t) => !title.includes(norm(t)))
  if (missing.length) return { relevant: true, reason: `规则放行（未命中：${missing[0]}）` }
  return { relevant: true, reason: '规则命中关键词' }
}

/** 关键词拆词元：与 relevance.py 保持同一套切分 */
const SPLIT_HINTS = {
  小红书: ['小红书', '下载'],
  抖音: ['抖音', '下载'],
  快手: ['快手', '下载'],
  AI短视频: ['ai', '短视频'],
  闲鱼客服: ['闲鱼', '客服'],
}

function splitKeyword(keyword) {
  const kw = norm(keyword)
  for (const [key, parts] of Object.entries(SPLIT_HINTS)) {
    if (kw === norm(key)) return parts
  }
  const parts = kw.split(/[、，,/|\s]+/).filter((p) => p.length >= 2)
  if (parts.length > 1) return parts
  return kw.length >= 4 ? [kw.slice(0, 2), kw.slice(2)] : [kw].filter(Boolean)
}

/** 构造分类 prompt：要求模型只输出 JSON，且必须给理由 */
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

/** 从模型输出里抠出 JSON（模型常会包 ```json 或加前言） */
export function parseClassifyPayload(raw) {
  const text = String(raw || '')
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  let body = text.slice(start, end + 1)
  body = body.replace(/```json|```/g, '').trim()
  try {
    const parsed = JSON.parse(body)
    const results = Array.isArray(parsed?.results) ? parsed.results : []
    if (!results.length) return null
    return results
      .map((r) => ({
        i: Number(r.i),
        relevant: r.relevant === true,
        reason: String(r.reason || '').slice(0, 60),
      }))
      .filter((r) => Number.isFinite(r.i) && r.i > 0)
  } catch {
    return null
  }
}

/**
 * 主入口：给一批 item 打相关性标签。
 * @returns {Promise<{mode:'ai'|'rule', items:Array, stats:object}>}
 *   mode=ai 表示模型成功判完；mode=rule 表示退回确定性规则
 */
export async function classifyItems(llm, route, keyword, items, { timeoutMs = CLASSIFY_TIMEOUT_MS } = {}) {
  const list = Array.isArray(items) ? items : []
  const stats = { total: list.length, relevant: 0, dropped: 0, byAi: 0, byRule: 0 }

  // 没有可用的模型通道 → 直接用规则，不报错
  if (!llm || typeof llm.stream !== 'function' || !route) {
    const judged = list.map((it) => ({ ...it, ...fallbackJudge(keyword, it), judgeMode: 'rule' }))
    for (const j of judged) {
      stats.byRule += 1
      if (j.relevant) stats.relevant += 1
      else stats.dropped += 1
    }
    return { mode: 'rule', items: judged, stats }
  }

  const judged = []
  for (let offset = 0; offset < list.length; offset += BATCH_SIZE) {
    const batch = list.slice(offset, offset + BATCH_SIZE)
    let results = null

    try {
      const { system, user } = buildClassifyMessages(keyword, batch)
      const controller = new AbortController()
      let timer = null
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

      const raw = await Promise.race([collect, timeout])
      if (timer) clearTimeout(timer)
      results = parseClassifyPayload(raw)
    } catch {
      results = null // 任何异常都退回规则
    }

    if (!results) {
      // 模型失败 → 整批退回规则，绝不丢数据
      for (const it of batch) {
        const j = { ...it, ...fallbackJudge(keyword, it), judgeMode: 'rule' }
        judged.push(j)
        stats.byRule += 1
        if (j.relevant) stats.relevant += 1
        else stats.dropped += 1
      }
      continue
    }

    const byIndex = new Map(results.map((r) => [r.i, r]))
    for (let k = 0; k < batch.length; k += 1) {
      const it = batch[k]
      const r = byIndex.get(k + 1)
      if (!r) {
        // 模型漏答某条 → 用规则补，不丢数据
        judged.push({ ...it, ...fallbackJudge(keyword, it), judgeMode: 'rule' })
        stats.byRule += 1
        if (judged[judged.length - 1].relevant) stats.relevant += 1
        else stats.dropped += 1
        continue
      }
      judged.push({ ...it, relevant: r.relevant, reason: r.reason || 'AI 判定', judgeMode: 'ai' })
      stats.byAi += 1
      if (r.relevant) stats.relevant += 1
      else stats.dropped += 1
    }
  }

  const mode = stats.byAi > 0 ? 'ai' : 'rule'
  return { mode, items: judged, stats }
}
