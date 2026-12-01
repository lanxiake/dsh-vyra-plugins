// 反推 WeFlow 缓存文件名用的到底是哪个字段。
//
// 已知：`C:\Users\75791\Documents\WeFlow\sns_cache` 里有 142 个 `md5.jpg`，全是真照片。
// 但用消息里 `url` / `thumb` 算 md5（规范化或完整）**都匹配不上**。
//
// 所以文件名用的可能是**另一个字段**（`token` / `thumbToken` / `md5` / `key`），
// 或者是 URL 的另一种形态。这里把所有合理组合都试一遍，命中一个就说明规律。
//
// 跑法：node scripts/probe-sns-cache-key.mjs
import { createHash } from 'node:crypto'
import { existsSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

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

const md5 = (text) => createHash('md5').update(String(text)).digest('hex')
const names = new Set(readdirSync(CACHE).map((name) => name.replace(/\.(jpg|png)$/, '')))

const account = (await rpc('accounts'))?.data?.active
const timeline = await rpc('sns.timeline', { account, limit: 10 })
const media = (timeline?.data?.posts ?? []).flatMap((post) => post.media ?? [])

/** 一个媒体项能算出的所有候选串。 */
function candidates(item) {
  const url = String(item.url ?? '')
  const thumb = String(item.thumb ?? '')
  const out = []
  const push = (label, value) => {
    if (value) out.push([label, String(value)])
  }

  for (const [label, value] of [['url', url], ['thumb', thumb]]) {
    if (!value) continue
    push(`${label}`, value)
    push(`${label} 去查询串`, value.split('?')[0])
    push(`${label} 换 https`, value.replace(/^http:/, 'https:'))
    push(`${label} https+去查询串`, value.replace(/^http:/, 'https:').split('?')[0])
    // 有的实现会把 `/0` 或 `/150` 去掉
    push(`${label} 去掉尾段数字`, value.replace(/\/\d+$/, ''))
  }
  // 其余字段直接当种子
  push('token', item.token)
  push('thumbToken', item.thumbToken)
  push('md5', item.md5)
  push('key', item.key)
  push('token+url', `${item.token ?? ''}${url}`)
  push('url+token', `${url}${item.token ?? ''}`)
  return out
}

let hits = 0
for (const [index, item] of media.slice(0, 10).entries()) {
  for (const [label, text] of candidates(item)) {
    const hash = md5(text)
    if (names.has(hash)) {
      hits += 1
      console.log(`[${index}] 命中！用【${label}】算 md5 = ${hash}`)
      console.log(`     原文: ${text.slice(0, 90)}`)
      break
    }
  }
}

console.log(`\n${hits} / ${Math.min(10, media.length)} 命中`)

// 反过来的线索：缓存文件名里有没有与消息字段**直接相等**的（不是 md5）
for (const item of media.slice(0, 3)) {
  for (const field of ['md5', 'token', 'key']) {
    const value = String(item[field] ?? '')
    if (value && names.has(value)) console.log(`文件名直接等于 ${field}: ${value}`)
  }
}

console.log('\n缓存文件名样例（前 3 个）:')
for (const name of [...names].slice(0, 3)) console.log('  ' + name)