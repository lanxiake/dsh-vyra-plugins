// 聊天分析页（`analytics`）：**先欢迎、再结果**。
//
// ## 结构
//
//   AnalyticsPage
//   ├── AccountBar            看的是哪个微信（共用件）
//   ├── WelcomeBody           「上次分析于 X」+ 两个按钮（载入缓存 / 新的分析）
//   ├── ResultBody            （分析之后）
//   │   ├── 范围与一句话       时间范围（共用件 TimeRangePicker）+「这段时间一共 N 条」
//   │   ├── 完整性             「这次没扫全」——只在真的不完整时画
//   │   ├── 我 / 对方 / 系统    一行字，系统消息单独说
//   │   ├── ChartBlock ×3     每日（折线）/ 类型（环）/ 排行（柱）
//   │   └── 排除控件          每行一个「排除」，排除之后**整份数字变小**
//   └── 空态 / 失败块          微信没运行、没有账号、真没有、真出错——四句话各不相同
//
// ## 为什么先欢迎页而不是直接开扫
//
// 扫描是真的读一遍微信的消息库（本机 93 张表 / 1.1 万行）。每次点进这一页就扫一遍，
// 既慢又没必要——用户多半只是想看一眼上次的结果。所以进来先读缓存：
//
//   * 有缓存 → 欢迎页说「上次分析于 2026-11-28 16:20」，两个按钮：载入缓存 / 新的分析；
//   * 没缓存 → 欢迎页说「还没有分析过」，一个按钮：开始分析。
//
// **「上次分析于」不许因为进页面而变成「刚才」**：缓存只有 `refresh` / `exclude` 会写，
// `analytics.get` 只读（见 `lib/live/analytics-data.js`）。
//
// ## 不能踩的线
//
// 1. **排除必须让每张图都变小**（文件头的第 1 条同理）：数字的计算全在 Host 的
//    `lib/live/analytics.js`，页面点一下只是把新的排除表发过去、拿回一份新数字。
//    页面**不**自己从排行里扣——那样曲线与总数就对不上了。
// 2. **`total: null` 不许画成 0**：那句话由 `totalNote()` 给，它不会在 `null` 时报数字。
// 3. **失败不画成空结果**：四种「空」由 `pageStage()` 判，四种各有各的话。
// 4. **范围一换就是一次新分析**（不是「在旧结果上换个标签」）：`since` / `until` 变了
//    要重新扫，否则用户看到的是「近 30 天」的标签配「今天」的数字。
import { h, useCallback, useEffect, useState } from '../../react.js'
import { PRESET_LABELS, resolveRange } from '../../../../lib/live/time-range.js'
import { completeness, pageStage } from '../../../../lib/live/analytics.js'
import * as api from '../../api.js'
import { FailureReport, EmptyState } from '../../report.js'
import { settle, useRefState } from '../../state.js'
import { useAccount } from '../../components/account-bar.js'
import { goTo } from '../../navigate.js'
import { ResultBody, WelcomeBody, ANALYTICS_TEST_HOOKS } from '../../components/analytics-blocks.js'
import { GroupListPane, PickedGroupCard, GroupFeatureGrid, GROUP_FEATURES } from './group-view.js'
import {
  MembersPanel,
  DetailPanel,
  RankPanel,
  HoursPanel,
  MediaPanel,
  MessagesPanel,
} from './group-panels.js'

// 测试钩子（见 `components/analytics-blocks.js` 末尾的说明）：随页面模块一起导出去，
// **也挂在 `Component` 上**——外壳只取 `Component`，所以冒烟从它身上就能拿到结果区，
// 不必去翻打包产物的模块表。宿主不认识这个字段，也不会用它。
export { ANALYTICS_TEST_HOOKS } from '../../components/analytics-blocks.js'

/** 欢迎页（还没选「载入缓存 / 新的分析」）。 */
const INITIAL_STATE = {
  status: 'welcome',
  // 缓存里那一份（`analytics.get` 的 `cached`）；`null` = 还没有分析过。
  cached: null,
  hasLoaded: false,
  // 现在显示的这一份（`null` = 还在欢迎页）。
  view: null,
  error: null,
  busy: false,
  // 换范围 / 排除之后**重扫失败**：原因放这里，`view` 留在屏幕上（终审 C4）。
  requeryError: null,
}

/** 自定义日期的本地状态（与资源页同一个形状：点「查看」才生效）。 */
const INITIAL_CUSTOM = { start: '', end: '', error: null }

