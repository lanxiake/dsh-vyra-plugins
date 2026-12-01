/**
 * "@Name" in a team message: which agents were called, and which names may be called.
 *
 * One rule set is read everywhere: the group host decides who answers from it, and the
 * UI draws the same spans, so what the user sees called is what gets called. It is pure
 * — no state, no I/O — so both sides import it.
 *
 * Six boundaries, each one a bug that calls the wrong person:
 *
 *  1. Code (fenced blocks, inline code) and Markdown link text are literal text: an
 *     example message in a code sample must not ring anyone.
 *  2. Names match longest first, so "@Alice" is never read as a shorter "@Al", and a
 *     name may hold spaces ("@小 王").
 *  3. A name must not run on into a longer word: "@Alice2" is not "@Alice".
 *  4. "@" must not be glued to a preceding word: "foo@Alice" is an address.
 *  5. `all`/`everyone`/`所有人`/`全体` address everybody; `user`/`you` are the human.
 *  6. Matching is case-insensitive, so the roster may never hold two names that differ
 *     only in case — nothing could tell them apart.
 * @module dsh-vyra-agent-team/mentions
 */

/**
 * Words that may not be an agent name.
 *
 * `all`/`everyone`/`所有人`/`全体` already mean "everybody" to a broadcast, so an agent
 * named `all` would be called by every broadcast. `user`/`you` are what a group log and
 * an agent's own transcript call the human, so such a name would read as the human.
 * All comparisons are case-insensitive.
 * @type {ReadonlySet<string>}
 */
export const RESERVED_NAMES = new Set(['user', 'you', 'all', 'everyone', '所有人', '全体'])

/** The two reserved words that stand for the human rather than for everybody. */
const USER_WORDS = ['user', 'you']

/** Longest name allowed, so one typo cannot swallow half a message. */
export const MAX_NAME_LENGTH = 32

/**
 * What may follow a NAME without making it a longer word: Latin letters, digits, `_`,
 * `-` and `/` all do (["@MiniMax", "@docs/guide.md"]). CJK is NOT listed: a Chinese
 * sentence puts a name straight against its neighbours — "，", "。", "去" — and a
 * Chinese name has to stop where the name stops. That is what makes
 * "@小 王 去改接口" come back as "小 王" instead of running into the instruction.
 *
 * The trade this buys: a Chinese name also matches as the PREFIX of a longer Chinese
 * word ("@后端服务" also reads as the agent "后端"). Longest-first ordering is what
 * keeps "后端服务" ahead of "后端"; see `__mentionSpans`.
 */
const NAME_GOES_ON = /^[\p{Script=Latin}\p{N}_\-/\\]/u

/**
 * What may follow a BROADCAST word. Strict, and deliberately not `NAME_GOES_ON`: a
 * broadcast that leaks through calls forty agents for a sentence about the word
 * "所有人", while one that fails to fire leaves the message unanswered — the quieter
 * failure is the one to prefer. So a broadcast word must end on whitespace, a
 * punctuation mark, or the end of the text — never on any word character, CJK included.
 */
const BROADCAST_GOES_ON = /^[\p{L}\p{N}_]/u

/**
 * What may sit right before "@" and still leave it a mention: nothing, or anything but
 * the body of a word or an address ("a@b", "medium.com/@Writer").
 */
const ADDRESS_BEFORE = /[\p{Script=Latin}\p{N}_./]/u

/**
 * The spaces a name may be written with, and the one it is compared as.
 *
 * An IME types `　` (U+3000) for what the user means as a space, so `小　王` has to be
 * the same agent as `小 王` — otherwise the name is valid but can never be matched.
 * Like Go's `FoldSpace`, this folds space RUNS to a single plain space rather than
 * deleting them: deleting would make `小 王` and `小王` the same name, and those are two
 * different people. Whitespace that separates lines stays distinct.
 */
const SPACES = /[^\S\n\r]+/g

