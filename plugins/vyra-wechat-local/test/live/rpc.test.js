// Live RPC 的分发与错误契约（设计文档 §8：侧车信封原样上抛，不吞成空结果）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { createLiveRpc, MAX_BODY_BYTES } from '../../lib/live/rpc.js'
import { SidecarError } from '../../lib/sidecar.js'

/** 真的侧车信封：`app.py` 的 `_fail()` 就是这个形状，被打包成文本块后进了 SidecarError.message。 */
const SIDECAR_ENV_ENVELOPE = JSON.stringify({
  ok: false,
  error_code: 'env_not_ready',
  detail: '微信未运行',
  suggestion: '先打开微信并登录',
  stage: 'env',
})

/** 够 `handle` 用的最小请求：`for await` 读 body，`headers` 判类型。 */
function request(body, { method = 'POST', contentType = 'application/json', headers = {} } = {}) {
  const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body), 'utf8')])
  req.method = method
  req.headers = { ...(contentType ? { 'content-type': contentType } : {}), ...headers }
  return req
}

function response() {
  const res = {
    statusCode: 0,
    headers: {},
    body: '',
    writeHead(status, headers = {}) {
      this.statusCode = status
      this.headers = headers
      return this
    },
    end(chunk = '') {
      this.body += String(chunk)
      return this
    },
  }
  return res
}

async function call(body, options) {
  const rpc = createLiveRpc({ log: () => {} })
  const res = response()
  await rpc.handle(request(body, options), res)
  return { res, payload: res.body ? JSON.parse(res.body) : null }
}

async function callWith(rpc, req) {
  const res = response()
  await rpc.handle(req, res)
  return JSON.parse(res.body)
}

test('ping 返回 { ok: true, data: { pong: true } }', async () => {
  const { payload } = await call({ op: 'ping' })
  assert.deepEqual(payload, { ok: true, data: { pong: true } })
})

test('handlers 是可按 op 名扩展的对象', () => {
  const rpc = createLiveRpc({ log: () => {} })
  assert.equal(typeof rpc.handlers, 'object')
  assert.equal(typeof rpc.handlers.ping, 'function')
})

test('handler 的返回值就是 data，只包一次', async () => {
  const rpc = createLiveRpc({ log: () => {} })
  rpc.handlers.echo = async (args) => ({ got: args?.x ?? null })
  assert.deepEqual(await callWith(rpc, request({ op: 'echo', args: { x: 7 } })), {
    ok: true,
    data: { got: 7 },
  })
})

test('handler 拿到 ctx 里的依赖', async () => {
  const sidecar = { rawCall: async () => [] }
  const callJson = async () => ({})
  const rpc = createLiveRpc({ sidecar, callJson, log: () => {} })
  rpc.handlers.where = async (_args, ctx) => ({ sameSidecar: ctx.sidecar === sidecar, xml: typeof ctx.callJson })
  assert.deepEqual(await callWith(rpc, request({ op: 'where' })), {
    ok: true,
    data: { sameSidecar: true, xml: 'function' },
  })
})

test('未知 op 回 bad_args，不抛也不当成功', async () => {
  const { payload } = await call({ op: 'nope' })
  assert.equal(payload.ok, false)
  assert.equal(payload.error_code, 'bad_args')
})

test('真实的 SidecarError 里的侧车信封被还原成 error_code + suggestion', async () => {
  const rpc = createLiveRpc({ log: () => {} })
  rpc.handlers.env = async () => {
    throw new SidecarError(SIDECAR_ENV_ENVELOPE, { code: 'tool_error' })
  }
  const payload = await callWith(rpc, request({ op: 'env' }))
  assert.equal(payload.ok, false)
  assert.equal(payload.error_code, 'env_not_ready')
  assert.equal(payload.suggestion, '先打开微信并登录')
  assert.equal(payload.detail, '微信未运行')
  assert.equal(payload.stage, 'env')
})

test('带其他前缀文本的侧车信封不被当成 JSON，退回规定的错误码', async () => {
  // 侧车真挂了的路径：message 是「开始前原本就有的文本」，不是信封。
  const rpc = createLiveRpc({ log: () => {} })
  rpc.handlers.crash = async () => {
    throw new SidecarError('侧车在 1000ms 内没有回应', { code: 'timeout' })
  }
  const payload = await callWith(rpc, request({ op: 'crash' }))
  assert.deepEqual(payload, { ok: false, error_code: 'timeout', detail: '侧车在 1000ms 内没有回应' })
})

test('普通 Error 兜底成 internal_error', async () => {
  const rpc = createLiveRpc({ log: () => {} })
  rpc.handlers.boom = async () => {
    throw new Error('炸了')
  }
  assert.deepEqual(await callWith(rpc, request({ op: 'boom' })), {
    ok: false,
    error_code: 'internal_error',
    detail: '炸了',
  })
})

test('handler 返回的失败对象不会被当信封处理，它就是 data', async () => {
  // RULING 1：只有一种 handler 形状（返回 data）。handler 直接回失败信封，
  // 它就是 data —— 页面看到的是 { ok:true, data:{ ok:false, ... } }。
  const rpc = createLiveRpc({ log: () => {} })
  rpc.handlers.target = async () => ({ ok: false, error_code: 'target_not_found', detail: '没有这个会话' })
  assert.deepEqual(await callWith(rpc, request({ op: 'target' })), {
    ok: true,
    data: { ok: false, error_code: 'target_not_found', detail: '没有这个会话' },
  })
})

test('超过 MAX_BODY_BYTES 的请求体回 bad_args 且断开连接', async () => {
  const rpc = createLiveRpc({ log: () => {} })
  const big = 'x'.repeat(MAX_BODY_BYTES + 1)
  const req = Readable.from([Buffer.from(JSON.stringify({ op: 'ping', pad: big }), 'utf8')])
  req.method = 'POST'
  req.headers = { 'content-type': 'application/json' }
  let destroyed = false
  req.destroy = () => {
    destroyed = true
    return req
  }
  const payload = await callWith(rpc, req)
  assert.equal(payload.ok, false)
  assert.equal(payload.error_code, 'bad_args')
  assert.match(payload.detail, /超过/)
  assert.equal(destroyed, true)
})

test('声明了超额 content-length 的请求直接拒绝，不读流', async () => {
  const rpc = createLiveRpc({ log: () => {} })
  const req = request({ op: 'ping' }, { headers: { 'content-length': String(MAX_BODY_BYTES + 1) } })
  let destroyed = false
  req.destroy = () => {
    destroyed = true
    return req
  }
  const payload = await callWith(rpc, req)
  assert.equal(payload.error_code, 'bad_args')
  assert.equal(destroyed, true)
})

test('非 POST 请求回 405，非 JSON 类型回 bad_args', async () => {
  const get = await call(undefined, { method: 'GET' })
  assert.equal(get.res.statusCode, 405)
  const text = await call({ op: 'ping' }, { contentType: 'text/plain' })
  assert.equal(text.payload.ok, false)
  assert.equal(text.payload.error_code, 'bad_args')
})

test('请求体不是 JSON 时回 bad_args', async () => {
  const rpc = createLiveRpc({ log: () => {} })
  const req = Readable.from([Buffer.from('{不是 json', 'utf8')])
  req.method = 'POST'
  req.headers = { 'content-type': 'application/json' }
  assert.equal((await callWith(rpc, req)).error_code, 'bad_args')
})
