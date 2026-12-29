// AI Agent 页的会话桥（`lib/live/agent.js` 的对话那一半）：把 DSH 的事件流翻译成消息，
// 以及「建会话 / 发一句 / 读回来 / 停下」这四件事的诚实边界。
//
// 这里**不碰真宿主**：`agents` / `sessionController` 全是本文件里的假服务（与 `agent.test.js`
// 同一个做法）。要钉住的是：
//
//   1. 事件流 → 消息：用户话、叙述、工具调用（按 callId 配对结果）、推理、结束标记；
//   2. 流式增量与定稿**不许画两遍**（同一 step 的 `assistant/message` 替换 `assistant/chunk`）；
//   3. 认不出的事件原样跳过，一条坏事件不该让整份对话读不出来；
//   4. `sendToSession` 投递的前两样：`prompt` 的内容（文本 + 图片）与 `requestId`；
//   5. 会话没挂上时 `readSession` 报 `attached: false`（「读不到」不是「没有」）；
//   6. 停不下来 / 没入口时**如实说**，不假装停了。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createAgentBridge, messagesFromEvents } from '../../lib/live/agent.js'

const event = (seq, type, data, time = 1_000 + seq) => ({ seq, type, data, time })

function fakeServices({ events: initialEvents = [], status = 'idle' } = {}) {
  const calls = { prompt: [], rename: [], resume: [], cancel: [], create: [], get: [], list: [] }
  const sessions = new Map()
  const streamListeners = new Map()
  let events = initialEvents
  let currentStatus = status
  const makeAgent = (sessionId) => {
    const agent = {
      id: sessionId,
      get status() { return currentStatus },
      session: { snapshotEvents: () => events },
      sections: [],
      cancel: (reason, options) => calls.cancel.push({ sessionId, reason, options }),
    }
    const listeners = []
    agent.ctx = {
      on: (name, handler) => {
        if (name !== 'agent/assistant-stream') return () => {}
        listeners.push(handler)
        streamListeners.set(sessionId, listeners)
        return () => {
          const index = listeners.indexOf(handler)
          if (index >= 0) listeners.splice(index, 1)
        }
      },
      systemPrompt: {
        section: (section) => {
          agent.sections.push(section)
          return () => {
            const index = agent.sections.indexOf(section)
            if (index >= 0) agent.sections.splice(index, 1)
          }
        },
      },
    }
    return agent
  }
  const applySetup = async (options, sessionId) => {
    const agent = makeAgent(sessionId)
    sessions.set(sessionId, agent)
    if (typeof options.setup === 'function') {
      const commit = await options.setup(agent.ctx, agent)
      if (commit && typeof commit.commit === 'function') commit.commit()
    }
    return { agent }
  }
  return {
    calls,
    sessions,
    setEvents(next) { events = next },
    setStatus(next) { currentStatus = next },
    /** 按 DSH 0.4 的 `agent/assistant-stream` 形状发一帧。 */
    emitStream(sessionId, frame) {
      for (const handler of streamListeners.get(sessionId) ?? []) {
        handler({ agent: sessions.get(sessionId), frame })
      }
    },
    agents: {
      async create(options) {
        calls.create.push(options)
        return applySetup(options, options.sessionId)
      },
      get(sessionId) {
        calls.get.push(sessionId)
        return sessions.get(sessionId) ?? null
      },
      list() {
        calls.list.push(1)
        return [...sessions.values()]
      },
      async resume(options) {
        calls.resume.push(options)
        return applySetup(options, options.resumeSessionId)
      },
    },
    sessionController: {
      async prompt(input) {
        calls.prompt.push({ input })
        return true
      },
      async rename(scope) {
        calls.rename.push(scope)
        return true
      },
    },
  }
}

const bridgeOf = (services, options = {}) => createAgentBridge({
  agents: services.agents,
  sessionController: services.sessionController,
  ...options,
})

// ---------------------------------------------------------------------------
// messagesFromEvents
// ---------------------------------------------------------------------------

