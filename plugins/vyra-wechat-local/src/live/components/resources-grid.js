// 资源浏览页的两块**共用件**：时间范围的控件、以及「流」本身（状态 + 网格 / 列表）。
//
// 为什么不直接写在页面里：页面（`src/live/pages/resources/index.js`）负责把控件、网格、
// 查看器拼起来；而「换范围 / 换分档 / 删掉一条之后要不要重查」这些规矩只能有**一份**。
// 所以：
//
//   useMediaStream(account, query)   数据：`media.index` + 删除一条 + 重试
//   TimeRangePicker({ … })           控件：今天 / 近 7 天 / 近 30 天 / 自定义 + 两个日期
//   MediaGrid({ … })                 网格：图片是 <img>、视频是「有播放符的瓦片」
//   MediaList({ … })                 列表：一行一条（与网格同一批条目，换一种读法）
//   MediaBody({ … })                 按状态挑一种画法（失败不伪装成空的唯一落点）
//
// 三条不能踩的线（与 `lib/live/resources.js` 文件头那四条配套，一在判定、一在画）：
//
//   1. **失败不画成空结果**：状态由 `emptyView()` 判，`ready` 之外一律不画网格。
//   2. **删一条之后不整页重查**：`media.delete` 成功就从手上那一份里摘掉——重查一次会
//      让「共几条」这句悄悄变少，而用户只删了一条。`removed: false`（本来就没有）也摘掉：
//      既然磁盘上没有，它就不该再出现在「本机有的媒体」里。
//   3. **DOM 顺序 = 时间顺序**（侧车已经按时间倒序给），不在这里再排一遍。
//
// 对齐 WeFlow `ResourcesPage`（Task 7）之后多出来的三样东西，都只在这一层：
//
//   * **会话筛选**（`FilterBar` 里的下拉框）：会话清单来自会话列表（`sessions.list`），
//     **读不到就只说读不到**，不给一个空下拉框冒充「没有会话」；
//   * **多选 + 批量删缓存**：勾选只存在页面上，一条一条真的发 `media.delete`，
//     结果按「删掉 / 本来就没有 / 失败」分开数——三种结局不许合并成一句「完成」；
//   * **网格 / 列表两种视图**：同一批条目、同一套动作，只是排法不同。
import { h, useCallback, useEffect, useState } from '../react.js'
import * as api from '../api.js'
import { mediaUrl } from '../media-url.js'
import {
  PRESET_LABELS,
  RANGE_PRESETS,
  resolveRange,
} from '../../../lib/live/time-range.js'

/**
 * 时间范围控件**默认**画哪几档。
 *
 * `RANGE_PRESETS` 里还有一档 `all`（不设下界），它是给朋友圈页的（用户第 4 条）。
 * 资源页与足迹页不该跟着多出一档「全部」——那两页是「最近这一段的图 / 足迹」，
 * 点「全部」会让它们扫整个库。要「全部」的页面自己传 `presets`。
 */
const DEFAULT_PICKER_PRESETS = Object.freeze(RANGE_PRESETS.filter((key) => key !== 'all'))
import {
  EMPTY_COPY,
  appendMedia,
  deleteOutcome,
  emptyView,
  hasMoreMedia,
  itemsForAccount,
  mediaItem,
} from '../../../lib/live/resources.js'
import { EmptyState, FailureReport } from '../report.js'
import { settle, useRefState } from '../state.js'
import { useResetOnAccount } from './conversation-list.js'

/** 一页取多少条。侧车一次扫描是常数开销，所以这个数只决定「一屏多少瓦片」。 */
export const PAGE_SIZE = 120

/** 网格的状态：`{ status, items, view, error, account }`。`view` 是侧车那份（含 total / scanned）。 */
const INITIAL_STREAM = {
  status: 'idle', items: [], view: null, error: null, account: null,
  offset: 0, hasMore: false, loadingMore: false, moreError: null,
}

