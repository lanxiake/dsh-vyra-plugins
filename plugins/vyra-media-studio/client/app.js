/**
 * The studio shell: navigation, the header, and the page area.
 *
 * State lives here rather than in every page: one `state` fetch answers the
 * counts the navigation and the header need, and a page that writes calls
 * `reload` so the header stays true without polling.
 *
 * The shell's job beyond routing is orientation. Every page should answer
 * "where am I in the loop, and what is the next thing to do" without the user
 * holding the workflow in their head — so the navigation carries counts, the
 * header carries the account and the day's load, and each page opens with its
 * own summary rather than a bare list.
 *
 * @module dsh-vyra-media-studio/client/app
 */

import { createElement as h, useCallback, useEffect, useState } from 'react'

import { get } from './api.js'
import { CloudLayer, Button, Dot, Empty, Styles, useToast } from './ui/kit.js'
import { GuideDialog } from './ui/guide.js'
import { AccountPage } from './pages/account.js'
import { AssetsPage } from './pages/assets.js'
import { DiscoverPage } from './pages/discover.js'
import { TeardownPage } from './pages/teardown.js'
import { IdeasPage } from './pages/ideas.js'
import { DraftsPage } from './pages/drafts.js'
import { CalendarPage } from './pages/calendar.js'
import { ReviewPage } from './pages/review.js'
import { TodayPage } from './pages/today.js'
import { TrashPage } from './pages/trash.js'
import { ResearchPage } from './pages/research.js'
import { PackagesPage } from './pages/packages.js'
import { LoopPage } from './pages/loop.js'

/**
 * The navigation, grouped the way the workflow actually runs.
 *
 * A glyph in front of each label is not decoration: the workflow is long, and
 * "采集 → 拆解 → 研究 → 选题 → 加工 → 发布 → 复盘" is easier to remember as a
 * shape than as a list of nouns.
 *
 * The groups are the two halves of the loop: **输入** takes things in and turns
 * them into a decision, **产出** turns the decision into something shipped, and
 * **底座** is what both stand on. 研究 sits between them because it is the edge
 * that makes the loop a loop rather than a line.
 */
const NAV = [
  {
    section: '怎么用',
    items: [
      { id: 'loop', label: '闭环', glyph: '◍' },
    ],
  },
  {
    section: '现在',
    items: [
      { id: 'today', label: '今日', glyph: '◎' },
      { id: 'calendar', label: '排产', glyph: '▦' },
    ],
  },
  {
    section: '输入',
    items: [
      { id: 'discover', label: '发现', glyph: '⌕', count: 'discoveries' },
      { id: 'teardown', label: '拆解', glyph: '❖', count: 'teardowns' },
      { id: 'research', label: '研究', glyph: '◎', count: 'research' },
      { id: 'ideas', label: '选题', glyph: '✦', count: 'ideas' },
    ],
  },
  {
    section: '产出',
    items: [
      { id: 'drafts', label: '工单', glyph: '✎', count: 'drafts' },
      { id: 'packages', label: '发布包', glyph: '▦', count: 'packages' },
      { id: 'review', label: '复盘', glyph: '◔', count: 'publishes' },
    ],
  },
  {
    section: '底座',
    items: [
      { id: 'assets', label: '资产库', glyph: '▤' },
      { id: 'account', label: '账号画像', glyph: '◉' },
      { id: 'trash', label: '回收站', glyph: '⌫', count: 'trash' },
    ],
  },
]

/**
 * The page heading and the line under it.
 *
 * The subtitle answers "what am I looking at, and what do I do with it" in
 * plain speech. It used to be a string of labels joined by `·` ("受众 · 角度 ·
 * 来源都可追"), which tells a reader the nouns but not the point.
 */
const TITLES = {
  loop: ['闭环', '先看这一页。八步怎么转、按什么顺序走、哪部分能交给 Agent'],
  today: ['今日', '先看这里。哪一步堵着，今天该写哪篇，都在这上面'],
  calendar: ['排产', '这一周哪天发什么，空着的和挤在一起的都看得见'],
  discover: ['发现', '刷到的东西先扔这儿，回头再慢慢拆'],
  teardown: ['爆款拆解', '五层填满了才算拆完'],
  research: ['研究', '数据自己说的结论，和还没答完的问题'],
  ideas: ['选题池', '每条都追得到受众、角度和来源'],
  drafts: ['内容工单', '从灵感到已经发出去的，都在这张单子上'],
  packages: ['发布包', '排好的队，到日子复制出去发'],
  review: ['复盘', '数据回来之后，把学到的写回画像和选题'],
  assets: ['资产库', '能反复用的零件都放这儿，下次选题直接拿'],
  account: ['账号画像', '后面所有判断，都是从这里长出来的'],
  trash: ['回收站', '删掉的东西还在这，能捞回来'],
}

/**
 * The root component the host mounts into the `main` slot.
 */
