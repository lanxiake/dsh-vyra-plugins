# 内容决策轻量重构 第二阶段：前端四页 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把插件页面换成「灵感、作品、复盘、设置」四页，全部调用第一阶段新增的轻量接口；旧页面文件暂时留着但不再被引用。

**Architecture:** 外壳 `client/app.js` 只负责导航、标题和使用指引；四个页面各自取数。作品页内含列表和详情两种视图，详情用四个页签（参考、写作思路、正文、复盘）。研究在后台跑，详情页在研究中每 2 秒轮询一次，列表页有研究中的作品时每 3 秒轮询一次。

**Tech Stack:** 手写 React（`createElement as h`）、esbuild 打包、`client/ui/kit.js` 组件库、仓库自带的 audit 脚本。

**前置条件:** 第一阶段（`2026-12-18-media-studio-lite-phase1-backend.md`）全部完成，`npm test` 通过。

**Spec:** `docs/superpowers/specs/2026-12-18-media-studio-lite-design.md` 第 8 节（四个页面）、第 9 节（HTTP 接口）。

## 全局约束

所有命令都在 `plugins/vyra-media-studio` 目录下执行（PowerShell）。

- 页面代码只能用 kit 组件和已有 CSS 类（`ms-page`、`ms-card`、`ms-grid two/three/four`、`ms-row`、`ms-stack`、`ms-muted`、`ms-chip`、`ms-chips`、`ms-spacer`），不能写字面颜色（`#xxx`、`rgb(...)`），`var()` 只能用 `--gh-ink-2`、`--gh-ink-3` 这类 kit 里已定义的变量。
- 原生 `h('button', {...})` 必须带 `className: 'ms-chip'`（或 `ms-nav-item`），并且属性对象要多行书写，结尾 `},` 单独起行（`scripts/check-buttons.mjs` 按这个格式匹配）。
- 中文字面量不能出现 `——`，不能是 `A · B` 形式，不能用「系统会/系统自动」当主语，空态和报错要写出原因或下一步（`scripts/audit-copy.mjs`）。
- `TextArea` 不透传额外属性，需要 `onKeyDown`、`onBlur` 时用 `TextInput`。
- 每个函数都写函数级注释（JSDoc 一行即可）。
- `scripts/audit-wiring.mjs` 在 Task 13 被重写后，会一直失败到 Task 16 完成；中间各任务只跑各自写明的命令。

## 文件结构

| 文件 | 动作 | 职责 |
| --- | --- | --- |
| `scripts/audit-wiring.mjs` | 重写 | 检查四页接线、页面到接口的调用、聊天面板接线 |
| `client/ui/studio.js` | 新建 | 阶段名、数据项、研究状态标签、日期/复制/报错/拆行等小工具 |
| `client/pages/inspire.js` | 新建 | 灵感页：极速记录、立即研究开关、标签筛选、转成作品、找相似 |
| `client/pages/works.js` | 新建 | 作品页：阶段筛选、搜索、新建、列表轮询，打开详情 |
| `client/pages/work-detail.js` | 新建 | 作品详情：标题主题、阶段、研究，四个页签 |
| `client/pages/retro.js` | 新建 | 复盘页：统计、表现最好的作品、经验库、已发布列表 |
| `client/pages/settings.js` | 新建 | 设置页：个人设定、研究设置、运行状态 |
| `client/app.js` | 重写 | 四页导航、标题、指引入口、助手面板 |
| `client/ui/guide.js` | 重写 | 四步使用指引 |

---

### Task 13: 接线审计、共用小件和灵感页

**Files:**
- Rewrite: `scripts/audit-wiring.mjs`
- Create: `client/ui/studio.js`
- Create: `client/pages/inspire.js`

**Interface Contract:**
- Consumes: `GET /inspirations?q&tag` → `{ ok, items, tags: [{ tag, count }] }`；`POST /inspirations { text, link, tags, research }` → `{ ok, item, work?, research?, errors? }`（`research: true` 但建作品失败时 `ok: true` 且带 `errors`）；`POST /inspirations/:id/work` → `{ ok, item: work, existed? }`；`GET /inspirations/:id/related` → `{ ok, items }`；`DELETE /inspirations/:id`；`GET /settings` → `{ ok, settings }`
- Produces:
  - `client/ui/studio.js`：`STAGES`、`stageLabel(value)`、`METRICS`、`metricLine(metrics)`、`ResearchPill({ research })`、`shortDate(iso)`、`copyText(text): Promise<boolean>`、`firstError(answer, fallback)`、`splitLines(text)`
  - `InspirePage({ reload, toast, go })`，其中 `go('works', workId)` 打开某篇作品

- [ ] **Step 1: 重写 `scripts/audit-wiring.mjs`（先让它失败）**

整个文件替换为：

```js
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
```

- [ ] **Step 2: 运行审计，确认失败**

Run: `node scripts/audit-wiring.mjs`
Expected: 抛出 `ENOENT: no such file or directory, open 'client/pages/inspire.js'`（页面还没建）。

- [ ] **Step 3: 新建 `client/ui/studio.js`**

```js
/**
 * 轻量版几个页面共用的小件：阶段名、数据项、研究状态标签和几个纯函数。
 *
 * @module dsh-vyra-media-studio/client/ui/studio
 */

import { createElement as h } from 'react'

import { Pill } from './kit.js'

/** 作品的四个阶段，顺序就是写作的顺序。 */
export const STAGES = [
  { value: 'idea', label: '待研究' },
  { value: 'researched', label: '已研究' },
  { value: 'drafting', label: '写作中' },
  { value: 'published', label: '已发布' },
]

/**
 * 阶段值转成中文名；不认识的原样返回。
 * @param {string} value
 */
export function stageLabel(value) {
  return STAGES.find((stage) => stage.value === value)?.label ?? value
}

/** 复盘能填的数据项，和后端 `METRIC_LABELS` 一一对应。 */
export const METRICS = [
  { key: 'views', label: '阅读/播放' },
  { key: 'likes', label: '点赞' },
  { key: 'comments', label: '评论' },
  { key: 'saves', label: '收藏' },
  { key: 'shares', label: '转发' },
]

/**
 * 把填过的数据拼成一行，例如「阅读/播放 900，点赞 20」；一项都没有时返回空串。
 * @param {Record<string, number> | undefined} metrics
 */
export function metricLine(metrics) {
  return METRICS
    .filter((metric) => typeof metrics?.[metric.key] === 'number')
    .map((metric) => `${metric.label} ${metrics[metric.key]}`)
    .join('，')
}

/** 研究状态对应的标签文字和色调；`idle` 不显示。 */
const RESEARCH_TONES = {
  done: ['ok', '研究完成'],
  failed: ['bad', '研究失败'],
  interrupted: ['warn', '研究中断'],
}

/**
 * 研究状态标签：研究中显示当前步骤，没研究过不显示。
 * @param {{ research?: { status: string, step?: string } }} props
 */
export function ResearchPill({ research }) {
  if (!research || research.status === 'idle') return null
  if (research.status === 'running') return h(Pill, { tone: 'info' }, `研究中：${research.step || '准备中'}`)
  const [tone, label] = RESEARCH_TONES[research.status] ?? ['info', research.status]
  return h(Pill, { tone }, label)
}

/**
 * ISO 时间转成「12月18日」；空值返回空串。
 * @param {string | null | undefined} iso
 */
export function shortDate(iso) {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return `${date.getMonth() + 1}月${date.getDate()}日`
}

/**
 * 复制文字到剪贴板，返回是否成功。
 * @param {string} text
 */
export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

/**
 * 取接口返回的第一条错误；没有时用兜底文案。
 * @param {object | null | undefined} answer
 * @param {string} fallback
 */
export function firstError(answer, fallback) {
  return answer?.errors?.[0] || fallback
}

/**
 * 多行文本拆成去空白的行列表。
 * @param {string} text
 */
export function splitLines(text) {
  return String(text ?? '').split('\n').map((line) => line.trim()).filter(Boolean)
}
```

- [ ] **Step 4: 新建 `client/pages/inspire.js`**

