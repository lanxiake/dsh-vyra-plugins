// 导出页（`export`）：**选会话 → 选格式 → 交任务 → 在任务中心看着它真的写完**。
//
// ## 结构
//
//   ExportPage
//   ├─ AccountBar           看的是哪个微信（共用件）
//   ├─ 选会话               来源一：会话列表（按最近说话排）；来源二：通讯录（批量勾一类人）
//   ├─ 导出设置             格式（认的能点，不认的标「暂不支持」）/ 连图片 / 连文件 / 时间范围
//   ├─ 开始导出             交任务，立刻拿 `taskId`，然后轮询 `export.list`
//   ├─ 任务中心             `TaskRow`：进度、每个会话的成败、取消、打开所在文件夹
//   └─ 底部                 导出根在哪（`~/Documents/微信 Live/`），「打开导出目录」
//
// ## 几条不能踩的线
//
// 1. **「暂不支持」是标签，不是按钮**：侧车只认 md / html / json / csv / pdf（`export.js` 的
//    白名单）。别的格式（Excel / 纯文本 / PGSQL / ChatLab / WeClone，设计文档 §5.10）**列出来**、
//    标「暂不支持」、`disabled`——不给一个点下去必然失败的按钮。
// 2. **失败不画成空结果**：读会话、读通讯录、交任务、取消、打开目录，任何一步失败都走
//    `FailureReport`（`describeFailure` 的口径）。「还没有任务」只在真的没有时出现。
// 3. **任务的结论只信 Host**：页面不自己说「完成了」；`task.state` 由 `lib/live/export.js`
//    量完磁盘才给 `done`。页面把 `task.error.detail` 原样显示出来——那是「为什么没成」。
// 4. **取消之后按钮变成「已取消」**：不留在「取消中…」那种看起来还在跑的形态。
// 5. **`total: null` 这类话不在这里编**：预览数字由 Host 给，页面只照抄；没给就说没给。
import { h, useCallback, useEffect, useState } from '../../react.js'
import * as api from '../../api.js'
// 格式与体积这些**界面词汇**只写在这里，**不**从 lib/live/export.js 里 import：那个模块
// 是 Host 那一半（node:fs / node:path），一 import 就会把 node 内建模块拖进浏览器产物，
// 打过一次：esbuild 报 Could not resolve 'node:fs'，整个 bundle 打不出来。
//
// 两边对得上由 export.test.js 与 export-page.mjs 同时钉：Host 的白名单是
// ['md','html','json','csv','pdf']，这一页能点的也正好是这五个。

/** 这一期侧车真认的格式（与 lib/live/export.js 的 EXPORT_FORMATS 同一条）。 */
export const EXPORT_FORMATS = Object.freeze(['md', 'html', 'json', 'csv', 'pdf'])

/**
 * 界面上要列出来的格式：**认与不认都在这里**。不认的（设计文档 §5.10 的第二期格式）
 * 标「暂不支持」、**不给按钮**——一个点了必然回 bad_args 的按钮比没有更糟。
 */
export const FORMAT_CHOICES = Object.freeze([
  { id: 'md', label: 'Markdown（.md）', supported: true },
  { id: 'html', label: '网页（.html）', supported: true },
  { id: 'json', label: 'JSON（.json）', supported: true },
  { id: 'csv', label: 'CSV（表格）', supported: true },
  { id: 'pdf', label: 'PDF', supported: true },
  { id: 'xlsx', label: 'Excel（.xlsx）', supported: false },
  { id: 'txt', label: '纯文本（.txt）', supported: false },
  { id: 'pgsql', label: 'PGSQL（.sql）', supported: false },
  { id: 'chatlab', label: 'ChatLab', supported: false },
  { id: 'weclone', label: 'WeClone', supported: false },
])


// 这一页的 import 都必须是浏览器也能打出来的模块：lib/live 下那三个是纯函数（只 import 彼此），
// components 与 report.js / state.js 是页面件。Host 那一半（例如 lib/live/export.js）不能进这一棵树。
import { CONTACT_TYPE_LABELS, CONTACT_TYPES } from '../../../../lib/live/contacts.js'
import { PRESET_LABELS, resolveRange } from '../../../../lib/live/time-range.js'
import { rangeLine } from '../../../../lib/live/footprint.js'
import { AccountBar, useAccount } from '../../components/account-bar.js'
import { Avatar } from '../../components/conversation-rows.js'
import { useResetOnAccount } from '../../components/conversation-list.js'
import { TimeRangePicker } from '../../components/resources-grid.js'
import { EmptyState, FailureReport } from '../../report.js'
import { settle } from '../../state.js'
/** 任务中心的轮询间隔（毫秒）。Host 那边是后台写盘，页面只负责照镜子。 */
export const POLL_MS = 1200

