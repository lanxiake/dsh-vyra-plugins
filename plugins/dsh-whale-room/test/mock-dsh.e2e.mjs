/**
 * dsh-whale-room · 模拟 DSH 客户端集成 e2e（不依赖真实 DSH，可离线跑）。
 *
 * 做法：
 *   · 用 Host 插件真实导出的路由处理（prototype / runtime / prefs / config）起一个本地 HTTP 服务；
 *   · `/` 是一张「模拟 DSH 页面」：原生 DOM（frame / sidebarCol / centerCol / composer / header actions）
 *     + 原生服务 mock（layout / uiWorkspace / pluginNavigation / shortcuts）+ 真实 `client.js` 桥；
 *   · 页面里按 Host 注入行的真实文本放入 style 与 boot script，完整走一遍运行时。
 *
 * 验证点：
 *   1. 真背景：`#whale-backdrop` fixed z-index:-1 / iframe pointer-events:none；DSH 原生 DOM 保留；
 *      html[data-whale-room="on"]、默认 35% 透明 token（浅色生效，layer-1/2 不动）；
 *   2. 沉浸模式：原生侧栏自动收起；Dock 隐藏在底部、移到屏幕底部自动滑出；菜单顺序「原生 8 在前 + 自有 4 在后」；
 *      多排展开（6 列网格）；8 个原生菜单逐个调用真实 DSH 服务/DOM；房间设置/休息角/场景切换；
 *   3. 右上角 HUD：时钟走动 + 今日待办勾选（联动 Dock 徽标 + 背景进度）；
 *   4. 右下角浮钮：不透明度 / 蒙版 / 暂停动画 / 收起工位 / 场景 / 模式切换；
 *   5. 背景模式（skin）：隐藏 Dock/HUD，只留浮钮；DSH 侧栏保持用户展开状态；iframe html[data-embed="skin"]；
 *   6. 交互转发：沉浸模式 WASD 控制角色移动、输入框内不触发；点击非交互区域让角色走过去；原生模态打开时不转发；
 *   7. 偏好持久化：localStorage 清空后刷新仍从 Host `/prefs` 恢复；
 *   8. 玻璃海场景在嵌入模式下作为背景自动启航（隐藏标题/HUD/静音）；
 *   9. 全程无 whale-room 相关控制台错误；保存三张截图。
 *
 * 用法：node test/mock-dsh.e2e.mjs [--swiftshader]
 */
import { createServer } from 'node:http'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { chromium } from '../../vyra-free-theme/node_modules/playwright-core/index.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(here, '..')
const SHOTS = process.env.WHALE_SHOTS || path.join(ROOT, 'prototype', 'shots')
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'

const browserArgs = process.argv.includes('--swiftshader')
  ? ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
  : ['--use-angle=default', '--enable-gpu', '--ignore-gpu-blocklist']

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const results = []
function check(name, cond, detail = '') {
  results.push({ name, ok: !!cond })
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`)
}

/* ============================================================ 测试环境与模拟 DSH 服务器 */

const tmpHome = mkdtempSync(path.join(os.tmpdir(), 'whale-room-e2e-'))
process.env.DSH_HOME = tmpHome
const prefsFile = path.join(tmpHome, 'dsh-whale-room-prefs.json')

const host = await import(pathToFileURL(path.join(ROOT, 'index.js')).href)
const t = host.__test

let injectHook = null
const routes = []
host.apply(
  {
    on(name, fn) { if (name === 'webserver/index-inject') injectHook = fn },
    effect(fn) { fn() },
    inject(_deps, cb) {
      cb({
        webServer: { register(route) { routes.push(route); return () => {} } },
        connection: { requestRejection: () => undefined },
        effect(fn) { fn() },
      })
    },
  },
  { enabled: true },
)
const injection = []
injectHook(injection)
const cssText = injection[0].text
const bootText = injection[1].text

const clientBundle = readFileSync(path.join(ROOT, 'client.js'), 'utf8')

const MOCK_INDEX = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>DSH 模拟客户端</title>
<style>
  :root { --dsw-alias-bg-base: #ffffff; --dsw-specific-sidebar-fill: #f9fafb; --dsw-alias-bg-layer-1: #ffffff; }
  html, body { margin: 0; height: 100%; overflow: hidden; }
  body { color: #0f1115; font-family: "Segoe UI", system-ui, sans-serif; }
  .mP3x-q_frame { position: fixed; inset: 0; display: flex; background-color: var(--dsw-alias-bg-base); }
  .mP3x-q_sidebarCol { width: 230px; height: 100%; flex: none; display: flex; flex-direction: column; gap: 8px; padding: 14px; box-sizing: border-box; background-color: var(--dsw-specific-sidebar-fill); border-right: 1px solid rgba(0,0,0,.08); }
  .mP3x-q_frame[data-sidebar-collapsed] .mP3x-q_sidebarCol { display: none; }
  .mP3x-q_centerCol { flex: 1; min-width: 0; display: flex; flex-direction: column; position: relative; }
  [data-slot="conversation.session.header"] { display: flex; align-items: center; justify-content: space-between; padding: 12px 18px; border-bottom: 1px solid rgba(0,0,0,.06); }
  [data-conversation-region="body"] { flex: 1; padding: 28px 32px; overflow: auto; }
  [data-composer-seat] { margin: 0 24px 24px; border-radius: 14px; border: 1px solid rgba(0,0,0,.12); background: rgba(255,255,255,.55); padding: 10px 14px; }
  [data-composer-card] { position: relative; }
  [data-composer-input] { min-height: 42px; outline: none; }
  #mock-trigger-menu { position: absolute; left: 0; right: 0; bottom: calc(100% + 4px); display: none; flex-direction: column; gap: 4px; padding: 6px; background: #fff; border: 1px solid rgba(0,0,0,.14); border-radius: 12px; box-shadow: 0 12px 30px rgba(0,0,0,.18); z-index: 10; }
  #mock-trigger-menu .mock-option { text-align: left; padding: 6px 10px; border-radius: 8px; border: 0; background: transparent; }
  #mock-trigger-menu .mock-option:hover { background: rgba(0,0,0,.06); }
  .mock-panel { position: absolute; inset: 60px 20px 110px 20px; border-radius: 16px; background: rgba(255,255,255,.92); border: 1px solid rgba(0,0,0,.1); padding: 22px; display: none; }
  .mock-panel[data-open="true"] { display: block; }
  .mP3x-q_rightbarCol { display: none; }
  .mP3x-q_frame:not([data-rightbar-collapsed]) .mP3x-q_rightbarCol { display: block; position: absolute; top: 0; right: 0; bottom: 0; width: 280px; box-sizing: border-box; padding: 16px; background: rgba(255,255,255,.92); border-left: 1px solid rgba(0,0,0,.1); }
  #mock-tabs { display: flex; gap: 8px; margin: 12px 0; }
  #mock-tabs[hidden] { display: none; }
  [role="tab"] { padding: 4px 10px; border-radius: 8px; border: 1px solid rgba(0,0,0,.14); background: #fff; }
  button { font: inherit; cursor: pointer; }
</style>
<style id="whale-injected-style">${cssText}</style>
</head>
<body>
<div class="mP3x-q_frame" data-platform="win32" data-rightbar-collapsed>
  <aside class="mP3x-q_sidebarCol">
    <button class="wtg9ga_newSession" type="button" data-sidebar-toggle aria-label="折叠侧栏">☰ 侧栏</button>
    <button type="button" data-nav="chat">对话</button>
    <button type="button" data-nav="tasks">自动化任务</button>
    <div data-slot="sidebar.settings"><button type="button" aria-haspopup="dialog" aria-label="设置">设置</button></div>
  </aside>
  <main class="mP3x-q_centerCol" id="dsh-main">
    <header data-slot="conversation.session.header" data-conversation-region="header">
      <b id="dsh-title">新会话</b>
      <div data-slot="conversation.session.header.actions">
        <button type="button" aria-haspopup="dialog" aria-label="2 个子智能体" id="dsh-subagents">子智能体 2</button>
      </div>
    </header>
    <section data-conversation-region="body" id="dsh-body">
      <h1>DeepSeek Harness（模拟）</h1>
      <p>这是 DSH 原生界面的模拟 DOM：透明化后应透出后面的鲸屋 3D 背景。</p>
      <p id="dsh-log">ready</p>
    </section>
    <div data-composer-seat>
      <div data-composer-card>
        <div data-composer-overlay></div>
        <div data-trigger-menu id="mock-trigger-menu" role="listbox" aria-label="输入选项">
          <button type="button" class="mock-option" data-option="trigger-1">选项 1</button>
          <button type="button" class="mock-option" data-option="trigger-2">选项 2</button>
        </div>
        <div data-composer-input contenteditable="true" role="textbox" aria-label="输入消息"></div>
      </div>
    </div>
    <div class="mock-panel" id="mock-panel" data-open="false">
      <b id="mock-panel-title"></b>
      <div id="mock-tabs" hidden>
        <button role="tab" id="plugins-tab-installed" aria-controls="plugins-panel-installed">已安装</button>
        <button role="tab" id="plugins-tab-discover" aria-controls="plugins-panel-discover">发现</button>
      </div>
      <div id="mock-panel-tab">installed</div>
    </div>
  </main>
  <aside class="mP3x-q_rightbarCol" data-rightbar-col><div id="dsh-rightbar-body">右栏</div></aside>
</div>
<div id="dsh-dialog-host"></div>
<script>
  window.__MOCK_DSH__ = { calls: [], sessions: 0, panel: null, pluginsTab: 'installed', rightbarOpen: false, optionClicks: [] };
  (function () {
    const mock = window.__MOCK_DSH__;
    const frame = document.querySelector('.mP3x-q_frame');
    const panel = document.getElementById('mock-panel');
    const title = document.getElementById('mock-panel-title');
    const tabs = document.getElementById('mock-tabs');
    const tabOut = document.getElementById('mock-panel-tab');
    frame.addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      if (!btn) return;
      if (btn.matches('[data-sidebar-toggle]')) frame.toggleAttribute('data-sidebar-collapsed');
      if (btn.matches('.wtg9ga_newSession')) mock.startSession();
    });
    mock.startSession = async () => {
      mock.sessions += 1;
      mock.panel = null;
      panel.dataset.open = 'false';
      tabs.hidden = true;
      document.getElementById('dsh-title').textContent = '新会话 #' + mock.sessions;
      document.getElementById('dsh-log').textContent = 'newSession:' + mock.sessions;
    };
    mock.openDialog = (kind) => {
      const host = document.getElementById('dsh-dialog-host');
      host.innerHTML = '<div role="dialog" aria-modal="true" data-mock-dialog="' + kind + '" style="position:fixed;inset:12% 22%;background:#fff;border:1px solid #ccc;padding:20px;z-index:1100">' + kind + ' dialog<button id="dsh-dialog-close" type="button">close</button></div>';
      document.getElementById('dsh-dialog-close').onclick = () => { host.innerHTML = ''; };
    };
    const mainEl = document.getElementById('dsh-main');
    const triggerMenu = document.getElementById('mock-trigger-menu');
    triggerMenu.querySelectorAll('.mock-option').forEach((btn) => {
      btn.addEventListener('click', () => {
        mock.optionClicks.push(btn.dataset.option);
        mock.hideTriggerMenu();
      });
    });
    mock.showTriggerMenu = () => { triggerMenu.style.display = 'flex'; };
    mock.hideTriggerMenu = () => { triggerMenu.style.display = 'none'; };
    mock.showOverlaySelect = () => {
      const overlay = document.querySelector('[data-composer-overlay]');
      overlay.innerHTML = '<div class="mock-popup-select" style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;gap:8px;background:#fff;border-radius:10px;z-index:5"><button type="button" id="mock-overlay-option" role="option">选项 A</button></div>';
      document.getElementById('mock-overlay-option').addEventListener('click', () => {
        mock.optionClicks.push('overlay-1');
        overlay.innerHTML = '';
      });
    };
    mock.openRightbar = (track) => {
      frame.removeAttribute('data-rightbar-collapsed');
      mock.rightbarOpen = true;
      document.getElementById('dsh-rightbar-body').textContent = '右栏：' + track;
    };
    mock.closeRightbar = () => {
      frame.setAttribute('data-rightbar-collapsed', '');
      mock.rightbarOpen = false;
    };
    document.querySelector('[data-slot="sidebar.settings"] button').addEventListener('click', () => mock.openDialog('settings-dom'));
    document.getElementById('dsh-subagents').addEventListener('click', () => mock.openRightbar('subagents'));
    document.querySelectorAll('#mock-tabs [role="tab"]').forEach((tab) => {
      tab.addEventListener('click', () => {
        mock.pluginsTab = tab.id.includes('discover') ? 'discover' : 'installed';
        tabOut.textContent = mock.pluginsTab;
      });
    });
    window.__DSH_BUNDLE_CTX__ = {
      get(name) {
        if (name === 'layout') return {
          panelInfo: { getSnapshot: () => ({ activePanelId: mock.panel }) },
          selectPanel(id) {
            mock.calls.push(['selectPanel', id]);
            mock.panel = id;
            if (id === null) { mainEl.removeAttribute('data-global-panel'); panel.dataset.open = 'false'; tabs.hidden = true; }
            else if (id === 'plugins') { mainEl.setAttribute('data-global-panel', ''); panel.dataset.open = 'true'; title.textContent = '插件'; tabs.hidden = false; tabOut.textContent = mock.pluginsTab; }
            else if (id === 'schedules') { mainEl.setAttribute('data-global-panel', ''); panel.dataset.open = 'true'; title.textContent = '自动化任务'; tabs.hidden = true; }
            document.getElementById('dsh-log').textContent = 'panel:' + id;
          },
          toggleSidebar() { mock.calls.push(['toggleSidebar']); frame.toggleAttribute('data-sidebar-collapsed'); },
          closeRightbar() { mock.calls.push(['closeRightbar']); mock.closeRightbar(); },
        };
        if (name === 'uiWorkspace') return { startSession: () => { mock.calls.push(['startSession']); return mock.startSession(); } };
        if (name === 'pluginNavigation') return { openList: () => { mock.calls.push(['openList']); window.__DSH_BUNDLE_CTX__.get('layout').selectPanel('plugins'); } };
        if (name === 'shortcuts') return {
          registry: {
            commands: new Map([['settings.open', {}], ['session.new', {}]]),
            invoke(id) {
              mock.calls.push(['shortcut', id]);
              if (id === 'settings.open') mock.openDialog('settings');
              if (id === 'session.new') mock.startSession();
            },
          },
        };
        return null;
      },
    };
  })();
</script>
<script>${bootText}</script>
<script>
  window.__ModuleLoader__ = { load(entry) { window.__DSH_WHALE_ROOM_CLIENT__ = entry.factory(function () { throw new Error('no require'); }); } };
</script>
<script src="/client.js"></script>
<script>
  if (window.__DSH_WHALE_ROOM_CLIENT__) window.__DSH_WHALE_ROOM_CLIENT__.apply(window.__DSH_BUNDLE_CTX__);
</script>
</body>
</html>`

const server = createServer((req, res) => {
  const url = new URL(req.url || '/', 'http://127.0.0.1')
  const pathname = url.pathname
  if (pathname === '/' || pathname === '/index.html') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
    res.end(MOCK_INDEX)
    return
  }
  if (pathname === '/client.js') {
    res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' })
    res.end(clientBundle)
    return
  }
  for (const route of routes) {
    const match = route.kind === 'exact' ? pathname === route.path : pathname === route.path || pathname.startsWith(route.path + '/')
    if (match) {
      route.handler(req, res)
      return
    }
  }
  res.writeHead(404).end('not found')
})

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const BASE = `http://127.0.0.1:${server.address().port}/`

