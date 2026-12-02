// 「群聊分析」：左栏群列表 + 右侧六张**真的能用**的功能卡片。
//
// ## 数据来源（2026-12-02 打通）
//
// 六张卡片全部落在 `analytics.group`（→ 侧车 `live_stats` 的 `only` 参数）上，
// 也就是「只看这一个群」的口径：
//
//   群成员查看        通讯录里的成员（memberCount）+ 本群发言者清单
//   成员消息筛选与导出 跳到「聊天」页，带上 talker
//   群成员详细分析    topContacts（谁说了多少）+ byType（说了什么类型）
//   群聊发言排行      topContacts 按条数排序（就是这个群的成员发言量）
//   群聊活跃时段      byHour 24 小时柱状图
//   媒体内容统计      byType 类型占比
//
// 上一版这五张是 `disabled` 的——因为当时 `live_stats` 只有全库口径，
// 给它画"这个群"的图等于编数据。现在有了 `only`，它们才真的能画。
import { h } from '../../react.js'
import { Avatar } from '../../components/conversation-rows.js'

/** 六张功能卡片（顺序与截图一致）。 */
export const GROUP_FEATURES = Object.freeze([
  { id: 'members', title: '群成员查看', hint: '查看群成员列表和基础资料', icon: 'users' },
  { id: 'messages', title: '成员消息筛选与导出', hint: '按成员查看群聊消息，并支持导出当前成员记录', icon: 'message' },
  { id: 'detail', title: '群成员详细分析', hint: '针对群聊内某一用户的群聊记录进行详细分析，如发信数量、活跃周期等', icon: 'chart' },
  { id: 'rank', title: '群聊发言排行', hint: '统计成员发言数量排行', icon: 'bar' },
  { id: 'hours', title: '群聊活跃时段', hint: '查看全天活跃时间分布', icon: 'clock' },
  { id: 'media', title: '媒体内容统计', hint: '统计文本、图片、语音等类型', icon: 'image' },
])

/** 极简图标（内联 SVG，不引第三方图标库）。 */
const ICON_PATHS = {
  users: 'M6 8a3 3 0 1 0 6 0 3 3 0 0 0-6 0Zm10 0a2.5 2.5 0 1 0 5 0 2.5 2.5 0 0 0-5 0ZM2 19c0-3 3-5 7-5s7 2 7 5M17 14c2.5 0 5 1.4 5 4',
  message: 'M4 5h16v11H9l-4 3v-3H4z',
  chart: 'M12 3a9 9 0 1 0 9 9h-9z',
  bar: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
  clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zm0 4v5l4 2',
  image: 'M3 5h18v14H3zM3 15l5-5 4 4 3-3 6 6',
}

/** 一个图标（内联 SVG）。 */
export function FeatureIcon({ name }) {
  return h('svg', {
    className: 'wl-ga-icon',
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': 1.8,
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true',
  }, h('path', { d: ICON_PATHS[name] ?? ICON_PATHS.chart }))
}

/** 把 Unix 秒说成"多久以前"（群列表那一行右侧）。 */
function agoText(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return ''
  const diff = Math.floor(Date.now() / 1000) - seconds
  if (diff < 60) return '刚刚'
  if (diff < 3600) return `${Math.floor(diff / 60)} 分钟前`
  if (diff < 86400) return `${Math.floor(diff / 3600)} 小时前`
  if (diff < 86400 * 30) return `${Math.floor(diff / 86400)} 天前`
  return `${Math.floor(diff / (86400 * 30))} 个月前`
}

/**
 * 群列表左栏。
 *
 * 排序由调用方给（按最近消息时间倒序）。这里只负责画，
 * 并把那个时间显出来——否则"按最近消息排"是看不出来的。
 *
 * @param {{
 *   groups: Array<{talker: string, name: string, memberCount: number,
 *                  memberCountKnown: boolean, lastAt: number}>,
 *   picked: string,
 *   query: string,
 *   onQuery: (text: string) => void,
 *   onPick: (talker: string) => void,
 *   onReload: () => void,
 *   loading: boolean,
 * }} props
 */
