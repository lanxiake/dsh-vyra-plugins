// 水位（chat_state.last_ts）只能在**回复成功之后**推进。
//
// 现场事故：69971965440 的买家在 19:53 发了「你好」，轮询在 20:41 扫到它，
// 但代码是「先推进水位、再尝试回复」。那一轮回复失败（模型空回复），
// 消息就永久落在水位线以下，之后再也不会被扫到——买家眼里就是「没人理」。
//
// 这个顺序错了不会报错、不会崩，只会静默丢消息，所以必须锁死。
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

console.log('=== 1. 顺序：先处理，再推进水位 ===')
check('advance 定义在处理之前', () => {
  const iAdvance = SRC.indexOf('const advance = () =>')
  const iHandle = SRC.indexOf('await handleConversation(cid, history, s)')
  assert(iAdvance > 0, '找不到 advance')
  assert(iHandle > 0, '找不到 handleConversation 调用')
  assert(iAdvance < iHandle, 'advance 必须先定义（它是被调用方）')
})
check('handleConversation 成功后才 advance()', () => {
  // 成功分支：await handle → stats.replied += 1 → advance()
  const seg = SRC.slice(
    SRC.indexOf('await handleConversation(cid, history, s)'),
    SRC.indexOf('await handleConversation(cid, history, s)') + 260,
  )
  const iReplied = seg.indexOf('stats.replied += 1')
  const iAdv = seg.indexOf('advance()')
  assert(iAdv > iReplied, 'advance() 必须在 replied 计数之后（即成功分支里）')
})
check('catch 分支里不推进水位', () => {
  const iCatch = SRC.indexOf('handle conversation ${cid} failed')
  assert(iCatch > 0, '找不到 catch 日志')
  const seg = SRC.slice(iCatch, iCatch + 320)
  // catch 里不应该出现 advance()（推进就意味着不再重试）
  const catchBody = seg.split('} else {')[0]
  assert(!/^\s*advance\(\)/m.test(catchBody), 'catch 分支里推进了水位，会永久丢消息')
})
check('不回复的轮次仍然推进（否则每轮重复拉同一批）', () => {
  assert(/\} else \{[\s\S]{0,220}advance\(\)/.test(SRC), 'reply=false 的分支没有推进水位')
})

console.log('=== 2. 不再有「先推进」的旧写法 ===')
check('旧的无条件 setChatState 已移除', () => {
  // 旧代码长这样：refreshMetaFromMessages(...) 之后**紧接着**
  //   store.setChatState(cid, { ... })
  // 没有任何条件包裹。现在中间必须先是 advance 的定义，setChatState 只能在
  // advance 闭包内部出现。
  const iRefresh = SRC.indexOf('refreshMetaFromMessages(cid, history, s)')
  assert(iRefresh > 0, '找不到 refreshMetaFromMessages')
  const iAdvanceDef = SRC.indexOf('const advance = () =>')
  assert(iAdvanceDef > iRefresh, 'advance 必须定义在 refresh 之后')
  // refresh 与 advance 定义之间不应出现 setChatState
  const between = SRC.slice(iRefresh, iAdvanceDef)
  assert(!between.includes('setChatState'), 'refresh 与 advance 之间还有无条件的 setChatState')
})
check('advanced 标记防止重复推进', () => {
  assert(/if \(advanced\) return/.test(SRC), '缺少重复推进保护')
})

console.log('=== 3. 水位推进用平台的 ts，不是本地时间 ===')
check('lastTs 取会话的 ts', () => {
  assert(/lastTs: Number\(s\.ts\) \|\| Date\.now\(\)/.test(SRC), '水位没用会话 ts，会漂移')
})

console.log('')
console.log(`结果：pass=${pass} fail=${fail}`)
if (failures.length) { for (const f of failures) console.log('  - ' + f); process.exit(1) }