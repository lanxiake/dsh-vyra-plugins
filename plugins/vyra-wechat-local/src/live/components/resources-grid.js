// 资源浏览页的两块**共用件**：时间范围的控件、以及「流」本身（状态 + 网格）。
//
// 为什么不直接写在页面里：页面（`src/live/pages/resources/index.js`）负责把控件、网格、
// 查看器拼起来；而「换范围 / 换分档 / 删掉一条之后要不要重查」这些规矩只能有**一份**。
// 所以：
//
//   useMediaStream(account, query)   数据：`media.index` + 删除一条 + 重试
//   TimeRangePicker({ … })           控件：今天 / 近 7 天 / 近 30 天 / 自定义 + 两个日期
//   MediaGrid({ … })                 网格：图片是 <img>、视频是「有播放符的瓦片」
//
// 三条不能踩的线（与 `lib/live/resources.js` 文件头那四条配套，一在判定、一在画）：
//
//   1. **失败不画成空结果**：状态由 `emptyView()` 判，`ready` 之外一律不画网格。
//   2. **删一条之后不整页重查**：`media.delete` 成功就从手上那一份里摘掉——重查一次会
//      让「共几条」这句悄悄变少，而用户只删了一条。`removed: false`（本来就没有）也摘掉：
//      既然磁盘上没有，它就不该再出现在「本机有的媒体」里。
//   3. **网格用DOM顺序 = 时间顺序**（侧车已经按时间倒序给），不在这里再排一遍。
import { h, useCallback, useEffect, useState } from '../react.js'
import * as api from '../api.js'
import { mediaUrl } from '../media-url.js'
import {
  PRESET_LABELS,
  RANGE_PRESETS,
} from '../../../lib/live/time-range.js'
import {
  EMPTY_COPY,
  deleteOutcome,
  emptyView,
  itemsForAccount,
  mediaItem,
} from '../../../lib/live/resources.js'
import { EmptyState, FailureReport } from '../report.js'
import { settle, useRefState } from '../state.js'
import { useResetOnAccount } from './conversation-list.js'

/** 一页取多少条。侧车一次扫描是常数开销，所以这个数只决定「一屏多少瓦片」。 */
export const PAGE_SIZE = 120

/** 网格的状态：`{ status, items, view, error, account }`。`view` 是侧车那份（含 total / scanned）。 */
const INITIAL_STREAM = { status: 'idle', items: [], view: null, error: null, account: null }

/**
 * 一次「媒体流」的查询：范围（秒，闭区间）+ 分档（`all` / `image` / `video`）。
 *
 * @typedef {{ start: number, end: number, preset: string, startDay: string, endDay: string }} RangeQuery
 */

/**
 * 媒体流。`query` 变了就重查（时间范围、分档都算变）；`reload()` 是「重试」。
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
 * @param {string|null} account
 * @param {{ range: RangeQuery|null, kind: '' | 'image' | 'video' }} query
 *   `kind: ''` = 两种都要（侧车按缺省处理，请求里不带这个键）
 */
export function useMediaStream(account, query) {
  const [rawState, setState] = useState()
  const state = settle(rawState, INITIAL_STREAM)
  const [reloadAt, setReloadAt] = useState(0)
  const generation = useRefState(0)

  // 换号：**在渲染期**把状态清回初始（理由见上面第 1 条）。
  useResetOnAccount(account, state.account, () => setState(INITIAL_STREAM))

  const range = query?.range ?? null
  const kind = query?.kind ?? ''
  const start = range?.start ?? null
  const end = range?.end ?? null

  useEffect(() => {
    generation.current += 1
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
          signal: controller.signal,
        })
        if (controller.signal.aborted || mine !== generation.current) return
        // **坏条目跳过**（拼不出媒体地址的那几种），不猜也不画破图。
        const items = view.items.map((item) => mediaItem(item)).filter(Boolean)
        setState({ status: 'ready', items, view, error: null, account })
      } catch (err) {
        if (err?.name === 'AbortError' || mine !== generation.current) return
        setState({ ...INITIAL_STREAM, status: 'error', error: err, account })
      }
    })()
    return () => controller.abort()
  }, [account, start, end, kind, reloadAt])

  const reload = useCallback(() => setReloadAt((at) => at + 1), [])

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

  return { ...state, reload, remove }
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
 */
