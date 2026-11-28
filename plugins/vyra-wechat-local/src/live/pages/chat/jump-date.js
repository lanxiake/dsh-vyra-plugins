// 「跳到某一天」：**没有「之后」的光标，就用「那天之后的窗口」往回取**。
//
// 侧车 `read_history` 只认 `before_ts`（`create_time < ?`，严格小于），没有「从某刻往后读」的
// 入口。所以这里不能「直接跳到那天」，只能：
//
//   1. 把选中那一天换算成东八区的 0 点与**次日 0 点**（`lib/live/chat-ops.js` 的 `jumpWindow`）；
//   2. 用 `before_ts = 次日 0 点` 取一页——页首就是那天（或之后）**最早**的几条；
//   3. 在页里找第一条 `time >= 那天 0 点` 的消息（`firstAtOrAfter`），带 `localId`，
//      页面据此在消息流里**滚到那一条并亮一下**。
//
// ## 为什么是「往回一页」而不是「一直翻到那天」
//
// 侧车的 `cursor` 是「这一页最老一条的 ts」，用它当 `before_ts` 再取，就是更早的一页。
// 于是「跳到很远的过去」在理论上要翻很多页；而**用户一天之内最想跳的，是最近的某天**。
// 所以策略是：先取 `before_ts = 次日 0 点` 的一页（通常一步到位）；如果这一页整个落在目标
// 之前（说明那天附近确实没有消息，页首比目标还早），就拿 `cursor` 继续往前翻，**最多
// `JUMP_MAX_PAGES` 页**，然后如实说「往前找了 N 页没找到」。不无限翻：那会把侧车拖死，
// 而且翻到几百页之后用户早就等不及了。
//
// 失败一律抛（`LiveError` / `bad_args`）：跳日期失败**不能**表现成「那天没有消息」。
import { firstAtOrAfter, jumpWindow, JUMP_MAX_PAGES, JUMP_PAGE_SIZE } from '../../../../lib/live/chat-ops.js'
import { history } from '../../api.js'

/**
 * 在某个会话里定位某一天的第一条消息。
 *
 * @param {string} account
 * @param {string} talker
 * @param {string} day `'YYYY-MM-DD'`
 * @param {{ signal?: AbortSignal }} [options]
 * @returns {Promise<{
 *   day: string, start: number, before: number,
 *   found: { time: number, localId: number } | null,
 *   pages: number, exhausted: boolean,
 *   messages: Array<object>, cursor: number | null, hasMore: boolean,
 * }>}
 *   `found` 为空时 `exhausted: true` 表示「翻到上限都没找到」（而不是「那天真没有」）——
 *   两者在页面上是两句话。
 */
export async function jumpToDay(account, talker, day, { signal } = {}) {
  const { start, before } = jumpWindow(day)
  let cursor = before
  let pages = 0
  // 最近取到的那一页：定位失败时也交回去，页面至少能显示「我从哪天开始找的」。
  let last = null
  while (pages < JUMP_MAX_PAGES) {
    pages += 1
    const page = await history(account, talker, { beforeTs: cursor, limit: JUMP_PAGE_SIZE }, { signal })
    last = page
    const found = firstAtOrAfter(page.messages, start)
    if (found) {
      return {
        day,
        start,
        before,
        found,
        pages,
        exhausted: false,
        messages: page.messages,
        cursor: page.cursor,
        hasMore: page.hasMore,
      }
    }
    // 这一页里有消息但不早于目标 ⇒ 更早的还在下一页里；没有更早的就到此为止
    //（`cursor === null` 时 `hasMore` 不可信，同样算到底）。
    if (!page.hasMore || page.cursor === null) {
      return {
        day,
        start,
        before,
        found: null,
        pages,
        exhausted: false,
        messages: page.messages,
        cursor: page.cursor,
        hasMore: page.hasMore,
      }
    }
    cursor = page.cursor
  }
  return {
    day,
    start,
    before,
    found: null,
    pages,
    exhausted: true,
    messages: last?.messages ?? [],
    cursor: last?.cursor ?? null,
    hasMore: last?.hasMore ?? false,
  }
}

/**
 * 定位结果 → 一句给用户的话。
 *
 * 三种结局分开说：
 *   - 找到：`found`，页面直接滚过去（不额外弹话）；
 *   - 那天之前就没有了：`这份聊天记录里，{day} 之前没有消息了`；
 *   - 翻到上限还没找到：如实说「翻了 N 页没找到」——**不能**说「那天没有消息」，
 *     因为我们只翻了 N 页，没翻完。
 *
 * @param {Awaited<ReturnType<typeof jumpToDay>>} result
 * @param {(seconds: number) => string} dayLabelOf 把 unix 秒渲染成日期（页面传 `dayLabel`）
 */
export function describeJump(result, dayLabelOf) {
  if (!result) return ''
  if (result.found) return ''
  const label = typeof dayLabelOf === 'function' ? dayLabelOf(result.start) : result.day
  if (result.exhausted) {
    return `往前翻了 ${result.pages} 页，还没找到 ${label} 的消息（更早的记录可能还在，再选一天试试）`
  }
  return `这份聊天记录里，${label} 之前没有消息了`
}
