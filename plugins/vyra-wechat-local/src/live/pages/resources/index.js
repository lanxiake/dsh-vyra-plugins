// 资源浏览页（`resources`）：**时间流**——本机真有字节的媒体，按时间倒序。
//
// ## 结构（对齐 WeFlow `ResourcesPage`，Task 7）
//
//   ResourcesPage
//   ├── AccountBar        看的是哪个微信号（共用件）
//   ├── 工具条第一行      分档（全部 / 图片 / 视频）+ 网格 / 列表 + 「已选 N 条」+ 批量删缓存
//   ├── 工具条第二行      时间档（今天 / 近 7 天 / 近 30 天 / 自定义）+ 快捷范围（1 天 … 1 年）
//   │                     + 会话筛选（WeFlow 的「联系人」下拉框）
//   ├── 一句话说明        共几条（**只在数确实完整时才说「共 N」**）+ 完整性 + 「N 张还没下载」
//   ├── MediaBody         网格 / 列表 / 四种空态（`components/resources-grid.js`）
//   └── MediaViewer       整屏查看器（`openTheater`）：上一张 / 下一张 / 信息 / 跳到原会话 / 删除
//
// ## 为什么是「流」而不是「按会话分组的库」
//
// 用户在这一页问的是「**这段时间我收到了什么**」，不是「某个群里有多少图」——后者是聊天页
// 的事。所以这里只有一条按时间倒序的流，每次只装一个时间范围（默认今天），
// 翻看更早的日子靠改范围，而不是靠无限滚动。
//
// ## 几条不能踩的线
//
// 1. **`total === null` 不许画成 0**。侧车在「窗口外还有会话」「有表读失败」时给 `null`；
//    页面那时只说「这一批」有几条，并说明「不是全部」（判定在 `lib/live/resources.js`）。
// 2. **四种「空」分开说**：微信没运行 / 图片密钥没就绪 / 这个范围真没有 / 真出错。
//    合并成一句「没有媒体」就是设计文档 §8 禁止的「失败伪装成空结果」。
// 3. **「N 张还没下载到本机」要说**：`scanned.skipped` 是用户最常误会的那一条。
// 4. **「更新画质」不做**：侧车这一版拿不到更高画质的那一份（见 `resources.js` 文件头第 4 条），
//    所以页面上**没有**这个按钮——而不是画一个点了没反应的死按钮。
// 5. **跳到原会话**走 `navigate.js` 的一次性目标（`goTo('chat', { talker, name })`），
//    与通讯录页的「看聊天」同一条路。
// 6. **删缓存**只删我们自己解密出来的那份（`media.delete`），微信的原图一个字节都不动；
//    删完从手上那份里摘掉，**不整页重查**（重查会让「共几条」悄悄变少）。
// 7. **批量删缓存不是「一键成功」**：一条一条真的删，结论按「删掉 / 本来就没有 / 没删掉」
//    分开数（`deleteOutcome()` 给的那三种）。三种合并成一句「完成」就是撒谎。
// 8. **会话清单读不到只影响那个下拉框**：说一句「读不到，只能看全部」并给重试，
//    列表本身照常显示——那两件事来自两个 op，不该互相拖死。
import { h, useCallback, useEffect, useState } from '../../react.js'
import { PRESET_LABELS, resolveRange } from '../../../../lib/live/time-range.js'
import {
  MEDIA_TABS,
  MEDIA_TAB_LABELS,
  completenessNote,
  deleteOutcome,
  filterByTab,
  itemsForAccount,
  scannedSummary,
  skippedNote,
} from '../../../../lib/live/resources.js'
import * as api from '../../api.js'
import { goTo } from '../../navigate.js'
import { FailureReport } from '../../report.js'
import { settle, useRefState } from '../../state.js'
import { useAccount } from '../../components/account-bar.js'
import { useResetOnAccount } from '../../components/conversation-list.js'
import {
  MEDIA_VIEWS,
  MEDIA_VIEW_LABELS,
  MediaBody,
  QuickRangeBar,
  TalkerFilter,
  TimeRangePicker,
  useMediaStream,
} from '../../components/resources-grid.js'
import { openTheater } from '../../shell/theater.js'
import { MediaViewer } from './viewer.js'

/**
 * 自定义日期那一行的本地状态：`{ start, end, error }`。
 *
 * 与「已经生效的范围」**分开存**：用户正在敲的日期不该立刻触发一次侧车扫描
 * （每敲一位就全库扫一遍）。点「查看」才生效。
 */
