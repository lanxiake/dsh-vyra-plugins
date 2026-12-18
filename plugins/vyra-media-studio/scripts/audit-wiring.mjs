/**
 * 检查轻量版的接线：样式进了 React、四个页面都挂在外壳上、每个页面调的
 * 接口宿主都在提供、聊天面板三处连接都还在。
 *
 * 单元测试只能证明一个模块自己是对的；一个没人 import 的页面、一个页面调了
 * 但宿主没注册的接口，单元测试全绿也照样坏。这个脚本专门抓这类问题。
 */
import { readFileSync } from 'node:fs'

/** 读取插件目录下的一个文件。 */
const read = (path) => readFileSync(path, 'utf8')

const app = read('client/app.js')
const entry = read('client/index.js')
const kit = read('client/ui/kit.js')
const guide = read('client/ui/guide.js')
const panel = read('client/panel/panel.js')
const inspire = read('client/pages/inspire.js')
const works = read('client/pages/works.js')
const detail = read('client/pages/work-detail.js')
const retro = read('client/pages/retro.js')
const settingsPage = read('client/pages/settings.js')
const index = read('index.js')
const routes = read('lib/studio-routes.js')
const api = read('lib/api.js')
const runner = read('lib/research-run.js')

const checks = []

// 1. 样式表要导出并渲染成 <style>，而且规则数量不能太少。
checks.push(['kit exports Styles', /export function Styles\s*\(/.test(kit)])
checks.push(['Styles renders a style element', /h\('style',\s*null,\s*STYLES\)/.test(kit)])
const stylesLiteral = kit.slice(kit.indexOf('const STYLES ='), kit.indexOf('.join(', kit.indexOf('const STYLES =')))
checks.push([`STYLES is built from many rules (${(stylesLiteral.match(/^\s*'/gm) ?? []).length} literals)`,
  (stylesLiteral.match(/^\s*'/gm) ?? []).length > 100])

// 2. 外壳要 import 并在 .ms-root 里面渲染 Styles。
checks.push(['app imports Styles', /import\s*\{[^}]*Styles[^}]*\}\s*from\s*'\.\/ui\/kit\.js'/.test(app)])
checks.push(['app renders <Styles/>', /h\(Styles\)/.test(app)])
const rootIdx = app.indexOf("className: 'ms-root'")
const stylesIdx = app.indexOf('h(Styles)')
checks.push(['Styles is inside the .ms-root element', rootIdx !== -1 && stylesIdx > rootIdx])

// 3. 入口把外壳挂进 main 插槽，并声明会话子插槽，助手面板才拿得到宿主组件。
checks.push(['index.js registers MediaStudioApp in main', /slots\.register\([\s\S]{0,400}?MediaStudioApp/.test(entry)])
checks.push(['main declares a session-scoped child seat',
  /slots\.register\(\s*\{\s*name:\s*'main'[\s\S]*?children:[\s\S]*?scope:\s*'session'/.test(entry)])
checks.push(['the app receives the host kit as props', /export function MediaStudioApp\(\{[\s\S]*?SessionProvider/.test(app)])
checks.push(['the app renders the assistant with that kit', /h\(AssistantPanel,\s*\{[\s\S]*?SessionProvider/.test(app)])

// 4. 四个页面：外壳 import、导航里有入口、renderPage 能走到。
const PAGES = [
  ['inspire', 'InspirePage', 'inspire'],
  ['works', 'WorksPage', 'works'],
  ['retro', 'RetroPage', 'retro'],
  ['settings', 'SettingsPage', 'settings'],
]
for (const [id, component, file] of PAGES) {
  checks.push([`app imports ${component}`,
    new RegExp(`import\\s*\\{[^}]*${component}[^}]*\\}\\s*from\\s*'\\./pages/${file}\\.js'`).test(app)])
  checks.push([`nav offers ${id}`, new RegExp(`id:\\s*'${id}'`).test(app)])
  checks.push([`renderPage reaches ${id}`, app.includes(`page === '${id}'`)])
}
checks.push(['nav has exactly four entries', (app.match(/\{ id: '[a-z]+', label: '/g) ?? []).length === 4])
checks.push(['the studio opens on 灵感', /useState\('inspire'\)/.test(app)])
checks.push(['works page opens the detail view',
  /import\s*\{\s*WorkDetail\s*\}\s*from\s*'\.\/work-detail\.js'/.test(works) && /h\(WorkDetail,/.test(works)])

// 5. 使用指引要能从外壳打开，并且讲的是这四页。
checks.push(['app imports GuideDialog', /import\s*\{[^}]*GuideDialog[^}]*\}\s*from\s*'\.\/ui\/guide\.js'/.test(app)])
checks.push(['header renders the guide button', /variant:\s*'guide'/.test(app)])
checks.push(['menu renders the guide entry', /className:\s*'ms-navguide'/.test(app)])
checks.push(['guide is openable from the shell state', /guideOpen/.test(app)])
checks.push(['GuideDialog renders a Dialog', /h\(Dialog,/.test(guide)])
checks.push(['the guide names the pages', ['inspire', 'works', 'retro'].every((page) => guide.includes(`page: '${page}'`))])

// 6. 页面到接口：每个按钮背后的请求都要真的发出去。
const CALLS = [
  ['inspire posts a new idea', inspire, /post\('\/inspirations'/],
  ['inspire turns an idea into a work', inspire, /\/inspirations\/\$\{item\.id\}\/work/],
  ['inspire finds related ideas', inspire, /\/inspirations\/\$\{item\.id\}\/related/],
  ['inspire remembers the research switch', inspire, /localStorage/],
  ['works lists by stage', works, /get\('\/works'/],
  ['works creates a work', works, /post\('\/works'/],
  ['detail starts research', detail, /\/works\/\$\{id\}\/research/],
  ['detail polls while research runs', detail, /setInterval\(load/],
  ['detail adds a reference', detail, /\/references`/],
  ['detail drafts with AI', detail, /\/draft`/],
  ['detail revises with one instruction', detail, /\/revise`/],
  ['detail can undo an AI change', detail, /\/undo-body`/],
  ['detail saves a review', detail, /\/review`, \{/],
  ['detail asks for an AI review', detail, /\/review\/ai`/],
  ['detail adopts a lesson', detail, /post\('\/lessons'/],
  ['detail hands over to the desk', detail, /\/desk`/],
  ['detail collects from the desk', detail, /\/desk\/collect`/],
  ['retro reads the overview', retro, /get\('\/overview'\)/],
  ['retro manages lessons', retro, /get\('\/lessons'\)/],
  ['settings saves', settingsPage, /patchApi\('\/settings'/],
  ['settings shows status', settingsPage, /get\('\/settings\/status'\)/],
]
for (const [label, source, pattern] of CALLS) checks.push([label, pattern.test(source)])

// 7. 宿主一侧：页面调到的每条路由都要注册，启动时要迁移旧数据、恢复中断的研究。
const SERVED = [
  '/overview', '/inspirations', '/inspirations/:id/work', '/inspirations/:id/related',
  '/works', '/works/:id', '/works/:id/research', '/works/:id/references', '/works/:id/draft',
  '/works/:id/revise', '/works/:id/undo-body', '/works/:id/review', '/works/:id/review/ai',
  '/works/:id/desk', '/works/:id/desk/collect', '/lessons', '/settings', '/settings/status',
]
const missing = SERVED.filter((path) => !routes.includes(`'${path}'`))
checks.push([`the host serves every route the pages call${missing.length ? ` (missing ${missing.join(', ')})` : ''}`, missing.length === 0])
checks.push(['index mounts the studio routes', /studioRoutes\(/.test(index)])
checks.push(['index migrates legacy data on boot', /migrateLegacy\(/.test(index)])
checks.push(['index recovers interrupted research', /recoverInterrupted\(\)/.test(index)])
checks.push(['research says so when search is missing', /没装 Agent Reach/.test(runner)])

// 8. 悬浮助手：入口不依赖别的插槽，能点，四条聊天路由宿主都在提供。
checks.push(['index.js keeps the overlay seat', /'shell\.overlay'/.test(entry)])
checks.push(['the panel renders without a host-page signal', !/if \(!hosted\)/.test(panel)])
checks.push(['the panel owns no cross-slot store', !/setPanelHosted|useHosted/.test(panel)])
checks.push(['the launcher is not gated on another slot', /className:\s*'ms-assist-launch'/.test(panel)
  && /if \(!open\) \{/.test(panel)])
checks.push(['the launcher opts into pointer events', /\.ms-assist-launch\s*\{[\s\S]*?pointer-events:\s*auto/.test(panel)])
checks.push(['the open panel opts into pointer events', /\.ms-assist\s*\{[\s\S]*?pointer-events:\s*auto/.test(panel)])
checks.push(['the panel polls the state route', /get\('\/chat\/state'\)/.test(panel)])
checks.push(['the panel posts to the send route', /post\('\/chat\/send'/.test(panel)])
checks.push(['the panel can stop a running turn', /post\('\/chat\/stop'/.test(panel)])
checks.push(['the panel can start over', /post\('\/chat\/reset'/.test(panel)])
checks.push(['the host serves all four chat routes', ['/chat/state', '/chat/send', '/chat/stop', '/chat/reset']
  .every((route) => api.includes(`'${route}'`))])
checks.push(['the host binds the panel to the real session service', /createPanelChat\(/.test(index)])

let failed = 0
for (const [label, ok] of checks) {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}`)
  if (!ok) failed += 1
}

const head = app.indexOf("h('div', { className: 'ms-root' }")
console.log('\n── render head ──')
console.log(app.slice(head, head + 200))

console.log(failed === 0 ? '\nwiring ok' : `\n${failed} wiring problem(s)`)
if (failed) process.exitCode = 1
