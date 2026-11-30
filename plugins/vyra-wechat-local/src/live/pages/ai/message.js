// 一条消息怎么画：用户 / Agent、正文（Markdown）、推理（可折叠）、工具调用（可折叠）、
// 附件、用量与操作（复制 / 重新生成 / 停止）。
//
// 结构与 WeFlow 的 `AgentMessageItem` 同一个意思，少了它的子代理进度、语音朗读、反馈与
// 来源跳转（那几样在我们这里没有对应的数据源——画一个点了没反应的按钮比不画更糟）：
//
//   Agent：推理 ▸ / 工具 ▸ / 正文 / 用量 + 复制 + 重新生成
//   用户：附件 / 正文 / 复制
//
// 两条线：
//   1. **正文按 `parseMarkdown` 的块画**，不拼 HTML（`markdown.js` 的文件头说了为什么）；
//   2. **工具块默认折叠**：模型一次能调十几个工具，全展开就把正文淹了。折叠那一条要能
//      一眼看出「调了什么、成没成、调了几次」。
import { h, useState } from '../../react.js'
import { Icon } from '../../components/icon.js'
import { inlineRuns, parseMarkdown } from './markdown.js'
import { durationLabel, tokenLabel } from './usage.js'

/** 行内片段 → 节点（`text` / `code` / `strong` / `em`）。 */
export function InlineRuns({ runs }) {
  return h('span', { className: 'wl-ai-inline' }, runs.map((run, index) => {
    if (run.type === 'code') return h('code', { key: index, className: 'wl-ai-inline-code' }, run.text)
    if (run.type === 'strong') return h('strong', { key: index }, run.text)
    if (run.type === 'em') return h('em', { key: index }, run.text)
    return h('span', { key: index }, run.text)
  }))
}

/**
 * 一段 Markdown → 块。
 *
 * 代码块用 `<pre>`（保留缩进与换行），其余块里的行内片段走 `InlineRuns`；段落里的换行靠
 * 样式里的 `white-space: pre-wrap` 保住（见 `markdown.js` 的第 2 条）。
 */
export function MarkdownBlock({ text }) {
  const blocks = parseMarkdown(text)
  if (blocks.length === 0) return null
  return h('div', { className: 'wl-ai-md' }, blocks.map((block, index) => {
    const key = `${block.type}-${index}`
    if (block.type === 'heading') {
      // 只认三级以内的标题用 h4/h5/h6：这是**面板里的一段回复**，不该抢正文的层级。
      const tag = block.level <= 2 ? 'h4' : block.level === 3 ? 'h5' : 'h6'
      return h(tag, { key, className: 'wl-ai-md-heading' }, h(InlineRuns, { runs: inlineRuns(block.text) }))
    }
    if (block.type === 'code') {
      return h('div', { key, className: 'wl-ai-md-code', 'data-open': block.closed ? undefined : 'true' },
        block.lang ? h('span', { className: 'wl-ai-md-code-lang' }, block.lang) : null,
        h('pre', { className: 'wl-ai-md-pre' }, block.code),
        block.closed ? null : h('span', { className: 'wl-ai-md-caret', 'aria-hidden': 'true' }))
    }
    if (block.type === 'quote') {
      return h('blockquote', { key, className: 'wl-ai-md-quote' }, block.text)
    }
    if (block.type === 'list') {
      const tag = block.ordered ? 'ol' : 'ul'
      return h(tag, { key, className: 'wl-ai-md-list' }, block.items.map((item, itemIndex) =>
        h('li', { key: itemIndex, className: 'wl-ai-md-item', 'data-depth': String(item.depth) },
          h(InlineRuns, { runs: inlineRuns(item.text) }))))
    }
    return h('p', { key, className: 'wl-ai-md-p' }, h(InlineRuns, { runs: inlineRuns(block.text) }))
  }))
}

/** 折叠条：一条可点的「▸ 标题 · 摘要」。 */
export function Fold({ title, summary, tone, children, defaultOpen = false, testId }) {
  const [open, setOpen] = useState(defaultOpen)
  // `testId` 是 `data-*` 的名字（`data-fold` / `data-fold-tool` / `data-fold-reasoning`）：
  // 测试与样式靠它区分是哪一种折叠，不靠标题的中文。
  const marker = testId ?? 'data-fold'
  return h('div', { className: 'wl-ai-fold', 'data-tone': tone, [marker]: 'true' },
    h('button', {
      type: 'button',
      className: 'wl-ai-fold-head',
      'aria-expanded': open ? 'true' : 'false',
      onClick: () => setOpen((previous) => !previous),
    },
      h('span', { className: 'wl-ai-fold-arrow', 'aria-hidden': 'true' }, open ? '▾' : '▸'),
      h('span', { className: 'wl-ai-fold-title' }, title),
      summary ? h('span', { className: 'wl-ai-fold-summary' }, summary) : null),
    open ? h('div', { className: 'wl-ai-fold-body' }, children) : null)
}

