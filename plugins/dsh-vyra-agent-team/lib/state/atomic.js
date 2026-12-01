/**
 * Durable state files: atomic replacement, safe reads, and broken-file backup.
 *
 * `teams/*.json` is rewritten whenever a task, an agent or a mailbox entry
 * changes, so a write interrupted half way must never leave a truncated JSON
 * file behind. Every write therefore stages the full payload in a sibling temp
 * file and then `rename`s it over the target: within one directory a rename
 * either happens completely or not at all.
 *
 * On Windows that rename is the part that can fail. The target is held open for
 * a moment by whatever else touches it — another DSH window reading the team,
 * the search indexer, a virus scanner, a sync client, an editor's preview pane —
 * and `rename` then reports `EPERM` / `EACCES` / `EBUSY`. Those readers let go
 * within milliseconds, so the rename is retried a few times. When they do not,
 * the payload is already fully written to the temp file, so overwriting the
 * target in place is a content-equivalent degradation: the result is no longer
 * crash-atomic, but the file holds the complete new payload rather than a torn
 * one (spec §13).
 *
 * Reads are the other half of the same contract. A file that exists but does not
 * parse is **not** the same as a missing file: returning the fallback for it
 * would silently hand the caller an empty team, and the next write would
 * overwrite the user's records for good. {@link readJsonOr} throws
 * `code: 'broken-json'` so the caller can degrade to read-only, and
 * {@link backupBroken} keeps the damaged bytes for recovery.
 *
 * @module dsh-vyra-agent-team/state/atomic
 */
import { randomBytes } from 'node:crypto'
import { COPYFILE_EXCL } from 'node:constants'
import { copyFile, readFile, rename, rm, writeFile } from 'node:fs/promises'

/**
 * Rename attempts after the first one before the direct-overwrite degradation.
 * Spec §13 fixes this at 3 retries × 50ms, transcribed from the reference
 * implementation `[AT] state.js:558-631`.
 */
export const RENAME_RETRIES = 3

/**
 * Pause between rename attempts. A briefly-locking owner (indexer, scanner)
 * clears in tens of milliseconds, so 50ms × 3 covers it without stalling the
 * caller for long.
 */
export const RENAME_RETRY_DELAY_MS = 50

/**
 * Error codes worth retrying before falling back. `EPERM` is what Windows
 * reports for a target opened without `FILE_SHARE_DELETE`; `EACCES`/`EBUSY` are
 * the other two shapes that condition takes on Windows; `EEXIST`/`ENOTEMPTY`
 * cover the "target busy" edge shapes seen on other platforms.
 * @type {ReadonlySet<string>}
 */
export const RETRYABLE_RENAME_CODES = Object.freeze(
  new Set(['EPERM', 'EACCES', 'EBUSY', 'EEXIST', 'ENOTEMPTY']),
)

/** Whether `error` is a transient "file is busy" rename failure. */
export const isRetryableRenameError = (error) =>
  error instanceof Error && typeof error.code === 'string' && RETRYABLE_RENAME_CODES.has(error.code)

/** Wait `ms`. Isolated so the retry loop can be driven without real time in tests. */
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Run `attempt` until it succeeds, retrying only transient rename failures.
 *
 * The budget is {@link RENAME_RETRIES} retries, so at most `RENAME_RETRIES + 1`
 * calls; any other error is the caller's to handle and propagates on the first
 * attempt.
 *
 * Exported under `__` because it is internal: {@link writeFileAtomic} uses it
 * through {@link __withRetryableRename}, and directory archiving (which has no
 * content-equivalent degradation) will want the retry policy alone.
 *
 * @param {() => Promise<unknown>} attempt - the rename to perform.
 * @param {{ retries?: number, delay?: (ms: number) => Promise<unknown> }} [options]
 *   retry budget and the wait function (a test seam; production uses a timer).
 * @returns the value `attempt` resolved with.
 */
export async function __renameWithRetry(attempt, options = {}) {
  const retries = options.retries ?? RENAME_RETRIES
  const delay = options.delay ?? sleep
  for (let retry = 0; ; retry += 1) {
    try {
      return await attempt()
    } catch (error) {
      if (!isRetryableRenameError(error) || retry >= retries) throw error
      await delay(RENAME_RETRY_DELAY_MS)
    }
  }
}

