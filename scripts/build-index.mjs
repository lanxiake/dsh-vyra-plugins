/**
 * Project the market manifest into `docs/index.json` and `docs/index-github.json`.
 *
 * The output is the format-1 document `dsh-plugin-market` fetches. Localization
 * maps collapse to a plain string when only English is present, matching the
 * `LocalizedText` union. Everything the output needs lives in the manifest, so
 * rebuilding produces a byte-identical file — a published version's timestamp
 * and commit cannot drift.
 *
 * Workbench templates ride along in a top-level `workbenches` member. Format-1
 * clients only read top-level keys they know, so the member is invisible to them,
 * and `verify:index` still validates the document as format 1.
 *
 * This module imports no TypeScript and no data: the manifest is loaded only
 * when the script is run (see `main`), so a plain `node` test can import
 * `buildIndexDocument` and hand it a manifest of its own.
 *
 * @module dsh-vyra-plugins/build-index
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { checkWorkbenches } from './workbench-schema.mjs'
import { readTemplates } from './workbench-build.mjs'
import { declarationsOf, deriveCapabilities, deriveEntries, writeServiceRules } from './workbench-generate.mjs'

const GITHUB_REMOTE = 'https://github.com/lanxiake/dsh-vyra-plugins.git'
const GITCODE_REMOTE = 'https://gitcode.com/qq_42997950111111111111111sfq/dsh-vyra-plugins.git'
const ATOM_GIT_REMOTE = 'https://atomgit.com/qq_42997950111111111111111sfq/dsh-vyra-plugins.git'
/** 同一批 commit 推到了三个远端，任何一个都能按 SHA 安装。 */
const OUR_REMOTES = [GITHUB_REMOTE, GITCODE_REMOTE, ATOM_GIT_REMOTE]

/**
 * Star/download numbers from `docs/stats.json`, if it has been generated.
 *
 * Format 1 has no stars/downloads members, but it does have market-defined
 * numeric sort keys, and the Host carries them through to the client. Writing
 * the same numbers there gives our own index native popularity sorting without
 * inventing a field the format rejects.
 */
function loadStats() {
  const file = resolve(import.meta.dirname, '..', 'docs', 'stats.json')
  const empty = { byNpm: new Map(), byRepo: new Map(), byName: new Map() }
  if (!existsSync(file)) return empty
  const document = JSON.parse(readFileSync(file, 'utf8'))
  const byNpm = new Map()
  const byRepo = new Map()
  const byName = new Map()
  for (const row of document.plugins ?? []) {
    if (typeof row.npm === 'string' && row.npm !== '') byNpm.set(row.npm.toLowerCase(), row)
    if (typeof row.repo === 'string' && row.repo !== '') byRepo.set(row.repo.toLowerCase(), row)
    if (typeof row.name === 'string' && row.name !== '') byName.set(row.name.toLowerCase(), row)
  }
  return { byNpm, byRepo, byName }
}

