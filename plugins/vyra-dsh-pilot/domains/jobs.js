import { present, presentDeep, requireService } from '../core.js'

/**
 * Background-job inspection and control over the host `jobs` service.
 *
 * Read-only list/read keep the pilot useful for tests ("did the encode job
 * finish?"), and `jobs.kill` is the one destructive action in the table: it
 * is behind confirmDestructive like every other irreversible action.
 *
 * The jobs service is caller-scoped: `list(caller?)` filters to a session's
 * own jobs when a caller id is supplied. The pilot leaves that off — it sees
 * the same global list the CLI's own job tools report.
 */
export async function jobsDomain(ctx, { action, args }) {
  const { service, missing } = requireService(ctx, 'jobs', action)
  if (missing) return missing

  switch (action) {
    case 'jobs.list': {
      let jobs
      try {
        jobs = service.list()
      } catch (error) {
        return { status: 'error', action, reason: String(error?.message ?? error) }
      }
      const cleaned = presentDeep(jobs)
      if (cleaned === undefined) return { status: 'error', action, reason: 'the job list was not representable' }
      return { status: 'ok', action, jobs: cleaned }
    }

    case 'jobs.read': {
      const id = args?.id
      if (typeof id !== 'string' || id === '') {
        return { status: 'error', action, reason: 'jobs.read needs a job id' }
      }
      let view
      try {
        view = service.get(id)
      } catch (error) {
        return { status: 'error', action, reason: String(error?.message ?? error) }
      }
      if (view === undefined || view === null) {
        return { status: 'error', action, reason: `no job "${id}"` }
      }
      let output
      if (typeof service.read === 'function') {
        try {
          output = service.read(id)
        } catch (error) {
          return { status: 'error', action, reason: String(error?.message ?? error) }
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
        outcome = service.kill(id, undefined, typeof args?.reason === 'string' ? args.reason : 'dsh-pilot request')
      } catch (error) {
        return { status: 'error', action, reason: String(error?.message ?? error) }
      }
      return { status: 'ok', action, id, outcome: outcome === 'requested' || outcome === 'already-finished' ? outcome : String(outcome ?? '') }
    }

    default:
      return { status: 'error', action, reason: `jobs domain has no action "${action}"` }
  }
}
