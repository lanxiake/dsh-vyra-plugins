/**
 * The hot boards: what each platform is talking about right now.
 *
 * This is the half of the page that answers "what is happening today" without
 * the user having to name a topic. It is deliberately narrow — three boards that
 * actually answer without a login, read through the backends already proven to
 * work on this machine:
 *
 *  - B站 全站排行, straight from the public ranking endpoint. It is the only
 *    board here that also carries engagement numbers (播放 / 点赞), which is
 *    what makes "is this actually big" answerable rather than guessed.
 *  - V2EX 热榜, through `agent-reach`, which returns reply counts.
 *  - 抖音 / 知乎 / 微博 are deliberately absent. Their hot endpoints answer an
 *    empty list or a 403 without a login, and a board that renders "0 条" is
 *    worse than one that is not offered.
 *
 * Everything here degrades to an empty array plus a reason. A board that cannot
 * be read must not take the other boards down with it.
 *
 * @module dsh-vyra-media-studio/lib/trends
 */

/** How long one board call may take before it is abandoned. */
const BOARD_TIMEOUT_MS = 15_000

/** How many entries one board returns, which is what fits a card grid. */
const BOARD_SIZE = 12

/**
 * Fetch JSON with a timeout, pretending to be a browser.
 *
 * The headers are not decoration. Bilibili's ranking endpoint answers `-352`
 * — its anti-bot code — to a request that is missing any one of the
 * User-Agent, Referer and Origin it expects from its own web client. A bare
 * `fetch` sends `node` as the agent and gets nothing back.
 *
 * @param {string} url
 * @param {{ referer?: string, origin?: string }} [options]
 * @returns {Promise<any>}
 */
