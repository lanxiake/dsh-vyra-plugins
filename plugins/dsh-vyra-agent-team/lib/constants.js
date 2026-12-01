/**
 * Values every other module of this plugin agrees on.
 *
 * The status sets are transcribed verbatim from the design spec
 * (`docs/superpowers/specs/2026-12-01-dsh-vyra-agent-team-design.md`): §6.1 for
 * agents, §6.2 for tasks, §6.3 for work, §10.3 for the UI-only visual states.
 * Adding or renaming a member here is a spec change, not a local decision.
 * @module dsh-vyra-agent-team/constants
 */

/**
 * Agent status (spec §6.1, `teams/<teamId>.json` `agents[*].status`).
 * `stopping` and `spawnError` are side booleans on the same record, not statuses.
 * @type {ReadonlyArray<string>}
 */
export const AGENT_STATUS = Object.freeze(['idle', 'working', 'removed'])

/**
 * Task status (spec §6.2): `pending → claimed → in_progress → (completed|failed|cancelled)`.
 * `claimed` cannot jump straight to `completed`.
 * @type {ReadonlyArray<string>}
 */
export const TASK_STATUS = Object.freeze([
  'pending',
  'claimed',
  'in_progress',
  'completed',
  'failed',
  'cancelled',
])

/**
 * Work status (spec §6.3, the scheduler's ledger in `work.sqlite`).
 * @type {ReadonlyArray<string>}
 */
export const WORK_STATUS = Object.freeze(['queued', 'running', 'waiting', 'done', 'failed', 'stopped'])

/**
 * Task states derived for the UI only (spec §10.3), never written to disk.
 * `in_progress` shows as `running`, and `pending` shows as `open`/`blocked`.
 * @type {ReadonlyArray<string>}
 */
export const VISUAL_TASK_STATE = Object.freeze([
  'open',
  'blocked',
  'claimed',
  'running',
  'completed',
  'failed',
  'cancelled',
])

/** Task statuses that admit no further transition (spec §6.2). */
export const TERMINAL_TASK_STATUS = new Set(['completed', 'failed', 'cancelled'])

/** Work statuses that admit no further transition (spec §6.3). */
export const TERMINAL_WORK_STATUS = new Set(['done', 'failed', 'stopped'])

/**
 * Lease on an inbox row being delivered (spec §7.5). A claim older than this may be
 * retried, so a crash mid-delivery cannot lose a message forever.
 */
export const MAILBOX_LEASE_MS = 60_000

/** Client poll period while a team is on screen (spec §10.4). */
export const POLL_HOT_MS = 1000

/** Client poll period while merely probing for changes (spec §10.4). */
export const POLL_PROBE_MS = 5000

/** Upper bound on the members of one team. */
export const MAX_AGENTS_PER_TEAM = 12

/**
 * System-prompt section that carries an agent's persona (spec §4.2). Its `order`
 * is 10100, and the section is written once at session creation (§9.3).
 */
export const IDENTITY_SECTION = 'agent-team:identity'

/** Path prefix of this plugin's own HTTP routes (spec §15). */
export const ROUTE_PREFIX = '/api/agent-team/'
