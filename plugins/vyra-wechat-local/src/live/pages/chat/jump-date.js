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
// ## 跳的是很远的过去怎么办：窗口**翻倍**，不是一页一页爬
//
// 第一页（`before_ts = 次日 0 点`）里的消息**全都晚于**目标那天时，说明目标在更早的地方，
// 而这一页只覆盖了「最新到目标次日」之间的一小段。此时若拿 `cursor` 一页一页往回走，
// 一个消息很密的会话跳三年前就要爬几百页——用户看到的只是一个转圈的加载态。
//
// 所以这里按**窗口**走（`nextJumpWindow`）：每一轮把 `before_ts` 往回拉
// `JUMP_STEP_DAYS` 天、再下一轮翻倍（1、2、4、8…天）。请求数是对数级的：
//   距离 1 天 → 1 次；1 个月 → 约 5 次；3 年 → 约 11 次；
// 而每次取的仍然是「那一整段窗口里最新的 `JUMP_PAGE_SIZE` 条」——页首一定落在窗口内，
// 于是「窗口首次把目标那天圈进来」的那一轮就能命中（`firstAtOrAfter` 返回那天的第一条）。
//
// **上限**：`JUMP_MAX_PAGES` 轮之后停手；翻不动了（窗口被夹到目标那天 0 点、再往回也没有
// 更早的 page）也停手。两种都**只说**「从 `searchedFrom` 起往回翻了 N 次、没找到」——
// 不说「那天之前没有消息」：`hasMore:false` 只说明「这一页是最老的」，证明不了那一天
// 早于会话的开头（会话完全可能在那天才开始）。
//
// 失败一律抛（`LiveError` / `bad_args`）：跳日期失败**不能**表现成「那天没有消息」。
import * as api from '../../api.js'
import {
  JUMP_MAX_PAGES,
  JUMP_PAGE_SIZE,
  JUMP_STEP_DAYS,
  firstAtOrAfter,
  jumpWindow,
  nextJumpWindow,
} from '../../../../lib/live/chat-ops.js'

/** 一天的秒数（东八区没有夏令时，固定 86400）。 */
const DAY_SECONDS = 86_400

/** 没找到时，一句「搜过这么远」的收尾（`describeJump` 用它）。 */
function miss({ day, start, before, pages, exhausted, messages, cursor, hasMore, searchedFrom }) {
  return {
    day,
    start,
    before,
    found: null,
    pages,
    exhausted,
    // 最后一页整页都晚于目标：这一页**先前**没有任何一条能帮上忙，页面索性不换它。
    messages,
    cursor,
    hasMore,
    searchedFrom,
  }
}

/**
 * 在某个会话里定位某一天的第一条消息。
 *
 * @param {string} account
 * @param {string} talker
 * @param {string} day `'YYYY-MM-DD'`
 * @param {{
 *   signal?: AbortSignal,
 *   fetchPage?: (beforeTs: number, limit: number) => Promise<{messages: Array<object>, cursor: number|null, hasMore: boolean}>,
 * }} [options]
 *   `fetchPage` **只为测试而存在**：给一个假的分页器就能把「窗口怎么走、几次之内停」钉死，
 *   不必有侧车。生产路径（页面）**不传**它，走下面默认的 `api.history(...)`。
 * @returns {Promise<{
 *   day: string, start: number, before: number,
 *   found: { time: number, localId: number } | null,
 *   pages: number, exhausted: boolean, searchedFrom: number | null,
 *   messages: Array<object>, cursor: number | null, hasMore: boolean,
 * }>}
 *   `found` 为空时一律是「没找到」，只说「从 `searchedFrom` 起往回翻了几次」；
 *   `exhausted` 只区分「翻了 `JUMP_MAX_PAGES` 次（还剩更早的没看）」与「翻不动了」，
 *   两种都**不**声称「那天之前没有消息」（见 `describeJump`）。
 */
