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

/** The `state.json` a root without one reads as. */
const EMPTY_STATE = { version: 1, active: null, workbenches: {}, history: [] }

/** The editor recorded when a caller does not say who wrote (`setState({ actor })`). */
const DEFAULT_ACTOR = 'user'

/**
 * Write `text` to `path` atomically.
 *
 * The temporary name carries the pid so two processes racing on one file cannot
 * read each other's partial bytes; the rename is what makes the result atomic.
 * @param path - the target file.
 * @param text - the complete contents.
 */
function writeAtomic(path, text) {
  mkdirSync(dirname(path), { recursive: true })
  const temporary = `${path}.${process.pid}.tmp`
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
     * Every stored workbench, by id.
     * @returns the definitions, sorted by id; a file that no longer validates is skipped.
     */
    list() {
      if (!existsSync(workbenches)) return []
      return readdirSync(workbenches)
        .filter((file) => file.endsWith('.json') && !file.endsWith('.tmp'))
        .map((file) => basename(file, '.json'))
        .filter((id) => isWorkbenchId(id))
        .sort()
        // A file a user hand-edited into an invalid state is reported by
        // `read(id)`, not silently repaired here: `list` answers "what exists".
        .flatMap((id) => {
          const stored = readJson(fileOf(id))
          return stored === undefined ? [] : [stored]
        })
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
      const at = new Date().toISOString()
      const previous = existsSync(file) ? readJson(file) : undefined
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
     * @param patch - `{ active, actor }`; `active: null` deactivates.
     * @returns the new state, or `{ ok: false, errors }` when the id is not one.
     */
    setState(patch) {
      const active = patch?.active ?? null
      if (active !== null && !isWorkbenchId(active)) return { ok: false, errors: BAD_ID.errors }
      const state = readState()
      const actor = typeof patch?.actor === 'string' && patch.actor !== '' ? patch.actor : DEFAULT_ACTOR
      const before = state.active
      state.active = active
      state.history.push({ at: new Date().toISOString(), action: 'activate', actor, before, after: active })
      writeAtomic(assertInside(root, stateFile), `${JSON.stringify(state, null, 2)}\n`)
      return state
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
     * Restore the most recent snapshot over the stored definition.
     *
     * It writes the snapshot back and appends one history record. The snapshot
     * is consumed — `undo` never replays the same state twice — so the
     * definition that was just replaced is snapshotted as `before-undo`: the
     * previous state is then the latest snapshot again, and a second `undo`
     * steps further back the same way.
     * @param id - the workbench id; omitted, the active workbench — or, when
     * nothing is active, the only workbench with a snapshot — is undone.
     * @returns `{ ok: true, id, snapshot }`, or `{ ok: false, errors }` when there is nothing to undo.
     */
    undo(id) {
      const target = id ?? readState().active ?? onlySnapshotOwner()
      if (!isWorkbenchId(target)) return { ok: false, errors: ['undo: no active workbench and no id given'] }
      const snapshots = snapshotsOf(target)
      const latest = snapshots.at(-1)
      if (latest === undefined) return { ok: false, errors: [`undo: no snapshot for "${target}"`] }
      snapshot(target, 'before-undo')
      writeAtomic(fileOf(target), readFileSync(snapshotPath(target, latest.file), 'utf8'))
      rmSync(snapshotPath(target, latest.file), { force: true })
      // `undo` is not a state a later `undo` should land back on: it keeps only
      // the newest one, so a run of undos cannot grow the ledger past the cap.
      const state = readState()
      state.history = state.history.filter((entry) => entry.action !== 'undo')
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
