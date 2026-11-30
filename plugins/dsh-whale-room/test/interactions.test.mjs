import { test } from 'node:test'
import assert from 'node:assert/strict'

/**
 * 交互状态机的测试。
 *
 * 这个模块依赖 DOM 和 window，Node 里没有。所以用最小替身：
 * 一个假的 globalThis，只提供 addEventListener / removeEventListener。
 * 这样能测到「状态流转」和「事件绑定的先后顺序」，
 * 不需要真的浏览器。
 */

function makeFakeTarget() {
  const map = new Map()
  return {
    addEventListener(type, fn, opts) {
      const key = `${type}:${opts?.capture ? 'c' : 'b'}`
      if (!map.has(key)) map.set(key, new Set())
      map.get(key).add(fn)
    },
    removeEventListener(type, fn, opts) {
      const key = `${type}:${opts?.capture ? 'c' : 'b'}`
      map.get(key)?.delete(fn)
    },
    _fire(type, event) {
      for (const key of [`${type}:c`, `${type}:b`]) {
        for (const fn of map.get(key) ?? []) fn(event)
      }
    },
    _count() {
      let n = 0
      for (const set of map.values()) n += set.size
      return n
    },
  }
}

/** 造一个最小的 world 替身。 */
function makeWorld({ walkable = true, walkMs = 50 } = {}) {
  const calls = []
  return {
    calls,
    setHover: (id) => calls.push(['setHover', id]),
    setAction: (a) => calls.push(['setAction', a]),
    greet: () => calls.push(['greet']),
    pick: () => null,
    projectStation: () => ({ x: 100, y: 100 }),
    screenToGround: () => ({ x: 0, z: 2 }),
    labelPositions: () => ({}),
    walkTo: (p) => {
      calls.push(['walkTo', p])
      return walkable
    },
    walkDuration: () => walkMs,
  }
}

function makeDom() {
  const root = makeFakeTarget()
  root.dataset = {}
  const canvas = makeFakeTarget()
  canvas.style = {}
  const closeBtn = { focus() {} }
  return {
    root,
    canvas,
    chat: { setAttribute() {}, removeAttribute() {} },
    panel: { querySelector: () => closeBtn },
    panelTitle: { textContent: '' },
    panelKicker: { textContent: '' },
    panelBody: { replaceChildren() {} },
    highlightLabel: () => {},
    renderPanel: () => {},
  }
}

/** 导入前先把 window 塞进 globalThis（interactions.js 里直接用了 window）。 */
async function loadInteractions() {
  const win = makeFakeTarget()
  globalThis.window = win
  const mod = await import('../src/client/interactions.js')
  return { mod, win }
}

function makeHost() {
  return {
    label: (_k, f) => f,
    focusInput() {},
    blurInput() {},
    isInputFocused: () => false,
    onPanelOpen() {},
    onPanelClose() {},
    onCharacterClick() {},
  }
}

/* ---------------------------------------------------------- 测试 */

test('创建后处于 idle 阶段', async () => {
  const { mod } = await loadInteractions()
  const world = makeWorld()
  const dom = makeDom()
  const ic = mod.createInteractions({ world, stations: [], dom, host: makeHost(), onExit() {} })
  assert.equal(ic.getPhase(), mod.PHASE.IDLE)
  assert.equal(ic.getOpenId(), null)
  ic.dispose()
})

test('openPanel 进入 panel 阶段并同步 DOM', async () => {
  const { mod } = await loadInteractions()
  const world = makeWorld()
  const dom = makeDom()
  const ic = mod.createInteractions({
    world,
    stations: [{ id: 'stall', title: '杂货铺', sub: '市场' }],
    dom,
    host: makeHost(),
    onExit() {},
  })

  ic.openPanel({ id: 'stall', title: '杂货铺', sub: '市场' })
  assert.equal(ic.getPhase(), mod.PHASE.PANEL)
  assert.equal(ic.getOpenId(), 'stall')
  assert.equal(dom.root.dataset.panel, 'true')
  ic.dispose()
})

test('closePanel 回到 idle 并恢复聊天区', async () => {
  const { mod } = await loadInteractions()
  const world = makeWorld()
  const dom = makeDom()
  const ic = mod.createInteractions({ world, stations: [], dom, host: makeHost(), onExit() {} })

  ic.openPanel({ id: 'stall', title: 'x', sub: 'y' })
  ic.closePanel()
  assert.equal(ic.getPhase(), mod.PHASE.IDLE)
  assert.equal(ic.getOpenId(), null)
  assert.equal(dom.root.dataset.panel, 'false')
  ic.dispose()
})

