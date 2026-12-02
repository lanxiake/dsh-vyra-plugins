#!/usr/bin/env node
/**
 * Re-run the numbers behind docs/research/2026-12-01-workbench-suite-market-research.md.
 *
 * Three DeepSeek Harness plugin indexes are public format-1 JSON documents, so the
 * "how crowded is this space" questions can be answered with measurements instead of
 * impressions. This script fetches them, tolerates a source being unreachable, and
 * prints plain counts: plugin totals, category distribution, and how many entries
 * already use suite / pack / workbench vocabulary.
 *
 * It writes nothing and installs nothing. Network down? Every source reports its own
 * failure and the rest still prints.
 *
 * Usage:
 *   node scripts/market-research-probe.mjs            # all sources
 *   node scripts/market-research-probe.mjs --json     # machine-readable
 *
 * @module dsh-vyra-plugins/market-research-probe
 */

const SOURCES = [
  { id: 'dshopen', label: 'DSH Open Market', url: 'https://dshopen.org/index.json' },
  { id: 'dshmarket', label: 'dshmarket.com catalog', url: 'https://cdn.jsdelivr.net/npm/dsh-plugin-catalog/index.json' },
  {
    id: 'veyra',
    label: 'Veyra (this repository)',
    url: 'https://lanxiake.github.io/dsh-vyra-plugins/index-github.json',
  },
]

/** Words that already carry suite / pack / workbench meaning in a description. */
const VOCABULARY = ['套装', '整套', '整合包', '插件包', '工作台', '一键安装', 'recipe', 'bundle', 'pack', 'workbench']

const args = new Set(process.argv.slice(2))
const asJson = args.has('--json')

/** Read one index; a failure names itself rather than aborting the run. */
async function readSource(source) {
  try {
    const response = await fetch(source.url, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(90_000),
    })
    if (!response.ok) return { ...source, error: `HTTP ${response.status}` }
    const index = await response.json()
    const plugins = Array.isArray(index?.plugins) ? index.plugins : []
    if (plugins.length === 0) return { ...source, error: 'no plugin entries' }
    return { ...source, plugins, format: index?.format }
  } catch (error) {
    return { ...source, error: String(error?.message ?? error) }
  }
}

/** One row per description that mentions suite vocabulary; the closest competitors. */
function vocabularyHits(plugins) {
  const hits = []
  for (const plugin of plugins) {
    const text = JSON.stringify(plugin?.description ?? {})
    if (!VOCABULARY.some((word) => text.includes(word))) continue
    const zh = typeof plugin?.description?.zh === 'string' ? plugin.description.zh : ''
    hits.push({ name: String(plugin?.name ?? ''), zh: zh.slice(0, 160) })
  }
  return hits
}

/** Categories, most common first. */
function categories(plugins) {
  const counts = new Map()
  for (const plugin of plugins) {
    const category = plugin?.metadata?.category
    if (typeof category !== 'string' || category === '') continue
    counts.set(category, (counts.get(category) ?? 0) + 1)
  }
  return [...counts.entries()].sort((left, right) => right[1] - left[1])
}

const settled = await Promise.all(SOURCES.map(readSource))
const report = settled.map((source) => source.error === undefined
  ? {
    id: source.id,
    label: source.label,
    url: source.url,
    format: source.format,
    plugins: source.plugins.length,
    categories: Object.fromEntries(categories(source.plugins)),
    vocabulary: vocabularyHits(source.plugins),
  }
  : { id: source.id, label: source.label, url: source.url, error: source.error })

if (asJson) {
  console.log(JSON.stringify(report, null, 2))
} else {
  for (const row of report) {
    console.log(`\n== ${row.label} (${row.url})`)
    if (row.error !== undefined) {
      console.log(`   unreachable: ${row.error}`)
      continue
    }
    console.log(`   format ${String(row.format)} · ${row.plugins} plugins`)
    const top = Object.entries(row.categories).slice(0, 8)
    console.log(`   categories: ${top.map(([id, n]) => `${id} ${n}`).join(' · ')}`)
    console.log(`   entries already using suite/pack/workbench words: ${row.vocabulary.length}`)
    for (const hit of row.vocabulary.slice(0, 12)) console.log(`     - ${hit.name}: ${hit.zh}`)
    if (row.vocabulary.length > 12) console.log(`     … ${row.vocabulary.length - 12} more`)
  }
  const reachable = report.filter((row) => row.error === undefined)
  if (reachable.length > 0) {
    console.log(`\nTOTAL across ${reachable.length} reachable index(es): `
      + `${reachable.reduce((sum, row) => sum + row.plugins, 0)} plugins, `
      + `${reachable.reduce((sum, row) => sum + row.vocabulary.length, 0)} with suite vocabulary`)
  }
}

// A source being down is reported, not fatal: the point is the numbers that did arrive.
process.exitCode = report.some((row) => row.error === undefined) ? 0 : 1
