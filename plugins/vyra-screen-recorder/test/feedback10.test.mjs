/**
 * 第十轮反馈回归：
 *   1. 录屏「画面效果 → 点击涟漪」支持自定义颜色（色块快选 + 取色器），
 *      宿主保存设置时校验 #rgb / #rrggbb 并回退默认色
 *   2. 点击涟漪更明显：半径随分辨率放大、线更粗、带深色描边、衰减更慢
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'
import { __test as hostTest } from '../index.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.join(here, '..')
const source = readFileSync(path.join(root, 'src', 'client.body.js'), 'utf8')
const built = readFileSync(path.join(root, 'client.js'), 'utf8')
const host = readFileSync(path.join(root, 'index.js'), 'utf8')

function loadClient() {
  let factory = null
  const fake = () => ({
    id: '', style: {}, textContent: '', className: '',
    setAttribute() {}, appendChild() {}, addEventListener() {}, removeEventListener() {},
  })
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
    Image: class { set src(_value) {} },
    Blob: class { constructor() { this.size = 0 } },
    URL: { createObjectURL: () => 'blob:x', revokeObjectURL() {} },
    requestAnimationFrame: fn => setTimeout(fn, 0),
    window: {
      __ModuleLoader__: { load: value => { factory = value.factory } },
      addEventListener() {}, removeEventListener() {}, innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1,
    },
    document: {
      getElementById: () => null,
      createElement: fake,
      head: { appendChild() {} },
      body: { style: {}, appendChild() {} },
      querySelector: () => null,
      querySelectorAll: () => [],
    },
  }
  vm.createContext(sandbox)
  vm.runInContext(built, sandbox)
  const React = {
    Fragment: 'Fragment',
    createElement: () => null,
    useEffect() {},
    useMemo: fn => fn(),
    useRef: value => ({ current: value }),
    useState: value => [value, () => {}],
  }
  const module = factory(name => {
    if (name === 'react') return React
    if (name === 'react-dom') return { createPortal: x => x }
    throw new Error('unknown module ' + name)
  })
  return module.__test
}

const C = loadClient()

test('涟漪颜色解析：#rgb / #rrggbb 规范化，非法值回退默认色', () => {
  assert.equal(C.normalizeRippleColor('#0A8'), '#00aa88')
  assert.equal(C.normalizeRippleColor('#12AB34'), '#12ab34')
  assert.equal(C.normalizeRippleColor('  #00c7be  '), '#00c7be')
  assert.equal(C.normalizeRippleColor('red'), '#ff3b30')
  assert.equal(C.normalizeRippleColor(''), '#ff3b30')
  assert.equal(C.normalizeRippleColor(undefined), '#ff3b30')
  assert.equal(C.normalizeRippleColor('#12345'), '#ff3b30')
  assert.equal(C.rippleColorRgba('#ff3b30', 0.5), 'rgba(255,59,48,0.500)')
  assert.equal(C.rippleColorRgba('#007aff', 2), 'rgba(0,122,255,1.000)')
  assert.equal(C.rippleColorRgba('bogus', 0.25), 'rgba(255,59,48,0.250)')
})

test('宿主保存设置时校验并规范化涟漪颜色', () => {
  const { normalizeSettings } = hostTest
  assert.equal(normalizeSettings({}).effects.clickRippleColor, '#ff3b30')
  assert.equal(normalizeSettings({ effects: { clickRippleColor: '#0A8' } }).effects.clickRippleColor, '#00aa88')
  assert.equal(normalizeSettings({ effects: { clickRippleColor: '#12AB34' } }).effects.clickRippleColor, '#12ab34')
  assert.equal(normalizeSettings({ effects: { clickRippleColor: 'javascript:alert(1)' } }).effects.clickRippleColor, '#ff3b30')
  assert.match(host, /function normalizeColor\(value, fallback\)/, '宿主缺少颜色规范化函数')
  assert.match(host, /clickRippleColor: normalizeColor\(effects\.clickRippleColor/, '设置保存没有接颜色校验')
})

test('点击涟漪更明显：衰减更慢、外圈随分辨率放大且带深色描边', () => {
  const early = C.rippleLayersAt(50, 84, 'single')[0]
  const mid = C.rippleLayersAt(250, 84, 'single')[0]
  const late = C.rippleLayersAt(450, 84, 'single')[0]
  assert.ok(mid.opacity > 0.6, '中段透明度应该仍然清楚，实际 ' + mid.opacity)
  assert.ok(late.opacity < mid.opacity && mid.opacity < early.opacity)
  assert.ok(early.kind === 'ring')
  const solid = C.rippleLayersAt(30, 84, 'solid')
  assert.equal(solid.length, 2)
  assert.ok(solid.some(layer => layer.kind === 'core'), '实心样式的中心圆没有标记为 core')

  const drawStart = source.indexOf('function drawCursorFrame(')
  const drawEnd = source.indexOf('if (image === null) return', drawStart)
  const draw = source.slice(drawStart, drawEnd)
  assert.match(draw, /rippleColor, cursorScale/, 'drawCursorFrame 没有接涟漪颜色参数')
  assert.match(draw, /Math\.max\(72, Math\.min\(128, Math\.min\(width, height\) \* 0\.08\)\)/, '涟漪半径没有随分辨率放大')
  assert.match(draw, /Math\.max\(3, rippleSize \* 0\.04\)/, '涟漪线宽仍然太细')
  assert.match(draw, /rippleColorRgba\(rippleColor, layer\.opacity\)/, '涟漪没有用设置的颜色绘制')
  assert.match(draw, /'rgba\(0,0,0,' \+ \(layer\.opacity \* 0\.45\)/, '缺少深色描边垫底')
  assert.match(draw, /layer\.kind === 'core'/, '实心样式没有按 core 填充')
  assert.doesNotMatch(draw, /rgba\(255,255,255,/, '涟漪还在写死白色')
})

test('编码端把涟漪颜色传给绘制函数', () => {
  assert.match(source, /clickRippleColor: '#ff3b30'/, '客户端默认设置缺少涟漪颜色')
  assert.match(source, /const rippleColor = normalizeRippleColor\(effects\.clickRippleColor\)/, '编码端没有读取涟漪颜色')
  assert.match(source, /drawCursorFrame\(ctx, cursorImage, cursorSamples, tOut, view, rippleClicks, rippleStyle, rippleColor, cursorScale, width, height\)/, '编码调用没有传涟漪颜色')
})

test('设置页提供涟漪颜色色块和自定义取色器', () => {
  assert.match(source, /const RIPPLE_COLOR_PRESETS = \[/, '缺少常用颜色预设')
  assert.match(source, /function ColorInput\(props\)/, '缺少颜色选择组件')
  assert.match(source, /className: 'vsr-color-swatch'/, '颜色预设不是窗口内 DOM 按钮')
  assert.match(source, /type: 'color'/, '缺少自定义取色器')
  assert.match(source, /onClick: \(\) => props\.onChange\(color\)/, '色块没有接选择回调')
  const settingsStart = source.indexOf('function SettingsPage()')
  const settingsEnd = source.indexOf('function Toolbar(', settingsStart)
  const settings = source.slice(settingsStart, settingsEnd)
  assert.match(settings, /L\('涟漪颜色', 'Ripple color'\), h\(ColorInput, \{[\s\S]{0,180}draft\.effects\.clickRippleColor/, '设置页没有接涟漪颜色')
  assert.match(settings, /onChange: value => setDraft\(\{ \.\.\.draft, effects: \{ \.\.\.draft\.effects, clickRippleColor: value \} \}\)/, '选择颜色没有写入设置草稿')
  assert.ok(built.includes('vsr-color-swatch'), '构建产物缺少涟漪颜色样式')
  assert.ok(built.includes('rippleColorRgba'), '构建产物缺少涟漪颜色解析')
})