/** 侧车返回的一页 → 能画的条目（坏条目跳过）。 */
export function mediaItemsOf(view) {
  return view.items.map((item) => mediaItem(item)).filter(Boolean)
}

/** 两种排法（与 WeFlow 的网格 / 列表一致）。 */
export const MEDIA_VIEWS = ['grid', 'list']
export const MEDIA_VIEW_LABELS = { grid: '网格', list: '列表' }

/**
 * 一次「媒体流」的查询：范围（秒，闭区间）+ 分档（`all` / `image` / `video`）+ 可选会话。
 *
 * @typedef {{ start: number, end: number, preset: string, startDay: string, endDay: string }} RangeQuery
 */

/**
 * 媒体流。`query` 变了就重查（时间范围、分档、会话都算变）；`reload()` 是「重试」。
 *
 * **在途请求换代**（与通讯录页同一套）：切得快时，晚到的旧结果不能覆盖新的——
 * 否则用户点了「近 7 天」，屏幕上是「今天」的数据。
 *
 * **换号必须从零开始**（复审 C6）：上一号的结果一条都不能留着。这里做两件事：
 *   1. 渲染期与 `account` 比对（`useResetOnAccount`，与聊天页/通讯录页同一份写法），
 *      换号就当场把状态清回 `INITIAL_STREAM`——effect 要到提交之后才跑，中间那一帧里
 *      「上一号的条目」还挂在状态上，而 `MediaTile` 会**按当前账号**为它们拼媒体地址；
 *   2. 每条状态都记着「这是哪个号查出来的」（`account`），页面据此只画属于当前号的条目
 *      （`itemsForAccount`）——即使有谁漏了清，也画不出别人的图。
 * 两条都在，是因为它们防的不是同一件事：① 让状态回到干净，② 让「干净」这件事在渲染时
 * 就能验证。
 *
 * `talker` 给了就只查那一个会话（WeFlow 的「联系人」下拉框）。它进了请求而不是在页面里筛：
 * 在页面里筛意味着「切到某个群」时拿到的仍然是全库那 120 条里碰巧属于它的几条。
 *
 * @param {string|null} account
 * @param {{ range: RangeQuery|null, kind: '' | 'image' | 'video', talker?: string }} query
 *   `kind: ''` = 两种都要（侧车按缺省处理，请求里不带这个键）
 */
