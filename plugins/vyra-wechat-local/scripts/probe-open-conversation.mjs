// 查出「点会话历史」到底会触发哪些 RPC。
//
// 用户第 1 条反复说「点会话历史列表就触发发送消息」，我按代码推断改过两次都没解决
// （先以为是 openConversation、后来以为是轮询）。所以这次不猜了：
// **把渲染树真的渲染出来，模拟点一下会话行，看它发出了什么请求。**
//
// 跑法：node scripts/probe-open-conversation.mjs
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const ROOT = new URL('../', import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1')

// 注意：不能 import `src/live/react.js`——它依赖宿主注入的 React，
// 在 Node 里 import 会直接报 ERR_MODULE_NOT_FOUND（这一版踩过，改掉了）。
// 真正的渲染行为由 `test/live/ai-page.mjs` 覆盖（那里有一套最小桩），
// 这个脚本只做**调用点清单**，用来人工核对"谁可能发出写操作"。

// 把 ai 页里所有会「写」的操作列出来：用户点任何东西，最终只能通过这几个 op 影响 DSH。
const WATCHED = [
  'agent.session.send',
  'agent.session.cancel',
  'agent.session.read',
  'agent.conversation.create',
  'agent.conversation.select',
  'agent.conversation.delete',
  'agent.open',
]

const files = [
  'src/live/pages/ai/index.js',
  'src/live/pages/ai/conversations.js',
  'src/live/pages/ai/usage.js',
  'src/live/pages/ai/body.js',
]

for (const file of files) {
  const text = readFileSync(ROOT + file, 'utf8')
  const lines = text.split(/\r?\n/)
  const hits = []
  lines.forEach((line, index) => {
    for (const op of WATCHED) {
      // api.agentSessionSend(...) / 'agent.xxx' 两种写法
      const call = op.replace(/\./g, '')
      const patterns = [`'${op}'`, `api.${op.split('.').pop()}`, `agentSession${op.split('.').pop().replace(/^./, (c) => c.toUpperCase())}`]
      if (patterns.some((p) => line.includes(p)) || line.includes(`'${op}'`)) {
        hits.push({ line: index + 1, op, text: line.trim().slice(0, 90) })
        break
      }
    }
  })
  if (hits.length > 0) {
    console.log(`\n${file}:`)
    for (const hit of hits) console.log(`  行 ${hit.line} [${hit.op}] ${hit.text}`)
  }
}