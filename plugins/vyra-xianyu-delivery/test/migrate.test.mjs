import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createStore } from '../lib/db.js'

const fresh = () => createStore(join(mkdtempSync(join(tmpdir(), 'xianyu-mig-')), 'data.sqlite'))

function seed(s) {
  const svc = s.saveService({ name: '网盘客服', systemPrompt: 'you are cs', skills: 'quarkclouddrive', autoDeliver: true, deliverTemplate: '{card}', tools: 'xianyu_send_message', enabled: true })
  s.setItemService('I1', svc, 'ACC1', 'weflow')
  s.setItem({ itemId: 'I1', accountId: 'ACC1', title: 'weflow', knowledge: 'k', skills: '', aiEnabled: 1 })
  s.upsertCardSource({ accountId: 'ACC1', itemId: 'I1', specValue: '安装包', provider: 'quark', path: 'a/b.zip', fid: 'F1', strategy: 'reuse', expireDays: 7 })
  s.addCard({ accountId: 'ACC1', itemId: 'I1', name: '卡密', type: 'data', content: 'CARD-A', mode: 'pool' })
  s.addDelivery({ orderNo: 'O1', accountId: 'ACC1', cardId: null, seq: 1, content: 'CARD-A', state: 'success' })
  return svc
}

test('export bundle carries the four business datasets', () => {
  const s = fresh(); seed(s)
  const b = s.exportBundle({ accountId: 'ACC1' })
  assert.equal(b.kind, 'xianyu-delivery-config')
  assert.equal(b.services.length, 1)
  assert.equal(b.items.length, 1)
  assert.equal(b.cards.length, 1)
  assert.equal(b.sources.length, 1)
  assert.equal(b.deliveries.length, 1)
  assert.equal(b.cards[0].source_path, 'a/b.zip')
  // 不发账号登录态、不发消息镜像
  assert.equal(b.cookies, undefined)
  assert.equal(b.messages, undefined)
})

test('import into a fresh store rebuilds config on another machine', () => {
  const src = fresh(); seed(src)
  const bundle = src.exportBundle({ accountId: 'ACC1' })
  delete bundle.account

  const dst = fresh()
  const r = dst.importBundle(bundle, { accountId: 'ACC2', mode: 'merge' })
  assert.equal(r.services, 1)
  assert.equal(r.items, 1)
  assert.equal(r.cards, 1)
  assert.equal(r.sources, 1)
  assert.equal(r.deliveries, 1)

  // 导入到 ACC2 名下：服务绑定按名字重映射，网盘路径按 (item,spec) upsert。
  const item = dst.getItem('I1', 'ACC2')
  assert.equal(item.title, 'weflow')
  const svc = dst.getService(item.service_id)
  assert.equal(svc.name, '网盘客服')
  assert.equal(dst.getCardSource('I1', '安装包', 'ACC2').path, 'a/b.zip')
  assert.equal(dst.listCards('ACC2').length, 1)
})

test('merge is idempotent, does not duplicate on second import', () => {
  const src = fresh(); seed(src)
  const bundle = src.exportBundle({ accountId: 'ACC1' })
  const dst = fresh()
  dst.importBundle(bundle, { accountId: 'ACC1', mode: 'merge' })
  const r2 = dst.importBundle(bundle, { accountId: 'ACC1', mode: 'merge' })
  assert.equal(r2.cards, 0)
  assert.equal(r2.services, 0)
  assert.equal(r2.sources, 0)
  assert.equal(r2.items, 0) // 商品行会重复 upsert，但卡券/客服/路径不再新增

  const r3 = dst.importBundle(bundle, { accountId: 'ACC1', mode: 'replace' })
  assert.equal(r3.cards, 1) // 覆盖模式重写一次
})

test('rejects a file that is not an export bundle', () => {
  const s = fresh()
  assert.throws(() => s.importBundle({ hello: 'world' }, { accountId: '' }), /不是闲鱼配置导出文件/)
})
