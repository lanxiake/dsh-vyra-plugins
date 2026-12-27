/**
 * 右下角小浮钮 + 「房间设置」面板（类似 dsh-video-skin 的右下角圆钮）。
 *
 * 面板里可以切换：
 *   · 模式：背景模式（skin，纯 DSH 原生 UI + 透明化）/ 沉浸模式（immersive，Dock + HUD）
 *   · 场景：晴海小岛 / 云上书房 / 玻璃海
 *   · 界面不透明度（默认 15%）与背景蒙版（默认 6%）
 *   · 镜头：固定机位（默认）/ 跟随人物（操作人物后自动跟随，直到手动切回）
 *   · 菜单弹出位置：底部 / 左侧 / 右侧（也可直接拖动 Dock 吸附到边缘）
 *   · 开关：暂停动画 / 收起沙滩工位 / 显示右上角 HUD / 隐去工作界面
 */
import { ACTION_OPTIONS, DOCK_PLACEMENTS, DOCK_PLACEMENT_LABELS, MODES, SCENE_OPTIONS, TIME_OPTIONS } from './constants.js'
import { el } from './ui.js'

const MODE_LABELS = { immersive: '沉浸模式', skin: '背景模式' }

const KNOB_ICON =
  '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.9" ' +
  'stroke-linecap="round" stroke-linejoin="round">' +
  '<path d="M3.6 13.2c2.2 0 2.9 1.8 5.2 1.8s3-1.8 5.2-1.8 2.9 1.8 5.2 1.8 3-1.4 5.2-1.4"/>' +
  '<path d="M8.2 9.6c.7-2.6 2.6-4.4 5-4.4 2.1 0 3.7 1.2 4.4 3.1"/>' +
  '<circle cx="14.6" cy="8.9" r="0.9" fill="currentColor" stroke="none"/>' +
  '</svg>'

