// 动手之前先看范围。
//
// 现场的问题不是「发错」，而是「配漏了没人知道」：商品没卡券、没绑客服、
// 没写底价，只能等到买家下单、订单卡在待人工里才被发现。这里把必须满足的
// 条件列一遍，面板「开始使用」直接显示缺什么。
//
// 纯函数：只读 store，不写任何东西。

/**
 * @param {object} args
 * @param {{ getItem?: Function, matchCard?: Function, listCardSourcesForItem?: Function, listServices?: Function, getService?: Function }} args.store
 * @param {string} args.itemId
 * @param {string} args.accountId
 * @returns {{
 *   ok: boolean,
 *   missing: string[],
 *   checks: { cards: boolean, service: boolean, netdisk: boolean, floorPrice: boolean },
 * }}
 */
export function precheckItem({ store, itemId, accountId } = {}) {
  const id = String(itemId || '')
  const account = String(accountId || '')
  const checks = { cards: false, service: false, netdisk: false, floorPrice: false }
  const missing = []

  let item = null
  try {
    item = store?.getItem?.(id, account) ?? null
  } catch {
    item = null
  }

  // 卡券：能匹配出**一张**可用卡券才算配好（0 张或多张都是配置错误，
  // 这一点和发货时的判定保持一致）。
  try {
    const hit = store?.matchCard?.(id, '', '', account)
    checks.cards = Boolean(hit && !hit.error && hit.id)
  } catch {
    checks.cards = false
  }

  // 客服：商品要么绑了客服，要么存在启用中的全局客服（不绑也能落到默认）。
  try {
    const bound = Number(item?.service_id || 0)
    if (bound) {
      const service = store?.getService?.(bound)
      checks.service = Boolean(service) && Number(service.enabled ?? 1) !== 0
    } else {
      const list = store?.listServices?.() || []
      checks.service = list.some((s) => Number(s.enabled ?? 1) !== 0)
    }
  } catch {
    checks.service = false
  }

  // 网盘来源：没有也算「可发」——纯卡券商品本来就不需要网盘。
  try {
    const sources = store?.listCardSourcesForItem?.(id, account, '') || []
    checks.netdisk = sources.length > 0
  } catch {
    checks.netdisk = false
  }

  try {
    checks.floorPrice = Number(item?.min_price || 0) > 0
  } catch {
    checks.floorPrice = false
  }

  if (!checks.cards) missing.push('cards')
  if (!checks.service) missing.push('service')
  if (!checks.floorPrice) missing.push('floorPrice')
  // netdisk 只是提示，不算缺：纯卡券商品不需要它。

  return {
    ok: missing.length === 0,
    missing,
    checks,
  }
}

/** 缺项的人话说明，面板与工具返回共用。 */
export const PRECHECK_LABELS = {
  cards: '没有可用卡券',
  service: '没有绑定客服',
  netdisk: '没有配置网盘来源',
  floorPrice: '没有设置议价底线',
}

/**
 * 店铺级检查：不针对某一个商品，而是「这家店能不能开张」。
 * 面板「开始使用」用它，避免卖家只配了一个商品就以为万事俱备。
 *
 * @param {{ store: object, accountId?: string, serviceSkill?: string }} args
 */

/**
 * 店铺级检查：不针对某一个商品，而是「这家店能不能开张」。
 * 面板「开始使用」用它，避免卖家只配了一个商品就以为万事俱备。
 *
 * @param {{ store: object, accountId?: string, serviceSkill?: string }} args
 */
export function precheckShop({ store, accountId = '', serviceSkill = 'xianyu-customer-service' } = {}) {
  const account = String(accountId || '')
  let items = []
  let services = []
  try { items = store?.listItems?.(account) || [] } catch { items = [] }
  try { services = store?.listServices?.() || [] } catch { services = [] }

  const floorCount = items.filter((it) => Number(it.min_price || 0) > 0).length
  const enabled = services.filter((s) => Number(s.enabled ?? 1) !== 0)
  const skillReady = enabled.some((s) => String(s.skills || '').includes(serviceSkill))
  return {
    itemCount: items.length,
    floorCount,
    serviceCount: enabled.length,
    skillReady,
  }
}
