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

/**
 * The navigation, grouped the way the workflow actually runs.
 *
 * A glyph in front of each label is not decoration: the workflow is long, and
 * "发现 → 拆解 → 选题 → 工单 → 发布 → 复盘" is easier to remember as a shape
 * than as a list of nouns.
 */
const NAV = [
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
      { id: 'ideas', label: '选题', glyph: '✦', count: 'ideas' },
    ],
  },
  {
    section: '产出',
    items: [
      { id: 'drafts', label: '工单', glyph: '✎', count: 'drafts' },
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

const TITLES = {
  today: ['今日', '现在最该做的那几件'],
  calendar: ['排产', '这一周哪几天发什么'],
  discover: ['发现', '线索从这里进来'],
  teardown: ['爆款拆解', '五层框架 · 填满才算拆完'],
  ideas: ['选题池', '受众 · 角度 · 来源都可追'],
  drafts: ['内容工单', '从灵感到已发'],
  review: ['复盘', '漏斗归因 · 分开回写'],
  assets: ['资产库', '受众 / 角度 / 钩子 / 系列'],
  account: ['账号画像', '全系统的源头'],
  trash: ['回收站', '删掉的都在这，可恢复'],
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
  const toast = useToast()

  const reload = useCallback(async () => {
    const next = await get('/state')
    if (next?.ok) setState(next)
    else if (next?.errors) toast.show(next.errors[0], true)
    setLoading(false)
  }, [toast])

  useEffect(() => { reload() }, [reload])

  const accountId = state?.activeAccountId ?? null
  const counts = state?.counts ?? {}
  const needsAccount = !loading && !accountId

  const go = useCallback((next) => { setFocusId(null); setPage(next) }, [])

  const renderPage = () => {
    if (needsAccount) {
      return h('div', { className: 'ms-page' },
        h('div', { className: 'ms-card', style: { padding: '40px 24px', textAlign: 'center' } },
          h('div', { style: { fontSize: 34, color: 'var(--gh-ink-3)', marginBottom: 10 } }, '◉'),
          h('div', { style: { fontSize: 15, fontWeight: 600, marginBottom: 6 } }, '还没有账号'),
          h('div', { className: 'ms-muted', style: { marginBottom: 18 } },
            '定位句三格必须写实：谁、他卡在哪、你帮他解决哪一步。'),
          h(Button, { variant: 'primary', onClick: () => setPage('account') }, '建立账号'),
        ),
      )
    }
    const shared = { state, reload, toast: toast.show, go }
    if (page === 'account') return h(AccountPage, shared)
    if (page === 'assets') return h(AssetsPage, shared)
    if (page === 'discover') {
      return h(DiscoverPage, {
        ...shared,
        onOpenTeardown: (teardown) => { setFocusId(teardown?.id ?? null); setPage('teardown') },
      })
    }
    if (page === 'teardown') return h(TeardownPage, { ...shared, focus: focusId })
    if (page === 'ideas') return h(IdeasPage, shared)
    if (page === 'drafts') return h(DraftsPage, shared)
    if (page === 'calendar') {
      return h(CalendarPage, {
        ...shared,
        onOpenReview: (publishId) => { setFocusId(publishId); setPage('review') },
      })
    }
    if (page === 'review') return h(ReviewPage, { ...shared, focus: focusId })
    if (page === 'today') return h(TodayPage, shared)
    if (page === 'trash') return h(TrashPage, shared)
    return h('div', { className: 'ms-page' }, h(Empty, null, '这一页还没有内容。'))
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
      ),
      h('div', { style: { flex: 1, minWidth: 0 } },
        loading ? h(Empty, null, '载入中…') : renderPage()),
    ),
    // TEMPORARY DIAGNOSTIC — remove once the theme is confirmed.
    toast.node,
  )
}