test('事件流 → 消息：用户话、叙述、工具调用（参数与结果按 callId 配对）、结束标记', () => {
  const view = messagesFromEvents([
    event(1, 'user/message', { content: [{ type: 'text', text: '昨天和小李聊了什么？' }], source: { kind: 'user' } }),
    event(2, 'assistant/chunk', { turn: 1, step: 1, chunk: { type: 'text-delta', index: 0, text: '我先查一下。' } }),
    event(3, 'tool/call', { turn: 1, step: 1, callId: 'c1', name: 'wechat_history', arguments: { talker: 'wxid_a', limit: 20 } }),
    event(4, 'tool/result', {
      message: { source: { kind: 'tool', callId: 'c1' }, content: [{ type: 'tool-result', toolCallId: 'c1', content: [{ type: 'text', text: '共 20 条' }] }] },
    }),
    event(5, 'assistant/message', {
      turn: 1,
      step: 1,
      message: { content: [{ type: 'text', text: '我先查一下。' }] },
    }),
    event(6, 'assistant/message', {
      turn: 1,
      step: 2,
      message: {
        content: [{ type: 'text', text: '你们昨天聊了搬家。' }],
        usage: { inputTokens: 120, outputTokens: 30, totalTokens: 150 },
      },
    }),
    event(7, 'turn/end', { turn: 1, reason: 'completed' }),
  ], { now: 5_000 })

  assert.equal(view.messages.length, 2)
  const [user, assistant] = view.messages
  assert.equal(user.role, 'user')
  assert.equal(user.blocks[0].text, '昨天和小李聊了什么？')
  assert.equal(assistant.role, 'assistant')
  assert.equal(assistant.status, 'done')
  const texts = assistant.blocks.filter((block) => block.type === 'text').map((block) => block.text)
  assert.deepEqual(texts, ['我先查一下。', '你们昨天聊了搬家。'], '同一 step 的正文只出现一次（定稿替换流式）')
  const tool = assistant.blocks.find((block) => block.type === 'tool')
  assert.equal(tool.name, 'wechat_history')
  assert.equal(tool.state, 'done')
  assert.match(tool.arguments, /wxid_a/u)
  assert.equal(tool.result, '共 20 条')
  assert.deepEqual(assistant.usage, { inputTokens: 120, outputTokens: 30, totalTokens: 150 })
  assert.equal(view.turnEndedAt, 1_007)
  assert.equal(view.cursor, 7)
})

test('工具结果回的是失败：那一块标成 error（不假装成功）', () => {
  const view = messagesFromEvents([
    event(1, 'user/message', { content: [{ type: 'text', text: '查一下' }] }),
    event(2, 'tool/call', { callId: 'c1', name: 'wechat_history', arguments: {} }),
    event(3, 'tool/result', {
      message: { source: { callId: 'c1' } },
      error: { code: 'env_not_ready', message: '微信没运行' },
    }),
    event(4, 'turn/end', { reason: 'completed' }),
  ])
  const tool = view.messages[1].blocks.find((block) => block.type === 'tool')
  assert.equal(tool.state, 'error')
  assert.equal(tool.result, '微信没运行')
})

test('打断的那一轮：状态是 stopped（不是 done）', () => {
  const view = messagesFromEvents([
    event(1, 'user/message', { content: [{ type: 'text', text: '继续' }] }),
    event(2, 'assistant/message', { step: 1, message: { content: [{ type: 'text', text: '说到一半' }] } }),
    event(3, 'turn/end', { reason: 'interrupted' }),
  ])
  assert.equal(view.messages[1].status, 'stopped')
})

test('还有一轮没结束：最后那条是 streaming（页面据此显示「正在回答…」）', () => {
  const view = messagesFromEvents([
    event(1, 'user/message', { content: [{ type: 'text', text: '在吗' }] }),
    event(2, 'assistant/chunk', { step: 1, chunk: { type: 'text-delta', index: 0, text: '在' } }),
  ])
  assert.equal(view.messages[1].status, 'streaming')
  assert.equal(view.turnEndedAt, 0)
})

test('推理单独成块（页面折叠显示），不混进正文', () => {
  const view = messagesFromEvents([
    event(1, 'user/message', { content: [{ type: 'text', text: '算一下' }] }),
    event(2, 'assistant/chunk', { step: 1, chunk: { type: 'reasoning-delta', text: '先想' } }),
    event(3, 'assistant/chunk', { step: 1, chunk: { type: 'reasoning-delta', text: '一想' } }),
    event(4, 'assistant/chunk', { step: 1, chunk: { type: 'text-delta', index: 0, text: '答案' } }),
    event(5, 'turn/end', { reason: 'completed' }),
  ])
  const blocks = view.messages[1].blocks
  assert.deepEqual(blocks.filter((block) => block.type === 'reasoning').map((block) => block.text), ['先想一想'])
  assert.deepEqual(blocks.filter((block) => block.type === 'text').map((block) => block.text), ['答案'])
})

