// 读出导出页表头列名与列位置（用来对齐 grid-template-columns）。
//
// 用户截图里表头是：会话/联系人 · 总消息数 · 最新消息时间 · 表情包 · 语音 · 图片 · 视频 · 文件 · 操作
// 每列的起点 x 决定了栅格比例。这个脚本把它们按顺序打出来。
//
// 跑法：node scripts/show-export-columns.mjs
import { readFileSync } from 'node:fs'

const ROOT = new URL('../../../.tasks/clone-weflow/', import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1')
const data = JSON.parse(readFileSync(`${ROOT}pages.json`, 'utf8'))
const page = data['导出']

console.log('=== 导出页标题元素（含表头列名）===')
for (const [index, title] of (page.titles ?? []).entries()) {
  console.log(`  [${index}] x=${title.rect[0]} w=${title.rect[2]}  "${title.text}"  ${title.fontSize}/${title.fontWeight}`)
}

console.log('\n=== 表格内按钮（行内的复选框/导出）===')
for (const [index, button] of (page.buttons ?? []).entries()) {
  console.log(`  [${index}] x=${button.rect[0]} y=${button.rect[1]} ${button.rect[2]}x${button.rect[3]}  radius=${button.radius}  "${button.text}"`)
}

// 从块的几何反推表格的范围
const table = (page.blocks ?? []).find((block) => block.rect[2] > 1000 && block.rect[3] > 500)
if (table) {
  const [x, y, w, h] = table.rect
  console.log(`\n表格范围: x=${x} y=${y} ${w}x${h}`)
  // 已知 1098 宽，减去左右内边距 16*2 → 1066 可用
  console.log(`可用宽（扣 16px 内边距）: ${w - 32}`)
}