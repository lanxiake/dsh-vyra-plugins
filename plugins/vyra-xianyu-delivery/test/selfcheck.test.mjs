import test from 'node:test'
import assert from 'node:assert/strict'
import { shouldSelfCheck, formatSelfCheck } from '../lib/selfcheck.js'

const DAY = 24 * 60 * 60 * 1000

test('没跑过就应当跑', () => {
  assert.equal(shouldSelfCheck({ lastAt: 0, now: 1000 }), true)
  assert.equal(shouldSelfCheck({ lastAt: '', now: 1000 }), true)
  assert.equal(shouldSelfCheck({ lastAt: 'not a time', now: 1000 }), true)
})

test('不到 24 小时不重复跑', () => {
  const now = Date.parse('2026-12-10T12:00:00+08:00')
  assert.equal(shouldSelfCheck({ lastAt: now - DAY / 2, now }), false)
})

test('满 24 小时要跑', () => {
  const now = Date.parse('2026-12-10T12:00:00+08:00')
  assert.equal(shouldSelfCheck({ lastAt: now - DAY, now }), true)
  assert.equal(shouldSelfCheck({ lastAt: now - DAY * 3, now }), true)
})

test('支持库里那种本地时间字符串', () => {
  const now = Date.parse('2026-12-10T12:00:00+08:00')
  assert.equal(shouldSelfCheck({ lastAt: '2026-12-09 12:00:00', now }), true)
  assert.equal(shouldSelfCheck({ lastAt: '2026-12-10 09:00:00', now }), false)
})

test('失败时正文带原因，成功时带模型', () => {
  const bad = formatSelfCheck({ ok: false, reason: 'agent-unavailable', detail: 'no handle' })
  assert.match(bad, /自检失败/)
  assert.match(bad, /agent-unavailable/)
  assert.match(bad, /no handle/)

  const good = formatSelfCheck({ ok: true, model: 'deepseek:chat' })
  assert.match(good, /自检通过/)
  assert.match(good, /deepseek:chat/)
})
