/**
 * dsh-whale-room · 真实 DSH 桌面客户端 e2e（v0.5：可拖动 HUD / 界面可见禁穿透 + 顶部隐去按钮 / 固定机位鼠标旋转缩放持久化）。
 *
 * 前置：DSH 客户端以 `--remote-debugging-port=9222` 启动，且已完全重启加载本插件新注入。
 * 用法：PLAYWRIGHT_CORE=<playwright-core/index.mjs 绝对路径> node test/dsh-desktop.e2e.mjs
 *
 * 验证点（真实 DSH 客户端）：
 *   1. 注入生效：html[data-whale-room="on"]、无旧满屏浮层；#whale-backdrop 在 #root 之前（fixed z-index:-1）
 *   1b. 背景 iframe 指向 Host 的 prototype?embed=1&mode=...&scene=...，原型就绪并加载真实 GLB 角色（11 段动画）
 *   1c. DSH 原生界面保留（composer / 侧栏 / 会话头）；画布 token 透明化（默认 0.15）；layer-1 等 Dialog token 未动
 *   1d. 宿主浮窗 #whale-room-ui 在最外层，HUD 胶囊 / 浮钮 / Dock 菜单 / 顶部「隐去窗口」不被原生界面遮挡
 *   2. 沉浸模式：原生侧栏自动收起；Dock 默认隐藏；指针停在 composer 上不弹 Dock，移到屏幕底部边缘滑出；
 *      13 项菜单（原生 8 + 自有 5）；可展开多排；离开底部自动收起
 *   3. 右上角 HUD：默认折叠胶囊，悬停展开、移开收起、点击固定、再点收起；拖动到自定义位置并写入 Host /prefs；双击复位
 *   4. 右下角浮钮打开「房间设置」面板（含镜头 / HUD / 隐去界面），Esc 关闭
 *   5. Dock 原生功能真实生效：历史会话展开侧栏、任务便签再次点击关闭原生面板、设置弹原生对话框
 *   6. 隐去界面（Dock 第 13 项）隐藏原生 UI，顶部胶囊返回；顶部「隐去窗口」快捷按钮同样生效
 *   7. 背景模式（skin）隐藏 Dock / HUD / 顶部胶囊，切回沉浸恢复
 *   8. 界面可见时 WASD 与点击不穿透；隐去后固定机位拖动旋转 / 滚轮缩放 / 双击重置，自定义视角写入 Host /prefs；
 *      WASD 操作人物后自动跟随并持续；返回界面后手动切回固定
 *   9. Host 路由边界：config / prefs / prototype / runtime / GLB / 目录穿越 / 白名单外扩展名
 *  10. 全程无 whale-room 相关控制台错误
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

async function waitEval(fn, arg, timeoutMs = 15000, interval = 150) {
  const start = Date.now()
  let last = null
  while (Date.now() - start < timeoutMs) {
    try {
      last = await page.evaluate(fn, arg)
    } catch {
      last = null
    }
    if (last) return last
    await sleep(interval)
  }
  return last
}

const state = () =>
  page.evaluate(() => {
    const q = (s) => document.querySelector(s)
    const iframe = q('#whale-backdrop-frame')
    const backdrop = q('#whale-backdrop')
    const root = q('#root')
    const doc = iframe?.contentDocument
    const win = iframe?.contentWindow
    const mainFrame =
      q('.mP3x-q_frame') ||
      [...document.querySelectorAll('[class*="_frame"]')].find((el) => el.querySelector('[class*="_centerCol"], [class*="_sidebarCol"]')) ||
      q('[class*="_frame"]')
    const center = q('[class*="_centerCol"]')
    const toggle = q('[data-sidebar-toggle]')
    const toggleLabel = toggle?.getAttribute('aria-label') || ''
    const frameWidthVar = mainFrame?.style?.getPropertyValue?.('--dsh-windows-sidebar-width')?.trim() || ''
    const frameWidthPx = frameWidthVar ? parseFloat(frameWidthVar) : NaN
    const sidebarCollapsed =
      !!q('[data-sidebar-collapsed]') ||
      (Number.isFinite(frameWidthPx) && frameWidthPx <= 0) ||
      /^(打开|展开|Open|Show|Expand)/i.test(toggleLabel)
    const gridTracks = mainFrame && typeof getComputedStyle === 'function' ? getComputedStyle(mainFrame).gridTemplateColumns : ''
    const firstTrack = (gridTracks || '').trim().split(/\s+/)[0] || ''
    const dock = q('#whale-dock')
    const hud = q('#whale-hud')
    const knob = q('#whale-knob')
    const panel = q('#whale-panel')
    const capsule = hud?.querySelector('.whale-hud-capsule')
    const hideBtn = q('#whale-scene-hide')
    const exitBtn = q('#whale-scene-exit')
    const char = win?.__whale?.character
    const embedState = win?.__whale?.embedState ? win.__whale.embedState() : null
    const rectCenter = (el) => {
      if (!el) return null
      const r = el.getBoundingClientRect()
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, width: r.width, height: r.height, top: r.top, left: r.left, bottom: r.bottom, right: r.right }
    }
    const hitIn = (el, selector) => {
      const c = rectCenter(el)
      if (!c) return false
      const hit = document.elementFromPoint(c.x, c.y)
      return !!hit && !!hit.closest(selector)
    }
    const composer = q('[data-composer-input]')
    const rootStyle = getComputedStyle(document.documentElement)
    let store = null
    try {
      store = globalThis.__WHALE_ROOM__ ? JSON.parse(JSON.stringify(globalThis.__WHALE_ROOM__.store.get())) : null
    } catch { /* ignore */ }
    return {
      vw: innerWidth,
      vh: innerHeight,
      whaleOn: document.documentElement.dataset.whaleRoom === 'on',
      mode: document.documentElement.dataset.whaleRoomMode ?? null,
      alphaVar: rootStyle.getPropertyValue('--whale-surface-alpha').trim(),
      baseToken: getComputedStyle(document.body).getPropertyValue('--dsw-alias-bg-base').trim(),
      layer1Token: getComputedStyle(document.body).getPropertyValue('--dsw-alias-bg-layer-1').trim(),
      centerBg: center ? getComputedStyle(center).backgroundColor : null,
      backdropParentBody: backdrop?.parentElement === document.body,
      backdropBeforeRoot: !!backdrop && !!root && backdrop.parentElement === document.body && !!(backdrop.compareDocumentPosition(root) & Node.DOCUMENT_POSITION_FOLLOWING),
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
      dockHit: hitIn(dock?.querySelector('.whale-dock-items .whale-dock-item'), '#whale-dock'),
      dockMoreHit: hitIn(dock?.querySelector('.whale-dock-more'), '#whale-dock'),
      dockExtra: (() => {
        const ex = q('#whale-dock-extra')
        if (!ex) return null
        const r = ex.getBoundingClientRect()
        const p = dock?.querySelector('.whale-dock-panel')?.getBoundingClientRect()
        return { vis: getComputedStyle(ex).visibility, top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right), panelTop: Math.round(p?.top ?? 0), panel: p ? [Math.round(p.left), Math.round(p.top), Math.round(p.right), Math.round(p.bottom)] : null }
      })(),
      hudDisplay: hud ? getComputedStyle(hud).display : null,
      hudExpanded: hud?.dataset.expanded ?? null,
      hudPanelHidden: hud?.querySelector('#whale-hud-panel')?.hidden ?? null,
      hudCapsuleDisplay: capsule ? getComputedStyle(capsule).display : null,
      hudTime: hud?.querySelector('.whale-hud-time')?.textContent ?? null,
      hudCapsuleCenter: rectCenter(capsule),
      hudCapsuleRect: capsule ? (() => { const r = capsule.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height } })() : null,
      hudHit: hitIn(capsule, '#whale-hud'),
      hudPositioned: hud?.dataset.positioned ?? null,
      hudPlacementX: hud?.dataset.placementX ?? null,
      hudPlacementY: hud?.dataset.placementY ?? null,
      uiRootZ: q('#whale-room-ui') ? getComputedStyle(q('#whale-room-ui')).zIndex : null,
      uiRootBody: q('#whale-room-ui')?.parentElement === document.body,
      camera: embedState ? embedState.camera : null,
      embedView: embedState?.view ?? null,
      charPos: char ? { x: +char.root.position.x.toFixed(3), z: +char.root.position.z.toFixed(3), mode: char.mode } : null,
      cameraDataset: doc?.body?.dataset?.camera ?? null,
      sceneOnlyAttr: document.documentElement.dataset.whaleSceneOnly ?? null,
      frameOpacity: mainFrame ? getComputedStyle(mainFrame).opacity : null,
      sceneHideDisplay: hideBtn ? getComputedStyle(hideBtn).display : null,
      sceneHideCenter: rectCenter(hideBtn),
      hideHit: hitIn(hideBtn, '#whale-scene-hide'),
      exitDisplay: exitBtn ? getComputedStyle(exitBtn).display : null,
      knobDisplay: knob ? getComputedStyle(knob).display : null,
      knobHit: hitIn(knob, '#whale-knob-root'),
      bridge: globalThis.__DSH_WHALE_ROOM_BRIDGE__?.version ?? null,
      sidebarCollapsed,
      sidebarCollapsedAttr: !!q('[data-sidebar-collapsed]'),
      sidebarGrid: gridTracks,
      firstTrack,
      toggleLabel,
      sidebarDom: !!q('[class*="_sidebarCol"], [data-sidebar-toggle], [data-sidebar-collapsed]'),
      nativeKept: !!q('[data-slot="conversation.session.header"], [class*="_centerCol"], [data-composer-seat], [data-composer-input]'),
      composerCenter: composer ? rectCenter(composer) : null,
      panelHidden: panel?.hidden ?? null,
      oldOverlay: !!document.querySelector('.dsh-whale-room-root, .dsh-whale-room-exit, .dsh-whale-room-launcher'),
      store,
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

