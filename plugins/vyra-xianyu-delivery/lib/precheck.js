// 商品准备度检查。
//
// 实物商品只需要「商品资料」；卡券、网盘、AI 都是虚拟商品的能力。
// 旧版把卡券当所有商品的必需项，导致实物商品永远显示「缺卡券/有风险」；
// 这里按商品类型重做，实物不再被虚拟履约配置绑架。
//
// 纯函数：只读 store，不写任何东西。
import { isVirtualItem, normalizeGoodsType } from './goods-type.js'

/**
 * @param {object} args
 * @param {{ getItem?: Function, matchCard?: Function, listCardSourcesForItem?: Function, listServices?: Function, getService?: Function }} args.store
 * @param {string} args.itemId
 * @param {string} args.accountId
 * @returns {{
 *   ok: boolean,
 *   missing: string[],
 *   level: 'g'|'y'|'r',
 *   goodsType: 'physical'|'virtual',
 *   checks: { knowledge: boolean, cards: boolean, delivery: boolean, service: boolean, ai: boolean, netdisk: boolean, floorPrice: boolean },
 * }}
 */
export function precheckItem({ store, itemId, accountId } = {}) {
  const id = String(itemId || '')
  const account = String(accountId || '')
  const checks = {
    knowledge: false, cards: false, delivery: false,
    service: false, ai: false, netdisk: false, floorPrice: false,
  }
  const missing = []

  let item = null
  try {
    item = store?.getItem?.(id, account) ?? null
  } catch {
    item = null
  }

  const goodsType = normalizeGoodsType(item?.goods_type)
  checks.knowledge = Boolean(String(item?.knowledge || '').trim())

  // 卡券与网盘只有在虚拟商品上才是发货配置。
  try {
    if (isVirtualItem(item)) {
      const hit = store?.matchCard?.(id, '', '', account)
      checks.cards = Boolean(hit && !hit.error && hit.id)
      const sources = store?.listCardSourcesForItem?.(id, account, '') || []
      checks.netdisk = sources.length > 0
      // generate 型卡券没有网盘来源时实际发货会 path_required；不能算配好。
      checks.delivery = Boolean(checks.cards && (hit.mode !== 'generate' || checks.netdisk))
    } else {
      checks.cards = false
      checks.netdisk = false
      checks.delivery = true
    }
  } catch {
    checks.cards = false
    checks.delivery = false
  }

  // 客服只对虚拟商品有意义；必须显式绑定启用的客服，不再全局兜底。
  try {
    const bound = Number(item?.service_id || 0)
    const service = bound ? store?.getService?.(bound) : null
    checks.service = Boolean(service) && Number(service.enabled ?? 1) !== 0
    checks.ai = checks.service && Number(item?.ai_enabled || 0) === 1
  } catch {
    checks.service = false
    checks.ai = false
  }

  try {
    checks.floorPrice = Number(item?.min_price || 0) > 0
  } catch {
    checks.floorPrice = false
  }

  // 商品资料对实物和虚拟都重要：实物用于人工回复时查用，虚拟还用于 AI。
  if (!checks.knowledge) missing.push('knowledge')
  if (isVirtualItem(item) && !checks.delivery) missing.push('delivery')
  // 议价底线、AI 客服都是可选项，不作为缺项。
  const level = missing.includes('delivery') ? 'r' : (missing.length ? 'y' : 'g')

  return {
    ok: missing.length === 0,
    missing,
    checks,
    level,
    goodsType,
  }
}

/** 缺项的人话说明，面板与工具返回共用。 */
export const PRECHECK_LABELS = {
  knowledge: '商品资料未填写',
  delivery: '没有可用的虚拟发货内容',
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
