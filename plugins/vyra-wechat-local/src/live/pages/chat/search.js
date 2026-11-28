// 聊天里的检索：**一个关键词，两种范围**。
//
// ## 为什么不是两套实现
//
// 侧车 `search_messages` 本来就认两档：给 `talker` = 只搜这个会话，不给 = 搜所有会话。
// 页面这边只多一个「所有会话」的开关，参数交给 `lib/live/chat-ops.js` 的 `buildSearchArgs`
// 去拼（`talker` 没给就不出现、`offset` / `limit` 有缺省）——两处各写一份，
// 迟早会出现「页面以为在搜全部、请求里其实还带着旧 talker」。
//
// ## 三条不能踩的线
//
// 1. **空关键词不是「搜全部」**：侧车允许空关键词（= 匹配范围内全部消息），但那等于
//    「把整个库倒出来」，不是用户点了「搜索」能想到的事。`isSearchable` 把它拦在页面里。
// 2. **0 命中与「被截断」分开说**：侧车 `truncated: true` 表示「至少一个会话撞到了扫描上限」，
//    这时候 0 命中**不能**说成「没有找到」——那是「没扫到」。两句话必须不同。
// 3. **失败抛 `LiveError`**，由 `FailureReport` 显示；绝不渲染成一张空列表。
import { SEARCH_DEFAULT_LIMIT, buildSearchArgs, normalizeKeyword } from '../../../../lib/live/chat-ops.js'
import * as api from '../../api.js'

/** 结果里一条消息的预览长度：够看清上下文，又不至于把一条三万字的公告撑满整个结果列表。 */
const PREVIEW_MAX = 80

/** 关键词至少要有内容（纯空白不算）。 */
export function isSearchable(query) {
  return normalizeKeyword(query).length > 0
}

/**
 * 当前检索的范围：开关关了、或者没有选中的会话时，就只能是「所有会话」。
 * 这两件事在页面上是**同一回事**——没有会话可限定，就别假装在限定。
 *
 * @param {{ allConversations: boolean, talker: string | null }} state
 * @returns {{ scope: 'conversation' | 'all', talker?: string }}
 */
export function searchScope({ allConversations = false, talker = null } = {}) {
  if (allConversations || !talker) return { scope: 'all' }
  return { scope: 'conversation', talker }
}

/**
 * 发一次检索。参数怎么拼、范围怎么定，都走上面两个纯函数。
 *
 * @param {string} account
 * @param {string} query
 * @param {{ talker?: string, allConversations?: boolean, limit?: number, offset?: number }} [options]
 * @param {{ signal?: AbortSignal }} [rpc]
 * @returns {Promise<{keyword: string, count: number, offset: number, limit: number,
 *   truncated: boolean, scannedPerTalker: number | null, messages: Array<object>}>}
 */
export async function runSearch(account, query, options = {}, { signal } = {}) {
  const keyword = normalizeKeyword(query)
  if (!keyword) {
    // 页面已经用 `isSearchable` 拦过一次；这一层再拦是为了「谁也别用空关键词打侧车」。
    const err = new Error('先输入要搜的字')
    err.code = 'bad_args'
    throw err
  }
  const scope = searchScope(options)
  const args = buildSearchArgs(keyword, {
    ...(scope.talker ? { talker: scope.talker } : {}),
    limit: options.limit ?? SEARCH_DEFAULT_LIMIT,
    offset: options.offset ?? 0,
  })
  const answer = await api.search(account, args.keyword, {
    ...(args.talker ? { talker: args.talker } : {}),
    limit: args.limit,
    offset: args.offset,
  }, { signal })
  return { ...answer, scope: scope.scope }
}

/**
 * 一条命中 → 结果行要显示的那几个值。
 *
 * `talker` 取自消息本身（不限会话时每条都可能来自不同会话），`name` 是侧车给的会话显示名；
 * 拿不到名字就回落 `talker`——至少能对上号，不显示空白。
 *
 * @param {object} message 归一后的消息（`data.js` 的 `normalizeMessage`）
 * @param {(seconds: number) => string} when 把 ts 渲染成「3月4日 12:05」这类字
 */
export function resultRow(message, when) {
  const flat = String(message?.text ?? '').replace(/\s+/g, ' ').trim()
  return {
    talker: message?.talker ?? '',
    name: message?.name || message?.talker || '',
    localId: message?.localId ?? null,
    time: message?.time ?? 0,
    // 空正文（纯图片消息在 `text` 里其实是 `[图片 17KB]`，但归一失败时可能是空串）要有个占位。
    text: flat.length > PREVIEW_MAX ? `${flat.slice(0, PREVIEW_MAX)}…` : flat || '（没有文字）',
    when: typeof when === 'function' ? when(message?.time) : '',
  }
}

/**
 * 一次检索的结论 → 一句给用户的话（**只用于 0 命中**；有命中时页面直接列结果）。
 *
 * 把「被扫描上限截断」与「真没有」分开说，是 `search_messages` 的 `truncated` 存在的唯一理由。
 */
export function describeSearch(answer) {
  if (!answer) return ''
  if (answer.count > 0) return ''
  if (answer.truncated) {
    return '这个范围里最近的消息没搜到；更早的部分超过了扫描上限，没能全扫——换个更具体的词试试'
  }
  return '没有找到包含这个词的消息'
}

/** 结果多于一页时，还有多少条没显示。 */
export function hiddenCount(answer) {
  if (!answer || !Number.isFinite(answer.count)) return 0
  const shown = Number.isFinite(answer.messages?.length) ? answer.messages.length : 0
  return Math.max(0, answer.count - shown)
}
