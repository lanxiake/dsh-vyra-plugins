/**
 * Slice 5: drafts.
 *
 * A draft is where a decision becomes work. Its rules are narrow on purpose:
 *
 * - it can only be created from a topic, never from nothing, so every piece of
 *   content has a recorded reason for existing;
 * - it advances one state at a time, because skipping `草稿` is how an idea gets
 *   published without ever being written;
 * - it cannot be handed to the desk without a hook, because a piece with no
 *   hook has no reason to be opened.
 *
 * @module dsh-vyra-media-studio/lib/drafts
 */

import { now } from './domain.js'
import {
  collectFromItem, deskStatus, dispatchRequest, draftIdFromTags, findItem, readDesk,
} from './bridge/media-desk.js'

/** The states, in order. A draft moves one step at a time. */
export const DRAFT_STATES = ['idea', 'outline', 'draft', 'ready', 'published']

/** The one-step transition rule. */
export function canTransition(from, to) {
  const current = DRAFT_STATES.indexOf(from)
  const next = DRAFT_STATES.indexOf(to)
  if (current < 0 || next < 0) return false
  return next === current + 1
}

/** What the next state is, or `null` at the end. */
export function nextState(from) {
  const index = DRAFT_STATES.indexOf(from)
  return index < 0 || index === DRAFT_STATES.length - 1 ? null : DRAFT_STATES[index + 1]
}

/**
 * Build the draft operations over one store.
 * @param {object} store
 */