test('认不出的事件 / 坏数据：原样跳过，其余照常翻译（一条坏事件不许毁掉整份对话）', () => {
  const view = messagesFromEvents([
    event(1, 'user/message', { content: [{ type: 'text', text: '第一句' }] }),
    { seq: 2, type: 'something/unknown', data: { whatever: true } },
    { seq: 3, type: 'assistant/message' },
    { seq: 4 },
    null,
    event(5, 'user/message', { content: [{ type: 'image', image: 'AAAA', mimeType: 'image/png' }] }),
    event(6, 'turn/end', { reason: 'completed' }),
  ])
  const user = view.messages.filter((message) => message.role === 'user')
  assert.equal(user.length, 2)
  assert.equal(user[0].blocks[0].text, '第一句')
  assert.equal(user[1].blocks[0].type, 'attachment')
  assert.match(user[1].blocks[0].dataUrl, /^data:image\/png;base64,AAAA$/u)
})

test('事件没按 seq 到达也一样：先排序再翻译（顺序是对的）', () => {
  const view = messagesFromEvents([
    event(3, 'turn/end', { reason: 'completed' }),
    event(1, 'user/message', { content: [{ type: 'text', text: '问' }] }),
    event(2, 'assistant/message', { step: 1, message: { content: [{ type: 'text', text: '答' }] } }),
  ])
  assert.deepEqual(view.messages.map((message) => message.role), ['user', 'assistant'])
  assert.equal(view.messages[1].blocks[0].text, '答')
})

test('翻译出来的块只有页面认得的那几种（不把事件里的别的字段带出去）', () => {
  const view = messagesFromEvents([
    event(1, 'user/message', { content: [{ type: 'text', text: 'hi' }] }),
    event(2, 'tool/call', { callId: 'c1', name: 'x', arguments: {}, secret: 'do-not-leak' }),
    event(3, 'turn/end', { reason: 'completed' }),
  ])
  for (const message of view.messages) {
    assert.deepEqual(Object.keys(message).sort().filter((key) => !['id', 'role', 'ts', 'status', 'blocks', 'usage', 'error', 'endedAt'].includes(key)), [])
    for (const block of message.blocks) {
      for (const key of Object.keys(block)) {
        assert.ok(['type', 'text', 'name', 'callId', 'state', 'arguments', 'result', 'dataUrl'].includes(key), `块上多了键 ${key}`)
      }
    }
  }
})

// ---------------------------------------------------------------------------
// 建 / 发 / 读 / 停
// ---------------------------------------------------------------------------

test('createConversation：建空会话 + 工作区 cwd + setup 装系统提示词（不再用 seed）', async () => {
  const services = fakeServices()
  let attached = ''
  const workspace = {
    defaultEnvironmentId: 'env-1',
    attachSession: async (id) => { attached = id },
  }
  const bridge = bridgeOf(services, {
    agentOptions: { provider: 'p', model: 'm' },
    workspace,
    workspaceDirectory: () => '/tmp/pc-wechat',
  })
  const { sessionId } = await bridge.createConversation({
    title: 'PC微信 · AI Agent',
    system: '## 你在哪里\n你是微信助手。',
  })
  assert.ok(sessionId)
  const options = services.calls.create[0]
  assert.equal(options.sessionId, sessionId)
  assert.deepEqual(options.meta, { cwd: '/tmp/pc-wechat' }, 'cwd 来自工作区环境，不再读 Workspace.path')
  assert.equal('seed' in options, false, 'DSH 0.4 的 create 不再接受 seed')
  assert.equal('isSeeded' in (options.meta ?? {}), false, 'meta 里不再有 isSeeded')
  assert.deepEqual(options.agentOptions, { provider: 'p', model: 'm' })
  assert.equal(typeof options.setup, 'function', '系统提示词通过 Agent setup 安装')
  const agent = services.sessions.get(sessionId)
  assert.equal(agent.sections.length, 1)
  assert.equal(agent.sections[0].name, 'vyra-wechat-ai')
  assert.equal(agent.sections[0].order, 10150)
  assert.equal(agent.sections[0].text, '## 你在哪里\n你是微信助手。')
  assert.equal(agent.sections[0].interpolate, false)
  assert.equal(attached, sessionId, '会话仍挂到 PC微信 工作区')
  assert.equal(services.calls.rename[0].title, 'PC微信 · AI Agent')
})

