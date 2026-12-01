// 把资源页的查看器从 `openTheater` 换成**面板内**渲染（用户第 5 条）。
//
// 做法：在根节点的子节点末尾插一个 `viewerNode`。
// 用脚本而不是手改，是因为这个 return 语句有十几层缩进，手改容易漏一个括号。
import { readFileSync, writeFileSync } from 'node:fs'

const PATH = 'src/live/pages/resources/index.js'
let text = readFileSync(PATH, 'utf8')

// 1) 找根节点 `return h('div', { className: 'wl-resources' ...`
const anchor = "return h('div', { className: 'wl-resources', 'data-view': viewKind },"
const start = text.indexOf(anchor)
if (start < 0) {
  console.error('没找到根节点，放弃')
  process.exit(1)
}

// 2) 从根节点往后找这一句的结尾：`\n  )` 在文件里是 `\n}` 之前的最后 `))`
//    稳妥做法：从 start 起数括号深度，深度回到 0 时就是结尾。
let depth = 0
let i = start + anchor.length - 1 // 从 `(` 开始数
let end = -1
for (; i < text.length; i += 1) {
  const ch = text[i]
  if (ch === '(' || ch === '[' || ch === '{') depth += 1
  else if (ch === ')' || ch === ']' || ch === '}') {
    depth -= 1
    if (depth === 0) {
      end = i
      break
    }
  }
}
if (end < 0) {
  console.error('没能确定根节点的结束位置，放弃')
  process.exit(1)
}

const call = text.slice(start, end + 1)
// 3) 在最后一个 `)` 之前插入 `,\n    viewerNode`
const patched = `${call.slice(0, -1)},\n    // 面板内查看器（用户第 5 条）：铺满本面板，不盖左侧菜单栏。\n    viewerNode)`
text = text.slice(0, start) + patched + text.slice(end + 1)

writeFileSync(PATH, text, 'utf8')
console.log('已把 viewerNode 插入资源页根节点')
console.log('新结尾：', patched.slice(-90).replace(/\n/g, ' ⏎ '))