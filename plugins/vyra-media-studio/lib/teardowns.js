/**
 * Slice 3: teardowns.
 *
 * A teardown is the five-layer read of someone else's piece: who it was for,
 * how it opened, how it kept the debt moving, what it handed over, and which
 * signal it bet on clearing. Its value is not the prose — it is the two things
 * that come out the other side:
 *
 * - a **structure model** a later topic can cite instead of starting blank;
 * - a **missing list**, so an unfinished teardown says exactly which layer is
 *   still empty rather than calling itself done.
 *
 * @module dsh-vyra-media-studio/lib/teardowns
 */

import { newId, now } from './domain.js'

/** The five layers, in the order a reader walks them. */
export const LAYERS = ['audience', 'hook', 'structure', 'action', 'distribution']

/** What each layer is called, for the missing list the page shows. */
const LAYER_LABEL = {
  audience: '人群层',
  hook: '钩子层',
  structure: '结构层',
  action: '动作层',
  distribution: '分发层',
}

/** A completed teardown needs at least this many structure rows. */
const MIN_STRUCTURE_ROWS = 2

/** An empty teardown, so a caller never has to build the nested shape. */
export function blankLayers() {
  return {
    audience: { sentence: '', raw: '', personaId: undefined },
    hook: {
      cover: '', title: '', first: '', gapSize: 'right', real: 'real', reasoning: '',
    },
    structure: { rows: [{ from: '', to: '' }], sentence: '' },
    action: {
      takeaway: '', next: '', credibility: 'authority', sentence: '',
    },
    distribution: {
      contentTag: '', accountTag: '', signal: 'completion', evidence: '', sentence: '',
    },
  }
}

/**
 * What a teardown still needs before it can be called complete.
 *
 * Each entry names the layer and the field, so the page can put the message
 * beside the box instead of showing one generic refusal.
 *
 * @param {object} layers - the teardown's `layers` object.
 * @returns {Array<{ layer: string, field: string, message: string }>}
 */
export function missingLayers(layers) {
  const missing = []
  const need = (layer, field, message) => missing.push({ layer, field, message })

  if (!String(layers?.audience?.sentence ?? '').trim()) need('audience', 'sentence', '人群层缺少落点句')
  if (!String(layers?.audience?.raw ?? '').trim()) need('audience', 'raw', '人群层缺少原话')

  if (!String(layers?.hook?.cover ?? '').trim()) need('hook', 'cover', '钩子层缺少封面原文')
  if (!String(layers?.hook?.title ?? '').trim()) need('hook', 'title', '钩子层缺少标题原文')
  if (!String(layers?.hook?.first ?? '').trim()) need('hook', 'first', '钩子层缺少正文第一行')
  if (!String(layers?.hook?.reasoning ?? '').trim()) need('hook', 'reasoning', '钩子层缺少真假缺口的判断依据')

  const rows = Array.isArray(layers?.structure?.rows) ? layers.structure.rows : []
  const filled = rows.filter((row) => String(row?.to ?? '').trim() || String(row?.from ?? '').trim())
  if (filled.length < MIN_STRUCTURE_ROWS) need('structure', 'rows', `结构层至少要切出 ${MIN_STRUCTURE_ROWS} 段`)
  if (!String(layers?.structure?.sentence ?? '').trim()) need('structure', 'sentence', '结构层缺少小结')

  if (!String(layers?.action?.takeaway ?? '').trim()) need('action', 'takeaway', '动作层缺少「读者拿走的那个东西」')
  if (!String(layers?.action?.next ?? '').trim()) need('action', 'next', '动作层缺少引导的下一步')
  if (!String(layers?.action?.sentence ?? '').trim()) need('action', 'sentence', '动作层缺少小结')

  if (!String(layers?.distribution?.contentTag ?? '').trim()) need('distribution', 'contentTag', '分发层缺少内容标签')
  if (!String(layers?.distribution?.evidence ?? '').trim()) need('distribution', 'evidence', '分发层缺少过关信号的依据')
  if (!String(layers?.distribution?.sentence ?? '').trim()) need('distribution', 'sentence', '分发层缺少小结')

  return missing
}

/** Which layers are already full, for the navigation's completion dots. */
export function layerStatus(layers) {
  const missing = missingLayers(layers)
  const status = {}
  for (const layer of LAYERS) {
    status[layer] = {
      label: LAYER_LABEL[layer],
      complete: !missing.some((entry) => entry.layer === layer),
    }
  }
  return status
}

