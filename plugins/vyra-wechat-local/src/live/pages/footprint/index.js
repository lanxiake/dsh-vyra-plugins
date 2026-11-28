// 我的足迹页（`footprint`）：**这段时间我自己说了什么、说在哪、被 @ 了几次**。
//
// ## 结构
//
//   FootprintPage
//   ├── AccountBar         看的是哪个微信（共用件）
//   ├── 工具条             时间范围（共用件 `TimeRangePicker`，与资源页 / 朋友圈页 / 分析页同一份）
//   ├── 一句话              `totalNote()`：一共 N 条 / 这次扫到了 N 条但没扫全
//   ├── 每天几条            `components/charts.js` 的柱子（连续自然日，缺的那天是真的 0）
//   ├── 都在哪说            会话条 + 头像；点一行「看聊天」跳过去（`navigate.js`）
//   ├── 点了几次人          按天列出 @ 的个数 + @ 全员的那几条（单独说，不是「点人」）
//   ├── 完整性              只在真的不完整时画（`completeness.note` / `textNote`）
//   └── 空态 / 失败          微信没运行、没有账号、真没有、真出错——各有各的话
//
// ## 不能踩的线
//
// 1. **时间范围只有一份控件**：`TimeRangePicker` 是 Task 9 建的那一个，资源页、朋友圈页、
//    分析页都用它。这里**再拼一个**排布不同的范围条，就是第二个范围控件——两份的默认档、
//    日界、自定义校验迟早各走各的。
// 2. **`total: null` 不许说成 0**：那句话由 `lib/live/footprint.js` 的 `totalNote()` 给，
//    它不会在 `null` 时报数字；空态由 `emptyNote()` 给，不完整时绝不说「你一个字都没发」。
// 3. **失败先判**：「微信没运行」「侧车超时」「参数不对」都是失败块，不是空足迹。
// 4. **正文清洗与 @ 高亮用同一份**（`normalizeContent` + `splitMentions`）：两处各洗一遍
//    就会出现「列表说这条 @ 了人、正文里一个黄块都没有」。
// 5. **时间这一侧只认 Host 算好的秒**：范围由 `time-range.js` 给，按天分组由
//    `footprint-data.js` 补好；页面**不**做 `new Date(y, m, d)` 那种日算术。
import { h, useCallback, useEffect, useState } from '../../react.js'
import { MAX_RANGE_DAYS, PRESET_LABELS, resolveRange } from '../../../../lib/live/time-range.js'
import {
  dayNote,
  emptyNote,
  normalizeContent,
  rangeLine,
  splitMentions,
  totalNote,
} from '../../../../lib/live/footprint.js'
import * as api from '../../api.js'
import { EmptyState, FailureReport } from '../../report.js'
import { settle, useRefState } from '../../state.js'
import { goTo } from '../../navigate.js'
import { AccountBar, useAccount } from '../../components/account-bar.js'
import { Avatar } from '../../components/conversation-rows.js'
import { TimeRangePicker } from '../../components/resources-grid.js'
import { BarChart } from '../../components/charts.js'

/** 自定义日期的本地状态（与资源页 / 朋友圈页 / 分析页同一个形状：点「查看」才生效）。 */
const INITIAL_CUSTOM = { start: '', end: '', error: null }

/** 一页的四档：`idle`（还没选范围）/ `loading` / `ready` / `error`。 */
const INITIAL_STATE = { status: 'idle', view: null, error: null, busy: false }

/**
 * 「每天几条」最多画多少天。
 *
 * 与 `footprint-data.js` 的 `FOOTPRINT_MAX_DAYS`、以及 `time-range.js` 的 `MAX_RANGE_DAYS`
 * **是同一档**（终审 C6：原来这一页写死 400、别的页不设上限，同一个自定义范围在三页上
 * 三种说法）。从这里取，别处再写一个数就又分家了。
 */
const DAILY_MAX = MAX_RANGE_DAYS

/**
 * 一页的档位：**失败先判**（`no-account` → `error` → `env`），再是 loading / ready / idle。
 *
 * 与 `analytics.js` 的 `pageStage()` 同一个形状，但这里只有四档（这一页没有缓存、
 * 也没有排除），所以写在这里而不是去改分析页那份。**判定只看 `code`/`stage`**：
 * `env_not_ready` 或 `stage: 'env'` 算「环境」，其余都交给失败块自己说。
 *
 * @param {{ account: string|null, status: string, error: unknown }} input
 * @returns {'no-account'|'error'|'env'|'loading'|'ready'|'idle'}
 */
