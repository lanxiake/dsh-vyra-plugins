// Live 的按账号磁盘缓存。
//
// 每个文件是 `<缓存根>/<账号>/<名字>.json`，内容 `{ schemaVersion, savedAt, value }`。
// `read()` 遇到**两种**坏文件都删掉并读回 `null`：`schemaVersion` 对不上、以及 JSON 本身坏了。
// 账号名要过 `safeSegment`：它是从侧车来的，不能直接拼进路径。
import { existsSync, mkdirSync, readFileSync, rmSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { sanitizeSegment } from './paths.js'

/** 缓存结构版本；改了 `value` 的形状就加一，旧文件自动失效。 */
export const CACHE_SCHEMA_VERSION = 1

/**
 * 把一个标识符（账号 / 缓存名）中和成安全的路径分量，并且拒绝「等于根」的那几个值。
 * 空串、`.`、`..` 若放过，`join(root, …)` 会指回缓存根本身——`clear('')` 就会删掉整棵树。
 *
 * 导出给 `paths.js` 的 `liveCacheDir()` 共用：那条路上拼错一次同样会落回根目录。
 */
export function safeSegment(kind, raw) {
  const clean = sanitizeSegment(raw)
  if (clean === '' || clean === '.' || clean === '..') {
    throw new Error(`${kind}不合法：${JSON.stringify(String(raw ?? ''))}`)
  }
  return clean
}

/**
 * @param {string} root 缓存根目录（`paths.js` 的 `liveRoot()`）。
 */
export function createCache(root) {
  const dirFor = (account) => join(root, safeSegment('账号', account))
  const fileFor = (account, name) => join(dirFor(account), `${safeSegment('缓存名', name)}.json`)

  /** 删一个缓存文件；删不掉不影响「读回 null」。 */
  function discard(file) {
    try {
      rmSync(file, { force: true })
    } catch {
      // 只读磁盘、被占用等：下次读仍会返回 null
    }
  }

  function read(account, name, schemaVersion = CACHE_SCHEMA_VERSION) {
    const file = fileFor(account, name)
    let parsed
    try {
      parsed = JSON.parse(readFileSync(file, 'utf8'))
    } catch {
      // 文件不存在、或写坏了（半截 JSON）：不存在就没什么可删，坏了就删掉。
      if (existsSync(file)) discard(file)
      return null
    }
    if (!parsed || typeof parsed !== 'object' || parsed.schemaVersion !== schemaVersion) {
      discard(file)
      return null
    }
    return parsed.value ?? null
  }

  function write(account, name, value, schemaVersion = CACHE_SCHEMA_VERSION) {
    const file = fileFor(account, name)
    mkdirSync(dirFor(account), { recursive: true })
    const payload = JSON.stringify({ schemaVersion, savedAt: Date.now(), value }, null, 2)
    // 先写临时文件再改名：中途失败不会留下半截 JSON。
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
    writeFileSync(tmp, payload)
    try {
      renameSync(tmp, file)
    } catch (err) {
      rmSync(tmp, { force: true })
      throw err
    }
    return file
  }

  /** 清掉一个账号的全部缓存（切号、手动重建、载入备份前）。 */
  function clear(account) {
    const dir = dirFor(account)
    if (!existsSync(dir)) return
    rmSync(dir, { recursive: true, force: true })
  }

  return { root, dirFor, read, write, clear }
}