async function getJson(url, { referer, origin } = {}) {
  const response = await fetch(url, {
    headers: {
      'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      accept: 'application/json, text/plain, */*',
      'accept-language': 'zh-CN,zh;q=0.9',
      ...(referer ? { referer } : {}),
      ...(origin ? { origin } : {}),
    },
    signal: AbortSignal.timeout(BOARD_TIMEOUT_MS),
  })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return response.json()
}

/** A count the way a board prints it: 6234567 as `623.4万`. */
function shortNumber(value) {
  const number = Number(value)
  if (!Number.isFinite(number) || number <= 0) return ''
  if (number >= 100_000_000) return `${Math.round(number / 10_000_000) / 10}亿`
  if (number >= 10_000) return `${Math.round(number / 1_000) / 10}万`
  return String(number)
}

/** The one line under a board card: whichever numbers that board actually has. */
function metricOf(entries) {
  return entries.filter(Boolean).join(' · ')
}

/**
 * B站 全站排行.
 *
 * The ranking endpoint returns the whole board in one call, so this is cheaper
 * and more stable than paging through the web UI.
 */
async function bilibiliBoard() {
  const body = await getJson(
    'https://api.bilibili.com/x/web-interface/ranking/v2?rid=0&type=all',
    { referer: 'https://www.bilibili.com/', origin: 'https://www.bilibili.com' },
  )
  if (body?.code !== 0) throw new Error(body?.message || `B站返回 ${body?.code}`)
  const list = body?.data?.list ?? []
  return list.slice(0, BOARD_SIZE).map((video, index) => ({
    rank: index + 1,
    title: String(video?.title ?? ''),
    url: video?.bvid ? `https://www.bilibili.com/video/${video.bvid}` : String(video?.short_link_v2 ?? ''),
    metric: metricOf([
      shortNumber(video?.stat?.view) ? `播放 ${shortNumber(video.stat.view)}` : '',
      shortNumber(video?.stat?.like) ? `点赞 ${shortNumber(video.stat.like)}` : '',
      shortNumber(video?.stat?.favorite) ? `收藏 ${shortNumber(video.stat.favorite)}` : '',
    ]),
    author: String(video?.owner?.name ?? ''),
  }))
}

/**
 * V2EX 热榜, through `agent-reach`.
 *
 * Reach is the only backend on this machine that reads V2EX without a login,
 * and the reply count is already in its payload.
 *
 * Two things about that CLI shape the error handling here:
 *
 *  - It exits non-zero when the backend is unavailable, so `execFile` throws
 *    even though stdout still holds a perfectly good JSON envelope. The real
 *    reason (`v2ex-api is temporarily paused after TIMEOUT`) lives in that
 *    envelope, and losing it turned a plain "come back later" into an
 *    unexplained `Command failed` on the page.
 *  - The backend rate-limits and pauses itself after a timeout, which is
 *    temporary by design. The reason has to survive to the reader so they know
 *    it is not their setup.
 *
 * @param {{ command?: string }} [options]
 */
async function v2exBoard({ command = 'agent-reach' } = {}) {
  const { execFile } = await import('node:child_process')
  const { promisify } = await import('node:util')
  const run = promisify(execFile)

  let stdout = ''
  try {
    ;({ stdout } = await run(command, ['v2ex', 'hot', '--limit', String(BOARD_SIZE)], {
      timeout: 30_000,
      maxBuffer: 4 * 1024 * 1024,
      windowsHide: true,
    }))
  } catch (error) {
    // A non-zero exit is not necessarily a failed read: read the envelope
    // before deciding, and keep its message if it has one.
    stdout = String(error?.stdout ?? '')
    if (stdout.trim() === '') throw new Error(`V2EX 没读出来（${String(error?.message ?? error).slice(0, 80)}）`)
  }

  let body
  try {
    body = JSON.parse(stdout)
  } catch {
    throw new Error('V2EX 返回的不是 JSON')
  }
  if (body?.ok !== true) {
    const said = String(body?.error?.message ?? '').trim()
    // The pause message is written for a developer; say what it means for the
    // person looking at the page.
    if (/paused after TIMEOUT/iu.test(said)) {
      throw new Error('V2EX 那边刚超时过，暂时不接新请求。过几分钟再看，或者先看别的榜')
    }
    throw new Error(said || 'V2EX 没给出内容')
  }
  return (body.items ?? []).slice(0, BOARD_SIZE).map((item, index) => ({
    rank: index + 1,
    title: String(item?.title ?? ''),
    url: String(item?.url ?? ''),
    metric: item?.raw?.replies !== undefined ? `回复 ${item.raw.replies}` : '',
    author: String(item?.author ?? ''),
  }))
}

/**
 * 掘金 文章榜.
 *
 * Added because the section was all-B站: two boards, one of them a video site,
 * is not "what the internet is talking about". Juejin answers this endpoint
 * without a login and returns the full counter set — view, like, collect,
 * comment — so its cards carry real engagement rather than a rank number.
 */
async function juejinBoard() {
  const body = await getJson(
    'https://api.juejin.cn/content_api/v1/content/article_rank?category_id=1&type=hot',
    { referer: 'https://juejin.cn/', origin: 'https://juejin.cn' },
  )
  const list = body?.data ?? []
  if (list.length === 0) throw new Error('掘金没返回内容')
  return list.slice(0, BOARD_SIZE).map((entry, index) => {
    const id = String(entry?.content?.content_id ?? '')
    const counter = entry?.content_counter ?? {}
    return {
      rank: index + 1,
      title: String(entry?.content?.title ?? ''),
      url: id ? `https://juejin.cn/post/${id}` : '',
      metric: metricOf([
        shortNumber(counter.view) ? `阅读 ${shortNumber(counter.view)}` : '',
        shortNumber(counter.like) ? `点赞 ${shortNumber(counter.like)}` : '',
        shortNumber(counter.collect) ? `收藏 ${shortNumber(counter.collect)}` : '',
      ]),
      author: String(entry?.author?.name ?? ''),
    }
  })
}

/** Every board this build offers, in the order the page shows them. */
const BOARDS = [
  { id: 'bilibili', label: 'B站全站排行', load: () => bilibiliBoard() },
  { id: 'juejin', label: '掘金热榜', load: () => juejinBoard() },
  { id: 'v2ex', label: 'V2EX 热榜', load: (options) => v2exBoard(options) },
]

/**
 * Read every board, one failure at a time.
 *
 * One board being down must not blank the section: each entry carries its own
 * `ok`, and the page shows the reason under the boards that answered. This is
 * the same rule as the search route — a partial answer beats a single number
 * that hides which source broke.
 *
 * @param {{ command?: string }} [options]
 * @returns {Promise<{ ok: boolean, boards: object[] }>}
 */
export async function readBoards({ command = 'agent-reach' } = {}) {
  const boards = await Promise.all(BOARDS.map(async (board) => {
    try {
      const items = await board.load({ command })
      return { id: board.id, label: board.label, ok: true, items }
    } catch (error) {
      return {
        id: board.id,
        label: board.label,
        ok: false,
        items: [],
        reason: String(error?.message ?? error),
      }
    }
  }))
  return { ok: boards.some((board) => board.ok), boards }
}

/** The board ids this build can read, for the page to offer. */
export const BOARD_IDS = BOARDS.map((board) => board.id)
