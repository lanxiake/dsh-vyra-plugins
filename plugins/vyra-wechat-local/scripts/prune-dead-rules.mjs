// 删掉样式表里**引用了不存在的类名**的规则块。
//
// 背景：`check-classes.mjs` 只查一个方向（「样式里引用的类在 JS 里有定义吗」），
// 反过来不查。所以当我凭印象给 `.wl-btn-sm` / `.wl-composer-icon` 写样式时，
// 它不会报错——那是一堆永远不会生效的规则。
//
// 这个脚本补上反方向：列出 JS 里真实用到的类，把样式表里引用了**不存在类名**
// 的整条规则删掉。
//
// 用法：node scripts/prune-dead-rules.mjs [--write]
//   不加 --write 只报告，加了才真的删。
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = new URL('../', import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1')
const WRITE = process.argv.includes('--write')

/** JS 里真实用到的 wl- 类名。 */
function collectUsedClasses() {
  const used = new Set()
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (entry.name.endsWith('.js')) {
        const text = readFileSync(full, 'utf8')
        // **两种写法都要认**：
        //   className: 'wl-xxx yyy'
        //   className: `wl-xxx ${extra}`      ← 模板字符串（person-row.js 就是这种）
        // 只认第一种会把 `wl-person` 这类"真的在用"的类判成死的（我第一版就误报了 72 个）。
        for (const match of text.matchAll(/className:\s*(?:'([^']*)'|`([^`]*)`|"([^"]*)")/g)) {
          const raw = match[1] ?? match[2] ?? match[3] ?? ''
          for (const name of raw.split(/[\s${}]+/)) {
            if (name.startsWith('wl-')) used.add(name)
          }
        }
      }
    }
  }
  walk(join(ROOT, 'src', 'live'))
  return used
}

const used = collectUsedClasses()
const cssPath = join(ROOT, 'src', 'live', 'styles.css')
let css = readFileSync(cssPath, 'utf8')

// 逐个规则块检查：一块 = 选择器行 + `{ ... }`
const ruleRe = /(^|\n)([^{}\n][^{}]*)\{([^{}]*)\}/g
const dead = []
let out = ''
let last = 0
for (const match of css.matchAll(ruleRe)) {
  const [whole, lead, selector] = match
  // 选择器里出现的 wl- 类名
  const names = [...selector.matchAll(/\.(wl-[a-z0-9-]+)/g)].map((m) => m[1])
  if (names.length === 0) continue
  // 只要**有一个**类名不存在，就认为这条规则是死的（选择器本身指不到任何元素）
  const missing = names.filter((name) => !used.has(name))
  if (missing.length > 0) {
    dead.push({ selector: selector.trim().slice(0, 70), missing })
    if (WRITE) {
      out += css.slice(last, match.index)
      last = match.index + whole.length
    }
  }
}
if (WRITE) {
  out += css.slice(last)
  writeFileSync(cssPath, out, 'utf8')
}

if (dead.length === 0) {
  console.log('没有死规则')
} else {
  console.log(`引用不存在类名的规则块 ${dead.length} 个：`)
  for (const item of dead) {
    console.log(`  ${item.selector}`)
    console.log(`    不存在的类：${item.missing.join(', ')}`)
  }
  console.log(WRITE ? '\n已删除。' : '\n（只报告；加 --write 才会真删）')
}