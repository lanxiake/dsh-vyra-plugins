/**
 * 普通会话里的 `@Agent` 派活（2026-12-08 用户报的真问题）。
 *
 * 现象：在普通会话打 `@Lead 完成上述设计`，任务**没进团队**，当前会话的 Agent 自己答完。
 * 根因：插件的三个订阅全是"开跑之后"的通知，从来没有在"消息进模型之前"看过一眼。
 *
 * 这组用例钉的是 `dispatchMentionedInStep` 的**四条判据**：
 * 会话归属、消息出处、有没有 `@`、派活成功没有。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  dispatchMentionedInStep,
  isUserAuthored,
  mentionedNames,
  textOfMessage,
  withContext,
} from '../lib/mention-dispatch.js'

/** 一条用户消息（宿主形状：`source.kind === 'user'`）。 */
const userMessage = (text) => ({ source: { kind: 'user' }, content: [{ type: 'text', text }] })

/** 一条成员消息（成员汇报/子 Agent 结果）：**不是**用户亲手打的。 */
const memberMessage = (text) => ({ source: { kind: 'agent' }, content: [{ type: 'text', text }] })

const base = (overrides = {}) => ({
  rt: {},
  payload: { agent: { sessionId: 'user-session-1' }, messages: [userMessage('@Lead 做这件事')] },
  say: async () => ({ ok: true, taskIds: ['k_1'] }),
  teamOfSession: () => null,
  teamId: 't_1',
  ...overrides,
})

// ---------------------------------------------------------------------------
// 解析
// ---------------------------------------------------------------------------

test('★ mentionedNames：认得中文名、去重、按出现顺序', () => {
  assert.deepEqual(mentionedNames('@Lead 做这件事'), ['Lead'])
  assert.deepEqual(mentionedNames('@开发 和 @审核 一起看'), ['开发', '审核'])
  assert.deepEqual(mentionedNames('@Lead @Lead 重复'), ['Lead'], '去重')
  assert.deepEqual(mentionedNames('没有提到任何人'), [])
  assert.deepEqual(mentionedNames(''), [])
  // 邮箱不是提及（`@` 前面紧贴字母时不认）。
  assert.deepEqual(mentionedNames('a@b.com'), [], '★ 邮箱不能被当成 @ 提及')
})

test('★ textOfMessage：字符串与 content 数组两种形状都认', () => {
  assert.equal(textOfMessage('直接是字符串'), '直接是字符串')
  assert.equal(textOfMessage(userMessage('在 content 里')), '在 content 里')
  assert.equal(textOfMessage({ content: [{ type: 'image' }] }), '', '非文本块不算正文')
  assert.equal(textOfMessage(null), '')
})

test('★ isUserAuthored：只认 source.kind === "user"', () => {
  assert.equal(isUserAuthored(userMessage('x')), true)
  assert.equal(isUserAuthored(memberMessage('x')), false, '★ 成员说的不是用户说的')
  assert.equal(isUserAuthored({ content: [] }), false, '出处不明 → 不认（宁可漏派）')
})

// ---------------------------------------------------------------------------
// teamId 惰性求值（热路径不能每个 step 都读盘）
// ---------------------------------------------------------------------------

test('★ teamId 传函数时，只在命中 @ 时才求值（没有 @ 就不读盘）', async () => {
  let calls = 0
  const teamId = () => {
    calls += 1
    return 't_lazy'
  }

  // ① 没有 @：整条路径都不该碰团队目录。
  const idle = await dispatchMentionedInStep(base({
    payload: { agent: { sessionId: 'user-session-1' }, messages: [userMessage('今天天气怎么样')] },
    teamId,
  }))
  assert.equal(idle.handled, false)
  assert.equal(idle.reason, 'no-mention')
  assert.equal(calls, 0, '★ 没提任何人时不该读盘（agent/pre-step 每个 step 都跑）')

  // ② 命中 @：这时才求值，且只求一次。
  let said = null
  const sent = await dispatchMentionedInStep(base({
    say: async (id, text) => { said = { id, text }; return { ok: true } },
    teamId,
  }))
  assert.equal(sent.handled, true)
  assert.equal(calls, 1, '命中 @ 时求值一次，且只一次')
  assert.equal(said.id, 't_lazy')
})

test('★ teamId 函数解析不出团队时放行（不拦这一轮）', async () => {
  const outcome = await dispatchMentionedInStep(base({
    teamId: async () => '',
    say: async () => { throw new Error('不该被调用') },
  }))
  assert.equal(outcome.handled, false, '★ 没有可用团队时必须放行，用户那句话得有人回答')
  assert.equal(outcome.reason, 'no-team')
})