/**
 * Derive the reusable skeleton from a finished teardown.
 *
 * The skeleton is the sequence of moves, not the sentences: a later topic reads
 * `处境 → 承诺 → 三步操作 → 兜底` and knows what shape to follow.
 *
 * @param {object} teardown - the record whose `layers` are full.
 * @returns {{ id: string, skeleton: string[], gapType: string, offer: string }}
 */
export function buildStructureModel(teardown) {
  const rows = teardown?.layers?.structure?.rows ?? []
  const skeleton = []
  rows.forEach((row, index) => {
    const move = String(row?.from ?? '').trim()
    const owes = String(row?.to ?? '').trim()
    if (index === 0) {
      skeleton.push('处境')
      return
    }
    // The `from` column is what this paragraph pays off; the `to` column is
    // what it newly owes. The skeleton lists the *moves*, so it prefers the
    // payoff and falls back to the debt when the payoff is left blank.
    const label = (move || owes).slice(0, 12)
    if (label) skeleton.push(label)
  })
  const real = teardown?.layers?.hook?.real === 'real'
  return {
    id: newId(),
    skeleton,
    gapType: real ? '缺口牵引' : '强行吊着',
    offer: String(teardown?.layers?.action?.takeaway ?? '').trim(),
  }
}

/**
 * The three-line brief: what it is, what is reusable, what to do next.
 * @param {object} teardown
 * @returns {{ what: string, reusable: string, next: string }}
 */
export function buildBrief(teardown) {
  const layers = teardown?.layers ?? blankLayers()
  return {
    what: `${layers.audience.sentence.slice(0, 40)}｜钩子：${layers.hook.title.slice(0, 20)}`,
    reusable: `结构：${layers.structure.sentence.slice(0, 30)}｜可信度：${layers.action.credibility}`,
    next: layers.action.next || '给出去的下一步还没写',
  }
}

/** A note when a layer reads like a review rather than an observation. */
const OPINION_WORDS = ['写得好', '很有共鸣', '节奏好', '很燃', '太厉害了', '很牛', '文案好', '有感觉']

/**
 * Whether a text is a review instead of an observation.
 * @param {string} text
 * @returns {string | null} the phrase that gave it away.
 */
export function opinionPhrase(text) {
  const value = String(text ?? '')
  return OPINION_WORDS.find((word) => value.includes(word)) ?? null
}

/**
 * Build the teardown operations over one store.
 * @param {object} store
 */
