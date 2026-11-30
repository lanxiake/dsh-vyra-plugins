// 正文那一块：页面的状态交下来，它只按状态画。
//
// 为什么单独一个组件、而不是写进 `Component` 的 `return` 里：渲染冒烟的桩从 `page.type`
// **只展开一层**，不把正文做成本文件产出的组件元素，冒烟就看不到里面的消息、输入框与对话列表
// （与足迹页的 `FootprintBody`、导出页的 `ExportSeat` 同一条理由）。
//
// 这个文件同时放它要用的那两个纯函数：**只被它用**的东西留在这里，免得 `body.js` 反过来
// import `index.js`（`index.js` 要 import 它）——那样会绕成环。
import { h } from '../../react.js'
import { Icon } from '../../components/icon.js'
import { FailureReport } from '../../report.js'
import { Composer } from './composer.js'
import { ConversationList } from './conversations.js'
import { MemoryPanel } from './memory.js'
import { MessageItem } from './message.js'
import { conversationUsage, durationLabel, tokenLabel, TURN_LABELS } from './usage.js'

/** 没对话时的引导语（与 WeFlow 的 `EMPTY_PROMPT_LINES` 同一个意思）。 */
export const EMPTY_PROMPTS = Object.freeze([
  '想找回哪一段聊天？',
  '从聊天里，找到真正有用的答案',
  '你的本地聊天记忆，随时可查',
  '问一句，它去翻你本机的微信记录',
])

/** 最后一条助手消息（「重新生成」只对它有意义）。 */
export function lastAssistant(messages) {
  const rows = Array.isArray(messages) ? messages : []
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    if (rows[index]?.role === 'assistant') return rows[index]
  }
  return null
}

/**
 * 正文。
 *
 * 状态（都由页面给）：`table`（对话表）/ `conversation`（当前那一份）/ `live`（最近一次
 * `agent.session.read`）/ `turn`（`empty` / `waiting` / `running` / `idle` / `stopped` / `error`）
 * / `memory`（记忆那份）/ `sendError`（这一句没发出去）/ `notice`（一行提示）。
 *
 * 回调（都在页面里，与页面上那几个按钮的 `onClick` 是**同一个函数**）：打开 / 新建 / 重命名 /
 * 置顶 / 删除对话，改草稿、发送、停止、重新生成、复制、挂图、@ 提及、记忆面板。
 */