// ---------------------------------------------------------------------------
// 四条判据
// ---------------------------------------------------------------------------

test('★ 团队自己的会话 → 放行（成员之间的 @ 不是用户指令）', async () => {
  let called = false
  const outcome = await dispatchMentionedInStep(base({
    payload: { agent: { sessionId: 'agent-team-task-k_1-abc' }, messages: [userMessage('@Bob 你看下')] },
    teamOfSession: () => 't_1',
    say: async () => {
      called = true
      return { ok: true }
    },
  }))
  assert.equal(outcome.handled, false)
  assert.equal(outcome.reason, 'team-owned-session')
  assert.equal(called, false, '★ 成员会话里的 @ 绝不能派活（会无限互相派）')
})

test('★ 不是用户亲手打的 → 不派（防止成员/子 Agent 污染待办）', async () => {
  const outcome = await dispatchMentionedInStep(base({
    payload: { agent: { sessionId: 'user-session-1' }, messages: [memberMessage('@Lead 帮我看看')] },
  }))
  assert.equal(outcome.handled, false)
  assert.equal(outcome.reason, 'not-user-authored')
})

test('★ 正文里没有 @ → 不派，且零开销放行', async () => {
  let called = false
  const outcome = await dispatchMentionedInStep(base({
    payload: { agent: { sessionId: 'user-session-1' }, messages: [userMessage('帮我写个函数')] },
    say: async () => {
      called = true
      return { ok: true }
    },
  }))
  assert.equal(outcome.handled, false)
  assert.equal(outcome.reason, 'no-mention')
  assert.equal(called, false)
})

// ---------------------------------------------------------------------------
// 「排队」不是「已应答」—— 这一条来自真机白屏事故
// ---------------------------------------------------------------------------

test('★ 目标全忙只排了队 → 必须放行（否则用户消息消失、团队也没回话）', async () => {
  /**
   * 2026-12-09 真机（session-0de26d4e）：用户 `@Lead 你好`，而 Lead 手上有活。
   *
   * `say()` 返回的仍是 `ok: true`，只是多了一条排队通知：
   *
   *     { ok: true, reason: 'ok', answeredBy: ['a_f37a89c1'],
   *       notices: [{ code: 'queued', message: '「Lead」手上还有一条活…' }],
   *       queued: { a_f37a89c1: 1 } }
   *
   * 旧代码只看 `ok === true` 就 reject 整个 turn，宿主把 turn 标成 `blocked`：
   *
   *     {"type":"turn/start","seq":9,"data":{"turn":2}}
   *     {"type":"turn/end","seq":11,"data":{"turn":2,"reason":{"kind":"blocked"}}}
   *
   * 用户看到的是**消息凭空消失、什么都没发生**。所以这里钉死：排队必须放行。
   */
  const queuedShapes = [
    { ok: true, taskId: 'k_1', workId: null, queued: true },        // group.js 的排队返回
    { ok: true, queued: { a_1: 1 } },                               // web-routes 的排队形态
    { ok: true, notices: [{ code: 'queued', message: '手上还有活' }] }, // 带通知的形态
  ]
  for (const shape of queuedShapes) {
    const outcome = await dispatchMentionedInStep(base({ say: async () => shape }))
    assert.equal(outcome.handled, false,
      `★ 排队不能拦 turn（${JSON.stringify(shape)}）`)
    assert.equal(outcome.reason, 'queued')
  }
})

test('★ 真的落地了（queued:false）→ 才拦这一轮', async () => {
  const outcome = await dispatchMentionedInStep(base({
    say: async () => ({ ok: true, taskId: 'k_1', workId: 'w_1', queued: false }),
  }))
  assert.equal(outcome.handled, true, '有活可干、已叫醒 → 拦住这一轮是对的')
  assert.equal(outcome.reason, 'dispatched')
})

test('没有 queued 字段的旧返回形态仍按"落地"处理（向后兼容）', async () => {
  // 面板/工具路径可能给出不带 queued 的简化返回，不该因此被当成排队。
  const outcome = await dispatchMentionedInStep(base({
    say: async () => ({ ok: true, taskIds: ['k_1'] }),
  }))
  assert.equal(outcome.handled, true)
})