// ---------------------------------------------------------------------------
// 页面
// ---------------------------------------------------------------------------

// 一页的四种「底子」各画一块。**失败先判**（`pageStage` 里已经按这个顺序），
// 所以一个侧车超时不会被说成「还没有分析过」。
//
// ⚠️ 这里刻意用行注释而不是 `/** … *` + 空格 + `function`：块注释紧贴一个非导出函数是
// 本仓库踩过的坑（组件会被静默求值成一整个调用），`analytics-page.mjs` 的源码门禁会抓它。
function StageBody({ stage, state, range, custom, customMode, busy, actions }) {
  if (stage === 'no-account') {
    return h('div', { className: 'wl-res-empty', 'data-reason': 'no-account' },
      h(EmptyState, { text: '还没有可以看的微信账号', hint: '先打开微信并登录。' }))
  }
  // 「读不到本机微信账号」走同一个失败块（终审 C3）：账号清单的失败带着原文，码也在。
  if (stage === 'error' || stage === 'env' || stage === 'account-error') {
    const error = stage === 'account-error' ? state.accountError : state.error
    return h(FailureReport, { error, onRetry: actions.fresh, retryLabel: '重试' })
  }
  if (stage === 'loading') {
    return h('div', { className: 'wl-res-empty', 'data-reason': 'loading' },
      h(EmptyState, { text: '正在分析…', hint: '第一次会慢一点：要把这段时间的聊天记录扫一遍。' }))
  }
  if (stage === 'ready' && state.view) {
    return h(ResultBody, {
      view: state.view,
      range,
      busy,
      onExclude: actions.exclude,
      onRestore: actions.restore,
      // 重扫失败时结果区留着上一次的数字，原因是一句横幅（终审 C4）。
      requeryError: state.requeryError ?? null,
      onRetry: actions.fresh,
    })
  }
  return h(WelcomeBody, {
    cached: state.cached,
    busy,
    range,
    onLoad: actions.load,
    onFresh: actions.fresh,
    onRange: { preset: range.preset, customMode, custom, ...actions.range },
  })
}

/**
 * 面包屑：`‹ 聊天分析 / 群聊分析`。前一段可点，回到上一级。
 *
 * 用页内状态而不是宿主路由——这一页的层级只在这一页里，跳出去再回来不该带着它。
 */
export function Breadcrumb({ trail }) {
  const items = Array.isArray(trail) ? trail : []
  const nodes = []
  items.forEach((item, index) => {
    if (index > 0) nodes.push(h('span', { key: `sep-${index}`, className: 'wl-ga-crumb-sep', 'aria-hidden': 'true' }, '/'))
    nodes.push(item.onClick
      ? h('button', {
        key: `item-${index}`,
        type: 'button',
        className: 'wl-ga-crumb-link',
        onClick: item.onClick,
      }, item.label)
      : h('span', { key: `item-${index}`, className: 'wl-ga-crumb-here', 'aria-current': 'page' }, item.label))
  })
  return h('nav', { className: 'wl-ga-crumb', 'aria-label': '位置' },
    h('span', { className: 'wl-ga-crumb-back', 'aria-hidden': 'true' }, '‹'),
    ...nodes)
}

/** 第 0 级的两个视角（顺序与截图一致：私聊在前）。 */
export const PERSPECTIVES = Object.freeze([
  { id: 'private', title: '私聊分析', hint: '查看好友聊天统计、消息趋势、活跃时段与联系人排名。' },
  { id: 'group', title: '群聊分析', hint: '查看群成员信息、发言排行、活跃时段和媒体内容统计。' },
])

/**
 * 第 0 级：选视角。
 *
 * 用户 2026-12-02 的反馈：「进入聊天之后是私聊分析和群聊分析。点击私聊分析才是
 * 当前聊天的界面」。这一屏之前**不存在**——进页面直接就是私聊结果页。
 */
export function PerspectiveChooser({ onPick }) {
  return h('div', { className: 'wl-analytics-choose' },
    h('h1', { className: 'wl-analytics-choose-title' }, '聊天分析'),
    h('p', { className: 'wl-analytics-choose-sub' },
      '选择你要进入的分析视角，深入了解关系网络、活跃时段与消息趋势。'),
    h('p', { className: 'wl-analytics-choose-label' }, '视角'),
    h('div', { className: 'wl-analytics-choose-list' },
      ...PERSPECTIVES.map((item) => h('button', {
        key: item.id,
        type: 'button',
        className: 'wl-analytics-choice',
        'data-perspective': item.id,
        onClick: () => onPick?.(item.id),
      },
      h('span', { className: 'wl-analytics-choice-main' },
        h('span', { className: 'wl-analytics-choice-title' }, item.title),
        h('span', { className: 'wl-analytics-choice-hint' }, item.hint)),
      h('span', { className: 'wl-analytics-choice-arrow', 'aria-hidden': 'true' }, '→')))))
}

