/**
 * dsh-whale-room — Host half.
 *
 * 只做一件事：把 `assets/` 下的房间图、角色图、动作视频通过 webServer
 * 暴露给浏览器，前缀是 `/plugins/dsh-whale-room/assets/`。
 *
 * 为什么必须走 Host：Bundled Client 是一个
 * `window.__ModuleLoader__.load` 工厂，只拿到 `require`，拿不到任何能读
 * 插件目录的能力。所以图片和视频只能由 Host 挂一条静态路由。
 *
 * 安全边界（照抄 dsh-boot-duel）：
 *   · 只服务 `assets/` 目录内的文件，路径里不允许出现 `..`
 *   · 扩展名白名单：图片、视频、字体，其他一律 404
 *   · 先过 `connection.requestRejection`，Host 拒绝就跟着拒绝
 *   · 服务失败时不"放行"——宁可 404 也不能让闸门形同虚设
 */
import { readFile, stat } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)

export const name = 'dsh-whale-room'

const ROOT = path.dirname(fileURLToPath(import.meta.url))
const ASSET_PREFIX = '/plugins/dsh-whale-room/assets/'
const CONFIG_PATH = '/plugins/dsh-whale-room/config'
const ASSET_DIR = path.join(ROOT, 'assets')

export const DEFAULT_CONFIG = Object.freeze({
  enabled: true,
  characterHeight: 2.05,
  animations: true,
})

const MIME = {
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.glb': 'model/gltf-binary',
  '.woff2': 'font/woff2',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
}

/** 只允许这些扩展名，其他一律 404。 */
const ALLOWED_EXT = new Set(Object.keys(MIME))

export function normalizeConfig(raw) {
  const input = raw && typeof raw === 'object' ? raw : {}
  const h = Number(input.characterHeight)
  return {
    enabled: typeof input.enabled === 'boolean' ? input.enabled : DEFAULT_CONFIG.enabled,
    characterHeight:
      Number.isFinite(h) && h >= 0.5 && h <= 4 ? h : DEFAULT_CONFIG.characterHeight,
    animations:
      typeof input.animations === 'boolean' ? input.animations : DEFAULT_CONFIG.animations,
  }
}

let resolved = { ...DEFAULT_CONFIG }

/**
 * Config schema。schemastery 由 host 提供，裸工作区里可能没有，
 * 缺了也不能崩——所以包在 try 里，构建失败就不导出 Config。
 */
function buildConfigSchema() {
  try {
    const mod = require('@deepseek-ai/schemastery')
    const Schema = mod.default ?? mod.Schema ?? mod
    return Schema.object({
      enabled: Schema.boolean().default(DEFAULT_CONFIG.enabled),
      characterHeight: Schema.number().default(DEFAULT_CONFIG.characterHeight),
      animations: Schema.boolean().default(DEFAULT_CONFIG.animations),
    })
  } catch (error) {
    console.warn(
      '[dsh-whale-room] schemastery unavailable, using plain defaults:',
      String((error && error.message) || error),
    )
    return undefined
  }
}

export const Config = buildConfigSchema()

/* ------------------------- 服务解析（照抄 boot-duel 的多路探测） ------------------------- */

function resolveWebServer(scope) {
  try {
    if (scope?.webServer && typeof scope.webServer.register === 'function') return scope.webServer
    if (typeof scope?.get === 'function') {
      const s = scope.get('webServer')
      if (s && typeof s.register === 'function') return s
    }
    if (typeof scope?.reflect?.get === 'function') {
      const s = scope.reflect.get('webServer')
      if (s && typeof s.register === 'function') return s
    }
  } catch { /* ignore */ }
  return null
}

function resolveConnection(scope) {
  try {
    if (scope?.connection && typeof scope.connection.requestRejection === 'function') return scope.connection
    if (typeof scope?.get === 'function') {
      const s = scope.get('connection')
      if (s && typeof s.requestRejection === 'function') return s
    }
    if (typeof scope?.reflect?.get === 'function') {
      const s = scope.reflect.get('connection')
      if (s && typeof s.requestRejection === 'function') return s
    }
  } catch { /* ignore */ }
  return null
}

/**
 * 准入检查。**服务缺失时拒绝，不是放行**——
 * 放行会让这个闸门在没装 connection 服务的 Host 上形同虚设。
 */
function rejectUnadmitted(connection, req, res) {
  try {
    if (connection === null) { res.writeHead(403).end(); return true }
    const rejection = connection.requestRejection(req)
    if (rejection === undefined || rejection === null || rejection === false) return false
    res.writeHead(typeof rejection === 'number' ? rejection : 403).end()
    return true
  } catch {
    try { res.writeHead(403).end() } catch { /* socket 可能已经断了 */ }
    return true
  }
}