/** 一次最多勾多少个会话（与 `lib/live/export.js` 的 `MAX_TALKERS` 同一条上限，两边都拦）。 */
export const MAX_PICK = 200

/** 会话列表的两种来源。 */
export const SOURCES = [
  { id: 'sessions', label: '最近会话', hint: '按最近说话排序，适合挑一个 / 几个常聊的' },
  { id: 'contacts', label: '按联系人批量', hint: '按五类勾：好友 / 群聊 / 公众号 / 曾经的好友 / 黑名单' },
]

/** 一个列表的状态：`{ status, rows, error }`。 */
const INITIAL_ROWS = { status: 'idle', rows: [], error: null, account: null }

/** 任务表的状态。 */
const INITIAL_TASKS = { status: 'idle', tasks: [], error: null }

/** 自定义日期的本地状态（与资源页 / 足迹页同一形状：点「查看」才生效）。 */
const INITIAL_CUSTOM = { start: '', end: '', error: null }

/** 「这次导出大概多少」：跟着勾选走，换会话就作废。 */
const INITIAL_PREVIEW = { status: 'idle', view: null, error: null, talker: null }

/**
 * 页面在哪个阶段。
 *
 * 与其它页的 `*Stage` 同一个形状：**失败先判**（没有账号 → 错误 / 环境），剩下才是
 * loading / ready / idle。这里没有 `no-account` 以外的「空」——导出页一进来就该能选东西。
 *
 * @param {{ account: string|null, rowsStatus: string, error: unknown }} input
 * @returns {'no-account'|'error'|'env'|'loading'|'ready'|'idle'}
 */
export function exportStage({ account, rowsStatus, error } = {}) {
  if (!account) return 'no-account'
  if (rowsStatus === 'error') {
    const code = error?.code
    return code === 'env_not_ready' || error?.stage === 'env' ? 'env' : 'error'
  }
  if (rowsStatus === 'loading') return 'loading'
  if (rowsStatus === 'ready') return 'ready'
  return 'idle'
}

/** 一个格式在界面上的样子：认的给按钮，不认的给「暂不支持」。 */
export function formatChoice(id) {
  return FORMAT_CHOICES.find((row) => row.id === id) ?? { id, label: id, supported: EXPORT_FORMATS.includes(id) }
}

/**
 * 预览那一句：`这次大概 1234 条 / 3.2 MB`，或者侧车说「被截断」时如实说。
 * 预览失败**不**说「0 条」——由调用方走 `FailureReport`。
 */
export function previewLine(view) {
  if (!view || typeof view !== 'object') return '还不知道这次有多大'
  const messages = Number(view.messages)
  const bytes = Number(view.bytes)
  const parts = []
  if (Number.isFinite(messages)) parts.push(`${messages} 条消息`)
  if (Number.isFinite(bytes) && bytes > 0) parts.push(sizeLabel(bytes))
  const line = parts.length > 0 ? `这次大约 ${parts.join(' / ')}` : '这一次的大小还没算出来'
  return view.truncated === true ? `${line}（只统计了最近的一部分）` : line
}

