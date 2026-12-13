// 发布前规则闸门 + 平台载荷。钉的是参考实现踩过的坑：
//   1. 描述上限发布 1500 / 编辑 5000（沿用发布上限会卡死老商品）
//   2. 分类解析失败绝不静默兜底
//   3. 编辑时不回传快照会丢运费模板 / 把库存 0 翻成 1
//   4. gps 是「纬度,经度」
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  preflightDraft, estimateFee, DESC_MAX_PUBLISH, DESC_MAX_EDIT, TITLE_MAX_FALLBACK,
} from '../lib/preflight.js'
import {
  canPublish, isPublished, newDraftKey, buildPublishPayload, buildLabelExtList,
  itemPostFee, itemAddr, itemRights, mergeEditPayload, summarizeItemDetail,
} from '../lib/draft.js'

const goodDraft = {
  title: '正常标题',
  desc: '正常描述',
  price: '1.99',
  delivery: '无需邮寄',
  cat_id: '50023914',
  cat_name: '电子资料',
  channel_cat_id: '202036301',
  tb_cat_id: '',
  images: JSON.stringify(['a.png']),
  cardCount: 3,
  service_id: 1,
  min_price: 180,
}

const codes = (r) => r.blocking.map((x) => x.code)
const warns = (r) => r.warning.map((x) => x.code)

// ---------------- 预检 ----------------

test('齐全的草稿通过，且不带任何 blocking', () => {
  const r = preflightDraft({ draft: goodDraft })
  assert.equal(r.ok, true)
  assert.deepEqual(r.blocking, [])
})

test('描述上限：发布 1500，编辑放宽到 5000', () => {
  const long = 'x'.repeat(2000)
  const pub = preflightDraft({ draft: { ...goodDraft, desc: long } })
  assert.ok(codes(pub).includes('desc.too_long'), '发布时 2000 字必须拦')

  const edit = preflightDraft({ draft: { ...goodDraft, desc: long }, editing: true })
  assert.equal(edit.ok, true, `编辑时 ${DESC_MAX_EDIT} 以内必须放行，否则老商品永远存不了`)

  const tooLongEvenForEdit = preflightDraft({ draft: { ...goodDraft, desc: 'x'.repeat(5001) }, editing: true })
  assert.ok(codes(tooLongEvenForEdit).includes('desc.too_long'))
})

test('描述上限常量没被写反', () => {
  assert.equal(DESC_MAX_PUBLISH, 1500)
  assert.equal(DESC_MAX_EDIT, 5000)
})

test('标题上限：传了权威值就用权威值，没传退 30', () => {
  const t = '标'.repeat(40)
  assert.ok(codes(preflightDraft({ draft: { ...goodDraft, title: t } })).includes('title.too_long'))
  assert.equal(
    preflightDraft({ draft: { ...goodDraft, title: t }, titleMax: 60 }).ok,
    true,
    '权威上限 60 时 40 字必须放行',
  )
  assert.equal(TITLE_MAX_FALLBACK, 30)
})

test('标题超限不静默截断——只报错', () => {
  const t = '标'.repeat(99)
  const r = preflightDraft({ draft: { ...goodDraft, title: t } })
  assert.ok(r.blocking.some((b) => b.code === 'title.too_long' && /99/.test(b.message)))
})

test('原价低于售价必须拦（两家参考实现都漏了这条）', () => {
  const r = preflightDraft({ draft: { ...goodDraft, price: '100', original_price: '1' } })
  assert.ok(codes(r).includes('price.original_below'))
})

test('原价高于售价放行', () => {
  assert.equal(preflightDraft({ draft: { ...goodDraft, price: '1.99', original_price: '2.99' } }).ok, true)
})

test('价格格式：三位小数 / 非数字都拦', () => {
  assert.ok(codes(preflightDraft({ draft: { ...goodDraft, price: '1.999' } })).includes('price.invalid'))
  assert.ok(codes(preflightDraft({ draft: { ...goodDraft, price: 'abc' } })).includes('price.invalid'))
})

