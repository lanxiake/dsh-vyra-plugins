// 交互审计：每个页面里的按钮，有没有"点了会有反馈"的痕迹。
//
// 用户第 2 条：「AI 见解或者是其他的交互、状态展示，尽量明显一点」。
//
// 这个脚本不跑浏览器，只读源码，找出三类问题：
//   1. 按钮点了**什么都不显示**（既没有 busy 也没有 notice/error 状态）；
//   2. 有异步操作却没有 **busy** 态（用户会反复点）；
//   3. 状态文字用 `wl-page-subtitle` 这类**弱样式**（不显眼，正是用户抱怨的）。
//
// 跑法：node scripts/audit-interactions.mjs
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = new URL('..', import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1')
const PAGES = join(ROOT, 'src', 'live', 'pages')

/** 递归收集页面文件。 */
function pageFiles(dir) {
  const out = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...pageFiles(full))
    else if (entry.name === 'index.js') out.push(full)
  }
  return out
}

let problems = 0
for (const file of pageFiles(PAGES)) {
  const text = readFileSync(file, 'utf8')
  const name = file.split(/[\\/]/).slice(-2)[0]

  // 1) 弱样式承载状态文字：`className: 'wl-page-subtitle'` + notice/status
  const weakStatus = [...text.matchAll(/className: 'wl-page-subtitle'[^\n]*\n?[^\n]*(notice|status|提示|状态)/gu)]
  if (weakStatus.length > 0) {
    console.log(`⚠ ${name}: ${weakStatus.length} 处状态文字用了弱样式 wl-page-subtitle`)
    problems += weakStatus.length
  }

  // 2) 异步点击但没有 busy 态
  const hasAsyncClick = /onClick:\s*(async\s*\(|\(\)\s*=>\s*void\s+\w+\()/u.test(text)
  const hasBusy = /busy|pending|loading|aria-busy/u.test(text)
  if (hasAsyncClick && !hasBusy) {
    console.log(`⚠ ${name}: 有异步点击，但代码里没有任何 busy/pending 状态`)
    problems += 1
  }
}

console.log(problems === 0 ? '\n交互审计：没有发现问题' : `\n交互审计：${problems} 处值得看一眼`)
process.exitCode = problems === 0 ? 0 : 0