// 网盘路径管理（CRUD）端到端自测。
//
// 这轮用户反馈「点保存没反应」——实际是保存时没带 provider，把百度路径写进了
// 夸克。所以这里不只测函数，而是把增/改/删/查整条链走一遍，并且校验：
//   1. 保存到哪家由 provider 决定
//   2. 同一商品夸克、百度各一条互不覆盖
//   3. 编辑是更新不是新增
//   4. 删除只删指定那家，不动另一家
//   5. 换 provider 后取到的是各自路径
import { copyFileSync, existsSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const base = process.argv[2]
const prodDb = process.argv[3]
const imp = (rel) => import(pathToFileURL(join(base, rel)).href)

const { createStore } = await imp('lib/db.js')

let pass = 0
let fail = 0
const failures = []
async function check(name, fn) {
  try { await fn(); pass += 1; console.log('  ✔ ' + name) } catch (e) { fail += 1; failures.push(name + ' :: ' + (e?.message || e)); console.log('  ✖ ' + name + ' -> ' + (e?.message || e)) }
}
function assert(c, m) { if (!c) throw new Error(m || 'assert failed') }
function eq(a, b, m) { if (String(a) !== String(b)) throw new Error(`${m || 'not equal'}: ${a} != ${b}`) }

const work = mkdtempSync(join(tmpdir(), 'xy-crud-'))
const dbPath = join(work, 'data.sqlite')
if (prodDb && existsSync(prodDb)) copyFileSync(prodDb, dbPath)
const store = createStore(dbPath)
const ACC = '2221917494599'
const ITEM = '1103927654788'

console.log('=== 1. 新增：保存到指定网盘 ===')
await check('保存夸克路径', () => {
  const r = store.upsertCardSource({ accountId: ACC, itemId: ITEM, specValue: '', provider: 'quark', path: 'q.zip' })
  eq(r.provider, 'quark')
  eq(r.path, 'q.zip')
})
await check('保存百度路径（同一商品）', () => {
  const r = store.upsertCardSource({ accountId: ACC, itemId: ITEM, specValue: '', provider: 'baidu', path: 'b.zip' })
  eq(r.provider, 'baidu')
  eq(r.path, 'b.zip')
})
await check('两条并存，互不覆盖', () => {
  const rows = store.listCardSourcesForItem(ITEM, ACC)
  const provs = rows.map((r) => r.provider).sort().join(',')
  eq(provs, 'baidu,quark')
})

console.log('=== 2. 修改：同家再存是更新 ===')
await check('夸克改成 q2.zip', () => {
  store.upsertCardSource({ accountId: ACC, itemId: ITEM, specValue: '', provider: 'quark', path: 'q2.zip' })
  const rows = store.listCardSourcesForItem(ITEM, ACC)
  eq(rows.length, 2, '仍是两条')
  eq(rows.find((r) => r.provider === 'quark').path, 'q2.zip')
  eq(rows.find((r) => r.provider === 'baidu').path, 'b.zip', '百度那条不该被改')
})

console.log('=== 3. 查询：按网盘各取各的 ===')
await check('取夸克', () => eq(store.getCardSourceBySpec(ITEM, '', ACC, 'quark').path, 'q2.zip'))
await check('取百度', () => eq(store.getCardSourceBySpec(ITEM, '', ACC, 'baidu').path, 'b.zip'))
await check('取不存在的网盘返回 null，不串到别家', () => {
  const r = store.getCardSourceBySpec(ITEM, '', ACC, 'nosuch')
  assert(r == null, '不该返回其他网盘的记录')
})

console.log('=== 4. 删除：只删指定那家 ===')
await check('删百度后夸克还在', () => {
  const n = store.deleteCardSource(ITEM, '', ACC, 'baidu')
  eq(n, 1, '应删掉 1 行')
  const rows = store.listCardSourcesForItem(ITEM, ACC)
  eq(rows.length, 1)
  eq(rows[0].provider, 'quark')
  eq(rows[0].path, 'q2.zip')
})
await check('重复删除返回 0，不报错', () => {
  eq(store.deleteCardSource(ITEM, '', ACC, 'baidu'), 0)
})
await check('删光后查不到', () => {
  store.deleteCardSource(ITEM, '', ACC, 'quark')
  eq(store.listCardSourcesForItem(ITEM, ACC).length, 0)
  assert(store.getCardSourceBySpec(ITEM, '', ACC, 'quark') == null)
})

console.log('=== 5. 规格隔离 ===')
await check('通用与「安装包」各存一份，互不覆盖', () => {
  store.upsertCardSource({ accountId: ACC, itemId: 'S1', specValue: '', provider: 'quark', path: 'all.zip' })
  store.upsertCardSource({ accountId: ACC, itemId: 'S1', specValue: '安装包', provider: 'quark', path: 'setup.zip' })
  eq(store.getCardSourceBySpec('S1', '安装包', ACC, 'quark').path, 'setup.zip')
  eq(store.getCardSourceBySpec('S1', '', ACC, 'quark').path, 'all.zip')
})

console.log('=== 6. 真实数据未被破坏 ===')
await check('原有存量记录仍在', () => {
  const rows = store.listCardSources(ACC)
  assert(rows.length >= 1, '原有记录丢了：' + rows.length)
})

console.log('')
console.log(`结果：pass=${pass} fail=${fail}`)
if (failures.length) { for (const f of failures) console.log('  - ' + f); process.exit(1) }