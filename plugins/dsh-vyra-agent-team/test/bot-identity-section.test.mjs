/**
 * M1 · 身份段装配（`lib/bot/identity-section.js`）的测试。
 *
 * ## 要钉住的东西
 *
 * 1. **每轮现算**：`text` 被调两次就按两次算（不是缓存一次）。
 * 2. **不认识的会话 → 空串**，不抛。
 * 3. **算错不抛**：resolver 抛错时 `text` 返回空串并 `warn`，不能把装配弄死。
 * 4. **`interpolate: false`**：用户输入里的 `${...}` 不会被插值。
 * 5. **卸载**：`ctx.effect` 的 disposer 被调用时，section 被注销。
 * 6. **在忙摘要**：前台会话也看得到自己其它在跑的任务。
 */
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { createIdentityResolver, installIdentitySection } from '../lib/bot/identity-section.js'
import { ageTextOf, identityFor } from '../lib/bot/identity.js'
import { createRegistry } from '../lib/bot/registry.js'

const TIMEOUT_MS = 5000

/** 一个可用的 fixture：一支团队、两个 Bot、三条任务。 */
function fixture() {
  const teams = [{ id: 't_1', leadBotId: 'b_1', botIds: ['b_1', 'b_2'] }]
  const bots = [
    { id: 'b_1', name: 'lead', role: '队长', persona: '你是 lead。', instructions: '', isDefault: true, teamIds: ['t_1'], foregroundSessionId: 's_lead' },
    { id: 'b_2', name: 'Bob', role: '后端', persona: '你是 Bob。', instructions: '', isDefault: false, teamIds: ['t_1'], foregroundSessionId: 's_bob' },
  ]
  const tasks = [
    { id: 'k_chat', teamId: 't_1', botId: 'b_2', kind: 'chat', sessionId: 's_bob', status: 'in_progress', subject: '主对话' },
    { id: 'k_t1', teamId: 't_1', botId: 'b_2', kind: 'task', sessionId: 's_t1', status: 'in_progress', subject: '拆 token' },
    { id: 'k_t2', teamId: 't_1', botId: 'b_2', kind: 'task', sessionId: 's_t2', status: 'claimed', subject: '补测试' },
    { id: 'k_t3', teamId: 't_1', botId: 'b_2', kind: 'task', sessionId: 's_t3', status: 'completed', subject: '已完成的' },
  ]
  return { teams, bots, tasks }
}

function resolveWith(mutator) {
  const data = mutator === undefined ? fixture() : mutator(fixture())
  const registry = createRegistry()
  registry.index(data)
  const identityOf = createIdentityResolver({
    registry: () => registry,
    bots: () => data.bots,
    tasks: () => data.tasks,
  })
  return { identityOf, data, registry }
}

describe('resolver：会话 → 身份文本', () => {
  test('★ 前台会话 → 该 Bot 的身份', () => {
    const { identityOf } = resolveWith()
    const text = identityOf('s_lead')
    assert.match(text, /You are lead/u)
    assert.match(text, /默认 Bot|default Bot/u)
  })

  test('★ 任务会话 → 身份 + 这条任务的说明', () => {
    const { identityOf } = resolveWith()
    const text = identityOf('s_t1')
    assert.match(text, /You are Bob/u)
    assert.match(text, /k_t1/u)
    assert.match(text, /拆 token/u)
  })

  test('★ 任务会话的「在忙」清单 = 同 Bot 的其它活跃任务，不含自己、不含已结算', () => {
    const { identityOf } = resolveWith()
    const text = identityOf('s_t1')
    const busy = text.slice(text.indexOf('Other work you have in flight'))
    assert.equal(busy.includes('k_t1'), false, '自己不该出现')
    assert.match(busy, /k_t2/u, '另一条在跑的该出现')
    assert.equal(busy.includes('k_t3'), false, '已结算的不该出现')
  })

  test('前台会话也能看到这个 Bot 在忙什么', () => {
    const { identityOf } = resolveWith()
    const text = identityOf('s_bob')
    assert.match(text, /Other work you have in flight/u)
    assert.match(text, /k_t1/u)
  })

  test('★ 不认识的会话 → 空串', () => {
    const { identityOf } = resolveWith()
    assert.equal(identityOf('s_nobody'), '')
    assert.equal(identityOf(undefined), '')
    assert.equal(identityOf(''), '')
  })

  test('Bot 被删掉（任务还挂着）→ 空串，不崩', () => {
    const { identityOf } = resolveWith((data) => ({ ...data, bots: data.bots.filter((b) => b.id !== 'b_2') }))
    assert.equal(identityOf('s_t1'), '')
  })

  test('persona 只出现一次（IH-7）', () => {
    const { identityOf } = resolveWith()
    const text = identityOf('s_t1')
    assert.equal(text.split('你是 Bob。').length - 1, 1)
  })
})

// ---------------------------------------------------------------------------

/** 假的 `systemPrompt` + `ctx`。`disposers` 收集 `ctx.effect` 回调返回的清理函数。 */
function fakeCtx() {
  const sections = new Map()
  const disposers = []
  const warns = []
  const ctx = {
    systemPrompt: {
      section(definition) {
        sections.set(definition.name, definition)
        return () => sections.delete(definition.name)
      },
    },
    effect(fn) {
      const dispose = fn()
      if (typeof dispose === 'function') disposers.push(dispose)
      return dispose
    },
  }
  return { ctx, sections, disposers, warns }
}

