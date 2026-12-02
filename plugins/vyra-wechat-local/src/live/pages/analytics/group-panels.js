// 群聊分析：六张卡片点开之后的内容面板。
//
// ## 每个面板画什么、数据从哪来
//
//   members  群成员查看         通讯录成员数 + 本群发言者清单（不用 stats）
//   messages 成员消息筛选与导出  跳到聊天页并带上 talker
//   detail   群成员详细分析      topContacts + byType 两段
//   rank     群聊发言排行        topContacts 横向条
//   hours    群聊活跃时段        byHour 24 列柱图
//   media    媒体内容统计        byType 占比条
//
// ## 一条纪律
//
// `live_stats` 的 `topContacts` 是**发言者**（`real_sender_id` 反解出的名字），
// 不是群成员表。两者不是一回事：群里不说话的成员不在里面。
// 所以「发言排行」的说法是"发言最多的人"，不是"成员排行"——**不混这两个概念**。
import { h } from '../../react.js'
import { Avatar } from '../../components/conversation-rows.js'

/** 微信消息类型的显示名（与 `lib/live/media.js` 同一套口径）。 */
const TYPE_LABELS = {
  1: '文本',
  3: '图片',
  34: '语音',
  42: '名片',
  43: '视频',
  47: '表情',
  48: '位置',
  49: '链接 / 文件',
  50: '音视频通话',
  10000: '系统消息',
  10002: '撤回',
}

function typeLabel(key) {
  const code = Number(String(key).replace(/[^\d]/g, ''))
  return TYPE_LABELS[code] ?? `类型 ${key}`
}

/** 一个面板的外壳：标题 + 内容 + 关闭。 */
function Panel({ title, note, onClose, children }) {
  return h('section', { className: 'wl-ga-panel' },
    h('header', { className: 'wl-ga-panel-head' },
      h('h3', { className: 'wl-ga-panel-title' }, title),
      h('button', {
        type: 'button',
        className: 'wl-ga-panel-close',
        'aria-label': '收起',
        onClick: onClose,
      }, '收起')),
    note ? h('p', { className: 'wl-ga-panel-note' }, note) : null,
    children)
}

/** 横向条（发言排行 / 媒体类型都用它）：一根 bars + 数字。 */
function BarRow({ label, value, max, tone, suffix = '' }) {
  const share = max > 0 ? Math.max(2, Math.round((value / max) * 100)) : 2
  return h('div', { className: 'wl-ga-bar-row', 'data-tone': String(tone) },
    h('span', { className: 'wl-ga-bar-label', title: label }, label),
    h('span', { className: 'wl-ga-bar-track' },
      h('span', { className: 'wl-ga-bar-fill', style: { width: `${share}%` } })),
    h('span', { className: 'wl-ga-bar-value' }, `${value}${suffix}`))
}

/**
 * 成员清单（`members`）。
 *
 * 数据分两块：**成员总数**来自通讯录（`memberCount`），
 * **发言者**来自 `stats.topContacts`。两块都对，但含义不同，分开说。
 */
export function MembersPanel({ group, stats, onClose }) {
  const speakers = Array.isArray(stats?.topContacts) ? stats.topContacts : []
  return h(Panel, {
    title: '群成员查看',
    note: group?.memberCountKnown && group.memberCount > 0
      ? `这个群有 ${group.memberCount} 位成员。下面是最近发言的人。`
      : '这个群的成员总数读不到；下面是最近发言的人。',
    onClose,
  },
  speakers.length === 0
    ? h('p', { className: 'wl-ga-panel-empty' }, '这段时间没有人发言。')
    : h('div', { className: 'wl-ga-people' },
      ...speakers.map((row, index) => h('div', {
        key: `${row.talker ?? row.name}-${index}`,
        className: 'wl-ga-person',
      },
      h(Avatar, {
        account: stats?.account,
        talker: row.talker,
        name: row.name,
        size: 32,
        className: 'wl-ga-person-avatar',
      }),
      h('span', { className: 'wl-ga-person-name' }, row.name || row.talker || '（未知成员）'),
      h('span', { className: 'wl-ga-person-count' }, `${row.count ?? 0} 条`)))))
}

/** 群成员详细分析（`detail`）：谁说了多少 + 说了什么类型。 */
export function DetailPanel({ stats, onClose }) {
  const speakers = Array.isArray(stats?.topContacts) ? stats.topContacts : []
  const types = stats?.byType && typeof stats.byType === 'object' ? stats.byType : {}
  const typeRows = Object.entries(types)
    .map(([key, count]) => ({ label: typeLabel(key), count: Number(count) || 0 }))
    .filter((row) => row.count > 0)
    .sort((a, b) => b.count - a.count)
  const maxSpeaker = speakers.reduce((max, row) => Math.max(max, Number(row.count) || 0), 0)
  const maxType = typeRows.reduce((max, row) => Math.max(max, row.count), 0)

  return h(Panel, {
    title: '群成员详细分析',
    note: `近 30 天这个群共 ${stats?.total ?? '—'} 条消息，${stats?.mine ?? 0} 条是你发的。`,
    onClose,
  },
  h('div', { className: 'wl-ga-detail-grid' },
    h('div', { className: 'wl-ga-detail-block' },
      h('h4', { className: 'wl-ga-detail-title' }, '发言最多的人'),
      speakers.length === 0
        ? h('p', { className: 'wl-ga-panel-empty' }, '这段时间没有人发言。')
        : h('div', { className: 'wl-ga-bars' },
          ...speakers.slice(0, 8).map((row, index) => h(BarRow, {
            key: `${row.talker ?? row.name}-${index}`,
            label: row.name || row.talker || '（未知）',
            value: Number(row.count) || 0,
            max: maxSpeaker,
            tone: (index % 6) + 1,
            suffix: ' 条',
          })))),
    h('div', { className: 'wl-ga-detail-block' },
      h('h4', { className: 'wl-ga-detail-title' }, '消息类型'),
      typeRows.length === 0
        ? h('p', { className: 'wl-ga-panel-empty' }, '没有可统计的消息。')
        : h('div', { className: 'wl-ga-bars' },
          ...typeRows.map((row, index) => h(BarRow, {
            key: row.label,
            label: row.label,
            value: row.count,
            max: maxType,
            tone: (index % 6) + 1,
            suffix: ' 条',
          }))))))
}

