// 草稿账本 + 商品配置乐观锁。钉的是三件事：
//   1. claimDraft 的 CAS：连点两次只有一个能抢到
//   2. 失败/未知状态**真的落库**（参考实现的 failed 永远是空的）
//   3. updateItem 的版本冲突：后写的一方失败而不是静默覆盖
import test from 'node:test'
import assert from 'node:assert/strict'
import { createStore } from '../lib/db.js'

const ACC = 'acc-1'

// 用内存库：文件库在 Windows 上句柄没释放时 rm 会 EPERM，和被测逻辑无关。
function withStore(fn) {
  const store = createStore(':memory:')
  try {
    return fn(store)
  } finally {
    try { store.db?.close?.() } catch { /* ignore */ }
  }
}

const baseDraft = {
  title: '测试商品',
  desc: '描述',
  price: '1.99',
  delivery: '无需邮寄',
  cat_id: '50023914',
  cat_name: '电子资料',
  channel_cat_id: '202036301',
}

test('建草稿：返回 id + draft 状态，draft_key 就是幂等键', () => {
  withStore((store) => {
    const { id, status } = store.saveDraft({ accountId: ACC, ...baseDraft })
    assert.ok(id > 0)
    assert.equal(status, 'draft')
    const row = store.getDraft(id)
    assert.equal(row.title, '测试商品')
    assert.equal(row.status, 'draft')
    assert.ok(row.draft_key, 'draft_key 必须落库')
    assert.equal(row.draft_key, row.unique_code)
  })
})

test('建草稿：显式传 draftKey 时原样使用（跨进程重试同一个键）', () => {
  withStore((store) => {
    const { id } = store.saveDraft({ accountId: ACC, ...baseDraft, draftKey: 'fixed-key-1' })
    assert.equal(store.getDraft(id).draft_key, 'fixed-key-1')
  })
})

test('改草稿：只覆盖传了的字段，没传的保持原值', () => {
  withStore((store) => {
    const { id } = store.saveDraft({ accountId: ACC, ...baseDraft })
    store.saveDraft({ id, price: '9.90' })
    const row = store.getDraft(id)
    assert.equal(row.price, '9.90')
    assert.equal(row.title, '测试商品', '没传的字段不能被清空')
    assert.equal(row.cat_id, '50023914')
  })
})

test('claimDraft：连点两次只有第一次抢到', () => {
  withStore((store) => {
    const { id } = store.saveDraft({ accountId: ACC, ...baseDraft })
    assert.equal(store.claimDraft(id), true, '第一次必须抢到')
    assert.equal(store.claimDraft(id), false, '第二次必须抢不到')
    assert.equal(store.getDraft(id).status, 'publishing')
    assert.equal(store.getDraft(id).attempts, 1, '只有抢到的那次算一次尝试')
  })
})

test('claimDraft：failed 允许重试，submitted 不允许', () => {
  withStore((store) => {
    const { id } = store.saveDraft({ accountId: ACC, ...baseDraft })
    store.claimDraft(id)
    store.markDraftFailed(id, { code: 'E', message: '图片挂了' })
    assert.equal(store.claimDraft(id), true, 'failed 可以重试')
    store.markDraftSubmitted(id, { itemId: '999', redirectUrl: 'fleamarket://x' })
    assert.equal(store.claimDraft(id), false, 'submitted 不能再发')
  })
})

test('失败必须落库：状态和原因都留下来', () => {
  withStore((store) => {
    const { id } = store.saveDraft({ accountId: ACC, ...baseDraft })
    store.claimDraft(id)
    store.markDraftFailed(id, { code: 'IMAGE_UPLOAD_FAILED', message: '第 2 张图片上传失败' })
    const row = store.getDraft(id)
    assert.equal(row.status, 'failed')
    assert.match(row.error, /第 2 张图片上传失败/, '错误原因要能显示给用户')
    assert.ok(store.listDrafts({ accountId: ACC, status: 'failed' }).some((d) => d.id === id))
  })
})

test('unknown 不能自动重试，但可以人工确认为已提交', () => {
  withStore((store) => {
    const { id } = store.saveDraft({ accountId: ACC, ...baseDraft })
    store.claimDraft(id)
    store.markDraftUnknown(id, { code: 'TIMEOUT', message: '请求超时' })
    assert.equal(store.getDraft(id).status, 'unknown')
    assert.equal(store.claimDraft(id), false, 'unknown 绝不能重发——可能已经发出去了')
    store.resolveDraftUnknown(id, { itemId: '1102185571607' })
    const row = store.getDraft(id)
    assert.equal(row.status, 'submitted')
    assert.equal(row.item_id, '1102185571607')
  })
})

test('submitted 的草稿不许删；其余可以', () => {
  withStore((store) => {
    const a = store.saveDraft({ accountId: ACC, ...baseDraft }).id
    const b = store.saveDraft({ accountId: ACC, ...baseDraft }).id
    store.claimDraft(b)
    store.markDraftSubmitted(b, { itemId: '1' })
    assert.equal(store.deleteDraft(a), true)
    assert.equal(store.deleteDraft(b), false, '发出去过的记录要留账')
  })
})

