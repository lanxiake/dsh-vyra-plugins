/**
 * The hot boards: what each platform is talking about right now.
 *
 * Every board is read through `mcp-trends-hub`, one MCP call per tool. That
 * backend was chosen over hand-written API calls because each platform's hot
 * endpoint is a different shape that breaks differently (B站 answers -352 to a
 * request missing one header, 抖音 needs a signature, 微博 answers 403), and
 * trends-hub already holds all six of those adapters.
 *
 * Its payload is not JSON. Each entry arrives as a run of tags:
 *
 *     <title>…</title><description>…</description><cover>…</cover>
 *     <author>…</author><view>…</view><link>…</link>
 *
 * Which tags appear depends on the platform — 抖音 has no description, 36氪 has
 * no popularity, 知乎 has `created` instead of `publish_time` — so the parser
 * reads whatever is there instead of demanding a fixed shape.
 *
 * **`description` is a blurb the platform itself supplies, roughly 50–80
 * characters. It is not the article body.** The popup therefore shows summary
 * plus metadata plus a link out; fetching the real body was tried and rejected
 * (see the note under `readBoards`).
 *
 * Everything here degrades to an empty array plus a reason. A board that cannot
 * be read must not take the other boards down with it.
 *
 * @module dsh-vyra-media-studio/lib/trends
 */

/** How long one board call may take before it is abandoned. */
const BOARD_TIMEOUT_MS = 45_000

/** How many entries one board returns. The list pages through the rest. */
const BOARD_SIZE = 30

/**
 * The six boards, in the order the page shows them.
 *
 * `tool` is the trends-hub tool name; `label` is what the card header says.
 * Only 国内 platforms: the point of this section is what Chinese readers are
 * seeing today.
 */
const BOARDS = [
  { id: 'weibo', label: '微博热搜', tool: 'get_weibo_trending' },
  { id: 'douyin', label: '抖音热榜', tool: 'get_douyin_trending' },
  { id: 'zhihu', label: '知乎热榜', tool: 'get_zhihu_trending' },
  { id: 'bilibili', label: 'B站热门', tool: 'get_bilibili_rank' },
  { id: '36kr', label: '36氪热榜', tool: 'get_36kr_trending' },
  { id: 'juejin', label: '掘金热榜', tool: 'get_juejin_article_rank' },
]

/** A count the way a board prints it: 6234567 as `623.4万`. */
function shortNumber(value) {
  const number = Number(value)
  if (!Number.isFinite(number) || number <= 0) return ''
  if (number >= 100_000_000) return `${Math.round(number / 10_000_000) / 10}亿`
  if (number >= 10_000) return `${Math.round(number / 1_000) / 10}万`
  return String(number)
}

