// 站内商品 → 闲鱼草稿 / 发布 / 下架 / 改价。
//
// 写操作全部显式：publish 需要 confirm；改价有 preview/apply 两步。
// 合规校验在草稿创建和发布前各做一次，block 级直接拦。
import { existsSync } from 'node:fs'
import { checkCompliance, cleanDescription } from './compliance.js'
import { round2, priceFor, suggestedPrice, evaluatePriceChange, pricingExplain, DEFAULT_DELIVERY_TEMPLATE, GOODS_STATE_TEXT } from '../shared/constants.js'

export { priceFor, suggestedPrice, evaluatePriceChange, pricingExplain }

export function createPublisher({ store, cli, shop, cfg = {}, logger = () => {}, downloadImage = null, complianceRules = () => [] }) {
  const log = (m) => { try { logger(m) } catch { /* 日志失败不影响 */ } }
  const check = (input) => checkCompliance(input, { rules: complianceRules() })

  /** 把草稿/绑定图片统一转成 worker 可上传的本地文件：远程 URL 下载，本地上传路径直接复用。 */
  async function prepareImages(images) {
    const out = []
    for (const raw of images || []) {
      const src = String(raw || '').trim()
      if (!src) continue
      if (/^https?:\/\//i.test(src)) {
        if (!downloadImage) throw new Error('缺少图片下载器，无法上传远程图片')
        out.push(await downloadImage(src))
      } else if (/^data:image\//i.test(src)) {
        throw new Error('图片还是 dataURL，尚未保存到本地；请重新上传图片')
      } else {
        if (!existsSync(src)) throw new Error(`本地图片不存在：${src}`)
        out.push(src)
      }
    }
    return out
  }

  /** 绑定记录转成编辑器同款字段（与草稿字段完全对齐：标题/闲鱼内容/售价/原价/库存/运费/规格/图片/发货模板）。 */
  function bindingBase(b) {
    const rawDesc = cleanDescription(b.description || '')
    const desc = rawDesc || [
      '自动发货，拍下后系统发送卡密。',
      '虚拟商品，发出后不退不换，请确认后再拍。',
    ].join('\n')
    const images = Array.isArray(b.images) && b.images.length ? b.images : (b.goods_img ? [b.goods_img] : [])
    return {
      title: b.title || '', desc, images,
      price: Number(b.sale_price) || 0, originalPrice: Number(b.original_price) || 0,
      stock: Math.max(1, Math.trunc(Number(b.stock) || 1)), delivery: b.delivery || '无需邮寄',
      postPrice: Number(b.post_price) || 0, locationJson: b.location_json || '',
      specs: Array.isArray(b.specs) ? b.specs : [], skuRows: Array.isArray(b.sku_rows) ? b.sku_rows : [],
      deliveryTemplate: String(b.template || cfg.template || DEFAULT_DELIVERY_TEMPLATE),
    }
  }

  /** 校验并规范化草稿 / 已上架编辑共用的商品字段（camelCase）。 */
  function normalizeListingFields(p, base) {
    const out = { ...base }
    if (p.title !== undefined) out.title = String(p.title).slice(0, 60)
    if (p.desc !== undefined) out.desc = String(p.desc)
    if (p.deliveryTemplate !== undefined) out.deliveryTemplate = String(p.deliveryTemplate ?? '')
    if (p.price !== undefined) out.price = Number(p.price) || 0
    if (p.originalPrice !== undefined) out.originalPrice = Number(p.originalPrice) || 0
    if (p.stock !== undefined) {
      const n = Math.trunc(Number(p.stock))
      if (!Number.isFinite(n) || n < 1 || n > 999999) throw new Error('库存必须是 1–999999 的整数')
      out.stock = n
    }
    if (p.delivery !== undefined) out.delivery = String(p.delivery || '无需邮寄')
    if (p.postPrice !== undefined) out.postPrice = Math.max(0, Number(p.postPrice) || 0)
    if (p.locationJson !== undefined) out.locationJson = String(p.locationJson || '')
    if (p.images !== undefined) {
      if (!Array.isArray(p.images)) throw new Error('images 必须是图片地址数组')
      out.images = p.images.map((s) => String(s || '').trim()).filter(Boolean)
      if (out.images.length > 9) throw new Error('闲鱼商品最多 9 张图片')
    }
    if (p.specs !== undefined) {
      if (!Array.isArray(p.specs)) throw new Error('specs 必须是数组')
      out.specs = p.specs.map((sp) => ({
        name: String(sp?.name || ''), values: (Array.isArray(sp?.values) ? sp.values : []).map((v) => String(v)),
      })).filter((sp) => sp.name && sp.values.length)
    }
    if (p.skuRows !== undefined) {
      if (!Array.isArray(p.skuRows)) throw new Error('skuRows 必须是数组')
      out.skuRows = p.skuRows.map((r) => ({
        specs: r?.specs && typeof r.specs === 'object' ? r.specs : {},
        price: Number(r?.price) || 0, stock: Math.max(0, Math.trunc(Number(r?.stock) || 0)),
      }))
    }
    const specs = out.specs || []
    const rows = out.skuRows || []
    if (specs.length && !rows.length) throw new Error('已填写规格但缺少规格组合（每个组合需填价格与库存）')
    if (!specs.length && rows.length) throw new Error('存在规格组合但缺少规格定义')
    for (const r of rows) if (!(r.price > 0)) throw new Error('多规格每个组合的售价必须大于 0')
    if (!specs.length && !(Number(out.stock) >= 1)) throw new Error('单规格库存必须 ≥ 1')
    return out
  }

  function draftToFields(d) {
    return {
      title: d.title || '', desc: d.desc || '', images: Array.isArray(d.images) ? d.images : [],
      price: Number(d.price) || 0, originalPrice: Number(d.original_price) || 0,
      stock: Math.max(1, Math.trunc(Number(d.stock) || 1)), delivery: d.delivery || '无需邮寄',
      postPrice: Number(d.post_price) || 0, locationJson: d.location_json || '',
      specs: Array.isArray(d.specs) ? d.specs : [], skuRows: Array.isArray(d.sku_rows) ? d.sku_rows : [],
    }
  }

  /** 上游不在售（含列表消失/详情不存在推导出的状态 4）时，禁止再往闲鱼发布或同步草稿。 */
  function assertUpstreamOnSale(gid, action = '发布到闲鱼') {
    const g = store.getGoods(String(gid || ''))
    if (!g) return
    if (Number(g.state) !== 1) {
      throw new Error(`上游商品当前为「${GOODS_STATE_TEXT[Number(g.state)] || `状态${g.state}`}」，不能${action}；请等待上游恢复在售，或放弃草稿/下架闲鱼商品`)
    }
  }

  function buildDraft(gid) {
    const g = store.getGoods(String(gid))
    if (!g) throw new Error(`站内商品不存在：${gid}`)
    if (Number(g.goods_type) === 3) {
      throw new Error('直充商品不支持上架闲鱼自动发货：卡易信直充下单只返回充值结果、不返回卡密（cardNo/cardPwd），无法作为虚拟卡密通过闲鱼消息自动发货；本插件只支持「卡券」类商品（goodsType=1，单规格、在售、有拿货价）')
    }
    if (Number(g.state) !== 1) {
      throw new Error(`上游商品当前为「${GOODS_STATE_TEXT[Number(g.state)] || `状态${g.state}`}」，不能生成草稿或上架；请等待上游恢复在售后再试`)
    }
    const price = suggestedPrice(g.stock_price, cfg)
    if (!(price > 0)) {
      const info = pricingExplain(g.stock_price, cfg)
      const ruleText = info.mode === 'tiered' ? `分段 ${info.tier?.name || ''} ${info.rate}%` : `统一加价 ${info.rate}% + ${info.fixed}`
      throw new Error(`售价计算异常（拿货价 ${g.stock_price}，规则 ${ruleText}）：拿货价为 0 的商品不能直接上架，请先检查加价模板或手动定价`)
    }
    const title = String(g.name || '').slice(0, 30)
    const raw = (() => { try { return JSON.parse(g.raw || '{}') } catch { return {} } })()
    const stationDesc = cleanDescription(g.goods_desc || raw.goodsDescribe || '')
    const description = [
      stationDesc,
      '自动发货，拍下后系统发送卡密。',
      '虚拟商品，发出后不退不换，请确认后再拍。',
    ].filter(Boolean).join('\n')
    const images = g.img ? [g.img] : []
    const compliance = check({ title, desc: description, images })
    return {
      gid: String(gid), title, desc: description, images,
      price, originalPrice: Number(g.face_value ?? g.price) || 0,
      stock: 1, delivery: '无需邮寄', postPrice: 0, locationJson: '',
      specs: [], skuRows: [],
      deliveryTemplate: DEFAULT_DELIVERY_TEMPLATE,
      category: g.category || '', xianyuCategory: '',
      status: compliance.ok ? 'draft' : 'blocked', compliance,
    }
  }

  return {
    buildDraft,

    /** 生成草稿（不发布）。同 Gid 已有草稿/绑定则不重复建。 */
    createDraft(gid) {
      const existing = store.draftForGid(gid)
      if (existing) return { draft: existing, existing: true }
      const bound = store.getBindingByGid(gid)
      if (bound) return { existing: true, bound, message: `该商品已绑定闲鱼 ${bound.xianyu_item_id}` }
      const d = buildDraft(gid)
      const draft = store.addDraft(d)
      if (!d.compliance.ok) {
        store.addEvent({ kind: 'compliance_blocked', gid: String(gid), message: d.compliance.errors.join('；') })
      }
      return { draft, existing: false }
    },

    /**
     * 编辑草稿（闲鱼商品信息：标题/内容/售价/原价/库存/规格/图片/运费等）。
     * 只做本地校验与合规预检，不发布；发布前 publisher.publish 会再检查一次。
     */
    updateDraft(draftId, p = {}) {
      const d = store.getDraft(Number(draftId))
      if (!d) throw new Error('草稿不存在')
      if (d.status === 'published') throw new Error('已发布的草稿不能再改')
      const patch = {}
      if (p.title !== undefined) patch.title = String(p.title).slice(0, 60)
      if (p.desc !== undefined) patch.desc = String(p.desc)
      if (p.deliveryTemplate !== undefined) patch.delivery_template = String(p.deliveryTemplate ?? '')
      if (p.price !== undefined) patch.price = Number(p.price) || 0
      if (p.originalPrice !== undefined) patch.original_price = Number(p.originalPrice) || 0
      if (p.stock !== undefined) {
        const n = Math.trunc(Number(p.stock))
        if (!Number.isFinite(n) || n < 1 || n > 999999) throw new Error('库存必须是 1–999999 的整数')
        patch.stock = n
      }
      if (p.delivery !== undefined) patch.delivery = String(p.delivery)
      if (p.postPrice !== undefined) patch.post_price = Math.max(0, Number(p.postPrice) || 0)
      if (p.locationJson !== undefined) patch.location_json = String(p.locationJson || '')
      if (p.category !== undefined) patch.category = String(p.category || '')
      if (p.xianyuCategory !== undefined) patch.xianyu_category = String(p.xianyuCategory || '')
      if (p.images !== undefined) {
        if (!Array.isArray(p.images)) throw new Error('images 必须是图片地址数组')
        patch.images = p.images.map((s) => String(s || '').trim()).filter(Boolean)
      }
      if (p.specs !== undefined) {
        if (!Array.isArray(p.specs)) throw new Error('specs 必须是数组')
        patch.specs = p.specs.map((sp) => ({
          name: String(sp?.name || ''), values: (Array.isArray(sp?.values) ? sp.values : []).map((v) => String(v)),
        })).filter((sp) => sp.name && sp.values.length)
      }
      if (p.skuRows !== undefined) {
        if (!Array.isArray(p.skuRows)) throw new Error('skuRows 必须是数组')
        patch.sku_rows = p.skuRows.map((r) => ({
          specs: r?.specs && typeof r.specs === 'object' ? r.specs : {},
          price: Number(r?.price) || 0, stock: Math.max(0, Math.trunc(Number(r?.stock) || 0)),
        }))
      }
      const nextSpecs = patch.specs ?? d.specs ?? []
      const nextRows = patch.sku_rows ?? d.sku_rows ?? []
      if (nextSpecs.length && !nextRows.length) throw new Error('已填写规格但缺少规格组合（每个组合需填价格与库存）')
      if (!nextSpecs.length && nextRows.length) throw new Error('存在规格组合但缺少规格定义')
      for (const r of nextRows) {
        if (!(r.price > 0)) throw new Error('多规格每个组合的售价必须大于 0')
      }
      const recheck = check({
        title: patch.title ?? d.title, desc: patch.desc ?? d.desc,
        price: patch.price ?? d.price, originalPrice: patch.original_price ?? d.original_price,
        images: patch.images ?? d.images ?? [],
      })
      patch.compliance = recheck
      if (!recheck.ok) patch.status = 'blocked'
      else if (d.status === 'blocked') patch.status = 'draft'
      return store.updateDraft(d.id, patch)
    },

    /** 发布草稿到闲鱼。需要 confirm=true；每次发布前重跑合规（防草稿创建后被改坏）。 */
    async publish(draftId, { confirm = false, accountId = '' } = {}) {
      if (!confirm) return { needsConfirm: true, message: '发布到闲鱼是真实写操作，请传 confirm=true' }
      const draft = store.getDraft(draftId)
      if (!draft) throw new Error('草稿不存在')
      if (draft.status === 'published') return { draft, already: true }
      if (draft.status === 'blocked' || (draft.compliance && draft.compliance.ok === false)) {
        throw new Error(`合规校验未通过，不能发布：${(draft.compliance?.errors || []).join('；')}`)
      }
      const recheck = check({ title: draft.title, desc: draft.desc, images: draft.images || [] })
      if (!recheck.ok) {
        store.updateDraft(draft.id, { status: 'blocked', compliance: recheck })
        store.addEvent({ kind: 'compliance_blocked', gid: draft.gid, message: recheck.errors.join('；') })
        throw new Error(`合规校验未通过，不能发布：${recheck.errors.join('；')}`)
      }
      assertUpstreamOnSale(draft.gid, '发布到闲鱼')
      store.updateDraft(draft.id, { status: 'publishing', error: '' })
      try {
        if (!String(draft.title || '').trim()) throw new Error('草稿缺少标题')
        if (!String(draft.desc || '').trim()) throw new Error('草稿缺少内容（描述）')
        if (!(Number(draft.price) > 0)) throw new Error('草稿售价必须大于 0')
        const specs = Array.isArray(draft.specs) ? draft.specs : []
        const skuRows = Array.isArray(draft.sku_rows) ? draft.sku_rows : []
        const isMulti = specs.length > 0 && skuRows.length > 0
        if (specs.length && !skuRows.length) throw new Error('已填写规格但缺少规格组合（价格/库存）')
        if (!isMulti && !(Number(draft.stock) >= 1)) throw new Error('单规格库存必须 ≥ 1')
        const localImages = await prepareImages(draft.images || [])
        if (!localImages.length) throw new Error('草稿没有图片，不能发布（可上传本地图片）')
        const payload = {
          title: draft.title, desc: draft.desc, images: localImages,
          price: Number(draft.price) || 0,
          originalPrice: Number(draft.original_price) || 0,
          delivery: draft.delivery || '无需邮寄',
          postPrice: Number(draft.post_price) || 0,
          locationJson: draft.location_json || '',
          quantity: isMulti ? 1 : Math.max(1, Math.trunc(Number(draft.stock) || 1)),
        }
        if (isMulti) { payload.specs = specs; payload.skuRows = skuRows }
        const res = await cli.publishItem(payload)
        const itemId = String(res?.item_id || res?.itemId || res?.data?.item_id || '')
        if (!itemId) throw new Error('发布成功但未返回商品 ID')
        const xianyuCategory = String(res?.cat_name || '')
        const g = store.getGoods(draft.gid) || {}
        const cost = Number(g.stock_price) || 0
        const bound = store.upsertBinding({
          xianyuItemId: itemId, title: draft.title, gid: draft.gid,
          goodsName: g.name || draft.title, costPrice: cost,
          salePrice: draft.price, profit: round2(draft.price - cost),
          category: draft.category, xianyuCategory, xianyuStatus: '在售', onSale: 1, enabled: 1, appliedCost: cost,
          description: draft.desc, images: draft.images || [], originalPrice: draft.original_price,
          stock: draft.stock, delivery: draft.delivery, postPrice: draft.post_price,
          locationJson: draft.location_json, specs: draft.specs, skuRows: draft.sku_rows,
          template: draft.delivery_template || DEFAULT_DELIVERY_TEMPLATE, editDraft: null,
        })
        store.updateDraft(draft.id, { status: 'published', item_id: itemId, xianyu_category: xianyuCategory, error: '' })
        store.addEvent({ kind: 'published', gid: draft.gid, message: `草稿已发布为闲鱼 ${itemId}` })
        return { draft: store.getDraft(draft.id), binding: bound, itemId }
      } catch (err) {
        const msg = String(err?.message || err)
        store.updateDraft(draft.id, { status: 'failed', error: msg })
        store.addEvent({ kind: 'publish_failed', gid: draft.gid, message: msg })
        log(`publish draft ${draftId} failed: ${msg}`)
        throw err
      }
    },

    /** 保存到闲鱼商品草稿箱（真实写操作，不正式上架）。可重复调用；已保存过则更新同一个闲鱼草稿。 */
    async saveXianyuDraft(draftId, { confirm = false } = {}) {
      if (!confirm) return { needsConfirm: true, message: '保存到闲鱼草稿箱是真实写操作，请传 confirm=true' }
      const draft = store.getDraft(draftId)
      if (!draft) throw new Error('草稿不存在')
      if (draft.status === 'published') throw new Error('该草稿已正式发布，不能再存为闲鱼草稿')
      if (draft.status === 'blocked' || (draft.compliance && draft.compliance.ok === false)) {
        throw new Error(`合规校验未通过，不能保存：${(draft.compliance?.errors || []).join('；')}`)
      }
      const recheck = check({ title: draft.title, desc: draft.desc, images: draft.images || [] })
      if (!recheck.ok) {
        store.updateDraft(draft.id, { status: 'blocked', compliance: recheck })
        store.addEvent({ kind: 'compliance_blocked', gid: draft.gid, message: recheck.errors.join('；') })
        throw new Error(`合规校验未通过，不能保存：${recheck.errors.join('；')}`)
      }
      assertUpstreamOnSale(draft.gid, '保存到闲鱼草稿箱')
      try {
        if (!String(draft.title || '').trim()) throw new Error('草稿缺少标题')
        if (!String(draft.desc || '').trim()) throw new Error('草稿缺少内容（描述）')
        if (!(Number(draft.price) > 0)) throw new Error('草稿售价必须大于 0')
        const specs = Array.isArray(draft.specs) ? draft.specs : []
        const skuRows = Array.isArray(draft.sku_rows) ? draft.sku_rows : []
        const isMulti = specs.length > 0 && skuRows.length > 0
        if (specs.length && !skuRows.length) throw new Error('已填写规格但缺少规格组合（价格/库存）')
        if (!isMulti && !(Number(draft.stock) >= 1)) throw new Error('单规格库存必须 ≥ 1')
        const localImages = await prepareImages(draft.images || [])
        if (!localImages.length) throw new Error('草稿没有图片，不能保存到闲鱼草稿箱（可上传本地图片）')
        const payload = {
          title: draft.title, desc: draft.desc, images: localImages,
          price: Number(draft.price) || 0,
          originalPrice: Number(draft.original_price) || 0,
          delivery: draft.delivery || '无需邮寄',
          postPrice: Number(draft.post_price) || 0,
          locationJson: draft.location_json || '',
          quantity: isMulti ? 1 : Math.max(1, Math.trunc(Number(draft.stock) || 1)),
          draftId: draft.xianyu_draft_id || '',
        }
        if (isMulti) { payload.specs = specs; payload.skuRows = skuRows }
        const res = await cli.saveXianyuDraft(payload)
        const xianyuDraftId = String(res?.draft_id || res?.draftId || '')
        if (!xianyuDraftId) throw new Error('已返回成功但未拿到闲鱼草稿 ID')
        const nextStatus = draft.status === 'publishing' || draft.status === 'failed' ? 'draft' : draft.status
        const updated = store.updateDraft(draft.id, {
          status: nextStatus, xianyu_draft_id: xianyuDraftId,
          xianyu_category: String(res?.cat_name || draft.xianyu_category || ''),
          draft_synced_at: new Date().toISOString(), error: '',
          compliance: recheck,
        })
        store.addEvent({ kind: 'xianyu_draft_saved', gid: draft.gid, message: `草稿 #${draft.id} 已保存到闲鱼草稿箱（${xianyuDraftId}${res?.updated ? '，已更新' : '，新建'}）` })
        return { draft: updated, draftId: xianyuDraftId, updated: !!res?.updated, catName: String(res?.cat_name || '') }
      } catch (err) {
        const msg = String(err?.message || err)
        store.updateDraft(draft.id, { error: msg })
        store.addEvent({ kind: 'xianyu_draft_failed', gid: draft.gid, message: msg })
        log(`save xianyu draft ${draftId} failed: ${msg}`)
        throw err
      }
    },

    /** 下架闲鱼商品（真实写操作）。 */
    async offline(itemId, { confirm = false, reason = 'manual' } = {}) {
      if (!confirm) return { needsConfirm: true, message: '下架是真实写操作，请传 confirm=true' }
      const id = String(itemId || '')
      const b = store.getBinding(id)
      if (!b) throw new Error(`未找到绑定：${id}`)
      if (!b.on_sale) return { itemId: id, onSale: 0, already: true, message: '本地记录为已下架，无需重复下架' }
      await cli.itemOffline(id)
      store.updateBinding(id, { onSale: 0, xianyuStatus: '已下架' })
      store.addEvent({ kind: reason === 'auto' ? 'auto_offline' : 'offline', gid: b.gid, message: `闲鱼 ${id} 已下架（${reason}）` })
      return { itemId: id, onSale: 0, already: false, message: `闲鱼 ${id} 已下架` }
    },

    /** 重新上架闲鱼商品（真实写操作）：上游必须在售；成功后才把本地 on_sale 置 1。 */
    async online(itemId, { confirm = false, reason = 'manual' } = {}) {
      if (!confirm) return { needsConfirm: true, message: '重新上架是真实写操作，请传 confirm=true' }
      const id = String(itemId || '')
      const b = store.getBinding(id)
      if (!b) throw new Error(`未找到绑定：${id}`)
      if (b.on_sale) return { itemId: id, onSale: 1, already: true, message: '本地记录为在售，无需重复上架' }
      if (b.xianyu_status === '审核中') throw new Error('闲鱼商品审核中，不能重复上架；请等待审核通过后再同步闲鱼信息')
      const g = store.getGoods(b.gid)
      if (g && (Number(g.state) !== 1 || Number(g.stock_price) <= 0)) {
        throw new Error('上游商品当前已下架/禁售/无货，不能重新上架到闲鱼')
      }
      let res = null
      try {
        res = await cli.itemOnline(id)
      } catch (err) {
        store.addEvent({ kind: 'online_failed', gid: b.gid, message: `闲鱼 ${id} 上架失败：${String(err?.message || err)}` })
        throw err
      }
      store.updateBinding(id, { onSale: 1, xianyuStatus: '在售' })
      store.addEvent({ kind: reason === 'batch' ? 'batch_online' : 'online', gid: b.gid, message: `闲鱼 ${id} 已重新上架（${reason}）` })
      return { itemId: id, onSale: 1, already: Boolean(res?.already), message: res?.already ? `闲鱼 ${id} 已在售，已同步本地状态` : `闲鱼 ${id} 已重新上架` }
    },

    /** 批量上下架（真实写操作）：逐个执行，单个失败不影响其余，返回 done/failed/skipped。 */
    async batchStatus(action, itemIds, { confirm = false } = {}) {
      const act = action === 'online' ? 'online' : 'offline'
      if (!confirm) return { needsConfirm: true, message: `批量${act === 'online' ? '上架' : '下架'}是真实写操作，请传 confirm=true` }
      const ids = [...new Set((Array.isArray(itemIds) ? itemIds : []).map((x) => String(x || '')).filter(Boolean))]
      const done = [], failed = [], skipped = []
      for (const id of ids) {
        try {
          const b = store.getBinding(id)
          if (!b) { failed.push({ itemId: id, error: '未找到绑定' }); continue }
          if (act === 'online' && b.on_sale) { skipped.push({ itemId: id, reason: '已在售' }); continue }
          if (act === 'offline' && !b.on_sale) { skipped.push({ itemId: id, reason: '已下架' }); continue }
          const r = act === 'online' ? await this.online(id, { confirm: true, reason: 'batch' }) : await this.offline(id, { confirm: true, reason: 'batch' })
          done.push({ itemId: id, onSale: r.onSale })
        } catch (err) {
          failed.push({ itemId: id, error: String(err?.message || err) })
        }
      }
      return { action: act, requested: ids.length, done, failed, skipped }
    },

    /** 保存已上架商品的编辑草稿（只写本地，不访问闲鱼；点「同步到闲鱼」才真正提交）。 */
    saveBindingDraft(itemId, patch = {}) {
      const id = String(itemId || '')
      const b = store.getBinding(id)
      if (!b) throw new Error(`未找到绑定：${id}`)
      const pending = b.edit_draft && typeof b.edit_draft === 'object' ? b.edit_draft : {}
      const base = { ...bindingBase(b), ...pending }
      const fields = normalizeListingFields(patch, base)
      const compliance = check({
        title: fields.title, desc: fields.desc, price: fields.price,
        originalPrice: fields.originalPrice, images: fields.images || [],
      })
      const draftObj = { ...fields, compliance, savedAt: new Date().toISOString() }
      const updated = store.updateBinding(id, { editDraft: draftObj })
      store.addEvent({ kind: 'listing_draft_saved', gid: b.gid, message: `闲鱼 ${id} 编辑已保存为本地草稿（未同步闲鱼）${compliance.ok ? '' : '，合规未通过'}` })
      return { binding: updated, draft: draftObj, saved: true, synced: false, compliance, ok: true, message: compliance.ok ? '已保存草稿（仅本地，未同步闲鱼）' : `已保存草稿，但合规未通过：${compliance.errors.join('；')}` }
    },

    /** 丢弃已上架商品的本地编辑草稿（不改闲鱼、不改线上绑定字段）。 */
    discardBindingDraft(itemId) {
      const id = String(itemId || '')
      const b = store.getBinding(id)
      if (!b) throw new Error(`未找到绑定：${id}`)
      if (!b.edit_draft) return { binding: b, already: true, message: '没有本地编辑草稿' }
      const updated = store.updateBinding(id, { editDraft: '' })
      store.addEvent({ kind: 'listing_draft_discarded', gid: b.gid, message: `已丢弃闲鱼 ${id} 的本地编辑草稿` })
      return { binding: updated, discarded: true, message: '已丢弃本地编辑草稿（闲鱼商品未改动）' }
    },

    /** 已上架商品编辑：保存并同步闲鱼（真实写操作）。支持标题/内容/售价/原价/图片；库存/规格/运费仅本地保存。 */
    async syncBindingEdit(itemId, patch = {}, { confirm = false } = {}) {
      const id = String(itemId || '')
      const b = store.getBinding(id)
      if (!b) throw new Error(`未找到绑定：${id}`)
      if (!confirm) return { needsConfirm: true, message: '保存并同步到闲鱼是真实写操作，请传 confirm=true' }
      if (!b.on_sale) throw new Error('闲鱼商品当前为已下架状态，不能同步编辑；请先上架，或选择「保存草稿」仅保存本地')
      const pending = b.edit_draft && typeof b.edit_draft === 'object' ? b.edit_draft : {}
      const base = { ...bindingBase(b), ...pending }
      const fields = normalizeListingFields(patch, base)
      if (!String(fields.title || '').trim()) throw new Error('标题不能为空')
      if (!String(fields.desc || '').trim()) throw new Error('内容（描述）不能为空')
      if (!(Number(fields.price) > 0)) throw new Error('售价必须大于 0')
      const compliance = check({ title: fields.title, desc: fields.desc, price: fields.price, originalPrice: fields.originalPrice, images: fields.images || [] })
      if (!compliance.ok) throw new Error(`合规校验未通过，不能同步闲鱼：${compliance.errors.join('；')}`)
      if (!(fields.images || []).length) throw new Error('至少需要 1 张商品图片')

      const live = bindingBase(b)
      const remotePatch = {}
      const syncedFields = []
      if (fields.title !== live.title) { remotePatch.title = fields.title; syncedFields.push('标题') }
      if (fields.desc !== live.desc) { remotePatch.desc = fields.desc; syncedFields.push('内容') }
      if (Math.abs(fields.price - live.price) >= 0.005) { remotePatch.price = String(round2(fields.price)); syncedFields.push('售价') }
      if (Math.abs(fields.originalPrice - live.originalPrice) >= 0.005) { remotePatch.originalPrice = String(round2(fields.originalPrice)); syncedFields.push('原价') }
      const sameImages = JSON.stringify(fields.images) === JSON.stringify(live.images)
      if (!sameImages) {
        remotePatch.images = await prepareImages(fields.images)
        syncedFields.push('图片')
      }
      if (Object.keys(remotePatch).length) {
        await cli.itemUpdate(id, remotePatch)
      }
      const g = store.getGoods(b.gid)
      const cost = Number(g?.stock_price ?? b.cost_price) || 0
      const applied = Number(b.applied_cost) > 0 ? Number(b.applied_cost) : (Number(b.cost_price) || 0)
      const oldSale = Number(b.sale_price) || 0
      const profit = round2(fields.price - cost)
      const updated = store.updateBinding(id, {
        title: fields.title, description: fields.desc, salePrice: fields.price,
        originalPrice: fields.originalPrice, images: fields.images, stock: fields.stock,
        delivery: fields.delivery, postPrice: fields.postPrice, locationJson: fields.locationJson,
        specs: fields.specs, skuRows: fields.skuRows, template: fields.deliveryTemplate, editDraft: '',
        costPrice: cost, profit, appliedCost: cost,
      })
      if (Math.abs(fields.price - oldSale) >= 0.005) {
        store.addPriceHistory({
          gid: b.gid, itemId: id, oldCost: applied, newCost: cost,
          oldSale, newSale: fields.price, oldProfit: round2(oldSale - applied), newProfit: profit, reason: 'listing_edit',
        })
        store.addEvent({ kind: 'price_manual', gid: b.gid, message: `编辑已上架商品改价 ${id}：${oldSale} → ${fields.price}（已同步闲鱼）` })
      }
      const localOnly = []
      if (fields.stock !== live.stock) localOnly.push('库存')
      if (fields.delivery !== live.delivery || fields.postPrice !== live.postPrice) localOnly.push('运费')
      if (JSON.stringify(fields.specs) !== JSON.stringify(live.specs) || JSON.stringify(fields.skuRows) !== JSON.stringify(live.skuRows)) localOnly.push('规格')
      store.addEvent({ kind: 'listing_saved', gid: b.gid, message: `闲鱼 ${id} 编辑已保存并同步：${syncedFields.join('、') || '无远程字段变化'}` })
      return {
        binding: updated, changed: syncedFields.length > 0, synced: true, syncedFields, localOnly,
        compliance, ok: true,
        message: syncedFields.length
          ? `已同步闲鱼：${syncedFields.join('、')}${localOnly.length ? `；${localOnly.join('、')}仅本地保存` : ''}`
          : `闲鱼端字段无变化，已保存本地${localOnly.length ? `（${localOnly.join('、')}仅本地保存）` : ''}`,
      }
    },

    /**
     * 改价预览：只算不写。只针对「启用且在售」的绑定（已下架商品 worker 不允许改价）。
     * 按定价策略 evaluatePriceChange 判定：拿货价变动 ≥ 阈值 且 售价差额 ≥ 最小价差 才「触发」。
     * 返回项含 action:'apply'|'skip' 与 reason（跳过原因）。
     */
    pricePreview() {
      const bindings = store.listBindings().filter((b) => b.enabled && b.on_sale)
      const out = []
      for (const b of bindings) {
        const g = store.getGoods(b.gid)
        if (!g) continue
        const newCost = Number(g.stock_price) || 0
        const oldCost = Number(b.applied_cost) > 0 ? Number(b.applied_cost) : (Number(b.cost_price) || 0)
        const oldSale = Number(b.sale_price) || 0
        const ev = evaluatePriceChange({ oldCost, newCost, oldSale, settings: cfg })
        // 拿货价和建议售价都没变 → 不进预览
        if (Math.abs(ev.newSale - oldSale) < 0.005 && Math.abs(newCost - oldCost) < 0.0001) continue
        out.push({
          itemId: b.xianyu_item_id, gid: b.gid, name: b.goods_name || b.title,
          oldCost, newCost, oldSale, newSale: ev.newSale,
          oldProfit: round2(oldSale - oldCost), newProfit: round2(ev.newSale - newCost),
          action: ev.action, reason: ev.reason, delta: ev.delta, deltaPct: ev.deltaPct,
          saleDiff: ev.saleDiff, profit: ev.profit, profitRate: ev.profitRate,
          tier: ev.tier || '', markupRate: ev.markupRate,
        })
      }
      return out
    },

    /**
     * 应用改价：真实写操作，需 confirm。
     * 默认只应用策略判定为 apply 的项；force=true 可忽略阈值强改（仍需 confirm）。
     * threshold 兼容旧调用：额外要求 |newSale-oldSale| ≥ threshold。
     */
    async priceApply({ confirm = false, threshold = 0, preview: given, reason = 'sync', force = false, onlyItemId = '' } = {}) {
      if (!confirm) return { needsConfirm: true, message: '改价是真实写操作，请传 confirm=true' }
      const list = Array.isArray(given) ? given : this.pricePreview()
      const skipped = []
      const preview = []
      for (const p of list) {
        if (onlyItemId && String(p.itemId) !== String(onlyItemId)) continue
        const action = p.action || (Math.abs(p.newSale - p.oldSale) >= 0.005 ? 'apply' : 'skip')
        if (!force && action !== 'apply') { skipped.push({ ...p, reason: p.reason || '策略判定跳过' }); continue }
        if (Math.abs(Number(p.newSale) - Number(p.oldSale)) < Math.max(0.005, Number(threshold) || 0)) { skipped.push({ ...p, reason: '低于改价阈值' }); continue }
        preview.push(p)
      }
      const done = [], failed = []
      for (const p of preview) {
        try {
          await cli.itemUpdate(p.itemId, { price: String(p.newSale) })
          store.updateBinding(p.itemId, { salePrice: p.newSale, costPrice: p.newCost, profit: p.newProfit, appliedCost: p.newCost })
          store.addPriceHistory({
            gid: p.gid, itemId: p.itemId, oldCost: p.oldCost, newCost: p.newCost,
            oldSale: p.oldSale, newSale: p.newSale, oldProfit: p.oldProfit, newProfit: p.newProfit, reason,
          })
          done.push(p)
        } catch (err) {
          const msg = String(err?.message || err)
          failed.push({ ...p, error: msg })
          store.addEvent({ kind: 'price_failed', gid: p.gid, message: `改价失败 ${p.itemId}: ${msg}` })
        }
      }
      return { applied: done.length, appliedItems: done, failed, skipped: skipped.length, skippedItems: skipped }
    },

    /**
     * 手动修改某个已绑定闲鱼商品的售价（面板「编辑绑定」保存）。
     * syncPrice=true（默认）时先真实调用闲鱼改价（cli.itemUpdate price），成功才写本地；失败抛错且不改本地。
     * 已下架商品 worker 不允许改价 → 直接报错说明原因。
     */
    async saveBindingPrice(itemId, { salePrice, syncPrice = true, confirm = false } = {}) {
      const id = String(itemId || '')
      const b = store.getBinding(id)
      if (!b) throw new Error(`未找到绑定：${id}`)
      const price = round2(Number(salePrice))
      if (!(price > 0)) throw new Error('售价必须大于 0')
      if (syncPrice && !confirm) return { needsConfirm: true, message: '保存并同步闲鱼售价是真实写操作，请传 confirm=true' }
      const g = store.getGoods(b.gid)
      const cost = Number(g?.stock_price ?? b.cost_price) || 0
      const applied = Number(b.applied_cost) > 0 ? Number(b.applied_cost) : (Number(b.cost_price) || 0)
      const profit = round2(price - cost)
      const oldSale = Number(b.sale_price) || 0
      const changed = Math.abs(price - oldSale) >= 0.005
      if (!changed) {
        return { binding: b, changed: false, synced: false, message: '售价没有变化，无需改价' }
      }
      let synced = false
      if (syncPrice) {
        if (!b.on_sale) throw new Error('闲鱼商品当前为已下架状态，worker 不允许改价，请先在闲鱼上架后再改；本次未保存')
        await cli.itemUpdate(id, { price: String(price) })
        synced = true
      }
      const updated = store.updateBinding(id, {
        salePrice: price, costPrice: cost, profit, appliedCost: cost,
      })
      store.addPriceHistory({
        gid: b.gid, itemId: id, oldCost: applied, newCost: cost,
        oldSale, newSale: price, oldProfit: round2(oldSale - applied), newProfit: profit, reason: 'manual',
      })
      store.addEvent({ kind: 'price_manual', gid: b.gid, message: `手动改价 ${id}：${oldSale} → ${price}${synced ? '（已同步闲鱼）' : '（仅本地）'}` })
      return { binding: updated, changed: true, synced, oldSale, salePrice: price, profit, message: synced ? `已同步闲鱼售价：${oldSale} → ${price}` : `仅本地保存售价：${oldSale} → ${price}` }
    },

    /** 检查站内状态，自动下架已失效的闲鱼商品。 */
    async syncOffline({ confirm = false } = {}) {
      const bindings = store.listBindings().filter((b) => b.enabled && b.on_sale)
      const toOffline = []
      for (const b of bindings) {
        const g = store.getGoods(b.gid)
        if (g && (Number(g.state) !== 1 || Number(g.stock_price) <= 0)) toOffline.push(b)
      }
      if (!confirm) return { preview: toOffline.map((b) => ({ itemId: b.xianyu_item_id, gid: b.gid, name: b.goods_name })), needsConfirm: true }
      const done = []
      for (const b of toOffline) {
        try {
          await cli.itemOffline(b.xianyu_item_id)
          store.updateBinding(b.xianyu_item_id, { onSale: 0 })
          store.addEvent({ kind: 'auto_offline', gid: b.gid, message: `站内下架/无货，已自动下架闲鱼 ${b.xianyu_item_id}` })
          done.push(b.xianyu_item_id)
        } catch (err) {
          store.addEvent({ kind: 'auto_offline_failed', gid: b.gid, message: `${b.xianyu_item_id}: ${String(err?.message || err)}` })
        }
      }
      return { offlined: done }
    },
  }
}


