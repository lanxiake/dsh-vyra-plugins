// 不经路由、直接连 CDN，验证 ISAAC64 解密是否正确。
//
// 这样能在**重启 DSH 之前**就确认算法对不对——省一轮来回。
// 如果这里解出来是照片，那重启后页面就一定能看到图。
//
// 跑法：node scripts/verify-decrypt-direct.mjs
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
const timeline = await rpc('sns.timeline', { account, limit: 3 })
const media = (timeline?.data?.posts ?? []).flatMap((post) => post.media ?? [])
console.log(`账号 ${account}，${media.length} 个媒体项\n`)

let decoded = 0
let checked = 0

// **完全照抄 WeFlow 的请求头**（`snsService.fetchAndDecryptImage` 第 2288-2294 行）：
//   User-Agent: Chrome/107 桌面 UA
//   Accept: */*
//   Accept-Language: zh-CN,zh;q=0.9
//   Connection: keep-alive
//
// 之前我用的是 `user-agent: WeChat` + `referer: servicewechat.com`，
// 拿到的是 CDN 的「暂时无法查看」占位图。CDN 认的是**浏览器 UA**，
// 给它一个 `WeChat` 反而像客户端爬虫。这是我上一轮判错的直接原因。
const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/107.0.0.0 Safari/537.36',
  Accept: '*/*',
  'Accept-Language': 'zh-CN,zh;q=0.9',
  Connection: 'keep-alive',
}

for (const [index, item] of media.slice(0, 4).entries()) {
  const url = item.url || item.thumb || ''
  const key = String(item.key ?? '').trim()
  if (!url || !key) continue
  checked += 1

  let raw
  try {
    const res = await fetch(url, { headers: HEADERS })
    if (!res.ok) {
      console.log(`[${index}] CDN ${res.status}，跳过`)
      continue
    }
    raw = new Uint8Array(await res.arrayBuffer())
  } catch (err) {
    console.log(`[${index}] 取字节失败：${err.message}`)
    continue
  }

  const rawIsImage = looksLikeImage(raw)
  console.log(`[${index}] key=${key}`)
  console.log(`    原始 ${raw.length} 字节，头 ${Buffer.from(raw.slice(0, 6)).toString('hex')}，是图片吗 ${rawIsImage ? '是（占位图）' : '否（密文）'}`)

  const plain = decrypt(raw, key)
  const ok = looksLikeImage(plain)
  console.log(`    解密后 ${plain.length} 字节，头 ${Buffer.from(plain.slice(0, 6)).toString('hex')}，是图片吗 ${ok ? `是（${imageMimeOf(plain)}）` : '否'}`)

  if (ok) {
    decoded += 1
    const ext = imageMimeOf(plain) === 'image/png' ? 'png' : 'jpg'
    const out = `C:/myself/projects/my/open-source/sns-${index}.${ext}`
    writeFileSync(out, Buffer.from(plain))
    console.log(`    已保存 ${out}（${plain.length} 字节）`)
  }
  console.log('')
}

console.log(`结果：${decoded} / ${checked} 解出了真图片`)
process.exitCode = decoded > 0 ? 0 : 1