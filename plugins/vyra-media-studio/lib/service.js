/**
 * Slice 1 operations: the account and the four kinds of reusable asset.
 *
 * Every write goes through here, so validation, reference cleanup, and the
 * `{ ok, errors }` answer shape are the same whether a form or an agent started
 * the call.
 *
 * @module dsh-vyra-media-studio/lib/service
 */

import { now } from './domain.js'
import {
  validateAngle, validateAsset, validatePillars, validatePositioning, validateRedLines,
} from './rules/account.js'
import { assetUsage, personaUsage, referencesTo } from './rules/references.js'
import { createDiscoveryService } from './discoveries.js'
import { createTeardownService } from './teardowns.js'
import { createIdeaService } from './ideas.js'
import { createDraftService } from './drafts.js'
import { createPublishService } from './publish.js'
import { createAttributionService } from './attribution.js'
import { createHousekeepingService } from './housekeeping.js'
import { createBoardCache } from './trends.js'

/** Which table each asset kind lives in. */
export const ASSET_TABLE = {
  persona: 'personas',
  angle: 'angles',
  hook: 'hooks',
  series: 'series',
}

/** A failure in the shape every caller expects. */
function fail(errors) {
  return { ok: false, errors: Array.isArray(errors) ? errors : [errors] }
}

/** Flatten a `{ field: message }` map into a list of readable lines. */
function linesOf(fieldErrors) {
  return Object.entries(fieldErrors).map(([field, message]) => `${field}: ${message}`)
}

/**
 * Build the service over one store.
 * @param {object} store - from `openStore`.
 */
