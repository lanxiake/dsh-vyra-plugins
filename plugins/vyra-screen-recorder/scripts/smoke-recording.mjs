// 手动冒烟：渲染录制中的悬浮条与区域录制框选浮层，打印结构供人工核对（不进测试套件）。
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

const code = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
const nodes = []
let factory = null
const fake = () => ({ id: '', style: {}, textContent: '', className: '', setAttribute() {}, appendChild() {}, addEventListener() {}, removeEventListener() {} })
const sandbox = {
  console, TextEncoder, TextDecoder, setTimeout, clearTimeout,
  setInterval: () => 0, clearInterval() {},
  fetch: async () => ({ ok: true, text: async () => '{"ok":true}', headers: { get: () => '0' } }),
  navigator: { language: 'zh-CN' },
  localStorage: { getItem: () => null, setItem() {} },
  Image: class { set src(_v) {} },
  Blob: class { constructor() { this.size = 0 } },
  URL: { createObjectURL: () => 'blob:x', revokeObjectURL() {} },
  requestAnimationFrame: (fn) => setTimeout(fn, 0),
  window: {
    __ModuleLoader__: { load: (value) => { factory = value.factory } },
    addEventListener() {}, removeEventListener() {}, innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1,
  },
  document: {
    getElementById: () => null, createElement: fake,
    head: { appendChild() {} }, body: { style: {}, appendChild() {} },
    querySelector: () => null, querySelectorAll: () => [],
  },
}
vm.createContext(sandbox)
vm.runInContext(code, sandbox)

const React = {
  Fragment: 'Fragment',
  createElement: (type, props, ...kids) => {
    const node = { type, props: props || {}, children: kids.flat(4).filter((c) => c !== null && c !== undefined && c !== false) }
    nodes.push(node)
    if (typeof type === 'function') {
      const rendered = type(node.props)
      if (rendered && typeof rendered === 'object') { node.rendered = rendered; node.children = [rendered] }
    }
    return node
  },
  useEffect: () => {},
  useMemo: (fn) => fn(),
  useRef: (value) => ({ current: value }),
  useState: (value) => [value, () => {}],
}
const module = factory((name) => (name === 'react' ? React : { createPortal: (x) => x }))
const registered = {}
module.apply({
  effect: (fn) => { const dispose = fn(); if (typeof dispose === 'function') dispose() },
  slots: { inject: (_n, cb) => cb(), register: (options, component) => { registered[options.name] = component; return () => {} } },
})

function byClass(cls) {
  const out = []
  const walk = (arr) => {
    for (const node of arr) {
      const value = node.props && node.props.className
      if (typeof value === 'string' && value.includes(cls)) out.push(node)
      walk(node.children || [])
    }
  }
  walk(nodes)
  return out
}

function render(state) {
  module.__test.setState(state)
  nodes.length = 0
  const tree = registered['shell.overlay']({})
  const walk = (node) => {
    if (!node || typeof node !== 'object' || !node.props) return
    if (!nodes.includes(node)) nodes.push(node)
    for (const child of node.children || []) walk(child)
  }
  walk(tree)
}

console.log('== 录制中：屏幕上的停止按钮 ==')
render({ phase: 'recording', shot: null, picker: null, recording: { startedAt: Date.now() - 65000 } })
const pill = byClass('vsr-rec-pill-floating')[0]
const stop = byClass('vsr-rec-stop')[0]
console.log('悬浮条渲染：', Boolean(pill))
console.log('计时文字：', pill && pill.children.flat(3).filter((x) => typeof x === 'string').join(''))
console.log('停止按钮文案：', stop && stop.children.flat().filter((x) => typeof x === 'string').join(''))
console.log('停止按钮 title：', stop && stop.props.title)
console.log('停止按钮可点：', Boolean(stop && stop.props.onClick))

console.log('== 录屏框选：整个桌面预置整屏 / 显示器预置那块屏幕 ==')
render({
  phase: 'idle',
  recording: null,
  shot: { mode: 'region', url: 'blob:x', imageW: 2560, imageH: 1440, virtual: { x: 0, y: 0, w: 2560, h: 1440 }, preset: { x: 0, y: 0, w: 2560, h: 1440 }, options: { includeSystemAudio: false, includeMic: false } },
})
const primary = byClass('vsr-btn-primary').map((n) => n.children.flat().filter((x) => typeof x === 'string').join(''))
console.log('主按钮：', JSON.stringify(primary[0]))
console.log('标注工具条不出现：', byClass('vsr-tool').length === 0)
console.log('顶部提示：', byClass('vsr-shot-topbar')[0].children.flat(3).filter((x) => typeof x === 'string').join(' | '))
