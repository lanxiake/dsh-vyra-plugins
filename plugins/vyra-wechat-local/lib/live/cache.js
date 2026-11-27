// Live 的按账号磁盘缓存。
//
// 每个文件是 `<缓存根>/<账号>/<名字>.json`，内容 `{ schemaVersion, savedAt, value }`。
// `schemaVersion` 对不上就当作没有——而且顺手删掉，免得旧结构一直被读成脏数据。
// 账号名要过 `sanitizeSegment`：它是从侧车来的，不能直接拼进路径。
import { existsSync, mkdirSync, readFileSync, rmSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { sanitizeSegment } from './paths.js'

/** 缓存结构版本；改了 `value` 的形状就加一，旧文件自动失效。 */
export const CACHE_SCHEMA_VERSION = 1

/** 缓存文件名的白名单：名字里不许有路径分隔符，也不许是 `..`。 */
function safeName(name) {
  const raw = String(name ?? '')
  const clean = sanitizeSegment(raw)
  if (clean === '' || clean === '.' || clean === '..') {
    throw new Error(`缓存名不合法：${JSON.stringify(raw)}`)
  }
  return clean
}

/**
 * @param {string} root 缓存根目录（`paths.js` 的 `liveRoot()`）。
 */
export function createCache(root) {
  const dirFor = (account) => join(root, sanitizeSegment(account))
  const fileFor = (account, name) => join(dirFor(account), `${safeName(name)}.json`)

  function read(account, name, schemaVersion = CACHE_SCHEMA_VERSION) {
    const file = fileFor(account, name)
    let parsed
    try {
      parsed = JSON.parse(readFileSync(file, 'utf8'))
    } catch {
      return null
    }
    if (!parsed || typeof parsed !== 'object' || parsed.schemaVersion !== schemaVersion) {
      // 版本不符（或文件坏了）：删掉，下次读写按新结构重建。
      try {
        rmSync(file, { force: true })
      } catch {
        // 删不掉也不影响读回 null
      }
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
