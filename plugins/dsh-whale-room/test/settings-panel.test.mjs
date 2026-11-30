import { test } from 'node:test'
import assert from 'node:assert/strict'

/**
 * 设置面板的测试。
 *
 * 需要一个最小 DOM。这里不引 jsdom（会增加依赖），而是手写一个
 * 够用的替身：只支持 createElement / append / querySelector 这些
 * 测试真正用到的 API。
 *
 * 如果将来面板变复杂到需要真实 DOM，再换成 jsdom 不迟。
 */

function makeElement(tag = 'div') {
  const el = {
    tagName: tag.toUpperCase(),
    className: '',
    textContent: '',
    dataset: {},
    style: { setProperty() {} },
    children: [],
    _listeners: new Map(),
    _attrs: {},
    appendChild(c) { this.children.push(c); c.parent = this; return c },
    append(...cs) { for (const c of cs) this.appendChild(c) },
    replaceChildren(...cs) { this.children = []; for (const c of cs) this.appendChild(c) },
    addEventListener(type, fn) {
      if (!this._listeners.has(type)) this._listeners.set(type, [])
      this._listeners.get(type).push(fn)
    },
    setAttribute(k, v) { this._attrs[k] = v },
    getAttribute(k) { return this._attrs[k] },
    querySelector(sel) { return find(this, sel) },
    querySelectorAll(sel) { return findAll(this, sel) },
    _fire(type) { for (const fn of this._listeners.get(type) ?? []) fn() },
  }
  // select 的 value 用真实字段
  if (tag === 'select' || tag === 'option') el.value = ''
  return el
}

function matches(el, sel) {
  // 只支持 .class 和 tag 两种选择器
  if (sel.startsWith('.')) return el.className.split(/\s+/).includes(sel.slice(1))
  return el.tagName === sel.toUpperCase()
}

function find(root, sel) {
  for (const c of root.children) {
    if (matches(c, sel)) return c
    const hit = find(c, sel)
    if (hit) return hit
  }
  return null
}

function findAll(root, sel) {
  const out = []
  const walk = (n) => {
    for (const c of n.children) {
      if (matches(c, sel)) out.push(c)
      walk(c)
    }
  }
  walk(root)
  return out
}

/** 全局注入一个最小 document。**必须 await** —— import 是异步的。 */
async function withDom(fn) {
  const prev = globalThis.document
  globalThis.document = {
    createElement: (tag) => makeElement(tag),
  }
  try {
    return await fn()
  } finally {
    globalThis.document = prev
  }
}

async function load() {
  return import('../src/client/config/settings-panel.js')
}

/** 造一份 resolveLayout 形状的输入。 */
function fakeLayout(overrides = {}) {
  const binding = (cap) => ({
    capability: cap, presentation: 'side-panel', approach: 'walk-greet', preview: 'none',
  })
  const item = (id, title, zone, cap) => ({
    anchor: { id, title, zone, accent: '#fff', rect: {}, anchor: {} },
    binding: binding(cap),
    capability: cap ? { id: cap } : null,
  })
  const items = [
    item('bookshelf', '书架', 'learn', 'sessions.list'),
    item('console', '控制台', 'settings', 'room.settings'),
    item('lonely', '空位', 'works', null),
  ]
  return {
    items,
    byId: new Map(items.map((i) => [i.anchor.id, i])),
    missing: [],
    ...overrides,
  }
}

const CAPS = [
  { id: 'sessions.list', label: '历史会话' },
  { id: 'room.settings', label: '房间设置' },
]

/* ---------------------------------------------------------- 测试 */

test('每个锚点渲染一行', () => withDom(async () => {
  const { createSettingsPanel } = await load()
  const nodes = createSettingsPanel({
    layout: fakeLayout(),
    capabilities: CAPS,
    bindings: {},
    onChange: () => true,
    onReset: () => {},
  })
  const rows = []
  const walk = (n) => {
    for (const c of n.children) {
      if (c.className.includes('dsh-whale-room-setting-row')) rows.push(c)
      walk(c)
    }
  }
  walk(nodes[0])
  assert.equal(rows.length, 3)
}))

