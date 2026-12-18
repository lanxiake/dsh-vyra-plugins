/**
 * 详情抓取预算（纯函数）：决定这一轮把哪些商品交给 collect.py --details。
 *
 * 规则（设计文档 5.2）：
 *   首轮（课题样本里还没有任何详情）：直接竞品按想要数取 Top 20，不足用替代形态补。
 *   之后：只抓新出现的直接竞品（最多 20 条）+ 复查想要数 Top 5 里今天还没抓过的（拿浏览、想要的新值）。
 */

export const DETAIL_BUDGET = Object.freeze({ first: 20, fresh: 20, recheck: 5 })

/** 想要数降序（缺想要数的排最后） */
const byWant = (a, b) => (Number(b.want) || 0) - (Number(a.want) || 0)

/**
 * @param {Array<{itemId:string, class:string, want:number|null}>} items 已判定的课题样本
 * @param {(itemId:string) => ({fetchedAt:string}|null)} detailOf 查已有详情
 * @param {string} today 今天 YYYY-MM-DD（复查时跳过今天已抓过的）
 * @param {{first:number, fresh:number, recheck:number}} [budget]
 * @returns {{round:'first'|'incremental', itemIds:string[], fresh:string[], recheck:string[]}}
 */
export function pickDetailTargets(items, detailOf, today, budget = DETAIL_BUDGET) {
  const list = (Array.isArray(items) ? items : []).filter((it) => it && it.itemId)
  const direct = list.filter((it) => it.class === 'direct').sort(byWant)
  const alternative = list.filter((it) => it.class === 'alternative').sort(byWant)
  const has = (it) => Boolean(detailOf(it.itemId))

  // 首轮只看直接竞品 + 替代形态有没有详情；无关商品即使有旧详情也不影响首轮判断
  if (![...direct, ...alternative].some(has)) {
    const ids = [...direct, ...alternative].slice(0, budget.first).map((it) => it.itemId)
    return { round: 'first', itemIds: ids, fresh: ids, recheck: [] }
  }

  const fresh = direct.filter((it) => !has(it)).slice(0, budget.fresh).map((it) => it.itemId)
  const recheck = direct
    .slice(0, budget.recheck)
    .filter((it) => {
      const d = detailOf(it.itemId)
      return d && String(d.fetchedAt || '').slice(0, 10) !== today
    })
    .map((it) => it.itemId)
  return { round: 'incremental', itemIds: [...new Set([...fresh, ...recheck])], fresh, recheck }
}
