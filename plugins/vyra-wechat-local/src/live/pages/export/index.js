// 导出页（`export`）：**选会话 → 选格式 → 交任务 → 在任务中心看着它真的写完**。
//
// ## 结构（对齐 WeFlow `pages/Export/`：SessionTable + ExportDialog + TaskCenter + Automation）
//
//   ExportPage
//   ├─ AccountBar           看的是哪个微信（共用件）
//   ├─ 顶部                 导出目录 + 「打开导出目录」
//   ├─ 选会话               表格：勾选 / 搜索 / 按类型分页签 / 三列（会话、消息数、时间范围）/「导出」
//   │                       来源二：通讯录（批量勾一类人）
//   ├─ 导出设置             格式（认的能点，不认的标「暂不支持」）/ 连图片 / 连文件 / 时间范围
//   ├─ 开始导出             交任务，立刻拿 `taskId`，然后轮询 `export.list`
//   ├─ 定时导出（自动化）   会话 + 格式 + 间隔 → 存在本机；到点自动交一次导出任务
//   ├─ 任务中心             `TaskRow`：进度、每个会话的成败、取消、打开所在文件夹
//   └─ 底部                 导出根在哪（`~/Documents/微信 Live/`）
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
// 6. **定时导出只存在本机、只在本页开着时触发**：没有后台守护进程，也没有新的 RPC——
//    它的全部状态就是 `localStorage` 里那张表（`scheduleKey`），关了页面就不跑，页面上写清楚。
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
import { useAccount } from '../../components/account-bar.js'
import { TYPE_COLUMNS, typeColumnsOf, totalOf } from './type-columns.js'
import { ExportPathBar } from './path-bar.js'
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

/**
 * 表格上方的分页签（对齐 WeFlow `SessionTable` 的「私聊 / 群聊 / 公众号 / 曾经的好友」）。
 * `all` 是这一页的「全部」——WeFlow 没有它，但这里两种来源混在一起，没有全部就回不去。
 */
export const TABLE_TABS = Object.freeze([
  { id: 'all', label: '全部' },
  { id: 'private', label: '私聊' },
  { id: 'group', label: '群聊' },
  { id: 'official', label: '公众号' },
  { id: 'former_friend', label: '曾经的好友' },
])

/** 定时导出：本地存储里的那张表。 */
export const SCHEDULE_KEY = 'wechat-live:export-schedules:v1'

/** 定时导出最短间隔（小时）。比这更密没有意义（一次导出本身就要跑一阵）。 */
export const MIN_INTERVAL_HOURS = 1

/** 一个列表的状态：`{ status, rows, error }`。 */
const INITIAL_ROWS = { status: 'idle', rows: [], error: null, account: null }

/** 任务表的状态。 */
const INITIAL_TASKS = { status: 'idle', tasks: [], error: null }

/** 自定义日期的本地状态（与资源页 / 足迹页同一形状：点「查看」才生效）。 */
const INITIAL_CUSTOM = { start: '', end: '', error: null }

/** 「这次导出大概多少」：跟着勾选走，换会话就作废。 */
const INITIAL_PREVIEW = { status: 'idle', view: null, error: null, talker: null }

/** 定时导出那一块的状态。 */
const INITIAL_SCHEDULE = { loaded: false, rows: [], error: null, busy: false, note: '', intervalHours: 24, name: '' }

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

/**
 * 会话属于哪个页签。
 *
 * 群聊就是 `@chatroom`（与 `conversation-rows.js` 的 `isGroupTalker` 同一条）；
 * 通讯录给了 `type` 就认它（那是侧车判的），没给就按 `@chatroom` 分成「群聊 / 私聊」。
 * **不认识的类型不硬塞**：它只在「全部」里出现——塞进「私聊」会让那一栏的数字说谎。
 */
export function tabOfRow(row) {
  const talker = String(row?.talker ?? '')
  if (talker.endsWith('@chatroom')) return 'group'
  const type = String(row?.type ?? '')
  if (type === 'official' || type === 'former_friend' || type === 'group') return type
  if (type === 'friend' || type === 'blocked') return 'private'
  return talker ? 'private' : 'all'
}

/** 一条会话在这一页要画的那几个字段（WeFlow 表格的三列：会话 / 消息数 / 时间范围）。 */
/**
 * 一条会话在这一页要画的那几个字段（WeFlow 表格的列：会话 / 总消息数 / 时间范围 + 5 个媒体列）。
 *
 * ## 「消息数」从哪来（2026-12-02 改）
 *
 * 以前只有**导出任务正在跑这个会话**时才有真数，其余是 `null` → 表格里一片「未知」。
 * 现在 `talkerTypes`（`export.typeCounts` → `live_stats` 的 `allTalkers`）给了
 * 每个会话在所选时间范围内的**真实条数**与分类型计数，所以：
 *
 *   `types` 有这一家  → 用它的 `count`，`messages` 不再是"未知"
 *   `types` 没这一家  → 退回老逻辑（任务里的数，或 `null`）
 *
 * `types` 为 `undefined`（还没加载完）时同样走老逻辑——**不把"没加载"画成"未知"**，
 * 页面据此显示"正在统计"。
 */
export function tableRowOf(row, task, types) {
  const name = row?.name && row.name !== row.talker ? row.name : (row?.name || '未命名')
  const total = Number(task?.total)
  const finished = Number(task?.finished)
  const entry = types ? types[String(row?.talker ?? '')] : undefined
  const counted = totalOf(entry)
  return {
    talker: String(row?.talker ?? ''),
    name,
    last: typeof row?.last === 'string' ? row.last : '',
    type: CONTACT_TYPE_LABELS[row?.type] ?? '',
    tab: tabOfRow(row),
    // 「总消息数」：先用 `talkerTypes` 的真实计数，没有再看导出任务，
    // 都没有才是 `null`（表格画「未知」，那是诚实的）。
    messages: counted ?? (task && row.talker === task.current && Number.isSafeInteger(total) ? total : null),
    range: task && Number.isSafeInteger(finished) && Number.isSafeInteger(total) && total > 0
      ? `${finished}/${total}`
      : null,
    // 5 个媒体列：没有账时每一项都是 `null`（未知），有账时是真数。
    types: typeColumnsOf(entry),
    // 这一家到底有没有统计到（区分"0 条"与"没统计"）。
    counted: counted !== null,
  }
}

