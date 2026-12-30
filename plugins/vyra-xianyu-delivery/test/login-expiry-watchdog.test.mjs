// 2026-12-14 现场：闲鱼 session（cookie2）被平台作废，插件却在 36 小时里
// 一声不响，且「保活」每 8 分钟真的拉起一次浏览器。这里钉住三条行为：
//
//   1. cli.keepalive 走 worker 的轻量命令，不再等于「开浏览器」；
//   2. 冷却文件按账号拆分后，清理与判断都要覆盖 refresh-state.<unb>.json；
//   3. 从正常掉到过期的那一刻，必须推一次 login_expired。
//
// worker 用假进程顶替：keepalive 只回 JSON，不启动任何浏览器。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createCli, REFRESH_COOLDOWN_MS } from '../lib/cli.js'

const repo = fileURLToPath(new URL('../', import.meta.url))

test('临时失败后复查，确认过期只续一次，退出或扫码时不启动', async () => {
  const { createAuthRecovery } = await import('../lib/auth-recovery.js')
  let checks = 0, renewals = 0, restarts = 0
  let auth = { state: 'unknown', valid: false }
  const recover = createAuthRecovery({
    current: () => auth,
    suspended: () => scanning,
    check: async () => { checks++; return auth },
    renew: async () => { renewals++ },
    reconnect: async () => { restarts++ },
  })
  let scanning = true
  await recover()
  assert.equal(checks, 0)
  scanning = false
  await recover()
  assert.equal(checks, 1)
  assert.equal(renewals, 0)
  auth = { state: 'expired', valid: false }
  await recover()
  await recover()
  assert.equal(renewals, 1)
  auth = { state: 'logged_out', valid: false }
  const before = checks
  await recover()
  assert.equal(checks, before)
  auth = { state: 'ok', valid: true }
  await recover()
  assert.equal(restarts, 1)
})

test('无头续期后重新验证成功才重连', async () => {
  const { createAuthRecovery } = await import('../lib/auth-recovery.js')
  const calls = []
  let valid = false
  const recover = createAuthRecovery({
    current: () => ({ state: 'expired', unb: '1' }),
    suspended: () => false,
    check: async () => {
      calls.push('check')
      return { valid, state: valid ? 'ok' : 'expired', unb: '1' }
    },
    renew: async () => { calls.push('renew'); valid = true },
    reconnect: async () => { calls.push('restart') },
  })
  await Promise.all([recover(), recover()])
  assert.deepEqual(calls, ['check', 'renew', 'check', 'restart'])
})

// ---- 1. worker.py 侧契约 ----

test('worker.py 注册了 keepalive，且 cli.keepalive 调到它', () => {
  const worker = readFileSync(join(repo, 'vendor', 'worker.py'), 'utf8')
  assert.ok(worker.includes('"keepalive":'), 'worker.py 必须注册 keepalive 命令')
  const cli = readFileSync(join(repo, 'lib', 'cli.js'), 'utf8')
  assert.match(cli, /run\('keepalive'/, 'cli 必须把 keepalive 包出来，否则保活只能开浏览器')
})

test('保活 tick 不再调 renewSession（那条路会启动 Playwright）', () => {
  const index = readFileSync(join(repo, 'index.js'), 'utf8')
  assert.doesNotMatch(index, /cli\.renewSession/, '保活不能走 renewSession：它每 8 分钟拉起一次浏览器')
  assert.match(index, /cli\.keepalive\(\)/, '保活必须走纯 HTTP 的 keepalive')
})

// ---- 2. 冷却文件按账号 ----

test('冷却判断会看 refresh-state.<unb>.json，不只全局那份', () => {
  const cli = readFileSync(join(repo, 'lib', 'cli.js'), 'utf8')
  assert.match(cli, /refresh-state\(\\\.\.\+\)\?\\\.json/, '必须按前缀匹配所有冷却文件')
  assert.match(cli, /readdirSync/, '必须枚举目录，而不是只读一个固定文件名')
  // 清理分支也要走同一份列表，否则扫码后 per-account 冷却还挂着。
  const inFlight = cli.slice(cli.indexOf('setLoginInFlight'))
  assert.match(inFlight, /refreshStateFiles\(\)/, 'setLoginInFlight 必须清全部冷却文件')
  assert.ok(REFRESH_COOLDOWN_MS > 0)
})

// ---- 3. 过期告警 ----

test('authSnapshot 在掉到 expired 时推一次 login_expired', () => {
  const index = readFileSync(join(repo, 'index.js'), 'utf8')
  assert.match(index, /lastAuthState !== 'expired'/, '只有「掉到过期」那一刻才推，别每 30 秒刷')
  assert.match(index, /notifier\.emit\('login_expired'/, '过期必须推 login_expired')
  assert.match(index, /lastAuthState = state/, '推送后要记住状态')
})

test('过期必须由保活 tick 发现（面板不开也要能报）', () => {
  const index = readFileSync(join(repo, 'index.js'), 'utf8')
  const tick = index.slice(index.indexOf('xianyu-delivery.auth-keepalive') - 2000, index.indexOf('xianyu-delivery.auth-keepalive'))
  assert.match(
    tick,
    /skipped === 'session'[\s\S]{0,80}recoverAuth\(\)/,
    'session 层失效要立刻强制复查登录态，否则面板关着就永远不知道过期了',
  )
})

// ---- 4. keepalive 的重试语义（用假 worker 真跑）----

test('keepalive 令牌层失败重试一次，session 层失败如实返回', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'xy-keepalive-'))
  const counter = join(dir, 'n.txt')
  writeFileSync(counter, '0')
  // 第一次：令牌层过期（skipped=token，说明轮换后已落盘）；第二次：成功
  const fake = `
const fs = require('fs')
const [op] = process.argv.slice(1)
const n = Number(fs.readFileSync(${JSON.stringify(counter)}, 'utf8')) + 1
fs.writeFileSync(${JSON.stringify(counter)}, String(n))
const out = op !== 'keepalive' ? { ok: false, error: 'unexpected' }
  : n === 1 ? { ok: true, data: { ok: false, skipped: 'token', reason: 'FAIL_SYS_TOKEN_EXOIRED' } }
  : { ok: true, data: { ok: true, unb: '1' } }
console.log(JSON.stringify(out))
`
  const cli = createCli({ command: process.execPath, prefix: ['-e', fake], timeout: 15000 })
  const out = await cli.keepalive()
  assert.equal(out.ok, true, '令牌层失败应该重试一次并成功')
  assert.equal(Number(readFileSync(counter, 'utf8')), 2, '应该正好调用两次 worker')

  // session 层失效：不该重试
  writeFileSync(counter, '0')
  const fake2 = `
const fs = require('fs')
const [op] = process.argv.slice(1)
const n = Number(fs.readFileSync(${JSON.stringify(counter)}, 'utf8')) + 1
fs.writeFileSync(${JSON.stringify(counter)}, String(n))
console.log(JSON.stringify(op !== 'keepalive' ? { ok: false, error: 'unexpected' }
  : { ok: true, data: { ok: false, skipped: 'session', reason: 'FAIL_SYS_SESSION_EXPIRED' } }))
`
  const cli2 = createCli({ command: process.execPath, prefix: ['-e', fake2], timeout: 15000 })
  const bad = await cli2.keepalive()
  assert.equal(bad.ok, false)
  assert.equal(bad.skipped, 'session')
  assert.equal(Number(readFileSync(counter, 'utf8')), 1, 'session 层失效重试没用，不该再开进程')
})