/**
 * Rename `temporary` over `target`, degrading to a direct overwrite when the
 * atomic rename cannot proceed (see the module comment for the Windows
 * rationale).
 *
 * `temporary` is removed on every path, including when the direct overwrite
 * fails. When both the rename and the overwrite fail an {@link AggregateError}
 * carrying both causes is thrown: an operator needs to know whether the payload
 * or the lock is the problem.
 *
 * Exported under `__` as the seam that makes the retry/degrade policy testable
 * without holding a Windows file lock from a test.
 *
 * @param {object} effects - the filesystem effects, as functions.
 * @param {() => Promise<unknown>} effects.rename - move the temp file over the target.
 * @param {() => Promise<unknown>} effects.overwrite - write the payload into the target in place.
 * @param {(path: string) => Promise<unknown>} effects.remove - delete a path.
 * @param {string} effects.temporary - the staged temp path to clean up.
 * @param {(ms: number) => Promise<unknown>} [effects.delay] - wait between attempts.
 * @param {number} [effects.retries] - retry budget, see {@link __renameWithRetry}.
 * @returns nothing once the target holds the new payload.
 */
export async function __withRetryableRename({
  rename: doRename,
  overwrite,
  remove,
  temporary,
  delay,
  retries,
}) {
  try {
    await __renameWithRetry(doRename, { delay, retries })
    return
  } catch (renameError) {
    try {
      await overwrite()
    } catch (writeError) {
      throw new AggregateError(
        [renameError, writeError],
        `failed to replace "${temporary}" atomically (${String(renameError)}) and by direct write (${String(writeError)})`,
      )
    } finally {
      await remove(temporary).catch(() => undefined)
    }
  }
}

/**
 * Replace `path` with `text`, atomically whenever the filesystem allows it.
 *
 * The temp file is created in the same directory as `path` — a rename is only
 * atomic within one filesystem — under a unique name, so two concurrent writes
 * stage into different files and neither can be mistaken for the other's.
 *
 * @param {string} path - absolute path of the file to replace.
 * @param {string} text - the complete new contents, UTF-8.
 * @returns {Promise<void>} nothing once the file holds `text`.
 */
export async function writeFileAtomic(path, text) {
  const temporary = `${path}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`
  await writeFile(temporary, text, { encoding: 'utf8', flag: 'wx' })
  await __withRetryableRename({
    rename: () => rename(temporary, path),
    overwrite: () => writeFile(path, text, 'utf8'),
    remove: (target) => rm(target, { force: true }),
    temporary,
  })
}

/** Remove the UTF-8 BOM some editors prepend, which `JSON.parse` rejects. */
const stripLeadingBom = (text) => (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text)

/**
 * Read and parse one JSON file, or return `fallback` when it does not exist.
 *
 * A file that exists but does not parse is reported, never swallowed: it throws
 * an `Error` with `code: 'broken-json'` and `path` set to the file. Returning
 * `fallback` there would let the caller start from an empty state and overwrite
 * the damaged-but-recoverable records on its next write, which is exactly how a
 * parse bug turns into data loss. Callers degrade to read-only and offer
 * {@link backupBroken}.
 *
 * @template T
 * @param {string} path - absolute path of the JSON file.
 * @param {T} fallback - value for a file that does not exist.
 * @returns {Promise<T | unknown>} the parsed JSON, or `fallback`.
 */
export async function readJsonOr(path, fallback) {
  let text
  try {
    text = await readFile(path, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') return fallback
    throw error
  }
  try {
    return JSON.parse(stripLeadingBom(text))
  } catch (error) {
    throw Object.assign(
      new Error(`invalid JSON in "${path}": ${error instanceof Error ? error.message : String(error)}`, {
        cause: error,
      }),
      { code: 'broken-json', path },
    )
  }
}

/**
 * Keep a damaged state file under `<path>.broken-<ms>` before the caller
 * replaces or ignores it.
 *
 * The backup is a **copy**: the original stays where it is, so a read-only
 * degradation still has a file to read and the operator still has one path to
 * fix. A same-millisecond collision appends a counter rather than overwriting
 * the earlier backup.
 *
 * @param {string} path - absolute path of the damaged file.
 * @returns {Promise<string>} the backup path.
 */
export async function backupBroken(path) {
  const stamp = `${path}.broken-${Date.now()}`
  for (let attempt = 0; ; attempt += 1) {
    const backup = attempt === 0 ? stamp : `${stamp}-${attempt}`
    try {
      // COPYFILE_EXCL: a same-millisecond collision is reported as EEXIST
      // instead of overwriting the earlier backup.
      await copyFile(path, backup, COPYFILE_EXCL)
      return backup
    } catch (error) {
      if (error?.code === 'EEXIST') continue
      throw error
    }
  }
}
