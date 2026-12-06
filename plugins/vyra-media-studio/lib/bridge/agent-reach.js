/**
 * The discovery adapter: one place that knows how to ask Agent Reach for
 * something, and how a refused answer is described.
 *
 * Agent Reach is a CLI plus a skill, not a library, so this module spawns it.
 * `execFile` is used rather than `exec` on purpose: no shell means a query can
 * never be read as a command, and the argument array survives a value with
 * spaces or quotes unchanged.
 *
 * Every failure lands in one shape — `{ ok: false, blocked, hint }` — because the
 * page must be able to say *why* it got nothing. An empty note that silently
 * becomes an empty record is the failure mode this module exists to prevent.
 *
 * @module dsh-vyra-media-studio/lib/bridge/agent-reach
 */

import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const run = promisify(execFile)

/** How long a search may take before it is abandoned. */
const SEARCH_TIMEOUT_MS = 30_000

/** How long reading one page may take. */
const READ_TIMEOUT_MS = 20_000

/** How long the availability probe may take. */
const PROBE_TIMEOUT_MS = 8_000

/** A search answer that would not fit in memory is not a useful answer. */
const MAX_OUTPUT_BYTES = 4 * 1024 * 1024

/** Below this many characters a "body" is a login wall or a stub, not content. */
const MIN_USEFUL_BODY = 40

/** Every blocked answer carries one of these, so the UI can name the cause. */
export const BLOCKED = {
  login: '需要登录这个平台；请先在 Agent Reach 里登录，或直接粘贴正文',
  shell: '抓回来的是空壳页（可能被限制或需要登录），请直接粘贴正文',
  timeout: '抓取超时，稍后再试或直接粘贴正文',
  missing: '没装 Agent Reach；装上之后可以自动搜索与抓取，现在也能手动粘贴',
  unknown: '抓取失败，请直接粘贴正文',
}

/**
 * Classify a child-process failure into one of {@link BLOCKED}.
 * @param {NodeJS.ErrnoException & { stderr?: string }} error
 * @returns {string} a message the page can show.
 */
function describeFailure(error) {
  if (error?.code === 'ENOENT') return BLOCKED.missing
  if (error?.killed || error?.signal === 'SIGTERM') return BLOCKED.timeout
  if (error?.code === 'ETIMEDOUT') return BLOCKED.timeout
  const text = `${error?.stderr ?? ''} ${error?.message ?? ''}`.toLowerCase()
  if (/login|登录|unauthori[sz]ed|401|403|cookie|验证/.test(text)) return BLOCKED.login
  if (/timeout|timed out/.test(text)) return BLOCKED.timeout
  return BLOCKED.unknown
}

/**
 * Whether the CLI is installed and which channels it reports.
 *
 * A missing CLI is a normal state — the page shows how to install it — so this
 * never throws.
 *
 * @param {{ command?: string }} [options]
 * @returns {Promise<{ installed: boolean, channels: string[], hint?: string }>}
 */
export async function probe({ command = 'agent-reach' } = {}) {
  try {
    const { stdout } = await run(command, ['channels'], { timeout: PROBE_TIMEOUT_MS, maxBuffer: MAX_OUTPUT_BYTES })
    const channels = String(stdout)
      .split(/\r?\n/u)
      .map((line) => line.trim().split(/\s+/u)[0])
      .filter((value) => value && /^[a-z][a-z0-9-]*$/iu.test(value))
    return { installed: true, channels }
  } catch (error) {
    if (error?.code === 'ENOENT') return { installed: false, channels: [], hint: BLOCKED.missing }
    // Installed but not answering: still useful to know it is not usable now.
    return { installed: true, channels: [], hint: describeFailure(error) }
  }
}

/**
 * Parse whatever a search prints into a list of leads.
 *
 * Agent Reach prints either JSON or one record per line; both are accepted so a
 * change of formatting does not blank the page.
 *
 * @param {string} text - the CLI's stdout.
 * @returns {Array<{ url: string, title: string, excerpt?: string, author?: string, stats?: object }>}
 */
