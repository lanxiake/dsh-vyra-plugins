/**
 * Topics: the unit the whole studio is arranged around.
 *
 * A topic is checked against three things before it may be saved — who it is
 * for, what specific task it answers, and how it enters — because a topic that
 * fails any one of them is a note, not a piece of content. The same three
 * checks run for a form and for an agent, so neither can talk the other into
 * accepting something vague.
 *
 * @module dsh-vyra-media-studio/lib/ideas
 */

import { now } from './domain.js'
import { vagueAudienceReason, vagueProblemReason } from './rules/account.js'

/** Where a topic came from; only `manual` needs no reference. */
export const SOURCES = ['teardown', 'discovery', 'material', 'comment', 'manual']

/** The three states a topic moves through. */
export const STATUSES = ['todo', 'writing', 'published']

/** The three ways in. */
export const ANGLES = ['scene', 'compare', 'demo']

/**
 * Check a topic's three boxes.
 *
 * @param {{ personaId?: string, audience?: string, problem?: string, angle?: string, angleId?: string }} value
 * @param {{ knownPersonaIds?: Set<string> }} [context]
 * @returns {{ ok: boolean, errors: Record<string, string> }}
 */
export function validateIdea(value, context = {}) {
  const errors = {}
  const personaId = String(value?.personaId ?? '')
  if (!personaId) errors.persona = '必须选一个受众（可以在资产库新建）'
  else if (context.knownPersonaIds && !context.knownPersonaIds.has(personaId)) {
    errors.persona = '这个受众不存在了'
  }

  const audience = vagueAudienceReason(value?.audience)
  if (audience) errors.audience = audience

  const problem = vagueProblemReason(value?.problem)
  if (problem) errors.problem = problem

  const angle = String(value?.angle ?? '').trim()
  if (!value?.angleId && !angle) errors.angle = '选一个角度，或者现场写一个'

  return { ok: Object.keys(errors).length === 0, errors }
}

/**
 * The next number to hand out.
 *
 * Numbers are never reused: a deleted topic leaves a hole, because a number is
 * how the user refers to a piece in a conversation and a hole is harmless while
 * a reused number is not.
 *
 * @param {Array<{ no: number }>} ideas
 * @returns {number}
 */
export function nextIdeaNo(ideas) {
  return ideas.reduce((max, idea) => (Number.isInteger(idea?.no) && idea.no > max ? idea.no : max), 0) + 1
}

/**
 * Build the topic operations over one store.
 * @param {object} store
 */
