/**
 * The floating panel's conversation, against a stand-in for the host.
 *
 * The panel is only trustworthy if three things hold, and each of them is a
 * property of this module rather than of the browser:
 *
 * - the transcript it draws is the session's own, so a message the host never
 *   recorded must never appear, and the setup message must never be drawn;
 * - one panel means one session — opening it twice must not create a second
 *   conversation, and switching mail accounts must not carry one across;
 * - a host that refuses a prompt reports the refusal instead of pretending to
 *   have sent it.
 *
 * @module dsh-vyra-media-studio/test/chat
 */

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

import { createPanelChat, messagesOf, setupMessage, SETUP_SENTINEL } from '../lib/chat.js'

/**
 * A host stand-in that records what was asked of it.
 *
 * @param {{ records?: object[], running?: boolean, failOn?: 'create' | 'prompt' }} [options]
 */
function fakeHost(options = {}) {
  const calls = []
  let created = 0
  const records = options.records ?? []

  const controller = {
    async create(request) {
      calls.push(['create', request])
      if (options.failOn === 'create') throw new Error('宿主拒绝建会话')
      created += 1
      return { sessionId: `session-${created}`, agentPreset: 'default' }
    },
    async prompt(request, signal) {
      calls.push(['prompt', request, signal])
      if (options.failOn === 'prompt') throw new Error('宿主拒绝收消息')
      return { accepted: true }
    },
    async cancel(request) {
      calls.push(['cancel', request])
      return { ok: true }
    },
    async rename(request) {
      calls.push(['rename', request])
      if (options.failOn === 'rename') throw new Error('宿主拒绝改名')
      return { title: request.title, seq: 1 }
    },
    async events(request) {
      calls.push(['events', request])
      return { cursor: records.length, records, hasMore: false }
    },
    async list() {
      calls.push(['list'])
      return { items: Array.from({ length: created }, (_, index) => ({
        sessionId: `session-${index + 1}`,
        running: options.running === true,
      })) }
    },
  }

  return { controller, calls }
}

/** One record shaped the way the host emits them. */
const record = (seq, type, data) => ({ type: 'event', event: { type, seq, time: 1_800_000_000_000 + seq, data } })

const userMessage = (seq, text) => record(seq, 'user/message', { content: [{ type: 'text', text }] })
const assistantMessage = (seq, text) => record(seq, 'assistant/message', {
  message: { role: 'assistant', content: [{ type: 'text', text }] },
})
const toolCall = (seq, name) => record(seq, 'tool/call', { name, arguments: '{}' })

describe('chat · what the panel draws', () => {
  it('keeps the user and assistant text in host order', () => {
    const messages = messagesOf([
      userMessage(1, '今天该写什么'),
      assistantMessage(2, '先看选题池'),
    ])
    assert.deepEqual(messages.map((m) => [m.seq, m.role, m.text]), [
      [1, 'user', '今天该写什么'],
      [2, 'assistant', '先看选题池'],
    ])
  })

  it('hides the setup message but keeps the conversation after it', () => {
    const messages = messagesOf([
      userMessage(1, setupMessage()),
      userMessage(2, '把这批线索拆了'),
    ])
    assert.equal(messages.length, 1)
    assert.equal(messages[0].text, '把这批线索拆了')
  })

  it('hides the host context that arrives on the user channel', () => {
    const messages = messagesOf([
      userMessage(1, '<system-reminder>\nCurrent working directory: "C:\\\\x"\n</system-reminder>'),
      userMessage(2, 'Time sampled while preparing turn 1, step 1: 2026-12-09'),
      userMessage(3, '今天该写什么'),
    ])
    // Both of these reach the panel as `user/message`, so trusting the role
    // prints the host's own bookkeeping as if the reader had typed it.
    assert.deepEqual(messages.map((m) => m.text), ['今天该写什么'])
  })

  it('draws a tool call as a named activity row, not as prose', () => {
    const messages = messagesOf([toolCall(3, 'media_studio_collect')])
    assert.deepEqual(messages.map((m) => [m.role, m.text]), [['tool', 'media_studio_collect']])
  })

  it('drops records that carry no text rather than drawing an empty bubble', () => {
    assert.deepEqual(messagesOf([
      record(1, 'step/start', {}),
      record(2, 'user/message', { content: [{ type: 'text', text: '   ' }] }),
      assistantMessage(3, ''),
    ]), [])
  })

  it('accepts a string content as well as a part list', () => {
    const messages = messagesOf([record(1, 'user/message', { content: '直接写字符串' })])
    assert.deepEqual(messages.map((m) => m.text), ['直接写字符串'])
  })

  it('survives a host that answers with no page at all', () => {
    assert.deepEqual(messagesOf(undefined), [])
    assert.deepEqual(messagesOf([]), [])
  })
})

