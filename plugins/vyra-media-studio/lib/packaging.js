/**
 * Packaging: turning a finished draft into something you can paste and ship.
 *
 * The draft is the writing; a package is one draft dressed for one platform.
 * They are separate records because the same body normally needs a different
 * title, cover and tag set per platform, and because the package is the object
 * a human actually copies out at publish time.
 *
 * The pipeline this module owns:
 *
 * ```
 * 结构模型 → 大纲（分节） → 正文 → 发布包 → 发布前检查 → 排期 → 回填
 * ```
 *
 * Two decisions worth naming:
 *
 * - **The outline is built from the teardown, not invented.** A structure
 *   model that earned its place by working is a better skeleton than anything
 *   generated from scratch, so `buildOutline` copies its beats and leaves each
 *   one as an empty beat with a hint. The writer fills beats; nobody faces a
 *   blank page and silently loses the shape.
 * - **The check runs before the package is called ready.** A package that
 *   fails the sensitive-word gate stays `draft`, with the failures attached,
 *   so "ready" means it actually passed.
 *
 * @module dsh-vyra-media-studio/lib/packaging
 */

import { checkSensitive } from './publish.js'
import { labelOf } from './research.js'

/** Platform-specific limits, so a too-long title is caught before the platform. */
export const PLATFORM_LIMITS = {
  小红书: { title: 20, body: 1000, tags: 10 },
  抖音: { title: 55, body: 1000, tags: 5 },
  B站: { title: 80, body: 2000, tags: 10 },
  知乎: { title: 50, body: 20000, tags: 5 },
  公众号: { title: 64, body: 20000, tags: 3 },
  微博: { title: 30, body: 2000, tags: 3 },
}

/** The default limit for a platform not in the table. */
const DEFAULT_LIMITS = { title: 60, body: 5000, tags: 10 }

/** The limits for one platform. */
export function limitsFor(platform) {
  return PLATFORM_LIMITS[platform] ?? DEFAULT_LIMITS
}

/**
 * Build a section-by-section outline out of a completed teardown.
 *
 * The structure model's `skeleton` is a list of beats ("处境 → 冲突 → 三步 →
 * 落点"). Each becomes one empty outline section carrying its own beat as the
 * hint, which is what keeps the writer on the shape that worked instead of
 * drifting back to a generic five-paragraph essay.
 *
 * When there is no structure model the outline is a sensible generic one
 * rather than empty: the page still needs somewhere to type.
 *
 * @param {{ structureModel?: { skeleton?: string[], offer?: string } | null, layers?: object } | null} teardown
 * @param {{ fallback?: string[] }} [options]
 * @returns {Array<{ hint: string, text: string }>}
 */
export function buildOutline(teardown, options = {}) {
  const beats = teardown?.structureModel?.skeleton ?? []
  const fallback = options.fallback ?? ['开头的处境', '他卡在哪', '我做了哪一步', '给出去的东西', '落点']
  const list = beats.length > 0 ? beats : fallback
  const outline = list.map((beat) => ({ hint: String(beat), text: '' }))

  // The offer is the one thing a reader takes away; giving it its own beat
  // makes "what do they get" impossible to skip.
  const offer = teardown?.structureModel?.offer
  if (offer && !outline.some((section) => section.hint.includes(offer))) {
    outline.splice(Math.max(0, outline.length - 1), 0, { hint: `给出去的：${offer}`, text: '' })
  }
  return outline
}

/**
 * The body a package should ship with.
 *
 * An explicit `body` always wins: the writer's own paragraphs are the piece.
 * The outline is joined only when the body is empty, which is the "I filled in
 * the beats but never wrote a flat draft" case.
 */
export function bodyOf(draft) {
  const body = String(draft?.body ?? '').trim()
  if (body) return body
  const sections = (draft?.outline ?? []).map((section) => String(section?.text ?? '').trim()).filter(Boolean)
  return sections.join('\n\n')
}

/**
 * Assemble a package from a draft.
 *
 * Nothing is invented: title comes from the draft, or from the best hook when
 * the draft has none; body from the draft; tags from the idea's audience and
 * problem. The `checks` are run here so the caller never has to remember to.
 *
 * @param {object} input
 * @param {object} input.draft
 * @param {string} input.platform
 * @param {object} [input.idea]
 * @param {object[]} [input.hooks] - hooks worn by the draft, in order.
 * @param {object} [input.account] - for the red lines.
 * @returns {object} a `packages` record without an id (the caller assigns one).
 */
