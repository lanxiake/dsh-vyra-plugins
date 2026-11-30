// 一次性的端到端探针：走真实的 RPC，确认「AI 见解」那条链路通到哪一步。
//
// 它做三件事，每件都打一行结果：
//   1. `accounts`：有没有号、当前是哪个；
//   2. `agent.sessions`：DSH 会话服务可不可用（决定那两个图标是灰的还是能点）；
//   3. `agent.open` + `agent.session.read`：真的开一个会话读一个短会话，看能不能拿到助手正文。
//      这一步会**真的**发起一次 AI 请求（走用户自己的 DSH），所以只在显式要求时跑。
const BASE = process.env.WL_BASE || 'http://127.0.0.1:65314'

async function rpc(op, args = {}) {
  const res = await fetch(`${BASE}/api/wechat-live/rpc`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ op, args }),
  })
  const body = await res.json()
  if (!body.ok) {
    const err = new Error(`${op} 失败：${body.error_code} ${body.detail ?? ''}`.trim())
    err.code = body.error_code
    err.envelope = body
    throw err
  }
  return body.data
}

const step = (name, value) => console.log(`[${name}]`, typeof value === 'string' ? value : JSON.stringify(value))

const accounts = await rpc('accounts')
step('accounts', {
  active: accounts.active,
  count: Array.isArray(accounts.accounts) ? accounts.accounts.length : 0,
})
const account = accounts.active

try {
  const sessions = await rpc('agent.sessions', { account })
  step('agent.sessions', { available: sessions?.available === true })
} catch (err) {
  step('agent.sessions', { error: err.message })
}

if (process.argv.includes('--open')) {
  // 拿一个最近的、有消息的会话。
  const rows = await rpc('sessions.list', { account })
  const first = (Array.isArray(rows) ? rows : []).find((row) => row && typeof row.talker === 'string')
  step('sessions.list', { picked: first?.talker, name: first?.name, count: rows.length })
  if (!first) process.exit(0)

  // 与页面 `agentScope()` 同一个 scope：**带最近 7 天的时间窗**（不给时间窗，AI 会一直翻页）。
  const end = Math.floor(Date.now() / 1000)
  const start = end - 7 * 86_400
  step('scope', { talker: first.talker, start, end })
  const opened = await rpc('agent.open', {
    account,
    scope: { kind: 'session', talker: first.talker, name: first.name, start, end },
  })
  step('agent.open', { sessionId: opened?.sessionId, title: opened?.title })

  // 轮询读：与页面上 `waitForAgentReply` 同一个节奏。
  const deadline = Date.now() + 90_000
  let last = { status: '', chars: 0 }
  for (;;) {
    const view = await rpc('agent.session.read', { sessionId: opened.sessionId })
    const messages = Array.isArray(view?.messages) ? view.messages : []
    const text = messages
      .filter((m) => m.role === 'assistant')
      .flatMap((m) => (Array.isArray(m.blocks) ? m.blocks : []))
      .filter((b) => b.type === 'text' && String(b.text ?? '').trim() !== '')
      .map((b) => b.text)
      .join('\n\n')
    const snap = { status: view?.status, attached: view?.attached, messages: messages.length, chars: text.length }
    if (JSON.stringify(snap) !== JSON.stringify(last)) {
      step('read', snap)
      last = snap
    }
    if (text.trim() !== '' && view?.status !== 'running' && view?.status !== 'waiting') {
      console.log('\n=== AI 回答的前 400 字 ===')
      console.log(text.slice(0, 400))
      break
    }
    if (Date.now() > deadline) {
      console.log('\n=== 超时：还没答完（已读到 %d 字）===', text.length)
      break
    }
    await new Promise((r) => setTimeout(r, 1200))
  }
}
