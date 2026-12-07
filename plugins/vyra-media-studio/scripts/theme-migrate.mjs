import { readFileSync, writeFileSync } from 'node:fs'

const path = 'client/ui/kit.js'
let source = readFileSync(path, 'utf8')

/* Each replacement turns a hard-coded colour into a mix of host tokens, so the
   rule keeps its meaning in both themes. Order matters: longest first. */
const swaps = [
  // The sky: from the host accent down to the page surface.
  [
    'background: linear-gradient(180deg, #87ceeb 0%, #cfeeea 38%, #f0f4ee 76%, #f7f3ea 100%);',
    'background: linear-gradient(180deg, var(--gh-sky-top) 0%, var(--gh-sky-mid) 38%, var(--gh-sky-low) 78%, var(--gh-sky-low) 100%);',
  ],
  // Clouds: white at 50% only works on light; mix from the base instead.
  [
    "background: rgba(255, 255, 255, .5); filter: blur(4px);",
    "background: color-mix(in srgb, var(--gh-cream-lift) 62%, transparent); filter: blur(4px);",
  ],
  // Card sheet.
  [
    'background: linear-gradient(135deg, rgba(251, 249, 244, .96), rgba(239, 232, 218, .92));',
    'background: color-mix(in srgb, var(--gh-cream) 92%, var(--gh-cream-lift));',
  ],
  // Floating nav and its hover.
  [
    "background: rgba(255, 255, 255, .18);",
    "background: color-mix(in srgb, var(--gh-cream-lift) 45%, transparent);",
  ],
  [
    'background: rgba(255, 255, 255, .38); transform: translateX(3px); }',
    'background: color-mix(in srgb, var(--gh-cream-lift) 78%, transparent); transform: translateX(3px); }',
  ],
  // Badge inside the nav.
  [
    '  margin-left: auto; font-size: 13px; font-weight: 600;\n  background: rgba(255, 255, 255, .55); color: var(--gh-brown);',
    '  margin-left: auto; font-size: 13px; font-weight: 600;\n  background: color-mix(in srgb, var(--gh-cream-lift) 80%, transparent); color: var(--gh-brown);',
  ],
  // Secondary button.
  [
    "background: rgba(255, 255, 255, .55); color: var(--gh-brown);",
    "background: color-mix(in srgb, var(--gh-cream-lift) 80%, transparent); color: var(--gh-brown);",
  ],
  [
    "background: rgba(255, 255, 255, .85);",
    "background: color-mix(in srgb, var(--gh-cream-lift) 96%, transparent);",
  ],
  // Inputs.
  [
    'background: rgba(251, 249, 244, .62);',
    'background: color-mix(in srgb, var(--gh-cream-lift) 62%, transparent);',
  ],
  [
    'background: rgba(251, 249, 244, .92);',
    'background: color-mix(in srgb, var(--gh-cream-lift) 92%, transparent);',
  ],
  // Pills.
  [
    'background: rgba(255, 255, 255, .60); color: var(--gh-brown);',
    'background: color-mix(in srgb, var(--gh-cream-lift) 70%, transparent); color: var(--gh-brown);',
  ],
  // Table row hover.
  [
    'background: rgba(255, 255, 255, .34); }',
    'background: var(--gh-brown-06); }',
  ],
  // Modal sheet.
  [
    'background: linear-gradient(135deg, #fbf9f4, var(--gh-cream));',
    'background: color-mix(in srgb, var(--gh-cream) 96%, var(--gh-cream-lift));',
  ],
  // Toast.
  [
    'background: rgba(251, 249, 244, .98); color: var(--gh-brown);',
    'background: color-mix(in srgb, var(--gh-cream) 98%, transparent); color: var(--gh-brown);',
  ],
  // Tab strip and its selected chip.
  [
    'padding: 6px; border-radius: 999px; background: rgba(255, 255, 255, .38);',
    'padding: 6px; border-radius: 999px; background: color-mix(in srgb, var(--gh-cream-lift) 55%, transparent);',
  ],
  [
    'opacity: 1; font-weight: 600; background: rgba(255, 255, 255, .92);',
    'opacity: 1; font-weight: 600; background: color-mix(in srgb, var(--gh-cream-lift) 96%, transparent);',
  ],
  // kbd and page intro wash.
  [
    'border: 1px solid var(--gh-line); background: rgba(255, 255, 255, .5);',
    'border: 1px solid var(--gh-line); background: color-mix(in srgb, var(--gh-cream-lift) 60%, transparent);',
  ],
  [
    'background: rgba(255, 255, 255, .30); border: 1px solid var(--gh-line-soft);',
    'background: color-mix(in srgb, var(--gh-cream-lift) 40%, transparent); border: 1px solid var(--gh-line-soft);',
  ],
  // Shadows and radii come from the host too.
  [
    'box-shadow: 0 8px 30px var(--gh-brown-06);',
    'box-shadow: var(--gh-shadow);',
  ],
  [
    'box-shadow: 0 16px 40px var(--gh-sage-18);',
    'box-shadow: var(--gh-shadow-hover);',
  ],
  [
    'border-radius: 24px;',
    'border-radius: var(--gh-radius-card);',
  ],
  [
    'border-radius: 16px;',
    'border-radius: var(--gh-radius-input);',
  ],
]

let applied = 0
const missed = []
for (const [from, to] of swaps) {
  if (!source.includes(from)) { missed.push(from.slice(0, 60)); continue }
  source = source.split(from).join(to)
  applied += 1
}

writeFileSync(path, source, 'utf8')
console.log(`applied ${applied}/${swaps.length}`)
for (const m of missed) console.log(`  MISSED: ${m}`)
