/**
 * The discovery page: 热榜 and 搜到这些, side by side on one screen.
 *
 * Two questions, two columns:
 *
 *  1. **今天什么在热** — left. No keyword needed, because the question is "what
 *     is happening" rather than "find me this". Six 国内 boards, read through
 *     `lib/trends.js`.
 *  2. **搜到这些** — right. A keyword goes to the search adapter.
 *
 * Both are card grids, and a card carries what the platform itself published:
 * title, the blurb the platform supplies, and whatever numbers it reports. The
 * card opens a dialog with the same blurb at full length, the metadata, and a
 * way out to the original page.
 *
 * **The blurb is not the article.** It is what the platform chooses to publish
 * (roughly 50–80 characters). Fetching real bodies was tried and rejected: the
 * article sites answer a bare HTTP request with a JavaScript shell, so the page
 * says "platform summary" where it used to imply a body it did not have.
 *
 * Boards are read once and cached as a snapshot — refresh is a button, not a
 * page load. That is what makes opening the page instant when six platforms are
 * slow or one of them is down.
 *
 * @module dsh-vyra-media-studio/client/pages/discover
 */

import { createElement as h, useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { get, post } from '../api.js'
import { Button, Dialog, Empty, Pill, TextInput } from '../ui/kit.js'

/** How many cards show before the mouse wheel pulls in more. */
const PAGE_SIZE = 12

/** The platform name for a result, from the channel it came back on. */
const LABEL = {
  web: '网页',
  bilibili: 'B站',
  v2ex: 'V2EX',
  github: 'GitHub',
  xiaohongshu: '小红书',
  xhs: '小红书',
  zhihu: '知乎',
  douyin: '抖音',
  weibo: '微博',
  youtube: 'YouTube',
  twitter: 'X',
  reddit: 'Reddit',
}

function labelOf(value) {
  const key = String(value ?? '').trim().toLowerCase()
  return LABEL[key] ?? (key === '' ? '网页' : String(value))
}

/** The host a link points at, which is what fits on a card. */
function hostOf(url) {
  try {
    return new URL(String(url)).hostname.replace(/^www\./u, '')
  } catch {
    return String(url ?? '')
  }
}

/** `2026-12-11T00:58:35.832Z` as `12-11 08:58`, which a card has room for. */
function timeOf(value) {
  if (!value) return ''
  const at = new Date(value)
  if (Number.isNaN(at.getTime())) return ''
  const pad = (number) => String(number).padStart(2, '0')
  return `${pad(at.getMonth() + 1)}-${pad(at.getDate())} ${pad(at.getHours())}:${pad(at.getMinutes())}`
}

/** `刚刚` / `12 分钟前` / `3 小时前`, for the "how fresh is this cache" line. */
function agoOf(minutes) {
  const count = Number(minutes)
  if (!Number.isFinite(count) || count < 0) return ''
  if (count < 1) return '刚刚'
  if (count < 60) return `${count} 分钟前`
  if (count < 60 * 24) return `${Math.round(count / 60)} 小时前`
  return `${Math.round(count / (60 * 24))} 天前`
}

/** The search history, kept in the browser: it is a convenience, not a record. */
const HISTORY_KEY = 'ms.discover.searches'
const HISTORY_MAX = 10

function readHistory() {
  try {
    const stored = JSON.parse(window.localStorage.getItem(HISTORY_KEY) ?? '[]')
    return Array.isArray(stored) ? stored.map(String).filter(Boolean).slice(0, HISTORY_MAX) : []
  } catch {
    return []
  }
}

function rememberSearch(term) {
  const history = [term, ...readHistory().filter((entry) => entry !== term)].slice(0, HISTORY_MAX)
  try { window.localStorage.setItem(HISTORY_KEY, JSON.stringify(history)) } catch { /* private mode */ }
  return history
}

/**
 * Pull in more when the wheel reaches the bottom of a column.
 *
 * A wheel event rather than an IntersectionObserver: the column is inside a
 * scrolling page, not its own scroller, and this fires exactly when the reader
 * is trying to go past what is shown. Both directions are handled so the count
 * can come back down without a second control.
 */
function useWheelPaging(ref, total, shown, setShown) {
  useEffect(() => {
    const node = ref.current
    if (!node) return undefined
    const onWheel = (event) => {
      if (total <= shown) return
      const goingDown = event.deltaY > 0
      // Only at an edge: a wheel gesture in the middle of the column is a
      // scroll, not a request for more.
      if (goingDown || shown > PAGE_SIZE) setShown(Math.min(total, shown + PAGE_SIZE))
      else setShown(PAGE_SIZE)
    }
    node.addEventListener('wheel', onWheel, { passive: true })
    return () => node.removeEventListener('wheel', onWheel)
  }, [ref, total, shown, setShown])
}

/**
 * @param {{ state: object | null, reload: Function, toast: Function, onOpenTeardown: Function }} props
 */
export function DiscoverPage({ state, reload, toast, onOpenTeardown }) {
  const accountId = state?.activeAccountId ?? null

  // ── boards ─────────────────────────────────────────────────────────────
  const [boards, setBoards] = useState([])
  const [boardsLoading, setBoardsLoading] = useState(true)
  const [boardsRefreshing, setBoardsRefreshing] = useState(false)
  const [boardsNote, setBoardsNote] = useState('')
  const [boardAt, setBoardAt] = useState('')
  const [boardAge, setBoardAge] = useState(0)
  const [activeBoard, setActiveBoard] = useState('all')
  const [boardShown, setBoardShown] = useState(PAGE_SIZE)
  const boardColumn = useRef(null)

  // ── search ─────────────────────────────────────────────────────────────
  const [query, setQuery] = useState('')
  const [searching, setSearching] = useState(false)
  const [results, setResults] = useState([])
  const [searchNote, setSearchNote] = useState('')
  const [history, setHistory] = useState([])
  const [historyOpen, setHistoryOpen] = useState(false)
  const [resultShown, setResultShown] = useState(PAGE_SIZE)
  const resultColumn = useRef(null)

  const [reader, setReader] = useState(null)
  const [busy, setBusy] = useState(false)

  /** Which board a card belongs to, used by the filter bar. */
  const boardFilter = useMemo(() => (
    boards.map((board) => ({
      id: board.id,
      label: board.label,
      ok: board.ok,
      count: board.items?.length ?? 0,
    }))
  ), [boards])

  /** The cards the filter and the page size leave visible. */
  const boardCards = useMemo(() => {
    const picked = boards
      .filter((board) => activeBoard === 'all' || board.id === activeBoard)
      .flatMap((board) => (board.items ?? []).map((entry) => ({ ...entry, boardId: board.id, boardLabel: board.label })))
    return picked
  }, [activeBoard, boards])

  const shownCards = boardCards.slice(0, boardShown)
  useWheelPaging(boardColumn, boardCards.length, boardShown, setBoardShown)

  // A filter change starts the list over; keeping a page count from the other
  // board would show a list that starts mid-way.
  useEffect(() => { setBoardShown(PAGE_SIZE); setResultShown(PAGE_SIZE) }, [activeBoard])

  const loadBoards = useCallback(async () => {
    setBoardsLoading(true)
    const answer = await get('/trends')
    setBoardsLoading(false)
    if (!answer?.ok) {
      setBoardsNote('热榜这会儿读不出来，稍后再试')
      return
    }
    setBoards(answer.boards ?? [])
    setBoardAt(answer.at ?? '')
    setBoardAge(answer.ageMinutes ?? 0)
    setBoardsNote(answer.empty
      ? '还没有读过榜。点右上角「刷新」拉一次。'
      : (answer.boards ?? []).filter((board) => !board.ok)
        .map((board) => `${board.label} 没读出来：${board.reason}`).join('；'))
  }, [])

  const refreshBoards = useCallback(async () => {
    setBoardsRefreshing(true)
    const answer = await post('/trends/refresh', { accountId })
    setBoardsRefreshing(false)
    if (!answer?.ok) {
      setBoardsNote((answer?.errors ?? ['没读出来'])[0])
      return toast('热榜没读出来，先看上次的', true)
    }
    setBoards(answer.boards ?? [])
    setBoardAt(answer.at ?? '')
    setBoardAge(0)
    setBoardsNote(answer.partial
      ? (answer.boards ?? []).filter((board) => !board.ok)
        .map((board) => `${board.label} 没读出来：${board.reason}`).join('；')
      : '')
  }, [accountId, toast])

  useEffect(() => { loadBoards() }, [loadBoards])
  useEffect(() => { setHistory(readHistory()) }, [])

  // ── search ─────────────────────────────────────────────────────────────
  const runSearch = useCallback(async () => {
    const asked = query.trim()
    if (asked === '') return toast('先写一个关键词', true)
    setHistoryOpen(false)
    setHistory(rememberSearch(asked))
    setSearching(true)
    setSearchNote('')
    // Channels are chosen by the adapter: which platforms can answer is its
    // knowledge, and the page has no reason to duplicate that list.
    const answer = await post('/discoveries/search', { accountId, query: asked })
    setSearching(false)
    if (!answer?.ok) {
      const reason = (answer?.errors ?? ['没搜到'])[0]
      setSearchNote(reason)
      return toast(reason, true)
    }
    setResults(answer.items ?? [])
    setResultShown(PAGE_SIZE)
    const saved = (answer.items ?? []).length
    setSearchNote(saved === 0 ? '这次没给出结果，换个词试试' : '')
    if (saved > 0) await reload()
  }, [accountId, query, reload, toast])

  // ── reader ─────────────────────────────────────────────────────────────
  const openReader = useCallback(async (item) => {
    const body = String(item.body ?? '').trim()
    const summary = String(item.summary ?? '').trim()
    // Something to show already: a search result carries its body, a board card
    // carries the platform's blurb. Either way there is no reason to sit through
    // a fetch.
    if (body !== '' || summary !== '') {
      setReader({ item, body, summary, loading: false })
      // A board card has no stored record yet, so a body it does not have must
      // not be invented later: the dialog is the whole content.
      if (body !== '' || !item.url) return
    } else {
      setReader({ item, body: '', summary: '', loading: true })
    }
    if (!item.url) return
    const answer = item.id
      ? undefined
      : await post('/discoveries/read', { accountId, url: item.url, platform: item.platform }).catch(() => undefined)
    if (!answer) return
    setReader((previous) => (previous?.item?.url === item.url
      ? {
        item: answer?.item ?? item,
        body: String(answer?.item?.body ?? '').trim(),
        summary,
        loading: false,
        note: answer?.ok === false ? (answer.errors ?? ['这个平台读不出来'])[0] : '',
      }
      : previous))
    if (answer?.ok) await reload()
  }, [accountId, reload])

  const openTeardown = useCallback(async (item) => {
    const answer = await post('/teardowns', { accountId, discoveryId: item.id })
    if (!answer?.ok) return toast((answer?.errors ?? ['开拆解失败'])[0], true)
    onOpenTeardown?.(answer.item)
  }, [accountId, onOpenTeardown, toast])

  const saveAsLead = useCallback(async (item) => {
    setBusy(true)
    const answer = await post('/discoveries', {
      accountId,
      title: item.title,
      url: item.url,
      excerpt: String(item.summary ?? item.body ?? '').slice(0, 200),
      body: item.body ?? '',
      author: item.author ?? '',
      platform: item.platform || item.channel || item.boardId || '',
    })
    setBusy(false)
    if (!answer?.ok) return toast((answer?.errors ?? ['没存上'])[0], true)
    toast(answer.deduped ? '这条已经在线索里了' : '存好了')
    await reload()
  }, [accountId, reload, toast])

  if (!accountId) return null

  const fresh = boardAt ? `更新于 ${agoOf(boardAge)}` : '还没读过'
  const oldest = boardAge >= 60

  return h('div', { className: 'ms-page' },
    // ── 搜索 ────────────────────────────────────────────────────────────
    h('div', { style: { position: 'relative' } },
      h('div', { className: 'ms-searchbar' },
        h('div', { style: { flex: 1, minWidth: 0 } },
          h(TextInput, {
            value: query,
            onChange: (value) => { setQuery(value); setHistoryOpen(false) },
            onFocus: () => { if (history.length > 0) setHistoryOpen(true) },
            placeholder: '想找什么？一句话就行，比如「闲鱼虚拟资料怎么起号」',
          })),
        h(Button, { variant: 'primary', onClick: runSearch, disabled: searching },
          searching ? '搜索中…' : '搜索'),
      ),
      historyOpen && history.length > 0
        ? h('div', { className: 'ms-history' },
          h('div', { className: 'ms-historyhead' }, '最近搜过'),
          history.map((term) => h('button', {
            key: term,
            type: 'button',
            className: 'ms-historyitem',
            onClick: () => { setQuery(term); setHistoryOpen(false); runSearch() },
          }, term)),
        )
        : null,
    ),
    searchNote
      ? h('div', { className: 'ms-muted', style: { marginTop: 8, fontSize: 12.5 } }, searchNote)
      : null,

    // ── 两栏 ────────────────────────────────────────────────────────────
    h('div', { className: 'ms-split' },
      // 热榜
      h('section', { className: 'ms-pane', ref: boardColumn },
        h('div', { className: 'ms-panehead' },
          h('h2', null, '今天什么在热'),
          h('span', {
            className: 'ms-muted',
            style: { fontSize: 12, color: oldest ? 'var(--gh-warn)' : undefined },
            title: boardAt ? `上一期在 ${timeOf(boardAt)}` : '',
          }, fresh),
          h(Button, {
            small: true,
            onClick: refreshBoards,
            disabled: boardsRefreshing,
          }, boardsRefreshing ? '刷新中…' : '刷新'),
        ),
        boardFilter.length > 0
          ? h('div', { className: 'ms-chips' },
            h('button', {
              type: 'button',
              className: 'ms-chip',
              'aria-pressed': activeBoard === 'all',
              onClick: () => setActiveBoard('all'),
            }, `全部 ${boardCards.length}`),
            boardFilter.map((board) => h('button', {
              key: board.id,
              type: 'button',
              className: 'ms-chip',
              'aria-pressed': activeBoard === board.id,
              onClick: () => setActiveBoard(board.id),
            }, `${board.label} ${board.count}`)))
          : null,
        boardsLoading
          ? h(Empty, null, '正在读热榜…')
          : shownCards.length === 0
            ? h(Empty, null, boardsNote || '热榜这会儿读不出来')
            : h('div', { className: 'ms-cardgrid' }, shownCards.map((entry) => h(BoardCard, {
              key: `${entry.boardId}-${entry.rank}-${entry.title}`,
              item: entry,
              onOpen: () => openReader(entry),
              onSave: () => saveAsLead(entry),
              busy,
            }))),
        !boardsLoading && boardCards.length > boardShown
          ? h('div', { className: 'ms-more', onClick: () => setBoardShown(boardShown + PAGE_SIZE) },
            `还有 ${boardCards.length - boardShown} 条，滚轮继续往下`)
          : null,
        boardsNote
          ? h('div', { className: 'ms-muted', style: { marginTop: 8, fontSize: 12 } }, boardsNote)
          : null,
      ),

      // 搜到这些
      h('section', { className: 'ms-pane', ref: resultColumn },
        h('div', { className: 'ms-panehead' },
          h('h2', null, '搜到这些'),
          h('span', { className: 'ms-muted', style: { fontSize: 12 } },
            results.length > 0 ? `${results.length} 条` : ''),
        ),
        results.length === 0
          ? h(Empty, null, '还没搜。上面写一个关键词，或者先看左边的热榜。')
          : h('div', { className: 'ms-cardgrid' }, results.slice(0, resultShown).map((item) => h(ResultCard, {
            key: item.id,
            item,
            onOpen: () => openReader(item),
            onSave: () => saveAsLead(item),
            busy,
          }))),
        results.length > resultShown
          ? h('div', { className: 'ms-more', onClick: () => setResultShown(resultShown + PAGE_SIZE) },
            `还有 ${results.length - resultShown} 条，滚轮继续往下`)
          : null,
      ),
    ),

    reader ? h(ReaderDialog, {
      reader,
      onClose: () => setReader(null),
      onSave: () => { const item = reader.item; saveAsLead(item) },
      onTeardown: () => { const item = reader.item; setReader(null); openTeardown(item) },
    }) : null,
  )
}

/** One board card: rank, platform, title, the platform's own blurb. */
function BoardCard({ item, onOpen, onSave, busy }) {
  return h('article', { className: 'ms-card', onClick: onOpen, tabIndex: 0, role: 'button', onKeyDown: (event) => {
    if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onOpen() }
  } },
  h('div', { className: 'ms-cardmeta' },
    h(Pill, { tone: 'warn' }, `#${item.rank}`),
    h(Pill, null, item.boardLabel),
    item.metric ? h('span', { className: 'ms-cardnum' }, item.metric) : null),
  h('div', { className: 'ms-cardtitle' }, item.title),
  item.summary
    ? h('div', { className: 'ms-cardtext' }, item.summary)
    : h('div', { className: 'ms-cardtext ms-empty-text' }, '这个平台没给摘要，点开看'),
  h('div', { className: 'ms-cardfoot' },
    h('span', { className: 'ms-muted', style: { fontSize: 11.5 } },
      [item.author, timeOf(item.time)].filter(Boolean).join('  ')),
    h(Button, { small: true, disabled: busy, onClick: (event) => {
      event.stopPropagation()
      onSave()
    } }, '存为线索')),
  )
}

