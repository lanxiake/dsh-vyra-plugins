// AI Agent 页（`ai`）：**真 DSH 会话的前端**，不是内嵌的聊天窗口。
//
// ## 这一页做什么
//
//   左：会话列表（PC 微信的会话，`sessions.list`，共用件 `ConversationList`）
//   右：范围选择（这个会话 / 全部会话 + 时间范围 + 要不要看朋友圈）
//        + 首条消息长什么样（就是它真的会被投递进去的那一段，`buildScopePrompt`）
//        + 「在 DSH 会话里打开」一个按钮
//
// **不渲染消息**：点下去之后，插件在「PC微信」工作区里建一个真的 DSH 会话，把那段话作为第一条
// 消息投进去；之后的对话在 DSH 里进行（消息流、工具调用、多轮都是 DSH 的）。这一页只负责
// 「让哪条会话去读哪一段」，读出来的结论在 DSH 里看。
//
// ## 几条不能踩的线
//
// 1. **用户看到的就是投递出去的那段话**。预览用的是 `lib/live/scope-prompt.js` 的
//    `buildScopePrompt`，而 Host 的 `agent.open` 投递的也是它——一处拼、一处用，页面上显示的
//    与 DSH 里收到的不可能不一样。预览里出现的会话名来自用户点的那一行（`name` / `talker`）。
// 2. **`talker` 与名字是数据**：它们只在 `buildScopePrompt` 里进入那段话，并且被 JSON 字符串化
//    （见 `lib/live/scope-prompt.js` 的 `quoteData`）。页面**不**自己往话里拼名字。
// 3. **失败不说成成功**：`agent.open` 失败走 `FailureReport`（码的原话）；
//    `prompt_failed` / `timeout` 会话其实**已经建了**，所以那句话会说「会话可能已经建好，
//    先去 DSH 里看一眼」，而不是让人以为什么都没发生、再点一次又一个空会话。
// 4. **只读**：这一页不替任何人发微信消息。那段话里也明说了。
// 5. 时间范围只有 `TimeRangePicker` 一份（与资源页 / 足迹页 / 朋友圈页同一个控件）；
//    范围档（一个会话 / 全部会话）是本页自己的东西，用 `wl-agent-scope` 与它区分开。
import { h, useCallback, useState } from '../../react.js'
import * as api from '../../api.js'
import { PRESET_LABELS, resolveRange } from '../../../../lib/live/time-range.js'
import { buildScopePrompt } from '../../../../lib/live/scope-prompt.js'
import { AccountBar, useAccount } from '../../components/account-bar.js'
import { ConversationList, useConversations } from '../../components/conversation-list.js'
import { Avatar } from '../../components/conversation-rows.js'
import { TimeRangePicker } from '../../components/resources-grid.js'
import { FailureReport } from '../../report.js'
import { settle } from '../../state.js'

/** 范围档：一个会话 / 全部会话。 */
const SESSION = 'session'
const ALL = 'all'

/** 自定义日期的本地状态（与资源页 / 足迹页 / 朋友圈页同一个形状：点「查看」才生效）。 */
const INITIAL_CUSTOM = { start: '', end: '', error: null }

/** 投递状态：`idle`（还没点）/ `sending` / `done`（会话开好了）/ `error`。 */
const INITIAL_OPEN = { status: 'idle', result: null, error: null }

/** 一行会话的显示名：名字就是 wxid 时回落成「未命名」（与头像件同一条，不另写一份）。 */
const labelOf = (row) => (row?.name && row.name !== row.talker ? row.name : row?.name ? '未命名' : row?.talker ?? '')

/**
 * 范围档那一排：**这是页面的「读哪些会话」**，不是时间范围。
 *
 * 两格，`data-scope` 是冒烟与样式共用的钩子。点了「全部会话」会保留已选的那一行
 * （再点回来还是同一个人），不把用户的选择清掉。
 */
