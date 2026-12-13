/**
 * The tools an agent may use.
 *
 * Every tool goes through the same service functions the pages call, so an
 * agent cannot write something a form would refuse. That is the whole design
 * constraint here: if a rule matters, it lives in `lib/rules` or a service and
 * both paths hit it.
 *
 * Each tool answers `{ ok, ... }` and never throws: a bad argument from a model
 * is a turn to correct, not an error that pollutes the conversation.
 *
 * @module dsh-vyra-media-studio/lib/tools
 */

import { buildScheduleTask } from './schedule.js'
import { filterByQuery } from './ai-filter.js'

/** The tools this plugin contributes. */
export const TOOL_NAMES = [
  'media_studio_state',
  'media_studio_assets',
  'media_studio_discover',
  'media_studio_teardown',
  'media_studio_idea',
  'media_studio_draft',
  'media_studio_publish',
  'media_studio_attribute',
  'media_studio_today',
  'media_studio_collect',
  'media_studio_research',
  'media_studio_package',
  'media_studio_feed_write',
  'media_studio_feed_read',
]

/**
 * Build the tool implementations over one service.
 *
 * @param {object} service - from `createService`.
 * @param {object} reach - the discovery adapter.
 * @param {object} [ctx] - the host context, for the model-backed search filter.
 * @returns {Record<string, (args: object) => Promise<object>>}
 */
