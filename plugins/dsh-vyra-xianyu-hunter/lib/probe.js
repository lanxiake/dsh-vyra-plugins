/**
 * AI 拆词的预检：拆出词后先看「这个词在闲鱼上到底有没有货」，
 * 没货的词不建对象——否则就是建了个每天采集都为空的死对象。
 *
 * 判断顺序（快 → 慢）：
 *   1. 已有该词的快照 → 直接用历史数据判断，不再搜索（省时间、不占冷却）
 *   2. 没有快照 → 真搜一次，看拿回来的商品数
 *   3. 搜索失败 → 标 uncertain，让用户自己决定要不要建
 */

/** 至少要有这么多条商品，才认为这个词「有货」 */
export const MIN_ITEMS = 5

/**
 * 从一条快照 payload 判断质量。
 * @returns {{ok:boolean, count:number, supply:number|null, note:string}}
 */
export function judgePayload(payload) {
  const items = Array.isArray(payload?.items) ? payload.items : []
  const supply = payload?.reported_match_count ?? payload?.supply ?? null
  if (!items.length) {
    return { ok: false, count: 0, supply, note: '没有搜到商品' }
  }
  if (items.length < MIN_ITEMS) {
    return { ok: false, count: items.length, supply, note: `商品太少（${items.length} 条）` }
  }
  return { ok: true, count: items.length, supply, note: `有 ${items.length} 条样本` }
}

/**
 * 预检一批词。
 * @param {string[]} words
 * @param {object} deps {
 *   snapshotOf(word): payload|null   已有快照（同步）
 *   search(word): Promise<payload>   真搜（异步）
 * }
 * @param {(word, state, detail) => void} onStep
 */
export async function probeKeywords(words, deps, onStep = () => {}) {
  const out = []
  for (let i = 0; i < words.length; i += 1) {
    const word = words[i]
    onStep(word, 'checking', `${i + 1}/${words.length}`)

    // 1) 历史数据优先
    const cached = deps.snapshotOf(word)
    if (cached) {
      const j = judgePayload(cached)
      out.push({ word, ...j, source: 'history' })
      onStep(word, j.ok ? 'ok' : 'empty', j.note)
      continue
    }

    // 2) 真搜一次
    try {
      const payload = await deps.search(word)
      const j = judgePayload(payload)
      out.push({ word, ...j, source: 'search' })
      onStep(word, j.ok ? 'ok' : 'empty', j.note)
    } catch (err) {
      // 3) 搜索失败：不替用户做决定，标成待定
      out.push({
        word,
        ok: true,
        count: 0,
        supply: null,
        note: `搜索失败，无法判断：${String(err?.message || err).slice(0, 60)}`,
        source: 'failed',
        uncertain: true,
      })
      onStep(word, 'failed', '搜索失败')
    }
  }
  return out
}
