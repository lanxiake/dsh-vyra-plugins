/**
 * dsh-whale-room — Host half（v2：沉浸式鲸屋 + 玻璃海场景）。
 *
 * 只做两件事：
 *   1. 把 `prototype/` 目录（鲸屋 3D 原型：island / sky / glass-water 三个场景）
 *      挂到 webServer 的 `/plugins/dsh-whale-room/prototype/` 前缀下，
 *      供 client 的 iframe 加载；
 *   2. 暴露只读配置 `/plugins/dsh-whale-room/config`（`enabled`）。
 *
 * 为什么必须走 Host：Bundle client 是一个 `window.__ModuleLoader__.load`
 * 工厂，只拿到 `require`，拿不到任何能读插件目录的能力。所以 ES module、
 * 贴图、场景页面只能由 Host 挂一条静态路由。
 *
 * 安全边界（沿袭 v1，照抄 dsh-boot-duel）：
 *   · 只服务 `prototype/` 目录内的文件，路径里不允许出现 `..`
 *   · 扩展名白名单：页面、脚本、样式、图片、字体，其他一律 404
 *   · 先过 `connection.requestRejection`，Host 拒绝就跟着拒绝（服务缺失也拒绝）
 *   · 服务失败时不"放行"——宁可 404 也不能让闸门形同虚设
 */
import { readFile, stat } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)

export const name = 'dsh-whale-room'

const ROOT = path.dirname(fileURLToPath(import.meta.url))
// 注意：不带尾斜杠。DSH webServer 的 prefix 路由匹配规则是
// `pathname === prefix || pathname.startsWith(prefix + '/')`，
// 注册成 `.../prototype/` 会让 `.../prototype/index.html` 永远匹配不上（404）。
const PROTOTYPE_PREFIX = '/plugins/dsh-whale-room/prototype'
const CONFIG_PATH = '/plugins/dsh-whale-room/config'
const PROTOTYPE_DIR = path.join(ROOT, 'prototype')

export const DEFAULT_CONFIG = Object.freeze({
  enabled: true,
})

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.glb': 'model/gltf-binary',
}

/** 只允许这些扩展名，其他一律 404。 */
const ALLOWED_EXT = new Set(Object.keys(MIME))

export function normalizeConfig(raw) {
  const input = raw && typeof raw === 'object' ? raw : {}
  return {
    enabled: typeof input.enabled === 'boolean' ? input.enabled : DEFAULT_CONFIG.enabled,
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
 * 把 URL 路径规范化成 `prototype/` 下的相对路径。
 * 返回 null 表示这个请求不合法，调用方直接 404。
 */
function toPrototypeRelative(pathname) {
  let path_ = String(pathname ?? '')
  // 前缀本身（/plugins/dsh-whale-room/prototype）等价于目录根 → index.html
  if (path_ === PROTOTYPE_PREFIX) return 'index.html'
  // 不在 `prefix/` 下的路径（例如 `../` 被 URL 规范化后跑出前缀）直接拒绝，
  // 不能截出错位的相对路径继续往下走。
  if (!path_.startsWith(PROTOTYPE_PREFIX + '/')) return null
  let rel
  try {
    rel = decodeURIComponent(path_.slice(PROTOTYPE_PREFIX.length + 1))
  } catch {
    return null
  }
  // 目录默认页：/prototype/ 或 /prototype/xxx/ → index.html
  if (rel === '' || rel.endsWith('/')) rel += 'index.html'
  // 目录穿越 / 绝对路径 / 反斜杠 / 隐藏文件
  if (rel.includes('..') || rel.includes('\0') || rel.startsWith('/') || rel.startsWith('\\') || rel.startsWith('.')) {
    return null
  }
  return rel
}

/**
 * 服务 `prototype/` 下的静态文件（原型页面、ES module、three.js、场景页面）。
 *
 * 全部 `no-store`：插件以 `link:` 方式装进 profile 时，改完原型文件刷新即可生效，
 * 不能被浏览器缓存住旧版本。
 */
async function handlePrototype(req, res, url, connection = null) {
  if (rejectUnadmitted(connection, req, res)) return
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { allow: 'GET, HEAD' }).end()
    return
  }

  const rel = toPrototypeRelative(url?.pathname)
  if (rel === null) { res.writeHead(404).end(); return }

  const ext = path.extname(rel).toLowerCase()
  if (!ALLOWED_EXT.has(ext)) {
    res.writeHead(404).end()
    return
  }

  const file = path.join(PROTOTYPE_DIR, rel)
  // 双保险：解析后的路径必须仍在 prototype/ 下
  if (!file.startsWith(PROTOTYPE_DIR + path.sep)) {
    res.writeHead(404).end()
    return
  }

  try {
    const info = await stat(file)
    if (!info.isFile()) { res.writeHead(404).end(); return }

    const bytes = await readFile(file)
    res.writeHead(200, {
      'content-type': MIME[ext],
      'content-length': bytes.length,
      'x-content-type-options': 'nosniff',
      'cache-control': 'no-store',
    })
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
          path: PROTOTYPE_PREFIX,
          handler: (req, res) =>
            handlePrototype(req, res, new URL(req.url || '/', 'http://dsh.local'), connection),
        }),
        'dsh-whale-room: prototype route',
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
  PROTOTYPE_PREFIX,
  CONFIG_PATH,
  PROTOTYPE_DIR,
  toPrototypeRelative,
  handleConfig,
  handlePrototype,
  resolveWebServer,
  normalizeConfig,
}