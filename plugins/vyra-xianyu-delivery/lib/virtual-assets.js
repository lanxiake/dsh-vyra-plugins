// 网盘虚拟商品 ↔ 闲鱼商品的映射。
//
// 映射不是简单地保存一条路径：它同时负责
//   1. 把闲鱼商品登记为虚拟商品；
//   2. 保存 (商品, 规格, 网盘) 来源；
//   3. 建立 / 更新一张 generate 型卡券，把来源真正接进自动发货。
// 这样面板里映射完成后，不需要再去卡券页手动建卡。

/**
 * 把网盘里的一条目录/文件映射到闲鱼商品。
 * 调用方负责先解析路径（fid 可以留空，store 会按路径兜底发货）。
 */
export function mapVirtualAsset({
  store, accountId = '', provider = 'quark', path = '', fid = '',
  itemId = '', specValue = '', title = '', strategy = 'reuse', expireDays = 7,
} = {}) {
  const acc = String(accountId || '')
  const pid = String(provider || 'quark')
  const relPath = String(path || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
  const id = String(itemId || '').trim()
  const spec = String(specValue || '')
  if (!relPath) throw new Error('缺少网盘路径')
  if (!id) throw new Error('缺少闲鱼商品')
  if (!acc) throw new Error('未登录，无法保存映射')

  const sameCards = store.listCards(acc).filter(
    (c) => String(c.item_id) === id && String(c.spec_value || '') === spec,
  )
  const enabledNonGenerate = sameCards.find((c) => Number(c.enabled) !== 0 && c.mode !== 'generate')
  if (enabledNonGenerate) {
    throw new Error('该商品已有非网盘发货卡券；请先在卡券里移除，或把它改成网盘生成型')
  }

  const item = store.ensureVirtualItem({ itemId: id, accountId: acc, title })
  const source = store.upsertCardSource({
    accountId: acc, itemId: id, specValue: spec, provider: pid,
    path: relPath, fid: String(fid || ''), strategy: strategy === 'fresh' ? 'fresh' : 'reuse',
    expireDays: Number(expireDays) || 7,
  })

  const existingGenerate = sameCards.find((c) => c.mode === 'generate')
  let cardCreated = false
  if (existingGenerate) {
    store.updateCard(existingGenerate.id, {
      name: title || existingGenerate.name || id,
      mode: 'generate',
      sourceId: source.id,
      strategy: strategy === 'fresh' ? 'fresh' : 'reuse',
      expireDays: Number(expireDays) || 7,
      enabled: true,
    })
  } else {
    store.addCard({
      accountId: acc, itemId: id, specName: '', specValue: spec,
      name: title || id, type: 'data', content: '', template: '',
      mode: 'generate', sourceId: source.id,
      strategy: strategy === 'fresh' ? 'fresh' : 'reuse',
      expireDays: Number(expireDays) || 7,
    })
    cardCreated = true
  }
  store.backfillCardSources?.(acc)
  return {
    ok: true,
    provider: pid,
    path: relPath,
    itemId: id,
    title: String(item?.title || title || ''),
    sourceId: source?.id || 0,
    cardCreated,
  }
}

/**
 * 解除网盘映射：删来源，并停用由这条来源驱动的生成型卡券，避免继续发旧链接。
 */
export function unmapVirtualAsset({
  store, accountId = '', provider = '', path = '', itemId = '',
} = {}) {
  const acc = String(accountId || '')
  const pid = String(provider || '').trim()
  const relPath = String(path || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
  const id = String(itemId || '').trim()
  if (!pid) throw new Error('缺少网盘')
  if (!acc) throw new Error('未登录，无法解除映射')
  const sources = store.listCardSources(acc).filter((s) => (
    String(s.provider) === pid
    && (relPath ? String(s.path) === relPath : true)
    && (id ? String(s.item_id) === id : true)
  ))
  if (!sources.length) throw new Error('没有找到对应的网盘映射')
  for (const src of sources) {
    for (const card of store.listCards(acc)) {
      if (Number(card.source_id || 0) === Number(src.id)) {
        store.updateCard(card.id, { sourceId: 0, enabled: false })
      }
    }
    store.deleteCardSource(String(src.item_id), String(src.spec_value || ''), acc, pid)
  }
  return { ok: true, removed: sources.length }
}