export function useMediaStream(account, query) {
  const [rawState, setState] = useState()
  const state = settle(rawState, INITIAL_STREAM)
  const [reloadAt, setReloadAt] = useState(0)
  const generation = useRefState(0)
  const paging = useRefState(false)

  // 换号：**在渲染期**把状态清回初始（理由见上面第 1 条）。
  useResetOnAccount(account, state.account, () => setState(INITIAL_STREAM))

  const range = query?.range ?? null
  const kind = query?.kind ?? ''
  const talker = query?.talker ?? ''
  const start = range?.start ?? null
  const end = range?.end ?? null

  useEffect(() => {
    generation.current += 1
    paging.current = false
    const mine = generation.current
    if (!account || start === null || end === null) {
      setState(INITIAL_STREAM)
      return undefined
    }
    const controller = new AbortController()
    setState({ ...INITIAL_STREAM, status: 'loading', account })
    void (async () => {
      try {
        const view = await api.mediaIndex(account, {
          kind: kind || undefined,
          since: start,
          until: end,
          limit: PAGE_SIZE,
          talker: talker || undefined,
          signal: controller.signal,
        })
        if (controller.signal.aborted || mine !== generation.current) return
        // **坏条目跳过**（拼不出媒体地址的那几种），不猜也不画破图。
        const items = mediaItemsOf(view)
        setState({
          ...INITIAL_STREAM, status: 'ready', items, view, account,
          offset: view.items.length, hasMore: hasMoreMedia(view, PAGE_SIZE),
        })
      } catch (err) {
        if (err?.name === 'AbortError' || mine !== generation.current) return
        setState({ ...INITIAL_STREAM, status: 'error', error: err, account })
      }
    })()
    return () => controller.abort()
  }, [account, start, end, kind, talker, reloadAt])

  const reload = useCallback(() => setReloadAt((at) => at + 1), [])

  /**
   * 接着取下一页并追加到已有条目后面。
   * 偏移量按索引里已经取过的条数算，不受本页删掉几条的影响；翻页失败时保留已有内容。
   */
  const loadMore = useCallback(async () => {
    const { status, hasMore, offset } = state
    if (status !== 'ready' || !hasMore || paging.current || state.account !== account) return
    paging.current = true
    const mine = generation.current
    /** 只改写这一代查询的结果。 */
    const patch = (change) => setState((previous) => {
      const current = settle(previous, INITIAL_STREAM)
      if (mine !== generation.current || current.status !== 'ready' || current.account !== account) return current
      return change(current)
    })
    patch((current) => ({ ...current, loadingMore: true, moreError: null }))
    try {
      const view = await api.mediaIndex(account, {
        kind: kind || undefined, since: start, until: end, limit: PAGE_SIZE, offset, talker: talker || undefined,
      })
      const more = mediaItemsOf(view)
      const nextOffset = offset + view.items.length
      patch((current) => ({
        ...current,
        items: appendMedia(current.items, more),
        offset: nextOffset,
        hasMore: hasMoreMedia({ ...view, offset }, PAGE_SIZE),
        loadingMore: false,
      }))
    } catch (err) {
      patch((current) => ({ ...current, loadingMore: false, moreError: err }))
    } finally {
      if (mine === generation.current) paging.current = false
    }
  }, [state, account, start, end, kind, talker])

  /**
   * 删掉一条缓存并从手上这份里摘掉。成功（含「本来就没有」）返回 `deleteOutcome()` 的
   * 结论，失败返回 `{ error }`。
   *
   * **不从磁盘重查**：见文件头第 2 条。页面上那条立刻消失，`total` 由调用方按「少了一条」
   * 处理（它是侧车当时说的数，此刻正好少 1，页面据此显示，而不是假装没删过）。
   *
   * 把 `item.kind` 一路带下去（复审 C3）：缓存键里有它，少了它视频那条永远删不到，
   * 而页面会把 `removed: false` 说成「已删掉」。回执怎么说不在这里（`deleteOutcome`）。
   */
  const remove = useCallback(async (item) => {
    if (!account || !item) return { error: new Error('还没有账号，删不了') }
    let result
    try {
      result = await api.deleteMedia(account, {
        talker: item.talker,
        localId: item.localId,
        ts: item.time,
        kind: item.kind,
      })
    } catch (err) {
      return { error: err }
    }
    setState((previous) => {
      const current = settle(previous, INITIAL_STREAM)
      if (current.status !== 'ready' || current.account !== account) return current
      const items = current.items.filter((entry) => entry.key !== item.key)
      const view = current.view && Number.isSafeInteger(current.view.total)
        ? { ...current.view, total: Math.max(0, current.view.total - 1) }
        : current.view
      return { ...current, items, view }
    })
    return deleteOutcome(result, item)
  }, [account])

  return { ...state, reload, remove, loadMore }
}

