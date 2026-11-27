// Live RPC 的分发与错误契约（设计文档 §8：侧车信封原样上抛，不吞成空结果）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { createLiveRpc } from '../../lib/live/rpc.js'

/** 够 `handle` 用的最小请求：`for await` 读 body，`headers` 判类型。 */
function request(body, { method = 'POST', contentType = 'application/json' } = {}) {
  const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body), 'utf8')])
  req.method = method
  req.headers = contentType ? { 'content-type': contentType } : {}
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

test('ping 返回 { ok: true, data: { pong: true } }', async () => {
  const { payload } = await call({ op: 'ping' })
  assert.deepEqual(payload, { ok: true, data: { pong: true } })
})

test('handlers 是可按 op 名扩展的对象', () => {
  const rpc = createLiveRpc({ log: () => {} })
  assert.equal(typeof rpc.handlers, 'object')
  assert.equal(typeof rpc.handlers.ping, 'function')
})

test('未知 op 回 bad_args，不抛也不当成功', async () => {
  const { payload } = await call({ op: 'nope' })
  assert.equal(payload.ok, false)
  assert.equal(payload.error_code, 'bad_args')
})

test('handler 抛出的侧车信封原样透传', async () => {
  const rpc = createLiveRpc({ log: () => {} })
  rpc.handlers.doomed = async () => {
    throw Object.assign(new Error('侧车未就绪'), {
      ok: false,
      error_code: 'env_not_ready',
      detail: '微信未运行',
      suggestion: '先打开微信并登录',
      stage: 'probe',
    })
  }
  const res = response()
  await rpc.handle(request({ op: 'doomed' }), res)
  assert.deepEqual(JSON.parse(res.body), {
    ok: false,
    error_code: 'env_not_ready',
    detail: '微信未运行',
    suggestion: '先打开微信并登录',
    stage: 'probe',
  })
})

test('handler 返回的错误信封原样透传，不包成 data', async () => {
  const rpc = createLiveRpc({ log: () => {} })
  rpc.handlers.target = async () => ({ ok: false, error_code: 'target_not_found', detail: '没有这个会话' })
  const res = response()
  await rpc.handle(request({ op: 'target' }), res)
  assert.deepEqual(JSON.parse(res.body), { ok: false, error_code: 'target_not_found', detail: '没有这个会话' })
})

test('handler 的返回值进 data', async () => {
  const rpc = createLiveRpc({ log: () => {} })
  rpc.handlers.echo = async (args) => ({ got: args?.x ?? null })
  const res = response()
  await rpc.handle(request({ op: 'echo', args: { x: 7 } }), res)
  assert.deepEqual(JSON.parse(res.body), { ok: true, data: { got: 7 } })
})

test('handler 自己回的 { ok: true, data } 信封不再被套一层', async () => {
  const rpc = createLiveRpc({ log: () => {} })
  rpc.handlers.wrapped = async () => ({ ok: true, data: { items: 2 } })
  const res = response()
  await rpc.handle(request({ op: 'wrapped' }), res)
  assert.deepEqual(JSON.parse(res.body), { ok: true, data: { items: 2 } })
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
  const res = response()
  await rpc.handle(req, res)
  assert.equal(JSON.parse(res.body).error_code, 'bad_args')
})
