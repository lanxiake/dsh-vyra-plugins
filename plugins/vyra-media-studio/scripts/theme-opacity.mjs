/**
 * Dimmed text must be dimmed by *colour*, not by `opacity`.
 *
 * `opacity` blends the text toward whatever is behind it, so on a dark surface
 * it fades toward black and the label disappears — which is exactly what the
 * dark-theme screenshot showed. The host already has three label levels whose
 * contrast it guarantees in both themes; use those instead.
 */
import { readFileSync, writeFileSync } from 'node:fs'

const path = 'client/ui/kit.js'
let source = readFileSync(path, 'utf8')

const swaps = [
  // Toolbar subtitle.
  [
    '  font-size: 15px; font-weight: 400; line-height: 1.75; opacity: .62; margin-top: 2px;',
    '  font-size: 15px; font-weight: 400; line-height: 1.75; color: var(--gh-ink-2); margin-top: 2px;',
  ],
  // Nav group heading.
  [
    '  text-transform: uppercase; opacity: .5; padding: 16px 16px 6px;',
    '  text-transform: uppercase; color: var(--gh-ink-3); padding: 16px 16px 6px;',
  ],
  // Nav items at rest.
  [
    '  gap: 10px; min-width: 0; opacity: .72;',
    '  gap: 10px; min-width: 0; color: var(--gh-ink-2);',
  ],
  [
    '  opacity: 1; font-weight: 600;',
    '  font-weight: 600;',
  ],
  [
    "  opacity: 1; background: color-mix(in srgb, var(--gh-cream-lift) 78%, transparent); transform: translateX(3px); }",
    "  background: color-mix(in srgb, var(--gh-cream-lift) 78%, transparent); transform: translateX(3px); }",
  ],
  // Small print helpers.
  ['.ms-muted { opacity: .6; font-size: 13px; }', '.ms-muted { color: var(--gh-ink-2); font-size: 13px; }'],
  ['  .ms-statfoot { font-size: 13px; opacity: .6; }', '  .ms-statfoot { font-size: 13px; color: var(--gh-ink-3); }'],
  [
    '  text-transform: uppercase; opacity: .55;',
    '  text-transform: uppercase; color: var(--gh-ink-3);',
  ],
  [
    '.ms-empty { padding: 48px 24px; text-align: center; font-size: 15px; opacity: .55; }',
    '.ms-empty { padding: 48px 24px; text-align: center; font-size: 15px; color: var(--gh-ink-2); }',
  ],
  [
    "  '.ms-empty .ms-emptyicon { font-size: 40px; opacity: .35; margin-bottom: 8px; line-height: 1; }',",
    "  '.ms-empty .ms-emptyicon { font-size: 40px; color: var(--gh-ink-3); margin-bottom: 8px; line-height: 1; }',",
  ],
  [
    '.ms-empty .ms-emptyicon { font-size: 40px; opacity: .35; margin-bottom: 8px; line-height: 1; }',
    '.ms-empty .ms-emptyicon { font-size: 40px; color: var(--gh-ink-3); margin-bottom: 8px; line-height: 1; }',
  ],
  [
    '.ms-field > label { font-size: 13px; font-weight: 500; line-height: 1.5; letter-spacing: .08em; opacity: .7; }',
    '.ms-field > label { font-size: 13px; font-weight: 500; line-height: 1.5; letter-spacing: .08em; color: var(--gh-ink-2); }',
  ],
  [
    '.ms-field .ms-hint { font-size: 13px; opacity: .55; line-height: 1.6; }',
    '.ms-field .ms-hint { font-size: 13px; color: var(--gh-ink-3); line-height: 1.6; }',
  ],
  [
    '.ms-cellnum { font-variant-numeric: tabular-nums; opacity: .6; }',
    '.ms-cellnum { font-variant-numeric: tabular-nums; color: var(--gh-ink-2); }',
  ],
  [
    '  text-transform: uppercase; opacity: .55; white-space: nowrap;',
    '  text-transform: uppercase; color: var(--gh-ink-3); white-space: nowrap;',
  ],
  // Timestamps and captions that used opacity on a container.
  [
    '.ms-tabs button[aria-selected="true"] {',
    '.ms-tabs button[aria-selected="true"] {',
  ],
]

let applied = 0
const missed = []
for (const [from, to] of swaps) {
  if (!source.includes(from)) { missed.push(from.slice(0, 56)); continue }
  source = source.split(from).join(to)
  applied += 1
}

writeFileSync(path, source, 'utf8')
console.log(`applied ${applied}/${swaps.length}`)
for (const m of missed) console.log(`  MISSED: ${m}`)