export function footprintStage({ account, status, error } = {}) {
  if (!account) return 'no-account'
  if (status === 'error') {
    const code = error?.code
    const stage = error?.stage
    return code === 'env_not_ready' || stage === 'env' ? 'env' : 'error'
  }
  if (status === 'loading') return 'loading'
  if (status === 'ready') return 'ready'
  return 'idle'
}

/**
 * 会话一行的显示名：侧车已经给了显示名，但「名字就是 wxid」那种情况要回落成「未命名」
 * （与头像件 `displayName` 同一条，别在这儿另写一份判断）。
 */
const talkerLabel = (row) => (row?.name && row.name !== row.talker ? row.name : (row?.name ? '未命名' : row?.talker ?? ''))

/**
 * 一行正文的高亮片段：`splitMentions` 切好，`isMention` 的那几段加深色。
 *
 * 片段拼回去与原文逐字相同（见 `footprint.js` 的切片契约），所以高亮永远与用户看到的那句话一致。
 * 空正文用 `[空消息]` 占位——那条不带高亮（它没有内容，也就没有 @）。
 */
export function MentionLine({ text, className }) {
  const parts = splitMentions(normalizeContent(text))
  return h('span', { className: className ?? 'wl-foot-text' },
    parts.map((part, index) => (part.isMention
      ? h('strong', { key: index, className: 'wl-foot-mention' }, part.text)
      : h('span', { key: index }, part.text))))
}

/**
 * 「每天几条」：连续自然日（`footprint-data.js` 已经补齐，缺的那天是真的 0）。
 *
 * 没有可画的日子时**不画空坐标轴**，说一句为什么——`total` 为 `null` 时说「这一批」，
 * 不说「一天都没有」。
 */
export function DailyFootBlock({ view }) {
  const rows = (Array.isArray(view?.byDay) ? view.byDay : []).slice(-DAILY_MAX)
  if (rows.length === 0) {
    return h('section', { className: 'wl-foot-block wl-foot-daily' },
      h('h3', { className: 'wl-foot-block-title' }, '每天发了几条'),
      h('p', { className: 'wl-foot-block-caption' }, '这段时间没有可画的日子。'))
  }
  const bars = rows.map((row) => ({
    label: row.day.slice(5),
    value: row.count,
    title: `${row.day}：${row.count} 条`,
  }))
  const peak = rows.reduce((best, row) => (row.count > best.count ? row : best), rows[0])
  return h('section', { className: 'wl-foot-block wl-foot-daily', 'data-peak': peak.day },
    h('h3', { className: 'wl-foot-block-title' }, '每天发了几条'),
    h('p', { className: 'wl-foot-block-caption' },
      dayNote({ day: peak.day, count: peak.count }) || `${peak.day}：${peak.count} 条`),
    h(BarChart, { bars, label: `每天我发的条数（${rows.length} 天）` }))
}

/**
 * 「都在哪说」：一行一个会话，主区点了就跳聊天页。
 *
 * 跳转走 `navigate.js` 的一次性目标（与资源页的「跳到原会话」同一条路）：主面板还没登记
 * 切页入口时 `goTo` 返回 `false`——那时**不假装跳了**，画一句「切不过去」。
 */
export function TalkersBlock({ view, onJump }) {
  const rows = Array.isArray(view?.byTalker) ? view.byTalker : []
  if (rows.length === 0) {
    return h('section', { className: 'wl-foot-block wl-foot-talkers' },
      h('h3', { className: 'wl-foot-block-title' }, '都在哪说'),
      h('p', { className: 'wl-foot-block-caption' }, '这段时间没有认得出是你发给谁的会话。'))
  }
  const top = rows[0].count || 1
  return h('section', {
    className: 'wl-foot-block wl-foot-talkers',
    'data-partial': view?.talkersPartial === true ? 'true' : undefined,
  },
    h('h3', { className: 'wl-foot-block-title' }, '都在哪说'),
    view?.talkersPartial === true
      ? h('p', { className: 'wl-foot-block-caption' }, '这里只列了前 30 个会话，还有更多。')
      : null,
    h('ol', { className: 'wl-foot-talker-list' },
      rows.map((row) => {
        const label = talkerLabel(row)
        return h('li', {
          key: row.talker,
          className: 'wl-foot-talker-row',
          'data-talker': row.talker,
          'data-count': String(row.count),
        },
          h(Avatar, { name: label, talker: row.talker }),
          h('span', { className: 'wl-foot-talker-name', title: row.talker }, label),
          h('span', { className: 'wl-foot-talker-bar', 'aria-hidden': 'true' },
            h('span', {
              className: 'wl-foot-talker-fill',
              style: { width: `${Math.max(2, Math.round((row.count / top) * 100))}%` },
            })),
          h('span', { className: 'wl-foot-talker-count' }, String(row.count)),
          h('button', {
            type: 'button',
            className: 'wl-foot-jump',
            'data-action': 'jump',
            'data-talker': row.talker,
            title: `在聊天里打开「${label}」`,
            onClick: () => onJump?.(row),
          }, '看聊天'))
      })))
}

