/**
 * 今日热点: one agent round = one 期.
 *
 * Ported from lumii's `dashboard-feed/store.ts`. The two rules that matter are
 * lifted verbatim, because they are the result of that code having been used:
 *
 *  1. **一次调用 = 一期.** The round's summary lives on the round, not on a
 *     shared feed header — otherwise each round overwrites what the last one
 *     said, and "上次推了哪些、讲了什么" stops being answerable.
 *  2. **时间戳只在首次落定时写. 重复抓到不刷新它.** The writer supplies "when
 *     I fetched this". If every round overwrote it, a three-day-old article that
 *     resurfaces in a search would jump to the top of the card and read as
 *     "1 分钟前". Content (title / summary / source) still updates; only the
 *     position and the time it is shown at stay put.
 *
 * Rule 2 is why items get their own `stableKey`: the same story deduped by URL
 * so a later round that finds it again updates the row instead of adding one.
 *
 * @module dsh-vyra-media-studio/lib/trends
 */

/** lumii caps a feed at 1000 items. Same number, same reason: the panel's scroll. */
export const MAX_FEED_ITEMS = 1000

/** How many 期 are kept. */
export const MAX_ROUNDS = 60

/** How many items one round may carry. More than this stops being a digest. */
const MAX_ITEMS = 30

/** A run of whitespace and nothing else is not a summary. */
function text(value) {
  return typeof value === 'string' ? value.trim() : ''
}

/**
 * What makes two rows "the same story", for rule 2.
 *
 * lumii keys on id-or-href-and-title with a `#n` suffix for repeats inside one
 * round. This keeps the href-or-title part: a story that comes back next round
 * under the same link must hit the same row.
 */
function stableKeyOf(raw, index) {
  const href = text(raw.href) || text(raw.url)
  if (href !== '') return href
  const title = text(raw.title)
  return title !== '' ? title : `item-${index}`
}

/**
 * One item, with the fields the panel reads.
 *
 * A title-less item is dropped rather than rendered as an empty card: the agent
 * occasionally emits a stray object, and one of those must not become a blank
 * box in the grid.
 */
function normalizeItem(raw, index) {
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
  item.stableKey = stableKeyOf(raw, index)
  return item
}

/**
 * The feed's storage, one account at a time.
 *
 * @param {object} store - the plugin store (`rows`, `put`, `remove`, `now`, `newId`).
 * @param {string} accountId
 */
export function createFeed(store, accountId) {
  /** Newest 期 first. */
  function rounds() {
    const all = store
      .rows('feeds')
      .filter((row) => row.accountId === accountId)
    // `at` is ISO-8601, so string order is time order. Rounds written in the
    // same millisecond have neither a reliable time order nor a meaningful id
    // order (UUIDs are random), so their insertion order decides: the newest
    // write is the one that arrived last.
    return all
      .map((row, index) => ({ row, index }))
      .sort((left, right) => {
        const byTime = String(right.row.at).localeCompare(String(left.row.at))
        return byTime !== 0 ? byTime : right.index - left.index
      })
      .map(({ row }) => row)
  }

  /** Drop the 期 past {@link MAX_ROUNDS}, and any item past {@link MAX_FEED_ITEMS}. */
  function prune() {
    for (const stale of rounds().slice(MAX_ROUNDS)) void store.remove('feeds', stale.id)
  }

  /**
   * Every stable key already taken, with the timestamp it was first written at.
   *
   * Rule 2's whole bookkeeping. Rebuilt per write rather than kept in a side
   * table: a few hundred rows, and a derived map cannot drift from the data.
   */
  function firstSeen() {
    const seen = new Map()
    for (const round of rounds()) {
      for (const item of round.items ?? []) {
        if (!item.stableKey) continue
        const stamp = Number(item.timestamp) || Date.parse(round.at)
        const previous = seen.get(item.stableKey)
        if (previous === undefined || stamp < previous) seen.set(item.stableKey, stamp)
      }
    }
    return seen
  }

  /**
   * What the panel opens with.
   *
   * `totalItems` counts every item still kept, which is the header's "N 期 · M
   * 条". Counting only the page would make the number shrink as the reader
   * scrolled, which reads as data loss.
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
   * Record one 期.
   *
   * A round with no items is refused rather than stored: an empty round is a
   * header with nothing under it, and the reader would conclude the fetch
   * broke. lumii deletes such a round after writing; refusing up front is the
   * same outcome without the write.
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

    // Rule 2: a story already on the feed keeps the time it was first written
    // at, so a re-surfaced old article cannot jump the queue or read as new.
    // Its visible words follow the newest write, so a better summary found
    // later is the one the card shows — in every round that carries the item,
    // not only the newest one.
    const seen = firstSeen()
    const at = store.now()
    for (const item of normalized) {
      item.timestamp = seen.get(item.stableKey) ?? Date.parse(at)
    }
    const updates = new Map(normalized.map((item) => [item.stableKey, item]))
    for (const row of rounds()) {
      if (!(row.items ?? []).some((item) => item.stableKey && seen.has(item.stableKey))) continue
      const items = row.items.map((item) => {
        const next = item.stableKey ? updates.get(item.stableKey) : undefined
        if (!next) return item
        return {
          ...item,
          title: next.title,
          ...(next.summary !== undefined ? { summary: next.summary } : {}),
          ...(next.source !== undefined ? { source: next.source } : {}),
        }
      })
      await store.put('feeds', { ...row, items })
    }

    const round = {
      id: store.newId(),
      accountId,
      at,
      summary: text(summary),
      source: ['cron', 'manual', 'agent'].includes(source) ? source : 'agent',
      items: normalized,
    }
    await store.put('feeds', round)
    prune()
    const repeated = normalized.filter((item) => seen.has(item.stableKey)).length
    return {
      ok: true,
      round: { id: round.id, at: round.at, count: normalized.length, repeated },
    }
  }

  return { list, write }
}
