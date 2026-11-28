// 微信 Live 的数据门户：**页面只认识 op 名**，不认识侧车的工具名。
//
// Host 侧 `lib/live/rpc.js` 的 op 表决定能力，这里只是给它一套有名字的包装：
//   `sessions(account)` / `history(account, talker, { beforeTs, limit })` /
//   `search(account, query, opts)` / `unread(account)` / `accounts()`。
//
// 为什么值得多这一层：op 名与参数形状只写一遍。页面里 `liveRpc('history.read', …)` 之间
// 一旦哪页把 `beforeTs` 写成 `before_ts`，Host 会把它当「没给」——又是一个无声的空页。
//
// **失败一律抛 `LiveError`**（`src/live/rpc.js` 的既有契约），不返回空数组。
import { liveRpc } from './rpc.js'

/**
 * 会话列表（`sessions.list`）。
 * @returns {Promise<Array<{talker: string, name: string, last: string, unread: number, ts: number}>>}
 */
export function sessions(account, { signal } = {}) {
  return liveRpc('sessions.list', { account }, { signal })
}

/**
 * 一页历史（`history.read`）。翻更早的一页传上一页的 `cursor`。
 * @returns {Promise<{talker: string, name: string, count: number,
 *   messages: Array<object>, cursor: number|null, hasMore: boolean}>}
 */
export function history(account, talker, { beforeTs, limit } = {}, { signal } = {}) {
  const args = { account, talker }
  if (beforeTs !== undefined && beforeTs !== null) args.beforeTs = beforeTs
  if (limit !== undefined && limit !== null) args.limit = limit
  return liveRpc('history.read', args, { signal })
}

/**
 * 检索（`search`）。
 * @returns {Promise<{keyword: string, count: number, offset: number, limit: number,
 *   scannedPerTalker: number|null, truncated: boolean, messages: Array<object>}>}
 */
export function search(account, query, opts = {}, { signal } = {}) {
  return liveRpc('search', { account, query, ...opts }, { signal })
}

/**
 * 未读会话（`unread.list`）。行形状与会话列表相同（`ts` 为 0）。
 * @returns {Promise<Array<{talker: string, name: string, last: string, unread: number, ts: number}>>}
 */
export function unread(account, { signal } = {}) {
  return liveRpc('unread.list', { account }, { signal })
}

/**
 * 本机微信账号清单（设置页的 `accounts` op，来自侧车 `list_accounts`）。
 *
 * 返回 `{ active, accounts: [{ wxid, dir, root, running, pid, hwnd, source }], instances }`。
 * 侧车不可用时它也会失败——但**选账号**这一件事不该被侧车的状态拖死：
 * 没有账号清单时页面显示「读不到账号」，而不是假装只有一个号。
 */
export function accounts({ signal } = {}) {
  return liveRpc('accounts', undefined, { signal })
}