describe('installIdentitySection：装配', () => {
  test('★ 注册的 name / order / interpolate 都对', () => {
    const { ctx, sections } = fakeCtx()
    const result = installIdentitySection(ctx, () => 'IDENTITY', () => undefined)
    assert.equal(result.installed, true)
    const def = sections.get('agent-team:identity')
    assert.ok(def !== undefined, '要用现有的 section 名，不是新造一个')
    assert.equal(def.order, 10100)
    assert.equal(def.interpolate, false, '★ 用户输入里有 ${}，不能交给插值')
  })

  test('★ 每轮现算：text 调两次就按两次算（不是缓存）', () => {
    const { ctx, sections } = fakeCtx()
    let calls = 0
    installIdentitySection(ctx, () => { calls += 1; return 'X' }, () => undefined)
    const def = sections.get('agent-team:identity')
    def.text({ agent: { id: 's_1' } })
    def.text({ agent: { id: 's_1' } })
    assert.equal(calls, 2)
  })

  test('★ context.agent 缺席 → 传 undefined，resolver 返回空串（不抛）', () => {
    const { ctx, sections } = fakeCtx()
    const seen = []
    installIdentitySection(ctx, (sessionId) => { seen.push(sessionId); return '' }, () => undefined)
    const def = sections.get('agent-team:identity')
    assert.equal(def.text({}), '')
    assert.deepEqual(seen, [undefined])
  })

  test('★ resolver 抛错 → 返回空串 + warn，不把装配弄死', () => {
    const { ctx, sections, warns } = fakeCtx()
    installIdentitySection(ctx, () => { throw new Error('boom') }, (m) => warns.push(String(m)))
    const def = sections.get('agent-team:identity')
    assert.equal(def.text({ agent: { id: 's_1' } }), '')
    assert.equal(warns.length, 1)
    assert.match(warns[0], /boom/u)
  })

  test('★ 卸载时注销 section', () => {
    const { ctx, sections, disposers } = fakeCtx()
    installIdentitySection(ctx, () => 'X', () => undefined)
    assert.equal(sections.has('agent-team:identity'), true)
    for (const dispose of disposers) dispose()
    assert.equal(sections.has('agent-team:identity'), false, '卸载之后 section 要撤掉')
  })

  test('宿主没有 systemPrompt.section → installed:false + warn', () => {
    const warns = []
    const result = installIdentitySection({}, () => 'X', (m) => warns.push(m))
    assert.equal(result.installed, false)
    assert.equal(result.reason, 'no-service')
    assert.equal(warns.length, 1)
  })
})
// ---------------------------------------------------------------------------
// P2 / M2：身份段带上"谁派的 + 多久没动"
// ---------------------------------------------------------------------------

test('★ 手上的活带派活人名字与"多久没动"（P2/M2）', { timeout: 5000 }, () => {
  const now = 1_700_000_000_000
  const text = identityFor({
    bot: { name: '架构师', role: '技术设计' },
    task: { id: 'k_now', kind: 'chat' },
    busyTasks: [
      { id: 'k_a', subject: '拆接口', status: 'in_progress', dispatchedBy: 'Lead', updatedAt: now - 5 * 60_000 },
      { id: 'k_b', subject: '补测试', status: 'claimed', dispatchedBy: 'a_00000001', updatedAt: now - 3 * 3600_000 },
    ],
    now,
  })
  assert.match(text, /k_a「拆接口」（in_progress，由 Lead 派，5 分钟前）/u)
  assert.match(text, /k_b「补测试」（claimed，由 a_00000001 派，3 小时前）/u, '名字对不上就退回 id，不编')
})

test('★ 缺 dispatchedBy / updatedAt 时整段省略，不显示 undefined 或 NaN', { timeout: 5000 }, () => {
  const text = identityFor({
    bot: { name: '架构师' },
    task: { id: 'k_now', kind: 'chat' },
    busyTasks: [{ id: 'k_c', subject: '查日志', status: 'in_progress' }],
    now: 1_700_000_000_000,
  })
  assert.match(text, /k_c「查日志」（in_progress）/u)
  assert.doesNotMatch(text, /undefined|NaN/u)
})

test('★ ageTextOf：分钟 / 小时 / 天；给不出就空串', { timeout: 5000 }, () => {
  const now = 1_700_000_000_000
  assert.equal(ageTextOf(now - 30_000, now), '', '不到 1 分钟不显示（刚动过）')
  assert.equal(ageTextOf(now - 5 * 60_000, now), '5 分钟前')
  assert.equal(ageTextOf(now - 3 * 3600_000, now), '3 小时前')
  assert.equal(ageTextOf(now - 3 * 86_400_000, now), '3 天前')
  for (const bad of [undefined, null, 'x', NaN, Infinity]) assert.equal(ageTextOf(bad, now), '')
  assert.equal(ageTextOf(now + 1000, now), '', '未来时间不给负值')
})
