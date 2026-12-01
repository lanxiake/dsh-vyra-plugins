/**
 * Identifier generation and validation.
 *
 * Every id is `<prefix><8 lowercase hex>`, e.g. `a_3f9c21ab`. 32 random bits is
 * enough because ids only have to be unique inside one team, and the short, fixed
 * shape keeps them safe as object keys, file names and SQL primary keys.
 *
 * The id a record names is never a session id: an agent keeps its own id while the
 * session carrying it may be replaced (spec §4.1).
 * @module dsh-vyra-agent-team/ids
 */
import { randomBytes } from 'node:crypto'

/** Prefix of a team id. */
export const TEAM_ID_PREFIX = 't_'

/** Prefix of an agent id. */
export const AGENT_ID_PREFIX = 'a_'

/** Prefix of a task id (the spec's own example is `k_1`). */
export const TASK_ID_PREFIX = 'k_'

/** Prefix of a work id (the spec's own example is `w_1`). */
export const WORK_ID_PREFIX = 'w_'

/** Prefix of a task attempt token (the spec's own example is `att_x`). */
export const ATTEMPT_ID_PREFIX = 'att_'

/**
 * The only prefixes this plugin mints, and therefore the only ones `isValidId`
 * accepts. Deliberately closed: a new kind of id is a spec change, not a value a
 * caller may invent.
 * @type {ReadonlySet<string>}
 */
export const KNOWN_ID_PREFIXES = Object.freeze(
  new Set([TEAM_ID_PREFIX, AGENT_ID_PREFIX, TASK_ID_PREFIX, WORK_ID_PREFIX, ATTEMPT_ID_PREFIX]),
)

/** Eight lowercase hex digits: 32 bits of randomness. */
const ID_BODY = /^[0-9a-f]{8}$/

/** Body length in characters. */
const ID_BODY_LENGTH = 8

/**
 * Characters that must never appear in an id, whatever its prefix: they would let an
 * id escape a path segment (`/`, `\`, `..`) or collide with a `scope:name` key (`:`).
 */
const FORBIDDEN_IN_ID = /[/\\:]|\.\./

/**
 * Build `<prefix><8 hex>`.
 * @param prefix - one of this module's `*_ID_PREFIX` values.
 * @returns the new id.
 */
function makeId(prefix) {
  return `${prefix}${randomBytes(4).toString('hex')}`
}

/**
 * Shape only: whether `value` is exactly `prefix` followed by eight lowercase hex
 * digits. Contains **no** whitelist, so this is the one place the "a legal prefix is
 * not rejected for its own characters" claim can be tested against product code.
 *
 * Exported with a `__` prefix because it is internal: callers validate ids with
 * {@link isValidId}, which adds the whitelist and the character gate on top.
 * @param value - the candidate.
 * @param prefix - the expected prefix.
 * @returns true when the value has the id shape for that prefix.
 */
export function __shapeMatches(value, prefix) {
  if (typeof value !== 'string' || typeof prefix !== 'string' || prefix.length === 0) return false
  return (
    value.length === prefix.length + ID_BODY_LENGTH
    && value.startsWith(prefix)
    && ID_BODY.test(value.slice(prefix.length))
  )
}

/**
 * Whether a value is exactly one id of a known kind, safe to use as a key or a file name.
 *
 * Three gates, in this order:
 * 1. the prefix must be one of {@link KNOWN_ID_PREFIXES} — this is what makes "only
 *    these five kinds of id exist" a real constraint rather than a convention;
 * 2. {@link __shapeMatches} — exactly eight lowercase hex digits after the prefix,
 *    checked once (length, prefix, body) rather than as separate checks that each
 *    pass on their own;
 * 3. no `/`, `\`, `:` or `..` anywhere in the value.
 *
 * Gate 2 never constrains the prefix's own characters, so a multi-segment prefix is
 * not rejected for that reason alone. After gate 1 the known prefixes contain none of
 * the gate-3 characters, so gate 3 is unreachable today — it stays as defence in
 * depth for a prefix added to the whitelist later.
 * @param value - the candidate.
 * @param prefix - the expected prefix, e.g. `a_`.
 * @returns true only when `value` is an id with that prefix.
 */
export function isValidId(value, prefix) {
  if (typeof prefix !== 'string' || !KNOWN_ID_PREFIXES.has(prefix)) return false
  if (!__shapeMatches(value, prefix)) return false
  return !FORBIDDEN_IN_ID.test(value)
}

/** @returns a new team id, `t_<8 hex>`. */
export const newTeamId = () => makeId(TEAM_ID_PREFIX)

/** @returns a new agent id, `a_<8 hex>`. */
export const newAgentId = () => makeId(AGENT_ID_PREFIX)

/** @returns a new task id, `k_<8 hex>`. */
export const newTaskId = () => makeId(TASK_ID_PREFIX)

/** @returns a new work id, `w_<8 hex>`. */
export const newWorkId = () => makeId(WORK_ID_PREFIX)

/**
 * @returns a new attempt token, `att_<8 hex>`. It is only valid while the task's
 * `attemptId` still names it; a later attempt makes it stale (spec §3.2).
 */
export const newAttemptId = () => makeId(ATTEMPT_ID_PREFIX)
