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
      // Media belongs to the content, not to the visit: re-parsing the same link
      // later must fill in a cover that the first capture did not have, and must
      // not blank one it did.
      if (input?.cover) next.cover = input.cover
      if (input?.mediaUrl) next.mediaUrl = input.mediaUrl
      if (input?.mediaExt) next.mediaExt = input.mediaExt
      if (Array.isArray(input?.images) && input.images.length > 0) next.images = input.images.map(String)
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
      // Media fields. A parsed link carries a cover image, a direct video URL
      // and possibly a set of images; without these the reader could show text
      // and nothing else, which is exactly the gap ParseHub was brought in for.
      cover: String(input?.cover ?? ''),
      mediaUrl: String(input?.mediaUrl ?? ''),
      mediaExt: String(input?.mediaExt ?? ''),
      images: Array.isArray(input?.images) ? input.images.map(String) : [],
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
    // The media fields are written by the parser after the lead exists, so a
    // duplicate link re-parsed later gains its cover and media URL instead of
    // keeping the empty ones from the first capture.
    if (patch?.cover !== undefined) next.cover = String(patch.cover)
    if (patch?.mediaUrl !== undefined) next.mediaUrl = String(patch.mediaUrl)
    if (patch?.mediaExt !== undefined) next.mediaExt = String(patch.mediaExt)
    if (patch?.images !== undefined) next.images = Array.isArray(patch.images) ? patch.images.map(String) : []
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

  /**
   * Delete several leads at once.
   *
   * One at a time through the store, and the count comes back as it actually
   * went: a selection can contain a row another tab already deleted, and
   * reporting "已删除 5 条" when three of them were gone is a lie the user only
   * discovers by counting.
   */
  async function removeMany(accountId, ids) {
    const wanted = new Set((Array.isArray(ids) ? ids : []).map(String))
    if (wanted.size === 0) return fail('先选几条')
    const rows = store.rows('discoveries').filter((row) => row.accountId === accountId && wanted.has(row.id))
    let removed = 0
    for (const row of rows) {
      try {
        await store.remove('discoveries', row.id)
        removed += 1
      } catch (error) {
        return { ok: false, errors: [error.message], removed }
      }
    }
    return { ok: true, removed, missing: wanted.size - removed }
  }

  /** Move several leads to one status. */
  async function setStatusMany(accountId, ids, status) {
    const allowed = new Set(['new', 'torn', 'used', 'ignored'])
    if (!allowed.has(status)) return fail(`未知状态 ${status}`)
    const wanted = new Set((Array.isArray(ids) ? ids : []).map(String))
    if (wanted.size === 0) return fail('先选几条')
    const rows = store.rows('discoveries').filter((row) => row.accountId === accountId && wanted.has(row.id))
    let updated = 0
    for (const row of rows) {
      try {
        await store.put('discoveries', { ...row, status })
        updated += 1
      } catch (error) {
        return { ok: false, errors: [error.message], updated }
      }
    }
    return { ok: true, updated }
  }

  /**
   * Point a lead at a file already on disk.
   *
   * This is what makes a lead readable when the platform refuses to be read: the
   * download brought the video or the article text into the downloads folder,
   * and the reader opens it locally instead of trying the network again. A
   * missing path is refused rather than stored, because a record naming a file
   * that is not there produces a reader that fails on every open.
   */
  async function attachFile(accountId, id, { path, kind } = {}) {
    const existing = store.get('discoveries', id)
    if (!existing || existing.accountId !== accountId) return fail('线索不存在')
    const target = String(path ?? '').trim()
    if (target === '') return fail('没有文件路径')
    const next = { ...existing, localPath: target }
    if (kind) next.localKind = String(kind)
    try {
      await store.put('discoveries', next)
    } catch (error) {
      return fail(error.message)
    }
    return { ok: true, item: next }
  }

  return { list, findByUrl, upsert, update, applyRead, setStatus, removeMany, setStatusMany, attachFile }
}