// 「谁在等回复」的判定与列表交互。
//
// 现场痛点：49 个会话里，买家最后说话的那几个很容易被翻过去没人理。
// 需要 1) 后端给出 awaiting 标记 2) 前端置顶 + 一键只看待回复。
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

console.log('=== 1. 后端给出 awaiting 标记 ===')
check('会话列表带 awaiting / lastFromMe', () => {
  assert(/awaiting,/.test(INDEX), '没有 awaiting 字段')
  assert(/lastFromMe,/.test(INDEX), '没有 lastFromMe 字段')
})
check('判定依据是「本店商品会话里最后一条是买家发的文字」', () => {
  const i = INDEX.indexOf('const ownItem = Boolean(row.item_id)')
  assert(i > 0, '找不到 awaiting 判定')
  const seg = INDEX.slice(i, i + 1100)
  assert(/lastFromMe = String\(last\.send_user_id/.test(seg), '没比对发送方')
  assert(/awaiting = Boolean\(last\.send_user_id\) && !lastFromMe/.test(seg), '判定逻辑不对')
  assert(/content_type\) === 1/.test(seg), '没排除卡片/提示类消息')
  assert(/const ownItem = Boolean\(row\.item_id\) && ownIds\.has/.test(seg), '没判断是否本店商品')
  assert(/awaiting = Boolean\(last\.send_user_id\)[\s\S]*?&& ownItem && !system/.test(seg),
    '买家侧会话或平台系统通知仍被算成待回复')
})
check('取最后一条用 messagesAscending 的末项', () => {
  const i = INDEX.indexOf('let awaiting = false')
  const seg = INDEX.slice(i, i + 400)
  assert(/messagesAscending\(cid, 1/.test(seg), '没有取最后一条消息')
  assert(/\.pop\(\)/.test(seg), '没取末项')
})
check('读库失败不炸，退化成未知', () => {
  const i = INDEX.indexOf('let awaiting = false')
  const seg = INDEX.slice(i, i + 620)
  assert(/try \{/.test(seg) && /catch/.test(seg), '没有 try/catch 保护')
})

console.log('=== 2. 前端置顶 + 筛选 ===')
check('有待回复时排在最前', () => {
  assert(/const isWaitingOnMe = \(c\) => Boolean\([\s\S]*?c\.awaiting && c\.ownItem && !c\.ignored && Number\(c\.system\) !== 1/.test(CLIENT),
    '待回复判定没有限定本店商品 + 人工在等 + 排除忽略/系统会话')
  assert(/const shownChats = onlyAwaiting \? chats\.filter\(isWaitingOnMe\)/.test(CLIENT),
    '没有只看待回复的过滤')
  assert(/if \(waitingA !== waitingB\) return waitingA \? -1 : 1/.test(CLIENT),
    '没有把待回复置顶')
})
check('标题显示待回复数量', () => {
  assert(/待回复 \$\{awaitingCount\}/.test(CLIENT), '标题没带数量')
})
check('有「只看待回复」开关按钮', () => {
  assert(/只看待回复/.test(CLIENT), '没有按钮')
  assert(/onClick: \(\) => setOnlyAwaiting\(\(v\) => !v\)/.test(CLIENT), '按钮没绑状态')
})
check('每个待回复会话有红标', () => {
  assert(/isWaitingOnMe\(c\) \? h\('span'/.test(CLIENT), '没有红标')
  assert(/'待回复'\) : null/.test(CLIENT), '红标文案不对')
})
check('筛选后为空时给出解释而不是白屏', () => {
  assert(/没有待回复的会话（点「显示全部」看全部）/.test(CLIENT), '缺少空态提示')
})
check('列表渲染用 shownChats', () => {
  assert(/shownChats\.map\(\(c\) =>/.test(CLIENT), '仍在用未过滤的 chats')
})

console.log('')
console.log(`结果：pass=${pass} fail=${fail}`)
if (failures.length) { for (const f of failures) console.log('  - ' + f); process.exit(1) }
