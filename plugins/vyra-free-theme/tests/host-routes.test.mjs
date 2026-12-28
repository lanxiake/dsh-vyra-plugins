import test from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { apply, installSkillAndShims, isTrustedRequest, mountRoutes } from '../src/index.ts'
import { API_PREFIX, ROUTES } from '../src/meta.ts'
import { installPackBuffer, sha256 } from './store-bridge.mjs'
import { OFFICIAL_PACKS, mkTmpDir, packZip } from './helpers.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const PACKAGE_ROOT = resolve(here, '..')

function fakeCtx({ trustedHosts = [], reject } = {}) {
  const routes = new Map()
  const ctx = {
    webServer: {
      register(spec, _label) {
        routes.set(spec.path, spec.handler)
        return () => routes.delete(spec.path)
      },
    },
    get(name) {
      if (name === 'webStartup') return { trustedHosts }
      if (name === 'connection' && reject) return { requestRejection: reject }
      return undefined
    },
  }
  return { ctx, routes }
}

function makeReq({ method = 'GET', url = '/', headers = {}, body, peer = '127.0.0.1' } = {}) {
  const chunk = body === undefined ? null : Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))
  const stream = Readable.from(chunk === null ? [] : [chunk])
  return Object.assign(stream, { method, url, headers, socket: { remoteAddress: peer } })
}

function makeRes() {
  return {
    statusCode: 0,
    headers: {},
    body: '',
    setHeader(k, v) { this.headers[k.toLowerCase()] = v },
    end(chunk) { this.body = chunk === undefined ? '' : Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk) },
    json() { return JSON.parse(this.body) },
  }
}

async function call(routes, path, opts = {}) {
  const handler = routes.get(path)
  assert.ok(handler, `route not registered: ${path}`)
  const res = makeRes()
  await handler(makeReq(opts), res)
  return res
}

const LOCAL = { host: '127.0.0.1:5140', origin: 'http://127.0.0.1:5140', 'sec-fetch-site': 'same-origin' }

test('isTrustedRequest: loopback host requires a loopback peer; remote hosts require an allow-list entry', () => {
  const req = (headers, peer = '127.0.0.1') => ({ headers, socket: { remoteAddress: peer } })
  assert.equal(isTrustedRequest(req({ host: '127.0.0.1:5140' }), []), true)
  assert.equal(isTrustedRequest(req({ host: 'localhost:5140' }, '::1'), []), true)
  assert.equal(isTrustedRequest(req({ host: 'localhost:5140' }, '192.168.1.50'), []), false, 'DNS-rebinding: non-loopback peer on a loopback host')
  assert.equal(isTrustedRequest(req({ host: 'evil.test' }, '192.168.1.50'), []), false)
  assert.equal(isTrustedRequest(req({ host: 'dsh.lan:8080' }, '192.168.1.50'), ['dsh.lan:8080']), true)
  assert.equal(isTrustedRequest(req({ host: 'dsh.lan:8080' }, '192.168.1.50'), ['https://dsh.lan:8080']), true)
  assert.equal(isTrustedRequest(req({ host: 'dsh.lan:9999' }, '192.168.1.50'), ['dsh.lan:8080']), false)
  assert.equal(isTrustedRequest(req({ host: '127.0.0.1:5140', 'sec-fetch-site': 'cross-site' }), []), false)
  assert.equal(isTrustedRequest(req({ host: '127.0.0.1:5140', origin: 'http://evil.test' }), []), false)
  assert.equal(isTrustedRequest(req({ host: '127.0.0.1:5140', origin: 'http://127.0.0.1:5140' }), []), true)
  assert.equal(isTrustedRequest(req({}), []), false)
  assert.equal(isTrustedRequest(req({ host: 'not a host !!' }), []), false)
})

test('mountRoutes registers all endpoints and dispose removes them', () => {
  const dir = mkTmpDir()
  const { ctx, routes } = fakeCtx()
  const dispose = mountRoutes(ctx, dir)
  const expected = Object.values(ROUTES).sort()
  assert.deepEqual([...routes.keys()].sort(), expected)
  assert.equal(expected.length, 11)
  assert.ok(expected.every(p => p.startsWith(API_PREFIX + '/')))
  dispose()
  assert.equal(routes.size, 0)
})

