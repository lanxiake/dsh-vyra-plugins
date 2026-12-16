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

test('全屏 / 显示器 / 窗口：和录屏一样先进浮层确认', () => {
  const capture = functionBody('captureSourceNow')
  assert.ok(capture, '缺少 captureSourceNow')
  // 不再"选中立刻抓走"：每种源都摆好初始选区后进浮层，点「用这张」才截。
  assert.match(capture, /openRegionCapture\(picker, 'shot', options, preset, origin\)/, '截图没有进框选浮层')
  assert.doesNotMatch(capture, /fetchShot\(/, '截图仍在选源后直接抓图')
  assert.doesNotMatch(capture, /saveScreenshot\(/, '截图仍在选源后直接保存')
  // 整屏 / 显示器 / 窗口各自把选区摆好。
  assert.match(capture, /preset = \{ x: virtual\.x, y: virtual\.y/, '整个桌面没有预置整屏选区')
  assert.match(capture, /preset = \{ x: thumbnailRect\.x, y: thumbnailRect\.y/, '显示器/窗口没有用它们自己的矩形')
  assert.doesNotMatch(source, /openShotOverlay/, '仍残留「先截图再框选」的 openShotOverlay')

  // 选源框里的点击统一走 captureSourceNow。
  assert.match(source, /void captureSourceNow\(picker, choice, thumbnailRect, options\)/)
})

test('源选择框不再预先抓整屏底图（截图模式）', () => {
  const open = functionBody('openPicker')
  assert.ok(open, '缺少 openPicker')
  // 只取源列表；截图模式下抓屏推迟到用户选完之后。
  assert.doesNotMatch(open, /Promise\.all\(\[[\s\S]*fetchShot/, '打开选择框时仍在预先抓屏')
  assert.match(open, /if \(mode !== 'shot'\) void attachPickerBackdrop\(picker\)/, '录制模式才补缩略图底图')
})

test('自定义区域：抓底图进浮层，在屏幕上直接框选', () => {
  const region = functionBody('openRegionCapture')
  assert.ok(region, '缺少 openRegionCapture')
  assert.match(region, /fetchShot\(/, '自定义区域应先抓一张底图')
  assert.match(region, /mode: mode === 'region' \? 'region' : 'shot'/, '录制和截图共用同一套框选浮层')

  // 录屏一律先框选（第五轮起连整个桌面 / 显示器 / 窗口也一样），
  // 选源框里的「自定义区域」行走 prepareRecording。
  assert.match(source, /void prepareRecording\(picker, choice, thumbnailRect, options\)/, '录制没有接上框选流程')
})

test('框选浮层铺满整个窗口', () => {
  // 显示区取窗口大小，而不是把图片缩放进一个居中卡片。
  assert.match(source, /w: Math\.max\(1, Math\.floor\(\(window\.innerWidth \|\| 1280\) \* ratio\) \/ ratio\)/, '底图没有铺满窗口宽度')
  assert.match(source, /h: Math\.max\(1, Math\.floor\(\(window\.innerHeight \|\| 800\) \* ratio\) \/ ratio\)/, '底图没有铺满窗口高度')
  assert.match(source, /\.vsr-overlay-capture \.vsr-shot-stage \{ position: absolute; inset: 0;/, '浮层没有铺满')
  assert.doesNotMatch(source, /if \(!isRegion\) setPhase\('annotate'\)/, '旧的「松手必进标注」逻辑仍在')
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

test('框出来的区域能换算成录制源', () => {
  const region = functionBody('regionFromSelection')
  assert.ok(region, '缺少 regionFromSelection')
  assert.match(region, /virtual\.x \+ sel\.x \* scaleX/, '没有换算到虚拟桌面坐标')
  assert.match(region, /type: 'region'/, '没有生成 region 源')
  const confirm = functionBody('confirmRegion')
  assert.match(confirm, /void startRecording\(region, options\)/, '确认后没有开录')
})

test('框选阶段一进来就是整屏，单击回到整屏', () => {
  assert.match(source, /const full = \{ x: 0, y: 0, w: disp\.w, h: disp\.h \}/, '进入浮层没有先框好整屏')
  assert.match(source, /current\.w < MIN_SELECT \|\| current\.h < MIN_SELECT/, '单击（没拖出框）没有被识别')
})
