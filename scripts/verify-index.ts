/**
 * Validate the generated index with the same parser a DSH client uses.
 *
 * `parseMarketIndex` is loaded from the sibling `dsh-Veyra` checkout's built
 * `plugin-market-index` output rather than from npm, so this repository stays
 * dependency-free and validation always matches the fork's current source.
 * Override the location with `DSH_SOURCE` when the checkout lives elsewhere.
 *
 * The index may also carry a top-level `workbenches[]` (this repository's own
 * extension). Format-1 parsing accepts that document but drops the member, so it
 * is read back from the raw file and checked here against `workbench-schema.mjs`.
 *
 * @module vyra-plugins/verify-index
 */

import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { manifest } from './market-manifest.ts'
import { checkWorkbenches as checkTemplates } from './workbench-schema.mjs'

interface MarketIndexError extends Error {
  readonly path?: string
  readonly reason?: string
}

interface ValidatedIndex {
  readonly plugins: readonly {
    readonly name: string
    readonly versions: readonly {
      readonly version: string
      readonly engines?: { readonly dsh?: string }
      readonly source?: { readonly commit?: string }
    }[]
    readonly metadata: { readonly category?: string }
  }[]
  readonly metadata: { readonly categories: Readonly<Record<string, unknown>> }
}

/**
 * Check the index's top-level `workbenches[]`.
 *
 * Two rules, both about the document the client will actually fetch: every
 * template must pass `validateWorkbench`, and every member must be a package
 * this index carries (a template is a promise to install those plugins, so a
 * dangling name would publish that promise broken). Ids must be unique because
 * the shelf and the workbench storage both key on them.
 *
 * The rule itself lives in `workbench-schema.mjs` so the tests, which run under
 * a bare `node`, can exercise the very same code this script runs.
 * @param document - the parsed `docs/index.json`, before format-1 validation
 * drops the member.
 * @param packages - every plugin name the index lists.
 * @returns one `workbench <id>: <problem>` string per problem; empty when fine.
 */
export function checkWorkbenches(document: unknown, packages: ReadonlySet<string>): string[] {
  return checkTemplates(document, packages)
}

const root = resolve(import.meta.dirname, '..')
const sourceRoot = process.env.DSH_SOURCE ?? resolve(root, '..', 'dsh-Veyra')
const validatorEntry = resolve(sourceRoot, 'packages/util/plugin-market-index/lib/index.js')

const require = createRequire(import.meta.url)
const { parseMarketIndex } = require(validatorEntry) as {
  parseMarketIndex: (value: unknown, indexUrl: string) => ValidatedIndex
}

const value: unknown = JSON.parse(readFileSync(resolve(root, 'docs/index.json'), 'utf8'))

let index: ValidatedIndex
try {
  index = parseMarketIndex(value, 'https://example.invalid/index.json')
} catch (error) {
  const failure = error as MarketIndexError
  console.error(`verify-index failed at ${failure.path ?? '(root)'}: ${failure.reason ?? failure.message}`)
  process.exit(1)
}

const failures: string[] = []
const declaredCategories = new Set(Object.keys(index.metadata.categories))

for (const plugin of index.plugins) {
  if (plugin.versions.length === 0) failures.push(`${plugin.name}: no versions`)
  const category = plugin.metadata.category
  if (category !== undefined && !declaredCategories.has(category)) {
    failures.push(`${plugin.name}: undeclared category ${JSON.stringify(category)}`)
  }
}

// Read back from the raw document, not from `index`: format-1 parsing keeps
// unknown top-level members out of its result. The package set comes from the
// document's own `plugins[]`, which the format-1 check above has already
// validated; it names packages exactly as the templates do.
const listedNames = (value as { plugins: readonly { name: string }[] }).plugins.map((entry) => entry.name)
failures.push(...checkWorkbenches(value, new Set(listedNames)))

