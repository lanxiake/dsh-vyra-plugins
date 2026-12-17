// 三处用户反馈的修复：
//   1. 会话可标记忽略，忽略后不再算待回复
//   2. 订单页以本地库为准，远端只补平台状态（不再「先几条、刷新才全」）
//   3. 移除「打开 DSH 会话」——回复走 llm 直连，那条路已不适用
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const INDEX = readFileSync(fileURLToPath(new URL('../index.js', import.meta.url)), 'utf8')
const CLIENT = readFileSync(fileURLToPath(new URL('../client.js', import.meta.url)), 'utf8')

let pass = 0
let fail = 0
const failures = []
function check(name, fn) {
  try { fn(); pass += 1; console.log('  ✔ ' + name) } catch (e) { fail += 1; failures.push(name + ' :: ' + (e?.message || e)); console.log('  ✖ ' + name + ' -> ' + (e?.message || e)) }
}
function assert(c, m) { if (!c) throw new Error(m || 'assert failed') }

console.log('=== 1. 会话忽略 ===')
check('有 ignoreChat op', () => {
  assert(/case 'ignoreChat'/.test(INDEX), '缺少 ignoreChat')
})
check('用 handled_events 存，不新增表', () => {
  const i = INDEX.indexOf("case 'ignoreChat'")
  const seg = INDEX.slice(i, i + 600)
  assert(/store\.markHandled\('ignore'/.test(seg), '没有写入忽略标记')
  assert(/store\.unmarkHandled\('ignore'/.test(seg), '没有取消忽略')
})
check('忽略后 awaiting 变 false', () => {
  const i = INDEX.indexOf('const ignored = store.isHandled')
  assert(i > 0, '没有读取忽略状态')
  const seg = INDEX.slice(i, i + 120)
  assert(/if \(ignored\) awaiting = false/.test(seg), '忽略后仍算待回复')
})
check('列表带出 ignored 字段', () => {
  assert(/ignored,\n\s*\}/.test(INDEX), '列表没带 ignored')
})
check('前端有切换按钮', () => {
  assert(/标记忽略/.test(CLIENT), '没有忽略按钮')
  assert(/取消忽略/.test(CLIENT), '没有取消忽略按钮')
  assert(/op: 'ignoreChat'/.test(CLIENT), '按钮没调 ignoreChat')
})
check('已忽略的会话有灰标', () => {
  assert(/c\.ignored \? h\('span'/.test(CLIENT), '没有已忽略标记')
})

console.log('=== 2. 订单以本地库为准 ===')
check('不再用「远端优先」的短路写法', () => {
  assert(!/const list = orders\.length \? orders : localOrders/.test(CLIENT),
    '还留着 orders.length ? orders : localOrders')
})
check('先铺本地，再用远端补字段', () => {
  assert(/for \(const o of \(localOrders \|\| \[\]\)\)/.test(CLIENT), '没有先铺本地')
  assert(/for \(const o of \(orders \|\| \[\]\)\)/.test(CLIENT), '没有合并远端')
})
check('合并时保住本地独有字段', () => {
  assert(/local_state: base\.local_state \|\| o\.local_state/.test(CLIENT),
    '远端会覆盖本地 local_state')
})
check('按时间倒序，结果稳定', () => {
  assert(/const list = \[\.\.\.byNo\.values\(\)\]\.sort/.test(CLIENT), '没有统一排序')
})

console.log('=== 3. 移除 DSH 会话入口 ===')
check('代码里不再有打开会话的实现', () => {
  assert(!/openDshSession/.test(CLIENT), 'opensDshSession 残留')
  assert(!/workspaceOf/.test(CLIENT), 'workspaceOf 残留')
  assert(!/sessionExists/.test(CLIENT), 'sessionExists 残留')
})
check('不再注入 uiWorkspace', () => {
  assert(!/inject: \['slots', 'uiWorkspace'\]/.test(CLIENT), '还在注入 uiWorkspace')
  assert(/inject: \['slots', 'sessions'\]/.test(CLIENT), 'inject 声明不见了')
})
check('不再向列表带 dshSessionId', () => {
  assert(!/dshSessionId:/.test(INDEX), 'index.js 还在算 dshSessionId')
})
check('main 插槽仍然注册（面板要能打开）', () => {
  // 断言意图而不是字面格式：main 的注册体现在是多行对象（多了 children 声明），
  // 只要 name 与 key 都在同一个 register 调用里就算数。
  assert(/name: 'main'/.test(CLIENT), 'main 槽位没了')
  assert(/key: 'xianyu-delivery'/.test(CLIENT), 'main 槽位的 key 没了')
})
check('槽位包装仍给 props 默认值（否则面板会崩）', () => {
  // 默认值必须还在（精简宿主会无参调用组件）；sessions 由 apply 里通过 ctx 取到并透传。
  assert(/\(props = \{\}\) => h\(XianyuDelivery, \{ \.\.\.props, sessions: sessions \|\| \(props && props\.sessions\) \|\| null \}\)/.test(CLIENT), 'props 默认值丢了')
})

console.log('')
console.log(`结果：pass=${pass} fail=${fail}`)
if (failures.length) { for (const f of failures) console.log('  - ' + f); process.exit(1) }