export function ScopeChoices({ kind, talker, onPick }) {
  return h('div', { className: 'wl-agent-scope', role: 'group', 'aria-label': '读哪些会话' },
    h('button', {
      type: 'button',
      className: 'wl-chip',
      'data-scope': SESSION,
      'aria-pressed': kind === SESSION ? 'true' : 'false',
      disabled: !talker,
      title: talker ? '只读左列选中的那一个会话' : '先在左边选一个会话',
      onClick: () => onPick(SESSION),
    }, '选中的会话'),
    h('button', {
      type: 'button',
      className: 'wl-chip',
      'data-scope': ALL,
      'aria-pressed': kind === ALL ? 'true' : 'false',
      onClick: () => onPick(ALL),
    }, '全部会话'))
}

/**
 * 首条消息的预览：**投递出去的就是这一段**。
 *
 * `blocks` 为空表示「这一段还拼不出来」（比如选了「一个会话」却没选人）——那时说为什么，
 * 不画一个空框。`text` 由调用方用 `buildScopePrompt` 拼好，这里只负责显示。
 */
export function PromptPreview({ blocks }) {
  if (!blocks || blocks.length === 0) {
    return h('div', { className: 'wl-agent-preview', 'data-empty': 'true' },
      h('p', { className: 'wl-agent-preview-title' }, '第一条消息会这样写'),
      h('p', { className: 'wl-foot-block-caption' }, '先在左边选一个会话，这里就会出现要投递的那段话。'))
  }
  return h('div', { className: 'wl-agent-preview' },
    h('p', { className: 'wl-agent-preview-title' }, '第一条消息会这样写'),
    blocks.map((block, index) => h('p', {
      key: index,
      className: block.kind === 'heading' ? 'wl-agent-preview-heading' : 'wl-agent-preview-line',
    }, block.text)))
}

/**
 * 把 `buildScopePrompt` 的一整段切成几块，给预览按段落画（空行分隔）。
 * **不改一个字**：拼回去与原文逐字相同（末尾空行除外，那段本来只是分隔）。
 */
export function previewBlocks(text) {
  return String(text ?? '')
    .split('\n\n')
    .map((chunk) => chunk.trim())
    .filter(Boolean)
    .map((chunk) => ({ kind: chunk.startsWith('## ') ? 'heading' : 'text', text: chunk }))
}

/**
 * 当前这一屏要投递的范围（也可以直接拼出提示语里的那段话）。
 *
 * `range` 是 `resolveRange()` 的结果（`start` / `end` 是 Unix 秒、闭区间）；没有范围就
 * 不传时间——`buildScopePrompt` 会写成「不限时间」，而不是猜一个。
 *
 * @returns {{ scope: object, text: string }}
 */
export function currentScope({ kind, row, range, includeSns }) {
  const scope = {
    kind,
    ...(kind === SESSION ? { talker: row?.talker, name: row?.name || undefined } : {}),
    ...(range ? { start: range.start, end: range.end } : {}),
    includeSns: includeSns === true,
  }
  let text = ''
  try {
    text = buildScopePrompt({
      scope: kind,
      talker: scope.talker,
      start: scope.start,
      end: scope.end,
      includeSns: scope.includeSns,
    })
  } catch {
    // 拼不出来（选了「一个会话」却没选人）：预览画「先说为什么」，按钮也不可用。
    text = ''
  }
  return { scope, text }
}

/** 投递失败时那一块：码的原话 + **会话建没建**（`prompt_failed` / `timeout` 可能已经建了）。 */
export function OpenReport({ error, onRetry, retryLabel = '再试一次' }) {
  const sessionMaybe = typeof error?.sessionId === 'string' && error.sessionId
  return h(FailureReport, {
    error,
    onRetry,
    retryLabel,
    title: sessionMaybe ? '会话可能已经建好了，但第一条消息没投进去' : undefined,
  })
}