export function TimeRangePicker({ preset, customMode, custom, onPreset, onCustom, onApply, label }) {
  const start = custom?.start ?? ''
  const end = custom?.end ?? ''
  return h('div', { className: 'wl-res-range' },
    h('div', { className: 'wl-res-presets', role: 'group', 'aria-label': '时间范围' },
      RANGE_PRESETS.map((key) => h('button', {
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
 * 一块缩略图瓦片。**视频瓦片必须一眼看出是视频**：不加载视频字节（`preload` 一个几十兆的
 * mp4 只为拿一帧不值得），画一个底色 + 一个播放符 + 「视频」两个字。
 *
 * `data-media-kind` 是渲染冒烟与样式共用的钩子。
 */
export function MediaTile({ item, account, selected, onOpen, onJump, onDelete, deleting }) {
  const url = mediaUrl({ account, talker: item.talker, localId: item.localId, time: item.time }, item.kind)
  const line = `${item.name} · ${item.dayLabel} ${item.timeLabel}`
  return h('div', {
    className: 'wl-res-tile',
    'data-media-kind': item.kind,
    'data-media-key': item.key,
    'data-selected': selected ? 'true' : undefined,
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
      }, deleting ? '删除中…' : '删除缓存')))
}

/**
 * 一条瓦片**真正要画的东西**——直接挂在本组件树上，而不是调用方 `map` 里拼好的结果。
 *
 * 与 `conversation-list.js` 的 `RowSlot` 同一个理由（那里写了整段）：渲染冒烟的遍历器
 * 只展开它自己走到的元素里的函数组件；页面把 `MediaTile(...)` 的结果塞进数组之后，
 * 那一行内部的一切（删除按钮、`data-media-key`）在冒烟里就整块看不见了（真 React 没这问题）。
 * 让 `MediaGrid` 产出 `PickSlot` 元素，遍历器就照常往下走。
 */
function PickSlot({ item, account, selected, onOpen, onJump, onDelete, deleting }) {
  return MediaTile({ item, account, selected, onOpen, onJump, onDelete, deleting })
}

/**
 * 网格。`status` 不是 `ready` 时由页面自己画空态/失败块——这里只管「有东西」的那一种，
 * 另加一句「共 N 张」与完整性说明。
 *
 * @param {object} props
 * @param {Array<object>} props.items 当前分档下要画的条目（时间倒序）
 * @param {string} props.account
 * @param {string|null} props.selectedKey 查看器里那一条
 * @param {(item: object) => void} props.onOpen
 * @param {(item: object) => void} props.onJump
 * @param {(item: object) => void} props.onDelete
 * @param {string|null} props.deletingKey
 */
export function MediaGrid({ items, account, selectedKey, onOpen, onJump, onDelete, deletingKey }) {
  return h('div', { className: 'wl-res-grid', role: 'list', 'aria-label': '媒体' },
    items.map((item) => h(PickSlot, {
      key: item.key,
      item,
      account,
      selected: item.key === selectedKey,
      onOpen,
      onJump,
      onDelete,
      deleting: deletingKey === item.key,
    })))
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
 * @param {string|null} props.selectedKey
 * @param {(item: object) => void} props.onOpen
 * @param {(item: object) => void} props.onJump
 * @param {(item: object) => void} props.onDelete
 * @param {string|null} props.deletingKey
 * @param {() => void} props.onRetry
 */
export function MediaBody({ account, accountStatus, accountError, stream, items, count, tab, selectedKey, onOpen, onJump, onDelete, deletingKey, onRetry }) {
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
    return h(MediaGrid, {
      items,
      account,
      selectedKey,
      onOpen,
      onJump,
      onDelete,
      deletingKey,
    })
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
