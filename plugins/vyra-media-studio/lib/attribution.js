/**
 * Slice 7: attribution.
 *
 * A published piece leaves two kinds of residue: a number that says where the
 * funnel broke, and a sentence the creator will only believe if they wrote it.
 * This module produces the first and files the second, and — the part that
 * makes the loop close — writes what was learned back into two separate places:
 *
 * - **evidence** on the account: "this kind of piece works for me", which
 *   changes how every future topic is scored;
 * - **priority** on the topics that share the source: "this thread should come
 *   forward", which changes what gets written next week.
 *
 * They are kept apart on purpose. Merged into one, a shift in judgement and a
 * shift in scheduling look identical, and the creator cannot tell which one
 * they are looking at.
 *
 * @module dsh-vyra-media-studio/lib/attribution
 */

import { now } from './domain.js'
import { funnelOf } from './publish.js'

/**
 * The floors below which a step is considered to have failed, used when an
 * account has no history to compare against yet.
 *
 * These are deliberately coarse: they are the points at which a piece of
 * Chinese social content almost certainly lost its audience, not a benchmark.
 * The value they carry is that the first review is possible at all; once there
 * is history, the account's own average replaces them.
 */
export const HEURISTIC_BASELINE = {
  ctr: 0.05,
  completion: 0.35,
  engagement: 0.10,
}

/** Which funnel step each ratio belongs to. */
const STEP_OF = { ctr: 'click', completion: 'completion', engagement: 'engagement' }

/**
 * What to say about each step when it is the one that hurt.
 *
 * One change per round. Telling someone to fix three things at once guarantees
 * they learn nothing from the next round: the ratios move and nobody can say
 * which edit did it. The second sentence names what to leave alone, because
 * the urge at this point is to rewrite everything.
 */
const ADVICE = {
  click: '下一轮只改钩子和封面，正文结构先别动。',
  completion: '下一轮只改开头那句处境，写得更具体一点。话题先别换。',
  engagement: '下一轮想想你给出去的那样东西：够不够具体，能不能真的拿走。',
}

/**
 * The account's own average for one ratio, or the floor when it has no history.
 *
 * @param {object[]} publishes - every publish of the account.
 * @param {string} publishId - the piece being reviewed, excluded from its own baseline.
 * @returns {{ ctr: number, completion: number, engagement: number, source: 'history' | 'heuristic' }}
 */
export function baselineFor(publishes, publishId) {
  const peers = publishes
    .filter((row) => row.id !== publishId && row.day24)
    .map((row) => funnelOf(row.day24))
    .filter((funnel) => funnel.ctr > 0)
  if (peers.length === 0) return { ...HEURISTIC_BASELINE, source: 'heuristic' }
  const average = (pick) => peers.reduce((sum, funnel) => sum + pick(funnel), 0) / peers.length
  return {
    ctr: average((funnel) => funnel.ctr),
    completion: average((funnel) => funnel.completion),
    engagement: average((funnel) => funnel.engagement),
    source: 'history',
  }
}

/**
 * Decide where the funnel broke.
 *
 * "Worst" is relative loss against the baseline, because 5% of 50 clicks and 5%
 * of 5000 are different problems. A step that is at or above its baseline is
 * never named.
 *
 * @param {{ ctr: number, completion: number, engagement: number }} rates
 * @param {{ ctr: number, completion: number, engagement: number }} baseline
 */
export function diagnose(rates, baseline) {
  const candidates = ['ctr', 'completion', 'engagement'].map((key) => {
    const floor = baseline[key] > 0 ? baseline[key] : 0
    return { key, floor, ratio: floor > 0 ? rates[key] / floor : 1, delta: rates[key] - floor }
  })
  // A step whose baseline is zero cannot be under-performed — there is nothing
  // to fall below — so it is removed from the comparison entirely rather than
  // scored at parity, where it could win the tie and name the wrong step.
  const comparable = candidates.filter((entry) => entry.floor > 0)
  const pool = comparable.length > 0 ? comparable : candidates
  const worst = pool.reduce((lowest, entry) => (entry.ratio < lowest.ratio ? entry : lowest), pool[0])
  const step = STEP_OF[worst.key]
  if (worst.ratio >= 1) {
    return {
      layer: step,
      ratio: worst.ratio,
      delta: worst.delta,
      advice: '三层都没明显落后。下一轮照着这个写法再来一条，别改。',
      broke: false,
    }
  }
  return {
    layer: step,
    ratio: worst.ratio,
    delta: worst.delta,
    advice: ADVICE[step],
    broke: true,
  }
}

