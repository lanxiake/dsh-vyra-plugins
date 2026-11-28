// 朋友圈页（`sns`）：**一条按时间倒序的流**——谁发了什么、什么时候、配了几张图。
//
// ## 结构
//
//   SnsPage
//   ├── AccountBar          看的是哪个微信号（共用件）
//   ├── 工具条              好友筛选（`live_sns_usernames`）+ 关键词 + 时间范围（共用件）
//   ├── 一句话说明          已显示 M 条 · 还有更多 / 到底了
//   ├── 「N 条无法解析」    `skipped > 0` 才画（`lib/live/sns.js` 的 `skippedNote`）
//   ├── FeedBody            时间线 / 四种空态（`components/sns-feed.js`）
//   │   └── PostCard        头像 + 昵称 + 时间 + 正文 + 九宫格 + 位置 + 赞 + 评论
//   └── Footer              加载更多（与聊天页「滚到顶部加载更早」同一个节奏，见下）
//
// ## 「加载更多」沿用资源页那一套，不另发明
//
// 序列是**替换**（换好友 / 关键词 / 时间范围 → `offset` 回到 0、整份重查），不是拼接。
// 往下翻靠一个 `offset` 翻页（`api.snsTimeline`），与资源页「一次扫描、按 offset 切页」
// 同一条路；滚动到接近底部**自动**取下一页，同时留一个「加载更多」按钮给键盘 / 读屏用户
// ——两者调的是同一个 `loadMore()`，所以不会各写一套去重与错误处理。
//
// ## 不能踩的线
//
// 1. **失败不许说成「没有朋友圈」**：四种「空」的判定在 `lib/live/sns.js` 的
//    `emptyReason()`，页面只按它画。`db_error`（朋友圈库打不开）与 `env_not_ready`
//    （微信没运行）分开说——用户能做的事不一样。
// 2. **`skipped > 0` 必须说出来**：那些行既不在列表里、也不会出现在别处，不说就只剩
//    「怎么少了几条」。而且整库一条都解析不出来时，**不许**说「没有朋友圈」。
// 3. **「未缓存」不是错误**：朋友圈的图不在本机是常态，占位砖是版式的一部分
//    （`components/media-grid.js`），不弹错误、不画破图。
// 4. **翻页不丢已看到的内容**：`loadMore()` 失败只把原因放在列表末尾，已经看到的帖子一条
//    都不动。
// 5. **筛选条件一变就整份重查**（`offset = 0`）：在旧的筛选结果上追加，会得到一个
//    「既是 A 的关键词、又不是 B 的好友」的混合列表——那是比慢糟得多的错。
import { h, useCallback, useEffect, useRef, useState } from '../../react.js'
import { PRESET_LABELS, resolveRange } from '../../../../lib/live/time-range.js'
import {
  PAGE_SIZE,
  countNote,
  mergePosts,
  skippedNote,
  snsPage,
  snsUsernames,
} from '../../../../lib/live/sns.js'
import * as api from '../../api.js'
import { FailureReport } from '../../report.js'
import { settle, useRefState } from '../../state.js'
import { AccountBar, useAccount } from '../../components/account-bar.js'
import { TimeRangePicker } from '../../components/resources-grid.js'
import { FeedBody } from '../../components/sns-feed.js'

/** 自定义日期那一行的本地状态（与资源页同一套：点「查看」才生效）。 */
const INITIAL_CUSTOM = { start: '', end: '', error: null }

/** 时间线的状态：`{ status, posts, total, cursor, hasMore, dropped, skipped, error, loadingMore, moreError }`。 */
const INITIAL_FEED = {
  status: 'idle',
  posts: [],
  total: null,
  cursor: 0,
  hasMore: false,
  // **页面这一层**认不出、因而没画的条数（`snsPage().dropped`）。它必须并进 `skipped` 一起说，
  // 否则「服务器说有 3 条、页面画 0 条、skipped 0」就会长成「没有朋友圈」。
  dropped: 0,
  skipped: 0,
  error: null,
  // 换筛选条件之后**重查**失败：原因放这里，已经看到的那些帖子**留在屏幕上**
  // （终审 C4：`loadMore` 失败本来就留着，重查失败却把列表清空了——同一页两套规矩）。
  requeryError: null,
  loadingMore: false,
  moreError: null,
}

/** 侧车说解析不了的条数（坏值兜成 0）。 */
const skippedOf = (page) => (Number.isFinite(page?.skipped) ? page.skipped : 0)

