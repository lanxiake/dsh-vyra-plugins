/**
 * Point page-level inline styles at the role tokens.
 *
 * Pages were written when the colours were the host's alias tokens directly;
 * the kit now owns a role layer (`--gh-*`) that resolves per theme. A page that
 * still hard-codes a light value silently opts out of the theme — which is how
 * cream cards ended up on a black page.
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'

const MAP = {
  'var(--dsw-alias-border-subtle, #e6e6ec)': 'var(--gh-line-soft)',
  'var(--dsw-alias-bg-subtle, rgba(127,127,127,.08))': 'var(--gh-brown-06)',
  'var(--dsw-alias-bg-subtle, rgba(127,127,127,.1))': 'var(--gh-brown-12)',
  'var(--dsw-alias-bg-subtle, rgba(127,127,127,.06))': 'var(--gh-brown-06)',
  'var(--dsw-alias-bg-subtle, rgba(127,127,127,.12))': 'var(--gh-brown-12)',
  'var(--dsw-alias-accent-primary, #0a84ff)': 'var(--gh-accent)',
  'var(--dsw-alias-warning-primary, #b35900)': 'var(--gh-coral)',
  'var(--dsw-alias-danger-primary, #d1242f)': 'var(--gh-rose)',
  'var(--dsw-alias-success-primary, #2ea043)': 'var(--gh-ok)',
  'rgba(44,44,44,.025)': 'var(--gh-brown-06)',
}

let changed = 0
for (const file of readdirSync('client/pages')) {
  const path = `client/pages/${file}`
  const before = readFileSync(path, 'utf8')
  let after = before
  for (const [from, to] of Object.entries(MAP)) after = after.split(from).join(to)
  if (after !== before) {
    writeFileSync(path, after, 'utf8')
    changed += 1
    console.log('updated', file)
  }
}
console.log('files changed:', changed)