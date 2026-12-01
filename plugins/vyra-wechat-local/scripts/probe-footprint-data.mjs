// 看 `footprint.get` 返回的数据里**有没有够画时间轴的细粒度**。
//
// WeFlow 的足迹页主体是一条时间轴：每一段是「某人和我在某个时段有往来」，
// 带起止时间、收到/发送条数、是否已回复。
//
// 我需要确认我们的后端给的 `footprint.get` 里有没有这些字段——
// 没有的话，先补后端（用户说"后端功能也要克隆"），而不是硬画一个空壳。
//
// 跑法：node scripts/probe-footprint-data.mjs [baseUrl]
const BASE = process.argv[2] || process.env.DSH_URL || 'http://127.0.0.1:61290'

async function rpc(op, args = {}) {
  const res = await fetch(`${BASE}/api/wechat-live/rpc`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ op, args }),
  })
  return res.json().catch(() => ({}))
}

const account = (await rpc('accounts'))?.data?.active
if (!account) {
  console.error('没有账号')
  process.exit(1)
}

// 取今天（WeFlow 截图里的范围）
const now = new Date()
const pad = (n) => String(n).padStart(2, '0')
const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
const start = Math.floor(new Date(`${today}T00:00:00`).getTime() / 1000)
const end = start + 86400

const answer = await rpc('footprint.get', { account, since: start, until: end })
const view = answer?.data ?? {}
console.log('op 返回:', answer.ok === false ? `${answer.error_code} ${answer.detail ?? ''}` : 'ok')
console.log('\n顶层字段:', Object.keys(view).join(', '))

for (const [key, value] of Object.entries(view)) {
  if (Array.isArray(value)) {
    console.log(`\n${key}: 数组，${value.length} 条`)
    if (value.length > 0) {
      console.log('  第一条的字段:', Object.keys(value[0] ?? {}).join(', '))
      console.log('  内容:', JSON.stringify(value[0]).slice(0, 300))
    }
  } else if (value && typeof value === 'object') {
    console.log(`\n${key}: 对象 → ${Object.keys(value).join(', ')}`)
  } else {
    console.log(`${key}: ${String(value).slice(0, 60)}`)
  }
}

// 时间轴需要什么：每段的 起时间 / 止时间 / 会话 / 收条数 / 发条数 / 是否已回
console.log('\n=== 画时间轴需要的字段，有没有 ===')
const need = ['startedAt', 'endedAt', 'start', 'end', 'ts', 'time', 'talker', 'name', 'mine', 'theirs', 'received', 'sent', 'replied']
const sample = JSON.stringify(view)
for (const field of need) {
  console.log(`  ${field.padEnd(12)} ${sample.includes(`"${field}"`) ? '有' : '没有'}`)
}