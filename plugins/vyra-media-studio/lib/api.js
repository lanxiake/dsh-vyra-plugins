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
import { buildScheduleTask } from './schedule.js'

/** The four kinds accepted by the generic asset routes. */
const ASSET_KINDS = Object.keys(ASSET_TABLE)

/** Refuse a kind the service does not know. */
function knownKind(kind) {
  return ASSET_KINDS.includes(kind) ? null : { ok: false, errors: [`未知资产类型 ${kind}`] }
}

/**
 * Build the route definitions for one service.
 *
 * `reach` is the discovery adapter; tests pass a stub so the routes can be
 * exercised without the Agent Reach CLI being installed.
 *
 * @param {object} service - from `createService`.
 * @param {object} [reach] - the adapter (`probe`, `search`, `read`).
 * @returns {Array<[string, string, Function]>}
 */
export function routesFor(service, reach, chat) {
  // `query` is optional on this seam — a caller may pass only the body — so it
  // must not be dereferenced before the `??`. This crashed every write route
  // the agent tools drove, because they only ever supply a body.
  const accountOf = (query, body) => query?.accountId ?? body?.accountId ?? service.activeAccountId()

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

    // ------------------------------------------------------------- preview
    ['GET', '/preview/:table/:id', async ({ params }) => service.previewDelete(params.table, params.id)],

    // ---------------------------------------------------------- discoveries
    ['GET', '/discoveries', async ({ query }) => service.discoveries.list(accountOf(query), { status: query.status })],
    ['POST', '/discoveries', async ({ body }) => service.discoveries.upsert(
      accountOf(undefined, body), { ...(body ?? {}), channel: 'manual' },
    )],
    ['PATCH', '/discoveries/:id', async ({ params, body }) => service.discoveries.update(
      accountOf(undefined, body), params.id, body ?? {},
    )],
    ['POST', '/discoveries/:id/status', async ({ params, body }) => service.discoveries.setStatus(
      accountOf(undefined, body), params.id, body?.status,
    )],

    // The read path: ask the adapter, then keep either the content or the
    // reason it was not available.
    ['POST', '/discoveries/probe', async () => {
      const answer = await reach.probe()
      return { ok: true, ...answer }
    }],

    // ------------------------------------------------------- reach settings
    //
    // The settings page needs the whole catalogue, not just "which channels can
    // search right now": a channel that exists but is switched off must be
    // visible as switchable, and one that is on but needs a browser has to say
    // so. `catalog` answers that; `setChannel` flips one.
    ['GET', '/reach/channels', async () => {
      const answer = await reach.catalog()
      return { ok: true, ...answer }
    }],
    ['POST', '/reach/channels/:name', async ({ params, body }) => {
      const enable = body?.enabled !== false
      const answer = await reach.setChannel(params.name, { enable })
      return { ok: answer.ok, ...answer, errors: answer.ok ? undefined : [answer.message] }
    }],
    ['POST', '/discoveries/search', async ({ body }) => {
      const accountId = accountOf(undefined, body)
      const answer = await reach.search(body?.channel ?? 'xiaohongshu', body?.query)
      if (!answer.ok) return { ok: false, errors: [answer.blocked], blocked: true }
      const saved = []
      for (const lead of answer.leads) {
        const stored = await service.discoveries.upsert(accountId, {
          title: lead.title, url: lead.url, excerpt: lead.excerpt ?? '', author: lead.author,
          stats: lead.stats, channel: 'agent-reach', platform: body?.channel ?? '',
        })
        if (stored.ok) saved.push(stored.item)
      }
      return { ok: true, items: saved }
    }],
    ['POST', '/discoveries/read', async ({ body }) => {
      const accountId = accountOf(undefined, body)
      const answer = await reach.read(body?.url)
      if (!answer.ok) {
        return { ok: false, blocked: true, errors: [answer.blocked], reason: answer.blocked }
      }
      const stored = await service.discoveries.upsert(accountId, {
        title: answer.title, url: body?.url, body: answer.body, excerpt: answer.excerpt,
        author: answer.author, channel: 'agent-reach', platform: body?.platform ?? '',
      })
      return stored.ok ? { ok: true, item: stored.item } : stored
    }],

    // ------------------------------------------------------------ teardowns
    ['GET', '/teardowns', async ({ query }) => service.teardowns.list(accountOf(query))],
    ['POST', '/teardowns', async ({ body }) => service.teardowns.create(accountOf(undefined, body), body ?? {})],
    ['GET', '/teardowns/:id', async ({ params, query }) => service.teardowns.get(accountOf(query), params.id)],
    ['PATCH', '/teardowns/:id/layers/:layer', async ({ params, body }) => service.teardowns.saveLayer(
      accountOf(undefined, body), params.id, params.layer, body ?? {},
    )],
    ['POST', '/teardowns/:id/complete', async ({ params, body }) => service.teardowns.complete(
      accountOf(undefined, body), params.id,
    )],
    ['DELETE', '/teardowns/:id', async ({ params, query }) => service.teardowns.remove(accountOf(query), params.id)],
    ['POST', '/teardowns/:id/split', async ({ params, body }) => service.ideas.splitFromTeardown(
      accountOf(undefined, body), params.id, body?.personaIds,
    )],

    // ---------------------------------------------------------------- ideas
    ['GET', '/ideas', async ({ query }) => service.ideas.list(accountOf(query), {
      status: query.status, personaId: query.personaId, search: query.search,
    })],
    ['POST', '/ideas', async ({ body }) => service.ideas.create(accountOf(undefined, body), body ?? {})],
    ['PATCH', '/ideas/:id', async ({ params, body }) => service.ideas.update(
      accountOf(undefined, body), params.id, body ?? {},
    )],
    ['DELETE', '/ideas/:id', async ({ params, query }) => service.ideas.removeMany(accountOf(query), [params.id])],
    ['POST', '/ideas/bulk', async ({ body }) => {
      const accountId = accountOf(undefined, body)
      const ids = body?.ids ?? []
      if (body?.action === 'delete') return service.ideas.removeMany(accountId, ids)
      if (body?.action === 'status') return service.ideas.setStatusMany(accountId, ids, body?.status)
      return { ok: false, errors: [`未知的批量操作 ${body?.action}`] }
    }],

    // --------------------------------------------------------------- drafts
    ['GET', '/drafts', async ({ query }) => service.drafts.list(accountOf(query))],
    ['POST', '/drafts', async ({ body }) => service.drafts.createFromIdea(
      accountOf(undefined, body), body?.ideaId,
    )],
    ['PATCH', '/drafts/:id', async ({ params, body }) => service.drafts.update(
      accountOf(undefined, body), params.id, body ?? {},
    )],
    ['POST', '/drafts/:id/advance', async ({ params, body }) => service.drafts.advance(
      accountOf(undefined, body), params.id, body?.to,
    )],
    ['DELETE', '/drafts/:id', async ({ params, query }) => service.drafts.remove(accountOf(query), params.id)],
    ['GET', '/drafts/desk', async () => service.drafts.desk()],
    ['POST', '/drafts/:id/dispatch', async ({ params, body }) => {
      const accountId = accountOf(undefined, body)
      const plan = service.drafts.dispatchPlan(accountId, params.id)
      if (!plan.ok) return plan
      // Remembering the handover is this plugin's own bookkeeping; the desk
      // itself performs the write.
      if (body?.markDispatched) await service.drafts.markDispatched(accountId, params.id)
      return plan
    }],
    ['POST', '/drafts/:id/collect', async ({ params, body }) => service.drafts.collect(
      accountOf(undefined, body), params.id,
    )],

    // ------------------------------------------------------------ publishes
    ['GET', '/publishes', async ({ query }) => service.publishes.list(accountOf(query))],
    ['GET', '/publishes/week', async ({ query }) => service.publishes.week(
      accountOf(query), query.startDay ?? todayKey(), query.days ?? 7,
    )],
    ['POST', '/publishes/schedule', async ({ body }) => service.publishes.schedule(
      accountOf(undefined, body), body?.draftId, body?.day,
    )],
    ['POST', '/publishes/:id/check', async ({ params, body }) => {
      const accountId = accountOf(undefined, body)
      const publish = service.publishes.list(accountId).items.find((row) => row.id === params.id)
      if (!publish) return { ok: false, errors: ['发布记录不存在'] }
      return service.publishes.check(accountId, publish.draftId)
    }],
    ['PATCH', '/publishes/:id', async ({ params, body }) => service.publishes.setPlan(
      accountOf(undefined, body), params.id, body ?? {},
    )],
    ['POST', '/publishes/:id/go', async ({ params, body }) => service.publishes.publish(
      accountOf(undefined, body), params.id, { url: body?.url },
    )],
    ['POST', '/publishes/:id/metrics', async ({ params, body }) => service.publishes.setMetrics(
      accountOf(undefined, body), params.id, { round: body?.round, metrics: body?.metrics },
    )],
    ['POST', '/publishes/:id/comments', async ({ params, body }) => service.publishes.addComment(
      accountOf(undefined, body), params.id, { text: body?.text, kind: body?.kind },
    )],
    ['DELETE', '/publishes/:id', async ({ params, query }) => service.publishes.remove(accountOf(query), params.id)],

    // ----------------------------------------------------------- attribution
    ['GET', '/attributions', async ({ query }) => service.attributions.list(accountOf(query))],
    ['GET', '/attributions/of/:publishId', async ({ params, query }) => service.attributions.ofPublish(
      accountOf(query), params.publishId,
    )],
    ['GET', '/attributions/diagnose/:publishId', async ({ params, query }) => service.attributions.diagnosePublish(
      accountOf(query), params.publishId,
    )],
    ['POST', '/attributions/:publishId/apply', async ({ params, body }) => service.attributions.apply(
      accountOf(undefined, body), params.publishId, body ?? {},
    )],
    ['DELETE', '/attributions/:id/writebacks/:targetId', async ({ params, query }) => service.attributions.undoWriteBack(
      accountOf(query), params.id, params.targetId,
    )],
    ['DELETE', '/attributions/:id', async ({ params, query }) => service.attributions.remove(
      accountOf(query), params.id,
    )],

    // ------------------------------------------------------------- 采集
    // Every stage offers several schemes, and which ones work depends on what is
    // installed. This route is how the pages ask instead of assuming.
    ['GET', '/providers', async () => service.providers.list()],

    // A source is the repeatable half of collection: a feed you poll, a query
    // you re-run. One-off pastes keep using the discovery routes above.
    ['GET', '/sources', async ({ query }) => service.sources.list(accountOf(query))],
    ['POST', '/sources', async ({ body }) => service.sources.save(body ?? {})],
    ['PATCH', '/sources/:id', async ({ params, body }) => service.sources.save({ ...(body ?? {}), id: params.id })],
    ['DELETE', '/sources/:id', async ({ params }) => service.sources.remove(params.id)],
    ['POST', '/sources/:id/run', async ({ params }) => service.sources.run(params.id)],
    ['POST', '/sources/run', async ({ query, body }) => service.sources.runAll(accountOf(query, body))],
    /**
     * The same interval for every source.
     *
     * This is a bulk write, not a separate setting row: one answer to "how often
     * does this source run" is the only shape where the two numbers cannot drift.
     */
    ['POST', '/sources/bulk-interval', async ({ query, body }) => service.sources.bulkInterval(
      accountOf(query, body), body ?? {},
    )],
    /**
     * What a scheduled collection task would look like, for the host to create.
     *
     * Read-only on purpose: this plugin has no scheduler and does not add tasks
     * to your list behind your back. It fills in the parameters and hands them
     * over, and whether a task exists stays your call.
     */
    ['GET', '/schedule-task', async ({ query }) => buildScheduleTask({
      everyMinutes: query.everyMinutes,
      at: query.at,
    })],
    /**
     * The receiving end for a collector this plugin cannot call itself — an MCP
     * crawler, a script, or the agent after it finished a guided task. Pushed
     * rows go through the same dedupe and filters as every other provider.
     */
    ['POST', '/sources/:id/push', async ({ params, body }) => service.sources.push(params.id, body)],

    // ------------------------------------------------------------- 研究
    ['GET', '/research', async ({ query }) => service.research.list(accountOf(query))],
    ['POST', '/research', async ({ body }) => service.research.save(body ?? {})],
    ['PATCH', '/research/:id', async ({ params, body }) => service.research.save({ ...(body ?? {}), id: params.id })],
    ['DELETE', '/research/:id', async ({ params }) => service.research.remove(params.id)],
    ['POST', '/research/findings', async ({ body }) => service.research.addFinding(body ?? {})],
    ['DELETE', '/research/findings/:id', async ({ params }) => service.research.removeFinding(params.id)],
    ['POST', '/research/findings/:id/to-idea', async ({ params, body }) => service.research.toIdea({
      ...(body ?? {}), findingId: params.id,
    })],
    /**
     * The mined patterns. Deterministic and read-only: the same stored data
     * always yields the same list, so a user can check the arithmetic.
     */
    ['GET', '/research/patterns', async ({ query }) => service.research.patterns(accountOf(query))],

    // ------------------------------------------------------------- 加工
    ['POST', '/drafts/:id/outline', async ({ params }) => service.production.buildOutline(params.id)],
    ['PATCH', '/drafts/:id/outline', async ({ params, body }) => service.production.saveOutline(
      params.id, body?.sections,
    )],
    ['GET', '/drafts/:id/package-preview', async ({ params, query }) => service.production.previewPackage(
      params.id, query.platform ?? '',
    )],

    // ------------------------------------------------------------- 发布包
    ['GET', '/packages', async ({ query }) => service.packages.list(query)],
    ['POST', '/packages', async ({ body }) => service.packages.build(body ?? {})],
    ['PATCH', '/packages/:id', async ({ params, body }) => service.packages.save(params.id, body ?? {})],
    ['DELETE', '/packages/:id', async ({ params }) => service.packages.remove(params.id)],
    ['GET', '/packages/queue', async ({ query }) => service.packages.queue(accountOf(query))],
    ['GET', '/packages/:id/copy', async ({ params }) => service.packages.copyOut(params.id)],
    /**
     * The edge that closes the loop: a package that went out becomes a publish
     * record, which 复盘 then records two rounds of numbers against.
     */
    ['POST', '/packages/:id/publish', async ({ params, body }) => service.packages.publish(
      params.id, body ?? {},
    )],

    // ---------------------------------------------------------- housekeeping
    ['GET', '/today', async ({ query }) => service.house.today(accountOf(query))],
    ['GET', '/trash', async ({ query }) => service.house.listTrash(accountOf(query))],
    ['POST', '/trash', async ({ body }) => {
      const accountId = accountOf(undefined, body)
      if (!TRASH_TABLE[body?.kind]) return { ok: false, errors: [`不能回收这种类型：${body?.kind}`] }
      // `bin` looks the row up through the service that owns it, so a caller
      // only has to name the kind and the id.
      return service.house.bin(accountId, body.kind, body.id)
    }],
    ['POST', '/trash/:id/restore', async ({ params, body }) => service.house.restore(
      accountOf(undefined, body), params.id,
    )],
    ['DELETE', '/trash/:id', async ({ params, query }) => service.house.purge(accountOf(query), params.id)],
    ['DELETE', '/trash', async ({ query }) => service.house.emptyTrash(accountOf(query))],
    ['GET', '/export', async () => {
      const exported = service.house.exportAll()
      return { ok: true, document: exported.document }
    }],
    ['POST', '/import', async ({ body }) => service.house.importAll(body?.document)],

    // ----------------------------------------------------------------- chat    //
    // The floating panel is a window onto a real DSH Session, so these four
    // routes are the whole of its transport: read the transcript, deliver a
    // message, stop a turn, start over. `chat` is absent on a host that has no
    // `sessionController`, and the panel then reports that honestly instead of
    // failing at send time.
    ['GET', '/chat/state', async ({ query }) => chatState(chat, accountOf(query))],
    ['POST', '/chat/send', async ({ body }) => chatSend(chat, accountOf(undefined, body), body?.text)],
    ['POST', '/chat/stop', async ({ body }) => chatStop(chat, accountOf(undefined, body))],
    ['POST', '/chat/reset', async ({ body }) => chatReset(chat, accountOf(undefined, body))],
  ]
}