export function createKnob({ prefs, handlers = {} } = {}) {
  const knob = el('button', {
    type: 'button',
    id: 'whale-knob',
    class: 'whale-glass',
    title: '鲸屋 · 房间设置',
    'aria-label': '鲸屋房间设置',
    'aria-expanded': 'false',
    'aria-controls': 'whale-panel',
    html: KNOB_ICON,
  })

  /* ---------- 模式 ---------- */
  const modeButtons = new Map()
  const modeSeg = el(
    'div',
    { class: 'whale-seg', role: 'group', 'aria-label': '界面模式' },
    MODES.map((mode) => {
      const btn = el('button', {
        type: 'button',
        'data-mode': mode,
        'aria-pressed': 'false',
        text: MODE_LABELS[mode],
        onClick: () => handlers.onMode?.(mode),
      })
      modeButtons.set(mode, btn)
      return btn
    }),
  )

  /* ---------- 场景 ---------- */
  const sceneButtons = new Map()
  const sceneSeg = el(
    'div',
    { class: 'whale-seg', role: 'group', 'aria-label': '场景' },
    SCENE_OPTIONS.map((scene) => {
      const btn = el('button', {
        type: 'button',
        'data-scene': scene.id,
        'aria-pressed': 'false',
        text: scene.label,
        onClick: () => handlers.onScene?.(scene.id),
      })
      sceneButtons.set(scene.id, btn)
      return btn
    }),
  )

  /* ---------- 时段光景 ---------- */
  const timeButtons = new Map()
  const timeSeg = el(
    'div',
    { class: 'whale-seg', role: 'group', 'aria-label': '时段光景' },
    TIME_OPTIONS.map((time) => {
      const btn = el('button', {
        type: 'button',
        'data-time': time.id,
        'aria-pressed': 'false',
        text: time.label,
        onClick: () => handlers.onTime?.(time.id),
      })
      timeButtons.set(time.id, btn)
      return btn
    }),
  )

  /* ---------- 伙伴动作（大肥鱼生活动作，点击即触发，宿主界面随时可用） ---------- */
  const actionButtons = new Map()
  const actionSeg = el(
    'div',
    { class: 'whale-seg whale-seg-wrap', role: 'group', 'aria-label': '伙伴动作' },
    ACTION_OPTIONS.map((action) => {
      const btn = el('button', {
        type: 'button',
        'data-action': action.id,
        text: action.label,
        onClick: () => {
          handlers.onAction?.(action.id)
          btn.classList.remove('is-firing')
          // 强制重排以便连点同一个动作时也有反馈动画
          void btn.offsetWidth
          btn.classList.add('is-firing')
          window.setTimeout(() => btn.classList.remove('is-firing'), 420)
        },
      })
      actionButtons.set(action.id, btn)
      return btn
    }),
  )

  /* ---------- 镜头 ---------- */
  const CAMERA_LABELS = { fixed: '固定机位', follow: '跟随人物' }
  const cameraButtons = new Map()
  const cameraSeg = el(
    'div',
    { class: 'whale-seg', role: 'group', 'aria-label': '镜头模式' },
    ['fixed', 'follow'].map((mode) => {
      const btn = el('button', {
        type: 'button',
        'data-camera': mode,
        'aria-pressed': 'false',
        text: CAMERA_LABELS[mode],
        onClick: () => handlers.onCamera?.(mode),
      })
      cameraButtons.set(mode, btn)
      return btn
    }),
  )
  const cameraHint = el('span', {
    class: 'whale-row-hint',
    text: '隐去窗口后：固定机位 / 跟随人物都可拖动旋转、滚轮缩放（跟随最近 1m）',
  })

  /* ---------- 菜单弹出位置 ---------- */
  const dockPlacementButtons = new Map()
  const dockPlacementSeg = el(
    'div',
    { class: 'whale-seg', role: 'group', 'aria-label': '菜单弹出位置' },
    DOCK_PLACEMENTS.map((placement) => {
      const btn = el('button', {
        type: 'button',
        'data-dock-placement': placement,
        'aria-pressed': 'false',
        text: DOCK_PLACEMENT_LABELS[placement] ?? placement,
        onClick: () => handlers.onDockPlacement?.(placement),
      })
      dockPlacementButtons.set(placement, btn)
      return btn
    }),
  )

  /* ---------- 滑块 ---------- */
  const alphaOut = el('output', { text: '15%' })
  const alphaInput = el('input', {
    type: 'range',
    class: 'whale-range',
    'aria-label': '界面不透明度',
    min: '5',
    max: '100',
    step: '1',
    value: '15',
    onInput: (event) => handlers.onAlpha?.(Number(event.target.value) / 100),
  })

  const veilOut = el('output', { text: '6%' })
  const veilInput = el('input', {
    type: 'range',
    class: 'whale-range',
    'aria-label': '背景蒙版',
    min: '0',
    max: '60',
    step: '1',
    value: '6',
    onInput: (event) => handlers.onVeil?.(Number(event.target.value) / 100),
  })

  /* ---------- 开关 ---------- */
  const pauseSwitch = el('button', {
    type: 'button',
    class: 'whale-switch',
    role: 'switch',
    'aria-label': '暂停动画',
    'aria-checked': 'false',
    onClick: () => handlers.onPause?.(pauseSwitch.getAttribute('aria-checked') !== 'true'),
  })
  const officeSwitch = el('button', {
    type: 'button',
    class: 'whale-switch',
    role: 'switch',
    'aria-label': '收起沙滩工位',
    'aria-checked': 'true',
    onClick: () => handlers.onOffice?.(officeSwitch.getAttribute('aria-checked') !== 'true'),
  })
  const hudSwitch = el('button', {
    type: 'button',
    class: 'whale-switch',
    role: 'switch',
    'aria-label': '显示右上角 HUD',
    'aria-checked': 'true',
    onClick: () => handlers.onHudVisible?.(hudSwitch.getAttribute('aria-checked') !== 'true'),
  })
  const sceneOnlySwitch = el('button', {
    type: 'button',
    class: 'whale-switch',
    role: 'switch',
    'aria-label': '隐去工作界面',
    'aria-checked': 'false',
    onClick: () => handlers.onSceneOnly?.(sceneOnlySwitch.getAttribute('aria-checked') !== 'true'),
  })

  const closeBtn = el('button', {
    type: 'button',
    class: 'whale-panel-close',
    'aria-label': '关闭房间设置',
    text: '✕',
    onClick: () => close(),
  })

  const panel = el(
    'aside',
    { id: 'whale-panel', class: 'whale-glass', role: 'dialog', 'aria-label': '房间设置', hidden: true },
    [
      el('div', { class: 'whale-panel-head' }, [el('b', { text: '房间设置' }), closeBtn]),
      el('div', { class: 'whale-row' }, [el('div', { class: 'whale-row-label' }, [el('span', { text: '界面模式' })]), modeSeg]),
      el('div', { class: 'whale-row' }, [
        el('div', { class: 'whale-row-label' }, [
          el('span', { text: '场景' }),
          el('button', { type: 'button', id: 'whale-open-atlas', text: '云潮群岛 ↗',
            onClick: () => handlers.onAtlas?.() }),
        ]), sceneSeg,
      ]),
      el('div', { class: 'whale-row' }, [
        el('div', { class: 'whale-row-label' }, [el('span', { text: '时段光景' })]),
        timeSeg,
        el('span', { class: 'whale-row-hint', text: '「自动」跟随本地时间；手动选择后晴海小岛固定在该时段' }),
      ]),
      el('div', { class: 'whale-row' }, [
        el('div', { class: 'whale-row-label' }, [el('span', { text: '伙伴动作' })]),
        actionSeg,
        el('span', { class: 'whale-row-hint', text: '点一下大肥鱼就做动作；隐去工作界面时也会在背景里表演' }),
      ]),
      el('div', { class: 'whale-row' }, [
        el('div', { class: 'whale-row-label' }, [el('span', { text: '镜头' })]),
        cameraSeg,
        cameraHint,
      ]),
      el('div', { class: 'whale-row' }, [
        el('div', { class: 'whale-row-label' }, [el('span', { text: '菜单弹出位置' })]),
        dockPlacementSeg,
      ]),
      el('div', { class: 'whale-row' }, [
        el('div', { class: 'whale-row-label' }, [el('span', { text: '界面不透明度' }), alphaOut]),
        alphaInput,
      ]),
      el('div', { class: 'whale-row' }, [
        el('div', { class: 'whale-row-label' }, [el('span', { text: '背景蒙版' }), veilOut]),
        veilInput,
      ]),
      el('div', { class: 'whale-row' }, [
        el('div', { class: 'whale-toggle-row', title: '仅冻结背景动画；暂停时仍可拖动 / 滚轮移动相机，按 WASD 或点击场景时恢复动画' }, [el('span', { text: '暂停动画（相机仍可移动）' }), pauseSwitch]),
        el('div', { class: 'whale-toggle-row' }, [el('span', { text: '收起沙滩工位' }), officeSwitch]),
        el('div', { class: 'whale-toggle-row' }, [el('span', { text: '显示右上角 HUD' }), hudSwitch]),
        el('div', { class: 'whale-toggle-row' }, [el('span', { text: '隐去工作界面' }), sceneOnlySwitch]),
      ]),
      el('div', { class: 'whale-panel-foot' }, [
        el('span', {
          text: '隐去窗口后：WASD 散步 · 点击场景互动 · 固定机位与跟随人物都可拖动旋转 / 滚轮缩放（跟随最近 1m） · 固定机位双击场景重置视角；操作人物后自动跟随，直到手动切回',
        }),
      ]),
    ],
  )

  const root = el('div', { id: 'whale-knob-root' }, [knob, panel])

  function setOpen(next) {
    panel.hidden = !next
    knob.setAttribute('aria-expanded', String(next))
  }
  function close() {
    setOpen(false)
  }
  function toggle() {
    setOpen(panel.hidden)
  }

  knob.addEventListener('click', toggle)

  const onDocPointerDown = (event) => {
    if (panel.hidden) return
    if (root.contains(event.target)) return
    close()
  }
  const onKeyDown = (event) => {
    if (event.key === 'Escape' && !panel.hidden) {
      close()
      knob.focus()
    }
  }
  // 真实 DSH 里其他全局浮层可能在 window 捕获阶段吞掉 Escape；这里挂在 window 捕获最早一层，保证面板能关
  document.addEventListener('pointerdown', onDocPointerDown, true)
  window.addEventListener('keydown', onKeyDown, true)

  function refresh(next) {
    for (const [mode, btn] of modeButtons) btn.setAttribute('aria-pressed', String(next.mode === mode))
    for (const [id, btn] of sceneButtons) btn.setAttribute('aria-pressed', String(next.scene === id))
    const timePhase = timeButtons.has(next.timePhase) ? next.timePhase : 'auto'
    for (const [id, btn] of timeButtons) btn.setAttribute('aria-pressed', String(timePhase === id))
    const effectiveCamera = next.cameraAutoFollow ? 'follow' : next.cameraMode
    for (const [id, btn] of cameraButtons) btn.setAttribute('aria-pressed', String(effectiveCamera === id))
    const dockPlacement = DOCK_PLACEMENTS.includes(next.dockPlacement) ? next.dockPlacement : 'bottom'
    for (const [id, btn] of dockPlacementButtons) btn.setAttribute('aria-pressed', String(dockPlacement === id))
    cameraHint.textContent = next.cameraAutoFollow
      ? '自动跟随中 · 可拖动旋转 / 滚轮缩放（最近 1m） · 点「固定机位」切回默认视角'
      : '隐去窗口后：固定机位 / 跟随人物都可拖动旋转、滚轮缩放（跟随最近 1m）'
    const alphaPct = Math.round(next.surfaceAlpha * 100)
    if (document.activeElement !== alphaInput) alphaInput.value = String(alphaPct)
    alphaOut.textContent = `${alphaPct}%`
    const veilPct = Math.round(next.veil * 100)
    if (document.activeElement !== veilInput) veilInput.value = String(veilPct)
    veilOut.textContent = `${veilPct}%`
    pauseSwitch.setAttribute('aria-checked', String(!!next.paused))
    officeSwitch.setAttribute('aria-checked', String(next.officeOpen !== false))
    hudSwitch.setAttribute('aria-checked', String(next.hudVisible !== false))
    sceneOnlySwitch.setAttribute('aria-checked', String(!!next.sceneOnly))
  }

  refresh(prefs)

  return {
    el: root,
    knob,
    panel,
    refresh,
    open: () => setOpen(true),
    close,
    toggle,
    dispose() {
      document.removeEventListener('pointerdown', onDocPointerDown, true)
      window.removeEventListener('keydown', onKeyDown, true)
      root.remove()
    },
  }
}