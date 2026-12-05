// 手动冒烟：把截图/框选浮层真的渲染一遍，打印结构供人工核对（不进测试套件）。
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
    addEventListener() {}, removeEventListener() {}, innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1.5,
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
    // 函数组件就这么调用一次，把它的返回树也拼进来（真实 React 也这么做）。
    if (typeof type === 'function') {
      const rendered = type(node.props)
      if (rendered && typeof rendered === 'object') {
        node.rendered = rendered
        node.children = [rendered]
      }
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
const ctx = {
  effect: (fn) => { const dispose = fn(); if (typeof dispose === 'function') dispose() },
  slots: { inject: (_n, cb) => cb(), register: (options, component) => { registered[options.name] = component; return () => {} } },
}
module.apply(ctx)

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

function render(mode) {
  module.__test.setState({
    shot: {
      mode,
      url: 'blob:x',
      imageW: 2560,
      imageH: 1440,
      virtual: { x: 0, y: 0, w: 2560, h: 1440 },
      options: mode === 'region' ? { includeSystemAudio: false, includeMic: false } : null,
    },
  })
  nodes.length = 0
  const tree = registered['shell.overlay']({})
  // 组件节点在 mock createElement 时就记进 nodes 了，这里再递归补一遍：
  // 有的孩子是直接返回值，不是经 createElement 建的。
  const walk = (node) => {
    if (!node || typeof node !== 'object' || !node.props) return
    if (!nodes.includes(node)) nodes.push(node)
    for (const child of node.children || []) walk(child)
  }
  walk(tree)
  console.log('  nodes after render =', nodes.length, 'top class =', nodes[0] && nodes[0].props && nodes[0].props.className)
  for (const node of nodes) console.log('   node:', node.type, JSON.stringify(node.props && node.props.className), 'children:', (node.children || []).length)
}

render('shot')
const overlay = byClass('vsr-overlay-shot')
const capture = byClass('vsr-overlay-capture')
const wrap = byClass('vsr-shot-wrap')[0]
console.log('== 截图浮层（自定义区域 / 快捷键） ==')
console.log('浮层渲染：', overlay.length === 1, '| 铺满窗口标记：', capture.length === 1)
console.log('底图尺寸：', wrap.props.style.width + 'x' + wrap.props.style.height, '(window 1280x800, dpr 1.5)')
console.log('鼠标事件齐备：', ['onMouseDown', 'onMouseMove', 'onMouseUp', 'onMouseLeave'].every((k) => typeof wrap.props[k] === 'function'))
console.log('光标：', wrap.props.style.cursor)
const topbar = byClass('vsr-shot-topbar')[0]
const texts = (topbar.children || []).flatMap((child) => (typeof child === 'string' ? [child] : ((child.props && child.children) || []).flat().filter((x) => typeof x === 'string')))
console.log('顶部提示：', JSON.stringify(texts))
const primaries = byClass('vsr-btn-primary').map((n) => n.children.flat().filter((x) => typeof x === 'string').join(''))
console.log('主按钮：', JSON.stringify(primaries))
console.log('标注工具条 / 框选工具条：', byClass('vsr-tool').length, '/', byClass('vsr-toolbar-floating').length)
console.log('图片与画布层：', byClass('vsr-shot-image').length, byClass('vsr-shot-canvas').length)

render('region')
const primaries2 = byClass('vsr-btn-primary').map((n) => n.children.flat().filter((x) => typeof x === 'string').join(''))
console.log('== 区域录制框选 ==')
console.log('主按钮：', JSON.stringify(primaries2))
console.log('标注工具条不出现：', byClass('vsr-tool').length === 0)