test('★ 正常路径：派出去 → handled（调用方据此拦住这一轮）', async () => {
  const calls = []
  const outcome = await dispatchMentionedInStep(base({
    say: async (teamId, text, options) => {
      calls.push({ teamId, text, options })
      return { ok: true, taskIds: ['k_1'] }
    },
  }))
  assert.equal(outcome.handled, true)
  assert.equal(outcome.reason, 'dispatched')
  assert.equal(calls.length, 1)
  assert.equal(calls[0].teamId, 't_1')
  assert.match(calls[0].text, /@Lead 做这件事/u, '★ 原文要整句带过去（不能只发被 @ 的那半句）')
})

test('★ 派活被拒 → **放行**（否则用户打了字、屏幕上一个字都不出）', async () => {
  const outcome = await dispatchMentionedInStep(base({
    say: async () => ({ ok: false, error: { code: 'team-not-found' } }),
  }))
  assert.equal(outcome.handled, false, '★ 派活失败时必须让当前会话照常回答')
  assert.equal(outcome.reason, 'dispatch-refused')
})

test('★ 派活抛错 → 也放行（不把用户的话吞掉）', async () => {
  const outcome = await dispatchMentionedInStep(base({
    say: async () => {
      throw new Error('账本挂了')
    },
  }))
  assert.equal(outcome.handled, false)
  assert.equal(outcome.reason, 'dispatch-threw')
})

test('★ 多条消息里只要有带 @ 的那条就派（通常是最新一条）', async () => {
  const calls = []
  const outcome = await dispatchMentionedInStep(base({
    payload: {
      agent: { sessionId: 'user-session-1' },
      messages: [userMessage('先前的普通消息'), userMessage('@审核 看下这个')],
    },
    say: async (teamId, text) => {
      calls.push(text)
      return { ok: true }
    },
  }))
  assert.equal(outcome.handled, true)
  assert.match(calls[0], /@审核/u)
})

test('★ 空消息列表 → 不抛、不派', async () => {
  const outcome = await dispatchMentionedInStep(base({
    payload: { agent: { sessionId: 's' }, messages: [] },
  }))
  assert.equal(outcome.handled, false)
  assert.equal(outcome.reason, 'no-messages')
})

test('★ 派活把 @ 到的名字一并交给下游（面板据此显示"派给谁"）', async () => {
  let seen = null
  await dispatchMentionedInStep(base({
    payload: { agent: { sessionId: 'user-session-1' }, messages: [userMessage('@开发 @审核 一起做')] },
    say: async (teamId, text, options) => {
      seen = options
      return { ok: true }
    },
  }))
  assert.deepEqual(seen?.names, ['开发', '审核'])
  assert.equal(seen?.via, 'mention', '来源标记：这条是 @ 派活，不是面板输入框')
})


// ---------------------------------------------------------------------------
// 上下文：用户 2026-12-08 明确要求"会话 ID 或当前任务相关上下文也要传给 AGENT"
// ---------------------------------------------------------------------------

test('★ withContext：会话 id、工作目录、点名、最近用户原话都要带上', () => {
  const out = withContext({
    text: '@Lead 完成上述插件新增功能设计',
    names: ['Lead'],
    sessionId: 'session-db664350',
    cwd: 'C:/proj/plugins/vyra-media-studio',
    history: [{ text: '输出原型设计' }, { text: '业务逻辑似乎没有闭环' }],
  })
  assert.match(out, /session-db664350/u, '★ 会话 id 要在（成员要能回原会话看全文）')
  assert.match(out, /vyra-media-studio/u, '★ 工作目录要在（"这个插件"指哪份源码）')
  assert.match(out, /@Lead/u, '点名要在')
  assert.match(out, /输出原型设计/u, '★ "上述"的指代对象：最近用户原话')
  assert.match(out, /业务逻辑似乎没有闭环/u)
  assert.match(out, /要你做的事/u, '正文本身也要在')
})

test('★ withContext：正文放在最后（成员一眼分清哪句是任务、哪段是背景）', () => {
  const out = withContext({
    text: '把 A 改成 B',
    sessionId: 's_1',
    history: [{ text: '背景一' }],
  })
  assert.ok(out.indexOf('背景一') < out.indexOf('把 A 改成 B'), '背景在任务前面')
})

test('★ withContext：什么都没有时原样返回（不为"完整"编一段空壳）', () => {
  assert.equal(withContext({ text: '就这一句' }), '就这一句')
  assert.equal(withContext({ text: '就这一句', history: [] }), '就这一句')
})

test('★ withContext：历史只留最近几条（防把整个会话塞进去）', () => {
  const history = Array.from({ length: 10 }, (_, i) => ({ text: `第 ${i} 句` }))
  const out = withContext({ text: '做这个', sessionId: 's', history, historyLimit: 3 })
  assert.ok(out.includes('第 9 句'), '最新的要在')
  assert.equal(out.includes('第 0 句'), false, '★ 太老的不要（会挤爆成员上下文）')
})

