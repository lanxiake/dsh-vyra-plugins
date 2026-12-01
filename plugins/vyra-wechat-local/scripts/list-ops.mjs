// 从侧车源码里**枚举**它真正支持的全部 op。
//
// 上一版脚本硬编码了我猜的 op 名，结果 `resources.list` / `analytics.cache` 报
// 「未知的 op」——那不是我参数给错，是**这两个 op 根本不存在**（资源页与分析页
// 走的是宿主侧的 `lib/live/*.js`，不经过侧车）。
//
// 所以改成从源码枚举，不再猜。
//
// 跑法：node scripts/list-ops.mjs
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const VENDOR = new URL('../vendor/wechat/', import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1')

const ops = new Set()

for (const file of readdirSync(VENDOR)) {
  if (!file.startsWith('vyra_') || !file.endsWith('.py')) continue
  const text = readFileSync(join(VENDOR, file), 'utf8')
  // 两种写法都要认：
  //   DISPATCH = { "name": tool_x, ... }
  //   DISPATCH["name"] = tool_x
  for (const match of text.matchAll(/"([a-z][a-z0-9_]*)"\s*:\s*tool_[a-z0-9_]+/g)) ops.add(match[1])
  for (const match of text.matchAll(/DISPATCH\["([a-z][a-z0-9_]*)"\]\s*=/g)) ops.add(match[1])
}

const sorted = [...ops].sort()
console.log(`侧车 op 共 ${sorted.length} 个：`)
for (const op of sorted) console.log('  ' + op)