test('visitStation 会走到家具、招手、然后开面板', async () => {
  const { mod } = await loadInteractions()
  const world = makeWorld({ walkMs: 30 })
  const dom = makeDom()
  const ic = mod.createInteractions({
    world,
    stations: [{ id: 'stall', title: '杂货铺', sub: '市场' }],
    dom,
    host: makeHost(),
    onExit() {},
  })

  await ic.visitStation({ id: 'stall', title: '杂货铺', sub: '市场' })

  const kinds = world.calls.map((c) => c[0])
  assert.ok(kinds.includes('walkTo'), '应该调用 walkTo')
  assert.ok(kinds.includes('greet'), '应该调用 greet')
  assert.equal(ic.getPhase(), mod.PHASE.PANEL, '最后应该进 panel 阶段')
  ic.dispose()
})

test('walkTo 返回 false 时直接开面板，不卡住', async () => {
  const { mod } = await loadInteractions()
  const world = makeWorld({ walkable: false })
  const dom = makeDom()
  const ic = mod.createInteractions({
    world,
    stations: [{ id: 'stall', title: 'x', sub: 'y' }],
    dom,
    host: makeHost(),
    onExit() {},
  })

  await ic.visitStation({ id: 'stall', title: 'x', sub: 'y' })
  // 走不过去也必须能开面板——功能优先于演出
  assert.equal(ic.getPhase(), mod.PHASE.PANEL)
  ic.dispose()
})

test('Esc 的优先级：面板 → 取消移动 → 退出', async () => {
  const { mod, win } = await loadInteractions()
  const world = makeWorld()
  const dom = makeDom()
  let exited = 0
  const ic = mod.createInteractions({
    world,
    stations: [],
    dom,
    host: makeHost(),
    onExit: () => { exited++ },
  })

  const esc = { key: 'Escape', preventDefault() {}, stopPropagation() {} }

  // 1) 面板开着 → 只关面板
  ic.openPanel({ id: 'stall', title: 'x', sub: 'y' })
  win._fire('keydown', esc)
  assert.equal(ic.getPhase(), mod.PHASE.IDLE)
  assert.equal(exited, 0, '关面板时不应该退出')

  // 2) 没有面板 → 退出
  win._fire('keydown', esc)
  assert.equal(exited, 1)

  ic.dispose()
})

test('dispose 后所有监听器都被摘掉', async () => {
  const { mod, win } = await loadInteractions()
  const world = makeWorld()
  const dom = makeDom()
  const ic = mod.createInteractions({ world, stations: [], dom, host: makeHost(), onExit() {} })

  assert.ok(win._count() > 0, '创建后应该有监听器')
  ic.dispose()
  assert.equal(win._count(), 0, 'dispose 后 window 上不能留监听')
  assert.equal(dom.canvas._count(), 0, 'canvas 上不能留监听')
})

test('重复 visitStation 同一件家具不会重走', async () => {
  const { mod } = await loadInteractions()
  const world = makeWorld({ walkMs: 20 })
  const dom = makeDom()
  const station = { id: 'stall', title: 'x', sub: 'y' }
  const ic = mod.createInteractions({ world, stations: [station], dom, host: makeHost(), onExit() {} })

  await ic.visitStation(station)
  const walksAfterFirst = world.calls.filter((c) => c[0] === 'walkTo').length

  await ic.visitStation(station)
  const walksAfterSecond = world.calls.filter((c) => c[0] === 'walkTo').length

  assert.equal(walksAfterSecond, walksAfterFirst, '面板已经开着时不应该再走一遍')
  ic.dispose()
})

test('setHover 同时更新场景和名牌高亮', async () => {
  const { mod } = await loadInteractions()
  const world = makeWorld()
  const dom = makeDom()
  const highlights = []
  dom.highlightLabel = (id) => highlights.push(id)
  const ic = mod.createInteractions({ world, stations: [], dom, host: makeHost(), onExit() {} })

  ic.setHover('bookshelf')
  assert.deepEqual(world.calls.at(-1), ['setHover', 'bookshelf'])
  assert.deepEqual(highlights, ['bookshelf'])
  ic.dispose()
})