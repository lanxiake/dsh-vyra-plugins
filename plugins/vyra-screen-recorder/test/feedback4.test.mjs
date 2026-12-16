/**
 * 第四轮反馈回归：全屏直接出图，自定义区域在屏幕上框选并可拖把手缩放。
 *
 *   1. 「整个桌面 / 显示器 / 窗口」选中就抓，不再停在截图上等人拖框
 *   2. 「自定义区域…」先抓底图、铺满窗口，直接在屏幕上拖框
 *   3. 选区有 8 个把手、可拖动缩放，也可以拖选区内部移动
 *   4. 框出来的区域能换算成虚拟桌面的录制源（自定义区域录屏）
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const source = readFileSync(path.join(here, '..', 'src', 'client.body.js'), 'utf8')

/** 取某个函数的函数体（到下一个顶层 `    }` 为止）。 */
function functionBody(name) {
  const start = source.indexOf('function ' + name + '(')
  if (start < 0) return ''
  return source.slice(start, source.indexOf('\n    }', start) + 6)
}

test('全屏 / 显示器 / 窗口：和录屏一样先经原生框选确认', () => {
  const capture = functionBody('captureSourceNow')
  assert.ok(capture, '缺少 captureSourceNow')
  // 不再"选中立刻抓走"：每种源都摆好预置选区，交给原生框选确认，再抓图标注。
  assert.match(capture, /const rect = await pickRegionNative\(preset\)/, '截图没有走原生框选')
  assert.match(capture, /if \(!rect\) return/, '取消框选后仍继续截图')
  assert.doesNotMatch(capture, /saveScreenshot\(/, '截图仍在选源后直接保存')
  // 整屏 / 显示器 / 窗口各自把选区摆好。
  assert.match(capture, /preset = \{ x: virtual\.x, y: virtual\.y/, '整个桌面没有预置整屏选区')
  assert.match(capture, /preset = \{ x: thumbnailRect\.x, y: thumbnailRect\.y/, '显示器/窗口没有用它们自己的矩形')
  assert.doesNotMatch(source, /openShotOverlay/, '仍残留「先截图再框选」的 openShotOverlay')

  // 选源框里的点击统一走 captureSourceNow。
  assert.match(source, /captureSourceNow\(picker, choice, thumbnailRect, options\)\.catch\(/)
})

test('源选择框不再预先抓整屏底图（截图模式）', () => {
  const open = functionBody('openPicker')
  assert.ok(open, '缺少 openPicker')
  // 只取源列表；截图模式下抓屏推迟到用户选完之后。
  assert.doesNotMatch(open, /Promise\.all\(\[[\s\S]*fetchShot/, '打开选择框时仍在预先抓屏')
  assert.match(open, /if \(mode !== 'shot'\) void attachPickerBackdrop\(picker\)/, '录制模式才补缩略图底图')
})

test('框选走原生覆盖层，不再弹网页截图浮层', () => {
  // 第六轮：框选落在真实屏幕上（Host 的分层窗口），网页浮层只用来标注。
  assert.match(source, /async function pickRegionNative\(preset\)/, '缺少原生框选入口')
  assert.match(source, /apiJson\('\/select' \+ query\)/, '没有调用 Host 的 /select')
  assert.doesNotMatch(source, /function openRegionCapture\(/, '仍残留网页框选浮层 openRegionCapture')
  // 选源框里的「自定义区域」行走原生框选。
  assert.match(source, /prepareRecording\(picker, choice, thumbnailRect, options\)\.catch\(/, '录制没有接上框选流程')
  assert.match(source, /captureSourceNow\(picker, choice, thumbnailRect, options\)\.catch\(/, '框选按钮没有接到原生框选')
})

test('标注浮层按图片尺寸铺开，只缩不放', () => {
  // 选区已经是原生的了；浮层只显示选中的那块，不放大。
  assert.match(source, /const scale = Math\.min\(1, maxW \/ naturalW, maxH \/ naturalH\)/, '没有按图片尺寸铺开')
  assert.match(source, /const naturalW = Math\.max\(1, imageW \/ ratio\)/, '没有按物理像素换算显示尺寸')
  assert.match(source, /useState\('annotate'\)/, '截图浮层没有从标注阶段开始')
})

test('选区支持拖动把手放大缩小、拖动框内移动', () => {
  // 八个把手：四角 + 四边。
  for (const key of ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']) {
    assert.ok(source.includes("key: '" + key + "'"), '缺少把手：' + key)
  }
  assert.match(source, /function hitSelection\(/, '缺少命中判断')
  assert.match(source, /function resizeSelection\(/, '缺少缩放换算')
  // 被拖的边跟着走，对边钉住。
  assert.match(source, /if \(vertical === 'n'\) top = Math\.min\(point\.y, bottom - 1\)/, '上边没有跟着拖')
  assert.match(source, /if \(horizontal === 'e'\) right = Math\.max\(point\.x, left \+ 1\)/, '右边没有跟着拖')
  // 框内拖动 = 平移，且不越出屏幕。
  assert.match(source, /bounds\.x \+ bounds\.w - width/, '平移没有限制在屏幕内')
  // 悬停时给出对应的鼠标样式。
  assert.match(source, /move: 'move', '': 'crosshair'/, '缺少鼠标样式映射')
  // 把手要画出来，否则用户不知道该拖哪里。
  assert.match(source, /ctx\.fillRect\(rect\.left, rect\.top, rect\.width, rect\.height\)/, '把手没有绘制')
})

test('框选后出参数面板，确认才开录', () => {
  const prepare = functionBody('prepareRecording')
  assert.ok(prepare, '缺少 prepareRecording')
  assert.match(prepare, /pickRegionNative\(preset\)/, '没有调用原生框选')
  // 第八轮：框完先摆参数面板（格式 / 声音 / 麦克风），不再直接开录。
  assert.match(prepare, /setState\(\{\s*recordSetup:/, '框完没有弹参数面板')
  assert.doesNotMatch(prepare, /await startRecording\(/, '框完仍在直接开录')
  // 没改过选区就用原始源（窗口走句柄），改过才按矩形录。
  assert.match(prepare, /origin && sameRect\(rect, preset\) \? origin : \{ type: 'region', \.\.\.rect \}/, '没有按是否改动选择源')
  // 「开始录制」在面板里：先倒计时，再开录。
  assert.match(source, /async function startFromSetup\(/, '缺少参数面板的开始录制')
  assert.match(source, /countdownNative\(setup\.rect, 3\)/, '开始录制前没有倒计时')
  assert.match(source, /await startRecording\(setup\.source,/, '面板没有开录')
})

test('截图浮层没有选区时整屏压暗', () => {
  assert.match(source, /\} else \{\s*ctx\.fillRect\(0, 0, disp\.w, disp\.h\)/, '没有选区时整屏没有压暗')
})
