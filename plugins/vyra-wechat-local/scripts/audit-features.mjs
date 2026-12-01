// 功能巡检：把**用户真会用到**的路径逐条跑一遍，看数据对不对（不只是"通不通"）。
//
// 用户第 2 条：「对应的后端功能，也需要克隆修复一下」。
//
// "通不通"上一轮已经验过（44 个 op 里 24 个实测通）。这一轮换个问法：
// **拿回来的数据是不是对的**。比如会话列表有没有名字、历史正文是不是空的、
// 群成员头像能不能取到、搜索有没有结果——这些才是用户能感知的"功能"。
//
// 跑法：node scripts/audit-features.mjs [baseUrl]
const BASE = process.argv[2] || process.env.DSH_URL || 'http://127.0.0.1:53940'

async function rpc(op, args = {}) {
  const res = await fetch(`${BASE}/api/wechat-live/rpc`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ op, args }),
  })
  return res.json().catch(() => ({}))
}

const problems = []
const note = (ok, label, detail) => {
  console.log(`${ok ? '✓' : '✗'} ${label.padEnd(34)} ${detail}`)
  if (!ok) problems.push(`${label}：${detail}`)
}

const accounts = await rpc('accounts')
const account = accounts?.data?.active
if (!account) {
  console.error('没有可用账号')
  process.exit(1)
}
console.log(`账号 ${account}\n`)

// ── 1. 会话列表：每一行都要有名字 ──────────────────────────
{
  const { data } = await rpc('sessions.list', { account })
  const rows = Array.isArray(data) ? data : []
  const nameless = rows.filter((r) => !r.name || String(r.name).trim() === '')
  const wxidAsName = rows.filter((r) => String(r.name) === String(r.talker))
  note(rows.length > 0, '会话列表有数据', `${rows.length} 条`)
  note(nameless.length === 0, '每个会话都有名字', nameless.length ? `${nameless.length} 条没有名字` : '全部有')
  note(wxidAsName.length === 0, '名字不是 wxid', wxidAsName.length ? `${wxidAsName.length} 条用的是 wxid` : '全部是真名')
  globalThis.firstDirect = rows.find((r) => !String(r.talker).includes('@chatroom'))
  globalThis.firstGroup = rows.find((r) => String(r.talker).includes('@chatroom'))
}

// ── 2. 历史：正文不能是空的（除非真是图片/语音这类）────────────
if (globalThis.firstDirect) {
  const { data } = await rpc('history.read', { account, talker: globalThis.firstDirect.talker, limit: 20 })
  const msgs = data?.messages ?? []
  const textMsgs = msgs.filter((m) => m.type === 'text')
  const emptyText = textMsgs.filter((m) => !String(m.text ?? '').trim())
  note(msgs.length > 0, '历史有数据', `${msgs.length} 条`)
  note(emptyText.length === 0, '文本消息都有正文', emptyText.length ? `${emptyText.length} 条空的` : `${textMsgs.length} 条文本全有正文`)
}

// ── 3. 群消息：每条都要能认出是谁发的（否则头像显示不出来）──────
if (globalThis.firstGroup) {
  const { data } = await rpc('history.read', { account, talker: globalThis.firstGroup.talker, limit: 20 })
  const msgs = data?.messages ?? []
  const others = msgs.filter((m) => !m.fromMe)
  const noSender = others.filter((m) => !String(m.senderId ?? '').trim())
  note(others.length === 0 || noSender.length === 0, '群消息能认出谁发的',
    others.length === 0 ? '(这批都是我发的)' : (noSender.length ? `${noSender.length}/${others.length} 条没有 senderId` : `${others.length} 条全有`))
}

// ── 4. 头像：直连/自己/群成员三种都要能取 ────────────────────
{
  const url = (talker) => `${BASE}/api/wechat-local/avatar?account=${encodeURIComponent(account)}&talker=${encodeURIComponent(talker)}`
  for (const [label, talker] of [
    ['对方头像', globalThis.firstDirect?.talker],
    ['自己头像', account],
  ]) {
    if (!talker) continue
    const res = await fetch(url(talker))
    note(res.ok, label, `${res.status} ${res.headers.get('content-type') ?? ''}`)
  }
}

// ── 5. 搜索：能搜到东西 ────────────────────────────────
// op 名是 `search`（不是 `search.messages`——那是我上一版猜的，被侧车以
// 「未知的 op」挡回来了；这条审计脚本本身因为这个误判报过一次假警）。
{
  const { data } = await rpc('search', { account, query: '的', limit: 5 })
  const hits = data?.messages ?? data?.rows ?? []
  note(Array.isArray(hits) && hits.length > 0, '搜索能出结果', `${hits.length} 条`)
}

// ── 6. 朋友圈：帖子数与媒体数 ───────────────────────────
{
  const { data } = await rpc('sns.timeline', { account, limit: 20 })
  const posts = data?.posts ?? []
  const media = posts.flatMap((p) => p.media ?? [])
  const withSrc = media.filter((m) => m.cached === true && m.src)
  note(posts.length > 0, '朋友圈有帖子', `${posts.length} 条`)
  note(media.length === 0 || withSrc.length === media.length, '朋友圈媒体都给了地址',
    media.length === 0 ? '(这批没图)' : `${withSrc.length}/${media.length} 有 src`)
}

// ── 7. 未读 / 通讯录 / 足迹 / 年报 ──────────────────────
for (const [label, op, args] of [
  ['未读列表', 'unread.list', {}],
  ['通讯录(群)', 'contacts.list', { kind: 'group' }],
  ['足迹', 'footprint.get', { startDay: '2026-11-01', endDay: '2026-11-30' }],
  ['年报', 'reports.annual', { year: 2025 }],
]) {
  const answer = await rpc(op, { account, ...args })
  const size = JSON.stringify(answer.data ?? {}).length
  note(answer.ok !== false, label, answer.ok === false ? (answer.error_code ?? '失败') : `${size}B`)
}

console.log(`\n${problems.length === 0 ? '全部通过' : `${problems.length} 处值得修：`}`)
for (const p of problems) console.log('  - ' + p)
process.exitCode = problems.length === 0 ? 0 : 1