test('每行有 4 个下拉：功能 / 样式 / 交互 / 角标', () => withDom(async () => {
  const { createSettingsPanel } = await load()
  const nodes = createSettingsPanel({
    layout: fakeLayout(),
    capabilities: CAPS,
    bindings: {},
    onChange: () => true,
  })
  const selects = []
  const walk = (n) => {
    for (const c of n.children) {
      if (c.tagName === 'SELECT') selects.push(c)
      walk(c)
    }
  }
  walk(nodes[0])
  assert.equal(selects.length, 12, '3 个锚点 × 4 个下拉')
}))

test('功能下拉包含「不接任何功能」选项', () => withDom(async () => {
  const { createSettingsPanel } = await load()
  const nodes = createSettingsPanel({
    layout: fakeLayout(),
    capabilities: CAPS,
    bindings: {},
    onChange: () => true,
  })
  const firstSelect = (function find(n) {
    for (const c of n.children) {
      if (c.tagName === 'SELECT') return c
      const hit = find(c)
      if (hit) return hit
    }
    return null
  })(nodes[0])
  assert.equal(firstSelect.children.length, CAPS.length + 1)
  assert.equal(firstSelect.children[0].value, '')
}))

test('当前绑定值被选中', () => withDom(async () => {
  const { createSettingsPanel } = await load()
  const nodes = createSettingsPanel({
    layout: fakeLayout(),
    capabilities: CAPS,
    bindings: {},
    onChange: () => true,
  })
  const firstSelect = (function find(n) {
    for (const c of n.children) {
      if (c.tagName === 'SELECT') return c
      const hit = find(c)
      if (hit) return hit
    }
    return null
  })(nodes[0])
  const selected = firstSelect.children.find((o) => o.selected)
  assert.equal(selected.value, 'sessions.list')
}))

test('改功能下拉会触发 onChange 并带上新绑定', () => withDom(async () => {
  const { createSettingsPanel } = await load()
  const calls = []
  const nodes = createSettingsPanel({
    layout: fakeLayout(),
    capabilities: CAPS,
    bindings: { mailbox: { capability: 'x' } },
    onChange: (next) => { calls.push(next); return true },
  })
  const firstSelect = (function find(n) {
    for (const c of n.children) {
      if (c.tagName === 'SELECT') return c
      const hit = find(c)
      if (hit) return hit
    }
    return null
  })(nodes[0])

  firstSelect.value = 'room.settings'
  firstSelect._fire('change')

  assert.equal(calls.length, 1)
  // 只改 bookshelf，其它绑定（mailbox）必须保留
  assert.equal(calls[0].bookshelf.capability, 'room.settings')
  assert.equal(calls[0].mailbox.capability, 'x')
}))

test('选空值表示解绑，capability 变成 null', () => withDom(async () => {
  const { createSettingsPanel } = await load()
  const calls = []
  const nodes = createSettingsPanel({
    layout: fakeLayout(),
    capabilities: CAPS,
    bindings: {},
    onChange: (next) => { calls.push(next); return true },
  })
  const firstSelect = (function find(n) {
    for (const c of n.children) {
      if (c.tagName === 'SELECT') return c
      const hit = find(c)
      if (hit) return hit
    }
    return null
  })(nodes[0])

  firstSelect.value = ''
  firstSelect._fire('change')
  assert.equal(calls[0].bookshelf.capability, null)
}))

