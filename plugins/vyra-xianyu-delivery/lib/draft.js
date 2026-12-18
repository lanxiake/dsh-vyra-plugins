// 发布状态机与平台载荷。
//
// 两件事都放在这里，因为它们是同一件事的两面：
//   1. 状态怎么流转（draft → publishing → submitted | failed | unknown）
//   2. 提交给闲鱼的 payload 长什么样
//
// 纯函数：不碰 store、不发网络，测试能直接钉。

export const DRAFT_STATUS = {
  DRAFT: 'draft',
  PUBLISHING: 'publishing',
  SUBMITTED: 'submitted',
  FAILED: 'failed',
  UNKNOWN: 'unknown',
  ARCHIVED: 'archived',
}

/**
 * 平台 itemStatus。
 *
 * 实测到的全部取值：
 *   '0'  在售
 *   '1'  下架（很早以前的观察，仍然认）
 *   '-1' 已删除（走 com.taobao.idle.item.delete 之后就是这个）
 *   '-2' 已下架（走 seller.pc.item.batch.offline 之后实测得到，2026-12-11 真机验证）
 *
 * 两个「下架」值都要认：不同接口写下去的值不一样，只认一个就会出现
 * 「下架成功了面板还显示在售」。判断一律走 isItemOnline / isItemGone，别直接比字面量。
 */
export const ITEM_STATUS = { ONLINE: '0', OFFLINE: '1', OFFLINE_ALT: '-2', DELETED: '-1' }

/** 只有 '0' 才允许走编辑链路；任何非在售状态编辑都会让它静默重新上架。 */
export function isItemOnline(status) {
  return String(status ?? '') === ITEM_STATUS.ONLINE
}

/** 商品还能不能在平台上重新上架（下架 ≠ 删除）。 */
export function isItemDelisted(status) {
  const s = String(status ?? '')
  return s === ITEM_STATUS.OFFLINE || s === ITEM_STATUS.OFFLINE_ALT
}

export const DRAFT_STATUS_TEXT = {
  draft: '草稿',
  publishing: '提交中',
  submitted: '已提交（待审核）',
  failed: '发布失败',
  unknown: '结果未知',
  archived: '已归档',
}

/** 已经真正落到闲鱼上的状态：这些不能再当草稿发布。 */
export function isPublished(status) {
  return status === DRAFT_STATUS.SUBMITTED
}

/** 允许发起发布的状态。unknown 不在内——它可能已经发出去了。 */
export function canPublish(status) {
  return status === DRAFT_STATUS.DRAFT || status === DRAFT_STATUS.FAILED
}

/**
 * 幂等键：建草稿时生成一次，发布时原样带给平台。
 *
 * 参考实现用的是平台分类接口返回的 uniqueCode，或者每次现生成一个时间戳，
 * 那种「发出去就丢了」的码没法用来查「这一单发过没有」。
 */
