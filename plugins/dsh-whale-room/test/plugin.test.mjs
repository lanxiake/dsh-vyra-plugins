/**
 * dsh-whale-room 纯逻辑自检（不启动 DSH、不开浏览器）：
 *   · Host half：静态路由 / 配置路由 / 目录穿越与闸门
 *   · Client bundle：__ModuleLoader__ 注册、shell.overlay 条目、退出/重进/禁用
 *
 * 运行：node --test test/plugin.test.mjs
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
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

async function get(urlStr, { method = 'GET', connection = ADMITTED } = {}) {
  const res = mockRes()
  const url = new URL(urlStr, 'http://dsh.local')
  await t.handlePrototype({ method, url: url.pathname + url.search, headers: {} }, res, url, connection)
  return res
}

test('host: serves prototype page, modules and the glass-water scene', async () => {
  let res = await get('/plugins/dsh-whale-room/prototype/')
  assert.equal(res.status, 200)
  assert.match(res.headers['content-type'], /text\/html/)
  assert.equal(res.headers['cache-control'], 'no-store')
  assert.match(String(res.body), /\.\/src\/main\.js/)

  res = await get('/plugins/dsh-whale-room/prototype/src/main.js')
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

test('host: config route and normalizeConfig', () => {
  const res = mockRes()
  t.handleConfig({ method: 'GET', headers: {} }, res, ADMITTED)
  assert.equal(res.status, 200)
  assert.deepEqual(JSON.parse(res.body.toString()), { enabled: true })

  const post = mockRes()
  t.handleConfig({ method: 'POST', headers: {} }, post, ADMITTED)
  assert.equal(post.status, 405)

  assert.equal(t.normalizeConfig(undefined).enabled, true)
  assert.equal(t.normalizeConfig({ enabled: false }).enabled, false)
  assert.equal(t.normalizeConfig({ enabled: 'nope' }).enabled, true)
})

test('host: apply registers config + prototype routes', () => {
  const routes = []
  const ctx = {
    effect: (fn) => fn(),
    inject: (_deps, cb) => cb({
      webServer: { register: (route) => { routes.push(route); return () => {} } },
      connection: ADMITTED,
      effect: (fn) => fn(),
    }),
  }
  const resolved = host.apply(ctx, { enabled: true })
  assert.equal(resolved.enabled, true)
  assert.deepEqual(routes.map((r) => r.path), [t.CONFIG_PATH, t.PROTOTYPE_PREFIX])
})

/* ------------------------- client bundle ------------------------- */

function loadClient() {
  const src = readFileSync(path.join(ROOT, 'client.js'), 'utf8')
  let registered = null
  const appended = []
  const sandbox = {
    console,
    URL,
    fetch: async () => ({ ok: true, json: async () => ({ enabled: true }) }),
    setTimeout,
    clearTimeout,
    document: {
      getElementById: () => null,
      createElement: () => ({ setAttribute() {}, textContent: '', id: '' }),
      head: { appendChild: (el) => appended.push(el) },
    },
    window: {
      __ModuleLoader__: { load: (entry) => { registered = entry } },
      addEventListener: () => {},
      removeEventListener: () => {},
    },
  }
  vm.createContext(sandbox)
  vm.runInNewContext(src, sandbox, { filename: 'client.js' })

  // 带状态的迷你 React：按 hook 调用顺序存槽位
  const hookSlots = []
  let cursor = 0
  const React = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
    useState(init) {
      const i = cursor++
      if (!(i in hookSlots)) hookSlots[i] = typeof init === 'function' ? init() : init
      return [hookSlots[i], (next) => { hookSlots[i] = typeof next === 'function' ? next(hookSlots[i]) : next }]
    },
    useEffect: (fn) => { try { fn() } catch { /* ignore */ } },
    useRef: (init) => ({ current: init }),
  }

  const exportsObj = registered.factory((name) => {
    if (name === 'react') return React
    throw new Error('unexpected require: ' + name)
  })

  let slot = null
  let registration = null
  exportsObj.apply({
    effect: (fn) => fn(),
    slots: {
      inject: (name, fn) => { slot = name; return fn() },
      register: (desc, comp) => { registration = { desc, comp }; return () => {} },
    },
  })

  return { registered, exportsObj, appended, slot, registration, render: () => { cursor = 0; return registration.comp().type() } }
}

test('client: registers as dsh-whale-room on shell.overlay', () => {
  const c = loadClient()
  assert.equal(c.registered.id, 'dsh-whale-room')
  assert.deepEqual([...c.exportsObj.inject], ['slots'])
  assert.equal(c.slot, 'shell.overlay')
  assert.equal(c.registration.desc.name, 'shell.overlay')
  assert.equal(c.registration.desc.id, 'whale-room')
  assert.equal(c.registration.desc.order, 900)
  assert.equal(c.appended.length, 1)
  assert.equal(c.appended[0].id, 'dsh-whale-room-style')
})

test('client: host theme bridge (DSH design tokens → whale iframe)', () => {
  const c = loadClient()
  const t = c.exportsObj.__test
  assert.equal(t.THEME_MSG_SOURCE, 'whale-host')
  assert.equal(t.FRAME_MSG_SOURCE, 'whale-frame')
  // token 映射覆盖原型 --dsh-* 需要的核心字段（与 prototype/src/ui/theme.js 对齐）
  for (const key of ['bgBase', 'bgLayer1', 'bgModulePlatform', 'bgDocumentPreview', 'sidebarFill', 'labelPrimary', 'labelSecondary', 'labelTertiary', 'accent', 'borderL2', 'bubble']) {
    assert.ok(t.THEME_TOKEN_MAP[key], `missing theme token: ${key}`)
  }
  assert.equal(t.THEME_TOKEN_MAP.accent, '--dsw-alias-brand-primary-new-colorprimary-new-color')
  assert.equal(t.THEME_TOKEN_MAP.sidebarFill, '--dsw-specific-sidebar-fill')
  // 宿主环境不可用时 readHostTheme 返回兜底结构而不抛错
  const theme = t.readHostTheme()
  assert.equal(typeof theme.dark, 'boolean')
  assert.equal(typeof theme.tokens, 'object')
})

test('client: overlay → exit → launcher → re-enter; enabled=false renders nothing', () => {
  const c = loadClient()

  let el = c.render()
  assert.equal(el.type, 'div')
  assert.equal(el.props.className, 'dsh-whale-room-root')
  const iframe = el.children.find((x) => x.type === 'iframe')
  const exitBtn = el.children.find((x) => x.type === 'button')
  assert.equal(iframe.props.src, '/plugins/dsh-whale-room/prototype/index.html')
  assert.equal(exitBtn.props.className, 'dsh-whale-room-exit')

  exitBtn.props.onClick()
  el = c.render()
  assert.equal(el.type, 'button')
  assert.equal(el.props.className, 'dsh-whale-room-launcher')

  el.props.onClick()
  el = c.render()
  assert.equal(el.type, 'div')
  assert.ok(el.children.some((x) => x.type === 'iframe'))

  c.exportsObj.__test.setConfigForTest({ enabled: false })
  assert.equal(c.render(), null)

  c.exportsObj.__test.setConfigForTest({ enabled: true })
  assert.equal(c.render().type, 'div')
})