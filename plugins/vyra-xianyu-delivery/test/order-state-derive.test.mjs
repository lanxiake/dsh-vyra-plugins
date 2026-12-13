// 平台同步来的订单，state 必须按平台状态推导，不能一律 pending。
//
// 现场：15 条平台订单（3 交易关闭 / 4 已发货 / 8 交易成功）全被写成 pending，
// 界面上显示「pending」。但它们都不需要插件再发货了——
// pending 只该表示「平台确认已付款、等插件发货」。
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const DB = readFileSync(fileURLToPath(new URL('../lib/db.js', import.meta.url)), 'utf8')
const CLIENT = readFileSync(fileURLToPath(new URL('../client.js', import.meta.url)), 'utf8')

let pass = 0
let fail = 0
const failures = []
function check(name, fn) {
  try { fn(); pass += 1; console.log('  ✔ ' + name) } catch (e) { fail += 1; failures.push(name + ' :: ' + (e?.message || e)); console.log('  ✖ ' + name + ' -> ' + (e?.message || e)) }
}
function assert(c, m) { if (!c) throw new Error(m || 'assert failed') }

// 复刻推导逻辑，验证边界
function deriveState(status) {
  const st = String(status || '')
  if (/交易关闭|已关闭|已取消|退款/.test(st)) return 'closed'
  if (/已发货|交易成功|已完成|已收货/.test(st)) return 'done'
  return 'pending'
}

console.log('=== 1. 状态推导 ===')
check('交易关闭 → closed', () => {
  if (deriveState('交易关闭') !== 'closed') throw new Error(deriveState('交易关闭'))
  if (deriveState('已取消') !== 'closed') throw new Error('已取消')
  if (deriveState('退款中') !== 'closed') throw new Error('退款中')
})
check('已发货 / 交易成功 → done', () => {
  if (deriveState('已发货') !== 'done') throw new Error('已发货')
  if (deriveState('交易成功') !== 'done') throw new Error('交易成功')
  if (deriveState('已完成') !== 'done') throw new Error('已完成')
})
check('等待发货 → pending（唯一会待处理的）', () => {
  if (deriveState('等待卖家发货') !== 'pending') throw new Error('等待卖家发货')
  if (deriveState('买家已付款') !== 'pending') throw new Error('买家已付款')
  if (deriveState('') !== 'pending') throw new Error('空状态')
})

console.log('=== 2. 代码里的实现与推导一致 ===')
check('插入时用推导出的 initialState', () => {
  assert(/const initialState = \/交易关闭/.test(DB), '没有推导 initialState')
  assert(/VALUES \(\?, \?, \?, \?, \?, \?, \?, \?, \?, \?, \?, 'platform'\)/.test(DB),
    'INSERT 的占位符数量不对（应为 11 个 ? + 常量 platform）')
})
check('不再把 pending 写死进 INSERT', () => {
  assert(!/VALUES \([^)]*'pending', \?, 'platform'\)/.test(DB), '还留着写死 pending')
})

console.log('=== 3. 已完成的订单不能被平台状态退回 ===')
check('state 只允许从「无结论」推进到有结论', () => {
  assert(/WHEN orders\.state IN \('completed', 'blocked', 'send_failed', 'processing'\) THEN orders\.state/.test(DB),
    '插件已处理的 state 会被平台覆盖')
})
check('平台同步且还没结论的才更新 state', () => {
  assert(/WHEN orders\.source = 'platform' THEN excluded\.state/.test(DB), '平台行不会更新 state')
})

console.log('=== 4. 前端显示中文，不露英文状态词 ===')
check('有 LOCAL_LABEL 映射表', () => {
  assert(/const LOCAL_LABEL = \{/.test(CLIENT), '没有状态中文映射')
  for (const k of ['pending', 'completed', 'blocked', 'done', 'closed']) {
    assert(new RegExp(`${k}:`).test(CLIENT), `缺少 ${k} 的中文说法`)
  }
})
check('done/closed 用中性色，不抢眼', () => {
  assert(/const quiet = local === 'done' \|\| local === 'closed'/.test(CLIENT), '没有区分终态')
  assert(/S\.tag\(quiet \? '' : local\)/.test(CLIENT), '终态没有用中性标签')
})

console.log('')
console.log(`结果：pass=${pass} fail=${fail}`)
if (failures.length) { for (const f of failures) console.log('  - ' + f); process.exit(1) }