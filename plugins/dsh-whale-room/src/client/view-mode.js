/**
 * 视图模式：场景 / 原生 / 隐藏。
 *
 * 三种模式的差别只有一个 —— **这个覆盖层显示到什么程度**。
 * 房间始终在渲染（native 模式下它还要当背景），只是不接收点击。
 *
 *   scene   全屏场景，全部交互
 *   native  原生 DSH 在上面，房间作为半透明背景；房间不接收点击
 *   hidden  完全不渲染（省 GPU），等价于以前的"退出"
 *
 * 为什么不做成「卸载/重装」：
 *   切回来要重新加载 three、视频、贴图，冷启动 1~2 秒。
 *   而用户切换视图是高频动作（干活 / 陪她），必须瞬时。
 *
 * 透明度与模糊反向联动：
 *   opacity 越低，背景越模糊。否则视频里的鱼和灯笼会透过文字，干扰阅读。
 *   opacity 为 0 时干脆不渲染 —— 省下整条渲染管线。
 */

export const VIEW = Object.freeze({
  SCENE: 'scene',
  NATIVE: 'native',
  HIDDEN: 'hidden',
})

/** native 模式下的默认参数。 */
export const NATIVE_DEFAULTS = Object.freeze({
  opacity: 0.45,
  // 超过这个值原生界面的文字就不可读了。不是技术限制，是可用性底线。
  maxOpacity: 0.7,
})

/**
 * 把不透明度换算成背景模糊（px）。
 *
 * **模糊必须很轻**。第一版给 0.35 算出 9.7px，整个房间糊成一片——
 * 那就成了壁纸，不是陪伴。用户应该还能认出房间和她。
 *
 *   o=0.70 → 2.2px  （柔和，场景清晰可辨）
 *   o=0.45 → 3.0px  （默认）
 *   o=0.10 → 3.8px  （房间退到远处）
 *   o→0    → 上限 4px
 */
export function blurForOpacity(opacity) {
  const o = Math.max(0, Math.min(1, Number(opacity) || 0))
  if (o <= 0) return 0
  return Math.round(Math.min(4, 4 * Math.sqrt(1 - o)) * 10) / 10
}

/**
 * 创建一个视图控制器。
 *
 * @param opts.root     覆盖层根节点
 * @param opts.canvas   （可选）canvas，用于在 native 模式下停掉射线拾取
 * @param opts.onChange (mode, detail) => void
 * @param opts.storage  可选，{ load, save } 用来记住用户上次的透明度和模式
 */
export function createViewMode({ root, canvas, onChange, storage } = {}) {
  let mode = VIEW.SCENE
  let nativeOpacity = NATIVE_DEFAULTS.opacity

  /** 从存储里恢复上次的设置。读失败就用默认值——配置坏了不该进不去。 */
  function restore() {
    try {
      const saved = storage?.load?.()
      if (!saved) return
      if (Number.isFinite(saved.nativeOpacity)) {
        nativeOpacity = Math.max(0, Math.min(NATIVE_DEFAULTS.maxOpacity, saved.nativeOpacity))
      }
      // 模式不恢复：每次启动都在场景里，这是"打开房间"的意思。
      // 只有透明度是持久偏好。
    } catch { /* 忽略 */ }
  }

  function persist() {
    try {
      storage?.save?.({ nativeOpacity })
    } catch { /* 存不下就只在这次会话生效 */ }
  }

  /** 把当前状态投影到 DOM。这是唯一的真值出口。 */
  function sync() {
    if (!root) return
    root.dataset.view = mode

    if (mode === VIEW.NATIVE) {
      root.style.setProperty('--native-opacity', String(nativeOpacity))
      root.style.setProperty('--native-blur', `${blurForOpacity(nativeOpacity)}px`)
      // 半透明时整层不吃事件，原生界面才能操作
      root.style.pointerEvents = 'none'
    } else {
      root.style.removeProperty('--native-opacity')
      root.style.removeProperty('--native-blur')
      root.style.pointerEvents = ''
    }

    // native / hidden 下画布不该再收鼠标事件——
    // 否则鼠标划过房间时会触发拾取，白白浪费 CPU
    if (canvas) {
      canvas.style.pointerEvents = mode === VIEW.SCENE ? '' : 'none'
    }

    onChange?.(mode, { opacity: nativeOpacity })
  }

  restore()
  sync()

  return {
    getMode: () => mode,
    getOpacity: () => nativeOpacity,

    setMode(next) {
      if (!Object.values(VIEW).includes(next) || next === mode) return false
      mode = next
      sync()
      return true
    },

    /** 场景 ⇄ native 之间来回切。hidden 不参与这个循环。 */
    toggleNative() {
      return this.setMode(mode === VIEW.SCENE ? VIEW.NATIVE : VIEW.SCENE)
    },

    /** 改透明度。超范围会被钳制，不抛错——滑块拖到头不该炸。 */
    setOpacity(value) {
      const v = Number(value)
      if (!Number.isFinite(v)) return false
      nativeOpacity = Math.max(0, Math.min(NATIVE_DEFAULTS.maxOpacity, v))
      if (mode === VIEW.NATIVE) sync()
      persist()
      return true
    },

    dispose() {
      if (!root) return
      delete root.dataset.view
      root.style.removeProperty('--native-opacity')
      root.style.removeProperty('--native-blur')
      root.style.pointerEvents = ''
    },
  }
}