/**
 * 时间范围的控件：一排 preset 胶囊 + 自定义时两个日期框。
 *
 * 自定义的两个日期**只有在两个都填了之后才生效**（由页面调 `onChange` 之前判定）：
 * 只填一头就立刻查，会让用户每敲一位日期就发一次侧车扫描。
 *
 * 本组件**直接**挂在页面的树上（不是页面 map 出来的结果）：渲染冒烟的遍历器只展开
 * 它自己走到的元素里的函数组件，页面若把 `TimeRangePicker(...)` 的返回值塞进树里，
 * 那两格日期在冒烟里就看不见了（真 React 没这问题）。
 *
 * @param {object} props
 * @param {string} props.preset 当前**已经生效**的范围档（决定哪一格按下去）
 * @param {boolean} [props.customMode] 两个日期框开着没有（点「自定义」之后才开；与 `preset` 分开）
 * @param {{ start?: string, end?: string, error?: string|null }} props.custom
 * @param {(preset: string) => void} props.onPreset
 * @param {(custom: { start?: string, end?: string }) => void} props.onCustom
 * @param {(custom: { start?: string, end?: string }) => void} props.onApply 点了「查看」
 * @param {string} [props.label] 当前范围的一句说明
 * @param {string[]} [props.presets] 要画哪几档。默认 `DEFAULT_PICKER_PRESETS`（今天 / 近 7 天 /
 *   近 30 天 / 自定义）——**「全部」不在默认里**：资源页与足迹页都是「最近这一段的图 / 足迹」，
 *   多一个「全部」只会让它们扫全库。朋友圈页单独传它需要的档（含「全部」）。
 */
export function TimeRangePicker({
  preset, customMode, custom, onPreset, onCustom, onApply, label, presets,
}) {
  const start = custom?.start ?? ''
  const end = custom?.end ?? ''
  const keys = Array.isArray(presets) && presets.length > 0 ? presets : DEFAULT_PICKER_PRESETS
  return h('div', { className: 'wl-res-range' },
    h('div', { className: 'wl-res-presets', role: 'group', 'aria-label': '时间范围' },
      keys.map((key) => h('button', {
        key,
        type: 'button',
        className: 'wl-chip',
        'data-preset': key,
        'aria-pressed': key === preset ? 'true' : 'false',
        onClick: () => onPreset(key),
      }, PRESET_LABELS[key]))),
    customMode === true
      ? h('div', { className: 'wl-res-custom' },
        h('label', { className: 'wl-toolbar-field' },
          '从',
          h('input', {
            className: 'wl-select',
            type: 'date',
            'aria-label': '自定义范围的开始日期',
            value: start,
            onChange: (event) => onCustom({ start: event.target.value, end }),
          })),
        h('label', { className: 'wl-toolbar-field' },
          '到',
          h('input', {
            className: 'wl-select',
            type: 'date',
            'aria-label': '自定义范围的结束日期',
            value: end,
            onChange: (event) => onCustom({ start, end: event.target.value }),
          })),
        h('button', {
          type: 'button',
          className: 'wl-button',
          'data-action': 'apply-custom',
          disabled: !start || !end,
          onClick: () => onApply({ start, end }),
        }, '查看'),
        custom?.error ? h('span', { className: 'wl-toolbar-note', role: 'status' }, custom.error) : null)
      : label
        ? h('span', { className: 'wl-toolbar-note', 'data-range-label': label }, label)
        : null)
}

/**
 * 「快捷范围」：WeFlow 工具栏上那一排 `1天 / 1周 / 1月 / 3月 / 1年`。
 *
 * 与 `TimeRangePicker` 的 preset **不是一回事**：那一排是 `time-range.js` 的四个**档**
 * （今天 / 近 7 天 / 近 30 天 / 自定义），这里的按钮是**换算成「自定义」范围**去查的——
 * 侧车只认秒数，90 天与 365 天都只能是「从哪天到哪天」。
 *
 * 为什么不用 `resolveRange(…, 'custom')` 算：它会走上限判定（`MAX_RANGE_DAYS`），
 * 而这里的每一档都比上限小；直接用 `resolveRange('custom')` 反而让「1 年」与「自定义」
 * 走到同一条错误路径上。所以：把日期算好，再交给同一个 `resolveRange`——
 * **日界只有一份**（`time-range.js`），这里只负责「今天是哪天、往回数几天」。
 *
 * @param {object} props
 * @param {number} props.now 页面挂载时取的「现在」（毫秒）
 * @param {string} props.startDay 当前生效范围的开始日
 * @param {string} props.endDay 当前生效范围的结束日
 * @param {(range: object) => void} props.onPick 选了一个快捷范围（给的是 `resolveRange` 的产物）
 */