/** A name as it is compared: outer spaces trimmed, inner spaces folded to one ASCII space. */
const normalizeName = text => String(text ?? '').trim().replace(SPACES, ' ')

/**
 * Fenced code (closed, or running to the end of the text), inline code, and Markdown
 * links with an optional title. Every character one of these matches is literal text.
 */
const LITERAL = /```[\s\S]*?(?:```|$)|`[^`\n]*`|\[[^\]\n]*\]\([^)\s]*(?:\s+(?:"[^"\n]*"|'[^'\n]*'))?\)/g

/**
 * The names a message may call, longest first.
 *
 * Names are trimmed (full-width spaces folded, see `SPACES`); blank entries, names
 * unusable as an `@` target (`@`, backtick, line break) and names longer than
 * `MAX_NAME_LENGTH` are dropped — a roster that skipped `nameProblem` still cannot get
 * an over-long name matched. Repeats collapse case-insensitively, so a sloppy roster
 * still parses sanely instead of throwing.
 * @param {Iterable<unknown>} names
 * @returns {{ name: string, lower: string, length: number }[]}
 */
function callableNames(names) {
  const seen = new Set()
  const callable = []
  for (const candidate of names ?? []) {
    const name = normalizeName(candidate)
    if (name === '' || name.length > MAX_NAME_LENGTH || /[@`\r\n]/.test(name)) continue
    const lower = name.toLowerCase()
    if (seen.has(lower)) continue
    seen.add(lower)
    callable.push({ name, lower, length: name.length })
  }
  return callable.sort((a, b) => b.length - a.length)
}

/**
 * Spans of literal text (code, link text) that mentions must not be read from.
 * @param {string} text
 * @returns {{ start: number, end: number }[]}
 */
function literalSpans(text) {
  return [...text.matchAll(LITERAL)].map(match => ({
    start: match.index,
    end: match.index + match[0].length,
  }))
}

const overlaps = (spans, start, end) => spans.some(span => start < span.end && span.start < end)

/**
 * Walks every `@` that could start a mention, in reading order.
 *
 * Exposed for the UI (which draws exactly these spans) and for tests that need to see
 * where a match stopped; `parseMentions` is the same walk returning bare names.
 * @param {string} text
 * @param {Iterable<unknown>} names  the roster's agent names
 * @returns {{ start: number, end: number, name: string }[]}
 */
export function __mentionSpans(text, names) {
  const value = String(text ?? '')
  const callable = callableNames(names)
  const skip = literalSpans(value)
  const spans = []
  for (let at = value.indexOf('@'); at !== -1; at = value.indexOf('@', at + 1)) {
    if (at > 0 && ADDRESS_BEFORE.test(value[at - 1])) continue
    if (overlaps(skip, at, at + 1)) continue
    const rest = value.slice(at + 1)
    // Longest first. For Latin names the trailing boundary would catch a shorter match
    // anyway ("@Alice" fails as "Al" because "i" follows); for Chinese names it would
    // not ("@后端服务" passes as "后端", since "服" is not a Latin word body) — there the
    // order is the only thing that puts "后端服务" ahead of "后端".
    // The name is compared space-folded, so "@小　王" (IME full-width space) still calls
    // "小 王" and comes back spelled the roster's way.
    const hit = callable.find(candidate => {
      const window = normalizeName(rest.slice(0, candidate.length))
      return window.length === candidate.length
        && window.toLowerCase() === candidate.lower
        && !NAME_GOES_ON.test(rest.slice(candidate.length))
    })
    if (!hit) continue
    const end = at + 1 + hit.length
    spans.push({ start: at, end, name: hit.name })
    at = end - 1
  }
  return spans
}

/**
 * The agents a message calls, in order of first appearance and without repeats.
 *
 * Case-insensitive; each name comes back as the roster spells it. Reserved words
 * (`all`, `everyone`, …) are not returned: they address everybody, which is a decision
 * about the whole message — `mentionsEveryone` answers it.
 * @param {string} text
 * @param {Iterable<unknown>} names
 * @returns {string[]}
 */