/** The repository `owner/name` in an index entry, lowercased. */
function repoOf(entry) {
  const url = entry.repository?.url ?? ''
  const match = /github\.com\/([^/]+)\/([^/?#]+)/i.exec(url)
  return match === null ? '' : `${match[1]}/${match[2].replace(/\.git$/i, '')}`.toLowerCase()
}

/** The two numeric sort keys an entry can carry. */
function popularity(entry, stats) {
  const repo = repoOf(entry)
  const row = stats.byNpm.get(entry.name.toLowerCase())
    ?? (repo === '' ? undefined : stats.byRepo.get(repo))
    ?? stats.byName.get(entry.name.toLowerCase())
  if (row === undefined) return undefined
  const values = {}
  if (typeof row.stars === 'number' && row.stars > 0) values.stars = row.stars
  if (typeof row.downloads === 'number' && row.downloads > 0) values.downloads = row.downloads
  return Object.keys(values).length === 0 ? undefined : values
}

/** Collapse a locale map to the `LocalizedText` union. */
function localized(text) {
  return text.zh === undefined ? text.en : { en: text.en, zh: text.zh }
}

/**
 * Order two versions newest first, for the `versions` array.
 *
 * `String.prototype.localeCompare` cannot do this: its `numeric` option only
 * compares two numeric *strings* digit by digit, so `'0.11.9'.localeCompare(
 * '0.11.10', undefined, { numeric: true })` answers `1` — the published list
 * showed `0.11.1` above `0.11.10`. Each dot/hyphen segment is compared on its
 * own instead, numerically when both sides are digits and lexically (so a
 * pre-release sorts below its release) when they are not.
 *
 * @param left - one SemVer string
 * @param right - the other
 * @returns negative when `left` is newer, so a plain `.sort()` puts newest first
 */
export function compareVersions(left, right) {
  const a = String(left).split(/[.+-]/u)
  const b = String(right).split(/[.+-]/u)
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    const x = a[i] ?? '0'
    const y = b[i] ?? '0'
    if (x === y) continue
    const nx = /^\d+$/u.test(x) ? Number(x) : null
    const ny = /^\d+$/u.test(y) ? Number(y) : null
    if (nx !== null && ny !== null) return ny - nx
    // A numeric segment is a release; a labelled one is a pre-release of it.
    if (nx !== null) return -1
    if (ny !== null) return 1
    return y.localeCompare(x)
  }
  return 0
}

/** Project one version's install source. */
function source(install) {
  return install.type === 'npm'
    ? { type: 'npm', ...(install.registry === undefined ? {} : { registry: install.registry }) }
    : {
      type: 'git',
      url: install.url,
      commit: install.commit,
      ...(install.path === undefined ? {} : { path: install.path }),
    }
}

/**
 * 选出这一版要写进索引的 DSH 范围。
 * 版本自己声明了范围就用它，否则沿用插件级范围，这样旧 pin 不会被新版本的范围盖掉。
 * @param {object} entry 清单里的插件
 * @param {object} published 清单里的一个版本
 * @returns {string | undefined} 要写入索引的 engines.dsh；两边都没有则返回 undefined
 */
function versionEngineRange(entry, published) {
  return published.engines?.dsh ?? entry.engines?.dsh
}

/** Project one plugin. */
function plugin(entry, stats) {
  // `metadata` is omitted entirely when it carries nothing, matching how
  // published indexes write it: an empty object or empty arrays would be
  // noise the Discover filters then have to ignore.
  const sortKeys = popularity(entry, stats)
  const hasMetadata = (entry.metadata !== undefined && (
    entry.metadata.category !== undefined
    || (entry.metadata.keywords?.length ?? 0) > 0
    || (entry.metadata.labels?.length ?? 0) > 0
    || (entry.metadata.aliases?.length ?? 0) > 0
  )) || sortKeys !== undefined

  return {
    name: entry.name,
    title: localized(entry.title),
    description: localized(entry.description),
    ...(entry.icon === undefined ? {} : { icon: entry.icon }),
    ...(entry.author === undefined ? {} : { author: entry.author }),
    ...(entry.homepage === undefined ? {} : { homepage: entry.homepage }),
    ...(entry.repository === undefined ? {} : { repository: entry.repository }),
    versions: Object.entries(entry.versions)
      .map(([version, published]) => {
        const range = versionEngineRange(entry, published)
        return {
          version,
          publishTimestamp: published.publishTimestamp,
          source: source(published.source),
          // An empty object here means "any DSH", which is the same as omitting
          // the field, so it is omitted rather than written empty.
          ...(range === undefined ? {} : { engines: { dsh: range } }),
        }
      })
      .sort((left, right) => compareVersions(left.version, right.version)),
    ...(hasMetadata
      ? {
        metadata: {
          ...(entry.metadata?.category === undefined ? {} : { category: entry.metadata.category }),
          ...((entry.metadata?.keywords?.length ?? 0) > 0 ? { keywords: entry.metadata?.keywords } : {}),
          ...((entry.metadata?.labels?.length ?? 0) > 0 ? { labels: entry.metadata?.labels } : {}),
          ...((entry.metadata?.aliases?.length ?? 0) > 0 ? { aliases: entry.metadata?.aliases } : {}),
          ...(sortKeys === undefined ? {} : { sortKeys }),
        },
      }
      : {}),
  }
}

/**
 * Rewrite every git install source to one remote.
 *
 * The same commits are pushed to GitHub and GitCode, so a commit SHA installs
 * from either. Domestic users read `docs/index.json` (GitCode, fast inside
 * China); users outside China read `docs/index-github.json` (GitHub).
 */
function retarget(input, to) {
  const copy = structuredClone(input)
  for (const entry of copy.plugins) {
    for (const version of entry.versions) {
      if (version.source?.type === 'git' && OUR_REMOTES.includes(version.source.url ?? '')) {
        version.source.url = to
      }
    }
  }
  return copy
}

/**
 * Build both regional index documents.
 * @param source - the market manifest (plugins, title, declarations). Required:
 * the real manifest is TypeScript data that only `main()` loads, so the
 * projection stays importable by a bare `node` test with a manifest of its own.
 * @param templates - the workbench templates to publish.
 * @param options - `stats` overrides the `docs/stats.json` read, for tests.
 * @returns the domestic (GitCode) and overseas (GitHub) documents.
 * @throws when a template is invalid or names a package the index does not carry.
 */
export function buildIndexDocument(source, templates = [], options = {}) {
  const stats = options.stats ?? loadStats()
  // The same rule `verify:index` applies to the published document runs here
  // first, so a bad template never reaches a file: it fails the build with the
  // identical wording, prefixed by the template id.
  const [problem] = checkWorkbenches({ workbenches: templates }, new Set(source.plugins.map((entry) => entry.name)))
  if (problem !== undefined) throw new Error(problem)

  const document = {
    format: 1,
    title: localized(source.title),
    ...(source.description === undefined ? {} : { description: localized(source.description) }),
    metadata: {
      categories: source.declarations?.categories ?? {},
      labels: source.declarations?.labels ?? {},
      // Market-defined numeric keys survive format-1 validation, unlike any
      // top-level `stars` member. Values are written per plugin by `popularity`.
      sortKeys: {
        stars: { title: { en: 'Stars', zh: '星标' }, order: 'desc' },
        downloads: { title: { en: 'Downloads', zh: '下载量' }, order: 'desc' },
      },
    },
    plugins: source.plugins.map((entry) => plugin(entry, stats)),
    ...(templates.length === 0 ? {} : { workbenches: structuredClone(templates) }),
  }

  return {
    domestic: retarget(document, GITCODE_REMOTE),
    overseas: retarget(document, GITHUB_REMOTE),
  }
}

/**
 * Build and write all three documents: the two index files and the service's
 * own copy of the templates.
 *
 * The service copy (`plugins/dsh-vyra-workbench/lib/templates.data.json`) is
 * written from the same array the index publishes, in one run, so the two cannot
 * be refreshed separately and drift — which is what the review found. It is
 * written here rather than hand-maintained on purpose: the service must answer
 * `GET /templates` without touching the network (spec §11.1) and without
 * importing the market, so it carries a copy, and this is the only writer of it.
 */
export async function main(root = resolve(import.meta.dirname, '..')) {
  const { manifest } = await import('./market-manifest.ts')
  const { templates, problems } = readTemplates(root)
  if (problems.length > 0) {
    for (const problem of problems) console.error(`build-index: ${problem}`)
    throw new Error(`build-index: ${problems.length} problem(s) in the workbench templates`)
  }
  const { domestic, overseas } = buildIndexDocument(manifest, templates)
  writeFileSync(resolve(root, 'docs/index.json'), `${JSON.stringify(domestic, undefined, 2)}\n`)
  writeFileSync(resolve(root, 'docs/index-github.json'), `${JSON.stringify(overseas, undefined, 2)}\n`)
  writeFileSync(resolve(root, 'plugins/dsh-vyra-workbench/lib/templates.data.json'), `${JSON.stringify(templates, undefined, 2)}\n`)
  // The rule reaches the service the same way: a published package cannot carry
  // a file from above its own directory, so the one implementation is rendered
  // into the package at build time and compared with it by two suites.
  const rulesWritten = writeServiceRules(root)
  // The market's bundle cannot import `workbench/*.mjs` (the Host evaluates it as
  // a string), so those modules are rendered into `client.js` between two
  // markers. Regenerating it here is what makes the stale-block message on a
  // failed `pnpm run test:market` true: before this line existed, nothing in the
  // build path wrote that block and the renderer's own writer was unreachable.
  const inline = await import('../plugins/vyra-plugin-market/workbench/client-inline.mjs')
  const inlineResult = inline.writeClientInline(root)
  console.log(`build-index: wrote ${domestic.plugins.length} plugin(s) and ${templates.length} workbench template(s) `
    + 'to docs/index.json (gitcode) and docs/index-github.json (github)')
  console.log('build-index: refreshed plugins/dsh-vyra-workbench/lib/templates.data.json from the same templates')
  console.log(`build-index: refreshed ${rulesWritten.join(', ')} from scripts/workbench-schema.mjs`)
  console.log(`build-index: ${inlineResult.written ? 'regenerated' : 'left unchanged'} plugins/vyra-plugin-market/client.js inline block`)
}

// `node scripts/build-index.mjs` and `pnpm run build:index` both land here; an
// import of this module (a test, `node -e`) must not write files, hence the
// guard. `process.argv[1]` is absent when Node was given no script at all.
if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main()
}
