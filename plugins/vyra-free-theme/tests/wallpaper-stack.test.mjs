/**
 * Regression: after DSH remounts the shell (lock screen / renderer restore),
 * the wallpaper layer must stay behind the conversation UI.
 *
 * Real AppFrame CSS puts `[data-shell-overlay]` at z-index 20 covering the
 * whole frame. Inserting `.vyra-wallpaper` into that overlay paints the
 * picture over chat, menus and settings — the window looks like a bare
 * wallpaper and cannot be operated.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { mountRoutes } from '../src/index.ts'
import { patchState } from '../src/host/store.ts'
import { mkTmpDir } from './helpers.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')

/** Locate a Playwright Chromium already installed on this machine. */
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

/** DSH AppFrame reduced to the stacking rules the wallpaper layer depends on. */
const PAGE = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>wallpaper stack</title>
<style>
  html,body,#root{height:100%;margin:0}
  .frame{box-sizing:border-box;height:100%;display:grid;grid-template-columns:180px 1fr;position:relative;overflow:hidden;background:transparent}
  .sidebar{background:rgba(20,20,20,.35);color:#fff;padding:12px}
  .center{background:transparent;padding:24px}
  #chat{display:inline-block;background:#ff00aa;color:#fff;padding:10px 14px;font:20px sans-serif}
  .overlay{z-index:20;pointer-events:none;position:absolute;inset:0}
  .overlay>*{pointer-events:auto}
</style></head>
<body>
<div id="root">
  <div class="frame" id="frame">
    <div class="sidebar">SIDEBAR</div>
    <div class="center"><div id="chat">CHAT TEXT VISIBLE?</div></div>
    <div class="overlay" data-shell-overlay id="overlay"></div>
  </div>
</div>
<script>
  window.__react = { createElement() { return null }, useRef(v) { return { current: v } }, useEffect() {} }
  window.__ModuleLoader__ = { load(mod) { window.__mod = mod } }
</script>
<script src="/client.js"></script>
</body></html>`

/** Boot the built client against the host routes and return the Playwright page. */
async function bootClient(browser, base) {
  const page = await browser.newPage({ viewport: { width: 1000, height: 700 } })
  await page.goto(`${base}/`)
  await page.waitForFunction(() => Boolean(window.__mod))
  await page.evaluate(() => {
    const exp = window.__mod.factory(name => {
      if (name === 'react') return window.__react
      throw new Error(`unexpected require: ${name}`)
    })
    exp.apply({
      slots: { inject(_n, fn) { return fn() }, register() { return () => {} } },
      effect(fn) { const d = fn(); return () => { if (typeof d === 'function') d() } },
      inject() {},
      on() { return () => {} },
    })
  })
  await page.waitForFunction(() => document.getElementById('vyra-theme-wallpaper')?.classList.contains('is-on'), null, { timeout: 8000 })
  // First paint may still play the default boot animation from defaultState(); wait until it leaves.
  await page.waitForFunction(() => !document.getElementById('vyra-boot-overlay'), null, { timeout: 8000 })
  return page
}

test('wallpaper stays behind DSH chat when overlay already exists at boot, and after overlay remount', async () => {
  const dataDir = mkTmpDir('vyra-stack-')
  patchState(dataDir, {
    wallpaperId: 'wp.star-whale',
    wallpaperEnabled: true,
    wallpaperTakeover: true,
    wallpaperOpacity: 100,
    bootAnimation: { enabled: false },
    auto: { enabled: false },
  })

  const routes = new Map()
  mountRoutes({
    webServer: { register(spec) { routes.set(spec.path, spec.handler); return () => routes.delete(spec.path) } },
    get() { return undefined },
  }, dataDir, root)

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
    const handler = routes.get(url.pathname)
    if (handler) { void handler(req, res); return }
    res.writeHead(404)
    res.end('not found')
  })
  await new Promise(r => server.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${server.address().port}`

  let browser
  try {
    try {
      browser = await chromium.launch({ headless: true })
    } catch {
      const exe = findChromium()
      if (!exe) throw new Error('no Chromium found for playwright-core')
      browser = await chromium.launch({ headless: true, executablePath: exe })
    }
    const page = await bootClient(browser, base)

    const snap = await page.evaluate(() => {
      const wl = document.getElementById('vyra-theme-wallpaper')
      const overlay = document.querySelector('[data-shell-overlay]')
      const frame = document.getElementById('frame')
      const chat = document.getElementById('chat')
      const r = chat.getBoundingClientRect()
      return {
        parentIsOverlay: wl?.parentElement === overlay,
        parentIsFrame: wl?.parentElement === frame,
        zIndex: wl ? getComputedStyle(wl).zIndex : '',
        chatHit: document.elementFromPoint(Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2))?.id ?? '',
      }
    })
    assert.equal(snap.parentIsOverlay, false, `wallpaper must not mount inside [data-shell-overlay] (z-index 20): ${JSON.stringify(snap)}`)
    assert.equal(snap.parentIsFrame, true, `wallpaper must mount as a child of the app frame: ${JSON.stringify(snap)}`)

    const shot = await page.screenshot()
    const visible = await page.evaluate(async (b64) => {
      const img = new Image()
      img.src = 'data:image/png;base64,' + b64
      await img.decode()
      const canvas = document.createElement('canvas')
      canvas.width = img.width
      canvas.height = img.height
      const ctx = canvas.getContext('2d')
      ctx.drawImage(img, 0, 0)
      const chat = document.getElementById('chat').getBoundingClientRect()
      const px = ctx.getImageData(Math.round(chat.left + chat.width / 2), Math.round(chat.top + chat.height / 2), 1, 1).data
      return { r: px[0], g: px[1], b: px[2] }
    }, shot.toString('base64'))
    assert.ok(visible.r > 200 && visible.b > 120 && visible.g < 80, `chat label must stay visible above the wallpaper, sampled rgb=${JSON.stringify(visible)}`)

    // Lock-screen restore: React replaces the overlay node; the plugin must re-anchor
    // without climbing into the new overlay.
    await page.evaluate(() => {
      const frame = document.getElementById('frame')
      const old = document.querySelector('[data-shell-overlay]')
      const next = document.createElement('div')
      next.className = 'overlay'
      next.id = 'overlay'
      next.setAttribute('data-shell-overlay', '')
      old.replaceWith(next)
      document.dispatchEvent(new Event('visibilitychange'))
      window.dispatchEvent(new Event('focus'))
    })
    await page.waitForTimeout(300)
    const after = await page.evaluate(() => {
      const wl = document.getElementById('vyra-theme-wallpaper')
      const overlay = document.querySelector('[data-shell-overlay]')
      const frame = document.getElementById('frame')
      const chat = document.getElementById('chat')
      const r = chat.getBoundingClientRect()
      return {
        connected: Boolean(wl?.isConnected),
        parentIsOverlay: wl?.parentElement === overlay,
        parentIsFrame: wl?.parentElement === frame,
        chatHit: document.elementFromPoint(Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2))?.id ?? '',
      }
    })
    assert.equal(after.connected, true, `wallpaper layer must survive overlay remount: ${JSON.stringify(after)}`)
    assert.equal(after.parentIsOverlay, false, `after remount wallpaper must stay out of overlay: ${JSON.stringify(after)}`)

    const shot2 = await page.screenshot()
    const visible2 = await page.evaluate(async (b64) => {
      const img = new Image()
      img.src = 'data:image/png;base64,' + b64
      await img.decode()
      const canvas = document.createElement('canvas')
      canvas.width = img.width
      canvas.height = img.height
      const ctx = canvas.getContext('2d')
      ctx.drawImage(img, 0, 0)
      const chat = document.getElementById('chat').getBoundingClientRect()
      const px = ctx.getImageData(Math.round(chat.left + chat.width / 2), Math.round(chat.top + chat.height / 2), 1, 1).data
      return { r: px[0], g: px[1], b: px[2] }
    }, shot2.toString('base64'))
    assert.ok(visible2.r > 200 && visible2.b > 120 && visible2.g < 80, `after overlay remount chat must remain visible, sampled rgb=${JSON.stringify(visible2)}`)

    // Host theme layer makes bg-base transparent; only the conversation shell should stay clear.
    const surfaces = await page.evaluate(() => {
      document.body.style.setProperty('--dsw-alias-bg-base', 'transparent')
      document.body.style.setProperty('--dsw-specific-sidebar-fill', 'transparent')
      const frame = document.getElementById('frame')
      const probe = (parent, attr, value = '') => {
        const host = document.createElement('div')
        host.setAttribute(attr, value)
        const child = document.createElement('div')
        child.style.background = 'var(--dsw-alias-bg-base)'
        child.style.borderColor = 'var(--dsw-specific-sidebar-fill)'
        host.append(child)
        parent.append(host)
        const style = getComputedStyle(child)
        const result = { base: style.backgroundColor, sidebar: style.borderTopColor, host: getComputedStyle(host).backgroundColor }
        host.remove()
        return result
      }
      const rightbar = document.createElement('div')
      rightbar.setAttribute('data-rightbar-col', '')
      frame.append(rightbar)
      const read = () => ({
        chat: probe(frame, 'data-chat'),
        panel: probe(frame, 'data-global-panel'),
        pane: probe(rightbar, 'data-dockkit-pane'),
        overlay: probe(frame, 'data-shell-overlay'),
        dialog: probe(frame, 'role', 'dialog'),
        portal: probe(document.body, 'data-portal'),
      })
      const light = read()
      document.body.setAttribute('data-ds-dark-theme', '')
      const dark = read()
      document.body.removeAttribute('data-ds-dark-theme')
      rightbar.remove()
      return { light, dark }
    })
    const clear = 'rgba(0, 0, 0, 0)'
    for (const [mode, regions] of Object.entries(surfaces)) {
      assert.equal(regions.chat.base, clear, `${mode}: conversation shell stays see-through`)
      for (const name of ['panel', 'pane']) {
        assert.equal(regions[name].base, clear, `${mode}: ${name} content stays see-through`)
        assert.match(regions[name].host, /\/ 0\.35\)$/, `${mode}: ${name} paints one translucent veil`)
      }
      for (const name of ['overlay', 'dialog', 'portal']) {
        assert.notEqual(regions[name].base, clear, `${mode}: ${name} gets an opaque base`)
        assert.notEqual(regions[name].sidebar, clear, `${mode}: ${name} gets an opaque sidebar fill`)
      }
    }
    assert.notEqual(surfaces.light.panel.host, surfaces.dark.panel.host, 'panel veil follows the colour scheme')

    await page.close()
  } finally {
    await browser?.close()
    await new Promise(r => server.close(r))
  }
})
