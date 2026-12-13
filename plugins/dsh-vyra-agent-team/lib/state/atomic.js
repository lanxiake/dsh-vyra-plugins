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
import { COPYFILE_EXCL, COPYFILE_FICLONE } from 'node:constants'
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
 * reports when the target is opened without `FILE_SHARE_DELETE` — the documented
 * shape of the transient lock this policy exists for. `EACCES`/`EBUSY` are
 * admitted as the same condition seen from another component: Windows reports a
 * busy file as `EBUSY` for some handle shapes and `EACCES` when a read-only or
 * denied attribute makes the rename unrunnable. All three are transient-lock
 * shaped; nothing here is claimed to have been measured on POSIX.
 * @type {ReadonlySet<string>}
 */
export const RETRYABLE_RENAME_CODES = Object.freeze(new Set(['EPERM', 'EACCES', 'EBUSY']))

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
 * atomic rename could not win because the target stayed busy (see the module
 * comment for the Windows rationale).
 *
 * **Only a transient-lock failure degrades.** `ENOENT`, `ENOSPC`, `EROFS`,
 * `ENAMETOOLONG` and friends will fail a direct overwrite just as reliably, so
 * downgrading them would replace one clean, named error with an
 * {@link AggregateError} repeating the same cause twice and leave the caller
 * unable to tell "the target is locked, wait or be read-only" from "this
 * directory is full, report to the user". Those errors therefore propagate with
 * their original code, after the staged temp file is removed.
 *
 * `temporary` is removed on every path, including a failed direct overwrite and
 * a non-retryable rename. When a retryable rename and the overwrite both fail an
 * {@link AggregateError} carrying both causes is thrown: an operator needs to
 * know whether the payload or the lock is the problem.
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
    if (!isRetryableRenameError(renameError)) {
      // Not a lock: an in-place write would fail for the same reason. Keep the
      // cause the caller can act on and leave no staged file behind.
      await remove(temporary).catch(() => undefined)
      throw renameError
    }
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
 * A partial temp file can never survive a failure: the same cleanup runs whether
 * staging the bytes failed, the rename could not proceed, or the degradation
 * path failed. Only a fully staged payload is ever renamed over `path`.
 *
 * @param {string} path - absolute path of the file to replace.
 * @param {string} text - the complete new contents, UTF-8.
 * @returns {Promise<void>} nothing once the file holds `text`.
 */
export async function writeFileAtomic(path, text) {
  const temporary = `${path}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`
  const remove = (target) => rm(target, { force: true })
  try {
    await writeFile(temporary, text, { encoding: 'utf8', flag: 'wx' })
  } catch (error) {
    // A write that fails half way (short write, ENOSPC) leaves a partial temp
    // file whose bytes must never reach the target.
    await remove(temporary).catch(() => undefined)
    throw error
  }
  await __withRetryableRename({
    rename: () => rename(temporary, path),
    overwrite: () => overwriteFromStaged(temporary, path),
    remove,
    temporary,
  })
}

/**
 * Overwrite `path` with **an already staged payload**, for the degradation path
 * where the atomic rename could not win a lock.
 *
 * Writing `text` again (`writeFile(path, text)`) opens the target's original
 * inode and rewrites it, so for as long as the write runs a concurrent reader
 * sees a truncated or half-written file. Copying the staged bytes shortens that
 * window to the duration of the copy itself — but it does **not** close it:
 * `copyFile` truncates then fills, so it is not atomic on Windows either.
 * Measured on this machine with a reader holding the target: ~11-15 partial
 * reads per 200 rounds at 60 KB, and 62 per 100 rounds at 1 MB.
 *
 * So the honest statement is: the degradation path is a **shorter** window, not
 * a closed one. Only `rename` is free of the window — and on Windows `rename` is
 * refused with `EPERM` whenever a reader holds the target (138-151 refusals per
 * 200 rounds in the same measurement), which is why callers must treat a
 * `broken-json` read as ordinary concurrent-write traffic and retry, rather than
 * as corruption (spec §13).
 *
 * `COPYFILE_FICLONE` is a best-effort hint: where block cloning is unavailable
 * it silently degrades to a plain byte copy. It is never a correctness or
 * atomicity guarantee.
 *
 * @param {string} temporary - the staged file holding the complete payload.
 * @param {string} path - the target to overwrite in place.
 * @returns {Promise<void>} nothing once `path` holds the payload.
 */
