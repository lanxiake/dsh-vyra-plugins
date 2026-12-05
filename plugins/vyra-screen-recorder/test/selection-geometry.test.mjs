/**
 * 框选浮层的几何：把 client.js 真跑一遍，再直接调用里面的
 * hitSelection / resizeSelection / handleRect。
 *
 * 源码里的静态断言只能证明"有这段代码"，这里证明的是"拖把手真的能改大小、
 * 拖框内真的能移动、而且不会跑出屏幕"。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const code = readFileSync(path.join(here, '..', 'client.js'), 'utf8')

function load() {
  let factory = null
  const sandbox = {
    console,
    TextEncoder,
    TextDecoder,
    setTimeout,
    clearTimeout,
    setInterval: () => 0,
    clearInterval() {},
    fetch: async () => ({ ok: true, text: async () => '{"ok":true}', headers: { get: () => '0' } }),
    navigator: { language: 'zh-CN' },
    localStorage: { getItem: () => null, setItem() {} },
    window: {
      __ModuleLoader__: { load: (value) => { factory = value.factory } },
      addEventListener() {},
      removeEventListener() {},
      innerWidth: 1280,
      innerHeight: 800,
      devicePixelRatio: 1,
    },
    document: {
      getElementById: () => null,
      createElement: () => ({ id: '', style: {}, className: '', setAttribute() {}, appendChild() {}, addEventListener() {} }),
      head: { appendChild() {} },
      body: { style: {}, appendChild() {} },
      querySelector: () => null,
      querySelectorAll: () => [],
    },
  }
  vm.createContext(sandbox)
  vm.runInContext(code, sandbox)
  const module = factory((name) => {
    if (name === 'react') {
      return {
        Fragment: 'Fragment',
        createElement: () => null,
        useEffect() {},
        useMemo: (fn) => fn(),
        useRef: (value) => ({ current: value }),
        useState: (value) => [value, () => {}],
      }
    }
    if (name === 'react-dom') return { createPortal: () => null }
    throw new Error('unknown module ' + name)
  })
  return module.__test
}

const api = load()

/** vm 沙箱里造出来的对象原型不同，deepStrictEqual 会误报——逐字段比。 */
function box(value) {
  return { x: value.x, y: value.y, w: value.w, h: value.h }
}

test('八个把手都挂在选区边上', () => {
  const sel = { x: 100, y: 100, w: 400, h: 200 }
  // HANDLES 是浮层画把手用的那张表：key + 方向。
  const byKey = {}
  for (const handle of api.HANDLES) byKey[handle.key] = handle
  assert.deepEqual(Object.keys(byKey).sort(), ['e', 'n', 'ne', 'nw', 's', 'se', 'sw', 'w'])
  const rects = {}
  for (const key of Object.keys(byKey)) rects[key] = api.handleRect(sel, byKey[key])
  // 角上的把手压在角上，边上的把手压在边的中点上。
  assert.ok(Math.abs(rects.nw.left + 5 - sel.x) < 0.01, '左上把手没在左上角')
  assert.ok(Math.abs(rects.se.top + 5 - (sel.y + sel.h)) < 0.01, '右下把手没在右下角')
  assert.ok(Math.abs(rects.n.top + 5 - sel.y) < 0.01 && Math.abs(rects.n.left + 5 - (sel.x + sel.w / 2)) < 0.01, '上把手没压在上边中点')
})

test('命中判断：把手 > 边 > 内部 > 外面', () => {
  const sel = { x: 100, y: 100, w: 400, h: 200 }
  assert.equal(api.hitSelection({ x: 100, y: 100 }, sel), 'nw')
  assert.equal(api.hitSelection({ x: 500, y: 300 }, sel), 'se')
  assert.equal(api.hitSelection({ x: 300, y: 100 }, sel), 'n')
  assert.equal(api.hitSelection({ x: 500, y: 200 }, sel), 'e')
  assert.equal(api.hitSelection({ x: 300, y: 200 }, sel), 'move')
  assert.equal(api.hitSelection({ x: 20, y: 20 }, sel), '')
  // 选区外的点击在屏幕上不是"移动"。
  assert.equal(api.hitSelection({ x: 100 + 400 + 80, y: 150 }, sel), '')
})

test('拖右下把手放大；拖左上把手缩小，右下角钉住不动', () => {
  const origin = { x: 100, y: 100, w: 200, h: 100 }
  const bounds = { x: 0, y: 0, w: 1280, h: 800 }

  const grown = api.resizeSelection(origin, 'se', { x: 400, y: 400 }, bounds)
  assert.deepEqual(box(grown), { x: 100, y: 100, w: 300, h: 300 })

  const shrunk = api.resizeSelection(origin, 'nw', { x: 150, y: 130 }, bounds)
  assert.equal(shrunk.x, 150)
  assert.equal(shrunk.y, 130)
  assert.equal(shrunk.x + shrunk.w, 300, '右下角应该钉住')
  assert.equal(shrunk.y + shrunk.h, 200, '右下角应该钉住')
  assert.ok(shrunk.w < origin.w && shrunk.h < origin.h, '左上把手没有缩小')
})

test('拖边只改一个方向', () => {
  const origin = { x: 100, y: 100, w: 200, h: 100 }
  const bounds = { x: 0, y: 0, w: 1280, h: 800 }
  const right = api.resizeSelection(origin, 'e', { x: 500, y: 999 }, bounds)
  assert.equal(right.w, 400)
  assert.equal(right.h, 100, '拖右边不应改变高度')
  const bottom = api.resizeSelection(origin, 's', { x: -50, y: 400 }, bounds)
  assert.equal(bottom.h, 300)
  assert.equal(bottom.w, 200, '拖下边不应改变宽度')
})

test('拖框内平移整个选区，且不越出屏幕', () => {
  const bounds = { x: 0, y: 0, w: 1280, h: 800 }
  const origin = { x: 100, y: 100, w: 200, h: 100, grabX: 50, grabY: 20 }
  // 光标从框内 (150, 120) 拖到 (350, 160)：选区跟着走同样的位移 (+200, +40)。
  const moved = api.resizeSelection(origin, 'move', { x: 350, y: 160 }, bounds)
  assert.deepEqual(box(moved), { x: 400, y: 240, w: 200, h: 100 })
  // 鼠标继续往右拖 50，选区也再走 50——和拖系统文件框的观感一致。
  const again = api.resizeSelection(origin, 'move', { x: 400, y: 160 }, bounds)
  assert.deepEqual(box(again), { x: 450, y: 240, w: 200, h: 100 })

  const farLeft = api.resizeSelection(origin, 'move', { x: -500, y: -500 }, bounds)
  assert.deepEqual(box(farLeft), { x: 0, y: 0, w: 200, h: 100 }, '平移跑出了左上角')

  const farRight = api.resizeSelection(origin, 'move', { x: 9999, y: 9999 }, bounds)
  assert.equal(farRight.x + farRight.w, bounds.w, '平移跑出了右边')
  assert.equal(farRight.y + farRight.h, bounds.h, '平移跑出了下边')
})

test('把手可以互相越过吗：不允许，最小 1 像素', () => {
  const bounds = { x: 0, y: 0, w: 1280, h: 800 }
  const origin = { x: 100, y: 100, w: 200, h: 100 }
  const crossed = api.resizeSelection(origin, 'se', { x: -100, y: -100 }, bounds)
  assert.ok(crossed.w >= 1 && crossed.h >= 1, '反向拖把手把选框拖成了负尺寸')
})