/* ------------------------- 路由处理 ------------------------- */

function handleConfig(req, res, connection = null) {
  if (rejectUnadmitted(connection, req, res)) return
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { allow: 'GET, HEAD' }).end()
    return
  }
  const body = Buffer.from(JSON.stringify({ ...resolved }))
  res.writeHead(200, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': body.length,
    'cache-control': 'no-store',
  })
  res.end(req.method === 'HEAD' ? undefined : body)
}

/**
 * 服务资产。
 *
 * 视频文件大，支持 Range（`<video>` 拖动进度条要用）。
 * three.js 的 vendor 文件也走这条，所以允许 `.js`。
 */
async function handleAsset(req, res, url, connection = null) {
  if (rejectUnadmitted(connection, req, res)) return
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { allow: 'GET, HEAD' }).end()
    return
  }

  let rel
  try {
    rel = decodeURIComponent((url?.pathname ?? '').slice(ASSET_PREFIX.length))
  } catch {
    res.writeHead(400).end()
    return
  }

  // 目录穿越 / 绝对路径 / 隐藏文件
  if (!rel || rel.includes('..') || rel.startsWith('/') || rel.startsWith('\\')) {
    res.writeHead(404).end()
    return
  }
  const ext = path.extname(rel).toLowerCase()
  if (!ALLOWED_EXT.has(ext)) {
    res.writeHead(404).end()
    return
  }

  const file = path.join(ASSET_DIR, rel)
  // 双保险：解析后的路径必须仍在 assets/ 下
  if (!file.startsWith(ASSET_DIR + path.sep) && file !== ASSET_DIR) {
    res.writeHead(404).end()
    return
  }

  try {
    const info = await stat(file)
    if (!info.isFile()) { res.writeHead(404).end(); return }

    const type = MIME[ext]
    const headers = {
      'content-type': type,
      'accept-ranges': 'bytes',
      'x-content-type-options': 'nosniff',
      // 素材随插件版本更新，用 30 天缓存 + 版本号不一致时就重新拉
      'cache-control': 'public, max-age=2592000',
    }

    // Range 请求（视频 seek）
    const range = req.headers.range
    if (range && typeof range === 'string') {
      const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim())
      if (m) {
        const size = info.size
        let start = m[1] === '' ? size - Number(m[2] || 0) : Number(m[1])
        let end = m[1] === '' ? size - 1 : m[2] === '' ? size - 1 : Number(m[2])
        if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start > end || start >= size) {
          res.writeHead(416, { 'content-range': `bytes */${size}` }).end()
          return
        }
        end = Math.min(end, size - 1)
        const bytes = Buffer.alloc(end - start + 1)
        const fh = await (await import('node:fs/promises')).open(file, 'r')
        try { await fh.read(bytes, 0, bytes.length, start) } finally { await fh.close() }
        res.writeHead(206, {
          ...headers,
          'content-range': `bytes ${start}-${end}/${size}`,
          'content-length': bytes.length,
        })
        res.end(req.method === 'HEAD' ? undefined : bytes)
        return
      }
    }

    const bytes = await readFile(file)
    res.writeHead(200, { ...headers, 'content-length': bytes.length })
    res.end(req.method === 'HEAD' ? undefined : bytes)
  } catch {
    res.writeHead(404).end()
  }
}

/* ------------------------- 挂载 ------------------------- */

export function apply(ctx, config) {
  resolved = normalizeConfig(config)

  try {
    ctx.inject(['webServer', 'connection'], (scope) => {
      const webServer = resolveWebServer(scope)
      if (webServer === null) return
      const connection = resolveConnection(scope)
      const effect =
        typeof scope.effect === 'function' ? scope.effect.bind(scope) : ctx.effect.bind(ctx)

      effect(
        () => webServer.register({
          kind: 'exact',
          path: CONFIG_PATH,
          handler: (req, res) => handleConfig(req, res, connection),
        }),
        'dsh-whale-room: config route',
      )

      effect(
        () => webServer.register({
          kind: 'prefix',
          path: ASSET_PREFIX,
          handler: (req, res) =>
            handleAsset(req, res, new URL(req.url || '/', 'http://dsh.local'), connection),
        }),
        'dsh-whale-room: assets route',
      )
    })
  } catch (error) {
    console.warn(
      '[dsh-whale-room] routes not mounted:',
      String((error && error.message) || error),
    )
  }

  return resolved
}

export async function config() {
  return { ...resolved }
}

export const __test = {
  ASSET_PREFIX,
  CONFIG_PATH,
  ASSET_DIR,
  handleConfig,
  handleAsset,
  resolveWebServer,
  normalizeConfig,
}