test('trust fence: untrusted requests get 403 on every route; official rejection hook wins when present', async () => {
  const dir = mkTmpDir()
  const { ctx, routes } = fakeCtx()
  mountRoutes(ctx, dir)
  for (const path of routes.keys()) {
    const untrusted = await call(routes, path, { url: path, headers: { host: 'evil.test' }, peer: '192.168.1.50' })
    assert.equal(untrusted.statusCode, 403, path)
    assert.equal(untrusted.json().ok, false)
  }
  // official hook: a non-undefined rejection → 403 regardless of our own fence
  const rejecting = fakeCtx({ reject: () => 403 })
  mountRoutes(rejecting.ctx, dir)
  const r = await call(rejecting.routes, ROUTES.state, { headers: LOCAL })
  assert.equal(r.statusCode, 403)
  // official hook: allowing (undefined) falls through to our own fence
  const allowing = fakeCtx({ reject: () => undefined })
  mountRoutes(allowing.ctx, dir)
  const ok = await call(allowing.routes, ROUTES.state, { headers: LOCAL })
  assert.equal(ok.statusCode, 200)
  // official hook that throws → fail closed
  const throwing = fakeCtx({ reject: () => { throw new Error('boom') } })
  mountRoutes(throwing.ctx, dir)
  const closed = await call(throwing.routes, ROUTES.state, { headers: LOCAL })
  assert.equal(closed.statusCode, 403)
})

test('GET/POST state: returns packs payload, applies whitelisted patches only, rejects bad JSON', async () => {
  const dir = mkTmpDir()
  const { ctx, routes } = fakeCtx()
  mountRoutes(ctx, dir)

  const got = await call(routes, ROUTES.state, { headers: LOCAL })
  assert.equal(got.statusCode, 200)
  const payload = got.json()
  assert.equal(payload.ok, true)
  assert.equal(payload.official.length, 4)
  assert.equal(payload.defaultPack, 'official.ripple')
  assert.equal(payload.state.active, 'official.ripple')
  assert.equal(payload.wallpapers.length, 21)
  assert.equal(payload.wallpapers[0].source, 'builtin')
  assert.equal(payload.state.schemaVersion, 3)
  assert.equal(payload.state.wallpaperId, 'wp.rain-window-video')
  assert.equal(payload.state.wallpaperOpacity, 80)

  const posted = await call(routes, ROUTES.state, {
    method: 'POST',
    headers: LOCAL,
    body: { themeMode: 'dark', wallpaperEnabled: false, wallpaperOpacity: 36, hacked: true, auto: { enabled: false, intervalMinutes: 15, triggers: ['mood', 42], bogus: 1 } },
  })
  assert.equal(posted.statusCode, 200)
  const st = posted.json().state
  assert.equal(st.themeMode, 'dark')
  assert.equal(st.wallpaperEnabled, false)
  assert.equal(st.wallpaperOpacity, 36)
  assert.equal(st.auto.enabled, false)
  assert.equal(st.auto.intervalMinutes, 15)
  assert.deepEqual(st.auto.triggers, ['mood'])
  assert.equal(st.hacked, undefined)

  // pinning a wallpaper re-enables the wallpaper layer (and takes the wallpaper back over)
  const off = await call(routes, ROUTES.state, { method: 'POST', headers: LOCAL, body: { wallpaperTakeover: false } })
  assert.equal(off.statusCode, 200)
  assert.equal(off.json().state.wallpaperTakeover, false)
  const stillOff = await call(routes, ROUTES.state, { method: 'POST', headers: LOCAL, body: { wallpaperTakeover: 'nope' } })
  assert.equal(stillOff.json().state.wallpaperTakeover, false)

  const pinned = await call(routes, ROUTES.state, { method: 'POST', headers: LOCAL, body: { wallpaperId: 'wp.ink-bamboo' } })
  assert.equal(pinned.statusCode, 200)
  assert.equal(pinned.json().state.wallpaperId, 'wp.ink-bamboo')
  assert.equal(pinned.json().state.wallpaperEnabled, true)
  assert.equal(pinned.json().state.wallpaperTakeover, true)

  // unknown wallpaper ids are rejected by the store (structured 400), state unchanged
  const bogusWp = await call(routes, ROUTES.state, { method: 'POST', headers: LOCAL, body: { wallpaperId: 'wp.nope' } })
  assert.equal(bogusWp.statusCode, 400)
  assert.equal(bogusWp.json().code, 'not-installed')

  // bootAnimation: whitelisted partial patches persist; an unavailable clip id is refused
  const boot = await call(routes, ROUTES.state, { method: 'POST', headers: LOCAL, body: { bootAnimation: { enabled: true, id: 'wp.rain-window-video', plays: 2, skippable: false, hacked: true } } })
  assert.equal(boot.statusCode, 200)
  assert.deepEqual(boot.json().state.bootAnimation, { enabled: true, id: 'wp.rain-window-video', plays: 2, skippable: false })
  const bootImage = await call(routes, ROUTES.state, { method: 'POST', headers: LOCAL, body: { bootAnimation: { id: 'wp.whale-girl' } } })
  assert.equal(bootImage.statusCode, 400)
  const bootOff = await call(routes, ROUTES.state, { method: 'POST', headers: LOCAL, body: { bootAnimation: { enabled: false } } })
  assert.equal(bootOff.json().state.bootAnimation.enabled, false)
  assert.equal(bootOff.json().state.bootAnimation.id, 'wp.rain-window-video')
  const bootMissing = await call(routes, ROUTES.state, { method: 'POST', headers: LOCAL, body: { bootAnimation: { id: 'market.video-not-downloaded' } } })
  assert.equal(bootMissing.statusCode, 400)
  assert.equal(bootMissing.json().code, 'not-installed')
  assert.equal((await call(routes, ROUTES.state, { method: 'GET', headers: LOCAL })).json().state.bootAnimation.enabled, false)

  const bad = await call(routes, ROUTES.state, { method: 'POST', headers: LOCAL, body: '{not json' })
  assert.equal(bad.statusCode, 400)
  const wrongMethod = await call(routes, ROUTES.state, { method: 'DELETE', headers: LOCAL })
  assert.equal(wrongMethod.statusCode, 405)
})

