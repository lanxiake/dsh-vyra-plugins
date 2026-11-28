// AI Agent 页的 Host 门禁（`agent.open` / `agent.sessions`）走的是**真的分发器**：
// `lib/live/rpc.js` 的 `invoke` 把 handler 抛出的错还原成顶层信封（`error_code` / `detail`），
// 页面据此显示失败块。所以这一组测的是「页面会收到的那个信封」，不是 handler 的返回值。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createLiveRpc } from '../../lib/live/rpc.js'

/** 直接调 op（不走 HTTP：`invoke` 不发请求，只跑 handler 并包信封）。 */
async function callOp(rpc, op, args) {
  const request = { method: 'POST', headers: { 'content-type': 'application/json' } }
  const body = JSON.stringify({ op, args })
  const req = {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(body)) },
    async *[Symbol.asyncIterator]() {
      yield Buffer.from(body)
    },
  }
  let payload
  const res = {
    writeHead() {},
    end(text) {
      payload = JSON.parse(text)
    },
  }
  await rpc.handle(req, res)
  return payload
}

/** 一个假的桥：记下 `openScope` 收到了什么。 */
function fakeBridge(options = {}) {
  const calls = []
  return {
    calls,
    openScope(account, scope) {
      calls.push({ account, scope })
      if (typeof options.open === 'function') return options.open(account, scope)
      return { sessionId: 's-1', title: 'PC微信 · AI Agent', prompt: '…' }
    },
    listSessions() {
      return options.sessions ?? { sessions: [], available: true }
    },
  }
}

test('agent.open：把范围原样交给桥，成功时 data 就是 { sessionId, title, prompt }', async () => {
  const bridge = fakeBridge()
  const rpc = createLiveRpc({ log: () => {}, agentBridge: () => bridge })
  const payload = await callOp(rpc, 'agent.open', {
    account: 'wxid_me',
    scope: { kind: 'session', talker: 'wxid_a', name: '小李', start: 1, end: 2, includeSns: true },
  })
  assert.equal(payload.ok, true)
  assert.equal(payload.data.sessionId, 's-1')
  assert.deepEqual(bridge.calls, [{
    account: 'wxid_me',
    scope: { kind: 'session', talker: 'wxid_a', name: '小李', start: 1, end: 2, includeSns: true },
  }], '范围一个字都不改地交给桥（拼消息的是桥那一份）')
})

test('agent.open：桥抛什么就还原成什么信封（会话 id 也跟着回来）', async () => {
  const failing = Object.assign(new Error('会话已建立，但第一条消息没投递出去：session not running'), {
    code: 'prompt_failed',
    sessionId: 's-9',
  })
  const bridge = fakeBridge({ open: () => { throw failing } })
  const rpc = createLiveRpc({ log: () => {}, agentBridge: () => bridge })
  const payload = await callOp(rpc, 'agent.open', { account: 'wxid_me', scope: { kind: 'all' } })
  assert.equal(payload.ok, false, '失败必须是信封，不是 data')
  assert.equal(payload.error_code, 'prompt_failed')
  assert.match(payload.detail, /没投递出去/u)
  // 复审 C5：`sessionId` 必须真的走到响应里——页面靠它说「会话可能已经建好了」。
  assert.equal(payload.sessionId, 's-9', `信封要带会话 id：${JSON.stringify(payload)}`)
})

test('agent.open：没有会话的失败**不带** sessionId（不冒充「已经建好了」）', async () => {
  // 桥在建会话之前抛（`bad_args`），或者服务根本不在（`not_available`）：这两种都没有会话说
  // 可以「已经建好」。信封里出现一个空串 `sessionId` 会让页面判成「有会话」。
  const before = fakeBridge({ open: () => {
    const err = new Error('范围只能是 session / all：收到 null')
    err.code = 'bad_args'
    return Promise.reject(err)
  } })
  const rpc = createLiveRpc({ log: () => {}, agentBridge: () => before })
  const badArgs = await callOp(rpc, 'agent.open', { account: 'wxid_me', scope: { kind: 'nope' } })
  assert.equal(badArgs.error_code, 'bad_args')
  assert.equal('sessionId' in badArgs, false, `没有会话时不许带 sessionId：${JSON.stringify(badArgs)}`)

  const missing = createLiveRpc({ log: () => {} })
  const notAvailable = await callOp(missing, 'agent.open', { account: 'wxid_me', scope: { kind: 'all' } })
  assert.equal(notAvailable.error_code, 'not_available')
  assert.equal('sessionId' in notAvailable, false)
})