const SIDEBAR_COLLAPSED_JS = () => {
  const frame = document.querySelector('.mP3x-q_frame') || [...document.querySelectorAll('[class*="_frame"]')].find((el) => el.querySelector('[class*="_centerCol"], [class*="_sidebarCol"]'))
  const toggle = document.querySelector('[data-sidebar-toggle]')
  const label = toggle?.getAttribute('aria-label') || ''
  const widthVar = frame?.style?.getPropertyValue?.('--dsh-windows-sidebar-width')?.trim() || ''
  if (document.querySelector('[data-sidebar-collapsed]')) return true
  if (widthVar && Number.isFinite(parseFloat(widthVar))) return parseFloat(widthVar) <= 0
  return /^(打开|展开|Open|Show|Expand)/i.test(label)
}
const SIDEBAR_EXPANDED_JS = () => {
  const frame = document.querySelector('.mP3x-q_frame') || [...document.querySelectorAll('[class*="_frame"]')].find((el) => el.querySelector('[class*="_centerCol"], [class*="_sidebarCol"]'))
  const toggle = document.querySelector('[data-sidebar-toggle]')
  const label = toggle?.getAttribute('aria-label') || ''
  const widthVar = frame?.style?.getPropertyValue?.('--dsh-windows-sidebar-width')?.trim() || ''
  if (document.querySelector('[data-sidebar-collapsed]')) return false
  if (widthVar && Number.isFinite(parseFloat(widthVar))) return parseFloat(widthVar) > 0
  return /^(收起|关闭|Close|Collapse|Hide)/i.test(label)
}

async function composerHotPoint() {
  return page.evaluate(() => {
    const input = document.querySelector('[data-composer-input]')
    if (!input) return null
    const limit = innerHeight - 8
    let zone = null
    let node = input
    while (node && node !== document.body && node !== document.documentElement) {
      const rect = node.getBoundingClientRect()
      if (!rect || rect.height <= 0) break
      if (rect.height > 260 || rect.bottom > limit) break
      zone = rect
      node = node.parentElement
    }
    if (!zone) return null
    const y = Math.min(zone.bottom - 8, innerHeight - 28)
    if (y < zone.top || y < innerHeight - 72) return null
    // 卡片左下角的空白区：落在卡片几何范围内、且处于底部 72px 热区
    return { x: Math.round(zone.left + 14), y: Math.round(y), zone: { left: zone.left, right: zone.right, top: zone.top, bottom: zone.bottom } }
  })
}

async function bottomEdgePoint() {
  return page.evaluate(() => {
    const input = document.querySelector('[data-composer-input]')
    let x = innerWidth / 2
    if (input) {
      const limit = innerHeight - 8
      let zone = null
      let node = input
      while (node && node !== document.body && node !== document.documentElement) {
        const rect = node.getBoundingClientRect()
        if (!rect || rect.height <= 0) break
        if (rect.height > 260 || rect.bottom > limit) break
        zone = rect
        node = node.parentElement
      }
      if (zone) x = zone.left + zone.width / 2
    }
    return { x: Math.round(x), y: innerHeight - 3 }
  })
}