/**
 * 群聊分析（截图里那一屏）：左栏群列表 + 右侧已选群 + 六张功能卡片。
 *
 * `account` 由页面传：群列表按账号读（多开时同一个群号在两个号里都有）。
 */
export function GroupAnalysis({ onBack, account, onJump }) {
  const [rawGroups, setGroups] = useState()
  const [picked, setPicked] = useState()
  const [query, setQuery] = useState('')
  const [reloadAt, setReloadAt] = useState(0)
  /** 当前展开的功能卡（`null` = 都没展开）。 */
  const [open, setOpen] = useState()
  /** 这个群的统计（`analytics.group` → `live_stats` 的 `only`）。 */
  const [stats, setStats] = useState()
  const [statsError, setStatsError] = useState(null)

  useEffect(() => {
    if (!account) {
      setGroups([])
      return undefined
    }
    const controller = new AbortController()
    setGroups(undefined)
    void (async () => {
      try {
        // 两路数据各管一件事：
        //   `contacts` 给群名 + 成员数（全量 1281 条，筛出 @chatroom）
        //   `sessions.list` 给**每个群最后一条消息的时间**（`ts`）——用户要求
        //   「群列表按最近消息时间排序」，那就得有这个时间。
        const [contactAnswer, sessionAnswer] = await Promise.all([
          api.contacts(account, { signal: controller.signal }),
          api.sessions(account, { signal: controller.signal }).catch(() => null),
        ])
        if (controller.signal.aborted) return

        const rows = Array.isArray(contactAnswer?.contacts) ? contactAnswer.contacts : []
        const sessions = Array.isArray(sessionAnswer)
          ? sessionAnswer
          : (Array.isArray(sessionAnswer?.sessions) ? sessionAnswer.sessions : [])

        // talker → 最后一条消息的时间（Unix 秒）。只取有值的。
        const lastAt = new Map()
        for (const row of sessions) {
          const ts = Number(row?.ts)
          if (row?.talker && Number.isFinite(ts) && ts > 0) lastAt.set(row.talker, ts)
        }

        // 群 = talker 带 `@chatroom`。侧车的 `kind: 'group'` 目前**不过滤**
        // （实测给回 1281 条全部联系人），所以这里自己筛，不依赖那个参数。
        const groups = rows
          .filter((row) => String(row.talker ?? '').includes('@chatroom'))
          .map((row) => ({
            talker: row.talker,
            name: row.name || row.remark || row.talker,
            memberCount: Number(row.memberCount) || 0,
            memberCountKnown: row.memberCountKnown === true,
            lastAt: lastAt.get(row.talker) ?? 0,
          }))
        // **按最近消息时间倒序**；从没聊过的（lastAt = 0）排在最后，
        // 它们内部再按人数多的在前——比按群号字母序有用。
        groups.sort((a, b) => {
          if (b.lastAt !== a.lastAt) return b.lastAt - a.lastAt
          return b.memberCount - a.memberCount
        })
        setGroups(groups)
      } catch (err) {
        if (err?.name === 'AbortError') return
        setGroups([])
      }
    })()
    return () => controller.abort()
  }, [account, reloadAt])

  // 选中群之后取这个群的统计（近 30 天）。换群、换账号都重取。
  useEffect(() => {
    if (!account || !picked) {
      setStats(undefined)
      setStatsError(null)
      return undefined
    }
    const controller = new AbortController()
    setStats(undefined)
    setStatsError(null)
    void (async () => {
      try {
        const until = Math.floor(Date.now() / 1000)
        const answer = await api.analyticsGroup(
          account,
          picked,
          { since: until - 30 * 86400, until },
          { signal: controller.signal },
        )
        if (controller.signal.aborted) return
        setStats(answer)
      } catch (err) {
        if (err?.name === 'AbortError') return
        setStatsError(err?.message ?? '读不到这个群的统计')
        setStats(null)
      }
    })()
    return () => controller.abort()
  }, [account, picked])

  const groups = Array.isArray(rawGroups) ? rawGroups : []
  const selected = groups.find((row) => row.talker === picked) ?? null
  // 统计里 `topContacts` 是**发言者**，不是成员表——摘要卡上的"发言成员"就是它。
  const speakers = Array.isArray(stats?.topContacts) ? stats.topContacts : []
  const summary = stats
    ? { total: stats.total ?? null, people: speakers.length }
    : null

  // 没选群时六张卡不可点（没有"这个群"可分析）；选了就全开。
  const disabled = !selected || stats === undefined
  const panel = (() => {
    if (!open || !selected) return null
    if (open === 'members') return h(MembersPanel, { group: selected, stats, onClose: () => setOpen(null) })
    if (open === 'detail') return h(DetailPanel, { stats, onClose: () => setOpen(null) })
    if (open === 'rank') return h(RankPanel, { stats, onClose: () => setOpen(null) })
    if (open === 'hours') return h(HoursPanel, { stats, onClose: () => setOpen(null) })
    if (open === 'media') return h(MediaPanel, { stats, onClose: () => setOpen(null) })
    if (open === 'messages') return h(MessagesPanel, { group: selected, onJump, onClose: () => setOpen(null) })
    return null
  })()

  return h('div', { className: 'wl-analytics', 'data-view': 'group' },
    h(Breadcrumb, {
      trail: [{ label: '聊天分析', onClick: onBack }, { label: '群聊分析' }],
    }),
    h('div', { className: 'wl-ga-layout' },
      h(GroupListPane, {
        groups,
        picked,
        query,
        onQuery: setQuery,
        onPick: (talker) => {
          setPicked(talker)
          setOpen(null)
        },
        onReload: () => setReloadAt(Date.now()),
        loading: rawGroups === undefined,
      }),
      h('div', { className: 'wl-ga-main' },
        h(PickedGroupCard, { group: selected, summary }),
        selected && statsError
          ? h('p', { className: 'wl-ga-note', 'data-tone': 'warn' },
            `这个群的统计读不出来：${statsError}`)
          : null,
        selected && stats === undefined && !statsError
          ? h('p', { className: 'wl-ga-note' }, '正在算这个群近 30 天的消息…')
          : null,
        h(GroupFeatureGrid, {
          features: GROUP_FEATURES,
          active: open,
          disabled,
          onOpen: (id) => setOpen((current) => (current === id ? null : id)),
        }),
        panel)))
}

