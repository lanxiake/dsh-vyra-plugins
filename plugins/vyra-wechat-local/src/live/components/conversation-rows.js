// 列表行的**共用外观**：头像、显示名、列表行。
//
// 为什么这几样单独拎出来、而「会话列表」与「通讯录列表」各留一份：
//
//   - 它们的**数据**不一样：会话行读 `sessions.list`（未读点、最后一条、时间），
//     通讯录行读 `contacts.list`（分类、群人数、回复策略档位）。硬塞进一个组件，
//     每一项都要 `kind === 'conv' ? … : …`，读起来比两段直白的代码还长。
//   - 它们的**行为**也不一样：点会话是「在旁边看消息」，点联系人是「弹出明细面板」。
//   - 但「头像长什么样、没名字时叫『未命名』、一行怎么排」必须**一模一样**——
//     两页各画一遍头像，就会出现两种尺寸的圆角块。所以那几样在这个文件里。
//
// `displayName` / `Avatar` 的规矩直接搬自聊天页（行为未改）：
//   1. **`name` 可能就是 wxid**：侧车拿不到名字时回落成 `talker`，把 id 当名字显示，
//      用户看到的是「wxid_abc123」——那是标识不是人名。换成「未命名」，id 留在 `title` 里。
//   2. **头像统一由 `./avatar.js` 画**（真头像 + 首字块降级都在那里）。这个文件里的
//      `Avatar` 只是保留旧签名（`name` / `talker`）的转发层——五个兄弟页还在用它。
import { h } from '../react.js'
import { Avatar as BaseAvatar, avatarUrl } from './avatar.js'

/** 群会话 id 的后缀（与 `lib/live/data.js`、`stats.js`、`contacts.js` 一致）。 */
export const GROUP_SUFFIX = '@chatroom'

/** 是不是群（按会话 id 后缀判断——显示名可能是任何东西）。 */
export const isGroupTalker = (talker) => String(talker ?? '').endsWith(GROUP_SUFFIX)

/**
 * 一行的显示名。`name` 为空、或就是 `talker`（wxid）时给「未命名」。
 * @param {{ name?: string, talker?: string }} row
 */
export const displayName = (row) => (row?.name && row.name !== row.talker ? row.name : '未命名')

/**
 * 头像（旧签名，转发给 `./avatar.js` 的 `Avatar`）。
 *
 * 保留这个函数是因为五个兄弟页（通讯录 / 导出 / 足迹 / 年报 / AI）按 `Avatar({ name, talker })`
 * **直接调用**它并把它当孩子塞进 `ListRow`。新组件是函数组件，`h(Avatar, …)` 与直接调用
 * 两种用法都成立，所以这里只做参数适配，不再各画一份。
 *
 * @param {object} props
 * @param {string} [props.name] 用来取首字的名字（「未命名」时调用方传 wxid，至少不空）
 * @param {string} [props.talker] 会话 id（决定真头像 URL；群用方一点的角）
 * @param {string} [props.account] 账号（多开时同一 talker 在两个号里头像不同）
 * @param {number} [props.size] 像素尺寸；不给就用样式里的默认（32px）
 * @param {string} [props.className] 追加类名
 */
export function Avatar({ name, talker, account, size, className = '' }) {
  return h(BaseAvatar, {
    name: name || talker,
    src: avatarUrl({ account, talker }),
    ...(size === undefined ? {} : { size }),
    shape: isGroupTalker(talker) ? 'square' : 'rounded',
    className,
  })
}

/**
 * 名字在界面上显示什么：`{ text, title }`。
 *
 * `title` 给悬停用——「未命名」时把 wxid 带上，否则用真名字（与聊天页一致）。
 * @param {{ name?: string, talker?: string }} row
 */
export function nameOfRow(row) {
  const name = displayName(row)
  const title = name === '未命名' ? `${name}（${row?.talker ?? ''}）` : String(row?.name ?? '')
  return { text: name, title }
}

/**
 * 列表里的一行：头像 + 主区（调用方自己画）+ 可选的尾随控件（调用方自己给）。
 *
 * **尾随控件是独立的兄弟节点，不是整行按钮的一部分**：通讯录页的行尾是「回复策略」的档位，
 * 会话页的行尾是未读点。把可点控件嵌在按钮里是无效 HTML（浏览器会拆开，点档位变成点会话）；
 * 所以整行是一个 `div[data-talker]`，主区（头像与文字）才是那个按钮。
 *
 * `role` **由调用方给**（缺省不给）：这同一个组件既服务 `role="listbox"` 里的会话行
 * （`option`），也服务通讯录里按字母分组的列表。写死一个 `option` 会让不认识的读者
 * （屏幕阅读器）把没有 listbox 的容器当成坏的列表框。
 *
 * @param {object} props
 * @param {string} props.talker 会话 id（`data-talker`，冒烟测试与跳转都靠它找行）
 * @param {boolean} props.selected
 * @param {() => void} props.onSelect 点了这一行的主区
 * @param {string} props.title 悬停显示的名字 / id
 * @param {Node} props.avatar 头像（`h(Avatar, …)`）
 * @param {Node} props.body 主区内容（名字、预览、人数…）
 * @param {Node} [props.trailing] 尾随控件（不与主区并进按钮）
 * @param {'option'|'listitem'|undefined} [props.role] 容器角色（由调用方按容器决定）
 */
export function ListRow({ talker, selected, onSelect, title, avatar, body, trailing, role }) {
  return h('div', {
    className: 'wl-row',
    'data-talker': talker,
    'data-selected': selected ? 'true' : undefined,
    role,
    'aria-selected': role === 'option' ? Boolean(selected) : undefined,
  },
    h('button', {
      type: 'button',
      className: 'wl-conv',
      title,
      onClick: () => onSelect(),
    }, avatar, body),
    // 尾随控件放在它**自己的一格**里：`<button>` 里嵌 `<button>` 是无效 HTML（浏览器会拆开，
    // 点档位会变成点会话），所以它是与主按钮并列的兄弟节点。
    trailing ? h('span', { className: 'wl-row-trailing' }, trailing) : null)
}