export function newDraftKey() {
  return `d-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

/**
 * 发布后要提交给平台的全部字段。
 *
 * 关键规则来自「编辑必须回传快照」：
 *   价格/图片/运费/地址/服务承诺/库存 没改动就整块用平台快照，
 *   一旦重建就会丢掉卖家在 App 里配的运费模板、精确坐标、已开的服务承诺。
 *
 * @param {object} args
 * @param {object} args.draft    草稿行
 * @param {string[]} args.images 图片 CDN 地址（已上传），首图排第一
 * @param {object} [args.snapshot] 平台 editDetail 快照（编辑场景才给）
 * @returns {object} itemCatDTO / itemPostFeeDTO / itemAddrDTO / itemPriceDTO / userRightsProtocols 等
 */
export function buildPublishPayload({ draft = {}, images = [], snapshot = null } = {}) {
  const priceInCent = String(Math.round(Number(draft.price || 0) * 100))
  const origYuan = Number(draft.original_price || 0)
  const quantity = draft.quantity === undefined || draft.quantity === null || draft.quantity === ''
    ? 1
    : Math.max(0, Math.min(Math.trunc(Number(draft.quantity) || 0), 999999))

  const itemPriceDTO = { priceInCent }
  if (origYuan > 0) itemPriceDTO.origPriceInCent = String(Math.round(origYuan * 100))

  return {
    freebies: false,
    itemTypeStr: 'b',
    quantity: String(quantity),
    simpleItem: 'true',
    imageInfoDOList: images.map((url, index) => ({
      extraInfo: { isH: 'false', isT: 'false', raw: 'false' },
      isQrCode: false,
      url,
      heightSize: 800,
      widthSize: 800,
      major: index === 0,
      type: 0,
      status: 'done',
    })),
    itemTextDTO: {
      desc: String(draft.desc ?? ''),
      title: String(draft.title ?? ''),
      // 我们走接口，标题描述分离；编辑时由快照决定（见 mergeEditPayload）。
      titleDescSeparate: true,
    },
    itemLabelExtList: buildLabelExtList(draft),
    itemPriceDTO,
    userRightsProtocols: itemRights(snapshot),
    itemPostFeeDTO: itemPostFee(draft, snapshot),
    itemAddrDTO: itemAddr(draft, snapshot),
    defaultPrice: Number(draft.price || 0) <= 0,
    itemCatDTO: {
      catId: String(draft.cat_id ?? ''),
      catName: String(draft.cat_name ?? ''),
      channelCatId: String(draft.channel_cat_id ?? ''),
      tbCatId: String(draft.tb_cat_id ?? ''),
      ...(draft.leaf_id ? { leafId: String(draft.leaf_id) } : {}),
    },
    uniqueCode: String(draft.draft_key || draft.unique_code || newDraftKey()),
    sourceId: 'pcMainPublish',
    bizcode: 'pcMainPublish',
    publishScene: 'pcMainPublish',
  }
}

/** 分类卡 + 动态类目属性。-10000 是分类卡的固定 propertyId，平台格式。 */
export function buildLabelExtList(draft = {}) {
  const catName = String(draft.cat_name ?? '')
  const channelId = String(draft.channel_cat_id ?? '')
  const labels = [{
    channelCateName: catName,
    valueId: null,
    channelCateId: channelId,
    valueName: null,
    tbCatId: String(draft.tb_cat_id ?? '') || null,
    subPropertyId: null,
    labelType: 'common',
    subValueId: null,
    labelId: null,
    propertyName: '分类',
    isUserClick: '0',
    isUserCancel: null,
    from: 'newPublishChoice',
    propertyId: '-10000',
    labelFrom: 'newPublish',
    text: catName,
    properties: `-10000##分类:${channelId}##${catName}`,
  }]
  for (const attr of safeJson(draft.attributes_json, [])) {
    const propertyId = String(attr?.property_id ?? '')
    const propertyName = String(attr?.property_name ?? '')
    const valueName = String(attr?.value_name ?? attr?.text ?? '')
    if (!propertyId || !propertyName || !valueName || propertyName === '分类') continue
    labels.push({
      channelCateName: catName, valueId: String(attr?.value_id ?? ''), channelCateId: channelId,
      valueName, tbCatId: String(draft.tb_cat_id ?? '') || null, subPropertyId: null,
      labelType: 'common', subValueId: null, labelId: null, propertyName,
      isUserClick: '1', isUserCancel: null, from: 'newPublishChoice', propertyId,
      labelFrom: 'newPublish', text: valueName,
      properties: String(attr?.properties ?? '') || `${propertyId}##${propertyName}:${attr?.value_id ?? ''}##${valueName}`,
    })
  }
  return labels
}

/**
 * 运费。五种形态，字段值对齐抓包（真实成功发布的那一次）：
 * 无需邮寄是 supportFreight:false —— 早期版本发的是 true + templateId:'0'，和平台不一致。
 * onlyTakeSelf 是**独立开关**，和运费方式并列，不是某一种方式的从属字段。
 */
export function itemPostFee(draft = {}, snapshot = null) {
  const delivery = String(draft.delivery || '无需邮寄')
  const pickup = Boolean(draft.pickup)
  // 编辑时没碰运费相关字段 → 整块回传快照，否则会丢真实运费模板 ID。
  const snap = safeJson(snapshot?.itemPostFeeDTO, null)
  if (snap && draft.postFeeTouched !== true) {
    return pickup === Boolean(snap.onlyTakeSelf) ? snap : { ...snap, onlyTakeSelf: pickup }
  }
  switch (delivery) {
    case '包邮':
      return { canFreeShipping: true, supportFreight: true, onlyTakeSelf: pickup }
    case '按距离计费':
      return { canFreeShipping: false, supportFreight: true, onlyTakeSelf: pickup, templateId: '-100' }
    case '一口价':
      return {
        canFreeShipping: false, supportFreight: true, onlyTakeSelf: pickup,
        postPriceInCent: String(Math.round(Number(draft.post_price || 0) * 100)), templateId: '0',
      }
    case '运费模板':
      return { canFreeShipping: false, supportFreight: true, onlyTakeSelf: pickup, templateId: '-100' }
    case '无需邮寄':
    default:
      return { canFreeShipping: false, supportFreight: false, onlyTakeSelf: pickup }
  }
}

/** 所在地。gps 是「纬度,经度」——反了会定位到海里。 */
export function itemAddr(draft = {}, snapshot = null) {
  const snap = safeJson(snapshot?.itemAddrDTO, null)
  if (snap && draft.addrTouched !== true) return snap
  const own = safeJson(draft.addr_json, {})
  return Object.keys(own).length ? own : {}
}

/**
 * 服务承诺。发布时三项全关；编辑时整块回传快照，
 * 否则会把卖家已开的极速发货 / 不符包退悄悄关掉。
 */