test('★ 派活时上下文真的被拼进去了（不是只有 withContext 自己会拼）', async () => {
  let sent = ''
  const outcome = await dispatchMentionedInStep(base({
    payload: {
      agent: { sessionId: 'session-db664350', cwd: 'C:/proj' },
      messages: [userMessage('输出原型设计'), userMessage('@Lead 根据上述已有设计制定开发计划')],
    },
    say: async (teamId, text) => {
      sent = text
      return { ok: true }
    },
  }))
  assert.equal(outcome.handled, true)
  assert.match(sent, /session-db664350/u, '★ 会话 id 必须真的发出去')
  assert.match(sent, /输出原型设计/u, '★ 上一句用户原话（"上述"指的就是它）')
  assert.match(sent, /根据上述已有设计制定开发计划/u, '任务本身也在')
})

test('★ 派活时历史里**不含**宿主注入的噪音（system-reminder / time-context）', async () => {
  let sent = ''
  await dispatchMentionedInStep(base({
    payload: {
      agent: { sessionId: 's' },
      messages: [
        userMessage('<system-reminder>一堆宿主注入的东西</system-reminder>'),
        userMessage('Time sampled while preparing turn 3'),
        userMessage('这才是用户说的'),
        userMessage('@Lead 开始吧'),
      ],
    },
    say: async (teamId, text) => {
      sent = text
      return { ok: true }
    },
  }))
  assert.equal(sent.includes('system-reminder'), false, '★ 宿主噪音不能塞给成员')
  assert.equal(sent.includes('Time sampled'), false)
  assert.match(sent, /这才是用户说的/u)
})


// ---------------------------------------------------------------------------
// 宿主消息形状的兼容性（2026-12-09 真机：@ 派活在真实会话里没触发）
// ---------------------------------------------------------------------------

test('★ textOfMessage：五种宿主形状都认得出正文', () => {
  const T = '@Lead 做这个'
  const shapes = [
    T,
    { text: T },
    { content: [{ type: 'text', text: T }] },
    { content: T },
    { message: { content: [{ type: 'text', text: T }] } },
  ]
  for (const shape of shapes) {
    assert.equal(textOfMessage(shape), T, `形状 ${JSON.stringify(shape)} 要认得出`)
  }
})

test('★ isUserAuthored：成员 / 子 Agent / 系统 / 工具一律拒绝', () => {
  const T = '@Lead 帮我看看'
  const NOT_USER = [
    { source: { kind: 'agent' }, text: T },
    { source: { kind: 'assistant' }, text: T },
    { source: { kind: 'member' }, text: T },
    { source: { kind: 'bot' }, text: T },
    { source: { kind: 'system' }, text: T },
    { source: { kind: 'tool' }, text: T },
    { role: 'assistant', text: T },
    { role: 'system', text: T },
    { role: 'tool', text: T },
    { source: { kind: 'user' }, text: '<system-reminder>x</system-reminder>' },
    { source: { kind: 'user' }, text: 'Time sampled while preparing turn 1' },
    { source: { kind: 'user' }, text: '   ' },
    {},
    null,
  ]
  for (const message of NOT_USER) {
    assert.equal(isUserAuthored(message), false, `不该当成用户：${JSON.stringify(message)}`)
  }
})

test('★ isUserAuthored：用户的四种写法都放行（放宽是为了不漏派）', () => {
  const T = '@Lead 做这个'
  const USER = [
    { source: { kind: 'user' }, text: T },
    { source: { kind: 'human' }, text: T },
    { role: 'user', text: T },
    T,
  ]
  for (const message of USER) {
    assert.equal(isUserAuthored(message), true, `该当成用户：${JSON.stringify(message)}`)
  }
})

test('★ 放宽判据没有把成员消息放进来 —— 端到端再验一次', async () => {
  let called = false
  const outcome = await dispatchMentionedInStep(base({
    payload: {
      agent: { sessionId: 'user-session-1' },
      // 成员说 @Lead：形状放宽后仍然必须被拒。
      messages: [{ source: { kind: 'agent' }, content: [{ type: 'text', text: '@Lead 帮我看看' }] }],
    },
    say: async () => {
      called = true
      return { ok: true }
    },
  }))
  assert.equal(outcome.handled, false)
  assert.equal(outcome.reason, 'not-user-authored')
  assert.equal(called, false, '★ 成员消息绝不能派活')
})