```js
/**
 * 灵感页：想到什么先记一句。
 *
 * 输入框按回车就入库，只有内容是必填的。旁边的「立即研究」开关打开时，
 * 记下的同时会建一篇作品并在后台开始研究。开关状态存在本机，下次打开
 * 还是上次的选择；从没选过时用设置里的默认值。
 *
 * @module dsh-vyra-media-studio/client/pages/inspire
 */

import { createElement as h, useCallback, useEffect, useState } from 'react'

import { del, get, post } from '../api.js'
import { Button, Card, Empty, Field, Pill, TextInput } from '../ui/kit.js'
import { firstError, shortDate } from '../ui/studio.js'

const AUTO_KEY = 'media-studio:auto-research'

/** 读取上次选的「立即研究」开关；没选过或读不了时返回 null。 */
function readStoredAuto() {
  try {
    const value = localStorage.getItem(AUTO_KEY)
    return value === null ? null : value === '1'
  } catch {
    return null
  }
}

/** 记住「立即研究」开关；存不了（隐私模式等）就算了。 */
function storeAuto(value) {
  try {
    localStorage.setItem(AUTO_KEY, value ? '1' : '0')
  } catch {
    // 本机存储不可用时只影响下次打开的默认值。
  }
}

/**
 * 灵感页。
 * @param {{ reload?: () => void, toast: (text: string, bad?: boolean) => void, go: (page: string, focus?: string) => void }} props
 */
export function InspirePage({ reload, toast, go }) {
  const [items, setItems] = useState([])
  const [tags, setTags] = useState([])
  const [loaded, setLoaded] = useState(false)
  const [filter, setFilter] = useState({ q: '', tag: '' })
  const [text, setText] = useState('')
  const [extra, setExtra] = useState({ link: '', tags: '' })
  const [showExtra, setShowExtra] = useState(false)
  const [auto, setAuto] = useState(() => readStoredAuto() ?? false)
  const [saving, setSaving] = useState(false)
  const [related, setRelated] = useState({})

  useEffect(() => {
    if (readStoredAuto() !== null) return undefined
    let alive = true
    get('/settings').then((answer) => {
      if (alive && answer?.ok) setAuto(answer.settings.research.autoDefault)
    })
    return () => { alive = false }
  }, [])

  const load = useCallback(async () => {
    const answer = await get('/inspirations', { q: filter.q.trim(), tag: filter.tag })
    if (answer?.ok) {
      setItems(answer.items)
      setTags(answer.tags)
    } else {
      toast(firstError(answer, '灵感没读出来，刷新一下再试'), true)
    }
    setLoaded(true)
  }, [filter, toast])

  useEffect(() => { load() }, [load])

  /** 切换「立即研究」并记住选择。 */
  const toggleAuto = () => {
    const next = !auto
    setAuto(next)
    storeAuto(next)
  }

  /** 记下一条灵感；开关打开时顺便开始研究。 */
  const submit = async () => {
    if (!text.trim() || saving) return
    setSaving(true)
    const answer = await post('/inspirations', { text, link: extra.link, tags: extra.tags, research: auto })
    setSaving(false)
    if (!answer?.ok) {
      toast(firstError(answer, '这条没记上，再试一次'), true)
      return
    }
    setText('')
    setExtra({ link: '', tags: '' })
    if (answer.errors?.length) toast(`灵感记下了，但研究没开始：${answer.errors[0]}`, true)
    else toast(auto ? '记下了，研究已经开始，去「作品」里看进度' : '记下了')
    load()
    reload?.()
  }

  /** 回车提交；输入法组字时的回车不算。 */
  const onKeyDown = (event) => {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent?.isComposing) return
    event.preventDefault()
    submit()
  }

  /** 把灵感变成作品并打开它。 */
  const toWork = async (item, research) => {
    const answer = await post(`/inspirations/${item.id}/work`, { research })
    if (!answer?.ok) {
      toast(firstError(answer, '没能建成作品，稍后再试'), true)
      return
    }
    reload?.()
    go('works', answer.item.id)
  }

  /** 找和这条相近的灵感，再点一次收起。 */
  const toggleRelated = async (item) => {
    if (related[item.id]) {
      setRelated(({ [item.id]: _, ...rest }) => rest)
      return
    }
    const answer = await get(`/inspirations/${item.id}/related`)
    if (!answer?.ok) {
      toast(firstError(answer, '没找到相似的灵感'), true)
      return
    }
    setRelated((current) => ({ ...current, [item.id]: answer.items }))
  }

  /** 删除一条灵感，删前确认。 */
  const remove = async (item) => {
    if (!window.confirm('删掉这条灵感？已经建好的作品不受影响。')) return
    const answer = await del(`/inspirations/${item.id}`)
    if (!answer?.ok) {
      toast(firstError(answer, '没删掉，刷新一下再试'), true)
      return
    }
    load()
    reload?.()
  }

  const filtered = filter.q.trim() !== '' || filter.tag !== ''

  return h('div', { className: 'ms-page' },
    h(Card, { tone: 'mint' },
      h('div', { className: 'ms-stack', style: { gap: 10 } },
        h('div', { className: 'ms-row', style: { gap: 8, flexWrap: 'nowrap' } },
          h('div', { style: { flex: 1, minWidth: 0 } },
            h(TextInput, {
              value: text,
              onChange: setText,
              onKeyDown,
              placeholder: '想到什么写一句，按回车记下',
              'aria-label': '新灵感',
            })),
          h('button', {
            type: 'button',
            className: 'ms-chip',
            'aria-pressed': auto,
            title: '打开后，记下的同时开始搜同类内容并整理写作思路',
            onClick: toggleAuto,
          }, auto ? '✓ 立即研究' : '立即研究'),
          h(Button, { variant: 'primary', onClick: submit, disabled: saving || !text.trim() }, saving ? '记录中…' : '记下'),
        ),
        h('div', { className: 'ms-row', style: { gap: 8 } },
          h(Button, { variant: 'ghost', small: true, onClick: () => setShowExtra(!showExtra) },
            showExtra ? '收起' : '加链接和标签'),
          h('span', { className: 'ms-muted' }, auto ? '记下后会建一篇作品并开始研究' : '只记下，想研究时再点「变成作品」'),
        ),
        showExtra
          ? h('div', { className: 'ms-grid two', style: { gap: 12 } },
            h(Field, { label: '相关链接', hint: '看到的好文章，研究时会读它' },
              h(TextInput, { value: extra.link, onChange: (link) => setExtra({ ...extra, link }), placeholder: 'https://' })),
            h(Field, { label: '标签', hint: '用逗号隔开' },
              h(TextInput, { value: extra.tags, onChange: (value) => setExtra({ ...extra, tags: value }), placeholder: '效率，小红书' })),
          )
          : null,
      ),
    ),
    h('div', { className: 'ms-row', style: { gap: 8, margin: '16px 0' } },
      h('div', { style: { width: 220 } },
        h(TextInput, {
          value: filter.q,
          onChange: (q) => setFilter({ ...filter, q }),
          placeholder: '搜灵感',
          'aria-label': '搜灵感',
        })),
      h('div', { className: 'ms-chips' },
        h('button', {
          type: 'button',
          className: 'ms-chip',
          'aria-pressed': filter.tag === '',
          onClick: () => setFilter({ ...filter, tag: '' }),
        }, '全部'),
        tags.map((entry) => h('button', {
          key: entry.tag,
          type: 'button',
          className: 'ms-chip',
          'aria-pressed': filter.tag === entry.tag,
          onClick: () => setFilter({ ...filter, tag: filter.tag === entry.tag ? '' : entry.tag }),
        }, `${entry.tag} ${entry.count}`)),
      ),
    ),
    !loaded
      ? h(Empty, null, '载入中…')
      : items.length === 0
        ? h(Empty, { icon: '✦' }, filtered
          ? '没有符合条件的灵感，换个关键词或点「全部」'
          : '还没有灵感。在上面输入框写一句想法，按回车就记下了')
        : h('div', { className: 'ms-stack', style: { gap: 10 } },
          items.map((item) => h(InspirationCard, {
            key: item.id,
            item,
            related: related[item.id],
            onWork: (research) => toWork(item, research),
            onOpenWork: () => go('works', item.workId),
            onRelated: () => toggleRelated(item),
            onRemove: () => remove(item),
          }))),
  )
}

/**
 * 一条灵感：内容、链接、标签和几个动作。
 * @param {{ item: object, related?: object[], onWork: (research: boolean) => void, onOpenWork: () => void, onRelated: () => void, onRemove: () => void }} props
 */
function InspirationCard({ item, related, onWork, onOpenWork, onRelated, onRemove }) {
  const actions = h('div', { className: 'ms-row', style: { gap: 6 } },
    item.workId
      ? h(Button, { small: true, onClick: onOpenWork }, '打开作品')
      : h(Button, { small: true, variant: 'primary', onClick: () => onWork(true) }, '变成作品并研究'),
    item.workId ? null : h(Button, { small: true, variant: 'ghost', onClick: () => onWork(false) }, '只建作品'),
    h(Button, { small: true, variant: 'ghost', onClick: onRelated }, related ? '收起相似' : '找相似'),
    h(Button, { small: true, variant: 'ghost', onClick: onRemove }, '删除'),
  )
  return h(Card, { actions, title: h('span', { className: 'ms-muted' }, shortDate(item.createdAt)) },
    h('div', { style: { fontSize: 15, lineHeight: 1.7, whiteSpace: 'pre-wrap' } }, item.text),
    item.link
      ? h('div', { style: { marginTop: 6 } },
        h('a', { href: item.link, target: '_blank', rel: 'noreferrer' }, item.link))
      : null,
    item.tags.length
      ? h('div', { className: 'ms-chips', style: { marginTop: 8 } }, item.tags.map((tag) => h(Pill, { key: tag }, tag)))
      : null,
    related
      ? h('div', { className: 'ms-stack', style: { gap: 4, marginTop: 10 } },
        h('div', { className: 'ms-muted' }, related.length ? '相近的灵感：' : '没有找到相近的灵感'),
        related.map((other) => h('div', { key: other.id, style: { color: 'var(--gh-ink-2)' } }, `• ${other.text}`)))
      : null,
  )
}
```

- [ ] **Step 5: 检查文案和按钮规则**

Run: `node scripts/audit-copy.mjs; node scripts/check-buttons.mjs; node scripts/audit-theme.mjs`
Expected: 三个脚本都没有报 `client/pages/inspire.js` 或 `client/ui/studio.js` 的问题。

- [ ] **Step 6: 提交**

```powershell
git add scripts/audit-wiring.mjs client/ui/studio.js client/pages/inspire.js
git commit -m "feat(media-studio): 灵感页与轻量版接线审计"
```

---

### Task 14: 作品页（列表和详情）

**Files:**
- Create: `client/pages/works.js`
- Create: `client/pages/work-detail.js`

**Interface Contract:**
- Consumes: `GET /works?stage&q` → `{ ok, items }`；`POST /works { topic }` → `{ ok, item }`；`GET /works/:id` → `{ ok, item, running }`；`PATCH /works/:id { topic?, title?, stage?, body?, plan? }` → `{ ok, item }`；`DELETE /works/:id`；`POST /works/:id/research` → `{ ok, status: 'running', already? }`；`POST /works/:id/references { url, title }`、`DELETE /works/:id/references/:refId`；`POST /works/:id/draft`、`POST /works/:id/revise { instruction }`、`POST /works/:id/undo-body` → `{ ok, item }`；`POST /works/:id/review { platform, url, metrics, notes, summary }` → `{ ok, item }`；`POST /works/:id/review/ai` → `{ ok, item, suggestions: { keep, avoid } }`；`POST /lessons { text, kind, fromWorkId }` → `{ ok, item, duplicate? }`；`POST /works/:id/desk` → `{ ok, pack, tag, item }`；`POST /works/:id/desk/collect` → `{ ok, item, status }`
- Produces:
  - `WorksPage({ reload, toast, go, focus, onFocus })`：`focus` 为 `null`、`'<id>'` 或 `'<id>:review'`，`onFocus(value)` 改变它
  - `WorkDetail({ id, initialTab, toast, reload, onBack })`

