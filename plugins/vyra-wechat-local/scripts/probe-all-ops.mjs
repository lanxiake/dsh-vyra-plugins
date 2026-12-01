// 逐个真机验证 RPC 层的 44 个 op：**通不通、多久、返回什么形状**。
//
// 用户第 2 条：「对应的后端功能，也需要克隆修复一下」。
//
// 上一版脚本我硬编码了 13 个 op 名，其中 3 个根本不存在（`resources.list` 等），
// 报出来的 `bad_args` 是我的错，不是产品的错。这一版改成：
//   1. 从 `lib/live/rpc.js` **枚举**真实存在的 op（不猜）；
//   2. 每个 op 带一份最小可用参数；
//   3. 分三类汇报：通了 / 参数不对 / 真的挂了。
//
// 跑法：node scripts/probe-all-ops.mjs [baseUrl]
import { readFileSync } from 'node:fs'

const BASE = process.argv[2] || process.env.DSH_URL || 'http://127.0.0.1:53940'
const ROOT = new URL('../', import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1')

/** 从 rpc.js 枚举 op。 */
const rpcSource = readFileSync(ROOT + 'lib/live/rpc.js', 'utf8')
const OPS = [...new Set([...rpcSource.matchAll(/^\s+'([a-z][a-zA-Z]+\.[a-zA-Z]+)':/gm)].map((m) => m[1]))].sort()

/** 每个 op 的最小参数（没列出的只带 account）。 */
const ARGS = {
  'history.read': { talker: 'filehelper', limit: 3 },
  'contacts.list': { kind: 'group' },
  'sns.timeline': { limit: 3 },
  'sns.usernames': {},
  'export.preview': { talker: 'filehelper', limit: 2 },
  'send.preview': { talker: 'filehelper', text: '测试' },
  'analytics.get': {},
  'analytics.exclude': { talkers: [] },
  'reports.years': {},
  'reports.annual': { year: 2025 },
  'reports.dual': { a: 'filehelper', b: 'filehelper' },
  'footprint.get': { startDay: '2026-11-01', endDay: '2026-11-02' },
  'media.index': { startDay: '2026-11-01', endDay: '2026-11-02' },
  'transcribe.voice': { talker: 'filehelper', localId: 1 },
  'distill.get': { scope: 'self' },
  'distill.generate': { scope: 'self' },
  'backup.inspect': {},
  'backup.task': { id: 'x' },
  'export.task': { id: 'x' },
  'agent.open': {},
  'agent.memory': {},
  'ui.settings': {},
  'voice.model': {},
}

async function rpc(op, args) {
  const started = Date.now()
  const res = await fetch(`${BASE}/api/wechat-live/rpc`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ op, args }),
  })
  const body = await res.json().catch(() => ({}))
  return { status: res.status, ms: Date.now() - started, body }
}

const account = (await rpc('accounts', {})).body?.data?.active
  || (await rpc('ui.get', {})).body?.data?.account
  || ''
console.log(`账号：${account || '(未识别)'}`)
console.log(`op 总数：${OPS.length}\n`)

const pass = []
const soft = []
const fail = []

for (const op of OPS) {
  // 只读类才跑；写类/危险类（send.*/export.start/backup.create…）跳过，
  // 免得"测一遍"真的发出了消息或写了文件。
  if (/^(send|backup\.create|backup\.load|export\.start|export\.save|distill\.generate|transcribe\.voice|media\.delete|distill\.save|distill\.clear|analytics\.refresh)/.test(op)) {
    soft.push([op, '写操作，未执行'])
    continue
  }
  const { status, ms, body } = await rpc(op, { account, ...(ARGS[op] ?? {}) })
  if (body?.ok === false) {
    const code = body.error_code ?? '?'
    // `bad_args` 多半是我的参数不全，不是功能缺失——单独归一类，别混进"挂了"。
    ;(code === 'bad_args' ? soft : fail).push([op, `${code} ${String(body.detail ?? '').slice(0, 60)}`])
  } else {
    pass.push([op, `${ms}ms ${JSON.stringify(body?.data ?? {}).length}B`])
  }
}

console.log(`【通了】${pass.length}`)
for (const [op, note] of pass) console.log(`  ✓ ${op.padEnd(22)} ${note}`)
console.log(`\n【没测/参数不全】${soft.length}`)
for (const [op, note] of soft) console.log(`  ~ ${op.padEnd(22)} ${note}`)
console.log(`\n【失败】${fail.length}`)
for (const [op, note] of fail) console.log(`  ✗ ${op.padEnd(22)} ${note}`)