export function createService(store) {
  // ---------------------------------------------------------------- accounts

  /** The account the UI is currently working in. */
  function activeAccountId() {
    const global = store.getGlobal() ?? {}
    const first = store.rows('accounts')[0]
    return global.activeAccountId ?? first?.id ?? null
  }

  async function setActiveAccount(accountId) {
    if (!store.get('accounts', accountId)) return fail('账号不存在')
    await store.putGlobal({ ...(store.getGlobal() ?? {}), activeAccountId: accountId })
    return { ok: true }
  }

  /** Every account, newest first, with the counts the sidebar shows. */
  function listAccounts() {
    return store.rows('accounts').map((account) => ({
      ...account,
      counts: {
        personas: store.rows('personas').filter((row) => row.accountId === account.id).length,
        ideas: store.rows('ideas').filter((row) => row.accountId === account.id).length,
        drafts: store.rows('drafts').filter((row) => row.accountId === account.id).length,
        facts: (account.facts ?? []).length,
      },
    }))
  }

  /**
   * Create or update an account.
   *
   * Validation runs before anything is written, and every refused field is
   * named, so a form can mark the exact box instead of showing one generic line.
   *
   * @param {object} input - `{ id?, name, who, situation, step, redLines, pillars? }`.
   */
  async function saveAccount(input) {
    const positioning = {
      who: String(input?.who ?? '').trim(),
      situation: String(input?.situation ?? '').trim(),
      step: String(input?.step ?? '').trim(),
    }
    const positionCheck = validatePositioning(positioning)
    if (!positionCheck.ok) return fail(linesOf(positionCheck.errors))

    const redLines = (Array.isArray(input?.redLines) ? input.redLines : [])
      .map((line) => String(line).trim())
      .filter(Boolean)
    const redCheck = validateRedLines(redLines)
    if (!redCheck.ok) return fail(redCheck.errors)

    const name = String(input?.name ?? '').trim()
    if (!name) return fail('账号需要一个名字')

    const existing = input?.id ? store.get('accounts', input.id) : undefined
    const pillars = input?.pillars ?? existing?.pillars ?? []
    const accountScope = existing?.id ?? input?.id
    const known = new Set(
      store.rows('personas').filter((persona) => persona.accountId === accountScope).map((persona) => persona.id),
    )
    // A brand-new account has no audience yet; pillars are added afterwards,
    // so the pillar check runs here only when the caller supplied pillars.
    if (input?.pillars) {
      const pillarCheck = validatePillars(pillars, known)
      if (!pillarCheck.ok) return fail(pillarCheck.errors)
    }

    const timestamp = now()
    const record = {
      id: existing?.id ?? store.newId(),
      name,
      platforms: input?.platforms ?? existing?.platforms ?? [],
      positioning,
      pillars: pillars.map((pillar) => ({
        id: pillar.id ?? store.newId(),
        name: String(pillar.name ?? '').trim(),
        personaIds: Array.isArray(pillar.personaIds) ? pillar.personaIds : [],
      })),
      tone: String(input?.tone ?? existing?.tone ?? ''),
      redLines,
      facts: existing?.facts ?? [],
      createdAt: existing?.createdAt ?? timestamp,
      updatedAt: timestamp,
    }

    if (!existing) {
      if (record.pillars.length > 0) {
        const check = validatePillars(record.pillars, known)
        if (!check.ok) return fail(check.errors)
      }
    }

    try {
      await store.put('accounts', record)
    } catch (error) {
      return fail(error.message)
    }
    if (!existing) await store.putGlobal({ ...(store.getGlobal() ?? {}), activeAccountId: record.id })
    return { ok: true, account: record }
  }

  /** Delete an account and everything that belongs to it. */
  async function deleteAccount(accountId) {
    const account = store.get('accounts', accountId)
    if (!account) return fail('账号不存在')
    const owned = ['personas', 'angles', 'hooks', 'series', 'discoveries', 'teardowns', 'materials',
      'ideas', 'drafts', 'publishes', 'attributions', 'trash']
    const removed = {}
    for (const table of owned) {
      const rows = store.rows(table).filter((row) => row.accountId === accountId)
      removed[table] = rows.length
      for (const row of rows) await store.remove(table, row.id)
    }
    await store.remove('accounts', accountId)
    const next = store.rows('accounts')[0]
    await store.putGlobal({ ...(store.getGlobal() ?? {}), activeAccountId: next?.id ?? null })
    return { ok: true, removed }
  }

  /** Append a fact by hand. The system never writes one on its own. */
  async function addFact(accountId, text) {
    const account = store.get('accounts', accountId)
    if (!account) return fail('账号不存在')
    const value = String(text ?? '').trim()
    if (value.length < 4) return fail('写清楚一点，至少 4 个字')
    const next = {
      ...account,
      facts: [...account.facts, { id: store.newId(), text: value, origin: 'manual', times: 1 }],
      updatedAt: now(),
    }
    try {
      await store.put('accounts', next)
    } catch (error) {
      return fail(error.message)
    }
    return { ok: true, account: next }
  }

  async function removeFact(accountId, factId) {
    const account = store.get('accounts', accountId)
    if (!account) return fail('账号不存在')
    const next = { ...account, facts: account.facts.filter((entry) => entry.id !== factId), updatedAt: now() }
    await store.put('accounts', next)
    return { ok: true, account: next }
  }

  // ------------------------------------------------------------------ assets

  /** Every asset of one kind for one account. */
  function listAssets(kind, accountId) {
    const table = ASSET_TABLE[kind]
    if (!table) return fail(`未知资产类型 ${kind}`)
    return { ok: true, items: store.rows(table).filter((row) => row.accountId === accountId) }
  }

  /**
   * Create or update one asset.
   * @param {'persona'|'angle'|'hook'|'series'} kind
   * @param {object} input - must carry `accountId`.
   */
  async function saveAsset(kind, input) {
    const table = ASSET_TABLE[kind]
    if (!table) return fail(`未知资产类型 ${kind}`)
    const accountId = String(input?.accountId ?? '')
    if (!store.get('accounts', accountId)) return fail('先建一个账号')

    const check = validateAsset(kind, input)
    if (!check.ok) return fail(linesOf(check.errors))

    const existing = input?.id ? store.get(table, input.id) : undefined
    const timestamp = now()
    const record = { ...(existing ?? {}), accountId, id: existing?.id ?? store.newId() }

    if (kind === 'persona') {
      Object.assign(record, {
        name: String(input.name).trim(),
        role: String(input.role).trim(),
        situation: String(input.situation ?? ''),
        words: toStringList(input.words),
        pains: toStringList(input.pains),
        tone: String(input.tone ?? ''),
        createdAt: existing?.createdAt ?? timestamp,
      })
    }
    if (kind === 'angle') {
      Object.assign(record, {
        name: String(input.name).trim(),
        type: input.type,
        hook: String(input.hook ?? ''),
        fits: toStringList(input.fits),
        uses: existing?.uses ?? 0,
        createdAt: existing?.createdAt ?? timestamp,
      })
    }
    if (kind === 'hook') {
      Object.assign(record, {
        text: String(input.text).trim(),
        attention: input.attention,
        supports: String(input.supports ?? ''),
        uses: existing?.uses ?? 0,
        best: existing?.best ?? null,
        createdAt: existing?.createdAt ?? timestamp,
      })
    }
    if (kind === 'series') {
      Object.assign(record, {
        name: String(input.name).trim(),
        goal: String(input.goal ?? ''),
        createdAt: existing?.createdAt ?? timestamp,
      })
    }

    try {
      await store.put(table, record)
    } catch (error) {
      return fail(error.message)
    }
    return { ok: true, item: record }
  }

  /**
   * Delete one asset.
   *
   * Rows that pointed at it lose the reference rather than losing themselves:
   * a topic keeps its text and shows `未指定`, which is the breakage made
   * visible instead of silent.
   */
  async function deleteAsset(kind, id) {
    const table = ASSET_TABLE[kind]
    if (!table) return fail(`未知资产类型 ${kind}`)
    const existing = store.get(table, id)
    if (!existing) return fail('这项资产不存在')

    const usage = assetUsage(store, kind, id)

    if (kind === 'persona') {
      for (const ideaId of usage.ideas) {
        const idea = store.get('ideas', ideaId)
        await store.put('ideas', { ...idea, personaId: '' })
      }
      for (const { accountId, pillarId } of usage.pillars) {
        const account = store.get('accounts', accountId)
        if (!account) continue
        const pillars = account.pillars.map((pillar) => (
          pillar.id === pillarId
            ? { ...pillar, personaIds: (pillar.personaIds ?? []).filter((each) => each !== id) }
            : pillar
        ))
        await store.put('accounts', { ...account, pillars, updatedAt: now() })
      }
    }
    if (kind === 'angle') {
      for (const ideaId of usage.ideas) {
        const idea = store.get('ideas', ideaId)
        await store.put('ideas', { ...idea, angleId: null })
      }
    }
    if (kind === 'hook') {
      for (const draftId of usage.drafts) {
        const draft = store.get('drafts', draftId)
        await store.put('drafts', { ...draft, hookIds: draft.hookIds.filter((each) => each !== id), updatedAt: now() })
      }
    }
    if (kind === 'series') {
      for (const ideaId of usage.ideas) {
        const idea = store.get('ideas', ideaId)
        await store.put('ideas', { ...idea, seriesId: null })
      }
    }

    await store.remove(table, id)
    return { ok: true, usage }
  }

  // ------------------------------------------------------------------ shared

  /** What a delete of `table`/`id` would affect, for the confirm dialog. */
  function previewDelete(table, id) {
    return { ok: true, references: referencesTo(store, table, id) }
  }

  /** The header counts the shell renders. */
  function state() {
    const accountId = activeAccountId()
    const account = accountId ? store.get('accounts', accountId) : undefined
    const counts = {
      personas: store.rows('personas').filter((row) => row.accountId === accountId).length,
      angles: store.rows('angles').filter((row) => row.accountId === accountId).length,
      hooks: store.rows('hooks').filter((row) => row.accountId === accountId).length,
      series: store.rows('series').filter((row) => row.accountId === accountId).length,
      discoveries: store.rows('discoveries').filter((row) => row.accountId === accountId && row.status === 'new').length,
      teardowns: store.rows('teardowns').filter((row) => row.accountId === accountId && !row.completedAt).length,
      ideas: store.rows('ideas').filter((row) => row.accountId === accountId && row.status === 'todo').length,
      // The two counters the new pages need: an open question is work in
      // progress, and a package that is ready but unscheduled is the one thing
      // most likely to be forgotten.
      research: store.rows('research').filter((row) => row.accountId === accountId && row.status === 'open').length,
      packages: store.rows('packages').filter((row) => row.accountId === accountId
        && (row.status === 'ready' || row.status === 'draft')).length,
      drafts: store.rows('drafts').filter((row) => row.accountId === accountId && row.status !== 'published').length,
      // Counted the same way `has` reads it: a row that is only scheduled has no
      // numbers to record yet, so counting it as "waiting for data" was wrong.
      publishes: store.rows('publishes').filter((row) => row.accountId === accountId
        && row.publishedAt && !row.day24).length,
      trash: store.rows('trash').filter((row) => row.accountId === accountId).length,
    }

    /**
     * The eight steps, as one ordered answer.
     *
     * Two different questions live here and used to be conflated:
     *
     * - **count** is the backlog. A finished draft reduces it. It is what the
     *   menu badges show.
     * - **has** is whether the stage ever produced anything. A finished draft
     *   does not reduce it.
     *
     * Reading `has` off `count` was wrong in a way that only shows up at the
     * end: finish the whole loop and every backlog hits zero, so a progress view
     * built on `count` would say every step is empty at the exact moment the
     * loop is complete.
     *
     * `next` is the first stage that has produced nothing yet. It is a pointer,
     * not a judgement: a stage can be empty on purpose.
     */
    const anyOf = (table, extra = () => true) => store.rows(table)
      .some((row) => row.accountId === accountId && extra(row))

    const loopSteps = [
      ['account', '账号画像', account ? 1 : 0, Boolean(account)],
      ['collect', '采集', counts.discoveries, anyOf('discoveries')],
      ['teardown', '拆解', counts.teardowns, anyOf('teardowns')],
      ['research', '研究', counts.research, anyOf('research') || anyOf('findings')],
      ['ideas', '选题', counts.ideas, anyOf('ideas')],
      ['drafts', '加工', counts.drafts, anyOf('drafts')],
      ['packages', '发布包', counts.packages, anyOf('packages')],
      ['review', '复盘', counts.publishes, anyOf('publishes', (row) => Boolean(row.publishedAt))],
    ].map(([id, name, count, has]) => ({ id, name, count, has }))

    return {
      ok: true,
      accounts: listAccounts().map(({ id, name, counts: own }) => ({ id, name, counts: own })),
      activeAccountId: accountId,
      account: account ?? null,
      counts,
      loop: { steps: loopSteps, next: loopSteps.find((step) => !step.has)?.id ?? null },
    }
  }

  return {
    state,
    activeAccountId,
    setActiveAccount,
    listAccounts,
    saveAccount,
    deleteAccount,
    addFact,
    removeFact,
    listAssets,
    saveAsset,
    deleteAsset,
    previewDelete,
    discoveries: createDiscoveryService(store),
    teardowns: createTeardownService(store),
    ideas: createIdeaService(store),
    drafts: createDraftService(store),
    publishes: createPublishService(store),
    attributions: createAttributionService(store),
    house: createHousekeepingService(store),
    /**
     * The board cache, one per account.
     *
     * Accounts are separate workspaces, so a snapshot belongs to one of them
     * rather than being shared: two accounts watching different beats should
     * not overwrite each other's "what was hot when I last looked".
     */
    trends: {
      latest: (accountId) => createBoardCache(store, accountId).latest(),
      refresh: (accountId) => createBoardCache(store, accountId).refresh(),
    },
  }
}

/** Accept a comma-separated string or an array, and return clean strings. */
export function toStringList(value) {
  if (Array.isArray(value)) return value.map((entry) => String(entry).trim()).filter(Boolean)
  if (typeof value === 'string') return value.split(/[，,]/u).map((entry) => entry.trim()).filter(Boolean)
  return []
}