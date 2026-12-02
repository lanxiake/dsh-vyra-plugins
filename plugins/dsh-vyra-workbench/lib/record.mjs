/**
 * The record bundle: a tiny derived package per installed workbench, so the
 * host can see the workbench at all (spec §5.4).
 *
 * A workbench is a document, and the host knows nothing about documents. What
 * it does know is bundles: `ctx.pluginManager.listBundles()` lists them, and
 * `dsh.profile.bundles` names the ones that are enabled. So every user
 * workbench gets an empty bundle of its own —
 *
 * ```
 * packages/dsh-vyra-workbench-<id>-local/
 *   package.json      identity + members, no code
 *   cordis.patch.yml  `[]` — it inserts no row
 * ```
 *
 * — and three things follow: an Agent can discover the workbenches on this
 * machine with the tools it already has; the profile's enabled set *is* "which
 * workbench is active", with no second source of truth to drift; and
 * `listedByDefault: false` keeps the record out of the official plugin page.
 *
 * The record is **derived**: `workbenches/*.json` plus `state.json` can rebuild
 * every one of them, so a record that is missing or behind its workbench is a
 * reported problem with a one-call fix ({@link checkRecords},
 * {@link writeRecord}), never a reason to fail a request.
 *
 * Nothing here loads a module or calls the host. It writes two files and reads
 * them back; wiring it into the service is a later task's job.
 *
 * @module dsh-vyra-workbench/record
 */

import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { assertInside, packagesDir } from './paths.mjs'
import { isWorkbenchId, recordBundleName } from './schema.mjs'

/** The `version` a record package declares. Derived and private, so it starts at 1. */
const RECORD_VERSION = '1.0.0'

/** The patch a record package names: an empty array, so the bundle inserts no row. */
const EMPTY_PATCH = '[]\n'

/** The file the record's `dsh.bundle.patch` points at, relative to the package directory. */
const PATCH_FILE = 'cordis.patch.yml'

/** Which of the two files this module writes. */
const PACKAGE_FILE = 'package.json'

/** The bundle name an id generates, after proving the id cannot name a path (spec §9). */
function recordBundleOf(id) {
  if (!isWorkbenchId(id)) {
    throw new Error(`invalid workbench id ${JSON.stringify(id)}: must match ^[a-z0-9][a-z0-9-]{1,39}$`)
  }
  return recordBundleName(id)
}

/**
 * A localized text map reduced to a fresh plain object, so a caller's document
 * cannot alias what gets written and a non-object value cannot break the JSON.
 * @param value - `title` as the workbench carries it.
 * @returns the map, or `{}` when there is none.
 */
function readTitle(value) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {}
  return Object.fromEntries(Object.entries(value).filter(([, text]) => typeof text === 'string'))
}

/**
 * The member names a workbench lists, in order, without duplicates.
 *
 * Only names: a record says *which* plugins make up the workbench, never what
 * each one is configured to do — the configuration lives in the workbench
 * definition, and copying it here would create a second thing to keep in step.
 * @param members - `members[]` as the workbench carries it.
 * @returns the names.
 */
function readMemberNames(members) {
  if (!Array.isArray(members)) return []
  const names = members
    .map((member) => (typeof member === 'object' && member !== null ? member.name : undefined))
    .filter((name) => typeof name === 'string' && name !== '')
  return [...new Set(names)]
}

/**
 * The text a record's `description` says, preferring Chinese (the product's own
 * language) and falling back to the first language the workbench names.
 * @param title - the checked title map.
 * @param id - used when the workbench has no title at all.
 * @returns the display title.
 */
function displayTitle(title, id) {
  return title.zh ?? title.en ?? Object.values(title)[0] ?? id
}

/** Two string lists are the same when they hold the same names in the same order. */
function sameNames(left, right) {
  return Array.isArray(left) && left.length === right.length && left.every((name, index) => name === right[index])
}

