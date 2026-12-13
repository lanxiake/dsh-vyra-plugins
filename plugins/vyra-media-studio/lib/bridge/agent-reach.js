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

/**
 * How long enabling one channel may take.
 *
 * `add` downloads that channel's tools — a browser backend, a CLI, a Python
 * package — so this is minutes rather than seconds. The bound still exists:
 * without one, a stalled download would hold the request until the socket dies
 * and the user would see a spinner with no explanation.
 */
const CHANNEL_TIMEOUT_MS = 15 * 60_000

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
 * Read the channel names out of whatever `agent-reach channels` printed.
 *
 * 1.6 answers one JSON object listing **every channel the CLI supports**, each
 * tagged with a `level`: `default` (turned on by `setup`), `optional`, and
 * `experimental`. Listing all fourteen as "available" would tell the reader that
 * Xiaohongshu works when it has never been added, so only the levels this
 * machine actually runs are reported. Pass `all` to get the full catalogue.
 *
 * 1.5 answered plain text, one channel per line, and had no levels; every line
 * counted as available. Both formats are accepted, because a parser that only
 * knows one turns an older or newer install into "installed but broken".
 *
 * @param {string} text
 * @param {{ all?: boolean }} [options]
 * @returns {string[]}
 */
export function parseChannels(text, { all = false } = {}) {
  const raw = String(text ?? '').trim()
  if (raw === '') return []

  try {
    const parsed = JSON.parse(raw)
    const list = Array.isArray(parsed) ? parsed : parsed?.channels
    if (Array.isArray(list)) {
      return list
        .filter((entry) => typeof entry === 'string' || all || (entry?.level ?? 'default') !== 'optional')
        .map((entry) => (typeof entry === 'string' ? entry : entry?.name))
        .filter((name) => typeof name === 'string' && /^[a-z][a-z0-9-]*$/iu.test(name))
    }
  } catch {
    // Not JSON: the 1.5 line format.
  }

  return raw
    .split(/\r?\n/u)
    .map((line) => line.trim().split(/\s+/u)[0])
    .filter((value) => value && /^[a-z][a-z0-9-]*$/iu.test(value))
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
    // 1.6 wraps every answer as `{ ok: false, error }` on failure while still
    // exiting normally, so a successful spawn is not the same as a good answer.
    let envelope
    try {
      envelope = JSON.parse(String(stdout))
    } catch {
      envelope = undefined
    }
    if (envelope && envelope.ok === false) {
      const hint = envelope?.error?.hint ?? envelope?.error?.message ?? BLOCKED.unknown
      return { installed: true, channels: [], hint }
    }
    return { installed: true, channels: parseChannels(stdout) }
  } catch (error) {
    if (error?.code === 'ENOENT') return { installed: false, channels: [], hint: BLOCKED.missing }
    // Installed but not answering: still useful to know it is not usable now.
    return { installed: true, channels: [], hint: describeFailure(error) }
  }
}

/**
 * Read the channel catalogue as settings the user can act on.
 *
 * `probe` answers "can I search right now" with a flat list. A settings page
 * needs more per channel: whether it is on, what it can do, and — when it is on
 * but still unusable — what is missing. The CLI already knows all of it in the
 * `channels` answer, so this reads the same command once and shapes it, rather
 * than shelling out per channel.
 *
 * @param {{ command?: string }} [options]
 * @returns {Promise<{ installed: boolean, version?: string, channels: Array<object>, hint?: string }>}
 */
export async function catalog({ command = 'agent-reach' } = {}) {
  try {
    const { stdout } = await run(command, ['channels'], { timeout: PROBE_TIMEOUT_MS, maxBuffer: MAX_OUTPUT_BYTES })
    let envelope
    try {
      envelope = JSON.parse(String(stdout))
    } catch {
      return { installed: true, channels: [], hint: BLOCKED.unknown }
    }
    if (envelope?.ok === false) {
      return { installed: true, channels: [], hint: envelope?.error?.hint ?? envelope?.error?.message ?? BLOCKED.unknown }
    }

    const channels = (Array.isArray(envelope?.channels) ? envelope.channels : []).map((entry) => {
      // `level` is how the CLI describes the channel's standing: `default` was
      // turned on by setup, `optional` and `experimental` exist but need `add`.
      // The settings page turns that into a switch, so the three states have to
      // survive: on, installable, and on-but-needs-something.
      const level = String(entry?.level ?? 'default')
      const login = entry?.login
      const actions = (Array.isArray(entry?.actions) ? entry.actions : [])
        .map((action) => String(action?.name ?? ''))
        .filter(Boolean)
      return {
        name: String(entry?.name ?? ''),
        description: String(entry?.description ?? ''),
        level,
        // `default` and `experimental` ship enabled; `optional` must be added.
        enabled: level === 'default' || level === 'experimental',
        actions,
        login: login === null || login === undefined
          ? null
          : {
            via: String(login.via ?? ''),
            loggedIn: login.logged_in === true ? true : login.logged_in === false ? false : null,
            command: String(login.command ?? ''),
          },
      }
    }).filter((entry) => entry.name !== '')

    return { installed: true, channels }
  } catch (error) {
    if (error?.code === 'ENOENT') return { installed: false, channels: [], hint: BLOCKED.missing }
    return { installed: true, channels: [], hint: describeFailure(error) }
  }
}

