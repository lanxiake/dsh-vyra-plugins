/**
 * dsh-whale-room · DSH 桌面客户端真机 e2e（v3 真背景双模式，经 CDP 连接已启动的 DSH）。
 *
 * 前置：DSH 客户端以 `--remote-debugging-port=9222` 启动，且已完全重启加载本插件新注入。
 * 用法：PLAYWRIGHT_CORE=<playwright-core/index.mjs 绝对路径> node test/dsh-desktop.e2e.mjs
 *
 * 验证点（真实 DSH 客户端）：
 *   1. 注入生效：html[data-whale-room="on"]、无旧满屏浮层；#whale-backdrop 在 body 首位（fixed z-index:-1）
 *   1b. 背景 iframe 指向 Host 的 prototype?embed=1&mode=...&scene=...，原型就绪并加载真实 GLB 角色（11 段动画）
 *   1c. DSH 原生界面保留（composer / 侧栏 / 会话头）；画布 token 透明化（默认 0.15）；layer-1 等 Dialog token 未动
 *   2. 沉浸模式：原生侧栏自动收起；Dock 默认隐藏，鼠标移到底部滑出；13 项菜单（原生 8 + 自有 5）；可展开多排
 *   3. Dock 原生功能真实生效：历史会话展开侧栏、设置弹原生 Settings 对话框（Esc 关闭）、对话回到主视图、面板项再次点击关闭
 *   4. 右上角 HUD 默认折叠胶囊（时间），右下角浮钮打开「房间设置」面板（含镜头 / HUD / 隐去界面）
 *   5. 切到背景模式（skin）：Dock/HUD 隐藏、只留浮钮、侧栏恢复展开；切回沉浸模式侧栏重新收起
 *   6. 嵌入模式默认固定机位；隐去界面（Dock 第 13 项）可隐藏原生 UI 并用顶部胶囊返回
 *   6. Host 路由边界：config / prefs / prototype / runtime / GLB / 目录穿越 / 白名单外扩展名
 *   7. 全程无 whale-room 相关控制台错误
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

const state = () =>
  page.evaluate(() => {
    const iframe = document.querySelector('#whale-backdrop-frame')
    const backdrop = document.querySelector('#whale-backdrop')
    const doc = iframe?.contentDocument
    const win = iframe?.contentWindow
    const dock = document.querySelector('#whale-dock')
    const hud = document.querySelector('#whale-hud')
    const knob = document.querySelector('#whale-knob')
    const rootStyle = getComputedStyle(document.documentElement)
    const center = document.querySelector('[class*="_centerCol"]')
    return {
      whaleOn: document.documentElement.dataset.whaleRoom === 'on',
      mode: document.documentElement.dataset.whaleRoomMode ?? null,
      alphaVar: rootStyle.getPropertyValue('--whale-surface-alpha').trim(),
      baseToken: getComputedStyle(document.body).getPropertyValue('--dsw-alias-bg-base').trim(),
      layer1Token: getComputedStyle(document.body).getPropertyValue('--dsw-alias-bg-layer-1').trim(),
      centerBg: center ? getComputedStyle(center).backgroundColor : null,
      backdropFirst: !!backdrop && document.body.firstElementChild === backdrop,
      backdropZ: backdrop ? getComputedStyle(backdrop).zIndex : null,
      iframePE: iframe ? getComputedStyle(iframe).pointerEvents : null,
      iframeSrc: iframe?.getAttribute('src') ?? null,
      ready: doc?.body?.dataset.ready ?? null,
      charState: doc?.body?.dataset.character ?? null,
      charAnims: win?.__whale?.character?.animations?.length ?? 0,
      sceneId: win?.__whale?.state?.sceneId ?? null,
      embedActive: win?.__whale?.embedActive ?? null,
      dockExists: !!dock,
      dockShow: dock?.dataset.show ?? null,
      dockExpanded: dock?.dataset.expanded ?? null,
      dockDisplay: dock ? getComputedStyle(dock).display : null,
      dockItems: [...document.querySelectorAll('#whale-dock .whale-dock-item')].map((b) => `${b.dataset.id}:${b.dataset.kind}`),
      hudDisplay: hud ? getComputedStyle(hud).display : null,
      hudExpanded: hud?.dataset.expanded ?? null,
      hudCapsuleDisplay: hud?.querySelector('.whale-hud-capsule') ? getComputedStyle(hud.querySelector('.whale-hud-capsule')).display : null,
      hudTime: hud?.querySelector('.whale-hud-time')?.textContent ?? null,
      uiRootZ: document.querySelector('#whale-room-ui') ? getComputedStyle(document.querySelector('#whale-room-ui')).zIndex : null,
      camera: win?.__whale?.embedState ? win.__whale.embedState().camera : null,
      cameraDataset: doc?.body?.dataset?.camera ?? null,
      sceneOnlyAttr: document.documentElement.dataset.whaleSceneOnly ?? null,
      frameOpacity: center ? getComputedStyle(center.closest('[class*="_frame"]') || center).opacity : null,
      exitDisplay: document.querySelector('#whale-scene-exit') ? getComputedStyle(document.querySelector('#whale-scene-exit')).display : null,
      knobDisplay: knob ? getComputedStyle(knob).display : null,
      bridge: globalThis.__DSH_WHALE_ROOM_BRIDGE__?.version ?? null,
      sidebarCollapsed: !!document.querySelector('[data-sidebar-collapsed]'),
      sidebarDom: !!document.querySelector('[class*="_sidebarCol"], [data-sidebar-toggle], [data-sidebar-collapsed]'),
      nativeKept: !!document.querySelector('[data-slot="conversation.session.header"], [class*="_centerCol"], [data-composer-seat], [data-composer-input]'),
      oldOverlay: !!document.querySelector('.dsh-whale-room-root, .dsh-whale-room-exit, .dsh-whale-room-launcher'),
    }
  })

async function waitWhaleReady(timeoutMs = 90000) {
  const start = Date.now()
  let last = null
  while (Date.now() - start < timeoutMs) {
    try { last = await state() } catch (error) { last = { err: String(error) } }
    if (last.whaleOn && last.ready === 'true' && last.bridge >= 1) return last
    await sleep(500)
  }
  return last
}

async function showDock() {
  await page.mouse.move(720, (await page.viewportSize())?.height ? (await page.viewportSize()).height - 20 : 780)
  for (let i = 0; i < 20; i++) {
    const s = await state()
    if (s.dockShow === 'true') return s
    await sleep(100)
  }
  return state()
}

try {
  /* ---------- 1. 注入与真背景 ---------- */
  const first = await waitWhaleReady(90000)
  check('Host 注入生效：html[data-whale-room="on"] 且无旧满屏浮层', first.whaleOn === true && first.oldOverlay === false, JSON.stringify({ on: first.whaleOn, old: first.oldOverlay }))
  check('#whale-backdrop 挂在 body 首位（fixed z-index:-1，pointer-events 透传）', first.backdropFirst && first.backdropZ === '-1', JSON.stringify({ first: first.backdropFirst, z: first.backdropZ }))
  check('背景 iframe 指向 prototype?embed=1 且 pointer-events:none', /\/plugins\/dsh-whale-room\/prototype\/index\.html\?embed=1/.test(first.iframeSrc || '') && first.iframePE === 'none', `${first.iframeSrc} pe=${first.iframePE}`)
  check('原型在背景 iframe 内就绪（island，embedActive）', first.ready === 'true' && first.embedActive === true && first.sceneId === 'island', JSON.stringify({ ready: first.ready, embed: first.embedActive, scene: first.sceneId }))
  check('DSH 原生界面保留', first.nativeKept === true)
  check('原生功能桥就绪（client.js 已加载，version 1）', first.bridge >= 1, String(first.bridge))
  check('默认沉浸模式 + 默认不透明度 0.15', first.mode === 'immersive' && first.alphaVar === '0.15', JSON.stringify({ mode: first.mode, alpha: first.alphaVar }))
  check('画布 token 已透明化（body --dsw-alias-bg-base 含 0.15 透明度）', /0\.15\s*\)/.test(first.baseToken || ''), `${first.baseToken} | center=${first.centerBg}`)
  check('layer-1 token 未改动（对话框保持原生不透明）', !/0\.15\s*\)/.test(first.layer1Token || ''), first.layer1Token)
  check('宿主浮窗容器在最外层（z-index 2147483000）', first.uiRootZ === '2147483000', String(first.uiRootZ))
  check('嵌入模式默认固定机位', first.camera === 'fixed' && first.cameraDataset === 'fixed', JSON.stringify({ camera: first.camera, dataset: first.cameraDataset }))

  // 真实 GLB 角色（10.8MB）经 DSH Host 下发
  let charReady = first
  for (let i = 0; i < 180 && charReady.charState !== 'ready' && charReady.charState !== 'error'; i++) {
    await sleep(500)
    charReady = await state()
  }
  check(
    '真机 DSH 中真实 GLB 角色加载完成（11 段动画）',
    charReady.charState === 'ready' && charReady.charAnims === 11,
    JSON.stringify({ charState: charReady.charState, anims: charReady.charAnims }),
  )

  /* ---------- 2. 沉浸模式：侧栏自动收起 / Dock ---------- */
  let sidebar = first
  for (let i = 0; i < 30 && !sidebar.sidebarCollapsed; i++) {
    await sleep(250)
    sidebar = await state()
  }
  check('沉浸模式自动收起 DSH 原生侧栏', sidebar.sidebarCollapsed === true, JSON.stringify({ collapsed: sidebar.sidebarCollapsed, dom: sidebar.sidebarDom }))

  const dockHidden = await state()
  check('Dock 默认隐藏在底部', dockHidden.dockExists && dockHidden.dockShow === 'false', JSON.stringify({ exists: dockHidden.dockExists, show: dockHidden.dockShow }))

  const shown = await showDock()
  check('鼠标移到屏幕底部 → Dock 自动滑出', shown.dockShow === 'true')
  check('Dock 13 项：原生 8 项在前、自有 5 项在后', shown.dockItems.join(',') === 'desk:native,bottle:native,bookshelf:native,memo:native,fishtank:native,pegboard:native,cart:native,toolbox:native,lamp:own,hammock:own,portal:own,portal-sea:own,focus:own', shown.dockItems.join(' '))
  check('浮钮可见', shown.knobDisplay !== 'none' && shown.knobDisplay !== '', String(shown.knobDisplay))
  await sleep(300)
  await page.screenshot({ path: path.join(SHOTS, 'dsh-whale-room-immersive.png') })

  // 展开多排
  await page.click('#whale-dock .whale-dock-toggle')
  await sleep(200)
  const expanded = await state()
  check('点展开按钮 → Dock 多排（data-expanded=true）', expanded.dockExpanded === 'true')
  await page.click('#whale-dock .whale-dock-toggle')
  await sleep(150)

  /* ---------- 3. Dock 原生功能（真实 DSH 服务） ---------- */
  await showDock()
  await page.click('#whale-dock .whale-dock-item[data-id="bookshelf"]')
  let openedSidebar = false
  for (let i = 0; i < 24; i++) {
    await sleep(250)
    const s = await state()
    if (!s.sidebarCollapsed && s.sidebarDom) { openedSidebar = true; break }
  }
  check('Dock「历史会话」→ 展开 DSH 原生侧栏', openedSidebar)

  const bridgeCheck = await page.evaluate(async () => {
    const bridge = globalThis.__DSH_WHALE_ROOM_BRIDGE__
    if (!bridge) return { missing: true }
    const out = {}
    try { out.collapsed = await bridge.actions.getSidebarCollapsed() } catch (e) { out.e1 = String(e) }
    try { out.chat = await bridge.actions.chat() } catch (e) { out.e2 = String(e) }
    return out
  })
  check('桥接动作：getSidebarCollapsed / chat 在真实 DSH 中返回 ok', bridgeCheck.collapsed?.ok === true && typeof bridgeCheck.collapsed.collapsed === 'boolean' && bridgeCheck.chat?.ok === true, JSON.stringify(bridgeCheck))

  // 设置：调桥接 prompts 原生设置弹窗，Esc 关闭
  const settingsResult = await page.evaluate(async () => {
    try { return await globalThis.__DSH_WHALE_ROOM_BRIDGE__.actions.settings() } catch (e) { return { ok: false, error: String(e) } }
  })
  await sleep(500)
  const dialogOpen = await page.evaluate(() => !!document.querySelector('[role="dialog"], [aria-modal="true"]'))
  check('桥接 settings → 真实 DSH 打开原生对话框（settings/open）', settingsResult?.ok === true && dialogOpen, JSON.stringify({ settingsResult, dialogOpen }))
  await page.keyboard.press('Escape')
  await sleep(300)

  /* ---------- 4. HUD（默认折叠胶囊）/ 房间设置面板 ---------- */
  await page.mouse.move(600, 300)
  await sleep(250)
  const hudState = await state()
  check('右上角 HUD 默认折叠为小胶囊（显示 HH:MM）', hudState.hudDisplay !== 'none' && hudState.hudExpanded === 'false' && hudState.hudCapsuleDisplay !== 'none' && /^\d{2}:\d{2}$/.test(hudState.hudTime || ''), JSON.stringify({ display: hudState.hudDisplay, expanded: hudState.hudExpanded, time: hudState.hudTime }))

  await page.click('#whale-knob')
  await sleep(250)
  const panelOpen = await page.evaluate(() => {
    const panel = document.querySelector('#whale-panel')
    return {
      open: !!panel && !panel.hidden,
      scenes: [...document.querySelectorAll('#whale-panel [data-scene]')].map((b) => b.dataset.scene),
      modes: [...document.querySelectorAll('#whale-panel [data-mode]')].map((b) => b.dataset.mode),
      cameras: [...document.querySelectorAll('#whale-panel [data-camera]')].map((b) => b.dataset.camera),
      switches: [...document.querySelectorAll('#whale-panel .whale-switch')].map((b) => b.getAttribute('aria-label')),
    }
  })
  check('右下角浮钮打开「房间设置」面板（双模式 / 三场景 / 镜头 / HUD / 隐去界面）', panelOpen.open && panelOpen.scenes.join(',') === 'island,sky,glass-water' && panelOpen.modes.join(',') === 'immersive,skin' && panelOpen.cameras.join(',') === 'fixed,follow' && panelOpen.switches.includes('显示右上角 HUD') && panelOpen.switches.includes('隐去工作界面'), JSON.stringify(panelOpen))

  /* ---------- 4.5 隐去工作界面（Dock 第 13 项）→ 顶部胶囊返回 ---------- */
  await page.keyboard.press('Escape')
  await sleep(150)
  await showDock()
  await page.click('#whale-dock .whale-dock-item[data-id="focus"]')
  await sleep(350)
  const sceneOnly = await state()
  check('「隐去界面」→ 原生界面隐藏、顶部返回胶囊出现', sceneOnly.sceneOnlyAttr === 'on' && sceneOnly.frameOpacity === '0' && sceneOnly.exitDisplay !== 'none', JSON.stringify({ attr: sceneOnly.sceneOnlyAttr, opacity: sceneOnly.frameOpacity, exit: sceneOnly.exitDisplay }))
  await page.click('#whale-scene-exit')
  await sleep(250)
  const sceneOnlyBack = await state()
  check('点「返回工作界面」胶囊 → 原生界面恢复', sceneOnlyBack.sceneOnlyAttr === 'off' && sceneOnlyBack.frameOpacity === '1' && sceneOnlyBack.exitDisplay === 'none', JSON.stringify({ attr: sceneOnlyBack.sceneOnlyAttr, opacity: sceneOnlyBack.frameOpacity, exit: sceneOnlyBack.exitDisplay }))

  /* ---------- 5. 背景模式（skin）↔ 沉浸模式（immersive） ---------- */
  await page.click('#whale-knob')
  await sleep(200)
  await page.click('#whale-panel [data-mode="skin"]')
  await sleep(500)
  const skin = await state()
  check('背景模式：Dock / HUD 隐藏，只留右下角浮钮', skin.mode === 'skin' && skin.dockDisplay === 'none' && skin.hudDisplay === 'none' && skin.knobDisplay !== 'none', JSON.stringify({ mode: skin.mode, dock: skin.dockDisplay, hud: skin.hudDisplay, knob: skin.knobDisplay }))
  check('背景模式：原生侧栏恢复展开（未动用户布局）', skin.sidebarCollapsed === false, String(skin.sidebarCollapsed))
  await sleep(300)
  await page.screenshot({ path: path.join(SHOTS, 'dsh-whale-room-skin.png') })

  await page.click('#whale-knob')
  await sleep(200)
  await page.click('#whale-panel [data-mode="immersive"]')
  let backImmersive = null
  for (let i = 0; i < 30; i++) {
    await sleep(250)
    const s = await state()
    if (s.mode === 'immersive' && s.dockDisplay !== 'none' && s.hudDisplay !== 'none') { backImmersive = s; break }
  }
  check('切回沉浸模式：Dock / HUD 恢复', !!backImmersive, JSON.stringify(backImmersive && { mode: backImmersive.mode, dock: backImmersive.dockDisplay, hud: backImmersive.hudDisplay }))
  let recollapsed = false
  for (let i = 0; i < 30; i++) {
    const s = await state()
    if (s.sidebarCollapsed) { recollapsed = true; break }
    await sleep(250)
  }
  check('切回沉浸模式后原生侧栏重新自动收起', recollapsed)
  await page.keyboard.press('Escape')
  await sleep(200)

  /* ---------- 6. Host 路由边界 ---------- */
  const routes = await page.evaluate(async () => {
    const hit = async (u, retry = 1) => {
      for (let i = 0; i <= retry; i++) {
        try {
          const r = await fetch(u, { cache: 'no-store' })
          const b = await r.arrayBuffer()
          return { status: r.status, type: r.headers.get('content-type'), bytes: b.byteLength }
        } catch (e) {
          if (i === retry) return { error: String(e) }
          await new Promise((r) => setTimeout(r, 400))
        }
      }
    }
    return {
      config: await hit('/plugins/dsh-whale-room/config'),
      prefs: await hit('/plugins/dsh-whale-room/prefs'),
      index: await hit('/plugins/dsh-whale-room/prototype/index.html'),
      main: await hit('/plugins/dsh-whale-room/prototype/src/embed.js'),
      three: await hit('/plugins/dsh-whale-room/prototype/vendor/three.module.js'),
      runtimeCss: await hit('/plugins/dsh-whale-room/runtime/whale-room.css'),
      runtimeMain: await hit('/plugins/dsh-whale-room/runtime/entries/main.js'),
      scene: await hit('/plugins/dsh-whale-room/prototype/scenes/glass-water/index.html'),
      gltfLoader: await hit('/plugins/dsh-whale-room/prototype/vendor/addons/loaders/GLTFLoader.js'),
      glb: await hit('/plugins/dsh-whale-room/prototype/assets/character/whale_chibi_anim.glb'),
      traversal: await hit('/plugins/dsh-whale-room/prototype/%2e%2e/package.json'),
      notAllowed: await hit('/plugins/dsh-whale-room/prototype/notes.txt'),
    }
  })
  check('config 路由 200 + application/json', routes.config.status === 200 && /json/.test(routes.config.type || ''), JSON.stringify(routes.config))
  check('prefs 路由 200 + application/json', routes.prefs.status === 200 && /json/.test(routes.prefs.type || ''), JSON.stringify(routes.prefs))
  check('prototype/index.html 200 text/html', routes.index.status === 200 && /text\/html/.test(routes.index.type || ''), JSON.stringify(routes.index))
  check('prototype/src/embed.js 200', routes.main.status === 200, JSON.stringify(routes.main))
  check('runtime/whale-room.css 200 text/css', routes.runtimeCss.status === 200 && /text\/css/.test(routes.runtimeCss.type || ''), JSON.stringify(routes.runtimeCss))
  check('runtime/entries/main.js 200', routes.runtimeMain.status === 200, JSON.stringify(routes.runtimeMain))
  check('prototype/vendor/three.module.js 200', routes.three.status === 200, JSON.stringify(routes.three))
  check('prototype/scenes/glass-water/index.html 200（>800KB）', routes.scene.status === 200 && routes.scene.bytes > 800000, JSON.stringify(routes.scene))
  check('角色 GLB 200 model/gltf-binary（>10MB）', routes.glb.status === 200 && routes.glb.type === 'model/gltf-binary' && routes.glb.bytes > 10_000_000, JSON.stringify(routes.glb))
  check('GLTFLoader.js 200', routes.gltfLoader.status === 200, JSON.stringify(routes.gltfLoader))
  check('编码目录穿越 404', routes.traversal.status === 404, JSON.stringify(routes.traversal))
  check('白名单外扩展名 404', routes.notAllowed.status === 404, JSON.stringify(routes.notAllowed))

  const relevantErrors = consoleErrors.filter((t) => /whale-room|prototype|glass-water|embed\.js|未捕获|Uncaught/i.test(t))
  check('过程中无 whale-room 相关控制台错误', relevantErrors.length === 0, JSON.stringify(relevantErrors.slice(0, 6)))
  if (consoleErrors.length > relevantErrors.length) console.log('   (其他控制台错误，多为无关插件):', JSON.stringify(consoleErrors.filter((e) => !relevantErrors.includes(e)).slice(0, 5)))
} finally {
  const failed = results.filter((r) => !r.ok)
  console.log(`\n==== ${results.length - failed.length}/${results.length} passed ====`)
  if (failed.length) console.log('FAILED:', failed.map((f) => f.name).join(' | '))
  process.exit(failed.length ? 1 : 0)
}