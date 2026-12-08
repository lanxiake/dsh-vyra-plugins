/**
 * 批量 bump 插件版本号（只改 `package.json` 的 `version` 字段）。
 *
 * 为什么要一个脚本而不是手改：这些 `package.json` 里有大量中文描述，
 * 用 PowerShell 的 `Set-Content` / `-replace` 会破坏编码（本项目已经踩过多次，
 * 表现为中文变 `?`）。这里用 Node 读改写，`JSON.stringify` 保证格式正确，
 * 并且**只**动 `version` 这一个键 —— 其余键的顺序、缩进、内容原样保留。
 *
 * 用法：node scripts/bump-versions.mjs <dir>=<version> [<dir>=<version> ...] [--apply]
 *
 * 不给 `--apply` 时只打印将要做什么（dry run）。
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const root = join(import.meta.dirname, '..')
const args = process.argv.slice(2)
const apply = args.includes('--apply')
const pairs = args.filter((item) => !item.startsWith('--'))

if (pairs.length === 0) {
  console.error('用法：node scripts/bump-versions.mjs <dir>=<version> [...] [--apply]')
  process.exit(2)
}

const SEMVER = /^\d+\.\d+\.\d+$/
let changed = 0

for (const pair of pairs) {
  const index = pair.lastIndexOf('=')
  const dir = pair.slice(0, index)
  const next = pair.slice(index + 1)
  if (!SEMVER.test(next)) {
    console.error(`✖ ${dir}: "${next}" 不是 x.y.z 形式`)
    process.exitCode = 1
    continue
  }
  const file = join(root, 'plugins', dir, 'package.json')
  const before = JSON.parse(readFileSync(file, 'utf8'))
  if (before.version === next) {
    console.log(`= ${dir}: 已经是 ${next}，跳过`)
    continue
  }
  // 只改 version，其余键（含顺序与嵌套）保持原样。
  const after = { ...before, version: next }
  console.log(`${apply ? '✔' : '·'} ${dir}: ${before.version} → ${next}`)
  if (apply) {
    writeFileSync(file, `${JSON.stringify(after, null, 2)}\n`, 'utf8')
    changed += 1
  }
}

console.log(apply ? `\n已改 ${changed} 个 package.json` : '\n（dry run：加 --apply 才真改）')