export function parseMentions(text, names) {
  const called = []
  for (const span of __mentionSpans(text, names)) {
    if (!called.includes(span.name)) called.push(span.name)
  }
  return called
}

/**
 * Whether a message addresses everybody — a reserved broadcast word, outside code and
 * not glued to a preceding word.
 * @param {string} text
 * @returns {boolean}
 */
export function mentionsEveryone(text) {
  const value = String(text ?? '')
  const words = [...RESERVED_NAMES]
    .filter(word => !USER_WORDS.includes(word))
    .sort((a, b) => b.length - a.length)
  const skip = literalSpans(value)
  return broadcastSpans(value, words, skip).length > 0
}

/**
 * Spans of the broadcast words in `text`, in reading order (empty when there are none).
 *
 * Judged with the strict `BROADCAST_GOES_ON`, not the permissive name boundary.
 * @param {string} value
 * @param {string[]} words
 * @param {{ start: number, end: number }[]} skip
 * @returns {{ start: number, end: number, word: string }[]}
 */
function broadcastSpans(value, words, skip) {
  const spans = []
  for (let at = value.indexOf('@'); at !== -1; at = value.indexOf('@', at + 1)) {
    if (at > 0 && ADDRESS_BEFORE.test(value[at - 1])) continue
    if (overlaps(skip, at, at + 1)) continue
    const rest = value.slice(at + 1)
    const hit = words.find(word => rest.slice(0, word.length).toLowerCase() === word.toLowerCase()
      && !BROADCAST_GOES_ON.test(rest.slice(word.length)))
    if (!hit) continue
    const end = at + 1 + hit.length
    spans.push({ start: at, end, word: hit })
    at = end - 1
  }
  return spans
}

/**
 * Who a message is for, in one answer.
 *
 * Prefer this to calling `parseMentions` alone: "@all 集合" returns no agent names, so a
 * caller reading only `parseMentions` would quietly leave the message unanswered
 * instead of broadcasting it. Here the broadcast is part of the same answer.
 * @param {string} text
 * @param {Iterable<unknown>} names
 * @returns {{ agents: string[], everyone: boolean }}
 */
export function resolveAudience(text, names) {
  return { agents: parseMentions(text, names), everyone: mentionsEveryone(text) }
}

/**
 * Why `name` cannot be an agent name, or `null` when it can.
 *
 * `roster` holds the names already taken. Because matching is case-insensitive,
 * `alice` next to `Alice` would ring the same agent — whichever the roster spells
 * first — so a name that differs from a taken one only by case or surrounding spaces
 * is a duplicate. The same spelling is the roster's own name and is not a problem.
 * @param {unknown} name
 * @param {Iterable<unknown>} [roster]  names already in use
 * @returns {string | null}  a sentence the user can act on, or `null` when the name is fine
 */
export function nameProblem(name, roster = []) {
  const candidate = normalizeName(name)
  if (candidate === '') return '名字不能为空'
  const lower = candidate.toLowerCase()
  if (RESERVED_NAMES.has(lower)) {
    return `"${candidate}" 是保留词（广播或代表用户），不能当名字`
  }
  if (/[@`\r\n]/.test(candidate)) return '名字里不能有 @、反引号或换行，会让 @ 提及解析错'
  if (candidate.length > MAX_NAME_LENGTH) return `名字最长 ${MAX_NAME_LENGTH} 个字符`
  const taken = (roster ?? []).map(entry => normalizeName(entry))
  const same = taken.find(entry => entry === candidate)
  if (same !== undefined) return null
  const clash = taken.find(entry => entry !== '' && entry.toLowerCase() === lower)
  if (clash !== undefined) return `与已有名字 "${clash}" 重名（忽略大小写）`
  return null
}