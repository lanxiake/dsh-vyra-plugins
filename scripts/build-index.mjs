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
import { validateWorkbench } from './workbench-schema.mjs'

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
      .map(([version, published]) => ({
        version,
        publishTimestamp: published.publishTimestamp,
        source: source(published.source),
        // An empty object here means "any DSH", which is the same as omitting
        // the field, so it is omitted rather than written empty.
        ...(entry.engines?.dsh === undefined ? {} : { engines: { dsh: entry.engines.dsh } }),
      }))
      .sort((left, right) => right.version.localeCompare(left.version, undefined, { numeric: true })),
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
 * Validate one template against the index it is about to be published into.
 *
 * A template is a promise to the user — "install this and you get these
 * plugins". Naming a package the index does not carry would publish that
 * promise broken, so it fails the build instead.
 * @param template - one `vyra.workbench/1` object.
 * @param packages - the set of package names the index lists.
 * @returns the first problem, or undefined when the template is publishable.
 */
function templateProblem(template, packages) {
  const validated = validateWorkbench(template)
  if (!validated.ok) return validated.errors[0]
  const missing = validated.value.members
    .filter((member) => !packages.has(member.name))
    .map((member) => member.name)
  if (missing.length > 0) {
    const at = validated.value.members.findIndex((member) => member.name === missing[0])
    return `members[${at}].name "${missing[0]}" is not in this index`
  }
  return undefined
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
  const packages = new Set(source.plugins.map((entry) => entry.name))
  const ids = new Set()
  const workbenches = []
  for (const template of templates) {
    const problem = templateProblem(template, packages)
    if (problem !== undefined) throw new Error(`workbench ${template?.id ?? '(no id)'}: ${problem}`)
    if (ids.has(template.id)) throw new Error(`workbench ${template.id}: duplicate template id`)
    ids.add(template.id)
    workbenches.push(structuredClone(template))
  }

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
    ...(workbenches.length === 0 ? {} : { workbenches }),
  }

  return {
    domestic: retarget(document, GITCODE_REMOTE),
    overseas: retarget(document, GITHUB_REMOTE),
  }
}

/** Build and write both files; the entry point `pnpm run build:index` runs. */
export async function main(templates) {
  const { manifest } = await import('./market-manifest.ts')
  const { domestic, overseas } = buildIndexDocument(manifest, templates)
  const root = resolve(import.meta.dirname, '..')
  writeFileSync(resolve(root, 'docs/index.json'), `${JSON.stringify(domestic, undefined, 2)}\n`)
  writeFileSync(resolve(root, 'docs/index-github.json'), `${JSON.stringify(overseas, undefined, 2)}\n`)
  const count = (document) => document.workbenches?.length ?? 0
  console.log(`build-index: wrote ${domestic.plugins.length} plugin(s) and ${count(domestic)} workbench template(s) `
    + 'to docs/index.json (gitcode) and docs/index-github.json (github)')
}

// `node scripts/build-index.mjs` and `pnpm run build:index` both land here; an
// import of this module (a test, `node -e`) must not write files, hence the
// guard. `process.argv[1]` is absent when Node was given no script at all.
if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { WORKBENCH_TEMPLATES } = await import('./workbench-manifest.mjs')
  await main(WORKBENCH_TEMPLATES)
}
