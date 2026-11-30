// 年度报告页（`annual-report`）：选一年 → 一屏数字；或选一个人 → 我和 TA 的一年。
//
// ## 结构
//
//   AnnualReportPage
//   ├── AccountBar        看的是哪个微信号（共用件）
//   ├── 工具条            年份选择器（**渐进**：先给缓存、超时降级）+「双人报告」
//   ├── 一屏数字           `components/annual-blocks.js`（单人 AnnualBody / 双人 DualBody）
//   └── 整屏层             「全屏看」挂到 `shell.overlay` 的 `LiveTheater`（`Esc` 关闭）
//
// ## 三条不能踩的线
//
// 1. **年份选择器不等扫描**：进来先用手上知道的年份画出来（`yearList()` 同步返回的那份），
//    `reports.years` 回来再换。超时降级成「已知年份」，**不**让整页卡在一次全库扫描上、
//    也**不**画一个转圈的空选择器。
// 2. **`total: null` 不许说成 0**：判定与那句话在 `lib/live/reports.js`（`yearNote`），
//    页面只负责画。
// 3. **失败先判**：微信没运行 / 库打不开 / 侧车超时各有各的话（`pageStage`），
//    绝不显示成「这一年没有消息」。
//
// ## 全屏
//
// 报告挂在整屏层里（`openTheater(h(FullReport, …))`）。`Esc` 由 `LiveTheater` 负责
// （它挂载时就订阅了 `keydown`），页面**不再自己绑一个**——两处各绑一个，`Esc` 按一次
// 会走两条路，将来有一条改成「关掉整页」就变成了误操作。整屏里另有一个「关闭」按钮，
// 给鼠标用户与屏幕阅读器一个出口。
//
// ## 双人报告
//
// 「选一人」用会话列表（`useConversations`）：报告是「我和 TA 在这一年里说了多少」，
// 而会话列表就是「我跟谁有来往」那一份，且它带显示名（用户认人看名字，不认 wxid）。
import { h, useCallback, useEffect, useState } from '../../react.js'
import { dualSummary, pageStage, yearOptions } from '../../../../lib/live/reports.js'
import * as api from '../../api.js'
import { describeFailure, EmptyState, FailureReport } from '../../report.js'
import { settle, useRefState } from '../../state.js'
import { useAccount } from '../../components/account-bar.js'
import { useConversations, useResetOnAccount } from '../../components/conversation-list.js'
import { Avatar, displayName } from '../../components/conversation-rows.js'
import { AnnualBody, DualBody, ANNUAL_TEST_HOOKS } from '../../components/annual-blocks.js'
import { openTheater } from '../../shell/theater.js'
import { exportFileName, exportReport } from './export-image.js'

/** 一页的几档状态。`view` 是现在显示的那一份（单人 / 双人同形，靠 `kind` 分）。 */
const INITIAL_STATE = {
  status: 'welcome',
  view: null,
  kind: 'annual',
  error: null,
  busy: false,
}

/** 年份选择器的状态（`yearList()` 的结果，再加超时之后扫描回来的那一份）。 */
const INITIAL_YEARS = { rows: [], note: '', pending: false }

/** 「双人报告」选人的那一段。 */
const INITIAL_PICKER = { open: false, query: '' }

/**
 * 整屏里那一份：标题 + 关闭 + 一屏。它**不自己取数**——拿到的就是面板上那一份，
 * 所以全屏里的数字与面板上的一模一样（两处各算一遍就会出现两种数字）。
 */
export function FullReport({ view, kind, summary, onClose, onExport, busy }) {
  const body = kind === 'dual'
    ? h(DualBody, { view, summary, onExport, busy })
    : h(AnnualBody, { view, onExport, busy })
  return h('div', { className: 'wl-annual-full', 'data-report': kind },
    h('div', { className: 'wl-annual-full-bar' },
      h('span', { className: 'wl-annual-full-title' }, kind === 'dual'
        ? `我和 ${view?.name || '对方'} 的 ${view?.year ?? ''} 年`
        : `${view?.year ?? ''} 年度报告`),
      h('button', {
        type: 'button',
        className: 'wl-button',
        'data-action': 'close-theater',
        onClick: onClose,
      }, '关闭')),
    body)
}

