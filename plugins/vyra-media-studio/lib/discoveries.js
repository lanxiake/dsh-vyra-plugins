/**
 * Slice 2: leads.
 *
 * A lead is an outside piece of content the user might learn from or answer.
 * Two rules shape this module:
 *
 * - the same URL never becomes two leads; finding it again only refreshes when
 *   it was last seen, so the list stays a list of pieces rather than of visits;
 * - a lead that could not be read is stored *with the reason*, because an empty
 *   lead that looks real is worse than an honest failure.
 *
 * @module dsh-vyra-media-studio/lib/discoveries
 */

import { now } from './domain.js'

/** Where a lead can come from. */
const CHANNELS = new Set(['agent-reach', 'manual'])

/**
 * Normalise a URL for comparison: the same page reached through a tracking
 * parameter or a fragment is still the same page.
 * @param {string} value
 * @returns {string} the comparable form, or `''` when it is not a URL.
 */
export function normalizeUrl(value) {
  const raw = String(value ?? '').trim()
  if (!raw) return ''
  try {
    const url = new URL(raw)
    url.hash = ''
    // Tracking parameters never identify a piece of content.
    const drop = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'share_from', 'xsec_token']
    for (const key of drop) url.searchParams.delete(key)
    url.searchParams.sort()
    return url.toString()
  } catch {
    return ''
  }
}

/**
 * Build the lead operations over one store.
 * @param {object} store - from `openStore`.
 */
export function createDiscoveryService(store) {
  const fail = (errors) => ({ ok: false, errors: Array.isArray(errors) ? errors : [errors] })

  /** Every lead of one account, newest first. */
  function list(accountId, { status } = {}) {
    const rows = store.rows('discoveries')
      .filter((row) => row.accountId === accountId)
      .filter((row) => !status || row.status === status)
    rows.sort((a, b) => String(b.capturedAt).localeCompare(String(a.capturedAt)))
    return { ok: true, items: rows }
  }

  /** Find one lead by its normalised URL, inside one account. */
  function findByUrl(accountId, url) {
    const target = normalizeUrl(url)
    if (!target) return undefined
    return store.rows('discoveries')
      .filter((row) => row.accountId === accountId)
      .find((row) => normalizeUrl(row.url) === target)
  }

  /**
   * Store one lead, or refresh the one already holding this URL.
   *
   * @param {string} accountId
   * @param {{ title?: string, url?: string, excerpt?: string, body?: string,
   *   platform?: string, author?: string, stats?: object, channel?: string,
   *   blockedReason?: string }} input
   */
  async function upsert(accountId, input) {
    if (!store.get('accounts', accountId)) return fail('先建一个账号')
    const url = String(input?.url ?? '').trim()
    const title = String(input?.title ?? '').trim()
    if (!title) return fail('线索需要一个标题')
    const channel = CHANNELS.has(input?.channel) ? input.channel : 'manual'
    const timestamp = now()

    const existing = url ? findByUrl(accountId, url) : undefined
    if (existing) {
      // Re-finding a lead is not a new lead: only the visit time moves, and a
      // read that now works clears an earlier reason for failing.
      const next = { ...existing, lastSeenAt: timestamp }
      if (input?.blockedReason !== undefined) {
        if (input.blockedReason) next.blockedReason = input.blockedReason
        else delete next.blockedReason
      }
      if (input?.body) next.body = input.body
      if (input?.excerpt) next.excerpt = input.excerpt
      if (input?.stats) next.stats = input.stats
      try {
        await store.put('discoveries', next)
      } catch (error) {
        return fail(error.message)
      }
      return { ok: true, item: next, deduped: true }
    }

    const record = {
      id: store.newId(),
      accountId,
      channel,
      platform: String(input?.platform ?? ''),
      url,
      title,
      author: input?.author,
      excerpt: String(input?.excerpt ?? ''),
      body: String(input?.body ?? ''),
      stats: input?.stats ?? null,
      status: 'new',
      capturedAt: timestamp,
      lastSeenAt: timestamp,
    }
    if (input?.blockedReason) record.blockedReason = String(input.blockedReason)
    try {
      await store.put('discoveries', record)
    } catch (error) {
      return fail(error.message)
    }
    return { ok: true, item: record, deduped: false }
  }

  /** Change the fields a person may correct by hand. */
  async function update(accountId, id, patch) {
    const existing = store.get('discoveries', id)
    if (!existing || existing.accountId !== accountId) return fail('线索不存在')
    const next = { ...existing }
    if (patch?.title !== undefined) {
      const title = String(patch.title).trim()
      if (!title) return fail('标题不能为空')
      next.title = title
    }
    if (patch?.excerpt !== undefined) next.excerpt = String(patch.excerpt)
    if (patch?.body !== undefined) next.body = String(patch.body)
    if (patch?.platform !== undefined) next.platform = String(patch.platform)
    try {
      await store.put('discoveries', next)
    } catch (error) {
      return fail(error.message)
    }
    return { ok: true, item: next }
  }

  /**
   * Attach a read result to a lead, or record why the read failed.
   * @param {string} accountId
   * @param {string} id
   * @param {{ body: string, title?: string, excerpt?: string, author?: string } | { blocked: string }} result
   */
  async function applyRead(accountId, id, result) {
    const existing = store.get('discoveries', id)
    if (!existing || existing.accountId !== accountId) return fail('线索不存在')
    const next = { ...existing, lastSeenAt: now() }
    if ('blocked' in result) {
      next.blockedReason = String(result.blocked)
    } else {
      next.body = String(result.body ?? '')
      if (result.title) next.title = String(result.title)
      if (result.excerpt) next.excerpt = String(result.excerpt)
      if (result.author) next.author = String(result.author)
      delete next.blockedReason
    }
    try {
      await store.put('discoveries', next)
    } catch (error) {
      return fail(error.message)
    }
    return { ok: true, item: next }
  }

  /** Mark a lead as torn down, used, or ignored. */
  async function setStatus(accountId, id, status) {
    const allowed = new Set(['new', 'torn', 'used', 'ignored'])
    if (!allowed.has(status)) return fail(`未知状态 ${status}`)
    const existing = store.get('discoveries', id)
    if (!existing || existing.accountId !== accountId) return fail('线索不存在')
    const next = { ...existing, status }
    try {
      await store.put('discoveries', next)
    } catch (error) {
      return fail(error.message)
    }
    return { ok: true, item: next }
  }

  return { list, findByUrl, upsert, update, applyRead, setStatus }
}