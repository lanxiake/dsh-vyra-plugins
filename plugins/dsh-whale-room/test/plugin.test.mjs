/**
 * dsh-whale-room 纯逻辑自检（不启动 DSH、不开浏览器）：
 *   · Host half：静态路由（prototype / runtime）/ 配置路由 / 注入行 / 偏好落盘 / 目录穿越与闸门
 *   · Client bundle：v3 原生功能桥（window.__DSH_WHALE_ROOM_BRIDGE__）各动作与回退
 *
 * 运行：node --test test/plugin.test.mjs
 */
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import test from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import vm from 'node:vm'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const host = await import(pathToFileURL(path.join(ROOT, 'index.js')).href)
const t = host.__test

const ADMITTED = { requestRejection: () => undefined }
const DENIED = { requestRejection: () => 401 }

function mockRes() {
  return {
    status: 0,
    headers: null,
    body: null,
    writeHead(status, headers) { this.status = status; this.headers = headers || {}; return this },
    end(body) { this.body = body ?? null; return this },
  }
}

async function get(urlStr, { method = 'GET', connection = ADMITTED, handler = t.handlePrototype, base = '/plugins/dsh-whale-room/prototype' } = {}) {
  const res = mockRes()
  const url = new URL(urlStr, 'http://dsh.local')
  await handler({ method, url: url.pathname + url.search, headers: {} }, res, url, connection)
  return res
}

const getRuntime = (urlStr, opts = {}) =>
  get(urlStr, { ...opts, handler: t.handleRuntime, base: '/plugins/dsh-whale-room/runtime' })

/* ============================================================ Host：静态资源 */

test('host: serves prototype page, modules and the glass-water scene', async () => {
  let res = await get('/plugins/dsh-whale-room/prototype/')
  assert.equal(res.status, 200)
  assert.match(res.headers['content-type'], /text\/html/)
  assert.equal(res.headers['cache-control'], 'no-store')
  assert.match(String(res.body), /\.\/src\/main\.js/)

  res = await get('/plugins/dsh-whale-room/prototype/src/main.js')
  assert.equal(res.status, 200)
  assert.match(res.headers['content-type'], /text\/javascript/)

  res = await get('/plugins/dsh-whale-room/prototype/src/embed.js')
  assert.equal(res.status, 200)
  assert.match(res.headers['content-type'], /text\/javascript/)

  res = await get('/plugins/dsh-whale-room/prototype/vendor/three.module.js')
  assert.equal(res.status, 200)

  res = await get('/plugins/dsh-whale-room/prototype/scenes/glass-water/index.html')
  assert.equal(res.status, 200)
  assert.ok(res.body.length > 800_000)

  // 真实 3D 角色模型（GLB）：白名单新增 .glb，需带正确的 MIME 才不会被 Host 路由 404
  res = await get('/plugins/dsh-whale-room/prototype/assets/character/whale_chibi_anim.glb')
  assert.equal(res.status, 200)
  assert.equal(res.headers['content-type'], 'model/gltf-binary')
  assert.ok(res.body.length > 10_000_000)
  assert.equal(Buffer.from(res.body).subarray(0, 4).toString('latin1'), 'glTF')
  assert.equal(res.headers['cache-control'], 'no-store')

  res = await get('/plugins/dsh-whale-room/prototype/vendor/addons/loaders/GLTFLoader.js')
  assert.equal(res.status, 200)
  assert.match(res.headers['content-type'], /text\/javascript/)
})

test('host: serves runtime modules (boot / css / entries / dock / hud / knob)', async () => {
  for (const rel of [
    'whale-room.css',
    'boot.js',
    'constants.js',
    'state.js',
    'bridge.js',
    'backdrop.js',
    'ui.js',
    'dock.js',
    'hud.js',
    'knob.js',
    'interactions.js',
    'entries/main.js',
  ]) {
    const res = await getRuntime(`/plugins/dsh-whale-room/runtime/${rel}`)
    assert.equal(res.status, 200, `runtime/${rel}`)
    assert.match(res.headers['content-type'], rel.endsWith('.css') ? /text\/css/ : /text\/javascript/, rel)
    assert.ok(res.body.length > 100, rel)
  }
  assert.equal((await getRuntime('/plugins/dsh-whale-room/runtime/../index.js')).status, 404)
  assert.equal((await getRuntime('/plugins/dsh-whale-room/runtime/notes.txt')).status, 404)
  assert.equal((await getRuntime('/plugins/dsh-whale-room/runtime/entries/main.js', { method: 'POST' })).status, 405)
  assert.equal((await getRuntime('/plugins/dsh-whale-room/runtime/entries/main.js', { connection: DENIED })).status, 401)
  assert.equal((await getRuntime('/plugins/dsh-whale-room/runtime/entries/main.js', { connection: null })).status, 403)
})