/**
 * 「点了几次人」：按天列出 @ 的个数 + @ 全员的条数。
 *
 * **@ 全员不是点人**（`footprint.js` 的 `MENTION_ALL` 与文件头第 2 条）：它单独一行说
 * 「有 N 天 @ 了全体成员」，不并进「你 @ 了谁 37 次」——那是两件事。
 *
 * ⚠️ `view.mentions` / `view.atAll` 的形状由 `footprint-data.js` 的 `dayRows()` 给：
 * **数组** `[{ day, count }]`（侧车原来是 `{'2026-11-28': 1}` 这种对象）。这里只认数组；
 * 万一哪天门面换了形状，`dayCount()` 会把读不出的行算成 0 而不是 `NaN`——`NaN > 0` 恒假，
 * 「另有 N 条 @ 了全体成员」那一句就会**永远不出现**（复审抓到过一次：读取端按对象写、
 * 门面给的是数组，`allTotal` 恒为 `NaN`，那句话一次都没画过）。
 */

// 一行 `{ day, count }` 的条数：**只认非负整数**，读不出来就是 0（不是 `NaN`）。
// 用行注释而不是 /** */：块注释紧贴一个非导出的 `function` 会把它静默求值成一整个调用
// （本仓库踩过两次，冒烟的源码门禁会抓——这里就被抓了一次）。
function dayCount(row) {
  return Number.isSafeInteger(row?.count) && row.count >= 0 ? row.count : 0
}

// 按天求和（坏行算 0）。
function sumCounts(rows) {
  return (Array.isArray(rows) ? rows : []).reduce((sum, row) => sum + dayCount(row), 0)
}

export function MentionsBlock({ view }) {
  const days = Array.isArray(view?.mentions) ? view.mentions : []
  const atAllDays = Array.isArray(view?.atAll) ? view.atAll : []
  const total = sumCounts(days)
  const allTotal = sumCounts(atAllDays)
  if (days.length === 0 && atAllDays.length === 0) {
    return h('section', { className: 'wl-foot-block wl-foot-mentions' },
      h('h3', { className: 'wl-foot-block-title' }, '在群里 @ 了谁'),
      h('p', { className: 'wl-foot-block-caption' }, '这段时间群里的消息没有 @ 人。'))
  }
  return h('section', { className: 'wl-foot-block wl-foot-mentions' },
    h('h3', { className: 'wl-foot-block-title' }, '在群里 @ 了谁'),
    h('p', { className: 'wl-foot-block-caption', 'data-mentions': String(total) },
      total > 0 ? `这段时间你一共 @ 了 ${total} 次人。` : '这段时间没有 @ 具体的人。'),
    days.length > 0
      ? h('ul', { className: 'wl-foot-mention-list' },
        days.map((row) => h('li', {
          key: row.day,
          className: 'wl-foot-mention-day',
          'data-day': row.day,
          'data-count': String(row.count),
        },
          h('span', { className: 'wl-foot-mention-date' }, row.day),
          h('span', { className: 'wl-foot-mention-count' }, `${dayCount(row)} 次`))))
      : null,
    allTotal > 0
      ? h('p', { className: 'wl-foot-block-caption', 'data-at-all': String(allTotal) },
        `另有 ${allTotal} 条 @ 了全体成员——那是叫一群人，不算点某个人。`)
      : null)
}

/** 完整性那两句：**只在真发生时出现**（不完整 / 正文读不懂）。 */
export function FootprintHonesty({ view }) {
  const note = typeof view?.completeness?.note === 'string' ? view.completeness.note : ''
  const textNote = typeof view?.completeness?.textNote === 'string' ? view.completeness.textNote : ''
  const skipped = Number.isSafeInteger(view?.textSkipped) && view.textSkipped > 0 ? view.textSkipped : 0
  if (!note && !textNote && skipped === 0) return null
  return h('div', { className: 'wl-foot-honesty' },
    note ? h('p', { className: 'wl-res-skipped', role: 'status', 'data-complete': 'false' }, note) : null,
    textNote || skipped > 0
      ? h('p', { className: 'wl-foot-block-caption', 'data-text-skipped': String(skipped) },
        textNote || `另有 ${skipped} 条正文读不懂，只数了条数、没看有没有 @。`)
      : null)
}

