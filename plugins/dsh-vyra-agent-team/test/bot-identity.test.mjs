/**
 * M1 · 身份文本（`lib/bot/identity.js`）的测试。
 *
 * ## 要钉住的东西
 *
 * 1. **每轮现算**：`identityFor` 是纯函数，同样的输入同样的输出，不做缓存。
 * 2. **含 persona**，但**只出现一次**（评审 IH-7：宿主无覆盖语义，重复会让人格出现两遍）。
 * 3. **默认 Bot 规则** / **任务会话说明**。
 * 4. **「最近在忙」摘要**（用户明确要求）：列其它任务，**不含自己**，超 5 条折叠。
 * 5. **拿不到身份 → 空串**，不编造。
 */
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  DEFAULT_BOT_RULE,
  IDENTITY_ORDER,
  IDENTITY_SECTION,
  BUSY_LIMIT,
  identityFor,
} from '../lib/bot/identity.js'

const TIMEOUT_MS = 5000

const bot = {
  id: 'b_00000001',
  name: 'lead',
  role: '队长',
  persona: '你是 lead，用户的常驻助手。先问清方向，再动手。',
  instructions: '',
  isDefault: true,
}

describe('identity：基本形状', () => {
  test('★ 含身份标题、Bot 名与角色', () => {
    const text = identityFor({ bot })
    assert.match(text, /^# Your identity/mu)
    assert.match(text, /You are lead/u)
    assert.match(text, /队长/u)
  })

  test('★ persona 出现在身份里，且**只出现一次**（IH-7）', () => {
    const text = identityFor({ bot })
    const occurrences = text.split('你是 lead，用户的常驻助手。先问清方向，再动手。').length - 1
    assert.equal(occurrences, 1, `persona 出现了 ${occurrences} 次，应该只有 1 次`)
  })

  test('instructions 追加在 persona 之后，也只一次', () => {
    const withInstructions = { ...bot, instructions: '你还要负责代码审查。' }
    const text = identityFor({ bot: withInstructions })
    assert.equal(text.split('你还要负责代码审查。').length - 1, 1)
  })

  test('默认 Bot → 有那句规则', () => {
    assert.match(identityFor({ bot }), new RegExp(escapeRegExp(DEFAULT_BOT_RULE)))
  })

  test('非默认 Bot → 没有那句规则', () => {
    const text = identityFor({ bot: { ...bot, isDefault: false } })
    assert.equal(text.includes(DEFAULT_BOT_RULE), false)
  })

  test('空 persona / 空角色也不抛，退化成一个可读的身份', () => {
    const text = identityFor({ bot: { id: 'b_1', name: 'x', role: '', persona: '', isDefault: false } })
    assert.match(text, /You are x/u)
    assert.ok(text.length > 0)
  })
})

describe('identity：任务会话', () => {
  const task = { id: 'k_00000001', subject: '拆出 token 校验模块', kind: 'task', status: 'in_progress' }

  test('★ 任务会话说明里点名这条任务', () => {
    const text = identityFor({ bot, task })
    assert.match(text, /k_00000001/u)
    assert.match(text, /拆出 token 校验模块/u)
    assert.match(text, /# This conversation/u)
  })

  test('前台对话（kind=chat）不加任务说明', () => {
    const text = identityFor({ bot, task: { ...task, kind: 'chat' } })
    assert.equal(text.includes('# This conversation'), false)
  })

  test('没有任务时不加任务说明', () => {
    assert.equal(identityFor({ bot, task: undefined }).includes('# This conversation'), false)
  })
})

describe('identity：最近在忙的任务（用户明确要求）', () => {
  const busy = [
    { id: 'k_a', subject: '拆 token 校验', status: 'in_progress' },
    { id: 'k_b', subject: '补集成测试', status: 'claimed' },
  ]

  test('★ 列出其它在跑的任务', () => {
    const text = identityFor({ bot, busyTasks: busy })
    assert.match(text, /Other work you have in flight/u)
    assert.match(text, /k_a/u)
    assert.match(text, /拆 token 校验/u)
    assert.match(text, /k_b/u)
  })

  test('★ 不把**当前**这条任务列进"其它"里', () => {
    const current = { id: 'k_a', subject: '拆 token 校验', kind: 'task', status: 'in_progress' }
    const text = identityFor({ bot, task: current, busyTasks: busy })
    const busySection = text.slice(text.indexOf('Other work you have in flight'))
    assert.equal(busySection.includes('k_a'), false, '当前任务不该出现在"其它在忙"里')
    assert.match(busySection, /k_b/u)
  })

  test('★ 明确告诉模型"你看不到那些对话"', () => {
    const text = identityFor({ bot, busyTasks: busy })
    assert.match(text, /do not see their conversations|cannot read from here/iu)
  })

  test('超过 5 条折叠成"…还有 N 条"', () => {
    const many = Array.from({ length: BUSY_LIMIT + 3 }, (_, i) => ({
      id: `k_${String(i).padStart(2, '0')}`, subject: `活 ${i}`, status: 'in_progress',
    }))
    const text = identityFor({ bot, busyTasks: many })
    assert.match(text, /还有 3 条/u)
  })

  test('没有其它任务时完全不出现这一节', () => {
    assert.equal(identityFor({ bot, busyTasks: [] }).includes('Other work you have in flight'), false)
  })
})

describe('identity：常量与纯函数性', () => {
  test('section 名与 order 复用现有常量（不与 materialize 打架）', () => {
    assert.equal(IDENTITY_SECTION, 'agent-team:identity')
    assert.equal(IDENTITY_ORDER, 10100)
  })

  test('同样输入两次调用结果逐字相同（不掺时间、不掺随机）', () => {
    const a = identityFor({ bot, busyTasks: [{ id: 'k_1', subject: 's', status: 'in_progress' }] })
    const b = identityFor({ bot, busyTasks: [{ id: 'k_1', subject: 's', status: 'in_progress' }] })
    assert.equal(a, b)
  })

  test('★ 没有 Bot → 空串（宁可不说话，也不编一个身份）', () => {
    assert.equal(identityFor({ bot: undefined }), '')
    assert.equal(identityFor({ bot: null }), '')
    assert.equal(identityFor({ bot: { id: 'b_1' } }), '')
  })

  test('超长标题会被截断，不撑爆提示词', () => {
    const long = { id: 'k_1', subject: 'x'.repeat(300), status: 'in_progress' }
    const text = identityFor({ bot, busyTasks: [long] })
    assert.ok(text.length < 2000, `身份文本太长了：${text.length}`)
  })
})

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
}
test('★ 身份段写清回答通道：直接回复用户看不见，要 team_post', () => {
  const text = identityFor({ bot })
  assert.match(text, /team_post/u)
  assert.match(text, /NOT visible/u)
})