async function showDock() {
  let p = await bottomEdgePoint()
  for (let attempt = 0; attempt < 3; attempt++) {
    await page.mouse.move(p.x, p.y)
    const ok = await waitEval(() => document.querySelector('#whale-dock')?.dataset.show === 'true', null, 2400)
    if (ok) {
      await sleep(280)
      return true
    }
    // 兜底：换到屏幕左下角底部边缘
    p = await page.evaluate(() => ({ x: 16, y: innerHeight - 6 }))
  }
  return false
}

async function openDockMore() {
  const ok = await showDock()
  if (!ok) return false
  const isOpen = await page.evaluate(() => document.querySelector('#whale-dock')?.dataset.expanded === 'true')
  if (!isOpen) {
    await page.click('#whale-dock .whale-dock-more')
    await waitEval(() => document.querySelector('#whale-dock')?.dataset.expanded === 'true', null, 3000)
    await sleep(420)
  }
  return true
}

async function ensureKnobPanel() {
  const hidden = await page.evaluate(() => document.querySelector('#whale-panel')?.hidden)
  if (hidden !== false) {
    await page.click('#whale-knob')
    await waitEval(() => document.querySelector('#whale-panel') && document.querySelector('#whale-panel').hidden === false, null, 3000)
    await sleep(180)
  }
}