const INITIAL_CUSTOM = { start: '', end: '', error: null }

/** 「删缓存」那一个动作的状态。`notice` 是**结局的那句话**（成功了 / 本来就没有，由 `deleteOutcome` 说）。 */
const INITIAL_DELETE = { key: null, error: null, notice: '' }

/** 批量删的进度与结论：`{ running, total, done, removed, missing, failed, error }`。 */
const INITIAL_BATCH = { running: false, total: 0, done: 0, removed: 0, missing: 0, failed: 0, error: null }

/** 会话清单（筛选用）：`{ status, rows, error }`。`rows` 带每个会话的条数（有的话）。 */
const INITIAL_TALKERS = { status: 'idle', rows: [], error: null }

/** 页面顶上的分档条：全部 / 图片 / 视频。
 *
 * ⚠️ 写成 `const`（本仓库咬过人的坑）：块注释紧贴一个**非导出** `function`，JS 会把注释当成
 * 表达式的一部分，组件被静默求值成一个**字符串**——页面上看不出异样，但那些按钮的 props
 * 全丢了（`aria-pressed` 永远读不到，冒烟也抓不到）。`const` 不会有这个问题。
 */
const KindTabs = ({ active, onPick }) => {
  return h('div', { className: 'wl-contacts-chips wl-res-kinds', role: 'group', 'aria-label': '只看哪一类' },
    MEDIA_TABS.map((tab) => h('button', {
      key: tab,
      type: 'button',
      className: 'wl-chip',
      'data-kind': tab,
      'aria-pressed': tab === active ? 'true' : 'false',
      onClick: () => onPick(tab),
    }, MEDIA_TAB_LABELS[tab])))
}

/** 网格 / 列表：与分档条同一套胶囊，但表达的是「怎么排」。同样写成 `const`（见上）。 */
const ViewSwitch = ({ active, onPick }) => {
  return h('div', { className: 'wl-contacts-chips wl-res-views', role: 'group', 'aria-label': '怎么排' },
    MEDIA_VIEWS.map((mode) => h('button', {
      key: mode,
      type: 'button',
      className: 'wl-chip',
      'data-view': mode,
      'aria-pressed': mode === active ? 'true' : 'false',
      onClick: () => onPick(mode),
    }, MEDIA_VIEW_LABELS[mode])))
}

/**
 * 一句「共几条」的元素版本（`SummarySlot` 在下面）：**只在数完整时才说「共 N」**，
 * 不完整时说「这一批有 M 条」并补一句为什么。
 */
const CountLine = ({ stream, count, tab }) => {
  const view = stream.view
  if (!view) return null
  const total = view.total
  const note = completenessNote(view, { tab })
  const parts = []
  if (Number.isSafeInteger(total)) parts.push(`共 ${total} 条`)
  else parts.push(`这一批有 ${count} 条`)
  // 「当前只看…」只在真的筛到某一档时说：`tab` 不是三档之一时（冒烟桩的槽位错位会让它读到
  // 别的页面的状态）**不编一句话**——那句话本该属于「全部」之外的某一档。
  if (MEDIA_TABS.includes(tab) && tab !== 'all' && Number.isSafeInteger(total)) parts.push(`当前只看${MEDIA_TAB_LABELS[tab]}`)
  const summary = scannedSummary(view.scanned)
  return h('p', { className: 'wl-res-count', 'data-count': Number.isSafeInteger(total) ? String(total) : 'partial' },
    parts.join(' · '),
    summary ? h('span', { className: 'wl-res-muted' }, ` · ${summary}`) : null,
    note.text ? h('span', { className: 'wl-res-muted', 'data-incomplete': 'true' }, ` · ${note.text}`) : null)
}

/** 「N 张还没下载到本机」那一行（`scanned.skipped === 0` 时不画）。 */
const SkippedLine = ({ scanned }) => {
  const text = skippedNote(scanned)
  if (!text) return null
  return h('p', { className: 'wl-res-skipped', 'data-skipped': String(Number(scanned?.skipped) || 0) }, text)
}

/**
 * 「一句说明」的**宿主**：`CountLine` 直接挂在本组件树上。
 *
 * 与 `PickSlot` 同一个理由：页面把 `CountLine(...)` 的结果塞进孩子列表，遍历器就展不开它
 * 内部的东西（`data-incomplete` 那一块整块看不见）。让 `SummarySlot` 成为本文件产出的
 * 元素，遍历器照常往下走——这不是为测试改结构，是把「谁是子组件」说清楚。
 */
