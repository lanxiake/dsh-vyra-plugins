/**
 * The studio shell: the side navigation, the header counts, and the page area.
 *
 * State lives here rather than in every page: one `state` fetch answers the
 * counts every page and the header need, and a page that writes calls `reload`
 * so the header stays true without polling.
 *
 * Pages that belong to a later slice render an honest placeholder naming the
 * slice, instead of an empty screen that looks broken.
 *
 * @module dsh-vyra-media-studio/client/app
 */

import { createElement as h, useCallback, useEffect, useState } from 'react'

import { get } from './api.js'
import { Button, Empty, Styles, useToast } from './ui/kit.js'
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

/** The navigation, grouped the way the workflow runs. */
const NAV = [
  {
    section: '决策',
    items: [
      { id: 'today', label: '今日' },
      { id: 'calendar', label: '排产' },
    ],
  },
  {
    section: '输入',
    items: [
      { id: 'discover', label: '发现', count: 'discoveries' },
      { id: 'teardown', label: '拆解', count: 'teardowns' },
      { id: 'ideas', label: '选题', count: 'ideas' },
    ],
  },
  {
    section: '产出',
    items: [
      { id: 'drafts', label: '工单', count: 'drafts' },
      { id: 'review', label: '复盘', count: 'publishes' },
    ],
  },
  {
    section: '资产与设置',
    items: [
      { id: 'assets', label: '资产库' },
      { id: 'account', label: '账号画像' },
      { id: 'trash', label: '回收站', count: 'trash' },
    ],
  },
]

/** The pages a later slice will fill in, with the slice that fills them. */
const PLACEHOLDER = {
  today: 8,
  calendar: 6,
  discover: 2,
  teardown: 3,
  ideas: 4,
  drafts: 5,
  review: 7,
  trash: 8,
}

const TITLES = {
  today: ['今日', '按优先级排好的事'],
  calendar: ['排产', '这一周哪几天发什么'],
  discover: ['发现', '线索从这里进来'],
  teardown: ['爆款拆解', '五层框架 · 落点句齐全才算拆完'],
  ideas: ['选题池', '受众 · 角度 · 来源都可追'],
  drafts: ['内容工单', '从灵感到已发'],
  review: ['复盘', '漏斗归因 · 分开回写'],
  assets: ['资产库', '受众 / 角度 / 钩子 / 系列'],
  account: ['账号画像', '全系统的源头'],
  trash: ['回收站', '删掉的都在这，可恢复'],
}

/**
 * The root component the host mounts into the `main` slot.
 * @param {{ api?: object }} props - props the host passes; unused for now.
 */
export function MediaStudioApp() {
  const [page, setPage] = useState('assets')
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

  const renderPage = () => {
    if (needsAccount) {
      return h('div', { className: 'ms-page' }, h('div', { className: 'ms-card' },
        h(Empty, null, '还没有账号。先在「账号画像」建一个 —— 定位句三格缺一不可。'),
        h('div', { className: 'ms-row', style: { justifyContent: 'center' } },
          h(Button, { variant: 'primary', onClick: () => setPage('account') }, '去建账号'),
        ),
      ))
    }
    if (page === 'account') {
      return h(AccountPage, { state, reload, toast: toast.show })
    }
    if (page === 'assets') {
      return h(AssetsPage, { state, reload, toast: toast.show })
    }
    if (page === 'discover') {
      return h(DiscoverPage, {
        state,
        reload,
        toast: toast.show,
        onOpenTeardown: (teardown) => { setFocusId(teardown?.id ?? null); setPage('teardown') },
      })
    }
    if (page === 'teardown') {
      return h(TeardownPage, { state, reload, toast: toast.show, focus: focusId })
    }
    if (page === 'ideas') {
      return h(IdeasPage, { state, reload, toast: toast.show, onDraft: () => setPage('drafts') })
    }
    if (page === 'drafts') {
      return h(DraftsPage, { state, reload, toast: toast.show })
    }
    if (page === 'calendar') {
      return h(CalendarPage, {
        state,
        reload,
        toast: toast.show,
        onOpenReview: (publishId) => { setFocusId(publishId); setPage('review') },
      })
    }
    if (page === 'review') {
      return h(ReviewPage, { state, reload, toast: toast.show, focus: focusId })
    }
    if (page === 'today') {
      return h(TodayPage, { state, reload, toast: toast.show, go: setPage })
    }
    if (page === 'trash') {
      return h(TrashPage, { state, reload, toast: toast.show })
    }
    const slice = PLACEHOLDER[page]
    return h('div', { className: 'ms-page' }, h('div', { className: 'ms-card' },
      h(Empty, null, `这一页由切片 ${slice} 实现，还没轮到它。`),
      h('div', { className: 'ms-muted', style: { textAlign: 'center' } },
        '当前可用：账号画像、资产库。'),
    ))
  }

  const [title, subtitle] = TITLES[page] ?? ['内容决策', '']

  return h('div', { className: 'ms-root' },
    h(Styles),
    h('div', { className: 'ms-toolbar' },
      h('div', null, h('h1', null, title), h('div', { className: 'ms-sub' }, subtitle)),
      h('span', { className: 'ms-spacer' }),
      state?.account ? h('span', { className: 'ms-muted' }, state.account.name) : null,
    ),
    h('div', { className: 'ms-body', style: { display: 'flex', gap: 14 } },
      h('nav', { className: 'ms-nav', style: { width: 150, flex: '0 0 auto' } },
        NAV.map((group) => h('div', { key: group.section, style: { marginBottom: 12 } },
          h('div', { className: 'ms-muted', style: { padding: '4px 8px', fontSize: 11 } }, group.section),
          group.items.map((item) => h('button', {
            key: item.id,
            type: 'button',
            className: 'ms-btn ms-ghost',
            style: {
              display: 'flex', width: '100%', justifyContent: 'space-between', marginBottom: 2,
              background: page === item.id ? 'var(--dsw-alias-bg-subtle, rgba(127,127,127,.1))' : 'transparent',
              fontWeight: page === item.id ? 600 : 400,
            },
            onClick: () => setPage(item.id),
          }, h('span', null, item.label),
            item.count && counts[item.count] ? h('span', { className: 'ms-muted' }, String(counts[item.count])) : null),
          ),
        )),
      ),
      h('div', { style: { flex: 1, minWidth: 0 } }, loading ? h(Empty, null, '载入中…') : renderPage()),
    ),
    toast.node,
  )
}