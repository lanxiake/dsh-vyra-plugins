/**
 * dsh-whale-room — Bundle client（v3：DSH 原生功能桥）。
 *
 * v3 起客户端不再渲染任何全屏浮层：背景层与浮窗由 Host 通过
 * `webserver/index-inject` 注入的运行时（runtime/entries/main.js）负责。
 * 这里只做一件事：把 DSH 原生客户端服务包装成 `window.__DSH_WHALE_ROOM_BRIDGE__`，
 * 让宿主层 Dock 的「对话 / 新会话 / 历史会话 / 任务便签 / 子 Agent / 已装插件 /
 * 插件市场 / 设置」能调用真正的 DSH 功能：
 *
 *   · 对话      → layout.selectPanel(null) + 聚焦 composer 输入框
 *   · 新会话    → uiWorkspace.startSession()（回退：原生按钮 / session.new 快捷键）
 *   · 历史会话  → 展开侧栏（layout.toggleSidebar / 原生按钮）
 *   · 任务便签  → layout.selectPanel('schedules')（自动化任务面板）
 *   · 子 Agent  → 切回对话 + 点会话头部的子智能体目录按钮
 *   · 已装插件  → pluginNavigation.openList()
 *   · 插件市场  → openList() 后切到「发现」标签页
 *   · 设置      → shortcuts.registry.invoke('settings.open')（回退：原生设置按钮）
 *
 * 服务全部用 `ctx.get()` 按需取，不参与激活顺序（某版本缺服务时动作返回
 * `{ ok:false, reason }`，浮层只提示不崩）。本文件由 `scripts/build-client.mjs`
 * 原样包上文件头后输出为根目录的 `client.js`，不要直接改 `client.js`。
 */
