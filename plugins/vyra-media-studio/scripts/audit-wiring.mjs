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
checks.push(['index.js registers MediaStudioApp in main',
  /slots\.register\([\s\S]{0,400}?MediaStudioApp/.test(entry)])

/* 5b. The assistant renders the host's own transcript and composer, which needs
 *     the props the framework only gives a registration whose `children` lists a
 *     session-scoped seat. Without that declaration the panel silently falls
 *     back to plain bubbles — which is exactly what it looked like before, and
 *     why this check exists. */
checks.push(['main declares a session-scoped child seat',
  /slots\.register\(\s*\{\s*name:\s*'main'[\s\S]*?children:[\s\S]*?scope:\s*'session'/.test(entry)])
checks.push(['the app receives the host kit as props',
  /export function MediaStudioApp\(\{[\s\S]*?SessionProvider/.test(app)])
checks.push(['the app renders the assistant with that kit',
  /h\(AssistantPanel,\s*\{[\s\S]*?SessionProvider/.test(app)])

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

/* 9. Collection's timer stays with the host, not with this plugin. The page that
 *    showed the interval is gone; the routes it called are not, because
 *    `media_studio_collect` still offers the same verbs to the agent. */
const routesForCollect = readFileSync('lib/api.js', 'utf8')
const collectTools = readFileSync('lib/tools.js', 'utf8')
checks.push(['the schedule handover is still served', /'GET', '\/schedule-task'/.test(routesForCollect)
  && /buildScheduleTask/.test(collectTools)])
checks.push(['the collect tool still reaches the source routes',
  /service\.sources\./.test(collectTools)
  && ['/sources', 'sources/bulk-interval'].every((route) => routesForCollect.includes(route))])

/* 10. 铺大纲 used to be a label with nothing behind it. The dialog has to call
 *     the route, not just render the word. */
const drafts = readFileSync('client/pages/drafts.js', 'utf8')
checks.push(['the draft dialog calls the outline route', /\/drafts\/\$\{draft\.id\}\/outline/.test(drafts)])

/* 11. The floating assistant is only reachable if three links hold end to end:
 *     the overlay slot registers it, the studio page announces itself so the
 *     panel knows to appear, and the host actually serves the four chat routes.
 *     Any one of them missing leaves a panel that opens onto nothing. */
const panel = readFileSync('client/panel/panel.js', 'utf8')
checks.push(['index.js keeps the overlay seat', /'shell\.overlay'/.test(entry)])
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

/* 13. The 采集设置 page. It used to be a channel switchboard plus a cookie form;
 *     the switchboard was cut because the channels it could add answer nothing
 *     here, and the cookie form is the whole page now. What still has to hold:
 *     the page is reachable, it writes through the route, and the host serves
 *     that route. */
const reachPage = readFileSync('client/pages/reach.js', 'utf8')
checks.push(['app imports ReachPage', /import\s*\{[^}]*ReachPage[^}]*\}\s*from\s*'\.\/pages\/reach\.js'/.test(app)])
checks.push(['nav offers 采集设置', /id:\s*'reach'/.test(app) && /采集设置/.test(app)])
checks.push(['renderPage reaches 采集设置', /page === 'reach'/.test(app)])
checks.push(['the page surfaces the tool\'s own reason', /answer\?\.errors/.test(reachPage)])
checks.push(['the page reads the platform list', /get\('\/parsehub\/platforms'\)/.test(reachPage)])
checks.push(['the page writes a cookie over the wire', /post\('\/parsehub\/cookie'/.test(reachPage)])
checks.push(['the "needs a login" error names 采集设置',
  /「采集设置」/.test(readFileSync('lib/bridge/parsehub.js', 'utf8'))])

/* 14. ParseHub, the second collection backend. Its whole value is that a pasted
 *     link becomes a stored lead with its cover and media. The page no longer
 *     offers a paste box of its own — a link is now pasted where it is read —
 *     but the routes and the adapter still have to be there, because the reader
 *     calls them the moment a stored result has no body. */
const discoverPage = readFileSync('client/pages/discover.js', 'utf8')
const feedTools = readFileSync('lib/tools.js', 'utf8')
const scheduleModule = readFileSync('lib/schedule.js', 'utf8')
checks.push(['the reader falls back to a full parse', /post\('\/discoveries\/read'/.test(discoverPage)])
checks.push(['the host serves the parse route', /'POST', '\/discoveries\/parse'/.test(api)])
checks.push(['the host serves the download route', /'POST', '\/discoveries\/download'/.test(api)])
checks.push(['the host serves the platform list', /'GET', '\/parsehub\/platforms'/.test(api)])

const parsehubAdapter = readFileSync('lib/bridge/parsehub.js', 'utf8')
checks.push(['the adapter parses, downloads and lists platforms',
  /export async function parse\b/.test(parsehubAdapter)
  && /export async function download\b/.test(parsehubAdapter)
  && /export async function platforms\b/.test(parsehubAdapter)])
checks.push(['the adapter keeps UTF-8 output intact',
  /PYTHONIOENCODING/.test(parsehubAdapter)])

/* 15. Reading an article, and seeing it while tearing it down. Both were the
 *     user's complaint: "read the article does nothing" and "how do I judge the
 *     teardown without the article". The server side of each has one link that
 *     must not quietly disappear in a refactor. */
checks.push(['reading tries the parser before the search backend',
  /const hub = await parsehub\.parse\(url\)[\s\S]{0,3000}?reach\.read\(url\)/.test(api)])
checks.push(['a video with no body still counts as read',
  /hub\.item\.mediaUrl !== '' \|\| hub\.item\.cover !== ''/.test(api)])
checks.push(['teardowns carry their source material',
  /source: lead[\s\S]{0,400}?body: String\(lead\.body/.test(readFileSync('lib/teardowns.js', 'utf8'))])
const teardownPage = readFileSync('client/pages/teardown.js', 'utf8')
checks.push(['the teardown page draws the source', /function SourceCard/.test(teardownPage)
  && /current\.source \? h\(SourceCard/.test(teardownPage)])

/* 16. The cookie entry point. `ph set cookie` needs a terminal, so the button
 *     writes the file the CLI reads. Three links make that true, and one of them
 *     — the config path — is silently wrong if it drifts: the plugin would save a
 *     cookie the CLI never sees, and the page would say "saved". */
const cookieBridge = readFileSync('lib/bridge/parsehub-cookie.js', 'utf8')
checks.push(['the host serves the cookie routes',
  /'POST', '\/parsehub\/cookie'/.test(api) && /'DELETE', '\/parsehub\/cookie\/:platform'/.test(api)])
checks.push(['the settings page draws a cookie form', /function ParsehubCard/.test(reachPage)
  && /post\('\/parsehub\/cookie'/.test(reachPage)])
checks.push(['the cookie path follows platformdirs, not the obvious guess',
  /LOCALAPPDATA[\s\S]{0,80}'parsehub', 'parsehub'/.test(cookieBridge)])
checks.push(['a saved cookie is never returned to the page',
  !/return \{[^}]*cookie\s*:/u.test(cookieBridge.replace(/\/\*[\s\S]*?\*\//gu, ''))])

/* 17. Search. One keyword goes to one platform — the eight-way switch was cut
 *     because choosing a source was a decision the page could make for you. The
 *     host still answers per source and still refuses an empty set, because the
 *     page sends exactly one and a bug there must not become a silent default. */
checks.push(['the page does not pick a search source', !/channels: \[source\]/.test(discoverPage)])
checks.push(['the host searches every requested source', /Promise\.all\(channels\.map/.test(api)])
checks.push(['the host reports each source separately', /results: results\.map/.test(api)])
checks.push(['an empty source set is refused', /body\.channels\.length === 0\) return \{ ok: false/u.test(api)])

/* 18. 发现 is 今日热点 on top, 搜到这些 below. Every claim below has a way of
 *     being quietly false — a feed that flattens rounds into one undated list,
 *     a page that fabricates a round when the agent did not run, an empty round
 *     stored as if it were content, a card that hides the summary it has. */
const hotPage = readFileSync('client/pages/hot.js', 'utf8')
checks.push(['results render as cards', /ms-cardgrid/.test(discoverPage) && !/ms-table/.test(discoverPage)])
checks.push(['the search box keeps what was searched', /localStorage/.test(discoverPage)
  && /HISTORY_KEY/.test(discoverPage)])

// 今日热点: per-round rendering, newest first, older ones collapsed.
checks.push(['the feed renders one round at a time', /ms-batch/.test(hotPage)
  && /batch\.summary/.test(hotPage) && /batchLabel/.test(hotPage)])
checks.push(['only the newest round starts open', /index === 0/.test(hotPage)])
checks.push(['a card carries an index, a title, a summary and its source',
  /ms-hotidx/.test(hotPage) && /ms-hotcardtitle/.test(hotPage)
  && /ms-hotexcerpt/.test(hotPage) && /ms-hotsource/.test(hotPage)])
checks.push(['a card can be saved as a lead and torn down',
  /saveAsLead/.test(hotPage) && /openTeardown/.test(hotPage)
  && /post\('\/teardowns'/.test(hotPage)])
checks.push(['older rounds load as the list is scrolled', /IntersectionObserver/.test(hotPage)])

// The round is written by the agent, never fabricated by the page.
const trendsModule = readFileSync('lib/trends.js', 'utf8')
checks.push(['the host serves the feed', /'GET', '\/feed'/.test(api)])
checks.push(['refresh asks the agent instead of inventing a round',
  /'POST', '\/feed\/refresh'/.test(api) && /chatSend\(/.test(api)
  && /FEED_TASK_TEXT/.test(api)])
checks.push(['the refresh prompt forbids making things up', /不要凭记忆编/.test(api)])
checks.push(['the agent has a tool to write a round', /media_studio_feed_write/.test(feedTools)
  && /media_studio_feed_read/.test(feedTools)])
checks.push(['a round with no items is refused, not stored', /这一轮没有可用条目/.test(trendsModule)])
checks.push(['the daily round has a task the host can create', /buildFeedTask/.test(scheduleModule)
  && /FREQ=DAILY/.test(scheduleModule) && /media_studio_feed_write/.test(scheduleModule)])

checks.push(['a result opens in a full-screen reader', /function ReaderDialog/.test(discoverPage)
  && /post\('\/discoveries\/read'/.test(discoverPage)])
checks.push(['a result can be saved as a lead', /post\('\/discoveries',/.test(discoverPage)])
checks.push(['a result can be torn down', /post\('\/teardowns'/.test(discoverPage)])
checks.push(['the host serves one batch route', /'POST', '\/discoveries\/bulk'/.test(api)
  && /removeMany\(accountId, ids\)/.test(api)])
checks.push(['a download attaches to its lead', /attachFile\(/.test(api)
  && /'GET', '\/discoveries\/:id\/local'/.test(api)])
checks.push(['downloaded media is served from a fenced folder', /DOWNLOAD_PREFIX/.test(readFileSync('lib/media.js', 'utf8'))
  && /fileWithin/.test(readFileSync('lib/media.js', 'utf8'))
  && /createMediaHandler/.test(readFileSync('index.js', 'utf8'))])

/* 19. A search result's body must survive the trip into the store — that is what
 *     makes "有全文" true rather than decorative. It must also arrive without the
 *     page furniture a platform search glues on (小红书's company footer), and a
 *     result whose URL is an unfilled template must not be stored at all. */
const reachBridge = readFileSync('lib/bridge/agent-reach.js', 'utf8')
checks.push(['a search result keeps its body', /body: cleanText\(typeof text === 'string' \? text : ''\)/.test(reachBridge)])
checks.push(['a result carries no page furniture', /function cleanText/.test(reachBridge)
  && /行吟信息科技/.test(reachBridge)])
checks.push(['a placeholder result is dropped', /UNFILLED_TEMPLATE/.test(reachBridge)
  && /isUsefulLead/.test(reachBridge)])
checks.push(['the search route stores that body', /body: lead\.body \?\? ''/.test(api)])
// `web` is the honest default: a platform search matches its own tags, so a
// functional phrase comes back as unrelated notes.
checks.push(['search defaults to the open web', /body\?\.channel \?\? 'web'/.test(api)])
/* The model filter is enforced, not suggested: a rejected row must not reach
 * the store, and a failed call must not delete anything either. */
const aiFilter = readFileSync('lib/ai-filter.js', 'utf8')
checks.push(['the search filters through the model', /filterByQuery\(ctx, query/.test(api)])
checks.push(['a rejected result is not stored', /const leads = judged\.ok \? judged\.items : answer\.leads/.test(api)])
checks.push(['an unmentioned result is kept', /Silence is not rejection/.test(aiFilter)])
checks.push(['a failed filter says so instead of deleting', /filterFailed/.test(api)
  && /没跑 AI 筛选/.test(discoverPage)])
checks.push(['what was dropped is shown with its reason', /filtered: judged\.row|filtered: judged/.test(api)
  || /AI 筛掉了/.test(discoverPage)])

/* 20. AI-assisted search. The page no longer shows the two AI buttons — the word
 *     splitter and the batch verdict added a step between wanting a topic and
 *     seeing one. The routes stay, because they are useful to anything else that
 *     wants to ask the model a question, and each still has to be able to say
 *     "no" rather than pretend a call it did not make succeeded. */
const research = readFileSync('lib/research.js', 'utf8')
checks.push(['the AI plan and triage routes exist', /'POST', '\/research\/plan'/.test(api)
  && /'POST', '\/research\/triage'/.test(api)])
checks.push(['the model route follows the agent default', /agentDefaultModel/.test(research)
  && /currentSelection/.test(research)])
checks.push(['a failed plan says why instead of searching anyway', /模型没按格式|模型没给出可用的搜索词/u.test(research)])
checks.push(['an unmentioned result is kept, not dropped', /没提到/u.test(research)])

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