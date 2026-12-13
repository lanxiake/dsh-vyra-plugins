/**
 * Find role tokens that are defined but never consumed.
 *
 * A dead token is usually a rule that was rewritten and left its variable
 * behind. It is not a theme bug, but it is a sign the stylesheet has drifted,
 * and it hides the real inventory of what the panel depends on.
 */
import { readFileSync, readdirSync } from 'node:fs'

const kit = readFileSync('client/ui/kit.js', 'utf8')

const pages = readdirSync('client/pages').map((f) => readFileSync(`client/pages/${f}`, 'utf8'))
const corpus = [kit, readFileSync('client/app.js', 'utf8'), ...pages].join('\n')

const defined = [...new Set([...kit.matchAll(/(--gh-[a-z0-9-]+)\s*:/g)].map((m) => m[1]))]

const dead = []
for (const name of defined) {
  // Count uses that are not the definition itself.
  const uses = (corpus.match(new RegExp(`var\\(\\s*${name}\\s*[,)]`, 'g')) ?? []).length
  if (uses === 0) dead.push(name)
}

console.log(`role tokens: ${defined.length} defined`)
if (dead.length) {
  console.log(`unused (${dead.length}):`)
  for (const name of dead) console.log(`  ${name}`)
  process.exitCode = 1
} else {
  console.log('all are consumed')
}

// Also report host tokens the panel leans on, so the surface area is visible.
const host = [...new Set([...corpus.matchAll(/var\((--dsw-[a-z0-9-]+)/g)].map((m) => m[1]))].sort()
console.log(`\nhost tokens referenced (${host.length}):`)
for (const name of host) console.log(`  ${name}`)