/**
 * 发现: 今日热点 on top, 搜到这些 below.
 *
 * Two questions, stacked rather than side by side: 今日热点 is what the tool
 * brought you, and it is a reading list — a column. 搜到这些 is what you asked
 * for, and it is a wall of results. Stacking gives each the full width it wants.
 *
 * 今日热点 lives in its own module (`pages/hot.js`) because it is a direct port
 * of lumii's 资讯 feed and reads best beside that original.
 *
 * @module dsh-vyra-media-studio/client/pages/discover
 */

import { createElement as h, useCallback, useEffect, useMemo, useState } from 'react'

import { get, post } from '../api.js'
import { Button, Dialog, Empty, Pill, TextInput } from '../ui/kit.js'
import { HotPage } from './hot.js'

/** A result needs this much text before the page calls it readable. */
const FULL_TEXT_FLOOR = 400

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
 * @param {{ state: object | null, reload: Function, toast: Function, onOpenTeardown: Function }} props
 */
export function DiscoverPage({ state, reload, toast, onOpenTeardown }) {
  const accountId = state?.activeAccountId ?? null

  const [query, setQuery] = useState('')
  const [searching, setSearching] = useState(false)
  const [results, setResults] = useState([])
  const [searchNote, setSearchNote] = useState('')
  /** What the model turned down, so the reader can disagree with it. */
  const [filtered, setFiltered] = useState([])
  const [filterFailed, setFilterFailed] = useState('')
  const [history, setHistory] = useState([])
  const [historyOpen, setHistoryOpen] = useState(false)

  const [reader, setReader] = useState(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => { setHistory(readHistory()) }, [])

  const runSearch = useCallback(async () => {
    const asked = query.trim()
    if (asked === '') return toast('先写一个关键词', true)
    setHistoryOpen(false)
    setHistory(rememberSearch(asked))
    setSearching(true)
    setSearchNote('')
    // Channels are the adapter's knowledge: which platforms can answer is not
    // something this page should duplicate.
    const answer = await post('/discoveries/search', { accountId, query: asked })
    setSearching(false)
    if (!answer?.ok) {
      const reason = (answer?.errors ?? ['没搜到'])[0]
      setSearchNote(reason)
      return toast(reason, true)
    }
    setResults(answer.items ?? [])
    // The model's rejections ride along. A search that silently returns three
    // rows out of nine looks broken; one that says "删了 6 条，因为它们其实
    // 在说别的" is a search the reader can trust or argue with.
    const allFiltered = (answer.results ?? []).flatMap((entry) => entry.filtered ?? [])
    setFiltered(allFiltered)
    setFilterFailed((answer.results ?? []).map((entry) => entry.filterFailed).filter(Boolean)[0] ?? '')
    const saved = (answer.items ?? []).length
    setSearchNote(saved === 0 ? '这次没给出结果，换个词试试' : '')
    if (saved > 0) await reload()
  }, [accountId, query, reload, toast])

  const openReader = useCallback(async (item) => {
    const body = String(item.body ?? '').trim()
    if (body !== '') return setReader({ item, body, loading: false })
    setReader({ item, body: '', loading: true })
    const answer = item.url
      ? await post('/discoveries/read', { accountId, url: item.url, platform: item.platform }).catch(() => undefined)
      : undefined
    setReader({
      item: answer?.item ?? item,
      body: String(answer?.item?.body ?? '').trim(),
      loading: false,
      note: answer?.ok === false ? (answer.errors ?? ['这个平台读不出来'])[0] : '',
    })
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
      excerpt: String(item.body ?? '').slice(0, 200),
      body: item.body ?? '',
      platform: item.platform || item.channel,
    })
    setBusy(false)
    if (!answer?.ok) return toast((answer?.errors ?? ['没存上'])[0], true)
    toast(answer.deduped ? '这条已经在线索里了' : '存好了')
    await reload()
  }, [accountId, reload, toast])

  const tally = useMemo(() => {
    const full = results.filter((item) => String(item.body ?? '').length >= FULL_TEXT_FLOOR).length
    // A search for a product name comes back almost entirely from one place:
    // Exa reads "闲鱼自动客服" as a thing that exists on GitHub. Saying so beats
    // silently rewriting the query, which would be the plugin deciding what the
    // user meant.
    const sameHost = results.length >= 3
      ? Object.entries(results.reduce((counts, item) => {
        const host = hostOf(item.url).split('.').slice(-2).join('.')
        counts[host] = (counts[host] ?? 0) + 1
        return counts
      }, {})).sort((a, b) => b[1] - a[1])[0]
      : undefined
    return {
      total: results.length,
      full,
      dominant: sameHost && sameHost[1] >= Math.ceil(results.length * 0.8) ? sameHost[0] : '',
    }
  }, [results])

  if (!accountId) return null

  return h('div', { className: 'ms-page' },
    // ── 今日热点 ────────────────────────────────────────────────────────
    h(HotPage, { state, reload, toast, onOpenTeardown }),

    // ── 搜索 ────────────────────────────────────────────────────────────
    h('div', { style: { position: 'relative', marginTop: 26 } },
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
          }, term)))
        : null,
    ),
    searchNote
      ? h('div', { className: 'ms-muted', style: { marginTop: 8, fontSize: 12.5 } }, searchNote)
      : null,
    tally.dominant
      ? h('div', { className: 'ms-muted', style: { marginTop: 8, fontSize: 12.5, lineHeight: 1.7 } },
        `这次搜到的基本都来自 ${tally.dominant}。想看到别的来源，在关键词后面补一个意图词试试，`
        + '比如「怎么做」「踩坑」「案例」。')
      : null,
    // 筛掉了什么，为什么。能让人反驳的过滤才叫过滤。
    filtered.length > 0
      ? h('details', { className: 'ms-filtered' },
        h('summary', null, `AI 筛掉了 ${filtered.length} 条跟这次要的不相关的`),
        filtered.map((entry, index) => h('div', { key: index, className: 'ms-filteredrow' },
          h('span', { className: 'ms-filteredtitle' }, entry.title),
          entry.why ? h('span', { className: 'ms-muted' }, entry.why) : null)))
      : null,
    filterFailed
      ? h('div', { className: 'ms-muted', style: { marginTop: 8, fontSize: 12.5 } },
        `这次没跑 AI 筛选（${filterFailed}），下面是搜到的全部。`)
      : null,

    // ── 搜到这些 ────────────────────────────────────────────────────────
    h('section', { style: { marginTop: 20 } },
      h('div', { className: 'ms-panehead', style: { marginBottom: 10 } },
        h('h2', null, '搜到这些'),
        h('span', { className: 'ms-muted', style: { fontSize: 12, flex: 'none' } },
          tally.total > 0 ? `${tally.total} 条（${tally.full} 条能直接读）` : '')),
      results.length === 0
        ? h(Empty, null, '还没搜。上面写一个关键词，或者先看上面的今日热点。')
        : h('div', { className: 'ms-cardgrid' }, results.map((item) => {
          const body = String(item.body ?? '')
          const full = body.length >= FULL_TEXT_FLOOR
          return h('article', {
            key: item.id,
            className: 'ms-card',
            tabIndex: 0,
            role: 'button',
            onClick: () => openReader(item),
            onKeyDown: (event) => {
              if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); openReader(item) }
            },
          },
          h('div', { className: 'ms-cardmeta' },
            h(Pill, null, labelOf(item.platform || item.channel)),
            h(Pill, { tone: full ? 'ok' : 'warn' }, full ? '有全文' : '只有摘要')),
          h('div', { className: 'ms-cardtitle' }, item.title || '(无标题)'),
          h('div', { className: 'ms-cardtext' }, body.slice(0, 200) || '这条没有正文，只有标题'),
          h('div', { className: 'ms-cardfoot' },
            h('span', { className: 'ms-muted', style: { fontSize: 11.5 } },
              `${hostOf(item.url)}  ${body.length} 字`),
            h(Button, { small: true, disabled: busy, onClick: (event) => {
              event.stopPropagation()
              saveAsLead(item)
            } }, '存为线索')),
          )
        })),
    ),

    reader ? h(ReaderDialog, {
      reader,
      onClose: () => setReader(null),
      onTeardown: () => { const item = reader.item; setReader(null); openTeardown(item) },
    }) : null,
  )
}

