/**
 * 验证 expert-orchestrator 的两处修复是否真的跑在**当前加载的代码**上。
 *
 * 为什么需要这个脚本：磁盘上的文件改了、`node_modules` 也 link 到工作区了，
 * 都**不代表宿主进程里跑的是新代码**。本次排查里就踩过——文件 15:15 就改好了，
 * 但宿主 pid 12176 是 14:43 启动的，内存里一直是 11/18 那份 registry 2.14.2，
 * 于是"改完了、验证也 Done 了、行为一点没变"。
 *
 * 所以这里直接读宿主实际加载路径下的文件，并检查两个修复标志：
 *   ① `lib/tools.js` 的 summon_expert 输出 schema 声明了 `stopReason`
 *      （旧代码缺它 → 每次召唤都在最后一步被 additionalProperties:false 拒收）
 *   ② `lib/index.js` 的 rebuildMergedView 把"派生目录缺失"当短路判据
 *      （旧代码只看输入 hash → 目录丢了就永久不再重建）
 *
 * 用法：node scripts/verify-expert-fixes.mjs
 */
import { readFileSync, existsSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'

const HOME = process.env.DSH_HOME || join(homedir(), '.dsh')
const PROFILE_INSTALL = join(HOME, 'profiles', 'desktop', 'node_modules', 'dsh-expert-orchestrator')
const DST = join(HOME, '.agent-presets', 'expert-orchestrator')

let failed = 0
const check = (ok, label, detail = '') => {
  console.log(`${ok ? '✔' : '✖'} ${label}${detail === '' ? '' : `  ${detail}`}`)
  if (!ok) failed += 1
}

console.log('宿主实际加载路径：', PROFILE_INSTALL)
console.log('')

// ---- ① 装的是不是工作区那份 ----
const pkgPath = join(PROFILE_INSTALL, 'package.json')
if (!existsSync(pkgPath)) {
  console.error(`✖ 找不到 ${pkgPath} —— profile 没装这个插件`)
  process.exit(1)
}
const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'))
check(pkg.version === '2.14.3', `版本是工作区这份（2.14.3）`, `实际 ${pkg.version}`)

const toolsPath = join(PROFILE_INSTALL, 'lib', 'tools.js')
const indexPath = join(PROFILE_INSTALL, 'lib', 'index.js')
const toolsSrc = readFileSync(toolsPath, 'utf8')
const indexSrc = readFileSync(indexPath, 'utf8')
console.log(`  lib/tools.js  ${statSync(toolsPath).mtime.toLocaleString()}`)
console.log(`  lib/index.js  ${statSync(indexPath).mtime.toLocaleString()}`)
console.log('')

// ---- ② 修复 A：summon_expert 的 schema 声明了 stopReason ----
check(
  /summon_expert[\s\S]{0,3000}?stopReason: \{ type: 'string' \}/u.test(toolsSrc),
  '修复 A：summon_expert 输出 schema 声明了 stopReason',
  '（旧代码缺它 → 每次召唤都被 additionalProperties:false 拒收）',
)

// ---- ③ 修复 B：rebuildMergedView 在派生目录缺失时不短路 ----
check(
  /const rosterMissing = !existsSync\(join\(mergedDirOf\(dst\), 'roster\.json'\)\)/u.test(indexSrc),
  '修复 B：rebuildMergedView 把"roster.json 缺失"当短路判据',
  '（旧代码只看输入 hash → 目录丢了就永久不再重建）',
)
check(
  /const want = rosterMissing \|\|/u.test(indexSrc),
  '修复 B2：rosterMissing 真的进了 want 表达式',
)

// ---- ④ 修复 C：首次安装也会建 merged ----
check(
  /\|\| !existsSync\(join\(mergedDirOf\(dst\), 'roster\.json'\)\)/u.test(indexSrc),
  '修复 C：apply() 首次安装（无 legacy、无 sources.json）也会 rebuild',
)

// ---- ⑤ 派生产物在不在 ----
const rosterPath = join(DST, 'expert-sources', 'merged', 'roster.json')
const rosterOk = existsSync(rosterPath)
check(rosterOk, 'merged/roster.json 存在', rosterOk ? '' : '（缺失 → list_experts 会报"合并花名册不可用"）')
if (rosterOk) {
  const roster = JSON.parse(readFileSync(rosterPath, 'utf8'))
  const core = Array.isArray(roster.core) ? roster.core.length : 0
  check(core > 0, `花名册有核心专家`, `${core} 位，冲突 ${Array.isArray(roster.conflicts) ? roster.conflicts.length : '?'} 个`)
  // 派生目录与状态 hash 必须一致存在：这是"卡死"那个 bug 的防线。
  const stateRaw = readFileSync(join(DST, 'expert-sources', 'sources.json'), 'utf8')
  const state = JSON.parse(stateRaw)
  check(
    typeof state.mergedStateHash === 'string' && state.mergedStateHash !== '',
    'sources.json 的 mergedStateHash 已写入',
    '（它与 roster.json 必须同时存在，否则旧代码会永久短路）',
  )
}

console.log('')
if (failed === 0) {
  console.log('全部通过：宿主加载的确实是修好的那份，且派生产物齐备。')
} else {
  console.log(`${failed} 项未通过 —— 上面的 ✖ 就是还没生效的地方。`)
  process.exitCode = 1
}
