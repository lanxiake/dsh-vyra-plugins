/**
 * 反馈回归：手动录制的「停止」按钮显示在桌面顶部（原生置顶窗口），
 * 而不是只画在 DSH 客户端窗口里——用户切到别的应用时也能随手点停止。
 *   1. lib/Overlay.cs：IndicatorForm 画可点击的停止条，点击写 requestFile
 *   2. lib/indicator.ps1：透传 -RequestFile / -StartedAt
 *   3. index.js：手动 /record/start 启用停止条；轮询 stop.request 主动停录；
 *      返回 stopBar / captureRect；stopSession 串行化避免并发停录
 *   4. src/client.body.js：桌面停止条可用时不再渲染窗口内浮条；成片不再
 *      用矩形遮挡停止条
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.join(here, '..')
const source = readFileSync(path.join(root, 'src', 'client.body.js'), 'utf8')
const built = readFileSync(path.join(root, 'client.js'), 'utf8')
const host = readFileSync(path.join(root, 'index.js'), 'utf8')
const overlay = readFileSync(path.join(root, 'lib', 'Overlay.cs'), 'utf8')
const indicator = readFileSync(path.join(root, 'lib', 'indicator.ps1'), 'utf8')

test('原生指示窗口带可点击的桌面停止条', () => {
  const start = overlay.indexOf('public sealed class IndicatorForm')
  const end = overlay.indexOf('public sealed class CountdownForm')
  assert.ok(start > 0 && end > start, '找不到 IndicatorForm')
  const form = overlay.slice(start, end)
  // 带停止条时可接收鼠标点击（不再用点击穿透）；透明像素仍然穿透由分层窗口负责。
  assert.match(form, /: base\(area, string\.IsNullOrEmpty\(requestFile\)\)/, '带停止条时仍是点击穿透窗口')
  assert.match(form, /cp\.ExStyle \|= 0x08000000/, '没有 WS_EX_NOACTIVATE，点停止会抢焦点')
  // 画计时 + 红色停止按钮。
  assert.match(form, /"录制中 "/, '停止条没有录制计时文案')
  assert.match(form, /"停止"/, '停止条没有停止按钮文案')
  assert.match(form, /FillEllipse/, '停止条缺少红点')
  // 点击按钮写 requestFile 通知宿主停录。
  assert.match(form, /protected override void OnMouseDown/, '停止条没有处理鼠标点击')
  assert.match(form, /_stopButton\.Contains\(e\.Location\)/, '点击没有命中停止按钮')
  assert.match(form, /File\.WriteAllText\(_requestFile, "1"\)/, '点击没有写停止请求文件')
  // 显示后把停止条屏幕矩形报给宿主。
  assert.match(form, /Console\.Out\.WriteLine\("READY "/, '没有输出停止条矩形')
  assert.match(overlay, /string stopFile, string requestFile, long startedAt/, 'ScreenOverlay.Indicator 没有接收 requestFile')
})

test('indicator.ps1 透传停止条参数', () => {
  assert.match(indicator, /\[string\]\$RequestFile = ''/, '缺少 -RequestFile 参数')
  assert.match(indicator, /\[long\]\$StartedAt = 0/, '缺少 -StartedAt 参数')
  assert.match(indicator, /\$StopFile, \$RequestFile, \$StartedAt/, '没有把参数传给 ScreenOverlay.Indicator')
})

test('宿主只在手动录制启用桌面停止条，并在点击后停录', () => {
  // 手动 /record/start 固定带上 withStopBar；Agent 路径不带。
  assert.match(host, /await startSession\(\{ \.\.\.payload, withStopBar: true \}\)/, '手动开始录制没有启用桌面停止条')
  assert.match(host, /startRegionIndicator\(session, \{ stopBar: withStopBar \}\)/, '没有按开关挂停止条')
  assert.match(host, /args\.push\('-RequestFile', requestFile\)/, '没有把 -RequestFile 传给 indicator.ps1')
  assert.match(host, /function startStopRequestWatch\(session\)/, '缺少停止请求轮询')
  assert.match(host, /\^READY\\s\+/, '没有解析 READY 停止条矩形')
  assert.match(host, /stopSession\(\)\.catch/, '桌面停止按钮没有触发停录')
  // 停录幂等：桌面按钮和客户端轮询共用同一个 Promise。
  assert.match(host, /if \(session\.stopPromise\) return session\.stopPromise/, 'stopSession 没有串行化')
  // 返回给客户端的位置信息。
  assert.match(host, /stopBar,/, '开始录制响应缺少 stopBar')
  assert.match(host, /captureRect: sessionCaptureRect\(meta, source\)/, '开始录制响应缺少 captureRect')
  // 丢弃会话也要关掉指示窗口（否则停止条会留在桌面上）。
  const discardAt = host.indexOf('async function discardSession()')
  const discard = host.slice(discardAt, host.indexOf('\n}', discardAt))
  assert.match(discard, /indicator\.stop/, 'discardSession 没有关闭指示窗口')
  assert.match(discard, /waitExit\(session\.indicatorChild/, 'discardSession 没有等指示窗口退出')
})

test('客户端：桌面停止条可用时隐藏窗口内浮条', () => {
  assert.match(source, /desktopStop: Boolean\(result\.stopBar\)/, '没有记录桌面停止条状态')
  assert.match(source, /snapshot\.recording && !snapshot\.recording\.desktopStop/, '桌面停止条可用时仍渲染窗口内浮条')
  assert.match(built, /desktopStop: Boolean\(result\.stopBar\)/, '构建产物缺少桌面停止条状态')
  assert.doesNotMatch(source, /stopBar: result\.stopBar \|\| null/, '客户端仍在收集用于遮挡的停止条矩形')
})

test('客户端：编码不再抹掉桌面停止条（遮挡矩形已移除）', () => {
  assert.doesNotMatch(source, /function pillRectsFor\(/, '仍残留停止条位置计算')
  assert.doesNotMatch(source, /function eraseRegions\(/, '仍残留停止条抹除')
  assert.doesNotMatch(source, /stopBar = capture\.stopBar/, '仍读取停止条矩形做遮挡')
  assert.doesNotMatch(source, /samplePillBox/, '仍在测量窗口内浮条位置')
  // 轮询加快，点完桌面停止尽快进入编码。
  assert.match(source, /\}, 1000\)\s*\n\s*\}\s*\n\s*\/\*\* 抓一张屏幕底图/, '录制状态轮询仍是 2 秒')
})