export const QUICK_RANGES = Object.freeze([
  { key: '1d', label: '今天', days: 1 },
  { key: '7d', label: '近 7 天', days: 7 },
  { key: '1m', label: '近 30 天', days: 30 },
  { key: '3m', label: '近 3 个月', days: 90 },
  { key: '1y', label: '近 1 年', days: 365 },
])

/** `'2026-01-15'` － n 天（纯日历算术，不碰时区：日界由 `time-range.js` 算）。 */
export function shiftDayText(day, offset) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(String(day ?? ''))
  if (!match) return ''
  const base = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
  const next = new Date(base + offset * 86_400_000)
  return `${String(next.getUTCFullYear()).padStart(4, '0')}-${String(next.getUTCMonth() + 1).padStart(2, '0')}-${String(next.getUTCDate()).padStart(2, '0')}`
}

export function QuickRangeBar({ now, endDay, activeDays, onPick }) {
  const last = endDay || resolveRange('today', { now }).endDay
  return h('div', { className: 'wl-res-quick', role: 'group', 'aria-label': '快捷时间范围' },
    QUICK_RANGES.map((entry) => h('button', {
      key: entry.key,
      type: 'button',
      className: 'wl-chip wl-res-quick-chip',
      'data-quick': entry.key,
      'aria-pressed': activeDays === entry.days ? 'true' : 'false',
      onClick: () => {
        onPick(resolveRange('custom', {
          now,
          customStart: shiftDayText(last, -(entry.days - 1)),
          customEnd: last,
        }))
      },
    }, entry.label)))
}

/**
 * 会话筛选（WeFlow 的「联系人」下拉框）。`rows` 是会话列表；`status` 为 `error` 时
 * **只说读不到**并给重试——不给一个只剩「全部会话」的下拉框（那会被读成「没有会话」）。
 *
 * 写成 `const`（本仓库的坑：块注释紧贴非导出 `function` 会让组件被静默求值），
 * 但它是**导出**的，所以两个写法都安全；统一用 `const` 免得再踩。
 */
export const TalkerFilter = ({ status, rows, value, error, onPick, onRetry }) => {
  // `rows` / `status` 一律先兜底：状态桩的槽位错位时它们可能是 `undefined`，而这一块
  // 「读不到会话清单」本该是**最不容易崩**的那一块（它本来就是给失败准备的）。
  const list = Array.isArray(rows) ? rows : []
  const state = typeof status === 'string' ? status : 'idle'
  if (state === 'error') {
    return h('span', { className: 'wl-res-filter-note', 'data-filter': 'talkers', role: 'status' },
      `读不到会话列表，只能看全部：${String(error?.message ?? error ?? '')}`.slice(0, 160),
      h('button', { type: 'button', className: 'wl-link', 'data-action': 'retry-talkers', onClick: onRetry }, '重试'))
  }
  const options = state === 'ready' || list.length > 0 ? list : []
  return h('label', { className: 'wl-toolbar-field wl-res-filter' },
    '会话',
    h('select', {
      className: 'wl-select wl-res-talker',
      'data-filter': 'talkers',
      'aria-label': '只看哪个会话',
      disabled: state !== 'ready' && options.length === 0,
      value: typeof value === 'string' ? value : '',
      onChange: (event) => onPick(event.target.value),
    },
      h('option', { value: '' }, state === 'error' ? '全部会话（清单读不到）' : '全部会话'),
      options.slice(0, 400).map((row) => h('option', {
        key: row.talker,
        value: row.talker,
      }, `${String(row.name || row.talker)}${Number(row.count) > 0 ? `（${row.count}）` : ''}`))))
}