export function parseSearchOutput(text) {
  const raw = String(text ?? '').trim()
  if (!raw) return []

  // JSON first: an array, or an object with a list under the usual names.
  try {
    const parsed = JSON.parse(raw)
    const list = Array.isArray(parsed) ? parsed : parsed?.items ?? parsed?.results ?? parsed?.data
    if (Array.isArray(list)) return list.map(normalizeLead).filter((lead) => lead.url || lead.title)
  } catch {
    // Not JSON; fall through to the line format.
  }

  const leads = []
  for (const line of raw.split(/\r?\n/u)) {
    const entry = line.trim()
    if (!entry || entry.startsWith('#')) continue
    // `title | url` and `title <TAB> url` are both common.
    const parts = entry.split(/\t|\s*\|\s*/u).map((part) => part.trim()).filter(Boolean)
    if (parts.length === 0) continue
    const url = parts.find((part) => /^https?:\/\//iu.test(part)) ?? ''
    const title = parts.find((part) => part !== url && part.length > 1) ?? url
    leads.push({ url, title })
  }
  return leads
}

/** Coerce one loose record from a CLI into the lead shape. */
function normalizeLead(item) {
  if (typeof item === 'string') return { url: /^https?:/iu.test(item) ? item : '', title: item }
  const url = item?.url ?? item?.link ?? item?.href ?? ''
  const title = item?.title ?? item?.name ?? item?.text ?? ''
  const stats = item?.stats ?? (typeof item?.likes === 'number' ? { likes: item.likes } : undefined)
  return {
    url: String(url),
    title: String(title || url),
    excerpt: item?.excerpt ?? item?.desc ?? item?.description ?? '',
    author: item?.author ?? item?.user ?? undefined,
    stats,
  }
}

/**
 * Search one channel for a query.
 * @param {string} channel - a channel the CLI reports, such as `xiaohongshu`.
 * @param {string} query - what to look for.
 * @param {{ command?: string }} [options]
 * @returns {Promise<{ ok: true, leads: object[] } | { ok: false, blocked: string }>}
 */
export async function search(channel, query, { command = 'agent-reach' } = {}) {
  const term = String(query ?? '').trim()
  if (!term) return { ok: false, blocked: '先写一个关键词' }
  if (!/^[a-z][a-z0-9-]*$/iu.test(String(channel ?? ''))) {
    return { ok: false, blocked: '渠道名不合法' }
  }
  try {
    const { stdout } = await run(command, [channel, 'search', term], {
      timeout: SEARCH_TIMEOUT_MS,
      maxBuffer: MAX_OUTPUT_BYTES,
    })
    return { ok: true, leads: parseSearchOutput(stdout) }
  } catch (error) {
    return { ok: false, blocked: describeFailure(error) }
  }
}

/**
 * Read one page.
 *
 * A read that returns a stub is reported as blocked rather than as a success
 * with a short body: the whole point of the studio is that a lead is either
 * real content or an honest failure.
 *
 * @param {string} url - an http(s) address.
 * @param {{ command?: string }} [options]
 * @returns {Promise<{ ok: true, title: string, body: string, author?: string, excerpt?: string } | { ok: false, blocked: string }>}
 */
export async function read(url, { command = 'agent-reach' } = {}) {
  const target = String(url ?? '').trim()
  if (!/^https?:\/\//iu.test(target)) return { ok: false, blocked: '只接受 http(s) 链接' }
  try {
    const { stdout } = await run(command, ['read', target], { timeout: READ_TIMEOUT_MS, maxBuffer: MAX_OUTPUT_BYTES })
    const text = String(stdout ?? '')
    const parsed = parseReadOutput(text, target)
    if (parsed.body.trim().length < MIN_USEFUL_BODY) return { ok: false, blocked: BLOCKED.shell }
    return { ok: true, ...parsed }
  } catch (error) {
    return { ok: false, blocked: describeFailure(error) }
  }
}

/**
 * Parse a read's output into a title and a body.
 * @param {string} text - the CLI's stdout.
 * @param {string} url - the address, used as a fallback title.
 */
export function parseReadOutput(text, url) {
  const raw = String(text ?? '').trim()
  try {
    const parsed = JSON.parse(raw)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return {
        title: String(parsed.title ?? parsed.name ?? url),
        body: String(parsed.body ?? parsed.content ?? parsed.text ?? ''),
        excerpt: String(parsed.excerpt ?? parsed.description ?? '').slice(0, 200),
        author: parsed.author ?? undefined,
      }
    }
  } catch {
    // Plain text; fall through.
  }
  // A leading `# title` line is the convention this adapter reads.
  const lines = raw.split(/\r?\n/u)
  let title = url
  let start = 0
  const heading = lines[0]?.match(/^#\s+(.+)$/u)
  if (heading) {
    title = heading[1].trim()
    start = 1
  }
  return { title, body: lines.slice(start).join('\n').trim(), excerpt: '' }
}