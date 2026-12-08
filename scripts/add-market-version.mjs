/**
 * 在 `scripts/market-manifest.ts` 里给若干插件**新增**一条版本记录。
 *
 * ## 为什么用脚本而不是手工编辑
 *
 * 这个文件 188 KB，六个插件的 `versions` 块形状相同但周围内容各异。手改六处很容易
 * 插错缩进（TypeScript 里那只是缩进，插错行就变成语法错误），而且没法自检。
 *
 * ## 它做的检查（每条都为了拦住一类真实事故）
 *
 * 1. **条目必须已存在**：找不到 `name: '<pkg>'` 就报错，不会新建一个插件条目 ——
 *    新收录（像 `dsh-vyra-media-studio`）必须是**人**决定的事，不该由补版本脚本顺带做。
 * 2. **版本不能已存在**：同一个版本号登记两次，`verify-index-fresh` 会红，
 *    而且"重 pin 一个已发布的版本"会让用户已经解析过的安装源变掉。
 * 3. **commit 必须是完整 40 位 SHA**：短 SHA 在 `build:index` 之后装不上。
 *
 * ## 格式约定
 *
 * 新版本插到 `versions: {` 之后的**第一个**位置 —— 文件里既有条目都是新→旧排列
 * （`0.1.0` 在 `0.0.x` 之上），照这个顺序插入才不会打乱阅读顺序。
 *
 * 用法：
 *   node scripts/add-market-version.mjs --dry-run
 *   node scripts/add-market-version.mjs --commit <40位SHA> --apply
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const root = join(import.meta.dirname, '..')
const file = join(root, 'scripts', 'market-manifest.ts')

const args = process.argv.slice(2)
const apply = args.includes('--apply')
const commitIndex = args.indexOf('--commit')
const commit = commitIndex >= 0 ? args[commitIndex + 1] : ''

if (!/^[0-9a-f]{40}$/.test(commit ?? '')) {
  console.error('用法：node scripts/add-market-version.mjs --commit <40位commit SHA> [...] [--apply]')
  process.exit(2)
}

/**
 * 要登记的版本。
 *
 * `pkg` = `package.json` 里的 `name`（也就是索引里的名字）；
 * `dir` = 插件目录（安装源里的 `path`）。
 *
 * `publishTimestamp` 用 2026-12-08 00:00 UTC —— 与既有条目同一个口径（"这一版切出来的那天"）。
 * 用固定值而不是 `Date.now()`：同一批发布应当有同一个时间戳，重建索引才会字节一致。
 */
const PUBLISH_TS = 1796688000
const TARGETS = [
  { pkg: 'dsh-expert-orchestrator', dir: 'plugins/dsh-expert-orchestrator', version: '2.14.3' },
  { pkg: 'dsh-vyra-agent-team', dir: 'plugins/dsh-vyra-agent-team', version: '0.2.0' },
  { pkg: 'dsh-vyra-dsh-console', dir: 'plugins/vyra-dsh-console', version: '0.4.2' },
  { pkg: 'dsh-vyra-file-manager', dir: 'plugins/vyra-file-manager', version: '0.5.2' },
  { pkg: 'dsh-vyra-free-theme', dir: 'plugins/vyra-free-theme', version: '0.2.0' },
  { pkg: 'dsh-vyra-screen-recorder', dir: 'plugins/vyra-screen-recorder', version: '0.5.1' },
  { pkg: 'dsh-vyra-skill-mcp-manager', dir: 'plugins/vyra-skill-mcp-manager', version: '1.5.1' },
  { pkg: 'dsh-vyra-xianyu-delivery', dir: 'plugins/vyra-xianyu-delivery', version: '0.11.11' },
]

let text = readFileSync(file, 'utf8')
let inserted = 0

for (const target of TARGETS) {
  const nameAt = text.indexOf(`name: '${target.pkg}',`)
  if (nameAt < 0) {
    console.error(`✖ 找不到条目 ${target.pkg}（新收录要人工决定，本脚本不代劳）`)
    process.exitCode = 1
    continue
  }
  const versionsAt = text.indexOf('versions: {', nameAt)
  if (versionsAt < 0) {
    console.error(`✖ ${target.pkg} 没有 versions 块`)
    process.exitCode = 1
    continue
  }
  // 已经登记过这个版本就跳过（重跑幂等）。
  //
  // ⚠️ 这段区间的右边界必须取"下一个插件条目"或 `metadata:` 中**先到**的那个。
  //    第一版只找 `metadata:`，而 free-theme 条目里没有 `metadata:`（它是最早那批），
  //    于是区间一路吞进后面几个插件的 `versions`，把别人登记的版本号当成自己的 ——
  //    结果 0.2.0 被判为"已登记"跳过，发布悄悄漏掉一个插件。
  //    同时正则只能匹配**行首版本键**，否则块内注释里提到的版本号也会误判。
  const nextEntry = text.indexOf("\n      name: '", nameAt + 1)
  const metaAt = text.indexOf('metadata:', versionsAt)
  const candidates = [nextEntry, metaAt].filter((at) => at > versionsAt)
  const end = candidates.length === 0 ? text.length : Math.min(...candidates)
  const scope = text.slice(versionsAt, end)
  const registered = new RegExp(`^\\s*'${target.version.replace(/\./g, '\\.')}':\\s*\\{`, 'm').test(scope)
  if (registered) {
    console.log(`= ${target.pkg}: ${target.version} 已登记，跳过`)
    continue
  }
  const opening = text.indexOf('{', versionsAt) + 1
  const block = [
    '',
    `        '${target.version}': {`,
    `          publishTimestamp: ${PUBLISH_TS},`,
    '          source: {',
    "            type: 'git',",
    "            url: 'https://github.com/lanxiake/dsh-vyra-plugins.git',",
    `            commit: '${commit}',`,
    `            path: '${target.dir}',`,
    '          },',
    '        },',
  ].join('\n')
  text = `${text.slice(0, opening)}${block}${text.slice(opening)}`
  console.log(`${apply ? '✔' : '·'} ${target.pkg}: +${target.version} @ ${commit.slice(0, 8)}`)
  inserted += 1
}

if (apply) {
  writeFileSync(file, text, 'utf8')
  console.log(`\n已写入 ${inserted} 条版本记录`)
} else {
  console.log('\n（dry run：加 --apply 才真改）')
}