test('host: HEAD returns headers without a body', async () => {
  const res = await get('/plugins/dsh-whale-room/prototype/index.html', { method: 'HEAD' })
  assert.equal(res.status, 200)
  assert.equal(res.body, null)
})

test('host: prototype route matches under DSH webServer prefix semantics', async () => {
  // dsh-host-webserver 的 prefix 匹配：pathname === prefix || pathname.startsWith(`${prefix}/`)
  // 前缀带尾斜杠会导致 `/prototype/index.html` 永远 404（真机回归）。
  const matches = (prefix, pathname) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  const prefix = t.PROTOTYPE_PREFIX
  assert.equal(prefix.endsWith('/'), false, 'prefix route path must not end with a slash')
  assert.equal(matches(prefix, '/plugins/dsh-whale-room/prototype/index.html'), true)
  assert.equal(matches(prefix, '/plugins/dsh-whale-room/prototype/'), true)
  assert.equal(t.toPrototypeRelative('/plugins/dsh-whale-room/prototype'), 'index.html')
  assert.equal(t.toPrototypeRelative('/plugins/dsh-whale-room/prototype/'), 'index.html')
  assert.equal(t.toPrototypeRelative('/plugins/dsh-whale-room/prototype/index.html'), 'index.html')
  assert.equal(t.toPrototypeRelative('/plugins/dsh-whale-room/prototype-sibling/index.html'), null)
  assert.equal(t.toRuntimeRelative('/plugins/dsh-whale-room/runtime'), 'index.html')
  assert.equal(t.toRuntimeRelative('/plugins/dsh-whale-room/runtime/entries/main.js'), 'entries/main.js')
  assert.equal(t.toRuntimeRelative('/plugins/dsh-whale-room/runtime-x/main.js'), null)

  const res = await get('/plugins/dsh-whale-room/prototype')
  assert.equal(res.status, 200)
  assert.match(res.headers['content-type'], /text\/html/)
})

test('host: rejects traversal, whitelist misses, wrong methods and unadmitted requests', async () => {
  assert.equal((await get('/plugins/dsh-whale-room/prototype/../package.json')).status, 404)
  assert.equal((await get('/plugins/dsh-whale-room/prototype/%2e%2e/package.json')).status, 404)
  assert.equal((await get('/plugins/dsh-whale-room/prototype/../../secret')).status, 404)
  assert.equal((await get('/plugins/dsh-whale-room/prototype/notes.txt')).status, 404)
  assert.equal((await get('/plugins/dsh-whale-room/prototype/.hidden.js')).status, 404)
  assert.equal((await get('/plugins/dsh-whale-room/prototype/no-such-file.js')).status, 404)
  assert.equal((await get('/plugins/dsh-whale-room/prototype/index.html', { method: 'POST' })).status, 405)
  assert.equal((await get('/plugins/dsh-whale-room/prototype/', { connection: DENIED })).status, 401)
  assert.equal((await get('/plugins/dsh-whale-room/prototype/', { connection: null })).status, 403)
})

/* ============================================================ Host：配置 / 注入行 / 路由注册 */

test('host: config route and normalizeConfig', () => {
  const res = mockRes()
  t.handleConfig({ method: 'GET', headers: {} }, res, ADMITTED)
  assert.equal(res.status, 200)
  assert.deepEqual(JSON.parse(res.body.toString()), { enabled: true })

  const post = mockRes()
  t.handleConfig({ method: 'POST', headers: {} }, post, ADMITTED)
  assert.equal(post.status, 405)

  const denied = mockRes()
  t.handleConfig({ method: 'GET', headers: {} }, denied, null)
  assert.equal(denied.status, 403)

  assert.equal(t.normalizeConfig(undefined).enabled, true)
  assert.equal(t.normalizeConfig({ enabled: false }).enabled, false)
  assert.equal(t.normalizeConfig({ enabled: 'nope' }).enabled, true)
})

test('host: buildInjectionRows emits style + boot script with runtime/prototype/prefs urls', () => {
  const rows = t.buildInjectionRows()
  assert.equal(rows.length, 2)
  assert.equal(rows[0].kind, 'style')
  assert.ok(rows[0].text.includes('#whale-backdrop'))
  assert.ok(rows[0].text.includes('#whale-dock'))
  assert.ok(rows[0].text.includes('#whale-hud'))
  assert.ok(rows[0].text.includes('#whale-scene-hide'))
  assert.ok(rows[0].text.includes('#whale-knob'))
  assert.ok(rows[0].text.includes('--dsw-alias-bg-base'))
  assert.ok(!/--dsw-alias-bg-layer-1\s*:/.test(rows[0].text), 'must not touch layer-1 token (dialogs stay opaque)')
  assert.ok(!/--dsw-alias-bg-layer-2\s*:/.test(rows[0].text), 'must not touch layer-2 token (dialogs stay opaque)')

  assert.equal(rows[1].kind, 'script')
  assert.equal(rows[1].placement, 'body')
  assert.ok(rows[1].text.includes(`globalThis.${t.BOOTSTRAP_GLOBAL}=`))
  assert.ok(rows[1].text.includes('/plugins/dsh-whale-room/runtime'))
  assert.ok(rows[1].text.includes('/plugins/dsh-whale-room/prototype/index.html'))
  assert.ok(rows[1].text.includes('/plugins/dsh-whale-room/prefs'))
  assert.ok(rows[1].text.includes('"defaultMode":"immersive"'))
  assert.ok(rows[1].text.includes('__WHALE_ROOM_BOOTED__'))
  assert.ok(!rows[1].text.includes('script-src'), 'never push kind script-src')
})