test('sendToSession：投递的是文本 + 图片，带回 requestId（不等回复）', async () => {
  const services = fakeServices()
  const bridge = bridgeOf(services)
  const { sessionId } = await bridge.createConversation({ title: 't' })
  const answer = await bridge.sendToSession(sessionId, {
    text: '看看这张图',
    attachments: [{ dataUrl: 'data:image/png;base64,AAAA', name: 'p.png' }],
  })
  assert.ok(answer.requestId)
  assert.equal(answer.sessionId, sessionId)
  const input = services.calls.prompt[0].input
  assert.equal(input.sessionId, sessionId)
  assert.equal(input.requestId, answer.requestId)
  assert.equal(input.mode, 'queue', '排队而不是打断正在跑的那一轮')
  assert.deepEqual(input.content[0], { type: 'text', text: '看看这张图' })
  assert.deepEqual(input.content[1], {
    type: 'image',
    mediaType: 'image/png',
    data: 'AAAA',
    name: 'p.png',
  }, 'DSH 0.4 的 PromptContentPart 图片块是 { type, mediaType, data, name? }')
})

test('sendToSession：空消息是 bad_args，一个会话都不碰', async () => {
  const services = fakeServices()
  const bridge = bridgeOf(services)
  await assert.rejects(
    bridge.sendToSession('s-1', { text: '   ', attachments: [] }),
    (err) => err.code === 'bad_args',
  )
  assert.equal(services.calls.prompt.length, 0)
})

test('sendToSession：resume 用 resumeSessionId，并把 system 装到恢复的 Agent 上', async () => {
  const services = fakeServices()
  const bridge = bridgeOf(services)
  const answer = await bridge.sendToSession('s-9', { text: '还在吗' }, {
    title: 't',
    system: '## 你在哪里\n你是微信助手。',
  })
  const options = services.calls.resume[0]
  assert.equal(options.resumeSessionId, 's-9')
  assert.equal('sessionId' in options, false, '0.4 的 resume 参数是 resumeSessionId')
  assert.equal('meta' in options, false, '0.4 的 resume 不再接受 meta')
  assert.equal(typeof options.setup, 'function')
  assert.equal(services.sessions.get('s-9').sections[0].text, '## 你在哪里\n你是微信助手。')
  assert.equal(services.calls.prompt.length, 1)
  assert.equal(answer.sessionId, 's-9')
})

test('sendToSession：活着的 Agent 也补装 system，而且重复发送只装一次', async () => {
  const services = fakeServices()
  const bridge = bridgeOf(services)
  const { sessionId } = await bridge.createConversation({ title: 't' })
  assert.equal(services.sessions.get(sessionId).sections.length, 0, '没给 system 就不装')
  await bridge.sendToSession(sessionId, { text: '第一句' }, { system: '## 你在哪里' })
  await bridge.sendToSession(sessionId, { text: '第二句' }, { system: '## 你在哪里' })
  assert.equal(services.sessions.get(sessionId).sections.length, 1, '同一个 Agent 上的 section 幂等')
  assert.equal(services.sessions.get(sessionId).sections[0].text, '## 你在哪里')
})

test('sendToSession：投递失败抛 prompt_failed 并带着 sessionId（会话还在）', async () => {
  const services = fakeServices()
  services.sessionController.prompt = async () => { throw new Error('session not running') }
  const bridge = bridgeOf(services)
  await assert.rejects(
    bridge.sendToSession('s-1', { text: 'hi' }),
    (err) => err.code === 'prompt_failed' && err.sessionId === 's-1',
  )
})

test('readSession：会话没挂上 → attached: false（「读不到」不是「没有消息」）', async () => {
  const services = fakeServices()
  const bridge = bridgeOf(services)
  const view = await bridge.readSession('nope')
  assert.equal(view.attached, false)
  assert.deepEqual(view.messages, [])
})

test('readSession：挂上了就把事件翻译过来，并带上 status', async () => {
  const services = fakeServices({
    status: 'running',
    events: [
      event(1, 'user/message', { content: [{ type: 'text', text: '在吗' }] }),
      event(2, 'assistant/chunk', { step: 1, chunk: { type: 'text-delta', index: 0, text: '在' } }),
    ],
  })
  const bridge = bridgeOf(services)
  assert.equal((await bridge.readSession('x')).attached, false, '还没建 / 没挂上的会话读不到')
  const { sessionId } = await bridge.createConversation({ title: 't' })
  const view = await bridge.readSession(sessionId)
  assert.equal(view.attached, true)
  assert.equal(view.status, 'running')
  assert.equal(view.messages.length, 2)
  assert.equal(view.messages[1].status, 'streaming')
})

