/**
 * Research: turning many finished pieces into statements you can act on.
 *
 * The teardown page answers "how is this one built". This module answers the
 * question one level up: **of everything I have torn down and published, what
 * actually correlates with a better number.** That is what makes the loop
 * close — a pattern mined here becomes a topic priority, and a topic's result
 * becomes the next pattern.
 *
 * Every function here is deterministic. Nothing calls a model: a pattern is a
 * count, a mean and a sample size, so the same data always yields the same
 * finding and a user can check the arithmetic. A model is welcome to *phrase*
 * a finding afterwards; it must not be the thing that decides it.
 *
 * Two guards keep the output honest:
 *
 * - **A minimum sample size.** Two posts agreeing is not a pattern, and a
 *   confidently worded claim from two posts is worse than no claim. Below the
 *   floor the observation is still returned, marked `weak`, so the user sees
 *   why it is being ignored rather than wondering where it went.
 * - **A stated sample.** Every observation carries `n`, the number of records
 *   behind it, so "clickable hooks" can never be read as a law when it rests on
 *   three videos.
 *
 * @module dsh-vyra-media-studio/lib/research
 */

/** Below this many published pieces, a cross-tab is reported as weak. */
export const MIN_SAMPLE = 3

/**
 * The words a finding speaks.
 *
 * The stored value is an enum (`gap`, `situation`) because that is what the
 * rest of the code switches on. A research finding is read by a person
 * however, and `gap` is not a word anyone says out loud, so every row carries
 * both: `key` for code, `label` for the sentence.
 */
const LABELS = {
  // hook attention
  situation: '处境认领',
  gap: '缺口牵引',
  verdict: '判断待验',
  // gap size
  small: '小缺口',
  right: '刚好',
  wide: '大缺口',
  // credibility
  reciprocity: '互惠',
  authority: '权威',
  social: '社会认同',
  other: '其他',
  // distribution signal
  click: '点击',
  completion: '完读',
  engagement: '互动',
}

/** The spoken label for an enum value, or the value itself when unmapped. */
export function labelOf(key) {
  return LABELS[key] ?? String(key ?? '')
}

/** The ratio a publish actually has, or null when a denominator is zero. */
export function ratiosOf(publish) {
  const first = publish?.firstHour
  const day = publish?.day24
  const box = day ?? first
  if (!box) return null
  const exposure = Number(box.exposure ?? 0)
  const clicks = Number(box.clicks ?? 0)
  const completions = Number(box.completions ?? 0)
  const interactions = Number(box.interactions ?? 0)
  if (exposure <= 0) return null
  return {
    ctr: clicks / exposure,
    completion: clicks > 0 ? completions / clicks : 0,
    engagement: clicks > 0 ? interactions / clicks : 0,
  }
}

/** Mean of the numbers, or null for an empty list. */
export function mean(values) {
  const clean = values.filter((value) => Number.isFinite(value))
  if (clean.length === 0) return null
  return clean.reduce((sum, value) => sum + value, 0) / clean.length
}

/** A ratio as a percentage string with one decimal. */
export function percent(value) {
  if (!Number.isFinite(value)) return '—'
  return `${(value * 100).toFixed(1)}%`
}

/**
 * Group records by one key and average one ratio inside each group.
 *
 * Returns one row per group, sorted by mean descending, with the group's size
 * attached. Groups below {@link MIN_SAMPLE} are marked weak but kept.
 *
 * @param {Array<{ key: string, ratio: number }>} samples
 * @returns {Array<{ key: string, value: number, n: number, weak: boolean }>}
 */
export function groupMean(samples) {
  /** @type {Map<string, number[]>} */
  const buckets = new Map()
  for (const sample of samples) {
    if (!sample || !Number.isFinite(sample.ratio)) continue
    const key = String(sample.key ?? '').trim()
    if (!key) continue
    const list = buckets.get(key) ?? []
    list.push(sample.ratio)
    buckets.set(key, list)
  }

  const rows = []
  for (const [key, values] of buckets) {
    rows.push({ key, label: labelOf(key), value: mean(values) ?? 0, n: values.length, weak: values.length < MIN_SAMPLE })
  }
  rows.sort((a, b) => b.value - a.value || b.n - a.n)
  return rows
}

