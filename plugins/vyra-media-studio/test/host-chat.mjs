/**
 * The chat routes against a working session service.
 *
 * `host-runtime.mjs` proves the plugin boots and reports "unavailable" when the
 * host has no `sessionController`. This one proves the other half: with a
 * session service present, the four panel routes actually drive it — create a
 * session, deliver a message, read the transcript back through the route the
 * browser uses, and stop.
 *
 * The service here is a stand-in. What is being tested is this plugin's side of
 * the contract: that it calls `create`/`prompt`/`events`/`cancel` with the
 * shapes the real host accepts, and that what the browser receives is the
 * transcript. The real service is exercised by the live run.
 */

import { Readable } from 'node:stream'

const plugin = await import('dsh-vyra-media-studio')

/** What the plugin asked the session service to do. */
const calls = []

/** Records the fake service will answer with, one per prompt. */
const transcript = []

const sessionController = {
  async create(request) {
    calls.push(['create', request])
    return { sessionId: 'session-panel-1' }
  },
  async prompt(request) {
    calls.push(['prompt', request])
    const text = request.content?.[0]?.text ?? ''
    transcript.push({
      type: 'event',
      event: {
        type: 'user/message',
        seq: transcript.length + 1,
        time: Date.now(),
        data: { role: 'user', id: `m${transcript.length}`, content: [{ type: 'text', text }] },
      },
    })
    if (!text.startsWith('[[media-studio-panel]]')) {
      transcript.push({
        type: 'event',
        event: {
          type: 'assistant/message',
          seq: transcript.length + 1,
          time: Date.now(),
          data: {
            message: { role: 'assistant', content: [{ type: 'text', text: '收到，这就去查' }] },
            stream: [],
          },
        },
      })
    }
    return { accepted: true }
  },
  async cancel(request) {
    calls.push(['cancel', request])
    return { accepted: true }
  },
  async rename(request) {
    calls.push(['rename', request])
    return { title: request.title, seq: 1 }
  },
  async events(request) {
    calls.push(['events', request])
    // The real service addresses a session through `address`, not `sessionId`.
    // Accepting a bare id here is exactly how the first live run failed with
    // "Cannot read properties of undefined (reading 'kind')", so the stand-in
    // refuses it the same way the host does.
    if (request?.address?.kind !== 'session') throw new Error("Cannot read properties of undefined (reading 'kind')")
    return { cursor: transcript.length, records: transcript.slice(), hasMore: false }
  },
  async list() {
    calls.push(['list'])
    return { items: [{ sessionId: 'session-panel-1', running: false }] }
  },
}

const routes = []
const ctx = {
  logger: { info: () => {}, warn: () => {}, error: () => {} },
  storage: undefined,
  emit: () => {},
  effect: (factory) => { factory(); return () => {} },
  sessionController,
  webServer: {
    bindHost: '127.0.0.1:1',
    register({ kind, path, handler }) { routes.push({ kind, path, handler }); return async () => {} },
  },
}

plugin.apply(ctx, { file: ':memory:' })

for (let i = 0; i < 100 && routes.length === 0; i += 1) await new Promise((r) => setTimeout(r, 20))

function response() {
  const state = { status: 0, body: '' }
  return { state, writeHead(s) { state.status = s }, end(b) { state.body = b } }
}

async function call(method, path, body) {
  const stream = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))])
  stream.method = method
  stream.url = path
  stream.headers = { host: '127.0.0.1:1', origin: 'http://127.0.0.1:1' }
  stream.destroy = () => {}
  const res = response()
  await routes[0].handler(stream, res)
  return { status: res.state.status, ...JSON.parse(res.state.body || '{}') }
}

let failures = 0
const check = (label, ok, detail) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${detail === undefined ? '' : ` — ${detail}`}`)
  if (!ok) failures += 1
}

// 1. An account, so the panel has something to scope its conversation to.
const created = await call('POST', '/api/media-studio/accounts', {
  name: '浮层验收', who: '行政', situation: '要做内容', step: '先跑起来', redLines: ['不写夸大承诺'],
})

// 2. Read the panel before saying anything: it must open its own session.
const first = await call('GET', `/api/media-studio/chat/state?talker=${created.account.id}`)
check('state opens a session', first.ok === true && first.sessionId === 'session-panel-1', JSON.stringify(first.errors ?? []))
check('the created session is renamed', calls.some(([name, request]) =>
  name === 'rename' && request.sessionId === 'session-panel-1' && request.title === '「浮层验收」的助手对话'))
check('the setup message was delivered', calls.some(([name, request]) =>
  name === 'prompt' && request.content?.[0]?.text?.startsWith('[[media-studio-panel]]')))
check('the setup message is not drawn', !(first.messages ?? []).some((m) => m.text.startsWith('[[media-studio-panel]]')))

// 3. Send a real message and read it back through the same route the panel polls.
const sent = await call('POST', '/api/media-studio/chat/send', { text: '今天该写什么' })
check('send is accepted', sent.ok === true, JSON.stringify(sent.errors ?? []))
const after = await call('GET', '/api/media-studio/chat/state')
const texts = (after.messages ?? []).map((m) => `${m.role}:${m.text}`)
check('the user message came back', texts.includes('user:今天该写什么'), texts.join(' | '))
check('the reply came back', texts.includes('assistant:收到，这就去查'), texts.join(' | '))

// 4. An empty message is refused before it reaches the host.
const before = calls.filter(([name]) => name === 'prompt').length
const empty = await call('POST', '/api/media-studio/chat/send', { text: '   ' })
check('empty text is refused', empty.ok === false && empty.errors?.[0] === '说点什么再发')
check('the refusal never reached the host', calls.filter(([name]) => name === 'prompt').length === before)

// 5. Stop reaches cancel with the session id.
const stopped = await call('POST', '/api/media-studio/chat/stop', {})
check('stop cancels the session', stopped.ok === true
  && calls.some(([name, request]) => name === 'cancel' && request.sessionId === 'session-panel-1'))

// 6. Reset forgets the session without deleting it from the host.
const reset = await call('POST', '/api/media-studio/chat/reset', {})
check('reset forgets the session', reset.ok === true && reset.forgotten === 'session-panel-1')

console.log(failures === 0 ? '\nPASS' : `\n${failures} failure(s)`)
if (failures) process.exitCode = 1
