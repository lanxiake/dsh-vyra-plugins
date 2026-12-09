/**
 * The collector: one source in, deduped discovery rows out.
 *
 * Separated from `collect.js` because those functions are pure — parsing,
 * classifying, filtering — and this one touches the store. Keeping the boundary
 * there is what lets the parser be tested without a database and the run be
 * tested without a network.
 *
 * A run always answers with counts, never with silence:
 *
 * ```
 * { found, added, skipped, error? }
 * ```
 *
 * `found` counts what the source returned, `added` what survived dedupe and the
 * filter. A source that finds forty items and adds none because they are all
 * already known is working correctly, and reporting `added: 0` alone would look
 * like a failure.
 *
 * @module dsh-vyra-media-studio/lib/collector
 */

import { execFile } from 'node:child_process'

import { MAX_ITEMS_PER_RUN, classifyUrl, dedupeKey, fetchText, keywordFilter, parseFeed, plainText, toDiscovery } from './collect.js'
import { COLLECT_PROVIDERS, guidedTask, providerOf } from './providers.js'

/**
 * Run one source, dispatching on its provider.
 *
 * Every branch answers the same counts, so the page has one thing to render and
 * the user has one sentence to read whatever the provider is. The branches that
 * cannot fetch anything say so in `error` or `task` rather than returning a
 * cheerful zero: "found 0" and "I cannot do this here" are different facts, and
 * conflating them is how a collector quietly stops working for a month.
 *
 * @param {object} source - a `sources` record.
 * @param {{ store: object, service: object, reach?: object, newId: () => string, now: () => string }} deps
 * @returns {Promise<{ found: number, added: number, skipped: number, error?: string, task?: string }>}
 */
export async function runSource(source, deps) {
  const provider = providerOf(COLLECT_PROVIDERS, source.kind)

  if (!provider) {
    return { found: 0, added: 0, skipped: 0, error: `不认识的采集方式 ${source.kind}` }
  }

  // A retired provider is refused rather than handed out as a task: the engine it
  // needs no longer exists, so a task would be work that cannot succeed.
  if (provider.retired) {
    return { found: 0, added: 0, skipped: 0, error: provider.retired }
  }

  if (provider.mode === 'guided') {
    // Hand out the task and change nothing. The rows will arrive through the
    // push route, which runs the same dedupe as every other path.
    return { found: 0, added: 0, skipped: 0, task: guidedTask(provider, source) }
  }

  let items = []
  if (source.kind === 'feed') {
    const fetched = await fetchText(source.target)
    if (!fetched.ok) return { found: 0, added: 0, skipped: 0, error: fetched.reason }
    items = parseFeed(fetched.text)
    if (items.length === 0) {
      // Not an error: a well-formed feed can legitimately carry nothing. But it
      // is worth saying, because a feed that always returns nothing is usually
      // the wrong URL or an HTML page served where a feed was expected.
      return { found: 0, added: 0, skipped: 0, error: '这个地址没有解析出任何条目，可能不是订阅源' }
    }
  } else if (source.kind === 'search') {
    if (!deps.reach || typeof deps.reach.search !== 'function') {
      return { found: 0, added: 0, skipped: 0, error: '没装 Agent Reach，搜索源现在跑不了' }
    }
    const answer = await deps.reach.search(source.target, { platform: source.platform || undefined })
    if (!answer || answer.blocked || answer.ok === false) {
      return { found: 0, added: 0, skipped: 0, error: answer?.reason ?? answer?.errors?.[0] ?? '搜索没成功' }
    }
    items = (answer.items ?? []).map((item) => ({
      title: item.title ?? '',
      url: item.url ?? '',
      excerpt: plainText(item.excerpt ?? item.summary ?? '').slice(0, 400),
      body: plainText(item.body ?? '').slice(0, 20000),
      author: item.author ?? '',
      postedAt: item.postedAt ?? null,
      platform: item.platform ?? source.platform ?? '',
    }))
  } else if (source.kind === 'cli') {
    const ran = await runCli(source)
    if (!ran.ok) return { found: 0, added: 0, skipped: 0, error: ran.error }
    items = ran.items
    if (items.length === 0) return { found: 0, added: 0, skipped: 0, error: '命令跑通了，但没有输出任何条目' }
  } else {
    // `adapter` and `manual` are fed through routes, not polled. Answering ok
    // with zero is honest: there is nothing to fetch.
    return { found: 0, added: 0, skipped: 0 }
  }

  return ingest(items, source, deps)
}

/**
 * Run a user-configured command and read its JSON.
 *
 * The `{query}` / `{limit}` substitution is deliberate: a template makes this
 * provider work for any collector that can print JSON, so the plugin never
 * hard-codes one vendor's flags into its own source tree.
 *
 * @param {object} source
 * @returns {Promise<{ ok: true, items: object[] } | { ok: false, error: string }>}
 */