/**
 * The hook's attention type, looked up from a publish through its draft.
 *
 * A publish does not carry the hook itself; it reaches one through
 * `draft.hookIds`. This walks that path once so the callers below can stay
 * short. When a draft wore several hooks the first is used — taking all of them
 * would count one publish several times and inflate every sample.
 */
function attentionOf(publish, draftsById, hooksById) {
  const draft = draftsById.get(publish?.draftId)
  const hookId = draft?.hookIds?.[0]
  const hook = hookId ? hooksById.get(hookId) : null
  return hook?.attention ?? null
}

/** The teardown that produced a draft's structure, if any. */
function structureOf(publish, draftsById, ideasById, teardownsById) {
  const draft = draftsById.get(publish?.draftId)
  const idea = draft ? ideasById.get(draft.ideaId) : null
  return idea?.structureRef ? teardownsById.get(idea.structureRef) ?? null : null
}

/**
 * Mine every pattern this dataset supports.
 *
 * Returns findings in a fixed shape so the UI can render them without knowing
 * which analysis produced them:
 *
 * ```
 * { id, dimension, title, statement, rows, n, weak, confident }
 * ```
 *
 * The set is deliberately small. Each entry below is a question the user
 * actually asks ("which hook works", "how long should the opening be"), and a
 * new dimension should only be added when it is one too.
 *
 * @param {{ teardowns?: object[], publishes?: object[], drafts?: object[], ideas?: object[], hooks?: object[] }} data
 * @returns {Array<object>}
 */
export function minePatterns(data = {}) {
  const teardowns = data.teardowns ?? []
  const publishes = data.publishes ?? []
  const drafts = data.drafts ?? []
  const ideas = data.ideas ?? []
  const hooks = data.hooks ?? []

  const draftsById = new Map(drafts.map((row) => [row.id, row]))
  const ideasById = new Map(ideas.map((row) => [row.id, row]))
  const hooksById = new Map(hooks.map((row) => [row.id, row]))
  const teardownsById = new Map(teardowns.map((row) => [row.id, row]))

  const measured = publishes
    .map((publish) => ({ publish, ratios: ratiosOf(publish) }))
    .filter((entry) => entry.ratios !== null)

  const findings = []

  // ---- which hook type earns the click ---------------------------------
  const hookSamples = measured
    .map(({ publish, ratios }) => ({ key: attentionOf(publish, draftsById, hooksById), ratio: ratios.ctr }))
    .filter((sample) => sample.key)
  if (hookSamples.length > 0) {
    findings.push(buildFinding({
      id: 'hook-attention',
      dimension: 'hook',
      title: '哪种钩子更点得动',
      ratioName: '点击率',
      rows: groupMean(hookSamples),
    }))
  }

  // ---- how big a gap the opening should open ---------------------------
  const gapSamples = measured
    .map(({ publish, ratios }) => {
      const teardown = structureOf(publish, draftsById, ideasById, teardownsById)
      return { key: teardown?.layers?.hook?.gapSize, ratio: ratios.ctr }
    })
    .filter((sample) => sample.key)
  if (gapSamples.length > 0) {
    findings.push(buildFinding({
      id: 'opening-gap',
      dimension: 'structure',
      title: '开头留多大的缺口最合适',
      ratioName: '点击率',
      rows: groupMean(gapSamples),
    }))
  }

  // ---- does the credited source change engagement ---------------------
  const credibilitySamples = measured
    .map(({ publish, ratios }) => {
      const teardown = structureOf(publish, draftsById, ideasById, teardownsById)
      return { key: teardown?.layers?.action?.credibility, ratio: ratios.engagement }
    })
    .filter((sample) => sample.key)
  if (credibilitySamples.length > 0) {
    findings.push(buildFinding({
      id: 'credibility-source',
      dimension: 'action',
      title: '哪种可信度来源更留得住人',
      ratioName: '互动率',
      rows: groupMean(credibilitySamples),
    }))
  }

  // ---- skeleton length against completion -----------------------------
  // Bucketed rather than raw: a skeleton of 4 beats and one of 5 are the same
  // decision in practice, and raw counts would spread the sample too thin.
  const lengthSamples = measured
    .map(({ publish, ratios }) => {
      const teardown = structureOf(publish, draftsById, ideasById, teardownsById)
      const beats = teardown?.structureModel?.skeleton?.length
      if (!Number.isFinite(beats) || beats <= 0) return null
      const bucket = beats <= 3 ? '3 段以内' : beats <= 5 ? '4 到 5 段' : '6 段以上'
      return { key: bucket, ratio: ratios.completion }
    })
    .filter(Boolean)
  if (lengthSamples.length > 0) {
    findings.push(buildFinding({
      id: 'skeleton-length',
      dimension: 'structure',
      title: '结构写多长，人还能读完',
      ratioName: '完读率',
      rows: groupMean(lengthSamples),
    }))
  }

  // ---- which distribution signal actually moved -----------------------
  const signalSamples = measured
    .map(({ publish, ratios }) => {
      const teardown = structureOf(publish, draftsById, ideasById, teardownsById)
      const signal = teardown?.layers?.distribution?.signal
      if (!signal) return null
      const ratio = signal === 'click' ? ratios.ctr : signal === 'completion' ? ratios.completion : ratios.engagement
      return { key: signal, ratio }
    })
    .filter(Boolean)
  if (signalSamples.length > 0) {
    findings.push(buildFinding({
      id: 'distribution-signal',
      dimension: 'distribution',
      title: '押在不同入口上，回去看哪个数',
      ratioName: '对应指标',
      rows: groupMean(signalSamples),
    }))
  }

  return findings
}