/** 「开好了」那一块：标题 + 会话 id + 下一步（去 DSH 里看）。 */
export function OpenedNote({ result }) {
  return h('div', { className: 'wl-agent-opened', role: 'status', 'data-session-id': result?.sessionId ?? '' },
    h('p', { className: 'wl-agent-opened-title' }, '会话开好了'),
    h('p', { className: 'wl-foot-block-caption' },
      `标题「${result?.title || '未命名'}」，会话 id ${result?.sessionId ?? ''}。`),
    h('p', { className: 'wl-foot-block-caption' },
      '去 DSH 的会话列表里打开它——这一页不显示消息，之后的对话都在 DSH 里进行。'))
}

// ---------------------------------------------------------------------------
// 页面
// ---------------------------------------------------------------------------

export function Component() {
  const account = useAccount()
  const conversations = useConversations(account.active)

  // 选中的会话（`null` = 还没选）。换号时**在渲染期**清掉（与聊天页同一条判断）。
  const [rawPickedAccount, setPickedAccount] = useState(undefined)
  const [rawRow, setRow] = useState(undefined)
  const row = settle(rawRow, null)
  if (rawPickedAccount !== account.active) {
    setPickedAccount(account.active)
    if (row !== null) setRow(null)
  }

  const [rawKind, setKind] = useState(undefined)
  const kind = rawKind === ALL || rawKind === SESSION ? rawKind : null

  const [rawRange, setRange] = useState(undefined)
  const range = settle(rawRange, null)
  const [rawCustomMode, setCustomMode] = useState(undefined)
  const customMode = rawCustomMode === true
  const [rawCustom, setCustom] = useState(undefined)
  const custom = settle(rawCustom, INITIAL_CUSTOM)

  const [rawSns, setSns] = useState(undefined)
  const includeSns = rawSns === true

  const [rawOpen, setOpen] = useState(undefined)
  const open = settle(rawOpen, INITIAL_OPEN)

  // 「现在」取一次、整页生命周期不变：每次渲染重取会让「今天」的范围每帧都变（与其它页同一条）。
  const [rawNow, setNow] = useState(undefined)
  if (rawNow === undefined) setNow(Date.now())

  const pickRow = useCallback((next) => {
    setRow(next ?? null)
    // 选了人就默认「只读这个会话」——用户点一行，意思就是「看这个人」。
    if (next) setKind(SESSION)
    setOpen(INITIAL_OPEN)
  }, [])

  const unpick = useCallback(() => {
    setRow(null)
    setOpen(INITIAL_OPEN)
  }, [])

  const pickKind = useCallback((next) => {
    if (next !== SESSION && next !== ALL) return
    setKind(next)
    setOpen(INITIAL_OPEN)
  }, [])

  /** 换时间范围：preset 立刻生效（与足迹页 / 资源页同一条）。 */
  const pickPreset = useCallback((next) => {
    if (!PRESET_LABELS[next]) return
    if (next === 'custom') {
      setCustomMode(true)
      setCustom((previous) => {
        const base = settle(previous, INITIAL_CUSTOM)
        return base.start && base.end
          ? base
          : { start: base.start || '', end: base.end || '', error: null }
      })
      return
    }
    setCustomMode(false)
    setRange(resolveRange(next, { now: rawNow }))
    setOpen(INITIAL_OPEN)
  }, [rawNow])

  const editCustom = useCallback((next) => {
    setCustom({ start: next?.start ?? '', end: next?.end ?? '', error: null })
  }, [])

  const applyCustom = useCallback((next) => {
    try {
      const resolved = resolveRange('custom', { now: rawNow, customStart: next?.start, customEnd: next?.end })
      setCustom({ start: next?.start ?? '', end: next?.end ?? '', error: null })
      setRange(resolved)
      setOpen(INITIAL_OPEN)
    } catch (err) {
      setCustom({
        start: next?.start ?? '',
        end: next?.end ?? '',
        error: `这两个日期用不了：${String(err?.message ?? err)}`,
      })
    }
  }, [rawNow])

  const clearRange = useCallback(() => {
    setCustomMode(false)
    setRange(null)
    setOpen(INITIAL_OPEN)
  }, [])

  const toggleSns = useCallback(() => {
    setSns((previous) => previous !== true)
    setOpen(INITIAL_OPEN)
  }, [])

  const { scope, text } = currentScope({ kind, row, range, includeSns })
  // 没选会话就点「全部会话」也行；选了会话才允许「只读这一个」。
  // `kind` 一进来就是落在某一格上的（缺省「全部会话」），所以按钮可不可点与它就一致。
  const effectiveKind = kind ?? ALL
  const canOpen = Boolean(account.active) && (effectiveKind === ALL || Boolean(row?.talker))
  const scopeForOpen = { ...scope, kind: effectiveKind }

  const runOpen = useCallback(async () => {
    if (!account.active || !canOpen) return
    setOpen({ status: 'sending', result: null, error: null })
    try {
      const result = await api.agentOpen(account.active, scopeForOpen)
      setOpen({ status: 'done', result, error: null })
    } catch (err) {
      setOpen({ status: 'error', result: null, error: err })
    }
  }, [account.active, canOpen, scopeForOpen])

  const openNow = useCallback(() => { void runOpen() }, [runOpen])

  const active = account.active
  const busy = open.status === 'sending'
  // 页面交给按钮的那一份 `actions`（测试与冒烟用的是**同一个对象**，见 `ActionsSeat` 的说明）。
  const actions = {
    pickRow,
    pickKind,
    pickPreset,
    editCustom,
    applyCustom,
    clearRange,
    toggleSns,
    open: openNow,
  }

  return h('div', {
    className: 'wl-agent',
    'data-stage': active ? 'ready' : 'no-account',
    'data-busy': busy ? 'true' : undefined,
  },
    h(AccountBar, {
      accounts: account.accounts,
      active,
      error: account.status === 'error' ? (account.error?.message ?? String(account.error)) : null,
      onPick: account.pick,
    }),
    h(ActionsSeat, {
      actions,
      account: active,
      conversations,
      row,
      effectiveKind,
      range,
      customMode,
      custom,
      includeSns,
      blocks: previewBlocks(text),
      canOpen,
      busy,
      open,
    }))
}