/** 工具调用那一串：折叠着，标题写「调用了 N 次工具」，展开是每一条的名字 / 参数 / 结果。 */
export function ToolCalls({ tools }) {
  if (tools.length === 0) return null
  const failed = tools.filter((tool) => tool.state === 'error').length
  const running = tools.filter((tool) => tool.state === 'running').length
  const summary = running > 0
    ? `${tools.length} 次 · ${running} 个进行中`
    : failed > 0 ? `${tools.length} 次 · ${failed} 个失败` : `${tools.length} 次`
  return h(Fold, {
    title: '工具调用',
    summary,
    tone: failed > 0 ? 'error' : running > 0 ? 'busy' : 'ok',
    testId: 'data-fold-tool',
  }, h('ul', { className: 'wl-ai-tools' }, tools.map((tool, index) => h(ToolRow, {
    key: tool.callId || index,
    tool,
  }))))
}

/** 一次工具调用：名字 + 状态 + 参数摘要；展开是完整参数与结果。 */
export function ToolRow({ tool }) {
  const [open, setOpen] = useState(false)
  const state = tool.state === 'running' ? '进行中' : tool.state === 'error' ? '失败' : '完成'
  return h('li', { className: 'wl-ai-tool', 'data-state': tool.state ?? 'done', 'data-tool': tool.name },
    h('button', {
      type: 'button',
      className: 'wl-ai-tool-head',
      'aria-expanded': open ? 'true' : 'false',
      onClick: () => setOpen((previous) => !previous),
    },
      h('span', { className: 'wl-ai-tool-dot', 'aria-hidden': 'true' }),
      h('span', { className: 'wl-ai-tool-name' }, tool.name),
      h('span', { className: 'wl-ai-tool-state' }, state),
      tool.arguments ? h('span', { className: 'wl-ai-tool-args' }, summarize(tool.arguments)) : null),
    open
      ? h('div', { className: 'wl-ai-tool-detail' },
        tool.arguments ? h('p', { className: 'wl-ai-tool-label' }, '参数') : null,
        tool.arguments ? h('pre', { className: 'wl-ai-tool-pre' }, tool.arguments) : null,
        tool.result ? h('p', { className: 'wl-ai-tool-label' }, '结果') : null,
        tool.result ? h('pre', { className: 'wl-ai-tool-pre' }, tool.result) : null)
      : null)
}

// 参数 / 结果的一行摘要（压成一行、封顶 80 字）。**非导出**，所以上面留一个空行：
// 块注释直接贴着一个没有 `export` 的 `function` 时，构建工具链与阅读者都容易把它当成
// 上一个声明的尾巴（冒烟里有一条专门查这个）。
function summarize(text, max = 80) {
  const flat = String(text ?? '').replace(/\s+/gu, ' ').trim()
  return flat.length > max ? `${flat.slice(0, max)}…` : flat
}

/** 推理过程：默认折叠（想看的自己展开），流式时标题写「正在思考」。 */
export function Reasoning({ text, streaming }) {
  return h(Fold, {
    title: streaming ? '正在思考…' : '推理过程',
    summary: `${String(text ?? '').length} 字`,
    tone: 'reasoning',
    testId: 'data-fold-reasoning',
  }, h('div', { className: 'wl-ai-reasoning' }, text))
}

/** 用户挂的图。 */
export function Attachments({ items }) {
  if (items.length === 0) return null
  return h('div', { className: 'wl-ai-attach-list' }, items.map((item, index) => h('img', {
    key: index,
    className: 'wl-ai-attach',
    src: item.dataUrl,
    alt: item.name || '图片',
    title: item.name || '图片',
  })))
}

/** 用量那一行：「1,234 tokens · 3.2s」（没有数字时不画）。 */
export function UsageLine({ usage }) {
  const parts = []
  if (usage && usage.totalTokens > 0) {
    parts.push(`${tokenLabel(usage.inputTokens)} 进 / ${tokenLabel(usage.outputTokens)} 出 · 共 ${tokenLabel(usage.totalTokens)} tokens`)
  }
  if (usage && usage.elapsedMs > 0) parts.push(durationLabel(usage.elapsedMs))
  if (parts.length === 0) return null
  return h('p', { className: 'wl-ai-usage' }, parts.join(' · '))
}

