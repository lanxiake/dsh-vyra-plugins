// 商品经营类型：实物走人工聊天与线下/闲鱼 App 发货；虚拟商品才允许
// 网盘、卡券、自动发货与 AI 回复。未配置的商品一律按实物处理，避免
// 默认把实物订单卷进虚拟履约链路。

export const GOODS_TYPES = ['physical', 'virtual']

export function normalizeGoodsType(value) {
  return String(value || '').trim() === 'virtual' ? 'virtual' : 'physical'
}

export function isVirtualItem(item) {
  return normalizeGoodsType(item?.goods_type) === 'virtual'
}

export function goodsTypeLabel(value) {
  return normalizeGoodsType(value) === 'virtual' ? '虚拟商品' : '实物商品'
}

/**
 * AI 自动回复硬闸（纯函数）。
 *
 * 只有同时满足：虚拟商品 + 全局开关打开 + 运行环境可用 + 单商品 AI 打开
 * + 显式绑定启用的客服，才允许自动回复。实物商品永远返回 physical。
 */
export function aiEligibility({ item, autoReply = false, runtimeReady = true, service = null } = {}) {
  if (!item) return { ok: false, reason: 'no-item' }
  if (!isVirtualItem(item)) return { ok: false, reason: 'physical' }
  if (!autoReply) return { ok: false, reason: 'ai-off' }
  if (!runtimeReady) return { ok: false, reason: 'runtime-unavailable' }
  if (Number(item.ai_enabled) !== 1) return { ok: false, reason: 'item-ai-off' }
  if (!Number(item.service_id || 0)) return { ok: false, reason: 'no-service' }
  if (!service || Number(service.enabled ?? 1) === 0) return { ok: false, reason: 'service-disabled' }
  return { ok: true }
}