test('图片回执可续传：存进去能原样读出来', () => {
  withStore((store) => {
    const { id } = store.saveDraft({ accountId: ACC, ...baseDraft })
    const receipts = [
      { local: 'a.png', url: 'https://cdn/a.jpg', width: 800, height: 800 },
      { local: 'b.png', url: 'https://cdn/b.jpg', width: 640, height: 640 },
    ]
    store.saveDraftReceipts(id, receipts)
    assert.deepEqual(JSON.parse(store.getDraft(id).image_receipts), receipts)
  })
})

test('草稿按账号隔离，没绑账号一律读不到', () => {
  withStore((store) => {
    store.saveDraft({ accountId: ACC, ...baseDraft })
    assert.equal(store.listDrafts({ accountId: 'acc-2' }).length, 0)
    assert.equal(store.listDrafts({ accountId: '' }).length, 0, '未登录不能读到任何草稿')
  })
})

test('updateItem：一次提交客服 / 底线 / 技能 / 网盘，不再分四个接口', () => {
  withStore((store) => {
    const r = store.updateItem({
      itemId: 'item-1',
      accountId: ACC,
      patch: {
        title: '测试', serviceId: 3, minPrice: 180, maxDiscount: 19,
        skills: 'xianyu-customer-service', aiEnabled: true,
        netdiskPath: 'a/b.zip', netdiskProvider: 'quark',
      },
    })
    assert.equal(r.changed, 1)
    const it = store.getItem('item-1', ACC)
    assert.equal(it.service_id, 3)
    assert.equal(it.min_price, 180)
    assert.equal(it.max_discount, 19)
    assert.equal(it.netdisk_provider, 'quark')
    assert.equal(it.ai_enabled, 1)
  })
})

test('updateItem：只改一个字段，其它字段不受影响', () => {
  withStore((store) => {
    store.updateItem({ itemId: 'i', accountId: ACC, patch: { serviceId: 5, minPrice: 100 } })
    store.updateItem({ itemId: 'i', accountId: ACC, patch: { minPrice: 200 } })
    const it = store.getItem('i', ACC)
    assert.equal(it.service_id, 5, '只改底线不能把客服冲掉')
    assert.equal(it.min_price, 200)
  })
})

test('updateItem：版本对不上抛 VERSION_CONFLICT，不静默覆盖', () => {
  withStore((store) => {
    const first = store.updateItem({ itemId: 'v', accountId: ACC, patch: { title: 'A' }, expectVersion: 1 })
    assert.equal(first.version, 2)
    assert.throws(
      () => store.updateItem({ itemId: 'v', accountId: ACC, patch: { title: 'B' }, expectVersion: 1 }),
      (err) => err.code === 'VERSION_CONFLICT',
    )
    assert.equal(store.getItem('v', ACC).title, 'A', '冲突时前一次写入必须保住')
    // 拿对版本就能写
    store.updateItem({ itemId: 'v', accountId: ACC, patch: { title: 'C' }, expectVersion: 2 })
    assert.equal(store.getItem('v', ACC).title, 'C')
  })
})

test('商品详情缓存：存进去读回来带 cached 标记，坏数据当没缓存', () => {
  withStore((store) => {
    assert.equal(store.getItemDetail('x'), null)
    store.saveItemDetail({ itemId: 'x', accountId: ACC, payload: JSON.stringify({ title: 'T' }) })
    const hit = store.getItemDetail('x')
    assert.equal(hit.title, 'T')
    assert.equal(hit.cached, true)
    store.db.prepare('UPDATE item_detail_cache SET payload = ? WHERE item_id = ?').run('{坏 JSON', 'x')
    assert.equal(store.getItemDetail('x'), null, '缓存坏了要当没有，不能抛')
  })
})

test('item_drafts 补列都在：编辑要用的快照列不能缺', () => {
  withStore((store) => {
    const { id } = store.saveDraft({ accountId: ACC, ...baseDraft })
    store.saveDraft({
      id,
      post_fee_json: { templateId: '-100', canFreeShipping: false },
      addr_json: { gps: '30.6,104.2', city: '成都' },
      rights_json: [{ enable: true, serviceCode: 'FAST_DELIVERY_24_HOUR' }],
      attributes_json: [{ property_id: '1', property_name: '成色', value_name: '全新' }],
      quantity: 0,
    })
    const row = store.getDraft(id)
    assert.equal(JSON.parse(row.post_fee_json).templateId, '-100')
    assert.equal(JSON.parse(row.addr_json).city, '成都')
    assert.equal(JSON.parse(row.rights_json)[0].enable, true)
    assert.equal(JSON.parse(row.attributes_json)[0].value_name, '全新')
    assert.equal(row.quantity, 0, '售罄商品库存就是 0，不能被改成 1')
  })
})