/**
 * 一屏足迹：数字 + 四块。拿到的就是 `footprint-data.js` 归一过的那一份，
 * 这一层**不算数、不造话**（每句话都来自 `lib/live/footprint.js` 的纯函数）。
 */
export function FootprintBody({ view, onJump }) {
  const empty = view?.totalExact === true && view.total === 0
  return h('div', { className: 'wl-foot-body', 'data-empty': empty ? 'true' : 'false' },
    h('p', {
      className: 'wl-res-count',
      'data-total': view?.total === null || view?.total === undefined ? 'unknown' : String(view.total),
    }, totalNote(view)),
    empty
      ? h('div', { className: 'wl-res-empty', 'data-reason': 'empty' },
        h(EmptyState, {
          text: emptyNote({ ...view, skipped: view?.textSkipped }),
          hint: '换个范围再看看：今天 / 近 7 天 / 近 30 天 / 自定义。',
        }))
      : h('div', { className: 'wl-foot-blocks' },
        h(DailyFootBlock, { view }),
        h(TalkersBlock, { view, onJump }),
        h(MentionsBlock, { view })),
    h(FootprintHonesty, { view }))
}

// ---------------------------------------------------------------------------
// 页面
// ---------------------------------------------------------------------------

// 一页的几档各画一块。⚠️ 用行注释而不是块注释 + `function`：块注释紧贴一个**非导出的**
// `function` 会让组件被静默求值成一整个调用（本仓库踩过两次），冒烟的源码门禁会抓它。
const StageBody = ({ stage, state, range, custom, customMode, actions }) => {
  if (stage === 'no-account') {
    return h('div', { className: 'wl-res-empty', 'data-reason': 'no-account' },
      h(EmptyState, { text: '还没有可以看的微信账号', hint: '先打开微信并登录。' }))
  }
  if (stage === 'error' || stage === 'env') {
    return h(FailureReport, { error: state.error, onRetry: actions.retry, retryLabel: '重试' })
  }
  if (stage === 'loading') {
    return h('div', { className: 'wl-res-empty', 'data-reason': 'loading' },
      h(EmptyState, { text: '正在数你的足迹…', hint: '第一次会慢一点：要把这段时间的聊天记录扫一遍。' }))
  }
  if (stage === 'ready' && state.view) {
    return h(FootprintBody, { view: state.view, onJump: actions.jump })
  }
  return h('div', { className: 'wl-res-empty', 'data-reason': 'idle' },
    h(EmptyState, {
      text: '选一个时间范围，看看你这段时间说了什么。',
      hint: `现在是「${PRESET_LABELS[range.preset] ?? '今天'}」：点上面的范围就开始数。`,
    }),
    h('div', { className: 'wl-res-toolbar wl-foot-toolbar' },
      h(TimeRangePicker, {
        preset: range.preset,
        customMode,
        custom,
        ...actions.range,
        label: rangeLine(range.preset, range),
      })))
}

