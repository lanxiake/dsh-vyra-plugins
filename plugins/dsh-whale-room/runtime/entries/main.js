/**
 * dsh-whale-room — 宿主层运行时入口（由注入的 boot.js 以 ES module 加载）。
 *
 * 职责：把鲸屋 3D 原型作为 DSH 的固定背景（z-index:-1），并在其上叠加：
 *   · 背景模式（skin）：只做透明化 + 右下角小浮钮，DSH 原生界面完全保留；
 *   · 沉浸模式（immersive）：底部 Dock（原生菜单在前、自有场景在后，自动收起/展开多排）、
 *     右上角时钟 + 待办 HUD、右下角小浮钮（房间设置）、WASD / 点击场景转发；
 *     DSH 原生侧栏默认收起，可通过 Dock「历史会话」或原生按钮再打开。
 */
import { DEFAULT_PREFS, DOCK_ITEMS, SCENE_IDS, SCENE_OPTIONS } from '../constants.js'
import { createStore, prefsToStatus } from '../state.js'
import { createBridge } from '../bridge.js'
import { createBackdrop } from '../backdrop.js'
import { createDock } from '../dock.js'
import { createHud } from '../hud.js'
import { createKnob } from '../knob.js'
import { setupInteractions } from '../interactions.js'
import { createToast, el, loadDockIcons } from '../ui.js'

const boot = globalThis.__DSH_WHALE_ROOM_BOOT__ || {}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function whenBodyReady() {
  if (document.body) return
  await new Promise((resolve) => {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', resolve, { once: true })
    else resolve()
  })
}