/**
 * 年份选择器：一排胶囊（近的年份在前）。**每一格都能点**，包括还没数过条数的那一年。
 *
 * 与 `TalkerPicker` 同一条理由写成 `const`（注释紧贴声明的那个坑）。
 */
const YearPicker = ({ rows, active, onPick }) => {
  if (rows.length === 0) {
    return h('p', { className: 'wl-toolbar-note', 'data-years': 'empty' },
      '还不知道这台机器上有哪些年份；点「重新找一遍」。')
  }
  return h('div', { className: 'wl-res-presets wl-annual-years', role: 'group', 'aria-label': '选一年' },
    rows.map((row) => h('button', {
      key: row.year,
      type: 'button',
      className: 'wl-chip',
      'data-year': String(row.year),
      'data-count': row.count === null ? 'unknown' : String(row.count),
      'aria-pressed': row.year === active ? 'true' : 'false',
      title: row.count === null ? `${row.year} 年（还没数过条数）` : `${row.year} 年：${row.count} 条`,
      onClick: () => onPick(row.year),
    },
      h('span', { className: 'wl-chip-label' }, String(row.year)),
      row.count === null ? null : h('span', { className: 'wl-chip-count' }, String(row.count)))))
}

/**
 * 选人：会话列表里点一行。搜索框在前，与通讯录页同一个样子。
 *
 * 写成 `const` 而不是 `function`：这块的文档注释紧贴着声明，而「块注释 + 非导出 function」
 * 正是本仓库咬过人的那个坑（注释会被当成表达式的一部分，组件被静默求值）。`const` 不会。
 */
const TalkerPicker = ({ conversations, query, onQuery, onPick, onCancel }) => {
  const list = conversations.rows.filter((row) => !query
    || String(row.name ?? '').toLowerCase().includes(query.toLowerCase())
    || String(row.talker ?? '').toLowerCase().includes(query.toLowerCase()))
  return h('div', { className: 'wl-annual-picker', 'data-picker': 'talker' },
    h('div', { className: 'wl-search-bar' },
      h('input', {
        className: 'wl-search-input',
        type: 'search',
        placeholder: '找人（名字或 wxid）',
        'aria-label': '找人',
        value: query,
        onChange: (event) => onQuery(event.target.value),
      }),
      h('button', { type: 'button', className: 'wl-button', 'data-action': 'cancel-pick', onClick: onCancel }, '取消')),
    conversations.status === 'error'
      ? h(FailureReport, {
        error: conversations.error,
        className: 'wl-report-inline',
        onRetry: conversations.reload,
        retryLabel: '重试',
      })
      : conversations.status === 'loading'
        ? h('p', { className: 'wl-toolbar-note' }, '正在读会话列表…')
        : list.length === 0
          ? h(EmptyState, { text: query ? '没有匹配的会话' : '没有可以对比的会话', hint: '换个关键词试试。' })
          : h('div', { className: 'wl-annual-picker-list', role: 'list' },
            list.slice(0, 200).map((row) => h('button', {
              key: row.talker,
              type: 'button',
              className: 'wl-annual-picker-row',
              role: 'listitem',
              'data-talker': row.talker,
              title: row.talker,
              onClick: () => onPick(row),
            }, h(Avatar, { name: displayName(row), talker: row.talker }),
            h('span', { className: 'wl-annual-picker-name' }, displayName(row))))))
}