/** A suggestion for the sentence a creator would write about this piece. */
export function suggestConclusion({ verdict, rates, sourceLabel }) {
  const percent = (value) => `${(value * 100).toFixed(1)}%`
  const layerName = { click: '点击', completion: '完读', engagement: '互动' }[verdict.layer]
  if (!verdict.broke) return `同类内容（${sourceLabel}）的三层都不落后，这个方向可以继续。`
  return `卡在${layerName}层：${layerName === '点击' ? '点击率 ' + percent(rates.ctr) : layerName === '完读' ? '完读率 ' + percent(rates.completion) : '互动率 ' + percent(rates.engagement)}，低于基线 ${Math.abs(verdict.delta * 100).toFixed(1)} 个百分点。`
}

/**
 * Build the attribution operations over one store.
 * @param {object} store
 */
export function createAttributionService(store) {
  const fail = (errors, extra) => ({ ok: false, errors: Array.isArray(errors) ? errors : [errors], ...extra })

  /** The attribution attached to one publish, if any. */
  function ofPublish(accountId, publishId) {
    const row = store.rows('attributions')
      .find((entry) => entry.accountId === accountId && entry.publishId === publishId)
    return row ? { ok: true, item: row } : { ok: true, item: null }
  }

  /** Every attribution of one account, newest first. */
  function list(accountId) {
    const rows = store.rows('attributions').filter((row) => row.accountId === accountId)
    rows.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    return { ok: true, items: rows }
  }

  /**
   * Diagnose a publish without writing anything.
   * @param {string} accountId
   * @param {string} publishId
   */
  function diagnosePublish(accountId, publishId) {
    const publish = store.get('publishes', publishId)
    if (!publish || publish.accountId !== accountId) return fail('发布记录不存在')
    const metrics = publish.day24 ?? publish.firstHour
    if (!metrics) return fail('这条还没有任何读数，先用 24 小时数据再归因')

    const rates = funnelOf(metrics)
    const baseline = baselineFor(store.rows('publishes').filter((row) => row.accountId === accountId), publishId)
    const verdict = diagnose(rates, baseline)

    const draft = store.get('drafts', publish.draftId)
    const idea = draft ? store.get('ideas', draft.ideaId) : undefined
    const sourceLabel = idea?.source?.kind === 'manual'
      ? '手动选题'
      : idea?.source?.kind === 'teardown' ? '同源拆解的选题' : '同类内容'

    return {
      ok: true,
      rates,
      baseline,
      verdict,
      suggestion: suggestConclusion({ verdict, rates, sourceLabel }),
      sourceLabel,
    }
  }

  /**
   * Write the conclusion back.
   *
   * `targets` decides where it lands, and each landing is its own record with
   * its own `before`/`after`, so undoing one never touches the other.
   *
   * @param {string} accountId
   * @param {string} publishId
   * @param {{ conclusion?: string, targets?: string[], priorityDelta?: number }} input
   */
  async function apply(accountId, publishId, input = {}) {
    const publish = store.get('publishes', publishId)
    if (!publish || publish.accountId !== accountId) return fail('发布记录不存在')
    if (store.rows('attributions').some((row) => row.publishId === publishId)) {
      return fail('这条已经归过因了；要改写请先撤销上一次')
    }

    const diagnosis = diagnosePublish(accountId, publishId)
    if (!diagnosis.ok) return diagnosis

    const targets = Array.isArray(input.targets) ? input.targets : []
    const archiveOnly = targets.length === 0 || targets.includes('none')
    const conclusion = String(input.conclusion ?? diagnosis.suggestion).trim()
    if (!conclusion) return fail('结论不能为空')

    const stamp = now()
    const writeBacks = []

    const account = store.get('accounts', accountId)
    if (!archiveOnly && targets.includes('evidence') && account) {
      const fact = {
        id: store.newId(),
        text: conclusion,
        origin: 'attribution',
        times: 1,
        lastSeenAt: stamp,
      }
      // An identical fact already on the account becomes a second observation
      // of the same fact rather than a duplicate row.
      const twin = account.facts.find((entry) => entry.text === conclusion)
      const facts = twin
        ? account.facts.map((entry) => (entry.id === twin.id ? { ...entry, times: entry.times + 1, lastSeenAt: stamp } : entry))
        : [...account.facts, fact]
      await store.put('accounts', { ...account, facts, updatedAt: stamp })
      const targetId = twin ? twin.id : fact.id
      writeBacks.push({ target: 'evidence', targetId, before: twin ? twin.times : 0, after: twin ? twin.times + 1 : 1, at: stamp })
    }

    const draft = store.get('drafts', publish.draftId)
    const idea = draft ? store.get('ideas', draft.ideaId) : undefined
    if (!archiveOnly && targets.includes('priority') && idea) {
      // Peers are the topics that share this one's source: the ones to schedule
      // differently. A manual topic has only itself.
      const peers = idea.source?.kind && idea.source.kind !== 'manual'
        ? store.rows('ideas').filter((row) => row.source?.kind === idea.source.kind && row.source?.ref === idea.source.ref)
        : [idea]
      const delta = Number.isInteger(input.priorityDelta) ? input.priorityDelta : 2
      for (const peer of peers) {
        const before = peer.priority
        const after = before + delta
        await store.put('ideas', { ...peer, priority: after })
        writeBacks.push({ target: 'priority', targetId: peer.id, before, after, at: stamp })
      }
    }

    const record = {
      id: store.newId(),
      accountId,
      publishId,
      rates: diagnosis.rates,
      baseline: diagnosis.baseline,
      verdict: {
        layer: diagnosis.verdict.layer,
        ratio: diagnosis.verdict.ratio,
        delta: diagnosis.verdict.delta,
        advice: diagnosis.verdict.advice,
      },
      conclusion,
      archived: archiveOnly,
      writeBacks,
      createdAt: stamp,
    }
    await store.put('attributions', record)
    return { ok: true, item: record, diagnosis }
  }

  /**
   * Undo exactly one write-back.
   *
   * The record is removed from the attribution so it cannot be undone twice,
   * and the target is restored to its recorded `before` rather than decremented:
   * a decrement would be wrong the moment the number moved for another reason.
   */
  async function undoWriteBack(accountId, attributionId, targetId) {
    const record = store.get('attributions', attributionId)
    if (!record || record.accountId !== accountId) return fail('归因记录不存在')
    const entry = record.writeBacks.find((write) => write.targetId === targetId)
    if (!entry) return fail('这条回写已经撤销过了')

    if (entry.target === 'evidence') {
      const account = store.get('accounts', accountId)
      if (!account) return fail('账号不存在')
      const twin = account.facts.find((fact) => fact.id === entry.targetId)
      const facts = twin && entry.before > 0
        // The fact existed before this attribution: put its count back.
        ? account.facts.map((fact) => (fact.id === twin.id ? { ...fact, times: Number(entry.before) } : fact))
        // The fact was created by this attribution: remove it entirely.
        : account.facts.filter((fact) => fact.id !== entry.targetId)
      await store.put('accounts', { ...account, facts, updatedAt: now() })
    } else if (entry.target === 'priority') {
      const idea = store.get('ideas', entry.targetId)
      if (idea) await store.put('ideas', { ...idea, priority: Number(entry.before) })
    }

    const next = {
      ...record,
      writeBacks: record.writeBacks.filter((write) => write.targetId !== targetId),
    }
    await store.put('attributions', next)
    return { ok: true, item: next, undone: entry }
  }

  /** Remove an attribution, leaving its write-backs in place. */
  async function remove(accountId, attributionId) {
    const record = store.get('attributions', attributionId)
    if (!record || record.accountId !== accountId) return fail('归因记录不存在')
    await store.remove('attributions', attributionId)
    return { ok: true, hadWriteBacks: record.writeBacks.length }
  }

  return { list, ofPublish, diagnosePublish, apply, undoWriteBack, remove }
}