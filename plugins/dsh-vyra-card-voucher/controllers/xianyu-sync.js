// 闲鱼（手机端/网页端）→ 本地绑定/草稿的反向同步。
//
// 场景：
//   1. 用户在闲鱼 App 里改了标题/描述/价格/图片，或手动下架/重新上架/重新发布审核中；
//   2. 用户把插件保存到闲鱼草稿箱的草稿，在闲鱼 App 里手动发布了，但插件本地草稿还停留在 draft，也没有绑定。
// 处理：
//   - 列表接口 mtop.idle.web.xyh.item.list 返回状态/标题/价格/缩略图；
//   - 编辑快照 item-edit-detail 返回标题、描述、原价/售价、图片、库存、类目、itemStatus；
//   - 已有绑定：回写闲鱼侧字段 + xianyu_status（在售/审核中/已下架）；
//   - 未绑定草稿：用标题/描述首行+价格匹配闲鱼新发布商品，自动回填草稿 item_id/status=published 并创建绑定；
//   - 不覆盖 gid/成本/发货模板/启用开关；本地尚未同步的 edit_draft 保留。

const normUrl = (u) => {
  const s = String(u || '').trim()
  if (!s) return ''
  return s.replace(/^http:\/\//i, 'https://')
}

function parsePrice(text) {
  const m = /-?\d+(?:\.\d+)?/.exec(String(text || '').replace(/,/g, ''))
  return m ? Number(m[0]) : NaN
}

function centsToYuan(v) {
  if (v === null || v === undefined || v === '') return NaN
  const n = Number(v)
  return Number.isFinite(n) ? Math.round(n) / 100 : NaN
}

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100

/** 闲鱼列表/详情状态归一：0/在售=在售；-9=审核中；1/-1/已下架=已下架。 */
const XY_STATUS_ALIASES = {
  '在售': '在售', '0': '在售',
  '-9': '审核中',
  '已下架': '已下架', '下架': '已下架', '-1': '已下架', '1': '已下架',
}

export function parseXianyuStatus(row = {}, detail = null) {
  const candidates = []
  if (detail && Object.prototype.hasOwnProperty.call(detail, 'itemStatus')) candidates.push(detail.itemStatus)
  if (row && Object.prototype.hasOwnProperty.call(row, 'status')) candidates.push(row.status)
  for (const raw of candidates) {
    if (raw === null || raw === undefined || raw === '') continue
    const s = String(raw).trim()
    if (XY_STATUS_ALIASES[s]) {
      const text = XY_STATUS_ALIASES[s]
      return { text, onSale: text === '在售', known: true, raw: s }
    }
  }
  const raw = candidates.find((v) => v !== null && v !== undefined && v !== '')
  const s = raw === undefined ? '' : String(raw).trim()
  if (s) return { text: `状态 ${s}`, onSale: s === '0', known: false, raw: s }
  return { text: '', onSale: undefined, known: false, raw: '' }
}

/** 从闲鱼编辑快照 + 列表行解析本地绑定字段。 */
export function parseXianyuSnapshot(detail = {}, listRow = {}) {
  const text = detail?.itemTextDTO || {}
  const title = String(text.title || listRow.title || '').trim()
  let desc = String(text.desc || '')
  // 闲鱼 desc 常把标题作为第一行重复返回；存本地时去掉与标题相同的第一行，避免重复。
  const lines = desc.replace(/\r\n/g, '\n').split('\n')
  if (title && lines.length && lines[0].trim() === title) desc = lines.slice(1).join('\n').replace(/^\n+/, '').trim()
  else desc = desc.trim()

  const priceDto = detail?.itemPriceDTO || {}
  let salePrice = centsToYuan(priceDto.priceInCent)
  if (!(salePrice > 0) && typeof listRow.price === 'string' && !/[~-]/.test(listRow.price)) salePrice = parsePrice(listRow.price)
  let originalPrice = centsToYuan(priceDto.origPriceInCent)
  if (!Number.isFinite(originalPrice)) originalPrice = undefined

  const imgs = []
  for (const it of detail?.imageInfoDOList || []) {
    const url = normUrl(it?.url || it?.imageUrl || '')
    if (url && !imgs.includes(url)) imgs.push(url)
  }

  const qty = Number(detail?.quantity)
  const catName = String(detail?.itemCatDTO?.catName || '').trim()
  // 详情状态优先（列表行可能是缓存）；未知时回退列表状态。
  const dStatus = parseXianyuStatus({}, detail || {})
  const lStatus = parseXianyuStatus(listRow || {}, null)
  const st = dStatus.known ? dStatus : (lStatus.known ? lStatus : (dStatus.text ? dStatus : lStatus))

  return {
    title, desc, salePrice, originalPrice, images: imgs, quantity: qty, category: catName,
    onSale: st.onSale, xianyuStatus: st.text,
  }
}

const normText = (s) => String(s || '').toLowerCase()
  .replace(/[【】\[\]()（）{}<>《》「」『』、，。,.!?！？:：;；'"“”‘’\-_—–·|/\s]/g, '')
  .replace(/六个月/g, '6个月')

function bigrams(s) {
  const m = new Map()
  for (let i = 0; i < s.length - 1; i += 1) {
    const g = s.slice(i, i + 2)
    m.set(g, (m.get(g) || 0) + 1)
  }
  return m
}

/** 中文字符 bigram Dice 相似度（0~1）。 */
function dice(a, b) {
  if (!a || !b) return 0
  if (a === b) return 1
  if (a.length < 2 || b.length < 2) return 0
  const ma = bigrams(a)
  const mb = bigrams(b)
  let overlap = 0
  let total = 0
  for (const [g, n] of ma) { total += n; overlap += Math.min(n, mb.get(g) || 0) }
  for (const n of mb.values()) total += n
  return total ? (2 * overlap) / total : 0
}

/** 草稿与闲鱼列表行匹配：标题/描述首行与闲鱼标题高度一致，并结合售价判断，避免误绑。 */
export function matchDraftToXianyuItem(draft, item) {
  const dTitle = normText(draft?.title)
  const firstLine = String(draft?.desc || '').replace(/\r\n/g, '\n').split('\n').find((x) => x.trim()) || ''
  const dFirst = normText(firstLine)
  const iTitle = normText(item?.title)
  if (!iTitle) return { ok: false, score: 0 }
  const titleSim = Math.max(dTitle ? dice(dTitle, iTitle) : 0, dFirst ? dice(dFirst, iTitle) : 0)
  const exact = Boolean((dTitle && dTitle === iTitle) || (dFirst && dFirst === iTitle))
  const dPrice = Number(draft?.price) || 0
  const iPrice = parsePrice(item?.price)
  const priceMatch = dPrice > 0 && Number.isFinite(iPrice) && Math.abs(dPrice - iPrice) <= 0.02
  let score = exact ? 1 : titleSim
  if (priceMatch) score += 0.08
  if (draft?.xianyu_draft_id) score += 0.04
  const ok = exact || (titleSim >= 0.72 && priceMatch) || (titleSim >= 0.58 && priceMatch && draft?.xianyu_draft_id)
  return { ok, score, exact, titleSim, priceMatch }
}

export function createXianyuSync({ store, cli, logger = () => {} }) {
  const log = (m) => { try { logger(m) } catch { /* 忽略 */ } }
  let syncing = false

  async function syncItems({ source = 'auto', limit = 100 } = {}) {
    if (syncing) return { skipped: true, reason: 'busy' }
    syncing = true
    try {
      if (!cli || typeof cli.items !== 'function' || typeof cli.itemEditDetail !== 'function') {
        throw new Error('闲鱼 worker 不可用，无法同步闲鱼商品信息')
      }
      const bindings = store.listBindings()
      const listRes = await cli.items(Math.max(1, Math.min(100, Number(limit) || 100)))
      const listItems = Array.isArray(listRes?.items) ? listRes.items : []
      const byId = new Map(listItems.map((it) => [String(it.item_id || ''), it]))
      const listComplete = listItems.length < 100 && (listRes?.total == null || Number(listRes.total) <= listItems.length)
      const changes = []
      const errors = []
      let updated = 0
      let offlined = 0
      let online = 0
      let reconciled = 0

      const addField = (fields, f) => { if (f && !fields.includes(f)) fields.push(f) }
      const oldStatusText = (b) => String(b.xianyu_status || '') || (b.on_sale ? '在售' : '已下架')

      for (const b of bindings) {
        const itemId = String(b.xianyu_item_id || '')
        if (!itemId) continue
        const row = byId.get(itemId)
        const patch = {}
        const fields = []
        const oldOnSale = Boolean(b.on_sale)
        const oldStatus = oldStatusText(b)

        const curImages = Array.isArray(b.images) ? b.images : (() => { try { return JSON.parse(b.images || '[]') } catch { return [] } })()
        const hasMulti = Array.isArray(b.specs) ? b.specs.length > 0 : /"name"/.test(String(b.specs || '[]'))

        let statusInfo = null
        if (!row) {
          if (listComplete) {
            statusInfo = { text: '已下架', onSale: false, known: true }
          } else {
            errors.push({ itemId, error: '闲鱼商品列表返回 100 条上限，当前绑定不在前 100 条内，未更新状态' })
            continue
          }
        } else {
          statusInfo = parseXianyuStatus(row, null)
          if (row.title && row.title !== b.title) { patch.title = row.title; addField(fields, '标题') }
          const p = parsePrice(row.price)
          if (p > 0 && Math.abs(p - Number(b.sale_price || 0)) > 0.004 && !hasMulti) {
            patch.salePrice = p; addField(fields, '售价')
          }
        }

        let snap = null
        let detailStatus = null
        try {
          const detail = await cli.itemEditDetail(itemId)
          snap = parseXianyuSnapshot(detail || {}, row || {})
          detailStatus = parseXianyuStatus({}, detail || {})
          if (detailStatus.known) statusInfo = detailStatus
          if (snap.title && snap.title !== (patch.title ?? b.title)) { patch.title = snap.title; addField(fields, '标题') }
          if (snap.desc !== undefined && snap.desc !== String(b.description || '')) { patch.description = snap.desc; addField(fields, '描述') }
          if (snap.salePrice > 0 && Math.abs(snap.salePrice - Number(b.sale_price || 0)) > 0.004 && !hasMulti) {
            patch.salePrice = snap.salePrice; addField(fields, '售价')
          }
          if (snap.originalPrice !== undefined && Math.abs(snap.originalPrice - Number(b.original_price || 0)) > 0.004) {
            patch.originalPrice = snap.originalPrice; addField(fields, '原价')
          }
          if (snap.images.length && JSON.stringify(snap.images) !== JSON.stringify(curImages)) {
            patch.images = snap.images; addField(fields, '图片')
          }
          if (Number.isFinite(snap.quantity) && snap.quantity > 0 && snap.quantity !== Number(b.stock || 0) && !hasMulti) {
            patch.stock = snap.quantity; addField(fields, '库存')
          }
          if (snap.category && snap.category !== b.xianyu_category) { patch.xianyuCategory = snap.category; addField(fields, '类目') }
        } catch (err) {
          errors.push({ itemId, error: `读取闲鱼编辑快照失败：${String(err?.message || err)}` })
        }

        if (statusInfo) {
          const nextText = statusInfo.text || ''
          if (nextText && nextText !== oldStatus) {
            patch.xianyuStatus = nextText
            addField(fields, `${oldStatus}→${nextText}`)
          }
          if (statusInfo.onSale !== undefined && Boolean(statusInfo.onSale) !== Boolean(b.on_sale)) {
            patch.onSale = statusInfo.onSale ? 1 : 0
            if (!nextText) addField(fields, statusInfo.onSale ? '已下架→在售' : '在售→已下架')
          }
        }

        if (!Object.keys(patch).length || !fields.length) continue
        try {
          store.updateBinding(itemId, patch)
          updated += 1
          if (patch.onSale !== undefined && Boolean(patch.onSale) !== oldOnSale) {
            if (patch.onSale) online += 1; else offlined += 1
          }
          const uniq = [...new Set(fields)]
          const statusChanged = patch.onSale !== undefined
          const newStatus = patch.xianyuStatus || oldStatus
          changes.push({ itemId, title: patch.title || b.title, fields: uniq, status: newStatus })
          const onlyStatus = uniq.every((f) => /在售|下架|审核中|状态 /.test(f))
          if (statusChanged && onlyStatus && newStatus === '在售') {
            store.addEvent({ kind: 'xianyu_item_online', gid: b.gid || '', message: `闲鱼商品 ${itemId} 已在闲鱼重新上架，本地状态已同步为在售（${patch.title || b.title}）` })
          } else if (statusChanged && onlyStatus && newStatus === '已下架') {
            store.addEvent({ kind: 'xianyu_item_offline', gid: b.gid || '', message: `闲鱼商品 ${itemId} 已在闲鱼下架，本地状态已同步为已下架（${patch.title || b.title}）` })
          } else {
            store.addEvent({ kind: 'xianyu_item_synced', gid: b.gid || '', message: `已同步闲鱼商品 ${itemId} 的修改：${uniq.join('、')}（${patch.title || b.title}）` })
          }
        } catch (err) {
          errors.push({ itemId, error: `写入本地绑定失败：${String(err?.message || err)}` })
        }
      }

      // ---- 草稿回填：闲鱼 App 手动发布后，把未绑定的闲鱼新商品匹配回本地草稿并创建绑定 ----
      const drafts = store.listDrafts({ includePublished: true })
      const boundNow = new Set(store.listBindings().map((b) => String(b.xianyu_item_id || '')))
      const usedItems = new Set()

      // 1) 草稿已记录 item_id 但缺绑定（例如历史数据/绑定被删）：直接补绑定
      for (const d of drafts) {
        const itemId = String(d.item_id || '')
        if (!itemId || boundNow.has(itemId)) continue
        const row = byId.get(itemId)
        try {
          const detail = row ? await cli.itemEditDetail(itemId) : (listComplete ? null : await cli.itemEditDetail(itemId))
          if (!detail && !row) continue
          const snap = detail ? parseXianyuSnapshot(detail, row || {}) : parseXianyuSnapshot({}, row)
          const goods = store.getGoods(d.gid)
          const statusInfo = parseXianyuStatus(row || {}, detail || {})
          const cost = Number(goods?.stock_price) || 0
          const sale = Number(snap.salePrice > 0 ? snap.salePrice : (Number(d.price) || 0))
          const imgs = snap.images.length ? snap.images : (d.images || [])
          const binding = store.upsertBinding({
            xianyuItemId: itemId, title: snap.title || row?.title || d.title, gid: d.gid,
            goodsName: goods?.name || d.title, costPrice: cost, salePrice: sale, profit: round2(sale - cost),
            category: d.category || goods?.category || '', xianyuCategory: snap.category || d.xianyu_category || '',
            xianyuStatus: statusInfo.text, enabled: 1, onSale: statusInfo.onSale ? 1 : 0, appliedCost: cost,
            description: snap.desc || d.desc || '', images: imgs, originalPrice: snap.originalPrice ?? d.original_price ?? 0,
            stock: Number(snap.quantity) > 0 ? Number(snap.quantity) : (d.stock || 1),
            delivery: d.delivery || '无需邮寄', postPrice: d.post_price || 0, locationJson: d.location_json || '',
            specs: d.specs || [], skuRows: d.sku_rows || [], template: d.delivery_template || '', editDraft: null,
          })
          if (d.status !== 'published') store.updateDraft(d.id, { status: 'published', item_id: itemId, xianyu_category: binding.xianyu_category || d.xianyu_category || '', error: '' })
          boundNow.add(itemId); usedItems.add(itemId); reconciled += 1
          changes.push({ itemId, title: binding.title, fields: [`回填草稿 #${d.id}`, '加入已上架'], status: binding.xianyu_status || statusInfo.text })
          store.addEvent({ kind: 'xianyu_item_imported', gid: d.gid, message: `检测到闲鱼已发布商品 ${itemId}，已回填草稿 #${d.id} 并加入「已上架」（${binding.title}）` })
        } catch (err) {
          errors.push({ itemId, error: `回填已发布草稿失败：${String(err?.message || err)}` })
        }
      }

      // 2) 未发布草稿匹配闲鱼新商品
      const pendingDrafts = drafts
        .filter((d) => !String(d.item_id || '').trim() && d.status !== 'published')
        .filter((d) => {
          const g = store.getGoods(d.gid)
          return !g || Number(g.state) === 1 // 上游异常商品不自动建立绑定
        })
        .sort((a, b) => Number(b.updated_at ? Date.parse(String(b.updated_at).replace(' ', 'T') + '+08:00') || 0 : 0) - Number(a.updated_at ? Date.parse(String(a.updated_at).replace(' ', 'T') + '+08:00') || 0 : 0))

      for (const d of pendingDrafts) {
        const candidates = []
        for (const it of listItems) {
          const itemId = String(it.item_id || '')
          if (!itemId || boundNow.has(itemId) || usedItems.has(itemId)) continue
          const m = matchDraftToXianyuItem(d, it)
          if (m.ok) candidates.push({ it, itemId, ...m })
        }
        if (!candidates.length) continue
        candidates.sort((a, b) => b.score - a.score)
        if (candidates.length > 1 && Math.abs(candidates[0].score - candidates[1].score) < 0.02) {
          errors.push({ itemId: candidates[0].itemId, error: `草稿 #${d.id} 匹配到多个相似闲鱼商品，未自动绑定` })
          continue
        }
        const best = candidates[0]
        try {
          const detail = await cli.itemEditDetail(best.itemId)
          const snap = parseXianyuSnapshot(detail || {}, best.it)
          const goods = store.getGoods(d.gid)
          const statusInfo = parseXianyuStatus(best.it, detail || {})
          const cost = Number(goods?.stock_price) || 0
          const sale = Number(snap.salePrice > 0 ? snap.salePrice : (Number(d.price) || 0))
          const imgs = snap.images.length ? snap.images : (d.images || [])
          const binding = store.upsertBinding({
            xianyuItemId: best.itemId, title: snap.title || best.it.title || d.title, gid: d.gid,
            goodsName: goods?.name || d.title, costPrice: cost, salePrice: sale, profit: round2(sale - cost),
            category: d.category || goods?.category || '', xianyuCategory: snap.category || d.xianyu_category || '',
            xianyuStatus: statusInfo.text, enabled: 1, onSale: statusInfo.onSale ? 1 : 0, appliedCost: cost,
            description: snap.desc || d.desc || '', images: imgs, originalPrice: snap.originalPrice ?? d.original_price ?? 0,
            stock: Number(snap.quantity) > 0 ? Number(snap.quantity) : (d.stock || 1),
            delivery: d.delivery || '无需邮寄', postPrice: d.post_price || 0, locationJson: d.location_json || '',
            specs: d.specs || [], skuRows: d.sku_rows || [], template: d.delivery_template || '', editDraft: null,
          })
          store.updateDraft(d.id, { status: 'published', item_id: best.itemId, xianyu_category: binding.xianyu_category || d.xianyu_category || '', error: '' })
          boundNow.add(best.itemId); usedItems.add(best.itemId); reconciled += 1
          changes.push({ itemId: best.itemId, title: binding.title, fields: [`回填草稿 #${d.id}`, '加入已上架'], status: binding.xianyu_status || statusInfo.text })
          store.addEvent({ kind: 'xianyu_item_imported', gid: d.gid, message: `检测到闲鱼已发布商品 ${best.itemId}，已回填草稿 #${d.id} 并加入「已上架」（${binding.title}）` })
        } catch (err) {
          errors.push({ itemId: best.itemId, error: `回填闲鱼已发布商品失败：${String(err?.message || err)}` })
        }
      }

      const at = new Date().toISOString()
      store.setSetting('lastXianyuSyncAt', at)
      store.setSetting('lastXianyuSyncResult', JSON.stringify({ at, checked: bindings.length, updated, reconciled, offlined, online, errors: errors.length }))
      if (updated || reconciled || errors.length) log(`闲鱼商品同步（${source}）：检查绑定 ${bindings.length}，更新 ${updated}，回填 ${reconciled}，下架 ${offlined}，在售 ${online}，错误 ${errors.length}`)
      return { checked: bindings.length, updated, reconciled, offlined, online, errors, changes }
    } finally {
      syncing = false
    }
  }

  return { syncItems }
}