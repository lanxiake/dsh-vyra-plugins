/**
 * The closed loop, wired to the store.
 *
 * `service.js` owns the account and its four asset kinds; `teardowns.js`,
 * `ideas.js`, `drafts.js`, `publish.js` and `attribution.js` own one slice each.
 * This file owns the four joins that were missing, and it owns them here rather
 * than by growing any of those files:
 *
 * ```
 * 采集 sources   → 线索 discoveries
 * 研究 research  → 结论 findings  → 选题 idea
 * 加工 outline   → 正文 body     → 发布包 package
 * 发布 schedule  → 待发 queue    → 回填 publish
 * ```
 *
 * Everything is composed onto the one service object, so a page, a route and an
 * agent tool all reach the same rules. Nothing here invents a second copy of a
 * validation that already exists.
 *
 * @module dsh-vyra-media-studio/lib/pipeline
 */

import { newId, now } from './domain.js'
import { ingest, runSource as runSourceImpl } from './collector.js'
import { minePatterns, topFinding } from './research.js'
import { buildOutline, buildPackage, checkPackage, copyOutText, bodyOf } from './packaging.js'
import { validateTags } from './publish.js'
import { COLLECT_PROVIDERS, RESEARCH_PROVIDERS, availabilityOf } from './providers.js'

/** The result shape every write in this file answers with. */
function fail(...errors) {
  return { ok: false, errors }
}

/**
 * Attach the loop's operations to a service.
 *
 * @param {object} store - from `openStore`.
 * @param {object} service - from `createService`.
 * @param {object} [reach] - the Agent Reach bridge, for `search` sources.
 * @returns {object} the same service, extended.
 */
