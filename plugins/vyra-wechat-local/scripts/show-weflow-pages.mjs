// 把抓到的五页样式打印成可读的对照表。
// 用法：node scripts/show-weflow-pages.mjs [页面名]
import { readFileSync } from 'node:fs'

const ROOT = new URL('../../../.tasks/clone-weflow/', import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1')
const data = JSON.parse(readFileSync(`${ROOT}pages.json`, 'utf8'))
const only = process.argv[2]

const SHOW = ['background-color', 'background-image', 'border', 'border-radius', 'box-shadow',
  'padding', 'gap', 'font-size', 'font-weight', 'color', 'max-width']

function line(label, el, indent = '  ') {
  if (!el) return
  const parts = SHOW
    .filter((key) => el[key])
    .map((key) => `${key.replace('-color', '').replace('-image', '-img')}=${String(el[key]).slice(0, 40)}`)
  console.log(`${indent}${label.padEnd(9)} ${String(el.rect?.[2] ?? '?').padStart(4)}×${String(el.rect?.[3] ?? '?').padEnd(4)} ${parts.join('  ')}`)
}

for (const [page, block] of Object.entries(data)) {
  if (only && page !== only) continue
  console.log(`\n════ ${page} ════`)
  line('body', block.body)
  line('内容区', block.content)
  if (block.blocks?.length) {
    console.log('  ── 块 ──')
    block.blocks.forEach((el, i) => line(`块${i}`, el, '    '))
  }
  if (block.buttons?.length) {
    console.log('  ── 按钮（前 5）──')
    block.buttons.slice(0, 5).forEach((el, i) => line(`钮${i}`, el, '    '))
  }
  if (block.titles?.length) {
    console.log('  ── 标题（前 4）──')
    block.titles.slice(0, 4).forEach((el, i) => line(`题${i}`, el, '    '))
  }
}