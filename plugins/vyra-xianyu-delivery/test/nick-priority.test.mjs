// 昵称不能被平台打码名盖回去。
//
// 现场：手动把「历***蛋」修成「东南有菊名溯之」后，下一次会话同步又变回
// 「历***蛋」——因为 chat-sync 写的是 `usableNick || existingNick`，
// 平台给的打码名优先级高于库里已有的完整名。修一次掉一次。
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

console.log('=== 1. 完整昵称优先于打码名 ===')
check('库里已有的非打码昵称优先', () => {
  assert(/const hasMask = \(n\) => String\(n \|\| ''\)\.includes\('\*'\)/.test(SRC), '缺少 hasMask 判定')
  assert(/\(existingNick && !hasMask\(existingNick\)\)\s*\? existingNick/.test(SRC),
    '没有把「已有的完整昵称」放在最高优先级')
})
check('不再让平台打码名无条件覆盖', () => {
  // 旧写法：usableNick || existingNick —— 打码名在前，会盖掉真名
  assert(!/const peerNick = usableNick \|\| existingNick/.test(SRC),
    '还留着旧的优先级写法，同步一次就会把真名盖回打码名')
})
check('现有昵称是打码名时，仍接受平台/兜底值', () => {
  // existing 是打码名 → 走到 else 分支，用 usableNick || existingNick
  assert(/:\s*\(usableNick \|\| existingNick\)/.test(SRC), '打码名场景的兜底没了')
})

console.log('=== 2. 按 '*' 识别打码 ===')
check('判定依据是星号（平台脱敏的固定特征）', () => {
  assert(/includes\('\*'\)/.test(SRC), '没有用星号判断')
})

console.log('=== 3. 消息里反查完整昵称的路径仍在 ===')
check('index.js 有 pickFullNick 回填', () => {
  const INDEX = readFileSync(fileURLToPath(new URL('../index.js', import.meta.url)), 'utf8')
  assert(/function pickFullNick/.test(INDEX), '缺少 pickFullNick')
  assert(/peerNick: String\(fullNick \|\|/.test(INDEX), '落库时没用完整昵称')
})
check('排除系统占位名', () => {
  const INDEX = readFileSync(fileURLToPath(new URL('../index.js', import.meta.url)), 'utf8')
  assert(/交易消息\|等待你发货/.test(INDEX), '没有排除系统占位名')
})

console.log('')
console.log(`结果：pass=${pass} fail=${fail}`)
if (failures.length) { for (const f of failures) console.log('  - ' + f); process.exit(1) }