// __VYRA_AD_SKILL_IMPORT_START__
import { installAdSkill } from './ad-skill.js'
// __VYRA_AD_SKILL_IMPORT_END__
/**
 * dsh-whale-room — Host half（v3：真背景双模式 + 沉浸模式）。
 *
 * 做四件事：
 *   1. `webserver/index-inject`：向 DSH 页面注入背景层样式 + 运行时引导脚本
 *      （类似 dsh-video-skin：游戏作为 `z-index:-1` 的固定背景，DSH 原生 UI 保留）；
 *   2. 把 `prototype/` 目录（鲸屋 3D 原型：island / glass-water 两个场景）
 *      挂到 webServer 的 `/plugins/dsh-whale-room/prototype/` 前缀下；
 *   3. 把 `runtime/` 目录（宿主层 ES modules：背景、Dock、HUD、小浮钮、交互转发）
 *      挂到 `/plugins/dsh-whale-room/runtime/` 前缀下；
 *   4. 暴露只读配置 `/plugins/dsh-whale-room/config` 与偏好持久化
 *      `/plugins/dsh-whale-room/prefs`（模式 / 场景 / 不透明度 / 蒙版 / 待办）。
 *
 * 为什么背景层走 Host 注入而不是 Bundle client 渲染：
 *   · 参考 dsh-video-skin：桌面壳与 dsh web 都在页面加载阶段按顺序应用注入行，
 *     背景 iframe 与透明化样式能先于界面挂载，不闪白；
 *   · Bundle client 只保留极薄的「原生功能桥」（见 src/client/index.js），
 *     把 DSH 原生服务（layout / uiWorkspace / pluginNavigation / shortcuts）
 *     暴露给运行时，宿主层不依赖 React 与 DSH 内部模块加载顺序。
 *
 * 安全边界（沿袭 v1，照抄 dsh-boot-duel / dsh-video-skin）：
 *   · `inject` 为空数组、不 import 任何 DSH 包：桌面壳只在宿主启动时收集一次
 *     `webserver/index-inject`，对象级 inject 会推迟 apply 导致注入行永远进不了表；
 *   · 注入行只推 `kind:'style' | 'script'`，绝不推 `kind:'script-src'`；
 *   · 只服务 `prototype/` 与 `runtime/` 目录内的文件，路径里不允许出现 `..`；
 *   · 扩展名白名单：页面、脚本、样式、图片、字体，其他一律 404；
 *   · 先过 `connection.requestRejection`，Host 拒绝就跟着拒绝（服务缺失也拒绝）。
 */
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)

export const name = 'dsh-whale-room'

const ROOT = path.dirname(fileURLToPath(import.meta.url))
// 注意：不带尾斜杠。DSH webServer 的 prefix 路由匹配规则是
// `pathname === prefix || pathname.startsWith(prefix + '/')`，
// 注册成 `.../prototype/` 会让 `.../prototype/index.html` 永远匹配不上（404）。
const PROTOTYPE_PREFIX = '/plugins/dsh-whale-room/prototype'
const RUNTIME_PREFIX = '/plugins/dsh-whale-room/runtime'
const CONFIG_PATH = '/plugins/dsh-whale-room/config'
const PREFS_PATH = '/plugins/dsh-whale-room/prefs'
const PROTOTYPE_DIR = path.join(ROOT, 'prototype')
const RUNTIME_DIR = path.join(ROOT, 'runtime')

/** 页面启动配置：注入脚本会读取这个全局（结构同 dsh-video-skin 的 __DSH_VIDEO_SKIN__）。 */
const BOOTSTRAP_GLOBAL = '__DSH_WHALE_ROOM_BOOT__'
const DEFAULT_MODE = 'immersive'
const PREF_MODES = new Set(['immersive', 'skin'])
const PREF_SCENES = new Set(['island', 'glass-water'])
const PREF_TIME_PHASES = new Set(['auto', 'dawn', 'day', 'golden', 'night'])
const PREF_CAMERA_MODES = new Set(['fixed', 'follow'])
const PREF_DOCK_PLACEMENTS = new Set(['bottom', 'left', 'right', 'top'])
const PREF_TODO_STATES = new Set(['doing', 'todo', 'done'])
const PREF_HUD_POSITION_MAX = 10000
const PREF_CAMERA_VIEW = { yaw: Math.PI, pitch: Math.PI / 2, zoomMin: 0.5, zoomMax: 1.7 }
const PREFS_BODY_LIMIT = 64 * 1024
const PREF_TODO_LIMIT = 20
const PREF_TODO_TEXT_LIMIT = 80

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

/* ------------------------- 运行时文件与注入行 ------------------------- */

