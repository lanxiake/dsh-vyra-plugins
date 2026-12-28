#!/usr/bin/env node
/**
 * Headless end-to-end smoke for dsh-vyra-free-theme v0.4.4.
 *
 * Wires the three halves together for real:
 *   · host routes  — mountRoutes() from src/index.ts on a local HTTP server, temp DSH_HOME,
 *                    with the package root so built-in wallpaper assets are served
 *   · browser half — lib/client.js loaded by a page that imitates DSH's module loader
 *                    (React stub + slots registry + a fake "theme" service)
 *   · market       — state.marketUrl points at docs/vyra-theme-market served by the same server
 *
 * Then it drives the UI with real clicks in Chromium (playwright-core) and checks the
 * rendered DOM, the stylesheet, the wallpaper layer (image / video / upload), the 4 curated
 * themes + 2 modes (官方原版 / 跟随壁纸), per-theme interaction skins, wallpaper card
 * un-checking, the bundled 5s default video wallpaper and state.json after each step.
 *
 * Usage: node --import tsx scripts/smoke-client.mjs [--headed] [--keep]
 * Needs a Playwright Chromium in %LOCALAPPDATA%/ms-playwright (or PLAYWRIGHT_BROWSERS_PATH).
 */
import http from 'node:http'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { mountRoutes } from '../src/index.ts'
import { patchState, readState } from '../src/host/store.ts'
import { maybeAutoCare } from '../src/host/care.ts'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repoRoot = resolve(root, '..', '..')
const marketDir = resolve(repoRoot, 'docs', 'vyra-theme-market')
const uploadPhoto = resolve(root, 'assets', 'wallpapers', 'ink-bamboo.jpg')
const uploadVideo = resolve(root, 'assets', 'wallpapers', 'rain-window-video.mp4')
const headed = process.argv.includes('--headed')

// ── fixtures ────────────────────────────────────────────────────────────────
const dshHome = mkdtempSync(join(tmpdir(), 'vyra-smoke-home-'))
const dataDir = join(dshHome, 'dsh-vyra-free-theme')
const neutralCwd = mkdtempSync(join(tmpdir(), 'vyra-smoke-cwd-'))

const PAGE = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>vyra smoke</title>
<style>html,body{margin:0;height:100%}#app{position:relative;z-index:1}</style></head>
<body>
<div id="app"><div data-shell-overlay><div id="hdr"></div><div id="settings"></div></div></div>
<script>
  window.__slots = []
  window.__hooks = { refs: [], effects: [] }
  window.__react = {
    createElement(type, props) { return { type, props: props || {} } },
    useRef(init) { const r = { current: init }; window.__hooks.refs.push(r); return r },
    useEffect(fn) { window.__hooks.effects.push(fn) },
  }
  window.__mount = function (comp, el) {
    window.__hooks = { refs: [], effects: [] }
    comp()
    const ref = window.__hooks.refs[0]
    if (ref) ref.current = el
    const cleanups = []
    for (const fx of window.__hooks.effects) { const c = fx(); if (typeof c === 'function') cleanups.push(c) }
    return () => cleanups.forEach(c => c())
  }
  window.__ModuleLoader__ = { load(mod) { window.__mod = mod } }
  window.__errors = []
  window.addEventListener('error', e => window.__errors.push(String(e.message || e)))
  window.addEventListener('unhandledrejection', e => window.__errors.push('unhandled: ' + String(e.reason)))
</script>
<script src="/client.js"></script>
</body></html>`

// ── server: host routes + static page + the market folder ───────────────────
const routes = new Map()
mountRoutes({
  webServer: { register(spec) { routes.set(spec.path, spec.handler); return () => routes.delete(spec.path) } },
  get() { return undefined },
}, dataDir, root)

const MARKET_TYPES = { json: 'application/json', jpg: 'image/jpeg', mp4: 'video/mp4', vyratheme: 'application/zip' }
const server = http.createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost')
  if (url.pathname === '/') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end(PAGE)
    return
  }
  if (url.pathname === '/client.js') {
    res.writeHead(200, { 'content-type': 'application/javascript; charset=utf-8', 'cache-control': 'no-store' })
    res.end(readFileSync(resolve(root, 'lib/client.js')))
    return
  }
  if (url.pathname.startsWith('/market/')) {
    const rel = url.pathname.slice('/market/'.length)
    const file = resolve(marketDir, rel)
    if (!file.startsWith(marketDir) || !existsSync(file)) { res.writeHead(404); res.end('not found'); return }
    const ext = rel.slice(rel.lastIndexOf('.') + 1)
    res.writeHead(200, { 'content-type': MARKET_TYPES[ext] ?? 'application/octet-stream' })
    res.end(readFileSync(file))
    return
  }
  const handler = routes.get(url.pathname)
  if (handler) { void handler(req, res); return }
  res.writeHead(404, { 'content-type': 'application/json' })
  res.end(JSON.stringify({ ok: false, error: 'not found' }))
})
await new Promise(r => server.listen(0, '127.0.0.1', r))
const port = server.address().port
const base = `http://127.0.0.1:${port}`

// ── assertions ──────────────────────────────────────────────────────────────
const results = []
function check(name, cond, detail = '') {
  results.push({ name, ok: Boolean(cond), detail })
  console.log(`${cond ? '  ok  ' : ' FAIL '} ${name}${detail && !cond ? ` — ${detail}` : ''}`)
}
const sleep = ms => new Promise(r => setTimeout(r, ms))
async function until(fn, { timeout = 8000, label = 'condition' } = {}) {
  const start = Date.now()
  let last
  while (Date.now() - start < timeout) {
    try { last = await fn(); if (last) return last } catch (e) { last = e }
    await sleep(100)
  }
  throw new Error(`timeout waiting for ${label} (last: ${last instanceof Error ? last.message : JSON.stringify(last)})`)
}
const diskState = () => JSON.parse(readFileSync(join(dataDir, 'state.json'), 'utf8'))

// ── chromium ────────────────────────────────────────────────────────────────
function findChromium() {
  const bases = [process.env.PLAYWRIGHT_BROWSERS_PATH, join(process.env.LOCALAPPDATA ?? '', 'ms-playwright'), join(process.env.HOME ?? '', '.cache', 'ms-playwright')].filter(Boolean)
  for (const dir of bases) {
    if (!existsSync(dir)) continue
    const dirs = readdirSync(dir).filter(d => /^chromium-\d+$/.test(d)).sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]))
    for (const d of dirs) {
      for (const exe of ['chrome-win64/chrome.exe', 'chrome-win/chrome.exe', 'chrome-linux/chrome', 'chrome-linux64/chrome']) {
        const p = join(dir, d, exe)
        if (existsSync(p)) return p
      }
    }
  }
  return undefined
}

let browser
// Seed the host state before the page loads: local market + auto rules parked, so the
// 1.2 s post-boot tick() cannot swap packs behind the scripted clicks (re-enabled later).
patchState(dataDir, { marketUrl: `${base}/market/index.json`, auto: { enabled: false }, bootAnimation: { enabled: false } })
try {
  browser = await chromium.launch({ headless: !headed })
} catch (err) {
  const exe = findChromium()
  if (!exe) throw new Error(`no Chromium found for playwright-core (${err.message}); install one with: npx playwright-core install chromium`)
  browser = await chromium.launch({ headless: !headed, executablePath: exe })
}
const context = await browser.newContext({ viewport: { width: 1280, height: 1000 } })
const page = await context.newPage()
const pageErrors = []
const consoleErrors = []
page.on('pageerror', err => pageErrors.push(String(err)))
page.on('console', msg => { if (msg.type() === 'error') consoleErrors.push(msg.text() + ' @ ' + (msg.location()?.url ?? '')) })
let st = null

