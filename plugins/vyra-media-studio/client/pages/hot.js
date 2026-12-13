/**
 * 今日热点 — 直接移植自 lumii 的 `NewsFeed/index.tsx`.
 *
 * Kept line-for-line where the reasons still hold:
 *
 *  - **按期渲染. 最新一期展开, 更早的折叠**. A flat list merges days into one
 *    column with no visible boundary, so "今天推了什么" stops being answerable.
 *  - **每期自己的综述**. One shared summary written over the last means the
 *    previous round's summary is gone.
 *  - **序号 + 标题 + 摘要 + 来源 + 查看原文**. The index is what makes a card
 *    findable when you want to say "第三条".
 *  - **触底加载更早的期**, capped at {@link MAX_ROUNDS}.
 *  - **标题是固定产品名**, not the feed's own title, which the model writes and
 *    therefore drifts.
 *
 * Two things differ, both forced by this host:
 *  - lumii's card click prefills a chat draft. This plugin's chat is a side
 *    panel, so the same click would lose the list. Tapping a card reveals the
 *    full summary in place instead.
 *  - 存为线索 / 开拆解 are attached to each card: that is why this feed lives
 *    inside a decision tool rather than a news reader.
 *
 * @module dsh-vyra-media-studio/client/pages/hot
 */

