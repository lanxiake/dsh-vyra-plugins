/**
 * 第九轮反馈回归：
 *   1. 设置页下拉框改成窗口内 DOM 菜单：原生 <select> 的选项是独立弹出窗口，
 *      录 DSH 窗口（WGC）时不会进画面
 *   2. 光标大小 / 缩放强度支持 0.5× ~ 2.0× 自定义，步进 0.1×；
 *      宿主保存设置时不能再用取整的 clamp 把小数档位四舍五入掉
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { __test } from '../index.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.join(here, '..')
const source = readFileSync(path.join(root, 'src', 'client.body.js'), 'utf8')
const built = readFileSync(path.join(root, 'client.js'), 'utf8')
const host = readFileSync(path.join(root, 'index.js'), 'utf8')

test('设置页下拉框在窗口 DOM 内展开，录窗口也能录到选项', () => {
  // 原生 select 弹出层不会被 WGC 窗口采集录进去，设置页不能再用它。
  assert.doesNotMatch(source, /h\('select'/, '设置页仍有原生 select 下拉框')
  assert.match(source, /function Select\(props\)/, '缺少自绘下拉框组件')
  assert.match(source, /className: 'vsr-select-menu', role: 'listbox'/, '下拉选项菜单不是 DOM 节点')
  assert.match(source, /position: fixed; z-index: 2147483600/, '下拉菜单没有固定定位和高层级')
  assert.match(source, /onClick: toggle/, '没有点击展开下拉框')
  assert.match(source, /onClick: event => \{[\s\S]{0,160}choose\(option\)/, '选项没有接选择逻辑')
  // 设置页里的各个下拉项都换成了 Select。
  const settingsStart = source.indexOf('function SettingsPage()')
  const settingsEnd = source.indexOf('function Toolbar(', settingsStart)
  const settings = source.slice(settingsStart, settingsEnd)
  for (const marker of [
    'L(\'保存格式\', \'Save format\'), h(Select',
    'L(\'帧率\', \'Frame rate\'), h(Select',
    'L(\'光标\', \'Cursor\'), h(Select',
    'L(\'自动缩放\', \'Auto zoom\'), h(Select',
    'L(\'点击涟漪\', \'Click ripple\'), h(Select',
    'L(\'识别引擎\', \'Engine\'), h(Select',
  ]) {
    assert.ok(settings.includes(marker), '设置页下拉没有换成自绘组件：' + marker)
  }
  assert.match(source, /function RecordSetupPanel[\s\S]*?h\(Select, \{/, '录制设置面板的格式下拉仍是原生 select')
  assert.ok(built.includes('vsr-select-menu'), '构建产物缺少自绘下拉菜单')
})

test('光标大小和缩放强度是 0.5~2.0、步进 0.1 的自定义滑杆', () => {
  const start = source.indexOf('function ScaleInput(props)')
  const end = source.indexOf('function ShortcutInput(', start)
  const scale = source.slice(start, end)
  assert.ok(scale.length > 0, '缺少 ScaleInput')
  assert.match(scale, /min: 0\.5/, '最小值不是 0.5')
  assert.match(scale, /max: 2,/, '最大值不是 2')
  assert.match(scale, /step: 0\.1/, '步进不是 0.1')
  assert.match(scale, /Math\.round\(Math\.min\(2, Math\.max\(0\.5, Number\.isFinite\(raw\) \? raw : 1\)\) \* 10\) \/ 10/, '没有把输入收敛到 0.1 步进')
  const settingsStart = source.indexOf('function SettingsPage()')
  const settingsEnd = source.indexOf('function Toolbar(', settingsStart)
  const settings = source.slice(settingsStart, settingsEnd)
  assert.match(settings, /L\('光标大小', 'Cursor size'\), h\(ScaleInput, \{\s*value: draft\.effects\.cursorScale/, '光标大小没有用 0.1 步进滑杆')
  assert.match(settings, /L\('缩放强度', 'Zoom strength'\), h\(ScaleInput, \{\s*value: draft\.effects\.zoomStrength/, '缩放强度没有用 0.1 步进滑杆')
  // 编码端取值范围同步放宽到 2。
  assert.match(source, /clamp\(Number\(effects\.zoomStrength\) \|\| 1, 0\.5, 2\)/, '编码端缩放强度仍限制在 1.5')
  assert.match(source, /shot\.scale = clamp\(shot\.scale \* zoomStrengthSetting, 1\.1, 3\.2\)/, '最大放大倍数仍被旧上限卡住')
})

test('宿主保存倍率时保留 0.1 精度', () => {
  const { normalizeSettings } = __test
  const saved = normalizeSettings({
    effects: { cursorScale: 1.7, zoomStrength: 1.3 },
  })
  assert.equal(saved.effects.cursorScale, 1.7, '光标大小被取整了')
  assert.equal(saved.effects.zoomStrength, 1.3, '缩放强度被取整了')
  const clamped = normalizeSettings({
    effects: { cursorScale: 9, zoomStrength: 0.1 },
  })
  assert.equal(clamped.effects.cursorScale, 2)
  assert.equal(clamped.effects.zoomStrength, 0.5)
  const rounded = normalizeSettings({
    effects: { cursorScale: 0.56, zoomStrength: 1.94 },
  })
  assert.equal(rounded.effects.cursorScale, 0.6, '没有按 0.1 步进取整')
  assert.equal(rounded.effects.zoomStrength, 1.9, '没有按 0.1 步进取整')
  assert.match(host, /function normalizeScale\(value, fallback\)/, '缺少小数倍率规范化函数')
})
