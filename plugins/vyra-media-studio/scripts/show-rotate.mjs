/**
 * Show every rotation still present in the built bundle.
 *
 * The hover tilt was removed twice and reported as fixed twice, so this prints
 * the literal rules rather than trusting a source grep — the bundle is the only
 * thing the browser actually sees.
 */
import { readFileSync } from 'node:fs'

const bundle = readFileSync('dist/client.js', 'utf8')

const lines = bundle.split('\n')
const hits = lines.filter((line) => line.includes('rotate'))

console.log(`rotate occurrences in dist/client.js: ${hits.length}`)
for (const line of hits) console.log(`  ${line.trim().slice(0, 140)}`)

console.log('\n── card hover rule ──')
const i = bundle.indexOf('.ms-card:hover')
console.log(i === -1 ? '(not found)' : bundle.slice(i, i + 320))