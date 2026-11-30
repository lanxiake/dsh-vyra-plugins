import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createViewMode, VIEW, NATIVE_DEFAULTS, blurForOpacity } from '../src/client/view-mode.js'

/** 最小 DOM 替身：只要 dataset / style / pointerEvents。 */
function fakeRoot() {
  const props = {}
  return {
    dataset: {},
    style: {
      setProperty(k, v) { props[k] = v },
      removeProperty(k) { delete props[k] },
      getPropertyValue(k) { return props[k] ?? '' },
      pointerEvents: '',
    },
    _props: props,
  }
}

function fakeCanvas() {
  return { style: { pointerEvents: '' } }
}

function fakeStorage(initial = null) {
  let saved = initial
  return {
    load: () => saved,
    save: (v) => { saved = v },
    peek: () => saved,
  }
}

/* ---------------------------------------------------------- 模糊曲线 */

test('透明度 0 时模糊为 0（不渲染）', () => {
  assert.equal(blurForOpacity(0), 0)
})

test('透明度越高模糊越低', () => {
  const low = blurForOpacity(0.1)
  const mid = blurForOpacity(0.45)
  const high = blurForOpacity(0.7)
  assert.ok(low > mid, `0.1 应比 0.35 更模糊：${low} vs ${mid}`)
  assert.ok(mid > high, `0.35 应比 0.7 更模糊：${mid} vs ${high}`)
})

test('模糊有上限', () => {
  assert.ok(blurForOpacity(0.001) <= 4)
})

test('非法透明度不炸', () => {
  assert.equal(blurForOpacity(NaN), 0)
  assert.equal(blurForOpacity(undefined), 0)
  assert.equal(blurForOpacity(-1), blurForOpacity(0))
})

/* ---------------------------------------------------------- 视图模式 */

test('初始是场景模式', () => {
  const root = fakeRoot()
  const view = createViewMode({ root })
  assert.equal(view.getMode(), VIEW.SCENE)
  assert.equal(root.dataset.view, VIEW.SCENE)
})

test('切到 native 会设透明度和模糊，并关掉这层的指针事件', () => {
  const root = fakeRoot()
  const view = createViewMode({ root })
  view.setMode(VIEW.NATIVE)

  assert.equal(root.dataset.view, VIEW.NATIVE)
  assert.equal(root.style.getPropertyValue('--native-opacity'), String(NATIVE_DEFAULTS.opacity))
  assert.equal(root.style.getPropertyValue('--native-blur'), `${blurForOpacity(0.45)}px`)
  assert.equal(root.style.pointerEvents, 'none', '半透明时不能挡住原生界面')
})

test('切回 scene 会清掉透明度和模糊', () => {
  const root = fakeRoot()
  const view = createViewMode({ root })
  view.setMode(VIEW.NATIVE)
  view.setMode(VIEW.SCENE)

  assert.equal(root.dataset.view, VIEW.SCENE)
  assert.equal(root.style.getPropertyValue('--native-opacity'), '')
  assert.equal(root.style.getPropertyValue('--native-blur'), '')
  assert.equal(root.style.pointerEvents, '')
})

test('native 模式下画布不收鼠标事件', () => {
  const root = fakeRoot()
  const canvas = fakeCanvas()
  const view = createViewMode({ root, canvas })

  view.setMode(VIEW.NATIVE)
  assert.equal(canvas.style.pointerEvents, 'none')

  view.setMode(VIEW.SCENE)
  assert.equal(canvas.style.pointerEvents, '')
})

test('toggleNative 在 scene/native 之间来回', () => {
  const view = createViewMode({ root: fakeRoot() })
  assert.equal(view.getMode(), VIEW.SCENE)
  view.toggleNative()
  assert.equal(view.getMode(), VIEW.NATIVE)
  view.toggleNative()
  assert.equal(view.getMode(), VIEW.SCENE)
})

