/**
 * Replace the last literal accent colours with role tokens.
 *
 * `rgba(124,185,168,…)` and friends were the Ghibli palette entries. They are
 * not theme-aware: on a dark surface a 20%-white pill still reads as a bright
 * blot, and `#f0c9a0` is a fixed light peach.
 */
import { readFileSync, writeFileSync } from 'node:fs'

const path = 'client/ui/kit.js'
let source = readFileSync(path, 'utf8')

const swaps = [
  // Progress bars.
  [
    '.ms-bar.ms-warn > i { background: linear-gradient(90deg, #f0c9a0, var(--gh-coral)); }',
    '.ms-bar.ms-warn > i { background-color: var(--gh-coral); }',
  ],
  [
    '.ms-bar.ms-bad > i { background: linear-gradient(90deg, #d9a8ad, var(--gh-rose)); }',
    '.ms-bar.ms-bad > i { background-color: var(--gh-rose); }',
  ],
  [
    '  background: linear-gradient(90deg, var(--gh-teal), var(--gh-sage));',
    '  background-color: var(--gh-accent);',
  ],
  [
    '.ms-bar.ms-ok > i { background: linear-gradient(90deg, var(--gh-teal), var(--gh-sage)); }',
    '.ms-bar.ms-ok > i { background-color: var(--gh-ok); }',
  ],
  // Pills: tint the semantic colour toward the surface instead of white.
  [
    '.ms-pill.ms-ok { background: rgba(124, 185, 168, .20); border-color: rgba(124, 185, 168, .42); }',
    '.ms-pill.ms-ok { background: color-mix(in srgb, var(--gh-ok) 16%, transparent); border-color: color-mix(in srgb, var(--gh-ok) 45%, transparent); }',
  ],
  [
    '.ms-pill.ms-warn { background: rgba(232, 168, 124, .20); border-color: rgba(232, 168, 124, .45); }',
    '.ms-pill.ms-warn { background: color-mix(in srgb, var(--gh-coral) 16%, transparent); border-color: color-mix(in srgb, var(--gh-coral) 45%, transparent); }',
  ],
  [
    '.ms-pill.ms-bad { background: rgba(195, 141, 148, .20); border-color: rgba(195, 141, 148, .45); }',
    '.ms-pill.ms-bad { background: color-mix(in srgb, var(--gh-rose) 16%, transparent); border-color: color-mix(in srgb, var(--gh-rose) 45%, transparent); }',
  ],
  [
    '.ms-pill.ms-info { background: rgba(133, 205, 202, .22); border-color: rgba(133, 205, 202, .48); }',
    '.ms-pill.ms-info { background: color-mix(in srgb, var(--gh-link) 16%, transparent); border-color: color-mix(in srgb, var(--gh-link) 45%, transparent); }',
  ],
  [
    '.ms-toast.ms-bad { color: var(--gh-rose); border-color: rgba(195, 141, 148, .5); }',
    '.ms-toast.ms-bad { color: var(--gh-rose); border-color: var(--gh-rose); }',
  ],
  [
    '  border-color: rgba(124, 185, 168, .45);',
    '  border-color: var(--gh-line-strong);',
  ],
  // Pills sit on a wash, not on a white chip.
  [
    '  background: color-mix(in srgb, var(--gh-cream-lift) 70%, transparent); color: var(--gh-brown);',
    '  background-color: var(--gh-wash); color: var(--gh-brown);',
  ],
]

let applied = 0
const missed = []
for (const [from, to] of swaps) {
  if (!source.includes(from)) { missed.push(from.slice(0, 62)); continue }
  source = source.split(from).join(to)
  applied += 1
}

writeFileSync(path, source, 'utf8')
console.log(`applied ${applied}/${swaps.length}`)
for (const m of missed) console.log(`  MISSED: ${m}`)