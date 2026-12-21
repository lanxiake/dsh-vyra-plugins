/**
 * 沉浸模式交互转发：父页面（DSH）→ 背景 iframe（鲸屋原型）。
 *
 * 为什么需要转发：背景 iframe 位于 `z-index:-1` 且 `pointer-events:none`，
 * 真正接收键鼠的是 DSH 原生界面层。因此：
 *   · WASD：在父页面监听（焦点在输入框时不触发），按键按下/抬起转发给原型；
 *   · 点击场景：只对「非交互目标」生效——按钮 / 链接 / 输入框 / 文本域 / 侧栏 / 右栏 /
 *     底栏 / 对话框 / 我们自己的浮窗（Dock、HUD、小浮钮）上的点击一律不抢，
 *     其余位置（如透明会话区空白处）换算成视口坐标转发给原型，让大肥鱼走过去。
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
 * @param {{ isActive: () => boolean, backdrop: object }} options
 */
export function setupInteractions({ isActive, backdrop }) {
  const pressed = new Set()

  const releaseKeys = () => {
    if (pressed.size === 0) return
    pressed.clear()
    backdrop.clearKeys()
  }

  const onKeyDown = (event) => {
    if (!isActive()) return
    if (!MOVE_CODES.has(event.code)) return
    if (event.ctrlKey || event.metaKey || event.altKey) return
    if (isTypingTarget(event.target) || hasOpenModal()) return
    if (pressed.has(event.code)) return
    pressed.add(event.code)
    backdrop.key(event.code, true)
  }

  const onKeyUp = (event) => {
    if (!MOVE_CODES.has(event.code)) return
    if (!pressed.has(event.code)) return
    pressed.delete(event.code)
    backdrop.key(event.code, false)
  }

  const onBlur = () => releaseKeys()

  const onClick = (event) => {
    if (!isActive()) return
    if (event.button !== 0) return
    if (event.defaultPrevented) return
    if (hasOpenModal()) return
    if (isInteractiveTarget(event.target)) return
    // 拖选文字（选中一段对话 / 日志）不当作「点场景走路」
    const selection = typeof window.getSelection === 'function' ? window.getSelection() : null
    if (selection && !selection.isCollapsed && String(selection).trim()) return
    backdrop.click(event.clientX, event.clientY)
  }

  window.addEventListener('keydown', onKeyDown)
  window.addEventListener('keyup', onKeyUp)
  window.addEventListener('blur', onBlur)
  document.addEventListener('click', onClick)

  return {
    releaseKeys,
    dispose() {
      releaseKeys()
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', onBlur)
      document.removeEventListener('click', onClick)
    },
  }
}