- [ ] **Step 1: 新建 `client/pages/works.js`**

```js
/**
 * 作品页：一篇作品从主题到发布都在一张卡里。
 *
 * 外壳传进来的 `focus` 决定显示列表还是详情：`null` 是列表，`'<id>'` 打开
 * 详情，`'<id>:review'` 打开详情的复盘页签（复盘页的「表现最好」会这样跳）。
 *
 * @module dsh-vyra-media-studio/client/pages/works
 */

import { createElement as h, useCallback, useEffect, useState } from 'react'

import { get, post } from '../api.js'
import { Button, Card, Empty, Pill, Segmented, TextInput } from '../ui/kit.js'
import { ResearchPill, STAGES, firstError, metricLine, shortDate, stageLabel } from '../ui/studio.js'
import { WorkDetail } from './work-detail.js'

const STAGE_FILTERS = [{ value: 'all', label: '全部' }, ...STAGES]

/**
 * 作品页。
 * @param {{ reload?: () => void, toast: (text: string, bad?: boolean) => void, go: Function, focus: string | null, onFocus: (focus: string | null) => void }} props
 */
export function WorksPage({ reload, toast, focus, onFocus }) {
  const [openId, openTab] = focus ? focus.split(':') : [null, null]
  if (openId) {
    return h(WorkDetail, {
      key: openId,
      id: openId,
      initialTab: openTab || 'refs',
      toast,
      reload,
      onBack: () => onFocus(null),
    })
  }
  return h(WorkList, { reload, toast, onOpen: (id) => onFocus(id) })
}

/**
 * 作品列表：按阶段筛选、搜索、新建；有研究中的作品时定时刷新。
 * @param {{ reload?: () => void, toast: Function, onOpen: (id: string) => void }} props
 */
function WorkList({ reload, toast, onOpen }) {
  const [items, setItems] = useState([])
  const [loaded, setLoaded] = useState(false)
  const [stage, setStage] = useState('all')
  const [q, setQ] = useState('')
  const [topic, setTopic] = useState('')

  const load = useCallback(async () => {
    const answer = await get('/works', { stage: stage === 'all' ? '' : stage, q: q.trim() })
    if (answer?.ok) setItems(answer.items)
    else toast(firstError(answer, '作品没读出来，刷新一下再试'), true)
    setLoaded(true)
  }, [stage, q, toast])

  useEffect(() => { load() }, [load])

  const researching = items.some((item) => item.research.status === 'running')
  useEffect(() => {
    if (!researching) return undefined
    const timer = setInterval(load, 3000)
    return () => clearInterval(timer)
  }, [researching, load])

  /** 只填一个主题就建一篇作品，然后打开它。 */
  const create = async () => {
    if (!topic.trim()) return
    const answer = await post('/works', { topic })
    if (!answer?.ok) {
      toast(firstError(answer, '没建成，再试一次'), true)
      return
    }
    setTopic('')
    reload?.()
    onOpen(answer.item.id)
  }

  return h('div', { className: 'ms-page' },
    h('div', { className: 'ms-row', style: { gap: 8, marginBottom: 16 } },
      h(Segmented, { value: stage, options: STAGE_FILTERS, onChange: setStage }),
      h('div', { style: { width: 200 } },
        h(TextInput, { value: q, onChange: setQ, placeholder: '搜作品', 'aria-label': '搜作品' })),
      h('span', { className: 'ms-spacer' }),
      h('div', { style: { width: 240 } },
        h(TextInput, {
          value: topic,
          onChange: setTopic,
          placeholder: '直接写个主题新建',
          'aria-label': '新作品主题',
          onKeyDown: (event) => {
            if (event.key === 'Enter' && !event.nativeEvent?.isComposing) create()
          },
        })),
      h(Button, { variant: 'primary', onClick: create, disabled: !topic.trim() }, '新建作品'),
    ),
    !loaded
      ? h(Empty, null, '载入中…')
      : items.length === 0
        ? h(Empty, { icon: '✎' }, stage === 'all' && !q.trim()
          ? '还没有作品。去「灵感」页把一条想法变成作品，或者在右上角直接写个主题新建'
          : '没有符合条件的作品，换个阶段或关键词')
        : h('div', { className: 'ms-grid two', style: { gap: 12 } },
          items.map((item) => h(WorkCard, { key: item.id, item, onOpen: () => onOpen(item.id) }))),
  )
}

/**
 * 列表里的一张作品卡。
 * @param {{ item: object, onOpen: () => void }} props
 */
function WorkCard({ item, onOpen }) {
  const metrics = metricLine(item.review?.metrics)
  return h(Card, {
    title: item.title || item.topic,
    actions: h(Button, { small: true, onClick: onOpen }, '打开'),
  },
  h('div', { className: 'ms-row', style: { gap: 6, marginBottom: 8 } },
    h(Pill, { tone: item.stage === 'published' ? 'ok' : undefined }, stageLabel(item.stage)),
    h(ResearchPill, { research: item.research }),
  ),
  item.title ? h('div', { className: 'ms-muted' }, `主题：${item.topic}`) : null,
  h('div', { className: 'ms-muted' },
    `参考 ${item.references.length} 篇，${shortDate(item.updatedAt)} 更新`),
  metrics ? h('div', { style: { marginTop: 6 } }, metrics) : null,
  )
}
```

- [ ] **Step 2: 新建 `client/pages/work-detail.js`**