async function start() {
  if (boot.enabled === false) return
  if (globalThis.__WHALE_ROOM__) return
  await whenBodyReady()

  const html = document.documentElement
  const store = createStore({ boot })
  const bridge = createBridge()
  const icons = await loadDockIcons()

  let lastPrefs = store.get()

  /* ---------- 视觉偏好写入 CSS 变量 ---------- */

  const applyVisualPrefs = (prefs) => {
    const alpha = prefs.surfaceAlpha
    const round2 = (n) => Math.round(n * 100) / 100
    html.setAttribute('data-whale-room', 'on')
    html.dataset.whaleRoomMode = prefs.mode
    html.dataset.whaleHud = prefs.hudVisible === false ? 'off' : 'on'
    html.dataset.whaleSceneOnly = prefs.sceneOnly ? 'on' : 'off'
    html.style.setProperty('--whale-surface-alpha', String(alpha))
    html.style.setProperty('--whale-sidebar-alpha', String(Math.min(1, round2(alpha + 0.1))))
    html.style.setProperty('--whale-glass-alpha', String(Math.min(1, round2(alpha + 0.2))))
    html.style.setProperty('--whale-glass-strong-alpha', String(Math.min(1, round2(alpha + 0.3))))
    html.style.setProperty('--whale-veil-alpha', String(prefs.veil))
  }

  /* ---------- 浮窗 DOM ---------- */

  const uiRoot = el('div', { id: 'whale-room-ui' })
  const toastNode = el('div', { id: 'whale-toast', role: 'status', 'aria-live': 'polite' })
  const toast = createToast(toastNode)
  const sceneExitBtn = el(
    'button',
    {
      type: 'button',
      id: 'whale-scene-exit',
      class: 'whale-glass',
      title: '返回工作界面',
      'aria-label': '返回工作界面',
      onClick: () => setSceneOnly(false),
    },
    [
      el('span', {
        class: 'whale-scene-exit-ico',
        'aria-hidden': 'true',
        html:
          '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' +
          '<path d="M2.4 10c2.1-3.4 4.6-5 7.6-5s5.5 1.6 7.6 5c-2.1 3.4-4.6 5-7.6 5s-5.5-1.6-7.6-5z"/>' +
          '<circle cx="10" cy="10" r="2.1"/></svg>',
      }),
      el('span', { text: '返回工作界面' }),
    ],
  )

  let hud = null
  let dock = null
  let knob = null
  let backdrop = null
  let interactions = null
  let destroyed = false

  /* ---------- 侧栏协同（沉浸默认收起；切回背景模式时按需恢复） ---------- */

  let collapsedByUs = false
  let sidebarEpoch = 0

  const isCollapsedInDom = () => document.querySelector('[data-sidebar-collapsed]') !== null

  const scheduleSidebarSync = () => {
    const epoch = ++sidebarEpoch
    const run = async () => {
      const mode = store.get().mode
      if (mode === 'immersive') {
        for (let attempt = 0; attempt < 24 && !destroyed; attempt++) {
          if (epoch !== sidebarEpoch || store.get().mode !== 'immersive') return
          const res = await bridge.call('getSidebarCollapsed')
          if (epoch !== sidebarEpoch || store.get().mode !== 'immersive') return
          if (res?.ok && typeof res.collapsed === 'boolean') {
            if (!res.collapsed) {
              const toggled = await bridge.call('toggleSidebar')
              if (epoch === sidebarEpoch && toggled?.ok) collapsedByUs = true
            }
            return
          }
          await wait(250)
        }
        return
      }
      // 背景模式：如果我们隐藏过侧栏、且它现在还收着，就恢复展开
      if (!collapsedByUs) return
      const res = await bridge.call('getSidebarCollapsed')
      if (epoch !== sidebarEpoch) return
      if (res?.ok && res.collapsed === true) await bridge.call('setSidebarOpen', true)
      collapsedByUs = false
    }
    void run()
  }

  /* ---------- 顶部 HUD ---------- */

  hud = createHud({
    onToggleTodo: (index) => {
      const prefs = store.get()
      const todos = prefs.todos.map((t, i) => (i === index ? { ...t, state: t.state === 'done' ? 'todo' : 'done' } : t))
      const next = store.patch({ todos })
      toast.show(`待办已更新：${next.todos[index]?.text ?? ''}`)
    },
  })

  /* ---------- 底部 Dock ---------- */

  const focusProp = (item) => {
    if (!item.propId) return
    backdrop?.prop(item.propId)
  }

  /** 原生「面板类」菜单项：再次点击可关闭已打开的全局面板 / 右栏。 */
  const PANEL_TOGGLE_ITEMS = new Set(['memo', 'fishtank', 'pegboard', 'cart'])
  let lastNativeId = null

  const setSceneOnly = (enabled, { silent = false } = {}) => {
    const next = !!enabled
    if (store.get().sceneOnly === next) return
    if (next) {
      knob.close()
      lastNativeId = null
      const active = document.activeElement
      if (active instanceof HTMLElement && !uiRoot.contains(active)) active.blur()
    }
    store.patch({ sceneOnly: next }, { persist: false })
    if (silent) return
    if (next) toast.show('已隐去工作界面 · 点顶部胶囊或 Dock「返回界面」恢复', 2400)
    else toast.show('已返回工作界面', 1400)
  }

  const setCameraMode = (mode) => {
    if (mode !== 'fixed' && mode !== 'follow') return
    store.patch({ cameraMode: mode, cameraAutoFollow: false })
    toast.show(mode === 'follow' ? '镜头：跟随人物' : '镜头：固定机位')
  }

  const closeNativeOverlay = async (item, state) => {
    if (!state?.ok) return null
    if (item.id === 'fishtank') {
      if (lastNativeId !== 'fishtank' || !state.rightbarOpen) return null
      const res = await bridge.call('closeRightbar')
      if (res?.ok) {
        lastNativeId = null
        toast.show('已关闭：子 Agent')
        return res
      }
      return null
    }
    if (!PANEL_TOGGLE_ITEMS.has(item.id)) return null
    if (lastNativeId !== item.id || !state.hasPanel) return null
    const res = await bridge.call('closePanel')
    if (res?.ok) {
      lastNativeId = null
      toast.show(`已关闭：${item.label}`)
      return res
    }
    return null
  }

  const runNative = async (item) => {
    if (store.get().sceneOnly) setSceneOnly(false, { silent: true })
    if (PANEL_TOGGLE_ITEMS.has(item.id)) {
      const state = await bridge.call('getOverlayState')
      const closed = await closeNativeOverlay(item, state)
      if (closed) return closed
    }
    const pending = bridge.call(item.action === 'sidebar' ? 'openSidebar' : item.action)
    focusProp(item)
    const result = await pending
    if (item.action === 'sidebar' && result?.ok) collapsedByUs = false
    if (result?.ok === false) {
      toast.show(`${item.label}：当前 DSH 版本暂时不可用`)
    } else if (PANEL_TOGGLE_ITEMS.has(item.id)) {
      lastNativeId = item.id
    } else if (item.id === 'desk') {
      lastNativeId = null
    }
    return result
  }

  const setScene = (scene) => {
    if (!SCENE_IDS.has(scene)) return
    const label = SCENE_OPTIONS.find((s) => s.id === scene)?.label ?? scene
    if (store.get().scene === scene) {
      toast.show(`当前场景：${label}`)
      return
    }
    store.patch({ scene })
    toast.show(`已切换到：${label}`)
  }

  const setMode = (mode) => {
    if (mode !== 'immersive' && mode !== 'skin') return
    if (store.get().mode === mode) return
    store.patch({ mode })
  }

  const handleDockSelect = (item) => {
    if (item.action === 'roomSettings') {
      knob.open()
      focusProp(item)
      return
    }
    if (item.action === 'rest') {
      focusProp(item)
      backdrop.rest()
      toast.show('大肥鱼去吊床那里休息啦')
      return
    }
    if (item.action === 'scene') {
      setScene(item.scene)
      return
    }
    if (item.action === 'sceneOnly') {
      setSceneOnly(!store.get().sceneOnly)
      return
    }
    void runNative(item)
  }

  dock = createDock({
    icons,
    prefs: store.get(),
    onSelect: handleDockSelect,
    onToggleExpand: () => store.patch({ dockExpanded: !store.get().dockExpanded }),
  })

  /* ---------- 右下角小浮钮 + 房间设置 ---------- */

  knob = createKnob({
    prefs: store.get(),
    handlers: {
      onMode: setMode,
      onScene: setScene,
      onAlpha: (value) => store.patch({ surfaceAlpha: value }),
      onVeil: (value) => store.patch({ veil: value }),
      onPause: (paused) => store.patch({ paused }),
      onOffice: (open) => store.patch({ officeOpen: open }),
      onCamera: setCameraMode,
      onHudVisible: (visible) => store.patch({ hudVisible: !!visible }),
      onSceneOnly: (enabled) => setSceneOnly(enabled),
    },
  })

  uiRoot.append(sceneExitBtn, hud.el, dock.el, knob.el, toastNode)
  document.body.appendChild(uiRoot)

  /* ---------- 背景层 ---------- */

  const pushBadges = (prefs) => {
    const status = prefsToStatus(prefs)
    const agentsRunning = status.agents.filter((a) => a.state === 'running').length
    dock.setBadges({ agentsRunning, tasksDoing: status.tasks.doing })
  }

  backdrop = createBackdrop({
    boot,
    initialPrefs: store.get(),
    onFrameReady: () => {
      backdrop.pushAll(store.get())
      backdrop.resetCamera()
    },
    onFrameScene: (scene) => {
      if (store.get().scene !== scene) store.patch({ scene })
    },
    onFrameCamera: (msg) => {
      // 原型里用户操作人物（WASD / 点场景 / 点角色）后自动进入跟随：记成瞬态，不覆盖手动偏好
      if (msg?.mode === 'follow' && msg.auto && !store.get().cameraAutoFollow) {
        if (store.get().cameraMode === 'follow') return
        store.patch({ cameraAutoFollow: true }, { persist: false })
      }
    },
  })

  /* ---------- 交互转发 ---------- */

  interactions = setupInteractions({
    isActive: () => store.get().mode === 'immersive' || store.get().sceneOnly,
    backdrop,
  })

  const onVisibilityChange = () => backdrop.syncPause(store.get())
  document.addEventListener('visibilitychange', onVisibilityChange)

  const onPageHide = () => store.flushOnPageHide()
  window.addEventListener('pagehide', onPageHide)

  // 用户在沉浸模式里自己把侧栏点开（不经过 Dock）时，不再认为是我们收起的
  let sidebarObserver = null
  try {
    sidebarObserver = new MutationObserver(() => {
      if (store.get().mode === 'immersive' && collapsedByUs && !isCollapsedInDom()) collapsedByUs = false
    })
    sidebarObserver.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['data-sidebar-collapsed'] })
  } catch {
    sidebarObserver = null
  }

  /* ---------- 状态同步 ---------- */

  const onStoreChange = (next) => {
    const prev = lastPrefs
    lastPrefs = next
    applyVisualPrefs(next)

    if (next.mode !== prev.mode) {
      html.dataset.whaleRoomMode = next.mode
      if (next.mode !== 'immersive') {
        interactions.releaseKeys()
        backdrop.clearKeys()
      }
      backdrop.syncMode(next)
      scheduleSidebarSync()
    }
    if (next.scene !== prev.scene) backdrop.syncScene(next.scene)
    if (next.cameraMode !== prev.cameraMode || next.cameraAutoFollow !== prev.cameraAutoFollow) {
      backdrop.syncCamera(next)
    }
    if (next.officeOpen !== prev.officeOpen) backdrop.syncOffice(next)
    if (next.paused !== prev.paused) backdrop.syncPause(next)
    if (JSON.stringify(next.todos) !== JSON.stringify(prev.todos)) {
      hud.refresh(next)
      pushBadges(next)
      backdrop.syncStatus(next)
    }
    dock.refresh(next)
    knob.refresh(next)
  }

  store.subscribe(onStoreChange)

  applyVisualPrefs(store.get())
  hud.refresh(store.get())
  dock.refresh(store.get())
  knob.refresh(store.get())
  pushBadges(store.get())
  scheduleSidebarSync()

  // 首屏后异步向 Host 拉一次落盘偏好（可能包含上次退出时的模式 / 场景 / 透明度 / 待办）
  void store.loadRemote().then((prefs) => {
    if (!destroyed) {
      hud.refresh(prefs)
      dock.refresh(prefs)
      knob.refresh(prefs)
      pushBadges(prefs)
      backdrop.syncMode(prefs)
      backdrop.syncScene(prefs.scene)
      backdrop.syncOffice(prefs)
      backdrop.syncPause(prefs)
      backdrop.syncCamera(prefs)
      backdrop.syncStatus(prefs)
      if (prefs.mode !== html.dataset.whaleRoomMode) scheduleSidebarSync()
    }
  })

  globalThis.__WHALE_ROOM__ = {
    store,
    bridge,
    backdrop,
    dock,
    hud,
    knob,
    toast,
    setMode,
    setScene,
    setSceneOnly,
    setCameraMode,
    handleDockSelect,
    SCENE_OPTIONS,
    DOCK_ITEMS: DOCK_ITEMS.map((item) => item.id),
    /** 测试 / 调试：在当前模式里立即分配好侧栏协同。 */
    syncSidebar: scheduleSidebarSync,
    destroy() {
      if (destroyed) return
      destroyed = true
      sidebarEpoch++
      sidebarObserver?.disconnect()
      document.removeEventListener('visibilitychange', onVisibilityChange)
      window.removeEventListener('pagehide', onPageHide)
      interactions?.dispose()
      dock?.dispose()
      hud?.dispose()
      knob?.dispose()
      backdrop?.dispose()
      toast.dispose()
      uiRoot.remove()
      store.dispose()
      html.removeAttribute('data-whale-room')
      delete html.dataset.whaleRoomMode
      delete html.dataset.whaleHud
      delete html.dataset.whaleSceneOnly
      delete globalThis.__WHALE_ROOM__
    },
  }

  // 让可能早于运行时就绪的偏好（如测试注入）也能立即生效
  if (boot.defaultMode && !store.get().mode) {
    store.patch({ mode: boot.defaultMode }, { persist: false })
  }
}

start().catch((error) => {
  console.warn('[dsh-whale-room] runtime failed to start:', error)
})