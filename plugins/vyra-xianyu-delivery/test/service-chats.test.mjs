// 客服 →「对话记录」：在客服卡片上点进去，看这个客服处理过的买家对话。
//
// 为什么不用 DSH 会话：agent 循环被 pre-step 拦掉（turn/end: blocked），
// DSH 那边没有对话内容；真实对话只在插件库（chat_meta + chat_messages）。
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

console.log('=== 1. 后端：按客服取会话 ===')
check('有 serviceChats op', () => {
  assert(/case 'serviceChats'/.test(INDEX), '缺少 serviceChats')
})
check('通过「商品绑定客服」关联会话', () => {
  const i = INDEX.indexOf("case 'serviceChats'")
  const seg = INDEX.slice(i, i + 900)
  assert(/listItems\(account\(\)\)/.test(seg), '没按账号取商品')
  assert(/it\.service_id\) === serviceId/.test(seg), '没按 service_id 过滤商品')
  assert(/itemIds\.has\(String\(c\.item_id/.test(seg), '没按商品过滤会话')
})
check('返回 await 与条数，前端可直接展示', () => {
  const i = INDEX.indexOf("case 'serviceChats'")
  const seg = INDEX.slice(i, i + 2200)
  assert(/msgCount/.test(seg), '没有消息条数')
  assert(/awaiting/.test(seg), '没有待回复标记')
  assert(/chats: rows/.test(seg), '没有返回 chats')
})
check('有 serviceChatMessages op（看完整对话）', () => {
  assert(/case 'serviceChatMessages'/.test(INDEX), '缺少 serviceChatMessages')
})
check('消息去重（同一条被落库两次）', () => {
  const i = INDEX.indexOf("case 'serviceChatMessages'")
  // 截到下一个 case 为止，避免写死长度导致代码一长就漏检
  const nextCase = INDEX.indexOf("case '", i + 10)
  const seg = INDEX.slice(i, nextCase > i ? nextCase : i + 4000)
  assert(/const clusters = \[\]/.test(seg), '没有聚簇去重')
  assert(/const sameBody = last &&/.test(seg), '没有正文判定')
  assert(/const score = \(m\) =>/.test(seg), '没有打分函数')
})
check('标出哪条是我方发的', () => {
  const i = INDEX.indexOf("case 'serviceChatMessages'")
  const nextCase = INDEX.indexOf("case '", i + 10)
  const seg = INDEX.slice(i, nextCase > i ? nextCase : i + 4000)
  assert(/mine: String\(m\.send_user_id/.test(seg), '没有 mine 标记')
})

console.log('=== 2. 前端：客服卡片上的入口 ===')
check('卡片上有「对话记录」按钮', () => {
  assert(/'对话记录'/.test(CLIENT), '没有按钮文案')
  assert(/onViewChats\(s\)/.test(CLIENT), '按钮没调用 onViewChats')
})
check('ServicesTab 解构了 onViewChats', () => {
  assert(/const \{ services, items,[^}]*onViewChats[^}]*\} = props/.test(CLIENT), '没有解构 onViewChats')
})
check('父组件提供 onViewChats 并开对话框', () => {
  assert(/onViewChats: \(s\) => setChatsOfService\(s\)/.test(CLIENT), '父组件没接')
  assert(/chatsOfService \? h\(ServiceChatsDialog/.test(CLIENT), '没有渲染对话框')
})
check('对话框左列表右内容', () => {
  assert(/function ServiceChatsDialog/.test(CLIENT), '没有对话框组件')
  const i = CLIENT.indexOf('function ServiceChatsDialog')
  const seg = CLIENT.slice(i, CLIENT.indexOf('function ServiceDialog'))
  assert(/gridTemplateColumns: '300px 1fr'/.test(seg), '不是左右分栏')
  // 两种空态：没选会话、该客服还没有对话
  assert(/选择左侧会话查看对话/.test(seg), '缺少「未选会话」提示')
  assert(/这个客服还没有产生过对话/.test(seg), '缺少「无对话」提示')
})
check('买卖双方分色气泡', () => {
  const i = CLIENT.indexOf('function ServiceChatsDialog')
  const seg = CLIENT.slice(i, i + 6000)
  assert(/m\.mine \? 'rgba\(15,157,110/.test(seg), '我方气泡没有区分色')
  assert(/alignItems: m\.mine \? 'flex-end' : 'flex-start'/.test(seg), '气泡没有左右对齐')
})
check('自动滚到底部（看最新对话）', () => {
  const i = CLIENT.indexOf('function ServiceChatsDialog')
  const seg = CLIENT.slice(i, i + 3000)
  assert(/el\.scrollTop = el\.scrollHeight/.test(seg), '没有自动滚动')
})
check('会话列表显示待回复与条数', () => {
  const i = CLIENT.indexOf('function ServiceChatsDialog')
  const seg = CLIENT.slice(i, i + 5000)
  assert(/c\.awaiting \? h\('span'/.test(seg), '没有待回复标')
  assert(/c\.msgCount/.test(seg), '没有消息条数')
})

console.log('')
console.log(`结果：pass=${pass} fail=${fail}`)
if (failures.length) { for (const f of failures) console.log('  - ' + f); process.exit(1) }