/** One tag's text, unescaped. Empty string when the tag is absent. */
function tag(block, name) {
  const match = block.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`))
  if (!match) return ''
  return match[1]
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .trim()
}

/**
 * Split one board's payload into per-entry blocks.
 *
 * `<title>` opens every entry, so it is the delimiter. Splitting on it is
 * safer than matching each tag globally, which would hand entry 1 the link of
 * entry 2 as soon as one entry was missing a field.
 */
function blocks(text) {
  return String(text ?? '')
    .split(/<title>/)
    .slice(1)
    .map((chunk) => `<title>${chunk}`)
}

/** Whichever number this board calls "how big". */
function metricOf(item) {
  const parts = []
  const heat = shortNumber(item.popularity)
  const plays = shortNumber(item.view)
  const reads = shortNumber(item.read_count) || shortNumber(item.view_count)
  const likes = shortNumber(item.praise_count) || shortNumber(item.like_count)
  const collects = shortNumber(item.collect_count)
  if (heat) parts.push(`热度 ${heat}`)
  if (plays) parts.push(`播放 ${plays}`)
  if (reads) parts.push(`阅读 ${reads}`)
  if (likes) parts.push(`点赞 ${likes}`)
  if (collects) parts.push(`收藏 ${collects}`)
  return parts.join('，')
}

/**
 * One board through trends-hub.
 *
 * trends-hub is an MCP server over stdio, and Node has no MCP client in its
 * standard library, so this speaks the wire protocol directly: newline
 * delimited JSON-RPC, three messages for one call (`initialize`, then
 * `notifications/initialized`, then `tools/call`). A client library would be a
 * dependency for three messages.
 *
 * The server is spawned per call. That is wasteful in the abstract and right
 * here: each board is fetched on a refresh click, not in a loop, and a
 * long-lived child would need a lifecycle this module has no place to own.
 *
 * @param {string} tool
 * @param {{ command?: string, args?: string[] }} [options]
 * @returns {Promise<string>} the tool's text payload
 */
async function readBoard(tool, { command = 'npx', args = ['-y', 'mcp-trends-hub'] } = {}) {
  const { spawn } = await import('node:child_process')
  // `shell: true` on Windows: npx is a .cmd shim, and spawn without a shell
  // looks for an executable and finds nothing (`spawn npx ENOENT`).
  const child = spawn(command, args, {
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe'],
    shell: process.platform === 'win32',
  })

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill()
      reject(new Error('这条榜 45 秒没回来，可能被平台限了，过一会儿再刷新'))
    }, BOARD_TIMEOUT_MS)

    let buffer = ''
    let stderr = ''
    let answered = false

    function send(message) {
      child.stdin.write(`${JSON.stringify(message)}\n`)
    }

    function settle(error, text) {
      if (answered) return
      answered = true
      clearTimeout(timer)
      try { child.stdin.end() } catch {}
      child.kill()
      if (error) reject(error)
      else resolve(text)
    }

    child.stdin.on('error', () => {})

    child.stdout.on('data', (chunk) => {
      buffer += chunk.toString('utf8')
      let newline
      while ((newline = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, newline).trim()
        buffer = buffer.slice(newline + 1)
        if (line === '') continue
        let message
        try { message = JSON.parse(line) } catch { continue }

        if (message.id === 1 && message.result) {
          send({ jsonrpc: '2.0', method: 'notifications/initialized' })
          send({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: tool, arguments: {} } })
        } else if (message.id === 2) {
          if (message.error) {
            settle(new Error(String(message.error?.message ?? '趋势服务拒绝了这次请求').slice(0, 160)))
            return
          }
          const text = (message.result?.content ?? [])
            .map((block) => String(block?.text ?? ''))
            .join('')
          if (text.trim() === '') settle(new Error('这条榜今天没返回内容'))
          else settle(null, text)
          return
        }
      }
    })

    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8')
      if (stderr.length > 4000) stderr = stderr.slice(-4000)
    })

    child.on('error', (error) => settle(new Error(`起不来趋势服务：${error.message}`)))

    child.on('close', () => {
      settle(new Error(stderr.trim().split('\n').slice(-1)[0] || '趋势服务提前退出了'))
    })

    send({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2024-11-05',
        capabilities: {},
        clientInfo: { name: 'vyra-media-studio', version: '1.0.0' },
      },
    })
  })
}

/**
 * Read every board, one failure at a time.
 *
 * One board being down must not blank the section: each entry carries its own
 * `ok`, and the page shows the reason under the boards that answered.
 *
 * @param {{ command?: string }} [options]
 * @returns {Promise<{ ok: boolean, boards: object[] }>}
 */
export async function readBoards(options = {}) {
  const boards = await Promise.all(BOARDS.map(async (board) => {
    try {
      const raw = await readBoard(board.tool, options)
      const items = blocks(raw).slice(0, BOARD_SIZE).map((block, index) => {
        const item = {
          rank: index + 1,
          title: tag(block, 'title'),
          summary: tag(block, 'description'),
          cover: tag(block, 'cover'),
          author: tag(block, 'author'),
          url: tag(block, 'link'),
          popularity: tag(block, 'popularity'),
          view: tag(block, 'view'),
          read_count: tag(block, 'read_count'),
          view_count: tag(block, 'view_count'),
          praise_count: tag(block, 'praise_count'),
          like_count: tag(block, 'like_count'),
          collect_count: tag(block, 'collect_count'),
        }
        item.time = tag(block, 'publish_time') || tag(block, 'created') || tag(block, 'eventTime')
        item.metric = metricOf(item)
        item.source = board.label
        return item
      }).filter((item) => item.title !== '')
      if (items.length === 0) throw new Error('这条榜今天没返回内容')
      return { id: board.id, label: board.label, ok: true, items }
    } catch (error) {
      return {
        id: board.id,
        label: board.label,
        ok: false,
        items: [],
        reason: String(error?.message ?? error).slice(0, 160),
      }
    }
  }))
  return { ok: boards.some((board) => board.ok), boards }
}

/** The board ids this build can read, for the page to offer. */
export const BOARD_IDS = BOARDS.map((board) => board.id)

/** How long a snapshot is kept. Old ones are pruned on every read. */
const RETENTION_DAYS = 7

/**
 * The board cache.
 *
 * Reading six boards costs a few seconds and depends on six third-party
 * platforms, so the page must not pay that on every visit: it shows the newest
 * stored snapshot and refreshes only when asked. That is the same shape lumii's
 * 资讯 feed uses — one snapshot per read, labelled by when it was taken.
 *
 * A snapshot with every board failed is not stored. Otherwise one offline
 * refresh would replace a good cache with six error messages and the page
 * would open to nothing.
 *
 * @param {object} store - the plugin store (`rows`, `put`, `remove`).
 * @param {string} accountId
 */
export function createBoardCache(store, accountId) {
  /** Newest first. */
  function snapshots() {
    return store
      .rows('snapshots')
      .filter((row) => row.accountId === accountId)
      .sort((left, right) => String(right.at).localeCompare(String(left.at)))
  }

  function prune() {
    const floor = Date.now() - RETENTION_DAYS * 24 * 60 * 60 * 1000
    for (const row of snapshots()) {
      if (Date.parse(row.at) < floor) void store.remove('snapshots', row.id)
    }
  }

  /**
   * What the page opens with. `stale` is true once the newest snapshot is old
   * enough that it may no longer be "now" — the page says so instead of
   * pretending a two-day-old board is current.
   */
  function latest() {
    const [newest] = snapshots()
    if (!newest) return { ok: true, empty: true, boards: [] }
    const ageMinutes = Math.round((Date.now() - Date.parse(newest.at)) / 60_000)
    return {
      ok: true,
      at: newest.at,
      ageMinutes,
      stale: ageMinutes >= 60,
      partial: newest.partial,
      boards: Object.values(newest.boards ?? {}),
    }
  }

  /** Read every board and keep the result. */
  async function refresh(options = {}) {
    const at = new Date().toISOString()
    // No account means nowhere to keep the snapshot. Reading six boards only to
    // throw the answer away would spend the user's time and six platforms' quota
    // for nothing, so this refuses before it starts.
    if (!accountId) return { ok: false, at, boards: [], errors: ['先建一个账号，热榜才有地方存'] }
    const result = await readBoards(options)
    if (!result.ok) return { ok: false, at, boards: result.boards, errors: ['六个榜都没读出来，先看上次的'] }

    const boards = {}
    for (const board of result.boards) boards[board.id] = board
    const saved = {
      id: globalThis.crypto.randomUUID(),
      accountId,
      at,
      partial: result.boards.some((board) => !board.ok),
      boards,
    }
    await store.put('snapshots', saved)
    prune()
    return { ok: true, at, ageMinutes: 0, stale: false, partial: saved.partial, boards: result.boards }
  }

  return { latest, refresh }
}
