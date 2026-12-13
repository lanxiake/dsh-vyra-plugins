/**
 * 样本商品的手动增删。
 *
 * 原则：快照是采集端写的、只读，绝不修改。用户的增删单独记在 overrides 里，
 * 每次读取时合并——重新采集不会冲掉手动修改。
 */

/** 从闲鱼链接或纯 ID 里抠出 itemId */
export function parseItemId(input) {
  const text = String(input || '').trim()
  if (!text) return null
  // 纯数字 ID
  if (/^\d{6,}$/.test(text)) return text
  // 各种链接形态：?id=123 / /item?id=123 / detail.htm?id=123
  const m = text.match(/[?&]id=(\d{6,})/) || text.match(/\/(\d{10,})/)
  return m ? m[1] : null
}

/**
 * 把手动添加的商品规整成和采集端一致的形状，避免下游解析不一致。
 * @param {object} info 从详情接口拿到的原始信息（可能不全）
 */
export function normalizeManualItem(itemId, info = {}) {
  const price = toNum(info.price)
  const want = toNum(info.want)
  return {
    itemId: String(itemId),
    title: String(info.title || `商品 ${itemId}`).trim(),
    price,
    want,
    original_price: toNum(info.original_price ?? info.originalPrice),
    seller: String(info.seller || info.seller_nick || '').trim(),
    region: String(info.region || info.location || '').trim(),
    url: String(info.url || `https://www.goofish.com/item?id=${itemId}`),
    labels: [],
    extra: '',
    manual: true,
    addedAt: new Date().toISOString(),
  }
}

function toNum(v) {
  if (v === null || v === undefined || v === '') return null
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  const m = String(v).replace(/,/g, '').match(/(\d+(?:\.\d+)?)/)
  return m ? Number(m[1]) : null
}

/**
 * 合并「采集结果」与「用户手动增删」。
 * @param {Array} items 采集到的商品
 * @param {{removed:object, added:object}} overrides 某个对象的覆盖记录
 */
export function mergeOverrides(items, overrides) {
  const removedMap = overrides?.removed || {}
  const addedList = Array.isArray(overrides?.added) ? overrides.added : []
  const out = []
  const seen = new Set()

  for (const it of items || []) {
    const id = String(it?.itemId || it?.item_id || '')
    if (!id) continue
    if (removedMap[id]) continue // 用户删掉的，跳过
    seen.add(id)
    out.push(it)
  }
  for (const it of addedList) {
    const id = String(it?.itemId || '')
    if (!id || seen.has(id) || removedMap[id]) continue
    seen.add(id)
    out.push(it)
  }
  return out
}

/**
 * 生成一条删除记录。用对象 id 分组，避免不同对象互相影响。
 */
export function markRemoved(store, subjectId, itemId) {
  const cur = store.itemOverrides()
  cur.removed[subjectId] = cur.removed[subjectId] || {}
  cur.removed[subjectId][String(itemId)] = new Date().toISOString()
  // 如果它同时是手动添加的，也要从 added 里移除
  const added = cur.added[subjectId]
  if (Array.isArray(added)) {
    cur.added[subjectId] = added.filter((it) => String(it.itemId) !== String(itemId))
  }
  store.saveItemOverrides(cur)
  return cur
}

/**
 * 生成一条手动添加记录。
 */
export function markAdded(store, subjectId, item) {
  const cur = store.itemOverrides()
  // 如果之前被删过，加回来就要撤销删除标记
  if (cur.removed[subjectId] && cur.removed[subjectId][String(item.itemId)]) {
    delete cur.removed[subjectId][String(item.itemId)]
  }
  cur.added[subjectId] = cur.added[subjectId] || []
  const idx = cur.added[subjectId].findIndex((it) => String(it.itemId) === String(item.itemId))
  if (idx >= 0) cur.added[subjectId][idx] = item
  else cur.added[subjectId].push(item)
  store.saveItemOverrides(cur)
  return cur
}

/** 撤销某个对象的所有手动改动 */
export function clearOverrides(store, subjectId) {
  const cur = store.itemOverrides()
  delete cur.removed[subjectId]
  delete cur.added[subjectId]
  store.saveItemOverrides(cur)
  return cur
}