export function MediaStudioApp() {
  const [page, setPage] = useState('today')
  // A lead that asks to be torn down names the teardown that page should open.
  const [focusId, setFocusId] = useState(null)
  const [state, setState] = useState(null)
  const [loading, setLoading] = useState(true)
  const [guideOpen, setGuideOpen] = useState(false)
  const toast = useToast()

  const reload = useCallback(async () => {
    const next = await get('/state')
    if (next?.ok) setState(next)
    else if (next?.errors) toast.show(next.errors[0], true)
    setLoading(false)
  }, [toast])

  useEffect(() => { reload() }, [reload])

  /**
   * ⚠️ 这里**不再**向助手面板发布"本页已挂载"。
   *
   * 上一版让本页 `setPanelHosted(true)`、由 `shell.overlay` 里的助手订阅它，
   * 借这个来"只在工作室页面显示助手"。`client/panel/panel.js` 的模块注释把
   * 那次取舍判为错误并已移除：
   *
   *   > 它把两个**由宿主独立挂载**的 slot 注册耦合在一起；一旦两者落在不同的
   *   > 模块实例里，助手就再也不会出现，而且控制台什么都不说。
   *
   * 面板被删掉之后，本文件这两行还在 —— esbuild 因此报
   * `No matching export in "client/panel/panel.js" for import "setPanelHosted"`，
   * 整个 client bundle 构建失败。**正确修法是删掉调用，不是把导出加回去**：
   * 在把导出加回去，等于把那个已知会静默失效的设计重新接上。
   */

  const accountId = state?.activeAccountId ?? null
  const counts = state?.counts ?? {}
  const needsAccount = !loading && !accountId

  // `go` takes an optional id so a page can send the user to the exact record
  // rather than to the list that holds it. A button that lands on a board of
  // forty cards has not really taken you anywhere.
  const go = useCallback((next, focus = null) => { setFocusId(focus); setPage(next) }, [])

  const renderPage = () => {
    if (needsAccount) {
      return h('div', { className: 'ms-page' },
        h('div', { className: 'ms-card', style: { padding: '40px 24px', textAlign: 'center' } },
          h('div', { style: { fontSize: 34, color: 'var(--gh-ink-3)', marginBottom: 10 } }, '◉'),
          h('div', { style: { fontSize: 15, fontWeight: 600, marginBottom: 6 } }, '还没有账号'),
          h('div', { className: 'ms-muted', style: { marginBottom: 18 } },
            '三格得写实：谁、他卡在哪、你帮他解决哪一步。写虚了，后面全是空的。'),
          h(Button, { variant: 'primary', onClick: () => setPage('account') }, '建立账号'),
        ),
      )
    }
    const shared = { state, reload, toast: toast.show, go }
    if (page === 'loop') return h(LoopPage, { state, go })
    if (page === 'account') return h(AccountPage, shared)
    if (page === 'assets') return h(AssetsPage, shared)
    if (page === 'discover') {
      return h(DiscoverPage, {
        ...shared,
        onOpenTeardown: (teardown) => { setFocusId(teardown?.id ?? null); setPage('teardown') },
      })
    }
    if (page === 'teardown') return h(TeardownPage, { ...shared, focus: focusId })
    if (page === 'research') return h(ResearchPage, shared)
    if (page === 'ideas') return h(IdeasPage, shared)
    if (page === 'drafts') return h(DraftsPage, { ...shared, focus: focusId })
    if (page === 'packages') return h(PackagesPage, shared)
    if (page === 'calendar') {
      return h(CalendarPage, {
        ...shared,
        onOpenReview: (publishId) => { setFocusId(publishId); setPage('review') },
      })
    }
    if (page === 'review') return h(ReviewPage, { ...shared, focus: focusId })
    if (page === 'today') return h(TodayPage, shared)
    if (page === 'trash') return h(TrashPage, shared)
    return h('div', { className: 'ms-page' }, h(Empty, null, '这一页还是空的。'))
  }

  const [title, subtitle] = TITLES[page] ?? ['内容决策', '']

  // The header is the one place that can answer "how much is waiting" without
  // the user opening each page, so the three numbers that stall a workflow get
  // a dot that turns amber when they are not zero.
  const waiting = [
    { key: 'discoveries', label: '线索' },
    { key: 'teardowns', label: '拆解' },
    { key: 'ideas', label: '选题' },
    { key: 'drafts', label: '工单' },
  ].filter((entry) => counts[entry.key])

  return h('div', { className: 'ms-root' },
    h(Styles),
    h(CloudLayer),
    h('div', { className: 'ms-toolbar' },
      h('div', { style: { minWidth: 0 } },
        h('h1', null, title),
        h('div', { className: 'ms-sub' }, subtitle),
      ),
      h('span', { className: 'ms-spacer' }),
      state?.account
        ? h('div', { className: 'ms-row', style: { gap: 10 } },
          h('div', { className: 'ms-row', style: { gap: 6 } },
            h(Dot, { tone: 'ok' }),
            h('span', { style: { fontSize: 13, fontWeight: 550, maxWidth: 160,
              overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, state.account.name),
          ),
          waiting.length > 0 ? h('span', { className: 'ms-divider', style: { width: 1, height: 18 } }) : null,
          h('div', { className: 'ms-row', style: { gap: 12 } }, waiting.map((entry) => h('span', {
            key: entry.key,
            className: 'ms-muted',
            style: { display: 'inline-flex', alignItems: 'center', gap: 4, whiteSpace: 'nowrap' },
          }, h(Dot, { tone: 'info' }), `${entry.label} ${counts[entry.key]}`))),
        )
        : null,
      // The guide is a header action rather than a page: it has to be reachable
      // before the user knows which page they are looking for.
      h(Button, {
        variant: 'guide',
        small: true,
        icon: '?',
        onClick: () => setGuideOpen(true),
        title: '打开使用指引',
      }, '使用指引'),
    ),
    h('div', { className: 'ms-body', style: { display: 'flex', gap: 24, alignItems: 'flex-start' } },
      h('nav', { className: 'ms-nav', style: { flex: '0 0 auto',
        position: 'sticky', top: 0, alignSelf: 'flex-start',
      } },
      NAV.map((group) => h('div', { key: group.section },
        h('div', { className: 'ms-navgroup' }, group.section),
        group.items.map((item) => h('button', {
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
      )),
      // Pinned to the foot of the menu, outside the workflow groups: it is not
      // one of the six steps, it is the explanation of them.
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
    // TEMPORARY DIAGNOSTIC — remove once the theme is confirmed.
    toast.node,
  )
}