```js
/**
 * 作品详情：一篇作品的全部内容。
 *
 * 顶部是主题、标题、阶段和研究按钮，下面四个页签：参考、写作思路、正文、复盘。
 * 研究在后台跑，研究中每 2 秒取一次最新状态，研究结束后通知外壳刷新导航计数。
 * 各页签自己维护编辑中的内容，只有后端数据真的变了才会覆盖，轮询不会冲掉正在写的字。
 *
 * @module dsh-vyra-media-studio/client/pages/work-detail
 */

import { createElement as h, useCallback, useEffect, useRef, useState } from 'react'

import { del, get, patch as patchApi, post } from '../api.js'
import { Button, Card, Dialog, Empty, Field, Pill, Segmented, Tabs, TextArea, TextInput } from '../ui/kit.js'
import { METRICS, ResearchPill, STAGES, copyText, firstError, splitLines, stageLabel } from '../ui/studio.js'

const TABS = [
  { id: 'refs', label: '参考' },
  { id: 'plan', label: '写作思路' },
  { id: 'body', label: '正文' },
  { id: 'review', label: '复盘' },
]

/**
 * 作品详情。
 * @param {{ id: string, initialTab?: string, toast: Function, reload?: () => void, onBack: () => void }} props
 */
export function WorkDetail({ id, initialTab, toast, reload, onBack }) {
  const [work, setWork] = useState(null)
  const [running, setRunning] = useState(false)
  const [missing, setMissing] = useState('')
  const [tab, setTab] = useState(initialTab || 'refs')
  const [busy, setBusy] = useState('')
  const wasRunning = useRef(false)

  const load = useCallback(async () => {
    const answer = await get(`/works/${id}`)
    if (answer?.ok) {
      setWork(answer.item)
      setRunning(answer.running === true || answer.item.research.status === 'running')
      setMissing('')
    } else {
      setMissing(firstError(answer, '这篇作品读不出来，返回列表再点一次'))
    }
  }, [id])

  useEffect(() => { load() }, [load])

  useEffect(() => {
    if (!running) return undefined
    const timer = setInterval(load, 2000)
    return () => clearInterval(timer)
  }, [running, load])

  useEffect(() => {
    if (wasRunning.current && !running) reload?.()
    wasRunning.current = running
  }, [running, reload])

  /**
   * 调一个会改动作品的接口：成功就换上新数据并提示，失败就说原因。
   * @returns {Promise<object | null>} 成功时的返回体，失败时 null。
   */
  const act = useCallback(async (label, request, success) => {
    setBusy(label)
    const answer = await request()
    setBusy('')
    if (!answer?.ok) {
      toast(firstError(answer, `${label}没成功，稍后再试`), true)
      return null
    }
    if (answer.item) setWork(answer.item)
    if (success) toast(success)
    reload?.()
    return answer
  }, [toast, reload])

  /** 保存作品字段。 */
  const save = useCallback((fields, success) => act('保存', () => patchApi(`/works/${id}`, fields), success), [act, id])

  /** 开始（或重新开始）研究，然后进入轮询。 */
  const startResearch = async () => {
    const answer = await act('研究', () => post(`/works/${id}/research`))
    if (!answer) return
    setRunning(true)
    load()
  }

  /** 删除作品，删前确认。 */
  const removeWork = async () => {
    if (!window.confirm('删掉这篇作品？参考、思路、正文和复盘会一起删除。')) return
    const answer = await act('删除', () => del(`/works/${id}`))
    if (answer) onBack()
  }

  if (missing) {
    return h('div', { className: 'ms-page' },
      h(Empty, null, missing),
      h('div', { className: 'ms-row', style: { justifyContent: 'center' } }, h(Button, { onClick: onBack }, '返回作品列表')))
  }
  if (!work) return h('div', { className: 'ms-page' }, h(Empty, null, '载入中…'))

  const researchLabel = work.research.status === 'idle' ? '开始研究' : '重新研究'
  const shared = { work, act, busy, toast }

  return h('div', { className: 'ms-page' },
    h('div', { className: 'ms-row', style: { gap: 8, marginBottom: 12 } },
      h(Button, { variant: 'ghost', small: true, onClick: onBack }, '← 作品列表'),
      h('span', { className: 'ms-spacer' }),
      h(ResearchPill, { research: work.research }),
      h(Button, { variant: 'primary', small: true, onClick: startResearch, disabled: running || busy !== '' },
        running ? '研究中…' : researchLabel),
      h(Button, { variant: 'danger', small: true, onClick: removeWork, disabled: busy !== '' }, '删除'),
    ),
    h(Card, null,
      h(HeaderFields, { work, onSave: save }),
      h('div', { className: 'ms-row', style: { gap: 8, marginTop: 12 } },
        h('span', { className: 'ms-muted' }, '阶段'),
        h(Segmented, {
          value: work.stage,
          options: STAGES,
          onChange: (stage) => save({ stage }, `已改成「${stageLabel(stage)}」`),
        }),
      ),
    ),
    h('div', { style: { margin: '16px 0 12px' } }, h(Tabs, { value: tab, options: TABS, onChange: setTab })),
    tab === 'refs' ? h(RefsTab, { ...shared, running }) : null,
    tab === 'plan' ? h(PlanTab, shared) : null,
    tab === 'body' ? h(BodyTab, shared) : null,
    tab === 'review' ? h(ReviewTab, shared) : null,
  )
}

/**
 * 主题和标题：离开输入框时保存，内容没变不发请求；保存失败恢复原值。
 * @param {{ work: object, onSave: (fields: object) => Promise<object | null> }} props
 */
function HeaderFields({ work, onSave }) {
  const [topic, setTopic] = useState(work.topic)
  const [title, setTitle] = useState(work.title)

  useEffect(() => {
    setTopic(work.topic)
    setTitle(work.title)
  }, [work.topic, work.title])

  /** 提交一个字段；失败时把输入框恢复成后端的值。 */
  const commit = async (key, value, reset) => {
    if (value.trim() === work[key]) return
    const answer = await onSave({ [key]: value })
    if (!answer) reset(work[key])
  }

  return h('div', { className: 'ms-grid two', style: { gap: 12 } },
    h(Field, { label: '主题', hint: '研究按这句话去搜' },
      h(TextInput, { value: topic, onChange: setTopic, onBlur: () => commit('topic', topic, setTopic) })),
    h(Field, { label: '标题', hint: '可以先空着，写完再定' },
      h(TextInput, { value: title, onChange: setTitle, placeholder: '还没定', onBlur: () => commit('title', title, setTitle) })),
  )
}

/** 参考来源的显示名和色调。 */
const ORIGINS = {
  manual: ['我加的', 'info'],
  search: ['搜到的', 'ok'],
  history: ['我的旧作', 'warn'],
}

/**
 * 参考页签：研究进度、总结、参考列表，以及手动加链接。
 * @param {{ work: object, act: Function, busy: string, running: boolean }} props
 */
function RefsTab({ work, act, busy, running }) {
  const [url, setUrl] = useState('')
  const [title, setTitle] = useState('')
  const { research } = work

  /** 手动加一条参考链接。 */
  const add = async () => {
    const answer = await act('加参考', () => post(`/works/${work.id}/references`, { url, title }), '参考加上了，重新研究时会读它')
    if (!answer) return
    setUrl('')
    setTitle('')
  }

  /** 移除一条参考。 */
  const remove = (reference) => act('移除参考', () => del(`/works/${work.id}/references/${reference.id}`))

  return h('div', { className: 'ms-stack', style: { gap: 12 } },
    research.status !== 'idle'
      ? h(Card, { title: '这次研究', tone: research.status === 'failed' ? 'sand' : 'sky' },
        h('div', { className: 'ms-stack', style: { gap: 6 } },
          running ? h('div', null, `正在${research.step || '准备'}，可以先去做别的，研究完这里会更新`) : null,
          research.error ? h('div', { className: 'ms-error' }, research.error) : null,
          research.terms.length
            ? h('div', { className: 'ms-chips' },
              h('span', { className: 'ms-muted' }, '搜了：'),
              research.terms.map((term) => h(Pill, { key: term }, term)))
            : null,
          research.summary ? h('div', { style: { lineHeight: 1.75, whiteSpace: 'pre-wrap' } }, research.summary) : null,
          research.notices.map((notice) => h('div', { key: notice, className: 'ms-muted' }, `提示：${notice}`)),
        ))
      : null,
    h(Card, { title: '加一篇参考' },
      h('div', { className: 'ms-row', style: { gap: 8, flexWrap: 'nowrap' } },
        h('div', { style: { flex: 2, minWidth: 0 } },
          h(TextInput, { value: url, onChange: setUrl, placeholder: '文章链接', 'aria-label': '参考链接' })),
        h('div', { style: { flex: 1, minWidth: 0 } },
          h(TextInput, { value: title, onChange: setTitle, placeholder: '标题（可不填）', 'aria-label': '参考标题' })),
        h(Button, { onClick: add, disabled: busy !== '' || (!url.trim() && !title.trim()) }, '加进来'),
      ),
    ),
    work.references.length === 0
      ? h(Empty, { icon: '⌕' }, running
        ? '正在找参考，找到会显示在这里'
        : '还没有参考。点右上角「开始研究」去搜，或者把看到的好文章链接贴进来')
      : work.references.map((reference) => h(ReferenceCard, {
        key: reference.id,
        reference,
        onRemove: () => remove(reference),
      })),
  )
}

/**
 * 一条参考：标题、来源、可借鉴的点、亮点和摘录。
 * @param {{ reference: object, onRemove: () => void }} props
 */
function ReferenceCard({ reference, onRemove }) {
  const [label, tone] = ORIGINS[reference.origin] ?? ORIGINS.search
  const heading = reference.url
    ? h('a', { href: reference.url, target: '_blank', rel: 'noreferrer' }, reference.title)
    : reference.title
  return h(Card, {
    title: heading,
    actions: h(Button, { small: true, variant: 'ghost', onClick: onRemove }, '移除'),
  },
  h('div', { className: 'ms-row', style: { gap: 6, marginBottom: 6 } },
    h(Pill, { tone }, label),
    reference.source ? h('span', { className: 'ms-muted' }, reference.source) : null,
  ),
  reference.takeaway ? h('div', null, `可以借鉴：${reference.takeaway}`) : null,
  reference.highlight ? h('div', null, `亮点：${reference.highlight}`) : null,
  reference.excerpt
    ? h('div', { className: 'ms-muted', style: { marginTop: 6 } },
      reference.excerpt.length > 160 ? `${reference.excerpt.slice(0, 160)}…` : reference.excerpt)
    : null,
  )
}

/** 写作思路的四个字段。 */
const PLAN_FIELDS = [
  { key: 'angles', label: '切入角度', hint: '一行一个' },
  { key: 'outline', label: '大纲', hint: '一行一节' },
  { key: 'titles', label: '备选标题', hint: '一行一个，点下面的标题可以直接用' },
  { key: 'hooks', label: '开头钩子', hint: '一行一个' },
]

/**
 * 思路对象转成表单用的多行文本。
 * @param {Record<string, string[]>} plan
 */
function linesOf(plan) {
  return Object.fromEntries(PLAN_FIELDS.map(({ key }) => [key, plan[key].join('\n')]))
}

/**
 * 写作思路页签：四个可编辑的列表，备选标题可以一键用作标题。
 * @param {{ work: object, act: Function, busy: string }} props
 */
function PlanTab({ work, act, busy }) {
  const planKey = JSON.stringify(work.plan)
  const [form, setForm] = useState(() => linesOf(work.plan))

  useEffect(() => { setForm(linesOf(JSON.parse(planKey))) }, [planKey])

  const dirty = PLAN_FIELDS.some(({ key }) => form[key] !== work.plan[key].join('\n'))
  const empty = PLAN_FIELDS.every(({ key }) => work.plan[key].length === 0)

  /** 保存四个列表。 */
  const save = () => act('保存思路', () => patchApi(`/works/${work.id}`, {
    plan: Object.fromEntries(PLAN_FIELDS.map(({ key }) => [key, splitLines(form[key])])),
  }), '思路存好了')

  /** 把一个备选标题设为作品标题。 */
  const pickTitle = (title) => act('用这个标题', () => patchApi(`/works/${work.id}`, { title }), `标题改成「${title}」`)

  /** 把大纲按小标题插到正文末尾；正文为空时就是正文的骨架。 */
  const insertOutline = () => {
    const skeleton = work.plan.outline.map((line) => `## ${line}\n`).join('\n')
    const body = work.body.trim() ? `${work.body.trimEnd()}\n\n${skeleton}` : skeleton
    return act('插入大纲', () => patchApi(`/works/${work.id}`, { body }), '大纲插进正文了，去「正文」页接着写')
  }

  return h('div', { className: 'ms-stack', style: { gap: 12 } },
    empty ? h(Empty, { icon: '◎' }, '还没有写作思路。先在「参考」页开始研究，或者直接在下面自己写') : null,
    work.research.summary
      ? h(Card, { title: '研究总结', tone: 'sky' },
        h('div', { style: { lineHeight: 1.75, whiteSpace: 'pre-wrap' } }, work.research.summary))
      : null,
    work.plan.titles.length
      ? h(Card, { title: '备选标题' },
        h('div', { className: 'ms-chips' }, work.plan.titles.map((title) => h('button', {
          key: title,
          type: 'button',
          className: 'ms-chip',
          'aria-pressed': work.title === title,
          onClick: () => pickTitle(title),
        }, title))))
      : null,
    h(Card, { title: '编辑思路' },
      h('div', { className: 'ms-grid two', style: { gap: 12 } },
        PLAN_FIELDS.map(({ key, label, hint }) => h(Field, { key, label, hint },
          h(TextArea, { value: form[key], onChange: (value) => setForm({ ...form, [key]: value }), rows: 6 })))),
      h('div', { className: 'ms-row', style: { gap: 8, marginTop: 12 } },
        h(Button, { variant: 'primary', onClick: save, disabled: !dirty || busy !== '' }, '保存思路'),
        h(Button, { onClick: insertOutline, disabled: dirty || busy !== '' || work.plan.outline.length === 0 }, '把大纲插入正文'),
        dirty ? h('span', { className: 'ms-muted' }, '有改动还没保存') : null,
      ),
    ),
  )
}