/**
 * Turn grouped samples into one finding.
 *
 * `statement` is generated rather than written by hand so the number in the
 * sentence can never drift from the number in the table.
 */
export function buildFinding({ id, dimension, title, ratioName, rows }) {
  const n = rows.reduce((sum, row) => sum + row.n, 0)
  const strong = rows.filter((row) => !row.weak)
  const best = strong[0] ?? rows[0]
  const worst = rows[rows.length - 1]

  let statement
  if (n < MIN_SAMPLE) {
    statement = `样本只有 ${n} 条，还看不出结论。至少要有 ${MIN_SAMPLE} 条才敢下判断。`
  } else if (strong.length < 2) {
    statement = `「${best.label}」有 ${best.n} 条，其余分组样本太少，还比不出高下。`
  } else {
    statement = `「${best.label}」的${ratioName} ${percent(best.value)}，比「${worst.label}」的 ${percent(worst.value)} 高 ${((best.value - worst.value) * 100).toFixed(1)} 个百分点。`
  }

  return {
    id,
    dimension,
    title,
    ratioName,
    rows: rows.map((row) => ({ ...row })),
    n,
    weak: n < MIN_SAMPLE,
    confident: strong.length >= 2,
    statement,
  }
}

/**
 * The one finding worth acting on now.
 *
 * Deliberately picks by sample size first and lift second: a huge lift from
 * three posts is a coincidence, and promoting it is exactly how a "data-driven"
 * system teaches the wrong lesson.
 *
 * @param {Array<object>} findings
 * @returns {object | null}
 */
export function topFinding(findings) {
  const usable = findings.filter((finding) => finding.confident && !finding.weak)
  if (usable.length === 0) return null
  const lift = (finding) => {
    const first = finding.rows[0]
    const last = finding.rows[finding.rows.length - 1]
    return first && last ? first.value - last.value : 0
  }
  return [...usable].sort((a, b) => (b.n - a.n) || (lift(b) - lift(a)))[0]
}
