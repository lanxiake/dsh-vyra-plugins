/**
 * 沉浸模式交互转发：父页面（DSH）→ 背景 iframe（鲸屋原型）。
 *
 * 边界（v0.5）：
 *   · 只有「隐去工作界面」时（sceneOnly）才允许操作游戏：WASD / 点击场景 / 调整镜头；
 *     原生对话面板与其他工作界面可见时一律不转发，避免误触点到背后的 3D 画面；
 *   · WASD：仅 sceneOnly 生效，焦点在输入框 / 原生模态打开时不触发；
 *   · 点击场景：只对非交互目标生效（宿主浮窗 Dock / HUD / 小浮钮 / 返回胶囊等不抢）；
 *   · 固定机位（fixed）：隐去界面时左键拖动旋转视角、滚轮拉近/拉远、双击重置默认视角；
 *     拖动超过阈值不触发角色走动；单击会等一个短窗口用于区分双击；
 *   · 跟随机位（follow）：点击立即转发（让角色走过去 / 点角色）；不接管拖动与滚轮。
 */

const MOVE_CODES = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD'])

const INTERACTIVE_SELECTOR = [
  'button',
  'a',
  'input',
  'textarea',
  'select',
  'label',
  'summary',
  '[contenteditable="true"]',
  '[contenteditable=""]',
  '[role="button"]',
  '[role="tab"]',
  '[role="menuitem"]',
  '[role="option"]',
  '[role="textbox"]',
  '[role="dialog"]',
  '[aria-modal="true"]',
  '[data-whale-no-walk]',
  // DSH 原生布局里的「菜单区」：侧栏 / 右栏 / 底栏 / 覆盖层 / 标题栏前置控件
  '[class*="_sidebarCol"]',
  '[class*="_rightbarCol"]',
  '[class*="_bottomRow"]',
  '[data-sidebar-toggle]',
  '[data-sidebar-opener]',
  '[data-shell-overlay]',
  '[data-shell-leading]',
  '#whale-room-ui',
].join(', ')

const DRAG_THRESHOLD_PX = 5
const CLICK_SETTLE_MS = 240
const DOUBLE_CLICK_DISTANCE_PX = 6
const DRAGGING_ATTR = 'whaleDragging'

export function isTypingTarget(target) {
  if (!(target instanceof Element)) return false
  const tag = target.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true
  return target.isContentEditable || !!target.closest('[contenteditable="true"], [contenteditable=""], [role="textbox"]')
}

/** 是否有 DSH 原生（或任意非我们自己的）模态 / 浮层打开；打开时不转发点击与 WASD。 */
export function hasOpenModal() {
  // 隐去工作界面时原生 UI（含未关闭的模态）整体隐藏，不应阻挡场景交互
  if (document.documentElement.dataset.whaleSceneOnly === 'on') return false
  const nodes = document.querySelectorAll('[aria-modal="true"], [role="dialog"]')
  for (const node of nodes) {
    if (!(node instanceof HTMLElement)) continue
    if (node.closest('#whale-room-ui')) continue
    if (node.hidden) continue
    if (node.getClientRects().length > 0) return true
  }
  return false
}

export function isInteractiveTarget(target) {
  if (!(target instanceof Element)) return false
  return !!target.closest(INTERACTIVE_SELECTOR)
}

/**
 * @param {{
 *   isActive: () => boolean,
 *   isFixedCamera?: () => boolean,
 *   backdrop: object,
 *   onResetCameraView?: () => void,
 * }} options
 */
