// 资源浏览页（`resources`）：**时间流**——本机真有字节的媒体，按时间倒序。
//
// ## 结构
//
//   ResourcesPage
//   ├── AccountBar        看的是哪个微信号（共用件）
//   ├── TimeRangePicker   今天 / 近 7 天 / 近 30 天 / 自定义（两个日期）
//   ├── 分档条            全部 / 图片 / 视频
//   ├── 一句话说明        共几条（**只在数确实完整时才说「共 N」**）+ 完整性 + 「N 张还没下载」
//   ├── MediaBody         网格 / 四种空态（`components/resources-grid.js`）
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
import { h, useCallback, useEffect, useState } from '../../react.js'
import { PRESET_LABELS, resolveRange } from '../../../../lib/live/time-range.js'
import {
  MEDIA_TABS,
  MEDIA_TAB_LABELS,
  completenessNote,
  filterByTab,
  itemsForAccount,
  scannedSummary,
  skippedNote,
} from '../../../../lib/live/resources.js'
import { goTo } from '../../navigate.js'
import { FailureReport } from '../../report.js'
import { settle, useRefState } from '../../state.js'
import { AccountBar, useAccount } from '../../components/account-bar.js'
import { useResetOnAccount } from '../../components/conversation-list.js'
import {
  MediaBody,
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

/** 页面顶上的分档条：全部 / 图片 / 视频。 */
function KindTabs({ active, onPick }) {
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

/**
 * 一句「共几条」的元素版本（`SummarySlot` 在下面）：**只在数完整时才说「共 N」**，
 * 不完整时说「这一批有 M 条」并补一句为什么。
 */
function CountLine({ stream, count, tab }) {
  const view = stream.view
  if (!view) return null
  const total = view.total
  const note = completenessNote(view, { tab })
  const parts = []
  if (Number.isSafeInteger(total)) parts.push(`共 ${total} 条`)
  else parts.push(`这一批有 ${count} 条`)
  if (tab !== 'all' && Number.isSafeInteger(total)) parts.push(`当前只看${MEDIA_TAB_LABELS[tab]}`)
  const summary = scannedSummary(view.scanned)
  return h('p', { className: 'wl-res-count', 'data-count': Number.isSafeInteger(total) ? String(total) : 'partial' },
    parts.join(' · '),
    summary ? h('span', { className: 'wl-res-muted' }, ` · ${summary}`) : null,
    note.text ? h('span', { className: 'wl-res-muted', 'data-incomplete': 'true' }, ` · ${note.text}`) : null)
}

/** 「N 张还没下载到本机」那一行（`scanned.skipped === 0` 时不画）。 */
function SkippedLine({ scanned }) {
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
function SummarySlot(props) {
  return props.stream?.view ? CountLine(props) : null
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
  // 查看器：`{ key }`；`null` = 没开。存键而不是整条：同一条在刷新后可能已经不在列表里。
  const [rawViewer, setViewer] = useState()
  const viewer = settle(rawViewer, { key: null })
  const [rawDelete, setDelete] = useState()
  const deleteState = settle(rawDelete, INITIAL_DELETE)

  const stream = useMediaStream(account.active, { range, kind: tab === 'all' ? '' : tab })
  // 只画**属于当前账号**的那一批（换号时上一号的结果一条都不留，见 `useMediaStream`）。
  const items = filterByTab(itemsForAccount(stream.items, stream.account, account.active), tab)
  const viewerKey = viewer.key

  // 换号：查看器里那条是上一号的，关掉它。删除提示同样属于上一个动作，一并清掉
  // （两个动作各有各的说法，别让「上一号删掉了 X」留在新号的页面顶上）。
  // 判断放在渲染期（与本轮 `account.active` 比较），理由见 `useResetOnAccount`。
  useResetOnAccount(account.active, viewerKey, () => setViewer({ key: null }))
  useResetOnAccount(account.active, deleteState.key || deleteState.notice || deleteState.error, () => {
    setDelete(INITIAL_DELETE)
  })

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

  const openViewer = useCallback((item) => setViewer({ key: item.key }), [])

  const closeViewer = useCallback(() => {
    openTheater(null)
    setViewer({ key: null })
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
  }, [stream])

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

  return h('div', { className: 'wl-resources' },
    h(AccountBar, {
      accounts: account.accounts,
      active: account.active,
      error: account.status === 'error' ? (account.error?.message ?? String(account.error)) : null,
      onPick: account.pick,
    }),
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
      h(KindTabs, { active: tab, onPick: setTab })),
    h(SummarySlot, { stream, count, tab }),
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
        tab,
        count,
        selectedKey: viewerKey,
        onOpen: openViewer,
        onJump: jumpToChat,
        onDelete: (item) => void removeItem(item),
        deletingKey: deleteState.key,
        onRetry: stream.reload,
      })))
}
