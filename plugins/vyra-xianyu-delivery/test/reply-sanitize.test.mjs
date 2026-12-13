// llm 直连通道的「工具格式残留」清洗。
//
// 现场：试运行返回的 answer 是
//   **调用工具：** send_buyer_reply，参数为：{"content":"1.99 一口价..."}
// llm 通道没有工具，但系统提示里列着 send_buyer_reply，模型就把答案包成
// 工具调用格式。这段原样发给买家是事故，必须抠出正文。
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const SRC = readFileSync(fileURLToPath(new URL('../lib/ai.js', import.meta.url)), 'utf8')

let pass = 0
let fail = 0
const failures = []
function check(name, fn) {
  try { fn(); pass += 1; console.log('  ✔ ' + name) } catch (e) { fail += 1; failures.push(name + ' :: ' + (e?.message || e)); console.log('  ✖ ' + name + ' -> ' + (e?.message || e)) }
}
function assert(c, m) { if (!c) throw new Error(m || 'assert failed') }
function eq(a, b, m) { if (a !== b) throw new Error(`${m || 'not equal'}: ${JSON.stringify(a)} !== ${JSON.stringify(b)}`) }

// 把 sanitizeModelReply 抠出来当纯函数跑（它不依赖闭包）
const start = SRC.indexOf('function sanitizeModelReply')
const end = SRC.indexOf('async function llmReply')
assert(start > 0 && end > start, '找不到 sanitizeModelReply')
const sanitize = new Function('raw', `${SRC.slice(start, end)}\n return sanitizeModelReply(raw)`)

console.log('=== 1. 真实事故格式 ===')
check('「调用工具 + 参数为 + JSON」抠出正文', () => {
  eq(
    sanitize('**调用工具：** send_buyer_reply，参数为：{"content":"1.99 一口价，不议价的。"}'),
    '1.99 一口价，不议价的。',
  )
})
check('裸 JSON 也能抠', () => {
  eq(sanitize('{"content":"正常一句话"}'), '正常一句话')
})
check('工具名包裹的也能抠', () => {
  eq(sanitize('send_buyer_reply({"content":"嵌套格式"})'), '嵌套格式')
})

console.log('=== 2. 正常文本必须原样保留 ===')
check('普通一句话', () => {
  eq(sanitize('在的，这个 1.99 元，不议价。'), '在的，这个 1.99 元，不议价。')
})
check('带换行的多段话', () => {
  const s = '好的，两个规格：\n· 基础版 1.99\n· 定制版 100 起'
  eq(sanitize(s), s)
})
check('空输入返回空', () => {
  eq(sanitize(''), '')
  eq(sanitize(null), '')
})

console.log('=== 3. JSON 转义要还原 ===')
check('\\n 还原成真换行', () => {
  const out = sanitize('{"content":"第一行\\n第二行"}')
  eq(out, '第一行\n第二行')
})
check('引号转义还原', () => {
  const out = sanitize('{"content":"他说\\"好\\"的"}')
  eq(out, '他说"好"的')
})

console.log('=== 4. 不误伤正文里的普通词 ===')
check('正文里的 tool 字样不会被删成空', () => {
  const out = sanitize('这个工具很好用')
  assert(out.length > 0, '正文被清空了')
})

console.log('=== 5. llmReply 里确实调用了清洗 + 加了禁令 ===')
check('返回值经过 sanitizeModelReply', () => {
  const i = SRC.indexOf('async function llmReply')
  const seg = SRC.slice(i, i + 2200)
  assert(/sanitizeModelReply\(text\)/.test(seg), '没有清洗返回值')
})
check('system 里有「不要输出工具名」的指令', () => {
  const i = SRC.indexOf('async function llmReply')
  const seg = SRC.slice(i, i + 2200)
  assert(/不要输出工具名/.test(seg), '没有明确禁止工具格式')
})

console.log('')
console.log(`结果：pass=${pass} fail=${fail}`)
if (failures.length) { for (const f of failures) console.log('  - ' + f); process.exit(1) }