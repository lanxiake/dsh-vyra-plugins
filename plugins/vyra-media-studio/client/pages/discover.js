/**
 * The discovery page: two collapsible card sections.
 *
 * The page answers two different questions, and giving each its own section is
 * the whole design:
 *
 *  1. **今天什么在热** — no keyword, because the question is "what is happening"
 *     rather than "find me this". Boards come from `lib/trends.js`, which reads
 *     the ones that answer without a login.
 *  2. **搜到这些** — a keyword goes to `agent-reach web search`, which returns
 *     the page text along with the link. That text is the point: a result that
 *     already carries its body can be read in place, and one that carries only
 *     two sentences says so instead of pretending.
 *
 * Both sections collapse. The boards are context you glance at and the articles
 * are what you came for, so either one can be put away to give the page to the
 * other.
 *
 * What is deliberately gone: the eight-source multi-select, the AI word splitter,
 * and the separate paste box. Each was a step between wanting a topic and seeing
 * one, and the last two did not earn their keep.
 *
 * @module dsh-vyra-media-studio/client/pages/discover
 */

import { createElement as h, useCallback, useEffect, useMemo, useState } from 'react'

import { get, post } from '../api.js'
import { Button, Dialog, Empty, Pill, TextInput } from '../ui/kit.js'

/**
 * The platforms worth offering.
 *
 * `web` is the honest default: it is the only channel that returns a full body
 * for most pages. The video platforms are listed because a title plus a link is
 * still a usable lead — they are just marked so the page can say what it has.
 */
const SOURCES = [
  { value: 'web', label: '全网', body: true },
  { value: 'bilibili', label: 'B站', body: false },
  { value: 'v2ex', label: 'V2EX', body: true },
  { value: 'github', label: 'GitHub', body: true },
]

/** A result needs this much text before the page calls it readable. */
const FULL_TEXT_FLOOR = 400