/**
 * 一块缩略图瓦片。**视频瓦片必须一眼看出是视频**：不加载视频字节（`preload` 一个几十兆的
 * mp4 只为拿一帧不值得），画一个底色 + 一个播放符 + 「视频」两个字。
 *
 * `data-media-kind` 是渲染冒烟与样式共用的钩子。
 *
 * 「结果」那一个槽（`outcome`）是批量删之后的一句结论：删掉了 / 本来就没有 / 没删掉。
 * 它只在一行上说一次，不在每块瓦片上重复。
 */
export function MediaTile({ item, account, selected, marked, outcome, onOpen, onJump, onDelete, onToggle, deleting }) {
  const url = mediaUrl({ account, talker: item.talker, localId: item.localId, time: item.time }, item.kind)
  const line = `${item.name} · ${item.dayLabel} ${item.timeLabel}`
  return h('div', {
    className: 'wl-res-tile',
    'data-media-kind': item.kind,
    'data-media-key': item.key,
    'data-selected': selected ? 'true' : undefined,
    'data-marked': marked ? 'true' : undefined,
  },
    h('button', {
      type: 'button',
      className: 'wl-res-open',
      title: `${line}${item.sizeLabel ? ` · ${item.sizeLabel}` : ''}`,
      onClick: () => onOpen(item),
    },
      // 视频不预载：瓦片上的信息已经够认，点开才去拿字节（媒体路由支持 Range）。
      item.kind === 'video' || !url
        ? h('span', { className: 'wl-res-placeholder', 'aria-hidden': true },
          h('span', { className: 'wl-res-play' }, '▶'))
        : h('img', {
          className: 'wl-res-image',
          src: url,
          alt: `${item.name} 的图片`,
          loading: 'lazy',
        }),
      item.kind === 'video' ? h('span', { className: 'wl-res-kind' }, '视频') : null),
    // 多选：一个复选框（WeFlow 是点信息条切换选中；这里用真的 checkbox，键盘也点得到）。
    h('label', { className: 'wl-res-pick', title: marked ? '取消选中' : '选中这一条（可批量删缓存）' },
      h('input', {
        type: 'checkbox',
        'data-action': 'toggle',
        checked: marked === true,
        'aria-label': `选中「${line}」`,
        onChange: () => onToggle(item),
      })),
    h('div', { className: 'wl-res-actions' },
      h('button', {
        type: 'button',
        className: 'wl-res-action',
        'data-action': 'jump',
        title: `跳到「${item.name}」原会话`,
        onClick: () => onJump(item),
      }, '跳到原会话'),
      h('button', {
        type: 'button',
        className: 'wl-res-action',
        'data-action': 'delete',
        title: '删掉本机这份解密缓存（微信的原图不动）',
        disabled: deleting,
        onClick: () => onDelete(item),
      }, deleting ? '删除中…' : '删除缓存')),
    outcome ? h('span', { className: 'wl-res-outcome', 'data-outcome': outcome.tone }, outcome.text) : null)
}

/**
 * 一条瓦片**真正要画的东西**——直接挂在本组件树上，而不是调用方 `map` 里拼好的结果。
 *
 * 与 `conversation-list.js` 的 `RowSlot` 同一个理由（那里写了整段）：渲染冒烟的遍历器
 * 只展开它自己走到的元素里的函数组件；页面把 `MediaTile(...)` 的结果塞进数组之后，
 * 那一行内部的一切（删除按钮、`data-media-key`）在冒烟里就整块看不见了（真 React 没这问题）。
 * 让 `MediaGrid` 产出 `PickSlot` 元素，遍历器就照常往下走。
 */
// 注意：本文件里**每一个**紧跟在块注释后面的组件都写成 `const`（本仓库的坑）：
// `/** … */` + 换行 + 非导出 `function` 时，JS 会把注释当成表达式的一部分，组件被静默求值成
// 一个字符串——页面上那些按钮的 props 全丢，而冒烟也只会读到「没有 `aria-pressed`」。
const PickSlot = ({ item, account, selected, marked, outcome, onOpen, onJump, onDelete, onToggle, deleting }) => (
  h(MediaTile, { item, account, selected, marked, outcome, onOpen, onJump, onDelete, onToggle, deleting })
)

