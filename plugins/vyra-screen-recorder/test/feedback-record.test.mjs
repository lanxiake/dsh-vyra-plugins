/**
 * 录屏反馈回归：
 *   1. 「整个桌面」直接开录，不再强制进框选；框选是它行上的次操作
 *   2. 框选时选区保持原色，只有选区之外压暗
 *   3. 录制计时条可点停止；成片不再用矩形抹掉停止条（遮挡矩形已移除）
 *   4. Agent 录制同样能停
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const source = readFileSync(path.join(here, '..', 'src', 'client.body.js'), 'utf8')
const host = readFileSync(path.join(here, '..', 'index.js'), 'utf8')

test('整个桌面也走原生框选，和截图一致', () => {
  // 整屏不再有独立的"直接开录"分支：它只是把预置选区摆满，然后等原生框选。
  const start = source.indexOf('async function prepareRecording(')
  const body = source.slice(start, source.indexOf('\n    }', start) + 6)
  assert.match(body, /preset = \{ x: virtual\.x, y: virtual\.y, w: virtual\.w, h: virtual\.h \}/, '整屏没有预置选区')
  assert.match(body, /pickRegionNative\(preset, 'record'\)/, '整屏没有走原生框选')
  assert.doesNotMatch(body, /await startRecording\(\s*\{ type: 'region', x: virtual/, '整屏仍在直接开录')
})

test('自定义区域不再单列一行', () => {
  // 不能有独立的「自定义区域」行按钮；框选改成挂在整屏行上。
  assert.doesNotMatch(source, /className: 'vsr-row vsr-row-custom'/, '仍残留独立的「自定义区域」行')
  assert.match(source, /vsr-row-pick/, '缺少挂在整屏行上的框选按钮')
})

test('框选时选区保持原色（压暗不再排除录屏稿）', () => {
  const dimAt = source.indexOf("ctx.fillStyle = 'rgba(0,0,0,' + DIM_ALPHA + ')'")
  assert.ok(dimAt > 0)
  // 压暗条件的上一段不能出现 !isRegion：那会让整块屏幕连选区一起变暗。
  const before = source.slice(Math.max(0, dimAt - 500), dimAt)
  assert.doesNotMatch(before.slice(-260), /sel && !isRegion/, '录屏框选仍整屏压暗')
})

test('成片不再抹掉计时条（遮挡矩形已移除）', () => {
  assert.doesNotMatch(source, /function pillRectsFor\(/, '仍有计时条位置计算')
  assert.doesNotMatch(source, /function eraseRegions\(/, '仍有抹除实现')
  assert.doesNotMatch(source, /eraseRegions\(/, '编码循环仍在调用抹除')
  assert.doesNotMatch(source, /pillRects/, '仍残留计时条抹除变量')
})

test('计时条可点停止；agent 录制也能停', () => {
  assert.match(source, /async function stopAgentRecording\(/, '缺少 Agent 录制停止')
  assert.match(source, /\/agent\/stop/, '没有调用宿主的 agent 停止路由')
  // AgentPill 必须有停止按钮，否则用户看得见停不下。
  const pillAt = source.indexOf('function AgentPill(')
  const pill = source.slice(pillAt, pillAt + 900)
  assert.match(pill, /vsr-rec-stop/, 'Agent 计时条没有停止按钮')
  assert.match(pill, /stopAgentRecording/, 'Agent 停止按钮没有接上处理')
})

test('点停止不会被 phase 守卫吞掉', () => {
  assert.match(source, /let stopping = false/, '缺少 stopping 守卫')
  assert.match(source, /if \(stopping\) return/, '重复点击没有去重')
})

test('Agent 录制仍带上录制矩形（宿主侧信息，不再用于抹除）', () => {
  assert.match(host, /function agentCaptureRect\(/, 'Host 缺少录制矩形解析')
  assert.match(host, /captureRect: agentCaptureRect/, 'agent 状态没有回传 captureRect')
  assert.doesNotMatch(source, /capture: \{ rect: agentRun\.rect/, 'Agent 编码仍在传抹除用矩形')
})