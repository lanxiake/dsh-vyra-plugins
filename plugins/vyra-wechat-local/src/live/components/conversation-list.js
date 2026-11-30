// 会话列表：读 `sessions.list`（未读点用 `unread.list` 补强），一列「头像 + 名字 + 最后一条」。
//
// 从聊天页搬出来，泛化成两件事：
//
//   useConversations(account)   数据（列表本体 + 未读补强 + 重试）
//   ConversationList({ … })     外壳（账号 / 加载 / 失败 / 空 / 列表）
//   ConversationRow             一行（聊天页的行：预览 + 时间 + 未读点）
//   ConversationListPane        上面几个拼起来、直接放进 `wl-conv-pane` 的那种列
//
// **泛化必须两个口子都开**（通讯录页整条不吃会话那一套）：
//   - `renderRow(row, selected)`：行怎么画；
//   - `emptyText` / `emptyHint` / `ariaLabel`：**文案是调用方的**。原来这几个参数带着
//     「没有会话」「这个账号里还没有聊过天。」这样的聊天页默认值，通讯录借用时会说出
//     「还没有聊过天」——那是在讲另一个页面的故事。所以它们是**必填**的，没有默认值。
//
// 两条规矩照旧（搬过来时行为未改）：
//   1. **失败与空结果分得开**：读失败走 `FailureReport`，只有真 0 条才说「没有…」。
//   2. **未读只是补强**：`unread.list` 读失败不能把列表也说成失败（它只是没有未读点）。
import { h, useCallback, useEffect, useState } from '../react.js'
import * as api from '../api.js'
import { previewOf, sessionTimeLabel } from '../format.js'
import { EmptyState, FailureReport } from '../report.js'
import { settle, useRefState } from '../state.js'
import { Avatar } from './avatar.js'
import { ListRow, nameOfRow } from './conversation-rows.js'

/** 未读数封顶显示「99+」。 */
const UNREAD_CAP = 99

/** 会话列表的状态：`{ status: 'idle'|'loading'|'ready'|'error', rows, error }`。 */
const INITIAL_CONVERSATIONS = { status: 'idle', rows: [], error: null }

/**
 * 会话列表的数据。换号或点「重试」会重新读。
 *
 * 未读补强：`list_unread` 只给「有未读」的那些会话，两侧取 `max` 合并——`sessions.list`
 * 自己也可能带未读数，谁大用谁（它们读的是同一张表，但一边慢一拍就会差几条）。
 *
 * @param {string|null} account
 * @returns {{ status: string, rows: Array<object>, error: unknown, reload: () => void }}
 */
export function useConversations(account) {
  const [rawState, setState] = useState()
  // 见 `state.js` 的 `settle`：读到的可能是「还没设过」的槽位，兜成初始状态。
  const state = settle(rawState, INITIAL_CONVERSATIONS)
  const [reloadAt, setReloadAt] = useState(0)

  useEffect(() => {
    if (!account) {
      setState({ status: 'idle', rows: [], error: null })
      return undefined
    }
    const controller = new AbortController()
    setState({ status: 'loading', rows: [], error: null })
    void (async () => {
      try {
        const [rows, unreadRows] = await Promise.all([
          api.sessions(account, { signal: controller.signal }),
          // 未读只是「补强」：它失败了不能说列表也失败。用 allSettled 的语义靠这里 catch。
          api.unread(account, { signal: controller.signal }).catch(() => null),
        ])
        if (controller.signal.aborted) return
        const unreadOf = new Map((unreadRows ?? []).map((row) => [row.talker, row.unread]))
        const merged = rows.map((row) => ({ ...row, unread: Math.max(row.unread, unreadOf.get(row.talker) ?? 0) }))
        setState({ status: 'ready', rows: merged, error: null })
      } catch (err) {
        if (err?.name === 'AbortError') return
        setState({ status: 'error', rows: [], error: err })
      }
    })()
    return () => controller.abort()
  }, [account, reloadAt])

  const reload = useCallback(() => setReloadAt((at) => at + 1), [])
  return { ...state, reload }
}

/** 把 `sessions.list` 的一行画成「头像 | 名字 / 最后一条 | 时间 / 未读点」。 */
export function ConversationRow({ row, selected, onSelect, account }) {
  const { text: name, title } = nameOfRow(row)
  return h(ListRow, {
    talker: row.talker,
    role: 'option',
    selected,
    title,
    onSelect: () => onSelect(row),
    // 头像是**圆角方形 44px**（WeFlow 的会话行是 40-48px 一档）：群用更方的角，
    // 单聊用 `rounded`。真头像拿不到时组件自己降级成名字首字（见 `components/avatar.js`）。
    avatar: h(Avatar, {
      name: name === '未命名' ? row.talker : name,
      talker: row.talker,
      account,
      size: 44,
    }),
    body: h('span', { className: 'wl-conv-main' },
      h('span', { className: 'wl-conv-head' },
        h('span', { className: 'wl-conv-name' }, name),
        h('span', { className: 'wl-conv-time' }, sessionTimeLabel(row.ts))),
      h('span', { className: 'wl-conv-last' }, previewOf(row.last) || '（没有预览）')),
    trailing: row.unread > 0
      ? h('span', { className: 'wl-conv-badge', 'aria-label': `${row.unread} 条未读` },
        row.unread > UNREAD_CAP ? `${UNREAD_CAP}+` : String(row.unread))
      : null,
  })
}

