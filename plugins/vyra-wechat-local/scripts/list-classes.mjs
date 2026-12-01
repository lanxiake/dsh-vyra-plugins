// 列出某个页面/组件里用到的 wl- 类名（按前缀过滤）。
// 用法：node scripts/list-classes.mjs src/live/pages/backup/index.js bk-
import { readFileSync } from 'node:fs'

const file = process.argv[2]
const filter = process.argv[3] ?? ''
const text = readFileSync(file, 'utf8')
const names = new Set()
for (const match of text.matchAll(/className: '([^']+)'/g)) {
  for (const name of match[1].split(/\s+/)) {
    if (name.startsWith('wl-') && (!filter || name.includes(filter))) names.add(name)
  }
}
console.log([...names].sort().join('\n'))