/**
 * 正文页签：自己写，或让 AI 写初稿、按一句话修改；AI 改动可以撤回一次。
 * 也可以把写作包交给自媒体工作台，写完再取回。
 * @param {{ work: object, act: Function, busy: string, toast: Function }} props
 */
function BodyTab({ work, act, busy, toast }) {
  const [body, setBody] = useState(work.body)
  const [instruction, setInstruction] = useState('')
  const [pack, setPack] = useState(null)

  useEffect(() => { setBody(work.body) }, [work.body])

  const dirty = body !== work.body
  const idle = busy === ''

  /** 让 AI 按写作思路写一版。 */
  const draft = () => act('写初稿', () => post(`/works/${work.id}/draft`), '初稿写好了，不满意可以点「回到上一版」')

  /** 按一句话修改正文。 */
  const revise = async () => {
    const answer = await act('修改', () => post(`/works/${work.id}/revise`, { instruction }), '改好了')
    if (answer) setInstruction('')
  }

  /** 撤回最近一次 AI 改动。 */
  const undo = () => act('回到上一版', () => post(`/works/${work.id}/undo-body`), '回到上一版了')

  /** 复制正文。 */
  const copyBody = async () => toast(await copyText(work.body) ? '正文复制好了' : '复制没成功，手动全选复制吧', !work.body)

  /** 生成写作包并打开说明框。 */
  const toDesk = async () => {
    const answer = await act('生成写作包', () => post(`/works/${work.id}/desk`))
    if (answer) setPack({ text: answer.pack, tag: answer.tag })
  }

  /** 从工作台取回写好的内容。 */
  const collect = () => act('从工作台取回', () => post(`/works/${work.id}/desk/collect`), '取回来了，原来的正文可以用「回到上一版」找回')

  return h('div', { className: 'ms-stack', style: { gap: 12 } },
    h(Card, {
      title: '正文',
      actions: h('div', { className: 'ms-row', style: { gap: 6 } },
        work.bodyBackup ? h(Button, { small: true, variant: 'ghost', onClick: undo, disabled: !idle }, '回到上一版') : null,
        h(Button, { small: true, variant: 'ghost', onClick: copyBody, disabled: !work.body }, '复制正文'),
        h(Button, { small: true, variant: 'primary', onClick: draft, disabled: !idle },
          busy === '写初稿' ? 'AI 写作中…' : work.body ? 'AI 重写一版' : 'AI 写初稿'),
      ),
    },
    h(TextArea, { value: body, onChange: setBody, rows: 18, placeholder: '在这里写正文，或者点右上角让 AI 按写作思路写初稿' }),
    h('div', { className: 'ms-row', style: { marginTop: 10 } },
      h(Button, {
        onClick: () => act('保存正文', () => patchApi(`/works/${work.id}`, { body }), '正文存好了'),
        disabled: !dirty || !idle,
      }, '保存正文'),
      dirty ? h('span', { className: 'ms-muted' }, '有改动还没保存，AI 改写前先保存') : null,
    ),
    ),
    h(Card, { title: '让 AI 按一句话改' },
      h('div', { className: 'ms-row', style: { gap: 8, flexWrap: 'nowrap' } },
        h('div', { style: { flex: 1, minWidth: 0 } },
          h(TextInput, { value: instruction, onChange: setInstruction, placeholder: '比如：开头再短一点，多举一个例子' })),
        h(Button, { onClick: revise, disabled: !idle || !instruction.trim() || !work.body || dirty },
          busy === '修改' ? '修改中…' : '按这句改'),
      ),
    ),
    h(Card, { title: '交给自媒体工作台', tone: 'lilac' },
      h('div', { className: 'ms-muted', style: { marginBottom: 10 } },
        work.deskTag
          ? `已经交过去了。工作台里写完后点「取回」，按标签 ${work.deskTag} 找回标题和正文`
          : '想在自媒体工作台排版、配图，就生成一份写作包贴过去'),
      h('div', { className: 'ms-row', style: { gap: 8 } },
        h(Button, { onClick: toDesk, disabled: !idle }, work.deskTag ? '再看一次写作包' : '生成写作包'),
        work.deskTag ? h(Button, { onClick: collect, disabled: !idle }, '从工作台取回') : null,
      ),
    ),
    pack ? h(PackDialog, { pack, toast, onClose: () => setPack(null) }) : null,
  )
}

/**
 * 写作包说明框：整段复制，贴进工作台新建的灵感卡。
 * @param {{ pack: { text: string, tag: string }, toast: Function, onClose: () => void }} props
 */
function PackDialog({ pack, toast, onClose }) {
  /** 复制写作包。 */
  const copy = async () => toast(await copyText(pack.text) ? '写作包复制好了，去工作台粘贴' : '复制没成功，手动全选复制吧')
  return h(Dialog, {
    title: '写作包',
    subtitle: `在自媒体工作台新建灵感卡，把下面整段贴进去，并保留最后一行的标签 ${pack.tag}，写完回来点「从工作台取回」`,
    onClose,
    wide: true,
    footer: h('div', { className: 'ms-row', style: { gap: 8 } },
      h(Button, { onClick: onClose }, '关闭'),
      h(Button, { variant: 'primary', onClick: copy }, '复制写作包')),
  },
  h('pre', { style: { whiteSpace: 'pre-wrap', lineHeight: 1.7, margin: 0 } }, pack.text),
  )
}

/** 复盘页签表单的空值。 */
function reviewForm(review) {
  return {
    platform: review?.platform ?? '',
    url: review?.url ?? '',
    notes: review?.notes ?? '',
    summary: review?.summary ?? '',
    metrics: Object.fromEntries(METRICS.map(({ key }) => [key, review?.metrics?.[key] === undefined ? '' : String(review.metrics[key])])),
  }
}

/** 经验类型的显示名。 */
const LESSON_KINDS = { keep: '值得保持', avoid: '下次避开' }

/**
 * 复盘页签：填发布数据和一句总结，可以让 AI 提炼经验，再挑几条记进经验库。
 * @param {{ work: object, act: Function, busy: string, toast: Function }} props
 */
