/**
 * The workbench store: the only code that touches `~/.dsh/workbench-suites/`.
 *
 * Four kinds of file live under the root (spec §5.2–§5.4):
 *
 * - `workbenches/<id>.json` — one user workbench per file, written through
 *   {@link validateUserWorkbench} so nothing but a well-formed document lands on
 *   disk and no credential ever does;
 * - `state.json` — the active workbench and the action history;
 * - `history/<id>/<timestamp>-<label>.json` — snapshots, at most 20 per
 *   workbench, which is what `undo()` reads;
 * - `packages/` — record bundles, which a later task writes.
 *
 * Every write goes to a sibling `.tmp` file and is then renamed over the target.
 * A rename within one directory is atomic, so a reader — or a crash mid-write —
 * sees either the previous file or the new one, never half of each.
 *
 * The API is synchronous on purpose. These are a few small files behind a
 * request that the Host serializes anyway, and a synchronous store cannot
 * interleave two writes of the same workbench.
 *
 * @module dsh-vyra-workbench/store
 */

import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { assertInside, historyDir, statePath, workbenchesDir } from './paths.mjs'
import { isWorkbenchId, validateUserWorkbench } from './schema.mjs'

/** How many snapshots a single workbench keeps; older ones are deleted (spec §5.3). */
const MAX_SNAPSHOTS = 20

/**
 * The `state.json` a root without one reads as.
 *
 * Only the two fields the store writes are here. The spec's `workbenches` map
 * (§5.3, per-workbench install metadata) has no writer yet, and a field that is
 * always written empty is a claim the code cannot back; the record bundle
 * (Task 5) is its natural owner.
 */
const EMPTY_STATE = { version: 1, active: null, history: [] }

/** The editor recorded when a caller does not say who wrote (`setState({ actor })`). */
const DEFAULT_ACTOR = 'user'

/** Distinguishes two writes of one path inside one process, which the pid alone cannot. */
let temporaryCounter = 0

/**
 * Write `text` to `path` atomically.
 *
 * The temporary name carries the pid (two processes) and a per-process counter
 * (two writes in one process, which a synchronous API makes possible when a
 * write is retried after a failure) so no two writers share a temp file; the
 * rename is what makes the result atomic.
 * @param path - the target file.
 * @param text - the complete contents.
 */
function writeAtomic(path, text) {
  mkdirSync(dirname(path), { recursive: true })
  temporaryCounter += 1
  const temporary = `${path}.${process.pid}-${temporaryCounter}.tmp`
  try {
    writeFileSync(temporary, text, 'utf8')
    renameSync(temporary, path)
  } catch (error) {
    // A half-written temp file would confuse a later reader that globs the
    // directory, so a failed write removes its own leftover before rethrowing.
    rmSync(temporary, { force: true })
    throw error
  }
}

/** Read and parse a JSON file, or `undefined` when it is absent. */
function readJson(path) {
  if (!existsSync(path)) return undefined
  return JSON.parse(readFileSync(path, 'utf8'))
}

/** `2026-12-02T16:11:06.123Z` → `2026-12-02T16-11-06-123Z`, a name that sorts by time. */
function stamp(date) {
  return date.toISOString().replaceAll(':', '-').replace('.', '-')
}

/** `2026-12-02T16-11-06-123Z` → `2026-12-02T16:11:06.123Z`, or `undefined` when unreadable. */
function unstamp(name) {
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z$/u.exec(name)
  if (match === null) return undefined
  return `${match[1]}T${match[2]}:${match[3]}:${match[4]}.${match[5]}Z`
}

/** A label reduced to what is safe inside a file name: letters, digits and dashes. */
function labelSlug(label) {
  const slug = String(label ?? '').toLowerCase().replace(/[^a-z0-9-]+/gu, '-').replace(/^-+|-+$/gu, '')
  return slug === '' ? 'snapshot' : slug.slice(0, 40)
}

/**
 * A snapshot's file name and its label, `<timestamp>-<label>.json`.
 * @param file - the file name inside `history/<id>/`.
 * @returns the parsed parts, or `undefined` for a name this store did not write.
 */
function parseSnapshotName(file) {
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z)-(.+)\.json$/u.exec(file)
  if (match === null) return undefined
  const at = unstamp(match[1])
  if (at === undefined) return undefined
  return { file, at, label: match[2] }
}