test('readSession：瞬态流帧显示为 streaming，定稿之后只出现一份', async () => {
  const services = fakeServices({ status: 'running' })
  const bridge = bridgeOf(services)
  const { sessionId } = await bridge.createConversation({ title: 't' })
  services.emitStream(sessionId, { type: 'start', attemptId: 'a1', revision: 1, turn: 1, step: 1 })
  services.emitStream(sessionId, {
    type: 'chunk', attemptId: 'a1', revision: 2, index: 0, time: 1,
    chunk: { type: 'reasoning-delta', index: 0, text: '先想' },
  })
  services.emitStream(sessionId, {
    type: 'chunk', attemptId: 'a1', revision: 3, index: 1, time: 2,
    chunk: { type: 'text-delta', index: 0, text: '正在答' },
  })
  let view = await bridge.readSession(sessionId)
  assert.equal(view.messages.length, 1)
  assert.equal(view.messages[0].status, 'streaming')
  assert.deepEqual(view.messages[0].blocks, [
    { type: 'reasoning', text: '先想' },
    { type: 'text', text: '正在答' },
  ])

  services.emitStream(sessionId, {
    type: 'end', attemptId: 'a1', revision: 4, index: 2,
    outcome: { kind: 'committed', eventType: 'assistant/message', seq: 2 },
  })
  services.setEvents([
    event(0, 'user/message', { content: [{ type: 'text', text: '问' }] }, 1),
    event(1, 'assistant/message', {
      turn: 1,
      step: 1,
      message: { content: [{ type: 'text', text: '正在答' }] },
    }, 2),
    event(2, 'turn/end', { turn: 1, reason: 'completed' }, 3),
  ])
  services.setStatus('idle')
  view = await bridge.readSession(sessionId)
  assert.equal(view.status, 'idle')
  assert.equal(view.messages.length, 2, '用户一条 + 助手一条，不把流式与定稿画两遍')
  assert.equal(view.messages[1].status, 'done')
  assert.deepEqual(view.messages[1].blocks, [{ type: 'text', text: '正在答' }])
})

test('readSession：DSH 0.4 图片附件引用通过 attachments.readImage 取回 data URL', async () => {
  const services = fakeServices()
  const ref = { attachmentId: 'att-1', mediaType: 'image/png', bytes: 3, width: 1, height: 1, name: '图.png' }
  services.setEvents([
    event(0, 'user/message', {
      content: [
        { type: 'text', text: '看这张' },
        { type: 'image', attachment: ref },
      ],
    }, 1),
    event(1, 'turn/end', { turn: 1, reason: 'completed' }, 2),
  ])
  const bridge = bridgeOf(services, {
    getAttachments: () => ({
      readImage: async () => ({ data: Buffer.from('img'), ref }),
    }),
  })
  const { sessionId } = await bridge.createConversation({ title: 't' })
  const view = await bridge.readSession(sessionId)
  const block = view.messages[0].blocks.find((row) => row.type === 'attachment')
  assert.ok(block, '图片块要读出来')
  assert.equal(block.name, '图.png')
  assert.equal(block.dataUrl, `data:image/png;base64,${Buffer.from('img').toString('base64')}`)
})

test('cancelSession：走活体会话的 cancel（kind: user）', async () => {
  const services = fakeServices()
  const bridge = bridgeOf(services)
  const { sessionId } = await bridge.createConversation({ title: 't' })
  const answer = await bridge.cancelSession(sessionId)
  assert.deepEqual(answer, { supported: true, stopped: true, attached: true })
  assert.equal(services.calls.cancel[0].reason.kind, 'user')
})

test('cancelSession：会话没挂上时是「没在跑」而不是失败', async () => {
  const services = fakeServices()
  const bridge = bridgeOf(services)
  assert.deepEqual(await bridge.cancelSession('gone'), { supported: true, stopped: false, attached: false })
})

test('cancelSession：活体会话和 sessionController 都没有停入口时 supported: false（不假装停了）', async () => {
  const services = fakeServices()
  const bridge = createAgentBridge({
    agents: services.agents,
    // 只有 prompt，没有 cancel。
    sessionController: { async prompt() { return true } },
  })
  const { sessionId } = await bridge.createConversation({ title: 't' })
  // 把活体会话换成一个没有 `cancel` 的（模拟另一个 DSH 版本的 Agent）。
  services.sessions.set(sessionId, { id: sessionId, status: 'running', session: { snapshotEvents: () => [] } })
  assert.deepEqual(await bridge.cancelSession(sessionId), { supported: false, stopped: false, attached: true })
})