function ReviewTab({ work, act, busy, toast }) {
  const reviewKey = JSON.stringify(work.review)
  const [form, setForm] = useState(() => reviewForm(work.review))
  const [suggestions, setSuggestions] = useState(null)
  const [adopted, setAdopted] = useState([])

  useEffect(() => { setForm(reviewForm(JSON.parse(reviewKey))) }, [reviewKey])

  const idle = busy === ''

  /** 保存复盘，作品会标成已发布。 */
  const save = () => act('保存复盘', () => post(`/works/${work.id}/review`, {
    platform: form.platform,
    url: form.url,
    notes: form.notes,
    summary: form.summary,
    metrics: form.metrics,
  }), '复盘存好了，作品标成已发布')

  /** 让 AI 根据数据和正文写总结并提炼经验。 */
  const aiReview = async () => {
    const answer = await act('AI 复盘', () => post(`/works/${work.id}/review/ai`), 'AI 复盘写好了，挑几条记进经验库')
    if (answer) setSuggestions(answer.suggestions)
  }

  /** 把一条建议记进经验库。 */
  const adopt = async (text, kind) => {
    const answer = await post('/lessons', { text, kind, fromWorkId: work.id })
    if (!answer?.ok) {
      toast(firstError(answer, '没记上，稍后再试'), true)
      return
    }
    setAdopted((current) => [...current, text])
    toast(answer.duplicate ? '经验库里已经有这条了' : '记进经验库了，下次研究和写作会参考')
  }

  const setMetric = (key, value) => setForm({ ...form, metrics: { ...form.metrics, [key]: value } })

  return h('div', { className: 'ms-stack', style: { gap: 12 } },
    h(Card, { title: '发布数据（都可以不填）' },
      h('div', { className: 'ms-grid two', style: { gap: 12 } },
        h(Field, { label: '发在哪个平台' }, h(TextInput, { value: form.platform, onChange: (platform) => setForm({ ...form, platform }) })),
        h(Field, { label: '作品链接' }, h(TextInput, { value: form.url, onChange: (url) => setForm({ ...form, url }), placeholder: 'https://' })),
      ),
      h('div', { className: 'ms-grid three', style: { gap: 12, marginTop: 12 } },
        METRICS.map(({ key, label }) => h(Field, { key, label },
          h(TextInput, { value: form.metrics[key], onChange: (value) => setMetric(key, value), inputMode: 'numeric' })))),
      h('div', { className: 'ms-grid two', style: { gap: 12, marginTop: 12 } },
        h(Field, { label: '一句话总结', hint: '这篇哪里好、哪里不好' },
          h(TextArea, { value: form.summary, onChange: (summary) => setForm({ ...form, summary }), rows: 3 })),
        h(Field, { label: '备注' },
          h(TextArea, { value: form.notes, onChange: (notes) => setForm({ ...form, notes }), rows: 3 })),
      ),
      h('div', { className: 'ms-row', style: { gap: 8, marginTop: 12 } },
        h(Button, { variant: 'primary', onClick: save, disabled: !idle }, '保存复盘'),
        h(Button, { onClick: aiReview, disabled: !idle || !work.review },
          busy === 'AI 复盘' ? 'AI 复盘中…' : '让 AI 帮我复盘'),
        work.review ? null : h('span', { className: 'ms-muted' }, '先保存一次复盘，AI 才有数据可看'),
      ),
    ),
    suggestions
      ? h(Card, { title: 'AI 提炼的经验', tone: 'sand' },
        ['keep', 'avoid'].map((kind) => h('div', { key: kind, className: 'ms-stack', style: { gap: 6, marginBottom: 10 } },
          h('div', { style: { fontWeight: 600 } }, LESSON_KINDS[kind]),
          suggestions[kind].length === 0
            ? h('div', { className: 'ms-muted' }, '这次没有')
            : suggestions[kind].map((text) => h('div', { key: text, className: 'ms-row', style: { gap: 8 } },
              h('span', { style: { flex: 1, minWidth: 0 } }, text),
              h(Button, { small: true, onClick: () => adopt(text, kind), disabled: adopted.includes(text) },
                adopted.includes(text) ? '已记下' : '记进经验库')))))
      : null,
  )
}
```

- [ ] **Step 3: 检查文案和按钮规则**

Run: `node scripts/audit-copy.mjs; node scripts/check-buttons.mjs; node scripts/audit-theme.mjs`
Expected: 没有报 `client/pages/works.js` 或 `client/pages/work-detail.js` 的问题。

- [ ] **Step 4: 提交**

```powershell
git add client/pages/works.js client/pages/work-detail.js
git commit -m "feat(media-studio): 作品列表与详情四页签"
```

---

### Task 15: 复盘页和设置页

**Files:**
- Create: `client/pages/retro.js`
- Create: `client/pages/settings.js`

**Interface Contract:**
- Consumes: `GET /overview` → `{ ok, counts: { inspirations, fresh, works, researching, drafting, published, lessons }, totals, averages, best: Brief[], published: Brief[] }`，`Brief = { id, title, topic, publishedAt, platform, metrics, summary }`；`GET /lessons` → `{ ok, items }`；`POST /lessons { text, kind }`；`DELETE /lessons/:id`；`GET /settings` → `{ ok, settings }`；`PATCH /settings { profile, research }` → `{ ok, settings }`；`GET /settings/status` → `{ ok, reach: { installed, channels, hint? }, desk: { installed, items?, reason? } }`
- Produces: `RetroPage({ toast, go })`；`SettingsPage({ toast })`

- [ ] **Step 1: 新建 `client/pages/retro.js`**

```js
/**
 * 复盘页：发出去的作品表现如何，学到了什么。
 *
 * 上面是统计，中间是表现最好的几篇（点开直接到它的复盘页签），下面是经验库：
 * 这里记下的经验会在下次研究和写作时交给 AI 参考。
 *
 * @module dsh-vyra-media-studio/client/pages/retro
 */

import { createElement as h, useCallback, useEffect, useState } from 'react'

import { del, get, post } from '../api.js'
import { Button, Card, Empty, Pill, Segmented, Stat, TextInput } from '../ui/kit.js'
import { firstError, metricLine, shortDate } from '../ui/studio.js'

const KIND_OPTIONS = [
  { value: 'keep', label: '值得保持' },
  { value: 'avoid', label: '下次避开' },
]

/**
 * 复盘页。
 * @param {{ toast: Function, go: (page: string, focus?: string) => void }} props
 */
export function RetroPage({ toast, go }) {
  const [data, setData] = useState(null)
  const [lessons, setLessons] = useState([])
  const [kind, setKind] = useState('keep')
  const [text, setText] = useState('')

  const load = useCallback(async () => {
    const [overview, lessonList] = await Promise.all([get('/overview'), get('/lessons')])
    if (overview?.ok) setData(overview)
    else toast(firstError(overview, '复盘数据没读出来，刷新一下再试'), true)
    if (lessonList?.ok) setLessons(lessonList.items)
  }, [toast])

  useEffect(() => { load() }, [load])

  /** 手动记一条经验。 */
  const addLesson = async () => {
    const answer = await post('/lessons', { text, kind })
    if (!answer?.ok) {
      toast(firstError(answer, '没记上，再试一次'), true)
      return
    }
    setText('')
    toast(answer.duplicate ? '经验库里已经有这条了' : '记下了')
    load()
  }

  /** 删除一条经验。 */
  const removeLesson = async (lesson) => {
    const answer = await del(`/lessons/${lesson.id}`)
    if (!answer?.ok) {
      toast(firstError(answer, '没删掉，刷新一下再试'), true)
      return
    }
    load()
  }

  if (!data) return h('div', { className: 'ms-page' }, h(Empty, null, '载入中…'))
  const { counts, averages } = data
  const openReview = (brief) => go('works', `${brief.id}:review`)

  return h('div', { className: 'ms-page' },
    h('div', { className: 'ms-grid four', style: { gap: 12, marginBottom: 16 } },
      h(Stat, { label: '记下的灵感', value: counts.inspirations, foot: `${counts.fresh} 条还没变成作品` }),
      h(Stat, { label: '作品', value: counts.works, foot: `写作中 ${counts.drafting} 篇` }),
      h(Stat, { label: '已发布', value: counts.published, foot: `经验 ${counts.lessons} 条` }),
      h(Stat, {
        label: '平均阅读/播放',
        value: averages.views ?? '没数据',
        foot: averages.likes === undefined ? '复盘里填了数据才有' : `平均点赞 ${averages.likes}`,
      }),
    ),
    h('div', { className: 'ms-grid two', style: { gap: 12, alignItems: 'start' } },
      h(Card, { title: '表现最好的作品', tone: 'mint' },
        data.best.length === 0
          ? h('div', { className: 'ms-muted' }, '还没有带数据的作品。在作品的「复盘」页填上阅读量，这里就会排出来')
          : h('div', { className: 'ms-stack', style: { gap: 8 } }, data.best.map((brief, index) => h(BriefRow, {
            key: brief.id,
            brief,
            rank: index + 1,
            onOpen: () => openReview(brief),
          })))),
      h(Card, { title: '经验库', tone: 'sand' },
        h('div', { className: 'ms-stack', style: { gap: 8 } },
          h(Segmented, { value: kind, options: KIND_OPTIONS, onChange: setKind }),
          h('div', { className: 'ms-row', style: { gap: 8, flexWrap: 'nowrap' } },
            h('div', { style: { flex: 1, minWidth: 0 } },
              h(TextInput, { value: text, onChange: setText, placeholder: '比如：标题带数字点击更高' })),
            h(Button, { onClick: addLesson, disabled: !text.trim() }, '记下'),
          ),
          lessons.length === 0
            ? h('div', { className: 'ms-muted' }, '还没有经验。复盘时让 AI 提炼，或者在上面手动记一条')
            : lessons.map((lesson) => h('div', { key: lesson.id, className: 'ms-row', style: { gap: 8, flexWrap: 'nowrap' } },
              h(Pill, { tone: lesson.kind === 'keep' ? 'ok' : 'warn' }, lesson.kind === 'keep' ? '保持' : '避开'),
              h('span', { style: { flex: 1, minWidth: 0 } }, lesson.text),
              h(Button, { small: true, variant: 'ghost', onClick: () => removeLesson(lesson) }, '删除'))),
        )),
    ),
    h(Card, { title: `已发布（${data.published.length}）`, style: { marginTop: 12 } },
      data.published.length === 0
        ? h(Empty, { icon: '◔' }, '还没有发布过的作品。作品发出去后，在它的「复盘」页填上数据，这里就会出现')
        : h('div', { className: 'ms-stack', style: { gap: 8 } }, data.published.map((brief) => h(BriefRow, {
          key: brief.id,
          brief,
          onOpen: () => openReview(brief),
        })))),
  )
}

/**
 * 一行作品摘要：标题、平台、日期、数据和总结。
 * @param {{ brief: object, rank?: number, onOpen: () => void }} props
 */
function BriefRow({ brief, rank, onOpen }) {
  const metrics = metricLine(brief.metrics)
  return h('div', { className: 'ms-row', style: { gap: 10, flexWrap: 'nowrap', alignItems: 'flex-start' } },
    rank ? h('span', { style: { fontWeight: 700, color: 'var(--gh-ink-3)', width: 18 } }, String(rank)) : null,
    h('div', { style: { flex: 1, minWidth: 0 } },
      h('div', { style: { fontWeight: 600 } }, brief.title || brief.topic),
      h('div', { className: 'ms-muted' },
        [brief.platform, shortDate(brief.publishedAt), metrics].filter(Boolean).join('，') || '没填数据'),
      brief.summary ? h('div', { style: { color: 'var(--gh-ink-2)' } }, brief.summary) : null,
    ),
    h(Button, { small: true, variant: 'ghost', onClick: onOpen }, '看复盘'),
  )
}
```

- [ ] **Step 2: 新建 `client/pages/settings.js`**

```js
/**
 * 设置页：关于你、研究怎么跑、运行状态。
 *
 * 所有字段都可以不填。填了的会交给 AI，研究和写作时按你的受众、风格和红线来。
 *
 * @module dsh-vyra-media-studio/client/pages/settings
 */

import { createElement as h, useEffect, useState } from 'react'

import { get, patch as patchApi } from '../api.js'
import { Button, Card, Dot, Empty, Field, Segmented, TextArea, TextInput } from '../ui/kit.js'
import { firstError, splitLines } from '../ui/studio.js'

/** 可选的搜索源，值和后端 `SEARCHABLE` 一致。 */
const SOURCES = [
  { value: 'web', label: '全网' },
  { value: 'xiaohongshu', label: '小红书' },
  { value: 'bilibili', label: 'B 站' },
  { value: 'youtube', label: 'YouTube' },
  { value: 'twitter', label: 'X' },
  { value: 'reddit', label: 'Reddit' },
  { value: 'v2ex', label: 'V2EX' },
  { value: 'github', label: 'GitHub' },
]

const TERM_OPTIONS = [
  { value: '1', label: '1 个' },
  { value: '2', label: '2 个' },
  { value: '3', label: '3 个' },
]

const AUTO_OPTIONS = [
  { value: 'off', label: '先记下' },
  { value: 'on', label: '马上研究' },
]

/**
 * 设置对象转成表单值。
 * @param {object} settings
 */
function formOf(settings) {
  return {
    who: settings.profile.who,
    audience: settings.profile.audience,
    style: settings.profile.style,
    platforms: settings.profile.platforms.join('，'),
    redLines: settings.profile.redLines.join('\n'),
    autoDefault: settings.research.autoDefault,
    maxTerms: String(settings.research.maxTerms),
    sources: settings.research.sources,
  }
}

/**
 * 设置页。
 * @param {{ toast: Function }} props
 */
export function SettingsPage({ toast }) {
  const [form, setForm] = useState(null)
  const [status, setStatus] = useState(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    let alive = true
    get('/settings').then((answer) => {
      if (!alive) return
      if (answer?.ok) setForm(formOf(answer.settings))
      else toast(firstError(answer, '设置没读出来，刷新一下再试'), true)
    })
    get('/settings/status').then((answer) => {
      if (alive && answer?.ok) setStatus(answer)
    })
    return () => { alive = false }
  }, [toast])

  if (!form) return h('div', { className: 'ms-page' }, h(Empty, null, '载入中…'))

  /** 生成某个字段的 onChange。 */
  const set = (key) => (value) => setForm({ ...form, [key]: value })

  /** 勾选或取消一个搜索源。 */
  const toggleSource = (value) => setForm({
    ...form,
    sources: form.sources.includes(value) ? form.sources.filter((source) => source !== value) : [...form.sources, value],
  })

  /** 保存全部设置。 */
  const save = async () => {
    setSaving(true)
    const answer = await patchApi('/settings', {
      profile: {
        who: form.who,
        audience: form.audience,
        style: form.style,
        platforms: form.platforms,
        redLines: splitLines(form.redLines),
      },
      research: { autoDefault: form.autoDefault, maxTerms: Number(form.maxTerms), sources: form.sources },
    })
    setSaving(false)
    if (!answer?.ok) {
      toast(firstError(answer, '设置没存上，再试一次'), true)
      return
    }
    setForm(formOf(answer.settings))
    toast('设置存好了，下次研究和写作就会用上')
  }

  return h('div', { className: 'ms-page' },
    h(Card, { title: '关于你（都可以不填）', tone: 'lilac' },
      h('div', { className: 'ms-grid two', style: { gap: 12 } },
        h(Field, { label: '我是谁', hint: '比如：做了 5 年产品的独立开发者' }, h(TextInput, { value: form.who, onChange: set('who') })),
        h(Field, { label: '写给谁', hint: '比如：刚开始做副业的上班族' }, h(TextInput, { value: form.audience, onChange: set('audience') })),
        h(Field, { label: '风格偏好', hint: '比如：口语化，多举例，不说教' }, h(TextInput, { value: form.style, onChange: set('style') })),
        h(Field, { label: '常发平台', hint: '用逗号隔开' }, h(TextInput, { value: form.platforms, onChange: set('platforms') })),
        h(Field, { label: '红线', hint: '一行一条，AI 写作时会避开' }, h(TextArea, { value: form.redLines, onChange: set('redLines'), rows: 3 })),
      ),
    ),
    h(Card, { title: '研究怎么跑', style: { marginTop: 12 } },
      h('div', { className: 'ms-stack', style: { gap: 14 } },
        h(Field, { label: '记灵感时默认', hint: '灵感页的「立即研究」开关会记住你上次的选择，这里只管第一次' },
          h(Segmented, {
            value: form.autoDefault ? 'on' : 'off',
            options: AUTO_OPTIONS,
            onChange: (value) => setForm({ ...form, autoDefault: value === 'on' }),
          })),
        h(Field, { label: '每次拆几个搜索词', hint: '越多越全，也越慢' },
          h(Segmented, { value: form.maxTerms, options: TERM_OPTIONS, onChange: set('maxTerms') })),
        h(Field, { label: '去哪里搜', hint: '平台搜索按平台自己的标签匹配，拿不准就只选全网' },
          h('div', { className: 'ms-chips' }, SOURCES.map((source) => h('button', {
            key: source.value,
            type: 'button',
            className: 'ms-chip',
            'aria-pressed': form.sources.includes(source.value),
            onClick: () => toggleSource(source.value),
          }, source.label)))),
      ),
    ),
    h('div', { className: 'ms-row', style: { margin: '12px 0' } },
      h(Button, { variant: 'primary', onClick: save, disabled: saving }, saving ? '保存中…' : '保存设置')),
    h(Card, { title: '运行状态' },
      status
        ? h('div', { className: 'ms-stack', style: { gap: 10 } },
          h(StatusLine, {
            ok: status.reach.installed,
            label: '联网搜索（Agent Reach）',
            detail: status.reach.installed
              ? `可以用${status.reach.channels?.length ? `，能搜：${status.reach.channels.join('、')}` : ''}`
              : status.reach.hint || '没检测到 Agent Reach，研究时会跳过联网搜索，只用你的旧作品和手动链接',
          }),
          h(StatusLine, {
            ok: status.desk.installed,
            label: '自媒体工作台',
            detail: status.desk.installed ? `可以用，工作台里有 ${status.desk.items} 条内容` : status.desk.reason,
          }),
          h(StatusLine, {
            ok: true,
            label: 'AI 模型',
            detail: '研究和写作用的是 DSH 当前的默认模型，要换就去 DSH 的模型设置里切',
          }),
        )
        : h('div', { className: 'ms-muted' }, '正在检查…')),
  )
}

