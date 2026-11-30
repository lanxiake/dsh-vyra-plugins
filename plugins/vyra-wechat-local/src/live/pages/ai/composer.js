// 输入区（对应 WeFlow 的 `AgentPromptToolbar` + `PromptInput`）：
// 工具栏（挂图 / @提及 / 记忆 / 用量）、图片附件、多行输入、发送 / 停止。
//
// ## 三条规矩
//
// 1. **Enter 发送、Shift+Enter 换行**（输入法组字期间不发送——中文输入时按回车是在选字，
//    那时发出去就是半句话）。
// 2. **@ 提及**：输入框里最后那个没写完的 `@查询` 交给页面的选择器（`mentions.js` 的
//    `findActiveMentionQuery`）；选中谁由页面决定（它手里才有联系人）。
//    上下键在选择器里移动、回车选中——与 WeFlow 同一条手感。
// 3. **在跑的时候那颗按钮是「停止生成」**：点了走 `agent.session.cancel`，不是把输入框清掉
//    假装停了。
import { h, useState } from '../../react.js'
import { Avatar } from '../../components/avatar.js'
import { Icon } from '../../components/icon.js'
import { MENTION_KIND_LABELS } from './mentions.js'
import { durationLabel, tokenLabel } from './usage.js'

/** 输入区。 */
export function Composer({
  draft,
  onDraft,
  onSend,
  onStop,
  busy,
  canSend,
  attachments,
  onAttach,
  onRemoveAttachment,
  mentionQuery,
  mentionMatches,
  onPickMention,
  onMentionKey,
  mentionLoading,
  usage,
  onOpenMemory,
  notice,
  account,
}) {
  const [mentionIndex, setMentionIndex] = useState(0)

  const keyDown = (event) => {
    // 输入法组字时 `keyCode === 229`；那时回车是在**选字**，不能发送。
    if (event?.isComposing === true || event?.keyCode === 229) return
    if (mentionQuery) {
      const handled = onMentionKey?.(event, mentionIndex)
      if (handled === 'move') {
        const total = mentionMatches?.length ?? 0
        if (total > 0) {
          const delta = event.key === 'ArrowDown' ? 1 : -1
          setMentionIndex((previous) => (previous + delta + total) % total)
        }
        if (typeof event.preventDefault === 'function') event.preventDefault()
        return
      }
      if (handled === 'pick') {
        const target = mentionMatches?.[Math.min(mentionIndex, Math.max((mentionMatches?.length ?? 1) - 1, 0))]
        if (target) onPickMention?.(target)
        if (typeof event.preventDefault === 'function') event.preventDefault()
        return
      }
      if (handled === 'dismiss') {
        if (typeof event.preventDefault === 'function') event.preventDefault()
        return
      }
    }
    if (event?.key !== 'Enter') return
    if (event.shiftKey === true) return
    if (typeof event.preventDefault === 'function') event.preventDefault()
    if (canSend) onSend?.()
  }

  const changed = (event) => {
    const target = event?.target
    const value = typeof target?.value === 'string' ? target.value : draft
    const caret = typeof target?.selectionStart === 'number' ? target.selectionStart : value.length
    setMentionIndex(0)
    // `@查询` 的判定只在页面那一处（`mentions.js` 的 `findActiveMentionQuery`）：这里把
    // 值与本帧的光标一起交出去，页面自己算。
    onDraft?.(value, caret)
  }

  return h('div', { className: 'wl-ai-composer', 'data-busy': busy ? 'true' : undefined },
    notice ? h('p', { className: 'wl-ai-notice', role: 'status' }, notice) : null,
    h('div', { className: 'wl-ai-toolbar' },
      // 三个工具按钮：图标与文字并排（用户第 3 条「图片上传、@ 消息列表，其图标样式
      // 和交互都不对」）。以前用的是 `🖼` / `@` / `◧` 这三个字符——emoji 与不同字体的
      // `@` 在每一行的基线和粗细都不一样，与全站那套线条图标混在一起显得很乱。
      // 现在统一走 `components/icon.js` 的 lucide 图形。
      h('button', {
        type: 'button',
        className: 'wl-ai-tool',
        title: '挂一张图（最多 6 张，每张 4 MB 以内）',
        'data-tool': 'attach',
        onClick: () => onAttach?.(),
      }, h(Icon, { name: 'Image', size: 15 }), h('span', null, '挂图')),
      h('button', {
        type: 'button',
        className: 'wl-ai-tool',
        title: '提到一个好友 / 群：输入 @ 也行',
        'data-tool': 'mention',
        onClick: () => onAttach?.('mention'),
      }, h(Icon, { name: 'Users', size: 15 }), h('span', null, '提及')),
      h('button', {
        type: 'button',
        className: 'wl-ai-tool',
        title: '这份账号的长期记忆',
        'data-tool': 'memory',
        onClick: () => onOpenMemory?.(),
      }, h(Icon, { name: 'Brain', size: 15 }), h('span', null, '记忆')),
      h('span', { className: 'wl-ai-toolbar-gap' }),
      usage && (usage.totalTokens > 0 || usage.elapsedMs > 0)
        ? h('span', { className: 'wl-ai-toolbar-usage' },
          usage.totalTokens > 0 ? `${tokenLabel(usage.totalTokens)} tokens` : '',
          usage.totalTokens > 0 && usage.elapsedMs > 0 ? ' · ' : '',
          usage.elapsedMs > 0 ? durationLabel(usage.elapsedMs) : '')
        : null),

    attachments.length > 0
      ? h('div', { className: 'wl-ai-attach-strip' }, attachments.map((item, index) => h('span', {
        key: index,
        className: 'wl-ai-attach-chip',
      },
      h('img', { className: 'wl-ai-attach-thumb', src: item.dataUrl, alt: item.name || '图片' }),
      h('span', { className: 'wl-ai-attach-name' }, item.name || '图片'),
      h('button', {
        type: 'button',
        className: 'wl-ai-attach-remove',
        title: '拿掉这张图',
        'aria-label': `拿掉 ${item.name || '图片'}`,
        onClick: () => onRemoveAttachment?.(index),
      }, '×'))))
      : null,

    mentionQuery
      ? h('div', { className: 'wl-ai-mentions', role: 'listbox', 'aria-label': '提到谁' },
        mentionLoading
          ? h('p', { className: 'wl-ai-mentions-empty' }, '正在读通讯录…')
          : (mentionMatches?.length ?? 0) === 0
            ? h('p', { className: 'wl-ai-mentions-empty' }, `没有叫「${mentionQuery.query}」的好友或群`)
            : mentionMatches.map((target, index) => h('button', {
              key: target.username,
              type: 'button',
              role: 'option',
              className: 'wl-ai-mention',
              'aria-selected': index === mentionIndex ? 'true' : 'false',
              'data-mention': target.username,
              onMouseEnter: () => setMentionIndex(index),
              onClick: () => onPickMention?.(target),
            },
            // 头像：与 WeFlow 那条 @ 列表一致（左头像 / 中间名字 / 右侧「好友」「群聊」标签）。
            // 组件自己按 `talker` 拼头像路由，取不到图时退化成名字首字。
            h(Avatar, {
              talker: target.username ?? target.talker,
              account: account ?? undefined,
              name: target.displayName,
              size: 32,
              shape: 'rounded',
              className: 'wl-ai-mention-avatar',
            }),
            h('span', { className: 'wl-ai-mention-name' }, target.displayName),
            h('span', { className: 'wl-ai-mention-kind' }, MENTION_KIND_LABELS[target.kind] ?? '好友'))))
      : null,

    h('div', { className: 'wl-ai-input-row' },
      h('textarea', {
        className: 'wl-ai-input',
        rows: 2,
        value: draft,
        placeholder: '问 AI Agent：聊天、联系人、时间线，或者任何你想找回的细节…',
        'aria-label': '向 AI Agent 提问',
        onInput: changed,
        onChange: changed,
        onKeyDown: keyDown,
      }),
      busy
        ? h('button', {
          type: 'button',
          className: 'wl-ai-send',
          'data-action': 'stop',
          title: '停下这一轮',
          onClick: () => onStop?.(),
        }, h(Icon, { name: 'Square', size: 15 }), h('span', null, '停止生成'))
        : h('button', {
          type: 'button',
          className: 'wl-ai-send',
          'data-action': 'send',
          disabled: !canSend,
          title: canSend ? '发送（Enter）' : '先说点什么，或者挂一张图',
          onClick: () => onSend?.(),
        }, h(Icon, { name: 'Send', size: 15 }), h('span', null, '发送'))),
    h('p', { className: 'wl-ai-hint' }, 'Enter 发送 · Shift+Enter 换行 · @ 提及好友或群'))
}
