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
 * Whether a value is exactly one id of a known kind, safe to use as a key or a file name.
 *
 * Two gates, in this order:
 * 1. the prefix must be one of {@link KNOWN_ID_PREFIXES} — this is what makes "only
 *    these five kinds of id exist" a real constraint rather than a convention;
 * 2. the body must be exactly eight lowercase hex digits, checked once as
 *    `length === prefix.length + 8` plus `startsWith(prefix)` plus `ID_BODY`.
 *
 * The shape gate never constrains the prefix's own characters, so a prefix that
 * carries a regex metacharacter cannot match by accident, and a prefix containing an
 * underscore is not rejected for that reason alone (the whitelist is the only place
 * prefixes are chosen).
 * @param value - the candidate.
 * @param prefix - the expected prefix, e.g. `a_`.
 * @returns true only when `value` is an id with that prefix.
 */
export function isValidId(value, prefix) {
  if (typeof value !== 'string' || typeof prefix !== 'string') return false
  if (!KNOWN_ID_PREFIXES.has(prefix)) return false
  if (value.length !== prefix.length + ID_BODY_LENGTH) return false
  if (!value.startsWith(prefix)) return false
  if (!ID_BODY.test(value.slice(prefix.length))) return false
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