test('分类未确定是 blocking，绝不放行到「随便挑一个类目」', () => {
  const r = preflightDraft({ draft: { ...goodDraft, cat_name: '' } })
  assert.ok(codes(r).includes('cat.unresolved'))
  assert.equal(r.ok, false)
})

test('图片：0 张、10 张、非图片后缀都要拦', () => {
  assert.ok(codes(preflightDraft({ draft: { ...goodDraft, images: '[]' } })).includes('images.none'))
  const ten = JSON.stringify(Array.from({ length: 10 }, (_, i) => `p${i}.png`))
  assert.ok(codes(preflightDraft({ draft: { ...goodDraft, images: ten } })).includes('images.too_many'))
  assert.ok(codes(preflightDraft({ draft: { ...goodDraft, images: '["a.pdf"]' } })).includes('images.unreadable'))
})

test('一口价必须填运费，且不能超 1000', () => {
  assert.ok(codes(preflightDraft({ draft: { ...goodDraft, delivery: '一口价' } })).includes('delivery.post_missing'))
  assert.ok(codes(preflightDraft({ draft: { ...goodDraft, delivery: '一口价', post_price: '1200' } }))
    .includes('delivery.post_invalid'))
  assert.equal(preflightDraft({ draft: { ...goodDraft, delivery: '一口价', post_price: '8' } }).ok, true)
})

test('gps 是纬度,经度：顺序反了（纬度写进经度位）要拦', () => {
  const ok = preflightDraft({ draft: { ...goodDraft, addr_json: JSON.stringify({ gps: '30.6,104.2' }) } })
  assert.equal(ok.ok, true)
  const bad = preflightDraft({ draft: { ...goodDraft, addr_json: JSON.stringify({ gps: '104.2,200.6' }) } })
  assert.ok(codes(bad).includes('location.invalid'), '经度 200 越界必须拦')
})

test('账号能力未确认 → blocking', () => {
  const r = preflightDraft({ draft: goodDraft, account: { capabilityKnown: false } })
  assert.ok(codes(r).includes('capability.unknown'))
})

test('普通卖家选运费模板 → blocking', () => {
  const r = preflightDraft({ draft: { ...goodDraft, delivery: '运费模板' }, account: { isFishShop: false } })
  assert.ok(codes(r).includes('delivery.template_unsupported'))
})

test('缺客服 / 缺底线 / 缺卡券只 warn，不拦发布', () => {
  const r = preflightDraft({ draft: { ...goodDraft, service_id: 0, min_price: 0, cardCount: 0 } })
  assert.equal(r.ok, true, '三项缺失不能阻止发布')
  assert.deepEqual(warns(r).sort(), ['card.none', 'service.unbound', 'trade.floor_missing'])
})

test('服务费与到手价：费率可覆盖，最高封顶', () => {
  const a = estimateFee({ price: '1.99', percent: 0.006 })
  assert.equal(a.fee, 0.01)
  assert.equal(a.net, 1.98)

  const capped = estimateFee({ price: 100000, percent: 0.006, maxCommission: 60 })
  assert.equal(capped.fee, 60, '服务费必须封顶')

  const shop = estimateFee({ price: 100, percent: 0.016 })
  assert.equal(shop.fee, 1.6, '鱼小铺 1.6% 要走同一个函数')
})

// ---------------- 状态机 ----------------

test('状态机：unknown 不能重发，submitted 不能重发，failed 可以', () => {
  assert.equal(canPublish('draft'), true)
  assert.equal(canPublish('failed'), true)
  assert.equal(canPublish('unknown'), false, '结果未知绝不能自动重试')
  assert.equal(canPublish('submitted'), false)
  assert.equal(canPublish('publishing'), false)
  assert.equal(isPublished('submitted'), true)
})

test('幂等键每次都不同，不用时间戳单独当键', () => {
  const keys = new Set(Array.from({ length: 50 }, () => newDraftKey()))
  assert.equal(keys.size, 50)
})

// ---------------- 平台载荷 ----------------