// The published templates and the service's own copy must both be what the
// build would derive today. Before this check the two had drifted in exactly the
// way nobody noticed: `docs/index.json` had `nav` entries for every template and
// the service's copy had them for two, so a workbench installed through the
// service lost its seat and one installed through the market kept it. Comparing
// both copies with the *derived* result, rather than with each other, also
// catches a hand edit to the package declarations the templates are built from.
{
  const { readTemplates, templateDrift } = await import('./workbench-build.mjs')
  const derived = readTemplates(root)
  for (const problem of derived.problems) failures.push(`templates: ${problem}`)
  if (derived.problems.length === 0) {
    failures.push(...templateDrift((value as { workbenches?: unknown }).workbenches, derived.templates)
      .map((line) => `docs/index.json ${line}`))
    const serviceCopyPath = resolve(root, 'plugins/dsh-vyra-workbench/lib/templates.data.json')
    let serviceCopy: unknown
    try {
      serviceCopy = JSON.parse(readFileSync(serviceCopyPath, 'utf8'))
    } catch (error) {
      failures.push(`plugins/dsh-vyra-workbench/lib/templates.data.json: ${
        error instanceof Error ? error.message : String(error)} — rebuild with node scripts/build-index.mjs`)
    }
    if (serviceCopy !== undefined) {
      failures.push(...templateDrift(serviceCopy, derived.templates)
        .map((line) => `lib/templates.data.json ${line}`))
    }
  }
}

// The installer gates on the `engines.dsh` inside the *pinned commit's*
// package.json, so an index entry claiming a range the package does not carry
// (or vice versa) makes the client show one compatibility and install another.
// Read the range out of the pinned blob and require the two to agree.
//
// Also: the pinned commit must be **reachable from a remote branch**. `git show`
// succeeds for any object still in the local store, including commits orphaned
// by a rebase — such a pin looks fine here but nobody can clone it. That is
// exactly what happened when a rebase rewrote the release commit after the index
// had been written against the old SHA.
const reachable = (sha: string): boolean => {
  const r = spawnSync('git', ['branch', '-r', '--contains', sha], { cwd: root, encoding: 'utf8' })
  return r.status === 0 && r.stdout.trim().length > 0
}

for (const [position, entry] of manifest.plugins.entries()) {
  const listed = index.plugins[position]
  for (const [version, declared] of Object.entries(entry.versions)) {
    if (declared.source.type !== 'git' || declared.source.path === undefined) continue
    const blobPath = `${declared.source.commit}:${declared.source.path}/package.json`
    const shown = spawnSync('git', ['show', blobPath], { cwd: root, encoding: 'utf8' })
    if (shown.status !== 0) {
      failures.push(`${entry.name}: cannot read ${blobPath} — is the pinned commit pushed?`)
      continue
    }
    if (!reachable(declared.source.commit)) {
      failures.push(
        `${entry.name}: pinned commit ${declared.source.commit.slice(0, 7)} is not on any remote branch `
        + '— it may be orphaned by a rebase, so nobody can install it. Repin to the commit that is actually pushed.',
      )
    }
    let pinned: { engines?: { dsh?: string } }
    try {
      pinned = JSON.parse(shown.stdout) as typeof pinned
    } catch (error) {
      failures.push(`${entry.name}: ${blobPath} is not valid JSON (${String(error)})`)
      continue
    }
    // Compare this version's own index range with the package that version
    // installs. A later release may widen engines.dsh; older pins keep theirs.
    const listedVersion = listed?.versions.find((item) => item.version === version)
    const indexRange = listedVersion?.engines?.dsh
    const pinnedRange = pinned.engines?.dsh
    if (indexRange !== pinnedRange) {
      failures.push(
        `${entry.name}@${version}: the index declares engines.dsh ${JSON.stringify(indexRange)} `
        + `but the pinned commit declares ${JSON.stringify(pinnedRange)} — repin the version `
        + 'to a commit whose package matches, or update the index range',
      )
    }
  }
}

if (failures.length > 0) {
  console.error('verify-index failed:')
  for (const failure of failures) console.error(`  ${failure}`)
  process.exit(1)
}

const workbenches = (value as { workbenches?: readonly unknown[] }).workbenches
console.log(`verify-index: ${index.plugins.length} plugin(s), ${workbenches?.length ?? 0} workbench template(s), `
  + `${declaredCategories.size} categor${declaredCategories.size === 1 ? 'y' : 'ies'} valid.`)
