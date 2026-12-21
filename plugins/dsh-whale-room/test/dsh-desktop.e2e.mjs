/**
 * dsh-whale-room · DSH 桌面客户端真机 e2e（经 CDP 连接已启动的 DSH）。
 *
 * 前置：DSH 客户端以 `--remote-debugging-port=9222` 启动。
 * 用法：PLAYWRIGHT_CORE=<playwright-core/index.mjs 绝对路径> node test/dsh-desktop.e2e.mjs
 *
 * 验证点：
 *   1. DSH 客户端启动后，shell.overlay 渲染出鲸屋满屏层（iframe 指向 Host 的 prototype）
 *   1b. 真实 GLB 角色经 Host 下发并在 iframe 内加载完成（body[data-character=ready]、11 段 Chibi 动画）；GLB 路由 200 model/gltf-binary
 *   2. 原型在 iframe 内就绪（island），玻璃海传送门存在
 *   3. 点传送门 → glass-water 适配器激活（嵌套 iframe 就绪、顶栏让位、返回按钮出现）
 *   4. 玻璃海「启航」进入游戏，船在动
 *   5. 「✕ 退出鲸屋」→ 回 DSH 原生界面，右下角出现「进入鲸屋」浮标
 *   6. 点浮标重进 → 原型重新挂载就绪
 *   7. Host 路由边界：config / 静态资源 / 目录穿越 / 白名单
 */
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(here, '..')
const SHOTS = path.join(ROOT, 'prototype', 'shots')
const CDP_URL = process.env.DSH_CDP_URL || 'http://127.0.0.1:9222'

