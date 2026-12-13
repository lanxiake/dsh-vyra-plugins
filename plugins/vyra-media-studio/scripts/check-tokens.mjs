/**
 * Fail the build on a dangling custom property.
 *
 * `background: var(--nope)` is not a syntax error. The browser drops the whole
 * declaration and the element falls back to its user-agent default — which for
 * a `<button>` is a light grey box. On a dark theme that is a white block with
 * no console warning anywhere.
 *
 * So: every `var(--x)` referenced must be either defined in this stylesheet or
 * listed as a host-provided token. Anything else is a bug waiting to look like
 * a styling mistake.
 */
import { readFileSync, readdirSync } from 'node:fs'

const KIT = 'client/ui/kit.js'
const source = readFileSync(KIT, 'utf8')

/* Tokens the host injects.
 *
 * This list is copied from the live computed style of the app root in BOTH
 * themes, not from documentation or from another plugin. That distinction
 * matters: earlier versions of this file whitelisted names that looked
 * plausible (`accent-primary`, `bg-elevated`, `warning-primary`, `danger`) and
 * the check passed while the UI rendered the platform default. A token list is
 * only useful if it is a transcription. */
const HOST_TOKENS = new Set([
  '--dsw-alias-bg-base',
  '--dsw-alias-bg-layer-1',
  '--dsw-alias-bg-layer-2',
  '--dsw-alias-bg-layer-3',
  '--dsw-alias-bg-mask-1',
  '--dsw-alias-label-primary',
  '--dsw-alias-label-secondary',
  '--dsw-alias-label-tertiary',
  '--dsw-alias-label-caption',
  '--dsw-alias-label-primary-inverted',
  '--dsw-alias-label-on-color',
  '--dsw-alias-border-l1',
  '--dsw-alias-border-l2',
  '--dsw-alias-border-l4',
  '--dsw-alias-button-primary-fill',
  '--dsw-alias-button-primary-hover',
  '--dsw-alias-interactive-bg-hover',
  '--dsw-alias-interactive-bg-active',
  '--dsw-alias-interactive-bg-hover-solid',
  '--dsw-alias-link',
  '--dsw-alias-state-warn-primary',
  '--dsw-alias-state-warn-label',
  '--dsw-alias-state-success-primary',
  '--dsw-alias-state-error-primary',
  '--dsw-elevation-soft',
  '--dsw-elevation-prominent',
  '--dsw-elevation-panel',
  '--dsw-font-family',
  '--dsw-radius-lg',
  '--dsw-radius-md',
  '--dsw-radius-sm',
  '--dsw-radius-xl',
  /* The host's static palette. These are literally named colours, unlike the
   * aliases above, and the panel mixes them INTO its surface to build its own
   * pastel tints — the one way to get a light, low-saturation hue that follows
   * the theme instead of hard-coding a hex. Values verified against
   * `design-platform.css` in dsh-client-ui-theme. */
  '--dsw-static-teal-500',
  '--dsw-static-blue-400',
  '--dsw-static-blue-500',
  '--dsw-static-violet-400',
  '--dsw-static-amber-400',
  '--dsw-static-red-400',
])

function collect(files) {
  const refs = new Set()
  const defs = new Set()
  for (const file of files) {
    const text = readFileSync(file, 'utf8')
    for (const match of text.matchAll(/var\((--[a-z0-9-]+)/g)) refs.add(match[1])
    for (const match of text.matchAll(/(--[a-z0-9-]+)\s*:/g)) defs.add(match[1])
  }
  return { refs, defs }
}

const files = [KIT, ...readdirSync('client/pages').map((f) => `client/pages/${f}`), 'client/app.js']
const { refs, defs } = collect(files)

const dangling = [...refs].filter((name) => !defs.has(name) && !HOST_TOKENS.has(name)).sort()

if (dangling.length) {
  console.error(`dangling custom properties (${dangling.length}):`)
  for (const name of dangling) {
    const where = files.filter((f) => readFileSync(f, 'utf8').includes(`var(${name}`))
    console.error(`  ${name}  <- ${where.join(', ')}`)
  }
  process.exitCode = 1
} else {
  console.log(`ok: ${refs.size} referenced properties all resolve`)
}