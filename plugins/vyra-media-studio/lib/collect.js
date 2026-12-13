/**
 * Collection: how content gets in.
 *
 * Four ways in, and no platform login anywhere:
 *
 * - `rss` / `atom` — fetch a feed and parse it;
 * - `search` — hand the query to the Agent Reach bridge, which is optional and
 *   reports its absence honestly;
 * - `adapter` — accept rows another collector pushed in, so a dedicated
 *   scraper plugin can own the fragile part while this plugin keeps one
 *   normalized, deduped table;
 * - `manual` — paste.
 *
 * Everything lands in `discoveries` with the same shape, which is the point:
 * downstream pages never learn where a row came from.
 *
 * Two rules the rest of the plugin relies on:
 *
 * 1. **Dedupe by URL, then by platform + title.** A feed re-serves its whole
 *    window on every poll; without dedupe a daily poll would bury the user in
 *    copies of the same ten posts.
 * 2. **A failure is reported, never swallowed.** `runSource` answers
 *    `{ ok: false, errors }` with the reason, because a source that silently
 *    returns nothing looks identical to a source that works and found nothing.
 *
 * @module dsh-vyra-media-studio/lib/collect
 */

/** Past this, a feed is not worth waiting for. */
const FETCH_TIMEOUT_MS = 15_000

/** A feed body larger than this is refused rather than parsed. */
const MAX_FEED_BYTES = 4 * 1024 * 1024

/** How many items one run may add, so one huge feed cannot flood the table. */
export const MAX_ITEMS_PER_RUN = 60

/**
 * Fetch text with a timeout and a size ceiling.
 *
 * Written by hand instead of using a library because the host half is
 * dependency-free by policy, and because the size ceiling has to be enforced
 * while reading: a `content-length` header is a claim, not a limit.
 *
 * @param {string} url
 * @param {{ headers?: Record<string, string> }} [init]
 * @returns {Promise<{ ok: true, text: string, contentType: string } | { ok: false, reason: string }>}
 */