test('发布载荷：价格转分、首图 major、标题描述分离', () => {
  const p = buildPublishPayload({
    draft: { ...goodDraft, price: '1.99', original_price: '2.99', draft_key: 'K1' },
    images: ['https://cdn/1.jpg', 'https://cdn/2.jpg'],
  })
  assert.equal(p.itemPriceDTO.priceInCent, '199')
  assert.equal(p.itemPriceDTO.origPriceInCent, '299')
  assert.equal(p.imageInfoDOList[0].major, true)
  assert.equal(p.imageInfoDOList[1].major, false)
  assert.equal(p.itemTextDTO.titleDescSeparate, true)
  assert.equal(p.uniqueCode, 'K1', 'uniqueCode 必须来自草稿的 draft_key')
})

test('发布载荷：无需邮寄是 supportFreight:false（对齐抓包，不是 true + templateId 0）', () => {
  const fee = itemPostFee({ delivery: '无需邮寄' })
  assert.equal(fee.supportFreight, false)
  assert.equal(fee.onlyTakeSelf, false)
  assert.equal(fee.templateId, undefined, '无需邮寄不该带 templateId')
})

test('发布载荷：四种运费方式形态正确', () => {
  assert.deepEqual(itemPostFee({ delivery: '包邮' }), { canFreeShipping: true, supportFreight: true, onlyTakeSelf: false })
  const fixed = itemPostFee({ delivery: '一口价', post_price: '8' })
  assert.equal(fixed.postPriceInCent, '800')
  assert.equal(fixed.templateId, '0')
  const distance = itemPostFee({ delivery: '按距离计费' })
  assert.equal(distance.templateId, '-100')
  assert.equal(distance.supportFreight, true)
})

test('支持自提是独立开关，四种方式都生效', () => {
  for (const delivery of ['包邮', '按距离计费', '一口价', '无需邮寄', '运费模板']) {
    assert.equal(itemPostFee({ delivery, pickup: true }).onlyTakeSelf, true, `${delivery} 的 onlyTakeSelf`)
  }
})

test('编辑：运费没动就整块回传快照，不丢真实模板 ID', () => {
  const snapshot = { itemPostFeeDTO: { canFreeShipping: false, supportFreight: true, onlyTakeSelf: false, templateId: '12345' } }
  const fee = itemPostFee({ delivery: '包邮' }, snapshot)
  assert.equal(fee.templateId, '12345', '重建会丢卖家在 App 里配的模板')
})

test('编辑：只切自提时保留快照其余字段', () => {
  const snapshot = { itemPostFeeDTO: { canFreeShipping: false, supportFreight: true, onlyTakeSelf: false, templateId: '12345' } }
  const fee = itemPostFee({ delivery: '包邮', pickup: true }, snapshot)
  assert.equal(fee.templateId, '12345')
  assert.equal(fee.onlyTakeSelf, true)
})

test('编辑：用户真改了运费才重建', () => {
  const snapshot = { itemPostFeeDTO: { templateId: '12345', supportFreight: true } }
  const fee = itemPostFee({ delivery: '无需邮寄', postFeeTouched: true }, snapshot)
  assert.equal(fee.templateId, undefined, '用户主动改了就按新方式重建')
  assert.equal(fee.supportFreight, false)
})

test('编辑：所在地没动就用快照', () => {
  const snapshot = { itemAddrDTO: { city: '成都', gps: '30.6,104.2' } }
  assert.deepEqual(itemAddr({ addr_json: '{"city":"北京"}' }, snapshot), snapshot.itemAddrDTO)
})

test('服务承诺：发布三项全关；编辑回传快照', () => {
  const pub = itemRights(null)
  assert.equal(pub.length, 3)
  assert.ok(pub.every((x) => x.enable === false))
  assert.deepEqual(pub.map((x) => x.serviceCode).sort(),
    ['FAST_DELIVERY_24_HOUR', 'FAST_DELIVERY_48_HOUR', 'NONCONFORMITY_FREE_REFUND'])

  const snap = [{ enable: true, serviceCode: 'FAST_DELIVERY_24_HOUR' }]
  assert.deepEqual(itemRights({ userRightsProtocols: snap }), snap, '不能把卖家已开的关掉')
})