export function Component() {
  const account = useAccount()
  const [rawState, setState] = useState()
  const state = settle(rawState, INITIAL_STATE)

  // 「现在」取一次、整页生命周期不变：每次渲染都重取会让 `today` 的 `end` 跟着秒跑，
  // 而它进了请求参数，于是每帧都是一次新查询（与其它页同一个理由）。
  const mountNow = useRefState(0)
  if (!mountNow.current) mountNow.current = Date.now()
  const now = mountNow.current

  /** 已经生效的时间范围：`{ preset, range }`。缺省「今天」（`time-range.js` 的默认档）。 */
  const [rawApplied, setApplied] = useState()
  const applied = settle(rawApplied, null)
  const preset = applied?.preset ?? 'today'
  const range = applied?.range ?? resolveRange('today', { now })
  const [rawCustom, setCustom] = useState()
  const custom = settle(rawCustom, INITIAL_CUSTOM)
  const [rawCustomMode, setCustomMode] = useState()
  const customMode = rawCustomMode === true

  const active = account.active

  /**
   * 数一遍这段的足迹。`nextRange` 缺省用现在生效的那一个。
   *
   * 换范围不在这里连带重扫：`pickPreset` 决定「点了 preset 就立刻数一次」，而「自定义」
   * 要等两个日期都填好、点了「查看」才算（少填一头就查，会让每敲一位日期发一次全库扫描）。
   */
  const run = useCallback(async (nextRange = range) => {
    if (!active) return
    setState((previous) => ({ ...settle(previous, INITIAL_STATE), status: 'loading', busy: true, error: null }))
    try {
      const view = await api.footprintGet(active, {
        since: nextRange.start,
        until: nextRange.end,
        range: nextRange,
      })
      setState({ status: 'ready', view, error: null, busy: false })
    } catch (err) {
      setState((previous) => ({ ...settle(previous, INITIAL_STATE), status: 'error', error: err, busy: false }))
    }
  }, [active, range])

  // 换号：正在看的那一份属于上一个号，回到「选个范围」（与其它页同一条）。
  useEffect(() => {
    setState(INITIAL_STATE)
  }, [active])

  const retry = useCallback(() => { void run() }, [run])

  /** 点一行「看聊天」：跳聊天页并带上目标。主面板没登记时**不假装跳了**。 */
  const jump = useCallback((row) => {
    if (!row?.talker) return
    if (goTo('chat', { talker: row.talker, name: row.name })) return
    // 停在 **error** 档：失败块会把「切不过去」与「怎么办」说出来。留在原来的档位
    // （`idle` / `ready`）上，这句错误就没人画——点了没反应，比报错更糟。
    setState((previous) => ({
      ...settle(previous, INITIAL_STATE),
      status: 'error',
      busy: false,
      error: Object.assign(new Error('主面板还没准备好，切不过去；稍等一下再点一次「看聊天」。'), {
        code: 'bad_args',
        suggestion: '等页面加载完再点；也可以直接去聊天页选这个会话。',
      }),
    }))
  }, [])

  /** 换范围：点了 preset 就**立刻按新范围数一次**（不是「在旧结果上换个标签」）。 */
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
    void run(resolved)
  }, [now, range.startDay, range.endDay, run])

  const editCustom = useCallback((next) => {
    setCustom({ start: next?.start ?? '', end: next?.end ?? '', error: null })
  }, [])

  const applyCustom = useCallback((next) => {
    try {
      const resolved = resolveRange('custom', { now, customStart: next?.start, customEnd: next?.end })
      setCustom({ start: next?.start ?? '', end: next?.end ?? '', error: null })
      setApplied({ preset: 'custom', range: resolved })
      void run(resolved)
    } catch (err) {
      setCustom({
        start: next?.start ?? '',
        end: next?.end ?? '',
        error: `这两个日期用不了：${String(err?.message ?? err)}`,
      })
    }
  }, [now, run])

  const stage = footprintStage({ account: active, status: state.status, error: state.error })
  const busy = state.busy === true

  return h('div', { className: 'wl-foot', 'data-stage': stage, 'data-busy': busy ? 'true' : undefined },
    h(AccountBar, {
      accounts: account.accounts,
      active,
      error: account.status === 'error' ? (account.error?.message ?? String(account.error)) : null,
      onPick: account.pick,
    }),
    // 工具条常驻：失败之后也要能换个范围再试（只给「重试」会把人钉死在同一个范围上）。
    active
      ? h('div', { className: 'wl-res-toolbar wl-foot-toolbar' },
        h(TimeRangePicker, {
          preset,
          customMode,
          custom,
          onPreset: pickPreset,
          onCustom: editCustom,
          onApply: applyCustom,
          label: rangeLine(preset, range),
        }))
      : null,
    h('div', { className: 'wl-foot-main', 'data-status': state.status },
      h(StageBody, {
        stage,
        state,
        range,
        custom,
        customMode,
        actions: {
          retry,
          jump,
          range: { onPreset: pickPreset, onCustom: editCustom, onApply: applyCustom },
        },
      })))
}

// ---------------------------------------------------------------------------
// 测试钩子：渲染冒烟的桩**不保存挂载之后的 `setState`**（见 `src/live/state.js` 文件头），
// 所以「数完之后那一屏长什么样」从页面的树里走不到。把这一屏按值交出去，冒烟直接喂它。
// 与 `ANALYTICS_TEST_HOOKS` / `ANNUAL_TEST_HOOKS` 同一个做法：冻结对象，不改运行时行为
// （宿主不认识这个字段，也不会用它）。
// ---------------------------------------------------------------------------
export const FOOTPRINT_TEST_HOOKS = Object.freeze({
  FootprintBody,
  // 失败块本身也交出去：桩不保存挂载之后的 `setState`，所以「切不过去」那一屏只能这样看。
  FailureReportOf: (props) => FailureReport(props),
  DailyFootBlock,
  TalkersBlock,
  MentionsBlock,
  MentionLine,
})

// 冒烟从 `Component` 上就能拿到（外壳只取 `Component`，不必去翻打包产物的模块表）。
Component.FOOTPRINT_TEST_HOOKS = FOOTPRINT_TEST_HOOKS
