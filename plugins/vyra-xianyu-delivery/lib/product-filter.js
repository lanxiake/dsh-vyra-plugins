// 商品页筛选口径的唯一真源。
//
// 平台 item list 只返回中文 status（「在售」/「已下架」），没有 status_code；
// 商品详情接口才有 status_code。之前服务端计数用中文状态兜底，前端筛选却
// 只认 statusCode === '0' / '1'，于是出现「在售 8」点进去却是空列表。
//
// 这里把判定集中成一份：服务端给每行挂上 filters，并用同一份函数算 chips
// 计数；前端只按 filters[当前筛选] 过滤，避免两边各自维护一套状态规则。
//
// 规则：
// - 中文 status 优先（平台列表的真实字段），缺失或无法识别时才用 status_code 兜底。
// - 孤儿（本地有、平台没）只算「已下架」，不算「在售」「有风险」。
// - 「有风险」只统计平台商品里健康度不是 g 的，草稿和孤儿不算。
// - 草稿按发布状态进「草稿 / 发布失败」。

const DRAFT_ACTIVE = new Set(['draft', 'publishing', 'unknown'])
const FILTER_KEYS = ['online', 'risk', 'offline', 'draft', 'failed']

/** 平台状态归一成 'online' / 'offline' / ''。中文状态优先，status_code 兜底。 */
export function platformStatus(row = {}) {
  const text = String(row.statusText || '').trim()
  if (text === '在售') return 'online'
  if (text === '已下架') return 'offline'
  const code = String(row.statusCode ?? '').trim()
  if (code === '0') return 'online'
  if (code === '1') return 'offline'
  return ''
}

/** 一行商品命中哪些筛选条件（「全部」不在这里，所有行都命中）。 */
export function productFilters(row = {}) {
  const isItem = row.kind === 'item'
  const isDraft = row.kind === 'draft'
  const status = platformStatus(row)
  return {
    online: isItem && !row.orphan && status === 'online',
    risk: isItem && !row.orphan && Boolean(row.health && row.health.level !== 'g'),
    offline: isItem && (Boolean(row.orphan) || status === 'offline'),
    draft: isDraft && DRAFT_ACTIVE.has(row.status),
    failed: isDraft && row.status === 'failed',
  }
}

/** 筛选 chips 的计数；与前端使用同一份 filters，保证「数量 = 能点出来的行数」。 */
export function productCounts(rows = []) {
  const counts = { all: rows.length, online: 0, risk: 0, offline: 0, draft: 0, failed: 0 }
  for (const row of rows) {
    const flags = productFilters(row)
    for (const key of FILTER_KEYS) {
      if (flags[key]) counts[key] += 1
    }
  }
  return counts
}