test('apply + tick: switching through the HTTP surface persists and validates input', async () => {
  const dir = mkTmpDir()
  const { ctx, routes } = fakeCtx()
  mountRoutes(ctx, dir)

  const applied = await call(routes, ROUTES.apply, { method: 'POST', headers: LOCAL, body: { spec: 'official.ripple' } })
  assert.equal(applied.statusCode, 200)
  assert.equal(applied.json().to, 'official.ripple')
  assert.equal(applied.json().state.active, 'official.ripple')

  const mood = await call(routes, ROUTES.apply, { method: 'POST', headers: LOCAL, body: { spec: 'mood:calm', seed: 's', setState: { themeMode: 'light' } } })
  assert.equal(mood.statusCode, 200)
  const mp = mood.json()
  assert.equal(mp.state.auto.mood, 'calm')
  assert.equal(mp.state.themeMode, 'light')
  assert.ok(OFFICIAL_PACKS.find(p => p.id === mp.to).tags.mood.includes('calm'))
  assert.ok(['official.ripple', 'official.lavender', 'official.amber', 'official.cinnabar'].includes(mp.to), 'curated theme picked')

  assert.equal((await call(routes, ROUTES.apply, { method: 'POST', headers: LOCAL, body: { spec: 'official.zzz' } })).statusCode, 400)
  assert.equal((await call(routes, ROUTES.apply, { method: 'POST', headers: LOCAL, body: {} })).statusCode, 400)
  assert.equal((await call(routes, ROUTES.apply, { headers: LOCAL })).statusCode, 405)

  const nextId = mp.to === 'official.amber' ? 'official.lavender' : 'official.amber'
  const tick = await call(routes, ROUTES.tick, { method: 'POST', headers: LOCAL, body: { to: nextId, slotKey: 'tday', trigger: 'time', reason: 'time=day' } })
  assert.equal(tick.statusCode, 200)
  assert.equal(tick.json().state.active, nextId)
  assert.equal(tick.json().state.history.at(-1).trigger, 'time:time=day')
  assert.equal((await call(routes, ROUTES.tick, { method: 'POST', headers: LOCAL, body: { to: 'official.nope', slotKey: 'x' } })).statusCode, 400)
  assert.equal((await call(routes, ROUTES.tick, { method: 'POST', headers: LOCAL, body: { to: 'official.mist' } })).statusCode, 400)
})