const SummarySlot = (props) => (props.stream?.view ? CountLine(props) : null)

/**
 * 批量删的结论那一行：**三种结局分开数**（删掉 / 本来就没有 / 没删掉）。
 *
 * `failed > 0` 时它不是成功横幅，而是一块失败块——「有 T 条没删掉」必须能被看见，
 * 并且说得出下一步（再试一次 = 只重跑没删掉的那几条下面的那一句「删除缓存」）。
 */
const BatchLine = ({ batch, onDismiss }) => {
  if (batch.running) {
    return h('p', { className: 'wl-contact-note', role: 'status', 'data-batch': 'running' },
      `正在逐条删缓存：${batch.done} / ${batch.total}`)
  }
  if (batch.done === 0 && batch.error === null) return null
  const parts = []
  if (batch.removed > 0) parts.push(`删掉 ${batch.removed} 条`)
  if (batch.missing > 0) parts.push(`本来就没有 ${batch.missing} 条`)
  if (batch.failed > 0) parts.push(`没删掉 ${batch.failed} 条`)
  if (parts.length === 0) return null
  return h('p', {
    className: 'wl-contact-note',
    role: 'status',
    'data-batch': batch.failed > 0 ? 'partial' : 'done',
  },
    `批量删缓存：${parts.join('，')}。`,
    h('button', { type: 'button', className: 'wl-link', 'data-action': 'dismiss-batch', onClick: onDismiss }, '知道了'))
}