const pwSpec = process.env.PLAYWRIGHT_CORE || 'playwright-core'
const pwImport = /^[A-Za-z]:[\\/]|^\//.test(pwSpec) ? pathToFileURL(pwSpec).href : pwSpec
const { chromium } = await import(pwImport)

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const results = []
function check(name, cond, detail = '') {
  results.push({ name, ok: !!cond })
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`)
}

mkdirSync(SHOTS, { recursive: true })

const browser = await chromium.connectOverCDP(CDP_URL)
let page
for (const ctx of browser.contexts()) {
  for (const p of ctx.pages()) if (p.url().startsWith('dsh-app://app/')) page = p
}
if (!page) {
  console.error('未找到 dsh-app://app/ 页面（DSH 是否以 --remote-debugging-port=9222 启动？）')
  process.exit(2)
}

const consoleErrors = []
page.on('console', (m) => {
  if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 300))
})

const whaleState = () =>
  page.evaluate(() => {
    const iframe = document.querySelector('.dsh-whale-room-root .dsh-whale-room-frame')
    const exit = document.querySelector('.dsh-whale-room-exit')
    const launcher = document.querySelector('.dsh-whale-room-launcher')
    if (!iframe) {
      return {
        overlay: !!document.querySelector('.dsh-whale-room-root'),
        launcherText: launcher?.textContent ?? null,
      }
    }
    const win = iframe.contentWindow
    const doc = iframe.contentDocument
    const canvas = doc?.querySelector('canvas')
    const gwFrame = doc?.querySelector('iframe.gw-frame, .adapter-frame, iframe[src*="glass-water"]')
    return {
      overlay: true,
      exitText: exit?.textContent ?? null,
      src: iframe.getAttribute('src'),
      href: win?.location?.href ?? null,
      readyState: doc?.readyState ?? null,
      ready: doc?.body?.dataset?.ready ?? null,
      charState: doc?.body?.dataset?.character ?? null,
      charClip: win?.__whale?.character?.state?.clip ?? null,
      charAnims: win?.__whale?.character?.animations?.length ?? 0,
      sceneId: win?.__whale?.state?.sceneId ?? null,
      switching: win?.__whale?.state?.switching ?? null,
      hasPortal: !!win?.__whale?.world?.byId?.get?.('portal-sea'),
      hasCanvas: !!canvas,
      canvasSize: canvas ? `${canvas.width}x${canvas.height}` : null,
      adapterState: win?.__whale?.adapters?.['glass-water']?.state ?? null,
      dataAdapter: doc?.body?.dataset?.adapter ?? null,
      topbarHidden: doc ? getComputedStyle(doc.querySelector('.topbar')).display === 'none' : null,
      exitAdapterVisible: doc ? (() => {
        const b = doc.querySelector('.adapter-exit')
        return !!b && !b.hidden && getComputedStyle(b).display !== 'none' && b.textContent.includes('返回鲸屋')
      })() : null,
      standalone: !!gwFrame,
    }
  })

/** 轮询直到父页面内的鲸屋 iframe 就绪（或超时）。 */
async function waitWhaleReady(timeoutMs = 90000) {
  const start = Date.now()
  let last
  while (Date.now() - start < timeoutMs) {
    try { last = await whaleState() } catch (e) { last = { err: String(e) } }
    if (last.ready === 'true') return last
    await sleep(500)
  }
  return last
}

try {
  /* 1. 等 DSH 启动完成、鲸屋浮层挂载并就绪 */
  const first = await waitWhaleReady(90000)
  check('DSH 客户端渲染出鲸屋满屏层', first.overlay && first.ready === 'true', JSON.stringify({ ready: first.ready, href: first.href }))
  check('iframe 指向 Host 路由的 prototype', first.src === '/plugins/dsh-whale-room/prototype/index.html', String(first.src))
  check('退出按钮文案', typeof first.exitText === 'string' && first.exitText.includes('退出鲸屋'), String(first.exitText))
  check('原型首屏进入 island', first.sceneId === 'island', String(first.sceneId))
  check('岛上有玻璃海传送门', first.hasPortal === true)
  check('WebGL canvas 已创建', first.hasCanvas === true, String(first.canvasSize))

  // 真实 3D 角色（GLB，10.8MB）经 DSH Host 下发给 iframe：等 character=ready
  // 冷启动时经 dsh-app 协议传 ~11MB 约 3~6s（首次可能更慢），给足 90s
  let charReady = first
  for (let i = 0; i < 180 && charReady.charState !== 'ready' && charReady.charState !== 'error'; i++) {
    await sleep(500)
    charReady = await whaleState()
  }
  check(
    '真机 DSH 中真实 GLB 角色加载完成（11 段动画）',
    // 就绪时刻角色可能正在待机或已在岛上自动散步/做小动作，只要动画名属于 Chibi 动作集即可
    charReady.charState === 'ready' && charReady.charAnims === 11 && ['Chibi_Idle', 'Chibi_Walk', 'Chibi_Wave', 'Chibi_Shy', 'Chibi_Clap', 'Chibi_Happy_Bounce', 'Chibi_Twirl', 'Chibi_Bow'].includes(charReady.charClip),
    JSON.stringify({ charState: charReady.charState, anims: charReady.charAnims, clip: charReady.charClip }),
  )
  await sleep(600)
  await page.screenshot({ path: path.join(SHOTS, 'dsh-whale-room-island.png') })

  /* 7. Host 路由边界（在页面上下文里 fetch，走 DSH 协议转发 + Host 准入） */
  const routes = await page.evaluate(async () => {
    const hit = async (u, retry = 1) => {
      for (let i = 0; i <= retry; i++) {
        try {
          const r = await fetch(u, { cache: 'no-store' })
          const b = await r.arrayBuffer()
          return { status: r.status, type: r.headers.get('content-type'), bytes: b.byteLength }
        } catch (e) {
          // DSH 自定义协议在紧随大文件（10.8MB GLB）之后偶发 Failed to fetch，稍等重试一次
          if (i === retry) return { error: String(e) }
          await new Promise((r) => setTimeout(r, 400))
        }
      }
    }
    return {
      config: await hit('/plugins/dsh-whale-room/config'),
      index: await hit('/plugins/dsh-whale-room/prototype/index.html'),
      main: await hit('/plugins/dsh-whale-room/prototype/src/main.js'),
      three: await hit('/plugins/dsh-whale-room/prototype/vendor/three.module.js'),
      scene: await hit('/plugins/dsh-whale-room/prototype/scenes/glass-water/index.html'),
      gltfLoader: await hit('/plugins/dsh-whale-room/prototype/vendor/addons/loaders/GLTFLoader.js'),
      glb: await hit('/plugins/dsh-whale-room/prototype/assets/character/whale_chibi_anim.glb'),
      traversal: await hit('/plugins/dsh-whale-room/prototype/%2e%2e/package.json'),
      notAllowed: await hit('/plugins/dsh-whale-room/prototype/notes.txt'),
      resources: performance.getEntriesByType('resource').map((e) => e.name).filter((n) => /whale-room/i.test(n)).slice(0, 20),
    }
  })
  check('config 路由 200 + application/json', routes.config.status === 200 && /json/.test(routes.config.type || ''), JSON.stringify(routes.config))
  check('prototype/index.html 200 text/html', routes.index.status === 200 && /text\/html/.test(routes.index.type || ''), JSON.stringify(routes.index))
  check('prototype/src/main.js 200', routes.main.status === 200, JSON.stringify(routes.main))
  check('prototype/vendor/three.module.js 200', routes.three.status === 200, JSON.stringify(routes.three))
  check('prototype/scenes/glass-water/index.html 200（>800KB）', routes.scene.status === 200 && routes.scene.bytes > 800000, JSON.stringify(routes.scene))
  check('角色 GLB 200 model/gltf-binary（>10MB）', routes.glb.status === 200 && routes.glb.type === 'model/gltf-binary' && routes.glb.bytes > 10_000_000, JSON.stringify(routes.glb))
  check('GLTFLoader.js 200', routes.gltfLoader.status === 200, JSON.stringify(routes.gltfLoader))
  check('编码目录穿越 404', routes.traversal.status === 404, JSON.stringify(routes.traversal))
  check('白名单外扩展名 404', routes.notAllowed.status === 404, JSON.stringify(routes.notAllowed))
  console.log('   whale-room resources:', JSON.stringify(routes.resources))

  /* 2. 点传送门 → 切进 glass-water */
  const clicked = await page.evaluate(() => {
    const iframe = document.querySelector('.dsh-whale-room-root .dsh-whale-room-frame')
    const label = iframe?.contentDocument?.querySelector('.label[data-id="portal-sea"]')
    if (!label) return false
    label.click()
    return true
  })
  check('点传送门名牌', clicked)

  let switched = false
  for (let i = 0; i < 60; i++) {
    const s = await whaleState()
    if (s.sceneId === 'glass-water' && s.switching === false) { switched = true; break }
    await sleep(500)
  }
  check('切到 glass-water 且切换动画结束', switched)

  const gw = await whaleState()
  check('玻璃海适配器 mounted/ready/active', !!gw.adapterState && gw.adapterState.mounted && gw.adapterState.ready && gw.adapterState.active, JSON.stringify(gw.adapterState))
  check('body[data-adapter] = glass-water', gw.dataAdapter === 'glass-water', String(gw.dataAdapter))
  check('鲸屋顶栏让位', gw.topbarHidden === true)
  check('「返回鲸屋」按钮可见', gw.exitAdapterVisible === true)

  const gwFrame = page.frames().find((f) => f.url().includes('/prototype/scenes/glass-water/index.html'))
  check('玻璃海嵌套 iframe 页面已加载', !!gwFrame, gwFrame?.url())
  await sleep(600)
  await page.screenshot({ path: path.join(SHOTS, 'dsh-whale-room-glass-water-title.png') })

  if (gwFrame) {
    await gwFrame.click('#start')
    await gwFrame.waitForFunction(() => window.__gw && window.__gw.S.phase === 'play', null, { timeout: 15000 })
    const t0 = await gwFrame.evaluate(() => ({ x: window.__gw.ship.x, z: window.__gw.ship.z, time: window.__gw.S.time }))
    await sleep(2500)
    const t1 = await gwFrame.evaluate(() => ({ x: window.__gw.ship.x, z: window.__gw.ship.z, time: window.__gw.S.time, phase: window.__gw.S.phase }))
    const moved = Math.hypot(t1.x - t0.x, t1.z - t0.z) > 0.2 || t1.time > t0.time
    check('玻璃海「启航」进入 play 且时间在走', t1.phase === 'play' && moved, JSON.stringify({ t0, t1 }))
    await page.screenshot({ path: path.join(SHOTS, 'dsh-whale-room-glass-water-play.png') })
  }

  /* 5. 退出 → 回 DSH 原生界面 */
  await page.click('.dsh-whale-room-exit')
  await sleep(600)
  const afterExit = await whaleState()
  check('退出后满屏层卸载', afterExit.overlay === false, JSON.stringify(afterExit))
  check('右下角出现「进入鲸屋」浮标', typeof afterExit.launcherText === 'string' && afterExit.launcherText.includes('进入鲸屋'), String(afterExit.launcherText))
  await page.screenshot({ path: path.join(SHOTS, 'dsh-whale-room-launcher.png') })

  /* 6. 点浮标重进 → 原型重新挂载就绪 */
  await page.click('.dsh-whale-room-launcher')
  const again = await waitWhaleReady(60000)
  check('点浮标重进：原型重新就绪', again.ready === 'true' && again.sceneId === 'island', JSON.stringify({ ready: again.ready, sceneId: again.sceneId }))
  let againChar = again
  for (let i = 0; i < 120 && againChar.charState !== 'ready' && againChar.charState !== 'error'; i++) {
    await sleep(500)
    againChar = await whaleState()
  }
  check('重进后真实 GLB 角色仍正常加载', againChar.charState === 'ready' && againChar.charAnims === 11, JSON.stringify({ charState: againChar.charState, clip: againChar.charClip }))
  await sleep(500)
  await page.screenshot({ path: path.join(SHOTS, 'dsh-whale-room-reenter.png') })

  const relevantErrors = consoleErrors.filter((t) => /whale-room|prototype|glass-water|未捕获|Uncaught/i.test(t))
  check('过程中无 whale-room 相关控制台错误', relevantErrors.length === 0, JSON.stringify(relevantErrors))
  if (consoleErrors.length) console.log('   (其他控制台错误，多为无关插件):', JSON.stringify(consoleErrors.slice(0, 10)))
} finally {
  const failed = results.filter((r) => !r.ok)
  console.log(`\n==== ${results.length - failed.length}/${results.length} passed ====`)
  if (failed.length) console.log('FAILED:', failed.map((f) => f.name).join(' | '))
  process.exit(failed.length ? 1 : 0)
}