/**
 * 运行状态的一行：圆点、名称和说明。
 * @param {{ ok: boolean, label: string, detail: string }} props
 */
function StatusLine({ ok, label, detail }) {
  return h('div', { className: 'ms-row', style: { gap: 8, flexWrap: 'nowrap', alignItems: 'flex-start' } },
    h(Dot, { tone: ok ? 'ok' : 'warn' }),
    h('div', { style: { minWidth: 0 } },
      h('div', { style: { fontWeight: 600 } }, label),
      h('div', { className: 'ms-muted' }, detail)),
  )
}
```

- [ ] **Step 3: 检查文案和按钮规则**

Run: `node scripts/audit-copy.mjs; node scripts/check-buttons.mjs; node scripts/audit-theme.mjs`
Expected: 没有报 `client/pages/retro.js` 或 `client/pages/settings.js` 的问题。

- [ ] **Step 4: 提交**

```powershell
git add client/pages/retro.js client/pages/settings.js
git commit -m "feat(media-studio): 复盘页与设置页"
```

---

### Task 16: 外壳、使用指引和整体验证

**Files:**
- Rewrite: `client/app.js`
- Rewrite: `client/ui/guide.js`

**Interface Contract:**
- Consumes: `GET /overview`（导航计数）；Task 13–15 的四个页面组件
- Produces: `MediaStudioApp({ SessionProvider, renderFactorySlot, sessions })`（签名不变，`client/index.js` 不用改）；`GuideDialog({ onClose, go })`

- [ ] **Step 1: 重写 `client/app.js`**

整个文件替换为：

```js
/**
 * 内容决策的外壳：导航、标题、使用指引和页面区域。
 *
 * 一共四页，没有前置门槛：打开就是灵感页，什么都没设置也能直接记。导航上的
 * 数字来自 `/overview`，页面改了数据就调 `reload`，不需要轮询。
 *
 * @module dsh-vyra-media-studio/client/app
 */

import { createElement as h, useCallback, useEffect, useState } from 'react'

import { get } from './api.js'
import { CloudLayer, Button, Dot, Empty, Styles, useToast } from './ui/kit.js'
import { GuideDialog } from './ui/guide.js'
import { AssistantPanel } from './panel/panel.js'
import { InspirePage } from './pages/inspire.js'
import { WorksPage } from './pages/works.js'
import { RetroPage } from './pages/retro.js'
import { SettingsPage } from './pages/settings.js'

/** 导航。`count` 是 `/overview` 里 counts 的字段，非零时显示在右边。 */
const NAV = [
  { id: 'inspire', label: '灵感', glyph: '✦', count: 'fresh' },
  { id: 'works', label: '作品', glyph: '✎', count: 'drafting' },
  { id: 'retro', label: '复盘', glyph: '◔' },
  { id: 'settings', label: '设置', glyph: '⚙' },
]

/** 每页的标题和一句说明。 */
const TITLES = {
  inspire: ['灵感', '想到什么先记一句。要查资料的，打开旁边的「立即研究」'],
  works: ['作品', '每篇作品的参考、写作思路、正文和复盘都在一张卡里'],
  retro: ['复盘', '发出去的作品表现如何，学到的经验记在这里'],
  settings: ['设置', '写给谁、什么风格、去哪里搜，填一次就行'],
}

/**
 * 宿主挂进 `main` 插槽的根组件。
 * @param {{ SessionProvider?: unknown, renderFactorySlot?: unknown, sessions?: unknown }} props
 */