test('setMode 到同一模式返回 false，不重复同步', () => {
  const calls = []
  const view = createViewMode({ root: fakeRoot(), onChange: (m) => calls.push(m) })
  // 构造时会同步一次初始状态，这是有意的——订阅者要知道现在是 scene
  assert.equal(calls.length, 1)
  assert.equal(calls[0], VIEW.SCENE)

  assert.equal(view.setMode(VIEW.SCENE), false)
  assert.equal(calls.length, 1, '切到同一模式不该再通知')

  assert.equal(view.setMode(VIEW.NATIVE), true)
  assert.equal(calls.length, 2)
})

test('非法模式被拒绝', () => {
  const view = createViewMode({ root: fakeRoot() })
  assert.equal(view.setMode('hologram'), false)
  assert.equal(view.getMode(), VIEW.SCENE)
})

/* ---------------------------------------------------------- 透明度 */

test('透明度被钳制在 0 ~ maxOpacity', () => {
  const view = createViewMode({ root: fakeRoot() })
  view.setOpacity(5)
  assert.equal(view.getOpacity(), NATIVE_DEFAULTS.maxOpacity)
  view.setOpacity(-3)
  assert.equal(view.getOpacity(), 0)
})

test('超过 70% 会被压回来 —— 否则原生文字不可读', () => {
  const view = createViewMode({ root: fakeRoot() })
  view.setOpacity(0.95)
  assert.equal(view.getOpacity(), 0.7)
})

test('改透明度只在 native 模式下更新 DOM', () => {
  const root = fakeRoot()
  const view = createViewMode({ root })

  // scene 模式下改透明度不应该写 DOM
  view.setOpacity(0.2)
  assert.equal(root.style.getPropertyValue('--native-opacity'), '')

  view.setMode(VIEW.NATIVE)
  assert.equal(root.style.getPropertyValue('--native-opacity'), '0.2')
})

test('非法透明度被拒绝', () => {
  const view = createViewMode({ root: fakeRoot() })
  assert.equal(view.setOpacity(NaN), false)
  assert.equal(view.setOpacity('abc'), false)
})

/* ---------------------------------------------------------- 持久化 */

test('透明度会存下来', () => {
  const storage = fakeStorage()
  const view = createViewMode({ root: fakeRoot(), storage })
  view.setOpacity(0.5)
  assert.equal(storage.peek().nativeOpacity, 0.5)
})

test('启动时恢复上次的透明度', () => {
  const storage = fakeStorage({ nativeOpacity: 0.22 })
  const view = createViewMode({ root: fakeRoot(), storage })
  assert.equal(view.getOpacity(), 0.22)
})

test('存储里的脏数据被钳制', () => {
  const storage = fakeStorage({ nativeOpacity: 99 })
  const view = createViewMode({ root: fakeRoot(), storage })
  assert.equal(view.getOpacity(), NATIVE_DEFAULTS.maxOpacity)
})

test('存储读失败退回默认值', () => {
  const storage = {
    load: () => { throw new Error('boom') },
    save: () => {},
  }
  const view = createViewMode({ root: fakeRoot(), storage })
  assert.equal(view.getOpacity(), NATIVE_DEFAULTS.opacity)
})

test('模式不持久化 —— 每次启动都在场景里', () => {
  const storage = fakeStorage({ view: 'native', nativeOpacity: 0.3 })
  const view = createViewMode({ root: fakeRoot(), storage })
  assert.equal(view.getMode(), VIEW.SCENE, '打开就该是在房间里，不是在干活')
})

/* ---------------------------------------------------------- 清理 */

test('dispose 清掉所有内联样式', () => {
  const root = fakeRoot()
  const view = createViewMode({ root })
  view.setMode(VIEW.NATIVE)
  view.dispose()

  assert.equal(root.dataset.view, undefined)
  assert.equal(root.style.getPropertyValue('--native-opacity'), '')
  assert.equal(root.style.pointerEvents, '')
})