import { readFileSync, writeFileSync } from 'node:fs'
const path = 'client/ui/kit.js'
let s = readFileSync(path, 'utf8')

// Fills that carry white text must use the solid accents, not the blended ones.
const fills = [
  ['linear-gradient(180deg, var(--gh-teal), var(--gh-sage))', 'linear-gradient(180deg, var(--gh-teal-solid), var(--gh-sage-solid))'],
]
let n = 0
for (const [from, to] of fills) {
  const before = s
  s = s.split(from).join(to)
  if (s !== before) n += 1
}

// Any text sitting on a fill follows the host's inverted label.
const INVERTED = [
  ["'  color: #fff; transform: rotate(.8deg);',", "'  color: var(--gh-on-accent); transform: rotate(.8deg);',"],
  ["'  color: #fff;',", "'  color: var(--gh-on-accent);',"],
]
for (const [from, to] of INVERTED) {
  s = s.split(from).join(to)
}

writeFileSync(path, s, 'utf8')
console.log('fills replaced:', n)