/** A sorted, string-only copy of a list, or nothing when it is not one. */
function sortedNames(value) {
  if (!Array.isArray(value) || value.some((name) => typeof name !== 'string')) return undefined
  return [...value].sort()
}

/** Two sorted name lists cover the same members. */
function sameSet(left, right) {
  return left.length === right.length && left.every((name, index) => name === right[index])
}

/**
 * Whether a stored record still matches the workbench it was built from.
 *
 * Membership is compared as a set, so reordering `members` does not force a
 * rewrite; the title is compared per language, so one renamed language is a
 * change. The id and the schema tag cannot legitimately change under one
 * directory, so a mismatch there is a change too.
 * @param stored - the `dsh.workbench` block already on disk.
 * @param expected - the block this write would produce.
 * @returns true when nothing about the record would move.
 */
function matchesWorkbench(stored, expected) {
  if (typeof stored !== 'object' || stored === null) return false
  if (stored.schema !== expected.schema || stored.id !== expected.id) return false
  const storedMembers = sortedNames(stored.members)
  const expectedMembers = sortedNames(expected.members)
  if (storedMembers === undefined || expectedMembers === undefined) return false
  if (!sameSet(storedMembers, expectedMembers)) return false
  const storedTitle = stored.title
  if (typeof storedTitle !== 'object' || storedTitle === null || Array.isArray(storedTitle)) return false
  const expectedTitle = expected.title
  const storedLanguages = Object.keys(storedTitle)
  if (!sameSet([...storedLanguages].sort(), Object.keys(expectedTitle).sort())) return false
  return storedLanguages.every((language) => storedTitle[language] === expectedTitle[language])
}

/** Write `text` to `path` atomically: a sibling temp file, then a rename. */
function writeAtomic(path, text) {
  mkdirSync(dirname(path), { recursive: true })
  const temporary = `${path}.${process.pid}.tmp`
  try {
    writeFileSync(temporary, text, 'utf8')
    renameSync(temporary, path)
  } catch (error) {
    // A leftover temp file would be picked up by the next reader that globs the
    // directory, so a failed write removes its own before rethrowing.
    rmSync(temporary, { force: true })
    throw error
  }
}

/** Read and parse a JSON file, or `undefined` when it is absent. */
function readJson(path) {
  if (!existsSync(path)) return undefined
  return JSON.parse(readFileSync(path, 'utf8'))
}

/**
 * The directory of one workbench's record package.
 *
 * Absolute, because the host's `installBundle` resolves a relative path against
 * the caller's working directory (spec §5.4), and checked, because the id is the
 * only part of it a user supplies.
 * @param root - the storage root, usually `workbenchRoot()`.
 * @param id - the workbench id.
 * @returns `<root>/packages/dsh-vyra-workbench-<id>-local`.
 * @throws {Error} for an id that is not one, or a path that would leave the root.
 */
export function recordDir(root, id) {
  return assertInside(root, join(packagesDir(root), recordBundleOf(id)))
}

/**
 * Write the record package for one workbench.
 *
 * Idempotent: a directory whose `package.json` already carries the same
 * identity, title and member set is left untouched, so calling this on every
 * read costs nothing and does not churn `mtime`s a watcher may be following.
 * `updatedAt` is the workbench's own `updatedAt` when it has one — it describes
 * the workbench, not the moment of writing — so re-deriving an unchanged record
 * is byte-identical.
 *
 * @param root - the storage root, usually `workbenchRoot()`.
 * @param workbench - the workbench document (as `store.write` stored it).
 * @param options - `{ updatedAt }` overrides the stamp for a caller that knows better.
 * @returns `{ dir, created, changed }` — the absolute directory, whether it is
 * new, and whether either file was rewritten.
 * @throws {Error} for an id that is not one, or a path that would leave the root.
 */