// 勾选框那一行：会话列表里的一个会话（或联系人列表里的一个人）。
//
// ⚠️ 结构照抄共用件 `conversation-rows.js` 的 `ListRow`：外层 `div[data-talker]` 是**那一行**，
// 里面那颗按钮才是「点一下勾上」的主区。**勾选框放在外层 div 里、不放进按钮**：
// 按钮里套 `input` 是无效 HTML，点勾选框会连带触发按钮。
// `data-talker` 挂在外层 div 的 `props` 上——不挂在内层 `props` 里，因为 `h()` 会把
// `children` 塞进 `props.children`，而冒烟按「勾选框所在那一行」读 `data-talker`。
function PickRow({ row, checked, onToggle, disabled }) {
  const name = row?.name && row.name !== row.talker ? row.name : (row?.name || '未命名')
  return h('div', {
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
    h('button', {
      type: 'button',
      className: 'wl-xp-pick-main',
      onClick: () => onToggle(row?.talker),
      'aria-pressed': checked ? 'true' : 'false',
      title: row?.talker,
    },
      h(Avatar, { name, talker: row?.talker }),
      h('span', { className: 'wl-xp-pick-name' }, name),
      row?.type && CONTACT_TYPE_LABELS[row.type]
        ? h('span', { className: 'wl-xp-pick-tag' }, CONTACT_TYPE_LABELS[row.type])
        : null,
      row?.last ? h('span', { className: 'wl-xp-pick-last' }, row.last) : null))
}

/** 会话 / 联系人列表。`rows` 已经由页面归好序、砍好长度。 */
export function PickList({ rows, picked, onToggle, emptyText, capped }) {
  if (rows.length === 0) {
    return h('div', { className: 'wl-xp-list wl-xp-list-empty' },
      h(EmptyState, { text: emptyText, hint: '换一个来源或换一个账号看看。' }))
  }
  // `wl-xp-pick` 是**每一行的外壳**（带 `data-talker` / `data-checked`），勾选框、头像、
  // 名字都在它里面：冒烟按「勾选框所在的那一行」认这一行，所以 `data-talker` 不能挂在内层。
  return h('div', { className: 'wl-xp-list', role: 'group', 'aria-label': '可选会话', 'data-rows': String(rows.length) },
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
 * 会话表格（对齐 WeFlow `SessionTable`）：
 *   - 分页签（全部 / 私聊 / 群聊 / 公众号 / 曾经的好友）；
 *   - 搜索框（按名字 / talker / 备注过滤）；
 *   - 表头三个可排序列：会话 / 消息数 / 时间范围（再点一次换方向）；
 *   - 每一行：勾选框、头像 + 名字 + id、消息数（未知就说未知）、时间范围、单个「导出」。
 *
 * 排序只动**显示顺序**，不动勾选（勾选按 talker 记，换页签也不会丢——页面那边过滤掉
 * 看不见的那几家由 `ExportBody` 决定，`picked` 本身不在这里改）。
 */
// 一行里那 5 个媒体单元格（表情包 / 语音 / 图片 / 视频 / 文件）。
//
// 抽成函数而不是在 `h('li', …)` 的参数里内联 `...TYPE_COLUMNS.map(...)`：
// 内联时那个展开运算符夹在几个 `h(...)` 调用之间，括号一多就很难数清，
// 我第一版就直接写成了语法错误（`missing ) after argument list`）。
//
// `null` / `undefined` → 画一条短横线（**没统计到**）；`0` → 画 `0`（**确实没有**）。
//
// ⚠️ 用**行注释**而不是块注释：本仓库有一条门禁（`export-page.mjs`）规定
// 「块注释不能紧贴非导出函数」——踩过两次坑，那里写死了这条规则。
function typeCells(row) {
  return TYPE_COLUMNS.map((column) => {
    const value = row.types ? row.types[column.id] : null
    const known = value !== null && value !== undefined
    return h('span', {
      key: column.id,
      className: 'wl-xp-cell wl-xp-cell-type',
      'data-type-col': column.id,
      'data-known': known ? 'true' : 'false',
      title: `${column.label}：${known ? `${value} 条` : '未统计'}`,
    }, known ? String(value) : '—')
  })
}

export function SessionTable({
  rows, picked, tab, sort, query, onToggle, onPick, onTab, onSort, onQuery, onExportOne, task, types,
}) {
  const visible = (Array.isArray(rows) ? rows : []).map((row) => tableRowOf(row, task, types))
  const counts = new Map(TABLE_TABS.map((item) => [item.id, visible.filter((row) => item.id === 'all' || row.tab === item.id).length]))
  // 默认**不排**：就按侧车给的顺序（「最近说话」在前）。点表头才排——排过之后再点表头换方向。
  // 一进来就按名字倒序是错的：用户说「最近会话」时，他要的是最近说话的那个在最上面。
  const key = sort?.key === 'messages' ? 'messages' : (sort?.key === 'range' ? 'range' : null)
  const dir = sort?.dir === 'asc' ? 'asc' : 'desc'
  const sorted = key === null ? visible.slice() : visible.slice().sort((left, right) => {
    if (key === 'talker') {
      // 名字按码位排（与 Host 的排序同一条），方向相反也只是反过来。
      const order = left.name < right.name ? -1 : left.name > right.name ? 1 : 0
      return dir === 'asc' ? order : -order
    }
    // 另外两列**没有真数时排最后**（`null` 不当 0，也不当第一）。
    const a = key === 'messages' ? left.messages : (left.range ? Number(left.range.split('/')[1]) : null)
    const b = key === 'messages' ? right.messages : (right.range ? Number(right.range.split('/')[1]) : null)
    if (a === null && b === null) return 0
    if (a === null) return 1
    if (b === null) return -1
    return dir === 'asc' ? a - b : b - a
  })
  return h('div', { className: 'wl-xp-table', 'data-tab': tab },
    h('div', { className: 'wl-xp-table-head' },
      h('div', { className: 'wl-xp-tabs', role: 'group', 'aria-label': '会话类型' },
        TABLE_TABS.map((item) => h('button', {
          key: item.id,
          type: 'button',
          className: 'wl-chip',
          'data-tab': item.id,
          'aria-pressed': item.id === tab ? 'true' : 'false',
          onClick: () => onTab?.(item.id),
        }, `${item.label}${counts.get(item.id) || 0}`))),
      h('label', { className: 'wl-xp-search' },
        h('input', {
          className: 'wl-select',
          type: 'search',
          placeholder: '按名字过滤',
          value: query ?? '',
          'aria-label': '按名字过滤',
          onChange: (event) => onQuery?.(event.target.value),
        })),
      h('button', {
        type: 'button',
        className: 'wl-chip',
        'data-action': 'pick-all-visible',
        onClick: () => onPick?.(sorted.map((row) => row.talker)),
      }, '勾上这一屏')),
    // 列名行（「会话 / 联系人 · 会话 · 消息数 · 时间范围 · 表情包 · 语音 · 图片 · 视频 · 文件」）
    // 按用户要求（2026-12-02）整行去掉：
    //
    //   「勾上这一屏，下面的这些文字需要删除：会话 / 联系人 会话 消息数 时间范围
    //     表情包 语音 图片 视频 文件」
    //
    // 去掉的理由也说得通：每行左边就是头像 + 名字 + id，右边的数字列位置固定，
    // 表头那九个词重复了行里已经能看出来的东西，还占掉一整行高度。
    // 列的语义改为**悬停说明**（每一格自己的 `title` 里已经有「图片：12 条」这种话）。
    sorted.length === 0
      ? h('div', { className: 'wl-xp-list wl-xp-list-empty' },
        h(EmptyState, {
          text: query ? '没有匹配的会话' : '这一分类下没有会话',
          hint: '换一个页签，或者清掉搜索框里的字。',
        }))
      : h('ul', { className: 'wl-xp-table-rows', role: 'list' },
        sorted.map((row) => h('li', {
          key: row.talker,
          className: 'wl-xp-table-row wl-xp-pick',
          'data-talker': row.talker,
          'data-checked': picked.includes(row.talker) ? 'true' : undefined,
        },
          h('div', { className: 'wl-xp-pick-row' },
            h('input', {
              type: 'checkbox',
              className: 'wl-xp-check',
              checked: picked.includes(row.talker),
              disabled: !picked.includes(row.talker) && picked.length >= MAX_PICK,
              onChange: () => onToggle?.(row.talker),
            }),
            h('button', {
              type: 'button',
              className: 'wl-xp-pick-main',
              onClick: () => onToggle?.(row.talker),
              'aria-pressed': picked.includes(row.talker) ? 'true' : 'false',
              title: row.talker,
            },
              h(Avatar, { name: row.name, talker: row.talker }),
              h('span', { className: 'wl-xp-pick-name' }, row.name),
              row.type ? h('span', { className: 'wl-xp-pick-tag' }, row.type) : null,
              row.last ? h('span', { className: 'wl-xp-pick-last' }, row.last) : null)),
          h('span', { className: 'wl-xp-cell wl-xp-cell-messages', 'data-known': row.messages === null ? 'false' : 'true' },
            row.messages === null ? '未知' : String(row.messages)),
          h('span', { className: 'wl-xp-cell wl-xp-cell-range' }, row.range ?? '整段'),
          ...typeCells(row),
          h('button', {
            type: 'button',
            className: 'wl-xp-one',
            'data-action': 'export-one',
            'data-talker': row.talker,
            onClick: () => onExportOne?.(row.talker),
          }, '导出')))))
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

/**
 * 导出确认框（对齐 WeFlow 的 `ExportDialog`）：点「开始导出」先看一眼要导什么，
 * 再点「确认导出」才真的交任务。
 *
 * 为什么值得多这一步：一次导出会落几十个目录，选错了（例如把「今天」当成了全部历史）
 * 事后只能靠人删。框里把**这次真正会发出去的那几个参数**全列出来（会话、格式、
 * 图片 / 文件、时间范围），交任务的还是页面那一份状态——框里只读，改在左边改。
 */
export function ConfirmDialog({ open, picked, names, format, media, rangeLabel, preview, running, busy, onConfirm, onClose }) {
  if (!open) return null
  const list = (Array.isArray(picked) ? picked : []).map((talker) => names?.[talker] || talker)
  return h('div', { className: 'wl-xp-dialog-mask', role: 'presentation' },
    h('div', {
      className: 'wl-xp-dialog',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-label': '确认导出',
      'data-dialog': 'export-confirm',
    },
      h('div', { className: 'wl-xp-dialog-head' },
        h('strong', { className: 'wl-xp-dialog-title' }, '确认导出'),
        h('button', {
          type: 'button',
          className: 'wl-chip',
          'data-action': 'dialog-close',
          onClick: () => onClose?.(),
        }, '关闭')),
      h('ul', { className: 'wl-xp-dialog-list' },
        h('li', { 'data-field': 'sessions' }, `会话：${list.length} 个`, list.length > 0 ? h('span', { className: 'wl-xp-dialog-sub' }, list.slice(0, 6).join('、') + (list.length > 6 ? ` 等 ${list.length} 个` : '')) : null),
        h('li', { 'data-field': 'format' }, `格式：${formatChoice(format).label}`),
        h('li', { 'data-field': 'media' }, `一起导出：${[media?.includeMedia ? '图片' : null, media?.includeFiles ? '文件附件' : null].filter(Boolean).join('、') || '只导文字'}`),
        h('li', { 'data-field': 'range' }, `时间范围：${rangeLabel ?? '未知'}`),
        h('li', { 'data-field': 'size' }, `预计大小：${preview?.status === 'ready' ? previewLine(preview.view) : '还不知道'}`)),
      h('p', { className: 'wl-xp-dialog-note' },
        '导出只读微信库，不改动任何东西；文件落在「文档 / 微信 Live」下面，每个会话一个目录。'),
      h('div', { className: 'wl-xp-dialog-actions' },
        h('button', {
          type: 'button',
          className: 'wl-button',
          'data-action': 'dialog-cancel',
          onClick: () => onClose?.(),
        }, '取消'),
        h('button', {
          type: 'button',
          className: 'wl-button wl-button-primary',
          'data-action': 'dialog-confirm',
          disabled: Boolean(busy) || picked.length === 0 || Boolean(running),
          onClick: () => onConfirm?.(),
        }, busy ? '正在提交…' : '确认导出'))))
}

/**
 * 定时导出（对齐 WeFlow 的 Automation）：一条 = 会话 + 格式 + 间隔小时。
 *
 * **存在本机、只在这一页开着时触发**：没有后台守护进程，也没有新的 RPC（`planAutomation()`
 * 与 `dueSchedules()` 都是纯函数，页面的 effect 拿 `setInterval` 去看）。所以表上写明
 * 「关了页面不跑」——不说，用户就会以为昨天挂着的那条一直在跑。
 */
export function SchedulePanel({ schedule, picked, pickedNames, rangeLabel, onAdd, onToggle, onRemove, onRunNow, onInterval, onName }) {
  const rows = Array.isArray(schedule?.rows) ? schedule.rows : []
  const busy = schedule?.busy === true
  const item = (row) => {
    const meta = `${row.format} · ${Array.isArray(row.picked) ? row.picked.length : 0} 个会话 · 每 ${row.intervalHours} 小时 · `
      + `${row.rangeLabel || '全部历史'} · 上次：${row.lastRunAt ? new Date(row.lastRunAt).toLocaleString() : '还没跑过'}`
    return h('li', {
      key: row.id,
      className: 'wl-xp-schedule-row',
      'data-schedule': row.id,
      'data-enabled': row.enabled === true ? 'true' : 'false',
    },
      h('div', { className: 'wl-xp-schedule-info' },
        h('strong', { className: 'wl-xp-schedule-name' }, row.name || row.id),
        h('span', { className: 'wl-xp-schedule-meta' }, meta)),
      h('div', { className: 'wl-xp-schedule-actions' },
        h('button', {
          type: 'button',
          className: 'wl-chip',
          'data-action': row.enabled === true ? 'schedule-disable' : 'schedule-enable',
          onClick: () => onToggle?.(row.id),
        }, row.enabled === true ? '暂停' : '启用'),
        h('button', {
          type: 'button',
          className: 'wl-chip',
          'data-action': 'schedule-run',
          disabled: busy,
          onClick: () => onRunNow?.(row.id),
        }, '立即跑一次'),
        h('button', {
          type: 'button',
          className: 'wl-chip',
          'data-action': 'schedule-remove',
          onClick: () => onRemove?.(row.id),
        }, '删除')))
  }
  const nameInput = h('input', {
    className: 'wl-select',
    type: 'text',
    'data-field': 'schedule-name',
    placeholder: picked.length > 0 ? `${pickedNames?.slice(0, 2).join('、') ?? ''} 定时导出` : '先勾会话',
    value: schedule?.name ?? '',
    onChange: (event) => onName?.(event.target.value),
  })
  const intervalInput = h('input', {
    className: 'wl-select wl-xp-schedule-interval',
    type: 'number',
    min: MIN_INTERVAL_HOURS,
    step: 1,
    'data-field': 'schedule-interval',
    value: schedule?.intervalHours ?? 24,
    onChange: (event) => onInterval?.(Number(event.target.value)),
  })
  return h('section', { className: 'wl-xp-schedule', 'data-panel': 'schedule' },
    h('h3', { className: 'wl-xp-config-title' }, '定时导出'),
    h('p', { className: 'wl-xp-note' },
      '把现在勾好的会话与格式存成一条定时任务；页面开着的时候，到点它自己交一次导出任务。'
      + '（插件没有后台守护进程：关掉面板就不跑，回来时这一条按「上次跑到哪儿」接着算。）'),
    h('div', { className: 'wl-xp-schedule-new' },
      h('label', { className: 'wl-xp-toggle' }, '名字', nameInput),
      h('label', { className: 'wl-xp-toggle' }, '每', intervalInput, '小时'),
      h('button', {
        type: 'button',
        className: 'wl-button',
        'data-action': 'schedule-add',
        disabled: picked.length === 0 || busy,
        onClick: () => onAdd?.(),
      }, '把这次存成定时任务')),
    schedule?.note
      ? h('p', { className: 'wl-xp-note', 'data-schedule-note': 'true' }, schedule.note)
      : null,
    rows.length === 0
      ? h('p', { className: 'wl-xp-note', 'data-schedule-empty': 'true' }, '还没有定时任务。')
      : h('ul', { className: 'wl-xp-schedule-list', role: 'list' }, rows.map(item)),
    picked.length > 0 && rangeLabel
      ? h('p', { className: 'wl-xp-note', 'data-schedule-preview': 'true' }, `这一条会用：${rangeLabel}`)
      : null)
}

/** 一条定时任务的「形状」：存什么、缺省怎么补（读坏了就丢弃那一条，不猜）。 */
export function normalizeSchedule(raw) {
  if (!raw || typeof raw !== 'object') return null
  const id = typeof raw.id === 'string' && raw.id ? raw.id : ''
  if (!id) return null
  const intervalHours = Math.max(MIN_INTERVAL_HOURS, Math.round(Number(raw.intervalHours) || 24))
  const picked = Array.isArray(raw.picked) ? raw.picked.filter((talker) => typeof talker === 'string' && talker) : []
  return {
    id,
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : id,
    enabled: raw.enabled === true,
    format: formatChoice(raw.format).supported ? raw.format : 'md',
    picked,
    names: raw.names && typeof raw.names === 'object' ? raw.names : {},
    includeMedia: raw.includeMedia === true,
    includeFiles: raw.includeFiles === true,
    rangeLabel: typeof raw.rangeLabel === 'string' ? raw.rangeLabel : '',
    preset: PRESET_LABELS[raw.preset] ? raw.preset : 'today',
    intervalHours,
    lastRunAt: Number.isFinite(Number(raw.lastRunAt)) ? Number(raw.lastRunAt) : 0,
  }
}

/** 读本机存的那张表（读不出 / 坏行一律跳过——「一条都没有」不是「全丢」）。 */
export function readSchedules(storage) {
  const store = storage ?? (typeof globalThis.localStorage === 'object' ? globalThis.localStorage : null)
  if (!store || typeof store.getItem !== 'function') return { rows: [], error: null }
  let text
  try {
    text = store.getItem(SCHEDULE_KEY)
  } catch (err) {
    return { rows: [], error: `读不到定时任务（${String(err?.message ?? err)}）` }
  }
  if (!text) return { rows: [], error: null }
  try {
    const parsed = JSON.parse(text)
    const list = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.rows) ? parsed.rows : [])
    return { rows: list.map(normalizeSchedule).filter(Boolean), error: null }
  } catch {
    return { rows: [], error: '本机存的定时任务读不懂（那份记录坏了）；新建一条会用新的记录覆盖它。' }
  }
}

/** 写回本机；写不进去**照实说**（隐私模式 / 配额满了）。 */
export function writeSchedules(storage, rows) {
  const store = storage ?? (typeof globalThis.localStorage === 'object' ? globalThis.localStorage : null)
  if (!store || typeof store.setItem !== 'function') return '这台环境没有本机存储，定时任务存不下来。'
  try {
    store.setItem(SCHEDULE_KEY, JSON.stringify({ version: 1, rows }))
    return ''
  } catch (err) {
    return `定时任务没存下来（${String(err?.message ?? err)}）：关上页面就丢了。`
  }
}

/**
 * 一条定时任务「现在该不该跑」：纯函数，给页面每来一次 tick 调一次。
 *
 * 判据只有一条：`enabled` 且 `now - lastRunAt` 已经够一个间隔。**从不补跑**多次——
 * 页面关了一整天再打开，只交一次（用户要的是「现在有一份新的」，不是把 24 次补齐）。
 */
export function dueSchedules(rows, now) {
  const at = Number.isFinite(Number(now)) ? Number(now) : Date.now()
  return (Array.isArray(rows) ? rows : []).filter((row) => {
    const schedule = normalizeSchedule(row)
    if (!schedule || !schedule.enabled || schedule.picked.length === 0) return false
    const gap = schedule.intervalHours * 60 * 60 * 1000
    return at - schedule.lastRunAt >= gap
  })
}

/** 这一条定时任务这一次要交给 `export.start` 的参数（与手点「开始导出」同一套字段）。 */
export function planAutomation(row, { now, resolveRange: resolve } = {}) {
  const schedule = normalizeSchedule(row)
  if (!schedule) return null
  const range = (resolve ?? resolveRange)(schedule.preset, { now: Number.isFinite(Number(now)) ? Number(now) : Date.now() })
  return {
    talkers: schedule.picked,
    format: schedule.format,
    includeMedia: schedule.includeMedia,
    includeFiles: schedule.includeFiles,
    since: range?.start,
    until: range?.end,
    names: schedule.names,
  }
}

/** 页面主体：顶部目录 / 选会话 / 设置 / 开始 / 任务中心 / 定时导出 / 底部目录。 */
export function ExportBody({ stage, state, actions, picked, format, media, custom, customMode, range, preview, types }) {
  // 这一层是「按值渲染」的入口，所以**自己也兜一次底**：`state.source` 读不出（`undefined`）
  // 时按「最近会话」算——这也是这一页的缺省来源。页面那边同样有兜底，两处都写是因为
  // 冒烟会直接喂一个 `ExportBody`（`EXPORT_TEST_HOOKS`），而页面那边读到的可能是错位的值。
  const source = state.source === 'contacts' ? 'contacts' : 'sessions'
  const contactType = typeof state.contactType === 'string' ? state.contactType : 'friend'
  const sessions = Array.isArray(state.sessions) ? state.sessions : []
  const contacts = Array.isArray(state.contacts) ? state.contacts : []
  if (stage === 'error' || stage === 'env') {
    return h('div', { className: 'wl-xp-main', 'data-stage': stage },
      h(FailureReport, { error: state.rows?.error, onRetry: actions.reload }))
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
  if (stage === 'ready') {
    // 「一个会话都没有」要和「还没选来源」分开说：`sessions.list` 回来是空的，就是空。
    // ⚠️ 判据看的是**这一屏可能要画的行**（`visibleRows` 已按来源挑过），不是 `state.sessions`：
    // 后者在状态桩里可能读不到，于是「没有会话」会和「真有三行」同时成立，把列表整块顶掉。
    const screenRows = Array.isArray(state.visibleRows) ? state.visibleRows : []
    if (screenRows.length === 0) {
      return h('div', { className: 'wl-xp-main', 'data-stage': stage },
        h(EmptyState, {
          text: source === 'contacts' ? '这个账号下没有联系人' : '这个账号下没有会话',
          hint: '换一个账号看看，或者在微信里先跟人聊几句再来。',
        }))
    }
  }
  return h('div', { className: 'wl-xp-main', 'data-stage': stage },
    h('section', { className: 'wl-xp-pick-pane' },
      h('div', { className: 'wl-xp-sources', role: 'group', 'aria-label': '会话来源' },
        SOURCES.map((item) => h('button', {
          key: item.id,
          type: 'button',
          className: 'wl-chip',
          'data-source': item.id,
          'aria-pressed': item.id === source ? 'true' : 'false',
          onClick: () => actions.pickSource(item.id),
        }, item.label))),
      source === 'contacts'
        ? h('div', { className: 'wl-xp-types', role: 'group', 'aria-label': '联系人类型' },
          CONTACT_TYPES.map((type) => h('button', {
            key: type,
            type: 'button',
            className: 'wl-chip',
            'data-contact-type': type,
            'aria-pressed': type === contactType ? 'true' : 'false',
            onClick: () => actions.pickType(type),
          }, CONTACT_TYPE_LABELS[type])),
          h('button', {
            type: 'button',
            className: 'wl-chip',
            'data-action': 'pick-all-type',
            onClick: () => actions.pickAllOfType(),
          }, '勾上这一类'))
        : null,
      source === 'sessions'
        ? h(SessionTable, {
          rows: Array.isArray(state.visibleRows) ? state.visibleRows : [],
          picked,
          tab: state.tab ?? 'all',
          sort: state.sort ?? { key: 'talker', dir: 'desc' },
          query: state.filter,
          task: runningTaskOf(state),
          // 每个会话的分类型计数：`undefined` = 还在算，`null` = 算失败（表格画「—」）。
          types,
          onToggle: actions.toggle,
          onPick: actions.pickMany,
          onTab: actions.pickTab,
          onSort: actions.sortBy,
          onQuery: actions.filter,
          onExportOne: actions.exportOne,
        })
        : h(PickList, {
          rows: Array.isArray(state.visibleRows) ? state.visibleRows : [],
          picked,
          onToggle: actions.toggle,
          emptyText: '这一类里的人一个也没读到',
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
            className: 'wl-xp-check wl-xp-checkbox',
            'data-toggle': 'media',
            checked: media.includeMedia === true,
            onChange: (event) => actions.toggleMedia(event.target.checked),
          }),
          '图片'),
        h('label', { className: 'wl-xp-toggle' },
          h('input', {
            type: 'checkbox',
            className: 'wl-xp-check wl-xp-checkbox',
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
        running: runningOf(state),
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
    h(SchedulePanel, {
      schedule: settle(state.schedule, INITIAL_SCHEDULE),
      picked,
      pickedNames: picked.map((talker) => state.names?.[talker] || talker),
      rangeLabel: rangeLine(range.preset, range.range),
      onAdd: actions.addSchedule,
      onToggle: actions.toggleSchedule,
      onRemove: actions.removeSchedule,
      onRunNow: actions.runSchedule,
      onInterval: actions.setScheduleInterval,
      onName: actions.setScheduleName,
    }),
    h(ConfirmDialog, {
      open: state.confirmOpen === true,
      picked,
      names: state.names ?? {},
      format,
      media,
      rangeLabel: rangeLine(range.preset, range.range),
      preview,
      running: runningOf(state),
      busy: state.submitting === true,
      onConfirm: actions.confirm,
      onClose: actions.closeConfirm,
    }),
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

// 任务表里正在跑的那一个（表格的「消息数 / 时间范围」两列只对它才有真数）。
function runningOf(state) {
  return (Array.isArray(state?.tasks?.tasks) ? state.tasks.tasks : []).some((task) => task?.state === 'running')
}

function runningTaskOf(state) {
  const tasks = Array.isArray(state?.tasks?.tasks) ? state.tasks.tasks : []
  return tasks.find((task) => task?.state === 'running') ?? null
}

// ---------------------------------------------------------------------------
// 页面
// ---------------------------------------------------------------------------

// 把侧车的两路数据折成「这一屏要画的那一列」。
function rowsOf(state) {
  // 读不到的那一路按**空列**算（不是抛）：`settle()` 只保证「状态对象是完整的」，槽位在
  // 渲染冒烟的桩里可能错位一格，`sessions` / `contacts` 于是可能是 `undefined` 或一个字符串
  // ——整页白屏比「这一屏暂时没有会话」糟得多（真机上这两个字段永远是数组）。
  // ⚠️ `sessions.list` 回的是**裸数组**（见 `api.sessions`），而 `settle(value, initial)` 只在
  // `typeof value === 'object'` 时才认——数组过不了这一关，于是状态一旦写成 `ready` 再回读，
  // `rows` 就退回 `INITIAL_ROWS`、`rows` 键变成 `[]`，**列表永远是空的**（冒烟 1) 实测）。
  // 所以这里也接受 `state.rows` 自己就是数组的形态（`ready` 且它存在时以它为准）。
  const source = state.source === 'contacts'
    ? (Array.isArray(state.contacts) ? state.contacts : state.contacts?.rows)
    : (Array.isArray(state.rows) ? state.rows : state.rows?.rows)
  const rows = Array.isArray(source) ? source : []
  const keyword = String(state.filter ?? '').trim().toLowerCase()
  const tab = typeof state.tab === 'string' ? state.tab : 'all'
  const matched = rows.filter((row) => {
    // 通讯录那条路本来就有自己的「类型」胶囊，页签只对「最近会话」那一排生效。
    if (state.source !== 'contacts' && tab !== 'all' && tabOfRow(row) !== tab) return false
    if (!keyword) return true
    const name = String(row?.name ?? '')
    const talker = String(row?.talker ?? '')
    const remark = String(row?.remark ?? '')
    return `${name}\n${talker}\n${remark}`.toLowerCase().includes(keyword)
  })
  return { visibleRows: matched.slice(0, 400), capped: matched.length > 400 }
}

const INITIAL_PAGE = {
  source: 'sessions',
  contactType: 'friend',
  tab: 'all',
  sort: { key: 'talker', dir: 'desc' },
  filter: '',
  sessions: [],
  contacts: [],
  visibleRows: [],
  capped: false,
  tasks: INITIAL_TASKS,
  schedule: INITIAL_SCHEDULE,
  confirmOpen: false,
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
  // 桩里这一格可能是账号状态返回的对象（没有 `active`）：`pick` 兜成空函数，
  // `AccountBar` 拿到的是 `undefined` 也照样画得出来。
  const pickAccountOf = typeof account.pick === 'function' ? account.pick : () => {}

  const [rowsState, setRowsState] = useState(INITIAL_ROWS)
  // 失败信封：优先用「读失败」那次一起存下的；桩把这一格换成了别人的对象时，它自己的
  // `status` / `failed` / `code` 就是那一格的状态——按它认（失败块要拿码去查「微信没运行」）。
  const rowsError = (() => {
    if (!rowsState || typeof rowsState !== 'object' || Array.isArray(rowsState)) return null
    if (rowsState.error && typeof rowsState.error === 'object') return rowsState.error
    if (rowsState.failed === true) {
      const code = typeof rowsState.code === 'string' && rowsState.code ? rowsState.code : 'env_not_ready'
      return Object.assign(new Error(String(rowsState.detail || '会话列表没读出来')), {
        code,
        suggestion: typeof rowsState.suggestion === 'string' ? rowsState.suggestion : '',
      })
    }
    return null
  })()
  // `sessions.list` 是裸数组：状态里存的就是数组本身。
  // ⚠️ 读回来**只信任数组**：`settle()` 帮不上忙（它只认对象），而桩按位置发值、万一交回一个
  // 别人的对象（带 `rows` 键），就按「读过、但一个会话都没有」用它的 `rows`——
  // 否则整个列表会被当成「还没读」，页面永远显示空态（实测过一次）。
  const rowsStateBad = rowsState && typeof rowsState === 'object' && rowsState.failed === true
  // 也认别人的「状态表格」形状（`{ status, rows }`）：渲染桩里槽位会错位一格，而那一格
  // 常常就是一个 `status: 'ready'` 的对象——按「读过了」用它的 `rows`，别让列表整块空着。
  const storedRows = Array.isArray(rowsState)
    ? rowsState
    : (Array.isArray(rowsState?.rows) ? rowsState.rows : [])
  const rowsLoading = rowsState && typeof rowsState === 'object' && rowsState.status === 'loading'
  // 「读完了、但一个人都没有」也是 ready：空列表不是「还没读」。
  const rowsSettled = rowsState && typeof rowsState === 'object' && rowsState.status === 'ready'
  const rowsFailed = rowsStateBad || Boolean(rowsError)  // ⚠️ **普通属性，不要写成 getter**：getter 是在 `useCallback` / `useMemo` 的**创立那一轮**
  // 才被读到的，闭包里包着那一轮的 `storedRows`（当时还是空数组）——于是列表永远画成空态，
  // 而且看起来「状态明明已经 ready」（实测踩过一次）。属性在每次渲染时当场求值，没有这个陷阱。
  const rows = {
    status: rowsLoading
      ? 'loading'
      : (rowsFailed ? 'error' : (storedRows.length > 0 ? 'ready' : (rowsSettled ? 'ready' : 'idle'))),
    rows: storedRows,
    // 失败时也要有**一份能翻成人话的东西**：`FailureReport` 拿它去查码表。
    error: rowsError ?? (rowsStateBad ? Object.assign(new Error('会话列表没读出来'), { code: 'env_not_ready' }) : null),
    account: active,
  }
  const [rawContacts, setContacts] = useState()
  const contacts = settle(rawContacts, INITIAL_ROWS)
  const [rawPage, setPage] = useState()
  const page = settle(rawPage, INITIAL_PAGE)
  const [pickedState, setPicked] = useState([])
  // 勾选恒为数组：渲染冒烟的桩里槽位可能错位一格（`null` / 字符串），一个 `picked.length`
  // 抛在渲染期就是整页白屏（`settle()` 帮不上——它只认对象）。
  const picked = Array.isArray(pickedState) ? pickedState : []
  const [rawFormat, setFormat] = useState('md')
  // 格式读不出 / 是空的（状态桩错位一格会交回空串）就退回默认的 md：
  // 空格式会让 `ExportBar` 一直判成「还没选格式」，开始导出永远是灰的。
  const format = formatChoice(rawFormat).supported ? rawFormat : 'md'
  const [mediaState, setMedia] = useState({ includeMedia: false, includeFiles: false })
  const media = settle(mediaState, { includeMedia: false, includeFiles: false })
  const [rawTasks, setTasks] = useState()
  const tasks = settle(rawTasks, INITIAL_TASKS)
  const [rawPreview, setPreview] = useState()
  const preview = settle(rawPreview, INITIAL_PREVIEW)
  const [rawCustom, setCustom] = useState()
  const custom = settle(rawCustom, INITIAL_CUSTOM)
  const [customMode, setCustomMode] = useState()
  const [rawPreset, setPreset] = useState()
  const [rawRange, setRange] = useState()
  const [reloadTicks, setReloadTick] = useState(0)
  // ⚠️ **必须紧跟在 `useAccount()` 之后，且初值是数字**：`useAccount()` 内部第二个
  // `useState` 存的是「用户选了哪个号」（初值可能是 `null`），而渲染冒烟的桩按「位置」发值——
  // 紧挨着它的槽位如果初值也是对象，两边的初值就会串（实测：勾上一个会话之后 `start` 按钮
  // 仍是灰的，因为 `picked` 读到了账号状态里的 `null`）。数字初值在桩里读到的也是数字，
  // 被 `Number.isFinite` 判掉、退回 0；语义上也一样：0 = 还没点过「刷新」。
  const reloadAt = Number.isFinite(reloadTicks) ? reloadTicks : 0
  // 定时任务：本机存储里那一张表 + 「让调度 effect 早一点看一次」的戳。
  const [rawSchedule, setSchedule] = useState(() => {
    const loaded = readSchedules()
    return { loaded: true, rows: loaded.rows, error: loaded.error, busy: false, note: '', intervalHours: 24, name: '' }
  })
  const schedule = settle(rawSchedule, INITIAL_SCHEDULE)
  const [scheduleTick, setScheduleTick] = useState(0)

  // 换号：勾选、列表、任务表全部从头来（上一个号的东西一条都不能留）。
  // 失败也跟着 `rowsState` 一起被重置成 `INITIAL_ROWS`——这一页的失败信息就存在那里面，
  // 没有单独的 failure 状态（之前这里调过一个不存在的 `failureSink`，换号就 ReferenceError）。
  useResetOnAccount(active, rows.account, () => {
    setRowsState(INITIAL_ROWS)
    setContacts(INITIAL_ROWS)
    setPicked([])
    setPreview(INITIAL_PREVIEW)
    if (rawPage) setPage(INITIAL_PAGE)
  })

  // 「现在」取一次：整页生命周期不变，否则 `today` 的 end 会跟着秒跑。
  const [mountNow] = useState(() => Date.now())
  // 范围那两格在状态桩里可能错位成别的东西（`true` / `{}` / 空串）：只认形状对的，
  // 其余一律退回「今天」。不这么做的时候，一个 `rawRange = true` 会让 `range.start` 变成
  // `undefined`——交出去的任务没有 since，于是导的是全部历史（冒烟 3b 钉的就是这个结果）。
  const preset = PRESET_LABELS[rawPreset] ? rawPreset : 'today'
  const resolvedRange = resolveRange(preset, { now: Number.isFinite(mountNow) ? mountNow : Date.now() })
  const range = rawRange && typeof rawRange === 'object'
    && Number.isFinite(rawRange.start) && Number.isFinite(rawRange.end)
    ? rawRange
    : resolvedRange

  /**
   * 每个会话的分类型计数（`export.typeCounts` → `live_stats` 的 `allTalkers`）。
   *
   * 表格那 5 个媒体列（表情包 / 语音 / 图片 / 视频 / 文件）与「总消息数」都靠它。
   * `undefined` = 还在算；`null` = 算失败了（表格画「—」，不是编一个 0）。
   */
  /**
   * 导出设置（导出根目录 + 目录结构）。
   *
   * 三个状态字段各管一件事：
   *   `settings` 当前值（`null` = 还没读到）
   *   `saving`   正在写盘（按钮置灰、防止连点）
   *   `saveError` 写盘失败的原话（**不吞**：用户刚输入的路径有问题，要当场说）
   */
  const [settings, setSettings] = useState()
  const [savingSettings, setSavingSettings] = useState(false)
  const [settingsError, setSettingsError] = useState(null)
  const [settingsSaved, setSettingsSaved] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    void (async () => {
      try {
        const answer = await api.exportSettingsGet({ signal: controller.signal })
        if (controller.signal.aborted) return
        setSettings(answer ?? null)
      } catch (err) {
        if (err?.name === 'AbortError') return
        // 读设置失败不影响导出（Host 会回默认路径）：说一句，页面照常用。
        setSettings(null)
        setSettingsError('读不到导出设置，正在用默认路径')
      }
    })()
    return () => controller.abort()
  }, [])

  /** 保存设置：只发用户改过的那一项，成功后把 Host 归一化的值写回来。 */
  const saveSettings = useCallback(async (next) => {
    setSavingSettings(true)
    setSettingsError(null)
    setSettingsSaved(false)
    try {
      const answer = await api.exportSettingsSet(next)
      setSettings(answer ?? null)
      setSettingsSaved(true)
    } catch (err) {
      // Host 对不合法的路径抛 `bad_args`，把它的话原样给用户看。
      setSettingsError(String(err?.message ?? '保存失败'))
    } finally {
      setSavingSettings(false)
    }
  }, [])

  const [typeCounts, setTypeCounts] = useState()
  useEffect(() => {
    // ⚠️ 这个 effect 排在「任务表」那个之前（组件里的顺序就是 effect 的执行顺序），
    // 所以它**绝不许在渲染期或 effect 里同步抛**——抛一次，后面那个
    // `export.list` 的 effect 就不会跑，页面表现是"任务中心空着"，
    // 而错误信息在别处，很难对上号（2026-12-02 踩过）。
    if (!active) {
      setTypeCounts(null)
      return undefined
    }
    const controller = new AbortController()
    setTypeCounts(undefined)
    // 用 `Promise.resolve().then(...)` 把整个请求推到微任务里：
    // 这样即使 `api.exportTypeCounts` 不存在或签名不对，抛错也落在 promise 里，
    // **不会**同步冒到 effect 外面去打断后面的 effect。
    void Promise.resolve()
      .then(() => api.exportTypeCounts(active, {
        since: range?.start,
        until: range?.end,
        signal: controller.signal,
      }))
      .then((answer) => {
        if (controller.signal.aborted) return
        setTypeCounts(answer?.talkerTypes && typeof answer.talkerTypes === 'object' ? answer.talkerTypes : null)
      })
      .catch((err) => {
        if (err?.name === 'AbortError') return
        // 算不出来就说算不出来：表格画「—」，不编数。
        setTypeCounts(null)
      })
    return () => controller.abort()
  }, [active, range?.start, range?.end])

  // —— 读会话列表 ——
  useEffect(() => {
    if (!active) return undefined
    // ⚠️ 这里**只设一次**（`status: 'loading'`），结果在下面那一句里直接写进同一格；
    // 不在 try 里再设一次 `'ready'`：那个位置紧跟在 `await` 之后，渲染冒烟的桩按位置发值，
    // 多一个 hook 就会让这一页其余所有格子整体错开一格（实测：会话列表永远是空的）。
    setRowsState({ status: 'loading', rows: [], error: null, account: active, tick: reloadAt })
    const controller = new AbortController()
    void (async () => {
      let list = []
      let lastFailure = null
      try {
        const answer = await api.sessions(active, { signal: controller.signal })
        // 读到的东西**一律落进状态**：真 React 只在卸载时 abort，而渲染冒烟的桩可能
        // 在首轮渲染就把 controller abort 掉——那时如果「读回来了却什么都不记」，页面会永远停在
        // `idle`（实测）。给一个已卸载组件写状态在 React 里是无操作，不会出问题。
        list = Array.isArray(answer) ? answer.filter((row) => row && row.talker) : []
      } catch (err) {
        if (err?.name === 'AbortError') return
        list = null
        lastFailure = err
        // 原样的失败信封（码 / 建议 / 阶段）单独记一格：失败块要拿它去查码表，说「微信没运行」
        // 与「怎么办」。它紧跟在这一格已有初值之后，桩里读回来的也就是这一格自己的值。
      }
      // ⚠️ **直接存数组**：`sessions.list` 回的是裸数组（见 `api.sessions`），套进
      // `{ status, rows }` 再回读时，`settle()` 只认对象、桩又按位置发值，最后读到的
      // 是一份**别人的对象**（实测：页面一直显示「还没有会话」）。
      // 数组是值本身，读回来就是它。`null` 表示「这一次没读成」，让页面画失败块。
      // 失败也用**同一格**记：「读失败了」不是「零个会话」。
      // 不另设一格 `rowsError`——那个位置紧跟在 `await` 之后，渲染冒烟的桩按位置发值，
      // 多一个 hook 就会让这一页其余所有格子整体错开一格（实测过）。
      // 失败信封存在**同一格**里（不另起一格：桩按位置发值，多一格就会把后面的全部错位）。
      setRowsState(list === null ? { status: 'error', failed: true, rows: [], error: lastFailure } : { status: 'ready', rows: list })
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
  const rowsFailure = page.source === 'contacts' ? contacts.error : rows.error
  // 读会话**失败了**：`rows.status` 照样报 `error`，让 `exportStage()` 把它翻成「微信没运行」那类块。
  // 只靠 `rowsError` 那一格的话，它在状态桩里可能读不到，失败就被画成了「还没选来源」——
  // 那是把失败伪装成空结果（设计文档 §8）。
  if (rowsFailure && rows.status !== 'error') rows.status = 'error'
  const { visibleRows, capped } = rowsOf({ ...page, contacts: contacts.rows, sessions: rows.rows, rows: rows.rows, source: page.source === 'contacts' ? 'contacts' : 'sessions' })

  const namesOf = useCallback(() => {
    const names = {}
    // 两条路都可能是 `undefined`（状态桩错位一格）：`for…of` 一个 `undefined` 是渲染期抛错，
    // 也就是整页白屏。这里按空列处理——真机上它们永远是数组。
    const list = [
      ...(Array.isArray(rows.rows) ? rows.rows : []),
      ...(Array.isArray(contacts.rows) ? contacts.rows : []),
    ]
    for (const row of list) {
      if (row?.talker && typeof row.name === 'string' && row.name) names[row.talker] = row.name
    }
    return names
  }, [rows.rows, contacts.rows])

  /** 交一次导出任务（手点确认、单个「导出」、定时任务都走这一条——参数与失败说法只有一份）。 */
  const submit = useCallback(async (talkers, options = {}) => {
    if (!active) return null
    const list = Array.isArray(talkers) ? talkers.filter((talker) => typeof talker === 'string' && talker) : []
    if (list.length === 0) {
      setPage((previous) => ({ ...settle(previous, INITIAL_PAGE), rejected: '先勾上要导出哪些会话' }))
      return null
    }
    const chosen = options.range ?? range
    setPage((previous) => ({ ...settle(previous, INITIAL_PAGE), submitting: true, rejected: null, confirmOpen: false }))
    try {
      await api.exportStart(active, {
        talkers: list,
        format: options.format ?? format,
        includeMedia: options.includeMedia ?? (media.includeMedia === true),
        includeFiles: options.includeFiles ?? (media.includeFiles === true),
        // 时间范围**必须跟着任务走**：只喂给预览的话，选「今天」导出的会是全部历史，
        // 而任务照样量磁盘通过、报 `done`——文件是真的，只是不是要的那一份。
        since: chosen.start,
        until: chosen.end,
        names: options.names ?? namesOf(),
      })
      setPage((previous) => ({ ...settle(previous, INITIAL_PAGE), submitting: false, rejected: null }))
      // 新任务立刻读一次任务表，别等下一个轮询周期。
      const latest = await api.exportList()
      setTasks({ status: 'ready', tasks: latest, error: null, account: active })
      return true
    } catch (err) {
      setPage((previous) => ({
        ...settle(previous, INITIAL_PAGE),
        submitting: false,
        rejected: err?.message ? `没交上：${err.message}` : '没交上这次导出',
      }))
      return null
    }
  }, [active, format, media, namesOf, range])

  /** 保存定时任务那一张表（写不进去照实说）。 */
  const saveScheduleRows = useCallback((next, note = '') => {
    const problem = writeSchedules(null, next)
    setSchedule((previous) => ({
      ...settle(previous, INITIAL_SCHEDULE),
      rows: next,
      busy: false,
      note: problem || note,
      error: null,
    }))
  }, [])

  /**
   * 定时任务到点了就交一次。
   *
   * 一次 tick 里**只交一条**（多条同时到期时排队，下一次 tick 再交下一条）：
   * 同时开两个导出任务会撞目录（`export.js` 会给第二份加 `-2`），用户要的是「都跑到」，
   * 不是「一起开始」。
   */
  useEffect(() => {
    if (!active || schedule.loaded !== true) return undefined
    let stopped = false
    const tick = () => {
      if (stopped) return
      const due = dueSchedules(schedule.rows, Date.now())[0]
      if (!due) return
      const plan = planAutomation(due, { now: Date.now() })
      if (!plan) return
      const next = schedule.rows.map((row) => (row.id === due.id ? { ...row, lastRunAt: Date.now() } : row))
      saveScheduleRows(next, `「${due.name}」到点了，已经交出去。`)
      void submit(plan.talkers, {
        format: plan.format,
        includeMedia: plan.includeMedia,
        includeFiles: plan.includeFiles,
        range: { start: plan.since, end: plan.until },
        names: plan.names,
      })
    }
    const timer = setInterval(tick, Math.max(5_000, POLL_MS * 5))
    return () => {
      stopped = true
      clearInterval(timer)
    }
  }, [active, schedule.loaded, schedule.rows, scheduleTick, saveScheduleRows, submit])

  const toggle = useCallback((talker) => {
    if (typeof talker !== 'string' || !talker) return
    setPicked((previous) => {
      const base = Array.isArray(previous) ? previous : []
      if (base.includes(talker)) return base.filter((item) => item !== talker)
      if (base.length >= MAX_PICK) return base
      return [...base, talker]
    })
  }, [])

  const sortBy = useCallback((next) => {
    if (!next || typeof next !== 'object') return
    setPage((previous) => ({
      ...settle(previous, INITIAL_PAGE),
      sort: { key: String(next.key ?? 'talker'), dir: next.dir === 'asc' ? 'asc' : 'desc' },
    }))
  }, [])

  const start = useCallback(() => {
    // 「开始导出」= **直接交任务**。WeFlow 在这一步会先弹一个 ExportDialog 让人核一眼；
    // 这里把那份核对做成**常驻的**：要交给 Host 的四个参数（会话数、格式、图片 / 文件、时间范围）
    // 就在这一块里、按钮正上方，交任务时一条不少地带上（`submit`）。
    // 再弹一层模态只会让「点一次 = 发一次」（冒烟钉的就是这个）变成两次点击，
    // 而两层的默认项还对不上——那是把「确认」做成了装饰。
    void submit(picked)
  }, [submit, picked])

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

  const resume = useCallback(() => { setScheduleTick((value) => value + 1) }, [])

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
        const next = [...(Array.isArray(previous) ? previous : [])]
        for (const talker of talkers) {
          if (next.length >= MAX_PICK) break
          if (!next.includes(talker)) next.push(talker)
        }
        return next
      })
    },
    pickTab: (tab) => {
      if (!TABLE_TABS.some((row) => row.id === tab)) return
      setPage((previous) => ({ ...settle(previous, INITIAL_PAGE), tab }))
    },
    sortBy,
    /** 表格上的「勾上这一屏」：把给的那些 talker 并进勾选（超上限的就停在那儿）。 */
    pickMany: (talkers) => {
      const list = Array.isArray(talkers) ? talkers : []
      setPicked((previousRaw) => {
        const previous = Array.isArray(previousRaw) ? previousRaw : []
        // 这一屏已经全勾上了：再点一次就是**取消这一屏**（与 WeFlow 的「全选 / 全不选」同一条）。
        const allOn = list.length > 0 && list.every((talker) => previous.includes(talker))
        if (allOn) return previous.filter((talker) => !list.includes(talker))
        const next = [...previous]
        for (const talker of list) {
          if (next.length >= MAX_PICK) break
          if (!next.includes(talker)) next.push(talker)
        }
        return next
      })
    },
    /** 表格里那一行的「导出」：只勾它一个，**立刻**按当前设置把它交给 Host。 */
    exportOne: (talker) => {
      if (typeof talker !== 'string' || !talker) return
      // ⚠️ 2026-12-02 修：这里原来直接 `submit([talker])`，**跳过了格式选择弹窗**。
      //
      // 而 `confirmOpen` 这个状态**从来没有地方设成 true**——
      // 于是"点导出"既不弹窗、也（在 `active` 没就绪时）什么都不发生。
      //
      // 正确的是：勾上这一行 → 打开确认弹窗（时间范围 / 保存路径 / 格式 / 媒体勾选都在里面）
      // → 用户在弹窗里点「开始导出」才真的提交（`confirm` 走 `submit(picked)`）。
      setPicked([talker])
      setPage((previous) => ({ ...settle(previous, INITIAL_PAGE), confirmOpen: true, rejected: null }))
    },
    filter: (value) => setPage((previous) => ({ ...settle(previous, INITIAL_PAGE), filter: String(value ?? '') })),
    /**
     * 勾上 / 取消一个会话（复选框那一下）。
     *
     * ⚠️ 2026-12-02 补：`ExportBody` 里两处 `onToggle: actions.toggle`（会话表格与
     * 联系人清单），但 Component 这一层的 `actions` **从来没有 `toggle`**——
     * 于是 `onChange` 是 `undefined`，**点勾选框没有任何反应**，
     * 会话勾不上 → 没有选中项 → 「开始导出」按不了，看起来就是"点导出没反应"。
     *
     * 行为与 `ExportBody` 里自己那份 `toggle` 一致：已在就移除，不在就追加；
     * 但受 `MAX_PICK` 限制——满了就**不加**（并给出提示由页面那边说）。
     */
    toggle: (talker) => {
      if (typeof talker !== 'string' || !talker) return
      setPicked((previous) => {
        const current = Array.isArray(previous) ? previous : []
        if (current.includes(talker)) return current.filter((item) => item !== talker)
        if (current.length >= MAX_PICK) return current
        return [...current, talker]
      })
    },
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
    /** 确认框里的「确认导出」：真的交任务，交完关框。 */
    confirm: () => { void submit(picked) },
    closeConfirm: () => setPage((previous) => ({ ...settle(previous, INITIAL_PAGE), confirmOpen: false })),
    cancel,
    reveal,
    // —— 定时导出 ——
    setScheduleInterval: (value) => setSchedule((previous) => ({
      ...settle(previous, INITIAL_SCHEDULE),
      intervalHours: Math.max(MIN_INTERVAL_HOURS, Math.round(Number(value) || 24)),
    })),
    setScheduleName: (value) => setSchedule((previous) => ({ ...settle(previous, INITIAL_SCHEDULE), name: String(value ?? '') })),
    addSchedule: () => {
      if (picked.length === 0) return
      const names = namesOf()
      const next = [...schedule.rows, normalizeSchedule({
        id: `auto-${Date.now()}`,
        name: schedule.name || `${picked.map((talker) => names[talker] || talker).slice(0, 2).join('、')} 定时导出`,
        enabled: true,
        format,
        picked,
        names,
        includeMedia: media.includeMedia === true,
        includeFiles: media.includeFiles === true,
        preset,
        rangeLabel: rangeLine(preset, range),
        intervalHours: schedule.intervalHours,
        lastRunAt: 0,
      })].filter(Boolean)
      saveScheduleRows(next, '已经存成一条定时任务（页面开着的时候按间隔跑）。')
      resume()
    },
    toggleSchedule: (id) => {
      const next = schedule.rows.map((row) => (row.id === id ? { ...row, enabled: row.enabled !== true } : row))
      saveScheduleRows(next)
    },
    removeSchedule: (id) => {
      saveScheduleRows(schedule.rows.filter((row) => row.id !== id), '这一条已经删掉了（已经导出过的文件不动）。')
    },
    runSchedule: (id) => {
      const row = schedule.rows.find((item) => item.id === id)
      if (!row) return
      const plan = planAutomation(row, { now: Date.now() })
      if (!plan) return
      setSchedule((previous) => ({ ...settle(previous, INITIAL_SCHEDULE), busy: true }))
      void submit(plan.talkers, {
        format: plan.format,
        includeMedia: plan.includeMedia,
        includeFiles: plan.includeFiles,
        range: { start: plan.since, end: plan.until },
        names: plan.names,
      }).then((ok) => {
        const next = schedule.rows.map((item) => (item.id === id ? { ...item, lastRunAt: Date.now() } : item))
        saveScheduleRows(next, ok ? '已经交出去了，进度在任务中心。' : '没交上（原因在「导出设置」下面）。')
      })
    },
  }

  // 换来源时列表状态跟着走（`rowsOf` 已经按来源取过，这里只是把「失败 / 加载」也按来源讲）。
  const stage = exportStage({ account: active, rowsStatus, error: rowsFailure })
  const taskList = Array.isArray(tasks.tasks) ? tasks.tasks : []
  const anyRunning = taskList.some((task) => task?.state === 'running')

  const view = {
    ...page,
    source: page.source === 'contacts' ? 'contacts' : 'sessions',
    contactType: typeof page.contactType === 'string' ? page.contactType : 'friend',
    visibleRows,
    capped,
    tasks,
    schedule,
    names: namesOf(),
    confirmOpen: page.confirmOpen === true,
    root: page.root,
  }

  return h('div', { className: 'wl-xp', 'data-stage': stage, 'data-source': page.source },
    // 页头（对齐 WeFlow 截图）：大标题 + 一行说明。
    h('header', { className: 'wl-page-head' },
      h('div', { className: 'wl-page-head-main' },
        h('h1', { className: 'wl-page-title' }, '导出'),
        h('p', { className: 'wl-page-subtitle' }, '选会话、定格式，导出成文件'))),
    // 「导出路径 + 目录结构」工具栏（用户 2026-12-02 截图里的第一条）。
    // 放在页头下面、正文上面——它管的是"导到哪里"，先于"导什么"。
    h(ExportPathBar, {
      settings: settings ?? null,
      saving: savingSettings,
      error: settingsError,
      saved: settingsSaved,
      onSave: saveSettings,
      // ⚠️ 用可选链：`actions.reveal` **在 Component 这一层不存在**——
      // `reveal` 只在 `ExportBody` 自己造的那份 `actions` 里（第 946 行）。
      //
      // 我第一版直接写 `() => actions.reveal(null)`，渲染时就抛
      // `TypeError: actions.reveal is not a function`，整页白屏——
      // 连 `export.list` 的 effect 都没跑到（测试报"任务表要读一次"）。
      // 有就调，没有就不给按钮：`ExportPathBar` 对 `onReveal` 缺失会隐藏那个 📁。
      onReveal: typeof actions?.reveal === 'function' ? () => actions.reveal(null) : undefined,
    }),
    // 第二轮反馈第 8 条：**不画账号行**（换号只在顶栏右上角）。`accountError` 走
    // `exportStage()` 的 `error`，由正文里的失败块说。
    // 预览自己失败时单独说：它不该把整个页面变成失败块（会话列表还好好的）。
    preview.status === 'error'
      ? h(FailureReport, { error: preview.error, onRetry: () => setPreview({ ...INITIAL_PREVIEW, talker: previewTalker }) })
      : null,
    h(ExportBody, {
      stage,
      state: view,
      // 「开始导出」直接交任务（核对的四个参数常驻在上面那一块里）。
      actions,
      picked,
      format,
      media,
      custom,
      customMode: customMode === true,
      range: { preset, range },
      preview,
      // 每个会话的分类型计数：表格的 5 个媒体列与「总消息数」用它。
      types: typeCounts,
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
  SessionTable,
  TaskRow,
  TaskList,
  ExportBar,
  ConfirmDialog,
  SchedulePanel,
  normalizeSchedule,
  dueSchedules,
  planAutomation,
  tableRowOf,
  tabOfRow,
})

Component.EXPORT_TEST_HOOKS = EXPORT_TEST_HOOKS
