// 把真实的群消息全部过一遍解析器 + 渲染器，确认零异常、产出合理。
// 这是"真机语料"回归：比手写样本更能抓到边界。
import { readFileSync } from 'node:fs'

import { parseBlocks, parseInline, looksLikeMarkdown } from '../lib/client/markdown.js'
import { renderMarkdown } from '../lib/client/markdown-view.js'

const h = (tag, props, ...children) => ({ tag, props: props ?? {}, children: children.flat() })

const eventsFile = process.argv[2]
const lines = readFileSync(eventsFile, 'utf8').split('\n').filter(Boolean)
const messages = []
for (const line of lines) {
  try {
    const row = JSON.parse(line)
    if (row?.kind === 'group' && typeof row.text === 'string' && row.text.trim() !== '') messages.push(row.text)
  } catch { /* skip */ }
}

let parsed = 0
let fastPath = 0
let failures = 0
const kinds = new Map()
let maxTreeSize = 0

for (const text of messages) {
  try {
    if (!looksLikeMarkdown(text)) {
      fastPath += 1
      const tree = renderMarkdown(h, text)
      if (typeof tree !== 'string') throw new Error('封装路径返回了非字符串')
      continue
    }
    parsed += 1
    const blocks = parseBlocks(text)
    for (const block of blocks) kinds.set(block.kind, (kinds.get(block.kind) ?? 0) + 1)
    const tree = renderMarkdown(h, text)
    const size = JSON.stringify(tree).length
    if (size > maxTreeSize) maxTreeSize = size
    // 行内也扫一遍：真实消息里的每一行都要能安全解析
    for (const piece of text.split('\n')) parseInline(piece)
  } catch (error) {
    failures += 1
    console.error('FAILED:', JSON.stringify(text.slice(0, 120)), '->', String(error?.message ?? error))
  }
}

console.log('messages        :', messages.length)
console.log('fast path (pure) :', fastPath)
console.log('parsed as md     :', parsed)
console.log('failures         :', failures)
console.log('largest vnode tree (JSON chars):', maxTreeSize)
console.log('block kinds      :')
for (const [kind, n] of [...kinds.entries()].sort((a, b) => b[1] - a[1])) {
  console.log(`  ${kind.padEnd(10)} ${n}`)
}
process.exit(failures === 0 ? 0 : 1)