export function Component() {
  const account = useAccount()
  // 「现在」取一次：年份的默认值（今年）不该每次渲染都变（与其它页同一个理由）。
  //
  // ⚠️ **它必须紧跟在 `useAccount()` 后面**（与 `pages/sns/index.js` 同一条）：`useAccount`
  // 自己会占一个 `useState`（换号那个 `picked`），而渲染冒烟的桩按**调用顺序**编号槽位；
  // 写在页面 `useState` 之后，桩里整段状态会错位一格，第 1 个槽位在桩里读到的就是账号条的
  // 状态（`status: 'ready'`），于是「还没选年份」被看成「已经出结果」。
  // 真 React 里两种顺序都对（那是每个组件的槽位表），所以这条只在冒烟里才看得见——
  // 与 `render-harness.mjs` 文件头说的「槽位与调用顺序」是同一件事。
  const mountNow = useRefState(0)
  if (!mountNow.current) mountNow.current = Date.now()
  const now = mountNow.current
  const [rawState, setState] = useState()
  const state = settle(rawState, INITIAL_STATE)
  const [rawYears, setYears] = useState()
  const years = settle(rawYears, INITIAL_YEARS)
  const [rawPicker, setPicker] = useState()
  const picker = settle(rawPicker, INITIAL_PICKER)

  const active = account.active
  const conversations = useConversations(picker.open ? active : null)

  // 换号：年份表、正在看的那一份、选人的状态都属于上一个号，全部回到初始。
  const resetOnAccount = useCallback(() => {
    setState(INITIAL_STATE)
    setYears(INITIAL_YEARS)
    setPicker(INITIAL_PICKER)
  }, [])
  // 这里只读 `years.rows.length`——**不 bare 读**：`state.view` 可能是一个「有值但不是对象」
  // 的槽位（状态桩错位时就是），而 `years` 也可能还没设过。两处都先兜一层，页面不会因为
  // 「换号判定」这一步白屏（真 React 里它们本来就是 `INITIAL_*`，这一层只是把不变量写明）。
  const hasYears = Array.isArray(years?.rows) && years.rows.length > 0
  useResetOnAccount(active, state?.view || hasYears ? true : null, resetOnAccount)

  /**
   * 年份表：**渐进**。进来先读缓存（`reports.years` 的 `refresh: false`），有就同步画出来；
   * 然后真的扫一遍——超时（`yearList` 的 `timeoutMs`）就降级成已知年份，扫描继续跑、
   * 回来之后再补上条数。
   */
  useEffect(() => {
    if (!active) return undefined
    const controller = new AbortController()
    void (async () => {
      let cached = []
      try {
        const answer = await api.reportYears(active, { refresh: false, signal: controller.signal })
        cached = Array.isArray(answer?.rows) ? answer.rows : []
      } catch {
        cached = []            // 缓存读不出来不算失败：下面那一遍扫描才是权威
      }
      if (controller.signal.aborted) return
      setYears({ rows: yearOptions(cached, { now }), note: cached.length > 0 ? 'cached' : '', pending: true })
      try {
        const answer = await api.reportYears(active, { signal: controller.signal })
        if (controller.signal.aborted) return
        const rows = Array.isArray(answer?.rows) ? answer.rows : []
        setYears({ rows: yearOptions(rows, { now }), note: '', pending: false })
      } catch (err) {
        if (err?.name === 'AbortError') return
        // 扫不出来**不**清掉缓存里的年份：用户照样能选，只是没有条数。
        setYears((previous) => ({ ...settle(previous, INITIAL_YEARS), note: 'error', pending: false }))
      }
    })()
    return () => controller.abort()
  }, [active, now])

  /** 算某一年。`talker` 给了就是双人报告。 */
  const run = useCallback(async (year, talker) => {
    if (!active) return
    if (!Number.isInteger(year)) return
    const kind = typeof talker === 'string' && talker ? 'dual' : 'annual'
    setState((previous) => ({ ...settle(previous, INITIAL_STATE), status: 'loading', busy: true, kind, error: null }))
    try {
      const view = kind === 'dual'
        ? await api.dualReport(active, { year, talker })
        : await api.annualReport(active, { year })
      setState({ status: 'ready', view, kind, error: null, busy: false })
    } catch (err) {
      setState((previous) => ({ ...settle(previous, INITIAL_STATE), status: 'error', error: err, busy: false }))
    }
  }, [active])

  /** 点一个年份：单人报告。 */
  const pickYear = useCallback((year) => {
    setPicker(INITIAL_PICKER)
    void run(year, '')
  }, [run])

  /** 选好了人：双人报告（用**当前显示的那一年**，没有就今年）。 */
  const pickTalker = useCallback((row) => {
    const year = state.view?.year ?? yearOptions(years.rows, { now })[0]?.year
    setPicker(INITIAL_PICKER)
    void run(Number.isInteger(year) ? year : null, row?.talker)
  }, [state.view, years.rows, now, run])

  const openPicker = useCallback(() => setPicker({ open: true, query: '' }), [])
  const closePicker = useCallback(() => setPicker(INITIAL_PICKER), [])
  const setQuery = useCallback((query) => setPicker((previous) => ({ ...settle(previous, INITIAL_PICKER), query })), [])

  /** 重试：按现在显示的那一份重算（没有就今年、单人）。 */
  const retry = useCallback(() => {
    const year = state.view?.year ?? yearOptions(years.rows, { now })[0]?.year
    void run(Number.isInteger(year) ? year : null, state.kind === 'dual' ? (state.view?.talker ?? '') : '')
  }, [state, years.rows, now, run])

  const summary = state.kind === 'dual' && state.view
    ? dualSummary({ count: state.view.aCount }, { count: state.view.bCount }, {
      words: state.view.commonWords,
      byDay: state.view.byDay,
    })
    : null

  // —— 导出长图 ——
  const [rawExport, setExport] = useState()
  const exportState = settle(rawExport, { busy: false, notice: '', error: null })
  const doExport = useCallback(async () => {
    if (!active || !state.view) return
    setExport({ busy: true, notice: '', error: null })
    try {
      const saved = await exportReport(state.view, {
        summary,
        createCanvas: (width, height) => {
          const canvas = document.createElement('canvas')
          canvas.width = width
          canvas.height = height
          return { canvas, ctx: canvas.getContext('2d') }
        },
        cssVar: (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim(),
        encode: (canvas) => new Promise((resolve, reject) => {
          canvas.toBlob((blob) => {
            if (!blob) {
              reject(Object.assign(new Error('画布没有画出图（toBlob 给了空）'), { code: 'export_failed' }))
              return
            }
            void blob.arrayBuffer().then((buffer) => resolve(new Uint8Array(buffer)), reject)
          }, 'image/png')
        }),
        save: async (bytes, name) => {
          // base64 过 JSON：PNG 是二进制，`JSON.stringify(Uint8Array)` 会变成一串索引。
          let binary = ''
          for (let i = 0; i < bytes.length; i += 0x8000) {
            binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000))
          }
          return api.saveExport(active, { name, data: btoa(binary) })
        },
      })
      setExport({ busy: false, notice: `已导出到 ${saved.path || exportFileName(state.view)}`, error: null })
    } catch (err) {
      setExport({ busy: false, notice: '', error: err })
    }
  }, [active, state.view, summary])

  // —— 全屏：挂着的时候摆上台，收起时收台。**在 effect 里**（`openTheater` 是模块级
  // store，渲染期调会通知订阅者，React 会报「渲染期间更新另一个组件」）。
  const [rawFull, setFull] = useState()
  const full = rawFull === true && state.status === 'ready' && state.view !== null
  useEffect(() => {
    if (!full) return undefined
    openTheater(h(FullReport, {
      view: state.view,
      kind: state.kind,
      summary,
      onClose: () => setFull(false),
      onExport: () => void doExport(),
      busy: exportState.busy,
    }))
    return () => openTheater(null)
    // 依赖里刻意不写 `summary` / `state.view` 的引用：它们每次渲染都是新对象，
    // 会把整屏层反复重挂（滚动位置丢失、导出按钮闪）。只在「是不是要全屏」变化时重摆。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [full, state.kind, state.view?.year, state.view?.talker, exportState.busy])

  // 账号清单的失败也进 pageStage（终审 C3）：它排在『没有账号』前面。
  const stage = pageStage({ ...state, account: active, accountStatus: account.status, accountError: account.error })
  const body = state.kind === 'dual'
    ? h(DualBody, { view: state.view, summary, onExport: () => void doExport(), busy: exportState.busy })
    : h(AnnualBody, { view: state.view, onExport: () => void doExport(), busy: exportState.busy })

  return h('div', { className: 'wl-annual', 'data-stage': stage, 'data-kind': state.kind },
    // 页头（对齐 WeFlow 截图）：大标题 + 一行年份说明。
    h('header', { className: 'wl-page-head' },
      h('div', { className: 'wl-page-head-main' },
        h('h1', { className: 'wl-page-title' }, '年度报告'),
        h('p', { className: 'wl-page-subtitle' },
          state.view?.year ? `${state.view.year} 年` : '选一个年份，回顾这一年的消息'))),
    // 第二轮反馈第 8 条：**不画账号行**（换号只在顶栏右上角）；账号读不到仍由 `stage` 说。
    active
      ? h('div', { className: 'wl-res-toolbar wl-annual-toolbar' },
        h(YearPicker, {
          rows: hasYears ? years.rows : [],
          active: state.view?.year ?? null,
          onPick: pickYear,
        }),
        h('button', {
          type: 'button',
          className: 'wl-button',
          'data-action': 'dual',
          onClick: openPicker,
        }, '双人报告'),
        years.note === 'cached' || years.pending
          ? h('span', { className: 'wl-toolbar-note' }, '年份还在找，先给你知道的那些。')
          : years.note === 'error'
            ? h('span', { className: 'wl-toolbar-note', role: 'status' }, '没扫成这一遍，年份还是上次的那几个。')
            : null)
      : null,
    picker.open && active
      ? h(TalkerPicker, {
        conversations,
        query: picker.query,
        onQuery: setQuery,
        onPick: pickTalker,
        onCancel: closePicker,
      })
      : null,
    exportState.error
      ? h(FailureReport, {
        error: exportState.error,
        title: '没能导出这张长图',
        className: 'wl-report-inline',
        onRetry: () => void doExport(),
        retryLabel: '再试一次',
      })
      : null,
    exportState.notice ? h('p', { className: 'wl-contact-note', role: 'status', 'data-export': 'ok' }, exportState.notice) : null,
    h('div', { className: 'wl-annual-main', 'data-status': state.status },
      stage === 'no-account'
        ? h('div', { className: 'wl-res-empty', 'data-reason': 'no-account' },
          h(EmptyState, { text: '还没有可以看的微信账号', hint: '先打开微信并登录。' }))
        : stage === 'env' || stage === 'error' || stage === 'account-error'
          ? h(FailureReport, { error: stage === 'account-error' ? account.error : state.error, onRetry: retry, retryLabel: '重试' })
          : stage === 'loading'
            ? h('div', { className: 'wl-res-empty', 'data-reason': 'loading' },
              h(EmptyState, { text: '正在算这一年…', hint: '第一次会慢一点：要把这一年的聊天记录扫一遍。' }))
            : stage === 'ready' && state.view
              ? h('div', { className: 'wl-annual-result' },
                body,
                h('button', {
                  type: 'button',
                  className: 'wl-button',
                  'data-action': 'fullscreen',
                  onClick: () => setFull(true),
                }, '全屏看'))
              : h('div', { className: 'wl-res-empty', 'data-reason': 'welcome' },
                h(EmptyState, {
                  text: '选一年，看看那一年。',
                  hint: hasYears
                    ? '点上面的年份就开始算；想看和某个人的对比，点「双人报告」。'
                    : `这台机器上知道 ${yearOptions([], { now })[0].year} 年——点它就开始算。`,
                }))))
}

// 冒烟从这里拿一屏（见 `components/annual-blocks.js` 末尾的说明）：**挂在 `Component` 上**，
// 外壳只取 `Component`，所以冒烟从它身上就能拿到，不必去翻打包产物的模块表。
// 宿主不认识这个字段，也不会用它。
export { ANNUAL_TEST_HOOKS } from '../../components/annual-blocks.js'
export { exportFileName, exportReport } from './export-image.js'
Component.ANNUAL_TEST_HOOKS = ANNUAL_TEST_HOOKS