/**
 * 列表外壳：账号 / 加载 / 失败 / 空 / 列表。**只有这里决定「失败说失败、空说空」**。
 *
 * @param {object} props
 * @param {string|null} props.account 当前账号（没有时说明「还没有可以看的微信账号」）
 * @param {{ status: string, rows: Array<object>, error: unknown, reload: () => void }} props.conversations
 * @param {string|null} props.selected 选中行的 `talker`
 * @param {(row: object) => void} props.onSelect
 * @param {(row: object, selected: boolean) => Node} props.renderRow 行怎么画（必填）
 * @param {string} props.emptyText 真没有时的文案（必填：文案属于调用方）
 * @param {string} [props.emptyHint]
 * @param {string} props.ariaLabel 列表的无障碍名（必填）
 * @param {string} props.loadingText 正在读时的文案（必填）
 * @param {string} [props.retryLabel] 失败块上那个按钮的字（通讯录页说「重新读」更准确）
 */
export function ConversationList({
  account,
  conversations,
  selected,
  onSelect,
  renderRow,
  emptyText,
  emptyHint,
  ariaLabel,
  loadingText,
  retryLabel,
}) {
  if (!account) {
    return h(EmptyState, { text: '还没有可以看的微信账号', hint: '先打开微信并登录。' })
  }
  if (conversations.status === 'error') {
    return h(FailureReport, {
      error: conversations.error,
      onRetry: conversations.reload,
      retryLabel,
      className: 'wl-report-inline',
    })
  }
  if (conversations.status !== 'ready') {
    return h(EmptyState, { text: loadingText })
  }
  if (conversations.rows.length === 0) {
    return h(EmptyState, { text: emptyText, hint: emptyHint })
  }
  return h('div', { className: 'wl-rows', role: 'listbox', 'aria-label': ariaLabel },
    conversations.rows.map((row) => h(RowSlot, {
      key: row.talker,
      row,
      isSelected: row.talker === selected,
      onSelect,
      renderRow,
    })))
}

/**
 * 一行真正要画的东西——**直接挂在本组件树上**，不是调用方 `renderRow` 的返回值。
 *
 * 为什么多这一层：`ConversationList` 把行交给自定义渲染函数之后，得到的是一棵**新树**；
 * 渲染冒烟的遍历器（`test/live/chat-page.mjs` 的 `elements`）只展开它自己走到的元素里的
 * 函数组件，不会回头去展开一个"外部拼好的"结果，于是 `.wl-conv-badge` 这类深层节点在
 * 测试里整块看不见（真 React 没这个问题）。让 `RowSlot` 成为本文件产出的元素，
 * 遍历器就照常往下走——这不是为测试改结构，而是把"谁是子组件"说清楚。
 */
function RowSlot({ row, isSelected, onSelect, renderRow }) {
  return renderRow(row, isSelected, onSelect)
}

/**
 * 全部拼起来的那种「一整个 pane」列：外壳 + 默认行，自带边框与滚动。聊天页左列就是它。
 *
 * @param {object} props 与 `ConversationList` 相同，外加 `className`
 */
export function ConversationListPane({
  account,
  conversations,
  selected,
  onSelect,
  ariaLabel,
  emptyText,
  emptyHint,
  loadingText,
  className = '',
  /**
   * 列表上方那条工具栏（可选）。聊天页用它放「搜索框 + 刷新 + 更多」；
   * 其它页不传就没有——共用件不该强行给每一页都加一条工具栏。
   */
  toolbar = null,
}) {
  return h('div', { className: `wl-pane wl-conv-pane ${className}`.trim() },
    toolbar,
    h(ConversationList, {
      account,
      conversations,
      selected,
      onSelect,
      ariaLabel,
      emptyText,
      emptyHint,
      loadingText,
      renderRow: (row, isSelected) => h(ConversationRow, { row, selected: isSelected, onSelect, account }),
    }))
}

/**
 * 换号时把「选中的东西」清掉——页面里那段渲染期判断的公共写法。
 *
 * 判断放在渲染期（与本轮 `account` 比较）而不是回调里：回调只知道自己的入参，不知道
 * 「点了某一行」也会走到它——聊天页「点开会话又被清掉、右侧一直转圈」就是这么来的。
 *
 * @param {string|null} account 本轮账号
 * @param {unknown} selected 当前选中的东西（`null` 表示没选）
 * @param {() => void} onReset 换号了且确实选着东西时调一次
 */
export function useResetOnAccount(account, selected, onReset) {
  const previous = useRefState(account)
  if (previous.current !== account) {
    previous.current = account
    if (selected !== null) onReset()
  }
}
