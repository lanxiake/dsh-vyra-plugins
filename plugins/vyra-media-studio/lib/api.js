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
import { buildFeedTask, buildScheduleTask } from './schedule.js'
import { filterByQuery } from './ai-filter.js'
import * as parsehub from './bridge/parsehub.js'
import * as parsehubCookie from './bridge/parsehub-cookie.js'
import * as research from './research.js'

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
export function routesFor(service, reach, chat, login) {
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
      // `enabled` is what the channel is *now*, which is not the same as what was
      // asked for: a baseline channel refuses to be removed and stays on.
      return { ok: answer.ok, ...answer, errors: answer.ok ? undefined : [answer.message] }
    }],
    ['POST', '/discoveries/search', async ({ body, ctx }) => {
      const accountId = accountOf(undefined, body)

      // Several sources at once, each independent.
      //
      // The channels are searched concurrently because they are unrelated
      // network calls — doing them in sequence makes a three-platform search take
      // three times as long for no benefit. Each result carries its own status:
      // one platform needing a login must not make the other two look empty, and
      // the page has to be able to say "B站 找到 5 条，小红书 需要登录" rather
      // than a single number with no explanation.
      //
      // `channels` is accepted as well as the older single `channel` so an open
      // page that predates this change keeps working.
      //
      // An **empty** `channels` is refused rather than treated as "not given":
      // a caller that sent `[]` meant "none", and silently searching a default
      // platform would answer a question nobody asked while doing network work
      // the user did not request.
      const hasList = Array.isArray(body?.channels)
      if (hasList && body.channels.length === 0) return { ok: false, errors: ['选一个搜索源'] }
      // `web` is the default, not 小红书. A platform search matches on that
      // platform's own tags, so a functional phrase like 「微信自动回复」 comes
      // back as unrelated notes about WeChat stickers. Only the open web search
      // understands the intent, and it is also the one that returns a body for
      // most pages.
      const requested = hasList && body.channels.length > 0
        ? body.channels
        : [body?.channel ?? 'web']
      const channels = [...new Set(requested.map((name) => String(name).trim()).filter(Boolean))].slice(0, 8)
      const query = String(body?.query ?? '').trim()
      if (query === '') return { ok: false, errors: ['先输入关键词'] }
      if (channels.length === 0) return { ok: false, errors: ['选一个搜索源'] }

      const results = await Promise.all(channels.map(async (channel) => {
        const answer = await reach.search(channel, query)
        if (!answer.ok) {
          return { channel, ok: false, reason: answer.blocked, count: 0, items: [] }
        }

        // The keyword filter in the adapter only removes things that are never
        // content. Whether a result answers *this* query is a judgement, so the
        // model makes it, and its verdict is enforced: a rejected row never
        // reaches the store.
        const judged = await filterByQuery(ctx, query, answer.leads)
        const leads = judged.ok ? judged.items : answer.leads

        const saved = []
        for (const lead of leads) {
          const stored = await service.discoveries.upsert(accountId, {
            title: lead.title,
            url: lead.url,
            excerpt: lead.excerpt ?? '',
            // The body the search already brought back. Storing it is what makes
            // a result readable in place: without it the page can only show the
            // 200-character excerpt and has to send the user to the browser for
            // the rest, which is the thing this page exists to avoid.
            body: lead.body ?? '',
            author: lead.author,
            stats: lead.stats,
            channel: 'agent-reach',
            // The channel *is* the platform for a search result: the backend
            // returns no `platform` field at all, so without this every lead
            // shows an empty 平台 column even though it came from a named source.
            platform: lead.platform || channel,
          })
          if (stored.ok) saved.push(stored.item)
        }
        return {
          channel,
          ok: true,
          count: saved.length,
          items: saved,
          // What the model turned down, and why. The page shows the reason so a
          // reader can disagree with it instead of wondering where rows went.
          filtered: judged.ok
            ? judged.dropped.map((lead) => ({ title: lead.title, why: lead.why }))
            : [],
          filterFailed: judged.ok ? undefined : judged.reason,
        }
      }))

      const items = results.flatMap((entry) => entry.items)
      // `ok` is about the search as a whole: it succeeded if at least one source
      // answered. A total failure keeps the old shape (`blocked`) so the page's
      // existing error path still fires.
      const anyOk = results.some((entry) => entry.ok)
      return {
        ok: anyOk,
        items,
        results: results.map(({ items: _items, ...rest }) => rest),
        ...(anyOk ? {} : { blocked: true, errors: [results[0]?.reason ?? '都没搜到'] }),
      }
    }],
    /**
     * 今日热点：按期读取，一轮一期。
     *
     * Read-only. Writing a round is the agent's job through
     * `media_studio_feed_write`, because picking ten genuinely interesting
     * items out of a day of news is a judgement a fetch cannot make. The page's
     * 刷新 button asks the agent to run a round; it does not fabricate one.
     */
    ['GET', '/feed', async ({ query }) => service.feed.list(accountOf(query), {
      limit: query.limit,
      before: query.before,
    })],
    /**
     * Whether the round the 刷新 button started is still running.
     *
     * The round is a real agent turn — it searches, reads, picks and writes —
     * so it takes minutes. The button that starts it cannot report progress by
     * holding a request open, so the page polls this instead: `running` until
     * the agent's turn ends, then the newest 期 is whatever it managed to write.
     *
     * A turn that ran and wrote nothing is not a failure with a hidden cause:
     * `lastError` carries what the host said, and the page shows it instead of
     * leaving the reader wondering why nothing appeared.
     */
    ['GET', '/feed/status', async ({ query }) => {
      const accountId = accountOf(query)
      if (!chat) return { ok: false, unavailable: true, running: false, errors: NO_CHAT.errors }
      const said = await chatCall(chat, (c) => c.state(accountId, accountNameOf(service, accountId)))
      if (said?.ok === false) return { ok: false, running: false, errors: said.errors }
      // The newest 期 and when it landed, so the page can tell "still running"
      // apart from "finished, and here is the result".
      const feed = service.feed.list(accountId, { limit: 1 })
      const newest = feed.rounds[0]
      return {
        ok: true,
        running: said.running === true,
        sessionId: said.sessionId,
        lastRoundAt: newest?.at ?? '',
        lastRoundCount: newest?.items?.length ?? 0,
        // The tail of the agent's turn, for the "why is it taking so long" case.
        messages: (said.messages ?? []).slice(-2),
      }
    }],

    /**
     * Ask for a fresh round, and say where it will appear.
     *
     * The round runs as a real agent turn, which takes minutes and shows its
     * work in the host's session list. Holding a page request open for that
     * would look like a hung page, so this returns where to watch instead.
     */
    ['POST', '/feed/refresh', async ({ body }) => {
      const accountId = accountOf(undefined, body)
      if (!chat) return NO_CHAT
      const said = await chatSend(chat, accountId, accountNameOf(service, accountId), FEED_TASK_TEXT)
      if (said?.ok === false) return said
      return { ok: true, started: true, sessionId: said?.sessionId }
    }],

    /**
     * 扫码登录：开一个专用浏览器窗口，等用户扫完，把 cookie 写进 ParseHub。
     *
     * Three routes rather than one, because a scan takes minutes and a browser
     * request that hangs for three minutes is a page that looks broken. `start`
     * returns as soon as the window is open; `status` is what the page polls;
     * `cancel` closes the window.
     */
    ['POST', '/parsehub/login', async ({ body }) => {
      const answer = await login.start({ platform: body?.platform, timeout: body?.timeout })
      if (!answer.ok) return answer
      return { ok: true, state: answer.state, platform: answer.platform }
    }],
    ['GET', '/parsehub/login', async () => {
      const answer = login.status()
      // The moment the worker has the cookie, write it: the page only has to
      // poll, and a failure to save is reported as a failed login rather than
      // as a successful scan that quietly stored nothing.
      if (answer.state === 'done' && answer.cookie) {
        const saved = await parsehubCookie.save(answer.platform, answer.cookie)
        if (!saved.ok) return { ok: false, state: 'error', message: saved.errors?.[0] ?? '扫到了但没存上' }
        return { ok: true, state: 'saved', platform: answer.platform, name: answer.name, count: answer.count }
      }
      return answer
    }],
    ['DELETE', '/parsehub/login', async () => login.cancel()],

    ['POST', '/discoveries/bulk', async ({ body }) => {
      const accountId = accountOf(undefined, body)
      const ids = Array.isArray(body?.ids) ? body.ids.map(String) : []
      if (body?.action === 'delete') return service.discoveries.removeMany(accountId, ids)
      if (body?.action === 'status') return service.discoveries.setStatusMany(accountId, ids, body?.status)
      return { ok: false, errors: [`未知的批量操作 ${body?.action}`] }
    }],
    /**
     * Read one lead's page, and remember what came back.
     *
     * This is the click that makes a captured row openable: it fills in the
     * body, the cover and the media URL so the reader has something to show.
     */
    ['POST', '/discoveries/read', async ({ body }) => {
      const accountId = accountOf(undefined, body)
      const url = body?.url

      // Two backends, tried in order, because they fail on different things.
      //
      // ParseHub reads 25 platforms and returns the body, the cover and the
      // media URL together. Agent Reach's read returns `text`, which is null for
      // every video page — that is why "read the article" did nothing on a
      // Bilibili lead: the call succeeded and the body came back empty.
      //
      // **A body is not the only useful answer.** A video page has no article
      // text by nature; what makes reading it worth doing is the cover and the
      // direct media URL. Demanding a body would report "failed" for a read that
      // actually brought back everything the page has.
      const hub = await parsehub.parse(url)
      const hubUseful = hub.ok && (hub.item.body.trim() !== '' || hub.item.mediaUrl !== '' || hub.item.cover !== '')
      if (hubUseful) {
        const stored = await service.discoveries.upsert(accountId, {
          title: hub.item.title || url,
          url: hub.item.url || url,
          platform: hub.item.platform || body?.platform || '',
          excerpt: hub.item.description.slice(0, 200),
          body: hub.item.body,
          cover: hub.item.cover,
          mediaUrl: hub.item.mediaUrl,
          mediaExt: hub.item.mediaExt,
          images: hub.item.images,
          channel: 'parsehub',
        })
        if (stored?.ok === false) return stored
        return {
          ok: true,
          via: 'parsehub',
          hasBody: hub.item.body.trim() !== '',
          hasMedia: Boolean(hub.item.cover || hub.item.mediaUrl),
          item: stored.item,
        }
      }

      const answer = await reach.read(url)
      if (!answer.ok) {
        // When both refuse, the **specific** reason leads. "This platform needs
        // a cookie, configure it in 采集来源" has a next step; "the page came back
        // empty" does not. A generic shell-page message that hides the real
        // blocker is how the earlier "read does nothing" complaint happened.
        const specific = !hub.ok && hub.blocked !== undefined
        const reasons = specific ? [hub.blocked, answer.blocked] : [answer.blocked]
        return {
          ok: false,
          blocked: true,
          errors: reasons,
          reason: reasons[0],
          alsoTried: hub.ok ? 'parsehub-found-nothing' : 'parsehub-refused',
          parsehubSaid: hub.ok ? undefined : hub.blocked,
        }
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
     * What a scheduled 热点 round would look like, for the host to create.
     *
     * Read-only for the same reason as the route above: the plugin adds nothing
     * to the user's task list behind their back.
     */
    ['GET', '/feed/schedule-task', async ({ query }) => buildFeedTask({ at: query.at })],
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

    /**
     * Ask the model to turn one sentence into search terms.
     *
     * It plans and returns; it does not search. The page shows the terms before
     * anything runs, so the user can fix a bad split instead of watching an AI
     * silently search for the wrong thing.
     */
    ['POST', '/research/plan', async ({ body, ctx }) => research.plan(ctx, {
      question: body?.question,
      sources: body?.sources,
    })],
    /**
     * Ask the model which of these results are worth reading.
     *
     * Nothing is deleted: the answer is a suggestion attached to the rows, and
     * the page shows it. Filtering is the user's call.
     */
    ['POST', '/research/triage', async ({ body, ctx }) => research.triage(ctx, {
      question: body?.question,
      items: Array.isArray(body?.items) ? body.items : [],
    })],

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

    // ------------------------------------------------------------ parsehub
    //
    // The other half of collection. Agent Reach *searches* a few platforms; it
    // cannot read Douyin, Zhihu, Weibo or WeChat at all, and it never returns an
    // image or a video URL. ParseHub does exactly that for 25 platforms and
    // cannot search — so a pasted link comes here and a keyword goes to Reach.
    ['POST', '/discoveries/parse', async ({ body }) => {
      const accountId = accountOf(undefined, body)
      const answer = await parsehub.parse(body?.url)
      if (!answer.ok) return { ok: false, errors: [answer.blocked], blocked: true }
      // A parsed link becomes a lead like any other. `upsert` already dedupes by
      // URL, so pasting the same link twice updates one record instead of making
      // two — and the media fields ride along in that one write, so the list, the
      // reader and the teardown page all have something to show immediately.
      const saved = await service.discoveries.upsert(accountId, {
        title: answer.item.title || answer.item.url,
        url: answer.item.url || body?.url,
        platform: answer.item.platform,
        excerpt: answer.item.description.slice(0, 200),
        body: answer.item.body,
        cover: answer.item.cover,
        mediaUrl: answer.item.mediaUrl,
        mediaExt: answer.item.mediaExt,
        images: answer.item.images,
      })
      if (saved?.ok === false) return saved
      return { ok: true, item: answer.item, saved: saved.item }
    }],
    ['POST', '/discoveries/refresh', async ({ body }) => {
      // Re-read a lead that was stored before the field mapping was fixed.
      //
      // Leads captured by the old code have an empty platform, an empty excerpt
      // and no numbers, even though the backend supplied them — the data was
      // dropped on the way in, not lost on the way out. Re-reading repairs them,
      // and reading is also what fills in a body, so the button does useful work
      // even for a lead that was fine.
      const accountId = accountOf(undefined, body)
      const id = String(body?.id ?? '')
      const row = service.discoveries.list(accountId).items.find((entry) => entry.id === id)
      if (!row) return { ok: false, errors: ['找不到这条线索'] }
      const url = row.url
      if (!url) return { ok: false, errors: ['这条没有链接，只能手动补'] }

      // The platform comes from the source when the record does not know it.
      const platform = row.platform || row.channel || ''

      const hub = await parsehub.parse(url)
      const useful = hub.ok && (hub.item.body.trim() !== '' || hub.item.mediaUrl !== '' || hub.item.cover !== '')
      if (useful) {
        const stored = await service.discoveries.upsert(accountId, {
          title: hub.item.title || row.title,
          url,
          platform: hub.item.platform || platform,
          excerpt: row.excerpt || hub.item.description.slice(0, 200),
          body: hub.item.body || row.body,
          cover: hub.item.cover,
          mediaUrl: hub.item.mediaUrl,
          mediaExt: hub.item.mediaExt,
          images: hub.item.images,
          channel: row.channel,
        })
        if (stored?.ok === false) return stored
        return { ok: true, via: 'parsehub', item: stored.item }
      }

      const answer = await reach.read(url)
      if (!answer.ok) return { ok: false, blocked: true, errors: [answer.blocked] }
      const stored = await service.discoveries.upsert(accountId, {
        title: answer.title || row.title,
        url,
        body: answer.body,
        excerpt: answer.excerpt || row.excerpt,
        author: answer.author || row.author,
        platform,
        channel: row.channel,
      })
      if (stored?.ok === false) return stored
      return { ok: true, via: 'agent-reach', item: stored.item }
    }],

    ['GET', '/parsehub/platforms', async () => {      const answer = await parsehub.platforms()
      // The cookie state rides along: the settings page needs "which platforms
      // exist" and "which already have a login" together, and two round trips
      // would let the two lists disagree for a moment.
      const stored = await parsehubCookie.listStored()
      // Order the list for the person reading it, not alphabetically: platforms
      // they can actually read from first, then the ones they already signed in
      // on. 已登录 wins over 常用 because a signed-in platform is the one that
      // gives more, and it is a fact rather than a guess about their audience.
      const common = ['weibo', 'zhihu', 'xhs', 'douyin', 'bilibili', 'toutiao', 'weixin', 'kuaishou']
      const signedIn = new Set(stored.platforms ?? [])
      const ordered = [...(answer.platforms ?? [])].sort((left, right) => {
        const byLogin = Number(signedIn.has(right.id)) - Number(signedIn.has(left.id))
        if (byLogin !== 0) return byLogin
        const leftAt = common.indexOf(left.id)
        const rightAt = common.indexOf(right.id)
        // A platform nobody listed (-1) goes after every listed one.
        return (leftAt === -1 ? common.length : leftAt) - (rightAt === -1 ? common.length : rightAt)
      })
      return {
        ok: true,
        ...answer,
        platforms: ordered,
        withCookie: stored.platforms,
        cookieDirectory: stored.directory,
        // Which platforms the scan flow knows how to finish. The page offers
        // 扫码登录 only for these; the rest keep the paste form.
        scanPlatforms: login?.scanPlatforms?.() ?? [],
      }
    }],
    ['POST', '/parsehub/cookie', async ({ body }) => {
      const saved = await parsehubCookie.save(body?.platform, body?.cookie)
      if (!saved.ok) return { ok: false, errors: [saved.message] }
      return { ok: true, platforms: saved.platforms }
    }],
    ['DELETE', '/parsehub/cookie/:platform', async ({ params }) => {
      const cleared = await parsehubCookie.clear(params.platform)
      if (!cleared.ok) return { ok: false, errors: [cleared.message] }
      return { ok: true, platforms: cleared.platforms }
    }],
    ['POST', '/discoveries/download', async ({ body }) => {
      // Downloads land in one folder beside the plugin's own data, so a user can
      // find them without hunting through the workspace. `reach.downloadDir`
      // supplies it when the host provided one.
      const directory = downloadDirOf(reach)
      if (!directory) return { ok: false, errors: ['没有可用的下载目录'] }
      const answer = await parsehub.download(body?.url, directory)
      if (!answer.ok) return { ok: false, errors: [answer.blocked], blocked: true }
      // A bare download leaves the lead unopenable: the file exists but nothing
      // points at it. Attaching the first file to the lead is what turns the
      // download into "I can now read this here", and the reader is the whole
      // reason the button exists.
      const attached = body?.id
        ? await service.discoveries.attachFile(
          accountOf(undefined, body), String(body.id), { path: answer.files[0], kind: 'download' },
        )
        : undefined
      return { ok: true, directory: answer.directory, files: answer.files, item: attached?.item }
    }],
    /**
     * Open what was saved on disk for one lead.
     *
     * Two things a page cannot do by itself: show a local video and show local
     * text. Text is read here and returned, so the reader shows the copy that
     * was actually saved rather than a fresh fetch that may now be blocked.
     */
    ['GET', '/discoveries/:id/local', async ({ params, query }) => {
      const accountId = accountOf(query)
      const row = service.discoveries.list(accountId).items.find((entry) => entry.id === params.id)
      if (!row) return { ok: false, errors: ['找不到这条线索'] }
      if (!row.localPath) return { ok: false, errors: ['这条还没下载到本地'] }
      const saved = await parsehub.readLocal(row.localPath)
      if (!saved.ok) return { ok: false, errors: [saved.message] }
      return {
        ok: true,
        kind: saved.kind,
        text: saved.text,
        size: saved.size,
        path: row.localPath,
        // A player needs a URL, not a path, and the page already knows where the
        // download folder is served from.
        url: `/api/media-studio-files/${encodeURIComponent(row.localPath.split(/[/\\]/u).pop() ?? '')}`,
      }
    }],

    // ----------------------------------------------------------------- chat    //
    // The floating panel is a window onto a real DSH Session, so these four
    // routes are the whole of its transport: read the transcript, deliver a
    // message, stop a turn, start over. `chat` is absent on a host that has no
    // `sessionController`, and the panel then reports that honestly instead of
    // failing at send time.
    ['GET', '/chat/state', async ({ query }) => {
      const accountId = accountOf(query)
      return chatState(chat, accountId, accountNameOf(service, accountId))
    }],
    ['POST', '/chat/send', async ({ body }) => {
      const accountId = accountOf(undefined, body)
      return chatSend(chat, accountId, accountNameOf(service, accountId), body?.text)
    }],
    ['POST', '/chat/stop', async ({ body }) => chatStop(chat, accountOf(undefined, body))],
    ['POST', '/chat/reset', async ({ body }) => chatReset(chat, accountOf(undefined, body))],
    ['GET', '/chat/sessions', async ({ query }) => chatCall(chat, (c) => c.list(accountOf(query)))],
    ['POST', '/chat/use', async ({ body }) => chatCall(
      chat, (c) => c.use(accountOf(undefined, body), body?.sessionId),
    )],
  ]
}

/**
 * What the page's 刷新 button asks the agent to do.
 *
 * Worded as an instruction to a person rather than a query, because that is
 * what it is: one round of "find what actually happened today". The last line
 * is the important one — a model that cannot search will otherwise write a
 * plausible digest from memory, and a fabricated digest is worse than none.
 */
const FEED_TASK_TEXT = [
  '帮我抓一轮今天的热点，写进「今日热点」。',
  '1. 先用 web 搜索今天值得关注的资讯，覆盖几个不同领域，不要全是一个来源。',
  '2. 挑 10 到 12 条真有信息量的：具体的事件、数字或结论。标题党、纯观点、找不到出处的都去掉。',
  '3. 每条给出：标题、一句话摘要（说清发生了什么，别展开议论）、来源站点、原文链接。',
  '4. 最后写一段不超过 120 字的综述，点出这批里最值得注意的一两个趋势。',
  '5. 调 media_studio_feed_write 写进去，summary 传那段综述，items 传这些条目。',
  '搜索失败或者没找到有效内容时，什么都别写，直接告诉我为什么。不要凭记忆编。',
].join('\n')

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

const chatState = (chat, accountId, accountName) => chatCall(chat, (c) => c.state(accountId, accountName))
const chatSend = (chat, accountId, accountName, text) => chatCall(chat, (c) => c.send(accountId, accountName, text))
const chatStop = (chat, accountId) => chatCall(chat, (c) => c.stop(accountId))
const chatReset = (chat, accountId) => chatCall(chat, (c) => c.reset(accountId))

/**
 * The account's display name, for the title of its panel session.
 *
 * A failure here is not worth failing the route over: the title falls back to
 * the generic one, and a nameless session is a cosmetic problem, not a broken
 * conversation.
 */
function accountNameOf(service, accountId) {
  try {
    return service.listAccounts().find((entry) => entry.id === accountId)?.name ?? ''
  } catch {
    return ''
  }
}


/**
 * Where a download lands.
 *
 * One place, so the download route and the reader that opens the file agree.
 * The adapter knows the plugin's data folder; without it there is no safe
 * guess, because a relative path would land wherever the host happened to be
 * running from.
 */
function downloadDirOf(reach) {
  if (typeof reach?.downloadDir === 'function') return reach.downloadDir()
  return reach?.dataDir ? `${reach.dataDir}/downloads` : ''
}

/**
 * Which table a trashed kind came from, for the delete-by-kind route.
 */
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
export function buildRoutes(service, reach, chat, login) {
  return routeTable(routesFor(service, reach, chat, login))
}