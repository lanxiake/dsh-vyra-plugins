// 左列：**对话列表**（对应 WeFlow 的 `AgentRecordsMenu` 那份「历史对话」，这里是常住的列）。
//
// 一行：标题 + 时间 + 条数；当前那份高亮。行内三颗按钮：重命名 / 置顶 / 删除。
// 顶上是「＋ 新对话」与搜索框（对话多了才用得着，所以它永远在，但只在有对话时干活）。
//
// 删除要**二次确认**（删掉的是整份对话，不可撤销）；重命名在行内变成输入框。
import { h, useState } from '../../react.js'
import { Icon } from '../../components/icon.js'
import { sessionTimeLabel } from '../../format.js'

/** 一份对话的一行。 */
export function ConversationRow({ row, active, onOpen, onRename, onDelete, onPin }) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(row.title)
  const [confirming, setConfirming] = useState(false)
  const count = Array.isArray(row.messages) ? row.messages.length : 0

  if (editing) {
    return h('div', { className: 'wl-ai-conv-row', 'data-active': active ? 'true' : undefined },
      h('input', {
        className: 'wl-ai-conv-rename',
        value: draft,
        'aria-label': '对话标题',
        onChange: (event) => setDraft(event?.target?.value ?? ''),
        onKeyDown: (event) => {
          if (event?.isComposing === true || event?.keyCode === 229) return
          if (event?.key === 'Enter') {
            if (typeof event.preventDefault === 'function') event.preventDefault()
            setEditing(false)
            onRename?.(row.id, draft)
          } else if (event?.key === 'Escape') {
            setEditing(false)
            setDraft(row.title)
          }
        },
      }),
      h('button', {
        type: 'button',
        className: 'wl-ai-conv-btn',
        title: '保存标题',
        onClick: () => {
          setEditing(false)
          onRename?.(row.id, draft)
        },
      }, h(Icon, { name: 'Check', size: 14 })),
      h('button', {
        type: 'button',
        className: 'wl-ai-conv-btn',
        title: '不改了',
        onClick: () => {
          setEditing(false)
          setDraft(row.title)
        },
      }, '×'))
  }

  if (confirming) {
    return h('div', { className: 'wl-ai-conv-row wl-ai-conv-confirm', 'data-active': active ? 'true' : undefined },
      h('span', { className: 'wl-ai-conv-confirm-text' }, `删掉「${row.title}」？`),
      h('button', {
        type: 'button',
        className: 'wl-ai-conv-btn',
        'data-tone': 'danger',
        onClick: () => {
          setConfirming(false)
          onDelete?.(row.id)
        },
      }, '删除'),
      h('button', {
        type: 'button',
        className: 'wl-ai-conv-btn',
        onClick: () => setConfirming(false),
      }, '取消'))
  }

  return h('div', {
    className: 'wl-ai-conv-row',
    'data-active': active ? 'true' : undefined,
    'data-conversation': row.id,
    'data-pinned': row.pinned ? 'true' : undefined,
  },
  h('button', {
    type: 'button',
    className: 'wl-ai-conv-open',
    title: row.title,
    'aria-current': active ? 'true' : undefined,
    onClick: () => onOpen?.(row.id),
  },
  h('span', { className: 'wl-ai-conv-title' }, row.pinned ? '📌 ' : '', row.title),
  h('span', { className: 'wl-ai-conv-sub' },
    h('span', null, sessionTimeLabel(Math.floor((row.updatedAt ?? 0) / 1000)) || '刚刚'),
    h('span', null, `${count} 条`))),
  h('span', { className: 'wl-ai-conv-actions' },
    h('button', {
      type: 'button',
      className: 'wl-ai-conv-btn',
      title: '重命名',
      'aria-label': `重命名 ${row.title}`,
      onClick: () => {
        setDraft(row.title)
        setEditing(true)
      },
    }, '✎'),
    h('button', {
      type: 'button',
      className: 'wl-ai-conv-btn',
      title: row.pinned ? '取消置顶' : '置顶',
      'aria-label': row.pinned ? `取消置顶 ${row.title}` : `置顶 ${row.title}`,
      onClick: () => onPin?.(row.id),
    }, row.pinned ? '★' : '☆'),
    h('button', {
      type: 'button',
      className: 'wl-ai-conv-btn',
      title: '删除',
      'aria-label': `删除 ${row.title}`,
      onClick: () => setConfirming(true),
    }, '🗑')))
}

/** 整列：新建 / 搜索 / 对话行 / 空态。 */
export function ConversationList({ conversations, activeId, search, onSearch, onNew, onOpen, onRename, onDelete, onPin, status, error, onRetry }) {
  const keyword = String(search ?? '').trim().toLowerCase()
  const rows = (Array.isArray(conversations) ? conversations : [])
    .filter((row) => !keyword || String(row.title ?? '').toLowerCase().includes(keyword))

  return h('div', { className: 'wl-ai-convs' },
    h('div', { className: 'wl-ai-convs-head' },
      h('span', { className: 'wl-ai-convs-title' }, '对话'),
      h('button', {
        type: 'button',
        className: 'wl-ai-new',
        'data-action': 'new-conversation',
        title: '新建一个对话',
        onClick: () => onNew?.(),
      }, h(Icon, { name: 'Plus', size: 14 }), h('span', null, '新对话'))),
    h('div', { className: 'wl-ai-convs-search' },
      h('input', {
        className: 'wl-ai-convs-input',
        value: search ?? '',
        placeholder: '搜索对话标题',
        'aria-label': '搜索对话',
        onChange: (event) => onSearch?.(event?.target?.value ?? ''),
      })),
    status === 'loading'
      ? h('p', { className: 'wl-ai-convs-note' }, '正在读对话…')
      : null,
    status === 'error'
      ? h('div', { className: 'wl-ai-convs-note', 'data-tone': 'error' },
        h('p', null, '读不到对话'),
        h('p', { className: 'wl-ai-convs-note-detail' }, String(error?.message ?? error ?? '')),
        h('button', {
          type: 'button',
          className: 'wl-ai-conv-btn',
          onClick: () => onRetry?.(),
        }, '重新读'))
      : null,
    status === 'ready' && rows.length === 0
      ? h('p', { className: 'wl-ai-convs-note' }, keyword ? `没有标题里有「${search}」的对话` : '还没有对话：说第一句话就会有了。')
      : null,
    status === 'ready' && rows.length > 0
      ? h('div', { className: 'wl-ai-convs-list', role: 'list' }, rows.map((row) => h(ConversationRow, {
        key: row.id,
        row,
        active: row.id === activeId,
        onOpen,
        onRename,
        onDelete,
        onPin,
      })))
      : null)
}