window.__ModuleLoader__.load({
  id: 'dsh-whale-room',
  factory: () => {
    const module = { exports: {} }
    const exports = module.exports

    /* ------------------------------------------------------------ 常量 */

    const PLUGIN_ID = 'dsh-whale-room'
    const BRIDGE_GLOBAL = '__DSH_WHALE_ROOM_BRIDGE__'
    const BRIDGE_VERSION = 1
    const BRIDGE_READY_EVENT = 'whale-room:bridge-ready'
    const CONFIG_URL = '/plugins/dsh-whale-room/config'
    const PROTOTYPE_URL = '/plugins/dsh-whale-room/prototype/index.html'

    const DISCOVER_TAB_RE = /发现|discover|発見|descubrir|découvr|entdeck/i
    const SUBAGENT_TRIGGER_SELECTORS = [
      '[data-slot="conversation.session.header.actions"] button[aria-haspopup="dialog"]',
      '[data-slot="conversation.session.header"] button[aria-haspopup="dialog"]',
      '[data-conversation-region="header"] button[aria-haspopup="dialog"]',
      'button[aria-label*="子智能体"]',
      'button[aria-label*="子 Agent"]',
      'button[aria-label*="subagent" i]',
    ]
    const SETTINGS_TRIGGER_SELECTORS = [
      '[data-slot="sidebar.settings"] button[aria-haspopup="dialog"]',
      'button[aria-label="设置"][aria-haspopup="dialog"]',
      'button[aria-label="Settings"][aria-haspopup="dialog"]',
    ]
    const NEW_SESSION_SELECTORS = [
      '[class*="_newSession"]',
      '[aria-label="新建会话"]',
      '[aria-label="New chat"]',
      '[aria-label="New session"]',
    ]

    /* ------------------------------------------------------------ 小工具 */

    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
    const nextFrame = () =>
      new Promise((resolve) => {
        if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => resolve())
        else setTimeout(resolve, 16)
      })

    function getService(ctx, name) {
      try {
        if (ctx && typeof ctx.get === 'function') {
          const svc = ctx.get(name)
          if (svc !== undefined && svc !== null) return svc
        }
      } catch { /* 服务不可用按缺失处理 */ }
      return null
    }

    function isVisible(node) {
      if (!(node instanceof Element)) return false
      if (typeof node.getClientRects !== 'function') return true
      return node.getClientRects().length > 0
    }

    /** 轮询等待原生 DOM 出现（React 切换面板后的异步渲染），超时返回 null */
    async function waitFor(getter, timeoutMs = 600, stepMs = 40) {
      const deadline = Date.now() + timeoutMs
      for (;;) {
        const found = getter()
        if (found) return found
        if (Date.now() >= deadline) return null
        await wait(stepMs)
      }
    }

    function findComposer() {
      return firstVisible([
        '[data-composer-input][contenteditable="true"]',
        '[data-composer-seat] [role="textbox"]',
        '[data-composer-seat] textarea',
        '[data-composer-input]',
      ])
    }

    function firstVisible(selectors, root = document) {
      for (const selector of selectors) {
        let nodes
        try { nodes = root.querySelectorAll(selector) } catch { continue }
        for (const node of nodes) {
          if (node.closest?.('#whale-room-ui')) continue
          if (isVisible(node)) return node
        }
      }
      return null
    }

    /* ------------------------------------------------------------ 侧栏 */

    /**
     * true=已收起，false=展开中，null=侧栏 DOM 尚未挂载（等布局渲染完再判断）。
     * 兼容多版本 DSH：
     *   1) 旧版/新版在 frame 上带 [data-sidebar-collapsed]；
     *   2) 新版真实 DSH（0.2.2）用 frame 内联变量 `--dsh-windows-sidebar-width: 0px`，按钮 aria-label 变「打开侧边栏」；
     *   3) 兜底：toggle 按钮文案 / frame grid 第一列 0px。
     */
    function isSidebarCollapsed() {
      if (document.querySelector('[data-sidebar-collapsed]')) return true
      const frame = document.querySelector('[class*="_frame"]')
      const widthVar = frame?.style?.getPropertyValue?.('--dsh-windows-sidebar-width')
      if (widthVar != null && String(widthVar).trim() !== '') {
        const px = parseFloat(widthVar)
        if (Number.isFinite(px)) return px <= 0
      }
      const toggle = document.querySelector('[data-sidebar-toggle]')
      const label = toggle?.getAttribute?.('aria-label') || ''
      if (label && /(侧边栏|sidebar)/i.test(label)) {
        if (/(打开|展开|open|show|expand)/i.test(label)) return true
        if (/(收起|关闭|collapse|hide|close)/i.test(label)) return false
      }
      if (frame && typeof getComputedStyle === 'function') {
        try {
          const firstTrack = (getComputedStyle(frame).gridTemplateColumns || '').trim().split(/\s+/)[0]
          if (firstTrack && /^0(px)?$/.test(firstTrack)) return true
        } catch { /* ignore */ }
      }
      if (document.querySelector('[class*="_sidebarCol"], [data-sidebar-toggle], [data-sidebar-opener], [data-slot="sidebar.settings"]')) {
        return false
      }
      return null
    }

    function toggleSidebar(ctx) {
      const layout = getService(ctx, 'layout')
      if (layout && typeof layout.toggleSidebar === 'function') {
        try {
          layout.toggleSidebar()
          return { ok: true, via: 'layout' }
        } catch (error) {
          // 继续走 DOM 回退
          console.warn('[dsh-whale-room] layout.toggleSidebar failed:', error)
        }
      }
      const button = firstVisible(['[data-sidebar-toggle]', '[data-sidebar-opener]'])
      if (button) {
        button.click()
        return { ok: true, via: 'dom' }
      }
      return { ok: false, reason: 'sidebar-control-missing' }
    }

    function setSidebarOpen(ctx, open) {
      const collapsed = isSidebarCollapsed()
      if (collapsed !== null && collapsed === !open) return { ok: true, changed: false }
      return toggleSidebar(ctx)
    }

    /* ------------------------------------------------------------ 原生浮层（全局面板 / 右栏） */

    /** 当前全局面板 id（对话主视图为 null）；layout 服务不可用时回退 DOM `data-global-panel`。 */
    function readActivePanel(ctx) {
      const layout = getService(ctx, 'layout')
      try {
        const snap = layout && layout.panelInfo && typeof layout.panelInfo.getSnapshot === 'function'
          ? layout.panelInfo.getSnapshot()
          : null
        if (snap && Object.hasOwn(snap, 'activePanelId')) return snap.activePanelId ?? null
      } catch { /* 回退 DOM */ }
      return document.querySelector('[class*="_mainPanel"][data-global-panel]') ? true : null
    }

    /** 右栏是否展开：frame 未带 data-rightbar-collapsed 且右栏列有宽度。 */
    function isRightbarOpen() {
      const frame = document.querySelector('[class*="_frame"]')
      if (!frame) return false
      if (frame.hasAttribute('data-rightbar-collapsed')) return false
      const col = frame.querySelector('[data-rightbar-col], [class*="_rightbarCol"]')
      if (!col) return false
      if (typeof col.getBoundingClientRect === 'function') {
        const rect = col.getBoundingClientRect()
        if (rect && rect.width === 0) return false
      }
      return true
    }

    function closePanel(ctx) {
      const layout = getService(ctx, 'layout')
      if (!layout || typeof layout.selectPanel !== 'function') return { ok: false, reason: 'layout-missing' }
      try {
        layout.selectPanel(null)
        return { ok: true, via: 'layout', closed: 'panel' }
      } catch (error) {
        return { ok: false, reason: String(error?.message ?? error) }
      }
    }

    function closeRightbar(ctx) {
      const layout = getService(ctx, 'layout')
      if (layout && typeof layout.closeRightbar === 'function') {
        try {
          layout.closeRightbar()
          return { ok: true, via: 'layout', closed: 'rightbar' }
        } catch (error) {
          console.warn('[dsh-whale-room] layout.closeRightbar failed:', error)
        }
      }
      const button = firstVisible([
        '[class*="_rightbarCol"] button[aria-label*="关闭"]',
        '[class*="_rightbarCol"] button[aria-label*="Close" i]',
      ])
      if (button) {
        button.click()
        return { ok: true, via: 'dom', closed: 'rightbar' }
      }
      return { ok: false, reason: 'rightbar-control-missing' }
    }

    function getOverlayState(ctx) {
      const panel = readActivePanel(ctx)
      return {
        ok: true,
        panel: typeof panel === 'string' ? panel : panel ? 'global' : null,
        hasPanel: panel !== null && panel !== undefined && panel !== false,
        rightbarOpen: isRightbarOpen(),
        sidebarCollapsed: isSidebarCollapsed(),
      }
    }

    /* ------------------------------------------------------------ 快捷键 */

    /** 通过 shortcuts 服务的注册表直接触发命令（如 settings.open / session.new）。 */
    function invokeShortcut(ctx, id, context = {}) {
      const shortcuts = getService(ctx, 'shortcuts')
      const registry = shortcuts && shortcuts.registry
      if (!registry || typeof registry.invoke !== 'function') return null
      const known =
        (registry.commands && typeof registry.commands.get === 'function' && registry.commands.get(id)) ||
        (registry.fixedCommands && typeof registry.fixedCommands.get === 'function' && registry.fixedCommands.get(id))
      if (!known) return null
      try {
        registry.invoke(id, { modal: null, region: 'page', ...context })
        return { ok: true, via: 'shortcut', id }
      } catch (error) {
        console.warn(`[dsh-whale-room] shortcut "${id}" failed:`, error)
        return null
      }
    }

    /* ------------------------------------------------------------ 原生动作 */

    async function chat(ctx) {
      const layout = getService(ctx, 'layout')
      if (!layout || typeof layout.selectPanel !== 'function') return { ok: false, reason: 'layout-missing' }
      try {
        layout.selectPanel(null)
      } catch (error) {
        return { ok: false, reason: String(error?.message ?? error) }
      }
      await nextFrame()
      const input = await waitFor(findComposer, 700)
      if (input) {
        try { input.focus() } catch { /* ignore */ }
      }
      return { ok: true, via: 'layout', focused: !!input }
    }

    async function newSession(ctx) {
      const workspace = getService(ctx, 'uiWorkspace')
      if (workspace && typeof workspace.startSession === 'function') {
        try {
          await workspace.startSession()
          return { ok: true, via: 'uiWorkspace' }
        } catch (error) {
          console.warn('[dsh-whale-room] uiWorkspace.startSession failed:', error)
        }
      }
      const button = firstVisible(NEW_SESSION_SELECTORS)
      if (button) {
        button.click()
        return { ok: true, via: 'dom' }
      }
      const viaShortcut = invokeShortcut(ctx, 'session.new')
      if (viaShortcut) return viaShortcut
      return { ok: false, reason: 'new-session-entry-missing' }
    }

    function openTasks(ctx) {
      const layout = getService(ctx, 'layout')
      if (layout && typeof layout.selectPanel === 'function') {
        try {
          layout.selectPanel('schedules')
          return { ok: true, via: 'layout', panel: 'schedules' }
        } catch (error) {
          console.warn('[dsh-whale-room] layout.selectPanel(schedules) failed, fallback to DOM:', error)
        }
      }
      const trigger = firstVisible([
        '[data-slot="sidebar"] button[aria-label="自动化任务"]',
        'button[aria-label="自动化任务"]',
        'button[aria-label="任务便签"]',
        'button[aria-label*="定时任务"]',
        'button[aria-label*="Schedules" i]',
        'button[aria-label*="Automations" i]',
      ])
      if (trigger) {
        trigger.click()
        return { ok: true, via: 'dom', panel: 'schedules' }
      }
      return { ok: false, reason: layout ? 'schedules-panel-failed' : 'layout-missing' }
    }

    function openPlugins(ctx) {
      const navigation = getService(ctx, 'pluginNavigation')
      if (navigation && typeof navigation.openList === 'function') {
        try {
          navigation.openList()
          return { ok: true, via: 'pluginNavigation' }
        } catch (error) {
          console.warn('[dsh-whale-room] pluginNavigation.openList failed:', error)
        }
      }
      const layout = getService(ctx, 'layout')
      if (layout && typeof layout.selectPanel === 'function') {
        try {
          layout.selectPanel('plugins')
          return { ok: true, via: 'layout', panel: 'plugins' }
        } catch (error) {
          return { ok: false, reason: String(error?.message ?? error) }
        }
      }
      return { ok: false, reason: 'plugin-manager-missing' }
    }

    function findDiscoverTab() {
      const tabs = Array.from(document.querySelectorAll('[role="tab"]')).filter(
        (tab) => isVisible(tab) && !tab.closest?.('#whale-room-ui') && !tab.closest?.('[class*="_sidebarCol"]'),
      )
      if (tabs.length === 0) return null
      const byAttr = tabs.find((tab) =>
        /discover/i.test(`${tab.id || ''} ${tab.getAttribute('aria-controls') || ''} ${tab.getAttribute('data-value') || ''}`),
      )
      if (byAttr) return byAttr
      const byText = tabs.find((tab) => DISCOVER_TAB_RE.test(tab.textContent || ''))
      if (byText) return byText
      return tabs.length >= 2 ? tabs[1] : null
    }

    async function openPluginMarket(ctx) {
      const opened = openPlugins(ctx)
      if (!opened.ok) return opened
      await nextFrame()
      const tab = await waitFor(findDiscoverTab, 1200)
      if (!tab) return { ok: false, reason: 'discover-tab-missing' }
      tab.click()
      return { ok: true, via: 'tab' }
    }

    function findSubagentTrigger() {
      return firstVisible(SUBAGENT_TRIGGER_SELECTORS)
    }

    async function openSubagents(ctx) {
      const layout = getService(ctx, 'layout')
      if (layout && typeof layout.selectPanel === 'function') {
        try { layout.selectPanel(null) } catch { /* 已经在对话页也可以 */ }
      }
      await nextFrame()
      const trigger = await waitFor(findSubagentTrigger, 900)
      if (!trigger) return { ok: false, reason: 'subagent-trigger-missing' }
      trigger.click()
      return { ok: true, via: 'dom' }
    }

    function openSettings(ctx) {
      const viaShortcut = invokeShortcut(ctx, 'settings.open')
      if (viaShortcut) return viaShortcut
      const trigger = firstVisible(SETTINGS_TRIGGER_SELECTORS)
      if (trigger) {
        trigger.click()
        return { ok: true, via: 'dom' }
      }
      return { ok: false, reason: 'settings-entry-missing' }
    }

    /* ------------------------------------------------------------ 桥对象 */

    function createBridge(ctx) {
      const actions = {
        getSidebarCollapsed: () => ({ ok: true, collapsed: isSidebarCollapsed() }),
        toggleSidebar: () => toggleSidebar(ctx),
        setSidebarOpen: (open) => setSidebarOpen(ctx, !!open),
        openSidebar: () => setSidebarOpen(ctx, true),
        closePanel: () => closePanel(ctx),
        closeRightbar: () => closeRightbar(ctx),
        getOverlayState: () => getOverlayState(ctx),
        chat: () => chat(ctx),
        newSession: () => newSession(ctx),
        tasks: () => openTasks(ctx),
        subagents: () => openSubagents(ctx),
        plugins: () => openPlugins(ctx),
        pluginMarket: () => openPluginMarket(ctx),
        settings: () => openSettings(ctx),
        invokeShortcut: (id) => invokeShortcut(ctx, id) || { ok: false, reason: 'shortcut-missing' },
      }
      return { version: BRIDGE_VERSION, pluginId: PLUGIN_ID, actions }
    }

    /* ------------------------------------------------------------ apply */

    function apply(ctx) {
      let bridge
      try {
        bridge = createBridge(ctx)
      } catch (error) {
        console.warn('[dsh-whale-room] bridge init failed:', error)
        return null
      }

      globalThis[BRIDGE_GLOBAL] = bridge
      try {
        window.dispatchEvent(new CustomEvent(BRIDGE_READY_EVENT, { detail: { version: BRIDGE_VERSION } }))
      } catch { /* ignore */ }

      try {
        if (ctx && typeof ctx.effect === 'function') {
          ctx.effect(() => () => {
            if (globalThis[BRIDGE_GLOBAL] === bridge) delete globalThis[BRIDGE_GLOBAL]
          }, 'whale-room: bridge')
        }
      } catch { /* ignore */ }

      return bridge
    }

    exports.apply = apply
    exports.inject = []
    exports.__test = {
      PLUGIN_ID,
      BRIDGE_GLOBAL,
      BRIDGE_VERSION,
      BRIDGE_READY_EVENT,
      CONFIG_URL,
      PROTOTYPE_URL,
      SUBAGENT_TRIGGER_SELECTORS,
      SETTINGS_TRIGGER_SELECTORS,
      NEW_SESSION_SELECTORS,
      getService,
      isSidebarCollapsed,
      readActivePanel,
      isRightbarOpen,
      findDiscoverTab,
      findSubagentTrigger,
      createBridge,
    }
    return module.exports
  },
})