// 统计真实群消息里的 markdown 用法，决定渲染器要覆盖哪些语法。
import { readFileSync } from 'node:fs'

const file = process.argv[2]
const lines = readFileSync(file, 'utf8').split('\n').filter(Boolean)
const texts = []
for (const line of lines) {
  try {
    const row = JSON.parse(line)
    if (row?.kind === 'group' && typeof row.text === 'string') texts.push(row.text)
  } catch { /* skip */ }
}

const all = texts.join('\n')
const count = (re) => (all.match(re) ?? []).length
console.log('group messages:', texts.length)
console.log('code fence ``` :', count(/```/gu))
console.log('inline code `   :', count(/`[^`\n]+`/gu))
console.log('bold **x**      :', count(/\*\*[^*\n]+\*\*/gu))
console.log('italic *x*      :', count(/(?<![*\w])\*[^*\s][^*\n]*\*(?![*\w])/gu))
console.log('heading #       :', count(/^#{1,6}\s/gmu))
console.log('ul item -       :', count(/^\s*[-*]\s+/gmu))
console.log('ol item 1.      :', count(/^\s*\d+\.\s+/gmu))
console.log('quote >         :', count(/^>\s?/gmu))
console.log('table sep |---  :', count(/^\s*\|?[\s:-]*-{2,}[\s:|-]*$/gmu))
console.log('link [x](y)     :', count(/\[[^\]\n]+\]\([^)\n]+\)/gu))
console.log('hr ---          :', count(/^\s*(-{3,}|\*{3,})\s*$/gmu))

// 最长那条，看看真实形态
texts.sort((a, b) => b.length - a.length)
if (texts[0]) {
  console.log('\n=== longest message (' + texts[0].length + ' chars), first 1200 ===')
  console.log(texts[0].slice(0, 1200))
}
