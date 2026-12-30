// 订单页一次性显示全部 + 测试入口挪到客服卡片下。
//
// 1. 订单页原先进页时先渲染本地几条、等平台接口回来再变多，看着像缓存没刷。
//    根因：localOrders 优先用**分页结果**（只有第 1 页 20 条），兜底才用全量。
// 2. 「测试」从独立标签页挪到客服卡片的按钮，点开是锁定该客服的弹窗。
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const SRC = readFileSync(fileURLToPath(new URL('../client.js', import.meta.url)), 'utf8')

let pass = 0
let fail = 0
const failures = []
function check(name, fn) {
  try { fn(); pass += 1; console.log('  ✔ ' + name) } catch (e) { fail += 1; failures.push(name + ' :: ' + (e?.message || e)); console.log('  ✖ ' + name + ' -> ' + (e?.message || e)) }
}
function assert(c, m) { if (!c) throw new Error(m || 'assert failed') }

console.log('=== 1. 订单：全量优先 ===')
check('localOrders 不再优先取分页结果', () => {
  assert(!/localOrders: orderPaged && orderPaged\.rows \? orderPaged\.rows : orders/.test(SRC),
    '还留着「分页优先」的旧写法')
})
check('第 1 页用全量，翻页才用分页', () => {
  assert(/orderPaged\.page > 1 && Array\.isArray\(orderPaged\.rows\)/.test(SRC), '没有按页码判断')
  assert(/\? orderPaged\.rows\s*\n?\s*: orders/.test(SRC), '第 1 页没有退回全量')
})
check('进订单页就拉平台订单（不再等远端为空）', () => {
  assert(!/if \(remoteOrders\.length === 0 && !remoteOrdersLoading\)/.test(SRC),
    '还留着「远端为空才拉」的条件，会造成先少后多')
  const i = SRC.indexOf("if (tab !== 'orders') return undefined")
  assert(i > 0, '找不到订单页 effect')
  const seg = SRC.slice(i, i + 400)
  assert(/void loadRemoteOrders\(\)/.test(seg), '进页没有触发平台订单拉取')
})
check('标题说清数据来源与同步状态', () => {
  assert(/正在同步平台订单/.test(SRC), '没有同步中的提示')
  assert(/含平台订单/.test(SRC), '没有标注含平台订单')
  assert(/（本地记录）/.test(SRC), '没有标注本地记录')
})
check('合并时保住本地独有字段', () => {
  assert(/local_state: base\.local_state \|\| o\.local_state/.test(SRC), '本地 local_state 会被覆盖')
})

console.log('=== 2. 测试入口挪到客服卡片 ===')
check('独立「测试」标签页已移除', () => {
  assert(!/'chat', 'orders', 'cards', 'items', 'services', 'test'/.test(SRC), '标签列表里还有 test')
  assert(!/test: '测试'/.test(SRC), '标签文案里还有测试')
})
check('客服卡片上有「测试」按钮', () => {
  assert(/props\.onTest\(s\)/.test(SRC), '卡片没有测试按钮')
  assert(/'测试'\)/.test(SRC), '按钮文案不对')
})
// 截取 TestDialog 整个函数体（到下一个 top-level function 为止）
const testBody = () => {
  const i = SRC.indexOf('function TestDialog')
  if (i < 0) return ''
  const rest = SRC.slice(i + 10)
  const j = rest.search(/\n {4}function /)
  return rest.slice(0, j > 0 ? j : 6000)
}

check('测试是锁定该客服的弹窗', () => {
  assert(/function TestDialog\(\{ service, items, onNotice, onClose \}\)/.test(SRC), '没有 TestDialog')
  const seg = testBody()
  assert(/service\.id/.test(seg), '弹窗没锁定客服')
  assert(/这个客服还没绑定虚拟商品/.test(seg), '没有「未绑定虚拟商品」的提示')
})
check('弹窗由 state 控制显示', () => {
  assert(/const \[testOfService, setTestOfService\] = useState\(null\)/.test(SRC), '缺少 state')
  assert(/tab === 'services' && testOfService \? h\(TestDialog/.test(SRC), '没有渲染 TestDialog')
})
check('仍是只生成不发送', () => {
  const seg = testBody()
  assert(/op: 'aiDryRun'/.test(seg), '没有走 aiDryRun')
  assert(/不会真的发给买家/.test(seg), '没有说明不发送')
})

console.log('')
console.log(`结果：pass=${pass} fail=${fail}`)
if (failures.length) { for (const f of failures) console.log('  - ' + f); process.exit(1) }