/**
 * 网格。`status` 不是 `ready` 时由页面自己画空态/失败块——这里只管「有东西」的那一种。
 *
 * @param {object} props
 * @param {Array<object>} props.items 当前分档下要画的条目（时间倒序）
 * @param {string} props.account
 * @param {string|null} props.selectedKey 查看器里那一条
 * @param {Set<string>} [props.marked] 勾选了的那几条
 * @param {Record<string, {text: string, tone: string}>} [props.outcomes] 批量删之后每条的结论
 * @param {(item: object) => void} props.onOpen
 * @param {(item: object) => void} props.onJump
 * @param {(item: object) => void} props.onDelete
 * @param {(item: object) => void} [props.onToggle]
 * @param {string|null} props.deletingKey
 */
export function MediaGrid({ items, account, selectedKey, marked, outcomes, onOpen, onJump, onDelete, onToggle, deletingKey }) {
  return h('div', { className: 'wl-res-grid', role: 'list', 'aria-label': '媒体' },
    items.map((item) => h(PickSlot, {
      key: item.key,
      item,
      account,
      selected: item.key === selectedKey,
      marked: marked?.has?.(item.key) === true,
      outcome: outcomes?.[item.key] ?? null,
      onOpen,
      onJump,
      onDelete,
      onToggle,
      deleting: deletingKey === item.key,
    })))
}

/**
 * 列表视图（WeFlow 的 `stream-grid-list` 一档）：一行一条，左边小缩略图、右边信息，
 * 动作与网格完全一样（同一个 `MediaTile` 的行内动作集）。**读的是同一批条目**——
 * 「列表里点一条」与「网格里点一条」打开的必须是同一条。
 */
export function MediaList({ items, account, selectedKey, marked, outcomes, onOpen, onJump, onDelete, onToggle, deletingKey }) {
  return h('div', { className: 'wl-res-list', role: 'list', 'aria-label': '媒体（列表）' },
    items.map((item) => {
      const url = mediaUrl({ account, talker: item.talker, localId: item.localId, time: item.time }, item.kind)
      const outcome = outcomes?.[item.key] ?? null
      return h('div', {
        key: item.key,
        className: 'wl-res-row',
        role: 'listitem',
        'data-media-kind': item.kind,
        'data-media-key': item.key,
        'data-selected': item.key === selectedKey ? 'true' : undefined,
        'data-marked': marked?.has?.(item.key) === true ? 'true' : undefined,
      },
        h('button', {
          type: 'button',
          className: 'wl-res-row-open',
          onClick: () => onOpen(item),
        },
          item.kind === 'video' || !url
            ? h('span', { className: 'wl-res-row-thumb wl-res-placeholder', 'aria-hidden': true },
              h('span', { className: 'wl-res-play' }, '▶'))
            : h('img', { className: 'wl-res-row-thumb', src: url, alt: '', loading: 'lazy' }),
          h('span', { className: 'wl-res-row-main' },
            h('span', { className: 'wl-res-row-name', title: item.name }, item.name),
            h('span', { className: 'wl-res-row-sub' },
              `${item.dayLabel} ${item.timeLabel}`,
              item.sizeLabel ? ` · ${item.sizeLabel}` : '',
              ` · ${item.kind === 'video' ? '视频' : '图片'}`))),
        h('label', { className: 'wl-res-pick' },
          h('input', {
            type: 'checkbox',
            'data-action': 'toggle',
            checked: marked?.has?.(item.key) === true,
            'aria-label': `选中「${item.name}」`,
            onChange: () => onToggle?.(item),
          })),
        h('div', { className: 'wl-res-actions' },
          h('button', { type: 'button', className: 'wl-res-action', 'data-action': 'jump', onClick: () => onJump(item) }, '跳到原会话'),
          h('button', {
            type: 'button',
            className: 'wl-res-action',
            'data-action': 'delete',
            disabled: deletingKey === item.key,
            onClick: () => onDelete(item),
          }, deletingKey === item.key ? '删除中…' : '删除缓存')),
        outcome ? h('span', { className: 'wl-res-outcome', 'data-outcome': outcome.tone }, outcome.text) : null)
    }))
}

