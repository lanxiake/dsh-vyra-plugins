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

test('录屏不再直接开录：所有源都先经原生框选确认', () => {
  // prepareRecording 里不能再有 startRecording 之前的直接开录分支；
  // 一切都要等 pickRegionNative 返回。
  const prepare = functionBody('prepareRecording')
  assert.ok(prepare, '缺少 prepareRecording')
  assert.match(prepare, /const rect = await pickRegionNative\(preset, 'record'\)/, '没有等原生框选返回')
  assert.match(prepare, /if \(!rect\) return/, '取消框选后仍继续开录')
  assert.doesNotMatch(prepare, /openRegionCapture\(/, '仍在进网页框选浮层')
})

test('每个源都把预置选区交给原生框选', () => {
  const prepare = functionBody('prepareRecording')
  assert.match(prepare, /preset = \{ x: virtual\.x, y: virtual\.y, w: virtual\.w, h: virtual\.h \}/, '整个桌面没有预置整屏选区')
  assert.match(prepare, /thumbnailRect\.x, y: thumbnailRect\.y/, '显示器/窗口没有用它们自己的矩形')
  assert.match(prepare, /const rect = await pickRegionNative\(preset, 'record'\)/, '没有把预置选区交给原生框选')
})

test('窗口源保留句柄：没改选区时按窗口录', () => {
  const prepare = functionBody('prepareRecording')
  assert.match(prepare, /origin = \{ type: 'window', hwnd: choice\.hwnd/, '窗口源没有保留句柄')
  assert.match(prepare, /origin = \{ type: 'monitor'/, '显示器源没有保留原始 source')
  // 框选没动过时用原始源。
  assert.match(prepare, /sameRect\(rect, preset\)/, '没有判断选区是否被改过')
})

test('屏幕上有「停止」按钮，不必回输入框', () => {
  const pill = functionBody('RecordingPill')
  assert.ok(pill, '缺少 RecordingPill')
  // 停止按钮在浮层里，直接调用 stopRecording。
  assert.match(pill, /className: 'vsr-rec-stop'/, '悬浮条里没有停止按钮')
  assert.match(pill, /void stopRecording\(\)/, '停止按钮没有接停止逻辑')
  // 浮层挂在 shell.overlay，桌面停止条不可用时（回退路径）渲染。
  assert.match(source, /if \(snapshot\.phase === 'recording' && snapshot\.recording && !snapshot\.recording\.desktopStop\) \{[\s\S]{0,220}h\(RecordingPill,/, '录制中没有渲染悬浮条')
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
