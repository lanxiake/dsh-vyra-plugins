// 用**真实的朋友圈加密字节**验证 ISAAC64 解密能不能解出真图片。
//
// 这是本轮最关键的一步。上一轮我用「HTTP 200 + image/png」当成功判据，
// 结果拿到的是 120×120 的「暂时无法查看」占位图 —— 判据本身是错的。
//
// 这次的判据是：**解出来的字节以 JPEG/PNG 文件头开头**，而且肉眼能看出是照片。
//
// 跑法：node scripts/verify-sns-decrypt.mjs
import { writeFileSync } from 'node:fs'
import { decrypt, looksLikeImage, imageMimeOf } from '../lib/live/sns-crypto.js'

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
  console.error('没有可用账号')
  process.exit(1)
}
console.log('账号:', account)

const timeline = await rpc('sns.timeline', { account, limit: 3 })
const media = (timeline?.data?.posts ?? []).flatMap((post) => post.media ?? [])
console.log(`拿到 ${media.length} 个媒体项\n`)

let decoded = 0
let checked = 0

for (const [index, item] of media.slice(0, 5).entries()) {
  const url = item.url || item.thumb || ''
  const key = String(item.key ?? '').trim()
  if (!url) continue
  checked += 1
  console.log(`[${index}] key=${key || '(空)'}`)

  // 直接连 CDN 取原始字节（走的还是那个受控转发，但要求 raw）。
  // 注意：现在的路由在没带 key 时**会拒绝**返回密文（`decrypt_required`），
  // 所以这里带上 key 拿解密结果，另外单独请求一次 raw 看原始字节。
  const rawRes = await fetch(`${BASE}/api/wechat-live/sns-media?raw=1&url=${encodeURIComponent(url)}`)
  const raw = rawRes.ok ? new Uint8Array(await rawRes.arrayBuffer()) : new Uint8Array(0)
  console.log(`    原始 ${raw.length} 字节，头 ${Buffer.from(raw.slice(0, 6)).toString('hex')}，是图片吗 ${looksLikeImage(raw) ? '是' : '否'}`)

  if (!key) {
    console.log('    没有 key，跳过\n')
    continue
  }

  const plain = decrypt(raw, key)
  const ok = looksLikeImage(plain)
  console.log(`    解密后头 ${Buffer.from(plain.slice(0, 6)).toString('hex')}，是图片吗 ${ok ? `是（${imageMimeOf(plain)}）` : '否'}`)
  if (ok) {
    decoded += 1
    const ext = imageMimeOf(plain) === 'image/png' ? 'png' : 'jpg'
    const out = `C:/myself/projects/my/open-source/sns-${index}.${ext}`
    writeFileSync(out, Buffer.from(plain))
    console.log(`    已保存 ${out}（${plain.length} 字节）`)
  }
  console.log('')
}

console.log(`\n结果：${decoded} / ${checked} 解出了真图片`)
process.exitCode = decoded > 0 ? 0 : 1