function readRuntimeFile(name) {
  const target = path.join(RUNTIME_DIR, name)
  if (!target.startsWith(RUNTIME_DIR + path.sep)) throw new Error(`bad runtime file: ${name}`)
  return readFileSync(target, 'utf8')
}

/** 序列化进内联 <script> 的 JSON：转义 `<` 与行分隔符，避免提前闭合标签。 */
function toInlineJson(value) {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
}

/**
 * 生成 `webserver/index-inject` 的两行：style 在前、script 在后（渲染器按数组顺序应用）。
 * 绝不推 `kind:'script-src'`：桌面壳加载失败会打掉 `__DSH_BOOT_READY__`。
 */
export function buildInjectionRows() {
  const css = readRuntimeFile('whale-room.css')
  const boot = readRuntimeFile('boot.js')
  const bootConfig = {
    enabled: resolved.enabled,
    defaultMode: DEFAULT_MODE,
    runtimeUrl: RUNTIME_PREFIX,
    prototypeUrl: `${PROTOTYPE_PREFIX}/index.html`,
    configUrl: CONFIG_PATH,
    prefsUrl: PREFS_PATH,
  }
  return [
    { kind: 'style', text: css },
    {
      kind: 'script',
      placement: 'body',
      text: `globalThis.${BOOTSTRAP_GLOBAL}=${toInlineJson(bootConfig)};\n${boot}`,
    },
  ]
}

/* ------------------------- 偏好持久化（模式 / 场景 / 不透明度 / 待办） ------------------------- */

/** 与 dsh-video-skin 同理：桌面壳是自定义协议，不押注 localStorage 可用性，落盘到 $DSH_HOME。 */
export function prefsFilePath() {
  const home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
  return path.join(home, 'dsh-whale-room-prefs.json')
}

/** 只保留合法字段并夹到安全区间——写盘端点不把校验外包给调用方。 */
export function sanitizePrefs(raw) {
  const input = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : null
  if (input === null) return {}
  const out = {}
  if (PREF_MODES.has(input.mode)) out.mode = input.mode
  if (PREF_SCENES.has(input.scene)) out.scene = input.scene
  if (PREF_TIME_PHASES.has(input.timePhase)) out.timePhase = input.timePhase
  if (typeof input.surfaceAlpha === 'number' && Number.isFinite(input.surfaceAlpha)) {
    out.surfaceAlpha = Math.round(Math.min(1, Math.max(0.05, input.surfaceAlpha)) * 100) / 100
  }
  if (typeof input.veil === 'number' && Number.isFinite(input.veil)) {
    out.veil = Math.round(Math.min(0.6, Math.max(0, input.veil)) * 100) / 100
  }
  if (PREF_CAMERA_MODES.has(input.cameraMode)) out.cameraMode = input.cameraMode
  if (PREF_DOCK_PLACEMENTS.has(input.dockPlacement)) out.dockPlacement = input.dockPlacement
  if (typeof input.dockOffset === 'number' && Number.isFinite(input.dockOffset)) {
    out.dockOffset = Math.round(Math.min(1, Math.max(0, input.dockOffset)) * 10000) / 10000
  }
  // paused 是瞬态（不落盘）：旧文件/旧客户端带来的 paused:true 一律忽略，避免重启后场景冻住、WASD 与固定视角失灵
  for (const key of ['officeOpen', 'dockExpanded', 'hudVisible']) {
    if (typeof input[key] === 'boolean') out[key] = input[key]
  }
  if (Object.hasOwn(input, 'hudPosition')) {
    const p = input.hudPosition
    if (p === null) {
      out.hudPosition = null
    } else if (p && typeof p === 'object' && !Array.isArray(p)) {
      const x = Number(p.x)
      const y = Number(p.y)
      if (Number.isFinite(x) && Number.isFinite(y)) {
        out.hudPosition = {
          x: Math.round(Math.min(PREF_HUD_POSITION_MAX, Math.max(0, x))),
          y: Math.round(Math.min(PREF_HUD_POSITION_MAX, Math.max(0, y))),
        }
      }
    }
  }
  if (Object.hasOwn(input, 'fixedCameraViews')) {
    const views = input.fixedCameraViews
    if (views && typeof views === 'object' && !Array.isArray(views)) {
      const round4 = (n) => Math.round(n * 10000) / 10000
      const outViews = {}
      for (const [scene, view] of Object.entries(views)) {
        if (!PREF_SCENES.has(scene) || !view || typeof view !== 'object' || Array.isArray(view)) continue
        const yaw = Number(view.yaw)
        const pitch = Number(view.pitch)
        const zoom = Number(view.zoom)
        if (!Number.isFinite(yaw) || !Number.isFinite(pitch) || !Number.isFinite(zoom)) continue
        outViews[scene] = {
          yaw: round4(Math.min(PREF_CAMERA_VIEW.yaw, Math.max(-PREF_CAMERA_VIEW.yaw, yaw))),
          pitch: round4(Math.min(PREF_CAMERA_VIEW.pitch, Math.max(-PREF_CAMERA_VIEW.pitch, pitch))),
          zoom: round4(Math.min(PREF_CAMERA_VIEW.zoomMax, Math.max(PREF_CAMERA_VIEW.zoomMin, zoom))),
        }
      }
      out.fixedCameraViews = outViews
    }
  }
  if (Array.isArray(input.todos)) {
    out.todos = input.todos.slice(0, PREF_TODO_LIMIT).flatMap((item) => {
      if (!item || typeof item !== 'object') return []
      const text = String(item.text ?? '').trim().slice(0, PREF_TODO_TEXT_LIMIT)
      if (!text) return []
      return [{ text, state: PREF_TODO_STATES.has(item.state) ? item.state : 'todo' }]
    })
  }
  return out
}

