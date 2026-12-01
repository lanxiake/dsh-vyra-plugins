// 到**微信自己的缓存**里找朋友圈图片。
//
// ## 走到这一步的原因
//
// 已经排除的：
//   - CDN 直取：只回一张 120×120「暂时无法查看」占位图，其它请求头全 400（链接过期）；
//   - ISAAC64 解密：算法写好了、跨语言一致、自检通过，但**拿到的字节本来就是明文占位图**，
//     没有密文可解；
//   - WeFlow 的 `sns_cache`：142 张真照片，但用消息里的 url/token/md5/key 各种组合算 md5
//     都对不上（0/10）——那是它浏览别的内容时缓存的。
//
// 还没查的：**微信客户端自己的缓存**。用户如果在微信里看过朋友圈，图就在本机。
//
// 这个脚本拿朋友圈媒体的 `md5` 去扫微信的 `HttpResource` 与 `msg/attach`，
// 看能不能按 md5 直接命中真图片。
//
// 跑法：node scripts/probe-wechat-image-cache.mjs
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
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
const ROOT = join(homedir(), 'Documents', 'xwechat_files', `${account}_9c2d`)

/** 收集所有候选目录里的文件（相对文件名 → 完整路径）。 */
function collectDirs() {
  const dirs = []
  const cache = join(ROOT, 'cache')
  if (existsSync(cache)) {
    for (const month of readdirSync(cache)) {
      const resource = join(cache, month, 'HttpResource')
      if (existsSync(resource)) dirs.push(resource)
    }
  }
  const attach = join(ROOT, 'msg', 'attach')
  if (existsSync(attach)) dirs.push(attach)
  return dirs
}

const dirs = collectDirs()
console.log('扫描目录：')
for (const dir of dirs) console.log('  ' + dir)

/** 把目录里的文件建成「小写文件名 → 路径」索引。 */
const index = new Map()
for (const dir of dirs) {
  const walk = (current, depth) => {
    if (depth > 4) return
    let entries
    try {
      entries = readdirSync(current, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const full = join(current, entry.name)
      if (entry.isDirectory()) {
        walk(full, depth + 1)
        continue
      }
      // 索引三种键：完整名、去掉扩展名、小写
      const name = entry.name.toLowerCase()
      index.set(name, full)
      const dot = name.lastIndexOf('.')
      if (dot > 0) index.set(name.slice(0, dot), full)
    }
  }
  walk(dir, 0)
}
console.log(`\n索引了 ${index.size} 个文件名\n`)

const timeline = await rpc('sns.timeline', { account, limit: 10 })
const media = (timeline?.data?.posts ?? []).flatMap((post) => post.media ?? [])
console.log(`时间线 ${media.length} 个媒体项\n`)

let hits = 0
for (const [i, item] of media.slice(0, 10).entries()) {
  const md5 = String(item.md5 ?? '').toLowerCase()
  if (!md5) continue
  const hit = index.get(md5)
  if (!hit) {
    console.log(`[${i}] md5=${md5} 未命中`)
    continue
  }
  const data = new Uint8Array(readFileSync(hit))
  const ok = looksLikeImage(data)
  console.log(`[${i}] md5=${md5} 命中 ${hit}`)
  console.log(`      ${statSync(hit).size}B ${ok ? imageMimeOf(data) : '(不是图片)'}`)
  if (ok) hits += 1
}

console.log(`\n按 md5 命中真图片：${hits} / ${Math.min(10, media.length)}`)