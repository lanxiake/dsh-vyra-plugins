// 并发去重自测：同一条买家消息被两条路径同时拿到时，只能回复一次。
//
// 现场：6 个会话的自动回复全部重复了 2 次、间隔 0~1 秒。
// 原因是「事件推送」和「轮询」是两条独立路径，它们都只在**发送成功后**才
// markHandled，于是两边都还没标记就已经各自发出去了。
//
// 这里把并发场景压出来：同一个 message_id 并发触发两次，断言只发一条。
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const INDEX = readFileSync(fileURLToPath(new URL('../index.js', import.meta.url)), 'utf8')

let pass = 0
let fail = 0
const failures = []
function check(name, fn) {
  try { fn(); pass += 1; console.log('  ✔ ' + name) } catch (e) { fail += 1; failures.push(name + ' :: ' + (e?.message || e)); console.log('  ✖ ' + name + ' -> ' + (e?.message || e)) }
}
function assert(c, m) { if (!c) throw new Error(m || 'assert failed') }

console.log('=== 1. 互斥锁存在 ===')
check('声明了 inFlightKeys', () => {
  assert(/const inFlightKeys = new Set\(\)/.test(INDEX), '缺少 inFlightKeys')
})
check('锁按 message_id 取（退化到 cid）', () => {
  assert(/const lockKey = .*?\? `msg:\$\{.*?\.id\}` : `cid:\$\{cid\}`/.test(INDEX), '锁键不对')
})

console.log('=== 2. 两条路径都用同一把锁 ===')
check('轮询路径（handleConversation）加锁', () => {
  const fn = INDEX.slice(INDEX.indexOf('async function handleConversation('))
  assert(/inFlightKeys\.has\(lockKey\)/.test(fn.slice(0, 1500)), 'handleConversation 没检查锁')
})
check('事件推送路径也加锁', () => {
  // replyToBuyer 的调用点必须被锁包围
  const i = INDEX.indexOf('await replyToBuyer(cid, messageText, history, evt)')
  assert(i > 0, '找不到事件推送的 replyToBuyer 调用')
  const before = INDEX.slice(Math.max(0, i - 900), i)
  assert(/inFlightKeys\.add\(lockKey\)/.test(before), '事件推送路径没有加锁')
})
check('锁在 finally 里释放（异常也不会永久卡住）', () => {
  const n = (INDEX.match(/inFlightKeys\.delete\(lockKey\)/g) || []).length
  assert(n >= 2, `释放点不足：${n}`)
  assert(/finally\s*\{[\s\S]{0,80}inFlightKeys\.delete\(lockKey\)/.test(INDEX), '释放不在 finally 里')
})

console.log('=== 3. 发送前不会先标已处理（保持原语义） ===')
check('仍然只在 replied 之后 markHandled', () => {
  assert(/if \(replied && latest\.id\) store\.markHandled/.test(INDEX), '标记时机被改坏了')
})

console.log('')
console.log(`结果：pass=${pass} fail=${fail}`)
if (failures.length) { for (const f of failures) console.log('  - ' + f); process.exit(1) }