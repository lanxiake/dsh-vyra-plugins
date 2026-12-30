// 会话表格：分类页签、搜索、刷新统计、可排序表头与单行会话。
import { h } from '../../react.js'
import { Avatar } from '../../components/conversation-rows.js'
import { XpIcon } from './icons.js'
import { TYPE_COLUMNS } from './type-columns.js'
import { MAX_PICK, TABLE_TABS, latestTimeOf } from './model.js'

/** 一次多画多少行。 */
export const ROW_STEP = 200

/** 数字单元格：加载中画占位，没统计到画「-」，有数画真实值。 */
function statCell({ key, value, statsState, title, kind }) {
  const known = value !== null && value !== undefined
  const loading = !known && statsState === 'loading'
  return h('span', {
    key,
    className: 'wl-xp2-cell',
    'data-col': kind,
    'data-known': known ? 'true' : 'false',
    title,
  }, loading ? h('span', { className: 'wl-xp2-shimmer', 'aria-label': '正在统计' }) : known ? value.toLocaleString('en-US') : '-')
}

/** 可排序的表头按钮。 */
function sortHead({ id, label, sort, onSort }) {
  const active = sort?.key === id
  const dir = active && sort.dir === 'desc' ? 'asc' : 'desc'
  return h('button', {
    type: 'button',
    className: 'wl-xp2-head-cell',
    'data-col': id,
    'data-sort': id,
    'aria-sort': active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none',
    onClick: () => onSort?.({ key: id, dir }),
  }, label, active ? h('span', { className: 'wl-xp2-sort' }, sort.dir === 'asc' ? '↑' : '↓') : null)
}

/** 加载会话时的骨架行。 */
export function TableSkeleton() {
  return h('div', { className: 'wl-xp2-skeleton', 'aria-busy': 'true', 'aria-label': '正在读取会话' },
    Array.from({ length: 8 }, (_, i) => h('div', { key: i, className: 'wl-xp2-grid wl-xp2-skeleton-row' },
      h('span', { className: 'wl-xp2-shimmer' }),
      h('span', { className: 'wl-xp2-skeleton-info' },
        h('span', { className: 'wl-xp2-skeleton-avatar' }),
        h('span', { className: 'wl-xp2-skeleton-line' })),
      Array.from({ length: 8 }, (__, j) => h('span', { key: j, className: 'wl-xp2-shimmer' })))))
}

/** 会话表上方的工具条：页签、已选操作、搜索、刷新统计。 */
function TableToolbar({ tab, query, picked, statsState, canRefresh, actions }) {
  return h('div', { className: 'wl-xp2-toolbar' },
    h('div', { className: 'wl-xp2-tabs', role: 'group', 'aria-label': '会话类型' },
      TABLE_TABS.map((item) => h('button', {
        key: item.id,
        type: 'button',
        className: 'wl-xp2-tab',
        'data-tab': item.id,
        'aria-pressed': item.id === tab ? 'true' : 'false',
        onClick: () => actions.pickTab?.(item.id),
      }, item.label))),
    picked.length > 0
      ? h('div', { className: 'wl-xp2-selection' },
        h('span', { className: 'wl-xp2-count', 'data-count': String(picked.length) }, `已选 ${picked.length} 项`),
        h('button', { type: 'button', className: 'wl-xp2-primary', 'data-action': 'batch-export', onClick: () => actions.exportSelected?.() }, '批量导出'),
        h('button', { type: 'button', className: 'wl-xp2-ghost', 'data-action': 'create-automation', onClick: () => actions.createAutomation?.() }, '创建自动化'),
        h('button', { type: 'button', className: 'wl-xp2-link', 'data-action': 'clear', onClick: () => actions.clear?.() }, '取消选择'))
      : null,
    h('div', { className: 'wl-xp2-search' },
      h(XpIcon, { name: 'search', size: 14 }),
      h('input', {
        type: 'text',
        className: 'wl-xp2-search-input',
        placeholder: '搜索联系人、群组、微信号或备注…',
        value: query,
        'aria-label': '搜索会话',
        onChange: (event) => actions.filter?.(event.target.value),
      }),
      query
        ? h('button', { type: 'button', className: 'wl-xp2-bare', 'data-action': 'clear-search', 'aria-label': '清空搜索', onClick: () => actions.filter?.('') },
          h(XpIcon, { name: 'close', size: 14 }))
        : null),
    h('button', {
      type: 'button',
      className: 'wl-xp2-icon-btn',
      'data-action': 'refresh-stats',
      title: '重新统计会话消息',
      'aria-label': '重新统计会话消息',
      disabled: statsState === 'loading' || !canRefresh,
      onClick: () => actions.refreshStats?.(),
    }, h(XpIcon, { name: 'refresh', size: 14, spin: statsState === 'loading' })))
}

