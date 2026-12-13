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
 * The key two names are the same agent under, or null when nothing may take this name.
 *
 * This is the ONE place name identity is decided. The parser groups a roster by it and
 * `nameProblem` refuses a name that collides on it, so "may this name exist?" and "which
 * agent does @X reach?" can never drift apart. It folds in the other direction too:
 * `小王` and `小 王` key to the same agent, because "@小 王" would otherwise reach the
 * same reading as "@小王" and whoever the roster happens to list first would answer.
 * @param {unknown} text
 * @returns {string | null}  lowercased, fold-space, space-free key; `null` if unusable
 */
export function nameKey(text) {
  const name = normalizeName(text)
  if (name === '' || name.length > MAX_NAME_LENGTH || /[@`\r\n]/.test(name)) return null
  return name.toLowerCase().replace(/ /g, '')
}

/**
 * Fenced code (closed, or running to the end of the text), inline code, and Markdown
 * links with an optional title. Every character one of these matches is literal text.
 */
const LITERAL = /```[\s\S]*?(?:```|$)|`[^`\n]*`|\[[^\]\n]*\]\([^)\s]*(?:\s+(?:"[^"\n]*"|'[^'\n]*'))?\)/g

/**
 * The names a message may call, longest first.
 *
 * A roster that skipped `nameProblem` still cannot get a blank, over-long or unusable
 * name matched, and names that key to the same agent (see `nameKey`) collapse to the
 * first one listed — a sloppy roster parses sanely instead of throwing.
 * @param {Iterable<unknown>} names
 * @returns {{ name: string, lower: string, length: number }[]}
 */
function callableNames(names) {
  const seen = new Set()
  const callable = []
  for (const candidate of names ?? []) {
    const key = nameKey(candidate)
    if (key === null || seen.has(key)) continue
    seen.add(key)
    const name = normalizeName(candidate)
    callable.push({ name, lower: name.toLowerCase(), length: name.length })
  }
  return callable.sort((a, b) => b.length - a.length)
}

/**
 * **agent id → 名册里的名字**，供 `@b_6d1fcec1` 这种形态回查。
 *
 * ## 为什么需要它（2026-12-07，「需求官」审出来的静默失败面）
 *
 * 引用 chip 的 `ref` 存的是 **agentId**，而 `codec.serialize(ref)` 决定正文里写什么。
 * 我们的 codec 写的是 `@名字`（这条对），但**万一 codec 走的是 ref**（宿主某条路径上
 * `clipboardText` / 持久化草稿恢复都可能如此），正文里就会出现 `@b_6d1fcec1`。
 * 而 `__mentionSpans` 只按**名字**匹配 → 认不出来 → 整条消息静默回退给 Lead。
 *
 * 实测（真实名册）：`parseMentions('@b_6d1fcec1 …')` 返回 `[]`；用户看到的是
 * "我 @ 了架构师，答话的却是 Lead"，且没有任何报错。
 *
 * 所以这里把 id 也当成一个可匹配的"别名"，匹配成功后仍然回**名册里的名字**
 * （下游路由按名字走）。
 */
const ID_ALIASES = new WeakMap()

/**
 * 给一份名册登记 `id -> name` 别名（幂等）。
 *
 * @param {Iterable<unknown> | object} roster - 名册条目（`{ id, name }`）数组，或**任意容器**
 * @param {Iterable<object>} [entries] - 当 `roster` 是名字数组时，用它给 id 表（见下）
 * @returns {Map<string, string>} id（小写）→ 名册拼写
 *
 * ## 两种调用形态
 *
 * ```js
 * // ① 直接给带 id 的条目：表挂在**这个数组**上
 * registerAgentIds([{ id: 'a_1', name: '架构师' }])
 *
 * // ② 给名字数组 + 条目：表挂在**名字数组**上（解析时传的就是它）
 * const names = entries.map(e => e.name)
 * registerAgentIds(names, entries)
 * ```
 *
 * ② 是生产路径：`parseMentions(text, names)` 收的是名字数组，而 id 来自名册条目。
 * 两者必须是**同一个容器**（WeakMap 键），否则解析时查不到表。
 */
export function registerAgentIds(roster, entries) {
  const source = Array.isArray(entries) ? entries : roster
  const map = new Map()
  // `source` 可能是 `null` / 数字 / 字符串 —— 那些都"没有条目可登记"，
  // 不能直接 `for...of`（数字不可迭代，会 TypeError）。
  const list = source !== null && typeof source === 'object' && typeof source[Symbol.iterator] === 'function'
    ? source
    : []
  for (const entry of list) {
    if (entry === null || typeof entry !== 'object') continue
    const id = typeof entry.id === 'string' ? entry.id.trim() : ''
    const name = typeof entry.name === 'string' ? entry.name.trim() : ''
    if (id === '' || name === '') continue
    map.set(id.toLowerCase(), name)
  }
  // 表挂在"解析时会传进来的那个容器"上。
  if (roster !== null && typeof roster === 'object') ID_ALIASES.set(roster, map)
  return map
}

/** 取上一次给这份名册登记的别名表（没有就空表）。 */
function aliasesOf(names) {
  if (names !== null && typeof names === 'object' && ID_ALIASES.has(names)) return ID_ALIASES.get(names)
  return new Map()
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
  const aliases = aliasesOf(names)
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
    if (hit) {
      const end = at + 1 + hit.length
      spans.push({ start: at, end, name: hit.name })
      at = end - 1
      continue
    }
    // ② agentId 形态（`@b_6d1fcec1`）：正文里出现 id 时也认，仍然回**名册里的名字**。
    //    只有登记过 `registerAgentIds` 才有别名表；没登记就是空表、这一段不生效。
    if (aliases.size === 0) continue
    let matched = null
    for (const [id, name] of aliases) {
      if (rest.toLowerCase().startsWith(id) === false) continue
      // id 后面不能再接 Latin 词体（`@b_6d1fcec10` 不该命中 `b_6d1fcec1`）。
      if (NAME_GOES_ON.test(rest.slice(id.length))) continue
      if (matched === null || id.length > matched.id.length) matched = { id, name }
    }
    if (matched === null) continue
    const end = at + 1 + matched.id.length
    spans.push({ start: at, end, name: matched.name })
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
 * `roster` holds the names already taken. Names are compared by `nameKey` — the same key
 * the parser groups the roster by — so no name can pass this check and then be reachable
 * as the same agent as another one. Any name sharing a key with a taken name is refused
 * (`小王` vs `小 王`, `Alice` vs `alice`, `小　王` vs `小 王`), reported as the roster's
 * spelling. That includes re-submitting a name the roster already holds, because the
 * roster's spellings of one key normalize to the same string and cannot be told apart.
 * @param {unknown} name
 * @param {Iterable<unknown>} [roster]  names already in use
 * @returns {string | null}  a sentence the user can act on, or `null` when the name is free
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
  const key = nameKey(candidate)
  // The parser groups the roster by `nameKey`, so two names are the same agent exactly
  // when their keys match — that is the duplicate test, and it is why this uses the same
  // key the parser uses: "may this name exist?" and "@X reaches whom?" cannot drift.
  //
  // There is exactly ONE spelling of a key a roster can hold without ambiguity, and the
  // roster has no way to record which of its own entries it was: `小 王` and `小　王`
  // normalize to the very same string, so re-submitting the roster's name is
  // indistinguishable from re-submitting a different spelling of it. The safe reading is
  // to report it: a false "重名" on a name the roster already holds costs a retry, while
  // a missed one plants two agents behind one @.
  const taken = (roster ?? []).map(entry => normalizeName(entry))
  const holder = taken.find(text => nameKey(text) === key)
  if (holder !== undefined) return `与已有名字 "${holder}" 重名（空格与大小写不敏感）`
  return null
}