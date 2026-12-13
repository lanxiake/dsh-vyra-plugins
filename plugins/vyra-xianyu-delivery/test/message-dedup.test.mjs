// 对话去重：同一条消息被落库两次，只保留一条。
//
// 现场：AI 客服的每条回复在「对话记录」里都显示两遍。
// 原因不是显示层，而是库里本来就有两条：
//   发送时先用本地临时 id（local-<毫秒>-<随机>）写一次，正文完整；
//   平台历史回读后又按真实 id（<数字>.PNM）写一次，正文有时反而空。
// 两者 message_id 不同、created_at 差几十毫秒，只按 id 去重去不掉。
//
// 策略：按「同一发送方 + 5 秒窗口」聚簇，每簇留正文最完整的那条。
// 关键边界：相隔几分钟的同样内容是真的说了两次，必须都保留。
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const INDEX = readFileSync(fileURLToPath(new URL('../index.js', import.meta.url)), 'utf8')
const SCRIPT = readFileSync(fileURLToPath(new URL('../scripts/export-transcript.mjs', import.meta.url)), 'utf8')

let pass = 0
let fail = 0
const failures = []
function check(name, fn) {
  try { fn(); pass += 1; console.log('  ✔ ' + name) } catch (e) { fail += 1; failures.push(name + ' :: ' + (e?.message || e)); console.log('  ✖ ' + name + ' -> ' + (e?.message || e)) }
}
function assert(c, m) { if (!c) throw new Error(m || 'assert failed') }
function eq(a, b, m) { if (a !== b) throw new Error(`${m || 'not equal'}: ${a} !== ${b}`) }

// 把「聚簇 + 打分」逻辑抽出来单独跑，验证边界
const WINDOW_MS = 5000
function dedupe(raw) {
  const sorted = [...raw].sort((a, b) => (Number(a.created_at) || 0) - (Number(b.created_at) || 0))
  const clusters = []
  for (const m of sorted) {
    const at = Number(m.created_at) || 0
    const from = String(m.send_user_id || '')
    const body = String(m.text || '').trim()
    const last = clusters[clusters.length - 1]
    const sameBody = last && (body === '' || last.body === '' || body === last.body)
    if (last && last.from === from && sameBody && at - last.to <= WINDOW_MS) {
      last.items.push(m); last.to = at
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
  return clusters.map((c) => c.items.reduce((a, b) => (score(b) > score(a) ? b : a)))
}

console.log('=== 1. 本地临时 id + 平台 id 重复 → 只留一条 ===')
check('同一句话 17ms 内落库两次', () => {
  const out = dedupe([
    { message_id: '4429234153100.PNM', send_user_id: 'me', text: '在的，定制是100', created_at: 1796608814337 },
    { message_id: 'local-1796608814354-x', send_user_id: 'me', text: '在的，定制是100', created_at: 1796608814354 },
  ])
  eq(out.length, 1, '应只剩一条')
})
check('保留正文更完整的那条（平台那条是空的）', () => {
  const out = dedupe([
    { message_id: '4437961025766.PNM', send_user_id: 'me', text: '', created_at: 1796526393807 },
    { message_id: 'local-1796526394046-x', send_user_id: 'me', text: '啊对，那是另一个链接', created_at: 1796526394046 },
  ])
  eq(out.length, 1)
  eq(out[0].text, '啊对，那是另一个链接', '留下了空正文那条')
})
check('两边正文一样长时优先平台 id', () => {
  const out = dedupe([
    { message_id: 'local-1000-x', send_user_id: 'me', text: '同样长的一句', created_at: 1000 },
    { message_id: '999.PNM', send_user_id: 'me', text: '同样长的一句', created_at: 1017 },
  ])
  eq(out.length, 1)
  eq(out[0].message_id, '999.PNM', '应保留平台 id')
})

console.log('=== 2. 不能误删真实重复 ===')
check('相隔 2 分钟的同样内容各保留', () => {
  const out = dedupe([
    { message_id: 'a.PNM', send_user_id: 'me', text: '在的', created_at: 1000000 },
    { message_id: 'b.PNM', send_user_id: 'me', text: '在的', created_at: 1000000 + 2 * 60 * 1000 },
  ])
  eq(out.length, 2, '时间差超出窗口，是两次真实发言')
})
check('不同发送方同样的字不合并', () => {
  const out = dedupe([
    { message_id: 'a.PNM', send_user_id: 'me', text: '好', created_at: 1000 },
    { message_id: 'b.PNM', send_user_id: 'buyer', text: '好', created_at: 1010 },
  ])
  eq(out.length, 2, '买卖双方各说一句，不能合并')
})
check('连续多条各簇独立', () => {
  const out = dedupe([
    { message_id: '1.PNM', send_user_id: 'b', text: '你好', created_at: 1000 },
    { message_id: '2.PNM', send_user_id: 'b', text: '在吗', created_at: 2000 },
    { message_id: '3.PNM', send_user_id: 'b', text: '多少钱', created_at: 3000 },
  ])
  eq(out.length, 3)
})
check('单条消息原样保留', () => {
  const out = dedupe([{ message_id: 'a.PNM', send_user_id: 'me', text: 'x', created_at: 1 }])
  eq(out.length, 1)
  eq(out[0].text, 'x')
})

console.log('=== 3. 两处实现保持一致 ===')
check('serviceChatMessages 用聚簇 + 正文判定去重', () => {
  assert(/const clusters = \[\]/.test(INDEX), 'index.js 没有聚簇')
  assert(/const sameBody = last && \(body === '' \|\| last\.body === '' \|\| body === last\.body\)/.test(INDEX),
    '聚簇必须带正文判定，否则买家连发不同的话会被合并')
  assert(/last\.from === from && sameBody && at - last\.to <= WINDOW_MS/.test(INDEX), '聚簇条件不对')
  assert(/const score = \(m\) =>/.test(INDEX), '没有打分函数')
})
check('export-transcript 用同一套逻辑', () => {
  assert(/const clusters = \[\]/.test(SCRIPT), '导出脚本没有聚簇')
  assert(/const sameBody = last && \(body === '' \|\| last\.body === '' \|\| body === last\.body\)/.test(SCRIPT),
    '导出脚本缺少正文判定')
  assert(/last\.from === from && sameBody && at - last\.to <= WINDOW_MS/.test(SCRIPT), '导出脚本聚簇条件不一致')
  assert(/const score = \(m\) =>/.test(SCRIPT), '导出脚本没有打分')
})
check('两边的窗口都是 5000ms', () => {
  assert(/const WINDOW_MS = 5000/.test(INDEX), 'index.js 窗口不是 5000')
  assert(/const WINDOW_MS = 5000/.test(SCRIPT), '导出脚本窗口不是 5000')
})

console.log('')
console.log(`结果：pass=${pass} fail=${fail}`)
if (failures.length) { for (const f of failures) console.log('  - ' + f); process.exit(1) }