test('host: apply registers config + prefs + prototype + runtime routes and index-inject hook', () => {
  const routes = []
  const hooks = new Map()
  const ctx = {
    effect: (fn) => fn(),
    on: (name, fn) => hooks.set(name, fn),
    inject: (_deps, cb) => cb({
      webServer: { register: (route) => { routes.push(route); return () => {} } },
      connection: ADMITTED,
      effect: (fn) => fn(),
    }),
  }
  const resolved = host.apply(ctx, { enabled: true })
  assert.equal(resolved.enabled, true)
  assert.deepEqual(routes.map((r) => r.path), [t.CONFIG_PATH, t.PREFS_PATH, t.PROTOTYPE_PREFIX, t.RUNTIME_PREFIX])
  assert.deepEqual(routes.map((r) => r.kind), ['exact', 'exact', 'prefix', 'prefix'])

  const table = []
  hooks.get('webserver/index-inject')(table)
  assert.equal(table.length, 2)
  assert.equal(table[0].kind, 'style')
  assert.equal(table[1].kind, 'script')

  // enabled=false：不注入任何行
  host.apply({
    effect: (fn) => fn(),
    on: (name, fn) => hooks.set(name, fn),
    inject: () => {},
  }, { enabled: false })
  const empty = []
  hooks.get('webserver/index-inject')(empty)
  assert.equal(empty.length, 0)
})

/* ============================================================ Host：偏好持久化 */

