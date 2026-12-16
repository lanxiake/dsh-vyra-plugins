/**
 * 第五轮反馈回归：
 *   1. 录屏一律「先框选，再开始录制」：整个桌面 / 显示器 / 窗口也不例外
 *   2. 屏幕上有一个「停止」按钮，不必回到会话输入框
 *   3. 录制中按 Esc 也能停
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const source = readFileSync(path.join(here, '..', 'src', 'client.body.js'), 'utf8')
const built = readFileSync(path.join(here, '..', 'client.js'), 'utf8')

function functionBody(name) {
  const start = source.indexOf('function ' + name + '(')
  if (start < 0) return ''
  return source.slice(start, source.indexOf('\n    }', start) + 6)
}

test('录屏不再直接开录：所有源都先进框选浮层', () => {
  // 选源框里的点击：录制模式一律 prepareRecording，没有任何分支直接 startRecording。
  const choose = /const chooseSource = \(choice, thumbnailRect\) => \{([\s\S]*?)\n      \}/.exec(source)
  assert.ok(choose, '找不到 chooseSource')
  assert.match(choose[1], /void prepareRecording\(picker, choice, thumbnailRect, options\)/, '录制没有走「先框选」')
  assert.doesNotMatch(choose[1], /startRecording\(/, '选源后仍在直接开录')

  // prepareRecording / 选源框 / 自定义区域行都不能绕过浮层直接开录。
  for (const name of ['prepareRecording', 'openRegionCapture']) {
    const body = functionBody(name)
    assert.ok(body, '缺少 ' + name)
    assert.doesNotMatch(body, /void startRecording\(/, name + ' 里仍在直接开录')
  }

  // 真正开始录制的入口只剩浮层里点「开始录制」。
  const confirm = functionBody('confirmRegion')
  assert.match(confirm, /void startRecording\(region, options\)/, '框选后的「开始录制」没有开录')
})

test('每个源都把初始选区摆好，然后进浮层', () => {
  const prepare = functionBody('prepareRecording')
  assert.match(prepare, /await openRegionCapture\(picker, 'region', options, preset, origin\)/, '录制没有进框选浮层')
  assert.match(prepare, /preset = \{ x: virtual\.x, y: virtual\.y, w: virtual\.w, h: virtual\.h \}/, '整个桌面没有预置整屏选区')
  // 显示器 / 窗口用它自己的矩形。
  assert.match(prepare, /thumbnailRect\.x, y: thumbnailRect\.y/, '显示器/窗口没有用它们自己的矩形')

  // 浮层按 preset 落位，并夹进屏幕范围。
  assert.match(source, /const preset = shot\.preset/, '浮层没有读 preset')
  assert.match(source, /Math\.min\(disp\.w, \(preset\.x - virtual\.x \+ preset\.w\) \* kx\)/, 'preset 没有夹进屏幕')
})

test('窗口源把句柄带进浮层，没改选区时按窗口录', () => {
  const prepare = functionBody('prepareRecording')
  // 窗口分支必须把 hwnd 作为 origin 交下去：折成 region 就只能录屏幕上那块
  // 位置，窗口被盖住或移开时录到的是别的东西。
  assert.match(prepare, /origin = \{ type: 'window', hwnd: choice\.hwnd/, '窗口源没有保留句柄')
  assert.match(prepare, /origin = \{ type: 'monitor'/, '显示器源没有保留原始 source')

  const confirm = functionBody('confirmRegion')
  assert.match(confirm, /selectionMatchesPreset\(\)/, '没有判断选区是否被改过')
  assert.match(confirm, /origin && selectionMatchesPreset\(\) \? origin : regionFromSelection\(\)/, '没改选区时没有回退到原始源')

  // 浮层要把 origin 存进 shot 状态。
  assert.match(source, /origin: origin \|\| null,/, '浮层没有保存原始源')
})

test('屏幕上有「停止」按钮，不必回输入框', () => {
  const pill = functionBody('RecordingPill')
  assert.ok(pill, '缺少 RecordingPill')
  // 停止按钮在浮层里，直接调用 stopRecording。
  assert.match(pill, /className: 'vsr-rec-stop'/, '悬浮条里没有停止按钮')
  assert.match(pill, /void stopRecording\(\)/, '停止按钮没有接停止逻辑')
  // 浮层挂在 shell.overlay，且录制中一定渲染。
  assert.match(source, /if \(snapshot\.phase === 'recording' && snapshot\.recording\) \{[\s\S]{0,220}h\(RecordingPill,/, '录制中没有渲染悬浮条')
  // 悬浮条固定定位、可点。
  const css = /\.vsr-rec-pill-floating \{([^}]*)\}/.exec(source)
  assert.ok(css, '缺少悬浮条样式')
  assert.match(css[1], /position:\s*fixed/, '悬浮条不是固定定位')
  assert.match(css[1], /pointer-events:\s*auto/, '悬浮条收不到点击')
  // 停止按钮要能盖在截图浮层之上并点中。
  assert.match(source, /\.vsr-rec-stop \{/, '缺少停止按钮样式')
})

test('录制中按 Esc 也能停', () => {
  const shortcut = /const onShortcut = event => \{([\s\S]*?)\n        \}/.exec(source)
  assert.ok(shortcut, '找不到快捷键处理')
  assert.match(shortcut[1], /event\.key === 'Escape' && state\.phase === 'recording'/, 'Esc 没有接管为「停止录制」')
  assert.match(shortcut[1], /void stopRecording\(\)/, 'Esc 没有真的停录')
})

test('构建产物包含本轮改动', () => {
  assert.ok(built.includes('vsr-rec-stop'), '构建产物缺少屏幕停止按钮')
  assert.ok(built.includes('prepareRecording'), '构建产物缺少「先框选再录制」')
  assert.ok(!built.includes('录制这块区域'), '构建产物仍是旧的按钮文案')
})