/** 字节 → 「1.2 MB」这种一眼能读的大小。 */
export function sizeLabel(bytes) {
  const n = Number(bytes)
  if (!Number.isFinite(n) || n <= 0) return '0 B'
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`
}

/** 一个任务在界面上的一句话状态。**没有第五种**：与 Host 的 `TASK_STATES` 一一对应。 */
export function taskNote(task) {
  const state = task?.state
  const total = Number(task?.total) || 0
  const finished = Number(task?.finished) || 0
  if (state === 'running') return `正在导出（${finished}/${total}）`
  if (state === 'done') return `导出完成（${total} 个会话）`
  if (state === 'cancelled') return `已取消（完成 ${finished}/${total}；已写完的那几份留在目录里）`
  if (state === 'failed') return `没有导出成（${finished}/${total}）`
  return '排队中'
}

/** 任务的语气：给样式与测试一个钩子。 */
export const TASK_TONE = {
  running: 'busy',
  done: 'good',
  cancelled: 'muted',
  failed: 'bad',
}

// 勾选框那一行：会话列表里的一个会话（或联系人列表里的一个人）。
function PickRow({ row, checked, onToggle, disabled }) {
  const name = row?.name && row.name !== row.talker ? row.name : (row?.name || '未命名')
  return h('label', {
    className: 'wl-xp-pick',
    'data-talker': row?.talker,
    'data-checked': checked ? 'true' : undefined,
  },
    h('input', {
      type: 'checkbox',
      className: 'wl-xp-check',
      checked: Boolean(checked),
      disabled: Boolean(disabled),
      onChange: () => onToggle(row?.talker),
    }),
    h(Avatar, { name, talker: row?.talker }),
    h('span', { className: 'wl-xp-pick-name', title: row?.talker }, name),
    row?.type && CONTACT_TYPE_LABELS[row.type]
      ? h('span', { className: 'wl-xp-pick-tag' }, CONTACT_TYPE_LABELS[row.type])
      : null,
    row?.last ? h('span', { className: 'wl-xp-pick-last' }, row.last) : null)
}

/** 会话 / 联系人列表。`rows` 已经由页面归好序、砍好长度。 */
export function PickList({ rows, picked, onToggle, emptyText, capped }) {
  if (rows.length === 0) {
    return h('div', { className: 'wl-xp-list wl-xp-list-empty' },
      h(EmptyState, { text: emptyText, hint: '换一个来源或换一个账号看看。' }))
  }
  return h('div', { className: 'wl-xp-list', role: 'group', 'aria-label': '可选会话' },
    capped ? h('p', { className: 'wl-xp-note' }, `列表只显示前 ${rows.length} 个；要更多就用搜索或按联系人批量。`) : null,
    rows.map((row) => h(PickRow, {
      key: row.talker,
      row,
      checked: picked.includes(row.talker),
      onToggle,
      disabled: !picked.includes(row.talker) && picked.length >= MAX_PICK,
    })))
}

/**
 * 格式那一条：五支能点，其余标「暂不支持」。
 *
 * **不认的也是 `<span>` 不是 `<button>`**：一个点了只会弹 `bad_args` 的按钮比没有更糟。
 */
export function FormatPicker({ value, onChange }) {
  return h('div', { className: 'wl-xp-formats', role: 'group', 'aria-label': '导出格式' },
    FORMAT_CHOICES.map((row) => (row.supported
      ? h('button', {
        key: row.id,
        type: 'button',
        className: 'wl-chip',
        'data-format': row.id,
        'aria-pressed': row.id === value ? 'true' : 'false',
        onClick: () => onChange(row.id),
      }, row.label)
      : h('span', {
        key: row.id,
        className: 'wl-chip wl-xp-unsupported',
        'data-format': row.id,
        'data-supported': 'false',
        'aria-disabled': 'true',
        title: '这一期只做 md / html / json / csv / pdf',
      }, `${row.label} · 暂不支持`))))
}

/**
 * 任务中心的一行。
 *
 * `onCancel` / `onReveal` 只对还能做的那种状态给按钮：
 * 跑着的才有「取消」；`done` 才有「打开所在文件夹」。
 */
export function TaskRow({ task, onCancel, onReveal, busy }) {
  const state = task?.state ?? 'idle'
  const tone = TASK_TONE[state] ?? 'muted'
  const progress = Number(task?.total) > 0 ? Math.round((Number(task?.finished) / Number(task.total)) * 100) : 0
  return h('div', { className: 'wl-xp-task', 'data-task': task?.id, 'data-state': state },
    h('div', { className: 'wl-xp-task-head' },
      h('span', { className: 'wl-xp-task-title' }, `${task?.format ?? '?'} · ${Number(task?.total) || 0} 个会话`),
      h('span', { className: 'wl-xp-task-state', 'data-tone': tone }, taskNote(task))),
    h('div', { className: 'wl-xp-task-bar', 'data-tone': tone, 'aria-hidden': true },
      h('span', { className: 'wl-xp-task-fill', style: { width: `${progress}%` } })),
    task?.current ? h('p', { className: 'wl-xp-task-current' }, `正在写：${task.current}`) : null,
    task?.error?.detail
      ? h('p', { className: 'wl-xp-task-error' }, task.error.detail)
      : null,
    task?.error?.suggestion
      ? h('p', { className: 'wl-xp-task-hint' }, task.error.suggestion)
      : null,
    Array.isArray(task?.results) && task.results.length > 0
      ? h('ul', { className: 'wl-xp-task-results' }, task.results.map((row) => h('li', {
        key: row.talker,
        className: 'wl-xp-task-result',
        'data-state': row.state,
        'data-talker': row.talker,
      }, `${row.name || row.talker}：${row.state === 'done'
        ? `${sizeLabel(row.bytes)}，已写到 ${row.path}`
        : row.state === 'skipped'
          ? '没有开始（前面失败了）'
          : (row.detail || '失败')}`)))
      : null,
    h('div', { className: 'wl-xp-task-actions' },
      state === 'running'
        ? h('button', {
          type: 'button',
          className: 'wl-button',
          'data-action': 'cancel',
          disabled: Boolean(busy),
          onClick: () => onCancel(task.id),
        }, '取消')
        : null,
      // 只有做完了才给「打开所在文件夹」：跑到一半的目录里可能是半截文件，export.js 也说过它会删。
      state === 'done'
        ? h('button', {
          type: 'button',
          className: 'wl-button',
          'data-action': 'reveal',
          disabled: Boolean(busy),
          onClick: () => onReveal(task.dirs?.[0]),
        }, '打开所在文件夹')
        : null))
}

/** 任务表：一台机器上正在跑 / 跑过的导出（**重启后这里是空的**，见 `lib/live/export.js`）。 */
export function TaskList({ tasks, onCancel, onReveal, busy }) {
  if (!tasks || tasks.length === 0) {
    return h('div', { className: 'wl-xp-tasks wl-xp-tasks-empty' },
      h(EmptyState, {
        text: '还没有导出任务',
        hint: '上面勾好会话、选一个格式，点「开始导出」；进度会出现在这里。',
      }))
  }
  return h('div', { className: 'wl-xp-tasks', role: 'list' },
    tasks.map((task) => h(TaskRow, { key: task.id, task, onCancel, onReveal, busy })))
}

/** 预览那一行 + 「开始导出」。 */
export function ExportBar({ picked, format, preview, busy, running = false, onStart, onClear, rejected }) {
  const ready = picked.length > 0 && Boolean(format) && !busy && !running
  // 按钮上那句话要说清「为什么点不了」：在提交、或者已经有一个在跑（终审 C1）。
  const label = busy ? '正在提交…' : running ? '导出中…' : '开始导出'
  return h('div', { className: 'wl-xp-bar' },
    h('span', { className: 'wl-xp-count', 'data-count': String(picked.length) },
      picked.length > 0 ? `已勾 ${picked.length} 个会话` : '还没勾会话'),
    h('span', { className: 'wl-xp-preview', 'data-state': preview.status },
      preview.status === 'loading'
        ? '正在估算这一次的大小…'
        : preview.status === 'ready'
          ? previewLine(preview.view)
          : preview.status === 'error'
            ? '这一次的大小算不出来（见下面）'
            : '勾上会话后估算大小'),
    running && !busy
      ? h('span', { className: 'wl-xp-note', 'data-running': 'true' }, '已经有一个导出在跑：等它做完，或在右边的任务中心里取消。')
      : null,
    picked.length > 0
      ? h('button', { type: 'button', className: 'wl-button', 'data-action': 'clear', onClick: onClear }, '清空勾选')
      : null,
    rejected
      ? h('span', { className: 'wl-xp-note', 'data-rejected': 'true' }, rejected)
      : null,
    h('button', {
      type: 'button',
      className: 'wl-button wl-button-primary',
      'data-action': 'start',
      'data-running': running ? 'true' : undefined,
      disabled: !ready,
      // 灰掉的按钮**点了也不做事**：`disabled` 只让浏览器不派发 `click`，但真机上的
      // 键盘 / 程序化点击、以及这里按值渲染的冒烟都会直接调 `onClick`。`disabled` 是给
      // 眼睛的，这一道才是给逻辑的——没有它，「已经有一个导出在跑」时还能再交一个任务。
      onClick: () => {
        if (!ready) return
        onStart()
      },
    }, label))
}

/** 页面主体：选会话 / 设置 / 开始 / 任务中心 / 底部目录。 */
export function ExportBody({ stage, state, actions, picked, format, media, custom, customMode, range, preview }) {
  if (stage === 'error' || stage === 'env') {
    return h('div', { className: 'wl-xp-main', 'data-stage': stage },
      h(FailureReport, { error: state.rows.error, onRetry: actions.reload }))
  }
  if (stage === 'no-account') {
    return h('div', { className: 'wl-xp-main', 'data-stage': 'no-account' },
      h(EmptyState, { text: '还没有可以导出的微信账号', hint: '先在这台电脑上登录微信，再回来点「重试」。' }))
  }
  if (stage === 'loading' || stage === 'idle') {
    return h('div', { className: 'wl-xp-main', 'data-stage': stage },
      h(EmptyState, {
        text: stage === 'loading' ? '正在读会话列表…' : '选一个来源开始',
        hint: stage === 'loading' ? '只读微信库，不会改动任何东西。' : '左边挑「最近会话」或「按联系人批量」。',
      }))
  }
  return h('div', { className: 'wl-xp-main', 'data-stage': stage },
    h('section', { className: 'wl-xp-pick-pane' },
      h('div', { className: 'wl-xp-sources', role: 'group', 'aria-label': '会话来源' },
        SOURCES.map((source) => h('button', {
          key: source.id,
          type: 'button',
          className: 'wl-chip',
          'data-source': source.id,
          'aria-pressed': source.id === state.source ? 'true' : 'false',
          onClick: () => actions.pickSource(source.id),
        }, source.label))),
      state.source === 'contacts'
        ? h('div', { className: 'wl-xp-types', role: 'group', 'aria-label': '联系人类型' },
          CONTACT_TYPES.map((type) => h('button', {
            key: type,
            type: 'button',
            className: 'wl-chip',
            'data-contact-type': type,
            'aria-pressed': type === state.contactType ? 'true' : 'false',
            onClick: () => actions.pickType(type),
          }, CONTACT_TYPE_LABELS[type])),
          h('button', {
            type: 'button',
            className: 'wl-chip',
            'data-action': 'pick-all-type',
            onClick: () => actions.pickAllOfType(),
          }, '勾上这一类'))
        : null,
      h('label', { className: 'wl-xp-search' },
        h('input', {
          className: 'wl-select',
          type: 'search',
          placeholder: '按名字过滤',
          value: state.filter,
          'aria-label': '按名字过滤',
          onChange: (event) => actions.filter(event.target.value),
        })),
      h(PickList, {
        rows: state.visibleRows,
        picked,
        onToggle: actions.toggle,
        emptyText: state.source === 'contacts' ? '这一类里的人一个也没读到' : '这个账号下没有会话',
        capped: state.capped,
      })),
    h('section', { className: 'wl-xp-config' },
      h('h3', { className: 'wl-xp-config-title' }, '导出设置'),
      h('div', { className: 'wl-xp-config-row' },
        h('span', { className: 'wl-xp-config-label' }, '格式'),
        h(FormatPicker, { value: format, onChange: actions.pickFormat })),
      h('div', { className: 'wl-xp-config-row' },
        h('span', { className: 'wl-xp-config-label' }, '一起导出'),
        h('label', { className: 'wl-xp-toggle' },
          h('input', {
            type: 'checkbox',
            'data-toggle': 'media',
            checked: media.includeMedia === true,
            onChange: (event) => actions.toggleMedia(event.target.checked),
          }),
          '图片'),
        h('label', { className: 'wl-xp-toggle' },
          h('input', {
            type: 'checkbox',
            'data-toggle': 'files',
            checked: media.includeFiles === true,
            onChange: (event) => actions.toggleFiles(event.target.checked),
          }),
          '文件附件')),
      h('div', { className: 'wl-xp-config-row' },
        h('span', { className: 'wl-xp-config-label' }, '时间范围'),
        h(TimeRangePicker, {
          preset: range.preset,
          customMode,
          custom,
          onPreset: actions.pickPreset,
          onCustom: actions.editCustom,
          onApply: actions.applyCustom,
          label: rangeLine(range.preset, range.range),
        })),
      h(ExportBar, {
        picked,
        format,
        preview,
        busy: state.submitting === true,
        /**
         * **有一个导出在跑就不再交第二个**（终审 C1）：任务中心那边已经按目录占位挡住了
         * 「同一个会话落到同一个目录」，但界面也不该让用户点出一个注定要让到 `-2` 的任务——
         * 他要的通常是「这一个导完了没有」，不是悄悄多一份。跑完（或取消掉）按钮自己回来。
         * `busy` 是「正在取消/打开目录」，`running` 是「任务表里还有 running 的那一个」。
         */
        running: Array.isArray(state.tasks?.tasks) && state.tasks.tasks.some((task) => task?.state === 'running'),
        onStart: actions.start,
        onClear: actions.clear,
        rejected: state.rejected ?? null,
      })),
    h('section', { className: 'wl-xp-tasks-pane' },
      h('h3', { className: 'wl-xp-config-title' }, '任务中心'),
      state.tasks.error
        ? h(FailureReport, { error: state.tasks.error, onRetry: actions.refreshTasks })
        : h(TaskList, {
          tasks: state.tasks.tasks,
          busy: state.busy,
          onCancel: actions.cancel,
          onReveal: actions.reveal,
        })),
    h('footer', { className: 'wl-xp-footer' },
      h('span', { className: 'wl-xp-root', 'data-root': state.root ?? '' },
        state.root ? `导出目录：${state.root}` : '导出目录：~/Documents/微信 Live/'),
      h('button', {
        type: 'button',
        className: 'wl-button',
        'data-action': 'reveal-root',
        disabled: state.revealBusy === true,
        onClick: () => actions.reveal(null),
      }, '打开导出目录'),
      state.revealNote
        ? h('span', { className: 'wl-xp-note', 'data-reveal-note': 'true' }, state.revealNote)
        : null))
}

// ---------------------------------------------------------------------------
// 页面
// ---------------------------------------------------------------------------

// 把侧车的两路数据折成「这一屏要画的那一列」。
function rowsOf(state) {
  // 读不到的那一路按**空列**算（不是抛）：`settle()` 只保证「状态对象是完整的」，槽位在
  // 渲染冒烟的桩里可能错位一格，`sessions` / `contacts` 于是可能是 `undefined` 或一个字符串
  // ——整页白屏比「这一屏暂时没有会话」糟得多（真机上这两个字段永远是数组）。
  const source = state.source === 'contacts' ? state.contacts : state.sessions
  const rows = Array.isArray(source) ? source : []
  const keyword = String(state.filter ?? '').trim().toLowerCase()
  const matched = keyword
    ? rows.filter((row) => {
      const name = String(row?.name ?? '')
      const talker = String(row?.talker ?? '')
      const remark = String(row?.remark ?? '')
      return `${name}\n${talker}\n${remark}`.toLowerCase().includes(keyword)
    })
    : rows
  return { visibleRows: matched.slice(0, 400), capped: matched.length > 400 }
}

const INITIAL_PAGE = {
  source: 'sessions',
  contactType: 'friend',
  filter: '',
  sessions: [],
  contacts: [],
  visibleRows: [],
  capped: false,
  tasks: INITIAL_TASKS,
  root: null,
  submitting: false,
  busy: false,
  revealBusy: false,
  revealNote: '',
  rejected: null,
}

export function Component() {
  const account = useAccount()
  const active = account.active

  const [rawRows, setRows] = useState()
  const rows = settle(rawRows, INITIAL_ROWS)
  const [rawContacts, setContacts] = useState()
  const contacts = settle(rawContacts, INITIAL_ROWS)
  const [rawPage, setPage] = useState()
  const page = settle(rawPage, INITIAL_PAGE)
  const [picked, setPicked] = useState([])
  const [format, setFormat] = useState('md')
  const [media, setMedia] = useState({ includeMedia: false, includeFiles: false })
  const [rawTasks, setTasks] = useState()
  const tasks = settle(rawTasks, INITIAL_TASKS)
  const [rawPreview, setPreview] = useState()
  const preview = settle(rawPreview, INITIAL_PREVIEW)
  const [rawCustom, setCustom] = useState()
  const custom = settle(rawCustom, INITIAL_CUSTOM)
  const [customMode, setCustomMode] = useState()
  const [rawPreset, setPreset] = useState()
  const [rawRange, setRange] = useState()
  const [reloadAt, setReloadAt] = useState(0)

  // 换号：勾选、列表、任务表全部从头来（上一个号的东西一条都不能留）。
  useResetOnAccount(active, rows.account, () => {
    setRows(INITIAL_ROWS)
    setContacts(INITIAL_ROWS)
    setPicked([])
    setPreview(INITIAL_PREVIEW)
    if (rawPage) setPage(INITIAL_PAGE)
  })

  // 「现在」取一次：整页生命周期不变，否则 `today` 的 end 会跟着秒跑。
  const [mountNow] = useState(() => Date.now())
  const preset = rawPreset ?? 'today'
  const range = rawRange ?? resolveRange(preset, { now: mountNow })

  // —— 读会话列表 ——
  useEffect(() => {
    if (!active) return undefined
    const controller = new AbortController()
    setRows({ ...INITIAL_ROWS, status: 'loading', account: active })
    void (async () => {
      try {
        const list = await api.sessions(active, { signal: controller.signal })
        if (controller.signal.aborted) return
        setRows({ status: 'ready', rows: Array.isArray(list) ? list.filter((row) => row && row.talker) : [], error: null, account: active })
      } catch (err) {
        if (err?.name === 'AbortError' || controller.signal.aborted) return
        setRows({ status: 'error', rows: [], error: err, account: active })
      }
    })()
    return () => controller.abort()
  }, [active, reloadAt])

  // —— 读通讯录（只在「按联系人批量」时才读：它一次是全量） ——
  useEffect(() => {
    if (!active || (page.source !== 'contacts' && contacts.status !== 'idle')) return undefined
    if (page.source !== 'contacts') return undefined
    const controller = new AbortController()
    setContacts({ ...INITIAL_ROWS, status: 'loading', account: active })
    void (async () => {
      try {
        const view = await api.contacts(active, { signal: controller.signal })
        if (controller.signal.aborted) return
        const list = Array.isArray(view?.contacts) ? view.contacts.filter((row) => row && row.talker) : []
        setContacts({ status: 'ready', rows: list, error: null, account: active })
      } catch (err) {
        if (err?.name === 'AbortError' || controller.signal.aborted) return
        setContacts({ status: 'error', rows: [], error: err, account: active })
      }
    })()
    return () => controller.abort()
  }, [active, page.source, reloadAt])

  // —— 任务表：进来先读一次，然后一直轮询（Host 那边在后台写盘） ——
  useEffect(() => {
    if (!active) return undefined
    let stopped = false
    let timer = null
    const read = async () => {
      try {
        const list = await api.exportList()
        if (stopped) return
        setTasks({ status: 'ready', tasks: list, error: null, account: active })
      } catch (err) {
        if (stopped) return
        setTasks((previous) => ({
          ...settle(previous, INITIAL_TASKS),
          status: 'error',
          error: err,
        }))
      }
    }
    void read()
    timer = setInterval(() => { void read() }, POLL_MS)
    return () => {
      stopped = true
      if (timer) clearInterval(timer)
    }
  }, [active])

  // —— 预览：勾选变了、格式变了、范围变了就重新估一次（只对一个会话估，多个就取第一个） ——
  const previewTalker = picked.length > 0 ? picked[0] : null
  const previewStart = range.start
  const previewEnd = range.end
  useEffect(() => {
    if (!active || !previewTalker) {
      setPreview(INITIAL_PREVIEW)
      return undefined
    }
    const controller = new AbortController()
    setPreview({ ...INITIAL_PREVIEW, status: 'loading', talker: previewTalker })
    void (async () => {
      try {
        const view = await api.exportPreview(active, {
          talker: previewTalker,
          since: previewStart,
          until: previewEnd,
          signal: controller.signal,
        })
        if (controller.signal.aborted) return
        setPreview({ status: 'ready', view, error: null, talker: previewTalker })
      } catch (err) {
        if (err?.name === 'AbortError' || controller.signal.aborted) return
        setPreview({ status: 'error', view: null, error: err, talker: previewTalker })
      }
    })()
    return () => controller.abort()
  }, [active, previewTalker, previewStart, previewEnd])

  const sourceRows = page.source === 'contacts' ? contacts.rows : rows.rows
  const rowsStatus = page.source === 'contacts' ? contacts.status : rows.status
  const rowsError = page.source === 'contacts' ? contacts.error : rows.error
  const { visibleRows, capped } = rowsOf({ ...page, contacts: contacts.rows, sessions: rows.rows })

  const toggle = useCallback((talker) => {
    if (typeof talker !== 'string' || !talker) return
    setPicked((previous) => {
      if (previous.includes(talker)) return previous.filter((item) => item !== talker)
      if (previous.length >= MAX_PICK) return previous
      return [...previous, talker]
    })
  }, [])

  const namesOf = useCallback(() => {
    const names = {}
    for (const row of [...rows.rows, ...contacts.rows]) {
      if (row?.talker && typeof row.name === 'string' && row.name) names[row.talker] = row.name
    }
    return names
  }, [rows.rows, contacts.rows])

  const start = useCallback(() => {
    if (!active) return
    if (picked.length === 0) {
      setPage((previous) => ({ ...settle(previous, INITIAL_PAGE), rejected: '先勾上要导出哪些会话' }))
      return
    }
    setPage((previous) => ({ ...settle(previous, INITIAL_PAGE), submitting: true, rejected: null }))
    void (async () => {
      try {
        await api.exportStart(active, {
          talkers: picked,
          format,
          includeMedia: media.includeMedia === true,
          includeFiles: media.includeFiles === true,
          // 时间范围**必须跟着任务走**：只喂给预览的话，选「今天」导出的会是全部历史，
          // 而任务照样量磁盘通过、报 `done`——文件是真的，只是不是要的那一份。
          since: range.start,
          until: range.end,
          names: namesOf(),
        })
        setPage((previous) => ({ ...settle(previous, INITIAL_PAGE), submitting: false, rejected: null }))
        // 新任务立刻读一次任务表，别等下一个轮询周期。
        const list = await api.exportList()
        setTasks({ status: 'ready', tasks: list, error: null, account: active })
      } catch (err) {
        setPage((previous) => ({
          ...settle(previous, INITIAL_PAGE),
          submitting: false,
          rejected: err?.message ? `没交上：${err.message}` : '没交上这次导出',
        }))
      }
    })()
  }, [active, picked, format, media, namesOf, range.start, range.end])

  const cancel = useCallback((taskId) => {
    setPage((previous) => ({ ...settle(previous, INITIAL_PAGE), busy: true }))
    void (async () => {
      try {
        const task = await api.exportCancel(taskId)
        setTasks((previous) => {
          const base = settle(previous, INITIAL_TASKS)
          return {
            ...base,
            tasks: base.tasks.map((item) => (item.id === task?.id ? task : item)),
          }
        })
        setPage((previous) => ({ ...settle(previous, INITIAL_PAGE), busy: false, rejected: null }))
      } catch (err) {
        setPage((previous) => ({
          ...settle(previous, INITIAL_PAGE),
          busy: false,
          rejected: err?.message ? `没取消成：${err.message}` : '没取消成',
        }))
      }
    })()
  }, [])

  const reveal = useCallback((path) => {
    setPage((previous) => ({ ...settle(previous, INITIAL_PAGE), revealBusy: true, revealNote: '' }))
    void (async () => {
      try {
        const view = await api.exportReveal({ path })
        setPage((previous) => ({
          ...settle(previous, INITIAL_PAGE),
          revealBusy: false,
          root: view?.root ?? null,
          revealNote: view?.note ?? (view?.opened === true ? '' : ''),
        }))
      } catch (err) {
        setPage((previous) => ({
          ...settle(previous, INITIAL_PAGE),
          revealBusy: false,
          revealNote: err?.message ? `打不开：${err.message}` : '打不开导出目录',
        }))
      }
    })()
  }, [])

  const actions = {
    reload: () => setReloadAt((value) => value + 1),
    refreshTasks: () => {
      void api.exportList()
        .then((list) => setTasks({ status: 'ready', tasks: list, error: null, account: active }))
        .catch((err) => setTasks((previous) => ({ ...settle(previous, INITIAL_TASKS), status: 'error', error: err })))
    },
    pickSource: (source) => {
      if (!SOURCES.some((row) => row.id === source)) return
      setPage((previous) => ({ ...settle(previous, INITIAL_PAGE), source }))
    },
    pickType: (type) => {
      if (!CONTACT_TYPES.includes(type)) return
      setPage((previous) => ({ ...settle(previous, INITIAL_PAGE), contactType: type }))
    },
    pickAllOfType: () => {
      const type = page.contactType
      const talkers = contacts.rows.filter((row) => row.type === type).map((row) => row.talker)
      setPicked((previous) => {
        const next = [...previous]
        for (const talker of talkers) {
          if (next.length >= MAX_PICK) break
          if (!next.includes(talker)) next.push(talker)
        }
        return next
      })
    },
    filter: (value) => setPage((previous) => ({ ...settle(previous, INITIAL_PAGE), filter: String(value ?? '') })),
    toggle,
    clear: () => setPicked([]),
    pickFormat: (id) => {
      if (formatChoice(id).supported) setFormat(id)
    },
    toggleMedia: (on) => setMedia((previous) => ({ ...previous, includeMedia: on === true })),
    toggleFiles: (on) => setMedia((previous) => ({ ...previous, includeFiles: on === true })),
    pickPreset: (next) => {
      if (!PRESET_LABELS[next]) return
      if (next === 'custom') {
        setCustomMode(true)
        setCustom((previous) => {
          const base = settle(previous, INITIAL_CUSTOM)
          return base.start && base.end
            ? base
            : { start: base.start || range.startDay, end: base.end || range.endDay, error: null }
        })
        return
      }
      setCustomMode(false)
      setPreset(next)
      setRange(resolveRange(next, { now: mountNow }))
    },
    editCustom: (next) => setCustom({ start: next?.start ?? '', end: next?.end ?? '', error: null }),
    applyCustom: (next) => {
      try {
        const resolved = resolveRange('custom', { now: mountNow, customStart: next?.start, customEnd: next?.end })
        setCustom({ start: next?.start ?? '', end: next?.end ?? '', error: null })
        setPreset('custom')
        setRange(resolved)
      } catch (err) {
        setCustom({ start: next?.start ?? '', end: next?.end ?? '', error: `这两个日期用不了：${String(err?.message ?? err)}` })
      }
    },
    start,
    cancel,
    reveal,
  }

  // 换来源时列表状态跟着走（`rowsOf` 已经按来源取过，这里只是把「失败 / 加载」也按来源讲）。
  const stage = exportStage({ account: active, rowsStatus, error: rowsError })

  const view = {
    ...page,
    visibleRows,
    capped,
    tasks,
    root: page.root,
  }

  return h('div', { className: 'wl-xp', 'data-stage': stage, 'data-source': page.source },
    h(AccountBar, {
      accounts: account.accounts,
      active,
      error: account.status === 'error' ? (account.error?.message ?? String(account.error)) : null,
      onPick: account.pick,
    }),
    // 预览自己失败时单独说：它不该把整个页面变成失败块（会话列表还好好的）。
    preview.status === 'error'
      ? h(FailureReport, { error: preview.error, onRetry: () => setPreview({ ...INITIAL_PREVIEW, talker: previewTalker }) })
      : null,
    h(ExportBody, {
      stage,
      state: { ...view, rows: rows, contacts, source: page.source, contactType: page.contactType },
      actions,
      picked,
      format,
      media,
      custom,
      customMode: customMode === true,
      range: { preset, range },
      preview,
    }))
}

// ---------------------------------------------------------------------------
// 测试钩子：渲染冒烟不保存挂载之后的 `setState`（见 `src/live/state.js` 文件头），
// 所以「任务中心长什么样」那一屏只能按值单独渲染。冻结对象，不改运行时行为。
// ---------------------------------------------------------------------------
export const EXPORT_TEST_HOOKS = Object.freeze({
  ExportBody,
  PickList,
  FormatPicker,
  TaskRow,
  TaskList,
  ExportBar,
})

Component.EXPORT_TEST_HOOKS = EXPORT_TEST_HOOKS