let fatal = null
try {
  /* ---------- 1. 注入与真背景 ---------- */
  const firstReady = await waitWhaleReady(90000)
  // 真实 DSH 的 React 布局挂载比桥晚（全新 profile 冷启动可达 30s+），给足等待再断言
  const mounted = await waitEval(
    () => !!document.querySelector('[data-composer-input]') && !!document.querySelector('[class*="_centerCol"]') && !!document.querySelector('.mP3x-q_frame, [class*="_frame"]'),
    null,
    60000,
  )
  const first = await state()
  check('Host 注入生效：html[data-whale-room="on"] 且无旧满屏浮层', first.whaleOn === true && first.oldOverlay === false, JSON.stringify({ on: first.whaleOn, old: first.oldOverlay }))
  check('#whale-backdrop 位于 #root 之前（fixed z-index:-1）', first.backdropParentBody && first.backdropBeforeRoot && first.backdropZ === '-1', JSON.stringify({ parent: first.backdropParentBody, beforeRoot: first.backdropBeforeRoot, z: first.backdropZ }))
  check('背景 iframe 指向 prototype?embed=1 且 pointer-events:none', /\/plugins\/dsh-whale-room\/prototype\/index\.html\?embed=1/.test(first.iframeSrc || '') && first.iframePE === 'none', `${first.iframeSrc} pe=${first.iframePE}`)
  check('原型在背景 iframe 内就绪（island，embedActive）', first.ready === 'true' && first.embedActive === true && first.sceneId === 'island', JSON.stringify({ ready: first.ready, embed: first.embedActive, scene: first.sceneId }))
  check('DSH 原生界面保留（composer / 侧栏 / frame 已挂载）', mounted === true && first.nativeKept === true)
  check('原生功能桥就绪（client.js 已加载，version 1）', first.bridge >= 1, String(first.bridge))
  check('默认沉浸模式 + 默认不透明度 0.15', first.mode === 'immersive' && first.alphaVar === '0.15', JSON.stringify({ mode: first.mode, alpha: first.alphaVar }))
  check('画布 token 已透明化（body --dsw-alias-bg-base 含 0.15 透明度）', /0\.15\s*\)/.test(first.baseToken || ''), `${first.baseToken} | center=${first.centerBg}`)
  check('layer-1 token 未改动（对话框保持原生不透明）', !/0\.15\s*\)/.test(first.layer1Token || ''), first.layer1Token)
  check('宿主浮窗容器在最外层（z-index 2147483000，挂在 body）', first.uiRootZ === '2147483000' && first.uiRootBody === true, JSON.stringify({ z: first.uiRootZ, body: first.uiRootBody }))
  check('HUD 胶囊与右下角浮钮未被原生界面遮挡（可命中）', first.hudHit === true && first.knobHit === true, JSON.stringify({ hudHit: first.hudHit, knobHit: first.knobHit }))
  check('顶部居中「隐去窗口」快捷按钮显示、可命中（沉浸模式界面可见时）', first.sceneHideDisplay !== 'none' && first.hideHit === true && !!first.sceneHideCenter && Math.abs(first.sceneHideCenter.x - first.vw / 2) <= 2 && first.exitDisplay === 'none', JSON.stringify({ display: first.sceneHideDisplay, hit: first.hideHit, centerX: first.sceneHideCenter?.x, vw: first.vw, exit: first.exitDisplay }))
  check('嵌入模式默认固定机位', first.camera === 'fixed' && first.cameraDataset === 'fixed', JSON.stringify({ camera: first.camera, dataset: first.cameraDataset }))

  // v0.7 主题桥：DSH 宿主主题（深/浅 + tokens）同步到背景 iframe；深色主题驱动晴海小岛夜晚
  const themeSync = await page.evaluate(() => {
    const host = globalThis.__WHALE_ROOM__?.themeBridge?.current?.() || null
    const w = document.querySelector('#whale-backdrop-frame')?.contentWindow
    return {
      hostDark: host?.dark ?? null,
      hostTokens: Object.keys(host?.tokens || {}).length,
      frameDark: w?.__whale?.getTimeState?.().dark ?? null,
      frameNativeDark: w?.document?.body?.dataset?.nativeDark ?? null,
      phase: w?.__whale?.getTimeState?.().phase ?? null,
    }
  })
  check(
    '主题桥：DSH 宿主主题同步到背景 iframe（深色时图标/界面跟随暗色）',
    themeSync.hostDark !== null && themeSync.hostTokens > 0 && themeSync.frameDark === themeSync.hostDark && (themeSync.hostDark ? themeSync.frameNativeDark === 'on' : themeSync.frameNativeDark !== 'on'),
    JSON.stringify(themeSync),
  )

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
  const sidebarOk = await waitEval(SIDEBAR_COLLAPSED_JS, null, 45000)
  const sidebar = await state()
  check('沉浸模式自动收起 DSH 原生侧栏', sidebarOk === true && sidebar.sidebarCollapsed === true, JSON.stringify({ attr: sidebar.sidebarCollapsedAttr, toggle: sidebar.toggleLabel, grid: sidebar.firstTrack }))
  // 等侧栏滑出动画结束（真实 DSH 的 grid 列宽过渡约 2~3s）
  await waitEval(() => {
    const frame = document.querySelector('.mP3x-q_frame')
    if (!frame) return false
    const first = (getComputedStyle(frame).gridTemplateColumns || '').trim().split(/\s+/)[0]
    return first === '0px' || (Number.isFinite(parseFloat(first)) && parseFloat(first) <= 0)
  }, null, 8000)

  const dockHidden = await state()
  check('Dock 默认隐藏在底部', dockHidden.dockExists && dockHidden.dockShow === 'false', JSON.stringify({ exists: dockHidden.dockExists, show: dockHidden.dockShow }))

  // 避开 composer：指针停在实际输入卡片（含底部工具条，处于 72px 热区内）上不呼出 Dock
  await page.mouse.move(Math.round(first.vw * 0.45), Math.round(first.vh * 0.35))
  await sleep(350)
  const hotPoint = await composerHotPoint()
  if (hotPoint) {
    await page.mouse.move(hotPoint.x, hotPoint.y)
    await sleep(500)
    const overComposer = await state()
    check('指针停在 composer 卡片上（热区内）→ Dock 不呼出，不挡输入', overComposer.dockShow === 'false', JSON.stringify({ point: hotPoint, show: overComposer.dockShow }))
  } else {
    const c = (await state()).composerCenter
    await page.mouse.move(c.x, c.y)
    await sleep(400)
    check('指针停在 composer 输入框上 → Dock 不呼出', (await state()).dockShow === 'false', JSON.stringify(c))
  }

  const dockShown = await showDock()
  const shown = await state()
  check('鼠标移到输入框下方 / 底部边缘 → Dock 自动滑出', dockShown && shown.dockShow === 'true')
  check('Dock 位于最外层（底栏原生项与「更多」都可被指针直接命中）', shown.dockHit === true && shown.dockMoreHit === true, JSON.stringify({ item: shown.dockHit, more: shown.dockMoreHit }))
  const nativeIds = shown.dockItems.filter((x) => x.endsWith(':native')).map((x) => x.split(':')[0]).join(',')
  const ownIds = shown.dockItems.filter((x) => x.endsWith(':own')).map((x) => x.split(':')[0]).join(',')
  check(
    'Dock 底栏 8 个 DSH 原生项 + 「更多」；4 个鲸屋自有项默认收在上方浮层',
    nativeIds === 'desk,bottle,bookshelf,memo,fishtank,pegboard,cart,toolbox' && ownIds === 'lamp,hammock,portal-sea,focus' && shown.dockExtra?.vis === 'hidden',
    JSON.stringify({ nativeIds, ownIds, extra: shown.dockExtra }),
  )
  check('浮钮可见', shown.knobDisplay !== 'none' && shown.knobDisplay !== '', String(shown.knobDisplay))
  await sleep(250)
  await page.screenshot({ path: path.join(SHOTS, 'dsh-whale-room-immersive.png') })

  // 点「更多」→ 原位向上浮出 4 个鲸屋自有项，底栏尺寸位置不变
  const panelBeforeMore = shown.dockExtra?.panel
  await page.click('#whale-dock .whale-dock-more')
  const expandedOk = await waitEval(() => {
    const dock = document.querySelector('#whale-dock')
    const ex = document.querySelector('#whale-dock-extra')
    const p = dock?.querySelector('.whale-dock-panel')?.getBoundingClientRect()
    const r = ex?.getBoundingClientRect()
    if (dock?.dataset.expanded !== 'true' || !ex || !p || !r) return null
    if (getComputedStyle(ex).visibility !== 'visible') return null
    if (r.bottom > p.top + 1 || r.top >= p.top || r.left < 0 || r.right > innerWidth) return null
    return { extra: [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)], panel: [Math.round(p.left), Math.round(p.top), Math.round(p.right), Math.round(p.bottom)], count: ex.querySelectorAll('.whale-dock-item').length }
  }, null, 4000)
  await sleep(220)
  const heldExpanded = await state()
  check(
    '点「更多」→ 原地向上浮出 4 个自有项（底栏不变形）',
    !!expandedOk && expandedOk.count === 4 && heldExpanded.dockExpanded === 'true' && JSON.stringify(heldExpanded.dockExtra?.panel) === JSON.stringify(panelBeforeMore),
    JSON.stringify({ expandedOk, before: panelBeforeMore, after: heldExpanded.dockExtra?.panel }),
  )
  await page.screenshot({ path: path.join(SHOTS, 'dsh-whale-room-dock-more.png') })
  await page.click('#whale-dock .whale-dock-more')
  await sleep(220)

  // 鼠标离开底部 → Dock 自动收起
  await page.mouse.move(Math.round(first.vw * 0.45), Math.round(first.vh * 0.35))
  const dockHides = await waitEval(() => document.querySelector('#whale-dock')?.dataset.show === 'false', null, 3000)
  check('鼠标离开底部 → Dock 自动向下收起', dockHides === true)

  /* ---------- 3. HUD：默认折叠胶囊 / 悬停展开 / 点击固定 ---------- */
  const hudDefault = await state()
  check('右上角 HUD 默认折叠为小胶囊（显示 HH:MM）', hudDefault.hudDisplay !== 'none' && hudDefault.hudExpanded === 'false' && hudDefault.hudPanelHidden === true && hudDefault.hudCapsuleDisplay !== 'none' && /^\d{2}:\d{2}$/.test(hudDefault.hudTime || ''), JSON.stringify({ display: hudDefault.hudDisplay, expanded: hudDefault.hudExpanded, panelHidden: hudDefault.hudPanelHidden, time: hudDefault.hudTime }))
  const cap = hudDefault.hudCapsuleCenter
  await page.mouse.move(cap.x, cap.y)
  const hoverExpanded = await waitEval(() => (document.querySelector('#whale-hud')?.dataset.expanded === 'true' ? { panelHidden: document.querySelector('#whale-hud-panel')?.hidden } : null), null, 3500)
  check('鼠标移入 HUD 胶囊 → 自动展开时钟 / 待办面板', hoverExpanded && hoverExpanded.panelHidden === false, JSON.stringify(hoverExpanded))
  await page.screenshot({ path: path.join(SHOTS, 'dsh-whale-room-hud.png') })
  await page.mouse.move(Math.round(first.vw * 0.45), Math.round(first.vh * 0.35))
  const leaveCollapsed = await waitEval(() => document.querySelector('#whale-hud')?.dataset.expanded === 'false', null, 3500)
  check('鼠标移出 HUD → 自动收起（未固定）', leaveCollapsed === true)
  // 悬停展开后点击 → 固定；移开仍保持展开
  await page.mouse.move(cap.x, cap.y)
  await waitEval(() => document.querySelector('#whale-hud')?.dataset.expanded === 'true', null, 3000)
  await page.click('.whale-hud-capsule')
  await sleep(200)
  await page.mouse.move(Math.round(first.vw * 0.45), Math.round(first.vh * 0.35))
  await sleep(900)
  const pinned = await state()
  check('悬停展开后点击胶囊 → 固定展开（移开不收起）', pinned.hudExpanded === 'true' && pinned.hudPanelHidden === false, JSON.stringify({ expanded: pinned.hudExpanded, panelHidden: pinned.hudPanelHidden }))
  await page.click('.whale-hud-capsule')
  await sleep(300)
  const hudCollapsed = await state()
  check('固定态再次点击胶囊 → 收起', hudCollapsed.hudExpanded === 'false' && hudCollapsed.hudPanelHidden === true, JSON.stringify({ expanded: hudCollapsed.hudExpanded }))

  // v0.5：拖动 HUD 胶囊到自定义位置 → 写入偏好与 Host /prefs → 双击复位
  const hudStart = hudCollapsed.hudCapsuleCenter
  const dragTarget = { x: 160, y: 200 }
  await page.mouse.move(hudStart.x, hudStart.y)
  await page.mouse.down()
  await page.mouse.move(dragTarget.x, dragTarget.y, { steps: 12 })
  await page.mouse.up()
  await sleep(750)
  const hudDragged = await state()
  check(
    '拖动 HUD 胶囊 → 移动到自定义位置（custom / 面板按左缘翻转）',
    hudDragged.hudPositioned === 'custom' && !!hudDragged.store?.hudPosition && Math.abs(hudDragged.hudCapsuleCenter.x - dragTarget.x) <= 28 && Math.abs(hudDragged.hudCapsuleCenter.y - dragTarget.y) <= 28 && hudDragged.hudPlacementX === 'start',
    JSON.stringify({ positioned: hudDragged.hudPositioned, store: hudDragged.store?.hudPosition, center: hudDragged.hudCapsuleCenter, placementX: hudDragged.hudPlacementX }),
  )
  const prefsAfterHud = await page.evaluate(async () => (await (await fetch('/plugins/dsh-whale-room/prefs', { cache: 'no-store' })).json()).prefs)
  check(
    'HUD 自定义位置写入 Host /prefs（跨重启持久化）',
    !!prefsAfterHud?.hudPosition && Math.abs(prefsAfterHud.hudPosition.x - hudDragged.store.hudPosition.x) <= 1 && Math.abs(prefsAfterHud.hudPosition.y - hudDragged.store.hudPosition.y) <= 1,
    JSON.stringify(prefsAfterHud?.hudPosition),
  )
  await page.mouse.dblclick(hudDragged.hudCapsuleCenter.x, hudDragged.hudCapsuleCenter.y, { delay: 60 })
  const hudResetOk = await waitEval(() => {
    const st = window.__WHALE_ROOM__?.store.get()
    const hud = document.querySelector('#whale-hud')
    return st && st.hudPosition === null && hud?.dataset.positioned === 'default' ? { positioned: hud.dataset.positioned, expanded: hud.dataset.expanded } : null
  }, null, 5000)
  await sleep(750)
  const hudResetState = await state()
  const prefsAfterHudReset = await page.evaluate(async () => (await (await fetch('/plugins/dsh-whale-room/prefs', { cache: 'no-store' })).json()).prefs)
  check(
    '双击 HUD 胶囊 → 复位到默认右上角并持久化',
    !!hudResetOk && hudResetState.hudCapsuleRect.right <= hudResetState.vw - 6 && hudResetState.hudCapsuleRect.right >= hudResetState.vw - 40 && prefsAfterHudReset?.hudPosition === null,
    JSON.stringify({ resetOk: hudResetOk, right: hudResetState.hudCapsuleRect.right, vw: hudResetState.vw, saved: prefsAfterHudReset?.hudPosition }),
  )

  /* ---------- 4. 房间设置面板（浮钮） ---------- */
  await page.mouse.move(Math.round(first.vw * 0.45), Math.round(first.vh * 0.35))
  await sleep(250)
  await ensureKnobPanel()
  const panelOpen = await page.evaluate(() => {
    const panel = document.querySelector('#whale-panel')
    const btn = panel?.querySelector('[data-camera="fixed"]')
    let hit = false
    if (btn) {
      const r = btn.getBoundingClientRect()
      hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest?.('#whale-panel') !== null
    }
    return {
      open: !!panel && !panel.hidden,
      hit,
      scenes: [...document.querySelectorAll('#whale-panel [data-scene]')].map((b) => b.dataset.scene),
      modes: [...document.querySelectorAll('#whale-panel [data-mode]')].map((b) => b.dataset.mode),
      cameras: [...document.querySelectorAll('#whale-panel [data-camera]')].map((b) => b.dataset.camera),
      switches: [...document.querySelectorAll('#whale-panel .whale-switch')].map((b) => b.getAttribute('aria-label')),
    }
  })
  check('浮钮打开「房间设置」面板（双模式 / 双场景 / 镜头 / HUD / 隐去界面）且在最外层', panelOpen.open && panelOpen.hit && panelOpen.scenes.join(',') === 'island,glass-water' && panelOpen.modes.join(',') === 'immersive,skin' && panelOpen.cameras.join(',') === 'fixed,follow' && panelOpen.switches.includes('显示右上角 HUD') && panelOpen.switches.includes('隐去工作界面'), JSON.stringify(panelOpen))
  await page.keyboard.press('Escape')
  await sleep(250)
  const afterEsc = await page.evaluate(() => ({ hidden: document.querySelector('#whale-panel')?.hidden }))
  check('Esc 关闭房间设置面板', afterEsc.hidden === true, JSON.stringify(afterEsc))

  /* ---------- 5. Dock 原生功能（真实 DSH 服务） ---------- */
  await showDock()
  await page.click('#whale-dock .whale-dock-item[data-id="bookshelf"]')
  const openedSidebar = await waitEval(SIDEBAR_EXPANDED_JS, null, 10000)
  check('Dock「历史会话」→ 展开 DSH 原生侧栏', openedSidebar === true)

  const bridgeCheck = await page.evaluate(async () => {
    const bridge = globalThis.__DSH_WHALE_ROOM_BRIDGE__
    if (!bridge) return { missing: true }
    const out = {}
    try { out.collapsed = await bridge.actions.getSidebarCollapsed() } catch (e) { out.e1 = String(e) }
    try { out.chat = await bridge.actions.chat() } catch (e) { out.e2 = String(e) }
    return out
  })
  check('桥接动作：getSidebarCollapsed / chat 在真实 DSH 中返回 ok', bridgeCheck.collapsed?.ok === true && bridgeCheck.collapsed.collapsed === false && bridgeCheck.chat?.ok === true, JSON.stringify(bridgeCheck))

  // 任务便签：打开原生全局面板 → 再次点击关闭
  await showDock()
  await page.click('#whale-dock .whale-dock-item[data-id="memo"]')
  const memoOpen = await waitEval(async () => {
    const ov = await globalThis.__DSH_WHALE_ROOM_BRIDGE__.actions.getOverlayState()
    return ov.hasPanel ? ov : null
  }, null, 8000)
  check('Dock「任务便签」→ 打开真实 DSH 全局面板（schedules）', memoOpen && memoOpen.hasPanel === true && memoOpen.panel === 'schedules', JSON.stringify(memoOpen))
  await showDock()
  await page.click('#whale-dock .whale-dock-item[data-id="memo"]')
  const memoClosed = await waitEval(async () => {
    const ov = await globalThis.__DSH_WHALE_ROOM_BRIDGE__.actions.getOverlayState()
    return !ov.hasPanel ? { ...ov, toast: document.querySelector('#whale-toast')?.textContent || '' } : null
  }, null, 8000)
  check('再次点击「任务便签」→ 关闭原生面板（closePanel 生效）', memoClosed && memoClosed.hasPanel === false && /已关闭：任务便签/.test(memoClosed.toast || ''), JSON.stringify(memoClosed))

  // 设置：调桥接 prompts 原生设置弹窗，Esc 关闭
  const settingsResult = await page.evaluate(async () => {
    try { return await globalThis.__DSH_WHALE_ROOM_BRIDGE__.actions.settings() } catch (e) { return { ok: false, error: String(e) } }
  })
  await sleep(600)
  const dialogOpen = await page.evaluate(() => !!document.querySelector('[role="dialog"], [aria-modal="true"]'))
  check('桥接 settings → 真实 DSH 打开原生对话框（settings/open）', settingsResult?.ok === true && dialogOpen, JSON.stringify({ settingsResult, dialogOpen }))
  await page.keyboard.press('Escape')
  await sleep(400)

  /* ---------- 6. 隐去工作界面（「更多」→ 隐去界面）→ 顶部胶囊返回 ---------- */
  await openDockMore()
  await page.click('#whale-dock .whale-dock-extra .whale-dock-item[data-id="focus"]')
  await sleep(400)
  const sceneOnly = await state()
  check('「隐去界面」→ 原生界面隐藏、顶部返回胶囊出现（隐去按钮隐藏）', sceneOnly.sceneOnlyAttr === 'on' && sceneOnly.frameOpacity === '0' && sceneOnly.exitDisplay !== 'none' && sceneOnly.sceneHideDisplay === 'none', JSON.stringify({ attr: sceneOnly.sceneOnlyAttr, opacity: sceneOnly.frameOpacity, exit: sceneOnly.exitDisplay, hide: sceneOnly.sceneHideDisplay }))
  await page.click('#whale-scene-exit')
  await sleep(300)
  const sceneOnlyBack = await state()
  check('点「返回工作界面」胶囊 → 原生界面恢复（隐去按钮重新出现）', sceneOnlyBack.sceneOnlyAttr === 'off' && sceneOnlyBack.frameOpacity === '1' && sceneOnlyBack.exitDisplay === 'none' && sceneOnlyBack.sceneHideDisplay !== 'none', JSON.stringify({ attr: sceneOnlyBack.sceneOnlyAttr, opacity: sceneOnlyBack.frameOpacity, exit: sceneOnlyBack.exitDisplay, hide: sceneOnlyBack.sceneHideDisplay }))

  /* ---------- 7. 背景模式（skin）↔ 沉浸模式（immersive） ---------- */
  await page.mouse.move(Math.round(first.vw * 0.45), Math.round(first.vh * 0.35))
  await sleep(300)
  await ensureKnobPanel()
  await page.click('#whale-panel [data-mode="skin"]')
  const skinMode = await waitEval(() => document.documentElement.dataset.whaleRoomMode === 'skin', null, 6000)
  await sleep(500)
  const skin = await state()
  check('背景模式：Dock / HUD / 顶部胶囊隐藏，只留右下角浮钮', skinMode === true && skin.mode === 'skin' && skin.dockDisplay === 'none' && skin.hudDisplay === 'none' && skin.sceneHideDisplay === 'none' && skin.exitDisplay === 'none' && skin.knobDisplay !== 'none', JSON.stringify({ mode: skin.mode, dock: skin.dockDisplay, hud: skin.hudDisplay, hide: skin.sceneHideDisplay, exit: skin.exitDisplay, knob: skin.knobDisplay }))
  const skinSidebar = await waitEval(SIDEBAR_EXPANDED_JS, null, 10000)
  check('背景模式：原生侧栏恢复展开（未动用户布局）', skinSidebar === true, JSON.stringify({ toggle: skin.toggleLabel }))
  await sleep(300)
  await page.screenshot({ path: path.join(SHOTS, 'dsh-whale-room-skin.png') })

  await ensureKnobPanel()
  await page.click('#whale-panel [data-mode="immersive"]')
  const backImmersive = await waitEval(() => {
    const ds = document.documentElement.dataset
    const dock = document.querySelector('#whale-dock')
    const hud = document.querySelector('#whale-hud')
    return ds.whaleRoomMode === 'immersive' && dock && hud && getComputedStyle(dock).display !== 'none' && getComputedStyle(hud).display !== 'none'
  }, null, 8000)
  check('切回沉浸模式：Dock / HUD / 顶部隐去按钮恢复', backImmersive === true && (await state()).sceneHideDisplay !== 'none')
  const recollapsed = await waitEval(SIDEBAR_COLLAPSED_JS, null, 12000)
  check('切回沉浸模式后原生侧栏重新自动收起', recollapsed === true)
  await page.keyboard.press('Escape')
  await sleep(300)

  /* ---------- 8. 界面可见禁穿透 → 顶部「隐去窗口」→ 固定机位旋转/缩放/重置 → WASD 自动跟随 → 返回并手动固定 ---------- */
  await page.mouse.move(Math.round(first.vw * 0.45), Math.round(first.vh * 0.35))
  await sleep(300)
  await page.evaluate(() => {
    try { document.activeElement?.blur?.() } catch { /* ignore */ }
    try { window.getSelection?.()?.removeAllRanges?.() } catch { /* ignore */ }
  })
  const beforeBlocked = await state()
  check('开始交互测试前：镜头固定且角色位置可读', beforeBlocked.camera === 'fixed' && beforeBlocked.cameraDataset === 'fixed' && !!beforeBlocked.charPos, JSON.stringify({ camera: beforeBlocked.camera, char: beforeBlocked.charPos }))

  // 在 iframe 的 postMessage 上装探针：真实校验宿主是否向背景转发了 key / click / camera 消息（避免角色空闲散步干扰位移断言）
  const spyInstalled = await page.evaluate(() => {
    const frame = document.querySelector('#whale-backdrop-frame')
    const win = frame?.contentWindow
    if (!win || typeof win.postMessage !== 'function') return false
    try {
      if (!win.__whaleOrigPostMessage) win.__whaleOrigPostMessage = win.postMessage.bind(win)
      window.__whaleSentSpy = []
      win.postMessage = (...args) => {
        try { window.__whaleSentSpy.push(args[0]) } catch { /* ignore */ }
        return win.__whaleOrigPostMessage(...args)
      }
      return true
    } catch {
      return false
    }
  })

  // 8.1 界面可见时 WASD 不穿透
  await page.keyboard.down('w')
  await sleep(650)
  await page.keyboard.up('w')
  await sleep(300)
  const blockedSpyKey = await page.evaluate(() => ({
    spy: window.__whaleSentSpy || [],
    charMode: document.querySelector('#whale-backdrop-frame')?.contentWindow?.__whale?.character?.mode || null,
  }))
  const blockedKeyForwarded = blockedSpyKey.spy.filter((m) => m && ['key', 'keys-clear', 'click', 'camera-orbit', 'camera-zoom'].includes(m.type)).length
  const afterBlockedKey = await state()
  check(
    '界面可见时 WASD 不穿透（不向背景转发任何按键，镜头保持固定）',
    spyInstalled && blockedKeyForwarded === 0 && afterBlockedKey.camera === 'fixed' && afterBlockedKey.cameraDataset === 'fixed' && afterBlockedKey.store?.cameraAutoFollow === false,
    JSON.stringify({ spy: spyInstalled, forwarded: blockedKeyForwarded, kinds: blockedSpyKey.spy.map((m) => m?.type), camera: afterBlockedKey.cameraDataset, auto: afterBlockedKey.store?.cameraAutoFollow }),
  )

  // 8.2 界面可见时点击不穿透（点原生中列空白边缘）
  await page.evaluate(() => { window.__whaleSentSpy = [] })
  const clickSpot = await page.evaluate(() => {
    const el = document.querySelector('[class*="_centerCol"]')
    if (!el) return null
    const r = el.getBoundingClientRect()
    return { x: Math.round(r.left + 18), y: Math.round(r.top + 120) }
  })
  if (clickSpot) await page.mouse.click(clickSpot.x, clickSpot.y)
  await sleep(500)
  const blockedSpyClick = await page.evaluate(() => window.__whaleSentSpy || [])
  const blockedClickForwarded = blockedSpyClick.filter((m) => m && ['click', 'camera-orbit', 'camera-zoom', 'key'].includes(m.type)).length
  const afterBlockedClick = await state()
  check(
    '界面可见时点击不穿透（不向背景转发点击，镜头保持固定）',
    spyInstalled && !!clickSpot && blockedClickForwarded === 0 && afterBlockedClick.camera === 'fixed' && afterBlockedClick.cameraDataset === 'fixed' && afterBlockedClick.store?.cameraAutoFollow === false,
    JSON.stringify({ spy: spyInstalled, spot: clickSpot, forwarded: blockedClickForwarded, kinds: blockedSpyClick.map((m) => m?.type), camera: afterBlockedClick.cameraDataset, auto: afterBlockedClick.store?.cameraAutoFollow }),
  )
  await page.evaluate(() => { window.__whaleSentSpy = [] })

  // 8.3 顶部「隐去窗口」快捷按钮
  await page.click('#whale-scene-hide')
  const hiddenByTop = await waitEval(() => {
    const frame = document.querySelector('[class*="_frame"]')
    const exit = document.querySelector('#whale-scene-exit')
    const st = globalThis.__WHALE_ROOM__?.store?.get?.()
    if (document.documentElement.dataset.whaleSceneOnly === 'on' && st?.sceneOnly === true && frame && getComputedStyle(frame).opacity === '0' && exit && getComputedStyle(exit).display !== 'none') {
      return { attr: document.documentElement.dataset.whaleSceneOnly, opacity: getComputedStyle(frame).opacity, exit: getComputedStyle(exit).display }
    }
    return null
  }, null, 5000)
  check('顶部「隐去窗口」→ 原生界面隐藏、出现「返回工作界面」胶囊', !!hiddenByTop, JSON.stringify(hiddenByTop))
  await sleep(400)

  // 8.4 隐去界面 + 固定机位：拖动旋转 / 滚轮缩放 / 双击重置
  const camDragPoint = { x: Math.round(first.vw * 0.55), y: Math.round(first.vh * 0.46) }
  const viewStart = (await state()).embedView
  await page.mouse.move(camDragPoint.x, camDragPoint.y)
  await page.mouse.down()
  await page.mouse.move(camDragPoint.x + 110, camDragPoint.y + 55, { steps: 10 })
  await page.mouse.up()
  await sleep(650)
  const afterOrbit = await state()
  const orbitOk = !!afterOrbit.embedView && Math.abs(afterOrbit.embedView.yaw - (viewStart?.yaw ?? 0)) > 0.08 && Math.abs(afterOrbit.embedView.pitch - (viewStart?.pitch ?? 0)) > 0.02
  check(
    '隐去界面 + 固定机位：按住拖动 → 旋转视角（yaw / pitch 变化）并写入偏好',
    orbitOk && !!afterOrbit.store?.fixedCameraViews?.island,
    JSON.stringify({ before: viewStart, after: afterOrbit.embedView, saved: afterOrbit.store?.fixedCameraViews?.island }),
  )
  await page.mouse.wheel(0, -300)
  await sleep(600)
  const afterZoom = await state()
  const zoomOk = !!afterZoom.embedView && afterZoom.embedView.zoom < afterOrbit.embedView.zoom - 0.05
  check(
    '隐去界面 + 固定机位：滚轮向上 → 拉近视角（距离倍率变小）并写入偏好',
    zoomOk && Math.abs((afterZoom.store?.fixedCameraViews?.island?.zoom ?? 0) - afterZoom.embedView.zoom) < 0.01,
    JSON.stringify({ before: afterOrbit.embedView, after: afterZoom.embedView, saved: afterZoom.store?.fixedCameraViews?.island }),
  )
  // 真实 Host 的落盘写有 350ms debounce + 上一次保存的串行队列，轮询等待而不是固定 sleep
  const prefsAfterView = await waitEval(async (live) => {
    const prefs = (await (await fetch('/plugins/dsh-whale-room/prefs', { cache: 'no-store' })).json()).prefs
    const saved = prefs?.fixedCameraViews?.island
    return saved && Math.abs(saved.yaw - live.yaw) < 0.02 && Math.abs(saved.pitch - live.pitch) < 0.02 && Math.abs(saved.zoom - live.zoom) < 0.02 ? prefs : null
  }, afterZoom.embedView, 5000)
  const savedIslandView = prefsAfterView?.fixedCameraViews?.island
  check(
    '固定机位自定义视角（yaw / pitch / zoom）写入 Host /prefs（跨重启持久化）',
    !!savedIslandView && Math.abs(savedIslandView.yaw - afterZoom.embedView.yaw) < 0.02 && Math.abs(savedIslandView.pitch - afterZoom.embedView.pitch) < 0.02 && Math.abs(savedIslandView.zoom - afterZoom.embedView.zoom) < 0.02,
    JSON.stringify({ saved: savedIslandView, live: afterZoom.embedView }),
  )
  await page.mouse.dblclick(camDragPoint.x + 30, camDragPoint.y + 10, { delay: 55 })
  const viewReset = await waitEval(() => {
    const st = globalThis.__WHALE_ROOM__?.store?.get?.()
    const frame = document.querySelector('#whale-backdrop-frame')
    const w = frame?.contentWindow?.__whale
    if (!st || !w?.embedState) return null
    if (st.fixedCameraViews?.island) return null
    const v = w.embedState().view
    if (Math.abs(v.yaw) < 0.03 && Math.abs(v.pitch) < 0.03 && Math.abs(v.zoom - 1) < 0.04) {
      return { view: v, toast: document.querySelector('#whale-toast')?.textContent || '' }
    }
    return null
  }, null, 6000)
  check(
    '固定机位双击场景 → 平滑恢复默认构图并清除自定义视角',
    !!viewReset && /已恢复默认固定视角/.test(viewReset.toast || ''),
    JSON.stringify(viewReset),
  )
  const prefsAfterViewReset = await waitEval(async () => {
    const prefs = (await (await fetch('/plugins/dsh-whale-room/prefs', { cache: 'no-store' })).json()).prefs
    return prefs && prefs.fixedCameraViews?.island === undefined ? prefs : null
  }, null, 5000)
  check('固定机位重置同步写入 Host /prefs（清除 island 视角）', prefsAfterViewReset?.fixedCameraViews?.island === undefined, JSON.stringify(prefsAfterViewReset?.fixedCameraViews))

  // 8.5 隐去界面后 WASD 操作人物 → 自动跟随并持续
  const beforeWalk = await state()
  await page.keyboard.down('w')
  await sleep(900)
  await page.keyboard.up('w')
  const walkFollow = await waitEval((start) => {
    const st = globalThis.__WHALE_ROOM__?.store?.get?.()
    const frame = document.querySelector('#whale-backdrop-frame')
    const win = frame?.contentWindow?.__whale
    if (!st || !win?.character) return null
    const p = win.character.root.position
    const moved = Math.hypot(p.x - start.x, p.z - start.z)
    if (st.cameraAutoFollow === true && st.cameraMode === 'fixed' && win.embedState().camera === 'follow' && moved > 0.2) {
      return { cameraMode: st.cameraMode, cameraAutoFollow: st.cameraAutoFollow, frame: win.embedState().camera, moved: +moved.toFixed(2), mode: win.character.mode }
    }
    return null
  }, beforeWalk.charPos, 5000)
  check(
    '隐去界面后 WASD 操作人物 → 人物移动并自动切为跟随（手动偏好仍是 fixed，自动跟随为瞬态）',
    !!walkFollow,
    JSON.stringify(walkFollow),
  )
  await sleep(1200)
  const stillFollow = await state()
  check('自动跟随后持续保持，不自动回位（直到手动切回）', stillFollow.cameraDataset === 'follow' && stillFollow.store?.cameraAutoFollow === true, JSON.stringify({ frame: stillFollow.cameraDataset, auto: stillFollow.store?.cameraAutoFollow }))

  // 8.6 点顶部胶囊返回界面 → 房间设置手动切回固定机位
  await page.click('#whale-scene-exit')
  await sleep(400)
  const returned = await state()
  check('点「返回工作界面」恢复原生界面（顶部隐去按钮重新出现）', returned.sceneOnlyAttr === 'off' && returned.frameOpacity === '1' && returned.exitDisplay === 'none' && returned.sceneHideDisplay !== 'none', JSON.stringify({ attr: returned.sceneOnlyAttr, opacity: returned.frameOpacity, exit: returned.exitDisplay, hide: returned.sceneHideDisplay }))
  await ensureKnobPanel()
  await page.click('#whale-panel [data-camera="fixed"]')
  const fixedBack = await waitEval(() => {
    const st = window.__WHALE_ROOM__?.store.get()
    const frame = document.querySelector('#whale-backdrop-frame')
    const doc = frame?.contentDocument
    if (st?.cameraMode === 'fixed' && st?.cameraAutoFollow === false && doc?.body?.dataset.camera === 'fixed') {
      return { mode: st.cameraMode, auto: st.cameraAutoFollow, frame: doc.body.dataset.camera }
    }
    return null
  }, null, 6000)
  check('房间设置手动切回「固定机位」→ 关闭自动跟随并回位', !!fixedBack, JSON.stringify(fixedBack))
  const fixedViewBack = await waitEval(() => {
    const frame = document.querySelector('#whale-backdrop-frame')
    const w = frame?.contentWindow?.__whale
    if (!w?.embedState) return null
    const v = w.embedState().view
    return w.embedState().camera === 'fixed' && Math.abs(v.yaw) < 0.03 && Math.abs(v.pitch) < 0.03 && Math.abs(v.zoom - 1) < 0.04 ? v : null
  }, null, 5000)
  check('手动切回固定机位 → 用平滑过渡回到场景默认构图', !!fixedViewBack, JSON.stringify(fixedViewBack))
  await page.keyboard.press('Escape')
  await sleep(250)

  /* ---------- 9. Host 路由边界 ---------- */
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
} catch (error) {
  fatal = error
  console.error('E2E ERROR:', String(error && error.stack ? error.stack : error).slice(0, 1200))
} finally {
  const failed = results.filter((r) => !r.ok)
  console.log(`\n==== ${results.length - failed.length}/${results.length} passed ====`)
  if (failed.length) console.log('FAILED:', failed.map((f) => f.name).join(' | '))
  if (fatal) console.log('FATAL:', String(fatal.message || fatal).slice(0, 300))
  process.exit(failed.length || fatal ? 1 : 0)
}