/**
 * The full-screen reader for a search result.
 *
 * One thing it must not do is present a two-sentence snippet as if it were the
 * article. A thin result gets an explicit line saying so and a way to the
 * original page.
 */
function ReaderDialog({ reader, onClose, onTeardown }) {
  const { item, body, loading, note } = reader
  const full = String(body ?? '').length >= FULL_TEXT_FLOOR

  return h(Dialog, {
    title: item?.title || '(无标题)',
    subtitle: [labelOf(item?.platform || item?.channel), hostOf(item?.url), item?.author]
      .filter(Boolean).join('  '),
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
      h(Button, { key: 'torn', variant: 'primary', onClick: onTeardown }, '开拆解'),
    ].filter(Boolean),
  },
  loading ? h(Empty, null, '正在读…') : null,
  !loading && !full && String(body ?? '').trim() !== ''
    ? h('div', {
      style: {
        padding: '10px 14px', marginBottom: 12, borderRadius: 'var(--gh-radius-input)',
        background: 'var(--gh-sand-soft)', color: 'var(--gh-warn)', fontSize: 13, lineHeight: 1.6,
      },
    }, '这个来源只给了摘要，没有正文。想读完整的，点下面「打开原页面」。')
    : null,
  !loading && String(body ?? '').trim() !== ''
    ? h('div', {
      style: { whiteSpace: 'pre-wrap', fontSize: 14, lineHeight: 1.85, color: 'var(--gh-ink)' },
    }, body)
    : null,
  !loading && String(body ?? '').trim() === ''
    ? h(Empty, null, note || '这条没有正文可以读，打开原页面看吧。')
    : null,
  )
}