test('install / uninstall / market / asset: errors are structured, not crashes', async () => {
  const dir = mkTmpDir()
  const { ctx, routes } = fakeCtx()
  mountRoutes(ctx, dir)
  // point the market at a closed port so the install/market paths fail fast
  await call(routes, ROUTES.state, { method: 'POST', headers: LOCAL, body: { marketUrl: 'http://127.0.0.1:9/index.json' } })

  const install = await call(routes, ROUTES.install, { method: 'POST', headers: LOCAL, body: { id: 'official.petal' } })
  assert.equal(install.statusCode, 400)
  assert.equal(install.json().ok, false)
  assert.equal(install.json().code, 'unreachable')

  const delBuiltin = await call(routes, ROUTES.uninstall, { method: 'POST', headers: LOCAL, body: { id: 'official.ripple' } })
  assert.equal(delBuiltin.statusCode, 400)
  assert.equal(delBuiltin.json().code, 'builtin')

  const market = await call(routes, ROUTES.market, { url: ROUTES.market, headers: LOCAL })
  assert.equal(market.statusCode, 200)
  assert.equal(market.json().ok, false)
  assert.ok(market.json().error)

  // asset: install a pack carrying an image wallpaper, then fetch it through the route
  const petal = OFFICIAL_PACKS.find(p => p.id === 'official.petal')
  const withImage = { ...petal, wallpaper: { light: { type: 'image', file: 'wallpapers/light.webp' } } }
  const bytes = Buffer.from('RIFF-fake-webp')
  installPackBuffer(dir, packZip(withImage, { 'wallpapers/light.webp': bytes }), { expectedSha256: sha256(packZip(withImage, { 'wallpapers/light.webp': bytes })) })
  const okAsset = await call(routes, ROUTES.asset, { url: `${ROUTES.asset}?id=official.petal&version=${petal.version}&file=${encodeURIComponent('wallpapers/light.webp')}`, headers: LOCAL })
  assert.equal(okAsset.statusCode, 200)
  assert.equal(okAsset.headers['content-type'], 'image/webp')
  assert.equal(okAsset.headers['x-content-type-options'], 'nosniff')
  assert.equal(okAsset.body, bytes.toString('utf8'))

  const traversal = await call(routes, ROUTES.asset, { url: `${ROUTES.asset}?id=official.petal&version=${petal.version}&file=${encodeURIComponent('../../state.json')}`, headers: LOCAL })
  assert.equal(traversal.statusCode, 404)

  // wp-install against the unreachable market → structured error
  const wpInstall = await call(routes, ROUTES.wpInstall, { method: 'POST', headers: LOCAL, body: { id: 'market.petal' } })
  assert.equal(wpInstall.statusCode, 400)
  assert.equal(wpInstall.json().ok, false)

  // wp-remove on a built-in id is refused by the store
  const wpRemoveBuiltin = await call(routes, ROUTES.wpRemove, { method: 'POST', headers: LOCAL, body: { id: 'wp.rain-window' } })
  assert.equal(wpRemoveBuiltin.statusCode, 400)
  assert.equal(wpRemoveBuiltin.json().ok, false)
})