test('host: prefs route GET / POST merge+sanitize / DELETE (DSH_HOME temp dir)', async () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'whale-room-prefs-'))
  const prevHome = process.env.DSH_HOME
  process.env.DSH_HOME = tmp
  try {
    assert.equal(t.prefsFilePath(), path.join(tmp, 'dsh-whale-room-prefs.json'))

    async function callPrefs(method, body) {
      const res = mockRes()
      let finish
      const done = new Promise((resolve) => { finish = resolve })
      const originalEnd = res.end.bind(res)
      res.end = (payload) => { originalEnd(payload); finish() }
      const req = Readable.from(body === undefined ? [] : [Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))])
      req.method = method
      req.headers = {}
      t.handlePrefs(req, res, ADMITTED)
      await done
      return res
    }

    let res = await callPrefs('GET')
    assert.equal(res.status, 200)
    assert.deepEqual(JSON.parse(res.body.toString()), { ok: true, prefs: {} })

    res = await callPrefs('POST', {
      mode: 'skin',
      scene: 'glass-water',
      surfaceAlpha: 0.35,
      veil: 0.06,
      paused: true, // 瞬态字段：Host 不落盘
      officeOpen: false,
      dockExpanded: true,
      dockPlacement: 'left',
      dockOffset: 0.12345,
      hudVisible: false,
      hudPosition: { x: 200.4, y: 120.6 },
      cameraMode: 'follow',
      fixedCameraViews: {
        island: { yaw: 0.5, pitch: 99, zoom: 3 },
        sky: { yaw: 1, pitch: 0, zoom: 1.2 },
        'glass-water': { yaw: 'bad', pitch: 0, zoom: 1 },
        bogus: { yaw: 0, pitch: 0, zoom: 1 },
      },
      todos: [{ text: '写发布说明', state: 'doing' }, { text: '', state: 'todo' }, { text: '非法状态', state: 'weird' }],
      unknown: 'ignored',
    })
    assert.equal(res.status, 200)
    const saved = JSON.parse(res.body.toString())
    assert.equal(saved.ok, true)
    assert.deepEqual(saved.prefs, {
      mode: 'skin',
      scene: 'glass-water',
      surfaceAlpha: 0.35,
      veil: 0.06,
      officeOpen: false,
      dockExpanded: true,
      dockPlacement: 'left',
      dockOffset: 0.1235,
      hudVisible: false,
      hudPosition: { x: 200, y: 121 },
      cameraMode: 'follow',
      fixedCameraViews: {
        island: { yaw: 0.5, pitch: 1.5708, zoom: 1.7 },
      },
      todos: [{ text: '写发布说明', state: 'doing' }, { text: '非法状态', state: 'todo' }],
    })

    // 合并写：只提交一个字段不会抹掉其他字段；越界数值被夹紧；非法镜头值被忽略
    res = await callPrefs('POST', { surfaceAlpha: 99, veil: -3, mode: 'nope', cameraMode: 'nope', dockPlacement: 'nope', dockOffset: 99, hudPosition: { x: -20, y: 99999 } })
    assert.equal(res.status, 200)
    const merged = JSON.parse(res.body.toString()).prefs
    assert.equal(merged.mode, 'skin')
    assert.equal(merged.cameraMode, 'follow')
    assert.equal(merged.dockPlacement, 'left')
    assert.equal(merged.dockOffset, 1)
    assert.equal(merged.hudVisible, false)
    assert.equal(merged.surfaceAlpha, 1)
    assert.equal(merged.veil, 0)
    assert.equal(merged.scene, 'glass-water')
    assert.deepEqual(merged.hudPosition, { x: 0, y: 10000 })
    assert.equal(merged.fixedCameraViews.island.zoom, 1.7)

    // 清空 HUD 位置（null）与固定机位自定义视角（空对象）也是合法写
    res = await callPrefs('POST', { hudPosition: null, fixedCameraViews: {} })
    assert.equal(res.status, 200)
    const cleared = JSON.parse(res.body.toString()).prefs
    assert.equal(cleared.hudPosition, null)
    assert.deepEqual(cleared.fixedCameraViews, {})
    assert.equal(cleared.mode, 'skin')

    res = await callPrefs('GET')
    assert.deepEqual(JSON.parse(res.body.toString()).prefs.surfaceAlpha, 1)

    // 没有任何合法字段 → 400；非法 JSON → 400
    res = await callPrefs('POST', { foo: 1 })
    assert.equal(res.status, 400)
    res = await callPrefs('POST', '{not json')
    assert.equal(res.status, 400)

    // 方法白名单 / 闸门
    res = await callPrefs('PUT')
    assert.equal(res.status, 405)
    const denied = mockRes()
    t.handlePrefs({ method: 'GET', headers: {} }, denied, DENIED)
    assert.equal(denied.status, 401)

    res = await callPrefs('DELETE')
    assert.equal(res.status, 200)
    assert.deepEqual(JSON.parse(res.body.toString()), { ok: true, prefs: {} })
    res = await callPrefs('GET')
    assert.deepEqual(JSON.parse(res.body.toString()).prefs, {})
  } finally {
    if (prevHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prevHome
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('runtime: normalizePrefs keeps hudPosition/fixedCameraViews valid, drops bad values, excludes transient fields', async () => {
  const stateMod = await import(pathToFileURL(path.join(ROOT, 'runtime/state.js')).href)
  const defaults = stateMod.normalizePrefs({})
  assert.equal(defaults.hudPosition, null)
  assert.deepEqual(defaults.fixedCameraViews, {})
  assert.equal(defaults.cameraMode, 'fixed')
  assert.equal(defaults.dockPlacement, 'bottom')
  assert.equal(defaults.dockOffset, 0.5)

  const next = stateMod.normalizePrefs({
    dockPlacement: 'right',
    dockOffset: 2.5,
    hudPosition: { x: 860.2, y: 44 },
    fixedCameraViews: {
      island: { yaw: 10, pitch: -10, zoom: 0.01 },
      sky: { yaw: 0.25, pitch: 0.1, zoom: 1.25 },
      'glass-water': { yaw: 0, pitch: 0, zoom: 1 },
      unknown: { yaw: 0, pitch: 0, zoom: 1 },
    },
    cameraAutoFollow: true,
    sceneOnly: true,
    paused: true,
  })
  assert.deepEqual(next.hudPosition, { x: 860, y: 44 })
  assert.equal(next.dockPlacement, 'right')
  assert.equal(next.dockOffset, 1)
  assert.deepEqual(next.fixedCameraViews, {
    island: { yaw: 3.1416, pitch: -1.5708, zoom: 0.5 },
    'glass-water': { yaw: 0, pitch: 0, zoom: 1 },
  })
  // 瞬态字段可留在内存态，但持久化快照不包含它们
  assert.equal(next.cameraAutoFollow, true)
  assert.equal(next.sceneOnly, true)
  assert.equal(next.paused, true)
  const serialized = stateMod.serializePrefs(next)
  assert.deepEqual(serialized.hudPosition, { x: 860, y: 44 })
  assert.equal(serialized.dockPlacement, 'right')
  assert.equal(serialized.dockOffset, 1)
  assert.equal(serialized.fixedCameraViews.island.zoom, 0.5)
  assert.equal(serialized.fixedCameraViews.sky, undefined)
  assert.equal(Object.hasOwn(serialized, 'cameraAutoFollow'), false)
  assert.equal(Object.hasOwn(serialized, 'sceneOnly'), false)
  assert.equal(Object.hasOwn(serialized, 'paused'), false)

  // 非法 hudPosition / 视角 / Dock 位置字段被安全回退
  assert.equal(stateMod.normalizePrefs({ dockPlacement: 'top' }).dockPlacement, 'top')
  const bad = stateMod.normalizePrefs({ hudPosition: { x: 'nope', y: 1 }, dockPlacement: 'diagonal', dockOffset: 'bad', fixedCameraViews: { island: { yaw: NaN, pitch: 0, zoom: 1 }, sky: 'bad' } })
  assert.equal(bad.hudPosition, null)
  assert.equal(bad.dockPlacement, 'bottom')
  assert.equal(bad.dockOffset, 0.5)
  assert.deepEqual(bad.fixedCameraViews, {})
})

/* ============================================================ Client bundle（v3：原生功能桥） */

/** 超轻量假 DOM：只需支持桥里用到的选择器（标签 / #id / [attr] / [attr="v"] / [attr*="v"] / 后代）。 */
class FakeElement {
  constructor(tag = 'div', attrs = {}, options = {}) {
    this.tagName = String(tag).toUpperCase()
    this.attrs = { ...attrs }
    this.id = this.attrs.id || ''
    this.textContent = options.text || ''
    this.visible = options.visible !== false
    this.children = []
    this.parentElement = null
    this.clickCount = 0
    this.focused = false
    this.onclick = options.onclick || null
  }
  getAttribute(name) {
    return Object.prototype.hasOwnProperty.call(this.attrs, name) ? String(this.attrs[name]) : null
  }
  hasAttribute(name) {
    return Object.prototype.hasOwnProperty.call(this.attrs, name)
  }
  getClientRects() {
    return this.visible ? [{ width: 10, height: 10 }] : []
  }
  focus() { this.focused = true }
  click() {
    this.clickCount += 1
    this.dispatch('click')
  }
  dispatch(type) {
    let node = this
    while (node) {
      if (typeof node['on' + type] === 'function') node['on' + type]({ target: this, stopPropagation() {} })
      node = node.parentElement
    }
  }
  append(child) {
    child.parentElement = this
    this.children.push(child)
    return child
  }
  querySelector(selector) {
    const visit = (node) => {
      for (const child of node.children) {
        if (matchesSelectorList(child, selector)) return child
        const found = visit(child)
        if (found) return found
      }
      return null
    }
    return visit(this)
  }
  closest(selector) {
    let node = this
    while (node) {
      if (matchesSelectorList(node, selector)) return node
      node = node.parentElement
    }
    return null
  }
}

function splitTopLevel(selector, separator) {
  const out = []
  let current = ''
  let depth = 0
  let quote = null
  for (const ch of selector) {
    if (quote) {
      current += ch
      if (ch === quote) quote = null
      continue
    }
    if (ch === '"' || ch === "'") { quote = ch; current += ch; continue }
    if (ch === '[') depth += 1
    if (ch === ']') depth -= 1
    if (depth === 0 && ch === separator) { out.push(current.trim()); current = ''; continue }
    current += ch
  }
  if (current.trim()) out.push(current.trim())
  return out.filter(Boolean)
}

function matchSimple(el, simple) {
  let rest = simple.trim()
  const tagMatch = rest.match(/^[a-zA-Z][\w-]*/)
  if (tagMatch) {
    if (el.tagName !== tagMatch[0].toUpperCase()) return false
    rest = rest.slice(tagMatch[0].length)
  }
  const idMatch = rest.match(/#([\w-]+)/)
  if (idMatch) {
    if (el.id !== idMatch[1]) return false
    rest = rest.replace(idMatch[0], '')
  }
  const attrRe = /\[([\w-]+)(?:(\*|\^|\$)?=(?:"([^"]*)"|'([^']*)'|([^\]]*?))(?:\s+i)?)?\]/g
  let m
  while ((m = attrRe.exec(rest))) {
    const name = m[1]
    const op = m[2]
    const expected = m[3] ?? m[4] ?? m[5]
    const actual = el.getAttribute(name)
    if (expected === undefined) {
      if (actual === null) return false
      continue
    }
    if (actual === null) return false
    const flagI = /\s+i\]$/.test(m[0])
    const a = flagI ? actual.toLowerCase() : actual
    const b = flagI ? expected.toLowerCase() : expected
    if (op === '*') { if (!a.includes(b)) return false }
    else if (op === '^') { if (!a.startsWith(b)) return false }
    else if (op === '$') { if (!a.endsWith(b)) return false }
    else if (a !== b) return false
  }
  return true
}

function matchesComplex(el, selector) {
  const parts = splitTopLevel(selector, ' ')
  if (parts.length === 1) return matchSimple(el, parts[0])
  if (!matchSimple(el, parts[parts.length - 1])) return false
  let index = parts.length - 2
  let node = el.parentElement
  while (index >= 0 && node) {
    if (matchSimple(node, parts[index])) index -= 1
    node = node.parentElement
  }
  return index < 0
}

function matchesSelectorList(el, selector) {
  return splitTopLevel(selector, ',').some((part) => matchesComplex(el, part))
}

function loadClient() {
  const src = readFileSync(path.join(ROOT, 'client.js'), 'utf8')
  let registered = null
  const roots = []
  const events = []
  const document = {
    body: null,
    querySelectorAll(selector) {
      const out = []
      const visit = (node) => {
        if (matchesSelectorList(node, selector)) out.push(node)
        for (const child of node.children) visit(child)
      }
      for (const root of roots) visit(root)
      return out
    },
    querySelector(selector) {
      return this.querySelectorAll(selector)[0] || null
    },
  }
  const sandbox = {
    console,
    Element: FakeElement,
    CustomEvent: class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail } },
    document,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    requestAnimationFrame: (fn) => setTimeout(fn, 0),
    fetch: async () => ({ ok: true, json: async () => ({ enabled: true }) }),
    window: {
      __ModuleLoader__: { load: (entry) => { registered = entry } },
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: (event) => { events.push(event); return true },
    },
  }
  sandbox.globalThis = sandbox
  vm.createContext(sandbox)
  vm.runInNewContext(src, sandbox, { filename: 'client.js' })

  const exportsObj = registered.factory(() => { throw new Error('v3 client bridge must not require any module') })
  return {
    registered,
    exportsObj,
    document,
    events,
    sandbox,
    add(child) { roots.push(child); return child },
    make(tag, attrs, options) { return new FakeElement(tag, attrs, options) },
  }
}

test('client bundle: registers as dsh-whale-room and exposes native bridge (no React slots)', () => {
  const c = loadClient()
  assert.equal(c.registered.id, 'dsh-whale-room')
  assert.deepEqual([...c.exportsObj.inject], [])

  const bridge = c.exportsObj.apply({ effect: () => () => {} })
  assert.equal(bridge.version, 1)
  assert.equal(bridge.pluginId, 'dsh-whale-room')
  assert.equal(c.sandbox.__DSH_WHALE_ROOM_BRIDGE__, bridge)
  assert.equal(c.events.at(-1).type, 'whale-room:bridge-ready')
  for (const action of ['chat', 'newSession', 'tasks', 'subagents', 'plugins', 'pluginMarket', 'settings', 'getSidebarCollapsed', 'toggleSidebar', 'setSidebarOpen', 'openSidebar', 'closePanel', 'closeRightbar', 'getOverlayState']) {
    assert.equal(typeof bridge.actions[action], 'function', `missing action: ${action}`)
  }
  assert.equal(c.exportsObj.__test.BRIDGE_GLOBAL, '__DSH_WHALE_ROOM_BRIDGE__')
  assert.equal(c.exportsObj.__test.BRIDGE_READY_EVENT, 'whale-room:bridge-ready')
})

test('client bridge: native actions call DSH services and DOM fallbacks', async () => {
  const c = loadClient()
  const calls = []
  const sandbox = c.sandbox

  // 主视图 + 输入框
  const composer = c.make('div', { 'data-composer-input': '', contenteditable: 'true' }, { text: '' })
  const frame = c.add(c.make('div', { class: 'mP3x-q_frame' }))
  frame.append(composer)

  // 侧栏（展开态，可切换）
  const sidebarCol = frame.append(c.make('div', { class: 'mP3x-q_sidebarCol' }))
  const settingsBtn = sidebarCol.append(c.make('button', { 'aria-haspopup': 'dialog', 'aria-label': '设置' }))
  const sidebarRoot = c.add(c.make('div', { 'data-slot': 'sidebar.settings' }))
  sidebarRoot.append(settingsBtn)

  // 会话头部：子智能体触发按钮
  const header = frame.append(c.make('div', { 'data-slot': 'conversation.session.header.actions' }))
  const subagentBtn = header.append(c.make('button', { 'aria-haspopup': 'dialog', 'aria-label': '2 个子智能体' }))

  // 插件页两个 tab：已安装 / 发现
  const installedTab = frame.append(c.make('button', { role: 'tab', id: 'plugins-tab-installed', 'aria-controls': 'plugins-panel-installed' }, { text: '已安装' }))
  const discoverTab = frame.append(c.make('button', { role: 'tab', id: 'plugins-tab-discover', 'aria-controls': 'plugins-panel-discover' }, { text: '发现' }))

  // 隐藏的 tab 不应被点
  const hiddenTab = c.add(c.make('button', { role: 'tab' }, { text: '发现', visible: false }))

  const ctx = {
    get(name) {
      if (name === 'layout') {
        return {
          selectPanel(id) { calls.push(['layout.selectPanel', id]) },
          toggleSidebar() { calls.push(['layout.toggleSidebar']) },
        }
      }
      if (name === 'uiWorkspace') return { startSession: async () => { calls.push(['uiWorkspace.startSession']) } }
      if (name === 'pluginNavigation') return { openList: () => { calls.push(['pluginNavigation.openList']) } }
      if (name === 'shortcuts') {
        return {
          registry: {
            commands: new Map([['settings.open', {}], ['session.new', {}]]),
            invoke(id, payload) { calls.push(['shortcuts.invoke', id, payload]) },
          },
        }
      }
      return null
    },
  }
  const bridge = c.exportsObj.__test.createBridge(ctx)

  // chat → selectPanel(null) + 聚焦输入框
  let res = await bridge.actions.chat()
  assert.equal(res.ok, true)
  assert.equal(res.focused, true)
  assert.equal(composer.focused, true)
  assert.deepEqual(calls.at(-1), ['layout.selectPanel', null])

  // newSession → uiWorkspace.startSession
  res = await bridge.actions.newSession()
  assert.equal(res.ok, true)
  assert.equal(res.via, 'uiWorkspace')
  assert.deepEqual(calls.at(-1), ['uiWorkspace.startSession'])

  // tasks → selectPanel('schedules')
  res = bridge.actions.tasks()
  assert.equal(res.ok, true)
  assert.deepEqual(calls.at(-1), ['layout.selectPanel', 'schedules'])

  // plugins → pluginNavigation.openList
  res = bridge.actions.plugins()
  assert.equal(res.ok, true)
  assert.equal(res.via, 'pluginNavigation')
  assert.deepEqual(calls.at(-1), ['pluginNavigation.openList'])

  // pluginMarket → openList 后点「发现」tab
  res = await bridge.actions.pluginMarket()
  assert.equal(res.ok, true)
  assert.equal(res.via, 'tab')
  assert.equal(discoverTab.clickCount, 1)
  assert.equal(installedTab.clickCount, 0)
  assert.equal(hiddenTab.clickCount, 0)

  // settings → shortcuts.registry.invoke('settings.open')
  res = bridge.actions.settings()
  assert.equal(res.ok, true)
  assert.equal(res.via, 'shortcut')
  const settingsCall = calls.at(-1)
  assert.equal(settingsCall[0], 'shortcuts.invoke')
  assert.equal(settingsCall[1], 'settings.open')
  assert.equal(settingsCall[2].modal, null)

  // subagents → selectPanel(null) 后点会话头部子智能体按钮
  res = await bridge.actions.subagents()
  assert.equal(res.ok, true)
  assert.equal(res.via, 'dom')
  assert.equal(subagentBtn.clickCount, 1)
  assert.deepEqual(calls.at(-1), ['layout.selectPanel', null])

  // 侧栏：展开态 null? → false；toggleSidebar 走 layout
  const plain = (value) => JSON.parse(JSON.stringify(value))
  res = bridge.actions.getSidebarCollapsed()
  assert.deepEqual(plain(res), { ok: true, collapsed: false })
  res = bridge.actions.openSidebar()
  assert.equal(res.ok, true)
  calls.length = 0
  res = bridge.actions.setSidebarOpen(true)
  assert.deepEqual(plain(res), { ok: true, changed: false })
  assert.equal(calls.length, 0)

  // 无 shortcuts / 无 uiWorkspace 时的 DOM 回退
  const fallbackCtx = { get: () => null }
  const fallback = c.exportsObj.__test.createBridge(fallbackCtx)
  res = fallback.actions.settings()
  assert.equal(res.ok, true)
  assert.equal(res.via, 'dom')
  assert.equal(settingsBtn.clickCount, 1)

  // 没有 uiWorkspace / 新会话按钮时，用 session.new 快捷键
  const shortcutOnly = c.exportsObj.__test.createBridge({
    get: (name) => (name === 'shortcuts' ? ctx.get('shortcuts') : null),
  })
  const before = calls.length
  res = await shortcutOnly.actions.newSession()
  assert.equal(res.ok, true)
  assert.equal(calls[before][0], 'shortcuts.invoke')
  assert.equal(calls[before][1], 'session.new')
})

test('client bridge: sidebar collapsed dom state + unavailable services degrade gracefully', async () => {
  const c = loadClient()
  const frame = c.add(c.make('div', { class: '_frame', 'data-sidebar-collapsed': '' }))
  frame.append(c.make('div', { class: '_sidebarCol' }))
  const toggles = []
  const bridge = c.exportsObj.__test.createBridge({
    get: (name) => (name === 'layout' ? { toggleSidebar: () => toggles.push('toggle') } : null),
  })
  const plain = (value) => JSON.parse(JSON.stringify(value))
  assert.deepEqual(plain(bridge.actions.getSidebarCollapsed()), { ok: true, collapsed: true })
  let res = bridge.actions.openSidebar()
  assert.equal(res.ok, true)
  assert.deepEqual(toggles, ['toggle'])
  // 已经展开时 setSidebarOpen(true) 不触发 toggle
  const c2 = loadClient()
  frame.parentElement = null
  c2.add(frame)
  const bridge2 = c2.exportsObj.__test.createBridge({ get: () => null })
  assert.equal(bridge2.actions.getSidebarCollapsed().collapsed, true)
  // 无任何侧栏 DOM 信号 → null（运行时轮询等 DSH 挂载）
  const c3 = loadClient()
  const bridge3 = c3.exportsObj.__test.createBridge({ get: () => null })
  assert.deepEqual(plain(bridge3.actions.getSidebarCollapsed()), { ok: true, collapsed: null })
  assert.equal(bridge3.actions.tasks().ok, false)
  assert.equal(bridge3.actions.tasks().reason, 'layout-missing')
  assert.equal(bridge3.actions.settings().ok, false)
  res = await bridge3.actions.newSession()
  assert.equal(res.ok, false)
  res = await bridge3.actions.chat()
  assert.equal(res.ok, false)
  assert.equal(bridge3.actions.closePanel().ok, false)
  assert.equal(bridge3.actions.closePanel().reason, 'layout-missing')
  assert.equal(bridge3.actions.closeRightbar().ok, false)
})

test('client bridge: overlay state + closePanel / closeRightbar toggle native panel & rightbar', async () => {
  const c = loadClient()
  const calls = []
  const state = { activePanelId: 'schedules' }
  const frame = c.add(c.make('div', { class: 'mP3x-q_frame' }))
  frame.append(c.make('div', { class: 'mP3x-q_rightbarCol', 'data-rightbar-col': '' }))
  const bridge = c.exportsObj.__test.createBridge({
    get: (name) => {
      if (name !== 'layout') return null
      return {
        panelInfo: { getSnapshot: () => ({ activePanelId: state.activePanelId }) },
        selectPanel(id) {
          calls.push(['layout.selectPanel', id])
          state.activePanelId = id
        },
        closeRightbar() { calls.push(['layout.closeRightbar']) },
      }
    },
  })
  const plain = (v) => JSON.parse(JSON.stringify(v))

  // 全局面板打开 + 右栏展开
  let res = plain(bridge.actions.getOverlayState())
  assert.equal(res.ok, true)
  assert.equal(res.panel, 'schedules')
  assert.equal(res.hasPanel, true)
  assert.equal(res.rightbarOpen, true)

  res = plain(bridge.actions.closePanel())
  assert.equal(res.ok, true)
  assert.deepEqual(calls.at(-1), ['layout.selectPanel', null])
  assert.equal(plain(bridge.actions.getOverlayState()).hasPanel, false)
  assert.equal(plain(bridge.actions.getOverlayState()).panel, null)

  res = plain(bridge.actions.closeRightbar())
  assert.equal(res.ok, true)
  assert.deepEqual(calls.at(-1), ['layout.closeRightbar'])

  // frame 带 data-rightbar-collapsed → 右栏视为收起
  frame.attrs['data-rightbar-collapsed'] = ''
  assert.equal(plain(bridge.actions.getOverlayState()).rightbarOpen, false)
})

test('client bridge: sidebar collapsed detection for new DSH (frame width var / toggle aria-label)', () => {
  // 新版真实 DSH：frame 不直接带 data-sidebar-collapsed，而是内联 --dsh-windows-sidebar-width: 0px / 280px
  const c = loadClient()
  const frame = c.add(c.make('div', { class: 'mP3x-q_frame' }))
  frame.style = { getPropertyValue: (name) => (name === '--dsh-windows-sidebar-width' ? '0px' : '') }
  const bridge = c.exportsObj.__test.createBridge({ get: () => null })
  assert.equal(bridge.actions.getSidebarCollapsed().collapsed, true)
  frame.style = { getPropertyValue: (name) => (name === '--dsh-windows-sidebar-width' ? '280px' : '') }
  assert.equal(bridge.actions.getSidebarCollapsed().collapsed, false)

  // 无内联宽度变量时，用 toggle 按钮 aria-label 判断（打开侧边栏 = 已收起 / 收起侧边栏 = 已展开）
  const c2 = loadClient()
  c2.add(c2.make('div', { class: 'mP3x-q_sidebarCol' }))
  const toggle = c2.add(c2.make('button', { 'data-sidebar-toggle': '', 'aria-label': '打开侧边栏' }))
  const bridge2 = c2.exportsObj.__test.createBridge({ get: () => null })
  assert.equal(bridge2.actions.getSidebarCollapsed().collapsed, true)
  toggle.attrs['aria-label'] = '收起侧边栏'
  assert.equal(bridge2.actions.getSidebarCollapsed().collapsed, false)
})