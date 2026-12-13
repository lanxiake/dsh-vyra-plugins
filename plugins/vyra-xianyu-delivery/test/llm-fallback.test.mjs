// agent 循环被拦截时的兜底：走宿主 llm 服务直接问模型。
//
// 现场：agent 每轮都是 turn/end: blocked（166 轮），模型一次没被调用，
// 买家永远收不到回复。llm.stream 绕开 agent 循环，凭据由宿主管，
// 是「agent 这条路不通」时唯一可靠的活路。
import { pathToFileURL } from 'node:url'
import { join } from 'node:path'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const base = process.argv[2]
const AI_SRC = readFileSync(fileURLToPath(new URL('../lib/ai.js', import.meta.url)), 'utf8')
const INDEX_SRC = readFileSync(fileURLToPath(new URL('../index.js', import.meta.url)), 'utf8')

let pass = 0
let fail = 0
const failures = []
function check(name, fn) {
  try { fn(); pass += 1; console.log('  ✔ ' + name) } catch (e) { fail += 1; failures.push(name + ' :: ' + (e?.message || e)); console.log('  ✖ ' + name + ' -> ' + (e?.message || e)) }
}
function assert(c, m) { if (!c) throw new Error(m || 'assert failed') }

console.log('=== 1. llm 通道接线 ===')
check('createAi 接收 getLlm / getDefaultModel', () => {
  assert(/getLlm = null, getDefaultModel = null/.test(AI_SRC), 'createAi 没有这两个参数')
})
check('index.js 把 llm 服务传进去', () => {
  assert(/getLlm: \(\) => getService\('llm'\)/.test(INDEX_SRC), '没传 llm 服务')
  assert(/getDefaultModel: \(\) =>[\s\S]{0,200}agentDefaultModel/.test(INDEX_SRC), '没传默认模型')
})
check('用 llm.stream 而不是自己发 HTTP', () => {
  assert(/svc\.stream\(\{/.test(AI_SRC), '没有调用 llm.stream')
  assert(/provider: sel\.provider/.test(AI_SRC), '没带 provider')
  assert(/model: sel\.model/.test(AI_SRC), '没带 model')
})

console.log('=== 2. 兜底顺序：llm 优先于 api ===')
check('agent 空回复时先走 llm', () => {
  const i = AI_SRC.indexOf('falling back to llm service')
  assert(i > 0, '没有 llm 兜底日志')
  const seg = AI_SRC.slice(i, i + 520)
  assert(/await llmReply\(/.test(seg), 'llm 兜底没被调用')
  // llmReply 必须在 apiReply 之前
  assert(seg.indexOf('llmReply') < seg.indexOf('apiReply'), '顺序反了：应先 llm 再 api')
})
check('没有 agent 时也先 llm', () => {
  const i = AI_SRC.indexOf("// 没有 agent：先试 llm 服务")
  assert(i > 0, '找不到无 agent 分支')
  const seg = AI_SRC.slice(i, i + 320)
  assert(seg.indexOf('llmReply') < seg.indexOf('apiReply'), '无 agent 分支顺序反了')
})

console.log('=== 3. 流式解析正确 ===')
check('累积 text-delta', () => {
  assert(/chunk\?\.type === 'text-delta'/.test(AI_SRC), '没处理 text-delta')
  assert(/text \+= String\(chunk\.text/.test(AI_SRC), '没有累积文本')
})
check('识别 finish 的 error/aborted', () => {
  assert(/r\.kind === 'error' \|\| r\.kind === 'aborted'/.test(AI_SRC), '没有识别失败终止')
})
check('有超时保护', () => {
  assert(/AbortSignal\.timeout\(/.test(AI_SRC), '没有超时')
})

console.log('=== 4. isEnabled 认可 llm 通道 ===')
check('agent 不可用但 llm 可用时仍算就绪', () => {
  assert(/const llmReady = \(\) =>/.test(AI_SRC), '缺少 llmReady')
  assert(/Boolean\(agent\?\.available\) \|\| llmReady\(\) \|\| apiReady/.test(AI_SRC),
    'isEnabled 没把 llmReady 算进去，会把能用的通道判成关闭')
})

console.log('=== 5. 不依赖用户手动配置凭据 ===')
check('llmReply 不需要 baseUrl/apiKey', () => {
  const i = AI_SRC.indexOf('async function llmReply')
  const seg = AI_SRC.slice(i, i + 1400)
  assert(!/ai\.apiKey/.test(seg), 'llmReply 里用到了 apiKey（应由宿主凭据管理）')
  assert(!/ai\.baseUrl/.test(seg), 'llmReply 里用到了 baseUrl')
})

console.log('')
console.log(`结果：pass=${pass} fail=${fail}`)
if (failures.length) { for (const f of failures) console.log('  - ' + f); process.exit(1) }