test('wallpaper routes: built-in asset, upload (magic sniffed) → asset → remove, bad uploads refused', async () => {
  const dir = mkTmpDir()
  const { ctx, routes } = fakeCtx()
  mountRoutes(ctx, dir, PACKAGE_ROOT)

  // built-in wallpaper + thumbnail are served from the package assets
  const builtin = await call(routes, ROUTES.asset, { url: `${ROUTES.asset}?id=wp.rain-window&version=1.0.0&file=rain-window.jpg`, headers: LOCAL })
  assert.equal(builtin.statusCode, 200)
  assert.equal(builtin.headers['content-type'], 'image/jpeg')
  assert.ok(Number(builtin.headers['content-length']) > 10_000)
  const thumb = await call(routes, ROUTES.asset, { url: `${ROUTES.asset}?id=wp.rain-window&version=1.0.0&file=${encodeURIComponent('thumbs/rain-window.jpg')}`, headers: LOCAL })
  assert.equal(thumb.statusCode, 200)
  const undeclared = await call(routes, ROUTES.asset, { url: `${ROUTES.asset}?id=wp.rain-window&version=1.0.0&file=..%2F..%2Fpackage.json`, headers: LOCAL })
  assert.equal(undeclared.statusCode, 404)

  // upload a JPEG (magic bytes + padding) → registered, applied, served back
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(256, 9)])
  const up = await call(routes, ROUTES.upload, { method: 'POST', url: `${ROUTES.upload}?name=${encodeURIComponent('我的海边.jpg')}&apply=1`, headers: { ...LOCAL, 'content-type': 'application/octet-stream' }, body: jpeg })
  assert.equal(up.statusCode, 200)
  const upJson = up.json()
  assert.equal(upJson.ok, true)
  assert.match(upJson.state.wallpaperId, /^upload\./)
  assert.equal(upJson.state.wallpaperEnabled, true)
  assert.equal(upJson.wallpaper.name, '我的海边')
  assert.equal(upJson.wallpaper.kind, 'image')
  const uploadedId = upJson.wallpaper.id
  const served = await call(routes, ROUTES.asset, { url: `${ROUTES.asset}?id=${uploadedId}&version=1.0.0&file=${encodeURIComponent(upJson.wallpaper.file)}`, headers: LOCAL })
  assert.equal(served.statusCode, 200)
  assert.equal(served.headers['content-type'], 'image/jpeg')
  assert.ok(upJson.wallpapers.some(w => w.id === uploadedId && w.source === 'user'))
  assert.ok((upJson.wallpaper.tags?.mood ?? []).length > 0, 'filename 海边 should infer mood tags')

  const tagged = await call(routes, ROUTES.wpTags, { method: 'POST', headers: LOCAL, body: { id: uploadedId, tags: { mood: ['festive'], time: [], season: [] } } })
  assert.equal(tagged.statusCode, 200)
  assert.deepEqual(tagged.json().wallpaper.tags.mood, ['festive'])
  const builtinTags = await call(routes, ROUTES.wpTags, { method: 'POST', headers: LOCAL, body: { id: 'wp.rain-window', tags: { mood: ['calm'], time: [], season: [] } } })
  assert.equal(builtinTags.statusCode, 400)

  // upload without a valid media signature → 400 with a readable error
  const bad = await call(routes, ROUTES.upload, { method: 'POST', url: `${ROUTES.upload}?name=x.exe&apply=1`, headers: LOCAL, body: Buffer.alloc(64, 1) })
  assert.equal(bad.statusCode, 400)
  assert.equal(bad.json().ok, false)

  // remove the upload → wallpaper falls back to follow-the-theme
  const removed = await call(routes, ROUTES.wpRemove, { method: 'POST', headers: LOCAL, body: { id: uploadedId } })
  assert.equal(removed.statusCode, 200)
  assert.equal(removed.json().state.wallpaperId, null)
  assert.ok(!removed.json().wallpapers.some(w => w.id === uploadedId))
})