/** 群聊发言排行（`rank`）：横向条，第一名最长。 */
export function RankPanel({ stats, onClose }) {
  const speakers = Array.isArray(stats?.topContacts) ? stats.topContacts : []
  const max = speakers.reduce((best, row) => Math.max(best, Number(row.count) || 0), 0)
  return h(Panel, {
    title: '群聊发言排行',
    note: '按这段时间的发言条数排；不说话的成员不在榜上。',
    onClose,
  },
  speakers.length === 0
    ? h('p', { className: 'wl-ga-panel-empty' }, '这段时间没有人发言。')
    : h('div', { className: 'wl-ga-bars' },
      ...speakers.map((row, index) => h(BarRow, {
        key: `${row.talker ?? row.name}-${index}`,
        label: row.name || row.talker || '（未知）',
        value: Number(row.count) || 0,
        max,
        tone: (index % 6) + 1,
        suffix: ' 条',
      }))))
}

/** 群聊活跃时段（`hours`）：24 列柱图。 */
export function HoursPanel({ stats, onClose }) {
  const hours = Array.isArray(stats?.byHour) ? stats.byHour.map((n) => Number(n) || 0) : []
  const max = hours.reduce((best, n) => Math.max(best, n), 0)
  // 找出最活跃的那个小时——截图里那种"峰值"信息，比 24 根等高的柱子有用得多。
  const peak = hours.indexOf(max)
  return h(Panel, {
    title: '群聊活跃时段',
    note: max > 0
      ? `最活跃是 ${String(peak).padStart(2, '0')}:00 这一小时（${max} 条）。`
      : '这段时间没有消息。',
    onClose,
  },
  hours.length === 0
    ? h('p', { className: 'wl-ga-panel-empty' }, '没有可统计的消息。')
    : h('div', { className: 'wl-ga-hours' },
      h('div', { className: 'wl-ga-hours-chart' },
        ...hours.map((count, hour) => h('span', {
          key: hour,
          className: 'wl-ga-hour',
          'data-peak': hour === peak && max > 0 ? 'true' : undefined,
          title: `${String(hour).padStart(2, '0')}:00 · ${count} 条`,
        }, h('span', {
          className: 'wl-ga-hour-bar',
          style: { height: max > 0 ? `${Math.max(2, Math.round((count / max) * 100))}%` : '2px' },
        })))),
      h('div', { className: 'wl-ga-hours-axis' },
        ...[0, 6, 12, 18, 23].map((hour) => h('span', { key: hour }, `${String(hour).padStart(2, '0')}`)))))
}

/** 媒体内容统计（`media`）：类型占比 + 每条一根。 */
export function MediaPanel({ stats, onClose }) {
  const types = stats?.byType && typeof stats.byType === 'object' ? stats.byType : {}
  const rows = Object.entries(types)
    .map(([key, count]) => ({ label: typeLabel(key), count: Number(count) || 0 }))
    .filter((row) => row.count > 0)
    .sort((a, b) => b.count - a.count)
  const total = rows.reduce((sum, row) => sum + row.count, 0)
  const max = rows.reduce((best, row) => Math.max(best, row.count), 0)
  return h(Panel, {
    title: '媒体内容统计',
    note: total > 0 ? `共 ${total} 条，分 ${rows.length} 类。` : '没有可统计的消息。',
    onClose,
  },
  rows.length === 0
    ? h('p', { className: 'wl-ga-panel-empty' }, '没有可统计的消息。')
    : h('div', { className: 'wl-ga-bars' },
      ...rows.map((row, index) => h(BarRow, {
        key: row.label,
        label: `${row.label} ${total > 0 ? Math.round((row.count / total) * 100) : 0}%`,
        value: row.count,
        max,
        tone: (index % 6) + 1,
        suffix: ' 条',
      }))))
}

/** 成员消息筛选与导出（`messages`）：跳到聊天页。 */
export function MessagesPanel({ group, onJump, onClose }) {
  return h(Panel, {
    title: '成员消息筛选与导出',
    note: '这个群的完整消息在「聊天」页；导出走「导出」页。',
    onClose,
  },
  h('div', { className: 'wl-ga-actions' },
    h('button', {
      type: 'button',
      className: 'wl-button-primary',
      onClick: () => onJump?.(group?.talker),
    }, '打开这个群的聊天'),
    h('button', {
      type: 'button',
      className: 'wl-button',
      onClick: () => onJump?.(group?.talker, 'export'),
    }, '去导出页')))
}