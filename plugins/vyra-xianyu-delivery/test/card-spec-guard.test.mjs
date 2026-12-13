// 卡券匹配与复用链接的正确性回归。
//
// 两件事都是「宁可拦住，也不要发错」：
//   1. 多规格商品没给某个规格配卡券时，不能拿别的规格的卡券顶上；
//   2. 复用网盘分享时，规格/路径/剩余有效期任一不符就不用旧链接。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createStore } from '../lib/db.js'
import { createLinkService } from '../lib/link.js'

const ACC = 'unbSpecGuard'
const newStore = () => createStore(join(mkdtempSync(join(tmpdir(), 'xianyu-spec-')), 's.sqlite'))

// ---- matchCard ----

test('a spec-less card still covers every spec of the same item', () => {
  const store = newStore()
  store.addCard({
    accountId: ACC, itemId: 'I1', name: 'all', type: 'data', mode: 'pool', content: 'CODE-1',
  })
  const hit = store.matchCard('I1', '规格', '安装包', ACC)
  assert.equal(hit.name, 'all')
})

test('a card bound to another spec must not be used for a missing spec', () => {
  const store = newStore()
  // 「安装包」有卡券，「分析版」没有——以前会拿安装包的卡券顶上，把文件发错。
  store.addCard({
    accountId: ACC, itemId: 'I1', specName: '规格', specValue: '安装包',
    name: 'pkg', type: 'data', mode: 'pool', content: 'CODE-PKG',
  })
  const hit = store.matchCard('I1', '规格', '分析版', ACC)
  assert.equal(hit.error, 'no_card')
  // 对上了的规格照常可用
  assert.equal(store.matchCard('I1', '规格', '安装包', ACC).name, 'pkg')
})

test('a spec card wins over the generic one for its own spec', () => {
  const store = newStore()
  // 通用卡券 + 「安装包」卡券：买安装包的买家要的是那张安装包的卡券，
  // 不能被通用卡券顺走（反过来，别的规格才会落到通用卡券上）。
  store.addCard({ accountId: ACC, itemId: 'I2', name: 'a', type: 'data', mode: 'pool', content: 'A' })
  store.addCard({
    accountId: ACC, itemId: 'I2', specName: '规格', specValue: 'x',
    name: 'b', type: 'data', mode: 'pool', content: 'B',
  })
  assert.equal(store.matchCard('I2', '规格', 'x', ACC).name, 'b')
  assert.equal(store.matchCard('I2', '规格', 'y', ACC).name, 'a')
})

// ---- link reuse ----

const fakeNetdisk = (calls) => ({
  id: 'quark',
  async resolve(path) { return { fid: `fid:${path}`, path } },
  async share({ fid, expireDays }) {
    calls.push({ fid, expireDays })
    return { share_url: `https://pan.quark.cn/s/new${calls.length}`, passcode: 'ABCD', url_type: 2 }
  },
  async verify() { return { ok: true, status: 200 } },
})

test('reuse returns the cached share while it is healthy', async () => {
  const store = newStore()
  const calls = []
  const links = createLinkService({ store, netdisk: fakeNetdisk(calls), account: () => ACC, verify: false })
  const path = '开源项目资源/产品/wechat/weflow.zip'
  const first = await links.obtain({ itemId: 'I1', specValue: '安装包', path, expireDays: 7 })
  assert.match(first.text, /pan\.quark\.cn/)
  const second = await links.obtain({ itemId: 'I1', specValue: '安装包', path, expireDays: 7 })
  assert.equal(second.text, first.text, '健康期内应复用同一条')
  assert.equal(calls.length, 1)
  // 同一个商品的不同规格不能共用链接。
  const other = await links.obtain({ itemId: 'I1', specValue: '分析版', path, expireDays: 7 })
  assert.notEqual(other.text, first.text, '不同规格必须各自一条')
})

test('reuse is refused when the cached share is about to expire', async () => {
  const store = newStore()
  const calls = []
  const links = createLinkService({ store, netdisk: fakeNetdisk(calls), account: () => ACC, verify: false })
  const path = '开源项目资源/产品/wechat/weflow.zip'
  store.addShare({
    accountId: ACC, provider: 'quark', itemId: 'I1', specValue: '安装包', sourcePath: path,
    shareUrl: 'https://pan.quark.cn/s/almostgone', passcode: 'ZZZZ',
    expiredAt: new Date(Date.now() + 12 * 3600 * 1000).toISOString(), verified: 1,
  })
  const out = await links.obtain({ itemId: 'I1', specValue: '安装包', path, expireDays: 7 })
  assert.doesNotMatch(out.text, /almostgone/, '只剩半天的旧链接不能再发')
  assert.equal(calls.length, 1, '应该新建一条')
})

test('reuse is refused when the source path changed under it', async () => {
  const store = newStore()
  const calls = []
  const links = createLinkService({ store, netdisk: fakeNetdisk(calls), account: () => ACC, verify: false })
  store.addShare({
    accountId: ACC, provider: 'quark', itemId: 'I1', specValue: '', sourcePath: '老目录/old.zip',
    shareUrl: 'https://pan.quark.cn/s/stale', passcode: 'YYYY',
    expiredAt: new Date(Date.now() + 6 * 86400000).toISOString(), verified: 1,
  })
  const out = await links.obtain({ itemId: 'I1', path: '新目录/new.zip', expireDays: 7 })
  assert.doesNotMatch(out.text, /stale/, '路径换了就不能再复用旧分享')
  assert.equal(calls.length, 1)
})