export function createTools(service, reach, ctx) {
  /** The account a tool acts on when the model does not name one. */
  const accountOf = (args) => args?.accountId ?? service.activeAccountId()

  return {
    /** A snapshot of the workspace: what exists, and where the work stands. */
    async media_studio_state() {
      return service.state()
    },

    /**
     * Read or write the reusable assets.
     * @param {{ action: string, kind?: string, accountId?: string, id?: string, value?: object }} args
     */
    async media_studio_assets(args = {}) {
      const accountId = accountOf(args)
      const kind = args.kind
      if (args.action === 'list') return service.listAssets(kind, accountId)
      if (args.action === 'save') return service.saveAsset(kind, { ...(args.value ?? {}), accountId, id: args.id })
      if (args.action === 'delete') return service.deleteAsset(kind, args.id)
      return { ok: false, errors: [`未知的 action：${args.action}`] }
    },

    /**
     * Look outside, or store something the user pasted.
     * @param {{ action: string, query?: string, channel?: string, url?: string, value?: object }} args
     */
    async media_studio_discover(args = {}) {
      const accountId = accountOf(args)
      if (args.action === 'probe') return { ok: true, ...(await reach.probe()) }
      if (args.action === 'search') {
        const found = await reach.search(args.channel ?? 'web', args.query)
        if (!found.ok) return { ok: false, blocked: true, errors: [found.blocked] }
        // Same filter the page uses. An agent that searched for one thing and
        // stored something else would fill the workspace with the same noise.
        const judged = await filterByQuery(ctx, args.query, found.leads)
        const leads = judged.ok ? judged.items : found.leads
        const saved = []
        for (const lead of leads) {
          const stored = await service.discoveries.upsert(accountId, {
            title: lead.title, url: lead.url, excerpt: lead.excerpt, stats: lead.stats,
            body: lead.body ?? '',
            channel: 'agent-reach', platform: lead.platform || args.channel || '',
          })
          if (stored.ok) saved.push(stored.item)
        }
        return {
          ok: true,
          items: saved,
          filtered: judged.ok ? judged.dropped.map((lead) => ({ title: lead.title, why: lead.why })) : undefined,
          filterFailed: judged.ok ? undefined : judged.reason,
        }
      }
      if (args.action === 'read') {
        const page = await reach.read(args.url)
        if (!page.ok) return { ok: false, blocked: true, errors: [page.blocked] }
        return service.discoveries.upsert(accountId, {
          title: page.title, url: args.url, body: page.body, excerpt: page.excerpt, author: page.author,
          channel: 'agent-reach',
        })
      }
      if (args.action === 'save') return service.discoveries.upsert(accountId, { ...(args.value ?? {}) })
      if (args.action === 'list') return service.discoveries.list(accountId)
      return { ok: false, errors: [`未知的 action：${args.action}`] }
    },

    /**
     * Work through the five layers, or read one back.
     * @param {{ action: string, id?: string, layer?: string, value?: object, personaIds?: string[] }} args
     */
    async media_studio_teardown(args = {}) {
      const accountId = accountOf(args)
      if (args.action === 'list') return service.teardowns.list(accountId)
      if (args.action === 'get') return service.teardowns.get(accountId, args.id)
      if (args.action === 'create') return service.teardowns.create(accountId, args.value ?? {})
      if (args.action === 'saveLayer') return service.teardowns.saveLayer(accountId, args.id, args.layer, args.value ?? {})
      if (args.action === 'complete') return service.teardowns.complete(accountId, args.id)
      if (args.action === 'split') return service.ideas.splitFromTeardown(accountId, args.id, args.personaIds)
      if (args.action === 'delete') return service.teardowns.remove(accountId, args.id)
      return { ok: false, errors: [`未知的 action：${args.action}`] }
    },

    /**
     * Manage the topic pool.
     * @param {{ action: string, id?: string, value?: object, ids?: string[], status?: string, search?: string }} args
     */
    async media_studio_idea(args = {}) {
      const accountId = accountOf(args)
      if (args.action === 'list') return service.ideas.list(accountId, { status: args.status, search: args.search })
      if (args.action === 'get') return service.ideas.get(accountId, args.id)
      if (args.action === 'create') return service.ideas.create(accountId, args.value ?? {})
      if (args.action === 'update') return service.ideas.update(accountId, args.id, args.value ?? {})
      if (args.action === 'delete') return service.ideas.removeMany(accountId, args.ids ?? [args.id])
      if (args.action === 'status') return service.ideas.setStatusMany(accountId, args.ids ?? [args.id], args.status)
      return { ok: false, errors: [`未知的 action：${args.action}`] }
    },

    /**
     * Move work forward, and hand it to the media desk.
     * @param {{ action: string, id?: string, ideaId?: string, value?: object, to?: string }} args
     */
    async media_studio_draft(args = {}) {
      const accountId = accountOf(args)
      if (args.action === 'list') return service.drafts.list(accountId)
      if (args.action === 'get') return service.drafts.get(accountId, args.id)
      if (args.action === 'create') return service.drafts.createFromIdea(accountId, args.ideaId)
      if (args.action === 'update') return service.drafts.update(accountId, args.id, args.value ?? {})
      if (args.action === 'advance') return service.drafts.advance(accountId, args.id, args.to)
      if (args.action === 'desk') return service.drafts.desk()
      if (args.action === 'dispatch') return service.drafts.dispatchPlan(accountId, args.id)
      if (args.action === 'collect') return service.drafts.collect(accountId, args.id)
      if (args.action === 'delete') return service.drafts.remove(accountId, args.id)
      return { ok: false, errors: [`未知的 action：${args.action}`] }
    },

    /**
     * Check, schedule, publish, and record readings.
     * @param {{ action: string, id?: string, draftId?: string, day?: string, value?: object, round?: string, metrics?: object }} args
     */
    async media_studio_publish(args = {}) {
      const accountId = accountOf(args)
      if (args.action === 'list') return service.publishes.list(accountId)
      if (args.action === 'week') return service.publishes.week(accountId, args.day)
      if (args.action === 'check') {
        return service.publishes.check(accountId, args.draftId ?? args.id)
      }
      if (args.action === 'schedule') return service.publishes.schedule(accountId, args.draftId, args.day)
      if (args.action === 'plan') return service.publishes.setPlan(accountId, args.id, args.value ?? {})
      if (args.action === 'go') return service.publishes.publish(accountId, args.id, { url: args.value?.url })
      if (args.action === 'metrics') {
        return service.publishes.setMetrics(accountId, args.id, { round: args.round, metrics: args.metrics })
      }
      if (args.action === 'comment') {
        return service.publishes.addComment(accountId, args.id, args.value ?? {})
      }
      if (args.action === 'delete') return service.publishes.remove(accountId, args.id)
      return { ok: false, errors: [`未知的 action：${args.action}`] }
    },

    /**
     * Diagnose and write back.
     * @param {{ action: string, publishId?: string, targets?: string[], conclusion?: string, id?: string, targetId?: string }} args
     */
    async media_studio_attribute(args = {}) {
      const accountId = accountOf(args)
      if (args.action === 'diagnose') return service.attributions.diagnosePublish(accountId, args.publishId)
      if (args.action === 'apply') {
        return service.attributions.apply(accountId, args.publishId, {
          targets: args.targets, conclusion: args.conclusion,
        })
      }
      if (args.action === 'undo') return service.attributions.undoWriteBack(accountId, args.id, args.targetId)
      if (args.action === 'list') return service.attributions.list(accountId)
      return { ok: false, errors: [`未知的 action：${args.action}`] }
    },

    /** What the user should do right now. */
    async media_studio_today(args = {}) {
      return service.house.today(accountOf(args))
    },

    /**
     * 采集: manage the repeatable sources and run them.
     *
     * An agent is allowed to look, but adding a source and running the network
     * are separate actions on purpose: a model should not start fetching things
     * the user never asked for, and `run` is the one that touches the outside.
     */
    async media_studio_collect(args = {}) {
      switch (args.action) {
        case 'providers':
          // Every scheme the stage offers, with which ones this machine can run.
          return service.providers.list()
        case 'list':
          return service.sources.list(accountOf(args))
        case 'add':
          return service.sources.save({ ...args, accountId: accountOf(args) })
        case 'update':
          return service.sources.save({ ...args, id: args.sourceId })
        case 'remove':
          return service.sources.remove(args.sourceId)
        case 'run':
          return service.sources.run(args.sourceId)
        case 'runAll':
          // `onlyScheduled` is what a timer should pass: it leaves the sources
          // somebody deliberately kept on manual alone. Without it, a nightly
          // task would fetch exactly what the user chose not to poll.
          return service.sources.runAll(accountOf(args), { onlyScheduled: Boolean(args.onlyScheduled) })
        case 'push':
          // The way a collector the host cannot call delivers its rows.
          return service.sources.push(args.sourceId, args.items ? { items: args.items } : args.payload)
        case 'scheduleTask': {
          // With no interval given, use the one the sources are actually on. A
          // default of 1440 would describe a daily task for an account whose
          // sources are all manual, which is not a task anyone can rely on.
          const fromSources = service.sources.list(accountOf(args)).items
            .map((source) => source.everyMinutes ?? 0)
            .filter((minutes) => minutes > 0)
          return buildScheduleTask({
            everyMinutes: args.everyMinutes ?? (fromSources.length > 0 ? Math.max(...fromSources) : 0),
            at: args.at,
          })
        }
        case 'bulkInterval':
          return service.sources.bulkInterval(accountOf(args), { everyMinutes: args.everyMinutes })
        default:
          return { ok: false, errors: [`未知的 action：${args.action}`] }
      }
    },

    /**
     * 研究: the mined patterns, the questions, and the findings under them.
     *
     * `toIdea` is the join that matters — it is the only path from a finding to
     * a topic, and it goes through `ideas.create`, so the topic rules still
     * apply to something born from research.
     */
    async media_studio_research(args = {}) {
      switch (args.action) {
        case 'patterns':
          return service.research.patterns(accountOf(args))
        case 'list':
          return service.research.list(accountOf(args))
        case 'createQuestion':
          return service.research.save({ ...args, accountId: accountOf(args) })
        case 'updateQuestion':
          return service.research.save({ ...args, id: args.researchId })
        case 'removeQuestion':
          return service.research.remove(args.researchId)
        case 'addFinding':
          return service.research.addFinding({ ...args, accountId: accountOf(args) })
        case 'removeFinding':
          return service.research.removeFinding(args.findingId)
        case 'toIdea':
          return service.research.toIdea(args)
        default:
          return { ok: false, errors: [`未知的 action：${args.action}`] }
      }
    },

    /**
     * 加工与发布包: outline a draft, dress it per platform, read the queue back.
     *
     * `copyOut` returns the text; it never publishes. This plugin has no
     * platform login and does not want one, so the last step is a human paste
     * and the tool's job stops at the door.
     */
    async media_studio_package(args = {}) {
      switch (args.action) {
        case 'outline':
          return service.production.buildOutline(args.draftId)
        case 'saveOutline':
          return service.production.saveOutline(args.draftId, args.sections)
        case 'preview':
          return service.production.previewPackage(args.draftId, args.platform ?? '')
        case 'list':
          return service.packages.list({ accountId: accountOf(args), platform: args.platform, status: args.status })
        case 'build':
          return service.packages.build({ draftId: args.draftId, platform: args.platform })
        case 'update':
          return service.packages.save(args.packageId, args.patch ?? args)
        case 'remove':
          return service.packages.remove(args.packageId)
        case 'queue':
          return service.packages.queue(accountOf(args))
        case 'copyOut':
          return service.packages.copyOut(args.packageId)
        /**
         * Record that a human published it.
         *
         * This is the step after the paste, not the paste: it goes through the
         * same gates a scheduled publish does, so publishing from a package can
         * never become the side door around the six-step publish rules.
         */
        case 'publish':
          // The url and the three tag tiers come from the caller. Without them
          // the record has to be derived, and a derived topic is a guess: a
          // caller that knows the link should be able to say so.
          return service.packages.publish(args.packageId, {
            url: args.url,
            tags: args.tags,
          })
        default:
          return { ok: false, errors: [`未知的 action：${args.action}`] }
      }
    },

    /**
     * Write one round of 今日热点.
     *
     * One round per call, deliberately: the panel groups by round, and a call
     * that could append or overwrite would blur the boundary the grouping
     * depends on.
     *
     * @param {{ summary?: string, items?: object[], accountId?: string, source?: string }} args
     */
    async media_studio_feed_write(args = {}) {
      return service.feed.write(accountOf(args), {
        summary: args.summary,
        items: args.items,
        source: args.source ?? 'agent',
      })
    },

    /**
     * Read back what earlier rounds already pushed.
     *
     * The agent needs this to avoid re-pushing the same article every round,
     * which is the failure a feed of this shape invites.
     *
     * @param {{ limit?: number, accountId?: string }} args
     */
    async media_studio_feed_read(args = {}) {
      return service.feed.list(accountOf(args), { limit: args.limit })
    },
  }
}