export function createIdeaService(store) {
  const fail = (errors, extra) => ({ ok: false, errors: Array.isArray(errors) ? errors : [errors], ...extra })

  const knownPersonaIds = () => new Set(store.rows('personas').map((row) => row.id))

  /** Every topic of one account, with its derived state attached. */
  function list(accountId, { status, personaId, search } = {}) {
    const term = String(search ?? '').trim().toLowerCase()
    const rows = store.rows('ideas')
      .filter((row) => row.accountId === accountId)
      .filter((row) => !status || row.status === status)
      .filter((row) => !personaId || row.personaId === personaId)
      .filter((row) => !term || `${row.audience} ${row.problem} ${row.angle} ${row.notes}`.toLowerCase().includes(term))
      .map(withDerived)
    rows.sort((a, b) => b.priority - a.priority || b.no - a.no)
    return { ok: true, items: rows }
  }

  /** Whether a topic's source row still exists. */
  function dangling(idea) {
    const kind = idea?.source?.kind
    const ref = idea?.source?.ref
    if (!kind || kind === 'manual') return false
    if (!ref) return true
    if (kind === 'teardown') return store.get('teardowns', ref) === undefined
    if (kind === 'discovery') return store.get('discoveries', ref) === undefined
    if (kind === 'material') return store.get('materials', ref) === undefined
    if (kind === 'comment') return store.get('publishes', ref) === undefined
    return false
  }

  /** Attach the flags the list renders, without storing them. */
  function withDerived(row) {
    return { ...row, dangling: dangling(row), personaName: store.get('personas', row.personaId)?.name ?? '' }
  }

  function get(accountId, id) {
    const row = store.get('ideas', id)
    if (!row || row.accountId !== accountId) return fail('选题不存在')
    return { ok: true, item: withDerived(row) }
  }

  /**
   * Create one topic.
   * @param {string} accountId
   * @param {object} input - the three boxes plus an optional source.
   */
  async function create(accountId, input) {
    if (!store.get('accounts', accountId)) return fail('先建一个账号')
    const check = validateIdea(input, { knownPersonaIds: knownPersonaIds() })
    if (!check.ok) return fail(check.errors, { fields: check.errors })

    const source = SOURCES.includes(input?.source?.kind) ? input.source : { kind: 'manual' }
    const record = {
      id: store.newId(),
      accountId,
      no: nextIdeaNo(store.rows('ideas').filter((row) => row.accountId === accountId)),
      personaId: String(input.personaId),
      audience: String(input.audience).trim(),
      problem: String(input.problem).trim(),
      angleId: input.angleId ? String(input.angleId) : null,
      angle: String(input.angle ?? '').trim(),
      source: { kind: source.kind, ...(source.ref ? { ref: String(source.ref) } : {}) },
      structureRef: input.structureRef ? String(input.structureRef) : null,
      status: STATUSES.includes(input?.status) ? input.status : 'todo',
      priority: Number.isInteger(input?.priority) ? input.priority : 0,
      seriesId: input.seriesId ? String(input.seriesId) : null,
      notes: String(input?.notes ?? ''),
      addedAt: now(),
    }
    try {
      await store.put('ideas', record)
    } catch (error) {
      return fail(error.message)
    }
    return { ok: true, item: withDerived(record) }
  }

  /** Change a topic's boxes, state, priority or series. */
  async function update(accountId, id, patch) {
    const existing = store.get('ideas', id)
    if (!existing || existing.accountId !== accountId) return fail('选题不存在')
    const next = { ...existing }

    const touchingBoxes = ['personaId', 'audience', 'problem', 'angle', 'angleId'].some((key) => patch?.[key] !== undefined)
    for (const key of ['personaId', 'audience', 'problem', 'angle', 'angleId', 'notes']) {
      if (patch?.[key] !== undefined) next[key] = patch[key] === null ? (key === 'angleId' ? null : '') : String(patch[key])
    }
    if (patch?.status !== undefined) {
      if (!STATUSES.includes(patch.status)) return fail(`未知状态 ${patch.status}`)
      next.status = patch.status
    }
    if (patch?.priority !== undefined) {
      if (!Number.isInteger(patch.priority)) return fail('优先级要是一个整数')
      next.priority = patch.priority
    }
    if (patch?.seriesId !== undefined) next.seriesId = patch.seriesId ? String(patch.seriesId) : null
    if (patch?.structureRef !== undefined) next.structureRef = patch.structureRef ? String(patch.structureRef) : null

    if (touchingBoxes) {
      const check = validateIdea(next, { knownPersonaIds: knownPersonaIds() })
      if (!check.ok) return fail(check.errors, { fields: check.errors })
    }

    try {
      await store.put('ideas', next)
    } catch (error) {
      return fail(error.message)
    }
    return { ok: true, item: withDerived(next) }
  }

  /**
   * Create several topics at once from one teardown.
   *
   * The course's move is "change layer 1 and layer 4, keep the rest", and one
   * teardown can serve several audiences. Each audience becomes its own topic
   * citing the same structure model.
   *
   * @param {string} accountId
   * @param {string} teardownId
   * @param {string[]} personaIds
   */
  async function splitFromTeardown(accountId, teardownId, personaIds) {
    const teardown = store.get('teardowns', teardownId)
    if (!teardown || teardown.accountId !== accountId) return fail('拆解不存在')
    if (!teardown.structureModel) return fail('先把这个拆解做完，才有结构模型可用')
    const ids = [...new Set((Array.isArray(personaIds) ? personaIds : []).filter(Boolean))]
    if (ids.length === 0) return fail('至少选一个受众')

    const created = []
    let no = nextIdeaNo(store.rows('ideas').filter((row) => row.accountId === accountId))
    for (const personaId of ids) {
      const persona = store.get('personas', personaId)
      if (!persona || persona.accountId !== accountId) continue
      const record = {
        id: store.newId(),
        accountId,
        no,
        personaId,
        audience: `${persona.role}：${(persona.situation || persona.name).slice(0, 20)}`,
        problem: teardown.layers.action.takeaway || teardown.title,
        angleId: null,
        angle: '',
        source: { kind: 'teardown', ref: teardownId },
        structureRef: teardown.structureModel.id,
        status: 'todo',
        priority: 0,
        seriesId: null,
        notes: '',
        addedAt: now(),
      }
      await store.put('ideas', record)
      created.push(withDerived(record))
      no += 1
    }
    if (created.length === 0) return fail('选中的受众都不存在')
    return { ok: true, items: created }
  }

  /** Delete topics, telling the caller what went with each. */
  async function removeMany(accountId, ids) {
    const list_ = (Array.isArray(ids) ? ids : []).filter(Boolean)
    const removed = []
    for (const id of list_) {
      const existing = store.get('ideas', id)
      if (!existing || existing.accountId !== accountId) continue
      const drafts = store.rows('drafts').filter((draft) => draft.ideaId === id).map((draft) => draft.id)
      for (const draftId of drafts) {
        for (const publish of store.rows('publishes').filter((row) => row.draftId === draftId)) {
          await store.remove('publishes', publish.id)
        }
        await store.remove('drafts', draftId)
      }
      await store.remove('ideas', id)
      removed.push({ id, no: existing.no, drafts })
    }
    return { ok: true, removed }
  }

  /** Move several topics to one state. */
  async function setStatusMany(accountId, ids, status) {
    if (!STATUSES.includes(status)) return fail(`未知状态 ${status}`)
    const changed = []
    for (const id of Array.isArray(ids) ? ids : []) {
      const existing = store.get('ideas', id)
      if (!existing || existing.accountId !== accountId) continue
      const next = { ...existing, status }
      await store.put('ideas', next)
      changed.push(next)
    }
    return { ok: true, items: changed.map(withDerived) }
  }

  /** Add or subtract priority; attribution calls this after a review. */
  async function shiftPriority(accountId, id, delta) {
    const existing = store.get('ideas', id)
    if (!existing || existing.accountId !== accountId) return fail('选题不存在')
    const before = existing.priority
    const next = { ...existing, priority: before + delta }
    await store.put('ideas', next)
    return { ok: true, item: next, before, after: next.priority }
  }

  return { list, get, create, update, splitFromTeardown, removeMany, setStatusMany, shiftPriority, dangling }
}