export function attachPipeline(store, service, reach, probeNeed) {
  /** Rows of one table for one account, newest first. */
  function rowsOf(table, accountId) {
    const scope = accountId ?? service.activeAccountId()
    return store.rows(table)
      .filter((row) => row.accountId === scope)
      .sort((a, b) => String(b.createdAt ?? b.at ?? '').localeCompare(String(a.createdAt ?? a.at ?? '')))
  }

  /**
   * Which schemes are usable on this machine, for each stage.
   *
   * This is the answer to "each stage can use several schemes": the page asks
   * once and renders every option with a dot, instead of the plugin deciding for
   * the user that a feed is the only way in.
   */
  const providers = {
    list() {
      const probe = probeNeed ?? (() => ({ ok: undefined }))
      return {
        ok: true,
        collect: availabilityOf(COLLECT_PROVIDERS, probe),
        research: availabilityOf(RESEARCH_PROVIDERS, probe),
      }
    },
  }

  // ─────────────────────────────────────────────────────────────── 采集
  // Sources are the repeatable part of collection: a feed you poll, a query you
  // re-run. One-off pastes stay on the existing discovery routes.

  const sources = {
    list(accountId) {
      return { ok: true, items: rowsOf('sources', accountId) }
    },

    async save(input = {}) {
      const name = String(input.name ?? '').trim()
      if (!name) return fail('这个源得有个名字')
      // Declared before the gates: a `cli` source may omit `command` on an edit
      // and inherit the one it already has, which needs `existing` in hand.
      const existing = input.id ? store.get('sources', input.id) : undefined
      const kind = input.kind ?? existing?.kind ?? 'feed'
      if (!COLLECT_PROVIDERS.some((provider) => provider.id === kind)) {
        return fail(`不认识的采集方式 ${kind}`)
      }
      const target = String(input.target ?? existing?.target ?? '').trim()
      const command = String(input.command ?? existing?.command ?? '').trim()
      // Each provider has its own idea of "target", so the gate follows the
      // provider instead of demanding one field from all of them.
      if (kind === 'feed' && !target) return fail('订阅源要填一个地址')
      if (kind === 'search' && !target) return fail('搜索源要填一个关键词')
      if (kind === 'cli' && !command) return fail('命令行源要填一条命令模板')
      if (kind === 'cli' && !target) return fail('命令行源要填关键词，命令里的 {query} 会用它')

      const accountId = input.accountId ?? service.activeAccountId()
      if (!accountId) return fail('还没有账号')

      const record = {
        id: existing?.id ?? newId(),
        accountId,
        kind,
        name,
        target,
        platform: String(input.platform ?? existing?.platform ?? ''),
        command,
        keywords: splitList(input.keywords ?? existing?.keywords),
        blocked: splitList(input.blocked ?? existing?.blocked),
        enabled: input.enabled === undefined ? (existing?.enabled ?? true) : Boolean(input.enabled),
        everyMinutes: Math.max(0, Number(input.everyMinutes ?? existing?.everyMinutes ?? 0) || 0),
        lastRunAt: existing?.lastRunAt ?? null,
        lastResult: existing?.lastResult ?? null,
        totalAdded: existing?.totalAdded ?? 0,
        createdAt: existing?.createdAt ?? now(),
      }
      const written = await store.put('sources', record)
      return { ok: true, item: written ?? record }
    },

    async remove(id) {
      if (!store.get('sources', id)) return fail('这个源不在了')
      await store.remove('sources', id)
      return { ok: true }
    },

    /**
     * Run one source now.
     *
     * A run reports what it did even when it did nothing, because "found 0" and
     * "failed" are different facts and a silent no-op looks like success.
     */
    async run(id) {
      const source = store.get('sources', id)
      if (!source) return fail('这个源不在了')
      if (!source.enabled) return fail('这个源已停用')

      const result = await runSourceImpl(source, { store, service, reach, newId, now })
      const patched = {
        ...source,
        lastRunAt: now(),
        lastResult: { found: result.found, added: result.added, ...(result.error ? { error: result.error } : {}) },
        totalAdded: (source.totalAdded ?? 0) + result.added,
      }
      await store.put('sources', patched)

      if (result.error) return { ok: false, errors: [result.error], item: patched, found: result.found, added: result.added }
      // A guided provider hands back a task instead of data. Answering `ok` with
      // the task attached is the honest shape: the source is configured right,
      // the work simply has not happened yet.
      if (result.task) return { ok: true, item: patched, found: 0, added: 0, task: result.task }
      return { ok: true, item: patched, found: result.found, added: result.added, skipped: result.skipped }
    },

    /** Run every enabled source for one account; one failure never stops the rest. */
    async runAll(accountId, options = {}) {
      const scope = accountId ?? service.activeAccountId()
      let list = rowsOf('sources', scope).filter((source) => source.enabled)
      // A scheduled run is narrower than a manual one: it only touches the
      // sources somebody asked to have polled. Running everything on a timer
      // would mean the ones deliberately left on manual get polled anyway,
      // which is the exact surprise that makes people distrust a scheduler.
      if (options.onlyScheduled) list = list.filter((source) => (source.everyMinutes ?? 0) > 0)
      const results = []
      for (const source of list) {
        const answer = await sources.run(source.id)
        results.push({
          id: source.id,
          name: source.name,
          ok: answer.ok,
          added: answer.added ?? 0,
          found: answer.found ?? 0,
          error: answer.ok ? undefined : answer.errors?.[0],
          task: answer.task,
        })
      }
      return { ok: true, results }
    },

    /**
     * The same interval for every source.
     *
     * Written onto each source rather than kept in a settings row, so there is
     * one answer to "how often does this one run". A global field beside a
     * per-row field is two answers that will eventually disagree, and the reader
     * has no way to tell which one won.
     */
    async bulkInterval(accountId, input = {}) {
      const raw = Number(input.everyMinutes ?? 0)
      if (!Number.isFinite(raw) || raw < 0) return fail('间隔要填分钟数，0 表示只手动')
      const everyMinutes = Math.floor(raw)
      const list = rowsOf('sources', accountId)
      let updated = 0
      for (const source of list) {
        if ((source.everyMinutes ?? 0) === everyMinutes) continue
        // The snapshot was taken above; re-read before writing. `put` replaces
        // the whole row, so writing a source that a concurrent delete already
        // removed would bring it back.
        if (!store.get('sources', source.id)) continue
        await store.put('sources', { ...source, everyMinutes })
        updated += 1
      }
      return { ok: true, updated, everyMinutes }
    },

    /**
     * Accept rows pushed by another collector.
     *
     * This is the receiving end of the `mediated` providers: MediaCrawler runs as
     * an MCP server the host cannot call, so it (or the agent driving it) posts
     * here instead. The rows go through `ingest`, which is the same dedupe,
     * filter and normalisation every other provider uses — a pushed row has no
     * special privileges, which is what keeps one table trustworthy.
     */
    async push(sourceId, payload) {
      const source = store.get('sources', sourceId)
      if (!source) return fail('这个源不在了')
      const items = Array.isArray(payload) ? payload : (payload?.items ?? null)
      if (!Array.isArray(items)) return fail('推送格式要是一个数组，或者 {items: [...]}')
      if (items.length === 0) return { ok: true, found: 0, added: 0, skipped: 0 }

      const result = await ingest(items, source, { store, newId, now })
      const patched = {
        ...source,
        lastRunAt: now(),
        lastResult: { found: result.found, added: result.added },
        totalAdded: (source.totalAdded ?? 0) + result.added,
      }
      await store.put('sources', patched)
      return { ok: true, ...result, item: patched }
    },
  }

  // ─────────────────────────────────────────────────────────────── 研究
  // A research project is a question; a finding is an answer lifted from
  // something real. Both are needed: a finding with no question is trivia, and
  // a question with no finding is a to-do.

  const research = {
    list(accountId) {
      const scope = accountId ?? service.activeAccountId()
      const projects = rowsOf('research', scope)
      return {
        ok: true,
        items: projects.map((project) => ({
          ...project,
          findings: store.rows('findings')
            .filter((finding) => finding.researchId === project.id)
            .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt))),
        })),
      }
    },

    async save(input = {}) {
      const title = String(input.title ?? '').trim()
      const question = String(input.question ?? '').trim()
      if (!title) return fail('给这个研究起个名字')
      if (!question) return fail('写清你要回答的那个问题，写不出问题的研究做不下去')
      const accountId = input.accountId ?? service.activeAccountId()
      if (!accountId) return fail('还没有账号')
      const existing = input.id ? store.get('research', input.id) : undefined
      const record = {
        id: existing?.id ?? newId(),
        accountId,
        title,
        question,
        status: input.status ?? existing?.status ?? 'open',
        conclusion: input.conclusion ?? existing?.conclusion ?? '',
        personaId: input.personaId ?? existing?.personaId ?? null,
        createdAt: existing?.createdAt ?? now(),
        concludedAt: input.status === 'concluded' ? (existing?.concludedAt ?? now()) : (existing?.concludedAt ?? null),
      }
      const written = await store.put('research', record)
      return { ok: true, item: written ?? record }
    },

    async remove(id) {
      if (!store.get('research', id)) return fail('这个研究不在了')
      for (const finding of store.rows('findings').filter((row) => row.researchId === id)) {
        await store.remove('findings', finding.id)
      }
      await store.remove('research', id)
      return { ok: true }
    },

    /**
     * File one finding.
     *
     * `quote` is optional but strongly encouraged: a claim you cannot quote is
     * a claim you cannot check later, and this whole page exists to be checked.
     */
    async addFinding(input = {}) {
      const researchId = String(input.researchId ?? '')
      const project = store.get('research', researchId)
      if (!project) return fail('没有这个研究项目')
      const claim = String(input.claim ?? '').trim()
      if (!claim) return fail('这条发现在说什么？写一句')
      if (claim.length < 8) return fail('这句太短了，说不清是什么发现')

      const sourceKind = input.sourceKind ?? 'manual'
      if (!['discovery', 'teardown', 'url', 'manual'].includes(sourceKind)) return fail(`不认识的来源 ${sourceKind}`)
      const sourceRef = input.sourceRef ? String(input.sourceRef) : null
      if (sourceKind !== 'manual' && !sourceRef) return fail('从别处来的发现要指出是哪一条')

      const record = {
        id: newId(),
        accountId: project.accountId,
        researchId,
        claim,
        quote: String(input.quote ?? '').trim(),
        sourceKind,
        sourceRef,
        sourceLabel: String(input.sourceLabel ?? ''),
        confidence: input.confidence ?? 'medium',
        usedByIdeaId: null,
        createdAt: now(),
      }
      const written = await store.put('findings', record)
      return { ok: true, item: written ?? record }
    },

    async removeFinding(id) {
      if (!store.get('findings', id)) return fail('这条发现不在了')
      await store.remove('findings', id)
      return { ok: true }
    },

    /**
     * The mined patterns for this account.
     *
     * Read-only and deterministic: the same data always yields the same list.
     * `top` is the one worth acting on, or null when nothing clears the bar.
     */
    patterns(accountId) {
      const scope = accountId ?? service.activeAccountId()
      const scopeOf = (table) => store.rows(table).filter((row) => row.accountId === scope)
      const findings = minePatterns({
        teardowns: scopeOf('teardowns'),
        publishes: scopeOf('publishes'),
        drafts: scopeOf('drafts'),
        ideas: scopeOf('ideas'),
        hooks: scopeOf('hooks'),
      })
      return { ok: true, items: findings, top: topFinding(findings) }
    },

    /**
     * Turn a finding into a topic.
     *
     * This is the join that closes 研究 → 选题: the topic remembers the finding
     * that produced it, so a later result can be traced back to the claim that
     * caused it.
     */
    async toIdea(input = {}) {
      const finding = store.get('findings', String(input.findingId ?? ''))
      if (!finding) return fail('这条发现不在了')
      const project = store.get('research', finding.researchId)

      /**
       * A finding lifted from a teardown carries that teardown's skeleton with
       * it.
       *
       * Without this, ③ and ⑥ are not actually joined: the topic would arrive at
       * 加工 with no structure, the outline would fall back to a generic shape,
       * and the whole reason for tearing something down ("copy a skeleton that
       * worked") would be lost one step after it mattered.
       *
       * `source.ref` still points at the finding, not at the teardown: a result
       * should be traceable back to the claim that produced it, and the finding
       * already knows which teardown it came from.
       */
      const fromTeardown = finding.sourceKind === 'teardown' && finding.sourceRef

      // `ideas.create` owns every topic rule; going through it is what keeps the
      // "no vague audience" gate enforced for a finding-born topic too.
      const answer = await service.ideas.create(finding.accountId, {
        personaId: input.personaId ?? project?.personaId ?? undefined,
        audience: input.audience ?? '',
        problem: input.problem ?? finding.claim,
        angle: input.angle ?? '',
        source: { kind: 'manual', ref: finding.id },
        structureRef: input.structureRef ?? (fromTeardown ? finding.sourceRef : null),
        notes: `来自研究：${project?.title ?? finding.researchId}${finding.quote ? `\n原话：${finding.quote}` : ''}`,
      })
      if (!answer?.ok) return answer
      await store.put('findings', { ...finding, usedByIdeaId: answer.item?.id ?? null })
      return answer
    },
  }

  // ─────────────────────────────────────────────────────────────── 加工
  const production = {
    /** Fill a draft's outline from the structure model it was born from. */
    async buildOutline(draftId) {
      const draft = store.get('drafts', draftId)
      if (!draft) return fail('这张工单不在了')
      const idea = store.get('ideas', draft.ideaId)
      const teardown = idea?.structureRef ? store.get('teardowns', idea.structureRef) : undefined

      // Never overwrite work someone already did. An outline rebuild is for the
      // empty case; clobbering typed beats would be the worst kind of undo.
      const existing = (draft.outline ?? []).filter((section) => String(section?.text ?? '').trim())
      if (existing.length > 0) {
        return fail('这张工单的大纲已经写了内容，不能整个重来。要先清空，请逐节删')
      }

      const outline = buildOutline(teardown ?? null)
      const written = await store.put('drafts', { ...draft, outline, updatedAt: now() })
      return { ok: true, item: written ?? { ...draft, outline }, from: teardown ? 'teardown' : 'fallback' }
    },

    /** Save the outline, beat by beat. */
    async saveOutline(draftId, sections) {
      const draft = store.get('drafts', draftId)
      if (!draft) return fail('这张工单不在了')
      if (!Array.isArray(sections)) return fail('大纲要是一节一节的')
      const outline = sections.map((section) => ({
        hint: String(section?.hint ?? ''),
        text: String(section?.text ?? ''),
      }))
      const written = await store.put('drafts', { ...draft, outline, updatedAt: now() })
      return { ok: true, item: written ?? draft }
    },

    /** What the package would contain right now, without writing anything. */
    previewPackage(draftId, platform) {
      const draft = store.get('drafts', draftId)
      if (!draft) return fail('这张工单不在了')
      const idea = draft.ideaId ? store.get('ideas', draft.ideaId) : undefined
      const hooks = (draft.hookIds ?? []).map((id) => store.get('hooks', id)).filter(Boolean)
      const account = store.get('accounts', draft.accountId)
      const pkg = buildPackage({ draft, platform, idea, hooks, account })
      return { ok: true, item: pkg, text: copyOutText(pkg), body: bodyOf(draft) }
    },
  }

  // ─────────────────────────────────────────────────────────────── 发布包
  const packages = {
    list(query = {}) {
      const scope = query.accountId ?? service.activeAccountId()
      let list = rowsOf('packages', scope)
      if (query.platform) list = list.filter((row) => row.platform === query.platform)
      if (query.status) list = list.filter((row) => row.status === query.status)
      return { ok: true, items: list }
    },

    /** Create or refresh a package for a draft on one platform. */
    async build(input = {}) {
      const draftId = String(input.draftId ?? '')
      const platform = String(input.platform ?? '').trim()
      const draft = store.get('drafts', draftId)
      if (!draft) return fail('这张工单不在了')
      if (!platform) return fail('要发到哪个平台？')

      const idea = draft.ideaId ? store.get('ideas', draft.ideaId) : undefined
      const hooks = (draft.hookIds ?? []).map((id) => store.get('hooks', id)).filter(Boolean)
      const account = store.get('accounts', draft.accountId)
      const built = buildPackage({ draft, platform, idea, hooks, account })

      // One package per draft per platform: rebuilding refreshes it instead of
      // piling up near-identical rows nobody can tell apart.
      const existing = store.rows('packages').find(
        (row) => row.draftId === draftId && row.platform === platform && row.accountId === draft.accountId,
      )
      const record = {
        id: existing?.id ?? newId(),
        accountId: draft.accountId,
        draftId,
        ...built,
        // Keep the human's own edits when refreshing: a rebuilt package must not
        // silently revert a title the writer already fixed by hand.
        title: existing?.title?.trim() ? existing.title : built.title,
        body: existing?.body?.trim() ? existing.body : built.body,
        tags: existing?.tags?.length ? existing.tags : built.tags,
        createdAt: existing?.createdAt ?? now(),
        updatedAt: now(),
      }
      record.checks = checkPackage(record, account)
      record.status = record.scheduledAt
        ? 'ready'
        : record.checks.every((check) => check.ok) ? 'ready' : 'draft'

      const written = await store.put('packages', record)
      return { ok: true, item: written ?? record }
    },

    async save(id, input = {}) {
      const existing = store.get('packages', id)
      if (!existing) return fail('这个发布包不在了')
      const account = store.get('accounts', existing.accountId)
      const record = {
        ...existing,
        title: input.title === undefined ? existing.title : String(input.title),
        body: input.body === undefined ? existing.body : String(input.body),
        cover: input.cover === undefined ? existing.cover : String(input.cover),
        tags: input.tags === undefined ? existing.tags : splitList(input.tags),
        scheduledAt: input.scheduledAt === undefined ? existing.scheduledAt : String(input.scheduledAt),
        updatedAt: now(),
      }
      record.checks = checkPackage(record, account)
      // A scheduled package with a failing check falls back to `draft`: the
      // queue must never hold something the platform will reject.
      record.status = input.status
        ?? (record.checks.every((check) => check.ok) ? 'ready' : 'draft')
      const written = await store.put('packages', record)
      return { ok: true, item: written ?? record }
    },

    async remove(id) {
      if (!store.get('packages', id)) return fail('这个发布包不在了')
      await store.remove('packages', id)
      return { ok: true }
    },

    /** The paste-ready text for one package. */
    copyOut(id) {
      const pkg = store.get('packages', id)
      if (!pkg) return fail('这个发布包不在了')
      return { ok: true, text: copyOutText(pkg) }
    },

    /**
     * Record that a package actually went out.
     *
     * This is the edge that makes the loop a loop rather than a line: without it
     * a package could be marked shipped and 复盘 would have nothing to attribute,
     * so the data the research page mines would never include the newest piece.
     *
     * Two gates, both reused rather than re-implemented:
     *
     * 1. the package's own `checks` (title length, sensitive words, red lines);
     * 2. `publishes.publish`, which runs the six-step publish gate on the draft.
     *
     * The second one is deliberately not optional. A package and a publish are
     * different records because a platform needs different copy, but publishing
     * through the package must not become a way around the rules the 发布 page
     * enforces.
     */
    async publish(id, payload = {}) {
      const pkg = store.get('packages', id)
      if (!pkg) return fail('这个发布包不在了')
      if (pkg.publishId && store.get('publishes', pkg.publishId)?.publishedAt) {
        return fail('这一包已经登记过发布了，别重复记')
      }

      const failed = (pkg.checks ?? []).filter((check) => !check.ok)
      if (failed.length > 0) {
        // `fail` takes messages only; a field map is a separate key. Passing it
        // through `fail` put an object inside `errors`, and every caller that
        // joins those strings rendered "[object Object]" to the user.
        return {
          ok: false,
          errors: [`还没法登记：${failed.map((check) => check.name).join('、')}`],
          fields: Object.fromEntries(failed.map((check) => [check.name, check.detail || check.name])),
        }
      }

      const day = (pkg.scheduledAt || now()).slice(0, 10)

      /**
       * The publish record wants three tag tiers; the package carries platform
       * hashtags, ordered audience first. Positional mapping therefore put the
       * audience in the topic slot and produced two identical tags.
       *
       * Each tier is now read from the field that actually means it, and a
       * caller may override any of them.
       */
      const draft = pkg.draftId ? store.get('drafts', pkg.draftId) : undefined
      const idea = draft?.ideaId ? store.get('ideas', draft.ideaId) : undefined
      const persona = idea?.personaId ? store.get('personas', idea.personaId) : undefined
      const hashtags = Array.isArray(pkg.tags) ? pkg.tags : []
      const pick = (...candidates) => {
        for (const value of candidates) {
          const text = String(value ?? '').trim()
          if (text) return text
        }
        return ''
      }

      const audience = pick(payload.tags?.audience, idea?.audience, hashtags[0])
      const problem = pick(payload.tags?.problem, idea?.problem, hashtags[1])
      // The topic is the broad subject, so the audience's persona name beats a
      // hashtag that was already used for something else.
      const topic = pick(
        payload.tags?.topic,
        persona?.name,
        idea?.angle,
        hashtags.find((tag) => tag !== audience && tag !== problem),
      )
      const derived = { topic, problem, audience }
      const tags = validateTags(derived)
      if (!tags.ok) return { ok: false, errors: Object.values(tags.errors), fields: tags.errors }

      const existing = store.rows('publishes')
        // Only an unpublished row may be reused. Matching on `draftId` alone meant
        // a second platform's package silently took over the first platform's
        // published record: same id, new url, old numbers gone.
        .find((row) => row.draftId === pkg.draftId && !row.publishedAt)
      const scheduled = await service.publishes.schedule(
        pkg.accountId, pkg.draftId, existing?.scheduledAt || day,
      )
      if (!scheduled?.ok) return scheduled

      const publishId = scheduled.item?.id
      // The tags go in before the publish gate reads them. If this step or the
      // one after it refuses, the record created a moment ago is taken back out:
      // a failed registration must not leave a publish row behind, because those
      // rows show up in 复盘 as drafts nobody sent.
      const planned = await service.publishes.setPlan(pkg.accountId, publishId, { tags: derived })
      if (!planned?.ok) {
        if (!existing) await store.remove('publishes', publishId)
        return planned
      }

      const gone = await service.publishes.publish(pkg.accountId, publishId, { url: payload.url })
      // The six-step gate lives inside `publish`; a refusal there is the real
      // answer, and forwarding it keeps one wording for one rule.
      if (!gone?.ok) {
        // A record created a moment ago and refused a moment later is not a
        // half publish, it is no publish: take it back out.
        if (!existing) await store.remove('publishes', publishId)
        return gone
      }

      const written = await store.put('packages', {
        ...pkg,
        publishId,
        status: 'published',
        updatedAt: now(),
      })
      return { ok: true, item: written ?? pkg, publishId }
    },

    /** What is due, and what is late. The queue page is built from this. */    queue(accountId) {
      const scope = accountId ?? service.activeAccountId()
      const list = rowsOf('packages', scope).filter((row) => row.platform && row.status !== 'archived')
      const today = now().slice(0, 10)
      const pending = list
        .filter((row) => row.status === 'ready' || row.status === 'draft')
        .map((row) => ({
          ...row,
          /** Empty date means "no day chosen yet", not "due immediately". */
          due: row.scheduledAt ? row.scheduledAt.slice(0, 10) : '',
          late: Boolean(row.scheduledAt) && row.scheduledAt.slice(0, 10) < today,
          blocked: row.checks.some((check) => !check.ok),
        }))
        .sort((a, b) => {
          if (a.late !== b.late) return a.late ? -1 : 1
          return String(a.scheduledAt).localeCompare(String(b.scheduledAt))
        })
      return { ok: true, today, items: pending }
    },
  }

  /** The one helper every write above needs. */
  function splitList(value) {
    if (Array.isArray(value)) return value.map((item) => String(item).trim()).filter(Boolean)
    return String(value ?? '')
      .split(/[,，\n]/)
      .map((item) => item.trim())
      .filter(Boolean)
  }

  return { providers, sources, research, production, packages }
}
