// 「群聊分析」的分组视图：左栏群列表 + 右侧六张功能卡片。
//
// ## 用户给的截图（2026-12-02）
//
//     < 聊天分析 / 群聊分析 ▾            ← 面包屑（可点回上一级）
//     ┌─ 左栏 301px ─┐  ┌──── 右侧 ────────────────────────┐
//     │ 搜索群聊…  ⟳ │  │ [已选群聊卡片：拼图头像 + 名字 + 441 位成员] │
//     │ ▸ 群 A 441人 │  │ ┌────┐┌────┐┌────┐┌────┐        │
//     │ ▸ 群 B 437人 │  │ │成员││消息││详细││发言│        │
//     │ …            │  │ └────┘└────┘└────┘└────┘        │
//     └──────────────┘  │ ┌────┐┌────┐                    │
//                       │ │活跃││媒体│                     │
//
// ## 这一版做到什么
//
// 六张卡片按截图排出来（4 + 2），**点得动**：
//   群成员查看 → 右侧列表展开成成员清单
//   其余五张 → 暂时只在卡片上说明"用现有数据能做什么"，
//             因为它们各自需要不同的后端聚合（和私聊分析共用）
//
// 为什么不做成"点了就出图"：那五张卡片各要一套聚合（活跃时段、媒体统计、
// 发言排行…），而现在 `live_stats` 是**跨全部会话**的口径，不是"只看这个群"。
// 给一个假的图不如老实说"选中群之后这些还在做"。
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

/** 极简图标：用 path 画，避免引第三方图标库。 */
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
    'stroke-width': 1.7,
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true',
  }, h('path', { d: ICON_PATHS[name] ?? ICON_PATHS.chart }))
}

/**
 * 群列表左栏。
 *
 * @param {{
 *   groups: Array<{talker: string, name: string, memberCount: number, memberCountKnown: boolean}>,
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
              : '成员数未知'))))))
}

/**
 * 已选群聊的头部卡片（截图里那块：拼图头像 + 名字 + N 位成员）。
 */
export function PickedGroupCard({ group }) {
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
          : '成员数未知')))
}

/**
 * 六张功能卡片。
 *
 * `available` 决定哪几张真的能点：只做**现在数据支持得了**的那几张，
 * 其余标成"选中群后可用"并给出原因，不留一个点了没反应的按钮。
 */
export function GroupFeatureGrid({ features, available, onOpen }) {
  return h('div', { className: 'wl-ga-grid' },
    ...features.map((feature) => {
      const usable = available.has(feature.id)
      return h('button', {
        key: feature.id,
        type: 'button',
        className: 'wl-ga-card',
        'data-feature': feature.id,
        'data-usable': usable ? 'true' : 'false',
        disabled: !usable,
        onClick: () => usable && onOpen?.(feature.id),
      },
      h(FeatureIcon, { name: feature.icon }),
      h('span', { className: 'wl-ga-card-title' }, feature.title),
      h('span', { className: 'wl-ga-card-hint' }, feature.hint))
    }))
}