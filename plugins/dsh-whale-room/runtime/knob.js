/**
 * 右下角小浮钮 + 「房间设置」面板（类似 dsh-video-skin 的右下角圆钮）。
 *
 * 面板里可以切换：
 *   · 模式：背景模式（skin，纯 DSH 原生 UI + 透明化）/ 沉浸模式（immersive，Dock + HUD）
 *   · 场景：晴海小岛 / 云上书房 / 玻璃海
 *   · 界面不透明度（默认 35%）与背景蒙版（默认 6%）
 *   · 暂停动画 / 收起沙滩工位 / 重置镜头
 */
import { MODES, SCENE_OPTIONS } from './constants.js'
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

  /* ---------- 滑块 ---------- */
  const alphaOut = el('output', { text: '35%' })
  const alphaInput = el('input', {
    type: 'range',
    class: 'whale-range',
    'aria-label': '界面不透明度',
    min: '10',
    max: '100',
    step: '1',
    value: '35',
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
      el('div', { class: 'whale-row' }, [el('div', { class: 'whale-row-label' }, [el('span', { text: '场景' })]), sceneSeg]),
      el('div', { class: 'whale-row' }, [
        el('div', { class: 'whale-row-label' }, [el('span', { text: '界面不透明度' }), alphaOut]),
        alphaInput,
      ]),
      el('div', { class: 'whale-row' }, [
        el('div', { class: 'whale-row-label' }, [el('span', { text: '背景蒙版' }), veilOut]),
        veilInput,
      ]),
      el('div', { class: 'whale-row' }, [
        el('div', { class: 'whale-toggle-row' }, [el('span', { text: '暂停动画' }), pauseSwitch]),
        el('div', { class: 'whale-toggle-row' }, [el('span', { text: '收起沙滩工位' }), officeSwitch]),
      ]),
      el('div', { class: 'whale-panel-foot' }, [
        el('span', { text: '沉浸模式：WASD 散步 · 点击场景走动 · 鼠标移到屏幕底部呼出 Dock' }),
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
  document.addEventListener('pointerdown', onDocPointerDown, true)
  document.addEventListener('keydown', onKeyDown, true)

  function refresh(next) {
    for (const [mode, btn] of modeButtons) btn.setAttribute('aria-pressed', String(next.mode === mode))
    for (const [id, btn] of sceneButtons) btn.setAttribute('aria-pressed', String(next.scene === id))
    const alphaPct = Math.round(next.surfaceAlpha * 100)
    if (document.activeElement !== alphaInput) alphaInput.value = String(alphaPct)
    alphaOut.textContent = `${alphaPct}%`
    const veilPct = Math.round(next.veil * 100)
    if (document.activeElement !== veilInput) veilInput.value = String(veilPct)
    veilOut.textContent = `${veilPct}%`
    pauseSwitch.setAttribute('aria-checked', String(!!next.paused))
    officeSwitch.setAttribute('aria-checked', String(next.officeOpen !== false))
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
      document.removeEventListener('keydown', onKeyDown, true)
      root.remove()
    },
  }
}