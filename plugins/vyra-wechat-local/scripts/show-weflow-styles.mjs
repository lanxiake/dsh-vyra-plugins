// 把抓到的 WeFlow 样式打印成**可读的对照表**（不用在这里写一堆 console 拼接）。
//
// 跑法：node scripts/show-weflow-styles.mjs [页面名]
import { readFileSync } from 'node:fs'

// 仓库根下的 `.tasks/clone-weflow/`（脚本在 plugins/vyra-wechat-local/scripts/，所以退三层）。
const ROOT = new URL('../../../.tasks/clone-weflow/', import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1')
const data = JSON.parse(readFileSync(ROOT + 'styles.json', 'utf8'))
const only = process.argv[2]

const KEYS = ['background-color', 'border-radius', 'border', 'box-shadow', 'padding', 'font-size', 'font-weight', 'color', 'gap']

function show(label, el) {
  if (!el) return
  const parts = [`${label}`]
  if (el.rect) parts.push(`[${el.rect[2]}x${el.rect[3]}]`)
  const values = KEYS
    .filter((k) => el[k] && el[k] !== 'none')
    .map((k) => `${k}=${el[k]}`)
  console.log('  ' + parts.join(' ') + (values.length ? '\n      ' + values.join('  ') : ''))
}

for (const [page, block] of Object.entries(data)) {
  if (only && page !== only) continue
  console.log(`\n======== ${page} ========`)
  show('app', block.app)
  show('侧栏', block.sidebar)
  for (const card of block.cards ?? []) show('卡片', card)
  for (const title of (block.titles ?? []).slice(0, 3)) show('标题', title)
  for (const input of (block.inputs ?? []).slice(0, 2)) show('输入框', input)
  for (const button of (block.buttons ?? []).slice(0, 3)) show('按钮', button)
}