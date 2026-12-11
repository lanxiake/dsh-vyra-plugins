/**
 * 今日热点: one card, one round at a time.
 *
 * A port of lumii's 资讯 feed, kept close to it on purpose — the layout was
 * arrived at by using it, and the reasons it is shaped this way are worth
 * keeping:
 *
 *  - **按期（round）渲染，不是一条流水。** A flat list merges several days into
 *    a column with no visible boundary, so "what came in today" stops being
 *    answerable. Per round, the newest is expanded and the rest collapse to a
 *    header carrying time, source, count and the round's own summary.
 *  - **每期有自己的综述。** One shared summary written over the last one means
 *    losing what an earlier round said. Each round keeps its own.
 *  - **卡片是序号 + 标题 + 摘要 + 来源 + 查看原文。** The index is what makes a
 *    card findable when you want to talk about "第三条".
 *
 * Differences from lumii, and why:
 *  - The card's click **reveals the full summary in place** instead of jumping to
 *    a chat. This plugin's chat is a side panel, and a reader who wanted to read
 *    a summary should not lose the list to do it.
 *  - 存为线索 / 开拆解 are attached to each card, because those are the only
 *    reasons this feed exists inside a decision-making tool.
 *
 * @module dsh-vyra-media-studio/client/pages/hot
 */

