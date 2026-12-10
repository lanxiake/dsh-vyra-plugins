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
checks.push(['the guide names the eight workflow pages', ['account', 'discover', 'teardown', 'research', 'ideas', 'drafts', 'packages', 'review']
  .every((page) => guide.includes(`page: '${page}'`))])
checks.push(['the guide points at the loop page', guide.includes('闭环')])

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

/* 8. The loop page is the only place that explains the order of the eight
 *    steps. If it loses its nav entry or its route, the explanation becomes a
 *    file nobody can open, which is the same as not writing it. */
const loop = readFileSync('client/pages/loop.js', 'utf8')
checks.push(['app imports LoopPage', /import\s*\{[^}]*LoopPage[^}]*\}/.test(app)])
checks.push(['nav offers the loop page', /id:\s*'loop'/.test(app)])
checks.push(['renderPage reaches the loop page', /page === 'loop'/.test(app)])
checks.push(['the loop page has the three tabs', ['八步', '使用顺序', 'Agent 怎么用']
  .every((label) => loop.includes(label))])
checks.push(['the loop page lists eight steps', (loop.match(/no: \d+, id:/g) ?? []).length === 8])
checks.push(['every step names the page it opens', /page: '(account|discover|teardown|research|ideas|drafts|packages|review)'/g.test(loop)
  && ['account', 'discover', 'teardown', 'research', 'ideas', 'drafts', 'packages', 'review']
    .every((page) => loop.includes(`page: '${page}'`))])

/* 9. Collection gained a schedule handover. The page must not invent a timer:
 *    it has to route through the host's own scheduled tasks. */
const sources = readFileSync('client/pages/sources.js', 'utf8')
checks.push(['the sources card offers an interval per source', /everyMinutes/.test(sources)])
checks.push(['the sources card offers the bulk interval route', /sources\/bulk-interval/.test(sources)])
checks.push(['the sources card asks the host for task params', /schedule-task/.test(sources)])

/* 10. 铺大纲 used to be a label with nothing behind it. The dialog has to call
 *     the route, not just render the word. */
const drafts = readFileSync('client/pages/drafts.js', 'utf8')
checks.push(['the draft dialog calls the outline route', /\/drafts\/\$\{draft\.id\}\/outline/.test(drafts)])

/* 11. The floating assistant is only reachable if three links hold end to end:
 *     the overlay slot registers it, the studio page announces itself so the
 *     panel knows to appear, and the host actually serves the four chat routes.
 *     Any one of them missing leaves a panel that opens onto nothing. */
const panel = readFileSync('client/panel/panel.js', 'utf8')
checks.push(['index.js registers the assistant in shell.overlay', /slots\.register\(\s*\{\s*name:\s*'shell\.overlay'[\s\S]*?AssistantPanel/.test(entry)])
/* 12. The launcher must not depend on another slot's mount state.
 *     An earlier version published the page's presence into a module-level
 *     store that the overlay subscribed to. Two slot registrations the host
 *     mounts independently, coupled through module identity: when they landed in
 *     different instances the assistant never appeared and nothing said why.
 *     The check pins the removal, so the design cannot creep back. */
checks.push(['the panel renders without a host-page signal', !/if \(!hosted\)/.test(panel)])
checks.push(['the panel owns no cross-slot store', !/setPanelHosted|useHosted/.test(panel)])
checks.push(['the launcher is not gated on another slot', /className:\s*'ms-assist-launch'/.test(panel)
  && /if \(!open\) \{/.test(panel)])
/* The overlay layer is click-through: an entry that does not opt back into
 * pointer events draws but cannot be pressed. */
checks.push(['the launcher opts into pointer events', /\.ms-assist-launch\s*\{[\s\S]*?pointer-events:\s*auto/.test(panel)])
checks.push(['the open panel opts into pointer events', /\.ms-assist\s*\{[\s\S]*?pointer-events:\s*auto/.test(panel)])
checks.push(['the panel polls the state route', /get\('\/chat\/state'\)/.test(panel)])
checks.push(['the panel posts to the send route', /post\('\/chat\/send'/.test(panel)])
checks.push(['the panel can stop a running turn', /post\('\/chat\/stop'/.test(panel)])
checks.push(['the panel can start over', /post\('\/chat\/reset'/.test(panel)])

const api = readFileSync('lib/api.js', 'utf8')
checks.push(['the host serves all four chat routes', ['/chat/state', '/chat/send', '/chat/stop', '/chat/reset']
  .every((route) => api.includes(`'${route}'`))])
checks.push(['the host binds the panel to the real session service', /createPanelChat\(/.test(readFileSync('index.js', 'utf8'))])

/* 13. The reach settings page. Its whole value is that the switch really
 *     installs and removes, so the page must call the route and the host must
 *     serve it; a page that only draws switches is the failure mode here. */
const reachPage = readFileSync('client/pages/reach.js', 'utf8')
checks.push(['app imports ReachPage', /import\s*\{[^}]*ReachPage[^}]*\}\s*from\s*'\.\/pages\/reach\.js'/.test(app)])
checks.push(['nav offers 采集来源', /id:\s*'reach'/.test(app)])
checks.push(['renderPage reaches 采集来源', /page === 'reach'/.test(app)])
checks.push(['the page reads the channel catalogue', /get\('\/reach\/channels'\)/.test(reachPage)])
checks.push(['the page toggles a channel over the wire', /post\(`\/reach\/channels\/\$\{channel\}`/.test(reachPage)])
checks.push(['the page surfaces the tool\'s own reason', /answer\?\.errors/.test(reachPage)])
checks.push(['the host serves the catalogue', /'GET', '\/reach\/channels'/.test(api)])
checks.push(['the host serves the toggle', /'POST', '\/reach\/channels\/:name'/.test(api)])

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