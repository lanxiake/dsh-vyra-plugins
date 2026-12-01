// 探明朋友圈图片**到底怎样才能取到真图**（而不是那张占位图）。
//
// 已知：
//   - `url` 与 `thumb` 用带 referer 的请求 → 200，但内容是 120×120「暂时无法查看」占位 PNG；
//   - 换成浏览器 UA、不带 referer → 400；
//   - 用 ISAAC64 解那份 5093 字节 → 解完不是图片（因为它本来就是明文占位图）。
//
// 所以问题不在解密，在**取**。这个脚本穷举常见的变体，把每一种的结果打出来：
//   http / https、带不带 referer、带不带 ?tp=webp、url vs thumb、token 拼在查询串里。
//
// 跑法：node scripts/probe-sns-fetch.mjs
import { looksLikeImage, imageMimeOf } from '../lib/live/sns-crypto.js'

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
const timeline = await rpc('sns.timeline', { account, limit: 1 })
const item = (timeline?.data?.posts ?? []).flatMap((post) => post.media ?? [])[0]
if (!item) {
  console.error('没有媒体项')
  process.exit(1)
}

const chrome = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/107.0.0.0 Safari/537.36'
const wechat = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) WeChat/3.9.0 Chrome/81.0.4044.138 Safari/537.36'

/** 占位图的指纹：5093 字节、PNG、120×120。 */
function describe(buffer) {
  const bytes = new Uint8Array(buffer)
  const isImg = looksLikeImage(bytes)
  const mime = isImg ? imageMimeOf(bytes) : '(不是图片)'
  // PNG 的 IHDR 里第 16-24 字节是宽高（大端）
  let size = ''
  if (isImg && mime === 'image/png' && bytes.length > 24) {
    const width = (bytes[16] << 24) | (bytes[17] << 16) | (bytes[18] << 8) | bytes[19]
    const height = (bytes[20] << 24) | (bytes[21] << 16) | (bytes[22] << 8) | bytes[23]
    size = ` ${width}×${height}`
  }
  return `${bytes.length}B ${mime}${size}`
}

const base = String(item.url || '')
const https = base.replace(/^http:/, 'https:')
const withKey = (u) => `${u}${u.includes('?') ? '&' : '?'}key=${encodeURIComponent(String(item.key ?? ''))}`
const withToken = (u) => `${u}${u.includes('?') ? '&' : '?'}token=${encodeURIComponent(String(item.token ?? ''))}`

const VARIANTS = [
  ['http + referer wechat', base, { referer: 'https://servicewechat.com/', 'user-agent': 'WeChat' }],
  ['http + chrome UA 无 referer', base, { 'user-agent': chrome }],
  ['http + wechat UA', base, { 'user-agent': wechat }],
  ['http + 无 UA', base, {}],
  ['https + chrome UA', https, { 'user-agent': chrome }],
  ['https + referer', https, { referer: 'https://servicewechat.com/', 'user-agent': chrome }],
  ['http + ?tp=webp', `${base}?tp=webp`, { 'user-agent': chrome }],
  ['http + token 查询串', withToken(base), { 'user-agent': chrome }],
  ['http + key 查询串', withKey(base), { 'user-agent': chrome }],
  ['thumb(150) + chrome', String(item.thumb || ''), { 'user-agent': chrome }],
]

console.log('媒体项：')
console.log('  url       ', base)
console.log('  thumb     ', item.thumb)
console.log('  key       ', item.key)
console.log('  token     ', String(item.token ?? '').slice(0, 40))
console.log('  encIdx    ', item.encIdx)
console.log('')

for (const [label, url, headers] of VARIANTS) {
  if (!url) {
    console.log(`${label.padEnd(28)} (没有这个 URL)`)
    continue
  }
  try {
    const res = await fetch(url, { headers, redirect: 'follow' })
    if (!res.ok) {
      console.log(`${label.padEnd(28)} HTTP ${res.status}`)
      continue
    }
    const buffer = await res.arrayBuffer()
    console.log(`${label.padEnd(28)} HTTP ${res.status}  ${describe(buffer)}${String(res.headers.get('x-enc')) === '1' ? '  x-enc=1' : ''}`)
  } catch (err) {
    console.log(`${label.padEnd(28)} 失败：${err.message}`)
  }
}