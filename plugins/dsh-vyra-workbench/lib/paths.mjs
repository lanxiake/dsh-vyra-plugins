/**
 * Where a workbench lives on disk, and the one rule that keeps it there.
 *
 * Everything the service stores — the user's workbench definitions, the
 * `state.json` that names the active one, the snapshots `undo` reads, and the
 * record bundles — sits under one root, `~/.dsh/workbench-suites/`. The
 * directory keeps its original name because nobody types it; the product and
 * the documentation call the thing a 工作台 / Workbench (spec §5.2).
 *
 * No dependency beyond `node:` builtins: this file loads under a bare `node`
 * in an install that has no `node_modules` at all.
 *
 * @module dsh-vyra-workbench/paths
 */

import { homedir } from 'node:os'
import { join, resolve, sep } from 'node:path'

/** The environment variable that moves the root, used by tests and by a user who keeps data elsewhere. */
const ROOT_ENV = 'DSH_WORKBENCH_HOME'

/**
 * The storage root.
 *
 * Read on every call rather than captured at import: the HTTP layer, the tools
 * and the tests all ask the same module, and a root captured at load time would
 * make `DSH_WORKBENCH_HOME` invisible to anything that sets it later.
 * @returns `DSH_WORKBENCH_HOME` when set and non-empty, else `<home>/.dsh/workbench-suites`.
 */
export function workbenchRoot() {
  const override = process.env[ROOT_ENV]
  if (typeof override === 'string' && override !== '') return resolve(override)
  return join(homedir(), '.dsh', 'workbench-suites')
}

/** `<root>/workbenches` — one `<id>.json` per user workbench. */
export function workbenchesDir(root) {
  return join(root, 'workbenches')
}

/** `<root>/state.json` — the active workbench and the action history (spec §5.3). */
export function statePath(root) {
  return join(root, 'state.json')
}

/** `<root>/history` — one `<id>/` per workbench holding its snapshots. */
export function historyDir(root) {
  return join(root, 'history')
}

/** `<root>/packages` — the record bundles, derived and rebuildable (spec §5.4). */
export function packagesDir(root) {
  return join(root, 'packages')
}

/** Raised by {@link assertInside}; a caller that walked outside the root has a bug, not a user error. */
const ESCAPE_MESSAGE = 'path escapes the workbench root'

/**
 * Refuse a path that resolves outside `root`.
 *
 * Both sides are resolved first, so `..`, a symlink-free absolute path and a
 * Windows drive change all reduce to the same comparison. The trailing
 * separator is what stops `/root-evil` from passing as a child of `/root`.
 * @param root - the storage root a path must stay under.
 * @param target - the path to check, absolute or relative to `root`.
 * @returns the resolved target, so a caller uses the checked value.
 * @throws {Error} `path escapes the workbench root` when it does.
 */
export function assertInside(root, target) {
  const base = resolve(root)
  const full = resolve(base, target)
  if (full !== base && !full.startsWith(base + sep)) throw new Error(ESCAPE_MESSAGE)
  return full
}