describe('chat · one panel, one session', () => {
  it('creates a session once and reuses it for every later read', async () => {
    const { controller, calls } = fakeHost()
    const chat = createPanelChat({ controller })

    await chat.state('account-a')
    await chat.state('account-a')
    await chat.send('account-a', '再来一次')

    const creates = calls.filter(([name]) => name === 'create')
    assert.equal(creates.length, 1)
    assert.equal(chat.sessionIdOf('account-a'), 'session-1')
  })

  it('keeps a separate session per account', async () => {
    const { controller } = fakeHost()
    const chat = createPanelChat({ controller })

    await chat.state('account-a')
    await chat.state('account-b')

    assert.equal(chat.sessionIdOf('account-a'), 'session-1')
    assert.equal(chat.sessionIdOf('account-b'), 'session-2')
    assert.notEqual(chat.sessionIdOf('account-a'), chat.sessionIdOf('account-b'))
  })

  /**
   * The panel's session is not a private transcript: it sits in the host's
   * session list beside every other conversation. That raised two real defects
   * the first live run exposed — it was created untitled, and with no working
   * directory it ran in the profile folder instead of the user's workspace.
   */
  it('creates the session with the caller\'s directory and then names it', async () => {
    const { controller, calls } = fakeHost()
    const chat = createPanelChat({ controller, cwd: () => 'C:/work/my-workspace' })

    await chat.state('account-a', '我的号')

    const created = calls.find(([name]) => name === 'create')?.[1]
    assert.deepEqual(created, { cwd: 'C:/work/my-workspace' })
    const renamed = calls.find(([name]) => name === 'rename')?.[1]
    assert.deepEqual(renamed, { sessionId: 'session-1', title: '「我的号」的助手对话' })
  })

  it('keeps a generic title when the account has no name', async () => {
    const { controller, calls } = fakeHost()
    const chat = createPanelChat({ controller })
    await chat.state('account-a', '')
    assert.equal(calls.find(([name]) => name === 'rename')?.[1].title, '内容决策里那个助手在跟你说什么')
  })

  it('keeps the session usable when renaming fails', async () => {
    const { controller } = fakeHost({ failOn: 'rename' })
    const chat = createPanelChat({ controller })
    await chat.state('account-a', '我的号')
    assert.equal(chat.sessionIdOf('account-a'), 'session-1')
  })

  it('omits the directory entirely when the host gives none', async () => {
    const { controller, calls } = fakeHost()
    const chat = createPanelChat({ controller })
    await chat.state('account-a')
    const created = calls.find(([name]) => name === 'create')?.[1]
    assert.ok(!('cwd' in created), 'an undefined cwd must be absent, not a key with no value')
  })

  it('sends its setup message before the user can type', async () => {    const { controller, calls } = fakeHost()
    const chat = createPanelChat({ controller })

    await chat.state('account-a')

    const first = calls.find(([name]) => name === 'prompt')
    assert.ok(first, '创建后应有一条 setup 消息')
    assert.ok(first[1].content[0].text.startsWith(SETUP_SENTINEL))
    assert.equal(first[1].mode, 'queue')
  })

  it('forgets the session on reset without touching the old conversation', async () => {
    const { controller, calls } = fakeHost()
    const chat = createPanelChat({ controller })

    await chat.state('account-a')
    const answer = chat.reset('account-a')
    assert.equal(answer.ok, true)
    assert.equal(answer.forgotten, 'session-1')
    assert.equal(chat.sessionIdOf('account-a'), null)

    // No new conversation is opened by the reset itself; the next read does.
    assert.equal(calls.filter(([name]) => name === 'create').length, 1)
    await chat.state('account-a')
    assert.equal(chat.sessionIdOf('account-a'), 'session-2')
  })
})

describe('chat · failures are reported, not swallowed', () => {
  it('refuses an empty message instead of sending whitespace', async () => {
    const { controller, calls } = fakeHost()
    const chat = createPanelChat({ controller })

    const answer = await chat.send('account-a', '   ')
    assert.equal(answer.ok, false)
    assert.equal(answer.errors[0], '说点什么再发')
    assert.equal(calls.filter(([name]) => name === 'prompt').length, 0)
  })

  it('surfaces a host that refuses to create a session', async () => {
    const { controller } = fakeHost({ failOn: 'create' })
    const chat = createPanelChat({ controller })
    await assert.rejects(() => chat.state('account-a'), /宿主拒绝建会话/)
  })

  it('reports idle when the liveness read fails, instead of blanking the panel', async () => {
    const { controller } = fakeHost({ records: [userMessage(1, '在吗')] })
    controller.list = async () => { throw new Error('列表读不到') }
    const chat = createPanelChat({ controller })

    const answer = await chat.state('account-a')
    assert.equal(answer.ok, true)
    assert.equal(answer.running, false)
    assert.deepEqual(answer.messages.map((m) => m.text), ['在吗'])
  })

  it('still opens the panel when the setup message was refused', async () => {
    const { controller } = fakeHost({ records: [userMessage(1, '你好')] })
    let prompts = 0
    const original = controller.prompt
    controller.prompt = async (...args) => {
      prompts += 1
      if (prompts === 1) throw new Error('被拒了')
      return original(...args)
    }
    const chat = createPanelChat({ controller })

    const answer = await chat.state('account-a')
    assert.equal(answer.ok, true)
    assert.equal(chat.sessionIdOf('account-a'), 'session-1')
  })
})
