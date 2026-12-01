// 用 WeFlow 已经缓存好的朋友圈图片来验证：**图片本身是能拿到的**，只是 CDN 链接过期了。
//
// ## 背景
//
// 实测这个 CDN 地址现在只回一张 120×120「暂时无法查看」占位图（带 referer 才 200），
// 其它请求头全部 400 —— 说明**链接过期了**。
//
// 而 WeFlow 能显示图片，是因为它 `fetchAndDecryptImage` 的第一件事是**读本地缓存**
// （`getCacheFilePath` = md5(规范化 URL) + `.jpg`，目录 `<Documents>/WeFlow/sns_cache`）。
//
// 这个脚本验证三件事：
//   1. 用消息里的 URL 算 md5，能否在 WeFlow 的缓存里找到对应文件；
//   2. 找到的那些是不是真图片（不是占位图）；
//   3. 如果找到，把路径打出来——**顺带证明"我们也能读那份缓存"**。
//
// 跑法：node scripts/probe-sns-cache.mjs
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { looksLikeImage, imageMimeOf } from '../lib/live/sns-crypto.js'

const BASE = process.argv[2] || process.env.DSH_URL || 'http://127.0.0.1:61290'
const CACHE = join(homedir(), 'Documents', 'WeFlow', 'sns_cache')

async function rpc(op, args = {}) {
  const res = await fetch(`${BASE}/api/wechat-live/rpc`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ op, args }),
  })
  return res.json().catch(() => ({}))
}

/** WeFlow 的 `normalizeCacheUrl`：去掉查询串（它用规范 URL 的 md5 当文件名）。 */
function normalizeUrl(url) {
  try {
    const parsed = new URL(url)
    parsed.search = ''
    return parsed.toString()
  } catch {
    return String(url).split('?')[0]
  }
}

const md5 = (text) => createHash('md5').update(text).digest('hex')

console.log('WeFlow 缓存目录:', CACHE)
console.log('里面有多少文件:', existsSync(CACHE) ? readdirSync(CACHE).length : '(目录不存在)')
console.log('')

const account = (await rpc('accounts'))?.data?.active
const timeline = await rpc('sns.timeline', { account, limit: 10 })
const media = (timeline?.data?.posts ?? []).flatMap((post) => post.media ?? [])
console.log(`时间线里有 ${media.length} 个媒体项\n`)

let found = 0
let real = 0

for (const [index, item] of media.slice(0, 10).entries()) {
  const url = String(item.url || item.thumb || '')
  if (!url) continue

  // 两种命名都试：规范化 URL（新版）与完整 URL（旧版，WeFlow 有迁移逻辑）
  for (const [label, hash] of [
    ['规范化', md5(normalizeUrl(url))],
    ['完整URL', md5(url)],
  ]) {
    for (const ext of ['.jpg', '.png', '']) {
      const path = join(CACHE, `${hash}${ext}`)
      if (!existsSync(path)) continue
      const data = new Uint8Array(readFileSync(path))
      const ok = looksLikeImage(data)
      if (ok) {
        real += 1
        found += 1
        console.log(`[${index}] ${label}命中 ${hash}${ext}  ${data.length}B ${imageMimeOf(data)}`)
        break
      }
    }
  }
}

console.log(`\n命中并是真图片：${real} / ${Math.min(10, media.length)}`)

// 顺便统计：缓存里有多少是"真图片"（不是占位图）
if (existsSync(CACHE)) {
  let images = 0
  let placeholders = 0
  for (const name of readdirSync(CACHE)) {
    try {
      const data = new Uint8Array(readFileSync(join(CACHE, name)))
      if (!looksLikeImage(data)) continue
      // 占位图固定是 5093 字节的 120×120 PNG
      if (data.length < 6000 && imageMimeOf(data) === 'image/png') placeholders += 1
      else images += 1
    } catch {
      // 读不了就跳过
    }
  }
  console.log(`缓存里：${images} 张像真照片，${placeholders} 张像占位图`)
}