function runCli(source) {
  const template = String(source.command ?? '').trim()
  if (!template) return Promise.resolve({ ok: false, error: '这个源还没填命令模板' })

  const filled = template
    .replace(/\{query\}/g, String(source.target ?? ''))
    .replace(/\{limit\}/g, String(MAX_ITEMS_PER_RUN))

  // Split on whitespace, then strip one layer of quotes. Enough for a real
  // command line, and it keeps this from being a shell injection surface: no
  // shell is involved, so a `;` in the query stays a character in an argument.
  const parts = (filled.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map((part) => part.replace(/^["']|["']$/g, ''))
  const [command, ...args] = parts
  if (!command) return Promise.resolve({ ok: false, error: '命令模板解析不出可执行文件' })

  return new Promise((resolve) => {
    execFile(command, args, {
      timeout: 120_000,
      maxBuffer: 8 * 1024 * 1024,
      windowsHide: true,
      env: { ...process.env },
    }, (error, stdout, stderr) => {
      if (error) {
        const detail = String(stderr ?? '').trim().slice(0, 200) || error.message
        return resolve({ ok: false, error: `命令没跑成：${detail}` })
      }
      const parsed = parseCliOutput(stdout)
      if (!parsed) return resolve({ ok: false, error: '命令的输出不是 JSON，也不是 JSON 行' })
      resolve({ ok: true, items: parsed })
    })
  })
}

/**
 * Read either one JSON document or one JSON object per line.
 *
 * Two shapes because collector CLIs print both, and asking the user to wrap an
 * existing tool in a second script is exactly the friction that stops a feature
 * from being used.
 *
 * @param {string} stdout
 * @returns {object[] | null}
 */
export function parseCliOutput(stdout) {
  const text = String(stdout ?? '').trim()
  if (!text) return []

  // A whole document: an array, or an object with an `items` array.
  try {
    const whole = JSON.parse(text)
    if (Array.isArray(whole)) return whole
    if (whole && Array.isArray(whole.items)) return whole.items
    if (whole && Array.isArray(whole.data)) return whole.data
    if (whole && typeof whole === 'object') return [whole]
  } catch {
    // Fall through to the line-per-object form.
  }

  const rows = []
  for (const line of text.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed.startsWith('{')) continue
    try {
      rows.push(JSON.parse(trimmed))
    } catch {
      // A log line that happens to start with a brace is not a record.
    }
  }
  return rows.length > 0 ? rows : null
}

/**
 * Normalise, dedupe and store a batch of items.
 *
 * Shared by every fetching provider so a CLI row and a feed row land under the
 * same rules. `extra` lets a provider contribute facts the item did not carry
 * (the CLI provider knows the platform it was pointed at).
 *
 * @param {object[]} items
 * @param {object} source
 * @param {{ store: object, newId: () => string, now: () => string }} deps
 */
export async function ingest(items, source, deps) {
  const { store, newId, now } = deps
  const accountId = source.accountId
  const found = items.length
  let added = 0
  let skipped = 0

  // The dedupe index is built once per run. Rebuilding it per item would make a
  // sixty-item batch quadratic against a table that grows with every run.
  const existing = new Set(
    store.rows('discoveries')
      .filter((row) => row.accountId === accountId)
      .map((row) => dedupeKey(row)),
  )

  for (const raw of items.slice(0, MAX_ITEMS_PER_RUN)) {
    const item = {
      title: String(raw.title ?? raw.name ?? '').trim(),
      url: String(raw.url ?? raw.link ?? '').trim(),
      excerpt: plainText(raw.excerpt ?? raw.summary ?? raw.desc ?? '').slice(0, 400),
      body: plainText(raw.body ?? raw.content ?? '').slice(0, 20000),
      author: String(raw.author ?? raw.user ?? ''),
      postedAt: raw.postedAt ?? raw.createTime ?? null,
      platform: String(raw.platform ?? source.platform ?? ''),
      stats: normalizeStats(raw),
      tags: Array.isArray(raw.tags) ? raw.tags : [],
    }
    if (!item.title && !item.url) {
      skipped += 1
      continue
    }
    if (!item.title) item.title = item.url
    if (!item.url) item.url = ''

    const filter = keywordFilter(item, source)
    if (!filter.keep) {
      skipped += 1
      continue
    }
    const key = dedupeKey(item)
    if (existing.has(key)) {
      skipped += 1
      continue
    }
    existing.add(key)

    const record = toDiscovery(item, source, { accountId, id: newId(), at: now() })
    if (!record.platform && record.url) record.platform = classifyUrl(record.url).platform
    await store.put('discoveries', record)
    added += 1
  }

  return { found, added, skipped }
}

/** Pull the engagement numbers out of whatever a collector happened to call them. */
function normalizeStats(raw) {
  const source = raw.stats ?? raw
  const pick = (...keys) => {
    for (const key of keys) {
      const value = Number(source[key])
      if (Number.isFinite(value)) return value
    }
    return undefined
  }
  const stats = {
    likes: pick('likes', 'likedCount', 'likeCount', 'diggCount'),
    comments: pick('comments', 'commentCount'),
    saves: pick('saves', 'collectedCount', 'collectCount'),
    shares: pick('shares', 'shareCount'),
    views: pick('views', 'playCount', 'viewCount'),
  }
  return Object.values(stats).some((value) => value !== undefined) ? stats : null
}
