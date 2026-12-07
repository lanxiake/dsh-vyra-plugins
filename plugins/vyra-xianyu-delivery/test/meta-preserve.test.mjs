// 会话元信息不能被平台的空值覆盖。
//
// 现场：客服页「大肥鱼表情包」下一条记录都没有，但其实有 29 条对话。
// 原因是 chat-sync 里写的是：
//   peerUserId: String(s.peer_user_id || '')
//   itemId:     String(s.item_id || '')
// 平台某次返回空，就把库里原本正确的 buyer id / item_id 冲掉了；
// 客服页靠 item_id 反查会话，于是一条都匹配不上。
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const SRC = readFileSync(fileURLToPath(new URL('../lib/chat-sync.js', import.meta.url)), 'utf8')

let pass = 0
let fail = 0
const failures = []
function check(name, fn) {
  try { fn(); pass += 1; console.log('  ✔ ' + name) } catch (e) { fail += 1; failures.push(name + ' :: ' + (e?.message || e)); console.log('  ✖ ' + name + ' -> ' + (e?.message || e)) }
}
function assert(c, m) { if (!c) throw new Error(m || 'assert failed') }

console.log('=== 1. 空值不覆盖已有值 ===')
check('peer_user_id 空时保留已有的', () => {
  assert(/peerUserId: String\(s\.peer_user_id \|\| existing\?\.peer_user_id \|\| ''\)/.test(SRC),
    '仍会被平台空值覆盖')
})
check('item_id 空时保留已有的', () => {
  assert(/itemId: String\(s\.item_id \|\| existing\?\.item_id \|\| ''\)/.test(SRC),
    '仍会被平台空值覆盖')
})
check('不再有无条件覆盖的旧写法', () => {
  const i = SRC.indexOf('store.upsertChatMeta({')
  const seg = SRC.slice(i, i + 700)
  assert(!/peerUserId: String\(s\.peer_user_id \|\| ''\)/.test(seg), '还留着旧的 peerUserId 写法')
  assert(!/itemId: String\(s\.item_id \|\| ''\)/.test(seg), '还留着旧的 itemId 写法')
})

console.log('=== 2. existing 在写入前已取到 ===')
check('existing 来自 getChatMeta', () => {
  const i = SRC.indexOf('const existing = store.getChatMeta(cid)')
  assert(i > 0, '没有取 existing')
  const iUse = SRC.indexOf("itemId: String(s.item_id || existing?.item_id")
  assert(iUse > i, 'existing 必须在使用之前取到')
})

console.log('=== 3. 昵称的同类保护仍在 ===')
check('打码名不覆盖完整昵称', () => {
  assert(/const hasMask = \(n\) => String\(n \|\| ''\)\.includes\('\*'\)/.test(SRC), '缺少打码判定')
  assert(/existingNick && !hasMask\(existingNick\)/.test(SRC), '完整昵称优先级丢了')
})

console.log('')
console.log(`结果：pass=${pass} fail=${fail}`)
if (failures.length) { for (const f of failures) console.log('  - ' + f); process.exit(1) }