export function buildPackage({ draft, platform, idea, hooks = [], account }) {
  const title = String(draft?.title ?? '').trim()
    || String(hooks[0]?.text ?? '').trim()
    || String(idea?.problem ?? '').trim()

  const tags = []
  const audience = String(idea?.audience ?? '').trim()
  if (audience) tags.push(audience)
  const series = String(idea?.angle ?? '').trim()
  if (series) tags.push(series)
  for (const hook of hooks) {
    const word = labelOf(hook?.attention)
    if (word && !tags.includes(word)) tags.push(word)
  }

  const body = bodyOf(draft)
  const pkg = {
    platform: String(platform ?? '').trim(),
    title,
    body,
    cover: String(draft?.coverRef ?? '').trim(),
    tags: [...new Set(tags)].slice(0, limitsFor(platform).tags),
    assetIds: [],
    status: 'draft',
    scheduledAt: '',
    publishId: null,
    checks: [],
  }
  pkg.checks = checkPackage(pkg, account)
  // `ready` is earned, never assigned by hand: a package with a failing check
  // stays a draft so the queue cannot hold something the platform will reject.
  if (pkg.checks.every((check) => check.ok)) pkg.status = 'ready'
  return pkg
}

/**
 * Everything that must pass before a package is ready.
 *
 * Each check names itself, so a failing list reads as instructions rather than
 * as "invalid input". The list is short on purpose: a check nobody can act on
 * trains people to ignore the panel.
 *
 * @param {object} pkg
 * @param {object} [account]
 * @returns {Array<{ name: string, ok: boolean, detail: string }>}
 */
export function checkPackage(pkg, account) {
  const limits = limitsFor(pkg?.platform)
  const title = String(pkg?.title ?? '').trim()
  const body = String(pkg?.body ?? '').trim()
  const checks = []

  checks.push({
    name: '标题不为空',
    ok: title.length > 0,
    detail: title.length > 0 ? '' : '标题还空着，平台不会收',
  })

  checks.push({
    name: `标题不超过 ${limits.title} 字`,
    ok: title.length <= limits.title,
    detail: title.length > limits.title ? `现在 ${title.length} 字，超了 ${title.length - limits.title} 字` : '',
  })

  checks.push({
    name: '正文不为空',
    ok: body.length > 0,
    detail: body.length > 0 ? '' : '正文还空着',
  })

  checks.push({
    name: `正文不超过 ${limits.body} 字`,
    ok: body.length <= limits.body,
    detail: body.length > limits.body ? `现在 ${body.length} 字，超了 ${body.length - limits.body} 字` : '',
  })

  // The sensitive-word gate is the one that matters most: an absolute or a
  // guarantee is what gets a post taken down, and it is exactly what this
  // product's own advice tends to produce.
  const hits = checkSensitive(`${title}\n${body}`)
  checks.push({
    name: '没有违规话术',
    ok: hits.length === 0,
    detail: hits.length === 0
      ? ''
      : `这几处得改：${hits.map((hit) => `「${hit.word}」`).join('')}`,
  })

  const redLines = (account?.redLines ?? []).map((line) => String(line).trim()).filter(Boolean)
  if (redLines.length > 0) {
    const text = `${title}\n${body}`.toLowerCase()
    // A red line is a promise in prose ("不写夸大承诺"), not a keyword, so this
    // check only reports the red lines that are quoted verbatim in the piece.
    // Guessing at paraphrases would flag innocent copy.
    const quoted = redLines.filter((line) => text.includes(line.toLowerCase()))
    checks.push({
      name: '没有踩自己的红线',
      ok: quoted.length === 0,
      detail: quoted.length === 0 ? '' : `正文里出现了红线原话：${quoted.map((line) => `「${line}」`).join('')}`,
    })
  }

  return checks
}

/**
 * The copy-out text: what a human pastes into the platform.
 *
 * Tags are appended the way each platform expects them, because the difference
 * between `#a #b` and a newline-separated list is the difference between a
 * working post and a broken one.
 *
 * @param {object} pkg
 * @returns {string}
 */
export function copyOutText(pkg) {
  const tags = (pkg?.tags ?? []).filter(Boolean)
  const tagLine = tags.length === 0
    ? ''
    : pkg.platform === '小红书' || pkg.platform === '抖音' || pkg.platform === '微博'
      ? tags.map((tag) => `#${tag}`).join(' ')
      : tags.map((tag) => `#${tag}`).join(' ')

  return [`${pkg?.title ?? ''}`, '', `${pkg?.body ?? ''}`, tagLine ? `\n${tagLine}` : '']
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}
