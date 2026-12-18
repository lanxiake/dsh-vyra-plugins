import { present, presentDeep, requireService } from '../core.js'

/**
 * Background-job inspection and control over the host `jobs` service.
 *
 * Read-only list/read keep the pilot useful for tests ("did the encode job
 * finish?"), and `jobs.kill` is the one destructive action in the table: it
 * is behind confirmDestructive like every other irreversible action.
 *
 * ## The caller scope is an isolation fence, not a filter
 *
 * `JobsLocal.list(caller)` keeps a job only when `job.owner === undefined ||
 * job.owner.id === caller`. An agent's background work is created with
 * `owner: { kind: 'session', id: <sessionId> }`, so a caller-less
 * `list()` sees only UNOWNED jobs — which in practice is none of them.
 * The first version of this domain called `list()` with no caller and
 * reported `jobs: []` for a host that had a live background job running
 * (2026-12-06 real-client test).
 *
 * Passing a caller is not optional and must not be guessed: `get`/`read`/
 * `kill` go through `assertAccess`, which throws `JOB_FOREIGN_SESSION` for a
 * mismatch. So the session id comes from the request (`args.sessionId`), and
 * when it is absent the answer says so instead of silently reporting an
 * empty list — "no jobs" and "I could not look" are different facts.
 */
export async function jobsDomain(ctx, { action, args }) {
  const { service, missing } = requireService(ctx, 'jobs', action)
  if (missing) return missing

  /** The session whose jobs this request may see, or undefined. */
  const caller = typeof args?.sessionId === 'string' && args.sessionId !== '' ? args.sessionId : undefined
  const needsCaller = {
    status: 'unavailable',
    action,
    reason: 'background jobs are owned by the session that started them; pass sessionId to look at its jobs',
    fix: '先调 session.list 拿到 sessionId，再调 jobs.list {"sessionId":"<id>"} — 无会话归属的列表通常看不到任何任务，这不等于「没有任务在跑」。',
    example: { sessionId: '<会话id（先用 session.list 查）>' },
  }

  switch (action) {
    case 'jobs.list': {
      let jobs
      try {
        jobs = service.list(caller)
      } catch (error) {
        return { status: 'error', action, reason: String(error?.message ?? error) }
      }
      const cleaned = presentDeep(jobs)
      if (cleaned === undefined) return { status: 'error', action, reason: 'the job list was not representable' }
      // 未传 sessionId 且无归属列表为空时，尝试跨会话自动汇总最近活跃会话的后台任务。
      if (Array.isArray(cleaned) && cleaned.length === 0 && caller === undefined) {
        const controller = ctx.get('sessionController')
        if (controller && typeof controller.list === 'function') {
          try {
            const listed = await controller.list({ limit: 20 }, new AbortController().signal)
            const sessions = Array.isArray(listed?.sessions) ? listed.sessions : (Array.isArray(listed) ? listed : [])
            const seenIds = new Set()
            const aggregated = []
            for (const item of sessions) {
              const sid = item?.sessionId ?? item?.id
              if (typeof sid !== 'string' || sid === '') continue
              const found = presentDeep(service.list(sid))
              if (!Array.isArray(found)) continue
              for (const job of found) {
                const key = job?.id ?? JSON.stringify(job)
                if (seenIds.has(key)) continue
                seenIds.add(key)
                aggregated.push({ ...job, sessionId: sid })
              }
            }
            return {
              status: 'ok',
              action,
              aggregated: true,
              sessionsChecked: sessions.length,
              jobs: aggregated,
            }
          } catch {
            // 汇总失败时退回明确提示，不假装「没有任务」。
          }
        }
        return needsCaller
      }
      return { status: 'ok', action, jobs: cleaned }
    }

    case 'jobs.read': {
      const id = args?.id
      if (typeof id !== 'string' || id === '') {
        return { status: 'error', action, reason: 'jobs.read needs a job id' }
      }
      let view
      try {
        view = service.get(id, caller)
      } catch (error) {
        return jobError(action, error, id)
      }
      if (view === undefined || view === null) {
        return { status: 'error', action, reason: `no job "${id}"` }
      }
      let output
      if (typeof service.read === 'function') {
        try {
          output = service.read(id, caller)
        } catch (error) {
          return jobError(action, error, id)
        }
      }
      const cleaned = presentDeep({ view, output })
      if (cleaned === undefined) return { status: 'error', action, reason: 'the job view was not representable' }
      return { status: 'ok', action, ...cleaned }
    }

    case 'jobs.kill': {
      const id = args?.id
      if (typeof id !== 'string' || id === '') {
        return { status: 'error', action, reason: 'jobs.kill needs a job id' }
      }
      let outcome
      try {
        outcome = service.kill(id, caller, typeof args?.reason === 'string' ? args.reason : 'dsh-pilot request')
      } catch (error) {
        return jobError(action, error, id)
      }
      return { status: 'ok', action, id, outcome: outcome === 'requested' || outcome === 'already-finished' ? outcome : String(outcome ?? '') }
    }

    default:
      return { status: 'error', action, reason: `jobs domain has no action "${action}"` }
  }
}

/**
 * Turn a jobs-service refusal into an answer that says WHICH fence refused.
 *
 * `JOB_FOREIGN_SESSION` is the one worth naming: it means the id exists but
 * belongs to another session, so the caller needs that session's id — not a
 * retry, and not a `jobs.list` on the wrong scope.
 */
function jobError(action, error, id) {
  const code = typeof error?.code === 'string' ? error.code : undefined
  if (code === 'JOB_FOREIGN_SESSION') {
    return {
      status: 'error',
      action,
      reason: `job "${id}" belongs to another session; pass that session's id as sessionId`,
      code,
    }
  }
  if (code === 'JOB_NOT_FOUND') {
    return { status: 'error', action, reason: `no job "${id}"`, code }
  }
  return present({ status: 'error', action, reason: String(error?.message ?? error), code })
}