import { createElement as h, useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { get, post } from '../api.js'
import { Empty } from '../ui/kit.js'

/** 每页拉几期（一期十几条，5 期约一屏半）。同 lumii 的 BATCH_PAGE_SIZE。 */
const BATCH_PAGE_SIZE = 5

/** 滑动分页上限：最多展示这么多期。同 lumii 的 MAX_BATCHES。 */
const MAX_BATCHES = 60

/**
 * 面板标题取固定产品名。lumii 在这里写死「AI 情报站」，理由同一句话：
 * 标题是 Agent 每轮自己写进库的，会随提示词和模型漂移，产品名不该由模型决定。
 */
const FEED_TITLE = '今日热点'

/** 期的来源标签。同 lumii 的 SOURCE_LABELS。 */
const SOURCE_LABELS = {
  agent: '热点推送',
  cron: '定时推送',
  manual: '手动',
}

function formatWhen(ts) {
  if (!ts) return ''
  const diff = Date.now() - ts
  if (diff < 3_600_000) return `${Math.max(1, Math.floor(diff / 60_000))} 分钟前`
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`
  return `${Math.floor(diff / 86_400_000)} 天前`
}

/**
 * 期的时间标签：「今天 14:00」「昨天 09:30」「9 月 12 日 08:00」。
 * 期是人的阅读单位，显示成「3 小时前」会让「今天推了几期」看不出来。
 */
function batchLabel(iso) {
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

/** The host an item points at, for the link's tooltip. */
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

  const [updatedAt, setUpdatedAt] = useState(undefined)
  const [batches, setBatches] = useState([])
  const [totalItems, setTotalItems] = useState(0)
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  /** A round is in flight and being followed. */
  const [watching, setWatching] = useState(false)
  const [startedAt, setStartedAt] = useState(0)
  const [elapsed, setElapsed] = useState(0)
  const [error, setError] = useState('')
  /** 手动折叠/展开过的期（默认只展开最新一期） */
  const [collapsedOverride, setCollapsedOverride] = useState({})
  /** The item whose full summary is showing, keyed `${batchId}:${index}`. */
  const [opened, setOpened] = useState('')
  const [busy, setBusy] = useState(false)
  /** 触发「整页重置」：抓取后必须从第一期重新拉，否则游标错位。 */
  const [resetToken, setResetToken] = useState(0)

  const cursorRef = useRef(null)
  const loadingMoreRef = useRef(false)
  const sentinelRef = useRef(null)

  const loadPage = useCallback(
    async (before) => {
      if (!accountId) return { rounds: [], nextCursor: null, updatedAt: '', totalItems: 0 }
      const query = `accountId=${encodeURIComponent(accountId)}&limit=${BATCH_PAGE_SIZE}`
        + (before ? `&before=${encodeURIComponent(before)}` : '')
      const answer = await get(`/feed?${query}`)
      if (!answer?.ok) throw new Error((answer?.errors ?? ['读不出来'])[0])
      return answer
    },
    [accountId],
  )

  // 首屏 / 重置后加载
  useEffect(() => {
    let cancelled = false
    void (async () => {
      setLoading(true)
      setError('')
      try {
        const page = await loadPage(null)
        if (cancelled) return
        setUpdatedAt(page.updatedAt ? Date.parse(page.updatedAt) : undefined)
        setBatches(page.rounds ?? [])
        setTotalItems(page.totalItems ?? 0)
        cursorRef.current = page.nextCursor ?? null
        setHasMore(Boolean(page.hasMore))
      } catch (err) {
        if (!cancelled) setError(err?.message ?? '读取失败')
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => { cancelled = true }
  }, [loadPage, resetToken])

  // 触底加载更早的期
  useEffect(() => {
    const node = sentinelRef.current
    if (!node || typeof IntersectionObserver !== 'function') return undefined
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return
      if (loadingMoreRef.current) return
      if (!hasMore || batches.length >= MAX_BATCHES) return
      loadingMoreRef.current = true
      setLoadingMore(true)
      void loadPage(cursorRef.current)
        .then((page) => {
          setBatches((previous) => {
            const seen = new Set(previous.map((batch) => batch.id))
            return [...previous, ...(page.rounds ?? []).filter((batch) => !seen.has(batch.id))]
          })
          setTotalItems(page.totalItems ?? 0)
          cursorRef.current = page.nextCursor ?? null
          setHasMore(Boolean(page.hasMore))
        })
        .catch((err) => setError(err?.message ?? '加载更多失败'))
        .finally(() => {
          loadingMoreRef.current = false
          setLoadingMore(false)
        })
    }, { root: null, rootMargin: '120px' })
    observer.observe(node)
    return () => observer.disconnect()
  }, [hasMore, batches.length, loadPage])

  const refresh = useCallback(async () => {
    setRefreshing(true)
    setError('')
    try {
      const answer = await post('/feed/refresh', { accountId })
      if (!answer?.ok) throw new Error((answer?.errors ?? ['没能让 Agent 开跑'])[0])
      // The round is a real agent turn and takes minutes, so it is polled rather
      // than awaited: holding the button in a spin for two minutes is what makes
      // a page look hung.
      setWatching(true)
      setStartedAt(Date.now())
    } catch (err) {
      setError(err?.message ?? '抓取失败')
      setRefreshing(false)
    }
  }, [accountId])

  /**
   * Follow the round to its end.
   *
   * Polls `/feed/status` while the agent's turn is running, then reloads once so
   * the new 期 appears. A run that finishes without writing anything says so
   * instead of silently leaving the list unchanged.
   */
  useEffect(() => {
    if (!watching) return undefined
    let stopped = false
    let timer
    const tick = async () => {
      if (stopped) return
      // A round that never announces itself must not poll forever.
      const waited = Date.now() - startedAt
      if (waited > 15 * 60_000) {
        setWatching(false)
        setRefreshing(false)
        setError('等了一刻钟还没结束。去会话列表看看那一轮卡在哪了')
        return
      }
      let status
      try {
        status = await get(`/feed/status?accountId=${encodeURIComponent(accountId)}`)
      } catch {
        timer = setTimeout(tick, 3000)
        return
      }
      if (stopped) return
      if (status?.ok && status.running) {
        setElapsed(Math.floor(waited / 1000))
        timer = setTimeout(tick, 2500)
        return
      }
      // Finished: reload whatever it wrote.
      setWatching(false)
      setRefreshing(false)
      setElapsed(0)
      setBatches([])
      setHasMore(false)
      cursorRef.current = null
      setResetToken((token) => token + 1)
      if (status?.lastRoundAt && Date.parse(status.lastRoundAt) < startedAt - 5000) {
        setError('这一轮跑完了，但没写进任何内容。去会话列表看看它卡在哪了')
      }
    }
    void tick()
    return () => { stopped = true; clearTimeout(timer) }
  }, [watching, startedAt, accountId])

  const toggleBatch = useCallback((id, currentlyExpanded) => {
    setCollapsedOverride((previous) => ({ ...previous, [id]: currentlyExpanded }))
  }, [])

  /** 最新一期默认展开，其余默认折叠 */
  const isExpanded = useCallback((batchId, index) => {
    const override = collapsedOverride[batchId]
    return override === undefined ? index === 0 : !override
  }, [collapsedOverride])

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
    // A teardown starts from a stored lead, so the item lands in the feed first.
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
    if (watching) {
      const waited = elapsed < 60 ? `${elapsed} 秒` : `${Math.floor(elapsed / 60)} 分 ${elapsed % 60} 秒`
      return `正在抓取，已跑了 ${waited}`
    }
    if (!updatedAt) return '尚未抓取'
    return `${batches.length} 期 · ${totalItems} 条 · 更新于 ${formatWhen(updatedAt)}`
  }, [watching, elapsed, batches.length, totalItems, updatedAt])

  if (!accountId) return null

  return h('div', { className: 'ms-hot' },
    h('div', { className: 'ms-hothead' },
      h('span', { className: watching ? 'ms-hoticon ms-hoticon-live' : 'ms-hoticon', 'aria-hidden': 'true' }, '◈'),
      h('span', { className: 'ms-hottitle' }, FEED_TITLE),
      h('span', { className: watching ? 'ms-hottag ms-hottag-live' : 'ms-hottag' }, headTag),
      h('div', { className: 'ms-hotactions' },
        h('button', {
          type: 'button',
          className: 'ms-hotrefresh',
          onClick: () => void refresh(),
          disabled: refreshing,
          title: watching ? 'Agent 正在抓，等它跑完' : '立即让 Agent 抓一轮',
          'aria-label': watching ? '正在抓取' : '立即让 Agent 抓一轮',
        }, refreshing ? '…' : '↻')),
    ),

    // The bar, not a spinner: a round takes minutes, and a number that keeps
    // moving is the difference between "working" and "hung".
    watching
      ? h('div', { className: 'ms-hotprogress', role: 'progressbar', 'aria-label': '抓取进度' },
        h('i', null),
        h('span', null, 'Agent 正在搜索、挑选并写入。这一轮是真实的对话，跑完会自动刷新。'))
      : null,

    error ? h('div', { className: 'ms-hoterror' }, error) : null,

    loading
      ? h('div', { className: 'ms-hotempty' }, '正在读取…')
      : batches.length === 0
        ? h('div', { className: 'ms-hotempty' }, watching
          ? '第一轮正在跑，抓完会直接出现在这里。'
          : '还没有内容。点右上角刷新让 Agent 抓一轮，或者建一条每天跑的任务，它到点自己会填上。')
        : h('div', { className: 'ms-hotscroll' },
          batches.map((batch, index) => {
            const expanded = isExpanded(batch.id, index)
            return h('section', { key: batch.id, className: 'ms-batch' },
              h('button', {
                type: 'button',
                className: 'ms-batchhead',
                onClick: () => toggleBatch(batch.id, expanded),
                'aria-expanded': expanded,
              },
              h('span', { className: 'ms-batchcaret', 'aria-hidden': 'true' }, expanded ? '▾' : '▸'),
              h('span', { className: 'ms-batchtime' }, batchLabel(batch.at)),
              h('span', { className: 'ms-batchsource' }, SOURCE_LABELS[batch.source] ?? batch.source),
              h('span', { className: 'ms-batchcount' }, `${batch.items?.length ?? 0} 条`),
              index === 0 ? h('span', { className: 'ms-batchlatest' }, '最新') : null),

              batch.summary
                ? h('div', { className: 'ms-batchsummary', title: batch.summary },
                  h('span', { className: 'ms-batchspark', 'aria-hidden': 'true' }, '✦'),
                  h('span', null, batch.summary))
                : null,

              expanded
                ? h('div', { className: 'ms-hotgrid' }, (batch.items ?? []).map((item, itemIndex) => {
                  const key = `${batch.id}:${itemIndex}`
                  const full = opened === key
                  return h('div', { key, className: 'ms-hotcard' },
                    h('button', {
                      type: 'button',
                      className: 'ms-hotcardbody',
                      onClick: () => setOpened(full ? '' : key),
                      title: full ? '收起摘要' : '展开完整摘要',
                    },
                    h('span', { className: 'ms-hotidx', 'aria-hidden': 'true' },
                      String(itemIndex + 1).padStart(2, '0')),
                    h('span', { className: 'ms-hotmain' },
                      h('span', { className: 'ms-hotcardtitle' }, item.title),
                      item.summary
                        ? h('span', { className: full ? 'ms-hotexcerpt ms-open' : 'ms-hotexcerpt' },
                          item.summary)
                        : h('span', { className: 'ms-hotexcerpt ms-hotnono' }, '这条没有摘要')),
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
            ? h('div', { ref: sentinelRef, className: 'ms-hotsentinel' },
              loadingMore ? '加载更早的推送…' : '')
            : null,
        ),
  )
}
