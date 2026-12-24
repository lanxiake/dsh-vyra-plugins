#!/usr/bin/env node
/**
 * Headless end-to-end smoke for dsh-vyra-free-theme v0.4.
 *
 * Wires the three halves together for real:
 *   · host routes  — mountRoutes() from src/index.ts on a local HTTP server, temp DSH_HOME,
 *                    with the package root so built-in wallpaper assets are served
 *   · browser half — lib/client.js loaded by a page that imitates DSH's module loader
 *                    (React stub + slots registry + a fake "theme" service)
 *   · market       — state.marketUrl points at docs/vyra-theme-market served by the same server
 *
 * Then it drives the UI with real clicks in Chromium (playwright-core) and checks the
 * rendered DOM, the stylesheet, the wallpaper layer (image / video / upload / scrim) and
 * state.json after each step. UI copy is Chinese-only since v0.4.
 *
 * Usage: node --import tsx scripts/smoke-client.mjs [--headed] [--keep]
 * Needs a Playwright Chromium in %LOCALAPPDATA%/ms-playwright (or PLAYWRIGHT_BROWSERS_PATH).
 */
import http from 'node:http'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { mountRoutes } from '../src/index.ts'
import { patchState } from '../src/host/store.ts'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repoRoot = resolve(root, '..', '..')
const marketDir = resolve(repoRoot, 'docs', 'vyra-theme-market')
const uploadPhoto = resolve(root, 'assets', 'wallpapers', 'sage.jpg')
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
const wpInfo = () => ({
  on: Boolean(document.getElementById('vyra-theme-wallpaper')?.classList.contains('is-on')),
  id: document.getElementById('vyra-theme-wallpaper')?.dataset.wallpaper ?? '',
  opacity: document.getElementById('vyra-theme-wallpaper')?.style.getPropertyValue('--vyra-wp-opacity') ?? '',
  bg: document.getElementById('vyra-theme-wallpaper')?.querySelector('.vyra-wp-buf.is-active')?.style.backgroundImage ?? '',
  video: Boolean(document.getElementById('vyra-theme-wallpaper')?.querySelector('video.vyra-wp-video')),
  videoSrc: document.getElementById('vyra-theme-wallpaper')?.querySelector('video.vyra-wp-video')?.getAttribute('src') ?? '',
})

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
patchState(dataDir, { marketUrl: `${base}/market/index.json`, auto: { enabled: false } })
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
page.on('console', msg => { if (msg.type() === 'error') consoleErrors.push(msg.text()) })