test('installSkillAndShims writes the skill copy and vft launchers, and is idempotent', () => {
  const home = mkTmpDir()
  const pkg = mkTmpDir()
  mkdirSync(join(pkg, 'skill', 'dsh-vyra-mood-care'), { recursive: true })
  mkdirSync(join(pkg, 'lib'), { recursive: true })
  writeFileSync(join(pkg, 'skill', 'SKILL.md'), '# skill\n')
  writeFileSync(join(pkg, 'skill', 'dsh-vyra-mood-care', 'SKILL.md'), '# mood care\n')
  writeFileSync(join(pkg, 'lib', 'cli.mjs'), '// cli\n')

  const first = installSkillAndShims({ dshHome: home, packageRoot: pkg, nodePath: 'C:\\node\\node.exe', profile: 'desktop' })
  assert.equal(first.skill, join(home, 'skills', 'dsh-vyra-free-theme', 'SKILL.md'))
  assert.equal(readFileSync(first.skill, 'utf8'), '# skill\n')
  const subSkill = join(home, 'skills', 'dsh-vyra-mood-care', 'SKILL.md')
  assert.equal(readFileSync(subSkill, 'utf8'), '# mood care\n')
  assert.deepEqual([...first.skills].sort(), [join(home, 'skills', 'dsh-vyra-free-theme', 'SKILL.md'), subSkill].sort())
  assert.equal(first.shims.length, 2)
  const cmd = readFileSync(join(home, 'dsh-vyra-free-theme', 'bin', 'vft.cmd'), 'utf8')
  assert.match(cmd, /set "ELECTRON_RUN_AS_NODE=1"/, 'Electron exe must run the CLI as node instead of booting a window')
  assert.match(cmd, /set "DSH_VYRA_THEME_PROFILE=desktop"/, 'desktop shim must pin the desktop data dir')
  assert.match(cmd, /C:\\node\\node\.exe/)
  assert.match(cmd, /lib\\cli\.mjs/) // JSON-stringified path on Windows
  const sh = readFileSync(join(home, 'dsh-vyra-free-theme', 'bin', 'vft'), 'utf8')
  assert.match(sh, /^#!\/bin\/sh/)
  assert.match(sh, /DSH_VYRA_THEME_PROFILE=desktop ELECTRON_RUN_AS_NODE=1 exec /)

  const second = installSkillAndShims({ dshHome: home, packageRoot: pkg, nodePath: 'C:\\node\\node.exe', profile: 'desktop' })
  assert.equal(second.skill, null, 'unchanged content is not rewritten')
  assert.deepEqual(second.shims, [])
  // A shim rewritten for another profile is detected as changed.
  const web = installSkillAndShims({ dshHome: home, packageRoot: pkg, nodePath: 'C:\\node\\node.exe', profile: 'web' })
  assert.equal(web.shims.length, 2)
  assert.match(readFileSync(join(home, 'dsh-vyra-free-theme', 'bin', 'vft.cmd'), 'utf8'), /set "DSH_VYRA_THEME_PROFILE=web"/)

  // missing bundled CLI → no-op
  const bare = mkTmpDir()
  assert.deepEqual(installSkillAndShims({ dshHome: home, packageRoot: bare }), { skill: null, skills: [], shims: [] })
})

test('apply(): seeds state.json, installs the skill + shims, and mounts the routes for the web profile', () => {
  const home = mkTmpDir()
  const prevHome = process.env.DSH_HOME
  const prevCwd = process.cwd()
  process.env.DSH_HOME = home
  process.chdir(mkTmpDir()) // not the desktop profile dir → web data dir
  try {
    const routes = new Map()
    const host = {
      webServer: { register(spec) { routes.set(spec.path, spec.handler); return () => routes.delete(spec.path) } },
      effect(fn) { return fn() },
    }
    const ctx = { inject(_deps, cb) { cb(host) } }
    apply(ctx)
    assert.equal(routes.size, 11)
    const dir = join(home, 'dsh-vyra-free-theme')
    assert.ok(existsSync(join(dir, 'state.json')))
    assert.ok(existsSync(join(dir, 'bin', 'vft.cmd')))
    assert.ok(existsSync(join(home, 'skills', 'dsh-vyra-free-theme', 'SKILL.md')), 'skill/SKILL.md ships in the package')
    assert.ok(existsSync(join(home, 'skills', 'dsh-vyra-mood-care', 'SKILL.md')), 'skill/dsh-vyra-mood-care/SKILL.md ships in the package')
  } finally {
    process.chdir(prevCwd)
    if (prevHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prevHome
  }
})