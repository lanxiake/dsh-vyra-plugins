// 「在插件里看聊天记录 + 点击跳转到对应 DSH 会话」的接线自测。
//
// 两件事必须同时成立：
//   1. 会话列表带出 dshSessionId（规则 xianyu-<cid>，与 agent.js 一致）
//   2. 点「打开 DSH 会话」真的调 uiWorkspace.openSession，且服务缺失时不崩
//
// 这里用源码断言，因为这两处都是「接线」而不是纯函数：
// 接错了运行时才发现，而运行时才发现就意味着用户点了没反应。
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const CLIENT = readFileSync(fileURLToPath(new URL('../client.js', import.meta.url)), 'utf8')
const INDEX = readFileSync(fileURLToPath(new URL('../index.js', import.meta.url)), 'utf8')
const AGENT = readFileSync(fileURLToPath(new URL('../lib/agent.js', import.meta.url)), 'utf8')

let pass = 0
let fail = 0
const failures = []
function check(name, fn) {
  try { fn(); pass += 1; console.log('  ✔ ' + name) } catch (e) { fail += 1; failures.push(name + ' :: ' + (e?.message || e)); console.log('  ✖ ' + name + ' -> ' + (e?.message || e)) }
}
function assert(c, m) { if (!c) throw new Error(m || 'assert failed') }

console.log('=== 1. 后端带出 dshSessionId ===')
check('会话列表包含 dshSessionId 字段', () => {
  assert(/dshSessionId:/.test(INDEX), '会话列表没有 dshSessionId')
})
check('拼接规则与 agent.js 一致（xianyu-<cid>）', () => {
  // agent.js 的实际规则
  const agentRule = AGENT.match(/const sessionId = `xianyu-\$\{String\(sessionKey[^`]*`/)
  assert(agentRule, '找不到 agent.js 的 sessionId 规则')
  // index.js 的规则：同样先清洗再拼
  assert(/`xianyu-\$\{String\(row\.session_id \|\| ''\)\.replace\(\/\[\^0-9a-zA-Z_-\]\/g, ''\) \|\| 'chat'\}`/.test(INDEX),
    'index.js 的拼接规则和 agent.js 不一致，点开会落到别的会话')
})
check('清洗规则与 agent 相同（只留字母数字下划线横线）', () => {
  assert(AGENT.includes("replace(/[^0-9a-zA-Z_-]/g, '')"), 'agent.js 清洗规则变了')
  assert(INDEX.includes("replace(/[^0-9a-zA-Z_-]/g, '')"), 'index.js 清洗规则不一致')
})

console.log('=== 2. 前端有跳转入口 ===')
check('声明 uiWorkspace 注入', () => {
  assert(/inject: \['slots', 'uiWorkspace'\]/.test(CLIENT), '没注入 uiWorkspace，ctx.get 拿不到')
})
check('通过官方 openSession 跳转', () => {
  assert(/ctx\.get\('uiWorkspace'\)/.test(CLIENT), '没取 uiWorkspace')
  assert(/ws\.openSession\(id\)/.test(CLIENT), '没调 openSession')
})
check('服务缺失时返回 false 而不是抛异常', () => {
  const fn = CLIENT.slice(CLIENT.indexOf('const openDshSession ='), CLIENT.indexOf('const openDshSession =') + 600)
  assert(/try\s*\{/.test(fn), '没有 try 包裹')
  assert(/return false/.test(fn), '失败时没有 return false')
})
check('空 id 直接拒绝，不会打开空会话', () => {
  const fn = CLIENT.slice(CLIENT.indexOf('const openDshSession ='), CLIENT.indexOf('const openDshSession =') + 600)
  assert(/if \(!id\) return false/.test(fn), '空 id 未拦截')
})

console.log('=== 3. props 一路透传到按钮 ===')
check('apply 把 openDshSession 交给主组件', () => {
  assert(/h\(XianyuDelivery, \{ \.\.\.props, openDshSession \}\)/.test(CLIENT), '主组件没拿到')
})
check('主组件透传给 ChatTab', () => {
  assert(/openDshSession: props\.openDshSession/.test(CLIENT), 'ChatTab 没拿到')
})
check('ChatTab 解构出它', () => {
  assert(/onRefresh, busy, selfUserId, avatars = \{\}, openDshSession \} = props/.test(CLIENT), 'ChatTab 没解构')
})
check('会话头部有按钮且调用它', () => {
  assert(/打开 DSH 会话/.test(CLIENT), '没有按钮文案')
  assert(/openDshSession\(activeChat\.dshSessionId\)/.test(CLIENT), '按钮没调用跳转')
})
check('点了无效时给提示，不静默', () => {
  assert(/window\.alert\('当前宿主不支持打开会话/.test(CLIENT), '失败时没有提示')
})

console.log('=== 4. 聊天记录仍然可看 ===')
check('消息从库里读（不是只读平台）', () => {
  assert(/messagesAscending|listMessages/.test(INDEX), '没有从库读消息的路径')
})
check('会话列表读库优先', () => {
  assert(/listChatsFromDb/.test(INDEX), '会话列表没走库')
})

console.log('')
console.log(`结果：pass=${pass} fail=${fail}`)
if (failures.length) { for (const f of failures) console.log('  - ' + f); process.exit(1) }