export function setupInteractions({ isActive, isFixedCamera = () => true, backdrop, onResetCameraView, onUserInteract }) {
  const pressed = new Set()
  let gesture = null
  let suppressClick = false
  let suppressTimer = 0
  let pendingClick = null // { timer, x, y }

  const clearSuppressTimer = () => {
    if (suppressTimer) {
      clearTimeout(suppressTimer)
      suppressTimer = 0
    }
  }

  const clearDraggingVisual = () => {
    if (gesture?.moved) delete document.documentElement.dataset[DRAGGING_ATTR]
  }

  const cancelPendingClick = () => {
    if (!pendingClick) return
    clearTimeout(pendingClick.timer)
    pendingClick = null
  }

  const flushPendingClick = () => {
    if (!pendingClick) return
    const pending = pendingClick
    pendingClick = null
    clearTimeout(pending.timer)
    if (!isActive()) return
    backdrop.click(pending.x, pending.y)
  }

  const releaseKeys = () => {
    if (pressed.size === 0) return
    pressed.clear()
    backdrop.clearKeys()
  }

  /** 当前事件是否落在「可操作的真实场景区域」：仅隐去界面时放行，且排除宿主浮窗 / 原生交互控件 / 模态。 */
  const isSceneTarget = (event) => {
    if (!isActive()) return false
    if (event.defaultPrevented) return false
    if (hasOpenModal()) return false
    if (isInteractiveTarget(event.target)) return false
    return true
  }

  /* ---------- 键盘（WASD） ---------- */

  /**
   * 操作人物 / 与场景交互时通知宿主（暂停动画状态下自动恢复，保证操作永远有反馈）。
   * 注意：固定机位拖动旋转与滚轮缩放只是移动相机，不调用它 —— v0.13 起暂停动画时相机仍可自由移动，
   * 不能因为看风景就把动画解除暂停。
   */
  const noteUserInteract = () => {
    try {
      onUserInteract?.()
    } catch {
      /* ignore */
    }
  }

  const onKeyDown = (event) => {
    if (!isActive()) return
    if (!MOVE_CODES.has(event.code)) return
    if (event.ctrlKey || event.metaKey || event.altKey) return
    if (isTypingTarget(event.target) || hasOpenModal()) return
    if (pressed.has(event.code)) return
    noteUserInteract()
    pressed.add(event.code)
    backdrop.key(event.code, true)
  }

  const onKeyUp = (event) => {
    if (!MOVE_CODES.has(event.code)) return
    if (!pressed.has(event.code)) return
    pressed.delete(event.code)
    backdrop.key(event.code, false)
  }

  /* ---------- 拖动旋转视角 / 滚轮缩放 / 双击重置（固定机位与跟随人物均可用） ---------- */

  const finishGesture = (event, { cancel = false } = {}) => {
    if (!gesture) return
    const moved = gesture.moved
    clearDraggingVisual()
    gesture = null
    if (moved && !cancel) {
      suppressClick = true
      clearSuppressTimer()
      suppressTimer = setTimeout(() => {
        suppressTimer = 0
        suppressClick = false
      }, 400)
    }
  }

  const onPointerDown = (event) => {
    if (event.button !== 0) return
    if (!isSceneTarget(event)) return
    if (gesture) return
    // v0.14：固定机位与跟随人物都支持拖动旋转；拖动距离 < 阈值时仍按点击处理（移动人物 / 点物件）
    // v0.13：拖动相机不解除「暂停动画」（暂停时画面冻结但视角可自由移动）
    gesture = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      lastX: event.clientX,
      lastY: event.clientY,
      moved: false,
    }
  }

  const onPointerMove = (event) => {
    if (!gesture || event.pointerId !== gesture.pointerId) return
    if (!isActive()) {
      finishGesture(event, { cancel: true })
      return
    }
    if (!gesture.moved) {
      const total = Math.hypot(event.clientX - gesture.startX, event.clientY - gesture.startY)
      if (total < DRAG_THRESHOLD_PX) return
      gesture.moved = true
      document.documentElement.dataset[DRAGGING_ATTR] = 'on'
      cancelPendingClick()
    }
    const dx = event.clientX - gesture.lastX
    const dy = event.clientY - gesture.lastY
    gesture.lastX = event.clientX
    gesture.lastY = event.clientY
    if (dx === 0 && dy === 0) return
    event.preventDefault()
    backdrop.cameraOrbit(dx, dy)
  }

  const onPointerUp = (event) => {
    if (!gesture || event.pointerId !== gesture.pointerId) return
    finishGesture(event)
  }

  const onPointerCancel = (event) => {
    if (!gesture || event.pointerId !== gesture.pointerId) return
    finishGesture(event, { cancel: true })
  }

  const onWheel = (event) => {
    if (!isSceneTarget(event)) return
    // v0.14：跟随人物同样支持滚轮缩放（最近 1m）；不解除「暂停动画」
    event.preventDefault()
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? window.innerHeight : 1
    backdrop.cameraZoom(event.deltaY * unit)
  }

  /* ---------- 点击场景 ---------- */

  const onClick = (event) => {
    if (event.button !== 0) return
    if (suppressClick) {
      suppressClick = false
      clearSuppressTimer()
      return
    }
    if (!isSceneTarget(event)) return
    noteUserInteract()

    if (!isFixedCamera()) {
      cancelPendingClick()
      backdrop.click(event.clientX, event.clientY)
      return
    }

    const { clientX: x, clientY: y } = event
    if (
      pendingClick &&
      Math.hypot(x - pendingClick.x, y - pendingClick.y) <= DOUBLE_CLICK_DISTANCE_PX
    ) {
      // 固定机位下双击场景：不走路、不切镜头，恢复默认固定构图
      cancelPendingClick()
      onResetCameraView?.()
      return
    }
    if (pendingClick) flushPendingClick()
    const pending = { x, y, timer: 0 }
    pending.timer = setTimeout(() => {
      if (pendingClick !== pending) return
      pendingClick = null
      if (!isActive()) return
      backdrop.click(pending.x, pending.y)
    }, CLICK_SETTLE_MS)
    pendingClick = pending
  }

  const onBlur = () => {
    releaseKeys()
    if (gesture) finishGesture(null, { cancel: true })
  }

  window.addEventListener('keydown', onKeyDown)
  window.addEventListener('keyup', onKeyUp)
  window.addEventListener('blur', onBlur)
  window.addEventListener('pointerdown', onPointerDown, true)
  window.addEventListener('pointermove', onPointerMove, { passive: false })
  window.addEventListener('pointerup', onPointerUp, true)
  window.addEventListener('pointercancel', onPointerCancel, true)
  window.addEventListener('wheel', onWheel, { passive: false })
  document.addEventListener('click', onClick)

  return {
    releaseKeys,
    dispose() {
      releaseKeys()
      cancelPendingClick()
      clearSuppressTimer()
      if (gesture) finishGesture(null, { cancel: true })
      delete document.documentElement.dataset[DRAGGING_ATTR]
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', onBlur)
      window.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', onPointerUp, true)
      window.removeEventListener('pointercancel', onPointerCancel, true)
      window.removeEventListener('wheel', onWheel)
      document.removeEventListener('click', onClick)
    },
  }
}