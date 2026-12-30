// 朋友圈页（`sns`）：**两栏**——左「筛选」，右「动态流」。
//
// 版式对齐 WeFlow（`wechat-assistant/app/src/pages/SnsPage.tsx` + `components/Sns/SnsFilterPanel.tsx`）：
//
//   ┌──────────────────────────── 工具条 ────────────────────────────────┐
//   │ 账号行 · 时间范围（今天 / 近 7 天 / 近 30 天 / 自定义）              │
//   ├────────────┬──────────────────────────────────────────────────────┤
//   │ 筛选（左） │ ┌ 动态流（时间线，倒序）──────────────────────────┐ │
//   │ 关键词 [含评论] │ 一条帖子（头像 | 昵称·分类·时间 / 正文 / 位置 /  │ │
//   │ [搜索动态]     │          九宫格 / ♥ 赞 / 评论）                  │ │
//   │ ──联系人──     │ …                                               │ │
//   │ 全部 / 逐个    │ [加载更多] 或 「没有更早的朋友圈了」              │ │
//   │ 全选·清空  │                                                    │ │
//   │ 已选 N 人  │                                                    │ │
//   │ 重置所有筛选│                                                    │ │
//   └────────────┴────────────────────────────────────────────────────┘
//
// ## 与 WeFlow 的差别（都是有意的，写在报告里）
//
//   1. **「含评论」这个开关没有**：侧车的 `live_sns_timeline` 只有 `keyword` 一个字段，没有
//      「关键词也搜评论」的开关。画一个点了没反应的开关，比不画糟——所以左栏里**没有**它
//      （不是漏了）。以后侧车补了这个字段，这里加一行 `h('label', …)` 就够。
//   2. **每位联系人的「N 条」不画**：WeFlow 会为每个好友单独统计条数（`postCount`，还要
//      并发算一遍）。侧车这一版给的是 `sns.usernames` 的 `posts`，语义是「这个人发过多少条」，
//      与「当前筛选下有多少条」不是一回事——照着画会被读成「他现在有 12 条符合条件」。
//      所以左栏只画名字与「是谁」。
//   3. **「下载所选」没有**：WeFlow 会把选中联系人的朋友圈导出成文件；这一页是只读的浏览页，
//      导出在「导出」页（那边按会话导出）。左栏的批量动作只有「全选 / 清空」。
//   4. **没有单条删除 / 单条时间线**：同上，只读。
//
// ## 不能踩的线（沿袭旧实现，全部保留）
//
// 1. **失败不许说成「没有朋友圈」**：四种「空」的判定在 `lib/live/sns.js` 的 `emptyReason()`，
//    页面只按它画。`db_error`（朋友圈库打不开）与 `env_not_ready`（微信没运行）分开说。
// 2. **`skipped > 0` 必须说出来**：那些行既不在列表里、也不会出现在别处。
// 3. **筛选条件一变就整份重查**（`offset = 0`）：在旧的筛选结果上追加会得到混合列表。
// 4. **翻页不丢已看到的内容**：`loadMore()` 失败只把原因放在列表末尾。
// 5. **重查失败不清屏**：已经有帖子时，原因挂成一句横幅，帖子留着。
import { h, useCallback, useEffect, useState } from '../../react.js'
import { PRESET_LABELS, RANGE_PRESETS, resolveRange } from '../../../../lib/live/time-range.js'
import {
  PAGE_SIZE,
  countNote,
  mergePosts,
  skippedNote,
  snsPage,
  snsUsernames,
} from '../../../../lib/live/sns.js'
import * as api from '../../api.js'
import { takeTarget } from '../../navigate.js'
import { openMediaViewer } from '../../components/media-viewer.js'
import { EmptyState, FailureReport } from '../../report.js'
import { settle, useRefState } from '../../state.js'
import { useAccount } from '../../components/account-bar.js'
import { Avatar } from '../../components/avatar.js'
import { TimeRangePicker } from '../../components/resources-grid.js'
import { FeedPane } from '../../components/sns-feed.js'