export function itemRights(snapshot = null) {
  const snap = safeJson(snapshot?.userRightsProtocols, null)
  if (Array.isArray(snap) && snap.length) return snap
  return [
    { enable: false, serviceCode: 'FAST_DELIVERY_48_HOUR' },
    { enable: false, serviceCode: 'FAST_DELIVERY_24_HOUR' },
    { enable: false, serviceCode: 'NONCONFORMITY_FREE_REFUND' },
  ]
}

/**
 * 编辑 payload：在「从快照全量回写」的基础上，只覆盖用户真的改过的字段。
 *
 * 全量回写是为了保住没在表单里出现的字段（类目属性、优惠、买家可见的标签…）；
 * 只覆盖改过的，是为了不把 quantity 从 0 改成 1、不把标题内嵌描述改成分离式。
 *
 * @throws 如果快照不是在售状态——编辑会把它静默重新上架（实测 itemStatus 1→0）。
 */
export function mergeEditPayload(snapshot, overrides = {}) {
  const itemStatus = String(snapshot?.itemStatus ?? '')
  if (itemStatus !== ITEM_STATUS.ONLINE) {
    const err = new Error(
      `商品当前不是在售状态（itemStatus=${itemStatus || '缺失'}），`
      + '编辑会把已下架商品重新上架；请先上架或在闲鱼 App 内修改',
    )
    err.code = 'ITEM_NOT_ONLINE'
    throw err
  }
  const data = JSON.parse(JSON.stringify(snapshot || {}))
  data.itemId = String(snapshot.itemId || overrides.itemId || '')
  if (overrides.imageInfoDOList) data.imageInfoDOList = overrides.imageInfoDOList
  if (overrides.itemTextDTO) {
    // titleDescSeparate 由快照决定，绝不用「描述是否以标题开头」去猜——
    // 那会误删恰好重复标题的分离式商品正文。
    data.itemTextDTO = { ...(data.itemTextDTO || {}), ...overrides.itemTextDTO }
  }
  if (overrides.itemPriceDTO) data.itemPriceDTO = { ...(data.itemPriceDTO || {}), ...overrides.itemPriceDTO }
  if (overrides.itemPostFeeDTO) data.itemPostFeeDTO = overrides.itemPostFeeDTO
  if (overrides.itemAddrDTO) data.itemAddrDTO = overrides.itemAddrDTO
  if (overrides.quantity !== undefined) data.quantity = String(overrides.quantity)
  data.setdefault = undefined
  delete data.setdefault
  data.simpleItem = data.simpleItem ?? 'true'
  data.uniqueCode = String(overrides.uniqueCode || data.uniqueCode || newDraftKey())
  Object.assign(data, { sourceId: 'pcMainPublish', bizcode: 'pcMainPublish', publishScene: 'pcMainPublish' })
  return data
}

/**
 * 从平台详情里抽「给人看」的摘要，落 item_detail_cache。
 * 只留展示要用的，不存原始报文（里面有卖家 ID、GPS）。
 */
export function summarizeItemDetail(raw = {}) {
  const data = raw?.raw?.data || raw?.data || raw
  const item = data?.itemDO || {}
  const seller = data?.sellerDO || {}
  // 图片可能挂在 itemDO.imageInfos，也可能在别的层级；尽量多找几处，detail 页要展示全部。
  const imgList = item.imageInfos || data.imageInfos || item.images || []
  const images = Array.isArray(imgList)
    ? imgList.map((x) => (typeof x === 'string' ? x : (x?.url || x?.imageUrl || ''))).filter(Boolean)
    : []
  return {
    itemId: String(item.itemId || raw?.item_id || ''),
    title: String(item.title || ''),
    description: String(item.desc || ''),
    price: item.soldPrice === undefined || item.soldPrice === null ? '' : String(item.soldPrice),
    originalPrice: String(item.originalPrice || ''),
    status: String(item.itemStatusStr || ''),
    statusCode: String(item.itemStatus ?? ''),
    negotiable: item.defaultPrice === true,
    quantity: Number(item.quantity ?? 0) || 0,
    wantCount: Number(item.wantCnt ?? 0) || 0,
    browseCount: Number(item.browseCnt ?? 0) || 0,
    collectCount: Number(item.collectCnt ?? 0) || 0,
    categoryId: String(item.catId || ''),
    categoryName: String(item.catName || ''),
    sellerNick: String(seller.nick || seller.uniqueName || ''),
    sellerCity: String(seller.publishCity || seller.city || ''),
    images,
    fetchedAt: new Date().toISOString(),
  }
}

function safeJson(value, fallback) {
  if (value === null || value === undefined || value === '') return fallback
  if (typeof value !== 'string') return value
  try {
    return JSON.parse(value) ?? fallback
  } catch {
    return fallback
  }
}
