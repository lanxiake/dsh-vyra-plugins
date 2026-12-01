// 从**正在运行的侧车**读出真实的能力清单（不猜、不读源码）。
//
// 用户第 2 条：「对应的后端功能，也需要克隆修复一下」。
// 要做这件事，先得知道我们现在**到底有哪些 op**，以及每一个在真机上通不通。
//
// 跑法：node scripts/probe-ops.mjs [baseUrl]
// 默认连当前 DSH Web GUI（端口从命令行给，或设 DSH_URL 环境变量）。
const BASE = process.argv[2] || process.env.DSH_URL || 'http://127.0.0.1:53940'

async function rpc(op, args = {}) {
  const res = await fetch(`${BASE}/api/wechat-live/rpc`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ op, args }),
  })
  const body = await res.json().catch(() => ({}))
  return { status: res.status, ...body }
}

/** 每个 op 最小的、能验证它"通"的参数。 */
const CHECKS = [
  ['ui.get', {}],
  ['accounts', {}],
  ['sessions.list', {}],
  ['unread.list', {}],
  ['contacts.list', { kind: 'group' }],
  ['sns.timeline', { limit: 3 }],
  ['sns.usernames', {}],
  ['distill.list', {}],
  ['export.preview', {}],
  ['backup.list', {}],
  ['resources.list', {}],
  ['analytics.cache', {}],
  ['agent.sessions', {}],
]

const accounts = await rpc('accounts')
const account = accounts?.data?.active || accounts?.active || ''
console.log('当前账号:', account || '(没有)')

let ok = 0
let bad = 0
for (const [op, args] of CHECKS) {
  const started = Date.now()
  const answer = await rpc(op, { account, ...args })
  const ms = Date.now() - started
  const pass = answer.status === 200 && (answer.ok === true || answer.data !== undefined)
  if (pass) {
    ok += 1
    const size = JSON.stringify(answer.data ?? {}).length
    console.log(`✓ ${op.padEnd(20)} ${String(ms).padStart(5)}ms  返回 ${size} 字节`)
  } else {
    bad += 1
    const code = answer.error_code || answer.error?.code || `HTTP ${answer.status}`
    console.log(`✗ ${op.padEnd(20)} ${String(ms).padStart(5)}ms  ${code}`)
  }
}

console.log(`\n可用 ${ok} / ${ok + bad}`)
process.exitCode = bad === 0 ? 0 : 1