let failed = false
try {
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

  await page.waitForFunction(() => document.body.dataset.vyraPack === 'official.mist', null, { timeout: 8000 })
  check('boot: first paint sets default pack official.mist', true)
  await until(() => page.evaluate(async () => {
    const r = await (await fetch('/api/vyra-theme/state')).json()
    return r.ok === true && r.state.active === 'official.mist' && Array.isArray(r.wallpapers) && r.wallpapers.length === 14
  }), { label: 'host truth = mist + 14 built-in wallpapers' })
  await until(() => page.evaluate(() => document.getElementById('vyra-theme-wallpaper')?.classList.contains('is-on')), { label: 'built-in wallpaper layer visible' })

  // ── 2. engine: css blocks, built-in wallpaper layer, scrim, host tokens ────
  const engine = await page.evaluate(() => {
    const css = document.getElementById('vyra-theme-css')?.textContent ?? ''
    const wl = document.getElementById('vyra-theme-wallpaper')
    const buf = wl?.querySelector('.vyra-wp-buf.is-active')
    return {
      hasLightSelector: css.includes('body[data-vyra-pack="official.ripple"]'),
      hasDarkSelector: css.includes('body[data-ds-dark-theme][data-vyra-pack="official.ripple"]'),
      lightBlocks: (css.match(/body\[data-vyra-pack="/g) ?? []).length,
      darkBlocks: (css.match(/body\[data-ds-dark-theme\]\[data-vyra-pack="/g) ?? []).length,
      noBloomLeak: !css.includes('--bloom-'),
      wallpaperOn: Boolean(wl?.classList.contains('is-on')),
      wallpaperId: wl?.dataset.wallpaper,
      wallpaperBg: buf?.style.backgroundImage ?? '',
      opacity: wl?.style.getPropertyValue('--vyra-wp-opacity'),
      hasScrimEl: Boolean(wl?.querySelector('.vyra-wp-scrim')),
      wpOnClass: document.body.classList.contains('vyra-wp-on'),
      dialogVarLight: document.body.style.getPropertyValue('--vyra-dialog-image-light'),
      dialogVarDark: document.body.style.getPropertyValue('--vyra-dialog-image-dark'),
      dialogCss: [...document.querySelectorAll('style')].some(s => (s.textContent ?? '').includes('body.vyra-wp-on [role="dialog"]')),
      anchoredFirst: wl ? wl.parentElement?.hasAttribute('data-shell-overlay') && wl.parentElement.firstElementChild === wl : false,
      tokenCalls: window.__tokenCalls.length,
      lastTokens: window.__tokenCalls.at(-1) ?? null,
    }
  })
  check('engine: theme CSS has light+dark blocks for all 8 built-in packs', engine.hasLightSelector && engine.hasDarkSelector && engine.lightBlocks === 8 && engine.darkBlocks === 8, JSON.stringify({ light: engine.lightBlocks, dark: engine.darkBlocks }))
  check('engine: no --bloom-* token leaks into the stylesheet', engine.noBloomLeak)
  check('engine: built-in wallpaper wp.mist is rendered (image asset, anchored first, opacity 0.8, scrim el present)', engine.wallpaperOn && engine.anchoredFirst && engine.wallpaperId === 'wp.mist' && engine.wallpaperBg.includes('id=wp.mist') && engine.wallpaperBg.includes('mist.jpg') && engine.opacity === '0.8' && engine.hasScrimEl, JSON.stringify(engine))
  check('engine: host theme service received 4 surface tokens — transparent base, 20% sidebar, 84% layer-1, opaque layer-2 dialog surface (wallpaper on)', engine.tokenCalls > 0 && engine.lastTokens.source === 'dsh-vyra-free-theme' && Object.keys(engine.lastTokens.tokens).length === 4 && engine.lastTokens.tokens['--dsw-alias-bg-base'].light === 'transparent' && engine.lastTokens.tokens['--dsw-alias-bg-base'].dark === 'transparent' && engine.lastTokens.tokens['--dsw-specific-sidebar-fill'].light.includes(' 20%, transparent') && engine.lastTokens.tokens['--dsw-alias-bg-layer-1'].light.includes(' 84%, transparent') && !JSON.stringify(engine.lastTokens.tokens['--dsw-alias-bg-layer-2']).includes('color-mix'), JSON.stringify(engine.lastTokens))
  check('engine: dialog background uses the active wallpaper image (body.vyra-wp-on + --vyra-dialog-image-light/dark tinted 73%/79% at opacity 80, [role="dialog"] CSS rule injected)', engine.wpOnClass && engine.dialogCss && engine.dialogVarLight.includes('id=wp.mist') && engine.dialogVarLight.includes('mist.jpg') && engine.dialogVarLight.includes(' 73%, transparent') && engine.dialogVarDark.includes(' 79%, transparent'), JSON.stringify({ on: engine.wpOnClass, css: engine.dialogCss, light: engine.dialogVarLight.slice(0, 140), dark: engine.dialogVarDark.slice(0, 140) }))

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
  await until(() => page.evaluate(() => document.querySelectorAll('#settings .vyra-pack-tile').length === 8 && document.querySelectorAll('#settings .vyra-market-row').length === 15), { label: 'settings theme tab: 8 tiles + 15 market rows' })
  const zh = await page.evaluate(() => {
    const text = document.getElementById('settings').textContent
    return {
      tabs: [...document.querySelectorAll('#settings .vyra-tab')].map(b => b.dataset.tab + ':' + b.textContent.replace(/\s+/g, ' ').trim()),
      title: document.querySelector('#settings .vyra-title')?.textContent,
      noEnglish: !/Theme & Wallpaper|Uninstall|Install\b|Refresh|Enabled|Disabled/.test(text),
      tileHasThumb: [...document.querySelectorAll('#settings .vyra-pack-tile')].every(t => (t.getAttribute('style') ?? '').includes('id=wp.')),
    }
  })
  check('settings: three Chinese tabs 主题 / 壁纸 / 自动切换, title 主题与壁纸, no English leftovers', zh.title === '主题与壁纸' && zh.tabs.length === 3 && zh.tabs[0].startsWith('theme:主题') && zh.tabs[1].startsWith('wall:壁纸') && zh.tabs[2].startsWith('auto:自动切换') && zh.noEnglish, JSON.stringify(zh))
  check('settings(主题): each theme tile shows its recommended wallpaper thumbnail', zh.tileHasThumb)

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
  // External host change (DSH 通用设置 › 外观) is mirrored into plugin state.
  await page.evaluate(() => { window.__themePreference = 'dark'; window.__emitThemeChange() })
  await until(() => diskState().themeMode === 'dark', { label: 'host preference edit mirrored to plugin state' })
  check('appearance: a preference change coming from DSH itself is mirrored into state.themeMode', await page.evaluate(() => document.querySelector('#settings [data-action="mode"].is-on')?.dataset.mode === 'dark'))
  await page.click('#settings [data-action="mode"][data-mode="system"]')
  await until(() => diskState().themeMode === 'system' && page.evaluate(() => window.__themePreference === 'system'), { label: 'settings mode system → host setTheme(system)' })
  check('appearance: clicking 跟随系统 persists themeMode=system and calls ctx.theme.setTheme(system)', true)

  // ── 4. click a built-in pack: wallpaper follows the theme ─────────────────
  await page.click('#settings .vyra-pack-tile[data-id="official.ripple"]')
  await until(() => page.evaluate(() => document.body.dataset.vyraPack === 'official.ripple' && document.getElementById('vyra-theme-wallpaper')?.dataset.wallpaper === 'wp.ripple'), { label: 'click apply official.ripple → wp.ripple' })
  const afterClick = await page.evaluate(() => ({
    pack: document.body.dataset.vyraPack,
    activeTile: document.querySelector('#settings .vyra-pack-tile.is-active')?.dataset.id,
    wp: { id: document.getElementById('vyra-theme-wallpaper')?.dataset.wallpaper, bg: document.getElementById('vyra-theme-wallpaper')?.querySelector('.vyra-wp-buf.is-active')?.style.backgroundImage ?? '' },
  }))
  let st = diskState()
  check('apply: body attr + wallpaper follow the clicked pack (official.ripple → wp.ripple)', afterClick.pack === 'official.ripple' && afterClick.activeTile === 'official.ripple' && afterClick.wp.id === 'wp.ripple' && afterClick.wp.bg.includes('ripple.jpg'), JSON.stringify(afterClick))
  check('apply: host state.json: active=official.ripple, wallpaperId=null (follow), history trigger=manual, lockUntil≈+60m', st.active === 'official.ripple' && st.wallpaperId === null && st.history.at(-1).trigger === 'manual' && st.history.at(-1).to === 'official.ripple' && st.lockUntil > Date.now() + 55 * 60_000, JSON.stringify(st.history.at(-1)))

  // ── 5. wallpaper tab: built-ins, filters, apply / follow / dim / off ──────
  await page.click('#settings [data-action="tab"][data-tab="wall"]')
  await until(() => page.evaluate(() => document.querySelectorAll('#settings .vyra-wall-grid .vyra-wall-card').length === 14 && document.querySelectorAll('#settings .vyra-market-wall').length === 9), { label: 'wallpaper tab: 14 built-in cards + 9 market wallpapers' })
  const wallTabInfo = await page.evaluate(() => ({
    activeCard: document.querySelector('#settings .vyra-wall-card.is-active')?.dataset.id,
    filters: [...document.querySelectorAll('#settings .vyra-filter-row .vyra-chip-btn')].map(b => b.textContent.trim()),
    emptyUpload: Boolean(document.querySelector('#settings .vyra-empty')),
    marketVideos: document.querySelectorAll('#settings .vyra-market-wall .vyra-wall-badge').length,
    installBtns: document.querySelectorAll('#settings [data-action="wp-install"]').length,
    scrimLabel: document.querySelector('#settings .vyra-opacity-val')?.textContent,
  }))
  check('wallpaper tab: follow-theme highlight on wp.ripple, filters 全部/内置壁纸/我的上传/壁纸市场, empty upload hint', wallTabInfo.activeCard === 'wp.ripple' && wallTabInfo.filters.length === 4 && wallTabInfo.filters[3].startsWith('壁纸市场') && wallTabInfo.emptyUpload, JSON.stringify(wallTabInfo))
  check('wallpaper tab: market lists 9 wallpapers (2 videos badged) with 下载并应用, opacity label 80%', wallTabInfo.installBtns === 9 && wallTabInfo.marketVideos === 2 && wallTabInfo.scrimLabel === '80%', JSON.stringify(wallTabInfo))

  await page.click('#settings .vyra-wall-card[data-id="wp.sage"]')
  await until(() => page.evaluate(() => document.getElementById('vyra-theme-wallpaper')?.dataset.wallpaper === 'wp.sage'), { label: 'apply wp.sage' })
  check('wallpaper apply: wp.sage pinned, state.wallpaperId=wp.sage, asset served', diskState().wallpaperId === 'wp.sage' && (await page.evaluate(() => document.getElementById('vyra-theme-wallpaper')?.querySelector('.vyra-wp-buf.is-active')?.style.backgroundImage ?? '')).includes('sage.jpg'))

  await page.click('#settings [data-action="wp-follow"]')
  await until(() => page.evaluate(() => document.getElementById('vyra-theme-wallpaper')?.dataset.wallpaper === 'wp.ripple'), { label: 'follow theme → wp.ripple' })
  check('wallpaper follow theme: wallpaperId back to null, resolves to wp.ripple', diskState().wallpaperId === null)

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
  }))
  check('opacity slider: live preview + persisted 42% → --vyra-wp-opacity 0.42, scrubbing class cleared after commit', opacity.v === '0.42' && opacity.label === '42%' && opacity.scrubbing === false, JSON.stringify(opacity))
  // restore 80% so later checks (dialog background tint, switcher slider) see the default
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
  check('wallpaper toggle on: layer visible + translucent host tokens', diskState().wallpaperEnabled === true && await page.evaluate(() => document.getElementById('vyra-theme-wallpaper')?.dataset.wallpaper === 'wp.ripple'))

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
  check('upload: local JPEG stored as upload.*, applied immediately, served via asset route', /^upload\./.test(uploadId) && uploaded.id === uploadId && uploaded.bg.includes(uploadId) && uploadAsset.status === 200 && uploadAsset.type === 'image/jpeg' && uploadAsset.size > 50_000 && uploadAsset.listed && uploadAsset.name === 'sage', JSON.stringify({ uploadId, uploadAsset }))
  await until(() => page.evaluate(() => document.querySelectorAll('#settings .vyra-user-card').length === 1), { label: 'upload card in 我的上传' })
  check('upload: 我的上传 shows the uploaded card with 删除 button', await page.evaluate(() => Boolean(document.querySelector('#settings .vyra-user-card [data-action="wp-remove"]'))))

  await page.click('#settings .vyra-user-card [data-action="wp-remove"]')
  await until(() => diskState().wallpaperId === null && page.evaluate(() => document.querySelectorAll('#settings .vyra-user-card').length === 0), { label: 'upload removed' })
  check('upload delete: upload.* gone, falls back to follow-the-theme (wp.ripple)', diskState().wallpaperId === null && (await page.evaluate(() => document.getElementById('vyra-theme-wallpaper')?.dataset.wallpaper)) === 'wp.ripple')

  // ── 7. wallpaper market: image download + apply, video download, delete ───
  await page.click('#settings [data-action="wp-install"][data-id="market.petal"]')
  await until(() => diskState().wallpaperId === 'market.petal' && existsSync(join(dataDir, 'wallpapers', 'market.petal', 'wallpaper.jpg')), { label: 'market.petal installed + applied' })
  const petalInfo = await page.evaluate(() => {
    const wl = document.getElementById('vyra-theme-wallpaper')
    const row = document.querySelector('#settings .vyra-market-wall[data-id="market.petal"]')
    const remoteRow = [...document.querySelectorAll('#settings .vyra-market-wall')].find(r => r.textContent.includes('橙黄橘绿'))
    return {
      id: wl?.dataset.wallpaper,
      bg: wl?.querySelector('.vyra-wp-buf.is-active')?.style.backgroundImage ?? '',
      thumb: document.querySelector('#settings .vyra-market-wall-face')?.getAttribute('style') ?? '',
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

  // ── 8. theme market install / apply (pairing) / uninstall ────────────────
  await page.click('#settings [data-action="tab"][data-tab="theme"]')
  await until(() => page.evaluate(() => document.querySelectorAll('#settings .vyra-pack-tile').length === 8), { label: 'theme tab again' })
  await page.click('#settings [data-action="install"][data-id="official.petal"]')
  await until(() => page.evaluate(() => document.querySelectorAll('#settings .vyra-pack-tile').length === 9), { label: 'petal theme installed (9 packs)' })
  st = diskState()
  check('market theme install: official.petal downloaded from local market, sha256 ok, state.installed recorded', st.installed['official.petal'] === '1.1.0' && existsSync(join(dataDir, 'packs', 'official.petal@1.1.0', 'pack.json')), JSON.stringify(st.installed))

  await page.click('#settings .vyra-pack-tile[data-id="official.petal"]')
  await until(() => page.evaluate(() => document.body.dataset.vyraPack === 'official.petal'), { label: 'apply petal theme' })
  check('apply installed theme: pinned wallpaper stays market.afterglow-loop (does not yank the user off a pinned wallpaper)', await page.evaluate(() => document.getElementById('vyra-theme-wallpaper')?.dataset.wallpaper === 'market.afterglow-loop'))

  await page.click('#settings [data-action="tab"][data-tab="wall"]')
  await until(() => page.evaluate(() => Boolean(document.querySelector('#settings [data-action="wp-follow"]'))), { label: 'wall tab again' })
  await page.click('#settings [data-action="wp-follow"]')
  await until(() => page.evaluate(() => document.getElementById('vyra-theme-wallpaper')?.dataset.wallpaper === 'market.petal'), { label: 'follow theme → market.petal (paired market wallpaper)' })
  check('follow-theme pairing: official.petal → its market wallpaper market.petal (already downloaded)', diskState().wallpaperId === null && await page.evaluate(() => document.getElementById('vyra-theme-wallpaper')?.dataset.wallpaper === 'market.petal'))

  // delete both downloaded wallpapers from the market list
  await page.click('#settings [data-action="wp-remove"][data-id="market.petal"]')
  await until(() => diskState().installedWallpapers['market.petal'] === undefined && !existsSync(join(dataDir, 'wallpapers', 'market.petal')), { label: 'market.petal removed' })
  await page.click('#settings [data-action="wp-remove"][data-id="market.afterglow-loop"]')
  await until(() => diskState().installedWallpapers['market.afterglow-loop'] === undefined && !existsSync(join(dataDir, 'wallpapers', 'market.afterglow-loop')), { label: 'market.afterglow-loop removed' })
  await until(() => page.evaluate(() => document.querySelectorAll('#settings [data-action="wp-install"]').length === 9), { label: 'market rows re-rendered as 9 下载并应用 buttons' })
  check('market wallpaper delete: media + dirs removed, installedWallpapers empty', Object.keys(diskState().installedWallpapers).length === 0 && await page.evaluate(() => document.querySelectorAll('#settings [data-action="wp-install"]').length === 9))

  // uninstall the active theme pack → falls back to official.mist + wp.mist
  await page.click('#settings [data-action="tab"][data-tab="theme"]')
  await until(() => page.evaluate(() => Boolean(document.querySelector('#settings [data-action="uninstall"][data-id="official.petal"]'))), { label: 'theme tab, uninstall available' })
  await page.click('#settings [data-action="uninstall"][data-id="official.petal"]')
  await until(() => page.evaluate(() => document.body.dataset.vyraPack === 'official.mist' && document.querySelectorAll('#settings .vyra-pack-tile').length === 8), { label: 'uninstall active petal → fallback mist' })
  st = diskState()
  check('uninstall active pack: falls back to official.mist + wp.mist, history trigger=uninstall, pack dir cleaned', st.active === 'official.mist' && st.installed['official.petal'] === undefined && st.history.at(-1).trigger === 'uninstall' && !existsSync(join(dataDir, 'packs', 'official.petal@1.1.0')) && await page.evaluate(() => document.getElementById('vyra-theme-wallpaper')?.dataset.wallpaper === 'wp.mist'))

  // ── 9. auto rules from the UI (自动切换 tab) ───────────────────────────────
  await page.click('#settings [data-action="tab"][data-tab="auto"]')
  await until(() => page.evaluate(() => Boolean(document.querySelector('#settings [data-action="auto-toggle"]'))), { label: 'auto tab' })
  check('auto tab: mood-care card explains dsh-vyra-mood-care in Chinese', await page.evaluate(() => document.querySelector('#settings .vyra-care-card')?.textContent.includes('dsh-vyra-mood-care') && document.querySelector('#settings .vyra-care-card')?.textContent.includes('竹影清风')))
  await page.click('#settings [data-action="auto-toggle"]')
  await until(() => diskState().auto.enabled === true, { label: 'auto on' })
  await page.selectOption('#settings select[data-action="auto-mood"]', 'calm')
  await until(async () => { const s2 = diskState(); return s2.auto.mood === 'calm' && s2.active !== 'official.mist' }, { label: 'auto mood calm' })
  st = diskState()
  check('auto mood: picking 平静 switches to a calm-tagged pack, persists auto.mood, locks 60m; wallpaper follows', st.auto.mood === 'calm' && st.history.at(-1).trigger === 'mood:calm' && st.lockUntil > Date.now() + 55 * 60_000 && await page.evaluate(() => /^wp\./.test(document.getElementById('vyra-theme-wallpaper')?.dataset.wallpaper ?? '')), JSON.stringify(st.history.at(-1)))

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

  // ── 10. header switcher ───────────────────────────────────────────────────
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
  await until(() => page.evaluate(() => document.querySelectorAll('#hdr .vyra-switcher-cell').length === 8), { label: 'switcher grid open' })
  check('switcher: panel lists 8 packs with wallpaper swatches and the active one highlighted', await page.evaluate(() => document.querySelectorAll('#hdr .vyra-switcher-cell.is-active').length === 1 && [...document.querySelectorAll('#hdr .vyra-switcher-swatch')].every(s => (s.getAttribute('style') ?? '').includes('id=wp.')) && document.querySelector('#hdr .vyra-switcher-foot').textContent.includes('主题与壁纸')))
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
  check('switcher: dragging the opacity slider live-previews 0.6, updates the % label and fades the dialog wallpaper tint (80% tint at 60%)', swPreview.v === '0.6' && swPreview.label === '60%' && swPreview.dialog.includes(' 80%, transparent') && swPreview.dialog.includes('id=wp.'), JSON.stringify({ v: swPreview.v, label: swPreview.label, dialog: swPreview.dialog.slice(0, 120) }))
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
  // Quick appearance switch in the header panel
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
  await page.click('#hdr .vyra-switcher-cell[data-id="official.sage"]')
  await until(() => page.evaluate(() => document.body.dataset.vyraPack === 'official.sage' && document.getElementById('vyra-theme-wallpaper')?.dataset.wallpaper === 'wp.sage'), { label: 'switcher pick sage → wp.sage' })
  check('switcher: clicking a cell applies the pack + closes the panel + wallpaper follows', diskState().active === 'official.sage' && await page.evaluate(() => !document.querySelector('#hdr .vyra-switcher-panel')))

  // ── 11. CLI → client live sync: vft care 难过 (mood skill path) ────────────
  const cli = spawnSync(process.execPath, [resolve(root, 'lib', 'cli.mjs'), 'care', '今天被批评了，好难过', '--json'], {
    cwd: neutralCwd,
    env: { ...process.env, DSH_HOME: dshHome },
    encoding: 'utf8',
    timeout: 30_000,
  })
  const careOut = cli.status === 0 ? JSON.parse(cli.stdout) : null
  check('cli: vft care 难过 --json exits 0, maps to 竹青 + 竹影清风, prints a comforting line', careOut && careOut.emotion === 'sad' && careOut.theme.id === 'official.sage' && careOut.wallpaper.id === 'wp.sage' && /竹青/.test(careOut.message), cli.stderr || cli.stdout.slice(0, 200))
  await until(() => page.evaluate(() => document.body.dataset.vyraPack === 'official.sage' && document.getElementById('vyra-theme-wallpaper')?.dataset.wallpaper === 'wp.sage'), { timeout: 7000, label: 'client picks up CLI care via 2s poll' })
  check('cli → ui: browser half picked up the care switch (theme + wallpaper) within one poll', diskState().active === 'official.sage' && diskState().wallpaperId === 'wp.sage' && await page.evaluate(() => Boolean(document.getElementById('vyra-theme-wallpaper')?.classList.contains('is-on')) && document.body.dataset.vyraPack === 'official.sage'))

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