test('保存失败时显示错误', () => withDom(async () => {
  const { createSettingsPanel } = await load()
  const nodes = createSettingsPanel({
    layout: fakeLayout(),
    capabilities: CAPS,
    bindings: {},
    onChange: () => false,   // 存盘失败
  })
  const firstSelect = (function find(n) {
    for (const c of n.children) {
      if (c.tagName === 'SELECT') return c
      const hit = find(c)
      if (hit) return hit
    }
    return null
  })(nodes[0])

  firstSelect.value = ''
  firstSelect._fire('change')

  const status = (function find(n) {
    for (const c of n.children) {
      if (c.getAttribute('role') === 'status') return c
      const hit = find(c)
      if (hit) return hit
    }
    return null
  })(nodes[0])
  assert.equal(status.dataset.error, 'true')
  assert.match(status.textContent, /保存失败/)
}))

test('保存成功时显示「已保存」', () => withDom(async () => {
  const { createSettingsPanel } = await load()
  const nodes = createSettingsPanel({
    layout: fakeLayout(),
    capabilities: CAPS,
    bindings: {},
    onChange: () => true,
  })
  const firstSelect = (function find(n) {
    for (const c of n.children) {
      if (c.tagName === 'SELECT') return c
      const hit = find(c)
      if (hit) return hit
    }
    return null
  })(nodes[0])
  firstSelect.value = ''
  firstSelect._fire('change')

  const status = (function find(n) {
    for (const c of n.children) {
      if (c.getAttribute('role') === 'status') return c
      const hit = find(c)
      if (hit) return hit
    }
    return null
  })(nodes[0])
  assert.equal(status.textContent, '已保存')
  assert.equal(status.dataset.error, 'false')
}))

test('能力缺失的锚点显示警告', () => withDom(async () => {
  const { createSettingsPanel } = await load()
  const layout = fakeLayout({ missing: ['lonely'] })
  const nodes = createSettingsPanel({
    layout,
    capabilities: CAPS,
    bindings: {},
    onChange: () => true,
  })
  const warned = (function walk(n, acc = []) {
    for (const c of n.children) {
      if (c.className.includes('dsh-whale-room-warn')) acc.push(c)
      walk(c, acc)
    }
    return acc
  })(nodes[0])
  assert.equal(warned.length, 1)
  assert.match(warned[0].textContent, /找不到了/)
}))

test('恢复默认按钮触发 onReset', () => withDom(async () => {
  const { createSettingsPanel } = await load()
  let reset = 0
  const nodes = createSettingsPanel({
    layout: fakeLayout(),
    capabilities: CAPS,
    bindings: {},
    onChange: () => true,
    onReset: () => { reset++ },
  })
  const btn = (function walk(n) {
    for (const c of n.children) {
      if (c.tagName === 'BUTTON' && c.textContent.includes('恢复默认')) return c
      const hit = walk(c)
      if (hit) return hit
    }
    return null
  })(nodes[0])
  assert.ok(btn, '应该有恢复默认按钮')
  btn._fire('click')
  assert.equal(reset, 1)
}))

test('提供 onOpenSettings 时才出现「打开 DSH 设置」', () => withDom(async () => {
  const { createSettingsPanel } = await load()

  const without = createSettingsPanel({
    layout: fakeLayout(), capabilities: CAPS, bindings: {}, onChange: () => true,
  })
  const nativeWithout = (function walk(n) {
    for (const c of n.children) {
      if (c.tagName === 'BUTTON' && c.textContent.includes('DSH 设置')) return c
      const hit = walk(c)
      if (hit) return hit
    }
    return null
  })(without[0])
  assert.equal(nativeWithout, null)

  let opened = 0
  const withIt = createSettingsPanel({
    layout: fakeLayout(), capabilities: CAPS, bindings: {},
    onChange: () => true,
    onOpenSettings: () => { opened++ },
  })
  const nativeWith = (function walk(n) {
    for (const c of n.children) {
      if (c.tagName === 'BUTTON' && c.textContent.includes('DSH 设置')) return c
      const hit = walk(c)
      if (hit) return hit
    }
    return null
  })(withIt[0])
  assert.ok(nativeWith)
  nativeWith._fire('click')
  assert.equal(opened, 1)
}))