/**
 * Turn one channel on or off.
 *
 * `add` downloads and installs that channel's tools and can take minutes, so it
 * gets its own generous timeout and its failure is reported as the channel's
 * state rather than as a thrown error — the settings page has to be able to say
 * "Xiaohongshu needs a browser" instead of "failed".
 *
 * **`ok` alone does not mean it worked.** `remove` answers
 * `{ ok: true, result: { removed: false } }` for a channel the CLI considers part
 * of its baseline: nothing was uninstalled, the channel still answers searches.
 * Reporting that as "已停用" is the exact lie this module exists to prevent, so
 * the result's own flags decide the answer, not the exit status.
 *
 * @param {string} channel
 * @param {{ enable: boolean, command?: string, args?: string[] }} options
 * @returns {Promise<{ ok: boolean, channel: string, enabled: boolean, message: string }>}
 */
export async function setChannel(channel, { enable, command = 'agent-reach', args = [] } = {}) {
  const name = String(channel ?? '').trim()
  if (!/^[a-z][a-z0-9-]*$/iu.test(name)) {
    return { ok: false, channel: name, enabled: false, message: '渠道名不合法' }
  }
  const verb = enable ? 'add' : 'remove'
  try {
    const { stdout } = await run(command, [...args, verb, name], {
      timeout: CHANNEL_TIMEOUT_MS,
      maxBuffer: MAX_OUTPUT_BYTES,
    })
    let envelope
    try {
      envelope = JSON.parse(String(stdout))
    } catch {
      envelope = undefined
    }
    // `add` reports a failed install inside a successful process, with a hint
    // that names the actual blocker ("CloakBrowser could not be installed and no
    // system Chrome was found"). Passing that through is the whole point: the
    // user can act on it, and "失败" leaves them with nothing to do.
    if (envelope?.ok === false) {
      const hint = envelope?.error?.hint ?? envelope?.error?.message ?? '没成功'
      return { ok: false, channel: name, enabled: false, message: hint }
    }

    // A successful process that changed nothing is not a switch being flipped.
    if (!enable) {
      const removed = envelope?.result?.removed
      if (removed === false) {
        const warnings = Array.isArray(envelope?.result?.warnings) ? envelope.result.warnings : []
        return {
          ok: false,
          channel: name,
          enabled: true,
          // Keep it in the reader's terms: the channel still works, and the
          // reason is that this one ships with the tool.
          message: warnings[0]
            ?? '这个渠道是 Agent Reach 自带的，工具不让卸。要停用它，得在它的配置里关，而不是删工具。',
        }
      }
    }

    return {
      ok: true,
      channel: name,
      enabled: enable,
      message: enable ? `${name} 已启用` : `${name} 已停用`,
    }
  } catch (error) {
    if (error?.code === 'ENOENT') return { ok: false, channel: name, enabled: false, message: BLOCKED.missing }
    if (error?.killed || error?.signal === 'SIGTERM') {
      return {
        ok: false,
        channel: name,
        enabled: false,
        message: `等了 ${Math.round(CHANNEL_TIMEOUT_MS / 60000)} 分钟还没装完；网络慢的话稍后重试，已经装好的部分不用重装`,
      }
    }
    return { ok: false, channel: name, enabled: false, message: describeFailure(error) }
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
    if (Array.isArray(list)) {
      return list.map(normalizeLead).filter((lead) => isUsefulLead(lead))
    }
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
/**
 * How the numbers are named by each backend.
 *
 * They are not nested under `stats` — the real payload puts them at the top of
 * `raw` and calls them `play`, `view`, `like`… So a reader that only looked at
 * `item.stats` recorded `null` for every lead, and the list showed an empty
 * 互动 column for results that had hundreds of views. This map is written from
 * the actual output of `agent-reach <channel> search`.
 */
const STAT_KEYS = {
  play: '播放',
  view: '播放',
  views: '播放',
  like: '点赞',
  likes: '点赞',
  favorite: '收藏',
  collects: '收藏',
  collect: '收藏',
  share: '分享',
  shares: '分享',
  comment: '评论',
  comments: '评论',
  danmaku: '弹幕',
  coin: '投币',
  duration: '时长',
  duration_seconds: '时长秒',
}

/**
 * Pull whatever numbers a result carries into one flat object.
 *
 * Both the top level and `raw` are searched, because the two backends disagree
 * about nesting: ParseHub keeps a `stats` block, Agent Reach spreads the numbers
 * across `raw`. Missing keys are omitted rather than zero-filled — "0 播放" and
 * "没有拿到播放数" are different facts.
 *
 * @param {object} item
 * @returns {Record<string, number> | undefined}
 */
export function collectStats(item) {
  const sources = [item, item?.raw, item?.stats, item?.raw?.stats, item?.media]
  const found = {}
  for (const source of sources) {
    if (!source || typeof source !== 'object') continue
    for (const [key, label] of Object.entries(STAT_KEYS)) {
      const value = source[key]
      if (typeof value === 'number' && Number.isFinite(value)) found[label] = value
    }
  }
  return Object.keys(found).length > 0 ? found : undefined
}

/**
 * The page-furniture text a platform's own search sometimes returns instead of
 * a body.
 *
 * 小红书's search page echoes its company footer, so five results about
 * anything came back carrying 「行吟信息科技（上海）有限公司 地址：上海市黄浦区
 * 马当路388号C座 电话：9501-3888」 as the article. That is not content, and
 * showing it makes the whole result list look broken.
 */
const FOOTER = /(?:行吟信息科技|地址[：:]\s*上海市|电话[：:]\s*9501)/u

/** A query template the platform never filled in: `search_result/?keyword=%25s`. */
const UNFILLED_TEMPLATE = /%25s|%s(?![a-z])/iu

/**
 * Is this result worth keeping?
 *
 * The shapes dropped here are the ones seen in real output:
 *
 *  - a **placeholder URL** (`…/?keyword=%25s`), which is the platform's own
 *    search page rather than a result inside it;
 *  - a **title that is only the URL**, meaning the page had no title to give;
 *  - a body that is **nothing but page furniture** — 小红书's company footer
 *    with no article in it.
 *
 * A result whose body is merely short is kept: two honest sentences are still
 * an answer, and the page marks them as such. The footer sits *alongside* real
 * text in most results, so it is stripped in {@link cleanText} rather than
 * used to throw the row away.
 *
 * @param {{ title?: string, url?: string, body?: string, excerpt?: string }} lead
 * @returns {boolean}
 */
export function isUsefulLead(lead) {
  const url = String(lead?.url ?? '')
  const title = String(lead?.title ?? '').trim()
  if (UNFILLED_TEMPLATE.test(url)) return false
  if (title === '' || title === url) return false
  const prose = cleanText(`${String(lead?.body ?? '')} ${String(lead?.excerpt ?? '')}`)
  // Nothing left after the furniture is removed. An entry with no body at all
  // passes: a title and a link is still a usable lead.
  const raw = `${String(lead?.body ?? '')} ${String(lead?.excerpt ?? '')}`.trim()
  return raw === '' || prose.length > 0
}

/**
 * Drop the page furniture a platform search echoes back inside the text.
 *
 * 小红书's search results each carry the site footer — 「行吟信息科技（上海）有限
 * 公司 地址：上海市黄浦区马当路388号C座 电话：9501-3888」 — glued in front of the
 * note. Left in, every card opens with a company address instead of the thing
 * it is about.
 *
 * Line-based, because the footer arrives as its own line or sentence; a
 * mid-sentence address is rare enough to leave alone rather than risk cutting
 * real prose.
 *
 * @param {string} text
 * @returns {string}
 */
export function cleanText(text) {
  const raw = String(text ?? '')
  if (raw === '') return ''
  // Strip the footer out of each line but keep the line structure: a blank line
  // is a paragraph break in real prose, and dropping it turns an article into
  // one wall of text.
  return raw
    .split(/\r?\n/u)
    .map((line) => line.replace(new RegExp(`${FOOTER.source}[^。\\n]*`, 'gu'), '').trimEnd())
    .filter((line, index, all) => !(line.trim() === '' && (index === 0 || index === all.length - 1)))
    .join('\n')
    .replace(/\n{3,}/gu, '\n\n')
    .trim()
}

function normalizeLead(item) {
  if (typeof item === 'string') return { url: /^https?:/iu.test(item) ? item : '', title: item }
  const url = item?.url ?? item?.link ?? item?.href ?? ''
  const title = item?.title ?? item?.name ?? item?.text?.title ?? ''
  // The description lives in different places per channel: a hint from the raw
  // block, the summary line, or the first part of the text body.
  const text = typeof item?.text === 'string' ? item.text : item?.text?.content
  const excerpt = item?.excerpt ?? item?.desc ?? item?.description ?? item?.raw?.description
    ?? item?.raw?.summary ?? item?.raw?.content
    ?? (typeof text === 'string' ? text.slice(0, 200) : '')
  return {
    url: String(url),
    title: String(title || url),
    excerpt: cleanText(String(excerpt ?? '')).slice(0, 200),
    // The whole body, not a summary.
    //
    // `agent-reach <channel> web search` puts the extracted page text in `text`,
    // and that field is sometimes a full article (thousands of characters) and
    // sometimes only a two-sentence snippet. Keeping all of it is what lets the
    // page say "有全文" and open it in place instead of sending the user to the
    // browser; truncating it here would make every result look like a summary.
    body: cleanText(typeof text === 'string' ? text : ''),
    author: item?.author?.name ?? item?.author ?? item?.user?.name ?? item?.user ?? item?.raw?.owner?.name ?? undefined,
    stats: collectStats(item),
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
    // 1.6 reports a failed action inside a successful process: `{ ok: false,
    // error }` with exit code 0. Treating that as success would hand an empty
    // result list to the caller, which would then look like "nothing found".
    const failure = envelopeFailure(stdout)
    if (failure) return { ok: false, blocked: failure }
    return { ok: true, leads: parseSearchOutput(unwrapEnvelope(stdout)) }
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
    const failure = envelopeFailure(stdout)
    if (failure) return { ok: false, blocked: failure }
    const text = String(unwrapEnvelope(stdout) ?? '')
    const parsed = parseReadOutput(text, target)
    if (parsed.body.trim().length < MIN_USEFUL_BODY) return { ok: false, blocked: BLOCKED.shell }
    return { ok: true, ...parsed }
  } catch (error) {
    return { ok: false, blocked: describeFailure(error) }
  }
}

/**
 * The 1.6 envelope's failure reason, or `undefined` when the answer is good.
 *
 * Agent Reach 1.6 exits 0 even when an action fails, and puts the reason in
 * `error.hint`. A caller that only looks at the exit code reports "found
 * nothing" for a login wall — the exact failure this adapter exists to make
 * impossible.
 *
 * @param {unknown} stdout
 * @returns {string | undefined}
 */
function envelopeFailure(stdout) {
  const raw = String(stdout ?? '').trim()
  if (!raw.startsWith('{')) return undefined
  let parsed
  try {
    parsed = JSON.parse(raw)
  } catch {
    return undefined
  }
  if (parsed?.ok !== false) return undefined
  const reason = `${parsed?.error?.hint ?? ''} ${parsed?.error?.code ?? ''} ${parsed?.error?.message ?? ''}`.toLowerCase()
  if (/login|登录|unauthori[sz]ed|401|403|cookie|验证/.test(reason)) return BLOCKED.login
  if (/timeout|timed out/.test(reason)) return BLOCKED.timeout
  return BLOCKED.unknown
}

/**
 * Strip the 1.6 envelope so the parsers see the payload they expect.
 *
 * `result` holds the channel's own answer — often an object with `items` or a
 * `text` field. Older CLIs printed the payload directly, so a non-envelope
 * answer passes through untouched.
 *
 * @param {unknown} stdout
 * @returns {unknown} the payload, or the input unchanged.
 */
function unwrapEnvelope(stdout) {
  const raw = String(stdout ?? '').trim()
  if (!raw.startsWith('{')) return stdout
  let parsed
  try {
    parsed = JSON.parse(raw)
  } catch {
    return stdout
  }
  if (parsed?.schema_version === undefined || parsed?.result === undefined) return stdout
  const result = parsed.result
  // A read answers with `text`; a search answers with a list under one of the
  // usual names. Re-serialising keeps the parsers' single input type.
  if (typeof result === 'string') return result
  if (result?.text !== undefined) return String(result.text)
  return JSON.stringify(result)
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