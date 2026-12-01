import assert from 'node:assert/strict'
import { test } from 'node:test'

import { newAgentId, isValidId, newAttemptId } from '../lib/ids.js'

test('id 形状：a_ + 8 位小写 hex', () => {
  assert.match(newAgentId(), /^a_[0-9a-f]{8}$/)
  assert.match(newAttemptId(), /^att_[0-9a-f]{8}$/)
})

test('1000 次无重复', () => {
  assert.equal(new Set(Array.from({ length: 1000 }, newAgentId)).size, 1000)
})

test('校验拒绝路径分隔符与冒号', () => {
  assert.equal(isValidId('a_12345678', 'a_'), true)
  assert.equal(isValidId('a/12345678', 'a_'), false)
  assert.equal(isValidId('a_1234567:', 'a_'), false)
})
