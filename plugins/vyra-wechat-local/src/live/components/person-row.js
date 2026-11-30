// 「一个人」的**唯一**画法：头像 + 名称（+ 可选副标题 / 右侧附加）。
//
// ## 为什么要有这个组件
//
// 用户在会议列表、通讯录、画像、批量生成、@ 提及、朋友圈、导出、足迹……这些地方
// 看到的是同一个东西：**头像 + 名字**。之前每一处都自己拼 `h(Avatar, …) + 名字 span`，
// 于是出现了三类反复发生的毛病：
//   1. 有的地方传 `talker`（出真图），有的地方只传 `name`（永远是首字块）；
//   2. 名字取错字段，画像页把 wxid 当名字显示；
//   3. 头像尺寸 / 圆角 / 间距各写一套，看起来不是同一个产品。
//
// 这里把「取名字」与「取头像」都收在一处：
//   - 名字：`name` → `displayName` → `remark` → `nickname` → `UNNAMED`（**绝不回落到 wxid**）；
//   - wxid 只在 `title`（悬停）与 `subtitle` 里出现，不当名字；
//   - 头像：给 `talker` 就出真图，取不到时组件自己退化成名字首字。
//
// 用法：
//   h(PersonRow, { talker, name, account, size: 40 })
//   h(PersonRow, { person: row, account, subtitle: '昨天', trailing: h(Badge) })
import { h } from '../react.js'
import { Avatar } from './avatar.js'
import { UNNAMED } from '../../../lib/live/sns.js'

/** 「没有名字」时的统一说法（与朋友圈、通讯录用同一个常量）。 */
export { UNNAMED }

const isText = (value) => typeof value === 'string' && value.trim() !== ''

/**
 * 从任意「人」形状里取显示名，**永不返回 wxid 当名字**。
 *
 * @param {object} person 可能是侧车的会话行、联系人行、画像行、@ 目标……
 * @returns {string}
 */
export function personName(person) {
  if (!person || typeof person !== 'object') return UNNAMED
  for (const key of ['name', 'displayName', 'remark', 'nickname', 'title']) {
    if (isText(person[key])) return person[key].trim()
  }
  // `self` 那份画像没有名字字段，但语义上是「我」。
  if (person.scope === 'self') return '我'
  return UNNAMED
}

/**
 * 从任意「人」形状里取会话 id（头像要用它）。
 *
 * 画像的 `self` 用当前账号的 wxid（那份头像就是本机账号自己的）。
 */
export function personTalker(person, account) {
  if (!person || typeof person !== 'object') return null
  if (person.scope === 'self') return account ?? null
  for (const key of ['talker', 'username', 'wxid', 'scope']) {
    if (isText(person[key])) return person[key].trim()
  }
  return null
}

/**
 * 头像 + 名称。
 *
 * @param {object} props
 * @param {object} [props.person] 直接给一整行数据（会用它取名字与 session id）
 * @param {string} [props.talker] 会话 id（不给就从 `person` 推）
 * @param {string} [props.name] 显示名（不给就从 `person` 推）
 * @param {string} [props.account] 当前账号（多开时头像按号取）
 * @param {number} [props.size] 头像边长，默认 36
 * @param {string} [props.subtitle] 名字下面那行小字
 * @param {*} [props.trailing] 右侧附加（未读点、档位胶囊、时间…）
 * @param {string} [props.className]
 * @param {boolean} [props.selected] 选中态（交给外层控制样式）
 */
export function PersonRow({
  person,
  talker,
  name,
  account,
  size = 36,
  subtitle = null,
  trailing = null,
  className = '',
  selected = false,
}) {
  const who = isText(name)
    ? name.trim()
    : (person ? personName(person) : UNNAMED)
  const id = isText(talker)
    ? talker.trim()
    : (person ? personTalker(person, account) : null)
  // 悬停时把 id 露出来：名字是「未命名」时用户仍能靠它认人。
  const title = id && id !== who ? `${who}（${id}）` : who

  return h('div', {
    className: `wl-person ${className}`.trim(),
    'data-talker': id ?? undefined,
    'data-selected': selected ? 'true' : undefined,
    title,
  },
    h(Avatar, {
      talker: id ?? undefined,
      account: account ?? undefined,
      name: who,
      size,
      shape: 'rounded',
      className: 'wl-person-avatar',
    }),
    h('span', { className: 'wl-person-main' },
      h('span', { className: 'wl-person-name' }, who),
      subtitle ? h('span', { className: 'wl-person-sub' }, subtitle) : null),
    trailing ? h('span', { className: 'wl-person-trailing' }, trailing) : null)
}