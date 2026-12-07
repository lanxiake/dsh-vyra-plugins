import { readFileSync } from 'node:fs'

const source = readFileSync('client/ui/kit.js', 'utf8')
const OPENER = 'const STYLES = `'
const start = source.indexOf(OPENER) + OPENER.length

// Walk forward to the first backtick that is NOT preceded by a backslash.
let end = -1
for (let i = start; i < source.length; i += 1) {
  if (source[i] === '`' && source[i - 1] !== '\\') { end = i; break }
}
const css = source.slice(start, end)

const marker = '$' + '{'
const hits = []
let from = 0
for (;;) {
  const at = css.indexOf(marker, from)
  if (at === -1) break
  hits.push(at)
  from = at + marker.length
}

console.log('CSS block: from', start, 'to', end, 'length', css.length)
console.log('interpolations:', hits.length)
for (const at of hits) {
  console.log(JSON.stringify(css.slice(Math.max(0, at - 120), at + 120)))
}
console.log('tail after block:', JSON.stringify(source.slice(end, end + 40)))
