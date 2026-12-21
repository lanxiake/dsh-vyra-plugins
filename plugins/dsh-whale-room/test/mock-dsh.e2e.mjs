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
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { chromium } from '../../vyra-free-theme/node_modules/playwright-core/index.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(here, '..')
const SHOTS = path.join(ROOT, 'prototype', 'shots')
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
  [data-composer-input] { min-height: 42px; outline: none; }
  .mock-panel { position: absolute; inset: 60px 20px 110px 20px; border-radius: 16px; background: rgba(255,255,255,.92); border: 1px solid rgba(0,0,0,.1); padding: 22px; display: none; }
  .mock-panel[data-open="true"] { display: block; }
  #mock-tabs { display: flex; gap: 8px; margin: 12px 0; }
  #mock-tabs[hidden] { display: none; }
  [role="tab"] { padding: 4px 10px; border-radius: 8px; border: 1px solid rgba(0,0,0,.14); background: #fff; }
  button { font: inherit; cursor: pointer; }
</style>
<style id="whale-injected-style">${cssText}</style>
</head>
<body>
<div class="mP3x-q_frame" data-platform="win32">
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
    <div data-composer-seat><div data-composer-input contenteditable="true" role="textbox" aria-label="输入消息"></div></div>
    <div class="mock-panel" id="mock-panel" data-open="false">
      <b id="mock-panel-title"></b>
      <div id="mock-tabs" hidden>
        <button role="tab" id="plugins-tab-installed" aria-controls="plugins-panel-installed">已安装</button>
        <button role="tab" id="plugins-tab-discover" aria-controls="plugins-panel-discover">发现</button>
      </div>
      <div id="mock-panel-tab">installed</div>
    </div>
  </main>
</div>
<div id="dsh-dialog-host"></div>
<script>
  window.__MOCK_DSH__ = { calls: [], sessions: 0, panel: null, pluginsTab: 'installed' };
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
    document.querySelector('[data-slot="sidebar.settings"] button').addEventListener('click', () => mock.openDialog('settings-dom'));
    document.getElementById('dsh-subagents').addEventListener('click', () => mock.openDialog('subagents'));
    document.querySelectorAll('#mock-tabs [role="tab"]').forEach((tab) => {
      tab.addEventListener('click', () => {
        mock.pluginsTab = tab.id.includes('discover') ? 'discover' : 'installed';
        tabOut.textContent = mock.pluginsTab;
      });
    });
    window.__DSH_BUNDLE_CTX__ = {
      get(name) {
        if (name === 'layout') return {
          selectPanel(id) {
            mock.calls.push(['selectPanel', id]);
            mock.panel = id;
            if (id === null) { panel.dataset.open = 'false'; tabs.hidden = true; }
            else if (id === 'plugins') { panel.dataset.open = 'true'; title.textContent = '插件'; tabs.hidden = false; tabOut.textContent = mock.pluginsTab; }
            else if (id === 'schedules') { panel.dataset.open = 'true'; title.textContent = '自动化任务'; tabs.hidden = true; }
            document.getElementById('dsh-log').textContent = 'panel:' + id;
          },
          toggleSidebar() { mock.calls.push(['toggleSidebar']); frame.toggleAttribute('data-sidebar-collapsed'); },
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
    }
  })
  check('背景层挂在 body 首位（z-index:-1, fixed, pointer-events:none）', base.backdropFirst && base.position === 'fixed' && base.zIndex === '-1', JSON.stringify({ z: base.zIndex, pos: base.position }))
  check('背景 iframe 不接收指针事件，src 带 embed=1&mode=immersive&scene=island', base.iframePE === 'none' && /embed=1/.test(base.iframeSrc) && /mode=immersive/.test(base.iframeSrc) && /scene=island/.test(base.iframeSrc), base.iframeSrc)
  check('html[data-whale-room="on"] + 模式 immersive + 默认不透明度 0.35', base.htmlOn === 'on' && base.mode === 'immersive' && base.alphaVar === '0.35', JSON.stringify({ on: base.htmlOn, mode: base.mode, alpha: base.alphaVar }))
  check('DSH 原生画布透明化 rgba(255,255,255,0.35)（侧栏 0.5）', base.frameBg === 'rgba(255, 255, 255, 0.35)' && base.sidebarBg === 'rgba(249, 250, 251, 0.5)', JSON.stringify({ frameBg: base.frameBg, sidebarBg: base.sidebarBg }))
  check('layer-1 等浮起表面保持不透明（不改 token）', base.layer1 === '#ffffff', base.layer1)
  check('DSH 原生 DOM 保留、无旧全屏浮层', base.nativeKept && !base.oldOverlay)
  check('原生功能桥就绪（version 1）', base.bridge === 1, String(base.bridge))
  check('宿主浮窗容器 pointer-events:none', base.uiRootPE === 'none', base.uiRootPE)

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
  const dockItems = await whaleRoom(() =>
    [...document.querySelectorAll('#whale-dock .whale-dock-item')].map((b) => ({ id: b.dataset.id, kind: b.dataset.kind, action: b.dataset.action, label: b.getAttribute('aria-label') })),
  )
  check('Dock 共 12 项：原生 8 项在前、自有 4 项在后', dockItems.length === 12 && dockItems.slice(0, 8).every((i) => i.kind === 'native') && dockItems.slice(8).every((i) => i.kind === 'own'), dockItems.map((i) => `${i.label}(${i.kind})`).join(' '))
  check('Dock 原生菜单顺序与契约一致', dockItems.map((i) => i.id).join(',') === 'desk,bottle,bookshelf,memo,fishtank,pegboard,cart,toolbox,lamp,hammock,portal,portal-sea', dockItems.map((i) => i.id).join(','))
  check('Dock 图标来自原型 icons.js（真 SVG，不是 fallback）', await whaleRoom(() => {
    const svg = document.querySelector('#whale-dock .whale-dock-item[data-id="desk"] svg')
    return !!svg && !!svg.querySelector('linearGradient') && !document.querySelector('#whale-dock .whale-dock-item[data-id="desk"] svg rect[fill^="hsl"]')
  }))
  check('Dock 菜单分组分隔线存在', await whaleRoom(() => document.querySelectorAll('#whale-dock .whale-dock-sep').length === 1))

  await page.click('#whale-dock .whale-dock-toggle')
  await sleep(120)
  const expanded = await whaleRoom(() => {
    const dock = document.querySelector('#whale-dock')
    const items = document.querySelector('#whale-dock .whale-dock-items')
    const colsValue = getComputedStyle(items).gridTemplateColumns
    return { expanded: dock.dataset.expanded, colsValue, cols: colsValue.split(' ').filter(Boolean).length, display: getComputedStyle(items).display, pref: window.__WHALE_ROOM__.store.get().dockExpanded, aria: document.querySelector('.whale-dock-toggle').getAttribute('aria-expanded') }
  })
  check('点展开按钮 → Dock 多排（6 列网格）且写入偏好', expanded.expanded === 'true' && expanded.cols === 6 && expanded.pref === true && expanded.aria === 'true', JSON.stringify(expanded))
  await sleep(150)
  await page.screenshot({ path: path.join(SHOTS, 'mock-dsh-immersive-dock.png') })

  // 鼠标离开底部 → 自动收起
  await page.mouse.move(720, 300)
  await sleep(80)
  await page.waitForFunction(() => document.querySelector('#whale-dock').dataset.show === 'false', null, { timeout: 3000 })
  check('鼠标离开底部 → Dock 自动向下收起', true)
  await page.mouse.move(720, 800)
  await page.waitForFunction(() => document.querySelector('#whale-dock').dataset.show === 'true', null, { timeout: 4000 })
  await sleep(320)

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

  await showDock()
  await page.click('#whale-dock .whale-dock-item[data-id="fishtank"]')
  await page.waitForFunction(() => !!document.querySelector('[data-mock-dialog="subagents"]'), null, { timeout: 3000 })
  check('Dock「子 Agent」→ 切回对话并打开会话头部子智能体面板', true)
  await page.click('#dsh-dialog-close')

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
  await page.click('#whale-dock .whale-dock-item[data-id="toolbox"]')
  await page.waitForFunction(() => !!document.querySelector('[data-mock-dialog="settings"]'), null, { timeout: 3000 })
  check('Dock「设置」→ shortcuts.registry.invoke("settings.open") 弹原生设置', true)
  // 原生模态打开时：Dock 被遮挡（z-index < 原生模态 1100），关闭后继续
  await page.click('#dsh-dialog-close')

  /* ---------- 5. 房间设置浮钮 + 休息角 + 场景切换 ---------- */
  await showDock()
  await page.click('#whale-dock .whale-dock-item[data-id="lamp"]')
  await page.waitForFunction(() => !document.querySelector('#whale-panel').hidden, null, { timeout: 3000 })
  check('Dock「房间设置」→ 打开右下角设置面板', true)
  // Esc 关闭面板（interactions 不拦截 Esc；knob 自己监听的）
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => document.querySelector('#whale-panel').hidden, null, { timeout: 2000 })

  await showDock()
  await page.click('#whale-dock .whale-dock-item[data-id="hammock"]')
  await page.waitForFunction(() => window.__WHALE_ROOM__.store && document.querySelector('#whale-toast').textContent.includes('休息'), null, { timeout: 3000 })
  await sleep(500)
  const restState = await frameEval((w) => ({ mode: w.__whale.character.mode, restUntil: w.__whale.embedState().restUntil }))
  check('Dock「休息角」→ 角色去吊床休息（rest 生效）', restState.restUntil > 0, JSON.stringify(restState))

  await showDock()
  await page.click('#whale-dock .whale-dock-item[data-id="portal"]')
  await page.waitForFunction(() => window.__WHALE_ROOM__.store.get().scene === 'sky', null, { timeout: 4000 })
  await page.waitForFunction(() => document.querySelector('#whale-backdrop-frame').contentWindow.__whale.state.sceneId === 'sky' && !document.querySelector('#whale-backdrop-frame').contentWindow.__whale.state.switching, null, { timeout: 8000 })
  check('Dock「天空之城」→ 背景切到 sky 场景', true)

  /* ---------- 6. HUD：时钟 + 待办联动 ---------- */
  await sleep(600)
  const hud = await whaleRoom(() => {
    const root = document.querySelector('#whale-hud')
    const time = root.querySelector('.whale-hud-time').textContent
    const sec = root.querySelector('.whale-hud-sec').textContent
    const date = root.querySelector('.whale-hud-date').textContent
    const todos = [...root.querySelectorAll('.whale-hud-todo')].map((b) => ({ text: b.querySelector('.whale-hud-todo-text').textContent, state: b.dataset.state }))
    return { display: getComputedStyle(root).display, time, sec, date, todos, counts: root.querySelector('.whale-hud-counts').textContent }
  })
  check('沉浸模式 HUD 显示时钟（HH:MM + 秒 + 日期）', hud.display !== 'none' && /^\d{2}:\d{2}$/.test(hud.time) && /^\d{2}$/.test(hud.sec) && /月/.test(hud.date), JSON.stringify({ time: hud.time, sec: hud.sec, date: hud.date }))
  check('HUD 展示今日待办（4 项）', hud.todos.length === 4 && hud.todos[0].state === 'doing' && hud.counts.includes('1 进行中'), JSON.stringify(hud.todos))

  const deadline = Date.now() + 2000
  let secChanged = false
  while (Date.now() < deadline) {
    const nowSec = await whaleRoom(() => document.querySelector('.whale-hud-sec').textContent)
    if (nowSec !== hud.sec) { secChanged = true; break }
    await sleep(200)
  }
  check('HUD 时钟随时间走动', secChanged)

  // 点第一条待办（doing → done）
  await page.click('#whale-hud .whale-hud-todo[data-index="0"]')
  await page.waitForFunction(() => document.querySelector('#whale-hud .whale-hud-todo[data-index="0"]').dataset.state === 'done', null, { timeout: 3000 })
  await page.waitForFunction(() => document.querySelector('#whale-backdrop-frame').contentWindow.__whale.state.status.todos[0].state === 'done', null, { timeout: 4000 })
  const afterTodo = await whaleRoom(() => ({
    counts: document.querySelector('.whale-hud-counts').textContent,
    badgeHidden: document.querySelector('#whale-dock .whale-dock-item[data-id="memo"] .whale-dock-badge').hidden,
    stored: window.__WHALE_ROOM__.store.get().todos[0],
  }))
  check('勾选待办 → HUD 计数 / Dock 徽标 / 背景道具状态同步', afterTodo.counts.includes('0 进行中') && afterTodo.counts.includes('2 完成') && afterTodo.badgeHidden === true && afterTodo.stored.state === 'done', JSON.stringify(afterTodo))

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
    veilOpacity: getComputedStyle(document.querySelector('#whale-veil')).opacity,
    alphaOut: document.querySelector('#whale-panel output').textContent,
  }))
  check('滑块调不透明度 60% → token 实时生效（画布 0.6 / 侧栏 0.75）', afterRanges.alpha === 0.6 && afterRanges.frameBg === 'rgba(255, 255, 255, 0.6)' && afterRanges.sidebarBg === 'rgba(249, 250, 251, 0.75)' && afterRanges.alphaOut === '60%', JSON.stringify(afterRanges))
  check('滑块调背景蒙版 20% → #whale-veil 透明度 0.2', afterRanges.veil === 0.2 && afterRanges.veilOpacity === '0.2', JSON.stringify({ veil: afterRanges.veil, opacity: afterRanges.veilOpacity }))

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
  await page.waitForFunction(() => document.querySelector('#whale-backdrop-frame').contentWindow.__whale.world?.byId.get('desk')?.group.visible === false, null, { timeout: 4000 })
  check('「收起沙滩工位」→ 工位道具折叠隐藏', true)
  await page.click('#whale-panel .whale-switch[aria-label="收起沙滩工位"]')
  await page.waitForFunction(() => document.querySelector('#whale-backdrop-frame').contentWindow.__whale.world?.byId.get('desk')?.group.visible === true, null, { timeout: 4000 })
  check('再次点击 → 工位恢复展开', true)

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

  /* ---------- 9. 交互转发：WASD、输入框守卫、点击场景 ---------- */
  // 等角色稳定
  await frameEval((w) => { w.__whale.character.stop(); w.__whale.character.root.position.set(0, 0, 4); })
  await sleep(300)
  const posBefore = await frameEval((w) => ({ x: w.__whale.character.root.position.x, z: w.__whale.character.root.position.z }))
  await page.keyboard.down('w')
  await sleep(800)
  const duringW = await frameEval((w) => ({ keys: w.__whale.embedState().keys, x: w.__whale.character.root.position.x, z: w.__whale.character.root.position.z }))
  await page.keyboard.up('w')
  await sleep(150)
  const afterW = await frameEval((w) => w.__whale.embedState().keys)
  const walkDist = Math.hypot(duringW.x - posBefore.x, duringW.z - posBefore.z)
  check('沉浸模式 WASD → 父页面转发按键，角色移动', duringW.keys.includes('KeyW') && walkDist > 0.15, JSON.stringify({ keys: duringW.keys, dist: +walkDist.toFixed(2) }))
  check('WASD 松开 → 转发 keys-clear 清理按键', afterW.length === 0, JSON.stringify(afterW))

  // 输入框里打字不触发
  await page.click('[data-composer-input]')
  await page.keyboard.down('w')
  await sleep(300)
  const typingKeys = await frameEval((w) => w.__whale.embedState().keys)
  await page.keyboard.up('w')
  check('输入框（contenteditable）内按 W 不触发角色移动', typingKeys.length === 0, JSON.stringify(typingKeys))
  await page.evaluate(() => { document.activeElement?.blur() })

  // 点击非交互区域：先把角色摆好，点一个投影到主界面空白处的落点
  const clickPoint = await page.evaluate(() => {
    const f = document.querySelector('#whale-backdrop-frame')
    const w = f.contentWindow
    const THREE = w.__whale.THREE
    const cam = w.__whale.camera
    const pos = w.__whale.character.root.position
    const candidates = [
      [pos.x + 2.2, 0, pos.z - 1.2],
      [pos.x - 2.4, 0, pos.z - 0.8],
      [pos.x + 1.8, 0, pos.z + 1.6],
      [pos.x - 1.6, 0, pos.z + 1.8],
      [pos.x, 0, pos.z + 2.4],
    ]
    for (const [x, y, z] of candidates) {
      const v = new THREE.Vector3(x, y, z).project(cam)
      const sx = (v.x * 0.5 + 0.5) * innerWidth
      const sy = (-v.y * 0.5 + 0.5) * innerHeight
      if (sx < 120 || sx > innerWidth - 320 || sy < 140 || sy > innerHeight - 180) continue
      const el = document.elementFromPoint(sx, sy)
      if (!el || el.closest('#whale-room-ui')) continue
      if (el.closest('button, a, input, textarea, select, label, [contenteditable="true"], [role="dialog"], [aria-modal="true"], [data-slot="conversation.session.header"], [data-composer-seat], .mP3x-q_sidebarCol')) continue
      return { sx, sy, target: el.className || el.tagName, world: { x, z } }
    }
    return null
  })
  if (clickPoint) {
    await frameEval((w, p) => { w.__whale.character.stop(); w.__whale.character.root.position.set(0, 0, 4); }, clickPoint)
    await page.mouse.click(clickPoint.sx, clickPoint.sy)
    await sleep(450)
    const afterClick = await frameEval((w) => ({ mode: w.__whale.character.mode, x: w.__whale.character.root.position.x, z: w.__whale.character.root.position.z }))
    const dist = Math.hypot(afterClick.x - 0, afterClick.z - 4)
    check('点击非交互区域 → 坐标转发给背景，角色走过去', afterClick.mode === 'walk' || dist > 0.15, JSON.stringify({ point: clickPoint, afterClick, dist: +dist.toFixed(2) }))
  } else {
    check('点击非交互区域 → 坐标转发给背景，角色走过去', false, '找不到合适的空白落点')
  }

  // 原生模态打开时点击不转发（点打开的模态外面不会让角色走动）
  await frameEval((w) => { w.__whale.character.stop() })
  await sleep(150)
  const modalPosBefore = await frameEval((w) => ({ x: w.__whale.character.root.position.x, z: w.__whale.character.root.position.z }))
  await page.evaluate(() => window.__MOCK_DSH__.openDialog('guard'))
  await sleep(100)
  const modalState = await whaleRoom(() => !!document.querySelector('[data-mock-dialog="guard"]'))
  await page.mouse.click(60, 60)
  await sleep(350)
  const modalAfter = await frameEval((w) => ({ mode: w.__whale.character.mode, x: w.__whale.character.root.position.x, z: w.__whale.character.root.position.z }))
  const modalMoved = Math.hypot(modalAfter.x - modalPosBefore.x, modalAfter.z - modalPosBefore.z)
  check('原生模态（dialog）打开时拦截交互转发', modalState && modalAfter.mode !== 'walk' && modalMoved < 0.05, JSON.stringify({ modalState, modalAfter, modalMoved: +modalMoved.toFixed(2) }))
  await page.click('#dsh-dialog-close')

  /* ---------- 10. 切到背景模式（skin） ---------- */
  await page.click('#whale-knob')
  await page.waitForFunction(() => !document.querySelector('#whale-panel').hidden, null, { timeout: 2000 })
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
    }
  })
  check('背景模式：Dock / HUD 隐藏，只留右下角浮钮', skin.dockDisplay === 'none' && skin.hudDisplay === 'none' && skin.knobDisplay !== 'none', JSON.stringify(skin))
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

  /* ---------- 12. 偏好持久化：清空 localStorage 刷新后从 Host /prefs 恢复 ---------- */
  await sleep(800)
  const persisted = existsSync(prefsFile) ? JSON.parse(readFileSync(prefsFile, 'utf8')) : {}
  check(
    '偏好落盘到 $DSH_HOME/dsh-whale-room-prefs.json',
    persisted.mode === 'immersive' && persisted.scene === 'island' && persisted.surfaceAlpha === 0.6 && persisted.veil === 0.2 && persisted.paused === false && persisted.officeOpen === true && persisted.dockExpanded === true && persisted.todos?.[0]?.state === 'done',
    JSON.stringify(persisted),
  )
  const prefsRoute = await page.evaluate(async () => (await fetch('/plugins/dsh-whale-room/prefs', { cache: 'no-store' })).json())
  check('GET /plugins/dsh-whale-room/prefs 返回同一份偏好', prefsRoute.ok === true && prefsRoute.prefs.surfaceAlpha === 0.6 && prefsRoute.prefs.scene === 'island')

  await page.evaluate(() => { try { localStorage.clear() } catch {} })
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => window.__WHALE_ROOM__ && window.__WHALE_ROOM__.store.get().surfaceAlpha === 0.6 && window.__WHALE_ROOM__.store.get().veil === 0.2, null, { timeout: 15000 })
  await page.waitForFunction(() => document.querySelectorAll('#whale-dock .whale-dock-item').length === 12, null, { timeout: 8000 })
  const restored = await whaleRoom(() => {
    const p = window.__WHALE_ROOM__.store.get()
    return {
      mode: p.mode, scene: p.scene, surfaceAlpha: p.surfaceAlpha, veil: p.veil, dockExpanded: p.dockExpanded, todo0: p.todos[0].state,
      dockExpandedDom: document.querySelector('#whale-dock').dataset.expanded,
      hudCounts: document.querySelector('.whale-hud-counts').textContent,
      frameBg: getComputedStyle(document.querySelector('.mP3x-q_frame')).backgroundColor,
    }
  })
  check('清空 localStorage 刷新后：从 Host /prefs 恢复模式/透明度/蒙版/待办/Dock 展开', restored.mode === 'immersive' && restored.scene === 'island' && restored.surfaceAlpha === 0.6 && restored.veil === 0.2 && restored.dockExpanded === true && restored.todo0 === 'done' && restored.dockExpandedDom === 'true' && restored.hudCounts.includes('2 完成') && restored.frameBg === 'rgba(255, 255, 255, 0.6)', JSON.stringify(restored))

  await page.waitForFunction(() => {
    const f = document.querySelector('#whale-backdrop-frame')
    return f && f.contentDocument?.body?.dataset?.ready === 'true'
  }, null, { timeout: 60000 })
  await sleep(500)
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