/* ============================================================ 浏览器 */

mkdirSync(SHOTS, { recursive: true })
const browser = await chromium.launch({ executablePath: CHROME, args: browserArgs })
const page = await browser.newPage({ viewport: { width: 1440, height: 810 }, deviceScaleFactor: 1 })
const consoleErrors = []
page.on('console', (m) => {
  if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 400))
})
page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${String(e.message).slice(0, 400)}`))

const whaleRoom = (fn, arg) => page.evaluate(fn, arg)

async function waitWhaleReady(timeout = 90000) {
  await page.waitForFunction(
    () => {
      const f = document.querySelector('#whale-backdrop-frame')
      const doc = f && f.contentDocument
      const w = f && f.contentWindow
      return !!(window.__WHALE_ROOM__ && doc && doc.body && doc.body.dataset.ready === 'true' && w.__whale && w.__whale.embedActive)
    },
    null,
    { timeout },
  )
  await page.waitForFunction(
    () => {
      const w = document.querySelector('#whale-backdrop-frame').contentWindow
      return w.__whale?.character?.state?.clip && document.querySelector('#whale-backdrop-frame').contentDocument.body.dataset.character === 'ready'
    },
    null,
    { timeout: 90000 },
  )
}

async function frameEval(fn, arg) {
  return page.evaluate(
    ([source, payload]) => {
      const w = document.querySelector('#whale-backdrop-frame').contentWindow
      // eslint-disable-next-line no-new-func
      return new Function('w', 'arg', `return (${source})(w, arg)`)(w, payload)
    },
    [fn.toString(), arg],
  )
}

async function showDock() {
  await page.mouse.move(720, 800)
  await page.waitForFunction(() => document.querySelector('#whale-dock').dataset.show === 'true', null, { timeout: 4000 })
  await sleep(300)
}

/** 打开 Dock → 必要时点「更多」浮出 4 个鲸屋自有项。 */
async function openDockMore() {
  await showDock()
  const isOpen = await page.evaluate(() => document.querySelector('#whale-dock').dataset.expanded === 'true')
  if (!isOpen) {
    await page.click('#whale-dock .whale-dock-more')
    await sleep(420)
  }
}

let fatal = null
try {
  await page.goto(BASE, { waitUntil: 'domcontentloaded' })
  await waitWhaleReady()

  /* ---------- 1. 真背景与透明化 ---------- */
  const base = await whaleRoom(() => {
    const iframe = document.querySelector('#whale-backdrop-frame')
    const backdrop = document.querySelector('#whale-backdrop')
    const frame = document.querySelector('.mP3x-q_frame')
    const cs = getComputedStyle(backdrop)
    const frameCs = getComputedStyle(frame)
    const sidebarCs = getComputedStyle(document.querySelector('.mP3x-q_sidebarCol'))
    return {
      backdropParent: backdrop.parentElement === document.body,
      backdropFirst: document.body.firstElementChild === backdrop,
      zIndex: cs.zIndex,
      position: cs.position,
      iframePE: getComputedStyle(iframe).pointerEvents,
      iframeSrc: iframe.getAttribute('src'),
      htmlOn: document.documentElement.getAttribute('data-whale-room'),
      mode: document.documentElement.dataset.whaleRoomMode,
      alphaVar: getComputedStyle(document.documentElement).getPropertyValue('--whale-surface-alpha').trim(),
      frameBg: frameCs.backgroundColor,
      sidebarBg: sidebarCs.backgroundColor,
      layer1: getComputedStyle(document.documentElement).getPropertyValue('--dsw-alias-bg-layer-1').trim(),
      nativeKept: !!document.querySelector('[data-composer-input]') && !!document.querySelector('[data-slot="conversation.session.header"]'),
      bridge: !!window.__DSH_WHALE_ROOM_BRIDGE__ && window.__DSH_WHALE_ROOM_BRIDGE__.version,
      oldOverlay: !!document.querySelector('.dsh-whale-room-root, .dsh-whale-room-exit, .dsh-whale-room-launcher'),
      uiRootPE: getComputedStyle(document.querySelector('#whale-room-ui')).pointerEvents,
      uiRootZ: getComputedStyle(document.querySelector('#whale-room-ui')).zIndex,
      uiRootLast: document.body.lastElementChild === document.querySelector('#whale-room-ui'),
      glassBg: getComputedStyle(document.querySelector('#whale-dock .whale-dock-panel')).backgroundColor,
      sceneOnlyAttr: document.documentElement.dataset.whaleSceneOnly,
      hudAttr: document.documentElement.dataset.whaleHud,
    }
  })
  check('背景层挂在 body 首位（z-index:-1, fixed, pointer-events:none）', base.backdropFirst && base.position === 'fixed' && base.zIndex === '-1', JSON.stringify({ z: base.zIndex, pos: base.position }))
  check('背景 iframe 不接收指针事件，src 带 embed=1&mode=immersive&scene=island', base.iframePE === 'none' && /embed=1/.test(base.iframeSrc) && /mode=immersive/.test(base.iframeSrc) && /scene=island/.test(base.iframeSrc), base.iframeSrc)
  check('html[data-whale-room="on"] + 模式 immersive + 默认不透明度 0.15', base.htmlOn === 'on' && base.mode === 'immersive' && base.alphaVar === '0.15', JSON.stringify({ on: base.htmlOn, mode: base.mode, alpha: base.alphaVar }))
  check('默认透明底联动：画布 0.15 / 侧栏 0.25 / 宿主玻璃 0.35', base.frameBg === 'rgba(255, 255, 255, 0.15)' && base.sidebarBg === 'rgba(249, 250, 251, 0.25)' && base.glassBg === 'rgba(255, 255, 255, 0.35)', JSON.stringify({ frameBg: base.frameBg, sidebarBg: base.sidebarBg, glassBg: base.glassBg }))
  check('layer-1 等浮起表面保持不透明（不改 token）', base.layer1 === '#ffffff', base.layer1)
  check('DSH 原生 DOM 保留、无旧全屏浮层', base.nativeKept && !base.oldOverlay)
  check('原生功能桥就绪（version 1）', base.bridge === 1, String(base.bridge))
  check('宿主浮窗容器 pointer-events:none', base.uiRootPE === 'none', base.uiRootPE)
  check('#whale-room-ui 提到最外层（超大 z-index，body 末尾）', base.uiRootZ === '2147483000' && base.uiRootLast, JSON.stringify({ z: base.uiRootZ, last: base.uiRootLast }))
  check('默认 HUD / 隐去界面状态字段：hud on / sceneOnly off', base.hudAttr === 'on' && base.sceneOnlyAttr === 'off', JSON.stringify({ hud: base.hudAttr, sceneOnly: base.sceneOnlyAttr }))
  const camDefault = await frameEval((w) => ({
    camera: w.__whale.embedState().camera,
    dataset: w.document.body.dataset.camera,
    camPos: w.__whale.camera.position.toArray(),
    defPos: w.__whale.SCENES.island.camera.position,
    hostPref: window.__WHALE_ROOM__.store.get().cameraMode,
    auto: window.__WHALE_ROOM__.store.get().cameraAutoFollow,
  }))
  const camNear = camDefault.camPos.every((v, i) => Math.abs(v - camDefault.defPos[i]) < 0.25)
  check('嵌入模式默认固定机位（不跟随，落在场景默认构图）', camDefault.camera === 'fixed' && camDefault.dataset === 'fixed' && camNear && camDefault.hostPref === 'fixed' && camDefault.auto === false, JSON.stringify(camDefault))

  /* ---------- 2. 沉浸模式：侧栏自动收起 ---------- */
  await page.waitForFunction(() => document.querySelector('.mP3x-q_frame').hasAttribute('data-sidebar-collapsed'), null, { timeout: 8000 })
  check('沉浸模式自动收起 DSH 原生侧栏', true)
  const kb = await whaleRoom(() => document.querySelector('#whale-knob') && getComputedStyle(document.querySelector('#whale-knob')).display)
  check('右下角小浮钮可见', kb !== 'none' && kb !== '', kb)

  /* ---------- 3. Dock：隐藏 / 底部呼出 / 顺序 / 多排 ---------- */
  const dockInitial = await whaleRoom(() => {
    const dock = document.querySelector('#whale-dock')
    return { show: dock.dataset.show, visible: getComputedStyle(dock).opacity }
  })
  check('Dock 默认隐藏在底部', dockInitial.show === 'false')
  await page.mouse.move(720, 800)
  await page.waitForFunction(() => document.querySelector('#whale-dock').dataset.show === 'true', null, { timeout: 4000 })
  await sleep(360)
  const dockItems = await whaleRoom(() => {
    const read = (sel) => [...document.querySelectorAll(sel)].map((b) => ({ id: b.dataset.id, kind: b.dataset.kind, action: b.dataset.action, label: b.getAttribute('aria-label') }))
    const extra = document.querySelector('#whale-dock-extra')
    const more = document.querySelector('#whale-dock .whale-dock-more')
    return {
      native: read('#whale-dock .whale-dock-items > .whale-dock-item'),
      own: read('#whale-dock .whale-dock-extra .whale-dock-item'),
      more: { label: more.getAttribute('aria-label'), controls: more.getAttribute('aria-controls'), expanded: more.getAttribute('aria-expanded') },
      extraAriaHidden: extra.getAttribute('aria-hidden'),
      extraVis: getComputedStyle(extra).visibility,
    }
  })
  check(
    'Dock 底栏 8 个 DSH 原生项 + 「更多」；4 个鲸屋自有项默认收在上方浮层',
    dockItems.native.length === 8 && dockItems.native.every((i) => i.kind === 'native')
      && dockItems.own.length === 4 && dockItems.own.every((i) => i.kind === 'own')
      && dockItems.more.controls === 'whale-dock-extra' && dockItems.more.expanded === 'false'
      && dockItems.extraAriaHidden === 'true' && dockItems.extraVis === 'hidden',
    JSON.stringify({ n: dockItems.native.length, o: dockItems.own.length, more: dockItems.more, vis: dockItems.extraVis }),
  )
  check('Dock 菜单顺序与契约一致（原生 8 项 + 鲸屋 4 项）', dockItems.native.map((i) => i.id).join(',') === 'desk,bottle,bookshelf,memo,fishtank,pegboard,cart,toolbox' && dockItems.own.map((i) => i.id).join(',') === 'lamp,hammock,portal-sea,focus', JSON.stringify({ native: dockItems.native.map((i) => i.id), own: dockItems.own.map((i) => i.id) }))
  check('Dock 图标来自原型 icons.js（真 SVG，不是 fallback）', await whaleRoom(() => {
    const svg = document.querySelector('#whale-dock .whale-dock-item[data-id="desk"] svg')
    return !!svg && !!svg.querySelector('linearGradient') && !document.querySelector('#whale-dock .whale-dock-item[data-id="desk"] svg rect[fill^="hsl"]')
  }))
  check('「更多」按钮位于底栏工具区（不再有旧分隔线）', await whaleRoom(() => {
    const more = document.querySelector('#whale-dock .whale-dock-tools > .whale-dock-more')
    return !!more && more.textContent.includes('更多') && document.querySelectorAll('#whale-dock .whale-dock-sep').length === 0
  }))

  const dockRectBefore = await whaleRoom(() => {
    const r = document.querySelector('#whale-dock .whale-glass.whale-dock-panel').getBoundingClientRect()
    const m = document.querySelector('#whale-dock .whale-dock-more').getBoundingClientRect()
    return { panel: [r.left, r.top, r.right, r.bottom].map(Math.round), more: [m.left, m.top, m.right, m.bottom].map(Math.round) }
  })
  await page.click('#whale-dock .whale-dock-more')
  await sleep(480)
  const expanded = await whaleRoom(() => {
    const dock = document.querySelector('#whale-dock')
    const panel = document.querySelector('#whale-dock .whale-glass.whale-dock-panel').getBoundingClientRect()
    const more = document.querySelector('#whale-dock .whale-dock-more')
    const extra = document.querySelector('#whale-dock-extra')
    const ex = extra.getBoundingClientRect()
    return {
      expanded: dock.dataset.expanded, pref: window.__WHALE_ROOM__.store.get().dockExpanded, aria: more.getAttribute('aria-expanded'),
      vis: getComputedStyle(extra).visibility, extraAriaHidden: extra.getAttribute('aria-hidden'),
      count: extra.querySelectorAll('.whale-dock-item').length,
      panel: [panel.left, panel.top, panel.right, panel.bottom].map(Math.round),
      more: (() => { const r = more.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom].map(Math.round) })(),
      extra: [ex.left, ex.top, ex.right, ex.bottom].map(Math.round), vw: innerWidth, vh: innerHeight,
    }
  })
  check(
    '点「更多」→ 原地向上浮出 4 个自有项（底栏不变形）且写入偏好',
    expanded.expanded === 'true' && expanded.pref === true && expanded.aria === 'true' && expanded.vis === 'visible' && expanded.extraAriaHidden === 'false'
      && expanded.count === 4 && expanded.extra[3] <= expanded.panel[1] + 1 && expanded.extra[1] < expanded.panel[1]
      && expanded.extra[0] >= 0 && expanded.extra[2] <= expanded.vw && expanded.extra[1] >= 0
      && JSON.stringify(expanded.panel) === JSON.stringify(dockRectBefore.panel)
      && expanded.more[2] - expanded.more[0] === dockRectBefore.more[2] - dockRectBefore.more[0]
      && expanded.more[3] - expanded.more[1] === dockRectBefore.more[3] - dockRectBefore.more[1]
      && Math.abs(expanded.more[0] - dockRectBefore.more[0]) <= 1 && Math.abs(expanded.more[1] - dockRectBefore.more[1]) <= 4, // 悬停上浮 3px 属 Apple 风 hover，尺寸不变
    JSON.stringify({ ...expanded, before: dockRectBefore }),
  )
  await sleep(150)
  await page.screenshot({ path: path.join(SHOTS, 'mock-dsh-immersive-dock.png') })

  // 鼠标离开底部 → 自动收起
  await page.mouse.move(720, 300)
  await sleep(80)
  await page.waitForFunction(() => document.querySelector('#whale-dock').dataset.show === 'false', null, { timeout: 3000 })
  check('鼠标离开底部 → Dock 自动向下收起', true)
  const mockComposer = await page.locator('[data-composer-input]').boundingBox()
  await page.mouse.move(mockComposer.x + mockComposer.width / 2, mockComposer.y + mockComposer.height / 2)
  await sleep(260)
  const dockOverInfo = await whaleRoom(({ x, y }) => {
    const box = document.querySelector('#whale-dock').getBoundingClientRect()
    const hit = document.elementFromPoint(x, y)
    return {
      show: document.querySelector('#whale-dock').dataset.show,
      hitTag: hit?.tagName,
      hitId: hit?.id || null,
      hitClosestInput: !!hit?.closest?.('[data-composer-input]'),
      dockRect: [Math.round(box.left), Math.round(box.top), Math.round(box.right), Math.round(box.bottom)],
      point: [Math.round(x), Math.round(y)],
    }
  }, { x: mockComposer.x + mockComposer.width / 2, y: mockComposer.y + mockComposer.height / 2 })
  check('指针停在 composer 输入框上 → Dock 保持隐藏，不挡输入', dockOverInfo.show === 'false' && dockOverInfo.hitClosestInput, JSON.stringify(dockOverInfo))
  await page.mouse.move(720, 800)
  await page.waitForFunction(() => document.querySelector('#whale-dock').dataset.show === 'true', null, { timeout: 4000 })
  await sleep(320)

  // Map and Dock must use the very same host bridge.
  await page.click('#whale-knob')
  await page.click('#whale-open-atlas')
  await page.click('#whale-atlas .pin[data-place="1"]')
  await page.click('#whale-atlas .links [data-action="desk"]')
  await page.waitForFunction(() => document.activeElement?.hasAttribute('data-composer-input'), null, { timeout: 5000 })
  check('云潮群岛 → 穹顶工作室 → 原生对话框', await page.evaluate(() =>
    !document.querySelector('#whale-atlas').open && window.__MOCK_DSH__.calls.some(([name, arg]) => name === 'selectPanel' && arg === null)))

  /* ---------- 3.5 输入框弹层让位 + 菜单拖动 / 侧边弹出 ---------- */
  await page.mouse.move(720, 300)
  await sleep(260)

  // (1) 输入框弹层打开 → 指针移到屏幕底部也不呼出 Dock
  await page.evaluate(() => window.__MOCK_DSH__.showTriggerMenu())
  await page.waitForFunction(() => document.querySelector('#whale-dock').dataset.yield === 'true', null, { timeout: 2000 })
  await page.mouse.move(720, 800)
  await sleep(320)
  const popupYieldEdge = await whaleRoom(() => {
    const dock = document.querySelector('#whale-dock')
    return {
      show: dock.dataset.show,
      yield: dock.dataset.yield,
      pe: getComputedStyle(dock.querySelector('.whale-dock-panel')).pointerEvents,
    }
  })
  check('输入框弹层打开 → Dock 让位（yield=true，面板 pointer-events:none）且底部边缘不呼出', popupYieldEdge.show === 'false' && popupYieldEdge.yield === 'true' && popupYieldEdge.pe === 'none', JSON.stringify(popupYieldEdge))
  const opt1 = await page.locator('#mock-trigger-menu .mock-option[data-option="trigger-1"]').boundingBox()
  await page.mouse.click(opt1.x + opt1.width / 2, opt1.y + opt1.height / 2)
  await sleep(160)
  const afterTriggerPick = await whaleRoom(() => ({
    clicks: window.__MOCK_DSH__.optionClicks.slice(),
    yield: document.querySelector('#whale-dock').dataset.yield,
    show: document.querySelector('#whale-dock').dataset.show,
  }))
  check('输入框弹层选项可正常点击（未被 Dock 拦截），关闭后解除让位', afterTriggerPick.clicks.includes('trigger-1') && afterTriggerPick.yield === 'false', JSON.stringify(afterTriggerPick))

  // (2) Dock 已显示时弹层出现 → 自动收起让位，输入浮层选项可点击
  await page.mouse.move(720, 800)
  await page.waitForFunction(() => document.querySelector('#whale-dock').dataset.show === 'true', null, { timeout: 3000 })
  await sleep(300)
  await page.evaluate(() => window.__MOCK_DSH__.showOverlaySelect())
  await page.waitForFunction(() => document.querySelector('#whale-dock').dataset.show === 'false' && document.querySelector('#whale-dock').dataset.yield === 'true', null, { timeout: 2000 })
  const overlayPick = await whaleRoom(() => {
    const ov = document.getElementById('mock-overlay-option')
    const r = ov.getBoundingClientRect()
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
    return {
      covered: !(hit === ov || !!hit?.closest?.('#mock-overlay-option')),
      hit: hit?.id || hit?.tagName,
      rect: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)],
      yield: document.querySelector('#whale-dock').dataset.yield,
    }
  })
  check('Dock 显示中弹层出现 → 自动收起让位，选项卡不被遮挡', overlayPick.covered === false && overlayPick.yield === 'true', JSON.stringify(overlayPick))
  const ovBox = await page.locator('#mock-overlay-option').boundingBox()
  await page.mouse.click(ovBox.x + ovBox.width / 2, ovBox.y + ovBox.height / 2)
  await sleep(220)
  const afterOverlayPick = await whaleRoom(() => ({
    clicks: window.__MOCK_DSH__.optionClicks.slice(),
    overlayLen: document.querySelector('[data-composer-overlay]').innerHTML.length,
    yield: document.querySelector('#whale-dock').dataset.yield,
  }))
  check('点击输入浮层选项生效（overlay-1），关闭后解除让位', afterOverlayPick.clicks.includes('overlay-1') && afterOverlayPick.overlayLen === 0 && afterOverlayPick.yield === 'false', JSON.stringify(afterOverlayPick))

  // (3) 房间设置里把菜单弹出位置设为左侧 → 左边缘滑出，条目纵向排列
  await page.click('#whale-knob')
  await page.waitForFunction(() => !document.querySelector('#whale-panel').hidden, null, { timeout: 2000 })
  const dockPlacementOptions = await whaleRoom(() =>
    [...document.querySelectorAll('#whale-panel [data-dock-placement]')].map((b) => `${b.dataset.dockPlacement}:${b.textContent}:${b.getAttribute('aria-pressed')}`),
  )
  check('房间设置新增「菜单弹出位置：底部 / 左侧 / 右侧 / 顶部」四选一', dockPlacementOptions.join(',') === 'bottom:底部:true,left:左侧:false,right:右侧:false,top:顶部:false', JSON.stringify(dockPlacementOptions))
  await page.click('#whale-panel [data-dock-placement="left"]')
  await page.waitForFunction(() => document.querySelector('#whale-dock').dataset.placement === 'left' && window.__WHALE_ROOM__.store.get().dockPlacement === 'left', null, { timeout: 2000 })
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => document.querySelector('#whale-panel').hidden, null, { timeout: 2000 })
  await page.mouse.move(720, 360)
  await sleep(220)
  await page.mouse.move(4, 405)
  await page.waitForFunction(() => document.querySelector('#whale-dock').dataset.show === 'true', null, { timeout: 3000 })
  await sleep(320)
  const sideDock = await whaleRoom(() => {
    const dock = document.querySelector('#whale-dock')
    const panelBox = dock.querySelector('.whale-dock-panel').getBoundingClientRect()
    const all = dock.querySelectorAll('.whale-dock-items .whale-dock-item')
    const first = all[0].getBoundingClientRect()
    const second = all[1].getBoundingClientRect()
    return {
      placement: dock.dataset.placement,
      show: dock.dataset.show,
      rect: [Math.round(panelBox.left), Math.round(panelBox.top), Math.round(panelBox.right), Math.round(panelBox.bottom)],
      vertical: second.top > first.top + 10,
    }
  })
  check('菜单弹出位置设为左侧 → 指针到左边缘从侧面滑出，条目纵向排列', sideDock.placement === 'left' && sideDock.show === 'true' && sideDock.rect[0] <= 16 && sideDock.rect[3] > sideDock.rect[1] && sideDock.vertical, JSON.stringify(sideDock))

  // (4) 按住拖柄拖到下方松手 → 吸附底部并记住横向位置
  const gripBox = await page.locator('#whale-dock .whale-dock-grip').boundingBox()
  await page.mouse.move(gripBox.x + gripBox.width / 2, gripBox.y + gripBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(200, 400, { steps: 4 })
  await page.mouse.move(520, 760, { steps: 12 })
  const midDrag = await whaleRoom(() => ({ dragging: document.querySelector('#whale-dock').dataset.dragging, show: document.querySelector('#whale-dock').dataset.show }))
  await page.mouse.up()
  await page.waitForFunction(() => document.querySelector('#whale-dock').dataset.placement === 'bottom' && window.__WHALE_ROOM__.store.get().dockPlacement === 'bottom', null, { timeout: 3000 })
  await sleep(450)
  const draggedDock = await whaleRoom(() => {
    const dock = document.querySelector('#whale-dock')
    const p = window.__WHALE_ROOM__.store.get()
    return {
      placement: dock.dataset.placement,
      dragging: dock.dataset.dragging,
      offset: p.dockOffset,
      prefPlacement: p.dockPlacement,
    }
  })
  check('拖动 Dock 到下方松手 → 吸附到底部并记住沿边位置（dockOffset 更新）', midDrag.dragging === 'true' && midDrag.show === 'true' && draggedDock.placement === 'bottom' && draggedDock.dragging === 'false' && draggedDock.prefPlacement === 'bottom' && draggedDock.offset !== 0.5 && draggedDock.offset > 0 && draggedDock.offset < 1, JSON.stringify({ midDrag, draggedDock }))

  // (5) 拖到屏幕顶部松手 → 吸附顶部；鼠标再回到桌面底部边缘仍能呼出菜单（不会“失联”）
  await page.mouse.move(720, 400)
  await sleep(220)
  await page.mouse.move(720, 802)
  await page.waitForFunction(() => document.querySelector('#whale-dock').dataset.show === 'true', null, { timeout: 3000 })
  await sleep(320)
  const topGripBox = await page.locator('#whale-dock .whale-dock-grip').boundingBox()
  await page.mouse.move(topGripBox.x + topGripBox.width / 2, topGripBox.y + topGripBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(720, 40, { steps: 14 })
  await page.mouse.up()
  await page.waitForFunction(() => document.querySelector('#whale-dock').dataset.placement === 'top' && window.__WHALE_ROOM__.store.get().dockPlacement === 'top', null, { timeout: 3000 })
  await sleep(360)
  const topPlaced = await whaleRoom(() => {
    const dock = document.querySelector('#whale-dock')
    const r = dock.querySelector('.whale-dock-panel').getBoundingClientRect()
    return { placement: dock.dataset.placement, pref: window.__WHALE_ROOM__.store.get().dockPlacement, top: Math.round(r.top), show: dock.dataset.show }
  })
  check('拖动 Dock 到顶部松手 → 吸附到顶部（placement=top）', topPlaced.placement === 'top' && topPlaced.pref === 'top' && topPlaced.top <= 20, JSON.stringify(topPlaced))
  await page.mouse.move(720, 420)
  await sleep(320)
  await page.mouse.move(720, 804)
  await page.waitForFunction(() => document.querySelector('#whale-dock').dataset.show === 'true', null, { timeout: 3000 })
  await sleep(340)
  const topDockAfterBottomHover = await whaleRoom(() => {
    const dock = document.querySelector('#whale-dock')
    const r = dock.querySelector('.whale-dock-panel').getBoundingClientRect()
    return { placement: dock.dataset.placement, show: dock.dataset.show, top: Math.round(r.top), bottomEdge: document.documentElement.clientHeight - Math.round(r.bottom) }
  })
  check('Dock 停在顶部后，鼠标移到桌面底部边缘仍能再次呼出（底部边缘兜底热区）', topDockAfterBottomHover.placement === 'top' && topDockAfterBottomHover.show === 'true' && topDockAfterBottomHover.top <= 20 && topDockAfterBottomHover.bottomEdge > 100, JSON.stringify(topDockAfterBottomHover))
  await page.evaluate(() => window.__WHALE_ROOM__.setDockPlacement('bottom'))
  await page.waitForFunction(() => document.querySelector('#whale-dock').dataset.placement === 'bottom', null, { timeout: 2000 })
  await page.mouse.move(720, 420)
  await sleep(280)

  /* ---------- 4. 8 个原生菜单逐个调用真实功能 ---------- */
  await showDock()
  await page.click('#whale-dock .whale-dock-item[data-id="desk"]')
  await sleep(120)
  const afterChat = await whaleRoom(() => ({
    panel: window.__MOCK_DSH__.panel,
    panelOpen: document.querySelector('#mock-panel').dataset.open,
    focused: document.activeElement?.getAttribute('data-composer-input') !== null,
  }))
  check('Dock「对话」→ selectPanel(null) 并聚焦原生输入框', afterChat.panel === null && afterChat.panelOpen === 'false' && afterChat.focused, JSON.stringify(afterChat))

  await showDock()
  await page.click('#whale-dock .whale-dock-item[data-id="bottle"]')
  await page.waitForFunction(() => window.__MOCK_DSH__.sessions === 1, null, { timeout: 3000 })
  const afterNew = await whaleRoom(() => ({ sessions: window.__MOCK_DSH__.sessions, title: document.querySelector('#dsh-title').textContent }))
  check('Dock「新会话」→ uiWorkspace.startSession()', afterNew.sessions === 1 && afterNew.title.includes('#1'), JSON.stringify(afterNew))

  await showDock()
  await page.click('#whale-dock .whale-dock-item[data-id="bookshelf"]')
  await page.waitForFunction(() => !document.querySelector('.mP3x-q_frame').hasAttribute('data-sidebar-collapsed'), null, { timeout: 4000 })
  check('Dock「历史会话」→ 展开 DSH 原生侧栏', true)

  await showDock()
  await page.click('#whale-dock .whale-dock-item[data-id="memo"]')
  await sleep(150)
  const afterTasks = await whaleRoom(() => ({ panel: window.__MOCK_DSH__.panel, title: document.querySelector('#mock-panel-title').textContent, open: document.querySelector('#mock-panel').dataset.open }))
  check('Dock「任务便签」→ 打开自动化任务面板（schedules）', afterTasks.panel === 'schedules' && afterTasks.title === '自动化任务' && afterTasks.open === 'true', JSON.stringify(afterTasks))

  // 再次点击「任务便签」→ 关闭已打开的全局面板（回到对话主视图）
  await showDock()
  await page.click('#whale-dock .whale-dock-item[data-id="memo"]')
  await page.waitForFunction(() => window.__MOCK_DSH__.panel === null, null, { timeout: 3000 })
  const afterTasksClose = await whaleRoom(() => ({ panel: window.__MOCK_DSH__.panel, open: document.querySelector('#mock-panel').dataset.open, toast: document.querySelector('#whale-toast').textContent }))
  check('Dock 面板项再次点击 → 关闭原生全局面板', afterTasksClose.panel === null && afterTasksClose.open === 'false' && afterTasksClose.toast.includes('已关闭'), JSON.stringify(afterTasksClose))

  // 子 Agent：第一次打开右栏，再次点击关闭右栏
  await showDock()
  await page.click('#whale-dock .whale-dock-item[data-id="fishtank"]')
  await page.waitForFunction(() => window.__MOCK_DSH__.rightbarOpen === true && !document.querySelector('.mP3x-q_frame').hasAttribute('data-rightbar-collapsed'), null, { timeout: 3000 })
  check('Dock「子 Agent」→ 切回对话并打开右栏子智能体面板', true)
  await showDock()
  await page.click('#whale-dock .whale-dock-item[data-id="fishtank"]')
  await page.waitForFunction(() => window.__MOCK_DSH__.rightbarOpen === false && document.querySelector('.mP3x-q_frame').hasAttribute('data-rightbar-collapsed'), null, { timeout: 3000 })
  check('Dock「子 Agent」再次点击 → 关闭右栏（closeRightbar）', true)

  await showDock()
  await page.click('#whale-dock .whale-dock-item[data-id="pegboard"]')
  await sleep(150)
  const afterPlugins = await whaleRoom(() => ({ panel: window.__MOCK_DSH__.panel, title: document.querySelector('#mock-panel-title').textContent, tab: document.querySelector('#mock-panel-tab').textContent }))
  check('Dock「已装插件」→ pluginNavigation.openList()（已安装 tab）', afterPlugins.panel === 'plugins' && afterPlugins.title === '插件' && afterPlugins.tab === 'installed', JSON.stringify(afterPlugins))

  await showDock()
  await page.click('#whale-dock .whale-dock-item[data-id="cart"]')
  await page.waitForFunction(() => window.__MOCK_DSH__.pluginsTab === 'discover', null, { timeout: 3000 })
  const afterMarket = await whaleRoom(() => ({ tab: window.__MOCK_DSH__.pluginsTab, out: document.querySelector('#mock-panel-tab').textContent }))
  check('Dock「插件市场」→ 切到「发现」tab', afterMarket.tab === 'discover' && afterMarket.out === 'discover', JSON.stringify(afterMarket))
  await showDock()
  await page.click('#whale-dock .whale-dock-item[data-id="cart"]')
  await page.waitForFunction(() => window.__MOCK_DSH__.panel === null, null, { timeout: 3000 })
  check('Dock「插件市场」再次点击 → 关闭原生全局面板', true)

  await showDock()
  await page.click('#whale-dock .whale-dock-item[data-id="toolbox"]')
  await page.waitForFunction(() => !!document.querySelector('[data-mock-dialog="settings"]'), null, { timeout: 3000 })
  check('Dock「设置」→ shortcuts.registry.invoke("settings.open") 弹原生设置', true)
  // 原生模态打开时：宿主浮窗层级仍高于原生模态 1100，但 Dock 自动让位（不挡模态）
  const layered = await whaleRoom(() => ({
    uiZ: Number(getComputedStyle(document.querySelector('#whale-room-ui')).zIndex),
    dialogZ: Number(getComputedStyle(document.querySelector('[data-mock-dialog="settings"]')).zIndex),
    dockShow: document.querySelector('#whale-dock').dataset.show,
    dockYield: document.querySelector('#whale-dock').dataset.yield,
    dockPanelPE: getComputedStyle(document.querySelector('#whale-dock .whale-dock-panel')).pointerEvents,
  }))
  check('原生模态打开时宿主浮窗仍在最外层且 Dock 自动让位（不拦截模态点击）', layered.uiZ > layered.dialogZ && layered.dockShow === 'false' && layered.dockYield === 'true' && layered.dockPanelPE === 'none', JSON.stringify(layered))
  await page.click('#dsh-dialog-close')
  await sleep(180)

  /* ---------- 5. 「更多」里的鲸屋自有项：房间设置 + 休息角 + 玻璃海场景切换 ---------- */
  await openDockMore()
  await page.click('#whale-dock .whale-dock-extra .whale-dock-item[data-id="lamp"]')
  await page.waitForFunction(() => !document.querySelector('#whale-panel').hidden, null, { timeout: 3000 })
  check('「更多」→「房间设置」打开右下角设置面板', true)
  // Esc 关闭面板（interactions 不拦截 Esc；knob 自己监听的）
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => document.querySelector('#whale-panel').hidden, null, { timeout: 2000 })
  await sleep(200)

  await openDockMore()
  await page.click('#whale-dock .whale-dock-extra .whale-dock-item[data-id="hammock"]')
  await page.waitForFunction(() => window.__WHALE_ROOM__.store && document.querySelector('#whale-toast').textContent.includes('休息'), null, { timeout: 3000 })
  await sleep(500)
  const restState = await frameEval((w) => ({ mode: w.__whale.character.mode, restUntil: w.__whale.embedState().restUntil }))
  check('「更多」→「休息角」→ 角色去吊床休息（rest 生效）', restState.restUntil > 0, JSON.stringify(restState))

  await openDockMore()
  await page.click('#whale-dock .whale-dock-extra .whale-dock-item[data-id="portal-sea"]')
  await page.waitForFunction(() => window.__WHALE_ROOM__.store.get().scene === 'glass-water', null, { timeout: 4000 })
  await page.waitForFunction(() => {
    const w = document.querySelector('#whale-backdrop-frame').contentWindow
    return w.__whale.state.sceneId === 'glass-water' && !w.__whale.state.switching
  }, null, { timeout: 12000 })
  check('「更多」→「玻璃海」→ 背景切到 glass-water 场景', true)
  // 切回晴海小岛（旧天空之城入口已移除；小岛只剩玻璃海传送门）
  await page.evaluate(() => window.__WHALE_ROOM__.store.patch({ scene: 'island' }))
  await page.waitForFunction(() => {
    const w = document.querySelector('#whale-backdrop-frame').contentWindow
    return window.__WHALE_ROOM__.store.get().scene === 'island' && w.__whale.state.sceneId === 'island' && !w.__whale.state.switching
  }, null, { timeout: 12000 })

  /* ---------- 6. HUD：默认折叠胶囊 + 悬停/固定展开 + 待办联动 ---------- */
  await sleep(400)
  const hudCollapsed = await whaleRoom(() => {
    const root = document.querySelector('#whale-hud')
    const cap = root.querySelector('.whale-hud-capsule')
    const rect = cap.getBoundingClientRect()
    return {
      display: getComputedStyle(root).display,
      expanded: root.dataset.expanded,
      panelHidden: root.querySelector('#whale-hud-panel').hidden,
      capDisplay: getComputedStyle(cap).display,
      capW: rect.width,
      capH: rect.height,
      time: cap.querySelector('.whale-hud-time').textContent,
      badge: root.querySelector('.whale-hud-badge').textContent,
    }
  })
  check('HUD 默认折叠为小胶囊（时间 + 未完成待办数，不挡原生按钮）', hudCollapsed.display !== 'none' && hudCollapsed.expanded === 'false' && hudCollapsed.panelHidden === true && hudCollapsed.capDisplay !== 'none' && hudCollapsed.capW < 140 && hudCollapsed.capH <= 34 && /^\d{2}:\d{2}$/.test(hudCollapsed.time) && hudCollapsed.badge === '3', JSON.stringify(hudCollapsed))

  // 鼠标移入胶囊 → 自动展开
  await page.hover('#whale-hud .whale-hud-capsule')
  await page.waitForFunction(() => document.querySelector('#whale-hud').dataset.expanded === 'true' && !document.querySelector('#whale-hud-panel').hidden, null, { timeout: 2000 })
  await sleep(150)
  const hud = await whaleRoom(() => {
    const root = document.querySelector('#whale-hud')
    const time = root.querySelector('.whale-hud-time-lg').textContent
    const sec = root.querySelector('.whale-hud-sec').textContent
    const date = root.querySelector('.whale-hud-date').textContent
    const todos = [...root.querySelectorAll('.whale-hud-todo')].map((b) => ({ text: b.querySelector('.whale-hud-todo-text').textContent, state: b.dataset.state }))
    return { time, sec, date, todos, counts: root.querySelector('.whale-hud-counts').textContent }
  })
  check('HUD 悬停展开：显示时钟（HH:MM + 秒 + 日期）', /^\d{2}:\d{2}$/.test(hud.time) && /^\d{2}$/.test(hud.sec) && /月/.test(hud.date), JSON.stringify({ time: hud.time, sec: hud.sec, date: hud.date }))
  check('HUD 展开后展示今日待办（4 项）', hud.todos.length === 4 && hud.todos[0].state === 'doing' && hud.counts.includes('1 进行中'), JSON.stringify(hud.todos))

  const deadline = Date.now() + 2000
  let secChanged = false
  while (Date.now() < deadline) {
    const nowSec = await whaleRoom(() => document.querySelector('.whale-hud-sec').textContent)
    if (nowSec !== hud.sec) { secChanged = true; break }
    await sleep(200)
  }
  check('HUD 时钟随时间走动', secChanged)

  // 鼠标移开且未固定 → 自动收起
  await page.mouse.move(620, 360)
  await page.waitForFunction(() => document.querySelector('#whale-hud').dataset.expanded === 'false', null, { timeout: 2000 })
  check('鼠标移开 → HUD 自动收起回胶囊', true)

  // 移入展开后点一下胶囊 → 固定展开；再移开也不收起
  await page.hover('#whale-hud .whale-hud-capsule')
  await page.waitForFunction(() => document.querySelector('#whale-hud').dataset.expanded === 'true', null, { timeout: 2000 })
  await page.click('#whale-hud .whale-hud-capsule')
  await page.mouse.move(620, 360)
  await sleep(380)
  const hudPinned = await whaleRoom(() => ({ expanded: document.querySelector('#whale-hud').dataset.expanded, hidden: document.querySelector('#whale-hud-panel').hidden }))
  check('点胶囊固定展开后，鼠标移开仍保持展开', hudPinned.expanded === 'true' && hudPinned.hidden === false, JSON.stringify(hudPinned))

  // 点第一条待办（doing → done）
  await page.click('#whale-hud .whale-hud-todo[data-index="0"]')
  await page.waitForFunction(() => document.querySelector('#whale-hud .whale-hud-todo[data-index="0"]').dataset.state === 'done', null, { timeout: 3000 })
  await page.waitForFunction(() => document.querySelector('#whale-backdrop-frame').contentWindow.__whale.state.status.todos[0].state === 'done', null, { timeout: 4000 })
  const afterTodo = await whaleRoom(() => ({
    counts: document.querySelector('.whale-hud-counts').textContent,
    badge: document.querySelector('.whale-hud-badge').textContent,
    badgeHidden: document.querySelector('#whale-dock .whale-dock-item[data-id="memo"] .whale-dock-badge').hidden,
    stored: window.__WHALE_ROOM__.store.get().todos[0],
  }))
  check('勾选待办 → HUD 计数 / 胶囊徽标 / Dock 徽标 / 背景道具状态同步', afterTodo.counts.includes('0 进行中') && afterTodo.counts.includes('2 完成') && afterTodo.badge === '2' && afterTodo.badgeHidden === true && afterTodo.stored.state === 'done', JSON.stringify(afterTodo))

  // 再点胶囊 → 收起
  await page.click('#whale-hud .whale-hud-capsule')
  await page.waitForFunction(() => document.querySelector('#whale-hud').dataset.expanded === 'false', null, { timeout: 2000 })
  check('固定展开后再次点击胶囊 → 收起为胶囊', true)

  /* ---------- 6.5 HUD 可拖动：位置持久化 / 面板自动翻转 / 双击复位 ---------- */
  const capBox = await page.locator('#whale-hud .whale-hud-capsule').boundingBox()
  await page.mouse.move(capBox.x + capBox.width / 2, capBox.y + capBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(140, 170, { steps: 12 })
  await page.mouse.up()
  await sleep(250)
  const hudDragged = await whaleRoom(() => {
    const root = document.querySelector('#whale-hud')
    const rect = root.querySelector('.whale-hud-capsule').getBoundingClientRect()
    const store = window.__WHALE_ROOM__.store.get()
    return { positioned: root.dataset.positioned, rect: { left: rect.left, top: rect.top }, pos: store.hudPosition }
  })
  check('HUD 胶囊可拖动：位置限制在视口内并写入偏好', hudDragged.positioned === 'custom' && !!hudDragged.pos && Math.abs(hudDragged.rect.left - hudDragged.pos.x) < 2 && Math.abs(hudDragged.rect.top - hudDragged.pos.y) < 2 && hudDragged.rect.left < 400 && hudDragged.rect.top > 100, JSON.stringify(hudDragged))

  await page.hover('#whale-hud .whale-hud-capsule')
  await page.waitForFunction(() => document.querySelector('#whale-hud').dataset.expanded === 'true', null, { timeout: 2000 })
  await sleep(120)
  const hudPanelPlace = await whaleRoom(() => {
    const root = document.querySelector('#whale-hud')
    const pr = root.querySelector('#whale-hud-panel').getBoundingClientRect()
    return { px: root.dataset.placementX, py: root.dataset.placementY, left: pr.left, right: pr.right, top: pr.top, bottom: pr.bottom, vw: innerWidth, vh: innerHeight }
  })
  check('拖动到屏幕左侧后展开面板自动翻转，不出视口', hudPanelPlace.px === 'start' && hudPanelPlace.py === 'below' && hudPanelPlace.left >= 8 && hudPanelPlace.right <= hudPanelPlace.vw && hudPanelPlace.top >= 0 && hudPanelPlace.bottom <= hudPanelPlace.vh, JSON.stringify(hudPanelPlace))
  await page.mouse.move(720, 360)
  await page.waitForFunction(() => document.querySelector('#whale-hud').dataset.expanded === 'false', null, { timeout: 2000 })

  await page.dblclick('#whale-hud .whale-hud-capsule')
  await page.waitForFunction(() => window.__WHALE_ROOM__.store.get().hudPosition === null && document.querySelector('#whale-hud').dataset.positioned === 'default', null, { timeout: 2000 })
  await page.mouse.move(720, 360)
  await sleep(120)
  const hudReset = await whaleRoom(() => {
    const root = document.querySelector('#whale-hud')
    return { pos: window.__WHALE_ROOM__.store.get().hudPosition, positioned: root.dataset.positioned, expanded: root.dataset.expanded, toast: document.querySelector('#whale-toast').textContent }
  })
  check('双击 HUD 胶囊 → 复位右上角默认位置、清空偏好并收起', hudReset.pos === null && hudReset.positioned === 'default' && hudReset.expanded === 'false' && /复位/.test(hudReset.toast), JSON.stringify(hudReset))

  /* ---------- 7. 右下角浮钮：不透明度 / 蒙版 / 暂停 / 工位 / 场景 ---------- */
  await page.click('#whale-knob')
  await page.waitForFunction(() => !document.querySelector('#whale-panel').hidden, null, { timeout: 2000 })
  await page.screenshot({ path: path.join(SHOTS, 'mock-dsh-knob-panel.png') })

  const setRange = (label, value) =>
    page.evaluate(([l, v]) => {
      const input = document.querySelector(`#whale-panel input[aria-label="${l}"]`)
      input.value = String(v)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    }, [label, value])

  await setRange('界面不透明度', 60)
  await setRange('背景蒙版', 20)
  await sleep(450)
  const afterRanges = await whaleRoom(() => ({
    alpha: window.__WHALE_ROOM__.store.get().surfaceAlpha,
    veil: window.__WHALE_ROOM__.store.get().veil,
    frameBg: getComputedStyle(document.querySelector('.mP3x-q_frame')).backgroundColor,
    sidebarBg: getComputedStyle(document.querySelector('.mP3x-q_sidebarCol')).backgroundColor,
    glassBg: getComputedStyle(document.querySelector('#whale-panel')).backgroundColor,
    veilOpacity: getComputedStyle(document.querySelector('#whale-veil')).opacity,
    alphaOut: document.querySelector('#whale-panel output').textContent,
  }))
  check('滑块调不透明度 60% → token 实时生效（画布 0.6 / 侧栏 0.7 / 宿主玻璃 0.8）', afterRanges.alpha === 0.6 && afterRanges.frameBg === 'rgba(255, 255, 255, 0.6)' && afterRanges.sidebarBg === 'rgba(249, 250, 251, 0.7)' && afterRanges.glassBg === 'rgba(255, 255, 255, 0.8)' && afterRanges.alphaOut === '60%', JSON.stringify(afterRanges))
  check('滑块调背景蒙版 20% → #whale-veil 透明度 0.2', afterRanges.veil === 0.2 && afterRanges.veilOpacity === '0.2', JSON.stringify({ veil: afterRanges.veil, opacity: afterRanges.veilOpacity }))

  // HUD 显示 / 隐藏开关
  await page.click('#whale-panel .whale-switch[aria-label="显示右上角 HUD"]')
  await page.waitForFunction(() => document.documentElement.dataset.whaleHud === 'off' && getComputedStyle(document.querySelector('#whale-hud')).display === 'none', null, { timeout: 2000 })
  check('房间设置「显示右上角 HUD」关闭 → HUD 隐藏', true)
  await page.click('#whale-panel .whale-switch[aria-label="显示右上角 HUD"]')
  await page.waitForFunction(() => document.documentElement.dataset.whaleHud === 'on' && getComputedStyle(document.querySelector('#whale-hud')).display !== 'none', null, { timeout: 2000 })
  check('再次开启 → HUD 恢复显示', true)

  // 暂停动画
  await page.click('#whale-panel .whale-switch[aria-label="暂停动画"]')
  await page.waitForFunction(() => document.querySelector('#whale-backdrop-frame').contentWindow.__whale.embedState().paused === true, null, { timeout: 3000 })
  check('「暂停动画」→ 背景 iframe 停帧', true)
  await page.click('#whale-panel .whale-switch[aria-label="暂停动画"]')
  await page.waitForFunction(() => document.querySelector('#whale-backdrop-frame').contentWindow.__whale.embedState().paused === false, null, { timeout: 3000 })
  check('再次点击「暂停动画」→ 恢复渲染', true)

  // 收起沙滩工位（当前场景是 sky，没有 office？先切回 island 再测工位）
  await page.click('#whale-panel [data-scene="island"]')
  await page.waitForFunction(() => {
    const w = document.querySelector('#whale-backdrop-frame').contentWindow
    return window.__WHALE_ROOM__.store.get().scene === 'island' && w.__whale.state.sceneId === 'island' && !w.__whale.state.switching
  }, null, { timeout: 10000 })
  check('设置面板「晴海小岛」→ 背景切回 island', true)

  await page.click('#whale-panel .whale-switch[aria-label="收起沙滩工位"]')
  await page.waitForFunction(() => document.querySelector('#whale-backdrop-frame').contentWindow.__whale.world?.byId.get('desk')?.group.visible === false, null, { timeout: 8000 })
  check('「收起沙滩工位」→ 工位道具折叠隐藏', true)
  await page.click('#whale-panel .whale-switch[aria-label="收起沙滩工位"]')
  await page.waitForFunction(() => document.querySelector('#whale-backdrop-frame').contentWindow.__whale.world?.byId.get('desk')?.group.visible === true, null, { timeout: 8000 })
  check('再次点击 → 工位恢复展开', true)

  /* ---------- 7.5 模型动作 / 时段光景接入宿主界面（房间设置面板） ---------- */
  const actionButtons = await page.$$eval('#whale-panel [data-action]', (els) => els.map((b) => `${b.dataset.action}:${b.textContent}`))
  check('房间设置新增「伙伴动作」7 个按钮（挥手/跳跃/说话/思考/打字/吃饭/睡觉）', actionButtons.join(',') === 'wave:挥手,jump:跳跃,talk:说话,think:思考,type:打字,eat:吃饭,sleep:睡觉', JSON.stringify(actionButtons))
  await frameEval((w) => { w.__whale.character.stop(); w.__whale.hideBubble?.() })
  await page.click('#whale-panel [data-action="wave"]')
  await page.waitForFunction(() => {
    const w = document.querySelector('#whale-backdrop-frame').contentWindow
    return w.__whale?.character?.state?.action?.kind === 'wave'
  }, null, { timeout: 4000 }).catch(() => {})
  const waveState = await frameEval((w) => ({
    kind: w.__whale.character.state.action?.kind ?? null,
    clip: w.__whale.character.state.clip ?? null,
    mode: w.__whale.character.state.mode ?? null,
    hostToast: document.querySelector('#whale-toast')?.textContent ?? '',
  }))
  check('点「挥手」→ 背景里的大肥鱼触发 wave 动作（V2_Greet）并提示', waveState.kind === 'wave' && waveState.clip === 'V2_Greet' && waveState.mode === 'action', JSON.stringify(waveState))

  const timeButtons = await page.$$eval('#whale-panel [data-time]', (els) => els.map((b) => `${b.dataset.time}:${b.textContent}`))
  check('房间设置新增「时段光景」5 项（自动/清晨/白天/黄昏/夜晚）', timeButtons.join(',') === 'auto:自动,dawn:清晨,day:白天,golden:黄昏,night:夜晚', JSON.stringify(timeButtons))
  await page.click('#whale-panel [data-time="golden"]')
  await page.waitForFunction(() => {
    const w = document.querySelector('#whale-backdrop-frame').contentWindow
    return window.__WHALE_ROOM__.store.get().timePhase === 'golden' && w.__whale?.getTimeState?.().override === 'golden'
  }, null, { timeout: 4000 })
  const goldenState = await frameEval((w) => w.__whale.getTimeState())
  check('点「黄昏」→ 背景切到 golden 时段光景并记住偏好', goldenState.phase === 'golden' && goldenState.override === 'golden' && goldenState.night === 0, JSON.stringify(goldenState))
  await page.click('#whale-panel [data-time="night"]')
  await page.waitForFunction(() => {
    const w = document.querySelector('#whale-backdrop-frame').contentWindow
    return w.__whale?.getTimeState?.().phase === 'night'
  }, null, { timeout: 4000 })
  const nightState = await frameEval((w) => w.__whale.getTimeState())
  check('点「夜晚」→ 背景进入夜晚（night=1，星空与暖灯生效）', nightState.phase === 'night' && nightState.override === 'night' && nightState.night >= 0.99, JSON.stringify(nightState))
  await page.click('#whale-panel [data-time="auto"]')
  await page.waitForFunction(() => {
    const w = document.querySelector('#whale-backdrop-frame').contentWindow
    return window.__WHALE_ROOM__.store.get().timePhase === 'auto' && w.__whale?.getTimeState?.().override === null
  }, null, { timeout: 4000 })
  check('点「自动」→ 取消手动时段覆盖，回到跟随本地时间', true)

  /* ---------- 8. 玻璃海场景作为背景自动启航 ---------- */
  await page.click('#whale-panel [data-scene="glass-water"]')
  await page.waitForFunction(() => {
    const w = document.querySelector('#whale-backdrop-frame').contentWindow
    return window.__WHALE_ROOM__.store.get().scene === 'glass-water' && w.__whale.state.sceneId === 'glass-water' && !w.__whale.state.switching
  }, null, { timeout: 15000 })
  await sleep(1500)
  const glass = await frameEval((w) => {
    const adapter = w.__whale.adapters['glass-water']
    const frame = w.document.querySelector('iframe.adapter-frame')
    const gw = frame && frame.contentWindow
    const doc = frame && frame.contentDocument
    const title = doc && doc.querySelector('#title')
    return {
      adapter: adapter.state,
      hasGw: !!gw?.__gw,
      phase: gw?.__gw?.S?.phase ?? null,
      titleDisplay: title ? doc.defaultView.getComputedStyle(title).display : null,
      hudDisplay: doc?.querySelector('#hud') ? doc.defaultView.getComputedStyle(doc.querySelector('#hud')).display : null,
      exitDisplay: (() => { const b = w.document.querySelector('.adapter-exit'); return b ? w.getComputedStyle(b).display : null })(),
      ship: gw?.__gw ? { x: gw.__gw.ship.x, z: gw.__gw.ship.z } : null,
    }
  })
  await sleep(1800)
  const glass2 = await frameEval((w) => {
    const frame = w.document.querySelector('iframe.adapter-frame')
    const gw = frame && frame.contentWindow?.__gw
    return gw ? { x: gw.ship.x, z: gw.ship.z } : null
  })
  const moved = glass.ship && glass2 && Math.hypot(glass2.x - glass.ship.x, glass2.z - glass.ship.z) > 0.1
  check('玻璃海嵌入背景：自动启航（phase=play）且隐藏标题/HUD/返回按钮', glass.phase === 'play' && glass.titleDisplay === 'none' && glass.hudDisplay === 'none' && glass.exitDisplay === 'none', JSON.stringify({ phase: glass.phase, title: glass.titleDisplay, hud: glass.hudDisplay, exit: glass.exitDisplay }))
  check('玻璃海背景船在动（时间推进）', moved, JSON.stringify({ a: glass.ship, b: glass2 }))
  await page.click('#whale-panel [data-scene="island"]')
  await page.waitForFunction(() => {
    const w = document.querySelector('#whale-backdrop-frame').contentWindow
    return window.__WHALE_ROOM__.store.get().scene === 'island' && w.__whale.state.sceneId === 'island' && !w.__whale.state.switching
  }, null, { timeout: 10000 })
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => document.querySelector('#whale-panel').hidden, null, { timeout: 2000 })

  /* ---------- 8.5 隐去工作界面（纯净观景）：顶部快捷隐藏胶囊 + Dock 第 13 项 + 返回胶囊 ---------- */
  const hidePill = await whaleRoom(() => {
    const hide = document.querySelector('#whale-scene-hide')
    const rect = hide.getBoundingClientRect()
    const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
    return { display: getComputedStyle(hide).display, label: hide.textContent.trim(), centered: Math.abs((rect.left + rect.right) / 2 - innerWidth / 2) < 2, top: rect.top, onTop: hit ? hit.closest('#whale-scene-hide') !== null : false }
  })
  check('沉浸模式顶部居中显示「隐去窗口」快捷胶囊，位于最外层可点击', hidePill.display === 'flex' && hidePill.label.includes('隐去窗口') && hidePill.centered && hidePill.top < 40 && hidePill.onTop, JSON.stringify(hidePill))
  await page.click('#whale-scene-hide')
  await page.waitForFunction(() => document.documentElement.dataset.whaleSceneOnly === 'on', null, { timeout: 3000 })
  await sleep(220)
  const hiddenViaPill = await whaleRoom(() => ({
    hideDisplay: getComputedStyle(document.querySelector('#whale-scene-hide')).display,
    exitDisplay: getComputedStyle(document.querySelector('#whale-scene-exit')).display,
    framePE: getComputedStyle(document.querySelector('.mP3x-q_frame')).pointerEvents,
    frameOpacity: getComputedStyle(document.querySelector('.mP3x-q_frame')).opacity,
  }))
  check('点击「隐去窗口」→ 原生界面隐藏，按钮切换为「返回工作界面」', hiddenViaPill.hideDisplay === 'none' && hiddenViaPill.exitDisplay === 'flex' && hiddenViaPill.framePE === 'none' && hiddenViaPill.frameOpacity === '0', JSON.stringify(hiddenViaPill))
  await page.click('#whale-scene-exit')
  await page.waitForFunction(() => document.documentElement.dataset.whaleSceneOnly === 'off', null, { timeout: 3000 })
  await sleep(150)

  await openDockMore()
  const focusIdle = await whaleRoom(() => document.querySelector('#whale-dock .whale-dock-item[data-id="focus"]').getAttribute('aria-label'))
  check('Dock 自有项「隐去界面」默认文案正确', focusIdle === '隐去界面', focusIdle)
  await page.click('#whale-dock .whale-dock-extra .whale-dock-item[data-id="focus"]')
  await page.waitForFunction(() => document.documentElement.dataset.whaleSceneOnly === 'on', null, { timeout: 3000 })
  await sleep(250)
  const sceneOnlyState = await whaleRoom(() => {
    const exit = document.querySelector('#whale-scene-exit')
    const rect = exit.getBoundingClientRect()
    const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
    return {
      store: window.__WHALE_ROOM__.store.get().sceneOnly,
      attr: document.documentElement.dataset.whaleSceneOnly,
      frameOpacity: getComputedStyle(document.querySelector('.mP3x-q_frame')).opacity,
      framePE: getComputedStyle(document.querySelector('.mP3x-q_frame')).pointerEvents,
      exitDisplay: getComputedStyle(exit).display,
      exitOnTop: hit ? hit.closest('#whale-scene-exit') !== null : false,
      focusLabel: document.querySelector('#whale-dock .whale-dock-item[data-id="focus"]').getAttribute('aria-label'),
      isLastChild: document.body.lastElementChild === document.querySelector('#whale-room-ui'),
    }
  })
  check('「隐去界面」→ 原生界面透明隐藏、顶部出现返回胶囊、Dock 项变为「返回界面」', sceneOnlyState.store === true && sceneOnlyState.attr === 'on' && sceneOnlyState.frameOpacity === '0' && sceneOnlyState.framePE === 'none' && sceneOnlyState.exitDisplay === 'flex' && sceneOnlyState.exitOnTop && sceneOnlyState.focusLabel === '返回界面' && sceneOnlyState.isLastChild, JSON.stringify(sceneOnlyState))

  // 点顶部胶囊 → 返回工作界面
  await page.click('#whale-scene-exit')
  await page.waitForFunction(() => document.documentElement.dataset.whaleSceneOnly === 'off', null, { timeout: 3000 })
  await sleep(150)
  const backFromSceneOnly = await whaleRoom(() => ({
    store: window.__WHALE_ROOM__.store.get().sceneOnly,
    frameOpacity: getComputedStyle(document.querySelector('.mP3x-q_frame')).opacity,
    exitDisplay: getComputedStyle(document.querySelector('#whale-scene-exit')).display,
    focusLabel: document.querySelector('#whale-dock .whale-dock-item[data-id="focus"]').getAttribute('aria-label'),
  }))
  check('点「返回工作界面」胶囊 → 原生界面恢复、胶囊隐藏', backFromSceneOnly.store === false && backFromSceneOnly.frameOpacity === '1' && backFromSceneOnly.exitDisplay === 'none' && backFromSceneOnly.focusLabel === '隐去界面', JSON.stringify(backFromSceneOnly))

  // 再次隐去界面后，点 Dock 原生菜单「对话」→ 自动恢复界面并执行原生功能
  await openDockMore()
  await page.click('#whale-dock .whale-dock-extra .whale-dock-item[data-id="focus"]')
  await page.waitForFunction(() => document.documentElement.dataset.whaleSceneOnly === 'on', null, { timeout: 3000 })
  await showDock()
  await page.click('#whale-dock .whale-dock-item[data-id="desk"]')
  await page.waitForFunction(() => document.documentElement.dataset.whaleSceneOnly === 'off' && window.__MOCK_DSH__.panel === null, null, { timeout: 4000 })
  check('隐去界面时点 Dock 原生菜单 → 自动恢复工作界面并执行原生动作', true)

  /* ---------- 9. 交互隔离 + 隐去界面后的 WASD / 点击场景 / 固定机位鼠标调视角 ---------- */
  // 上一步点「对话」聚焦了原生输入框；先失焦并把鼠标移离 Dock，避免把 W 打进输入框 / Dock 停在底部
  await page.evaluate(() => document.activeElement?.blur())
  await page.mouse.move(720, 360)
  await page.waitForFunction(() => document.querySelector('#whale-dock').dataset.show === 'false', null, { timeout: 3000 })

  // 9.1 原生工作界面可见时：WASD / 点击（包括空白区域）都不穿透到游戏
  // 先把镜头手动切回固定机位（此前 Dock 休息角等操作可能已触发自动跟随），保证隔离测试从确定状态开始
  await whaleRoom(() => window.__WHALE_ROOM__.setCameraMode('fixed'))
  await sleep(1000)
  await frameEval((w) => { w.__whale.character.stop(); w.__whale.character.root.position.set(0, 0, 4); })
  await sleep(250)
  const guardStart = await frameEval((w) => ({ camera: w.__whale.embedState().camera, auto: window.__WHALE_ROOM__.store.get().cameraAutoFollow }))
  const guardBefore = await frameEval((w) => ({ x: w.__whale.character.root.position.x, z: w.__whale.character.root.position.z }))
  await page.keyboard.down('w')
  await sleep(600)
  await page.keyboard.up('w')
  const guardWasd = await frameEval((w) => ({ keys: w.__whale.embedState().keys, camera: w.__whale.embedState().camera, x: w.__whale.character.root.position.x, z: w.__whale.character.root.position.z }))
  const guardWasdMoved = Math.hypot(guardWasd.x - guardBefore.x, guardWasd.z - guardBefore.z)
  check('原生工作界面可见时按 W → 不转发给场景，角色不动、镜头不变', guardStart.camera === 'fixed' && guardStart.auto === false && guardWasd.keys.length === 0 && guardWasdMoved < 0.02 && guardWasd.camera === 'fixed', JSON.stringify({ guardStart, ...guardWasd, dist: +guardWasdMoved.toFixed(2) }))

  const visibleBlank = await page.evaluate(() => {
    const r = document.querySelector('#dsh-body').getBoundingClientRect()
    return { x: r.left + r.width / 2, y: r.top + 120 }
  })
  await page.mouse.click(visibleBlank.x, visibleBlank.y)
  await sleep(450)
  const guardClick = await frameEval((w) => ({ mode: w.__whale.character.mode, camera: w.__whale.embedState().camera, auto: window.__WHALE_ROOM__.store.get().cameraAutoFollow, x: w.__whale.character.root.position.x, z: w.__whale.character.root.position.z }))
  const guardClickMoved = Math.hypot(guardClick.x - guardBefore.x, guardClick.z - guardBefore.z)
  check('原生界面可见时点击空白处 → 不转发给游戏，不走路、不触发自动跟随', guardClick.mode !== 'walk' && guardClickMoved < 0.02 && guardClick.camera === 'fixed' && guardClick.auto === false, JSON.stringify({ ...guardClick, dist: +guardClickMoved.toFixed(2) }))

  // 原生模态打开时同样不转发
  await page.evaluate(() => window.__MOCK_DSH__.openDialog('guard'))
  await sleep(100)
  const modalState = await whaleRoom(() => !!document.querySelector('[data-mock-dialog="guard"]'))
  await page.mouse.click(60, 60)
  await sleep(300)
  const modalAfter = await frameEval((w) => ({ mode: w.__whale.character.mode, x: w.__whale.character.root.position.x, z: w.__whale.character.root.position.z }))
  const modalMoved = Math.hypot(modalAfter.x - guardBefore.x, modalAfter.z - guardBefore.z)
  check('原生模态（dialog）打开时拦截交互转发', modalState && modalAfter.mode !== 'walk' && modalMoved < 0.05, JSON.stringify({ modalState, modalAfter, modalMoved: +modalMoved.toFixed(2) }))
  await page.click('#dsh-dialog-close')
  await sleep(120)

  // 9.2 点顶部「隐去窗口」进入隐去界面 → 才允许操作游戏
  await page.click('#whale-scene-hide')
  await page.waitForFunction(() => document.documentElement.dataset.whaleSceneOnly === 'on', null, { timeout: 3000 })
  await page.mouse.move(720, 360)
  await sleep(200)
  await page.evaluate(() => document.activeElement?.blur())
  await frameEval((w) => { w.__whale.character.stop(); w.__whale.character.root.position.set(0, 0, 4); })
  await sleep(300)
  const posBefore = await frameEval((w) => ({ x: w.__whale.character.root.position.x, z: w.__whale.character.root.position.z }))
  const camBefore = await frameEval((w) => w.__whale.camera.position.toArray())
  await page.keyboard.down('w')
  await sleep(800)
  const duringW = await frameEval((w) => ({
    keys: w.__whale.embedState().keys,
    x: w.__whale.character.root.position.x,
    z: w.__whale.character.root.position.z,
    camera: w.__whale.embedState().camera,
    dataset: w.document.body.dataset.camera,
    cam: w.__whale.camera.position.toArray(),
  }))
  await page.keyboard.up('w')
  await sleep(150)
  const afterW = await frameEval((w) => w.__whale.embedState().keys)
  const walkDist = Math.hypot(duringW.x - posBefore.x, duringW.z - posBefore.z)
  const camMoved = Math.hypot(...duringW.cam.map((v, i) => v - camBefore[i]))
  check('隐去界面后 WASD → 父页面转发按键，角色移动', duringW.keys.includes('KeyW') && walkDist > 0.15, JSON.stringify({ keys: duringW.keys, dist: +walkDist.toFixed(2) }))
  check('WASD 松开 → 转发 keys-clear 清理按键', afterW.length === 0, JSON.stringify(afterW))
  check('固定机位下操作人物 → 自动切换跟随镜头，相机跟着人物移动', duringW.camera === 'follow' && duringW.dataset === 'follow' && camMoved > 0.08, JSON.stringify({ camera: duringW.camera, camMoved: +camMoved.toFixed(2) }))
  const autoState1 = await whaleRoom(() => ({ auto: window.__WHALE_ROOM__.store.get().cameraAutoFollow, mode: window.__WHALE_ROOM__.store.get().cameraMode }))
  await sleep(1000)
  const autoState2 = await frameEval((w) => ({ camera: w.__whale.embedState().camera, auto: window.__WHALE_ROOM__.store.get().cameraAutoFollow }))
  check('操作后持续跟随（不会自动回固定），直到手动切回', autoState1.auto === true && autoState1.mode === 'fixed' && autoState2.camera === 'follow' && autoState2.auto === true, JSON.stringify({ autoState1, autoState2 }))

  // 输入框守卫：即使隐去界面，事件目标在 contenteditable 里时不触发 WASD
  const typingKeys = await page.evaluate(() => {
    const input = document.querySelector('[data-composer-input]')
    input.focus()
    input.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW', key: 'w', bubbles: true }))
    const keys = document.querySelector('#whale-backdrop-frame').contentWindow.__whale.embedState().keys
    input.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyW', key: 'w', bubbles: true }))
    input.blur()
    return keys
  })
  check('输入框（contenteditable）内按 W 不触发角色移动', typingKeys.length === 0, JSON.stringify(typingKeys))

  // 9.3 切回固定机位，验证鼠标拖动旋转 / 滚轮缩放 / 双击重置 + 按场景持久化
  const readFrameCam = () => frameEval((w) => {
    const cam = w.__whale.camera
    const target = w.__whale.controls.target
    const ch = w.__whale.character.root.position
    return {
      camera: w.__whale.embedState().camera,
      dataset: w.document.body.dataset.camera,
      pos: cam.position.toArray(),
      dist: cam.position.distanceTo(target),
      view: w.__whale.embedState().view,
      mode: w.__whale.character.mode,
      char: [ch.x, ch.z],
    }
  })
  await page.click('#whale-knob')
  await page.waitForFunction(() => !document.querySelector('#whale-panel').hidden, null, { timeout: 2000 })
  await page.click('#whale-panel [data-camera="fixed"]')
  await page.waitForFunction(() => {
    const p = window.__WHALE_ROOM__.store.get()
    return p.cameraAutoFollow === false && p.cameraMode === 'fixed' && !p.fixedCameraViews?.island
  }, null, { timeout: 2000 })
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => document.querySelector('#whale-panel').hidden, null, { timeout: 2000 })
  await page.mouse.move(720, 360)
  await sleep(1100)
  await frameEval((w) => { w.__whale.character.stop(); w.__whale.character.root.position.set(0, 0, 4); })
  await sleep(150)

  const cam0 = await readFrameCam()
  check('隐去界面 + 固定机位：初始为默认构图', cam0.camera === 'fixed' && cam0.mode !== 'walk' && Math.abs(cam0.view.yaw) < 0.001 && Math.abs(cam0.view.zoom - 1) < 0.001, JSON.stringify(cam0))

  await page.mouse.move(720, 360)
  await page.mouse.down()
  await page.mouse.move(800, 390, { steps: 8 })
  await page.mouse.up()
  await page.waitForFunction(() => {
    const v = window.__WHALE_ROOM__.store.get().fixedCameraViews?.island
    return !!v && Math.abs(v.yaw) > 0.05
  }, null, { timeout: 3000 })
  await sleep(350)
  const camDrag = await readFrameCam()
  const hostDrag = await whaleRoom(() => window.__WHALE_ROOM__.store.get().fixedCameraViews.island)
  const dragCharMoved = Math.hypot(camDrag.char[0] - cam0.char[0], camDrag.char[1] - cam0.char[1])
  check(
    '固定机位左键拖动 → 旋转视角（yaw/pitch 变化）并写入当前场景视角偏好，不触发走路 / 跟随',
    camDrag.camera === 'fixed' && camDrag.mode !== 'walk' && Math.abs(camDrag.view.yaw) > 0.05 && Math.abs(camDrag.view.pitch) > 0.005 && Math.abs(hostDrag.yaw - camDrag.view.yaw) < 0.003 && dragCharMoved < 0.05,
    JSON.stringify({ view: camDrag.view, hostDrag, dragCharMoved: +dragCharMoved.toFixed(2) }),
  )

  const camBeforeWheel = await readFrameCam()
  await page.mouse.move(720, 360)
  await page.mouse.wheel(0, 320)
  await page.waitForFunction(() => (window.__WHALE_ROOM__.store.get().fixedCameraViews?.island?.zoom ?? 1) > 1.03, null, { timeout: 3000 })
  await sleep(400)
  const camWheel = await readFrameCam()
  check(
    '固定机位滚轮 → 拉远视角（zoom / 到目标距离增大），仍保持固定机位',
    camWheel.camera === 'fixed' && camWheel.dist > camBeforeWheel.dist * 1.05 && camWheel.view.zoom > 1.03 && camWheel.view.zoom <= 1.55,
    JSON.stringify({ before: camBeforeWheel.dist, after: camWheel.dist, view: camWheel.view }),
  )

  await page.mouse.dblclick(720, 360, { delay: 50 })
  await page.waitForFunction(() => !window.__WHALE_ROOM__.store.get().fixedCameraViews?.island, null, { timeout: 3000 })
  await sleep(900)
  const camReset = await readFrameCam()
  const defPos = await frameEval((w) => w.__whale.SCENES.island.camera.position)
  const camResetNear = camReset.pos.every((v, i) => Math.abs(v - defPos[i]) < 0.4)
  const resetCharMoved = Math.hypot(camReset.char[0] - cam0.char[0], camReset.char[1] - cam0.char[1])
  const resetToast = await whaleRoom(() => document.querySelector('#whale-toast').textContent)
  check(
    '固定机位双击场景 → 不走路、不切跟随，平滑恢复默认构图并清除自定义视角',
    camReset.camera === 'fixed' && camReset.mode !== 'walk' && camResetNear && resetCharMoved < 0.05 && /恢复默认固定视角/.test(resetToast),
    JSON.stringify({ near: camResetNear, resetCharMoved: +resetCharMoved.toFixed(2), toast: resetToast }),
  )

  // 7.1 v0.13 暂停动画：画面与动画冻结，但相机仍可拖动 / 滚轮移动且不解除暂停
  await whaleRoom(() => window.__WHALE_ROOM__.store.patch({ paused: true }))
  await page.waitForFunction(() => document.querySelector('#whale-backdrop-frame').contentWindow.__whale.embedState().paused === true, null, { timeout: 3000 })
  const pausedDrag0 = await readFrameCam()
  await page.mouse.move(720, 360)
  await page.mouse.down()
  await page.mouse.move(780, 380, { steps: 6 })
  await page.mouse.up()
  await sleep(450)
  const pausedDrag1 = await readFrameCam()
  const pausedDragState = await whaleRoom(() => window.__WHALE_ROOM__.store.get().paused)
  check(
    '暂停动画时拖动固定机位 → 视角旋转但动画保持暂停',
    pausedDragState === true && pausedDrag1.camera === 'fixed' && Math.abs(pausedDrag1.view.yaw - pausedDrag0.view.yaw) > 0.03,
    JSON.stringify({ pausedDragState, yaw0: pausedDrag0.view.yaw, yaw1: pausedDrag1.view.yaw }),
  )
  const pausedZoom0 = await readFrameCam()
  await page.mouse.move(720, 360)
  await page.mouse.wheel(0, -240)
  await sleep(450)
  const pausedZoom1 = await readFrameCam()
  const pausedZoomState = await whaleRoom(() => window.__WHALE_ROOM__.store.get().paused)
  check(
    '暂停动画时滚轮 → 相机拉近但动画保持暂停',
    pausedZoomState === true && pausedZoom1.camera === 'fixed' && pausedZoom1.view.zoom < pausedZoom0.view.zoom - 0.01,
    JSON.stringify({ pausedZoomState, zoom0: pausedZoom0.view.zoom, zoom1: pausedZoom1.view.zoom }),
  )
  check(
    '暂停动画时相机实际位置随拖动 / 缩放变化（正常重绘冻结帧）',
    pausedDrag1.pos.some((v, i) => Math.abs(v - pausedDrag0.pos[i]) > 0.01) || Math.abs(pausedDrag1.view.zoom - pausedDrag0.view.zoom) > 0.01,
    JSON.stringify({ before: pausedDrag0.pos.map((v) => +v.toFixed(2)), after: pausedDrag1.pos.map((v) => +v.toFixed(2)) }),
  )
  // 恢复动画 → 双击重置固定视角，回到基准构图再测 WASD 自动恢复
  await whaleRoom(() => window.__WHALE_ROOM__.store.patch({ paused: false }))
  await page.waitForFunction(() => window.__WHALE_ROOM__.store.get().paused === false && document.querySelector('#whale-backdrop-frame').contentWindow.__whale.embedState().paused === false, null, { timeout: 3000 })
  await sleep(150)
  await page.mouse.dblclick(720, 360, { delay: 50 })
  await page.waitForFunction(() => !window.__WHALE_ROOM__.store.get().fixedCameraViews?.island, null, { timeout: 3000 })
  await sleep(900)

  await whaleRoom(() => window.__WHALE_ROOM__.store.patch({ paused: true }))
  await page.waitForFunction(() => document.querySelector('#whale-backdrop-frame').contentWindow.__whale.embedState().paused === true, null, { timeout: 3000 })
  const resumeBefore = await frameEval((w) => ({ x: w.__whale.character.root.position.x, z: w.__whale.character.root.position.z }))
  await sleep(350)
  const stillBefore = await frameEval((w) => ({ x: w.__whale.character.root.position.x, z: w.__whale.character.root.position.z }))
  check(
    '暂停动画且无输入时角色 / 画面保持冻结',
    Math.hypot(stillBefore.x - resumeBefore.x, stillBefore.z - resumeBefore.z) < 0.01,
    JSON.stringify({ before: resumeBefore, still: stillBefore }),
  )
  await page.keyboard.down('w')
  await sleep(650)
  await page.keyboard.up('w')
  await sleep(150)
  const resumeAfter = await frameEval((w) => ({ x: w.__whale.character.root.position.x, z: w.__whale.character.root.position.z, paused: w.__whale.embedState().paused, camera: w.__whale.embedState().camera }))
  const resumeDist = Math.hypot(resumeAfter.x - resumeBefore.x, resumeAfter.z - resumeBefore.z)
  const resumePaused = await whaleRoom(() => window.__WHALE_ROOM__.store.get().paused)
  check('暂停动画时按 W → 自动恢复动画、角色移动并进入跟随', resumePaused === false && resumeAfter.paused === false && resumeDist > 0.15 && resumeAfter.camera === 'follow', JSON.stringify({ resumePaused, resumeDist: +resumeDist.toFixed(2), resumeAfter }))

  // 点击非交互区域：先把角色摆好，再算投影到主界面空白处的落点（固定机位单击有短窗口区分双击）
  await frameEval((w) => {
    const spawn = w.__whale.world.def.spawn
    w.__whale.character.stop()
    w.__whale.character.root.position.set(spawn.x, 0, spawn.z)
  })
  // 等待跟随镜头追上刚刚复位的角色，避免基于旧机位投影。
  await page.waitForFunction(() => {
    const wh = document.querySelector('#whale-backdrop-frame').contentWindow.__whale
    const p = wh.character.root.position.clone()
    p.y += .9
    p.project(wh.camera)
    return Math.abs(p.x) < .45 && Math.abs(p.y) < .65
  }, null, {timeout:6000})
  const clickPoint = await page.evaluate(() => {
    const f = document.querySelector('#whale-backdrop-frame')
    const w = f.contentWindow
    const THREE = w.__whale.THREE
    const cam = w.__whale.camera
    const world = w.__whale.world
    const spawn = world.def.spawn
    const b = world.def.bounds
    const candidates = []
    // v0.14：可行走范围扩大到全岛后，点击测试只扫描角色附近，避免遍历整个岛屿
    const rx0 = Math.max(b.minX + 0.6, spawn.x - 4.5)
    const rx1 = Math.min(b.maxX - 0.6, spawn.x + 4.5)
    const rz0 = Math.max(b.minZ + 0.6, spawn.z - 4.5)
    const rz1 = Math.min(b.maxZ - 0.6, spawn.z + 4.5)
    for (let x = rx0; x <= rx1; x += 0.8) {
      for (let z = rz0; z <= rz1; z += 0.8) candidates.push([x, 0, z])
    }
    const charV = new THREE.Vector3(spawn.x, 0.9, spawn.z).project(cam)
    const charSx = (charV.x * 0.5 + 0.5) * innerWidth
    const charSy = (-charV.y * 0.5 + 0.5) * innerHeight
    const debug = { char: [Math.round(charSx), Math.round(charSy)], tries: [] }
    const rc = new THREE.Raycaster()
    const ndc = new THREE.Vector2()
    const interactiveRoots = world
      ? world.objects
          .filter((o) => o.group.visible !== false && (o.def.label || o.def.capability || o.def.action))
          .map((o) => o.group)
      : []
    let best = null
    for (const [x, y, z] of candidates) {
      const v = new THREE.Vector3(x, y, z).project(cam)
      const sx = (v.x * 0.5 + 0.5) * innerWidth
      const sy = (-v.y * 0.5 + 0.5) * innerHeight
      const el = document.elementFromPoint(sx, sy)
      const info = { sx: Math.round(sx), sy: Math.round(sy), target: el?.tagName, cls: el?.className?.toString?.().slice(0, 30), ui: !!el?.closest?.('#whale-room-ui') }
      debug.tries.push(info)
      if (sx < 120 || sx > innerWidth - 320 || sy < 140 || sy > innerHeight - 180) { info.skip = 'bounds'; continue }
      const charDist = Math.hypot(sx - charSx, sy - charSy)
      info.charDist = Math.round(charDist)
      // 避开角色在屏幕上的投影，确保点到的是地面而不是角色（点角色会挥手并切跟随，不走动）
      if (charDist < 85) { info.skip = 'nearChar'; continue }
      if (!el || el.closest('#whale-room-ui')) { info.skip = 'ui'; continue }
      if (el.closest('button, a, input, textarea, select, label, [contenteditable="true"], [role="dialog"], [aria-modal="true"]')) { info.skip = 'interactive'; continue }
      // 用原型相同的 raycast 校验：既不能命中角色代理，也不能命中可交互道具
      ndc.set((sx / innerWidth) * 2 - 1, -(sy / innerHeight) * 2 + 1)
      rc.setFromCamera(ndc, cam)
      if (rc.intersectObject(w.__whale.character.root, true).length) { info.skip = 'rayChar'; continue }
      if (rc.intersectObjects(interactiveRoots, true).length) { info.skip = 'rayProp'; continue }
      // 选距离角色最近的空白点：走路距离短，650ms 内能观察到位移
      const worldDist = Math.hypot(x - spawn.x, z - spawn.z)
      if (!best || worldDist < best.worldDist) best = { sx, sy, target: el.tagName, world: { x: +x.toFixed(2), z: +z.toFixed(2) }, charDist, worldDist, spawnX: spawn.x, spawnZ: spawn.z }
    }
    if (best) return best
    debug.tries = debug.tries.slice(0, 6)
    window.__clickDebug = debug
    return null
  })
  if (clickPoint) {
    await page.mouse.click(clickPoint.sx, clickPoint.sy)
    await sleep(650)
    const afterClick = await frameEval((w) => ({ mode: w.__whale.character.mode, x: w.__whale.character.root.position.x, z: w.__whale.character.root.position.z, camera: w.__whale.embedState().camera }))
    const dist = Math.hypot(afterClick.x - clickPoint.spawnX, afterClick.z - clickPoint.spawnZ)
    check('隐去界面后点击非交互区域 → 坐标转发给背景，角色走过去并切换跟随', (afterClick.mode === 'walk' || dist > 0.15) && afterClick.camera === 'follow', JSON.stringify({ point: clickPoint, afterClick, dist: +dist.toFixed(2) }))
  } else {
    const dbg = await page.evaluate(() => window.__clickDebug)
    check('隐去界面后点击非交互区域 → 坐标转发给背景，角色走过去并切换跟随', false, '找不到合适的空白落点 ' + JSON.stringify(dbg))
  }

  // v0.14：跟随人物状态下也支持拖动旋转视角 / 滚轮缩放，且镜头距人物最近 1m
  await frameEval((w) => { w.__whale.character.stop() })
  await sleep(450)
  const readFollowCam = () => frameEval((w) => {
    const wh = w.__whale
    const cam = wh.camera
    const t = wh.controls.target
    const rel = cam.position.clone().sub(t)
    const st = wh.embedState()
    return {
      camera: st.camera,
      followDistance: st.followDistance,
      dist: +rel.length().toFixed(3),
      dir: rel.clone().normalize().toArray().map((v) => +v.toFixed(4)),
      pos: cam.position.toArray().map((v) => +v.toFixed(3)),
      cx: +wh.character.root.position.x.toFixed(3),
      cz: +wh.character.root.position.z.toFixed(3),
      mode: wh.character.mode,
      paused: st.paused,
    }
  })
  const followBefore = await readFollowCam()
  await page.mouse.move(720, 300)
  await page.mouse.down()
  await page.mouse.move(830, 340, { steps: 10 })
  await page.mouse.up()
  await sleep(350)
  const followDrag = await readFollowCam()
  const followDot = followBefore.dir.reduce((s, v, i) => s + v * followDrag.dir[i], 0)
  const followCharMoved = Math.hypot(followDrag.cx - followBefore.cx, followDrag.cz - followBefore.cz)
  check(
    '跟随人物时左键拖动 → 围绕人物旋转视角，不改变机位模式、不触发走路',
    followBefore.camera === 'follow' && followDrag.camera === 'follow' && followDot < 0.995 && Math.abs(followDrag.dist - followBefore.dist) < 0.15 && followCharMoved < 0.05,
    JSON.stringify({ before: followBefore, after: followDrag, dot: +followDot.toFixed(4), charMoved: +followCharMoved.toFixed(3) }),
  )

  await page.mouse.move(720, 320)
  for (let i = 0; i < 16; i++) await page.mouse.wheel(0, -240)
  await sleep(350)
  const followZoomMin = await readFollowCam()
  check(
    '跟随人物时滚轮拉近 → 镜头距人物最小 1 米（不再拉近）',
    followZoomMin.camera === 'follow' && followZoomMin.followDistance >= 0.999 && followZoomMin.followDistance <= 1.01 && followZoomMin.dist >= 0.98 && followZoomMin.dist <= 1.06,
    JSON.stringify({ followDistance: followZoomMin.followDistance, dist: followZoomMin.dist }),
  )
  await page.mouse.move(720, 320)
  for (let i = 0; i < 4; i++) await page.mouse.wheel(0, 240)
  await sleep(300)
  const followZoomOut = await readFollowCam()
  check(
    '跟随人物时滚轮拉远 → 镜头距人物变大（仍保持跟随）',
    followZoomOut.camera === 'follow' && followZoomOut.dist > followZoomMin.dist + 1.5,
    JSON.stringify({ minDist: followZoomMin.dist, outDist: followZoomOut.dist, followDistance: followZoomOut.followDistance }),
  )

  await page.click('#whale-scene-exit')
  await page.waitForFunction(() => document.documentElement.dataset.whaleSceneOnly === 'off', null, { timeout: 3000 })
  await sleep(150)

  /* ---------- 10. 切到背景模式（skin） ---------- */
  await page.click('#whale-knob')
  await page.waitForFunction(() => !document.querySelector('#whale-panel').hidden, null, { timeout: 2000 })
  // 手动切回固定机位：清除自动跟随并平滑回到场景默认构图
  await page.click('#whale-panel [data-camera="fixed"]')
  await page.waitForFunction(() => {
    const p = window.__WHALE_ROOM__.store.get()
    return p.cameraAutoFollow === false && p.cameraMode === 'fixed'
  }, null, { timeout: 2000 })
  await sleep(1100)
  const camFixedBack = await frameEval((w) => ({
    camera: w.__whale.embedState().camera,
    dataset: w.document.body.dataset.camera,
    pos: w.__whale.camera.position.toArray(),
    def: w.__whale.SCENES[w.__whale.state.sceneId].camera.position,
  }))
  const camBackNear = camFixedBack.pos.every((v, i) => Math.abs(v - camFixedBack.def[i]) < 0.35)
  check('房间设置「固定机位」→ 手动切回固定并平滑回到场景默认构图', camFixedBack.camera === 'fixed' && camFixedBack.dataset === 'fixed' && camBackNear, JSON.stringify(camFixedBack))

  await page.click('#whale-panel [data-mode="skin"]')
  await page.waitForFunction(() => document.documentElement.dataset.whaleRoomMode === 'skin', null, { timeout: 3000 })
  await sleep(250)
  const skin = await whaleRoom(() => {
    const f = document.querySelector('#whale-backdrop-frame')
    const dock = document.querySelector('#whale-dock')
    const hud = document.querySelector('#whale-hud')
    const knob = document.querySelector('#whale-knob')
    return {
      dockDisplay: getComputedStyle(dock).display,
      hudDisplay: getComputedStyle(hud).display,
      knobDisplay: getComputedStyle(knob).display,
      embedMode: f.contentDocument.documentElement.dataset.embed,
      sidebarCollapsed: document.querySelector('.mP3x-q_frame').hasAttribute('data-sidebar-collapsed'),
      stored: window.__WHALE_ROOM__.store.get().mode,
      frameBg: getComputedStyle(document.querySelector('.mP3x-q_frame')).backgroundColor,
      hideDisplay: getComputedStyle(document.querySelector('#whale-scene-hide')).display,
      exitDisplay: getComputedStyle(document.querySelector('#whale-scene-exit')).display,
    }
  })
  check('背景模式：Dock / HUD 隐藏，顶部隐去胶囊隐藏，只留右下角浮钮', skin.dockDisplay === 'none' && skin.hudDisplay === 'none' && skin.knobDisplay !== 'none' && skin.hideDisplay === 'none' && skin.exitDisplay === 'none', JSON.stringify(skin))
  check('背景模式：iframe html[data-embed="skin"] 且偏好写入 skin', skin.embedMode === 'skin' && skin.stored === 'skin', JSON.stringify({ embed: skin.embedMode, stored: skin.stored }))
  check('背景模式：用户已展开的原生侧栏保持展开（不被我们收起）', skin.sidebarCollapsed === false, String(skin.sidebarCollapsed))
  await sleep(300)
  await page.screenshot({ path: path.join(SHOTS, 'mock-dsh-skin.png') })
  check('背景模式同样透出 3D 背景（画布仍是半透明）', skin.frameBg === 'rgba(255, 255, 255, 0.6)', skin.frameBg)

  /* ---------- 11. 切回沉浸模式：侧栏重新自动收起 ---------- */
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => document.querySelector('#whale-panel').hidden, null, { timeout: 2000 })
  await page.click('#whale-knob')
  await page.waitForFunction(() => !document.querySelector('#whale-panel').hidden, null, { timeout: 2000 })
  await page.click('#whale-panel [data-mode="immersive"]')
  await page.waitForFunction(() => document.documentElement.dataset.whaleRoomMode === 'immersive' && document.querySelector('.mP3x-q_frame').hasAttribute('data-sidebar-collapsed'), null, { timeout: 8000 })
  const backImm = await whaleRoom(() => ({
    dockDisplay: getComputedStyle(document.querySelector('#whale-dock')).display,
    hudDisplay: getComputedStyle(document.querySelector('#whale-hud')).display,
    embedMode: document.querySelector('#whale-backdrop-frame').contentDocument.documentElement.dataset.embed,
  }))
  check('切回沉浸模式：Dock/HUD 恢复、iframe 回到 immersive、侧栏重新收起', backImm.dockDisplay !== 'none' && backImm.hudDisplay !== 'none' && backImm.embedMode === 'immersive', JSON.stringify(backImm))
  await page.keyboard.press('Escape')
  await sleep(100)

  /* ---------- 12. 偏好持久化：拖动 HUD 位置 + 固定机位视角 + 其余偏好，清空 localStorage 刷新后从 Host /prefs 恢复 ---------- */
  // 先制造自定义 HUD 位置与固定机位视角
  const capBox2 = await page.locator('#whale-hud .whale-hud-capsule').boundingBox()
  await page.mouse.move(capBox2.x + capBox2.width / 2, capBox2.y + capBox2.height / 2)
  await page.mouse.down()
  await page.mouse.move(420, 180, { steps: 10 })
  await page.mouse.up()
  await page.mouse.move(720, 360)
  await sleep(200)
  await page.click('#whale-scene-hide')
  await page.waitForFunction(() => document.documentElement.dataset.whaleSceneOnly === 'on', null, { timeout: 3000 })
  await page.mouse.move(720, 360)
  await page.mouse.down()
  await page.mouse.move(780, 350, { steps: 6 })
  await page.mouse.up()
  await page.waitForFunction(() => !!window.__WHALE_ROOM__.store.get().fixedCameraViews?.island, null, { timeout: 3000 })
  await page.mouse.wheel(0, 200)
  await page.waitForFunction(() => (window.__WHALE_ROOM__.store.get().fixedCameraViews?.island?.zoom ?? 1) > 1.02, null, { timeout: 3000 })
  await sleep(200)
  await page.click('#whale-scene-exit')
  await page.waitForFunction(() => document.documentElement.dataset.whaleSceneOnly === 'off', null, { timeout: 3000 })
  await sleep(900) // 等 store 350ms 防抖 + POST /prefs 完成
  // 显式保持「更多」展开偏好（鼠标离开会自动收起，这里模拟用户把浮层留着）
  await whaleRoom(() => { if (!window.__WHALE_ROOM__.store.get().dockExpanded) window.__WHALE_ROOM__.store.patch({ dockExpanded: true }) })
  await sleep(450)
  const customSaved = await whaleRoom(() => {
    const p = window.__WHALE_ROOM__.store.get()
    return { hudPosition: p.hudPosition, view: p.fixedCameraViews?.island ?? null, dockPlacement: p.dockPlacement, dockOffset: p.dockOffset }
  })
  check('自定义 HUD 位置与固定机位视角已进入内存偏好', !!customSaved.hudPosition && !!customSaved.view && Math.abs(customSaved.view.yaw) > 0.02 && customSaved.view.zoom > 1.02, JSON.stringify(customSaved))

  const persisted = existsSync(prefsFile) ? JSON.parse(readFileSync(prefsFile, 'utf8')) : {}
  const persistedPosOk = persisted.hudPosition?.x === customSaved.hudPosition.x && persisted.hudPosition?.y === customSaved.hudPosition.y
  const persistedViewOk = persisted.fixedCameraViews?.island && Math.abs(persisted.fixedCameraViews.island.yaw - customSaved.view.yaw) < 0.001 && Math.abs(persisted.fixedCameraViews.island.zoom - customSaved.view.zoom) < 0.001
  const dockPrefOk = persisted.dockPlacement === 'bottom' && typeof persisted.dockOffset === 'number' && Math.abs(persisted.dockOffset - customSaved.dockOffset) < 0.0001
  check(
    '偏好落盘到 $DSH_HOME/dsh-whale-room-prefs.json（含 hudPosition / fixedCameraViews / dockPlacement / dockOffset）',
    persisted.mode === 'immersive' && persisted.scene === 'island' && persisted.surfaceAlpha === 0.6 && persisted.veil === 0.2 && persisted.paused === undefined && persisted.officeOpen === true && persisted.dockExpanded === true && persisted.hudVisible === true && persisted.cameraMode === 'fixed' && persisted.todos?.[0]?.state === 'done' && persistedPosOk && persistedViewOk && dockPrefOk && persisted.sceneOnly === undefined && persisted.cameraAutoFollow === undefined,
    JSON.stringify(persisted),
  )
  check('瞬态字段（sceneOnly / cameraAutoFollow / paused）不落盘', persisted.sceneOnly === undefined && persisted.cameraAutoFollow === undefined && persisted.paused === undefined, JSON.stringify({ sceneOnly: persisted.sceneOnly, cameraAutoFollow: persisted.cameraAutoFollow, paused: persisted.paused }))
  const prefsRoute = await page.evaluate(async () => (await fetch('/plugins/dsh-whale-room/prefs', { cache: 'no-store' })).json())
  check('GET /plugins/dsh-whale-room/prefs 返回同一份偏好（含 HUD 位置 / 视角）', prefsRoute.ok === true && prefsRoute.prefs.surfaceAlpha === 0.6 && prefsRoute.prefs.scene === 'island' && prefsRoute.prefs.hudPosition?.x === customSaved.hudPosition.x && prefsRoute.prefs.fixedCameraViews?.island?.zoom === customSaved.view.zoom, JSON.stringify(prefsRoute.prefs))

  await page.evaluate(() => { try { localStorage.clear() } catch {} })
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => window.__WHALE_ROOM__ && window.__WHALE_ROOM__.store.get().surfaceAlpha === 0.6 && window.__WHALE_ROOM__.store.get().veil === 0.2, null, { timeout: 15000 })
  await page.waitForFunction(() => document.querySelectorAll('#whale-dock .whale-dock-item').length === 12, null, { timeout: 8000 })
  await page.waitForFunction(() => {
    const f = document.querySelector('#whale-backdrop-frame')
    return f?.contentDocument?.body?.dataset?.ready === 'true' && f.contentWindow.__whale?.embedState
  }, null, { timeout: 60000 })
  await sleep(450)
  // 宿主在 iframe ready 后补发偏好里的自定义视角，等它落位（最多 3s）
  await page.waitForFunction(
    (expected) => {
      const f = document.querySelector('#whale-backdrop-frame')
      const w = f && f.contentWindow
      const v = w?.__whale?.embedState?.().view
      return !!v && Math.abs(v.yaw - expected.yaw) < 0.01 && Math.abs(v.zoom - expected.zoom) < 0.02
    },
    customSaved.view,
    { timeout: 3000 },
  ).catch(() => {})
  const reloaded = await frameEval((w) => ({
    camera: w.__whale.embedState().camera,
    dataset: w.document.body.dataset.camera,
    view: w.__whale.embedState().view,
  }))
  const reloadHost = await whaleRoom(() => {
    const p = window.__WHALE_ROOM__.store.get()
    const root = document.querySelector('#whale-hud')
    const r = root.querySelector('.whale-hud-capsule').getBoundingClientRect()
    return { hud: document.documentElement.dataset.whaleHud, sceneOnly: p.sceneOnly, auto: p.cameraAutoFollow, pos: p.hudPosition, positioned: root.dataset.positioned, rect: { left: r.left, top: r.top } }
  })
  const reloadedViewOk = !!reloaded.view && Math.abs(reloaded.view.yaw - customSaved.view.yaw) < 0.002 && Math.abs(reloaded.view.pitch - customSaved.view.pitch) < 0.002 && Math.abs(reloaded.view.zoom - customSaved.view.zoom) < 0.002
  const reloadedPosOk = reloadHost.pos && Math.abs(reloadHost.rect.left - customSaved.hudPosition.x) < 2 && Math.abs(reloadHost.rect.top - customSaved.hudPosition.y) < 2 && reloadHost.positioned === 'custom'
  check('刷新后：镜头固定且恢复自定义视角，HUD 恢复拖动位置，瞬态状态清零', reloaded.camera === 'fixed' && reloaded.dataset === 'fixed' && reloadedViewOk && reloadedPosOk && reloadHost.hud === 'on' && reloadHost.sceneOnly === false && reloadHost.auto === false, JSON.stringify({ reloaded, reloadHost, customSaved }))
  const restored = await whaleRoom(() => {
    const p = window.__WHALE_ROOM__.store.get()
    return {
      mode: p.mode, scene: p.scene, surfaceAlpha: p.surfaceAlpha, veil: p.veil, dockExpanded: p.dockExpanded, hudVisible: p.hudVisible, cameraMode: p.cameraMode, todo0: p.todos[0].state,
      dockPlacement: p.dockPlacement, dockOffset: p.dockOffset,
      dockPlacementDom: document.querySelector('#whale-dock').dataset.placement,
      dockExpandedDom: document.querySelector('#whale-dock').dataset.expanded,
      hudCounts: document.querySelector('.whale-hud-counts').textContent,
      hudExpanded: document.querySelector('#whale-hud').dataset.expanded,
      frameBg: getComputedStyle(document.querySelector('.mP3x-q_frame')).backgroundColor,
    }
  })
  check(
    '清空 localStorage 刷新后：从 Host /prefs 恢复模式/透明度/蒙版/待办/Dock 展开与位置/镜头/HUD 偏好',
    restored.mode === 'immersive' && restored.scene === 'island' && restored.surfaceAlpha === 0.6 && restored.veil === 0.2 && restored.dockExpanded === true && restored.hudVisible === true && restored.cameraMode === 'fixed' && restored.todo0 === 'done'
      && restored.dockPlacement === 'bottom' && Math.abs(restored.dockOffset - customSaved.dockOffset) < 0.0001 && restored.dockPlacementDom === 'bottom'
      && restored.dockExpandedDom === 'true' && restored.hudCounts.includes('2 完成') && restored.hudExpanded === 'false' && restored.frameBg === 'rgba(255, 255, 255, 0.6)',
    JSON.stringify(restored),
  )

  // 旧版本落盘过 paused:true：再次刷新也必须忽略，不能把场景冻死（否则 WASD / 固定视角全失灵）
  writeFileSync(prefsFile, JSON.stringify({ ...persisted, paused: true }, null, 2))
  await page.evaluate(() => { try { localStorage.setItem('whale.room.prefs.v3', JSON.stringify({ paused: true, mode: 'immersive' })) } catch {} })
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => window.__WHALE_ROOM__?.store?.get().cameraMode === 'fixed' && window.__WHALE_ROOM__.store.get().scene === 'island', null, { timeout: 15000 })
  await page.waitForFunction(() => {
    const f = document.querySelector('#whale-backdrop-frame')
    return f?.contentDocument?.body?.dataset?.ready === 'true' && f.contentWindow.__whale?.embedState
  }, null, { timeout: 60000 })
  await sleep(450)
  const legacyPaused = await whaleRoom(() => window.__WHALE_ROOM__.store.get().paused)
  const legacyPausedFrame = await frameEval((w) => w.__whale.embedState().paused)
  check('旧偏好里残留 paused:true → 启动时忽略，动画保持运行（WASD / 固定视角不被锁死）', legacyPaused === false && legacyPausedFrame === false, JSON.stringify({ legacyPaused, legacyPausedFrame }))

  // 复位自定义位置与视角，方便输出干净的截图
  await page.evaluate(() => {
    const r = window.__WHALE_ROOM__
    r.store.patch({ hudPosition: null, fixedCameraViews: {} })
    r.backdrop.setCameraView('island', null, { animate: false })
  })
  await sleep(350)
  await page.waitForFunction(() => {
    const f = document.querySelector('#whale-backdrop-frame')
    return f && f.contentDocument?.body?.dataset?.ready === 'true'
  }, null, { timeout: 60000 })
  await sleep(300)
  await page.mouse.move(720, 300)
  await page.screenshot({ path: path.join(SHOTS, 'mock-dsh-immersive.png') })

  const relevantErrors = consoleErrors.filter((text) => /whale|prototype|glass-water|embed\.js|Uncaught|TypeError|ReferenceError/i.test(text))
  check('过程中无 whale-room 相关控制台错误', relevantErrors.length === 0, JSON.stringify(relevantErrors.slice(0, 8)))
  if (consoleErrors.length > relevantErrors.length) console.log('   (其他控制台输出):', JSON.stringify(consoleErrors.filter((e) => !relevantErrors.includes(e)).slice(0, 5)))
} catch (error) {
  fatal = error
  console.error('FATAL:', error?.stack || error)
} finally {
  const failed = results.filter((r) => !r.ok)
  console.log(`\n==== ${results.length - failed.length}/${results.length} passed${fatal ? ' (aborted by error)' : ''} ====`)
  if (failed.length) console.log('FAILED:', failed.map((f) => f.name).join(' | '))
  await browser.close().catch(() => {})
  await new Promise((resolve) => server.close(resolve))
  delete process.env.DSH_HOME
  rmSync(tmpHome, { recursive: true, force: true })
  process.exit(failed.length || fatal ? 1 : 0)
}