/** 表格中的一行。 */
function SessionRow({ row, account, checked, locked, statsState, detail, now, actions }) {
  const time = latestTimeOf(row.ts, now)
  return h('div', {
    className: 'wl-xp2-grid wl-xp-pick',
    role: 'row',
    'data-talker': row.talker,
    'data-checked': checked ? 'true' : undefined,
    'data-detail': detail ? 'true' : undefined,
  },
    h('span', { className: 'wl-xp2-check-cell' },
      h('input', {
        type: 'checkbox',
        className: 'wl-xp2-check',
        checked,
        disabled: locked,
        'aria-label': `选择 ${row.name}`,
        onChange: () => actions.toggle?.(row.talker),
      })),
    h('button', {
      type: 'button',
      className: 'wl-xp2-who',
      'data-action': 'open-detail',
      title: `查看 ${row.name} 的会话详情`,
      onClick: () => actions.openDetail?.(row.talker),
    },
      h(Avatar, { name: row.name, talker: row.talker, account, size: 36 }),
      h('span', { className: 'wl-xp2-who-text' },
        h('span', { className: 'wl-xp2-name' }, row.name),
        h('span', { className: 'wl-xp2-id' }, row.talker))),
    statCell({ key: 'messages', value: row.messages, statsState, kind: 'messages', title: row.messages === null ? '未统计' : `共 ${row.messages} 条消息` }),
    h('span', { className: 'wl-xp2-cell', 'data-col': 'time', title: time.title }, time.text),
    TYPE_COLUMNS.map((column) => statCell({
      key: column.id,
      value: row.types[column.id],
      statsState,
      kind: column.id,
      title: column.hint ?? `${column.label}：${row.types[column.id] ?? '未统计'}`,
    })),
    h('span', { className: 'wl-xp2-action-cell' },
      h('button', {
        type: 'button',
        className: 'wl-xp2-ghost wl-xp2-small',
        'data-action': 'export-one',
        onClick: () => actions.exportOne?.(row.talker),
      }, '导出')))
}

/** 会话表格。`rows` 已经按页签、搜索与排序处理好。 */
export function SessionTable({ rows, account, tab, query, sort, picked, stats, detail, limit, loading, now, actions }) {
  const statsState = stats?.status ?? 'idle'
  const shown = rows.slice(0, limit || ROW_STEP)
  const pickedSet = new Set(picked)
  const target = Math.min(rows.length, MAX_PICK)
  const allOn = rows.length > 0 && picked.length >= target
  return h('section', { className: 'wl-xp-table wl-xp2-table', 'data-tab': tab },
    h(TableToolbar, { tab, query, picked, statsState, canRefresh: !loading && rows.length > 0, actions }),
    h('div', { className: 'wl-xp2-scroll', role: 'table', 'aria-label': '会话列表' },
      h('div', { className: 'wl-xp2-grid wl-xp2-head', role: 'row' },
        h('span', { className: 'wl-xp2-check-cell' },
          h('input', {
            type: 'checkbox',
            className: 'wl-xp2-check',
            'data-action': 'pick-all',
            'aria-label': '全选当前列表',
            title: rows.length > MAX_PICK ? `一次最多选 ${MAX_PICK} 个会话` : '全选当前列表',
            checked: allOn,
            disabled: rows.length === 0,
            onChange: () => (allOn ? actions.clear?.() : actions.pickMany?.(rows.map((row) => row.talker))),
          })),
        h('span', { className: 'wl-xp2-head-cell', 'data-col': 'who' }, '会话 / 联系人'),
        sortHead({ id: 'messages', label: '总消息数', sort, onSort: actions.sortBy }),
        sortHead({ id: 'time', label: '最新消息时间', sort, onSort: actions.sortBy }),
        TYPE_COLUMNS.map((column) => h('span', { key: column.id, className: 'wl-xp2-head-cell', 'data-col': column.id, title: column.hint ?? column.label }, column.label)),
        h('span', { className: 'wl-xp2-head-cell', 'data-col': 'action' }, '操作')),
      loading
        ? h(TableSkeleton)
        : rows.length === 0
          ? h('div', { className: 'wl-xp2-empty' }, query ? '没有匹配的会话' : '此分类下没有会话')
          : h('div', { className: 'wl-xp-list wl-xp2-rows', role: 'rowgroup' },
            shown.map((row) => h(SessionRow, {
              key: row.talker,
              row,
              account,
              checked: pickedSet.has(row.talker),
              locked: !pickedSet.has(row.talker) && picked.length >= MAX_PICK,
              statsState,
              detail: detail === row.talker,
              now,
              actions,
            })),
            rows.length > shown.length
              ? h('button', { type: 'button', className: 'wl-xp2-more', 'data-action': 'more-rows', onClick: () => actions.moreRows?.() }, `显示更多（还有 ${rows.length - shown.length} 个）`)
              : null)),
    !loading && statsState === 'loading'
      ? h('div', { className: 'wl-xp2-stats', role: 'status' }, h('span', { className: 'wl-xp2-dot' }), '正在统计会话消息…')
      : null,
    !loading && statsState === 'error'
      ? h('div', { className: 'wl-xp2-stats', 'data-tone': 'bad', role: 'status' }, `消息统计没读出来：${stats.error || '未知原因'}，可点右上角刷新重试。`)
      : null,
    !loading && statsState === 'ready' && stats.partial
      ? h('div', { className: 'wl-xp2-stats', role: 'status' }, '部分会话的消息没能完整统计，数字可能偏少。')
      : null)
}