export function MediaStudioApp({ SessionProvider, renderFactorySlot, sessions }) {
  const [page, setPage] = useState('inspire')
  const [focus, setFocus] = useState(null)
  const [counts, setCounts] = useState({})
  const [loading, setLoading] = useState(true)
  const [guideOpen, setGuideOpen] = useState(false)
  const toast = useToast()

  const reload = useCallback(async () => {
    const next = await get('/overview')
    if (next?.ok) setCounts(next.counts)
    else if (next?.errors) toast.show(next.errors[0], true)
    setLoading(false)
  }, [toast])

  useEffect(() => { reload() }, [reload])

  /** 切换页面，可以带上要打开的对象（例如作品 id）。 */
  const go = useCallback((next, target = null) => {
    setFocus(target)
    setPage(next)
  }, [])

  /** 渲染当前页。 */
  const renderPage = () => {
    const shared = { reload, toast: toast.show, go }
    if (page === 'inspire') return h(InspirePage, shared)
    if (page === 'works') return h(WorksPage, { ...shared, focus, onFocus: setFocus })
    if (page === 'retro') return h(RetroPage, shared)
    if (page === 'settings') return h(SettingsPage, shared)
    return h('div', { className: 'ms-page' }, h(Empty, null, '这一页不存在，点左边菜单换一页'))
  }

  const [title, subtitle] = TITLES[page] ?? ['内容决策', '']

  return h('div', { className: 'ms-root' },
    h(Styles),
    h(CloudLayer),
    // 助手从这里渲染而不是从 overlay 注册渲染：只有这棵树拿得到宿主给的 SessionProvider。
    h(AssistantPanel, { SessionProvider, renderFactorySlot, sessions }),
    h('div', { className: 'ms-toolbar' },
      h('div', { style: { minWidth: 0 } },
        h('h1', null, title),
        h('div', { className: 'ms-sub' }, subtitle),
      ),
      h('span', { className: 'ms-spacer' }),
      counts.researching
        ? h('span', {
          className: 'ms-muted',
          style: { display: 'inline-flex', alignItems: 'center', gap: 4, whiteSpace: 'nowrap' },
        }, h(Dot, { tone: 'info' }), `研究中 ${counts.researching} 篇`)
        : null,
      h(Button, {
        variant: 'guide',
        small: true,
        icon: '?',
        onClick: () => setGuideOpen(true),
        title: '打开使用指引',
      }, '使用指引'),
    ),
    h('div', { className: 'ms-body', style: { display: 'flex', gap: 24, alignItems: 'flex-start' } },
      h('nav', { className: 'ms-nav', style: { flex: '0 0 auto', position: 'sticky', top: 0, alignSelf: 'flex-start' } },
        NAV.map((item) => h('button', {
          key: item.id,
          type: 'button',
          className: 'ms-nav-item',
          'aria-current': page === item.id ? 'true' : 'false',
          onClick: () => go(item.id),
        },
        h('span', { className: 'ms-navicon' }, item.glyph),
        h('span', { className: 'ms-truncate' }, item.label),
        item.count && counts[item.count]
          ? h('span', { className: 'ms-navcount' }, String(counts[item.count]))
          : null,
        )),
        h('div', { className: 'ms-navguide' },
          h('button', {
            type: 'button',
            className: 'ms-nav-item',
            'aria-current': 'false',
            onClick: () => setGuideOpen(true),
          },
          h('span', { className: 'ms-navicon' }, '?'),
          h('span', { className: 'ms-truncate' }, '使用指引'),
          ),
        ),
      ),
      h('div', { style: { flex: 1, minWidth: 0 } },
        loading ? h(Empty, null, '载入中…') : renderPage()),
    ),
    guideOpen ? h(GuideDialog, { onClose: () => setGuideOpen(false), go }) : null,
    toast.node,
  )
}
```

- [ ] **Step 2: 重写 `client/ui/guide.js`**

整个文件替换为：

```js
/**
 * 使用指引：四件事，按顺序讲一遍。
 *
 * 纯静态文本，不取数、没有状态，不会出错。语气是给同事讲怎么用，不是功能清单。
 *
 * @module dsh-vyra-media-studio/client/ui/guide
 */

import { createElement as h } from 'react'

import { Button, Dialog } from './kit.js'

/** 四个步骤，每一步指向负责它的页面。 */
const STEPS = [
  {
    page: 'inspire',
    label: '记灵感',
    tone: 'mint',
    text: '想到什么就在灵感页写一句，按回车记下。想马上查资料，就打开输入框旁边的「立即研究」。',
  },
  {
    page: 'works',
    label: '研究',
    tone: 'sky',
    text: '研究会先拆出搜索词，去网上找同类内容，再翻你写过的作品和经验，最后整理出参考文章、写作思路和一段总结。进度在作品卡上看得到。',
  },
  {
    page: 'works',
    label: '写作',
    tone: 'lilac',
    text: '在作品的「正文」页可以自己写，也可以让 AI 按思路写初稿、按一句话修改。改得不满意就点「回到上一版」。想去自媒体工作台排版配图，就生成写作包贴过去。',
  },
  {
    page: 'retro',
    label: '复盘',
    tone: 'sand',
    text: '发出去之后，在作品的「复盘」页填上数据和一句总结。AI 可以帮你提炼经验，记进经验库后，下次研究和写作都会参考。',
  },
]

/** 几条值得先知道的事。 */
const TIPS = [
  ['没有必填项', '灵感只要一句话，作品只要一个主题，其余都可以以后补。'],
  ['研究在后台跑', '点完就可以去做别的，研究好了作品会变成「已研究」。'],
  ['AI 改正文前会留一份', '不满意就点「回到上一版」。'],
  ['它不会替你发布', '这个插件没有平台登录，发布要你自己复制粘贴。'],
]

/**
 * 使用指引弹窗。
 * @param {{ onClose: () => void, go?: (page: string) => void }} props
 */
export function GuideDialog({ onClose, go }) {
  /** 关掉指引并跳到对应页面。 */
  const jump = (page) => {
    onClose?.()
    go?.(page)
  }

  return h(Dialog, {
    title: '使用指引',
    subtitle: '记灵感，查资料，写出来，再复盘。四页就是这四件事，每一步都可以跳过。',
    onClose,
    wide: true,
    footer: h(Button, { onClick: onClose }, '知道了'),
  },
  h('div', { className: 'ms-guide' },
    h('div', { className: 'ms-guide-h' }, '一篇内容的四步'),
    ...STEPS.map((step, index) => h('div', {
      key: step.label,
      className: 'ms-guide-step',
      'data-tone': step.tone,
    },
    h('span', { className: 'ms-guide-num' }, String(index + 1)),
    h('div', { style: { flex: 1, minWidth: 0 } },
      h('div', { style: { display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' } },
        h('span', { className: 'ms-guide-title' }, step.label),
        h('button', {
          type: 'button',
          className: 'ms-btn ms-ghost ms-small',
          onClick: () => jump(step.page),
        }, '打开'),
      ),
      h('div', { className: 'ms-guide-text' }, step.text),
    ),
    )),
    h('div', { className: 'ms-guide-h' }, '先知道这几件事'),
    ...TIPS.map(([title, text]) => h('div', { key: title, className: 'ms-guide-rule' },
      h('span', { className: 'ms-guide-bullet', 'aria-hidden': 'true' }, '•'),
      h('span', { style: { display: 'inline-flex', gap: 6, flexWrap: 'wrap', minWidth: 0 } },
        h('b', null, title),
        h('span', null, text),
      ),
    )),
    h('div', { className: 'ms-guide-h' }, '不知道从哪开始'),
    h('div', { className: 'ms-guide-rule' },
      h('span', { className: 'ms-guide-bullet', 'aria-hidden': 'true' }, '•'),
      h('span', null, '先去「设置」写一句你是谁、写给谁，再回到「灵感」记下第一条想法。'),
    ),
  ),
  )
}
```

- [ ] **Step 3: 运行接线审计，确认通过**

Run: `node scripts/audit-wiring.mjs`
Expected: 所有行都是 `ok`，最后一行 `wiring ok`。

- [ ] **Step 4: 打包并跑完整测试**

Run: `npm run build; npm test`
Expected: 打包成功，生成 `dist/client.js`；所有 audit 脚本通过，`node --test` 全部 PASS（`test/client-bundle.test.mjs` 仍然找到三个插槽注册）。

如果 `audit-tokens.mjs` 报某个 `--gh-*` 变量没人用：说明它原来只在旧页面里用，第二阶段旧页面还在目录里，不会出现这种情况；出现了就先检查是否误删了旧页面文件。

- [ ] **Step 5: 在 DSH 里手动验收**

在 DSH 中重新加载本插件（插件页面右上角刷新，或重启 DSH），逐条确认：

1. 打开插件默认是「灵感」页，左边只有四个入口和「使用指引」。
2. 输入一句话按回车，列表最上方出现这条；输入框清空。
3. 打开「立即研究」再记一条：提示「研究已经开始」，导航「作品」旁没有数字变化但标题栏出现「研究中 1 篇」；切到作品页能看到这篇带「研究中：…」标签，几秒后刷新。刷新页面后开关仍是打开状态。
4. 打开这篇作品：研究结束后「参考」页有总结和参考卡片，「写作思路」页有总结、角度、大纲、标题、钩子；点一个备选标题，顶部标题随之改变；点「把大纲插入正文」后「正文」页出现小标题骨架。
5. 「正文」页点「AI 写初稿」，出现正文。输入一句修改要求点「按这句改」，正文被改写并出现「回到上一版」；点它，正文回到改写前的初稿。
6. 点「生成写作包」，弹出写作包和回链标签；复制按钮可用。
7. 「复盘」页填阅读量 100 保存，阶段变成「已发布」；点「让 AI 帮我复盘」，出现两组建议，点「记进经验库」后到「复盘」页的经验库能看到它。
8. 「复盘」页统计数字正确，「表现最好的作品」点「看复盘」直接打开那篇作品的复盘页签。
9. 「设置」页改写给谁、取消全部搜索源后保存，提示「至少选一个搜索源」；恢复后保存成功。运行状态三行都有说明。
10. 右下角助手面板能打开、能发消息。

任何一条不符合，记下现象后按 superpowers:systematic-debugging 排查，不要跳过。

- [ ] **Step 6: 提交**

```powershell
git add client/app.js client/ui/guide.js
git commit -m "feat(media-studio): 四页外壳与新版使用指引"
```
