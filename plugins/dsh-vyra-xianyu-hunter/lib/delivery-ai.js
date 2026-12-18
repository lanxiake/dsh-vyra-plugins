// 交付方式 / 卖点的 AI 归类（第 3 期，第 2 期是规则归类）。
//
// 每个卖家给模型看「标题 + 详情正文」的拼接，让它从固定选项里挑一个交付方式、摘最多 3 条卖点原句。
// 结果按 课题 → 卖家 缓存；分析时有 AI 结果用 AI 的（界面标「AI 归类」），没有回落规则。

export const DELIVERY_LABELS = Object.freeze(['远程代操作', '提供账号资质', '教程指导', '发文件 / 网盘', '自动发货', '其他'])
/** 一次最多送多少个卖家，控制提示词长度 */
export const MAX_SELLERS = 20
const TEXT_LIMIT = 400

/**
 * 每个卖家的归类素材：最多 3 条商品，标题 + 正文前 TEXT_LIMIT 字。
 * @param {Array<{name:string, itemIds:string[]}>} sellers analysis.sellers
 * @param {Array<{itemId:string, title?:string, detail?:{description?:string}|null}>} items analysis.items
 * @returns {Array<{name:string, text:string}>}
 */
export function sellerTexts(sellers, items) {
  const byId = new Map((items || []).map((it) => [it.itemId, it]))
  return (sellers || []).slice(0, MAX_SELLERS).map((s) => ({
    name: s.name,
    text: (s.itemIds || [])
      .slice(0, 3)
      .map((id) => byId.get(id))
      .filter(Boolean)
      .map((it) => `${it.title || ''}\n${((it.detail && it.detail.description) || '').slice(0, TEXT_LIMIT)}`)
      .join('\n---\n'),
  })).filter((s) => s.text.trim())
}

/** 归类提示词 */
export function buildDeliveryMessages(list) {
  const system = [
    '你在帮闲鱼卖家分析竞品。下面每个卖家给了几条商品的标题和正文。',
    `为每个卖家判断交付方式，只能从这几个里选一个：${DELIVERY_LABELS.join(' / ')}。`,
    '再摘最多 3 条卖点原句（必须是正文或标题里原样出现的短句，8–20 字，不许改写）。',
    '只输出 JSON：{"卖家":[{"名":"...","交付方式":"...","卖点":["..."]}]}',
  ].join('\n')
  const user = list.map((s, i) => `### ${i + 1}. ${s.name}\n${s.text}`).join('\n\n')
  return { system, user }
}

/**
 * 解析模型输出：交付方式不在选项里的改成「其他」，卖点必须在原文里出现过（防编造）。
 * @param {string} raw
 * @param {Array<{name:string, text:string}>} list 送去归类的素材
 * @returns {Record<string, {delivery:string, pitch:string[]}>|null}
 */
export function parseDelivery(raw, list) {
  const text = String(raw || '').replace(/```json|```/g, '')
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  let obj
  try {
    obj = JSON.parse(text.slice(start, end + 1))
  } catch {
    return null
  }
  const rows = Array.isArray(obj.卖家 || obj.sellers) ? (obj.卖家 || obj.sellers) : []
  const source = new Map(list.map((s) => [s.name, s.text]))
  const out = {}
  for (const r of rows) {
    const name = String(r.名 || r.name || '').trim()
    if (!source.has(name)) continue
    const label = String(r.交付方式 || r.delivery || '').trim()
    const pitch = (Array.isArray(r.卖点 || r.pitch) ? (r.卖点 || r.pitch) : [])
      .map((p) => String(p).trim())
      .filter((p) => p && source.get(name).includes(p))
      .slice(0, 3)
    out[name] = { delivery: DELIVERY_LABELS.includes(label) ? label : '其他', pitch }
  }
  return Object.keys(out).length ? out : null
}