export function writeRecord(root, workbench, options = {}) {
  const id = workbench?.id
  const dir = recordDir(root, id)
  const title = readTitle(workbench.title)
  const members = readMemberNames(workbench.members)
  const updatedAt = options.updatedAt ?? workbench.updatedAt ?? new Date().toISOString()

  const block = { schema: 'vyra.workbench/1', id, title, members, updatedAt }
  const { name, bundle, description } = recordPackageHeader(id, title)
  const created = !existsSync(dir)
  const packagePath = assertInside(root, join(dir, PACKAGE_FILE))
  const patchPath = assertInside(root, join(dir, PATCH_FILE))

  let stored
  try {
    stored = readJson(packagePath)
  } catch {
    // A truncated or hand-edited `package.json` is not something to repair word
    // by word: the whole package is derived, so it is written again below.
    stored = undefined
  }
  const patchMissing = !existsSync(patchPath)

  const unchanged = !created && patchMissing === false && stored !== undefined
    && matchesWorkbench(stored.dsh?.workbench, block)
    && stored.name === name
    && stored.description === description
    && stored.dsh?.bundle?.patch === `./${PATCH_FILE}`
    && stored.dsh?.bundle?.listedByDefault === false
  if (unchanged) return { dir, created: false, changed: false }

  writeAtomic(packagePath, `${JSON.stringify({ name, version: RECORD_VERSION, private: true, description, dsh: { bundle, workbench: block } }, null, 2)}\n`)
  if (created || patchMissing) writeAtomic(patchPath, EMPTY_PATCH)
  return { dir, created, changed: true }
}

/**
 * The three `package.json` fields that exist for the host rather than for the
 * workbench: the package name, the `dsh.bundle` block that makes the host list
 * it, and the human description.
 * @param id - a workbench id that already passed {@link isWorkbenchId}.
 * @param title - the checked title map.
 * @returns the fields, ready to spread into `package.json`.
 */
function recordPackageHeader(id, title) {
  return {
    name: recordBundleName(id),
    bundle: { patch: `./${PATCH_FILE}`, listedByDefault: false },
    description: `工作台「${displayTitle(title, id)}」（由插件市场生成，勿手改）`,
  }
}

/**
 * Compare the record packages on disk against the workbenches they should
 * describe (spec §9: 启动做一次一致性检查).
 *
 * A record is a derived file, so the answers a caller needs are the three ways
 * one can disagree with its workbench — and none of them is an exception, since
 * a request that merely lists workbenches must not fail because a directory was
 * deleted by hand.
 *
 * @param root - the storage root, usually `workbenchRoot()`.
 * @param workbenches - the workbench documents to check, in any order.
 * @returns `{ missing, stale, unreadable }` — ids whose record package is
 * absent, ids whose record no longer matches the workbench, and ids whose
 * package is there but cannot be read. Each list is sorted.
 */
export function checkRecords(root, workbenches) {
  const missing = []
  const stale = []
  const unreadable = []
  const seen = new Set()

  for (const workbench of Array.isArray(workbenches) ? workbenches : []) {
    const id = workbench?.id
    // A document with no valid id is the schema's problem, not the record's:
    // there is no directory it could name.
    if (!isWorkbenchId(id) || seen.has(id)) continue
    seen.add(id)

    const dir = recordDir(root, id)
    if (!existsSync(dir)) {
      missing.push(id)
      continue
    }
    let stored
    try {
      stored = readJson(assertInside(root, join(dir, PACKAGE_FILE)))
    } catch {
      unreadable.push(id)
      continue
    }
    if (stored === undefined) {
      // The directory exists but its `package.json` does not. That is not
      // "missing": the record was there and lost its identity file, which is
      // what a half-deleted package looks like — so it is reported as the
      // unreadable record it is, and rewriting it fixes it.
      unreadable.push(id)
      continue
    }
    const title = readTitle(workbench.title)
    const expected = { schema: 'vyra.workbench/1', id, title, members: readMemberNames(workbench.members) }
    if (!matchesWorkbench(stored.dsh?.workbench, expected)) stale.push(id)
  }

  return { missing: missing.sort(), stale: stale.sort(), unreadable: unreadable.sort() }
}
