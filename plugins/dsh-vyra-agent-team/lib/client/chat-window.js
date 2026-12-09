/**
 * 对话列表的**窗口化**：默认只显示最近 N 条 + 一键回到最新（2026-12-09 用户要求）。
 *
 * ## 为什么要有它
 *
 * 群聊/私聊的消息是**全量**渲染的。一个跑过几十轮的团队，一次要画几百个气泡 ——
 * 打开面板就卡，而且用户第一眼想看的是"刚才说了什么"，不是"三天前说过什么"。
 *
 * 用户的原话：「查看历史消息时，支持一键回到最新消息。默认展示最新的 40 条消息」。
 *
 * ## 三条规则
 *
 * | 规则 | 理由 |
 * |---|---|
 * | 默认只给最近 40 条 | 打开就能用，不卡 |
 * | 往上翻一次多给 40 条 | 连续翻页的步长与默认一致，用户好预期 |
 * | 一旦"贴底"就恢复只显示 40 条 | 否则翻了几百条之后，那几百条会一直挂着直到重开面板 |
 *
 * 最后一条容易被忽略：它保证"回到最新"不只是滚动位置的问题，而是**真的把旧消息收起来**。
 * 否则列表只会越来越长，跟不分页没区别。
 *
 * ## 为什么用"条数"而不是"天数"
 *
 * 条数是**确定的**：同样操作永远得到同样结果，测试可断言。按天数切会让"今天刚跑过的团队"
 * 与"上周的团队"行为不一致，而用户只是想知道"能不能往上翻"。
 *
 * @module dsh-vyra-agent-team/client/chat-window
 */

/** 默认显示多少条（用户指定 40）。 */
export const CHAT_WINDOW = 40

const isRecord = (value) => value !== null && typeof value === 'object'

/**
 * 算出这次该显示哪一段。
 *
 * @param {object} input
 * @param {unknown[]} input.messages - 已按时间正序排好的消息。
 * @param {number} [input.limit] - 当前窗口条数（默认 {@link CHAT_WINDOW}）。
 * @param {number} [input.window] - 一页多少条（默认 {@link CHAT_WINDOW}）。
 * @returns {{
 *   visible: unknown[],
 *   hidden: number,
 *   hasMore: boolean,
 *   limit: number,
 * }}
 */
export function chatWindowOf(input) {
  // 显式挡 `null`：默认参数只对 `undefined` 生效，传 `null` 会在解构时抛。
  // 这个函数的调用方是渲染路径（快照没到、切换团队时可能是 null），抛一次就是整块面板白掉。
  const { messages, limit, window: page } = isRecord(input) ? input : {}
  const all = Array.isArray(messages) ? messages : []
  const pageSize = Number.isInteger(page) && page > 0 ? page : CHAT_WINDOW
  // limit 小于一页时按一页算：否则"再往上翻"一次变不出东西，按钮点了没反应。
  const current = Number.isInteger(limit) && limit > 0 ? Math.max(limit, pageSize) : pageSize
  const hidden = Math.max(0, all.length - current)
  return {
    visible: hidden === 0 ? all : all.slice(hidden),
    hidden,
    hasMore: hidden > 0,
    limit: current,
  }
}

/**
 * "再往上翻一页"之后的 limit。
 *
 * @param {number} limit
 * @param {number} [page] - 一页多少条。
 * @returns {number}
 */
export function moreChatWindow(limit, page) {
  const pageSize = Number.isInteger(page) && page > 0 ? page : CHAT_WINDOW
  const current = Number.isInteger(limit) && limit > 0 ? limit : pageSize
  return current + pageSize
}

/**
 * 判断"当前是否贴底"（= 用户看到的就是最新一条）。
 *
 * ## 为什么不能只靠滚动位置
 *
 * 贴底之后要把窗口**收回到默认 40 条**。判据必须同时满足两条：
 *
 * 1. 滚动条到底（`scrollBottom` 与 `scrollHeight - clientHeight` 的差在一个阈值内）；
 * 2. 没有"正在往上翻"的意图（`pinnedToLatest !== false`）。
 *
 * 只看第 1 条会在"内容还没渲染完、scrollHeight 暂时偏小"时误判，把用户刚翻上去的历史
 * 又收起来 —— 那是最容易让人烦的一类抖动。
 *
 * @param {object} input
 * @param {number} input.scrollTop
 * @param {number} input.scrollHeight
 * @param {number} input.clientHeight
 * @param {number} [input.slack] - 容差（像素），默认 24。
 * @returns {boolean}
 */
export function isNearBottom(input) {
  const { scrollTop, scrollHeight, clientHeight, slack } = isRecord(input) ? input : {}
  if (![scrollTop, scrollHeight, clientHeight].every((n) => Number.isFinite(n))) return false
  const tolerance = Number.isFinite(slack) && slack >= 0 ? slack : 24
  return scrollHeight - clientHeight - scrollTop <= tolerance
}

/**
 * 一条消息能不能被"定位"（当作跳转锚点）。
 *
 * ## 什么样的消息值得定位
 *
 * 只有**用户自己发的**。理由：用户想回去看的是"我当时说的那句话"，而不是模型的几百个字。
 * 把每条 Bot 消息都做成锚点，定位组件的列表会变成另一份聊天记录，反而更难找。
 *
 * 系统行（`kind === 'system'`）与状态条不是消息，不做锚点。
 *
 * @param {unknown} message
 * @returns {boolean}
 */
export function isLocatable(message) {
  if (!isRecord(message)) return false
  if (message.kind === 'system') return false
  if (message.activity === true) return false
  return message.own === true && typeof message.text === 'string' && message.text.trim() !== ''
}

/**
 * 从消息列表里挑出**可定位的用户消息**（按时间正序）。
 *
 * @param {unknown[]} messages
 * @returns {Array<{ id: string, text: string, who: string, short: string }>}
 */
export function locatorEntries(messages) {
  return (Array.isArray(messages) ? messages : [])
    .filter((message) => isLocatable(message))
    .map((message) => {
      const text = String(message.text)
      return {
        id: String(message.id ?? ''),
        text,
        who: typeof message.who === 'string' ? message.who : '',
        // 一行摘要：定位列表里每项只占一行，太长会挤掉别的消息。
        short: text.length <= 40 ? text : `${text.slice(0, 39)}…`,
      }
    })
    .filter((entry) => entry.id !== '')
}
