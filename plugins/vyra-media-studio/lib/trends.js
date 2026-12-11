/**
 * 今日热点：一轮资讯 = 一期。
 *
 * The shape follows lumii's 资讯 feed, and the reason it is per-round rather
 * than one flat list is worth keeping: a flat list merges several days into a
 * column with no visible boundary, so "what came in today" stops being
 * answerable. Per-round, three things hold at once — the boundary is explicit,
 * each round keeps its own summary instead of overwriting the last one, and
 * retention can drop a whole round rather than half of one.
 *
 * Who writes a round: the **agent**, through `media_studio_feed_write`. This
 * module does not fetch anything itself. That is the same split lumii uses, and
 * it is the honest one — picking ten genuinely interesting items out of a day
 * of news is a judgement, and a news API returns a list, not a judgement.
 *
 * @module dsh-vyra-media-studio/lib/trends
 */

/** How many rounds are kept. Older ones fall off the end. */
export const MAX_ROUNDS = 60

/** How many items one round may carry. More than this stops being a digest. */
const MAX_ITEMS = 30

/** A run of whitespace and nothing else is not a summary. */
function text(value) {
  return typeof value === 'string' ? value.trim() : ''
}

/**
 * One item, with the fields the panel reads.
 *
 * A title-less item is dropped rather than rendered as an empty card: the agent
 * occasionally emits a stray object, and one of those must not become a blank
 * box in the grid.
 */
function normalizeItem(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const title = text(raw.title)
  if (title === '') return null
  const item = { title }
  const summary = text(raw.summary)
  if (summary !== '') item.summary = summary
  const href = text(raw.href) || text(raw.url)
  if (href !== '') item.href = href
  const source = text(raw.source)
  if (source !== '') item.source = source
  const stamp = Number(raw.timestamp)
  if (Number.isFinite(stamp) && stamp > 0) item.timestamp = stamp
  return item
}

/**
 * The feed's storage, one account at a time.
 *
 * @param {object} store - the plugin store (`rows`, `put`, `remove`).
 * @param {string} accountId
 */
export function createFeed(store, accountId) {
  /** Newest round first. */
  function rounds() {
    return store
      .rows('feeds')
      .filter((row) => row.accountId === accountId)
      // Newest first. `at` is ISO-8601, so string order is time order; the id
      // breaks a tie between two rounds written in the same millisecond, which
      // a string sort alone would leave to chance.
      .sort((left, right) => {
        const byTime = String(right.at).localeCompare(String(left.at))
        return byTime !== 0 ? byTime : String(right.id).localeCompare(String(left.id))
      })
  }

  /** Drop the rounds past {@link MAX_ROUNDS}. */
  function prune() {
    for (const stale of rounds().slice(MAX_ROUNDS)) void store.remove('feeds', stale.id)
  }

  /**
   * What the panel opens with.
   *
   * `total` counts every item in the rounds still kept, which is what the
   * header's "N 期 · M 条" means. Counting only the first page would make the
   * number shrink as the reader scrolled, which reads as data loss.
   */
  function list({ limit = 5, before = null } = {}) {
    const all = rounds()
    const start = before ? all.findIndex((row) => row.id === before) + 1 : 0
    const from = start > 0 ? start : 0
    const page = all.slice(from, from + Math.max(1, Math.min(Number(limit) || 5, 50)))
    const [newest] = all
    return {
      ok: true,
      rounds: page.map((row) => ({
        id: row.id,
        at: row.at,
        summary: row.summary,
        source: row.source,
        items: row.items,
      })),
      updatedAt: newest?.at ?? '',
      totalRounds: all.length,
      totalItems: all.reduce((sum, row) => sum + (row.items?.length ?? 0), 0),
      hasMore: from + page.length < all.length,
      nextCursor: page.length > 0 ? page[page.length - 1].id : null,
    }
  }

  /**
   * Record one round.
   *
   * A round with no items is refused rather than stored: an empty round is a
   * header with nothing under it, and the reader would conclude the fetch
   * broke. The agent is told to write nothing at all instead of an empty batch.
   */
  async function write({ summary = '', items = [], source = 'agent' } = {}) {
    if (!accountId) return { ok: false, errors: ['先建一个账号，热点才有地方存'] }
    const normalized = (Array.isArray(items) ? items : [])
      .map(normalizeItem)
      .filter(Boolean)
      .slice(0, MAX_ITEMS)
    if (normalized.length === 0) {
      return { ok: false, errors: ['这一轮没有可用条目：每条至少要有标题'] }
    }

    const round = {
      id: store.newId(),
      accountId,
      at: store.now(),
      summary: text(summary),
      source: ['cron', 'manual', 'agent'].includes(source) ? source : 'agent',
      items: normalized,
    }
    await store.put('feeds', round)
    prune()
    return { ok: true, round: { id: round.id, at: round.at, count: normalized.length } }
  }

  return { list, write }
}