/**
 * 页面右侧那一列**真正要画的东西**。
 *
 * 为什么多这一层：页面用到的回调（`pickRow` / `runOpen` …）都是 `useCallback` 的稳定函数，
 * 而渲染冒烟的桩从 `page.type` **只展开一层**——不把这一列做成本文件产出的组件元素，
 * 冒烟就看不到它内部的一切（按钮、范围档、预览）。这也是页面把 `actions` 原样交下来的地方：
 * 冒烟拿到的 `actions` 与页面上那几个按钮的 `onClick` 是**同一个函数**。
 */
export function ActionsSeat({ actions, account, conversations, row, effectiveKind, range, customMode, custom, includeSns, blocks, canOpen, busy, open }) {
  return h('div', { className: 'wl-agent-body' },
    // —— 左：会话列表（PC 微信的会话） ——
    h('div', { className: 'wl-pane wl-conv-pane wl-agent-conv' },
      h(ConversationList, {
        account,
        conversations,
        selected: row?.talker ?? null,
        onSelect: (entry) => actions.pickRow(entry),
        ariaLabel: '会话（选一个要读的）',
        loadingText: '正在读会话列表…',
        emptyText: '这个账号里还没有会话',
        emptyHint: '先在微信里聊过天，再回来。',
        retryLabel: '重新读',
        renderRow: (entry, isSelected) => h(AiRow, { row: entry, selected: isSelected, onSelect: actions.pickRow }),
      })),
    // —— 右：范围 + 预览 + 按钮 ——
    h('div', { className: 'wl-agent-main' },
      h('section', { className: 'wl-foot-block wl-agent-scope-block' },
        h('h3', { className: 'wl-foot-block-title' }, '读哪一段'),
        h(ScopeChoices, { kind: effectiveKind, talker: row?.talker, onPick: actions.pickKind }),
        h('div', { className: 'wl-agent-row' },
          h('span', { className: 'wl-agent-label' }, '时间'),
          h(TimeRangePicker, {
            preset: range?.preset ?? '',
            customMode,
            custom,
            onPreset: actions.pickPreset,
            onCustom: actions.editCustom,
            onApply: actions.applyCustom,
            label: '',
          }),
          range
            ? h('button', {
              type: 'button',
              className: 'wl-button',
              'data-action': 'clear-range',
              onClick: actions.clearRange,
            }, '不限时间')
            : null),
        h('label', { className: 'wl-agent-check' },
          h('input', {
            type: 'checkbox',
            checked: includeSns,
            onChange: actions.toggleSns,
            'data-action': 'include-sns',
          }),
          '也看同一段时间的朋友圈')),
      h(PromptPreview, { blocks }),
      h('div', { className: 'wl-agent-actions' },
        h('button', {
          type: 'button',
          className: 'wl-button-primary',
          'data-action': 'open-session',
          disabled: !canOpen || busy,
          onClick: actions.open,
        }, busy ? '正在打开…' : '在 DSH 会话里打开'),
        h('span', { className: 'wl-foot-block-caption' },
          '点下去会在「PC微信」工作区里新建一个 DSH 会话，把上面那段话作为第一条消息发进去。')),
      open.status === 'done' ? h(OpenedNote, { result: open.result }) : null,
      open.status === 'error'
        ? h(OpenReport, { error: open.error, onRetry: actions.open })
        : null))
}

