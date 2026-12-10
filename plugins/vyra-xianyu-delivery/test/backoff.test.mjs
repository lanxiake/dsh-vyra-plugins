import test from 'node:test'
import assert from 'node:assert/strict'
import { backoffDelay, classifyFailure, detectStorm, CIRCUIT_OPEN_MS, STORM_THRESHOLD } from '../lib/backoff.js'

test('认证类与网络类故障分得开', () => {
  assert.equal(classifyFailure('登录已失效，请重新扫码'), 'auth')
  assert.equal(classifyFailure('token expired'), 'auth')
  assert.equal(classifyFailure('被其他实例顶替'), 'auth')
  assert.equal(classifyFailure('ECONNRESET'), 'network')
  assert.equal(classifyFailure('connect timeout'), 'network')
  assert.equal(classifyFailure(''), 'network')
})

test('退避随次数增长且有上限', () => {
  const net = [1, 2, 3, 4, 5].map((n) => backoffDelay({ attempt: n, kind: 'network', jitter: () => 0 }))
  assert.deepEqual(net, [1000, 2000, 4000, 8000, 16000])
  // 第 7 次会超过 30s 上限
  assert.equal(backoffDelay({ attempt: 7, kind: 'network', jitter: () => 0 }), 30000)
})

test('认证类封顶更早：不重连也能把速度压下来', () => {
  assert.equal(backoffDelay({ attempt: 8, kind: 'auth', jitter: () => 0 }), 90000)
})

test('抖动在规定区间内', () => {
  const base = 8000
  for (const r of [0, 0.5, 0.99]) {
    const d = backoffDelay({ attempt: 4, kind: 'network', jitter: () => r })
    assert.ok(d >= base, `${r} 应不小于基数`)
    assert.ok(d <= Math.round(base * 1.3), `${r} 不应超过 1.3 倍`)
  }
})

test('短连接风暴：300 秒内 5 次判不稳定', () => {
  const now = 1_000_000
  const five = [now - 5000, now - 4000, now - 3000, now - 2000, now - 1000]
  assert.equal(detectStorm(five, now).storm, true)
  assert.equal(detectStorm(five.slice(0, STORM_THRESHOLD - 1), now).storm, false)
  // 窗口外的旧记录不计
  assert.equal(detectStorm(five.map((t) => t - 10 * 60_000), now).storm, false)
})

test('风暴判定窗口与阈值可覆盖', () => {
  const now = 10_000
  assert.equal(detectStorm([0, 1000, 2000], now, { threshold: 3, windowMs: 5000 }).storm, false)
  assert.equal(detectStorm([0, 1000, 2000], 2500, { threshold: 3, windowMs: 5000 }).storm, true)
})

test('熔断时长是 15 分钟', () => {
  assert.equal(CIRCUIT_OPEN_MS, 15 * 60 * 1000)
})
