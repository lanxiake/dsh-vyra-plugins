/**
 * Prove the stylesheet actually reaches React, in the component the host mounts.
 *
 * Every previous check inspected CSS text. This one checks the wiring: does the
 * app component render `<Styles/>`, and is that what `client.js` exports into
 * the `main` slot? A perfectly correct stylesheet that nothing renders explains
 * "the file is right but the page is wrong".
 */
import { readFileSync } from 'node:fs'

const app = readFileSync('client/app.js', 'utf8')
const entry = readFileSync('client/index.js', 'utf8')
const kit = readFileSync('client/ui/kit.js', 'utf8')

const checks = []

// 1. Styles must be exported and render a <style> element containing STYLES.
checks.push(['kit exports Styles', /export function Styles\s*\(/.test(kit)])
checks.push(['Styles renders a style element', /h\('style',\s*null,\s*STYLES\)/.test(kit)])

// 2. STYLES must be non-trivially long.
const stylesLiteral = kit.slice(kit.indexOf('const STYLES ='), kit.indexOf('.join(', kit.indexOf('const STYLES =')))
checks.push([`STYLES is built from many rules (${(stylesLiteral.match(/^\s*'/gm) ?? []).length} literals)`,
  (stylesLiteral.match(/^\s*'/gm) ?? []).length > 100])

// 3. The app component must import and render it.
checks.push(['app imports Styles', /import\s*\{[^}]*Styles[^}]*\}\s*from\s*'\.\/ui\/kit\.js'/.test(app)])
checks.push(['app renders <Styles/>', /h\(Styles\)/.test(app)])

// 4. The root returned by the app must carry .ms-root AND contain Styles.
const rootIdx = app.indexOf("className: 'ms-root'")
const stylesIdx = app.indexOf('h(Styles)')
checks.push(['Styles is inside the .ms-root element', rootIdx !== -1 && stylesIdx > rootIdx])

// 5. The entry point must mount the app component into the main slot.
checks.push(['index.js registers MediaStudioApp in main', /slots\.register\(\{\s*name:\s*'main'[\s\S]*\},\s*MediaStudioApp\)/.test(entry)])

/* 6. The guide has to be reachable from the shell, not merely exist as a file.
 *    A dialog nothing renders is the same as no dialog, and this is exactly the
 *    kind of wiring this script exists to catch. */
const guide = readFileSync('client/ui/guide.js', 'utf8')
checks.push(['app imports GuideDialog', /import\s*\{[^}]*GuideDialog[^}]*\}\s*from\s*'\.\/ui\/guide\.js'/.test(app)])
checks.push(['header renders the guide button', /variant:\s*'guide'/.test(app)])
checks.push(['menu renders the guide entry', /className:\s*'ms-navguide'/.test(app)])
checks.push(['guide is openable from the shell state', /guideOpen/.test(app)])
checks.push(['GuideDialog renders a Dialog', /h\(Dialog,/.test(guide)])
checks.push(['the guide names the six workflow pages', ['account', 'discover', 'teardown', 'ideas', 'drafts', 'review']
  .every((page) => guide.includes(`page: '${page}'`))])

/* 7. The loop's two new joins have to reach the shell the same way the older
 *    pages do. A page file nothing imports is dead code that still passes every
 *    unit test, so this is the check that catches a half-wired refactor. */
checks.push(['app imports ResearchPage', /import\s*\{[^}]*ResearchPage[^}]*\}/.test(app)])
checks.push(['app imports PackagesPage', /import\s*\{[^}]*PackagesPage[^}]*\}/.test(app)])
checks.push(['nav offers 研究', /id:\s*'research'/.test(app)])
checks.push(['nav offers 发布包', /id:\s*'packages'/.test(app)])
checks.push(['renderPage reaches 研究', /page === 'research'/.test(app)])
checks.push(['renderPage reaches 发布包', /page === 'packages'/.test(app)])
checks.push(['发现 mounts the source collector', /SourceCard/.test(readFileSync('client/pages/discover.js', 'utf8'))])

let failed = 0
for (const [label, ok] of checks) {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}`)
  if (!ok) failed += 1
}

// Print the actual render head so the order is visible.
const head = app.indexOf("h('div', { className: 'ms-root' }")
console.log('\n── render head ──')
console.log(app.slice(head, head + 200))

console.log(failed === 0 ? '\nwiring ok' : `\n${failed} wiring problem(s)`)
if (failed) process.exitCode = 1