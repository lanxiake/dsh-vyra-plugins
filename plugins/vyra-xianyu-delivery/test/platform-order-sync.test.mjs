// 平台订单落库：同步后库里订单数会增长，但**绝不能覆盖插件的发货状态**。
//
// 现场：本地只有 7 条订单，平台有 15 条。原因是 remoteOrders 只在内存里合并展示，
// 现拉现用、用完即弃，从不写库，于是订单页永远显示那 7 条。
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const DB = readFileSync(fileURLToPath(new URL('../lib/db.js', import.meta.url)), 'utf8')
const INDEX = readFileSync(fileURLToPath(new URL('../index.js', import.meta.url)), 'utf8')

let pass = 0
let fail = 0
const failures = []
function check(name, fn) {
  try { fn(); pass += 1; console.log('  ✔ ' + name) } catch (e) { fail += 1; failures.push(name + ' :: ' + (e?.message || e)); console.log('  ✖ ' + name + ' -> ' + (e?.message || e)) }
}
function assert(c, m) { if (!c) throw new Error(m || 'assert failed') }

console.log('=== 1. 表结构补齐平台字段 ===')
check('status / buyer_nick / source 三列', () => {
  assert(/ensureColumn\(db, 'orders', 'status'/.test(DB), '缺 status 列')
  assert(/ensureColumn\(db, 'orders', 'buyer_nick'/.test(DB), '缺 buyer_nick 列')
  assert(/ensureColumn\(db, 'orders', 'source'/.test(DB), '缺 source 列')
})
check('新列有默认值（老数据不用回填也不会是 NULL）', () => {
  assert(/'status', "TEXT NOT NULL DEFAULT ''"/.test(DB), 'status 默认值不对')
  assert(/'source', "TEXT NOT NULL DEFAULT 'local'"/.test(DB), 'source 默认值不对')
})

console.log('=== 2. 落库方法 ===')
check('有 upsertPlatformOrder', () => {
  assert(/upsertPlatformOrder\(o, accountId = ''\)/.test(DB), '缺 upsertPlatformOrder')
})
check('用 ON CONFLICT 幂等', () => {
  const i = DB.indexOf('upsertPlatformOrder(o, accountId')
  const seg = DB.slice(i, i + 2200)
  assert(/ON CONFLICT\(order_no\) DO UPDATE SET/.test(seg), '不是幂等 upsert')
})
check('平台字段才更新，已处理的发货状态一律不动', () => {
  const i = DB.indexOf('upsertPlatformOrder(o, accountId')
  const seg = DB.slice(i, i + 2600)
  const setPart = seg.slice(seg.indexOf('DO UPDATE SET'), seg.indexOf('`).run('))
  // 允许更新的列
  for (const col of ['item_id', 'spec_name', 'spec_value', 'buyer_id', 'buyer_nick', 'quantity', 'amount', 'status']) {
    assert(new RegExp(`${col}\\s*=`).test(setPart), `平台字段 ${col} 没更新`)
  }
  // state 在 SET 里，但必须是「受保护的条件更新」：
  //   已处理的（completed/blocked/send_failed/processing/confirm_failed）保住原值
  //   只有还没结论的才允许被平台状态推进
  assert(/state\s*=\s*CASE/.test(setPart), 'state 必须走条件更新，不能直接赋 excluded.state')
  assert(/WHEN orders\.state IN \('completed', 'blocked', 'send_failed', 'processing', 'confirm_failed'\) THEN orders\.state/.test(setPart),
    '插件已处理的 state 没被保护')
  // 这几个字段绝不能出现在 SET 里
  for (const col of ['delivered', 'fail_reason', 'source']) {
    assert(!new RegExp(`(^|\\s)${col}\\s*=`).test(setPart), `${col} 被平台覆盖了（会导致重复发货/丢状态）`)
  }
})
check('新行 state 按平台状态推导，不是写死 pending', () => {
  const i = DB.indexOf('upsertPlatformOrder(o, accountId')
  // 截到方法结束（下一个同级方法声明）为止，别写死长度
  const rest = DB.slice(i)
  const end = rest.search(/\n {4}\w+\([^)]*\) \{/)
  const seg = end > 0 ? rest.slice(0, end) : rest.slice(0, 3000)
  assert(/const initialState = /.test(seg), '没有推导 initialState')
  assert(/initialState, status,/.test(seg), 'INSERT 没用 initialState')
  assert(/'platform'\)/.test(seg), '新行 source 不是 platform')
})

console.log('=== 3. remoteOrders 真的写库 ===')
check('拉完平台订单就落库', () => {
  const i = INDEX.indexOf("case 'remoteOrders'")
  const seg = INDEX.slice(i, i + 1600)
  assert(/store\.upsertPlatformOrder\(o, account\(\)\)/.test(seg), '没有落库')
  assert(/synced \+= 1/.test(seg), '没有统计落库条数')
})
check('单条失败不拖垮整批', () => {
  const i = INDEX.indexOf("case 'remoteOrders'")
  const seg = INDEX.slice(i, i + 1600)
  assert(/try \{\s*if \(store\.upsertPlatformOrder/.test(seg), '没有 try 保护')
  assert(/upsert platform order .* failed/.test(seg), '失败没有日志')
})

console.log('')
console.log(`结果：pass=${pass} fail=${fail}`)
if (failures.length) { for (const f of failures) console.log('  - ' + f); process.exit(1) }