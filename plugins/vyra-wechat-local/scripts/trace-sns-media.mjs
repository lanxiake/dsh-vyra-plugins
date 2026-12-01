// 查「朋友圈图片到底卡在哪一环」：从侧车原始返回，一路看到页面能用的形状。
//
// 用户：「朋友圈还是看不到图片」。
//
// 已知：重启后 `sns.timeline` 返回的媒体 49/49 都有 `cached: true` + `src`，
// 而 `normalizeMedia` 的取值逻辑也是对的。所以断点在中间某一环。
// 这个脚本把**每一环的真实数据**打出来，不再靠读代码推断。
//
// 跑法：node scripts/trace-sns-media.mjs [baseUrl]
const BASE = process.argv[2] || process.env.DSH_URL || 'http://127.0.0.1:61290'

async function rpc(op, args = {}) {
  const res = await fetch(`${BASE}/api/wechat-live/rpc`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ op, args }),
  })
  const body = await res.json().catch(() => ({}))
  return body
}

const accounts = await rpc('accounts')
const account = accounts?.data?.active
console.log('账号:', account)

// ── 第 1 环：侧车原始返回 ──────────────────────────────
const timeline = await rpc('sns.timeline', { account, limit: 3 })
const posts = timeline?.data?.posts ?? []
const media = posts.flatMap((p) => p.media ?? [])
console.log(`\n[1] sns.timeline 原始返回：${posts.length} 帖 / ${media.length} 个媒体`)
for (const item of media.slice(0, 3)) {
  console.log('    ', JSON.stringify({
    cached: item.cached,
    hasSrc: typeof item.src === 'string' && item.src.length > 0,
    src: String(item.src ?? '').slice(0, 70),
    url: String(item.url ?? '').slice(0, 40),
  }))
}

// ── 第 2 环：图片 URL 能不能取到 ────────────────────────
console.log('\n[2] 直接请求第一个 src：')
const first = media.find((item) => item.src)
if (first) {
  const res = await fetch(BASE + first.src)
  console.log('    ', res.status, res.headers.get('content-type'), res.headers.get('content-length'))
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    console.log('     响应:', String(text).slice(0, 200))
  }
} else {
  console.log('     没有可用的 src —— 断点在第 1 环')
}

// ── 第 3 环：宿主侧 normalizeMedia 会不会丢掉它 ───────────
console.log('\n[3] 用 lib/live/sns.js 的 normalizeMedia 过一遍：')
const { normalizeMedia } = await import('../lib/live/sns.js')
const normalized = normalizeMedia(media)
for (const item of normalized.slice(0, 3)) {
  console.log('    ', JSON.stringify({ key: item.key, cached: item.cached, src: String(item.src).slice(0, 60) }))
}
const withSrc = normalized.filter((item) => item.src)
console.log(`    结果：${withSrc.length}/${normalized.length} 有 src`)