async function overwriteFromStaged(temporary, path) {
  await copyFile(temporary, path, COPYFILE_FICLONE)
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
    text = await readFileWithRetry(path)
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
 * Windows 上"这个文件正被换掉"的那几个错误码。
 *
 * ## 为什么必须重试（真机 e2e 抓到的）
 *
 * 名册（`teams/<id>.json`）是**热点文件**：每次派单/收尾都要读一次，同时群里每来一句话
 * 都可能触发一次原子写（写临时文件 → `rename` 覆盖）。Windows 的 `rename` 不像 POSIX
 * 那样允许"有人在读就等着" —— 读的那一侧会直接拿到 `EBUSY`（偶尔 `EPERM`）。
 *
 * 真机现象：`t02` 偶发红，`EBUSY: resource busy or locked, open '...\t_fc71d841.json'`，
 * 栈落在 `readJsonOr` → `readTeam`。这不是测试问题：**用户在一次派单正撞上群消息时就会
 * 遇到同样的失败**，表现为"这句话丢了 / 任务是失败了"。
 *
 * POSIX 上永远不会出现这几个码（那条路径上是原子的），所以这个重试只对 Windows 有意义，
 * 对别的平台是零成本的 `switch`。
 */
const SHARING_VIOLATION_CODES = new Set(['EBUSY', 'EPERM', 'EACCES'])

/** 共享冲突时最多重试几次（每次几毫秒，总预算 < 100ms）。 */
const READ_RETRY_ATTEMPTS = 12

/**
 * 读一个文件；遇到 Windows 的共享冲突就在短时间内重试。
 *
 * 重试次数与间隔刻意很小：这是"别人正在把它换掉"的瞬时窗口（微秒级），不是慢磁盘 ——
 * 等太久会把一次派单拖成几百毫秒，而那条路径上通常还有别的活等着。
 *
 * 其它错误（`ENOENT` / 权限 / 磁盘满）**一律原样抛**：把"文件不在了"重试成"慢"没有意义，
 * 而且 `ENOENT` 是调用方明确要区分的一种结果（表示"还不存在"）。
 *
 * @param {string} path
 * @returns {Promise<string>}
 */
async function readFileWithRetry(path) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await readFile(path, 'utf8')
    } catch (error) {
      const retryable = SHARING_VIOLATION_CODES.has(error?.code) && attempt < READ_RETRY_ATTEMPTS
      if (!retryable) throw error
      // 第三轮之后稍微退让一点（1ms → 4ms），让持锁的那次 rename 有机会落定。
      await new Promise((resolve) => setTimeout(resolve, attempt < 2 ? 1 : 4))
    }
  }
}

/** How many same-millisecond suffixes `backupBroken` tries before giving up. */
const BROKEN_BACKUP_ATTEMPTS = 100

/**
 * Keep a damaged state file under `<path>.broken-<ms>` before the caller
 * replaces or ignores it.
 *
 * The backup is a **copy**: the original stays where it is, so a read-only
 * degradation still has a file to read and the operator still has one path to
 * fix. A same-millisecond collision appends a counter rather than overwriting
 * the earlier backup. The counter is bounded — 100 backups of one file in the
 * same millisecond means the directory is wrong, not that the caller is unlucky,
 * and an unbounded loop would hang while holding a broken state file.
 *
 * @param {string} path - absolute path of the damaged file.
 * @returns {Promise<string>} the backup path.
 */
export async function backupBroken(path) {
  const stamp = `${path}.broken-${Date.now()}`
  for (let attempt = 0; attempt < BROKEN_BACKUP_ATTEMPTS; attempt += 1) {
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
  throw Object.assign(
    new Error(`could not find a free backup name for "${path}" (${BROKEN_BACKUP_ATTEMPTS} attempts)`),
    { code: 'EEXIST', path },
  )
}
