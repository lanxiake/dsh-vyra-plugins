/**
 * The slice-1 routes: the account, its four kinds of asset, and the delete
 * preview every destructive action asks for first.
 *
 * Each handler answers in the service's own `{ ok, ... }` shape, so the browser
 * reads one contract for success and failure alike. A refused write is a `200`
 * with `ok: false` and the field errors, not an HTTP error: the request was
 * well formed, the input was not.
 *
 * @module dsh-vyra-media-studio/lib/api
 */

import { ASSET_TABLE } from './service.js'
import { routeTable } from './routes.js'

/** The four kinds accepted by the generic asset routes. */
const ASSET_KINDS = Object.keys(ASSET_TABLE)

/** Refuse a kind the service does not know. */
function knownKind(kind) {
  return ASSET_KINDS.includes(kind) ? null : { ok: false, errors: [`未知资产类型 ${kind}`] }
}

/**
 * Build the route definitions for one service.
 * @param {object} service - from `createService`.
 * @returns {Array<[string, string, Function]>}
 */
export function routesFor(service) {
  return [
    // ---------------------------------------------------------------- shell
    ['GET', '/state', () => service.state()],

    // ------------------------------------------------------------- accounts
    ['GET', '/accounts', () => ({ ok: true, items: service.listAccounts() })],
    ['POST', '/accounts', async ({ body }) => service.saveAccount(body ?? {})],
    ['PATCH', '/accounts/:id', async ({ params, body }) => service.saveAccount({ ...(body ?? {}), id: params.id })],
    ['DELETE', '/accounts/:id', async ({ params }) => service.deleteAccount(params.id)],
    ['POST', '/accounts/active', async ({ body }) => service.setActiveAccount(body?.accountId)],
    ['POST', '/accounts/:id/facts', async ({ params, body }) => service.addFact(params.id, body?.text)],
    ['DELETE', '/accounts/:id/facts/:factId', async ({ params }) => service.removeFact(params.id, params.factId)],

    // --------------------------------------------------------------- assets
    // One generic pair per operation keeps the four kinds in one place. The
    // `:kind` segment is checked against the table map before use.
    ['GET', '/assets/:kind', async ({ params, query }) => {
      const bad = knownKind(params.kind)
      if (bad) return bad
      return service.listAssets(params.kind, query.accountId ?? service.activeAccountId())
    }],
    ['POST', '/assets/:kind', async ({ params, body }) => {
      const bad = knownKind(params.kind)
      if (bad) return bad
      return service.saveAsset(params.kind, body ?? {})
    }],
    ['DELETE', '/assets/:kind/:id', async ({ params }) => {
      const bad = knownKind(params.kind)
      if (bad) return bad
      return service.deleteAsset(params.kind, params.id)
    }],

    // -------------------------------------------------------------- preview
    ['GET', '/preview/:table/:id', async ({ params }) => service.previewDelete(params.table, params.id)],
  ]
}

/**
 * The route table bound to one service.
 * @param {object} service
 */
export function buildRoutes(service) {
  return routeTable(routesFor(service))
}