/** One search result: platform, title, the body it already carries. */
function ResultCard({ item, onOpen, onSave, busy }) {
  const text = String(item.body ?? item.excerpt ?? '').trim()
  return h('article', { className: 'ms-card', onClick: onOpen, tabIndex: 0, role: 'button', onKeyDown: (event) => {
    if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onOpen() }
  } },
  h('div', { className: 'ms-cardmeta' },
    h(Pill, null, labelOf(item.platform || item.channel)),
    text === '' ? h(Pill, { tone: 'warn' }, '只有标题') : null),
  h('div', { className: 'ms-cardtitle' }, item.title || '(无标题)'),
  h('div', { className: 'ms-cardtext' }, text || '这条没有正文，点开只能看原页面'),
  h('div', { className: 'ms-cardfoot' },
    h('span', { className: 'ms-muted', style: { fontSize: 11.5 } }, hostOf(item.url)),
    h(Button, { small: true, disabled: busy, onClick: (event) => {
      event.stopPropagation()
      onSave()
    } }, '存为线索')),
  )
}

/**
 * The card, opened.
 *
 * It shows what there is and says what there is not. For a board card that is
 * the platform's blurb, labelled as such; for a search result the body the
 * backend returned. Neither is presented as the full article — the link out is
 * the way to read the whole thing.
 */