/**
 * 左列的一行：头像 + 名字 + 最后一条。与聊天页的 `ConversationRow` 同一个外观，
 * 但没有未读点——这一页不看未读，它只用来选「读谁」。
 *
 * 行里点了就选（再点一次同一行不取消：取消用「全部会话」那一格）。
 */
export function AiRow({ row, selected, onSelect }) {
  const name = labelOf(row)
  return h('div', {
    className: 'wl-row wl-conv',
    role: 'option',
    'aria-selected': selected ? 'true' : 'false',
    'data-selected': selected ? 'true' : undefined,
    'data-talker': row.talker,
    title: row.talker,
    onClick: () => onSelect(row),
    onKeyDown: (event) => {
      if (event?.key === 'Enter' || event?.key === ' ') onSelect(row)
    },
    tabIndex: 0,
  },
    Avatar({ name: name === '未命名' ? row.talker : name, talker: row.talker }),
    h('span', { className: 'wl-conv-main' },
      h('span', { className: 'wl-conv-head' }, h('span', { className: 'wl-conv-name' }, name))))
}

// ---------------------------------------------------------------------------
// 测试钩子：与足迹页同一个做法——渲染冒烟的桩不保存挂载之后的写入，所以「投递之后那一屏」
// 只能按值单独渲染。这里把几块按值交出去（冻结，不改运行时行为，宿主也不认识这个字段）。
// ---------------------------------------------------------------------------
export const AI_TEST_HOOKS = Object.freeze({
  ActionsSeat,
  ScopeChoices,
  PromptPreview,
  OpenedNote,
  OpenReport,
  previewBlocks,
})

// 冒烟从 `Component` 上就能拿到（外壳只取 `Component`，不必去翻打包产物的模块表）。
Component.AI_TEST_HOOKS = AI_TEST_HOOKS

/**
 * 给渲染冒烟用的**页面组件本身**（`Component`）：冒烟拿到的页面树是**已展开**的
 * （`App` → 页面薄壳 → `Component` 都求值过了），`page.type` 已经是 `AccountBar` 那一块。
 * 产物里的模块表没有被挂到插件对象上，而 `Component` 身上挂着 `AI_TEST_HOOKS`——
 * 要从外面拿到它，只有这一条路（冻结对象，宿主不认识这个字段，也不影响运行时）。
 */
export const PAGE_TEST_HOOKS = Object.freeze({ component: Component })
// 冒烟经 `entry.js` 的 `ai` 字段拿到它（与 `footprint` / `theater` / `navigation` 同一个做法）。
Component.PAGE_TEST_HOOKS = PAGE_TEST_HOOKS