import { createElement as h, useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { get, post } from '../api.js'
import { Button, Empty } from '../ui/kit.js'

/** How many rounds one page holds. A round is a dozen items, so this is ~1.5 screens. */
const PAGE_SIZE = 5

/** Pulling more rounds stops here, so a long history cannot become a slow page. */
const MAX_ROUNDS = 60

/** What produced a round. */
const SOURCE_LABELS = {
  cron: '定时推送',
  manual: '手动',
  agent: '对话里推的',
}

/**
 * The round's time label: `今天 14:00`, `昨天 09:30`, `12 月 8 日 08:00`.
 *
 * A round is a reading unit, so "3 小时前" would hide the thing it is meant to
 * answer: how many rounds came in today.
 */
function roundLabel(iso) {
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return '未知时间'
  const clock = `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`
  const startOfDay = (value) => new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime()
  const days = Math.round((startOfDay(new Date()) - startOfDay(at)) / 86_400_000)
  if (days <= 0) return `今天 ${clock}`
  if (days === 1) return `昨天 ${clock}`
  if (days < 7) return `${days} 天前 ${clock}`
  return `${at.getMonth() + 1} 月 ${at.getDate()} 日 ${clock}`
}

/** `刚刚` / `14 分钟前` / `3 小时前`, for the header's freshness tag. */
function agoLabel(iso) {
  const at = new Date(iso).getTime()
  if (!Number.isFinite(at)) return ''
  const diff = Date.now() - at
  if (diff < 60_000) return '刚刚'
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`
  return `${Math.floor(diff / 86_400_000)} 天前`
}

/** The host an item points at, which is what fits on a card. */
function hostOf(url) {
  try {
    return new URL(String(url)).hostname.replace(/^www\./u, '')
  } catch {
    return ''
  }
}

/**
 * @param {{ state: object | null, reload: Function, toast: Function, onOpenTeardown: Function }} props
 */
export function HotPage({ state, reload, toast, onOpenTeardown }) {
  const accountId = state?.activeAccountId ?? null

  const [rounds, setRounds] = useState([])
  const [updatedAt, setUpdatedAt] = useState('')
  const [totals, setTotals] = useState({ rounds: 0, items: 0 })
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState('')
  /** Rounds the reader collapsed or opened by hand. Default: only the newest open. */
  const [collapsed, setCollapsed] = useState({})
  /** The item whose full summary is showing, keyed `${roundId}:${index}`. */
  const [opened, setOpened] = useState('')
  const [busy, setBusy] = useState(false)

  const cursor = useRef(null)
  const loadingMoreRef = useRef(false)
  const sentinel = useRef(null)

  /** First screen. */
  const load = useCallback(async () => {
    if (!accountId) return
    setLoading(true)
    setError('')
    const answer = await get(`/feed?accountId=${encodeURIComponent(accountId)}&limit=${PAGE_SIZE}`)
    setLoading(false)
    if (!answer?.ok) {
      setError((answer?.errors ?? ['读不出来'])[0])
      return
    }
    setRounds(answer.rounds ?? [])
    setUpdatedAt(answer.updatedAt ?? '')
    setTotals({ rounds: answer.totalRounds ?? 0, items: answer.totalItems ?? 0 })
    setHasMore(Boolean(answer.hasMore))
    cursor.current = answer.nextCursor ?? null
  }, [accountId])

  useEffect(() => { load() }, [load])

  /** Older rounds, when the sentinel below the list comes into view. */
  const loadMore = useCallback(async () => {
    if (loadingMoreRef.current || !hasMore || !cursor.current || rounds.length >= MAX_ROUNDS) return
    loadingMoreRef.current = true
    setLoadingMore(true)
    const answer = await get(`/feed?accountId=${encodeURIComponent(accountId)}&limit=${PAGE_SIZE}&before=${encodeURIComponent(cursor.current)}`)
    loadingMoreRef.current = false
    setLoadingMore(false)
    if (!answer?.ok) {
      setError((answer?.errors ?? ['加载更早的期失败'])[0])
      return
    }
    setRounds((previous) => {
      const seen = new Set(previous.map((round) => round.id))
      return [...previous, ...(answer.rounds ?? []).filter((round) => !seen.has(round.id))]
    })
    setHasMore(Boolean(answer.hasMore))
    cursor.current = answer.nextCursor ?? null
  }, [accountId, hasMore, rounds.length])

  useEffect(() => {
    const node = sentinel.current
    if (!node || typeof IntersectionObserver !== 'function') return undefined
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) loadMore()
    }, { rootMargin: '120px' })
    observer.observe(node)
    return () => observer.disconnect()
  }, [loadMore])

  /**
   * Ask for a round now.
   *
   * The round is a real agent turn — it searches, picks, and writes — so this
   * does not wait for it. It says where the work is happening and reloads the
   * list, because a round that finished quickly will already be there.
   */
  const refresh = useCallback(async () => {
    setRefreshing(true)
    setError('')
    const answer = await post('/feed/refresh', { accountId })
    setRefreshing(false)
    if (!answer?.ok) {
      setError((answer?.errors ?? ['没能让 Agent 开跑'])[0])
      return
    }
    toast('已经让 Agent 去抓了，跑完会出现在这里')
    await load()
    await reload()
  }, [accountId, load, reload, toast])

  const toggleRound = useCallback((id, isOpen) => {
    setCollapsed((previous) => ({ ...previous, [id]: isOpen }))
  }, [])

  const saveAsLead = useCallback(async (item) => {
    setBusy(true)
    const answer = await post('/discoveries', {
      accountId,
      title: item.title,
      url: item.href ?? '',
      excerpt: String(item.summary ?? '').slice(0, 200),
      platform: item.source ?? '',
    })
    setBusy(false)
    if (!answer?.ok) return toast((answer?.errors ?? ['没存上'])[0], true)
    toast(answer.deduped ? '这条已经在线索里了' : '存好了')
    await reload()
  }, [accountId, reload, toast])

  const openTeardown = useCallback(async (item) => {
    setBusy(true)
    // A teardown starts from a stored lead, so the item has to land in the feed
    // first. `upsert` dedupes by URL, so a card opened twice is one lead.
    const saved = await post('/discoveries', {
      accountId,
      title: item.title,
      url: item.href ?? '',
      excerpt: String(item.summary ?? '').slice(0, 200),
      platform: item.source ?? '',
    })
    if (!saved?.ok) {
      setBusy(false)
      return toast((saved?.errors ?? ['没存上'])[0], true)
    }
    const answer = await post('/teardowns', { accountId, discoveryId: saved.item.id })
    setBusy(false)
    if (!answer?.ok) return toast((answer?.errors ?? ['开拆解失败'])[0], true)
    onOpenTeardown?.(answer.item)
  }, [accountId, onOpenTeardown, toast])

  const headTag = useMemo(() => {
    if (totals.rounds === 0) return '还没抓过'
    return `${totals.rounds} 期 · ${totals.items} 条 · 更新于 ${agoLabel(updatedAt)}`
  }, [totals, updatedAt])

  if (!accountId) return null

  return h('div', { className: 'ms-hot' },
    h('div', { className: 'ms-hothead' },
      h('span', { className: 'ms-hoticon', 'aria-hidden': 'true' }, '◈'),
      h('span', { className: 'ms-hottitle' }, '今日热点'),
      h('span', { className: 'ms-hottag' }, headTag),
      h('div', { className: 'ms-hotactions' },
        h(Button, {
          small: true,
          onClick: refresh,
          disabled: refreshing,
          title: '让 Agent 立刻抓一轮',
        }, refreshing ? '已派出…' : '刷新'),
      ),
    ),

    error ? h('div', { className: 'ms-hoterror' }, error) : null,

    loading
      ? h(Empty, null, '正在读…')
      : rounds.length === 0
        ? h('div', { className: 'ms-hotempty' },
          '还没有内容。点右上角「刷新」让 Agent 抓一轮，'
          + '或者在设置里建一条每天跑的任务，它到点自己会填上。')
        : h('div', { className: 'ms-hotscroll' },
          rounds.map((round, index) => {
            const manual = collapsed[round.id]
            const isOpen = manual === undefined ? index === 0 : !manual
            return h('section', { key: round.id, className: 'ms-round' },
              h('button', {
                type: 'button',
                className: 'ms-roundhead',
                onClick: () => toggleRound(round.id, isOpen),
                'aria-expanded': isOpen,
              },
              h('span', { className: 'ms-roundcaret', 'aria-hidden': 'true' }, isOpen ? '▾' : '▸'),
              h('span', { className: 'ms-roundtime' }, roundLabel(round.at)),
              h('span', { className: 'ms-roundsource' }, SOURCE_LABELS[round.source] ?? round.source),
              h('span', { className: 'ms-roundcount' }, `${round.items?.length ?? 0} 条`),
              index === 0 ? h('span', { className: 'ms-roundlatest' }, '最新') : null),

              round.summary
                ? h('div', { className: 'ms-roundsummary' },
                  h('span', { className: 'ms-roundspark', 'aria-hidden': 'true' }, '✦'),
                  h('span', null, round.summary))
                : null,

              isOpen
                ? h('div', { className: 'ms-hotgrid' }, (round.items ?? []).map((item, itemIndex) => {
                  const key = `${round.id}:${itemIndex}`
                  const full = opened === key
                  return h('article', { key, className: 'ms-hotcard' },
                    h('button', {
                      type: 'button',
                      className: 'ms-hotbody',
                      onClick: () => setOpened(full ? '' : key),
                      title: full ? '收起摘要' : '展开完整摘要',
                    },
                    h('span', { className: 'ms-hotidx', 'aria-hidden': 'true' },
                      String(itemIndex + 1).padStart(2, '0')),
                    h('span', { className: 'ms-hotmain' },
                      h('span', { className: 'ms-hottitletext' }, item.title),
                      item.summary
                        ? h('span', { className: full ? 'ms-hotexcerpt ms-open' : 'ms-hotexcerpt' },
                          item.summary)
                        : h('span', { className: 'ms-hotexcerpt ms-hotemptytext' }, '这条没有摘要')),
                    ),
                    h('span', { className: 'ms-hotfoot' },
                      item.source ? h('span', { className: 'ms-hotsource' }, item.source) : null,
                      h('button', {
                        type: 'button',
                        className: 'ms-hotmini',
                        disabled: busy,
                        onClick: (event) => { event.stopPropagation(); saveAsLead(item) },
                      }, '存为线索'),
                      h('button', {
                        type: 'button',
                        className: 'ms-hotmini',
                        disabled: busy,
                        onClick: (event) => { event.stopPropagation(); openTeardown(item) },
                      }, '开拆解'),
                      item.href
                        ? h('a', {
                          className: 'ms-hotopen',
                          href: item.href,
                          target: '_blank',
                          rel: 'noreferrer',
                          title: hostOf(item.href) ? `在浏览器打开 ${hostOf(item.href)}` : '在浏览器打开原文',
                          onClick: (event) => event.stopPropagation(),
                        }, '查看原文')
                        : null),
                    )
                }))
                : null,
            )
          }),
          hasMore || loadingMore
            ? h('div', { ref: sentinel, className: 'ms-hotsentinel' }, loadingMore ? '加载更早的…' : '')
            : null,
        ),
  )
}
