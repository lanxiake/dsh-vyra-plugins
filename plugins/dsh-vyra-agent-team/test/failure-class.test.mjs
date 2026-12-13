import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  FAILURE_CLASS,
  blockingReasonOf,
  classifyFailure,
  failureCodeOf,
  shouldBlockMember,
  shouldPauseMember,
} from '../lib/failure-class.js'

/**
 * 失败分类（规格 §12.1）的行为。
 *
 * ## 这个模块最容易犯的错，不是"认不出"，而是"认错"
 *
 * 认错的方向代价不一样：
 *
 * - 把 `transient`（限流 / 网络）认成 `needs-user` → **成员被错误封锁**，用户什么都
 *   没做错却被要求去修设置，而且之后每句话都被拒；
 * - 把 `needs-user`（没配 key）认成 `transient` → 表面没事，但**每一句话都烧一次额度**
 *   再失败，用户完全不知道为什么"Bot 就是不理我"。
 *
 * 两者都很坏，但第二种更隐蔽（没有可见的阻塞标记），第一种更烦人（明明能跑却被拦）。
 * 所以这里两侧都钉，并且特别钉"顺序"：`403 invalid api key (rate limited)` 必须落在
 * `needs-user`，不能被 `rate limited` 抢走。
 */

test('★ 缺模型 / 缺 key / 失效 → needs-user（重试一万次也一样）', () => {
  const cases = [
    'agent "architect" has no provider/model',
    'missing api key for provider deepseek',
    '401 Unauthorized',
    '400 The API key is invalid',
    'Authentication failed: token expired',
    'Your credit balance is too low',
    'Insufficient quota',
    '402 Payment Required',
    'model not found: deepseek-v9',
    '没有可用的模型',
    '余额不足',
    '未登录',
  ]
  for (const message of cases) {
    const verdict = classifyFailure({ message })
    assert.equal(verdict.class, FAILURE_CLASS.NEEDS_USER, `${message} → ${verdict.class}（matched: ${verdict.matched}）`)
    assert.equal(shouldBlockMember(verdict.class), true, `${message} 应当拦住这个成员`)
  }
})

test('★ 顺序：needs-user 必须赢过 transient（"invalid api key (rate limited)"）', () => {
  // 这条是真实世界里最常见的混写：401 的正文里带 429 的说法。
  const verdict = classifyFailure({ message: '403 invalid api key (rate limited, please retry)' })
  assert.equal(verdict.class, FAILURE_CLASS.NEEDS_USER, '★ 凭据问题不能被"限流"抢走')
  assert.equal(shouldBlockMember(verdict.class), true)
})

test('★ 限流 / 超时 / 网络 → transient，**绝不**封锁成员', () => {
  const cases = [
    'Rate limit exceeded',
    '429 Too Many Requests',
    'request timed out after 30000ms',
    'socket hang up',
    'ECONNRESET',
    'fetch failed: ENOTFOUND',
    '503 Service Unavailable',
    'network error',
    '限流了，稍后再试',
    '请求超时',
  ]
  for (const message of cases) {
    const verdict = classifyFailure({ message })
    assert.equal(verdict.class, FAILURE_CLASS.TRANSIENT, `${message} → ${verdict.class}（matched: ${verdict.matched}）`)
    assert.equal(shouldBlockMember(verdict.class), false, `${message} 不该锁成员`)
    assert.equal(shouldPauseMember(verdict.class), false, `${message} 不该暂停成员`)
  }
})

test('★ 跑飞 → runaway，要暂停但**不锁**', () => {
  const cases = [
    'Maximum number of steps exceeded',
    'step limit reached',
    'too many tool calls in one turn',
    'repeated tool call detected',
    '死循环',
    '步数上限',
  ]
  for (const message of cases) {
    const verdict = classifyFailure({ message })
    assert.equal(verdict.class, FAILURE_CLASS.RUNAWAY, `${message} → ${verdict.class}（matched: ${verdict.matched}）`)
    assert.equal(shouldPauseMember(verdict.class), true, `${message} 应当暂停`)
    assert.equal(shouldBlockMember(verdict.class), false, `${message} 不该锁成员`)
  }
})

test('★ 认不出来的 → unknown，按最保守处理（不锁、不暂停）', () => {
  const cases = [
    'something exploded',
    '',
    'TypeError: cannot read properties of undefined',
    'tool "team_update" threw',
  ]
  for (const message of cases) {
    const verdict = classifyFailure({ message })
    assert.equal(verdict.class, FAILURE_CLASS.UNKNOWN, `${JSON.stringify(message)} → ${verdict.class}`)
    assert.equal(shouldBlockMember(verdict.class), false)
    assert.equal(shouldPauseMember(verdict.class), false)
  }
})

test('★ 永不抛错：畸形输入全落 unknown', () => {
  for (const input of [null, undefined, 42, 'string', [], { message: 42 }, { message: null }, {}]) {
    const verdict = classifyFailure(input)
    assert.equal(verdict.class, FAILURE_CLASS.UNKNOWN, JSON.stringify(input))
  }
})

test('★ code 也参与匹配：宿主给的 EAI_AGAIN 比 message 靠谱', () => {
  const verdict = classifyFailure({ message: 'fetch failed', code: 'EAI_AGAIN' })
  // EAI_AGAIN 不在表里，但 "fetch failed" 也不在 —— 这条应当落 unknown。
  // 真正要钉的是：**不认得的 code 不该把分类搞坏**。
  assert.equal(verdict.class, FAILURE_CLASS.UNKNOWN)

  const timed = classifyFailure({ message: 'boom', code: 'ETIMEDOUT' })
  assert.equal(timed.class, FAILURE_CLASS.TRANSIENT, 'code 里的超时词要能命中')

  const auth = classifyFailure({ message: 'boom', code: 'UNAUTHORIZED' })
  assert.equal(auth.class, FAILURE_CLASS.NEEDS_USER, 'code 里的鉴权词要能命中')
})

test('failureCodeOf：每个桶给一个稳定的短码（面板与日志用它）', () => {
  assert.equal(failureCodeOf(FAILURE_CLASS.NEEDS_USER), 'needs-user')
  assert.equal(failureCodeOf(FAILURE_CLASS.RUNAWAY), 'runaway')
  assert.equal(failureCodeOf(FAILURE_CLASS.TRANSIENT), 'transient')
  assert.equal(failureCodeOf(FAILURE_CLASS.UNKNOWN), 'turn-error')
  assert.equal(failureCodeOf('nonsense'), 'turn-error', '认不出来也回一个兜底码')
})

test('blockingReasonOf：只对 needs-user 给一句话，其余回 null', () => {
  assert.equal(typeof blockingReasonOf('missing api key'), 'string')
  assert.equal(blockingReasonOf('rate limited'), null)
  assert.equal(blockingReasonOf('maximum number of steps'), null)
  assert.equal(blockingReasonOf('whatever'), null)
})

test('大小写不敏感', () => {
  assert.equal(classifyFailure({ message: 'RATE LIMIT EXCEEDED' }).class, FAILURE_CLASS.TRANSIENT)
  assert.equal(classifyFailure({ message: 'Missing API Key' }).class, FAILURE_CLASS.NEEDS_USER)
})