/** 自定义日期那一行的本地状态（与资源页同一套：点「查看」才生效）。 */
const INITIAL_CUSTOM = { start: '', end: '', error: null }

/**
 * 「抓图片密钥」那颗按钮的状态。
 *
 * `cached` 由**侧车的回报**决定（`media.imageKey` → `{ cached }`），不是「请求成功了」：
 * 扫不到密钥时侧车也正常返回，那必须如实说成没抓到。
 */
const INITIAL_IMAGE_KEY = { busy: false, notice: '', tone: 'warn', error: null }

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

// 一页朋友圈的查询。`query` 变了就重查；`loadMore()` 往后再取一页。
//
// **在途请求换代**（与聊天页 / 资源页同一套）：筛选切得快时，晚到的旧结果不能覆盖新的。
//
// ⚠️ 钩子顺序：**一个 `useState`、一个 `useState`、一个 `useRef`、一个 `useEffect`**，从左往右
// 固定。以前这里把 `useState` 写在 `useEffect` 前面、`useRef` 写在后面，顺序本身没问题，但任何
// 「条件地加一个钩子」的改动都会让后面的槽位整体移位（`src/live/state.js` 文件头）——所以这里
// 一次列齐，别再往里插。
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
  // 翻页要用「这一刻」的筛选条件：`loadMore` 的闭包把它带上，切筛选之后旧的那一份不会
  // 拿着新条件去取上一份的下一页。
  const scopeKey = `${account ?? ''}\u0001${namesKey}\u0001${keyword}\u0001${start}\u0001${end}`

  useEffect(() => {
    generation.current += 1
    const mine = generation.current
    if (!account || start === null || end === null) {
      setState(INITIAL_FEED)
      return undefined
    }
    const controller = new AbortController()
    // 「这一次重查之前屏幕上已经有东西吗」：有就是**换筛选条件**（或者点重试），失败时
    // 那些帖子要留着；没有才是头一次进来，失败就是失败块。
    const hadPosts = state.status === 'ready' && state.posts.length > 0
    const previousPosts = hadPosts ? state : null
    setState((previous) => {
      const now = settle(previous, INITIAL_FEED)
      return {
        ...INITIAL_FEED,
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
    const current = settle(state, INITIAL_FEED)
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [account, namesKey, keyword, start, end, state.status, (state.posts ?? []).length, state.loadingMore, state.hasMore, state.cursor])

  // `scopeKey` 只用来标「这一份结果属于哪一组筛选」：换筛选之后，旧的 `loadMore` 不会被当成
  // 新条件的那一个（它的闭包里带着旧的 `start` / `end`）。真识别由 `generation` 做。
  return { ...state, reload, loadMore, scopeKey }
}

// 左栏的一条联系人：头像 + 名字（+ 「是谁」那一行小字）+ 勾选框。
//
// 勾选框是**独立的按钮**（不是 `<input type="checkbox">`）：整行可点 = 只看他 / 取消只看他，
// 而「只点勾选框」= 把他加进/移出批量筛选。两者分开，是因为在微信里「点进去看一个人」与
// 「挑几个人一起看」是两件事。
//
// ⚠️ **点名字 = 只看这个人**，所以名字那一行自己就是一颗按钮（`.wl-sns-person-name` 是
// `<button>`，不是 `<span>`）：冒烟按「有 `data-username` 且能点」认筛选格
// （`sns-page.mjs` 的 `chipsOf`）。勾选框不带 `data-username`，它只做批量勾选。
//
// ⚠️ 还有一条：**`h(...)` 的参数里不要写 `//` 行注释**，`title` 与 `data-*` 也别放在 `h(`
// 后面 —— 两者在这个仓库里都**静默吞过代码**：
//   - esbuild 压缩时把注释到行尾一起删掉，删的是这一行剩下的部分（`h('span', …)` 整段消失）；
//   - 格式化器按 `title:` 断行之后，冒烟桩的 `renderOnce` 里那个「取页面子树」的步骤会把
//     后面某一层整段换成 `null`（现象是 `data-username` 恰好在末尾的 `h(...)` 里不见了，
//     `title` 去掉就回来）。
// 所以：要点的事情写在属性**前面**的行里，`h(...)` 的参数保持紧凑。
//
// `label` 那一颗（勾选框）**不带** `data-username`：冒烟按「有 `data-username` 且能点」认
// 「好友筛选里可点的那一格」，两颗都带就会一格数成两格。
function PeopleRow({ person, checked, account, onOpen, onToggle }) {
  const known = person.hasName !== false
  const avatar = account && person.username
    ? `/api/wechat-local/avatar?account=${encodeURIComponent(account)}&talker=${encodeURIComponent(person.username)}`
    : undefined
  const openHint = checked ? `取消只看「${person.name}」` : `只看「${person.name}」`
  const pickHint = checked ? `把「${person.name}」移出筛选` : `把「${person.name}」加进筛选`
  return h('div', {
    className: 'wl-sns-person',
    'data-checked': checked ? 'true' : 'false',
    'data-username': person.username,
  },
    h('button', {
      type: 'button',
      className: 'wl-sns-person-check',
      'aria-label': pickHint,
      'aria-pressed': checked ? 'true' : 'false',
      'data-action': 'toggle-person',
      onClick: () => onToggle(person.username),
    }, checked ? '✓' : ''),
    h('button', {
      type: 'button',
      className: 'wl-sns-person-main',
      'aria-pressed': checked ? 'true' : 'false',
      'data-username': person.username,
      'data-action': 'open-person',
      onClick: () => onOpen(person.username),
    },
      h(Avatar, {
        src: avatar,
        name: known ? person.name : undefined,
        size: 24,
        shape: 'rounded',
        className: 'wl-sns-person-avatar',
      }),
      h('span', { className: 'wl-sns-person-name' }, person.name),
      known ? null : h('span', { className: 'wl-sns-person-tag' }, person.username)))
}

// 关键词框：回车 / 点「搜索」才生效（每敲一个字就全库筛一遍太贵，而且会把光标位置搞丢）。
//
// ⚠️ 组件名与 `sns-page.mjs` 里那个 `KEYWORD_BOX` 常量对得上（它按名字找这个组件单独渲染
// 一遍，证明「输入 → 点按钮 → 交出去的就是那个词」）。改名字要同步改测试。
function KeywordBox({ value, onSearch }) {
  const [raw, setRaw] = useState()
  const draft = typeof raw === 'string' ? raw : value
  const submit = () => onSearch(String(draft ?? '').trim())
  return h('div', { className: 'wl-sns-keyword' },
    h('input', {
      className: 'wl-search-input',
      type: 'search',
      placeholder: '搜索动态',
      'aria-label': '朋友圈关键词',
      value: draft,
      onChange: (event) => setRaw(event.target.value),
      onKeyDown: (event) => {
        if (event.key === 'Enter') {
          event.preventDefault?.()
          submit()
        }
      },
    }),
    h('button', { type: 'button', className: 'wl-button', 'data-action': 'search', onClick: submit }, '找'))
}

// 左栏：筛选（关键词 + 联系人 + 批量 + 重置）。**不画「含评论」与「每位联系人的条数」**，
// 理由见文件头第 1、2 条。
function FilterPanel({
  keyword,
  onSearch,
  people,
  peopleStatus,
  peopleError,
  onRetryPeople,
  picked,
  active,
  account,
  onOpenPerson,
  onTogglePerson,
  onSelectAll,
  onClear,
  onReset,
}) {
  const chosen = new Set(picked)
  // `people` 兜一次空数组：这一页在「联系人还没读到 / 读失败」时也会渲染筛选栏，
  // 那时 `people` 是 undefined，直接 `.length` 会整页崩掉（真 React 下就是白屏）。
  // 同类崩溃在真机上表现为「点朋友圈白屏」，所以这类取值一律先归一。
  const roster = Array.isArray(people) ? people : []
  const many = roster.length
  return h('aside', { className: 'wl-sns-filter', 'aria-label': '筛选' },
    h('div', { className: 'wl-sns-filter-head' },
      h('h3', { className: 'wl-sns-filter-title' }, '筛选'),
      h('button', {
        type: 'button',
        className: 'wl-sns-chip-button',
        'data-action': 'reset-filters',
        title: '清空关键词与联系人（时间范围不受影响）',
        onClick: onReset,
      }, '重置')),
    h('div', { className: 'wl-sns-filter-block', 'data-block': 'keyword' },
      h('span', { className: 'wl-sns-filter-label' }, '关键词'),
      h(KeywordBox, { value: keyword, onSearch })),
    h('div', { className: 'wl-sns-filter-block wl-sns-filter-people', 'data-block': 'people' },
      h('div', { className: 'wl-sns-filter-label-row' },
        h('span', { className: 'wl-sns-filter-label' }, '联系人'),
        peopleStatus === 'ready'
          ? h('span', { className: 'wl-sns-filter-summary' }, many === 0 ? '没有发布者' : `${many} 人`)
          : null),
      peopleStatus === 'ready'
        ? h('div', { className: 'wl-sns-filter-batch' },
          h('button', {
            type: 'button',
            className: 'wl-sns-chip-button',
            'data-action': 'select-all',
            disabled: many === 0,
            onClick: onSelectAll,
          }, chosen.size === many && many > 0 ? '全不选' : '全选'),
          h('button', {
            type: 'button',
            className: 'wl-sns-chip-button',
            'data-action': 'clear-picked',
            disabled: chosen.size === 0,
            onClick: onClear,
          }, '清空'))
        : null,
      h(PeopleList, {
        people,
        status: peopleStatus,
        error: peopleError,
        chosen,
        active,
        account,
        onRetry: onRetryPeople,
        onOpen: onOpenPerson,
        onToggle: onTogglePerson,
      }),
      peopleStatus === 'ready' && chosen.size > 0
        ? h('p', { className: 'wl-sns-filter-note', role: 'status' },
          `已选 ${chosen.size} 人 · 只看这些人的动态`)
        : null))
}

// 联系人名单本体：加载中 / 读不到 / 一个人都没有 / 名单。
//
// ⚠️ 行注释而不是块注释紧贴 `function`（见 `sns-parse.test.js` 的源码门禁）。
function PeopleList({ people, status, error, chosen, active, account, onRetry, onOpen, onToggle }) {
  // 与 `FilterPanel` 同一条理由：`people` 可能还没读到（undefined），
  // 直接 `.length` / `.map` 会整页崩掉。这里各函数**各自归一**，不跨函数共享变量。
  const roster = Array.isArray(people) ? people : []
  if (status === 'error') {
    return h('div', { className: 'wl-sns-people', 'data-status': 'error' },
      h('p', { className: 'wl-sns-filter-note', role: 'alert' },
        `读不到好友名单：${String(error?.message ?? error ?? '')}`),
      h('button', { type: 'button', className: 'wl-button', onClick: onRetry }, '重试'))
  }
  if (status !== 'ready') {
    return h('div', { className: 'wl-sns-people', 'data-status': status ?? 'loading' },
      h('p', { className: 'wl-sns-filter-note' }, '正在读取好友名单…'))
  }
  if (roster.length === 0) {
    return h('div', { className: 'wl-sns-people', 'data-status': 'ready' },
      h('p', { className: 'wl-sns-filter-note' }, '这个时间段里没有读到发布者。'))
  }
  const allChecked = chosen.size === 0 ? 'true' : 'false'
  return h('div', { className: 'wl-sns-people', 'data-status': 'ready' },
    h('button', {
      type: 'button',
      className: 'wl-sns-person wl-sns-person-all',
      'data-username': '',
      'data-checked': allChecked,
      'aria-pressed': allChecked,
      onClick: () => onToggle(null),
    }, h('span', { className: 'wl-sns-person-name', 'data-username': '' }, '全部')),
    roster.map((person) => h(PeopleRow, {
      key: person.username,
      person,
      checked: chosen.has(person.username),
      active: person.username === active,
      account,
      onOpen,
      onToggle,
    })))
}

// 一句说明（「已显示 M 条 · 到底了」）与「N 条无法解析」——两条小字，都不是错误。
// ⚠️ 用行注释而不是块注释：块注释紧贴一个**非导出的** `function` 会把声明粘成一次调用
// （见本文件 PeopleRow 上面那段；`test/live/sns-parse.test.js` 有一条源码门禁抓它）。
function HonestyLines({ feed, unreadable, filtered }) {
  const notes = []
  if (feed.status === 'ready') {
    notes.push(h('p', {
      key: 'count',
      className: 'wl-res-count',
      'data-shown': String(feed.posts.length),
    }, countNote({ shown: feed.posts.length, total: feed.total ?? null, hasMore: feed.hasMore })))
    const text = skippedNote(unreadable, filtered ? 'filtered' : 'all')
    if (text) {
      notes.push(h('p', {
        key: 'skipped',
        className: 'wl-res-skipped',
        'data-skipped': String(unreadable),
      }, text))
    }
  }
  return h('div', { className: 'wl-sns-notes' }, notes)
}

export function Component() {
  const account = useAccount()
  // 「现在」取一次、整页生命周期不变：每次渲染都重取会让范围对象每帧都是新的
  // （`today` 的 `end` 跟着毫秒走），`useFeed` 的 effect 依赖一变就重查一次。
  const mountNow = useRefState(0)
  if (!mountNow.current) mountNow.current = Date.now()
  const now = mountNow.current

  /**
   * 已经生效的时间范围：`{ preset, range }`。初值是**「全部」**（用户第 4 条）。
   *
   * 以前是「今天」（照抄资源页）——但朋友圈不是天天都有人发：这个号最新一条是 11 月 5 日，
   * 打开就是 0 条，用户看到一片空白，以为「没有读取到朋友圈的内容」。
   * WeFlow 的朋友圈页默认也是全部（截图里是 2018-02-16 ~ 2026-11-05、225 条）。
   * 资源页那种「按天找图」仍然默认今天——那是另一页、另一种用法。
   */
  const [applied, setApplied] = useState()
  const current = settle(applied, null)
  const preset = current?.preset ?? 'all'
  const range = current?.range ?? resolveRange('all', { now })
  const [rawCustom, setCustom] = useState()
  const custom = settle(rawCustom, INITIAL_CUSTOM)
  const [rawCustomMode, setCustomMode] = useState()
  const customMode = rawCustomMode === true

  /** 选中的好友（wxid 列表，可多选）。空 = 全部。 */
  const [rawPicked, setPicked] = useState()
  const picked = Array.isArray(rawPicked) ? rawPicked : []

  /**
   * 接收从别的页面跳过来的目标（用户第 4 条：「通讯录里点『看朋友圈』没有跳过去」）。
   *
   * 通讯录页用的是 `goTo('sns', { author, name })`（见 `navigate.js`），
   * 而这一页**以前根本没调 `takeTarget`**——目标留在模块变量里没人取，所以跳过来了
   * 却什么都没筛，看起来就像"没跳"。
   *
   * 在**挂载时取一次**（`[]` 依赖）：`takeTarget` 的语义就是只能取一次，
   * 取完清空，用户之后自己点别人的名字不会被又拽回去。
   */
  useEffect(() => {
    const target = takeTarget('sns')
    const author = String(target?.author ?? '').trim()
    if (!author) return
    setPicked([author])
    // 作者筛选要看得见：同时把关键词清掉，免得两个筛选叠加让人以为是"没有数据"。
    setKeyword('')
  }, [])
  /** 关键词（生效值）。 */
  const [rawKeyword, setKeyword] = useState()
  const keyword = typeof rawKeyword === 'string' ? rawKeyword : ''

  /** 好友名单：`{ status, people, error }`。 */
  const [rawPeople, setPeople] = useState()
  const peopleState = settle(rawPeople, { status: 'idle', people: [], error: null, account: null })
  const [peopleReload, setPeopleReload] = useState(0)

  useEffect(() => {
    if (!account.active) {
      setPeople({ status: 'idle', people: [], error: null, account: null })
      return undefined
    }
    const controller = new AbortController()
    setPeople({ status: 'loading', people: [], error: null, account: account.active })
    void (async () => {
      try {
        const rows = await api.snsUsernames(account.active, { signal: controller.signal })
        if (controller.signal.aborted) return
        // `snsUsernames` 是 `lib/live/sns.js` 的纯函数（不在本文件里另写一份：它们**曾经**
        // 同名，那个重名会让这里悄悄调到组件上——组件当普通函数调，拿到的是元素，
        // 于是名单永远为空，而且不报任何错）。
        const list = snsUsernames(rows).map((person) => ({ ...person, account: account.active }))
        setPeople({ status: 'ready', people: list, error: null, account: account.active })
      } catch (err) {
        if (err?.name === 'AbortError') return
        setPeople({ status: 'error', people: [], error: err, account: account.active })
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

  /** 点一个联系人：再点一次取消；点「全部」清空选择。多选时是「这些人里的都看」。 */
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

  /** 点名字那一行：**只看他**（再点一次回到全部）。与 WeFlow 的「点联系人看他的时间线」同位。 */
  const openPerson = useCallback((username) => {
    if (typeof username !== 'string' || !username) return
    setPicked((previous) => {
      const list = Array.isArray(previous) ? previous : []
      return list.length === 1 && list[0] === username ? [] : [username]
    })
  }, [])

  const selectAll = useCallback(() => {
    const all = (Array.isArray(peopleState.people) ? peopleState.people : []).map((person) => person.username)
    setPicked((previous) => {
      const list = Array.isArray(previous) ? previous : []
      return list.length === all.length && all.every((username, at) => list[at] === username) ? [] : all
    })
  }, [peopleState.people])

  const clearPicked = useCallback(() => setPicked([]), [])

  const searchKeyword = useCallback((next) => setKeyword(String(next ?? '').trim()), [])

  const resetFilters = useCallback(() => {
    setPicked([])
    setKeyword('')
  }, [])

  const filtered = picked.length > 0 || keyword !== ''
  const shown = (feed.posts ?? []).length
  // 「无法解析」= 侧车解析不了的 + **页面自己认不出的**（`snsPage().dropped`：没有 tid、
  // 时间不是合法的 Unix 秒）。两份一起说，否则那几条会静静地消失，而页面说「没有朋友圈」。
  const unreadable = (feed.status === 'ready' ? feed.skipped : 0) + (feed.status === 'ready' ? feed.dropped : 0)

  // 左栏按**值**求出来（直接调 `FilterPanel(…)`，不包组件元素）：冒烟桩里的
  // `componentNamed()` 撞上一个组件元素时**原样返回它**、不再往下走，所以只要页面的树上还挂着
  // 一个「渲染得出来的组件元素」，它下面的一切（关键词框就在这一层）在冒烟里都找不到。
  //
  // 这里**可以直接调**：`FilterPanel` 是本文件里一个纯函数组件，体内**没有任何 hook**
  // （`test/live/component-calls.test.js` 的门禁会把带 hook 的直接调用揪出来）。
  // 换成 `h(FilterPanel, …)` 会让上面那条冒烟重新找不到关键词框，所以别再改回去。
  const filterPanel = FilterPanel({
    keyword,
    onSearch: searchKeyword,
    people: peopleState.people,
    peopleStatus: peopleState.status,
    peopleError: peopleState.error,
    onRetryPeople: () => setPeopleReload((at) => at + 1),
    picked,
    active: picked.length === 1 ? picked[0] : null,
    account: account.active,
    onOpenPerson: openPerson,
    onTogglePerson: toggleFriend,
    onSelectAll: selectAll,
    onClear: clearPicked,
    onReset: resetFilters,
  })

  const [rawImageKey, setImageKey] = useState()
  const imageKey = settle(rawImageKey, INITIAL_IMAGE_KEY)

  /**
   * 抓一次图片密钥（`media.imageKey`）。
   *
   * 成功的判据是**侧车回报 `cached: true`**，不是「请求没抛异常」——扫不到密钥时
   * 侧车正常返回 `{ cached: false, detail }`，那必须如实说成「没扫到」，并给出下一步
   * （先在微信里点开一张图），而不是转一圈就当好了。
   */
  const grabImageKey = useCallback(async () => {
    if (!account.active || imageKey.busy) return
    setImageKey({ busy: true, notice: '', error: null })
    try {
      const answer = await api.mediaImageKey(account.active)
      if (answer.cached) {
        setImageKey({
          busy: false,
          notice: '图片密钥抓到了：刷新一下就能看到图片。',
          tone: 'ok',
          error: null,
        })
        // 密钥到手之后，之前那些「未缓存」的砖要重画成真图——重查一次时间线。
        feed.reload?.()
      } else {
        // 没扫到：按**为什么**给下一步，而不是笼统一句「再试一次」。
        //   - wechat_not_running：先把微信打开；
        //   - no_image_viewed：微信在运行，但那一刻没有图在看——**这是最常见的一种**，
        //     因为 AES 密钥只在「查看图片」时才临时加载进微信进程内存；
        //   - 其它：照抄侧车那句。
        const nextSteps = {
          wechat_not_running: '先把微信打开并登录，再点一次。',
          no_image_viewed: '先在微信里点开一张聊天图片（让它显示出来），再点一次这个按钮。',
          scanner_unavailable: '这台机器上的密钥扫描模块不可用，图片暂时解不出来。',
        }
        setImageKey({
          busy: false,
          notice: nextSteps[answer.reason] || answer.detail || '没扫到图片密钥：先在微信里点开一张图，再来一次。',
          tone: 'warn',
          error: null,
        })
      }
    } catch (err) {
      setImageKey({ busy: false, notice: '', tone: 'warn', error: err })
    }
  }, [account.active, imageKey.busy, feed])

  return h('div', { className: 'wl-sns', 'data-filtered': filtered ? 'true' : 'false', 'data-shown': String(shown) },
    // 页头（对齐 WeFlow 截图）：大标题「朋友圈」+ 一行「共 N 条 · 时间段」。
    // 截图里那一行是「共 225 条 | 我的朋友圈 12 条 / 2018-02-16 ~ 2026-11-05」，
    // 用户一眼知道「我现在看的是哪一段」。
    h('header', { className: 'wl-page-head' },
      h('div', { className: 'wl-page-head-main' },
        h('h1', { className: 'wl-page-title' }, '朋友圈'),
        h('p', { className: 'wl-page-subtitle' },
          shown > 0 ? `当前 ${shown} 条` : '还没有读到动态',
          range.startDay ? ` · ${range.startDay} ~ ${range.endDay}` : ' · 全部时间')),
      // 「抓图片密钥」（用户第 2 条：朋友圈的图显示「未缓存」）。
      //
      // 微信的聊天图片是 AES 加密的，密钥只在**微信进程内存**里；没抓过时所有图片请求
      // 都回 409，页面上就是一块块「未缓存」。侧车有这条能力（`wechat-mcp.exe --image-key`），
      // 这里做成按钮，免得用户为了看一张图去敲命令。
      h('div', { className: 'wl-page-head-actions' },
        h('button', {
          type: 'button',
          className: 'wl-button',
          'data-action': 'grab-image-key',
          disabled: imageKey.busy === true,
          title: '微信图片是加密的：先在微信里点开一张图，再点这里抓一次密钥（每台电脑一次即可）',
          onClick: () => void grabImageKey(),
        }, imageKey.busy === true ? '正在扫（约 30 秒）…' : '抓图片密钥'))),
    // 抓密钥的结果：成功 / 没扫到 / 出错，三种都要**看得见**（用户第 2 条：
    // 「状态展示尽量明显一点，白色背景 + 简单文字，用户比较难以查询」）。
    // 所以不再是一行小灰字，而是一个带色条的状态块：
    //   成功 → 绿、没扫到 → 橙、请求失败 → 红。
    imageKey.notice
      ? h('p', {
        className: 'wl-ai-notice',
        'data-tone': imageKey.tone === 'ok' ? 'ok' : 'warn',
        'data-image-key': 'notice',
        role: 'status',
      }, imageKey.notice)
      : null,
    imageKey.error
      ? h(FailureReport, {
        error: imageKey.error,
        onRetry: () => void grabImageKey(),
        retryLabel: '再试一次',
        className: 'wl-report-inline',
        title: '抓图片密钥没成',
      })
      : null,
    // 第二轮反馈第 8 条：**不画账号行**（换号只在顶栏右上角）；账号读不到由 `FeedPane` 说。
    h('div', { className: 'wl-res-toolbar wl-sns-toolbar' },
      h(TimeRangePicker, {
        preset,
        customMode,
        custom,
        onPreset: pickPreset,
        onCustom: editCustom,
        onApply: applyCustom,
        // 这一页要「全部」这一档（朋友圈不是天天有人发）；资源页与足迹页不传，保持四档。
        presets: RANGE_PRESETS,
        // 「全部」没有起始日（`startDay` 是空串），标签就不能拼成「全部 ·  – 2026-11-30」。
        label: range.startDay
          ? `${PRESET_LABELS[preset] ?? ''} · ${range.startDay} – ${range.endDay}`
          : `${PRESET_LABELS[preset] ?? '全部'} · 到今天（${range.endDay}）`,
      })),
    h('div', { className: 'wl-sns-layout' },
      filterPanel,
      h('div', { className: 'wl-sns-main' },
        h(HonestyLines, { feed, unreadable, filtered }),
        // 换筛选条件之后没查成：**帖子留着**，原因单独一句（终审 C4）。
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
        h(FeedPane, {
          account: account.active,
          feed,
          filtered,
          unreadable,
          onRetry: feed.reload,
          // 点九宫格放大（用户第 5 条）。以前**没传这个**——`MediaGrid` 早就支持
          // `onOpen`，但页面没接，所以点了没反应。
          // 打开的是**这一条帖子的整组媒体**，可以左右翻，不是孤零零一张。
          onOpenMedia: (item) => {
            const posts = filtered?.posts ?? []
            const group = posts.find((post) => (post.media ?? []).some((m) => m?.src && m.src === item?.src))
            const shown = (group?.media ?? [item]).filter((media) => media?.src)
            const items = shown.map((media) => ({
              src: media.fullSrc || media.src,
              // 没有视频本体地址时，看到的只是封面图。
              kind: media.kind === 'video' && media.fullSrc ? 'video' : 'image',
            }))
            openMediaViewer({
              items,
              index: Math.max(0, shown.findIndex((media) => media.src === item?.src)),
              title: group?.name || group?.author || '朋友圈',
            })
          },
        }))))
}

// ---------------------------------------------------------------------------
// 测试钩子：渲染冒烟的桩不保存挂载之后的 `setState`（见 `src/live/state.js` 文件头），
// 所以「左栏长什么样」只能按值单独渲染。冻结对象，不改运行时行为。
// ---------------------------------------------------------------------------
export const SNS_TEST_HOOKS = Object.freeze({
  FilterPanel,
  PeopleList,
  HonestyLines,
  EmptyState,
})

Component.SNS_TEST_HOOKS = SNS_TEST_HOOKS
