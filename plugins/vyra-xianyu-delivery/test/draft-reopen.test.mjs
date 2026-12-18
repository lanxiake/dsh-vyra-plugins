// 草稿：存得下，也要能重新打开继续编辑。
//
// 现场问题：草稿能自动保存（列表里看得见），但点击草稿卡片会走 ProductDialog，
// 而 ProductDialog 要的是真实 itemId——草稿还没有 itemId，于是查一个不存在的商品，
// 表现为「点了草稿没反应 / 报错」。这条路径必须钉死。
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { createStore } from '../lib/db.js'

const indexSrc = readFileSync(new URL('../index.js', import.meta.url), 'utf8')
const clientSrc = readFileSync(new URL('../client.js', import.meta.url), 'utf8')

const ACC = 'acc-draft'

// 用内存库：文件库在 Windows 上句柄没释放时 rm 会 EPERM，和被测逻辑无关。
function withStore(fn) {
  const store = createStore(':memory:')
  try {
    return fn(store)
  } finally {
    try { store.db?.close?.() } catch { /* ignore */ }
  }
}

test('draftDetail 要的全部字段草稿里都有', () => {
  withStore((store) => {
    const { id } = store.saveDraft({
      accountId: ACC,
      title: '新款素材包',
      desc: '一段描述',
      images: ['C:/a.png', 'C:/b.png'],
      price: '9.90',
      original_price: '19.90',
      delivery: '包邮',
      cat_id: '1',
      cat_name: 'AI多模态内容创作',
      channel_cat_id: '2',
      tb_cat_id: '3',
    })
    const row = store.getDraft(id)
    assert.equal(row.title, '新款素材包')
    assert.equal(row.desc, '一段描述')
    assert.equal(row.price, '9.90')
    assert.equal(row.delivery, '包邮')
    assert.equal(row.cat_name, 'AI多模态内容创作')
    // images 在库里是 JSON 字符串，面板要用数组
    assert.deepEqual(JSON.parse(row.images), ['C:/a.png', 'C:/b.png'])
  })
})

test('改草稿只覆盖传了的字段，没传的保持原值', () => {
  // 恢复后用户只改了价格再存：图和分类不能被清空。
  withStore((store) => {
    const { id } = store.saveDraft({ accountId: ACC, title: 'A', desc: 'D', images: ['C:/a.png'], cat_id: '1' })
    store.saveDraft({ id, price: '9.90' })
    const row = store.getDraft(id)
    assert.equal(row.price, '9.90')
    assert.equal(row.title, 'A')
    assert.deepEqual(JSON.parse(row.images), ['C:/a.png'])
  })
})

test('draftDetail 做了账号校验（退出登录后拿 id 读不到）', () => {
  // store.getDraft 按 id 直查、不校验归属；index.js 那边必须自己拦。
  assert.match(
    indexSrc,
    /String\(row\.account_id \|\| ''\) !== String\(account\(\)\)/,
    'draftDetail 必须比对 account_id，否则退出登录后拿 id 就能读别人草稿正文',
  )
})

test('PublishDialog 支持从草稿恢复，且续用同一条草稿', () => {
  // 续用 id 是关键：不续用的话每次保存都 INSERT，同一个草稿会变成一堆副本。
  assert.match(clientSrc, /function PublishDialog\(\{ onClose, onPublished, onNotice, draftId = 0 \}\)/)
  assert.match(clientSrc, /op: 'draftDetail'/)
  assert.match(clientSrc, /saveRef\.current\.id = Number\(d\.id\) \|\| 0/)
})

test('恢复草稿只覆盖草稿里有的字段', () => {
  // 老草稿缺某个键时不能把界面上的内容清成空串。
  assert.match(clientSrc, /setF\(\(cur\) => \(\{ \.\.\.cur, \.\.\.fx \}\)\)/)
})

test('saveRef 声明在恢复 effect 之前（否则 TDZ 一挂就抛）', () => {
  const refAt = clientSrc.indexOf('const saveRef = useRef')
  const restoreAt = clientSrc.indexOf('const [restoring')
  assert.ok(refAt > 0 && restoreAt > 0, '两个都该在 PublishDialog 里')
  assert.ok(refAt < restoreAt, 'saveRef 必须在前面声明')
})

test('点草稿卡片走草稿分支，不落到要 itemId 的 ProductDialog', () => {
  assert.match(clientSrc, /row\.kind === 'draft' && row\.draftId/)
  assert.match(clientSrc, /productOpen\.kind === 'draft' \? productOpen\.draftId : 0/)
  // ProductDialog 必须明确排除草稿，否则两个对话框同时挂载、抢同一份 state
  assert.match(clientSrc, /productOpen\.kind !== 'draft' \? h\(ProductDialog/)
})

test('草稿行在列表里带 draftId（没有它前端认不出这是草稿）', () => {
  assert.match(indexSrc, /kind: 'draft'/)
  assert.match(indexSrc, /draftId: d\.id/)
})