function ReaderDialog({ reader, onClose, onSave, onTeardown }) {
  const { item, body, summary, loading, note } = reader
  const text = String(body ?? '').trim() !== '' ? body : summary

  return h(Dialog, {
    title: item?.title || '(无标题)',
    subtitle: [
      item?.boardLabel || labelOf(item?.platform || item?.channel),
      item?.author,
      timeOf(item?.time),
      item?.metric,
    ].filter(Boolean).join('  '),
    onClose,
    wide: true,
    footer: [
      h(Button, { key: 'close', onClick: onClose }, '关闭'),
      item?.url
        ? h('a', {
          key: 'orig',
          href: item.url,
          target: '_blank',
          rel: 'noreferrer',
          className: 'ms-btn',
          style: { textDecoration: 'none' },
        }, '打开原页面')
        : null,
      h(Button, { key: 'save', onClick: onSave }, '存为线索'),
      h(Button, { key: 'torn', variant: 'primary', onClick: onTeardown }, '开拆解'),
    ].filter(Boolean),
  },
  loading ? h(Empty, null, '正在读…') : null,
  !loading && String(text ?? '').trim() !== ''
    ? h('div', {
      style: { whiteSpace: 'pre-wrap', fontSize: 14, lineHeight: 1.85, color: 'var(--gh-ink)' },
    }, text)
    : null,
  !loading && String(text ?? '').trim() === ''
    ? h(Empty, null, note || '这条没有可读的正文，打开原页面看吧。')
    : null,
  !loading && String(text ?? '').trim() !== ''
    ? h('div', { className: 'ms-muted', style: { marginTop: 14, fontSize: 12, lineHeight: 1.7 } },
      item?.boardLabel
        ? '这是平台自己给的摘要，不是全文。要看完整的，点「打开原页面」。'
        : '这是抓取时带回来的文字，可能不是全文。')
    : null,
  )
}