export function Component() {
  const account = useAccount()
  /**
   * 当前在第几级：`null` = 还在选视角；`'private'` / `'group'` = 进到了第 1 级。
   *
   * 用户 2026-12-02：「进入聊天之后是私聊分析和群聊分析。点击私聊分析才是当前聊天的界面」。
   */
  const [view, setView] = useState(null)
  const [rawState, setState] = useState()
  const state = settle(rawState, INITIAL_STATE)

  // 「现在」取一次、整页生命周期不变：每次渲染都重取会让 `today` 的 `end` 跟着秒跑，
  // 而它进了请求参数，于是每帧都是一次新查询（与朋友圈页同一个理由）。
  const mountNow = useRefState(0)
  // 只认「像样的毫秒时间戳」：在没有真 ref 的环境里可能拿到别的值（测试桩串味时出现过
  // `true`），而 `!value` 这种真假判断会把 `true` 当成合法值留下，一路传到 `resolveRange`
  // 就报 `now 认不出：true`。判**类型**，不判真假。
  if (!Number.isFinite(mountNow.current) || mountNow.current <= 0) mountNow.current = Date.now()
  const now = mountNow.current

  /** 已经生效的时间范围：`{ preset, range }`。缺省「今天」。 */
  const [rawApplied, setApplied] = useState()
  const applied = settle(rawApplied, null)
  const preset = applied?.preset ?? 'today'
  const range = applied?.range ?? resolveRange('today', { now })
  const [rawCustom, setCustom] = useState()
  const custom = settle(rawCustom, INITIAL_CUSTOM)
  const [rawCustomMode, setCustomMode] = useState()
  const customMode = rawCustomMode === true

  const active = account.active

  /** 进来先读**缓存**（不打侧车）：「上次分析于 X」就是这里来的。 */
  useEffect(() => {
    if (!active) return undefined
    const controller = new AbortController()
    void (async () => {
      try {
        const answer = await api.analytics(active, { signal: controller.signal })
        if (controller.signal.aborted) return
        setState({
          ...INITIAL_STATE,
          cached: answer?.cached ?? null,
          hasLoaded: true,
        })
      } catch (err) {
        if (err?.name === 'AbortError') return
        // 读缓存失败同样是失败：**不许**说成「还没有分析过」（那会让人以为扫一遍就有了）。
        setState({ ...INITIAL_STATE, status: 'error', error: err, hasLoaded: true })
      }
    })()
    return () => controller.abort()
    // 换号：缓存是按账号存的，必须重读（与聊天页/资源页同一条）。
  }, [active])

  /**
   * 一次分析。「新的分析」走 `analytics.refresh`，「排除 / 恢复」走 `analytics.exclude`。
   *
   * 两个 op 在 Host 侧是**同一段** `run()`（同样的重扫 + 扣减 + 落盘），分开只为一件事：
   * 让「改了排除表」在信封上有一个说得清的名字（`analytics.exclude` 缺 `excluded`
   * 是 `bad_args`，不是「悄悄当成清空」——`rpc.test.js` 钉住这一点）。页面以前全走
   * `analytics.refresh`，`api.analyticsExclude` 从没被调用过（复审 C4 顺带发现的）。
   */
  const run = useCallback(async (excluded, nextRange = range, kind = 'refresh') => {
    if (!active) return
    setState((previous) => ({ ...settle(previous, INITIAL_STATE), status: 'loading', busy: true, error: null }))
    try {
      const options = {
        since: nextRange.start,
        until: nextRange.end,
        excluded,
        range: nextRange,
      }
      const view = kind === 'exclude'
        ? await api.analyticsExclude(active, options)
        : await api.analyticsRefresh(active, options)
      setState((previous) => {
        const base = settle(previous, INITIAL_STATE)
        return { ...base, status: 'ready', view, busy: false, error: null, requeryError: null, cached: base.cached }
      })
    } catch (err) {
      setState((previous) => {
        const base = settle(previous, INITIAL_STATE)
        // **已经画在屏幕上的那一份不因为一次失败被换掉**（终审 C4）：留在 `ready`，
        // 原因挂到 `requeryError` 上（结果区里是一句横幅 + 重试）；原来什么都没有才画失败块。
        if (base.view) return { ...base, status: 'ready', busy: false, requeryError: err, error: null }
        return { ...base, status: 'error', error: err, busy: false, requeryError: null }
      })
    }
  }, [active, range])

  /** 「新的分析」：从零开始（不带排除——排除是上一次分析的结论，不是这一次的输入）。 */
  const fresh = useCallback(() => {
    void run([])
  }, [run])

  /**
   * 「载入缓存」：把缓存里那一份直接画出来，**不重扫**（那是它存在的意义）。
   *
   * `completeness` 用 `completeness(缓存里的 stats)` **现算**，不是从缓存里读出来的：
   * `analytics.json` 只存 `{savedAt, range, excluded, stats}`（那份统计已经是排除之后、
   * 侧车怎么说就是什么样），完整性是 `stats` 的函数。以前这里写死 `completeness: null`，
   * 于是一份**没扫全**的旧扫描从缓存载入后，结果区不画「这次没扫全」，而同一份数字
   * 走「新的分析」时是画的——同一份数字，两条路两种说法（复审 C1）。
   * **现算**还有一个好处：判定规则改了之后，旧缓存也按新规则说真话，不必等用户重扫一次。
   */
  const load = useCallback(() => {
    setState((previous) => {
      const base = settle(previous, INITIAL_STATE)
      if (!base.cached) return base
      return {
        ...base,
        status: 'ready',
        view: {
          ...base.cached,
          cached: true,
          completeness: completeness(base.cached.stats),
          // 缓存里没有这两项：载入缓存**没有**刚写盘，也没有刚发生的写盘失败。
          cacheError: null,
        },
        busy: false,
      }
    })
  }, [])

  /** 排除一家：把「现在的排除表 + 它」交给 Host 重算（数字于是真的变小）。 */
  const exclude = useCallback((talker) => {
    const current = Array.isArray(state.view?.stats?.excluded) ? state.view.stats.excluded : []
    if (!talker || current.includes(talker)) return
    void run([...current, talker], state.view?.range ?? range, 'exclude')
  }, [state.view, range, run])

  /** 恢复一家：从排除表里去掉它（同样是 `analytics.exclude`——改的是那张表）。 */
  const restore = useCallback((talker) => {
    const current = Array.isArray(state.view?.stats?.excluded) ? state.view.stats.excluded : []
    void run(current.filter((one) => one !== talker), state.view?.range ?? range, 'exclude')
  }, [state.view, range, run])

  /** 换范围：这是一次**新分析**（在旧结果上换个标签会给出两套互相矛盾的数字）。 */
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
    const resolved = resolveRange(next, { now })
    setApplied({ preset: next, range: resolved })
    if (state.view) void run([], resolved)
  }, [now, range.startDay, range.endDay, state.view, run])

  const editCustom = useCallback((next) => {
    setCustom({ start: next?.start ?? '', end: next?.end ?? '', error: null })
  }, [])

  const applyCustom = useCallback((next) => {
    try {
      // 超长范围在 `resolveRange('custom', …)` 里就抛了（`MAX_RANGE_DAYS`，终审 C6）：这里
      // 把原因（「2015 → 2025 有 4000 天，超过 400 天的上限」）与它说的怎么办一起给出来，
      // 用户**不用先点下去等十分钟**才看到。
      const resolved = resolveRange('custom', { now, customStart: next?.start, customEnd: next?.end })
      setCustom({ start: next?.start ?? '', end: next?.end ?? '', error: null })
      setApplied({ preset: 'custom', range: resolved })
      if (state.view) void run([], resolved)
    } catch (err) {
      const hint = err?.suggestion ? `（${err.suggestion}）` : ''
      setCustom({
        start: next?.start ?? '',
        end: next?.end ?? '',
        error: `这两个日期用不了：${String(err?.message ?? err)}${hint}`,
      })
    }
  }, [now, state.view, run])

  // 账号清单的失败也进 pageStage（终审 C3）：它排在『没有账号』前面。
  const stage = pageStage({ ...state, account: active, accountStatus: account.status, accountError: account.error })
  const busy = state.busy === true

  // 第二轮反馈第 8 条：**不画账号行**（换号只在顶栏右上角）。账号读不到仍然进 `stage`
  // （上面那一行 `pageStage` 收到的 `accountError`），由失败块说。
  //
  // ## 两级导航（用户 2026-12-02 给的截图）
  //
  //   第 0 级：选「视角」——私聊分析 / 群聊分析
  //   第 1 级「私聊」：原来的分析结果页（范围选择 + 统计 + 图表）
  //   第 1 级「群聊」：左栏群列表 + 右侧六张功能卡片（`group-view.js`）
  //
  // 之前进这一页直接就是私聊结果页，**群聊分析整个缺失**。
  // `view` 为 `null` = 还停在视角选择；`'private'` / `'group'` = 进到第 1 级。
  if (view === null) {
    return h('div', { className: 'wl-analytics', 'data-view': 'choose' },
      h(PerspectiveChooser, { onPick: (next) => setView(next) }))
  }

  if (view === 'group') {
    return h(GroupAnalysis, {
      onBack: () => setView(null),
      account: active,
      // 「成员消息筛选与导出」那两下要真的跳过去：
      // `chat` 页认 `{ talker }`（`takeTarget`），`export` 页也认 `{ talker }`。
      onJump: (talker, page = 'chat') => goTo(page, talker ? { talker } : undefined),
    })
  }

  return h('div', { className: 'wl-analytics', 'data-stage': stage, 'data-view': 'private' },
    // 面包屑：能从私聊分析回到视角选择（用户截图里那一行）。
    h(Breadcrumb, {
      trail: [{ label: '聊天分析', onClick: () => setView(null) }, { label: '私聊分析' }],
    }),
    // 页头（对齐 WeFlow 截图）：大标题 + 一行范围说明。
    h('header', { className: 'wl-page-head' },
      h('div', { className: 'wl-page-head-main' },
        h('h1', { className: 'wl-page-title' }, '私聊分析'),
        h('p', { className: 'wl-page-subtitle' },
          range?.startDay ? `${range.startDay} – ${range.endDay}` : '选择范围后生成统计'))),
    h('div', { className: 'wl-analytics-body', 'data-status': state.status },
      h(StageBody, {
        stage,
        state,
        range,
        custom,
        customMode,
        busy,
        actions: {
          fresh,
          load,
          exclude,
          restore,
          range: { onPreset: pickPreset, onCustom: editCustom, onApply: applyCustom },
        },
      })))
}

// 冒烟从这里拿结果区（见上面那行 import 与 `analytics-blocks.js` 末尾的说明）。
Component.ANALYTICS_TEST_HOOKS = ANALYTICS_TEST_HOOKS