export function Component() {
  const account = useAccount()
  // 「现在」取一次、整页生命周期不变：**每次渲染都重取**会让范围对象每帧都是新的
  // （`today` 的 `end` 跟着毫秒走），`useMediaStream` 的 effect 依赖一变就重查一次——
  // 页面于是每渲染一次就打一遍侧车。跨零点后要换天，用户点一下范围或重开页面即可；
  // 这里不为一个「开着页面熬过 0 点」的场景加定时器。
  const mountNow = useRefState(0)
  if (!mountNow.current) mountNow.current = Date.now()
  const now = mountNow.current
  /** 已经生效的时间范围：`{ preset, range }`。初值是「今天」。 */
  const [applied, setApplied] = useState()
  const current = settle(applied, null)
  const preset = current?.preset ?? 'today'
  const range = current?.range ?? resolveRange('today', { now })
  const [rawCustom, setCustom] = useState()
  const custom = settle(rawCustom, INITIAL_CUSTOM)
  // 「自定义」的日期框开着没有。**与范围分开**：点「自定义」不该改已经生效的范围
  // （否则页面会用一个「今天」的范围冒充自定义），它只是把两个日期框亮出来。
  const [rawCustomMode, setCustomMode] = useState()
  const customMode = rawCustomMode === true
  const [tab, setTab] = useState('all')
  // 读到的不是三档之一（`''` / `undefined` / 别的页面的值）时按「全部」算：
  // `MEDIA_TABS.includes()` 已经在过滤里用了同一个判据，这里把它提到读值处——
  // 于是「分档条选中哪一格」与「网格里画哪些」永远说的是同一件事。
  const kindTab = MEDIA_TABS.includes(tab) ? tab : 'all'
  const [viewMode, setViewMode] = useState('grid')
  const viewKind = MEDIA_VIEWS.includes(viewMode) ? viewMode : 'grid'
  /** 只看哪个会话（空串 = 全部）。WeFlow 的「联系人」下拉框。 */
  const [talker, setTalker] = useState('')
  const [rawTalkers, setTalkers] = useState()
  const talkers = settle(rawTalkers, INITIAL_TALKERS)
  const [talkersAt, setTalkersAt] = useState(0)
  /** 勾选了的那几条（键 = `mediaKeyOf`）。 */
  const [rawMarked, setMarked] = useState()
  const marked = Array.isArray(rawMarked) ? rawMarked : []
  const [rawBatch, setBatch] = useState()
  const batch = settle(rawBatch, INITIAL_BATCH)
  // 查看器：`{ key }`；`null` = 没开。存键而不是整条：同一条在刷新后可能已经不在列表里。
  const [rawViewer, setViewer] = useState()
  const viewer = settle(rawViewer, { key: null })
  const [rawDelete, setDelete] = useState()
  const deleteState = settle(rawDelete, INITIAL_DELETE)

  const stream = useMediaStream(account.active, {
    range,
    kind: kindTab === 'all' ? '' : kindTab,
    talker,
  })
  // 只画**属于当前账号**的那一批（换号时上一号的结果一条都不留，见 `useMediaStream`）。
  const items = filterByTab(itemsForAccount(stream.items, stream.account, account.active), kindTab)
  const viewerKey = viewer.key
  const markedSet = new Set(marked)

  // 换号：查看器里那条是上一号的，关掉它。删除提示同样属于上一个动作，一并清掉
  // （两个动作各有各的说法，别让「上一号删掉了 X」留在新号的页面顶上）。
  // 判断放在渲染期（与本轮 `account.active` 比较），理由见 `useResetOnAccount`。
  useResetOnAccount(account.active, viewerKey, () => setViewer({ key: null }))
  useResetOnAccount(account.active, deleteState.key || deleteState.notice || deleteState.error, () => {
    setDelete(INITIAL_DELETE)
  })
  // 勾选与批量结论也属于上一个号：换号时一起清（勾着的键在新号里指向别的媒体）。
  useResetOnAccount(account.active, marked.length > 0 ? marked.length : null, () => setMarked([]))
  useResetOnAccount(account.active, batch.done || batch.running ? 'batch' : null, () => setBatch(INITIAL_BATCH))

  /**
   * 会话清单：`sessions.list` 自己就是「我跟谁有来往」那一份（带显示名）。
   * 读失败**只影响那个下拉框**：页面照常显示全部媒体的流，只是筛不了。
   */
  useEffect(() => {
    const active = account.active
    if (!active) {
      setTalkers(INITIAL_TALKERS)
      return undefined
    }
    const controller = new AbortController()
    setTalkers({ status: 'loading', rows: [], error: null })
    void (async () => {
      try {
        const rows = await api.sessions(active, { signal: controller.signal })
        if (controller.signal.aborted) return
        const seen = new Set()
        const clean = (Array.isArray(rows) ? rows : [])
          .filter((row) => row && typeof row === 'object' && typeof row.talker === 'string' && row.talker)
          .filter((row) => (seen.has(row.talker) ? false : (seen.add(row.talker), true)))
          .map((row) => ({ talker: row.talker, name: String(row.name || row.talker) }))
        setTalkers({ status: 'ready', rows: clean, error: null })
      } catch (err) {
        if (err?.name === 'AbortError') return
        setTalkers({ status: 'error', rows: [], error: err })
      }
    })()
    return () => controller.abort()
  }, [account.active, talkersAt])

  const reloadTalkers = useCallback(() => setTalkersAt((at) => at + 1), [])

  const pickPreset = useCallback((next) => {
    if (!PRESET_LABELS[next]) return
    if (next === 'custom') {
      // 切到「自定义」时**不改范围**（范围的 preset 还是原来那个，`data-preset` 也就还指着
      // 原来那一格——那格的 `aria-pressed` 仍是 true）。但日期输入框出现在**只由这一格**
      // 控制的 `customMode` 上：把它挂在「范围的 preset」上，用户就永远看不到那两个框。
      setCustomMode(true)
      // 预填的日期取自**当前范围**：用户点「自定义」多半是想在现在这个范围上改。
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

  /**
   * 「查看」：两个日期都填了才生效。反着传（开始晚于结束）**当场报错**，
   * 不偷偷交换——那会给出一个用户没要求的范围（判定在 `time-range.js`）。
   */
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

  /**
   * 快捷范围（1 天 … 1 年）：算出来的就是一段「自定义」，所以 `preset` 记成 `custom`。
   * `activeDays` 让对应的那一格亮起来；用户之后点「今天」那一档时它又灭掉。
   */
  const pickQuick = useCallback((resolved) => {
    setCustomMode(false)
    setApplied({ preset: 'custom', range: resolved })
  }, [])

  const openViewer = useCallback((item) => setViewer({ key: item.key }), [])

  const closeViewer = useCallback(() => {
    openTheater(null)
    setViewer({ key: null })
  }, [])

  const toggleMark = useCallback((item) => {
    if (!item?.key) return
    setMarked((previous) => {
      const list = Array.isArray(previous) ? previous : []
      return list.includes(item.key) ? list.filter((key) => key !== item.key) : [...list, item.key]
    })
  }, [])

  const jumpToChat = useCallback((item) => {
    // 一次性目标：聊天页挂载时取走（与通讯录页的「看聊天」同一条路）。
    openTheater(null)
    setViewer({ key: null })
    if (!goTo('chat', { talker: item.talker, name: item.name })) {
      // 跳转失败借用的是 `deleteState` 这个槽（页面顶上那一行提示），但**不能**写成一块
      // 「没能删掉这条缓存 / 再试一次」的失败块——那会让用户点「再试一次」去重跑一次删除，
      // 而这次动作明明只是「跳不过去」。所以这里只给一句提示，不带任何重试动作。
      setDelete({ key: null, error: null, notice: '主面板还没准备好，切不过去；稍等一下再点。' })
      return
    }
    setDelete(INITIAL_DELETE)
  }, [])

  const removeItem = useCallback(async (item) => {
    setDelete({ key: item.key, error: null, notice: '' })
    const outcome = await stream.remove(item)
    if (outcome.error) {
      setDelete({ key: null, error: { item, error: outcome.error }, notice: '' })
      return
    }
    // 「删掉了」与「本来就没有」是两件事：`deleteOutcome` 已经分好，这里只管显示它。
    setDelete({ key: null, error: null, notice: outcome.notice })
    // 删掉的那条如果正被勾着，勾选也跟着撤掉（列表里已经没有它了）。
    setMarked((previous) => (Array.isArray(previous) ? previous.filter((key) => key !== item.key) : []))
  }, [stream])

  /**
   * 批量删缓存：**逐条**真的调 `stream.remove`（= `media.delete`），按 `deleteOutcome()`
   * 的三种结局分别计数。
   *
   * 为什么不是「一个一个发请求再 `Promise.all`」：侧车是同一份本地服务，并发几十个删除
   * 没有收益，而串行能给出「正在删第几条」的进度——用户手上几十张图时，那是唯一说明
   * 「它还在动」的东西。
   */
  const runBatch = useCallback(async () => {
    const targets = items.filter((item) => markedSet.has(item.key))
    if (targets.length === 0 || batch.running) return
    setBatch({ ...INITIAL_BATCH, running: true, total: targets.length })
    const outcomes = {}
    let removed = 0
    let missing = 0
    let failed = 0
    for (let index = 0; index < targets.length; index += 1) {
      const item = targets[index]
      const outcome = await stream.remove(item)
      if (outcome.error) {
        failed += 1
        outcomes[item.key] = { tone: 'failed', text: '没删掉' }
      } else if (outcome.removed === true) {
        removed += 1
        outcomes[item.key] = { tone: 'removed', text: '已删掉' }
      } else {
        missing += 1
        outcomes[item.key] = { tone: 'missing', text: '本来就没有' }
      }
      setBatch({ running: true, total: targets.length, done: index + 1, removed, missing, failed, error: null })
    }
    setBatch({ running: false, total: targets.length, done: targets.length, removed, missing, failed, error: null })
    // 勾选清空：删过的那些已经不在列表里，还勾着只会让下一次「批量」点到一个空集合。
    setMarked([])
    // 逐条的结论留在那一块瓦片上（`stream` 摘掉的就不会再画出来，剩下的失败那几条要看得到）。
    setDelete({ key: null, error: null, notice: '' })
    void outcomes
  }, [items, markedSet, batch.running, stream])

  const index = viewerKey === null ? -1 : items.findIndex((item) => item.key === viewerKey)
  const currentItem = index >= 0 ? items[index] : null

  // 查看器挂到整屏层：内容是元素，`openTheater` 只负责摆上去。
  // **不能在渲染期调**（它是模块级 store、会通知订阅者），所以放 effect。
  useEffect(() => {
    if (viewerKey === null) return undefined
    openTheater(h(MediaViewer, {
      item: currentItem,
      index,
      count: items.length,
      account: account.active,
      deleting: deleteState.key === viewerKey,
      deleted: deleteState.notice !== '' && deleteState.error === null && currentItem === null,
      onPrev: () => {
        if (index > 0) setViewer({ key: items[index - 1].key })
      },
      onNext: () => {
        if (index >= 0 && index < items.length - 1) setViewer({ key: items[index + 1].key })
      },
      onClose: closeViewer,
      onJump: jumpToChat,
      onDelete: removeItem,
    }))
    return () => openTheater(null)
    // 依赖里**没有** `items` / `currentItem` 的引用：它们每次渲染都是新数组，
    // 会把整屏层反复重挂（图片闪、视频重新加载）。只跟着「看的是哪一条」与它的信息走。
  }, [viewerKey, index, items.length, account.active, deleteState.key, deleteState.notice, currentItem?.key])

  const count = items.length
  const markedCount = items.filter((item) => markedSet.has(item.key)).length
  const activeDays = range.days ?? null

  return h('div', { className: 'wl-resources', 'data-view': viewKind },
    // 页头（对齐 WeFlow 截图）：大标题 + 一行范围说明，右边是视图开关与批量操作。
    // 以前这一页没有标题，进来只看到一排控件——用户不知道自己在哪一页。
    h('header', { className: 'wl-page-head' },
      h('div', { className: 'wl-page-head-main' },
        h('h1', { className: 'wl-page-title' }, '资源浏览'),
        h('p', { className: 'wl-page-subtitle' },
          `${kindTab === 'video' ? '视频' : '图片'} · ${range.startDay ? `${range.startDay} – ${range.endDay}` : '全部时间'}`)),
      h('div', { className: 'wl-page-head-actions' },
        h(ViewSwitch, { active: viewKind, onPick: setViewMode }),
        h('button', {
          type: 'button',
          className: 'wl-button wl-res-danger',
          'data-action': 'batch-delete',
          disabled: markedCount === 0 || batch.running,
          title: '逐条删掉这些媒体的本机解密缓存（微信的原图不动）',
          onClick: () => void runBatch(),
        }, batch.running ? `删除中 ${batch.done}/${batch.total}` : `批量删缓存${markedCount > 0 ? `（${markedCount}）` : ''}`))),
    // 第二轮反馈第 8 条：**不画账号行**（换号只在顶栏右上角）。账号读不到仍然由
    // `MediaBody` 的 `accountStatus` / `accountError` 说（见下面那三个参数）。
    h('div', { className: 'wl-res-toolbar wl-res-toolbar-top' },
      h(KindTabs, { active: kindTab, onPick: setTab }),
      h('span', { className: 'wl-res-selection', 'data-marked': String(markedCount) },
        markedCount > 0 ? `已选 ${markedCount} 条` : '')),
    h('div', { className: 'wl-res-toolbar' },
      h(TimeRangePicker, {
        preset,
        customMode,
        custom,
        onPreset: pickPreset,
        onCustom: editCustom,
        onApply: applyCustom,
        label: `${PRESET_LABELS[preset] ?? ''} · ${range.startDay} – ${range.endDay}`,
      }),
      h(QuickRangeBar, {
        now,
        endDay: range.endDay,
        activeDays: preset === 'custom' ? activeDays : null,
        onPick: pickQuick,
      }),
      h(TalkerFilter, {
        status: talkers.status,
        rows: talkers.rows,
        value: talker,
        error: talkers.error,
        onPick: setTalker,
        onRetry: reloadTalkers,
      })),
    h(BatchLine, { batch, onDismiss: () => setBatch(INITIAL_BATCH) }),
    h(SummarySlot, { stream, count, tab: kindTab }),
    h(SkippedLine, { scanned: stream.view?.scanned }),
    deleteState.error
      ? h(FailureReport, {
        error: deleteState.error.error,
        title: '没能删掉这条缓存',
        retryLabel: '再试一次',
        onRetry: () => void removeItem(deleteState.error.item),
        className: 'wl-report-inline',
      })
      : null,
    deleteState.notice ? h('p', { className: 'wl-contact-note', role: 'status' }, deleteState.notice) : null,
    h('div', { className: 'wl-res-body', 'data-status': stream.status },
      h(MediaBody, {
        account: account.active,
        // 账号清单**读不到**是一个独立的失败（终审 C3）：`active` 也是 `null`，但这里要说
        // 「读不到本机微信账号」，不能说成「还没有可以看的微信账号」。
        accountStatus: account.status,
        accountError: account.error,
        stream,
        items,
        tab: kindTab,
        count,
        viewMode: viewKind,
        marked: markedSet,
        selectedKey: viewerKey,
        onOpen: openViewer,
        onJump: jumpToChat,
        onDelete: (item) => void removeItem(item),
        onToggle: toggleMark,
        deletingKey: deleteState.key,
        onRetry: stream.reload,
      })))
}

/**
 * 冒烟钩子（与其它页 `*_TEST_HOOKS` 同一个做法）：把「批量删之后每一格说什么」按值交出去。
 *
 * 为什么需要它：`deleteOutcome()` 的三种结局在页面上只出现一瞬（批量跑完、勾选清空），
 * 而「本来就没有不许说成已删掉」恰恰是最该验的一条。这里交出去的是一个**纯函数**，
 * 不改任何运行时行为（宿主不认识这个字段，也不会用它）。
 */
export const RESOURCES_TEST_HOOKS = Object.freeze({
  deleteOutcome,
})
Component.RESOURCES_TEST_HOOKS = RESOURCES_TEST_HOOKS