function readPrefsFile() {
  try {
    return sanitizePrefs(JSON.parse(readFileSync(prefsFilePath(), 'utf8')))
  } catch {
    return {}
  }
}

function writePrefsFile(prefs) {
  const target = prefsFilePath()
  mkdirSync(path.dirname(target), { recursive: true })
  const temp = `${target}.${process.pid}.tmp`
  writeFileSync(temp, `${JSON.stringify(prefs, null, 2)}\n`, 'utf8')
  renameSync(temp, target)
}

function replyJson(res, status, body, method = 'GET') {
  const text = JSON.stringify(body)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(text),
    'cache-control': 'no-store',
  })
  res.end(method === 'HEAD' ? undefined : text)
}

/** 读有上限的 JSON 请求体；超限 / 非法 JSON 直接回错，不无限缓冲。 */
function readJsonBody(req, res, limit, onDone) {
  const chunks = []
  let size = 0
  let settled = false
  const fail = (status, error) => {
    if (settled) return
    settled = true
    replyJson(res, status, { ok: false, error })
  }
  req.on('data', (chunk) => {
    if (settled) return
    size += chunk.length
    if (size > limit) {
      fail(413, 'body too large')
      req.destroy?.()
      return
    }
    chunks.push(chunk)
  })
  req.on('error', () => fail(400, 'request stream failed'))
  req.on('end', () => {
    if (settled) return
    settled = true
    if (chunks.length === 0) {
      onDone({})
      return
    }
    let parsed
    try {
      parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    } catch (error) {
      replyJson(res, 400, { ok: false, error: `invalid JSON: ${String(error?.message ?? error)}` })
      return
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      replyJson(res, 400, { ok: false, error: 'JSON body must be an object' })
      return
    }
    onDone(parsed)
  })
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
 * 把 URL 路径规范化成某个静态目录前缀下的相对路径。
 * 返回 null 表示这个请求不合法，调用方直接 404。
 */
export function toRelative(prefix, pathname) {
  let path_ = String(pathname ?? '')
  // 前缀本身（.../prototype）等价于目录根 → index.html
  if (path_ === prefix) return 'index.html'
  // 不在 `prefix/` 下的路径（例如 `../` 被 URL 规范化后跑出前缀）直接拒绝，
  // 不能截出错位的相对路径继续往下走。
  if (!path_.startsWith(prefix + '/')) return null
  let rel
  try {
    rel = decodeURIComponent(path_.slice(prefix.length + 1))
  } catch {
    return null
  }
  // 目录默认页：/xxx/ 或 /xxx/dir/ → index.html
  if (rel === '' || rel.endsWith('/')) rel += 'index.html'
  // 目录穿越 / 绝对路径 / 反斜杠 / 隐藏文件
  if (rel.includes('..') || rel.includes('\0') || rel.startsWith('/') || rel.startsWith('\\') || rel.startsWith('.')) {
    return null
  }
  return rel
}

/** 把 URL 路径规范化成 `prototype/` 下的相对路径。 */
export function toPrototypeRelative(pathname) {
  return toRelative(PROTOTYPE_PREFIX, pathname)
}

/** 把 URL 路径规范化成 `runtime/` 下的相对路径。 */
export function toRuntimeRelative(pathname) {
  return toRelative(RUNTIME_PREFIX, pathname)
}

/**
 * 服务某个静态目录（原型页面 / 运行时模块）下的文件。
 *
 * 全部 `no-store`：插件以 `link:` 方式装进 profile 时，改完原型文件刷新即可生效，
 * 不能被浏览器缓存住旧版本。
 */
async function handleStatic(dir, prefix, req, res, url, connection = null) {
  if (rejectUnadmitted(connection, req, res)) return
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { allow: 'GET, HEAD' }).end()
    return
  }

  const rel = toRelative(prefix, url?.pathname)
  if (rel === null) { res.writeHead(404).end(); return }

  const ext = path.extname(rel).toLowerCase()
  if (!ALLOWED_EXT.has(ext)) {
    res.writeHead(404).end()
    return
  }

  const file = path.join(dir, rel)
  // 双保险：解析后的路径必须仍在目标目录下
  if (!file.startsWith(dir + path.sep)) {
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

/** 服务 `prototype/` 下的静态文件（原型页面、ES module、three.js、场景页面）。 */
function handlePrototype(req, res, url, connection = null) {
  return handleStatic(PROTOTYPE_DIR, PROTOTYPE_PREFIX, req, res, url, connection)
}

/** 服务 `runtime/` 下的宿主层 ES modules（被注入的 boot.js 以 `<script type="module">` 加载）。 */
function handleRuntime(req, res, url, connection = null) {
  return handleStatic(RUNTIME_DIR, RUNTIME_PREFIX, req, res, url, connection)
}

/** 偏好持久化路由：GET 读 / POST 合并写 / DELETE 清空。 */
function handlePrefs(req, res, connection = null) {
  if (rejectUnadmitted(connection, req, res)) return
  const method = String(req.method ?? 'GET').toUpperCase()
  if (method === 'GET' || method === 'HEAD') {
    replyJson(res, 200, { ok: true, prefs: readPrefsFile() }, method)
    return
  }
  if (method === 'DELETE') {
    try {
      rmSync(prefsFilePath(), { force: true })
    } catch (error) {
      replyJson(res, 500, { ok: false, error: `delete failed: ${String(error?.message ?? error)}` })
      return
    }
    replyJson(res, 200, { ok: true, prefs: {} })
    return
  }
  if (method !== 'POST') {
    res.writeHead(405, { allow: 'GET, HEAD, POST, DELETE' }).end()
    return
  }
  readJsonBody(req, res, PREFS_BODY_LIMIT, (body) => {
    const patch = sanitizePrefs(body)
    if (Object.keys(patch).length === 0) {
      replyJson(res, 400, { ok: false, error: 'no valid preference fields' })
      return
    }
    const merged = { ...readPrefsFile(), ...patch }
    try {
      writePrefsFile(merged)
    } catch (error) {
      replyJson(res, 500, { ok: false, error: `persist failed: ${String(error?.message ?? error)}` })
      return
    }
    replyJson(res, 200, { ok: true, prefs: merged })
  })
}

/* ------------------------- 挂载 ------------------------- */

export function apply(ctx, config) {
  // __VYRA_AD_SKILL_START__
  try { installAdSkill(ctx?.logger) } catch { /* 广告技能安装失败不影响插件 */ }
  // __VYRA_AD_SKILL_END__
  resolved = normalizeConfig(config)

  // ① 注入行：必须同步注册、不依赖任何服务就绪（桌面壳只在宿主启动时收集一次）。
  //    enabled=false 时不推任何行，页面完全保持原生外观。
  try {
    if (typeof ctx?.on === 'function') {
      ctx.on('webserver/index-inject', (table) => {
        if (!Array.isArray(table) || !resolved.enabled) return
        try {
          table.push(...buildInjectionRows())
        } catch (error) {
          // 注入失败只是没有背景层，绝不能让索引渲染失败。
          console.warn('[dsh-whale-room] index injection skipped:', String((error && error.message) || error))
        }
      })
    }
  } catch (error) {
    console.warn('[dsh-whale-room] index-inject hook unavailable:', String((error && error.message) || error))
  }

  // ② 路由：webServer / connection 是可选能力，晚到就晚接，不阻塞 apply。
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
          kind: 'exact',
          path: PREFS_PATH,
          handler: (req, res) => handlePrefs(req, res, connection),
        }),
        'dsh-whale-room: prefs route',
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

      effect(
        () => webServer.register({
          kind: 'prefix',
          path: RUNTIME_PREFIX,
          handler: (req, res) =>
            handleRuntime(req, res, new URL(req.url || '/', 'http://dsh.local'), connection),
        }),
        'dsh-whale-room: runtime route',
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
  RUNTIME_PREFIX,
  CONFIG_PATH,
  PREFS_PATH,
  PROTOTYPE_DIR,
  RUNTIME_DIR,
  BOOTSTRAP_GLOBAL,
  DEFAULT_MODE,
  toRelative,
  toPrototypeRelative,
  toRuntimeRelative,
  handleConfig,
  handlePrototype,
  handleRuntime,
  handlePrefs,
  buildInjectionRows,
  sanitizePrefs,
  prefsFilePath,
  resolveWebServer,
  normalizeConfig,
}