let failed = false
try {
  await page.addInitScript(() => {
    try {
      const raw = JSON.parse(localStorage.getItem('vyra-theme:v1') || 'null') || { state: { schemaVersion: 3 } }
      raw.state = raw.state || { schemaVersion: 3 }
      raw.state.schemaVersion = 3
      raw.state.bootAnimation = { enabled: false, id: 'wp.rain-window-video', plays: 1, skippable: true }
      localStorage.setItem('vyra-theme:v1', JSON.stringify(raw))
    } catch { /* ignore */ }
  })
  await page.goto(`${base}/`)
  await page.waitForFunction(() => Boolean(window.__mod))

  // ── 1. module contract + apply() registration ─────────────────────────────
  const boot = await page.evaluate(() => {
    const mod = window.__mod
    const exp = mod.factory(name => {
      if (name === 'react') return window.__react
      throw new Error(`unexpected require: ${name}`)
    })
    window.__exp = exp
    window.__tokenCalls = []
    window.__themeCalls = []
    window.__tokensReleased = 0
    window.__themePreference = 'light'
    window.__eventListeners = {}
    window.__emit = (name, payload) => { for (const fn of [...(window.__eventListeners[name] || [])]) fn(payload) }
    window.__emitThemeChange = () => window.__emit('theme/change', { preference: window.__themePreference, active: { colorScheme: window.__themePreference === 'dark' ? 'dark' : 'light' } })
    window.__ctx = {
      slots: {
        inject(name, fn) { return fn() },
        register(meta, comp) { window.__slots.push({ meta, comp }); return () => {} },
      },
      effect(fn) { const d = fn(); return () => { if (typeof d === 'function') d() } },
      inject(names, fn) {
        if (!names.includes('theme')) return
        fn({
          theme: {
            overrideTokens(source, tokens) {
              window.__tokenCalls.push({ source, tokens })
              window.__emitThemeChange()
              return () => {
                window.__tokensReleased = (window.__tokensReleased || 0) + 1
                window.__emitThemeChange()
              }
            },
            getTheme() {
              return { preference: window.__themePreference, active: { colorScheme: window.__themePreference === 'dark' ? 'dark' : 'light' } }
            },
            setTheme(id) {
              window.__themeCalls.push(id)
              window.__themePreference = id
              window.__emitThemeChange()
            },
          },
          effect(fn2) { fn2() },
        })
      },
      on(name, fn) {
        (window.__eventListeners[name] ||= []).push(fn)
        return () => { const list = window.__eventListeners[name] || []; const i = list.indexOf(fn); if (i >= 0) list.splice(i, 1) }
      },
    }
    exp.apply(window.__ctx)
    return {
      id: mod.id,
      hasApply: typeof exp.apply,
      inject: exp.inject,
      slots: window.__slots.map(s => ({ name: s.meta.name, id: s.meta.id, label: typeof s.meta.label === 'function' ? s.meta.label() : s.meta.label, order: s.meta.order })),
    }
  })
  check('loader: module id is dsh-vyra-free-theme', boot.id === 'dsh-vyra-free-theme', boot.id)
  check('loader: exports apply + inject=[slots]', boot.hasApply === 'function' && Array.isArray(boot.inject) && boot.inject.join() === 'slots')
  check('loader: registers settings.section + header switcher slots (Chinese label)', boot.slots.some(s => s.id === 'dsh-vyra-free-theme.theme' && s.name === 'settings.section' && s.label === '主题与壁纸') && boot.slots.some(s => s.id === 'dsh-vyra-free-theme.switcher' && s.name === 'conversation.session.header.utilities'), JSON.stringify(boot.slots))
  check('boot: injected UI styles exist', await page.evaluate(() => Boolean(document.getElementById('vyra-theme-ui-css')?.textContent.includes('.vyra-settings') && document.getElementById('vyra-theme-ui-css')?.textContent.includes('.vyra-wp-scrim'))))

  await page.waitForFunction(() => document.body.dataset.vyraPack === 'official.ripple', null, { timeout: 8000 })
  check('boot: first paint sets default pack official.ripple', true)
  await until(() => page.evaluate(async () => {
    const r = await (await fetch('/api/vyra-theme/state')).json()
    return r.ok === true && r.state.active === 'official.ripple' && r.state.wallpaperId === 'wp.rain-window-video' && r.state.wallpaperEnabled === true && Array.isArray(r.wallpapers) && r.wallpapers.length === 21 && r.official.length === 4
  }), { label: 'host truth = ripple + 21 bundled wallpapers + default wp.rain-window-video' })
  await until(() => page.evaluate(() => {
    const wl = document.getElementById('vyra-theme-wallpaper')
    return wl?.classList.contains('is-on') && wl.dataset.wallpaper === 'wp.rain-window-video' && Boolean(wl.querySelector('video.vyra-wp-video'))
  }), { label: 'default 5s video wallpaper layer visible' })

  // ── 2. engine: css blocks, default video wallpaper, host tokens, interactions ──
  const engine = await page.evaluate(() => {
    const css = document.getElementById('vyra-theme-css')?.textContent ?? ''
    const wl = document.getElementById('vyra-theme-wallpaper')
    const v = wl?.querySelector('video.vyra-wp-video')
    const autoBlock = /body\[data-vyra-pack="auto\.wallpaper"\]\s*\{[^}]*\}/.exec(css)?.[0] ?? ''
    return {
      hasLightSelector: css.includes('body[data-vyra-pack="official.ripple"]'),
      hasDarkSelector: css.includes('body[data-ds-dark-theme][data-vyra-pack="official.ripple"]'),
      lightBlocks: (css.match(/^body\[data-vyra-pack="[^"]+"\]\{/gm) ?? []).length,
      darkBlocks: (css.match(/^body\[data-ds-dark-theme\]\[data-vyra-pack="[^"]+"\]/gm) ?? []).length,
      noBloomLeak: !css.includes('--bloom-'),
      hasInteraction: ['official.ripple', 'official.lavender', 'official.amber', 'official.cinnabar', 'auto.wallpaper'].every(id => css.includes(`body[data-vyra-pack="${id}"] button:not([disabled])`)),
      hasNativeFallback: css.includes('body[data-vyra-pack="official.native"] {') && !/body\[data-vyra-pack="official\.native"\] button/.test(css),
      autoBlockHasDynamicVars: autoBlock.includes('--vyra-accent:') && autoBlock.includes('--dsw-alias-bg-base:'),
      wallpaperOn: Boolean(wl?.classList.contains('is-on')),
      wallpaperId: wl?.dataset.wallpaper,
      videoSrc: v?.getAttribute('src') ?? '',
      videoOk: Boolean(v && v.muted && v.loop && v.playsInline && v.readyState >= 1),
      opacity: wl?.style.getPropertyValue('--vyra-wp-opacity'),
      hasScrimEl: Boolean(wl?.querySelector('.vyra-wp-scrim')),
      wpOnClass: document.body.classList.contains('vyra-wp-on'),
      dialogVarLight: document.body.style.getPropertyValue('--vyra-dialog-image-light'),
      anchoredFirst: (() => {
        const overlay = document.querySelector('[data-shell-overlay]')
        return Boolean(wl && overlay?.parentElement && wl.parentElement === overlay.parentElement && wl.parentElement.firstElementChild === wl && wl.parentElement !== overlay)
      })(),
      tokenCalls: window.__tokenCalls.length,
      lastTokens: window.__tokenCalls.at(-1) ?? null,
    }
  })
  check('engine: theme CSS has light+dark blocks for the 4 curated packs + dynamic follow-wallpaper block', engine.hasLightSelector && engine.hasDarkSelector && engine.lightBlocks === 5 && engine.darkBlocks === 5, JSON.stringify({ light: engine.lightBlocks, dark: engine.darkBlocks }))
  check('engine: no --bloom-* token leaks into the stylesheet', engine.noBloomLeak)
  check('engine: interaction skins exist for 4 curated themes + auto, official.native has only local --vyra-* fallback', engine.hasInteraction && engine.hasNativeFallback)
  check('engine: follow-wallpaper block carries dynamic palette variables', engine.autoBlockHasDynamicVars)
  check('engine: bundled wp.rain-window-video plays as a muted looping <video> wallpaper (first child of the app frame, opacity 0.8, scrim present)', engine.wallpaperOn && engine.anchoredFirst && engine.wallpaperId === 'wp.rain-window-video' && engine.videoSrc.includes('id=wp.rain-window-video') && engine.videoSrc.includes('rain-window-video.mp4') && engine.videoOk && engine.opacity === '0.8' && engine.hasScrimEl, JSON.stringify(engine))
  check('engine: default video keeps DSH dialog surface opaque (no vyra-wp-on / no dialog image vars)', engine.wpOnClass === false && engine.dialogVarLight === '', JSON.stringify({ on: engine.wpOnClass, light: engine.dialogVarLight.slice(0, 80) }))
  check('engine: host theme service received 4 surface tokens — transparent base, 20% sidebar, 84% layer-1, opaque layer-2 dialog surface (wallpaper on)', engine.tokenCalls > 0 && engine.lastTokens.source === 'dsh-vyra-free-theme' && Object.keys(engine.lastTokens.tokens).length === 4 && engine.lastTokens.tokens['--dsw-alias-bg-base'].light === 'transparent' && engine.lastTokens.tokens['--dsw-alias-bg-base'].dark === 'transparent' && engine.lastTokens.tokens['--dsw-specific-sidebar-fill'].light.includes(' 20%, transparent') && engine.lastTokens.tokens['--dsw-alias-bg-layer-1'].light.includes(' 84%, transparent') && !JSON.stringify(engine.lastTokens.tokens['--dsw-alias-bg-layer-2']).includes('color-mix'), JSON.stringify(engine.lastTokens))

  // ── 2b. theme/change feedback-loop guard ──────────────────────────────────
  const loopCheck = await page.evaluate(() => {
    const before = window.__tokenCalls.length
    window.__emitThemeChange()
    window.__emitThemeChange()
    return { before, after: window.__tokenCalls.length, listeners: (window.__eventListeners['theme/change'] || []).length }
  })
  check('theme/change: host emit never re-enters overrideTokens', loopCheck.after === loopCheck.before && loopCheck.listeners >= 1, JSON.stringify(loopCheck))

  // ── 3. settings mounts (Chinese tabs) + theme tab ─────────────────────────
  await page.evaluate(() => {
    window.__settingsCleanup = window.__mount(window.__slots.find(s => s.meta.name === 'settings.section').comp, document.getElementById('settings'))
  })
  await until(() => page.evaluate(() => document.querySelectorAll('#settings .vyra-grid-tiles .vyra-pack-tile').length === 4 && document.querySelectorAll('#settings .vyra-mode-tile').length === 2), { label: 'settings theme tab: 4 curated tiles + 2 mode tiles' })
  const zh = await page.evaluate(() => {
    const text = document.getElementById('settings').textContent
    return {
      tabs: [...document.querySelectorAll('#settings .vyra-tab')].map(b => b.dataset.tab + ':' + b.textContent.replace(/\s+/g, ' ').trim()),
      title: document.querySelector('#settings .vyra-title')?.textContent,
      noEnglish: !/Theme & Wallpaper|Uninstall|Install\b|Refresh|Enabled|Disabled/.test(text),
      curatedIds: [...document.querySelectorAll('#settings .vyra-grid-tiles .vyra-pack-tile')].map(t => t.dataset.id),
      modeIds: [...document.querySelectorAll('#settings .vyra-mode-tile')].map(t => t.dataset.id),
      modeText: [...document.querySelectorAll('#settings .vyra-mode-tile')].map(t => t.textContent.replace(/\s+/g, ' ').trim()),
      tileHasThumb: [...document.querySelectorAll('#settings .vyra-grid-tiles .vyra-pack-tile')].every(t => (t.getAttribute('style') ?? '').includes('id=wp.')),
      packCount: document.querySelectorAll('#settings .vyra-pack-tile').length,
      noThemeMarket: document.querySelectorAll('#settings .vyra-market-row').length === 0,
      pill: document.querySelector('#settings .vyra-pill')?.textContent ?? '',
    }
  })
  check('settings: four Chinese tabs 主题 / 壁纸 / 开机动画 / 自动切换, title 主题与壁纸, no English leftovers', zh.title === '主题与壁纸' && zh.tabs.length === 4 && zh.tabs[0].startsWith('theme:主题') && zh.tabs[1].startsWith('wall:壁纸') && zh.tabs[2].startsWith('boot:开机动画') && zh.tabs[3].startsWith('auto:自动切换') && zh.noEnglish, JSON.stringify(zh))
  check('settings(主题): exactly 4 curated tiles + 2 mode tiles (官方原版 / 跟随壁纸), no theme market', zh.packCount === 6 && zh.curatedIds.join() === 'official.ripple,official.lavender,official.amber,official.cinnabar' && zh.modeIds.join() === 'official.native,auto.wallpaper' && zh.modeText[0].includes('官方原版') && zh.modeText[1].includes('跟随壁纸') && zh.noThemeMarket && zh.pill.includes('4 套精选主题'), JSON.stringify(zh))
  check('settings(主题): each curated theme tile shows its recommended wallpaper thumbnail', zh.tileHasThumb)

  // ── 3b. appearance mode (跟随系统 / 浅色 / 深色) drives the host theme service ─
  const modeInfo = await page.evaluate(() => ({
    labels: [...document.querySelectorAll('#settings [data-action="mode"]')].map(b => b.dataset.mode + ':' + b.textContent.trim()),
    on: document.querySelector('#settings [data-action="mode"].is-on')?.dataset.mode,
  }))
  check('settings(主题): 外观 segmented control offers 跟随系统 / 浅色 / 深色 with the persisted mode highlighted', modeInfo.labels.length === 3 && modeInfo.labels[0] === 'system:跟随系统' && modeInfo.labels[1] === 'light:浅色' && modeInfo.labels[2] === 'dark:深色' && modeInfo.on === 'system', JSON.stringify(modeInfo))
  await page.click('#settings [data-action="mode"][data-mode="dark"]')
  await until(() => diskState().themeMode === 'dark' && page.evaluate(() => window.__themePreference === 'dark'), { label: 'settings mode dark → host setTheme(dark)' })
  check('appearance: clicking 深色 persists themeMode=dark and calls ctx.theme.setTheme(dark)', await page.evaluate(() => window.__themeCalls.includes('dark') && document.querySelector('#settings [data-action="mode"].is-on')?.dataset.mode === 'dark'))
  await page.click('#settings [data-action="mode"][data-mode="light"]')
  await until(() => diskState().themeMode === 'light' && page.evaluate(() => window.__themePreference === 'light'), { label: 'settings mode light → host setTheme(light)' })
  check('appearance: clicking 浅色 persists themeMode=light and calls ctx.theme.setTheme(light)', await page.evaluate(() => window.__themeCalls.includes('light') && document.querySelector('#settings [data-action="mode"].is-on')?.dataset.mode === 'light'))
  await page.evaluate(() => { window.__themePreference = 'dark'; window.__emitThemeChange() })
  await until(() => diskState().themeMode === 'dark', { label: 'host preference edit mirrored to plugin state' })
  check('appearance: a preference change coming from DSH itself is mirrored into state.themeMode', await page.evaluate(() => document.querySelector('#settings [data-action="mode"].is-on')?.dataset.mode === 'dark'))
  await page.click('#settings [data-action="mode"][data-mode="system"]')
  await until(() => diskState().themeMode === 'system' && page.evaluate(() => window.__themePreference === 'system'), { label: 'settings mode system → host setTheme(system)' })
  check('appearance: clicking 跟随系统 persists themeMode=system and calls ctx.theme.setTheme(system)', true)

  // ── 4. the 4 curated themes each carry their own interaction skin ──────────
  const skins = []
  for (const [id, expectedRadius] of [['official.cinnabar', '6px'], ['official.amber', '8px'], ['official.lavender', '14px'], ['official.ripple', '10px']]) {
    await page.click(`#settings .vyra-grid-tiles .vyra-pack-tile[data-id="${id}"]`)
    await until(() => page.evaluate(id => document.body.dataset.vyraPack === id, id), { label: `skin ${id}` })
    const info = await page.evaluate(() => ({
      rBtn: getComputedStyle(document.querySelector('#settings .vyra-settings')).getPropertyValue('--vyra-r-btn').trim(),
      rDialog: getComputedStyle(document.querySelector('#settings .vyra-settings')).getPropertyValue('--vyra-r-dialog').trim(),
    }))
    skins.push({ id, expectedRadius, ...info })
  }
  check('themes: each of the 4 curated themes applies its own interaction skin (button radius 6/8/14/10px, dialog radius 12/16/24/20px)',
    skins.every(s => s.rBtn === s.expectedRadius) && skins.map(s => s.rDialog).join(',') === '12px,16px,24px,20px' && diskState().active === 'official.ripple', JSON.stringify(skins))
  check('themes: switching themes keeps the pinned default video wallpaper wp.rain-window-video (theme = colour + interaction only)', diskState().wallpaperId === 'wp.rain-window-video' && diskState().wallpaperEnabled === true && await page.evaluate(() => document.getElementById('vyra-theme-wallpaper')?.dataset.wallpaper === 'wp.rain-window-video'))

  // ── 4b. 官方原版 (official.native): releases host tokens, hides wallpaper, native fallback only ──
  const beforeNative = await page.evaluate(() => ({ calls: window.__tokenCalls.length, released: window.__tokensReleased || 0 }))
  await page.click('#settings .vyra-mode-tile[data-id="official.native"]')
  await until(() => page.evaluate(() => document.body.dataset.vyraPack === 'official.native' && !document.getElementById('vyra-theme-wallpaper')?.classList.contains('is-on')), { label: '官方原版 active + wallpaper layer hidden' })
  const nativeInfo = await page.evaluate(() => ({
    active: document.body.dataset.vyraPack,
    layerOn: Boolean(document.getElementById('vyra-theme-wallpaper')?.classList.contains('is-on')),
    calls: window.__tokenCalls.length,
    released: window.__tokensReleased || 0,
    stillNativeClass: window.__themePreference,
    wpOn: document.body.classList.contains('vyra-wp-on'),
  }))
  check('官方原版: body=official.native, wallpaper layer hidden, host overrideTokens layer disposed (DSH original appearance restored)', nativeInfo.active === 'official.native' && nativeInfo.layerOn === false && nativeInfo.released > beforeNative.released && diskState().active === 'official.native' && diskState().wallpaperId === 'wp.rain-window-video', JSON.stringify({ nativeInfo, beforeNative }))
  await page.click('#settings .vyra-grid-tiles .vyra-pack-tile[data-id="official.ripple"]')
  await until(() => page.evaluate(() => document.body.dataset.vyraPack === 'official.ripple' && Boolean(document.getElementById('vyra-theme-wallpaper')?.classList.contains('is-on'))), { label: 'back from native to ripple + wallpaper visible' })
  check('官方原版: switching back to a curated theme re-applies host tokens and brings the wallpaper back',
    await page.evaluate(() => window.__tokenCalls.length > 0) && diskState().active === 'official.ripple' && await page.evaluate(() => document.getElementById('vyra-theme-wallpaper')?.dataset.wallpaper === 'wp.rain-window-video'))

  // ── 5. wallpaper tab: 21 bundled wallpapers (incl. default video) + 19 official download videos + 9 legacy market, un-check card, apply, follow, opacity, toggle ──
  await page.click('#settings [data-action="tab"][data-tab="wall"]')
  await until(() => page.evaluate(() => document.querySelectorAll('#settings .vyra-wall-grid .vyra-wall-card').length === 21 && document.querySelectorAll('#settings .vyra-market-wall').length === 28), { label: 'wallpaper tab: 21 bundled cards + 19 official download videos + 9 legacy market wallpapers' })
  const wallTabInfo = await page.evaluate(() => ({
    activeCard: document.querySelector('#settings .vyra-wall-card.is-active')?.dataset.id,
    filters: [...document.querySelectorAll('#settings .vyra-filter-row .vyra-chip-btn')].map(b => b.textContent.trim()),
    emptyUpload: Boolean(document.querySelector('#settings .vyra-empty')),
    builtinVideos: document.querySelectorAll('#settings .vyra-wall-grid .vyra-wall-badge').length,
    flowBadge: document.querySelector('#settings .vyra-wall-card[data-id="wp.rain-window-video"] .vyra-wall-badge')?.textContent ?? '',
    officialRows: document.querySelectorAll('#settings .vyra-market-wall[data-id$="-video"]').length,
    officialLabels: [...document.querySelectorAll('#settings .vyra-market-wall')].filter(r => r.textContent.includes('官方动态 · 点击下载')).length,
    marketVideos: document.querySelectorAll('#settings .vyra-market-wall .vyra-wall-badge').length,
    installBtns: document.querySelectorAll('#settings [data-action="wp-install"]').length,
    officialInstall: document.querySelectorAll('#settings [data-action="wp-install"][data-id="market.star-whale-video"]').length,
    swhaleBundled: Boolean(document.querySelector('#settings .vyra-wall-card[data-id="wp.star-whale-video"]')),
    scrimLabel: document.querySelector('#settings .vyra-opacity-val')?.textContent,
    topNow: document.querySelector('#settings .vyra-card .vyra-current')?.textContent.replace(/\s+/g, ' ').trim() ?? '',
  }))
  check('wallpaper tab: wp.rain-window-video (5s video) highlighted, filters 全部/内置壁纸/动态视频/我的上传/壁纸市场, empty upload hint', wallTabInfo.activeCard === 'wp.rain-window-video' && wallTabInfo.filters.length === 5 && wallTabInfo.filters[1].includes('21') && wallTabInfo.filters[2].includes('19') && wallTabInfo.filters[4].includes('9') && wallTabInfo.emptyUpload, JSON.stringify(wallTabInfo))
  check('wallpaper tab: 21 bundled wallpapers include only default video; 19 official dynamic videos show 官方动态 · 点击下载; 9 legacy market rows remain; opacity label 80%', wallTabInfo.builtinVideos === 1 && wallTabInfo.flowBadge.includes('视频') && wallTabInfo.installBtns === 28 && wallTabInfo.officialRows === 19 && wallTabInfo.officialLabels === 19 && wallTabInfo.officialInstall === 1 && wallTabInfo.swhaleBundled === false && wallTabInfo.marketVideos === 21 && wallTabInfo.scrimLabel === '80%' && wallTabInfo.topNow.includes('雨夜窗台'), JSON.stringify(wallTabInfo))

  await page.click('#settings [data-action="wfilter"][data-filter="dynamic"]')
  await until(() => page.evaluate(() => document.querySelectorAll('#settings .vyra-wall-grid .vyra-wall-card').length === 0 && document.querySelectorAll('#settings .vyra-market-wall').length === 19 && document.querySelectorAll('#settings [data-action="wp-install"]').length === 19), { label: 'dynamic-only filter shows 19 official download videos' })
  check('wallpaper filter: 动态视频 tab shows only the 19 official videos with 下载并应用 buttons', await page.evaluate(() => document.querySelector('#settings .vyra-filter-row .vyra-chip-btn.is-on')?.dataset.filter === 'dynamic'))
  await page.click('#settings [data-action="wfilter"][data-filter="all"]')
  await until(() => page.evaluate(() => document.querySelectorAll('#settings .vyra-wall-grid .vyra-wall-card').length === 21 && document.querySelectorAll('#settings .vyra-market-wall').length === 28), { label: 'wall filter restored to all' })

  // v0.4.4: clicking the ACTIVE wallpaper card un-checks it (cancel), clicking again re-selects it.
  await page.click('#settings .vyra-wall-card[data-id="wp.rain-window-video"]')
  await until(() => diskState().wallpaperEnabled === false && page.evaluate(() => !document.getElementById('vyra-theme-wallpaper')?.classList.contains('is-on') && !document.getElementById('vyra-theme-wallpaper')?.querySelector('video.vyra-wp-video')), { label: 'video wallpaper unchecked from its card' })
  check('wallpaper card un-check (video): clicking active wp.rain-window-video card turns wallpaperEnabled off, hides layer + video, notice says 已取消勾选壁纸', await page.evaluate(() => !document.getElementById('vyra-theme-wallpaper')?.querySelector('video.vyra-wp-video')) && await page.evaluate(() => (document.querySelector('#settings .vyra-note.vyra-ok')?.textContent ?? '').includes('已取消勾选壁纸')) === true && await page.evaluate(() => document.querySelector('#settings .vyra-wall-card.is-active') === null), JSON.stringify(diskState().wallpaperEnabled))
  await page.click('#settings .vyra-wall-card[data-id="wp.rain-window-video"]')
  await until(() => diskState().wallpaperEnabled === true && page.evaluate(() => document.getElementById('vyra-theme-wallpaper')?.classList.contains('is-on') && Boolean(document.getElementById('vyra-theme-wallpaper')?.querySelector('video.vyra-wp-video'))), { label: 'video wallpaper re-applied from its card' })
  check('wallpaper card re-select: clicking the unchecked wp.rain-window-video card applies it again (state on, wallpaperId=wp.rain-window-video, video back)', diskState().wallpaperId === 'wp.rain-window-video' && await page.evaluate(() => document.getElementById('vyra-theme-wallpaper')?.dataset.wallpaper === 'wp.rain-window-video'))

  // Image wallpaper: apply → dialog background uses the picture → un-check → re-apply.
  await page.click('#settings .vyra-wall-card[data-id="wp.ink-bamboo"]')
  await until(() => page.evaluate(() => document.getElementById('vyra-theme-wallpaper')?.dataset.wallpaper === 'wp.ink-bamboo' && (document.getElementById('vyra-theme-wallpaper')?.querySelector('.vyra-wp-buf.is-active')?.style.backgroundImage ?? '').includes('ink-bamboo.jpg')), { label: 'apply wp.ink-bamboo' })
  check('wallpaper apply: wp.ink-bamboo pinned (state.wallpaperId=wp.ink-bamboo, asset served), dialog background uses the image (vyra-wp-on + 73%/79% tint at opacity 80)',
    diskState().wallpaperId === 'wp.ink-bamboo' && await page.evaluate(() => {
      const l = document.body.style.getPropertyValue('--vyra-dialog-image-light')
      const d = document.body.style.getPropertyValue('--vyra-dialog-image-dark')
      return document.body.classList.contains('vyra-wp-on') && l.includes('id=wp.ink-bamboo') && l.includes('ink-bamboo.jpg') && l.includes(' 73%, transparent') && d.includes(' 79%, transparent')
    }), JSON.stringify({ st: diskState().wallpaperId }))
  await page.click('#settings .vyra-wall-card[data-id="wp.ink-bamboo"]')
  await until(() => diskState().wallpaperEnabled === false && page.evaluate(() => !document.getElementById('vyra-theme-wallpaper')?.classList.contains('is-on')), { label: 'image wallpaper unchecked from its card' })
  check('wallpaper card un-check (image): clicking active wp.ink-bamboo card turns wallpaperEnabled off and clears dialog wallpaper vars',
    diskState().wallpaperEnabled === false && await page.evaluate(() => !document.body.classList.contains('vyra-wp-on') && document.body.style.getPropertyValue('--vyra-dialog-image-light') === ''))
  await page.click('#settings .vyra-wall-card[data-id="wp.ink-bamboo"]')
  await until(async () => diskState().wallpaperEnabled === true && await page.evaluate(() => document.getElementById('vyra-theme-wallpaper')?.dataset.wallpaper === 'wp.ink-bamboo'), { label: 'wp.ink-bamboo re-applied' })

  await page.click('#settings [data-action="wp-follow"]')
  await until(() => page.evaluate(() => document.getElementById('vyra-theme-wallpaper')?.dataset.wallpaper === 'wp.deepsea-library'), { label: 'follow theme → wp.deepsea-library' })
  check('wallpaper follow theme: wallpaperId back to null, resolves to wp.deepsea-library, active card highlights wp.deepsea-library', diskState().wallpaperId === null && await page.evaluate(() => document.querySelector('#settings .vyra-wall-card.is-active')?.dataset.id === 'wp.deepsea-library'))

  // opacity slider (input = live preview, change = persist)
  await page.evaluate(() => {
    const r = document.querySelector('#settings input[data-action="wp-opacity"]')
    r.value = '42'
    r.dispatchEvent(new Event('input', { bubbles: true }))
    r.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await until(async () => diskState().wallpaperOpacity === 42, { label: 'wallpaperOpacity=42' })
  await until(() => page.evaluate(() => !document.getElementById('vyra-theme-wallpaper')?.classList.contains('is-scrubbing')), { label: 'scrubbing class cleared' })
  const opacity = await page.evaluate(() => ({
    v: document.getElementById('vyra-theme-wallpaper')?.style.getPropertyValue('--vyra-wp-opacity'),
    label: document.querySelector('#settings .vyra-opacity-val')?.textContent,
    scrubbing: Boolean(document.getElementById('vyra-theme-wallpaper')?.classList.contains('is-scrubbing')),
    dialog: document.body.style.getPropertyValue('--vyra-dialog-image-light'),
  }))
  check('opacity slider: live preview + persisted 42% → --vyra-wp-opacity 0.42, scrubbing cleared, dialog tint follows opacity', opacity.v === '0.42' && opacity.label === '42%' && opacity.scrubbing === false && opacity.dialog.includes('id=wp.deepsea-library') && !opacity.dialog.includes('ink-bamboo.jpg'), JSON.stringify(opacity))
  await page.evaluate(() => {
    const r = document.querySelector('#settings input[data-action="wp-opacity"]')
    r.value = '80'
    r.dispatchEvent(new Event('input', { bubbles: true }))
    r.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await until(() => diskState().wallpaperOpacity === 80, { label: 'wallpaperOpacity restored 80' })

  await page.click('#settings [data-action="wallpaper-toggle"]')
  await until(() => page.evaluate(() => !document.getElementById('vyra-theme-wallpaper')?.classList.contains('is-on')), { label: 'wallpaper off' })
  check('wallpaper toggle off: layer hidden, persisted, host tokens back to opaque', diskState().wallpaperEnabled === false && await page.evaluate(() => !JSON.stringify(window.__tokenCalls.at(-1)).includes('color-mix')))
  await page.click('#settings [data-action="wallpaper-toggle"]')
  await until(() => page.evaluate(() => Boolean(document.getElementById('vyra-theme-wallpaper')?.classList.contains('is-on')) && JSON.stringify(window.__tokenCalls.at(-1)).includes('color-mix')), { label: 'wallpaper on again + translucent tokens' })
  check('wallpaper toggle on: layer visible + translucent host tokens', diskState().wallpaperEnabled === true && await page.evaluate(() => document.getElementById('vyra-theme-wallpaper')?.dataset.wallpaper === 'wp.deepsea-library'))

  // 壁纸接管总开关：关闭后不建壁纸层、清掉弹窗背景、透明底色退回不透明主题色；已选壁纸保留；重新开启恢复
  await page.click('#settings [data-action="wallpaper-takeover"]')
  await until(() => page.evaluate(() => !document.getElementById('vyra-theme-wallpaper') && !document.body.classList.contains('vyra-wp-on') && !JSON.stringify(window.__tokenCalls.at(-1)).includes('color-mix')), { label: 'wallpaper takeover off' })
  await until(() => diskState().wallpaperTakeover === false, { label: 'wallpaperTakeover=false persisted' })
  const takeoverOff = await page.evaluate(() => ({
    layer: Boolean(document.getElementById('vyra-theme-wallpaper')),
    dialogLight: document.body.style.getPropertyValue('--vyra-dialog-image-light'),
    dialogDark: document.body.style.getPropertyValue('--vyra-dialog-image-dark'),
    activeCard: document.querySelectorAll('#settings .vyra-wall-card.is-active').length,
    btn: document.querySelector('#settings [data-action="wallpaper-takeover"]')?.textContent.trim(),
    status: document.querySelector('#settings .vyra-card .vyra-current')?.textContent.replace(/\s+/g, ' ').trim() ?? '',
    note: document.querySelector('#settings [data-action="wallpaper-takeover"]')?.closest('.vyra-row')?.querySelector('.vyra-note')?.textContent ?? '',
  }))
  check('壁纸接管 off: layer removed from DOM, dialog vars cleared, host tokens opaque, wallpaper choice kept (enabled=true / id=null), UI shows 已关闭',
    diskState().wallpaperTakeover === false && diskState().wallpaperEnabled === true && diskState().wallpaperId === null &&
    takeoverOff.layer === false && takeoverOff.dialogLight === '' && takeoverOff.dialogDark === '' && takeoverOff.activeCard === 0 &&
    takeoverOff.btn === '已关闭' && takeoverOff.status.includes('壁纸接管已关闭') && takeoverOff.note.includes('不建壁纸层'), JSON.stringify(takeoverOff))

  await page.click('#settings [data-action="wallpaper-takeover"]')
  await until(() => page.evaluate(() => Boolean(document.getElementById('vyra-theme-wallpaper')?.classList.contains('is-on')) && JSON.stringify(window.__tokenCalls.at(-1)).includes('color-mix')), { label: 'wallpaper takeover back on' })
  await until(() => diskState().wallpaperTakeover === true, { label: 'wallpaperTakeover=true persisted' })
  check('壁纸接管 on: layer re-created with the kept wallpaper (wp.deepsea-library) + translucent host tokens + active card restored',
    diskState().wallpaperTakeover === true && await page.evaluate(() => document.getElementById('vyra-theme-wallpaper')?.dataset.wallpaper === 'wp.deepsea-library' && document.body.classList.contains('vyra-wp-on') && document.querySelectorAll('#settings .vyra-wall-card.is-active').length === 1))

  // 接管关闭时点壁纸卡片 = 明确要显示这张壁纸 → 自动重新开启接管
  await page.click('#settings [data-action="wallpaper-takeover"]')
  await until(() => diskState().wallpaperTakeover === false && page.evaluate(() => !document.getElementById('vyra-theme-wallpaper')), { label: 'takeover off again' })
  await page.click('#settings .vyra-wall-card[data-id="wp.ink-bamboo"]')
  await until(() => page.evaluate(() => document.getElementById('vyra-theme-wallpaper')?.dataset.wallpaper === 'wp.ink-bamboo' && document.getElementById('vyra-theme-wallpaper')?.classList.contains('is-on')), { label: 'clicking a wallpaper card re-enables takeover' })
  check('壁纸接管 off → clicking a wallpaper card takes it back over (state takeover=true, id=wp.ink-bamboo, layer visible)',
    diskState().wallpaperTakeover === true && diskState().wallpaperId === 'wp.ink-bamboo' && await page.evaluate(() => document.querySelector('#settings .vyra-wall-card.is-active')?.dataset.id === 'wp.ink-bamboo'))

  // ── 6. upload a local image → applied → served → deleted ──────────────────
  await page.setInputFiles('#settings input[data-action="wp-upload"]', uploadPhoto)
  await until(() => /^upload\./.test(diskState().wallpaperId ?? ''), { label: 'upload applied' })
  const uploaded = await page.evaluate(() => {
    const wl = document.getElementById('vyra-theme-wallpaper')
    return { id: wl?.dataset.wallpaper, bg: wl?.querySelector('.vyra-wp-buf.is-active')?.style.backgroundImage ?? '' }
  })
  const uploadId = diskState().wallpaperId
  const uploadAsset = await page.evaluate(async id => {
    const st = await (await fetch('/api/vyra-theme/state')).json()
    const meta = st.wallpapers.find(w => w.id === id)
    const res = await fetch(`/api/vyra-theme/asset?id=${encodeURIComponent(id)}&version=${encodeURIComponent(meta.version)}&file=${encodeURIComponent(meta.file)}`)
    return { name: meta.name, kind: meta.kind, status: res.status, type: res.headers.get('content-type'), size: (await res.arrayBuffer()).byteLength, listed: st.wallpapers.some(w => w.id === id && w.source === 'user') }
  }, uploadId)
  check('upload (image): local JPEG stored as upload.*, applied immediately, served via asset route', /^upload\./.test(uploadId) && uploaded.id === uploadId && uploaded.bg.includes(uploadId) && uploadAsset.status === 200 && uploadAsset.type === 'image/jpeg' && uploadAsset.size > 50_000 && uploadAsset.listed && uploadAsset.name === 'ink-bamboo', JSON.stringify({ uploadId, uploadAsset }))
  await until(() => page.evaluate(() => document.querySelectorAll('#settings .vyra-user-card').length === 1), { label: 'upload card in 我的上传' })
  check('upload (image): 我的上传 shows the uploaded card with 删除 button', await page.evaluate(() => Boolean(document.querySelector('#settings .vyra-user-card [data-action="wp-remove"]'))))

  await page.click('#settings .vyra-user-card [data-action="wp-remove"]')
  await until(() => diskState().wallpaperId === null && page.evaluate(() => document.querySelectorAll('#settings .vyra-user-card').length === 0), { label: 'upload removed' })
  check('upload delete: upload.* gone, falls back to follow-the-theme (wp.deepsea-library)', diskState().wallpaperId === null && (await page.evaluate(() => document.getElementById('vyra-theme-wallpaper')?.dataset.wallpaper)) === 'wp.deepsea-library')

  // ── 6b. upload a local VIDEO → click the active video card to un-check it (v0.4.4 bug fix) ──
  await page.setInputFiles('#settings input[data-action="wp-upload"]', uploadVideo)
  await until(() => /^upload\./.test(diskState().wallpaperId ?? '') && page.evaluate(() => Boolean(document.getElementById('vyra-theme-wallpaper')?.querySelector('video.vyra-wp-video'))), { label: 'uploaded video wallpaper applied' })
  const uploadVideoId = diskState().wallpaperId
  const uploadVideoInfo = await page.evaluate(async id => {
    const st = await (await fetch('/api/vyra-theme/state')).json()
    const meta = st.wallpapers.find(w => w.id === id)
    const v = document.querySelector('#vyra-theme-wallpaper video.vyra-wp-video')
    return { kind: meta?.kind, name: meta?.name, src: v?.getAttribute('src') ?? '' }
  }, uploadVideoId)
  check('upload (video): MP4 stored as upload.* and rendered as <video>', uploadVideoInfo.kind === 'video' && uploadVideoInfo.src.includes(uploadVideoId) && uploadVideoInfo.name === 'rain-window-video', JSON.stringify(uploadVideoInfo))
  await page.click('#settings .vyra-user-card .vyra-wall-card')
  await until(() => diskState().wallpaperEnabled === false && page.evaluate(() => !document.getElementById('vyra-theme-wallpaper')?.classList.contains('is-on') && !document.getElementById('vyra-theme-wallpaper')?.querySelector('video.vyra-wp-video')), { label: 'uploaded video video card un-check' })
  check('upload (video) un-check: clicking the active uploaded-video card turns wallpaperEnabled off, hides the <video> layer, shows 已取消勾选壁纸 notice',
    diskState().wallpaperEnabled === false && await page.evaluate(() => (document.querySelector('#settings .vyra-note.vyra-ok')?.textContent ?? '').includes('已取消勾选壁纸')) && await page.evaluate(() => document.querySelector('#settings .vyra-user-card .vyra-wall-card.is-active') === null))
  await page.click('#settings .vyra-user-card .vyra-wall-card')
  await until(() => diskState().wallpaperEnabled === true && page.evaluate(() => Boolean(document.getElementById('vyra-theme-wallpaper')?.querySelector('video.vyra-wp-video'))), { label: 'uploaded video re-applied' })
  check('upload (video) re-select: clicking the card again re-applies the uploaded video', diskState().wallpaperId === uploadVideoId)
  await page.click('#settings .vyra-user-card [data-action="wp-remove"]')
  await until(() => diskState().wallpaperId === null && page.evaluate(() => document.querySelectorAll('#settings .vyra-user-card').length === 0), { label: 'uploaded video removed' })
  check('upload (video) delete: upload.* video removed, falls back to follow-the-theme (wp.deepsea-library)', diskState().wallpaperId === null && await page.evaluate(() => document.getElementById('vyra-theme-wallpaper')?.dataset.wallpaper === 'wp.deepsea-library'))

  // ── 7. wallpaper market: official dynamic video download on click, then legacy image/video download + un-check + delete ───
  await page.click('#settings [data-action="wp-install"][data-id="market.star-whale-video"]')
  await until(() => diskState().wallpaperId === 'market.star-whale-video' && existsSync(join(dataDir, 'wallpapers', 'market.star-whale-video', 'wallpaper.mp4')), { label: 'official market.star-whale-video downloaded + applied' })
  await until(() => page.evaluate(() => Boolean(document.getElementById('vyra-theme-wallpaper')?.querySelector('video.vyra-wp-video'))), { label: 'official dynamic video element' })
  const officialVid = await page.evaluate(() => {
    const wl = document.getElementById('vyra-theme-wallpaper')
    const row = document.querySelector('#settings .vyra-market-wall[data-id="market.star-whale-video"]')
    return {
      id: wl?.dataset.wallpaper,
      src: wl?.querySelector('video.vyra-wp-video')?.getAttribute('src') ?? '',
      rowText: row?.textContent.replace(/\s+/g, ' ').trim() ?? '',
      thumb: row?.querySelector('.vyra-market-wall-face')?.getAttribute('style') ?? '',
    }
  })
  const officialSize = existsSync(join(dataDir, 'wallpapers', 'market.star-whale-video', 'wallpaper.mp4')) ? statSync(join(dataDir, 'wallpapers', 'market.star-whale-video', 'wallpaper.mp4')).size : 0
  check('official dynamic video: clicking 下载并应用 downloads market.star-whale-video from market, saves 3MB+ mp4 locally, renders looping <video>, local thumb served', officialVid.id === 'market.star-whale-video' && officialVid.src.includes('market.star-whale-video') && officialVid.src.includes('wallpaper.mp4') && officialSize > 1_000_000 && officialVid.thumb.includes('id=market.star-whale-video') && officialVid.thumb.includes('thumb.jpg') && Boolean(diskState().installedWallpapers['market.star-whale-video']) && officialVid.rowText.includes('使用中'), JSON.stringify({ officialVid, officialSize }))
  await page.click('#settings [data-action="wp-remove"][data-id="market.star-whale-video"]')
  await until(() => diskState().installedWallpapers['market.star-whale-video'] === undefined && !existsSync(join(dataDir, 'wallpapers', 'market.star-whale-video')), { label: 'official dynamic video removed' })
  check('official dynamic video delete: removes cached mp4 + dir and returns to downloadable row', await page.evaluate(() => Boolean(document.querySelector('#settings [data-action="wp-install"][data-id="market.star-whale-video"]'))) && diskState().wallpaperId === null)

  await page.click('#settings [data-action="wp-install"][data-id="market.petal"]')
  await until(() => diskState().wallpaperId === 'market.petal' && existsSync(join(dataDir, 'wallpapers', 'market.petal', 'wallpaper.jpg')), { label: 'market.petal installed + applied' })
  const petalInfo = await page.evaluate(() => {
    const wl = document.getElementById('vyra-theme-wallpaper')
    const row = document.querySelector('#settings .vyra-market-wall[data-id="market.petal"]')
    const remoteRow = [...document.querySelectorAll('#settings .vyra-market-wall')].find(r => r.textContent.includes('橙黄橘绿'))
    return {
      id: wl?.dataset.wallpaper,
      bg: wl?.querySelector('.vyra-wp-buf.is-active')?.style.backgroundImage ?? '',
      thumb: row?.querySelector('.vyra-market-wall-face')?.getAttribute('style') ?? '',
      remoteThumb: remoteRow?.querySelector('.vyra-market-wall-face')?.getAttribute('style') ?? '',
      hasDataId: Boolean(row),
    }
  })
  check('market wallpaper: market.petal downloaded (sha256 ok), applied, local thumb served; uninstalled rows use remote market thumbs', petalInfo.id === 'market.petal' && petalInfo.bg.includes('market.petal') && petalInfo.bg.includes('wallpaper.jpg') && petalInfo.thumb.includes('id=market.petal') && petalInfo.thumb.includes('thumb.jpg') && petalInfo.remoteThumb.includes('/market/wallpapers/thumbs/') && Boolean(diskState().installedWallpapers['market.petal']), JSON.stringify(petalInfo))

  await page.click('#settings [data-action="wp-install"][data-id="market.afterglow-loop"]')
  await until(() => diskState().wallpaperId === 'market.afterglow-loop' && existsSync(join(dataDir, 'wallpapers', 'market.afterglow-loop', 'wallpaper.mp4')), { label: 'market.afterglow-loop installed + applied' })
  await until(() => page.evaluate(() => Boolean(document.getElementById('vyra-theme-wallpaper')?.querySelector('video.vyra-wp-video'))), { label: 'video wallpaper element' })
  const vid = await page.evaluate(() => ({ id: document.getElementById('vyra-theme-wallpaper')?.dataset.wallpaper, src: document.getElementById('vyra-theme-wallpaper')?.querySelector('video.vyra-wp-video')?.getAttribute('src') ?? '' }))
  check('market video wallpaper: afterglow-loop (mp4, sha256 ok) rendered as looping <video>', vid.id === 'market.afterglow-loop' && vid.src.includes('market.afterglow-loop') && vid.src.includes('wallpaper.mp4'), JSON.stringify(vid))

  // v0.4.4: installed market video card is "✓ 使用中" and clicking it un-checks it instead of being disabled.
  const marketActiveBtn = await page.evaluate(() => {
    const b = document.querySelector('#settings .vyra-market-wall[data-id="market.afterglow-loop"] [data-action="wp-apply"]')
    return { text: b?.textContent.trim(), disabled: Boolean(b?.disabled) }
  })
  check('market video active button: shows ✓ 使用中 and is clickable (not disabled)', marketActiveBtn.text === '✓ 使用中' && marketActiveBtn.disabled === false, JSON.stringify(marketActiveBtn))
  await page.click('#settings .vyra-market-wall[data-id="market.afterglow-loop"] [data-action="wp-apply"]')
  await until(() => diskState().wallpaperEnabled === false && page.evaluate(() => !document.getElementById('vyra-theme-wallpaper')?.classList.contains('is-on') && !document.getElementById('vyra-theme-wallpaper')?.querySelector('video.vyra-wp-video')), { label: 'market video un-checked' })
  check('market video un-check: clicking ✓ 使用中 turns wallpaperEnabled off, hides the video layer, button reverts to 应用', await page.evaluate(() => document.querySelector('#settings .vyra-market-wall[data-id="market.afterglow-loop"] [data-action="wp-apply"]')?.textContent.trim() === '应用') && diskState().wallpaperId === 'market.afterglow-loop')
  await page.click('#settings .vyra-market-wall[data-id="market.afterglow-loop"] [data-action="wp-apply"]')
  await until(() => diskState().wallpaperEnabled === true && page.evaluate(() => Boolean(document.getElementById('vyra-theme-wallpaper')?.querySelector('video.vyra-wp-video'))), { label: 'market video re-applied' })
  check('market video re-select: clicking 应用 returns to ✓ 使用中 with the video playing again', await page.evaluate(() => document.querySelector('#settings .vyra-market-wall[data-id="market.afterglow-loop"] [data-action="wp-apply"]')?.textContent.trim() === '✓ 使用中') && diskState().wallpaperId === 'market.afterglow-loop')

  // delete both downloaded wallpapers from the market list
  await page.click('#settings [data-action="wp-remove"][data-id="market.petal"]')
  await until(() => diskState().installedWallpapers['market.petal'] === undefined && !existsSync(join(dataDir, 'wallpapers', 'market.petal')), { label: 'market.petal removed' })
  await page.click('#settings [data-action="wp-remove"][data-id="market.afterglow-loop"]')
  await until(() => diskState().installedWallpapers['market.afterglow-loop'] === undefined && !existsSync(join(dataDir, 'wallpapers', 'market.afterglow-loop')), { label: 'market.afterglow-loop removed' })
  await until(() => page.evaluate(() => document.querySelectorAll('#settings [data-action="wp-install"]').length === 28), { label: 'market rows re-rendered as 28 下载并应用 buttons' })
  check('market wallpaper delete: media + dirs removed, installedWallpapers empty, falls back to follow-theme wp.deepsea-library', Object.keys(diskState().installedWallpapers).length === 0 && diskState().wallpaperId === null && await page.evaluate(() => document.querySelectorAll('#settings [data-action="wp-install"]').length === 28 && document.getElementById('vyra-theme-wallpaper')?.dataset.wallpaper === 'wp.deepsea-library'))

  // ── 8. 跟随壁纸 (auto.wallpaper): palette re-derives when the wallpaper changes ──
  await page.click('#settings [data-action="tab"][data-tab="theme"]')
  await until(() => page.evaluate(() => Boolean(document.querySelector('#settings .vyra-mode-tile[data-id="auto.wallpaper"]'))), { label: 'theme tab for follow-wallpaper mode' })
  await page.click('#settings .vyra-mode-tile[data-id="auto.wallpaper"]')
  await until(() => page.evaluate(() => document.body.dataset.vyraPack === 'auto.wallpaper'), { label: 'follow-wallpaper mode active' })
  const followBefore = await page.evaluate(() => ({
    accent: getComputedStyle(document.body).getPropertyValue('--vyra-accent').trim(),
    tileText: document.querySelector('#settings .vyra-mode-tile[data-id="auto.wallpaper"]')?.textContent.replace(/\s+/g, ' ').trim() ?? '',
    wallId: document.getElementById('vyra-theme-wallpaper')?.dataset.wallpaper,
  }))
  await page.click('#settings [data-action="tab"][data-tab="wall"]')
  await until(() => page.evaluate(() => Boolean(document.querySelector('#settings .vyra-wall-card[data-id="wp.seaside-train"]'))), { label: 'wall tab for follow-wallpaper switch' })
  await page.click('#settings .vyra-wall-card[data-id="wp.seaside-train"]')
  await until(async () => (await page.evaluate(() => document.getElementById('vyra-theme-wallpaper')?.dataset.wallpaper === 'wp.seaside-train')) && diskState().wallpaperId === 'wp.seaside-train', { label: 'wallpaper switched to wp.seaside-train in auto mode' })
  const followAfter = await page.evaluate(() => {
    const css = document.getElementById('vyra-theme-css')?.textContent ?? ''
    const block = /body\[data-vyra-pack="auto\.wallpaper"\]\s*\{[^}]*\}/.exec(css)?.[0] ?? ''
    return {
      accent: getComputedStyle(document.body).getPropertyValue('--vyra-accent').trim(),
      active: document.body.dataset.vyraPack,
      cssHasRedHue: block.includes('--vyra-accent:'),
      blockHead: block.slice(0, 160),
    }
  })
  check('跟随壁纸: selecting auto.wallpaper derives a palette from the default video wp.rain-window-video (dynamic block present)', diskState().active === 'auto.wallpaper' && followBefore.accent.length > 0 && followBefore.wallId === 'wp.rain-window-video' && followBefore.tileText.includes('跟随壁纸'), JSON.stringify({ disk: diskState().active, ...followBefore }))
  check('跟随壁纸: switching wallpaper to wp.seaside-train re-derives --vyra-accent live while staying in auto.wallpaper mode', followAfter.active === 'auto.wallpaper' && followAfter.accent !== followBefore.accent && followAfter.cssHasRedHue, JSON.stringify({ before: followBefore.accent, ...followAfter }))
  // switch back to official.ripple for the remaining steps
  await page.click('#settings [data-action="tab"][data-tab="theme"]')
  await page.click('#settings .vyra-grid-tiles .vyra-pack-tile[data-id="official.ripple"]')
  await until(() => page.evaluate(() => document.body.dataset.vyraPack === 'official.ripple'), { label: 'back to official.ripple' })

  // ── 9. auto rules from the UI (自动切换 tab) + mood care copy ───────────────
  await page.click('#settings [data-action="tab"][data-tab="auto"]')
  await until(() => page.evaluate(() => Boolean(document.querySelector('#settings [data-action="auto-toggle"]'))), { label: 'auto tab' })
  check('auto tab: mood-care card explains dsh-vyra-mood-care in Chinese with the mapping', await page.evaluate(() => {
    const t = document.querySelector('#settings .vyra-care-card')?.textContent ?? ''
    return t.includes('dsh-vyra-mood-care') && t.includes('天青 · 雨夜窗台') && t.includes('朱砂 · 海边列车') && t.includes('天青 · 星河鲸梦') && !t.includes('星河鲸梦（动态）') && t.includes('自动觉察')
  }))
  const careToggle = await page.evaluate(() => ({
    text: document.querySelector('#settings [data-action="care-toggle"]')?.textContent.trim(),
    on: Boolean(document.querySelector('#settings [data-action="care-toggle"]')?.classList.contains('is-on')),
    row: document.querySelector('#settings [data-action="care-toggle"]')?.closest('.vyra-row')?.textContent.replace(/\s+/g, ' ').trim() ?? '',
  }))
  check('auto tab: 情绪关怀开关默认开启（已开启），说明自动识别对话情绪并弹出提示', careToggle.text === '已开启' && careToggle.on && careToggle.row.includes('情绪关怀') && careToggle.row.includes('页面顶部'), JSON.stringify(careToggle))
  await page.click('#settings [data-action="care-toggle"]')
  await until(() => diskState().moodCareEnabled === false && page.evaluate(() => document.querySelector('#settings [data-action="care-toggle"]')?.textContent.trim() === '已关闭'), { label: 'moodCareEnabled false persisted + button 已关闭' })
  check('auto tab: 关闭情绪关怀 → moodCareEnabled=false 写入 state.json，按钮显示已关闭', await page.evaluate(() => !document.querySelector('#settings [data-action="care-toggle"]')?.classList.contains('is-on')))
  await page.click('#settings [data-action="care-toggle"]')
  await until(() => diskState().moodCareEnabled === true && page.evaluate(() => document.querySelector('#settings [data-action="care-toggle"]')?.textContent.trim() === '已开启'), { label: 'moodCareEnabled true restored + button 已开启' })
  check('auto tab: 再次点击恢复情绪关怀 → moodCareEnabled=true', await page.evaluate(() => document.querySelector('#settings [data-action="care-toggle"]')?.classList.contains('is-on')))
  await page.click('#settings [data-action="auto-toggle"]')
  await until(() => diskState().auto.enabled === true, { label: 'auto on' })
  const prevActive = diskState().active
  await page.selectOption('#settings select[data-action="auto-mood"]', 'calm')
  await until(() => { const s2 = diskState(); return s2.auto.mood === 'calm' && s2.active !== prevActive }, { label: 'auto mood calm' })
  st = diskState()
  check('auto mood: picking 平静 switches to a calm-tagged curated pack, persists auto.mood, locks 60m, and rematches a calm wallpaper', ['official.ripple', 'official.lavender', 'official.amber'].includes(st.active) && st.auto.mood === 'calm' && st.history.at(-1).trigger === 'mood:calm' && st.lockUntil > Date.now() + 55 * 60_000 && Boolean(st.wallpaperId) && st.wallpaperId !== 'wp.seaside-train', JSON.stringify({ history: st.history.at(-1), wallpaperId: st.wallpaperId }))
  await page.evaluate(async () => {
    await fetch('/api/vyra-theme/state', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ wallpaperId: 'wp.seaside-train' }) })
  })
  await until(() => diskState().wallpaperId === 'wp.seaside-train', { label: 'restore seaside-train after mood rematch' })
  await until(() => page.evaluate(() => document.getElementById('vyra-theme-wallpaper')?.dataset.wallpaper === 'wp.seaside-train'), { timeout: 5000, label: 'client picks restored seaside-train' })

  await page.click('#settings input[data-action="auto-trigger"][data-trigger="time"]')
  await until(() => !diskState().auto.triggers.includes('time'), { label: 'trigger time removed' })
  await page.click('#settings input[data-action="auto-trigger"][data-trigger="mood"]')
  await until(() => diskState().auto.triggers.includes('mood'), { label: 'trigger mood added' })
  await until(() => page.evaluate(() => document.querySelector('#settings select[data-action="auto-interval"]')?.disabled === false), { label: 'interval select enabled' })
  await page.selectOption('#settings select[data-action="auto-interval"]', '15')
  await until(() => diskState().auto.intervalMinutes === 15, { label: 'interval 15' })
  await page.selectOption('#settings select[data-action="auto-avoid"]', '2')
  await until(() => diskState().auto.avoidRecent === 2, { label: 'avoidRecent 2' })
  st = diskState()
  check('auto rules: triggers=mood+season+interval, interval=15, avoidRecent=2 persisted', st.auto.triggers.join() === 'mood,season,interval' && st.auto.intervalMinutes === 15 && st.auto.avoidRecent === 2, JSON.stringify(st.auto))
  check('auto rules: history strip rendered in settings', await page.evaluate(() => document.querySelectorAll('#settings .vyra-history li').length > 0))

  // ── 10. header switcher: 4 curated + 2 modes + opacity + appearance ────────
  await page.evaluate(() => {
    window.__switcherCleanup = window.__mount(window.__slots.find(s => s.meta.name === 'conversation.session.header.utilities').comp, document.getElementById('hdr'))
  })
  await until(() => page.evaluate(() => Boolean(document.querySelector('#hdr .vyra-switcher-btn'))), { label: 'switcher pill' })
  const pill = await page.evaluate(() => ({
    text: document.querySelector('#hdr .vyra-switcher-btn').textContent.trim(),
    dot: document.querySelector('#hdr .vyra-switcher-dot')?.getAttribute('style') ?? '',
  }))
  check('switcher: pill shows the active pack name + wallpaper thumbnail', pill.text.length > 0 && pill.dot.includes('id=wp.'), JSON.stringify(pill))
  await page.click('#hdr .vyra-switcher-btn')
  await until(() => page.evaluate(() => document.querySelectorAll('#hdr .vyra-switcher-cell').length === 4 && document.querySelectorAll('#hdr .vyra-switcher-modes [data-vyra-action="pick"]').length === 2), { label: 'switcher grid open (4 cells + 2 modes)' })
  const swInfo = await page.evaluate(() => ({
    cells: [...document.querySelectorAll('#hdr .vyra-switcher-cell')].map(c => c.dataset.id),
    activeCount: document.querySelectorAll('#hdr .vyra-switcher-cell.is-active').length,
    swatchesOk: [...document.querySelectorAll('#hdr .vyra-switcher-swatch')].every(s => (s.getAttribute('style') ?? '').includes('id=wp.')),
    modes: [...document.querySelectorAll('#hdr .vyra-switcher-modes [data-vyra-action="pick"]')].map(b => b.dataset.id + ':' + b.textContent.trim()),
    foot: document.querySelector('#hdr .vyra-switcher-foot')?.textContent ?? '',
  }))
  check('switcher: panel lists 4 curated packed cells with wallpaper swatches, 模式 row 官方原版 / 跟随壁纸, footer 更多壁纸与上传：设置 › 主题与壁纸', swInfo.cells.join() === 'official.ripple,official.lavender,official.amber,official.cinnabar' && swInfo.activeCount === 1 && swInfo.swatchesOk && swInfo.modes[0] === 'official.native:官方原版' && swInfo.modes[1] === 'auto.wallpaper:跟随壁纸' && swInfo.foot.includes('主题与壁纸'), JSON.stringify(swInfo))

  // v0.4.5: quick wallpaper strip in the header switcher.
  const swWps = await page.evaluate(() => ({
    ids: [...document.querySelectorAll('#hdr .vyra-switcher-wps .vyra-switcher-wp')].map(b => b.dataset.wp),
    active: [...document.querySelectorAll('#hdr .vyra-switcher-wp.is-active')].map(b => b.dataset.wp),
    hasVideo: Boolean(document.querySelector('#hdr .vyra-switcher-wp[data-wp="wp.rain-window-video"] .vyra-switcher-wp-play')),
    follow: Boolean(document.querySelector('#hdr .vyra-switcher-link[data-vyra-action="follow"]')),
    thumbsOk: [...document.querySelectorAll('#hdr .vyra-switcher-wp-thumb')].every(t => (t.getAttribute('style') ?? '').includes('id=wp.')),
    head: document.querySelector('#hdr .vyra-switcher-wps-head')?.textContent.replace(/\s+/g, ' ').trim() ?? '',
  }))
  check('switcher: 壁纸快捷区只列 21 张随包内置壁纸缩略图（含默认视频徽标），当前 wp.seaside-train 高亮，带跟随主题入口', swWps.ids.length === 21 && swWps.ids.includes('wp.rain-window-video') && swWps.ids.includes('wp.rain-window') && swWps.ids.includes('wp.whale-girl') && !swWps.ids.includes('wp.whale-girl-video') && swWps.active.join() === 'wp.seaside-train' && swWps.hasVideo && swWps.follow && swWps.thumbsOk && swWps.head.includes('跟随主题'), JSON.stringify(swWps))
  await page.click('#hdr .vyra-switcher-wp[data-wp="wp.rain-window"]')
  await until(() => diskState().wallpaperId === 'wp.rain-window' && page.evaluate(() => document.getElementById('vyra-theme-wallpaper')?.dataset.wallpaper === 'wp.rain-window'), { label: 'switcher quick wallpaper wp.rain-window' })
  const swWpAfter = await page.evaluate(() => ({
    panelOpen: Boolean(document.querySelector('#hdr .vyra-switcher-panel')),
    active: [...document.querySelectorAll('#hdr .vyra-switcher-wp.is-active')].map(b => b.dataset.wp),
    bg: document.getElementById('vyra-theme-wallpaper')?.querySelector('.vyra-wp-buf.is-active')?.style.backgroundImage ?? '',
  }))
  check('switcher: 点击壁纸缩略图立即切换 wp.rain-window，面板保持打开用于连续快速切换，选中态跟随', diskState().wallpaperId === 'wp.rain-window' && diskState().wallpaperEnabled === true && swWpAfter.panelOpen && swWpAfter.active.join() === 'wp.rain-window' && swWpAfter.bg.includes('rain-window.jpg'), JSON.stringify(swWpAfter))
  await page.click('#hdr .vyra-switcher-wp[data-wp="wp.seaside-train"]')
  await until(() => diskState().wallpaperId === 'wp.seaside-train' && page.evaluate(() => document.getElementById('vyra-theme-wallpaper')?.dataset.wallpaper === 'wp.seaside-train'), { label: 'switcher quick wallpaper back to wp.seaside-train' })
  check('switcher: 再点另一张壁纸（wp.seaside-train）立即切回，状态持久化到磁盘', diskState().wallpaperId === 'wp.seaside-train' && await page.evaluate(() => [...document.querySelectorAll('#hdr .vyra-switcher-wp.is-active')].map(b => b.dataset.wp).join() === 'wp.seaside-train'))

  const swOp = await page.evaluate(() => {
    const r = document.querySelector('#hdr input[data-vyra-opacity]')
    return { value: r?.value, min: r?.min, max: r?.max, label: document.querySelector('#hdr .vyra-switcher-op-val')?.textContent, row: document.querySelector('#hdr .vyra-switcher-opacity')?.textContent.replace(/\s+/g, ' ').trim() }
  })
  check('switcher: panel carries a 壁纸透明度 slider (0–100) showing the current 80%, so text in dialogs/chats can be made clearer from the top bar', swOp.value === '80' && swOp.min === '0' && swOp.max === '100' && swOp.label === '80%' && swOp.row.includes('壁纸透明度'), JSON.stringify(swOp))
  await page.evaluate(() => {
    const r = document.querySelector('#hdr input[data-vyra-opacity]')
    r.value = '60'
    r.dispatchEvent(new Event('input', { bubbles: true }))
  })
  const swPreview = await page.evaluate(() => ({
    v: document.getElementById('vyra-theme-wallpaper')?.style.getPropertyValue('--vyra-wp-opacity'),
    label: document.querySelector('#hdr .vyra-switcher-op-val')?.textContent,
    dialog: document.body.style.getPropertyValue('--vyra-dialog-image-light'),
  }))
  check('switcher: dragging the opacity slider live-previews 0.6, updates the % label and fades the dialog wallpaper tint (80% tint at 60%)', swPreview.v === '0.6' && swPreview.label === '60%' && swPreview.dialog.includes(' 80%, transparent') && swPreview.dialog.includes('id=wp.seaside-train'), JSON.stringify({ v: swPreview.v, label: swPreview.label, dialog: swPreview.dialog.slice(0, 120) }))
  await page.evaluate(() => {
    const r = document.querySelector('#hdr input[data-vyra-opacity]')
    r.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await until(() => diskState().wallpaperOpacity === 60, { label: 'switcher opacity persisted 60' })
  await page.evaluate(() => {
    const r = document.querySelector('#hdr input[data-vyra-opacity]')
    r.value = '80'
    r.dispatchEvent(new Event('input', { bubbles: true }))
    r.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await until(() => diskState().wallpaperOpacity === 80, { label: 'switcher opacity restored 80' })
  check('switcher: releasing the slider persists wallpaperOpacity to disk (60 → 80)', true)

  const swModes = await page.evaluate(() => [...document.querySelectorAll('#hdr [data-vyra-action="mode"]')].map(b => b.dataset.mode + ':' + b.textContent.trim() + ':' + b.getAttribute('aria-pressed')))
  check('switcher: panel carries 外观 跟随系统 / 浅色 / 深色 buttons (跟随系统 pressed)', swModes.length === 3 && swModes[0] === 'system:跟随系统:true' && swModes[1] === 'light:浅色:false' && swModes[2] === 'dark:深色:false', JSON.stringify(swModes))
  await page.click('#hdr [data-vyra-action="mode"][data-mode="dark"]')
  await until(() => diskState().themeMode === 'dark' && page.evaluate(() => window.__themePreference === 'dark'), { label: 'switcher mode dark' })
  check('switcher: clicking 深色 flips appearance via host setTheme and keeps the panel open with 深色 active', await page.evaluate(() => Boolean(document.querySelector('#hdr .vyra-switcher-panel')) && document.querySelector('#hdr [data-vyra-action="mode"].is-active')?.dataset.mode === 'dark'))
  await page.click('#hdr [data-vyra-action="mode"][data-mode="light"]')
  await until(() => diskState().themeMode === 'light' && page.evaluate(() => window.__themePreference === 'light'), { label: 'switcher mode light' })
  check('switcher: clicking 浅色 flips appearance and highlights 浅色', await page.evaluate(() => document.querySelector('#hdr [data-vyra-action="mode"].is-active')?.dataset.mode === 'light'))
  await page.click('#hdr [data-vyra-action="mode"][data-mode="system"]')
  await until(() => diskState().themeMode === 'system' && page.evaluate(() => window.__themePreference === 'system'), { label: 'switcher mode system' })
  check('switcher: clicking 跟随系统 restores system preference', await page.evaluate(() => document.querySelector('#hdr [data-vyra-action="mode"].is-active')?.dataset.mode === 'system'))

  // switcher mode row: 官方原版 / 跟随壁纸 are one click away from the top bar too.
  await page.click('#hdr .vyra-switcher-modes [data-vyra-action="pick"][data-id="official.native"]')
  await until(() => page.evaluate(() => document.body.dataset.vyraPack === 'official.native' && !document.getElementById('vyra-theme-wallpaper')?.classList.contains('is-on')), { label: 'switcher pick 官方原版' })
  check('switcher: 模式 › 官方原版 applies official.native, closes the panel, hides wallpaper', diskState().active === 'official.native' && await page.evaluate(() => !document.querySelector('#hdr .vyra-switcher-panel')))
  await page.click('#hdr .vyra-switcher-btn')
  await until(() => page.evaluate(() => Boolean(document.querySelector('#hdr .vyra-switcher-modes [data-vyra-action="pick"][data-id="auto.wallpaper"]'))), { label: 'switcher reopen in native' })
  await page.click('#hdr .vyra-switcher-modes [data-vyra-action="pick"][data-id="auto.wallpaper"]')
  await until(() => page.evaluate(() => document.body.dataset.vyraPack === 'auto.wallpaper' && document.getElementById('vyra-theme-wallpaper')?.classList.contains('is-on')), { label: 'switcher pick 跟随壁纸' })
  check('switcher: 模式 › 跟随壁纸 applies auto.wallpaper and brings the wallpaper (wp.seaside-train) back', diskState().active === 'auto.wallpaper' && await page.evaluate(() => document.getElementById('vyra-theme-wallpaper')?.dataset.wallpaper === 'wp.seaside-train'))
  await page.click('#hdr .vyra-switcher-btn')
  await until(() => page.evaluate(() => Boolean(document.querySelector('#hdr .vyra-switcher-cell[data-id="official.lavender"]'))), { label: 'switcher reopen in auto' })
  await page.click('#hdr .vyra-switcher-cell[data-id="official.lavender"]')
  await until(() => page.evaluate(() => document.body.dataset.vyraPack === 'official.lavender'), { label: 'switcher pick lavender' })
  check('switcher: clicking a curated cell applies the pack + closes the panel + keeps the pinned wallpaper', diskState().active === 'official.lavender' && diskState().wallpaperId === 'wp.seaside-train' && await page.evaluate(() => !document.querySelector('#hdr .vyra-switcher-panel') && document.getElementById('vyra-theme-wallpaper')?.dataset.wallpaper === 'wp.seaside-train'))

  // ── 11. CLI → client live sync: vft care 难过 (mood-care skill path) ───────
  const cli = spawnSync(process.execPath, [resolve(root, 'lib', 'cli.mjs'), 'care', '今天被批评了，好难过', '--json'], {
    cwd: neutralCwd,
    env: { ...process.env, DSH_HOME: dshHome },
    encoding: 'utf8',
    timeout: 30_000,
  })
  const careOut = cli.status === 0 ? JSON.parse(cli.stdout) : null
  check('cli: vft care 难过 --json exits 0, maps to 天青 + 雨夜窗台动态 (wp.rain-window-video), prints a comforting line', careOut && careOut.emotion === 'sad' && careOut.theme.id === 'official.ripple' && careOut.wallpaper.id === 'wp.rain-window-video' && /天青|雨夜窗台/.test(careOut.message), cli.stderr || cli.stdout.slice(0, 200))
  await until(() => page.evaluate(() => document.body.dataset.vyraPack === 'official.ripple' && document.getElementById('vyra-theme-wallpaper')?.dataset.wallpaper === 'wp.rain-window-video'), { timeout: 7000, label: 'client picks up CLI care via 2s poll' })
  check('cli → ui: browser half picked up the care switch (theme ripple + wallpaper wp.rain-window-video) within one poll', diskState().active === 'official.ripple' && diskState().wallpaperId === 'wp.rain-window-video' && await page.evaluate(() => Boolean(document.getElementById('vyra-theme-wallpaper')?.classList.contains('is-on')) && document.body.dataset.vyraPack === 'official.ripple' && Boolean(document.getElementById('vyra-theme-wallpaper')?.querySelector('video.vyra-wp-video'))))

  // v0.4.5: floating mood-care toast for CLI care (same path as host auto-detected chat care).
  await until(() => page.evaluate(() => Boolean(document.querySelector('.vyra-care-toast.is-on')) && (document.querySelector('.vyra-care-toast')?.textContent ?? '').includes('雨夜窗台')), { timeout: 4000, label: 'care toast after CLI care' })
  const careToast1 = await page.evaluate(() => ({
    text: document.querySelector('.vyra-care-toast.is-on')?.textContent.replace(/\s+/g, ' ').trim() ?? '',
    hasClose: Boolean(document.querySelector('.vyra-care-toast [data-vyra-care-close]')),
    fixed: getComputedStyle(document.querySelector('.vyra-care-toast')).position,
  }))
  check('情绪关怀提示: vft care 切换后页面顶部弹出固定 toast（情绪名 + 安慰文案 + 已自动切换主题壁纸），可关闭', careToast1.text.includes('情绪关怀') && careToast1.text.includes('难过低落') && careToast1.text.includes('雨夜窗台') && careToast1.text.includes('已自动切换') && careToast1.hasClose && careToast1.fixed === 'fixed', JSON.stringify(careToast1))

  // v0.4.5: automatic mood care from a real user chat message (host session/event path).
  const autoCare = maybeAutoCare(dataDir, {
    type: 'user/message',
    surfaceOp: 'append',
    data: { content: [{ type: 'text', text: '今天好累' }], source: { kind: 'user' }, role: 'user' },
  })
  check('自动情绪关怀: 用户消息「今天好累」→ tired 映射（琥珀 + wp.autumn-glasshouse），记录 care:tired 历史', autoCare?.mapping.emotion === 'tired' && autoCare.to === 'official.amber' && autoCare.toWallpaper === 'wp.autumn-glasshouse' && readState(dataDir).history.at(-1)?.trigger === 'care:tired', JSON.stringify(autoCare && { emotion: autoCare.mapping.emotion, to: autoCare.to, wp: autoCare.toWallpaper }))
  await until(() => page.evaluate(() => document.body.dataset.vyraPack === 'official.amber' && document.getElementById('vyra-theme-wallpaper')?.dataset.wallpaper === 'wp.autumn-glasshouse'), { timeout: 7000, label: 'client picks up auto mood care via 2s poll' })
  await until(() => page.evaluate(() => (document.querySelector('.vyra-care-toast.is-on')?.textContent ?? '').includes('秋日暖房')), { timeout: 4000, label: 'auto care toast 秋日暖房' })
  const careToast2 = await page.evaluate(() => ({
    text: document.querySelector('.vyra-care-toast.is-on')?.textContent.replace(/\s+/g, ' ').trim() ?? '',
    pack: document.body.dataset.vyraPack,
    wp: document.getElementById('vyra-theme-wallpaper')?.dataset.wallpaper,
  }))
  check('自动情绪关怀 → 界面: 2 秒内自动切到琥珀 + 秋日暖房，toast 更新为疲惫关怀文案', careToast2.pack === 'official.amber' && careToast2.wp === 'wp.autumn-glasshouse' && careToast2.text.includes('疲惫劳累') && careToast2.text.includes('秋日暖房'), JSON.stringify(careToast2))
  // Same emotion inside the cooldown is skipped (no second switch).
  const again = maybeAutoCare(dataDir, {
    type: 'user/message',
    surfaceOp: 'append',
    data: { content: [{ type: 'text', text: '今天好累' }], source: { kind: 'user' }, role: 'user' },
  })
  check('自动情绪关怀: 同一情绪 30 分钟内不重复切换（防刷屏）', again === null)

  // ── 12b. boot animation tab (开机动画) ─────────────────────────────────────
  await page.evaluate(() => window.__settingsCleanup?.())
  await page.evaluate(() => { window.__settingsCleanup = window.__mount(window.__slots.find(s => s.meta.name === 'settings.section').comp, document.getElementById('settings')) })
  await page.click('#settings .vyra-tab[data-tab="boot"]')
  await until(() => page.evaluate(() => document.querySelectorAll('#settings .vyra-boot-card').length > 0), { label: 'boot tab cards' })
  const bootTabInfo = await page.evaluate(() => ({
    cards: [...document.querySelectorAll('#settings .vyra-boot-card')].map(b => b.dataset.id),
    active: document.querySelector('#settings .vyra-boot-card.is-active')?.dataset.id,
    toggle: document.querySelector('#settings [data-action="boot-toggle"]')?.textContent.trim(),
    plays: document.querySelector('#settings [data-action="boot-plays"]')?.value,
    skip: document.querySelector('#settings [data-action="boot-skip-toggle"]')?.textContent.trim(),
  }))
  check('boot tab: 开机动画 tab lists only videos with wp.rain-window-video selected, toggle 已关闭, plays 1; still images are not offered',
    Boolean(bootTabInfo.cards.length > 0) && bootTabInfo.cards.includes('wp.rain-window-video') && !bootTabInfo.cards.includes('wp.whale-girl') && !bootTabInfo.cards.includes('wp.astral-phoenix')
    && bootTabInfo.active === 'wp.rain-window-video'
    && bootTabInfo.toggle === '已关闭' && bootTabInfo.plays === '1' && bootTabInfo.skip === '可跳过', JSON.stringify(bootTabInfo))
  await page.click('#settings [data-action="boot-toggle"]')
  await until(() => diskState().bootAnimation?.enabled === true, { label: 'boot toggle on' })
  await page.click('#settings .vyra-boot-card[data-id="wp.rain-window-video"]')
  await until(() => diskState().bootAnimation?.id === 'wp.rain-window-video', { label: 'boot pick persisted' })
  await until(() => page.evaluate(() => Boolean(document.getElementById('vyra-boot-overlay'))), { timeout: 5000, label: 'boot pick previews once' })
  check('boot tab: picking a video immediately previews the boot overlay once', await page.evaluate(() => Boolean(document.querySelector('#vyra-boot-overlay video.vyra-boot-video'))))
  await page.click('#vyra-boot-overlay .vyra-boot-skip')
  await until(() => page.evaluate(() => !document.getElementById('vyra-boot-overlay')), { timeout: 5000, label: 'boot preview dismissed' })
  await page.selectOption('#settings [data-action="boot-plays"]', '3')
  await until(() => diskState().bootAnimation?.plays === 3, { label: 'boot plays persisted' })
  await page.click('#settings [data-action="boot-skip-toggle"]')
  await until(() => diskState().bootAnimation?.skippable === false, { label: 'boot skippable persisted' })
  await page.click('#settings [data-action="boot-toggle"]')
  await until(() => diskState().bootAnimation?.enabled === false, { label: 'boot toggle persisted' })
  check('boot tab: cards/toggles persist bootAnimation {id: wp.rain-window-video, plays: 3, skippable: false, enabled: false}', (() => {
    const b = diskState().bootAnimation
    return b.id === 'wp.rain-window-video' && b.plays === 3 && b.skippable === false && b.enabled === false
  })())

  // ── 12c. boot animation: a fresh page plays the clip once, then never again ─
  await page.evaluate(async () => {
    await fetch('/api/vyra-theme/state', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ bootAnimation: { id: 'wp.rain-window-video', plays: 1, skippable: true, enabled: true } }) })
  })
  // Seed the boot-page localStorage with the clip before the page script runs, so the
  // very first boot already uses it (the page stays on the same origin as page 1).
  await page.evaluate(() => {
    const raw = JSON.parse(localStorage.getItem('vyra-theme:v1') || 'null')
    if (raw && raw.state) {
      raw.state.bootAnimation = { enabled: true, id: 'wp.rain-window-video', plays: 1, skippable: true }
      localStorage.setItem('vyra-theme:v1', JSON.stringify(raw))
    }
  })
  // Drop the teardown listener the first page registered on the document, so
  // the second page's mountBootAnimation() is the only boot player here.
  const toggle = page.evaluate(() => {
    for (const k of Object.keys(window.__eventListeners || {})) for (const fn of window.__eventListeners[k]) fn()
    window.__eventListeners = {}
  })
  const bootPage = await context.newPage()
  const bootPageErrors = []
  bootPage.on('pageerror', e => bootPageErrors.push(String(e)))
  // The smoke page has no #root, so give it one: the boot overlay must lift
  // aria-hidden from the app root as soon as it is gone.
  await bootPage.addInitScript(() => {
    const mountRoot = () => {
      if (document.getElementById('root')) return
      const rootEl = document.createElement('div')
      rootEl.id = 'root'
      document.body?.appendChild(rootEl)
    }
    if (document.body) mountRoot()
    else document.addEventListener('DOMContentLoaded', mountRoot, { once: true })
  })
  // Seed the boot-page localStorage with the clip before the page script runs.
  // It arrives through addInitScript because the page's own vyra-theme:v1 write
  // (from a host state poll) can land between a page.evaluate seed and this page.
  await bootPage.addInitScript(() => {
    try {
      const raw = JSON.parse(localStorage.getItem('vyra-theme:v1') || 'null')
      if (raw && raw.state) {
        raw.state.bootAnimation = { enabled: true, id: 'wp.rain-window-video', plays: 1, skippable: true }
        localStorage.setItem('vyra-theme:v1', JSON.stringify(raw))
      }
    } catch { /* ignore */ }
  })
  await bootPage.goto(`${base}/`)
  await bootPage.waitForFunction(() => Boolean(window.__mod))
  await toggle
  await bootPage.evaluate(() => window.__mod.factory(name => { if (name === 'react') return window.__react; throw new Error('unexpected require: ' + name) }).apply({
    slots: { inject(name, fn) { return fn() }, register() { return () => {} } },
    effect(fn) { const d = fn(); return () => { if (typeof d === 'function') d() } },
    inject(names, fn) { if (names.includes('theme')) fn({ theme: { overrideTokens() { return () => {} }, getTheme() { return { preference: 'light' } }, setTheme() {} }, effect(fn2) { fn2() } }) },
    on() { return () => {} },
  }))
  await bootPage.waitForSelector('#vyra-boot-overlay', { state: 'attached', timeout: 8000 })
  const bootInfo = await bootPage.evaluate(() => ({
    role: document.getElementById('vyra-boot-overlay')?.getAttribute('role'),
    video: Boolean(document.querySelector('#vyra-boot-overlay video.vyra-boot-video')),
    image: Boolean(document.querySelector('#vyra-boot-overlay img.vyra-boot-image')),
    src: document.querySelector('#vyra-boot-overlay video')?.getAttribute('src') ?? document.querySelector('#vyra-boot-overlay img')?.getAttribute('src') ?? '',
    skip: document.querySelector('#vyra-boot-overlay .vyra-boot-skip')?.textContent ?? '',
    rootAriaHidden: document.getElementById('root')?.getAttribute('aria-hidden'),
  }))
  check('boot animation: enabled config plays a full-screen video layer over the app with a skip button and marks the app inert',
    bootInfo.role === 'dialog' && bootInfo.video && !bootInfo.image && bootInfo.src.includes('id=wp.rain-window-video') && bootInfo.skip.length > 0 && bootInfo.rootAriaHidden === 'true', JSON.stringify(bootInfo))
  // finish → layer removed, app inert lifted
  await bootPage.waitForSelector('#vyra-boot-overlay', { state: 'detached', timeout: 12000 })
  await until(() => bootPage.evaluate(() => document.getElementById('root')?.hasAttribute('aria-hidden') === false), { label: 'root aria-hidden lifted' })
  check('boot animation: after the clip ends (or skip) the layer is removed and the app is interactive again', true)
  // The same page load must not replay it on state pushes.
  await bootPage.evaluate(() => { window.__emitThemeChange?.() })
  await bootPage.waitForTimeout(300)
  check('boot animation: plays at most once per page load (session marker)', await bootPage.evaluate(() => sessionStorage.getItem('vyra-theme:boot-played') === '1' && !document.getElementById('vyra-boot-overlay')))
  check('boot animation: no page errors', bootPageErrors.length === 0, JSON.stringify(bootPageErrors.slice(0, 2)))
  await bootPage.close()

  // ── 12. hygiene ───────────────────────────────────────────────────────────
  const errs = await page.evaluate(() => window.__errors)
  check('no page errors / unhandled rejections', errs.length === 0 && pageErrors.length === 0, JSON.stringify(errs.concat(pageErrors)))
  const realConsoleErrors = consoleErrors.filter(e => !/favicon/.test(e))
  check('no console errors', realConsoleErrors.length === 0, JSON.stringify(realConsoleErrors.slice(0, 3)))

  // ── 13. teardown ──────────────────────────────────────────────────────────
  await page.evaluate(() => { window.__settingsCleanup?.(); window.__switcherCleanup?.() })
  const afterTeardown = await page.evaluate(() => ({ style: Boolean(document.getElementById('vyra-theme-css')), attr: document.body.hasAttribute('data-vyra-pack') }))
  check('teardown: settings/switcher cleanups unsubscribe without throwing', afterTeardown.style === true && afterTeardown.attr === true, JSON.stringify(afterTeardown))
} catch (err) {
  failed = true
  console.error(`\nsmoke aborted: ${err instanceof Error ? err.message : String(err)}`)
  if (pageErrors.length > 0) console.error(`page errors: ${pageErrors.slice(0, 3).join(' | ')}`)
  if (consoleErrors.length > 0) console.error(`console errors: ${consoleErrors.slice(0, 3).join(' | ')}`)
  try {
    if (process.argv.includes('--keep')) {
      const shotDir = resolve(root, '.tmp')
      mkdirSync(shotDir, { recursive: true })
      await page.screenshot({ path: join(shotDir, 'smoke-failure.png'), fullPage: true })
      console.error(`screenshot: ${join(shotDir, 'smoke-failure.png')}`)
    }
  } catch { /* ignore */ }
} finally {
  await browser.close()
  server.close()
}

const passed = results.filter(r => r.ok).length
console.log(`\n${failed ? 'FAILED' : passed === results.length ? 'PASS' : 'FAILED'}: ${passed}/${results.length} checks`)
if (failed || passed !== results.length) process.exit(1)