export function GroupListPane({ groups, picked, query, onQuery, onPick, onReload, loading }) {
  const keyword = String(query ?? '').trim().toLowerCase()
  const rows = keyword
    ? groups.filter((row) => String(row.name ?? '').toLowerCase().includes(keyword))
    : groups

  return h('div', { className: 'wl-ga-pane' },
    h('div', { className: 'wl-ga-search' },
      h('span', { className: 'wl-ga-search-icon', 'aria-hidden': 'true' }, '🔍'),
      h('input', {
        className: 'wl-ga-search-input',
        type: 'search',
        placeholder: '搜索群聊…',
        value: String(query ?? ''),
        onInput: (event) => onQuery(event.target.value),
      }),
      h('button', {
        type: 'button',
        className: 'wl-ga-reload',
        title: '重新读取群列表',
        'aria-label': '重新读取群列表',
        onClick: onReload,
      }, '↻')),

    rows.length === 0
      ? h('p', { className: 'wl-ga-empty' }, loading ? '正在读取群列表…' : (keyword ? '没有名字匹配的群' : '本机没有群'))
      : h('div', { className: 'wl-ga-list', role: 'listbox', 'aria-label': '群列表' },
        ...rows.map((row) => h('button', {
          key: row.talker,
          type: 'button',
          role: 'option',
          className: 'wl-ga-row',
          'aria-selected': row.talker === picked ? 'true' : 'false',
          'data-active': row.talker === picked ? 'true' : undefined,
          'data-talker': row.talker,
          onClick: () => onPick(row.talker),
        },
        h(Avatar, {
          talker: row.talker,
          name: row.name,
          size: 40,
          className: 'wl-ga-avatar',
        }),
        h('span', { className: 'wl-ga-row-main' },
          h('span', { className: 'wl-ga-row-name' }, row.name || row.talker),
          h('span', { className: 'wl-ga-row-sub' },
            // 成员数未知时**不猜**：说"成员数未知"，不给一个 0 或一个假数字。
            row.memberCountKnown && row.memberCount > 0
              ? `${row.memberCount} 位成员`
              : '成员数未知')),
        // 最后一条消息的时间（排序的依据）。从没聊过的不显示——留空比显示"0"干净。
        row.lastAt > 0
          ? h('span', { className: 'wl-ga-row-time' }, agoText(row.lastAt))
          : null))))
}

/** 已选群聊的头部卡片（截图里那块：拼图头像 + 名字 + N 位成员）。 */
export function PickedGroupCard({ group, summary }) {
  if (!group) {
    return h('div', { className: 'wl-ga-picked', 'data-empty': 'true' },
      h('p', { className: 'wl-ga-picked-hint' }, '从左边的列表里选一个群。'))
  }
  return h('div', { className: 'wl-ga-picked' },
    h(Avatar, {
      talker: group.talker,
      name: group.name,
      size: 64,
      className: 'wl-ga-picked-avatar',
    }),
    h('div', { className: 'wl-ga-picked-main' },
      h('span', { className: 'wl-ga-picked-label' }, '已选择群聊'),
      h('span', { className: 'wl-ga-picked-name' }, group.name || group.talker),
      h('span', { className: 'wl-ga-picked-sub' },
        group.memberCountKnown && group.memberCount > 0
          ? `${group.memberCount} 位成员`
          : '成员数未知')),
    summary
      ? h('div', { className: 'wl-ga-picked-stats' },
        h('div', { className: 'wl-ga-picked-stat' },
          h('span', { className: 'wl-ga-picked-stat-value' }, String(summary.total ?? '—')),
          h('span', { className: 'wl-ga-picked-stat-label' }, '近 30 天消息')),
        h('div', { className: 'wl-ga-picked-stat' },
          h('span', { className: 'wl-ga-picked-stat-value' }, String(summary.people ?? '—')),
          h('span', { className: 'wl-ga-picked-stat-label' }, '发言成员')))
      : null)
}

/**
 * 六张功能卡片。
 *
 * `active` 是当前展开的那张（点第二次收起）。
 * 全部可点——数据都从 `analytics.group` 来（见文件头）。
 */
export function GroupFeatureGrid({ features, active, onOpen, disabled }) {
  return h('div', { className: 'wl-ga-grid' },
    ...features.map((feature, index) => {
      const usable = !disabled
      const on = active === feature.id
      return h('button', {
        key: feature.id,
        type: 'button',
        className: 'wl-ga-card',
        'data-feature': feature.id,
        'data-tone': String((index % 6) + 1),
        'data-active': on ? 'true' : 'false',
        'aria-expanded': on ? 'true' : 'false',
        disabled: !usable,
        onClick: () => usable && onOpen?.(feature.id),
      },
      h(FeatureIcon, { name: feature.icon }),
      h('span', { className: 'wl-ga-card-title' }, feature.title),
      h('span', { className: 'wl-ga-card-hint' }, feature.hint))
    }))
}