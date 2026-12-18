import { present, presentDeep } from '../core.js'

/**
 * Agent-team driving over dsh-vyra-agent-team's own HTTP surface.
 *
 * The team plugin registered exactly one set of loopback routes
 * (`/api/agent-team/<op>`), and its route layer already owns every judgement
 * that matters — body validation, write-lock (`read-only` on a held lock),
 * team existence, kick scheduling. Duplicating any of that here would fork the
 * rules; calling in-process would fork the transports. So this domain speaks
 * HTTP to its own loopback listener, the same way the team panel does.
 *
 * `team.op` carries `op: 'create-task' | 'send-user-message' | …` plus the
 * op's own body as `body`, and refuses an unknown op locally (the op table is
 * public contract, `OP` in the team plugin's web-routes).
 */

/** The ops the team plugin's route table accepts (its public contract). */
export const TEAM_OPS = Object.freeze([
  'snapshot',
  'list-teams',
  'create-team',
  'claim-team',
  'release-team',
  'create-bot',
  'save-bot',
  'delete-bot',
  'save-agent',
  'delete-agent',
  'halt',
  'resume',
  'create-task',
  'cancel-task',
  'send-user-message',
  'team-workspace',
  'log-tail',
  'model-catalog',
  'save-default-model',
])

function teamUrl(origin, op) {
  return new URL(`/api/agent-team/${op}`, origin)
}

/**
 * One POST against the team surface.
 *
 * @param fetcher `fetch` (or a test double).
 * @param origin the web server origin, e.g. http://127.0.0.1:49503
 */
async function teamPost(fetcher, origin, op, body) {
  let response
  try {
    response = await fetcher(teamUrl(origin, op), {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin },
      body: JSON.stringify(body ?? {}),
    })
  } catch (error) {
    return { status: 'unavailable', reason: `cannot reach the agent-team surface: ${String(error?.message ?? error)}` }
  }
  const text = await response.text()
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch {
    return {
      status: 'error',
      reason: `agent-team surface answered HTTP ${response.status} with non-JSON (is the dsh-vyra-agent-team plugin active?)`,
      httpStatus: response.status,
    }
  }
  return { parsed, httpStatus: response.status }
}

/**
 * Adapt a team answer into the pilot's status shape.
 *
 * TWO response shapes exist on that surface, and both are real:
 *
 *  - `snapshot` answers the BARE snapshot document (plus an ETag header) —
 *    it is the panel's polling entry point and the document IS the payload;
 *  - every other op answers the envelope `{ ok, value }` / `{ ok, error }`.
 *
 * A responder that only understood the envelope read `snapshot`'s bare
 * document as "no ok field, no error field" and reported
 * `agent-team op failed (HTTP 200)` — the 2026-12-06 coverage run. So a 2xx
 * answer without `ok` is treated as a successful bare payload, and the
 * envelope rules apply only when `ok` is present.
 */
function fromEnvelope(action, parsed, httpStatus) {
  if (parsed !== null && typeof parsed === 'object' && (parsed.ok === true || parsed.ok === false)) {
    if (parsed.ok === true) {
      return present({ status: 'ok', action, value: presentDeep(parsed.value) })
    }
    const error = parsed.error ?? {}
    const status = error.code === 'unauthorized' || error.code === 'auth-unavailable'
      ? 'unavailable'
      : 'error'
    return present({
      status,
      action,
      reason: typeof error.message === 'string' ? error.message : `agent-team op failed (HTTP ${httpStatus})`,
      teamCode: error.code,
      httpStatus,
    })
  }
  // A bare payload: `snapshot` answers the document itself.
  if (httpStatus >= 200 && httpStatus < 300) {
    return present({ status: 'ok', action, value: presentDeep(parsed) })
  }
  return present({
    status: 'error',
    action,
    reason: `agent-team surface answered HTTP ${httpStatus} without an envelope`,
    httpStatus,
  })
}

export async function teamDomain(ctx, { action, args }, deps = {}) {
  const fetcher = deps.fetch ?? (typeof globalThis.fetch === 'function' ? globalThis.fetch : undefined)
  const origin = deps.originOf ? deps.originOf(ctx) : ctx.__pilotOrigin
  if (typeof fetcher !== 'function') {
    return { status: 'unavailable', action, reason: 'no fetch implementation is available in this process' }
  }
  if (typeof origin !== 'string' || origin === '') {
    return { status: 'unavailable', action, reason: 'the web server origin is not known yet; retry once it is up' }
  }

  if (action === 'team.list') {
    const outcome = await teamPost(fetcher, origin, 'list-teams', args ?? {})
    if (outcome.reason !== undefined) return present({ ...outcome, action })
    return fromEnvelope(action, outcome.parsed, outcome.httpStatus)
  }

  if (action === 'team.snapshot') {
    // 缺 teamId 时服务端只回一句「缺少 teamId」，调用方还要再猜下一步。
    // 在本地先拦下并写清流程：先 team.list 拿 id，再带 teamId 调快照。
    const teamId = typeof args?.teamId === 'string' && args.teamId !== ''
      ? args.teamId
      : (typeof args?.id === 'string' && args.id !== '' ? args.id : undefined)
    if (teamId === undefined) {
      return {
        status: 'error',
        action,
        reason: 'team.snapshot needs a teamId; call team.list first to get one',
        teamCode: 'invalid',
        fix: '先调 team.list 列出团队拿到 id，再调 team.snapshot {"teamId":"t_…"}',
        example: { teamId: 't_1a2b3c4d' },
      }
    }
    const outcome = await teamPost(fetcher, origin, 'snapshot', { ...(args ?? {}), teamId })
    if (outcome.reason !== undefined) return present({ ...outcome, action })
    return fromEnvelope(action, outcome.parsed, outcome.httpStatus)
  }

  if (action === 'team.op') {
    const op = args?.op
    if (typeof op !== 'string' || op === '') {
      return { status: 'error', action, reason: 'team.op needs an op name; call pilot.actions and see the team surface docs, or read the op list in this plugin\'s README' }
    }
    if (!Object.prototype.hasOwnProperty.call(Object.fromEntries(TEAM_OPS.map((name) => [name, true])), op)) {
      return { status: 'error', action, reason: `unknown team op "${op}"; valid ops: ${TEAM_OPS.join(', ')}` }
    }
    const body = args?.body
    if (body !== undefined && (body === null || typeof body !== 'object' || Array.isArray(body))) {
      return { status: 'error', action, reason: 'team.op body must be a JSON object when present' }
    }
    const outcome = await teamPost(fetcher, origin, op, body ?? {})
    if (outcome.reason !== undefined) return present({ ...outcome, action })
    return fromEnvelope(action, outcome.parsed, outcome.httpStatus)
  }

  return { status: 'error', action, reason: `team domain has no action "${action}"` }
}