export function createDraftService(store) {
  const fail = (errors, extra) => ({ ok: false, errors: Array.isArray(errors) ? errors : [errors], ...extra })

  /** Attach the derived facts a page renders. */
  function withDerived(draft) {
    const idea = store.get('ideas', draft.ideaId)
    const hooks = (draft.hookIds ?? []).map((id) => store.get('hooks', id)).filter(Boolean)
    return {
      ...draft,
      idea: idea ? { id: idea.id, no: idea.no, problem: idea.problem } : null,
      hooks,
      nextState: nextState(draft.status),
    }
  }

  /** Every draft of one account, grouped by state for the board. */
  function list(accountId) {
    const rows = store.rows('drafts')
      .filter((row) => row.accountId === accountId)
      .map(withDerived)
    rows.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
    return { ok: true, items: rows }
  }

  function get(accountId, id) {
    const row = store.get('drafts', id)
    if (!row || row.accountId !== accountId) return fail('工单不存在')
    return { ok: true, item: withDerived(row) }
  }

  /**
   * Create a draft from a topic.
   *
   * One topic has one draft: starting again returns the existing one, so a
   * double click cannot produce two pieces of work from one decision.
   */
  async function createFromIdea(accountId, ideaId) {
    const idea = store.get('ideas', ideaId)
    if (!idea || idea.accountId !== accountId) return fail('选题不存在')
    const existing = store.rows('drafts').find((row) => row.ideaId === ideaId)
    if (existing) return { ok: true, item: withDerived(existing), existing: true }

    const record = {
      id: store.newId(),
      accountId,
      ideaId,
      title: idea.problem,
      hookIds: [],
      body: '',
      deskId: null,
      status: 'idea',
      versions: [],
      ab: [],
      updatedAt: now(),
    }
    await store.put('drafts', record)
    await store.put('ideas', { ...idea, status: 'writing' })
    return { ok: true, item: withDerived(record), existing: false }
  }

  /** Change the title, body, series, or attach/remove a hook. */
  async function update(accountId, id, patch) {
    const existing = store.get('drafts', id)
    if (!existing || existing.accountId !== accountId) return fail('工单不存在')
    const next = { ...existing, updatedAt: now() }
    if (patch?.title !== undefined) {
      const title = String(patch.title).trim()
      if (!title) return fail('标题不能为空')
      next.title = title
    }
    if (patch?.body !== undefined) next.body = String(patch.body)
    if (patch?.addHookId) {
      const hook = store.get('hooks', patch.addHookId)
      if (!hook || hook.accountId !== accountId) return fail('这个钩子不存在')
      if (!next.hookIds.includes(hook.id)) next.hookIds = [...next.hookIds, hook.id]
    }
    if (patch?.removeHookId) next.hookIds = next.hookIds.filter((each) => each !== patch.removeHookId)
    await store.put('drafts', next)
    return { ok: true, item: withDerived(next) }
  }

  /** Advance one state. */
  async function advance(accountId, id, to) {
    const existing = store.get('drafts', id)
    if (!existing || existing.accountId !== accountId) return fail('工单不存在')
    if (!canTransition(existing.status, to)) {
      const expected = nextState(existing.status)
      return fail(expected ? `只能逐级推进，下一级是「${expected}」` : '已经是最后一个状态')
    }
    if (to === 'ready' && existing.hookIds.length === 0) {
      return fail('待发之前至少要有一个钩子')
    }
    const next = { ...existing, status: to, updatedAt: now() }
    await store.put('drafts', next)
    if (to === 'published') {
      const idea = store.get('ideas', existing.ideaId)
      if (idea) await store.put('ideas', { ...idea, status: 'published' })
    }
    return { ok: true, item: withDerived(next) }
  }

  /** Whether the desk can receive work right now. */
  function desk() {
    return { ok: true, ...deskStatus() }
  }

  /**
   * Prepare the handover without performing it.
   *
   * Writing into the desk's file is the desk's job — it owns a three-way merge
   * over that document. What this returns is the request, so the desk (or an
   * agent acting through it) makes the write and this plugin stays a reader.
   */
  function dispatchPlan(accountId, id) {
    const draft = store.get('drafts', id)
    if (!draft || draft.accountId !== accountId) return fail('工单不存在')
    if (draft.hookIds.length === 0) return fail('先给一个钩子再派工')

    const idea = store.get('ideas', draft.ideaId)
    if (!idea) return fail('这条工单的选题不见了')
    const account = store.get('accounts', accountId)
    const persona = idea.personaId ? store.get('personas', idea.personaId) : undefined
    const hooks = draft.hookIds.map((hookId) => store.get('hooks', hookId)).filter(Boolean)
    const model = idea.structureRef
      ? store.rows('teardowns').map((row) => row.structureModel).find((entry) => entry?.id === idea.structureRef)
      : undefined

    return {
      ok: true,
      request: dispatchRequest({ draft, account, persona, idea, hooks, structureModel: model }),
      link: `studio:${draft.id}`,
    }
  }

  /** Remember that the handover happened, so `collect` can find it again. */
  async function markDispatched(accountId, id) {
    const draft = store.get('drafts', id)
    if (!draft || draft.accountId !== accountId) return fail('工单不存在')
    const next = { ...draft, deskId: `studio:${draft.id}`, updatedAt: now() }
    await store.put('drafts', next)
    return { ok: true, item: withDerived(next) }
  }

  /**
   * Read back what the desk produced.
   *
   * Idempotent: running it twice replaces the body with the same text. A draft
   * the desk never received answers with a plain reason rather than an empty
   * success, so the page never claims work that did not happen.
   */
  async function collect(accountId, id) {
    const draft = store.get('drafts', id)
    if (!draft || draft.accountId !== accountId) return fail('工单不存在')

    const read = readDesk()
    if (!read.present) return fail('没有找到自媒体工作台的数据，先在那边装上并打开一次')
    if (read.error) return fail(`自媒体工作台的数据读不了：${read.error}`)

    const item = findItem(read.state, draft.id)
    if (!item) {
      return fail('自媒体工作台里还没有这条内容。先派工过去，或者在那边建一张灵感卡，带上标签 studio:' + draft.id)
    }

    const collected = collectFromItem(item)
    const next = { ...draft, updatedAt: now() }
    if (collected.title) next.title = collected.title
    if (collected.body) next.body = collected.body
    next.versions = [...draft.versions, { at: now(), note: `回收：${collected.status}` }]
    if (collected.status === 'done' && draft.status === 'idea') next.status = 'draft'
    if (collected.status === 'done' && draft.status === 'outline') next.status = 'draft'

    await store.put('drafts', next)
    return { ok: true, item: withDerived(next), collected }
  }

  /** Delete a draft; the topic keeps its text and returns to the pool. */
  async function remove(accountId, id) {
    const draft = store.get('drafts', id)
    if (!draft || draft.accountId !== accountId) return fail('工单不存在')
    const publishes = store.rows('publishes').filter((row) => row.draftId === id).map((row) => row.id)
    await store.remove('drafts', id)
    const idea = store.get('ideas', draft.ideaId)
    if (idea && idea.status === 'writing') await store.put('ideas', { ...idea, status: 'todo' })
    return { ok: true, publishes }
  }

  return {
    list, get, createFromIdea, update, advance, desk, dispatchPlan, markDispatched, collect, remove,
  }
}