test('agent.open：会话建好、改名超时（session_failed）时会话 id 也要到页面', async () => {
  const bridge = fakeBridge({ open: () => {
    const err = new Error('会话已经建好，但改名没等到答复：DSH 会话服务 30 秒没有答复')
    err.code = 'session_failed'
    err.sessionId = 's-7'
    return Promise.reject(err)
  } })
  const rpc = createLiveRpc({ log: () => {}, agentBridge: () => bridge })
  const payload = await callOp(rpc, 'agent.open', { account: 'wxid_me', scope: { kind: 'all' } })
  assert.equal(payload.error_code, 'session_failed')
  assert.equal(payload.sessionId, 's-7')
})

test('agent.open：桥回了失败信封当数据 —— 也要还原成顶层失败（不是 data 里的一个对象，终审 C2）', async () => {
  // 本文件头的规矩：handler 返回值就是 `data`，**失败必须抛**。桥万一回了 `{ ok: false, … }`，
  // 以前这里原样当数据交出去：`liveRpc` 只查最外层 `ok`（是 `true`），页面拿到一个对象，
  // `OpenReport` 把它画成 `[object Object]`——「会话建了、第一条消息没投进去」永远看不见。
  const cases = [
    { code: 'session_failed', detail: '建立 DSH 会话失败：boom', suggestion: '再试一次', sessionId: 's-3' },
    { code: 'prompt_failed', detail: '会话已建立，但第一条消息没投递出去', sessionId: 's-4' },
    { code: 'not_available', detail: 'DSH 会话服务不可用' },
  ]
  for (const one of cases) {
    const bridge = fakeBridge({ open: () => Promise.resolve({ ok: false, error_code: one.code, ...one }) })
    const rpc = createLiveRpc({ log: () => {}, agentBridge: () => bridge })
    const payload = await callOp(rpc, 'agent.open', { account: 'wxid_me', scope: { kind: 'all' } })
    assert.equal(payload.ok, false, `${one.code}：必须是一个失败信封，不是 data`)
    assert.equal(payload.error_code, one.code, `${one.code}：码要原样带上来`)
    assert.match(String(payload.detail), new RegExp(one.detail.slice(0, 6), 'u'), `${one.code}：原话要带着`)
    if (one.sessionId) {
      assert.equal(payload.sessionId, one.sessionId, `${one.code}：会话 id 要带到页面（会话可能已经建了）`)
    } else {
      assert.equal('sessionId' in payload, false, `${one.code}：没有会话就不许冒充「已经建好」`)
    }
    if (one.suggestion) assert.equal(payload.suggestion, one.suggestion, `${one.code}：建议原样带上来`)
  }
})

test('agent.open：DSH 会话服务不在时说 not_available（不假装开好了）', async () => {
  for (const agentBridge of [undefined, () => null, () => ({ listSessions() {} })]) {
    const rpc = createLiveRpc({ log: () => {}, ...(agentBridge ? { agentBridge } : {}) })
    const payload = await callOp(rpc, 'agent.open', { account: 'wxid_me', scope: { kind: 'all' } })
    assert.equal(payload.ok, false)
    assert.equal(payload.error_code, 'not_available')
    assert.match(payload.detail, /DSH 会话服务不可用/u)
  }
})

test('agent.open：桥是**每次用时现取**（服务注入得比建 rpc 晚也没关系）', async () => {
  let bridge = null
  const rpc = createLiveRpc({ log: () => {}, agentBridge: () => bridge })
  const early = await callOp(rpc, 'agent.open', { account: 'wxid_me', scope: { kind: 'all' } })
  assert.equal(early.error_code, 'not_available')
  bridge = fakeBridge()
  const late = await callOp(rpc, 'agent.open', { account: 'wxid_me', scope: { kind: 'all' } })
  assert.equal(late.ok, true, '服务就绪之后再点就该能开')
  assert.equal(bridge.calls.length, 1)
})

test('agent.sessions：没有桥时 available: false（「读不到」不等于「一个都没有」）', async () => {
  const rpc = createLiveRpc({ log: () => {} })
  const payload = await callOp(rpc, 'agent.sessions', { account: 'wxid_me' })
  assert.deepEqual(payload, { ok: true, data: { sessions: [], available: false } })
  const withBridge = createLiveRpc({
    log: () => {},
    agentBridge: () => fakeBridge({ sessions: { sessions: [{ sessionId: 'a', title: 'A' }], available: true } }),
  })
  assert.deepEqual((await callOp(withBridge, 'agent.sessions', {})).data, {
    sessions: [{ sessionId: 'a', title: 'A' }],
    available: true,
  })
})
