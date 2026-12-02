/**
 * M3 · 并发闸门（`lib/bot/limits.js`）与停驻记号（`parkedKey`）的测试。
 *
 * ## 要钉住的东西
 *
 * **limits**
 * 1. 缺省 4、非法值回落、超过硬顶夹紧到 16。
 *
 * **parkedKey 四元组**
 * 2. 两条任务并行时，A 的停驻**不会**误挡 B —— 这是并发引入的**新**风险，
 *    旧的三元组 key 一定误挡（同一 Bot、不同任务）。
 * 3. 换代之后旧记号不再命中。
 */
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { DEFAULT_MAX_CONCURRENT, HARD_CAP_CONCURRENT, maxConcurrentTasksOf } from '../lib/bot/store.js'
import { parkedKey } from '../lib/scheduler.js'

const TIMEOUT_MS = 5000

describe('limits：一个 Bot 的并发上限', () => {
  test('缺省 4', () => {
    assert.equal(DEFAULT_MAX_CONCURRENT, 4)
    assert.equal(maxConcurrentTasksOf({}), 4)
    assert.equal(maxConcurrentTasksOf(undefined), 4)
    assert.equal(maxConcurrentTasksOf(null), 4)
  })

  test('合法值原样返回', () => {
    for (const n of [1, 2, 8, 16]) assert.equal(maxConcurrentTasksOf({ maxConcurrentTasks: n }), n)
  })

  test('★ 非法值回落缺省（不静默夹紧、不报错）', () => {
    for (const bad of [0, -1, 1.5, '4', null, undefined, Number.NaN, Infinity]) {
      assert.equal(maxConcurrentTasksOf({ maxConcurrentTasks: bad }), DEFAULT_MAX_CONCURRENT, `bad=${String(bad)}`)
    }
  })

  test('★ 超过硬顶夹紧到 16', () => {
    assert.equal(HARD_CAP_CONCURRENT, 16)
    assert.equal(maxConcurrentTasksOf({ maxConcurrentTasks: 99 }), 16)
    assert.equal(maxConcurrentTasksOf({ maxConcurrentTasks: 17 }), 16)
  })
})

describe('parkedKey：四元组', () => {
  test('同一团队、同一 Bot、不同任务 → 不同的 key', () => {
    const a = parkedKey('t_1', 'b_1', 'k_a', 'att_1')
    const b = parkedKey('t_1', 'b_1', 'k_b', 'att_1')
    assert.notEqual(a, b, '★ 这是并发下最关键的分离：否则一条任务的停驻会挡住另一条')
  })

  test('同一任务、不同代 → 不同的 key', () => {
    assert.notEqual(parkedKey('t_1', 'b_1', 'k_a', 'att_1'), parkedKey('t_1', 'b_1', 'k_a', 'att_2'))
  })

  test('不同团队 / 不同 Bot → 不同 key', () => {
    assert.notEqual(parkedKey('t_1', 'b_1', 'k', 'a'), parkedKey('t_2', 'b_1', 'k', 'a'))
    assert.notEqual(parkedKey('t_1', 'b_1', 'k', 'a'), parkedKey('t_1', 'b_2', 'k', 'a'))
  })

  test('★ 参数位是 (teamId, botId, taskId, attemptId)：传错位置会得到不同 key', () => {
    // 评审 H-1：三参调用会让 taskId 落到 botId 位、attemptId 变成 undefined。
    // 这里钉住"换位置必然不同"，让位置错误至少不会静默命中。
    const correct = parkedKey('t_1', 'b_1', 'k_a', 'att_1')
    const swapped = parkedKey('t_1', 'k_a', 'b_1', 'att_1')
    assert.notEqual(correct, swapped)
  })

  test('缺参数不抛（退化成一个字符串 key，由调用方保证不传空）', () => {
    // 这里**不**断言"与 'undefined' 字面量不同"：`${undefined}` 就是 `'undefined'`，
    // 想区分只能给每个分量加类型前缀，而那会让 key 变得难读、收益为零。
    // 调用方（`park` / `findOrphan`）已经用 `filled(attemptId)` 挡住空令牌。
    const degenerate = parkedKey('t_1', 'b_1', undefined, undefined)
    assert.equal(typeof degenerate, 'string')
    assert.ok(degenerate.length > 0)
  })
})