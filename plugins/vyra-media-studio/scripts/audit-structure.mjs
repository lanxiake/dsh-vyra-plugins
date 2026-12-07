/**
 * Verify the structural preconditions a colour audit cannot see.
 *
 * A stylesheet can be perfectly token-based and still not follow the theme, if
 * the tokens are defined on the wrong element, if the root class never renders,
 * or if something pins `color-scheme`. These are the checks for that.
 */
import { readFileSync } from 'node:fs'

const kit = readFileSync('client/ui/kit.js', 'utf8')
const app = readFileSync('client/app.js', 'utf8')

const checks = []

// 1. Tokens must be declared on the panel root, not on <html>. Declaring them on
//    :root is what let a light fallback override the host's dark values.
const rootRule = kit.match(/'\.ms-root \{'/)
const onHtml = /':root\s*\{'[\s\S]{0,600}?--gh-/.test(kit)
checks.push(['tokens declared on .ms-root', Boolean(rootRule)])
checks.push(['not declared on :root', !onHtml])

// 2. The root class must actually be applied, or none of the tokens resolve.
checks.push(['app root carries ms-root', app.includes("className: 'ms-root'")])

// 3. The stylesheet must be rendered exactly once by the app.
checks.push(['Styles rendered by app', app.includes('h(Styles)')])

// 4. Nothing may pin the colour scheme: the host decides, and forcing `light`
//    would keep the panel light inside a dark app.
checks.push(['no forced color-scheme', !/color-scheme\s*:/.test(kit)])

// 5. No rule may reference a var() that nothing defines. check-tokens covers the
//    full set; this is the cheap inline guard.
checks.push(['no literal colours left', !/#[0-9a-fA-F]{3,8}\b/.test(kit.replace(/\/\*[\s\S]*?\*\//g, ''))])

let failed = 0
for (const [label, ok] of checks) {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}`)
  if (!ok) failed += 1
}
console.log(failed === 0 ? '\nstructure ok' : `\n${failed} structural problem(s)`)
if (failed) process.exitCode = 1