/**
 * Purge references to the retired `--ms-*` design language.
 *
 * Those variables were defined by the pencil-sketch stylesheet and stopped
 * existing when the panel moved to the role layer. A `var()` pointing at an
 * undefined custom property does not error — it silently resolves to nothing,
 * so borders vanish and "today" loses its highlight without a single warning.
 */
import { readFileSync, writeFileSync } from 'node:fs'

const MAP = {
  'var(--ms-hand)': 'var(--gh-font)',
  'var(--ms-vermilion)': 'var(--gh-rose)',
  'var(--ms-grass)': 'var(--gh-ok)',
  'var(--ms-pencil-40)': 'var(--gh-line)',
  'var(--ms-pencil)': 'var(--gh-brown)',
  'var(--ms-paper)': 'var(--gh-cream)',
  'var(--ms-amber)': 'var(--gh-coral)',
  'var(--ms-lake)': 'var(--gh-accent)',
}

const path = process.argv[2] ?? 'client/pages/calendar.js'
let source = readFileSync(path, 'utf8')
let applied = 0
for (const [from, to] of Object.entries(MAP)) {
  if (!source.includes(from)) continue
  source = source.split(from).join(to)
  applied += 1
}
writeFileSync(path, source, 'utf8')

const left = (source.match(/--ms-[a-z0-9-]+/g) ?? [])
console.log(`replaced ${applied} patterns; ${left.length} left in ${path}`)
if (left.length) console.log(left.join(', '))