/**
 * 一小颗操作按钮（复制 / 重新生成 / 停止）。
 *
 * `icon` 是**图标名**（`components/lucide-icons.js` 里的 key），不再是 `⧉ ↻ ■` 这样的
 * 文字字符——用户第 5 条说的「图标不对」就是这里：别的页面都是同一套线条图标，
 * 只有这一页用字符，粗细与基线都对不齐。`iconNode` 允许直接给一棵节点（少见的临时图形）。
 */
export function ActionButton({ label, icon, iconNode, onClick, disabled, tone }) {
  return h('button', {
    type: 'button',
    className: 'wl-ai-action',
    'data-tone': tone,
    title: label,
    'aria-label': label,
    disabled: disabled === true,
    onClick: () => onClick(),
  },
    h('span', { className: 'wl-ai-action-icon', 'aria-hidden': 'true' },
      iconNode ?? (icon ? h(Icon, { name: icon, size: 14 }) : null)),
    h('span', { className: 'wl-ai-action-label' }, label))
}

/**
 * 一条消息。
 *
 * `props`：
 *   - `message`：`{ id, role, ts, status, blocks, usage }`（`blocks` 见 `ai-agent-store.js`）；
 *   - `busy`：这一屏在不在跑（决定「复制」之外还能做什么）；
 *   - `canRegenerate`：这条是最后一条助手消息、且没在跑（重新生成只对最后一条有意义）；
 *   - `streaming`：这条是正在长的那一条（推理 / 破折号要显示「正在写」）。
 *
 * 操作（复制 / 重新生成）不在这里直接干：两个都交给页面的 `onCopy` / `onRegenerate`，
 * 页面手里才有「这份对话、第几条」的上下文。
 */
export function MessageItem({ message, busy, canRegenerate, streaming, onCopy, onRegenerate, copied }) {
  const blocks = Array.isArray(message?.blocks) ? message.blocks : []
  const tools = []
  const reasoning = blocks.filter((block) => block.type === 'reasoning').map((block) => block.text).join('\n\n').trim()
  const attachments = blocks.filter((block) => block.type === 'attachment')
  const texts = []
  for (const block of blocks) {
    if (block.type === 'tool') tools.push(block)
    else if (block.type === 'text') texts.push(block.text)
  }
  const isUser = message?.role === 'user'
  const stopsTurn = message?.status === 'stopped'
  const errored = message?.status === 'error'

  return h('div', {
    className: 'wl-ai-msg',
    'data-role': isUser ? 'user' : 'assistant',
    'data-status': message?.status ?? 'done',
    'data-message-id': message?.id ?? '',
  },
  h('div', { className: 'wl-ai-msg-who' }, isUser ? '我' : 'Agent'),
  h('div', { className: 'wl-ai-msg-body' },
    attachments.length > 0 ? h(Attachments, { items: attachments }) : null,
    reasoning ? h(Reasoning, { text: reasoning, streaming: streaming === true && !isUser }) : null,
    tools.length > 0 ? h(ToolCalls, { tools }) : null,
    texts.length > 0
      ? h('div', { className: 'wl-ai-msg-text' }, texts.map((text, index) => h(MarkdownBlock, { key: index, text })))
      : null,
    streaming === true && texts.length === 0 && tools.length === 0 && !reasoning
      ? h('p', { className: 'wl-ai-msg-pending' }, '正在读取…')
      : null,
    stopsTurn ? h('p', { className: 'wl-ai-msg-note' }, '这一轮被停下了（已完成的工具调用都还在）。') : null,
    errored ? h('p', { className: 'wl-ai-msg-error' }, message?.error ? `这一轮出错：${message.error}` : '这一轮出错了。') : null,
    h('div', { className: 'wl-ai-msg-meta' },
      h(UsageLine, { usage: message?.usage }),
      h('div', { className: 'wl-ai-msg-actions' },
        h(ActionButton, {
          label: copied ? '已复制' : '复制',
          icon: copied ? 'Check' : 'Copy',
          onClick: () => onCopy?.(message),
        }),
        !isUser && canRegenerate === true
          ? h(ActionButton, {
            label: '重新生成',
            icon: 'RefreshCw',
            disabled: busy === true,
            onClick: () => onRegenerate?.(message),
          })
          : null))))
}