/** The platform name for a result, from the channel it came back on. */
const LABEL = {
  web: '网页',
  bilibili: 'B站',
  v2ex: 'V2EX',
  github: 'GitHub',
  xiaohongshu: '小红书',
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

/**
 * @param {{ state: object | null, reload: Function, toast: Function, onOpenTeardown: Function }} props
 */
export function DiscoverPage({ state, reload, toast, onOpenTeardown }) {
  const accountId = state?.activeAccountId ?? null

  const [query, setQuery] = useState('')
  const [source, setSource] = useState('web')
  const [searching, setSearching] = useState(false)
  const [results, setResults] = useState([])
  const [searchNote, setSearchNote] = useState('')

  const [boards, setBoards] = useState([])
  const [boardsLoading, setBoardsLoading] = useState(true)
  const [boardsNote, setBoardsNote] = useState('')

  const [hotOpen, setHotOpen] = useState(true)
  const [articlesOpen, setArticlesOpen] = useState(true)

  const [reader, setReader] = useState(null)
  const [busy, setBusy] = useState(false)

  // ── boards ─────────────────────────────────────────────────────────────
  const loadBoards = useCallback(async () => {
    setBoardsLoading(true)
    const answer = await get('/trends')
    setBoardsLoading(false)
    if (!answer?.ok) {
      setBoardsNote('热榜这会儿读不出来，稍后再试')
      return
    }
    setBoards(answer.boards ?? [])
    const broken = (answer.boards ?? []).filter((board) => !board.ok)
    setBoardsNote(broken.length > 0
      ? broken.map((board) => `${board.label} 没读出来：${board.reason}`).join('；')
      : '')
  }, [])

  useEffect(() => { loadBoards() }, [loadBoards])

  // ── search ─────────────────────────────────────────────────────────────
  const runSearch = useCallback(async () => {
    const asked = query.trim()
    if (asked === '') return toast('先写一个关键词', true)
    setSearching(true)
    setSearchNote('')
    const answer = await post('/discoveries/search', {
      accountId,
      query: asked,
      channels: [source],
    })
    setSearching(false)
    if (!answer?.ok) {
      const reason = (answer?.errors ?? ['没搜到'])[0]
      setSearchNote(reason)
      return toast(reason, true)
    }
    setResults(answer.items ?? [])
    setArticlesOpen(true)
    const saved = (answer.items ?? []).length
    setSearchNote(saved === 0 ? '这个平台没给出结果，换个词或换个平台试试' : '')
    if (saved > 0) await reload()
  }, [accountId, query, reload, source, toast])

  // ── reader ─────────────────────────────────────────────────────────────
  const openReader = useCallback(async (item) => {
    const body = String(item.body ?? '').trim()
    if (body !== '') return setReader({ item, body })
    // Nothing stored yet: try to read the page. The result may still be thin —
    // a video page has no article text — and the dialog says so.
    setReader({ item, body: '', loading: true })
    const answer = item.url
      ? await post('/discoveries/read', { accountId, url: item.url, platform: item.platform })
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
    // silently rewriting the user's query, which would be the plugin deciding
    // what they meant.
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
    // ── 搜索 ────────────────────────────────────────────────────────────
    h('div', { className: 'ms-searchbar' },
      h('div', { style: { flex: 1, minWidth: 0 } },
        h(TextInput, {
          value: query,
          onChange: setQuery,
          placeholder: '想找什么？一句话就行，比如「闲鱼虚拟资料怎么起号」',
        })),
      h(Button, { variant: 'primary', onClick: runSearch, disabled: searching },
        searching ? '搜索中…' : '搜索'),
    ),
    h('div', { className: 'ms-chips', style: { marginTop: 10 } },
      h('span', { className: 'ms-muted', style: { fontSize: 12.5 } }, '搜哪里：'),
      SOURCES.map((entry) => h('button', {
        key: entry.value,
        type: 'button',
        className: 'ms-chip',
        'aria-pressed': source === entry.value,
        onClick: () => setSource(entry.value),
      }, entry.label)),
      h('span', { className: 'ms-muted', style: { fontSize: 12, marginLeft: 4 } },
        source === 'web' ? '只有全网这一档能拿到大部分页面的正文' : '这一档可能只给标题和链接'),
    ),
    searchNote
      ? h('div', { className: 'ms-muted', style: { marginTop: 8, fontSize: 12.5 } }, searchNote)
      : null,
    tally.dominant
      ? h('div', {
        className: 'ms-muted',
        style: { marginTop: 8, fontSize: 12.5, lineHeight: 1.7 },
      }, `这次搜到的基本都来自 ${tally.dominant}。想看到别的来源，在关键词后面补一个意图词试试，
         比如「怎么做」「踩坑」「案例」。`)
      : null,

    // ── 热榜 ────────────────────────────────────────────────────────────
    h('section', { className: 'ms-section', 'data-collapsed': hotOpen ? 'false' : 'true', style: { marginTop: 22 } },
      h('button', { type: 'button', className: 'ms-sechead', onClick: () => setHotOpen((open) => !open) },
        // The glyph says the state; a rotation would say it too, but the stylesheet
        // forbids rotating things and swapping a character is the same idea with
        // less machinery.
        h('span', { className: 'ms-chev' }, hotOpen ? '▾' : '▸'),
        h('h2', null, '今天什么在热'),
        h('span', { className: 'ms-count' }, boards.length > 0 ? `${boards.length} 个榜` : ''),
        h('span', { className: 'ms-sechint' }, hotOpen ? '点标题收起' : '点标题展开'),
      ),
      hotOpen
        ? h('div', { className: 'ms-secbody' },
          boardsLoading
            ? h(Empty, null, '正在读热榜…')
            : boards.length === 0
              ? h(Empty, null, boardsNote || '热榜这会儿读不出来')
              : h('div', { className: 'ms-leadgrid' },
                boards.flatMap((board) => (board.items ?? []).map((entry) => h('article', {
                  key: `${board.id}-${entry.rank}`,
                  className: 'ms-lead',
                },
                h('div', { className: 'ms-leadbody' },
                  h('div', { className: 'ms-leadmeta' },
                    h(Pill, null, board.label),
                    h(Pill, { tone: 'warn' }, `#${entry.rank}`),
                  ),
                  h('div', { className: 'ms-leadtitle', style: { cursor: 'default' } }, entry.title),
                  h('div', { className: 'ms-leadwhy' }, entry.metric || entry.author || ''),
                ),
                entry.url
                  ? h('div', { className: 'ms-leadactions' },
                    h('a', {
                      href: entry.url,
                      target: '_blank',
                      rel: 'noreferrer',
                      className: 'ms-btn ms-ghost ms-small',
                      style: { textDecoration: 'none' },
                    }, '打开'))
                  : null,
                )))),
          boardsNote
            ? h('div', { className: 'ms-muted', style: { marginTop: 8, fontSize: 12.5 } }, boardsNote)
            : null,
        )
        : null,
    ),

    // ── 文章 ────────────────────────────────────────────────────────────
    h('section', { className: 'ms-section', 'data-collapsed': articlesOpen ? 'false' : 'true', style: { marginTop: 22 } },
      h('button', { type: 'button', className: 'ms-sechead', onClick: () => setArticlesOpen((open) => !open) },
        h('span', { className: 'ms-chev' }, articlesOpen ? '▾' : '▸'),
        h('h2', null, '搜到这些'),
        h('span', { className: 'ms-count' },
          tally.total > 0 ? `${tally.total} 条（${tally.full} 条能直接读）` : ''),
        h('span', { className: 'ms-sechint' }, articlesOpen ? '点标题收起' : '点标题展开'),
      ),
      articlesOpen
        ? h('div', { className: 'ms-secbody' },
          results.length === 0
            ? h(Empty, null, '还没搜。上面写一个关键词，或者先看看热榜。')
            : h('div', { className: 'ms-leadgrid' }, results.map((item) => {
              const body = String(item.body ?? '')
              const full = body.length >= FULL_TEXT_FLOOR
              return h('article', {
                key: item.id,
                className: 'ms-lead',
                style: { cursor: 'pointer' },
                onClick: () => openReader(item),
              },
              h('div', { className: 'ms-leadbody' },
                h('div', { className: 'ms-leadmeta' },
                  h(Pill, null, labelOf(item.platform || item.channel)),
                  h(Pill, { tone: full ? 'ok' : 'warn' }, full ? '有全文' : '只有摘要'),
                ),
                h('div', { className: 'ms-leadtitle' }, item.title || '(无标题)'),
                h('div', {
                  className: 'ms-leadwhy',
                  style: { display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden' },
                }, body.slice(0, 160) || '（这条没有正文，只有标题）'),
                h('div', { className: 'ms-muted', style: { fontSize: 12, marginTop: 6 } },
                  `${hostOf(item.url)} · ${body.length} 字`),
              ),
              h('div', { className: 'ms-leadactions' },
                h(Button, { small: true, variant: 'primary', onClick: (event) => {
                  event.stopPropagation()
                  openReader(item)
                } }, '读全文'),
                h(Button, { small: true, disabled: busy, onClick: (event) => {
                  event.stopPropagation()
                  saveAsLead(item)
                } }, '存为线索'),
                h(Button, { small: true, onClick: (event) => {
                  event.stopPropagation()
                  openTeardown(item)
                } }, '开拆解'),
              ),
              )
            })),
        )
        : null,
    ),

    reader ? h(ReaderDialog, {
      reader,
      onClose: () => setReader(null),
      onTeardown: () => { const item = reader.item; setReader(null); openTeardown(item) },
    }) : null,
  )
}

/**
 * The full-screen reader.
 *
 * One thing it must not do is present a two-sentence snippet as if it were the
 * article. A thin result gets an explicit line saying so and a way to the
 * original page; a missing body gets the reason the read failed.
 */
function ReaderDialog({ reader, onClose, onTeardown }) {
  const { item, body, loading, note } = reader
  const full = String(body ?? '').length >= FULL_TEXT_FLOOR

  return h(Dialog, {
    title: item?.title || '(无标题)',
    subtitle: [labelOf(item?.platform || item?.channel), hostOf(item?.url), item?.author]
      .filter(Boolean).join(' · '),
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