export function createTeardownService(store) {
  const fail = (errors) => ({ ok: false, errors: Array.isArray(errors) ? errors : [errors] })

  /** Every teardown of one account, newest first. */
  function list(accountId) {
    const rows = store.rows('teardowns').filter((row) => row.accountId === accountId)
    rows.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    return { ok: true, items: rows.map(withStatus) }
  }

  function get(accountId, id) {
    const row = store.get('teardowns', id)
    if (!row || row.accountId !== accountId) return fail('拆解不存在')
    return { ok: true, item: withStatus(row) }
  }

  /** Attach the derived lists a page needs, without storing them. */
  function withStatus(row) {
    // The source the teardown is about. Without it the page can edit five layers
    // while showing none of the material they describe — the reader has to judge
    // whether "钩子在第三秒" is right, and cannot without the thing itself.
    const lead = row.discoveryId ? store.get('discoveries', row.discoveryId) : undefined
    return {
      ...row,
      missing: missingLayers(row.layers),
      layerStatus: layerStatus(row.layers),
      complete: row.completedAt !== null && row.completedAt !== undefined,
      source: lead
        ? {
          id: lead.id,
          title: lead.title,
          url: lead.url,
          platform: lead.platform,
          author: lead.author ?? '',
          excerpt: lead.excerpt ?? '',
          // Truncated on purpose: the page shows an excerpt beside the layers,
          // not a reader. The full body stays on the discovery record.
          body: String(lead.body ?? '').slice(0, 20000),
          cover: lead.cover ?? '',
          mediaUrl: lead.mediaUrl ?? '',
          images: Array.isArray(lead.images) ? lead.images.slice(0, 12) : [],
        }
        : null,
    }
  }

  /**
   * Start a teardown from a lead.
   * @param {string} accountId
   * @param {{ discoveryId?: string, title?: string }} input
   */
  async function create(accountId, input) {
    if (!store.get('accounts', accountId)) return fail('先建一个账号')
    let title = String(input?.title ?? '').trim()
    let discoveryId = input?.discoveryId ? String(input.discoveryId) : undefined
    if (discoveryId) {
      const lead = store.get('discoveries', discoveryId)
      if (!lead || lead.accountId !== accountId) return fail('线索不存在')
      title = title || lead.title
      // One lead has one teardown; starting again opens the existing one.
      const existing = store.rows('teardowns').find((row) => row.discoveryId === discoveryId)
      if (existing) return { ok: true, item: withStatus(existing), existing: true }
      const next = { ...lead, status: 'torn' }
      await store.put('discoveries', next)
    }
    if (!title) return fail('拆解需要一个标题')

    const record = {
      id: store.newId(),
      accountId,
      discoveryId,
      title,
      layers: blankLayers(),
      structureModel: null,
      brief: null,
      completedAt: null,
      createdAt: now(),
    }
    try {
      await store.put('teardowns', record)
    } catch (error) {
      return fail(error.message)
    }
    return { ok: true, item: withStatus(record) }
  }

  /**
   * Save one layer.
   *
   * Saving is allowed while a layer is still incomplete — a teardown is filled
   * over several sittings — but completion has its own gate below.
   */
  async function saveLayer(accountId, id, layer, patch) {
    if (!LAYERS.includes(layer)) return fail(`未知的层 ${layer}`)
    const existing = store.get('teardowns', id)
    if (!existing || existing.accountId !== accountId) return fail('拆解不存在')

    const layers = structuredClone(existing.layers ?? blankLayers())
    if (layer === 'structure' && patch?.rows !== undefined) {
      if (!Array.isArray(patch.rows)) return fail('结构层需要段落列表')
      layers.structure.rows = patch.rows.map((row) => ({
        from: String(row?.from ?? ''),
        to: String(row?.to ?? ''),
      }))
    }
    for (const [key, value] of Object.entries(patch ?? {})) {
      if (key === 'rows') continue
      if (!Object.hasOwn(layers[layer], key)) continue
      layers[layer][key] = typeof value === 'string' ? value : value
    }

    const next = { ...existing, layers }
    try {
      await store.put('teardowns', next)
    } catch (error) {
      return fail(error.message)
    }
    return { ok: true, item: withStatus(next) }
  }

  /**
   * Close a teardown.
   *
   * Only a full five layers may close; a partial one answers with the exact
   * list of what is still empty, because "没完成" alone teaches nothing.
   */
  async function complete(accountId, id) {
    const existing = store.get('teardowns', id)
    if (!existing || existing.accountId !== accountId) return fail('拆解不存在')
    const missing = missingLayers(existing.layers)
    if (missing.length > 0) {
      return {
        ok: false,
        blocked: true,
        missing,
        errors: missing.slice(0, 3).map((entry) => `${LAYER_LABEL[entry.layer]}：${entry.message}`),
      }
    }
    const next = {
      ...existing,
      structureModel: existing.structureModel ?? buildStructureModel(existing),
      brief: buildBrief(existing),
      completedAt: now(),
    }
    try {
      await store.put('teardowns', next)
    } catch (error) {
      return fail(error.message)
    }
    const lead = next.discoveryId ? store.get('discoveries', next.discoveryId) : undefined
    if (lead) await store.put('discoveries', { ...lead, status: 'used' })
    return { ok: true, item: withStatus(next) }
  }

  /** Remove a teardown; the topics that cited it keep their text and go red. */
  async function remove(accountId, id) {
    const existing = store.get('teardowns', id)
    if (!existing || existing.accountId !== accountId) return fail('拆解不存在')
    const cited = store.rows('ideas')
      .filter((idea) => idea.source?.kind === 'teardown' && idea.source.ref === id)
      .map((idea) => ({ id: idea.id, no: idea.no, problem: idea.problem }))
    await store.remove('teardowns', id)
    if (existing.discoveryId) {
      const lead = store.get('discoveries', existing.discoveryId)
      if (lead) await store.put('discoveries', { ...lead, status: 'new' })
    }
    return { ok: true, cited }
  }

  return { list, get, create, saveLayer, complete, remove }
}