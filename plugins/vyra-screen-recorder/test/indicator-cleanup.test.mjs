/**
 * 录制区域红色虚线必须在采集结束后消失。
 *
 * 采集进程会在到达 maxSeconds 后自己退出并写下 done.json；如果宿主这时
 * 没有给 indicator.ps1 写 indicator.stop，分层窗口会一直留在屏幕上。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { __test } from '../index.js'

const { startSession, discardSession, reapStaleCaptureHelpers } = __test
const windows = process.platform === 'win32'

/** 列出命令行里带指定会话目录的 indicator.ps1 进程号。 */
function indicatorPids(sessionId) {
  const script = [
    "Get-CimInstance Win32_Process |",
    "Where-Object { $_.CommandLine -and $_.CommandLine -match 'indicator\\.ps1' -and $_.CommandLine -match '" + sessionId + "' } |",
    "Select-Object -ExpandProperty ProcessId",
  ].join(' ')
  const output = execFileSync('powershell.exe', ['-NoProfile', '-Command', script], {
    encoding: 'utf8',
    windowsHide: true,
  })
  return output.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
}

/** 等到条件成立，超时返回 false。 */
async function waitUntil(predicate, timeoutMs) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await predicate()) return true
    await new Promise(resolve => setTimeout(resolve, 200))
  }
  return false
}

test('采集自行结束后红色虚线指示窗口必须退出', { skip: !windows, timeout: 60000 }, async () => {
  let sessionId = ''
  try {
    const started = await startSession({
      source: { type: 'region', x: 40, y: 40, w: 240, h: 180 },
      fps: 8,
      quality: 50,
      maxEdge: 640,
      maxSeconds: 2,
      includeSystemAudio: false,
      includeCursor: false,
    })
    sessionId = started.sessionId
    const dir = path.join(tmpdir(), sessionId)
    const captured = await waitUntil(() => existsSync(path.join(dir, 'done.json')), 20000)
    assert.equal(captured, true, '采集没有在时限内写出 done.json')
    const gone = await waitUntil(() => indicatorPids(sessionId).length === 0, 8000)
    assert.equal(gone, true, '采集结束后 indicator.ps1 仍在运行：' + indicatorPids(sessionId).join(','))
  } finally {
    await discardSession().catch(() => {})
  }
})

test('宿主启动时会通知遗留会话关掉指示窗口', { skip: !windows, timeout: 20000 }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'dsh-vyra-screen-recorder-'))
  try {
    await reapStaleCaptureHelpers()
    assert.equal(existsSync(path.join(dir, 'indicator.stop')), true, '遗留会话没有收到 indicator.stop')
    assert.equal(existsSync(path.join(dir, 'mouse.stop')), true, '遗留会话没有收到 mouse.stop')
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {})
  }
})