export function AgentBody({
  table,
  conversation,
  live,
  account,
  draft,
  mentionQuery,
  mentionMatches,
  mentionLoading,
  attachments,
  turn,
  memory,
  memoryOpen,
  memorySaving,
  notice,
  sendError,
  search,
  copiedId,
  busy,
  onOpenConversation,
  onNewConversation,
  onRename,
  onPin,
  onDelete,
  onSearch,
  onReload,
  onDraft,
  onSend,
  onStop,
  onRegenerate,
  onCopy,
  onAttach,
  onRemoveAttachment,
  onPickMention,
  onMentionKey,
  onOpenMemory,
  onCloseMemory,
  onSaveMemory,
}) {
  const messages = Array.isArray(conversation?.messages) ? conversation.messages : []
  const usage = conversationUsage(conversation)
  const last = messages[messages.length - 1] ?? null
  const lastAssistantMessage = lastAssistant(messages)
  const chips = []
  if (usage.turns > 0) chips.push(`${usage.turns} 轮`)
  if (usage.usage.totalTokens > 0) chips.push(`${tokenLabel(usage.usage.totalTokens)} tokens`)
  if (usage.usage.elapsedMs > 0) chips.push(`共 ${durationLabel(usage.usage.elapsedMs)}`)

  return h('div', { className: 'wl-ai-body', 'data-turn': turn },
    h(ConversationList, {
      conversations: table.conversations,
      activeId: conversation?.id ?? '',
      search,
      onSearch,
      onNew: onNewConversation,
      onOpen: onOpenConversation,
      onRename,
      onDelete,
      onPin,
      status: table.status,
      error: table.error,
      onRetry: onReload,
    }),
    // `data-empty`：**没有任何消息时**，输入框要居中显示（与 WeFlow 一致）。
    //
    // WeFlow 的空态是「一句引导语 + 居中的输入框」，用户写下第一句之后输入框才落到底部。
    // 之前的实现无论如何都把输入框钉在底部，空态看起来就是一个空荡荡的页面加一条底框，
    // 与参考界面对不上（用户第 1 条反馈）。
    h('div', {
      className: 'wl-ai-main',
      'data-empty': messages.length === 0 ? 'true' : 'false',
    },
      h('div', { className: 'wl-ai-topbar' },
        h('div', { className: 'wl-ai-topbar-title' },
          h('strong', { className: 'wl-ai-title' }, conversation?.title || '新对话'),
          chips.length > 0 ? h('span', { className: 'wl-ai-subtitle' }, chips.join(' · ')) : null),
        h('div', { className: 'wl-ai-topbar-actions' },
          // 图标与文字并排（`components/icon.js` 的 lucide 图形）：光一个字的按钮读不出
          // 「记忆」还是「历史」，光一个图标又要猜——两者都给，用户第 5 条要的就是这个。
          h('button', {
            type: 'button',
            className: 'wl-ai-chip',
            'data-action': 'toggle-memory',
            'aria-pressed': memoryOpen ? 'true' : 'false',
            title: '这份账号的长期记忆（你自己写的几句话）',
            onClick: () => (memoryOpen ? onCloseMemory?.() : onOpenMemory?.()),
          }, h(Icon, { name: 'Brain', size: 14 }), h('span', null, '记忆')),
          h('button', {
            type: 'button',
            className: 'wl-ai-chip',
            'data-action': 'new-conversation-top',
            title: '开一份新的对话',
            onClick: () => onNewConversation?.(),
          }, h(Icon, { name: 'Plus', size: 14 }), h('span', null, '新对话')))),
      memoryOpen
        ? h(MemoryPanel, {
          memory,
          status: memory.status,
          error: memory.error,
          saving: memorySaving,
          onSave: onSaveMemory,
          onClose: onCloseMemory,
        })
        : null,
      h('div', { className: 'wl-ai-stream', role: 'log', 'aria-label': '对话消息' },
        messages.length === 0
          ? h('div', { className: 'wl-ai-empty' },
            h('p', { className: 'wl-ai-empty-title' }, EMPTY_PROMPTS[0]),
            h('p', { className: 'wl-ai-empty-hint' },
              '问它任何关于这台电脑上微信记录的事：某段聊天、某个人最近说了什么、某段时间的节奏。'
              + '回复、工具调用与推理都在这里，用的就是 DSH 自己的 AI。'))
          : messages.map((message, index) => h(MessageItem, {
            key: message.id,
            message,
            busy,
            copied: copiedId === message.id,
            streaming: busy === true && message === last && message.role === 'assistant',
            canRegenerate: message === lastAssistantMessage && index === messages.length - 1 && busy === false,
            onCopy,
            onRegenerate,
          })),
        live.attached === false && messages.length > 0
          ? h('p', { className: 'wl-ai-notice' },
            '这份对话的 DSH 会话这会儿没挂上；接着发一句就会重新挂上（已经说过的话都在磁盘上）。')
          : null,
        busy
          ? h('div', { className: 'wl-ai-typing', role: 'status' },
            h('span', { className: 'wl-ai-typing-dot', 'aria-hidden': 'true' }),
            h('span', { className: 'wl-ai-typing-dot', 'aria-hidden': 'true' }),
            h('span', { className: 'wl-ai-typing-dot', 'aria-hidden': 'true' }),
            h('span', { className: 'wl-ai-typing-text' }, TURN_LABELS[turn] ?? ''))
          : null),
      sendError
        ? h(FailureReport, {
          error: sendError,
          className: 'wl-ai-report',
          title: '这一句没发出去',
          onRetry: () => onSend?.(),
          retryLabel: '再发一次',
        })
        : null,
      h(Composer, {
        draft,
        onDraft,
        onSend,
        onStop,
        busy,
        canSend: String(draft).trim().length > 0 || attachments.length > 0,
        attachments,
        onAttach,
        onRemoveAttachment,
        mentionQuery,
        mentionMatches,
        onPickMention,
        onMentionKey,
        mentionLoading,
        usage: usage.usage,
        onOpenMemory,
        notice,
        // @ 列表里那些头像要按「当前号」取（多开时同一个 talker 在两个号里是不同头像）。
        account,
      })))
}
