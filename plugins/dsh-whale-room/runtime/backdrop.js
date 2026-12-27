/**
 * 背景层：固定全屏 iframe（z-index:-1）加载鲸屋 3D 原型，外加可调蒙版。
 *
 * 与 dsh-video-skin 的 `#dsvs-backdrop` 同层：永远在 DSH 原生界面之后、不接收指针事件；
 * 沉浸模式下的点击 / WASD 由 interactions.js 换算成 postMessage 转发给 iframe。
 * iframe 没就绪前的消息先入队，收到 `ready` 后按顺序补发。
 */
import { FRAME_SOURCE, HOST_SOURCE, SCENE_IDS } from './constants.js'
import { effectiveCameraMode, prefsToStatus } from './state.js'

const DEFAULT_PROTOTYPE_URL = '/plugins/dsh-whale-room/prototype/index.html'

export function createBackdrop({
  boot = {},
  initialPrefs,
  onFrameReady,
  onFrameScene,
  onFrameCamera,
  onFrameCameraView,
} = {}) {
  const prototypeUrl = boot.prototypeUrl || DEFAULT_PROTOTYPE_URL
  const mode = initialPrefs?.mode ?? 'immersive'
  const scene = SCENE_IDS.has(initialPrefs?.scene) ? initialPrefs.scene : 'island'

  const veil = document.createElement('div')
  veil.id = 'whale-veil'

  const iframe = document.createElement('iframe')
  iframe.id = 'whale-backdrop-frame'
  iframe.title = '鲸屋背景'
  iframe.tabIndex = -1
  iframe.setAttribute('aria-hidden', 'true')
  iframe.setAttribute('allow', 'autoplay; fullscreen')
  iframe.src = `${prototypeUrl}?embed=1&mode=${encodeURIComponent(mode)}&scene=${encodeURIComponent(scene)}`

  const root = document.createElement('div')
  root.id = 'whale-backdrop'
  root.appendChild(iframe)
  root.appendChild(veil)

  const mountTarget = document.body || document.documentElement
  mountTarget.insertBefore(root, mountTarget.firstChild)

  let ready = false
  let disposed = false
  let lastSentScene = scene
  let lastSentPaused = null
  let lastSentCamera = null
  let lastSentTime = null
  let lastStatusKey = ''
  let lastThemeKey = ''
  const queue = []

  const post = (type, payload = {}) => {
    const message = { source: HOST_SOURCE, type, ...payload }
    if (!ready) {
      queue.push(message)
      return
    }
    try {
      iframe.contentWindow?.postMessage(message, '*')
    } catch {
      /* iframe 正在卸载时忽略 */
    }
  }

  const flush = () => {
    while (queue.length > 0) {
      const message = queue.shift()
      try {
        iframe.contentWindow?.postMessage(message, '*')
      } catch {
        /* ignore */
      }
    }
  }

  const onMessage = (event) => {
    if (event.source !== iframe.contentWindow) return
    const data = event.data
    if (!data || data.source !== FRAME_SOURCE) return
    if (data.type === 'ready') {
      if (!ready) {
        ready = true
        flush()
        onFrameReady?.()
      }
      return
    }
    if (data.type === 'scene' && SCENE_IDS.has(data.scene)) {
      if (data.scene === lastSentScene) return
      lastSentScene = data.scene
      onFrameScene?.(data.scene)
      return
    }
    if (data.type === 'camera' && (data.mode === 'fixed' || data.mode === 'follow')) {
      // 记住原型当前镜头，避免把同值再回发造成回声
      lastSentCamera = data.mode
      onFrameCamera?.(data)
      return
    }
    if (data.type === 'camera-view') {
      // 原型里用户拖动 / 滚轮调整了固定机位视角：交给宿主按场景写入偏好
      onFrameCameraView?.(data)
    }
  }

  window.addEventListener('message', onMessage)

  const sendStatus = (prefs) => {
    const status = prefsToStatus(prefs)
    const key = JSON.stringify(status)
    if (key === lastStatusKey) return
    lastStatusKey = key
    post('status', { status })
  }

  return {
    iframe,
    veil,
    el: root,

    send(type, payload) {
      post(type, payload)
    },

    syncMode(prefs) {
      post('mode', { mode: prefs.mode })
    },

    syncScene(sceneId) {
      if (!SCENE_IDS.has(sceneId) || sceneId === lastSentScene) return
      lastSentScene = sceneId
      post('scene', { scene: sceneId })
    },

    /** 场景时段光景：'auto'（跟随本地时间）或 dawn/day/golden/night。 */
    syncTime(prefs, { force = false } = {}) {
      const phase = prefs?.timePhase && prefs.timePhase !== 'auto' ? prefs.timePhase : null
      const key = phase ?? 'auto'
      if (!force && key === lastSentTime) return
      lastSentTime = key
      post('time', { phase: key })
    },

    /** 触发大肥鱼的一项生活动作（prototype LIFE_ACTIONS 的 kind）。 */
    action(kind) {
      post('action', { action: kind })
    },

    syncOffice(prefs) {
      post('office', { open: prefs.officeOpen !== false })
    },

    syncPause(prefs) {
      const paused = !!prefs.paused || document.visibilityState === 'hidden'
      if (paused === lastSentPaused) return
      lastSentPaused = paused
      post('pause', { paused })
    },

    syncStatus(prefs) {
      sendStatus(prefs)
    },

    /** 下发 DSH 客户端主题（深色 → 游戏进入夜晚；tokens 同步原生界面配色）。 */
    syncTheme(theme, { force = false } = {}) {
      if (!theme || typeof theme !== 'object') return
      const key = JSON.stringify(theme)
      if (!force && key === lastThemeKey) return
      lastThemeKey = key
      post('theme', { theme })
    },

    /** 镜头：固定机位 / 跟随人物（自动跟随作为瞬态由宿主合成后下发）。 */
    syncCamera(prefs, { force = false } = {}) {
      const mode = effectiveCameraMode(prefs)
      if (!force && mode === lastSentCamera) return
      lastSentCamera = mode
      post('camera', { mode })
    },

    click(x, y) {
      post('click', { x, y })
    },

    /** 固定机位拖动旋转（dy/dx 为指针位移增量，px）。 */
    cameraOrbit(dx, dy) {
      post('camera-orbit', { dx, dy })
    },

    /** 固定机位滚轮缩放（deltaY 正数拉远 / 负数拉近）。 */
    cameraZoom(deltaY) {
      post('camera-zoom', { deltaY })
    },

    /**
     * 下发某场景的固定机位自定义视角（相对默认构图）；null = 恢复场景默认构图。
     * animate=true 时由原型平滑过渡（如手动重置视角）。
     */
    setCameraView(sceneId, view, { animate = false } = {}) {
      if (!SCENE_IDS.has(sceneId)) return
      post('camera-view', { scene: sceneId, view: view ?? null, animate: !!animate })
    },

    key(code, down) {
      post('key', { code, down: !!down })
    },

    clearKeys() {
      post('keys-clear')
    },

    prop(id) {
      post('prop', { id })
    },

    rest() {
      post('rest')
    },

    resetCamera() {
      post('reset-camera')
    },

    /** 收到 iframe ready 后由 main 调一次，把当前偏好全部补发过去。 */
    pushAll(prefs) {
      lastStatusKey = ''
      this.syncMode(prefs)
      this.syncOffice(prefs)
      lastSentPaused = null
      this.syncPause(prefs)
      this.syncCamera(prefs, { force: true })
      this.syncTime(prefs, { force: true })
      sendStatus(prefs)
      lastSentScene = prefs.scene
      post('scene', { scene: prefs.scene })
      post('camera-view', { scene: prefs.scene, view: prefs.fixedCameraViews?.[prefs.scene] ?? null, animate: false })
    },

    dispose() {
      disposed = true
      window.removeEventListener('message', onMessage)
      root.remove()
    },

    get disposed() {
      return disposed
    },
  }
}