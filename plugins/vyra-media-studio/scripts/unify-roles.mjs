/**
 * Collapse the role vocabulary to one name per meaning.
 *
 * The panel accumulated synonyms from three successive palettes — `sage` and
 * `teal` and `accent` all meant "the primary colour", `coral` and `warn` both
 * meant "needs attention". Synonyms are how a rule quietly stops following the
 * theme: it points at the alias nobody now maintains.
 */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'

const MAP = {
  '--gh-sage-18': '--gh-accent-18',
  '--gh-sage-25': '--gh-accent-25',
  '--gh-sage-30': '--gh-accent-30',
  '--gh-sage': '--gh-link',
  '--gh-teal': '--gh-link',
  '--gh-coral': '--gh-warn',
  '--gh-rose': '--gh-bad',
}

const files = ['client/ui/kit.js', 'client/app.js', ...readdirSync('client/pages').map((f) => `client/pages/${f}`)]

let changed = 0
for (const file of files) {
  const before = readFileSync(file, 'utf8')
  let after = before
  // Longest first so `--gh-sage-18` is not eaten by the `--gh-sage` rule.
  for (const from of Object.keys(MAP).sort((a, b) => b.length - a.length)) {
    after = after.split(from).join(MAP[from])
  }
  if (after !== before) {
    writeFileSync(file, after, 'utf8')
    changed += 1
    console.log('updated', file)
  }
}
console.log('files changed:', changed)