export async function jumpToDay(account, talker, day, { signal, fetchPage } = {}) {
  const { start, before } = jumpWindow(day)
  const page = typeof fetchPage === 'function'
    ? (beforeTs, limit) => fetchPage(beforeTs, limit)
    : (beforeTs, limit) => api.history(account, talker, { beforeTs, limit }, { signal })

  let window = before
  let stepDays = JUMP_STEP_DAYS
  // 已经确认「比这一页最老的那条还早」的最早时刻：没找到时用它告诉用户搜到了哪里。
  let searchedFrom = before
  // 那一天的结束（次日 0 点）。命中必须落在 `[start, dayEnd)` 里：`firstAtOrAfter` 只保证
  // 「>= start」，一页**全都晚于那天**时它也会返回页首（那其实不是那天的消息），
  // 所以必须再用 `dayEnd` 收住——否则「会话是那天之后才开始的」会被误报成「跳到了那天」。
  const dayEnd = start + DAY_SECONDS

  for (let pages = 1; pages <= JUMP_MAX_PAGES; pages += 1) {
    const result = await page(window, JUMP_PAGE_SIZE)
    const messages = Array.isArray(result?.messages) ? result.messages : []
    const found = firstAtOrAfter(messages, start)
    if (found && found.time < dayEnd) {
      return {
        day,
        start,
        before,
        found,
        pages,
        exhausted: false,
        searchedFrom,
        messages,
        cursor: result.cursor ?? null,
        hasMore: result.hasMore === true,
      }
    }
    // 这一页整页都晚于目标那天。第一轮（`window === before`）时页里什么都没有帮上忙；
    // 再往后，页里至少有一条「比窗口更老」的记录，可以作为下一轮的上界。
    const oldest = messages.length > 0 && Number.isFinite(messages[0].time) ? messages[0].time : null
    searchedFrom = Math.min(searchedFrom, oldest ?? window)
    // 取不到更早的了（空页 / `hasMore:false` / 没有 cursor）：**不再往回走**。
    // 但这**不等于**「那天之前没有消息」——见 `describeJump`：我们只能说「从 X 起往回翻了几次
    // 没找到」。`hasMore:false` 只说明「这一页是最老的」，不说明那一天早于会话的开头。
    const drained = messages.length === 0 || result.hasMore === false || result.cursor === null
    if (drained) {
      return miss({
        day,
        start,
        before,
        pages,
        exhausted: false,
        messages,
        cursor: result.cursor ?? null,
        hasMore: false,
        searchedFrom,
      })
    }
    // 下一轮：从「这一页最老的那条」再往回拉一个**翻倍的窗口**（1、2、4、8… 天）。
    const anchor = oldest ?? result.cursor
    const next = nextJumpWindow({ before: anchor, start, stepDays })
    stepDays *= 2
    // **必须比刚刚问过的那个窗口更早**，否则这一轮就是在**拿同一个问题问第二遍**。
    //
    // 注意要跟 `window`（这一轮实际请求的 `before_ts`）比，不是跟 `anchor` 比：窗口被夹在
    // `start + 1` 之后，`anchor`（页里最老那条）可能比 `window` 晚很多，于是
    // `next < anchor` 成立、却 `next >= window`——再请求一次拿到的还是同一页。实测过：
    // 一次跳转里 9 次请求的窗口一模一样，那不是「有界地搜」，是空转。
    //
    // 窗口翻不动了也说明「直到那天 0 点」都看过了：那天 0 点之后的第一条如果存在，
    // 早就该在已取回的页里被 `firstAtOrAfter` 选中。
    if (next >= window || anchor <= start + 1) {
      // 搜到头不是「撞上限」：不再有更早的窗口可问，所以 `exhausted: false`。
      return miss({
        day,
        start,
        before,
        pages,
        exhausted: false,
        messages,
        cursor: result.cursor ?? null,
        hasMore: false,
        searchedFrom,
      })
    }
    window = next
  }
  return miss({
    day,
    start,
    before,
    pages: JUMP_MAX_PAGES,
    // 撞上限：还有更早的没看（上一轮 `drained` 已经排除了「取不到更早的」）。
    exhausted: true,
    // 第一页一定是「目标次日」之后的一段；整页晚于目标时不该把它当成定位结果交给页面。
    // 交给页面的是**空列表**：页面显示「没找到」这句话就够了，不用再画一页与目标无关的记录。
    messages: [],
    cursor: null,
    hasMore: true,
    searchedFrom,
  })
}

/**
 * 定位结果 → 一句给用户的话。
 *
 * **「没找到」只有一种说法**：`从 {searchedFrom} 起往回翻了 N 次，没找到 {day} 的消息`。
 *
 * 为什么不再区分「撞上限」与「取不到更早的」：这两件事都**证明不了**「那天之前没有消息」。
 * `hasMore:false` 只说明「这一页是最老的」，而「最老的那条」可能出现在所请求那天**之后**
 * （会话是那天之后才开始的、或者中间断了一大段）——此时说「那天之前没有消息了」是错的：
 * 那天根本不在会话里。`found` 为空时，页面只该说「我搜到了哪里、没搜到」。
 *
 * @param {Awaited<ReturnType<typeof jumpToDay>>} result
 * @param {(seconds: number) => string} dayLabelOf 把 unix 秒渲染成日期（页面传 `dayLabel`）
 */
export function describeJump(result, dayLabelOf) {
  if (!result) return ''
  if (result.found) return ''
  const label = typeof dayLabelOf === 'function' ? dayLabelOf(result.start) : result.day
  const from = Number.isFinite(result.searchedFrom) && typeof dayLabelOf === 'function'
    ? dayLabelOf(result.searchedFrom)
    : ''
  const how = `往回翻了 ${result.pages} 次`
  if (from) return `从 ${from} 起${how}，没找到 ${label} 的消息`
  return `${how}，没找到 ${label} 的消息`
}