/**
 * 一页朋友圈的查询。`query` 变了就重查；`loadMore()` 往后再取一页。
 *
 * **在途请求换代**（与聊天页 / 资源页同一套）：筛选切得快时，晚到的旧结果不能覆盖新的。
 *
 * @param {string|null} account
 * @param {{ usernames: string[], keyword: string, range: object|null }} query
 */
function useFeed(account, query) {
  const [rawState, setState] = useState()
  const state = settle(rawState, INITIAL_FEED)
  const [reloadAt, setReloadAt] = useState(0)
  const generation = useRefState(0)

  const names = Array.isArray(query?.usernames) ? query.usernames : []
  const keyword = query?.keyword ?? ''
  const range = query?.range ?? null
  const start = range?.start ?? null
  const end = range?.end ?? null
  // 数组每次渲染都是新的引用：依赖用「拼起来的那串」比较，否则每渲染一次就重查一次。
  const namesKey = names.join('\u0000')

  useEffect(() => {
    generation.current += 1
    const mine = generation.current
    if (!account || start === null || end === null) {
      setState(INITIAL_FEED)
      return undefined
    }
    const controller = new AbortController()
    // 「这一次重查之前屏幕上已经有东西吗」：有就是**换筛选条件**（或者点重试），失败时
    // 那些帖子要留着；没有才是头一次进来，失败就是失败块。`state` 在这里是**这一次**渲染
    // 读到的值，effect 又在下面把它排除出依赖，所以它读到的正是「点之前」那一屏。
    const hadPosts = state.status === 'ready' && state.posts.length > 0
    const previousPosts = hadPosts ? state : null
    setState((previous) => {
      const now = settle(previous, INITIAL_FEED)
      return {
        ...INITIAL_FEED,
        // 已经有帖子时不清屏（见 `requeryError` 那一行）；`status: 'loading'` 让列表上面
        // 那一条「正在读…」照常出现。
        ...(hadPosts ? { posts: now.posts, total: now.total, cursor: now.cursor, dropped: now.dropped, skipped: now.skipped } : {}),
        status: 'loading',
        requeryError: null,
      }
    })
    void (async () => {
      try {
        const page = await api.snsTimeline(account, {
          usernames: namesKey ? namesKey.split('\u0000') : [],
          keyword,
          since: start,
          until: end,
          limit: PAGE_SIZE,
          signal: controller.signal,
        })
        if (controller.signal.aborted || mine !== generation.current) return
        const fresh = snsPage(page?.posts)
        setState({
          status: 'ready',
          posts: fresh.posts,
          total: Number.isSafeInteger(page?.total) ? page.total : null,
          cursor: page?.posts?.length ?? 0,
          hasMore: page?.hasMore === true,
          dropped: fresh.dropped,
          skipped: skippedOf(page),
          error: null,
          requeryError: null,
          loadingMore: false,
          moreError: null,
        })
      } catch (err) {
        if (err?.name === 'AbortError' || mine !== generation.current) return
        setState((previous) => {
          const now = settle(previous, INITIAL_FEED)
          // **看到的东西不被一次失败收走**（与 `loadMore` 失败同一条）：屏幕上原来有帖子，
          // 就留在 `ready`，只把原因挂到 `requeryError` 上（页面上是一句横幅 + 重试）；
          // 原来什么都没有，才画失败块。
          const keep = previousPosts ?? (now.status === 'ready' && now.posts.length > 0 ? now : null)
          if (keep) return { ...now, status: 'ready', posts: keep.posts, requeryError: err, error: null }
          return { ...INITIAL_FEED, status: 'error', error: err }
        })
      }
    })()
    return () => controller.abort()
    // `account` / 筛选条件 / 重试，任何一样变了都是「一份新的查询」。
    // `state` **不进依赖**：它一变就会重查（那正是要避免的那一环）；这里只读上一次渲染的值。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [account, namesKey, keyword, start, end, reloadAt])

  const reload = useCallback(() => setReloadAt((at) => at + 1), [])

  /** 往后取一页。已经在取、没有更多、或当前不是 `ready` 时什么都不做。 */
  const loadMore = useCallback(async () => {
    if (!account || start === null || end === null) return
    const current = state
    if (current.status !== 'ready' || current.loadingMore || !current.hasMore) return
    const mine = generation.current
    setState((previous) => {
      const now = settle(previous, INITIAL_FEED)
      return now.status === 'ready' ? { ...now, loadingMore: true, moreError: null } : now
    })
    try {
      const page = await api.snsTimeline(account, {
        usernames: namesKey ? namesKey.split('\u0000') : [],
        keyword,
        since: start,
        until: end,
        limit: PAGE_SIZE,
        offset: current.cursor,
      })
      if (mine !== generation.current) return
      const fresh = snsPage(page?.posts)
      setState((previous) => {
        const now = settle(previous, INITIAL_FEED)
        if (now.status !== 'ready') return now
        // 侧车说解析不了的数**不跟着翻页变**（它是同一个账号的同一个数）；页面自己丢掉的
        // 条数也是各页各自的，所以两份都往下加。
        return {
          ...now,
          posts: mergePosts(now.posts, fresh.posts),
          // 游标按**取回来几条**往前走（不是按 `posts.length`）：被去重掉的那几条不能让它原地踏步。
          cursor: now.cursor + fresh.posts.length,
          hasMore: page?.hasMore === true && fresh.posts.length > 0,
          dropped: now.dropped + fresh.dropped,
          // 免得第二次请求万一没带 `skipped`，页面上的「N 条无法解析」被抹掉。
          skipped: Number.isFinite(page?.skipped) ? page.skipped : now.skipped,
          total: Number.isSafeInteger(page?.total) ? page.total : now.total,
          loadingMore: false,
          moreError: null,
        }
      })
    } catch (err) {
      if (mine !== generation.current) return
      // 翻页失败不能把已经看到的抹掉：停在原地，把原因放在列表末尾。
      setState((previous) => {
        const now = settle(previous, INITIAL_FEED)
        return now.status === 'ready' ? { ...now, loadingMore: false, moreError: err } : now
      })
    }
  }, [account, namesKey, keyword, start, end, state])

  return { ...state, reload, loadMore }
}

// 好友筛选：一排胶囊（「全部」+ 每个发布者）。发布者从 `live_sns_usernames` 来，
// 读不到时**如实说**（`note`），不画一排空胶囊。
function FriendFilter({ people, picked, onToggle, status, error, onRetry }) {
  if (status === 'error') {
    return h('div', { className: 'wl-sns-people', 'data-status': 'error' },
      h('span', { className: 'wl-toolbar-note' }, `读不到好友名单：${String(error?.message ?? error ?? '')}`),
      h('button', { type: 'button', className: 'wl-button', onClick: onRetry }, '重试'))
  }
  if (status !== 'ready') {
    return h('div', { className: 'wl-sns-people', 'data-status': status ?? 'loading' },
      h('span', { className: 'wl-toolbar-note' }, '正在读取好友名单…'))
  }
  const chosen = new Set(picked)
  return h('div', {
    className: 'wl-contacts-chips wl-sns-people',
    role: 'group',
    'data-status': 'ready',
    'aria-label': '按好友筛选',
  },
    h('button', {
      key: '__all__',
      type: 'button',
      className: 'wl-chip',
      'data-username': '',
      'aria-pressed': chosen.size === 0 ? 'true' : 'false',
      onClick: () => onToggle(null),
    }, '全部'),
    people.map((person) => h('button', {
      key: person.username,
      type: 'button',
      className: 'wl-chip',
      'data-username': person.username,
      title: person.username,
      'aria-pressed': chosen.has(person.username) ? 'true' : 'false',
      onClick: () => onToggle(person.username),
    },
      h('span', { className: 'wl-chip-label' }, person.name),
      person.posts > 0 ? h('span', { className: 'wl-chip-count' }, String(person.posts)) : null)))
}

// 关键词框：回车 / 点「找」才生效（每敲一个字就全库筛一遍太贵，而且会把光标位置搞丢）。
function KeywordBox({ value, onSearch }) {
  const [raw, setRaw] = useState()
  const draft = typeof raw === 'string' ? raw : value
  const submit = () => onSearch(String(draft ?? '').trim())
  return h('div', { className: 'wl-sns-keyword' },
    h('input', {
      className: 'wl-search-input',
      type: 'search',
      placeholder: '找正文里的词',
      'aria-label': '朋友圈关键词',
      value: draft,
      onChange: (event) => setRaw(event.target.value),
      onKeyDown: (event) => {
        if (event.key === 'Enter') submit()
      },
    }),
    h('button', { type: 'button', className: 'wl-button', 'data-action': 'search', onClick: submit }, '找'))
}

// 列表底部：正在取 / 取失败 / 还有更多 / 到底了。**四种说法都不一样**。
function Footer({ feed, onLoadMore }) {
  if (feed.status !== 'ready') return null
  if (feed.loadingMore) {
    return h('div', { className: 'wl-sns-footer', 'data-state': 'loading' }, '正在读取更多朋友圈…')
  }
  if (feed.moreError) {
    return h('div', { className: 'wl-sns-footer', 'data-state': 'error' },
      h(FailureReport, {
        error: feed.moreError,
        onRetry: onLoadMore,
        retryLabel: '重试读取更多',
        className: 'wl-report-inline',
        title: '没能读到更多朋友圈',
      }))
  }
  if (feed.hasMore) {
    return h('div', { className: 'wl-sns-footer', 'data-state': 'more' },
      h('button', { type: 'button', className: 'wl-button', 'data-action': 'load-more', onClick: onLoadMore },
        '加载更多'))
  }
  return feed.posts.length > 0
    ? h('div', { className: 'wl-sns-footer', 'data-state': 'end' }, '没有更早的朋友圈了')
    : null
}

export function Component() {
  const account = useAccount()
  // 「现在」取一次、整页生命周期不变：每次渲染都重取会让范围对象每帧都是新的
  // （`today` 的 `end` 跟着毫秒走），`useFeed` 的 effect 依赖一变就重查一次。
  const mountNow = useRefState(0)
  if (!mountNow.current) mountNow.current = Date.now()
  const now = mountNow.current

  /** 已经生效的时间范围：`{ preset, range }`。初值是「今天」（与资源页同一档）。 */
  const [applied, setApplied] = useState()
  const current = settle(applied, null)
  const preset = current?.preset ?? 'today'
  const range = current?.range ?? resolveRange('today', { now })
  const [rawCustom, setCustom] = useState()
  const custom = settle(rawCustom, INITIAL_CUSTOM)
  const [rawCustomMode, setCustomMode] = useState()
  const customMode = rawCustomMode === true

  /** 选中的好友（wxid 列表，可多选）。空 = 全部。 */
  const [rawPicked, setPicked] = useState()
  const picked = Array.isArray(rawPicked) ? rawPicked : []
  /** 关键词（生效值）。 */
  const [rawKeyword, setKeyword] = useState()
  const keyword = typeof rawKeyword === 'string' ? rawKeyword : ''

  /** 好友名单：`{ status, people, error }`。 */
  const [rawPeople, setPeople] = useState()
  const peopleState = settle(rawPeople, { status: 'idle', people: [], error: null })
  const [peopleReload, setPeopleReload] = useState(0)

  useEffect(() => {
    if (!account.active) {
      setPeople({ status: 'idle', people: [], error: null })
      return undefined
    }
    const controller = new AbortController()
    setPeople({ status: 'loading', people: [], error: null })
    void (async () => {
      try {
        const rows = await api.snsUsernames(account.active, { signal: controller.signal })
        if (controller.signal.aborted) return
        // `snsUsernames` 是 `lib/live/sns.js` 的纯函数（页面里的同名组件已改叫 `FriendFilter`：
        // 它们**曾经**同名，那个重名会让这里悄悄调到组件上——组件当普通函数调，拿到的是元素，
        // 于是名单永远为空，而且不报任何错）。
        setPeople({ status: 'ready', people: snsUsernames(rows), error: null })
      } catch (err) {
        if (err?.name === 'AbortError') return
        setPeople({ status: 'error', people: [], error: err })
      }
    })()
    return () => controller.abort()
  }, [account.active, peopleReload])

  const query = { usernames: picked, keyword, range }
  const feed = useFeed(account.active, query)

  const pickPreset = useCallback((next) => {
    if (!PRESET_LABELS[next]) return
    if (next === 'custom') {
      setCustomMode(true)
      setCustom((previous) => {
        const base = settle(previous, INITIAL_CUSTOM)
        return base.start && base.end
          ? base
          : { start: base.start || range.startDay, end: base.end || range.endDay, error: null }
      })
      return
    }
    setCustomMode(false)
    setApplied({ preset: next, range: resolveRange(next, { now }) })
  }, [now, range.startDay, range.endDay])

  const editCustom = useCallback((next) => {
    setCustom({ start: next?.start ?? '', end: next?.end ?? '', error: null })
  }, [])

  const applyCustom = useCallback((next) => {
    try {
      const resolved = resolveRange('custom', { now, customStart: next?.start, customEnd: next?.end })
      setCustom({ start: next?.start ?? '', end: next?.end ?? '', error: null })
      setApplied({ preset: 'custom', range: resolved })
    } catch (err) {
      setCustom({
        start: next?.start ?? '',
        end: next?.end ?? '',
        error: `这两个日期用不了：${String(err?.message ?? err)}`,
      })
    }
  }, [now])

  /** 点一个好友：再点一次取消；点「全部」清空选择。多选时是「这些人里的都看」。 */
  const toggleFriend = useCallback((username) => {
    if (username === null) {
      setPicked([])
      return
    }
    setPicked((previous) => {
      const list = Array.isArray(previous) ? previous.slice() : []
      const at = list.indexOf(username)
      if (at >= 0) list.splice(at, 1)
      else list.push(username)
      return list
    })
  }, [])

  const searchKeyword = useCallback((next) => setKeyword(String(next ?? '').trim()), [])

  const filtered = picked.length > 0 || keyword !== ''
  const shown = feed.posts.length
  // 「无法解析」= 侧车解析不了的 + **页面自己认不出的**（`snsPage().dropped`：没有 tid、
  // 时间不是合法的 Unix 秒）。两份一起说，否则那几条会静静地消失，而页面说「没有朋友圈」。
  const unreadable = (feed.status === 'ready' ? feed.skipped : 0) + (feed.status === 'ready' ? feed.dropped : 0)
  const note = feed.status === 'ready'
    ? countNote({ shown, total: feed.total ?? null, hasMore: feed.hasMore })
    : ''
  const skipped = feed.status === 'ready' ? skippedNote(unreadable, filtered ? 'filtered' : 'all') : ''

  // 滚到接近底部自动取下一页。用 scroll 事件而不是 IntersectionObserver：容器的滚动体
  // 就是 `.wl-content`（页面的父级），阈值也好调；`nearBottom` 让一次滚动只触发一次。
  const nearBottom = useRefState(false)
  const onScroll = useCallback((event) => {
    const node = event?.currentTarget ?? event?.target
    if (!node || typeof node.scrollTop !== 'number') return
    const rest = (node.scrollHeight ?? 0) - node.scrollTop - (node.clientHeight ?? 0)
    if (rest > 320) {
      nearBottom.current = false
      return
    }
    if (nearBottom.current) return
    nearBottom.current = true
    void feed.loadMore()
  }, [feed])

  return h('div', { className: 'wl-sns' },
    h(AccountBar, {
      accounts: account.accounts,
      active: account.active,
      error: account.status === 'error' ? (account.error?.message ?? String(account.error)) : null,
      onPick: account.pick,
    }),
    h('div', { className: 'wl-res-toolbar wl-sns-toolbar' },
      h(TimeRangePicker, {
        preset,
        customMode,
        custom,
        onPreset: pickPreset,
        onCustom: editCustom,
        onApply: applyCustom,
        label: `${PRESET_LABELS[preset] ?? ''} · ${range.startDay} – ${range.endDay}`,
      }),
      h(KeywordBox, { value: keyword, onSearch: searchKeyword })),
    h(FriendFilter, {
      people: peopleState.people,
      picked,
      onToggle: toggleFriend,
      status: peopleState.status,
      error: peopleState.error,
      onRetry: () => setPeopleReload((at) => at + 1),
    }),
    note
      ? h('p', { className: 'wl-res-count', 'data-shown': String(shown) }, note)
      : null,
    skipped
      ? h('p', { className: 'wl-res-skipped', 'data-skipped': String(unreadable) }, skipped)
      : null,
    // 换筛选条件之后没查成：**帖子留着**，原因单独一句（终审 C4，与聊天页账号失败那一条同一种位置）。
    feed.requeryError
      ? h('div', { className: 'wl-sns-requery', 'data-requery': 'error' },
        h(FailureReport, {
          error: feed.requeryError,
          onRetry: feed.reload,
          retryLabel: '重试',
          className: 'wl-report-inline',
          title: '这次没查成，下面是上一次的结果',
        }))
      : null,
    h('div', { className: 'wl-sns-body', 'data-status': feed.status, onScroll },
      h(FeedBody, {
        account: account.active,
        feed,
        filtered,
        // 侧车说这一份筛选里一共几条。`emptyReason` 用它挡住「total 有、画出来 0 条」的
        // 「没有朋友圈」（那一份的 `skipped` 可能没数到——页面自己丢的、或侧车没带）。
        total: feed.total,
        unreadable,
        onRetry: feed.reload,
      }),
      h(Footer, { feed, onLoadMore: feed.loadMore })))
}

