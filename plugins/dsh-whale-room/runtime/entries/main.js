/**
 * dsh-whale-room — 宿主层运行时入口（由注入的 boot.js 以 ES module 加载）。
 *
 * 职责：把鲸屋 3D 原型作为 DSH 的固定背景（z-index:-1），并在其上叠加：
 *   · 背景模式（skin）：只做透明化 + 右下角小浮钮，DSH 原生界面完全保留；
 *   · 沉浸模式（immersive）：底部 Dock（原生菜单在前、自有场景在后，自动收起/展开多排）、
 *     右上角可拖动时钟 + 待办 HUD（位置持久化）、右下角小浮钮（房间设置）、顶部「隐去窗口」胶囊；
 *     只有隐去工作界面后才转发 WASD / 点击场景 / 固定机位鼠标旋转缩放；
 *     DSH 原生侧栏默认收起，可通过 Dock「历史会话」或原生按钮再打开。
 */
import {
  ACTION_IDS,
  ACTION_OPTIONS,
  DEFAULT_PREFS,
  DOCK_ITEMS,
  DOCK_PLACEMENTS,
  DOCK_PLACEMENT_LABELS,
  SCENE_IDS,
  SCENE_OPTIONS,
  TIME_OPTIONS,
  TIME_PHASES,
} from '../constants.js'
import { createStore, effectiveCameraMode, prefsToStatus } from '../state.js'
import { createBridge } from '../bridge.js'
import { createBackdrop } from '../backdrop.js'
import { createDock } from '../dock.js'
import { createHud } from '../hud.js'
import { createKnob } from '../knob.js'
import { setupInteractions } from '../interactions.js'
import { createToast, el, loadDockIcons } from '../ui.js'
import { createThemeBridge } from '../theme-bridge.js'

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

  const EYE_ICON =
    '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' +
    '<path d="M2.4 10c2.1-3.4 4.6-5 7.6-5s5.5 1.6 7.6 5c-2.1 3.4-4.6 5-7.6 5s-5.5-1.6-7.6-5z"/>' +
    '<circle cx="10" cy="10" r="2.1"/></svg>'
  const EYE_OFF_ICON =
    '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' +
    '<path d="M2.4 10c2.1-3.4 4.6-5 7.6-5s5.5 1.6 7.6 5c-2.1 3.4-4.6 5-7.6 5s-5.5-1.6-7.6-5z"/>' +
    '<circle cx="10" cy="10" r="2.1"/>' +
    '<path d="M3.4 3.4l13.2 13.2"/></svg>'

  const buildScenePill = ({ id, label, title, iconHtml, onClick }) =>
    el(
      'button',
      {
        type: 'button',
        id,
        class: 'whale-glass whale-scene-pill',
        title,
        'aria-label': label,
        onClick,
      },
      [
        el('span', { class: 'whale-scene-pill-ico', 'aria-hidden': 'true', html: iconHtml }),
        el('span', { text: label }),
      ],
    )

  // 顶部居中双胶囊：界面可见时显示「隐去窗口」，隐去后换成「返回工作界面」
  const sceneHideBtn = buildScenePill({
    id: 'whale-scene-hide',
    label: '隐去窗口',
    title: '隐去工作窗口，只留下场景（可随时返回）',
    iconHtml: EYE_OFF_ICON,
    onClick: () => setSceneOnly(true),
  })
  const sceneExitBtn = buildScenePill({
    id: 'whale-scene-exit',
    label: '返回工作界面',
    title: '返回工作界面',
    iconHtml: EYE_ICON,
    onClick: () => setSceneOnly(false),
  })

  let hud = null
  let dock = null
  let knob = null
  let backdrop = null
  let interactions = null
  let themeBridge = null
  let destroyed = false

  /* ---------- 侧栏协同（沉浸默认收起；切回背景模式时按需恢复） ---------- */

  let collapsedByUs = false
  let sidebarEpoch = 0

  const isCollapsedInDom = () => document.querySelector('[data-sidebar-collapsed]') !== null

  /** 轮询等待侧栏达到期望状态（真实 DSH 切换在重负载下可能晚于 350ms 才反映到 DOM）。 */
  const waitSidebarCollapsed = async (want, epoch, timeoutMs) => {
    const deadline = Date.now() + timeoutMs
    for (;;) {
      if (epoch !== sidebarEpoch || destroyed) return false
      const res = await bridge.call('getSidebarCollapsed')
      if (epoch !== sidebarEpoch || destroyed) return false
      if (res?.ok && res.collapsed === want) return true
      if (Date.now() >= deadline) return false
      await wait(120)
    }
  }

  const scheduleSidebarSync = () => {
    const epoch = ++sidebarEpoch
    const run = async () => {
      const mode = store.get().mode
      if (mode === 'immersive') {
        // 首屏 React 布局可能晚于运行时挂载（插件多时可达十几秒）；最多等待约 60s 再放弃
        for (let attempt = 0; attempt < 240 && !destroyed; attempt++) {
          if (epoch !== sidebarEpoch || store.get().mode !== 'immersive') return
          const res = await bridge.call('getSidebarCollapsed')
          if (epoch !== sidebarEpoch || store.get().mode !== 'immersive') return
          if (res?.ok && typeof res.collapsed === 'boolean') {
            if (!res.collapsed) {
              const toggled = await bridge.call('toggleSidebar')
              if (epoch === sidebarEpoch && toggled?.ok) {
                collapsedByUs = true
                // 先给真实 DSH 留足动画 / 渲染反应时间再判断是否需要补一次，避免 350ms 内误判导致二次 toggle 又展开
                let ok = await waitSidebarCollapsed(true, epoch, 1800)
                if (!ok && epoch === sidebarEpoch && store.get().mode === 'immersive' && !destroyed) {
                  const retry = await bridge.call('toggleSidebar')
                  if (epoch === sidebarEpoch && retry?.ok) {
                    collapsedByUs = true
                    ok = await waitSidebarCollapsed(true, epoch, 1400)
                  }
                }
                // 首屏布局 hydration 可能在我们收起后把侧栏状态覆盖回展开：短暂看护，被覆盖则再收一次
                if (ok) {
                  const guardUntil = Date.now() + 2600
                  while (Date.now() < guardUntil && epoch === sidebarEpoch && store.get().mode === 'immersive' && !destroyed) {
                    await wait(300)
                    if (epoch !== sidebarEpoch || store.get().mode !== 'immersive' || destroyed) return
                    const now = await bridge.call('getSidebarCollapsed')
                    if (now?.ok && now.collapsed === false) {
                      const again = await bridge.call('toggleSidebar')
                      if (epoch === sidebarEpoch && again?.ok) {
                        collapsedByUs = true
                        await waitSidebarCollapsed(true, epoch, 1200)
                      }
                    }
                  }
                }
              }
            } else {
              // 首屏启动时即便 DOM 已显示收起，也看护 1s，防止随后被布局 hydration 覆盖回展开
              const guardUntil = Date.now() + 1100
              while (Date.now() < guardUntil && epoch === sidebarEpoch && store.get().mode === 'immersive' && !destroyed) {
                await wait(250)
                if (epoch !== sidebarEpoch || store.get().mode !== 'immersive' || destroyed) return
                const now = await bridge.call('getSidebarCollapsed')
                if (now?.ok && now.collapsed === false) {
                  const again = await bridge.call('toggleSidebar')
                  if (epoch === sidebarEpoch && again?.ok) {
                    collapsedByUs = true
                    await waitSidebarCollapsed(true, epoch, 1400)
                  }
                }
              }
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
    onPositionChange: (hudPosition, opts = {}) => {
      store.patch({ hudPosition })
      if (opts.reset) toast.show('HUD 已复位到右上角', 1400)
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
    if (next) toast.show('已隐去工作界面 · 现在可用 WASD / 点击场景 / 拖动旋转与滚轮缩放（固定与跟随均可）', 2600)
    else toast.show('已返回工作界面', 1400)
  }

  /** 固定机位：手动切到固定时恢复场景默认构图并清掉该场景的自定义视角；跟随不再调整固定视角。 */
  const setCameraMode = (mode) => {
    if (mode !== 'fixed' && mode !== 'follow') return
    const scene = store.get().scene
    const patch = { cameraMode: mode, cameraAutoFollow: false }
    let resetView = false
    if (mode === 'fixed') {
      const views = { ...store.get().fixedCameraViews }
      delete views[scene]
      patch.fixedCameraViews = views
      resetView = true
    }
    store.patch(patch)
    if (resetView) backdrop?.setCameraView(scene, null, { animate: true })
    toast.show(mode === 'follow' ? '镜头：跟随人物' : '镜头：固定机位 · 默认视角')
  }

  /** 固定机位双击场景：清除当前场景的自定义视角并平滑回到默认构图。 */
  const resetCameraView = ({ silent = false } = {}) => {
    const scene = store.get().scene
    const views = { ...store.get().fixedCameraViews }
    if (Object.hasOwn(views, scene)) {
      delete views[scene]
      store.patch({ fixedCameraViews: views })
    }
    backdrop?.setCameraView(scene, null, { animate: true })
    if (!silent) toast.show('已恢复默认固定视角', 1400)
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

  /** 场景时段光景：'auto' 跟随本地时间；其余固定在该时段（晴海小岛生效）。 */
  const setTimePhase = (phase) => {
    if (!TIME_PHASES.has(phase)) return
    const label = TIME_OPTIONS.find((t) => t.id === phase)?.label ?? phase
    if (store.get().timePhase === phase) {
      toast.show(`时段光景：${label}`)
      return
    }
    store.patch({ timePhase: phase })
    toast.show(phase === 'auto' ? '时段光景：跟随本地时间' : `时段光景：${label}`)
  }

  /** 触发大肥鱼的一项生活动作（原型 LIFE_ACTIONS）：暂停动画时先恢复，再让角色表演。 */
  const triggerCharacterAction = (kind) => {
    if (!ACTION_IDS.has(kind)) return
    if (store.get().paused) store.patch({ paused: false }, { persist: false })
    backdrop?.action(kind)
    const label = ACTION_OPTIONS.find((a) => a.id === kind)?.label ?? kind
    toast.show(`大肥鱼：${label}`, 1400)
  }

  const setMode = (mode) => {
    if (mode !== 'immersive' && mode !== 'skin') return
    if (store.get().mode === mode) return
    if (mode === 'skin' && store.get().sceneOnly) setSceneOnly(false, { silent: true })
    store.patch({ mode })
  }

  /** Dock 菜单弹出位置：底部 / 左侧 / 右侧。 */
  const setDockPlacement = (placement) => {
    if (!DOCK_PLACEMENTS.includes(placement)) return
    if (store.get().dockPlacement === placement) return
    store.patch({ dockPlacement: placement })
    toast.show(`菜单弹出位置：${DOCK_PLACEMENT_LABELS[placement] ?? placement}`)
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
    onToggleExpand: (expanded) => {
      const next = typeof expanded === 'boolean' ? expanded : !store.get().dockExpanded
      if (store.get().dockExpanded !== next) store.patch({ dockExpanded: next })
    },
    onPlacementChange: ({ placement, offset }) => {
      store.patch({ dockPlacement: placement, dockOffset: offset })
    },
  })

  /* ---------- 右下角小浮钮 + 房间设置 ---------- */

  // The map only dispatches existing Dock descriptors. Load art on demand.
  let atlas = null
  async function openAtlas() {
    try {
      const { createAtlas } = await import('../../prototype/archipelago/map.js')
      if (destroyed || atlas?.active) return
      atlas ??= createAtlas({
        items: DOCK_ITEMS,
        onClose: () => backdrop?.syncPause(store.get()),
        onSelect(item) {
          if (item.id === 'island') {
            setMode('immersive')
            if (store.get().scene !== 'island') setScene('island')
            setSceneOnly(true, { silent: true })
          } else {
            handleDockSelect(item)
          }
        },
      })
      knob.close()
      atlas.open()
      backdrop.syncPause({ ...store.get(), paused: true })
    } catch (error) {
      console.warn('[whale-room] atlas unavailable', error)
      toast.show('群岛地图加载失败，请使用底部菜单')
    }
  }

  knob = createKnob({
    prefs: store.get(),
    handlers: {
      onAtlas: openAtlas,
      onMode: setMode,
      onScene: setScene,
      onTime: setTimePhase,
      onAction: triggerCharacterAction,
      onAlpha: (value) => store.patch({ surfaceAlpha: value }),
      onVeil: (value) => store.patch({ veil: value }),
      onPause: (paused) => store.patch({ paused }),
      onOffice: (open) => store.patch({ officeOpen: open }),
      onCamera: setCameraMode,
      onDockPlacement: setDockPlacement,
      onHudVisible: (visible) => store.patch({ hudVisible: !!visible }),
      onSceneOnly: (enabled) => setSceneOnly(enabled),
    },
  })

  uiRoot.append(sceneHideBtn, sceneExitBtn, hud.el, dock.el, knob.el, toastNode)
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
      // pushAll 会补发当前场景 + 固定机位自定义视角；不要再发 reset-camera，否则会覆盖已保存视角
      backdrop.pushAll(store.get())
      themeBridge?.sync({ force: true })
    },
    onFrameScene: (scene) => {
      if (store.get().scene !== scene) store.patch({ scene })
      backdrop.setCameraView(scene, store.get().fixedCameraViews?.[scene] ?? null, { animate: false })
    },
    onFrameCamera: (msg) => {
      // 原型里用户操作人物（WASD / 点场景 / 点角色）后自动进入跟随：记成瞬态，不覆盖手动偏好
      if (msg?.mode === 'follow' && msg.auto && !store.get().cameraAutoFollow) {
        if (store.get().cameraMode === 'follow') return
        store.patch({ cameraAutoFollow: true }, { persist: false })
      }
    },
    onFrameCameraView: (msg) => {
      // 固定机位下用户拖动旋转 / 滚轮缩放：按场景持久化（相对默认构图的 yaw/pitch/zoom）
      if (!msg?.view || !SCENE_IDS.has(msg.scene)) return
      const views = { ...store.get().fixedCameraViews, [msg.scene]: msg.view }
      store.patch({ fixedCameraViews: views })
    },
  })

  themeBridge = createThemeBridge({
    onChange: (theme) => backdrop?.syncTheme(theme),
  })
  themeBridge.sync({ force: true })

  /* ---------- 交互转发（只有隐去工作界面后才操作游戏） ---------- */

  interactions = setupInteractions({
    isActive: () => !atlas?.active && store.get().mode === 'immersive' && store.get().sceneOnly,
    isFixedCamera: () => effectiveCameraMode(store.get()) === 'fixed',
    backdrop,
    onResetCameraView: () => resetCameraView(),
    // 「暂停动画」只是冻结背景动效：用户在隐去界面后按 WASD / 拖视角 / 点场景时自动恢复，避免看起来像卡死
    onUserInteract: () => {
      if (store.get().paused) store.patch({ paused: false }, { persist: false })
    },
  })

  const onVisibilityChange = () => backdrop.syncPause(atlas?.active ? { ...store.get(), paused: true } : store.get())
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
        interactions?.releaseKeys()
        backdrop.clearKeys()
      }
      backdrop.syncMode(next)
      scheduleSidebarSync()
    }
    if (next.sceneOnly !== prev.sceneOnly && !next.sceneOnly) {
      interactions?.releaseKeys()
      backdrop.clearKeys()
    }
    if (next.scene !== prev.scene) backdrop.syncScene(next.scene)
    if (next.timePhase !== prev.timePhase) backdrop.syncTime(next)
    if (next.cameraMode !== prev.cameraMode || next.cameraAutoFollow !== prev.cameraAutoFollow) {
      backdrop.syncCamera(next)
    }
    if (next.officeOpen !== prev.officeOpen) backdrop.syncOffice(next)
    if (next.paused !== prev.paused) backdrop.syncPause(next)
    if (JSON.stringify(next.todos) !== JSON.stringify(prev.todos)) {
      hud.refresh(next)
      pushBadges(next)
      backdrop.syncStatus(next)
    } else if (JSON.stringify(next.hudPosition) !== JSON.stringify(prev.hudPosition)) {
      hud.refresh(next)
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
      backdrop.syncTime(prefs)
      backdrop.syncOffice(prefs)
      backdrop.syncPause(prefs)
      backdrop.syncCamera(prefs)
      backdrop.setCameraView(prefs.scene, prefs.fixedCameraViews?.[prefs.scene] ?? null, { animate: false })
      backdrop.syncStatus(prefs)
      if (prefs.mode !== html.dataset.whaleRoomMode) scheduleSidebarSync()
    }
  })

  globalThis.__WHALE_ROOM__ = {
    store,
    bridge,
    backdrop,
    themeBridge,
    dock,
    hud,
    knob,
    toast,
    setMode,
    setScene,
    setTimePhase,
    triggerCharacterAction,
    setSceneOnly,
    setCameraMode,
    setDockPlacement,
    resetCameraView,
    handleDockSelect,
    SCENE_OPTIONS,
    TIME_OPTIONS,
    ACTION_OPTIONS,
    DOCK_ITEMS: DOCK_ITEMS.map((item) => item.id),
    /** 测试 / 调试：在当前模式里立即分配好侧栏协同。 */
    syncSidebar: scheduleSidebarSync,
    destroy() {
      if (destroyed) return
      destroyed = true
      atlas?.destroy()
      sidebarEpoch++
      sidebarObserver?.disconnect()
      themeBridge?.dispose()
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
      delete html.dataset.whaleHudDragging
      delete html.dataset.whaleDragging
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