/**
 * Answer a chat route when the host serves no conversation service.
 *
 * The panel renders this as its empty state rather than as an error, because a
 * host without `sessionController` is a host where the feature is absent, not a
 * host where the user did something wrong.
 */
const NO_CHAT = {
  ok: false,
  unavailable: true,
  errors: ['这个宿主没有提供会话服务，浮层对话暂时不可用'],
}

/** Run one chat call, turning an absent service into the refusal above. */
async function chatCall(chat, run) {
  if (!chat) return NO_CHAT
  try {
    return await run(chat)
  } catch (error) {
    return { ok: false, errors: [String(error?.message ?? error)] }
  }
}

const chatState = (chat, accountId) => chatCall(chat, (c) => c.state(accountId))
const chatSend = (chat, accountId, text) => chatCall(chat, (c) => c.send(accountId, text))
const chatStop = (chat, accountId) => chatCall(chat, (c) => c.stop(accountId))
const chatReset = (chat, accountId) => chatCall(chat, (c) => c.reset(accountId))


/** Which table a trashed kind came from, for the delete-by-kind route. */
const TRASH_TABLE = {
  discovery: 'discoveries',
  teardown: 'teardowns',
  material: 'materials',
  idea: 'ideas',
  draft: 'drafts',
  publish: 'publishes',
}

/** Today as `YYYY-MM-DD` in local time, which is what a schedule means. */
function todayKey() {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

/**
 * The route table bound to one service.
 * @param {object} service
 * @param {object} [reach]
 * @param {object} [chat] - the panel's conversation, when the host has one.
 */
export function buildRoutes(service, reach, chat) {
  return routeTable(routesFor(service, reach, chat))
}