test('类目属性卡：分类卡用 -10000，动态属性各自成卡', () => {
  const labels = buildLabelExtList({
    cat_name: '电子资料', channel_cat_id: '202036301', tb_cat_id: '',
    attributes_json: JSON.stringify([{ property_id: '99', property_name: '成色', value_name: '全新' }]),
  })
  assert.equal(labels[0].propertyId, '-10000')
  assert.equal(labels[0].properties, '-10000##分类:202036301##电子资料')
  assert.equal(labels[1].propertyId, '99')
  assert.equal(labels[1].valueName, '全新')
})

test('类目属性：缺 property_id 或值名的残卡不提交', () => {
  const labels = buildLabelExtList({
    cat_name: 'X', channel_cat_id: '1',
    attributes_json: JSON.stringify([{ property_name: '成色' }, { property_id: '9', property_name: '品牌' }]),
  })
  assert.equal(labels.length, 1, '残缺属性会被平台拒，宁可不发')
})

test('编辑载荷：已下架商品直接拒绝，防止静默重新上架', () => {
  assert.throws(
    () => mergeEditPayload({ itemId: '1', itemStatus: '1' }),
    (err) => err.code === 'ITEM_NOT_ONLINE',
  )
  assert.throws(() => mergeEditPayload({ itemId: '1' }), (err) => err.code === 'ITEM_NOT_ONLINE')
})

test('编辑载荷：库存原样回传，0 保持 0', () => {
  const snap = { itemId: '1', itemStatus: '0', quantity: '0' }
  const out = mergeEditPayload(snap, { quantity: 0 })
  assert.equal(out.quantity, '0', '售罄商品的 0 不能被改成 1')
})

test('编辑载荷：titleDescSeparate 由快照决定，不猜', () => {
  const snap = { itemId: '1', itemStatus: '0', itemTextDTO: { title: 'T', desc: 'T 正文', titleDescSeparate: false } }
  const out = mergeEditPayload(snap, { itemTextDTO: { title: 'T2' } })
  assert.equal(out.itemTextDTO.titleDescSeparate, false, '不能按「描述是否以标题开头」去猜')
  assert.equal(out.itemTextDTO.desc, 'T 正文', '没改的正文必须保留')
  assert.equal(out.itemTextDTO.title, 'T2')
})

test('编辑载荷：没传的字段全部沿用快照', () => {
  const snap = {
    itemId: '1', itemStatus: '0', quantity: '3',
    itemCatDTO: { catId: '9', catName: 'X' },
    itemPostFeeDTO: { templateId: '777' },
  }
  const out = mergeEditPayload(snap, { itemPriceDTO: { priceInCent: '500' } })
  assert.deepEqual(out.itemCatDTO, { catId: '9', catName: 'X' })
  assert.equal(out.itemPostFeeDTO.templateId, '777')
})

// ---------------- 平台详情摘要 ----------------

test('详情摘要：抽展示要用的字段，不把原始报文留下来', () => {
  const s = summarizeItemDetail({
    data: {
      itemDO: {
        itemId: '1102185571607', title: '蓝色大肥鱼表情包', desc: '拍下自动发货',
        soldPrice: '0.99', originalPrice: '10', itemStatusStr: '在售', itemStatus: '0',
        quantity: '99', wantCnt: '212', browseCnt: '1200', collectCnt: '8',
        catId: '50023914', catName: '电子资料',
        imageInfos: [{ url: 'https://cdn/1.jpg' }, { url: 'https://cdn/2.jpg' }],
      },
      sellerDO: { nick: '突突向前冲', publishCity: '成都' },
      someSecret: '不该出现',
    },
  })
  assert.equal(s.itemId, '1102185571607')
  assert.equal(s.statusCode, '0')
  assert.equal(s.wantCount, 212)
  assert.equal(s.browseCount, 1200)
  assert.equal(s.images.length, 2)
  assert.equal(s.sellerNick, '突突向前冲')
  assert.equal(s.someSecret, undefined, '原始报文里别的东西不能被带进来')
})