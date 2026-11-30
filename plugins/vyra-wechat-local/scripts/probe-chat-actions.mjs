// 逐个实测聊天页头部那 12 个按钮：**它们依赖的后端到底通不通**。
//
// 用户第 2 条：「聊天页面的 AI 见解、群成员等都用不了，上面的功能都需要详细测试」。
//
// 这条脚本不猜、不模拟：对每个按钮，走它真正会走的那条 RPC，把结果打出来。
// 能用 / 用不了 / 为什么用不了，一眼看到底。
//
// 跑法：node scripts/probe-chat-actions.mjs [baseUrl]
const BASE = process.argv[2] || 'http://127.0.0.1:51214'

async function rpc(op, args = {}) {
  const started = Date.now()
  try {
    const res = await fetch(`${BASE}/api/wechat-live/rpc`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ op, args }),
    })
    const body = await res.json()
    return { ok: body.ok === true, data: body.data, code: body.error_code, detail: body.detail, ms: Date.now() - started }
  } catch (err) {
    return { ok: false, code: 'network', detail: String(err?.message ?? err), ms: Date.now() - started }
  }
}

async function http(path) {
  try {
    const res = await fetch(`${BASE}${path}`, { method: 'GET' })
    return { status: res.status, type: res.headers.get('content-type') }
  } catch (err) {
    return { status: 0, type: String(err?.message ?? err) }
  }
}

const accounts = await rpc('accounts')
const account = accounts.data?.active
const sessions = await rpc('sessions.list', { account })
const rows = Array.isArray(sessions.data) ? sessions.data : []
const direct = rows.find((row) => !String(row.talker).includes('@chatroom'))
const group = rows.find((row) => String(row.talker).includes('@chatroom'))

console.log(`账号 ${account}；单聊样本 ${direct?.name}；群样本 ${group?.name}\n`)

const line = (name, result, extra = '') => {
  const mark = result.ok === undefined ? (result.status === 200 ? '✓' : '✗') : (result.ok ? '✓' : '✗')
  const note = result.ok === undefined
    ? `HTTP ${result.status} ${result.type ?? ''}`
    : (result.ok ? `${result.ms}ms` : `${result.code}: ${String(result.detail ?? '').slice(0, 70)}`)
  console.log(`${mark} ${name.padEnd(22)} ${note} ${extra}`)
}

// 1) 会话列表 / 消息流（聊天页的地基）
line('sessions.list', sessions, `${rows.length} 个会话`)
const history = await rpc('history.read', { account, talker: direct?.talker, limit: 30 })
line('history.read(单聊)', history, `${history.data?.messages?.length ?? 0} 条`)

// 2) AI 见解 / 总结：依赖 DSH 会话服务
const agentSessions = await rpc('agent.sessions', { account })
line('agent.sessions', agentSessions, agentSessions.data?.available === true ? 'DSH 可用' : 'DSH 不可用')

// 3) 群成员：聊天页头部那个图标依赖什么？
const groupContacts = await rpc('contacts.list', { account, refresh: false })
const groupsInContacts = (groupContacts.data?.contacts ?? []).filter((row) => row.type === 'group')
line('contacts.list(群)', groupContacts, `${groupsInContacts.length} 个群，成员数 ${
  groupsInContacts.find((row) => row.talker === group?.talker)?.memberCount ?? '未知'}`)

// 4) 头像：单聊对方 / 群成员（需要 sender_id）
const avatarDirect = await http(`/api/wechat-local/avatar?account=${encodeURIComponent(account)}&talker=${encodeURIComponent(direct?.talker ?? '')}`)
line('avatar(单聊对方)', avatarDirect)
const avatarMe = await http(`/api/wechat-local/avatar?account=${encodeURIComponent(account)}&talker=${encodeURIComponent(account)}`)
line('avatar(我自己)', avatarMe)

// 5) 群消息里的 sender_id（用户第 1 条：群成员头像）
const groupHistory = await rpc('history.read', { account, talker: group?.talker, limit: 20 })
const groupMsgs = groupHistory.data?.messages ?? []
const withId = groupMsgs.filter((m) => typeof m.senderId === 'string' && m.senderId)
line('history.read(群)', groupHistory, `${groupMsgs.length} 条，其中 ${withId.length} 条带 senderId`)
if (withId[0]) {
  console.log(`   样本：${withId[0].sender} → ${withId[0].senderId}`)
  const avatarMember = await http(`/api/wechat-local/avatar?account=${encodeURIComponent(account)}&talker=${encodeURIComponent(withId[0].senderId)}`)
  line('avatar(群成员)', avatarMember)
}

// 6) 图片：密钥决定成败
const firstImage = [...(history.data?.messages ?? []), ...groupMsgs].find((m) => m.type === 'image')
if (firstImage) {
  const probe = await http(`/api/wechat-live/media?account=${encodeURIComponent(account)}&talker=${encodeURIComponent(firstImage.talker)}&localId=${firstImage.localId}&kind=image&ts=${firstImage.time}`)
  line('media(聊天图片)', probe, probe.status === 409 ? '← 图片密钥没抓' : '')
}

// 7) 其余几个按钮的依赖
line('search', await rpc('search', { account, query: '的', limit: 3 }))
line('unread.list', await rpc('unread.list', { account }))
// `transcribe.voice` 需要一条真语音的 ts + localId，这里不给假参数（假参数只会换来 bad_args，
// 那测的不是「功能通不通」而是「参数校验对不对」）。
line('media.imageKey', await rpc('media.imageKey', { account }), '← 扫微信内存，慢是正常的')