/**
 * 页面主体：按状态挑一种画法。**这里是「失败不伪装成空」的唯一落点**（见文件头第 1 条）。
 *
 * 画网格时用的条目是 `items`（页面按分档过滤过的那一份），**不是** `stream.items`：
 * 后者是侧车给的全部；用它画，切到「视频」档之后网格里还会留着图片。
 *
 * @param {object} props
 * @param {string|null} props.account
 * @param {object} props.stream `useMediaStream()` 的返回值
 * @param {Array<object>} props.items 当前分档下要画的条目（时间倒序）
 * @param {number} props.count 当前分档下的条数（= `items.length`）
 * @param {string} props.tab 当前分档（只用于「不完整」那一档的措辞）
 * @param {string} [props.viewMode] `grid` / `list`
 * @param {Set<string>} [props.marked]
 * @param {Record<string, object>} [props.outcomes]
 * @param {string|null} props.selectedKey
 * @param {(item: object) => void} props.onOpen
 * @param {(item: object) => void} props.onJump
 * @param {(item: object) => void} props.onDelete
 * @param {(item: object) => void} [props.onToggle]
 * @param {string|null} props.deletingKey
 * @param {() => void} props.onRetry
 */
export function MediaBody({
  account,
  accountStatus,
  accountError,
  stream,
  items,
  count,
  tab,
  viewMode,
  marked,
  outcomes,
  selectedKey,
  onOpen,
  onJump,
  onDelete,
  onToggle,
  deletingKey,
  onRetry,
  content,
}) {
  const view = emptyView({
    status: stream.status,
    error: stream.error,
    account,
    // 账号清单的失败要一路传到 `emptyReason`（终审 C3）：它排 `!account` 前面。
    accountStatus,
    accountError,
    total: stream.view?.total ?? null,
    count,
    tab,
    truncated: stream.view?.truncated === true,
    truncatedTalkers: Array.isArray(stream.view?.truncatedTalkers) ? stream.view.truncatedTalkers.length : 0,
    scanned: stream.view?.scanned,
  })
  if (view === null) {
    // 页面自带画法时沿用这里的状态判定，只换掉「有东西」时画什么。
    if (content) return content
    const common = { items, account, selectedKey, marked, outcomes, onOpen, onJump, onDelete, onToggle, deletingKey }
    return viewMode === 'list' ? h(MediaList, common) : h(MediaGrid, common)
  }
  // 「真有错」走统一的失败块（原文、码、重试都在）；其余几种「空」各有各的话。
  // `account-error` 也走这里：账号清单读不到是**失败**，不是「还没有账号」（终审 C3）。
  if (view.reason === 'error' || view.reason === 'account-error') {
    return h(FailureReport, {
      error: (view.reason === 'account-error' ? accountError : stream.error)
        ?? { code: 'internal_error', message: EMPTY_COPY.error.title },
      onRetry,
      className: 'wl-report-inline',
      title: view.title,
    })
  }
  // 「不完整」不是错：没有原文可贴，也**不该**请用户「把下面的原文反馈给开发者」——
  // 它要说的是「这次没扫全」与「放宽范围」。它和另外两种（环境 / 密钥）一样，给一个重试。
  return h('div', { className: 'wl-res-empty', 'data-reason': view.reason },
    h(EmptyState, { text: view.title, hint: view.hint }),
    view.detail ? h('p', { className: 'wl-res-detail' }, view.detail) : null,
    view.reason === 'env' || view.reason === 'image-key' || view.reason === 'incomplete'
      ? h('button', {
        type: 'button',
        className: 'wl-button',
        'data-action': 'retry',
        onClick: onRetry,
      }, '重试')
      : null)
}
