/**
 * 架构审查：`lib/` 下的循环依赖与耦合中心。
 *
 * ⚠️ 这个脚本自己踩过两个坑，都写在这里免得再犯：
 * 1. 路径必须**统一成绝对路径**再比较 —— 第一版收集相对路径、`resolve` 给绝对路径，
 *    `includes` 恒 false，于是"依赖图"整张是空的、循环依赖恒为 0。
 *    那种检查脚本比没有更糟：它输出一个**看起来通过**的结论。
 * 2. 多行 import 的路径在 `} from './x.js'` 那一行，所以**逐行扫**比跨行正则可靠。
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'

const ROOT = resolve('.')
const files = []
function walk(dir) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) {
      if (entry !== 'node_modules') walk(full)
    } else if (entry.endsWith('.js')) {
      files.push(resolve(full))
    }
  }
}
walk(join(ROOT, 'lib'))
const known = new Set(files)

const graph = new Map()
for (const file of files) {
  const lines = readFileSync(file, 'utf8').split(/\r?\n/u)
  const deps = []
  for (const line of lines) {
    const match = /from\s*['"](\.[^'"]+)['"]/u.exec(line) ?? /^\s*import\s*['"](\.[^'"]+)['"]/u.exec(line)
    if (match === null) continue
    let target = resolve(dirname(file), match[1])
    if (!target.endsWith('.js')) target += '.js'
    if (known.has(target)) deps.push(target)
  }
  graph.set(file, [...new Set(deps)])
}

const state = new Map()
const stack = []
const cycles = []
function dfs(node) {
  if (state.get(node) === 1) {
    const at = stack.indexOf(node)
    if (at >= 0) cycles.push([...stack.slice(at), node])
    return
  }
  if (state.get(node) === 2) return
  state.set(node, 1)
  stack.push(node)
  for (const dep of graph.get(node) ?? []) dfs(dep)
  stack.pop()
  state.set(node, 2)
}
for (const file of files) dfs(file)

const short = (path) => relative(ROOT, path).replace(/\\/gu, '/')
const edges = [...graph.values()].reduce((sum, deps) => sum + deps.length, 0)
console.log(`模块 ${files.length} 个，内部 import ${edges} 条，循环依赖 ${cycles.length} 处`)
for (const cycle of cycles.slice(0, 8)) console.log('  环：', cycle.map(short).join(' -> '))

const inDegree = new Map(files.map((file) => [file, 0]))
for (const deps of graph.values()) for (const dep of deps) inDegree.set(dep, (inDegree.get(dep) ?? 0) + 1)
const top = [...inDegree.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8)
console.log('\n被依赖最多（耦合中心）：')
for (const [file, count] of top) console.log(`  ${String(count).padStart(2)} <- ${short(file)}`)

// client 侧不该 import 服务端模块（分层纪律的机器化检查）。
const leaks = []
for (const file of files) {
  const rel = short(file)
  if (!rel.startsWith('lib/client/')) continue
  for (const dep of graph.get(file) ?? []) {
    const depRel = short(dep)
    if (depRel.startsWith('lib/client/')) continue
    if (depRel === 'lib/constants.js' || depRel === 'lib/ids.js' || depRel === 'lib/members/capabilities.js') continue
    leaks.push(`${rel} -> ${depRel}`)
  }
}
console.log('\nclient 越界 import 服务端模块：', leaks.length === 0 ? '无' : '')
for (const leak of leaks) console.log(`  ${leak}`)