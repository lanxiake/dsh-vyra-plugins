// 把闲鱼客服对话导出成单文件 HTML（可直接双击打开，不依赖 DSH UI）。
//
// 为什么需要它：DSH 的侧边栏渲染被 React #300 拖崩了，插件面板也可能打不开。
// 而数据本身（chat_meta + chat_messages）在插件库里是完整的，缺的只是「能看」。
// 这个导出把库里的对话按会话渲染成 HTML，随时可查。
//
// 用法：node export-transcript.mjs [db路径] [输出html]
import { DatabaseSync } from 'node:sqlite'
import { writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { homedir } from 'node:os'

const dbPath = process.argv[2] || join(homedir(), '.dsh', 'xianyu-delivery', 'data.sqlite')
const outPath = process.argv[3] || join(homedir(), '.dsh', 'xianyu-delivery', 'transcript.html')

const SELF = '2221917494599'
const db = new DatabaseSync(dbPath, { readOnly: true })
try { db.exec('PRAGMA wal_checkpoint(TRUNCATE)') } catch {}

const esc = (s) => String(s ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/\n/g, '<br>')

const fmt = (ms) => {
  const d = new Date(Number(ms) || 0)
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

// 会话列表：按最后消息时间倒序，只保留有消息的
// 系统号（卖家小助手/通知消息这类）不进对话记录——它们是平台推送，不是买家。
const NOISE = /^(卖家小助手|闲鱼小助手|鱼小铺|通知消息|交易消息|互动消息|热门活动|闲鱼精选|评价消息|客服小蜜|官方客服|系统消息|安全中心|芝麻信用|消息助手)$/
const chats = db.prepare(`
  SELECT cm.cid, cm.peer_nick, cm.item_id, cm.item_title, cm.ts,
         (SELECT COUNT(*) FROM chat_messages m WHERE m.cid = cm.cid) AS msgCount
  FROM chat_meta cm
  WHERE msgCount > 0
  ORDER BY cm.ts DESC
`).all().filter((c) => !NOISE.test(String(c.peer_nick || '').trim()))

const body = []
for (const c of chats) {
  const raw = db.prepare(
    'SELECT message_id, send_user_id, send_user_name, text, created_at FROM chat_messages WHERE cid = ? ORDER BY created_at ASC'
  ).all(c.cid)
  // 同一条消息会被落库两次：发送时用本地临时 id（local-…）写一次，
  // 平台历史回读后按真实 id（<数字>.PNM）再写一次，时间差几十毫秒。
  // 按「同一发送方 + 5 秒窗口」聚簇，每簇只留正文最完整的那条。
  const WINDOW_MS = 5000
  const sorted = [...raw].sort((a, b) => (Number(a.created_at) || 0) - (Number(b.created_at) || 0))
  const clusters = []
  for (const m of sorted) {
    const at = Number(m.created_at) || 0
    const from = String(m.send_user_id || '')
    const body = String(m.text || '').trim()
    const last = clusters[clusters.length - 1]
    // 同一发送方 + 窗口内 + 正文相同（或其中一条是空）才算同一条的两次落库。
    // 正文不同必须另起一簇，否则买家连发三句不同的话会被合成一条。
    const sameBody = last && (body === '' || last.body === '' || body === last.body)
    if (last && last.from === from && sameBody && at - last.to <= WINDOW_MS) {
      last.items.push(m)
      last.to = at
      if (!last.body && body) last.body = body
    } else {
      clusters.push({ from, to: at, body, items: [m] })
    }
  }
  const score = (m) => {
    const len = String(m.text || '').trim().length
    const isLocal = String(m.message_id || '').startsWith('local-')
    return len * 1000 + (isLocal ? 0 : 100) + (Number(m.created_at) || 0) / 1e13
  }
  const msgs = clusters.map((cl) => cl.items.reduce((a, b) => (score(b) > score(a) ? b : a)))
  if (!msgs.length) continue
  const rows = msgs.map((m) => {
    const mine = String(m.send_user_id) === SELF
    const text = String(m.text || '').trim()
    if (!text) return ''
    return `<div class="msg ${mine ? 'me' : 'them'}">
      <div class="who">${mine ? '我方' : esc(m.send_user_name || '买家')} · ${fmt(m.created_at)}</div>
      <div class="bubble">${esc(text)}</div>
    </div>`
  }).join('')
  body.push(`<section class="chat">
    <h2>${esc(c.peer_nick || c.cid)} <small>${esc(c.cid)}${c.item_title ? ' · ' + esc(c.item_title) : ''} · ${msgs.length} 条</small></h2>
    ${rows}
  </section>`)
}

db.close()

const html = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<title>闲鱼客服对话记录</title>
<style>
  :root { color-scheme: light dark; }
  body { font: 14px/1.6 system-ui, -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif;
         max-width: 860px; margin: 0 auto; padding: 24px 16px 60px; background: #fafafa; color: #222; }
  @media (prefers-color-scheme: dark) { body { background:#16181c; color:#e6e6e6; } .bubble { background:#23262c; } .me .bubble { background:#1f4d3a; } }
  h1 { font-size: 20px; margin: 0 0 4px; }
  .meta { opacity:.6; font-size:12px; margin-bottom:24px; }
  .chat { margin-bottom: 32px; border-top: 1px solid rgba(127,127,127,.25); padding-top: 14px; }
  h2 { font-size: 15px; margin: 0 0 12px; }
  h2 small { font-weight: normal; opacity: .55; font-size: 12px; margin-left: 6px; }
  .msg { margin: 8px 0; display: flex; flex-direction: column; }
  .me { align-items: flex-end; }
  .who { font-size: 11px; opacity: .5; margin-bottom: 3px; }
  .bubble { max-width: 78%; padding: 8px 12px; border-radius: 12px; background: #eee; white-space: pre-wrap; word-break: break-word; }
  .me .bubble { background: #d9f2e4; }
</style></head><body>
<h1>闲鱼客服对话记录</h1>
<div class="meta">导出时间 ${fmt(Date.now())} · 共 ${body.length} 个会话 · 数据源 ${esc(dbPath)}</div>
${body.join('\n')}
</body></html>`

mkdirSync(dirname(outPath), { recursive: true })
writeFileSync(outPath, html, 'utf8')
console.log(`已导出 ${body.length} 个会话 -> ${outPath}`)