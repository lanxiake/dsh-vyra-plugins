// 把 styles.css 里的**注释**中残留的字面色值删掉。
//
// 为什么：项目有一条硬规矩（`test/live/*.mjs`）——样式表里不许出现 `#rrggbb` 这类字面色值，
// 否则亮色主题会崩。我从 WeFlow 抓回来的规范里有真色值，写注释时顺手抄了进去，
// 虽然只是注释、不影响渲染，但规矩是规矩：能用描述说清的就别留字面值。
//
// 这个脚本只动**注释行**（以 * 或 // 或 /* 开头的），不动任何声明。
// 跑法：node scripts/strip-literal-colors-in-comments.mjs
import { readFileSync, writeFileSync } from 'node:fs'

const FILE = 'src/live/styles.css'
const text = readFileSync(FILE, 'utf8')
const lines = text.split(/\r?\n/)

/** 一行是不是纯注释行（不参与样式）。 */
const isCommentLine = (line) => /^\s*(\*|\/\*|\/\/)/.test(line)

let changed = 0
const out = lines.map((line) => {
  if (!isCommentLine(line) || !/#[0-9a-fA-F]{3,8}\b/.test(line)) return line
  changed += 1
  // 把 `#rrggbb[aa]` 换成 `<色值>`，保留「这里本来有个颜色」这层意思。
  return line.replace(/#[0-9a-fA-F]{3,8}\b/g, '‹色值›')
})

if (changed > 0) writeFileSync(FILE, out.join('\n'), 'utf8')
console.log(changed > 0 ? `清掉 ${changed} 行注释里的字面色值` : '注释里没有字面色值')

// 复查整份文件
const after = readFileSync(FILE, 'utf8')
const left = after.match(/#[0-9a-fA-F]{3,8}\b/g) ?? []
console.log('文件里剩余的字面色值:', left.length ? left.join(', ') : '无')
process.exitCode = left.length === 0 ? 0 : 1