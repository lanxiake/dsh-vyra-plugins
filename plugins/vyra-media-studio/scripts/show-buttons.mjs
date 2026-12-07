/**
 * Print every button rule in the built bundle, with the background it sets.
 *
 * Cascading bugs are invisible in source review: two rules with the same
 * specificity, the later one winning, is enough to turn an outline button into
 * a solid block. The bundle is the only ordering the browser sees.
 */
import { readFileSync } from 'node:fs'

const bundle = readFileSync('dist/client.js', 'utf8')

// The stylesheet is emitted as an array of string literals; rejoin them.
const start = bundle.indexOf('THEME') === -1 ? 0 : 0
const cssParts = [...bundle.matchAll(/"([^"\\]*(?:\\.[^"\\]*)*)",?\n/g)].map((m) => m[1])
const css = cssParts.join('')

const rules = [...css.matchAll(/([^{}\n]*\.ms-btn[^{}\n]*)\{([^}]*)\}/g)]

console.log(`button rules found: ${rules.length}\n`)
for (const rule of rules) {
  const selector = rule[1].trim()
  const body = rule[2]
  const bg = body.match(/background(?:-color)?\s*:\s*([^;]+)/)
  const color = body.match(/(?:^|[;\s])color\s*:\s*([^;]+)/)
  console.log(`selector: ${selector}`)
  console.log(`  background: ${bg ? bg[1].trim() : '(none)'}`)
  console.log(`  color:      ${color ? color[1].trim() : '(none)'}`)
  console.log('')
}

console.log('── any rule that sets a near-black fill ──')
for (const rule of rules) {
  if (/0f1115|neutral-bluish-1000|light-dark\(#2f6feb/.test(rule[2])) {
    console.log(`  ${rule[1].trim()} -> ${rule[2].match(/background[^;]+/)?.[0]}`)
  }
}