export async function fetchText(url, init = {}) {
  let parsed
  try {
    parsed = new URL(url)
  } catch {
    return { ok: false, reason: '这不是一个合法的网址' }
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, reason: '只支持 http 和 https' }
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)
  try {
    const response = await fetch(parsed, {
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        // Some feeds answer 403 to an empty UA. Identifying ourselves is also
        // the polite thing to do, and it makes a log on their side traceable.
        'user-agent': 'dsh-vyra-media-studio/2 (+https://github.com/lanxiake/dsh-vyra-plugins)',
        accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, text/html;q=0.8, */*;q=0.5',
        ...(init.headers ?? {}),
      },
    })
    if (!response.ok) return { ok: false, reason: `对方返回 HTTP ${response.status}` }

    const reader = response.body?.getReader()
    if (!reader) {
      const text = await response.text()
      if (Buffer.byteLength(text, 'utf8') > MAX_FEED_BYTES) return { ok: false, reason: '内容太大，超过 4MB' }
      return { ok: true, text, contentType: response.headers.get('content-type') ?? '' }
    }

    const chunks = []
    let size = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > MAX_FEED_BYTES) {
        await reader.cancel().catch(() => {})
        return { ok: false, reason: '内容太大，超过 4MB' }
      }
      chunks.push(Buffer.from(value))
    }
    return {
      ok: true,
      text: Buffer.concat(chunks).toString('utf8'),
      contentType: response.headers.get('content-type') ?? '',
    }
  } catch (error) {
    if (error?.name === 'AbortError') return { ok: false, reason: '等了 15 秒没回应' }
    return { ok: false, reason: `连不上：${error?.message ?? error}` }
  } finally {
    clearTimeout(timer)
  }
}

/** Strip markup and decode the five entities a feed actually uses. */
export function plainText(value) {
  return String(value ?? '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Read the text of the first `<tag>` inside `xml`, attributes ignored. */
function tagText(xml, tag) {
  const match = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'i').exec(xml)
  return match ? plainText(match[1]) : ''
}

/** Read an attribute off the first `<tag ...>` inside `xml`. */
function tagAttr(xml, tag, attribute) {
  const match = new RegExp(`<${tag}\\b[^>]*\\b${attribute}\\s*=\\s*["']([^"']*)["']`, 'i').exec(xml)
  return match ? match[1] : ''
}

/**
 * Pull the entries out of an RSS 2.0 or Atom document.
 *
 * Hand-written rather than schema-validated: real feeds are frequently
 * malformed in small ways, and a parser that refuses them is less useful than
 * one that finds the items and ignores the damage around them.
 *
 * @param {string} xml
 * @returns {Array<{ title: string, url: string, excerpt: string, body: string, author: string, postedAt: string | null }>}
 */
export function parseFeed(xml) {
  const source = String(xml ?? '')
  const isAtom = /<feed\b/i.test(source) && !/<rss\b/i.test(source)
  const blocks = isAtom
    ? [...source.matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry>/gi)]
    : [...source.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)]

  const items = []
  for (const block of blocks) {
    const entry = block[1]
    const title = tagText(entry, 'title')
    // Atom prefers `rel="alternate"`; RSS puts the URL in `<link>` text.
    const url = isAtom
      ? (tagAttr(entry, 'link', 'href') || tagText(entry, 'id'))
      : (tagText(entry, 'link') || tagAttr(entry, 'link', 'href'))
    const summary = tagText(entry, 'summary') || tagText(entry, 'description')
    const content = tagText(entry, 'content:encoded') || tagText(entry, 'content')
    const author = tagText(entry, 'author') || tagText(entry, 'dc:creator')
    const dateText = tagText(entry, 'published') || tagText(entry, 'updated')
      || tagText(entry, 'pubDate') || tagText(entry, 'dc:date')

    if (!title && !url) continue
    items.push({
      title: title || url,
      url,
      excerpt: summary.slice(0, 400),
      body: content || summary,
      author,
      postedAt: dateText ? toIso(dateText) : null,
    })
  }
  return items
}

/** A feed date in whatever format, as ISO; unparseable becomes null. */
export function toIso(value) {
  if (!value) return null
  const ms = Date.parse(value)
  return Number.isNaN(ms) ? null : new Date(ms).toISOString()
}

/**
 * Work out which platform a URL belongs to.
 *
 * Only used for grouping and for picking a display glyph; a wrong answer costs
 * a label, not data, so a host-list match is enough.
 *
 * @param {string} url
 * @returns {{ platform: string, kind: 'video' | 'note' | 'article' | 'post' | 'other' }}
 */
export function classifyUrl(url) {
  let host = ''
  try {
    host = new URL(url).hostname.toLowerCase()
  } catch {
    return { platform: '', kind: 'other' }
  }
  const table = [
    [/(^|\.)xiaohongshu\.com$|(^|\.)xhslink\.com$/, '小红书', 'note'],
    [/(^|\.)douyin\.com$|(^|\.)iesdouyin\.com$/, '抖音', 'video'],
    [/(^|\.)bilibili\.com$|(^|\.)b23\.tv$/, 'B站', 'video'],
    [/(^|\.)zhihu\.com$/, '知乎', 'article'],
    [/(^|\.)weixin\.qq\.com$|(^|\.)mp\.weixin\.qq\.com$/, '公众号', 'article'],
    [/(^|\.)weibo\.com$|(^|\.)weibo\.cn$/, '微博', 'post'],
    [/(^|\.)kuaishou\.com$/, '快手', 'video'],
    [/(^|\.)youtube\.com$|(^|\.)youtu\.be$/, 'YouTube', 'video'],
    [/(^|\.)x\.com$|(^|\.)twitter\.com$/, 'X', 'post'],
    [/(^|\.)jike\.com$/, '即刻', 'post'],
  ]
  for (const [pattern, platform, kind] of table) {
    if (pattern.test(host)) return { platform, kind }
  }
  return { platform: host.replace(/^www\./, ''), kind: 'article' }
}

/**
 * Decide whether one fetched item belongs in the table.
 *
 * The keyword filter exists because a broad feed is mostly noise: a feed about
 * "content operations" carries maybe one usable post in twenty, and a table
 * full of unusable rows costs more attention than an empty one.
 *
 * @param {{ title: string, excerpt: string, body: string }} item
 * @param {{ keywords?: string[], blocked?: string[] }} source
 * @returns {{ keep: boolean, reason?: string }}
 */
export function keywordFilter(item, source) {
  const haystack = `${item.title} ${item.excerpt} ${item.body}`.toLowerCase()
  const blocked = (source?.blocked ?? []).map((word) => word.toLowerCase()).filter(Boolean)
  const hitBlocked = blocked.find((word) => haystack.includes(word))
  if (hitBlocked) return { keep: false, reason: `命中屏蔽词「${hitBlocked}」` }

  const keywords = (source?.keywords ?? []).map((word) => word.toLowerCase()).filter(Boolean)
  if (keywords.length === 0) return { keep: true }
  const hit = keywords.find((word) => haystack.includes(word))
  return hit ? { keep: true } : { keep: false, reason: '没有命中任何关键词' }
}

/**
 * One fetched item as a discovery row.
 *
 * `now` is injected so tests can pin the clock; every other value comes from
 * the item or the source, never from the current time, so a re-run of the same
 * feed produces the same rows.
 *
 * @param {object} item
 * @param {object} source
 * @param {{ accountId: string, id: string, at: string }} meta
 */
export function toDiscovery(item, source, meta) {
  const { platform, kind } = item.url ? classifyUrl(item.url) : { platform: source.platform ?? '', kind: 'other' }
  return {
    id: meta.id,
    accountId: meta.accountId,
    channel: source.kind === 'search' ? 'agent-reach' : source.kind === 'adapter' ? 'import' : 'feed',
    platform: item.platform || platform || source.platform || '',
    url: item.url ?? '',
    title: item.title || '(无标题)',
    author: item.author || undefined,
    excerpt: item.excerpt ?? '',
    body: item.body ?? '',
    stats: item.stats ?? null,
    status: 'new',
    sourceId: source.id ?? null,
    postedAt: item.postedAt ?? null,
    kind: item.kind ?? kind,
    tags: Array.isArray(item.tags) ? item.tags : [],
    seenCount: 1,
    capturedAt: meta.at,
    lastSeenAt: meta.at,
  }
}

/** The key a row is deduped on: URL when there is one, else platform + title. */
export function dedupeKey(row) {
  const url = String(row?.url ?? '').trim()
  if (url) {
    try {
      const parsed = new URL(url)
      // Drop the query: the same post is routinely shared with tracking
      // parameters and would otherwise count as a second discovery.
      return `${parsed.hostname.toLowerCase().replace(/^www\./, '')}${parsed.pathname.replace(/\/+$/, '')}`
    } catch {
      return url
    }
  }
  return `${String(row?.platform ?? '').toLowerCase()}::${String(row?.title ?? '').trim().toLowerCase()}`
}
