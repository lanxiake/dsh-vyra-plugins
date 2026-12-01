import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  AGENT_ID_PREFIX,
  ATTEMPT_ID_PREFIX,
  KNOWN_ID_PREFIXES,
  TASK_ID_PREFIX,
  TEAM_ID_PREFIX,
  WORK_ID_PREFIX,
  __shapeMatches,
  isValidId,
  newAgentId,
  newAttemptId,
  newTaskId,
  newTeamId,
  newWorkId,
} from '../lib/ids.js'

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
  // 形状过关、只含冒号的值：只能由字符闸拦下，不会被长度或 hex 检查提前拒掉。
  assert.equal(isValidId('a_123456:7', 'a_'), false)
})

// 五个生成器全部表驱动：形状、唯一性、以及被自己的前缀认可。
const GENERATORS = [
  ['newTeamId', newTeamId, TEAM_ID_PREFIX],
  ['newAgentId', newAgentId, AGENT_ID_PREFIX],
  ['newTaskId', newTaskId, TASK_ID_PREFIX],
  ['newWorkId', newWorkId, WORK_ID_PREFIX],
  ['newAttemptId', newAttemptId, ATTEMPT_ID_PREFIX],
]

for (const [name, generate, prefix] of GENERATORS) {
  test(`${name}：形状、唯一性、自校验`, () => {
    const sample = generate()
    assert.equal(typeof sample, 'string')
    assert.ok(sample.startsWith(prefix), `${sample} 应以 ${prefix} 开头`)
    assert.match(sample.slice(prefix.length), /^[0-9a-f]{8}$/)
    assert.equal(sample.length, prefix.length + 8)
    assert.equal(isValidId(sample, prefix), true)
    assert.equal(new Set(Array.from({ length: 1000 }, generate)).size, 1000)
  })
}

test('isValidId 只接受这五种前缀（白名单封闭）', () => {
  assert.deepEqual(
    [...KNOWN_ID_PREFIXES].sort(),
    [AGENT_ID_PREFIX, ATTEMPT_ID_PREFIX, TASK_ID_PREFIX, TEAM_ID_PREFIX, WORK_ID_PREFIX].sort(),
  )
  assert.equal(KNOWN_ID_PREFIXES.has('grp_b_'), false)
  // 形状完全合法的未知前缀一律拒绝：白名单在前。
  assert.equal(isValidId('grp_b_12345678', 'grp_b_'), false)
  assert.equal(isValidId('x_12345678', 'x_'), false)
})

test('isValidId 白名单之外的 prefix 值不得通过', () => {
  // 白名单拒绝（不是形状拒绝）：'H|a_' 从来不在 KNOWN_ID_PREFIXES 里，在 isValidId
  // 的白名单闸就返回了，根本到不了形状检查。这条的价值是"元字符前缀进不来"。
  assert.equal(isValidId('a_12345678', 'H|a_'), false)
  for (const prefix of ['.', '*', ')', '[a_', 'a', 'a__', 'A_', '']) {
    assert.equal(isValidId('a_12345678', prefix), false, `prefix ${JSON.stringify(prefix)} 不得通过`)
  }
})

test('__shapeMatches：合法多段前缀形状过关（形状判据本身不拒绝前缀自带的下划线）', () => {
  assert.equal(__shapeMatches('grp_b_12345678', 'grp_b_'), true)
  assert.equal(__shapeMatches('att_12345678', 'att_'), true)
  assert.equal(__shapeMatches('a_12345678', 'a_'), true)
})

test('__shapeMatches：长度、大小写与 hex 范围', () => {
  assert.equal(__shapeMatches('a_1234567', 'a_'), false) // 少一位
  assert.equal(__shapeMatches('a_123456789', 'a_'), false) // 多一位
  assert.equal(__shapeMatches('a_12345678', 'a'), false) // 前缀少下划线
  assert.equal(__shapeMatches('a_1234567A', 'a_'), false) // 大写 hex
  assert.equal(__shapeMatches('a_1234567g', 'a_'), false) // 非 hex 字母
  assert.equal(__shapeMatches('a_12345678', ''), false) // 空前缀
  assert.equal(__shapeMatches(42, 'a_'), false) // 非字符串
})

test('isValidId 拒绝路径分隔符、点段与非法类型', () => {
  for (const value of ['a/1234567', 'a\\1234567', 'a_1234..7', 'a_1234567:']) {
    assert.equal(isValidId(value, 'a_'), false, `${value} 不得通过`)
  }
  for (const value of [42, null, undefined, ['a_12345678'], {}]) {
    assert.equal(isValidId(value, 'a_'), false, `${String(value)} 不得通过`)
  }
})

test('isValidId 拒绝长度不对或大小写不对的值', () => {
  assert.equal(isValidId('a_1234567', 'a_'), false) // 7 位
  assert.equal(isValidId('a_123456789', 'a_'), false) // 9 位
  assert.equal(isValidId('a_1234567A', 'a_'), false) // 大写 hex
  assert.equal(isValidId('a_1234567g', 'a_'), false) // 非 hex 字母
  assert.equal(isValidId('12345678', ''), false) // 空前缀
})