/** Why an id was refused, for the caller to report instead of guessing. */
const BAD_ID = Object.freeze({ ok: false, errors: ['id: must match ^[a-z0-9][a-z0-9-]{1,39}$'] })

/**
 * Open the store rooted at `root`.
 *
 * Nothing is created until the first write: reading from a root that does not
 * exist answers "no workbenches" rather than failing, which is what a fresh
 * install asks for.
 * @param options - `{ root }` — the storage root, usually {@link workbenchRoot}.
 */
export function createStore({ root }) {
  if (typeof root !== 'string' || root === '') throw new TypeError('createStore: root must be a non-empty path')
  const workbenches = workbenchesDir(root)
  const historyRoot = historyDir(root)
  const stateFile = statePath(root)

  /** The file of one workbench, after proving the id cannot name a path. */
  const fileOf = (id) => {
    if (!isWorkbenchId(id)) return undefined
    return assertInside(root, join(workbenches, `${id}.json`))
  }

  /** The snapshot directory of one workbench. */
  const historyOf = (id) => assertInside(root, join(historyRoot, id))

  /** The file of one snapshot inside `history/<id>/`. */
  const snapshotPath = (id, file) => assertInside(root, join(historyOf(id), file))

  /** Every snapshot of one workbench, oldest first. */
  const snapshotsOf = (id) => {
    const directory = historyOf(id)
    if (!existsSync(directory)) return []
    return readdirSync(directory)
      .map(parseSnapshotName)
      .filter((entry) => entry !== undefined)
      .sort((left, right) => left.at.localeCompare(right.at) || left.file.localeCompare(right.file))
  }

  /** Delete the oldest snapshots beyond the cap. */
  const trimHistory = (id) => {
    const snapshots = snapshotsOf(id)
    for (const entry of snapshots.slice(0, Math.max(0, snapshots.length - MAX_SNAPSHOTS))) {
      rmSync(snapshotPath(id, entry.file), { force: true })
    }
  }

  /**
   * Read `workbenches/` once: every readable definition, plus the files that
   * are not readable JSON.
   *
   * A file whose name is not a workbench id is skipped entirely — no caller
   * can address it, so it is neither a workbench nor a failure.
   * @returns `{ workbenches, unreadable }`, definitions sorted by id.
   */
  const readAll = () => {
    const items = []
    const unreadable = []
    if (!existsSync(workbenches)) return { workbenches: items, unreadable }
    const files = readdirSync(workbenches).filter((file) => file.endsWith('.json'))
    for (const file of files) {
      if (!isWorkbenchId(basename(file, '.json'))) continue
      try {
        const stored = readJson(assertInside(root, join(workbenches, file)))
        if (stored !== undefined) items.push(stored)
      } catch (error) {
        unreadable.push({ file, message: error instanceof Error ? error.message : String(error) })
      }
    }
    items.sort((left, right) => String(left.id).localeCompare(String(right.id)))
    return { workbenches: items, unreadable }
  }

  /** Read, default and shape `state.json`. */
  const readState = () => {
    const stored = readJson(assertInside(root, stateFile))
    const state = stored === undefined || typeof stored !== 'object' || stored === null
      ? structuredClone(EMPTY_STATE)
      : { ...structuredClone(EMPTY_STATE), ...stored }
    if (!Array.isArray(state.history)) state.history = []
    return state
  }

  /**
   * The workbench an id-less `undo` should restore.
   *
   * With nothing active there is no "current" workbench; the natural target is
   * then the one the user was just working on — the single workbench that has
   * a snapshot. Two candidates are ambiguous, and guessing one would silently
   * roll back the wrong definition, so it answers `undefined` and `undo`
   * reports that an id is needed.
   * @returns the only id holding snapshots, else `undefined`.
   */
  const onlySnapshotOwner = () => {
    if (!existsSync(historyRoot)) return undefined
    const owners = readdirSync(historyRoot)
      .filter((directory) => isWorkbenchId(directory) && snapshotsOf(directory).length > 0)
    return owners.length === 1 ? owners[0] : undefined
  }

  /**
   * Copy the stored definition of `id` into `history/<id>/`.
   * @param id - the workbench id.
   * @param label - a short reason, kept in the file name (`before-edit`, `apply`).
   * @returns the snapshot (`{ file, at, label }`), or nothing when no definition is stored.
   */
  const snapshot = (id, label) => {
    const file = fileOf(id)
    if (file === undefined || !existsSync(file)) return undefined
    const at = new Date()
    const name = `${stamp(at)}-${labelSlug(label)}.json`
    // Copying the bytes, not a re-serialization: `undo` must restore the file
    // exactly as it was, down to key order, not a re-validated approximation.
    writeAtomic(snapshotPath(id, name), readFileSync(file, 'utf8'))
    trimHistory(id)
    return { file: name, at: at.toISOString(), label: labelSlug(label) }
  }

  return {
    root,

    /**
     * Every stored workbench, sorted by id.
     *
     * A file that cannot be read is skipped here rather than failing the whole
     * call — one hand-edited or truncated file must not answer for the
     * directory — and {@link Store#unreadable} names what was skipped, so the
     * market can show "this one is broken" instead of an empty page.
     * @returns the definitions that are readable JSON.
     */
    list() {
      return readAll().workbenches
    },

    /**
     * The `.json` files under `workbenches/` that are not readable JSON.
     *
     * {@link Store#list} skips them so one broken file cannot take the page
     * down; this is how a caller tells the user which file that was, and why.
     * @returns `{ file, message }` per unreadable file, in file-name order.
     */
    unreadable() {
      return readAll().unreadable
    },

    /**
     * One stored workbench.
     * @param id - the workbench id.
     * @returns the stored document, or `undefined` when there is none (or the id is not one).
     */
    read(id) {
      const file = fileOf(id)
      if (file === undefined) return undefined
      return readJson(file)
    },

    /**
     * Validate and store one workbench.
     *
     * The document is validated before anything is written, so a refused write
     * leaves the previous file untouched. An existing definition is snapshotted
     * under the label `write` first — that is what makes `undo` mean "back to
     * the state before this write".
     * @param value - the candidate document.
     * @returns `{ ok: true, workbench, stripped }`, or `{ ok: false, errors, stripped }`.
     */
    write(value) {
      const checked = validateUserWorkbench(value)
      if (!checked.ok) return { ok: false, errors: checked.errors, stripped: checked.stripped }
      const id = checked.value.id
      const file = fileOf(id)
      if (file === undefined) return { ...BAD_ID, stripped: checked.stripped }
      // What this write leaves *behind* has to be readable too: the document it
      // is about to replace becomes the snapshot `undo` restores verbatim, so a
      // document this version could not read would make that undo refuse (or
      // restore a shape nothing here validates). An unreadable file is replaced
      // — a hand-edited workbench is exactly what a write is meant to repair —
      // but a readable one that this version would refuse is reported, by file
      // and reason, rather than overwritten with no record of why.
      const previous = existsSync(file) ? readJson(file) : undefined
      if (previous !== undefined && previous !== null) {
        const readable = validateUserWorkbench(previous)
        if (!readable.ok) {
          return {
            ok: false,
            errors: [`stored: ${file} would be the document undo restores, and this version cannot read it (${readable.errors.join('; ')})`],
            stripped: checked.stripped,
          }
        }
      }
      const at = new Date().toISOString()
      const document = {
        ...checked.value,
        createdAt: checked.value.createdAt ?? previous?.createdAt ?? at,
        updatedAt: at,
      }
      snapshot(id, 'write')
      writeAtomic(file, `${JSON.stringify(document, null, 2)}\n`)
      return { ok: true, workbench: document, stripped: checked.stripped }
    },

    /**
     * Delete one workbench's definition.
     * @param id - the workbench id.
     * @returns whether a definition was removed; its history is kept so `undo` can still restore it.
     */
    remove(id) {
      const file = fileOf(id)
      if (file === undefined || !existsSync(file)) return false
      snapshot(id, 'remove')
      rmSync(file, { force: true })
      return true
    },

    /** The current `state.json`, defaulted so a caller never sees a missing field. */
    state() {
      return readState()
    },

    /**
     * Change the active workbench.
     *
     * Only `active` and the history entry change here. Whether the members are
     * actually enabled on the machine is the market client's job (spec §6.3), so
     * this file never claims an activation happened on its own.
     *
     * Activating a workbench that is not stored is refused: `state.active`
     * pointing at a missing file would leave the service advertising a
     * workbench nobody can read, and the market's "current workbench" card with
     * nothing behind it. Activating an id the user is in the middle of creating
     * works because the definition is written first.
     * @param patch - `{ active, actor }`; `active: null` deactivates.
     * @returns `{ ok: true, state }`, or `{ ok: false, error }` when the id is
     * not one or is not stored.
     */
    setState(patch) {
      const active = patch?.active ?? null
      if (active !== null && !isWorkbenchId(active)) {
        return { ok: false, error: `active: ${JSON.stringify(active)} is not a workbench id (${BAD_ID.errors[0]})` }
      }
      if (active !== null && !existsSync(fileOf(active))) {
        return { ok: false, error: `active: no workbench "${active}" is stored` }
      }
      const state = readState()
      const actor = typeof patch?.actor === 'string' && patch.actor !== '' ? patch.actor : DEFAULT_ACTOR
      const before = state.active
      state.active = active
      state.history.push({ at: new Date().toISOString(), action: 'activate', actor, before, after: active })
      writeAtomic(assertInside(root, stateFile), `${JSON.stringify(state, null, 2)}\n`)
      return { ok: true, state }
    },

    /**
     * Copy a workbench's definition into its history.
     * @param id - the workbench id.
     * @param label - a short reason, kept in the file name.
     * @returns the snapshot, or `{ ok: false, errors }`.
     */
    snapshot(id, label) {
      if (!isWorkbenchId(id)) return { ok: false, errors: BAD_ID.errors }
      const taken = snapshot(id, label)
      if (taken === undefined) return { ok: false, errors: [`no workbench "${id}" to snapshot`] }
      return { ok: true, ...taken }
    },

    /**
     * Walk one step back: restore the most recent snapshot and consume it.
     *
     * The snapshot the store keeps for `undo` is the record of what the
     * definition was *before* the change that is being undone, so restoring it
     * and removing it is what makes the next `undo` reach the state before
     * that one. `undo` deliberately takes **no snapshot of its own**: a
     * snapshot of the state being left behind would be newer than the one just
     * restored, so the following `undo` would jump forward again — the stack
     * would oscillate between the two newest states and never reach the older
     * ones.
     *
     * There is no redo: re-applying the undone change is an ordinary `write`,
     * and that write takes its own snapshot.
     * @param id - the workbench id; omitted, the active workbench — or, when
     * nothing is active, the only workbench with a snapshot — is undone.
     * @returns `{ ok: true, id, snapshot }`, or `{ ok: false, errors }` when there is nothing to undo.
     */
    undo(id) {
      const requested = id ?? readState().active
      const target = requested ?? onlySnapshotOwner()
      if (!isWorkbenchId(target)) {
        // Say which of the two situations this is: naming an unknown workbench
        // is a caller's mistake, while an id-less undo has simply nothing to
        // aim at yet.
        return requested === undefined
          ? { ok: false, errors: ['undo: no workbench is active and no id was given'] }
          : { ok: false, errors: BAD_ID.errors }
      }
      const latest = snapshotsOf(target).at(-1)
      if (latest === undefined) return { ok: false, errors: [`undo: no snapshot for "${target}"`] }
      writeAtomic(fileOf(target), readFileSync(snapshotPath(target, latest.file), 'utf8'))
      rmSync(snapshotPath(target, latest.file), { force: true })
      const state = readState()
      state.history.push({ at: new Date().toISOString(), action: 'undo', id: target, snapshot: latest.file })
      writeAtomic(assertInside(root, stateFile), `${JSON.stringify(state, null, 2)}\n`)
      return { ok: true, id: target, snapshot: latest }
    },

    /**
     * The snapshots of one workbench.
     * @param id - the workbench id; omitted, every workbench's snapshots are listed, tagged with its id.
     * @returns oldest first, each `{ id, file, at, label }`.
     */
    history(id) {
      if (id !== undefined) {
        if (!isWorkbenchId(id)) return []
        return snapshotsOf(id).map((entry) => ({ id, ...entry }))
      }
      if (!existsSync(historyRoot)) return []
      return readdirSync(historyRoot)
        .filter((directory) => isWorkbenchId(directory))
        .sort()
        .flatMap((directory) => snapshotsOf(directory).map((entry) => ({ id: directory, ...entry })))
    },
  }
}
