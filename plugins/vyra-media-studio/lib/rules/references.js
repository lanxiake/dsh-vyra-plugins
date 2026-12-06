/**
 * Reference tracking: who would be left pointing at nothing if this were deleted.
 *
 * The product's rule is that a delete never happens silently. Before anything
 * moves to the trash, the caller asks this module what references it and shows
 * the answer to the user; afterwards the reference is left visibly dangling
 * (`拆解（已删除）`) rather than being quietly rewritten, so the break is
 * something the user can see and fix.
 *
 * @module dsh-vyra-media-studio/lib/rules/references
 */

/** Human labels for each kind of row a delete can affect. */
const KIND_LABEL = {
  discovery: '线索',
  teardown: '拆解',
  material: '取材',
  idea: '选题',
  draft: '工单',
  publish: '发布',
}

/**
 * @typedef {object} Reference
 * @property {string} table - the table holding the reference.
 * @property {string} id - the id of the record that references the target.
 * @property {string} label - a short line to show the user.
 */

/**
 * Every record that points at `targetId` inside `table`.
 *
 * Only the relations the product actually creates are tracked; a row keeps its
 * `source` even after the source is deleted, which is what makes the breakage
 * visible afterwards.
 *
 * @param {object} store - the store handle.
 * @param {string} table - `discoveries | teardowns | materials | ideas | drafts | publishes`.
 * @param {string} targetId - the record that may be deleted.
 * @returns {Reference[]} records that would point at nothing.
 */
export function referencesTo(store, table, targetId) {
  const found = []
  const push = (refTable, row, label) => found.push({ table: refTable, id: row.id, label })

  if (table === 'discoveries') {
    for (const teardown of store.rows('teardowns')) {
      if (teardown.discoveryId === targetId) push('teardowns', teardown, `${KIND_LABEL.teardown}：${teardown.title}`)
    }
    for (const idea of store.rows('ideas')) {
      if (idea.source?.kind === 'discovery' && idea.source.ref === targetId) {
        push('ideas', idea, `选题 #${idea.no}：${short(idea.problem)}`)
      }
    }
  }

  if (table === 'teardowns') {
    for (const idea of store.rows('ideas')) {
      if (idea.source?.kind === 'teardown' && idea.source.ref === targetId) {
        push('ideas', idea, `选题 #${idea.no}：${short(idea.problem)}`)
      }
    }
  }

  if (table === 'materials') {
    for (const idea of store.rows('ideas')) {
      if (idea.source?.kind === 'material' && idea.source.ref === targetId) {
        push('ideas', idea, `选题 #${idea.no}：${short(idea.problem)}`)
      }
    }
  }

  if (table === 'ideas') {
    for (const draft of store.rows('drafts')) {
      if (draft.ideaId === targetId) push('drafts', draft, `工单：${short(draft.title)}`)
    }
  }

  if (table === 'drafts') {
    for (const publish of store.rows('publishes')) {
      if (publish.draftId === targetId) push('publishes', publish, `发布记录：${publish.scheduledAt || '未排期'}`)
    }
  }

  if (table === 'publishes') {
    for (const attribution of store.rows('attributions')) {
      if (attribution.publishId === targetId) push('attributions', attribution, '归因记录')
    }
  }

  return found
}

/**
 * Whether a topic's source no longer exists.
 *
 * A `manual` topic always has a source (the user's own judgement). Any other
 * kind points at a row, and this is the check the list renders in red.
 *
 * @param {{ source?: { kind?: string, ref?: string } }} idea
 * @param {object} store
 */
export function isDangling(idea, store) {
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

/**
 * What removing a person does to the rows that point at it: topics lose their
 * audience, and pillars drop the id.
 *
 * @param {object} store
 * @param {string} personaId
 * @returns {{ ideas: string[], pillars: Array<{ accountId: string, pillarId: string }> }}
 */
export function personaUsage(store, personaId) {
  const ideas = store.rows('ideas').filter((idea) => idea.personaId === personaId).map((idea) => idea.id)
  const pillars = []
  for (const account of store.rows('accounts')) {
    for (const pillar of account.pillars ?? []) {
      if ((pillar.personaIds ?? []).includes(personaId)) pillars.push({ accountId: account.id, pillarId: pillar.id })
    }
  }
  return { ideas, pillars }
}

/** Rows that would lose a field when `id` of `kind` is deleted. */
export function assetUsage(store, kind, id) {
  if (kind === 'angle') return { ideas: store.rows('ideas').filter((idea) => idea.angleId === id).map((idea) => idea.id) }
  if (kind === 'hook') return { drafts: store.rows('drafts').filter((draft) => (draft.hookIds ?? []).includes(id)).map((draft) => draft.id) }
  if (kind === 'series') return { ideas: store.rows('ideas').filter((idea) => idea.seriesId === id).map((idea) => idea.id) }
  if (kind === 'persona') return personaUsage(store, id)
  return {}
}

/** The first `length` characters, for a one-line label. */
function short(text, length = 16) {
  const value = String(text ?? '')
  return value.length > length ? `${value.slice(0, length)}…` : value
}