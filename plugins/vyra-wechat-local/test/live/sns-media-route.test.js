// 朋友圈图片转发路由（用户第 1 条：聊天图片好了、朋友圈还是「未缓存」）。
//
// ## 为什么是「转发」而不是「页面直接引 CDN」
//
// 实测：朋友圈的图在本地库里只有远端地址，`cache/<月>/HttpResource/` 里那 600 多个
// JPEG 与消息里的 md5/url/token 哈希对不上（命中 0/49），而那个 CDN 地址**不用鉴权**
// 就能取（200 + image/png）。所以必须去 CDN 拿。
//
// 但**不能让页面直接引 CDN**：
//   1. CSP：宿主页面的 img-src 不一定放开外部域；
//   2. 隐私：直连会把用户 IP 暴露给图片服务器；
//   3. 可控：直连加不了超时、大小上限、域名白名单。
//
// 这条测试钉住的就是第 3 点——**这个路由绝不能变成开放代理**。
//
// 跑法：node --test test/live/sns-media-route.test.js
import assert from 'node:assert/strict'
import test from 'node:test'
import { createSnsMediaRoute, allowedImageUrl, SNS_MEDIA_PATH } from '../../lib/live/sns-media-route.js'

/** 假的 res：收集状态码、头与正文。 */
function fakeRes() {
  const out = { status: 0, headers: {}, body: null, ended: false }
  return {
    ...out,
    writeHead(status, headers) {
      this.status = status
      this.headers = headers ?? {}
    },
    end(body) {
      this.body = body
      this.ended = true
    },
    get statusCode() {
      return this.status
    },
  }
}

/** 假的 req：只要 method 与 url。 */
function fakeReq(url, method = 'GET') {
  return { method, url }
}

test('白名单：只放行腾讯的图片域名，其它一律拒绝', () => {
  // 放行
  for (const url of [
    'http://szmmsns.qpic.cn/mmsns/abc/0',
    'https://wx.qlogo.cn/mmhead/abc/132',
    'https://mmsns.qpic.cn/mmsns/xyz',
  ]) {
    assert.ok(allowedImageUrl(url), `应当放行：${url}`)
  }

  // 拒绝：内网探测、其它域名、非 http 协议
  for (const url of [
    'http://127.0.0.1:6379/',
    'http://169.254.169.254/latest/meta-data/',
    'http://localhost/',
    'http://evil.example.com/a.png',
    'file:///C:/Windows/win.ini',
    'ftp://qpic.cn/x',
    '',
    'not a url',
  ]) {
    assert.equal(allowedImageUrl(url), null, `必须拒绝：${url || '(空)'}`)
  }
})

test('取图成功：把字节原样转出去，并带上图片的 content-type', async () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3])
  const calls = []
  const handler = createSnsMediaRoute({
    fetchImpl: async (url) => {
      calls.push(url)
      return {
        ok: true,
        status: 200,
        headers: new Map([['content-type', 'image/png'], ['content-length', String(png.length)]]),
        arrayBuffer: async () => png,
      }
    },
  })

  const res = fakeRes()
  const target = 'http://szmmsns.qpic.cn/mmsns/abc/0'
  await handler(fakeReq(`${SNS_MEDIA_PATH}?url=${encodeURIComponent(target)}`), res)

  assert.equal(res.status, 200, '应当成功')
  assert.equal(res.headers['content-type'], 'image/png')
  assert.equal(calls.length, 1, '只向上游请求一次')
  assert.equal(calls[0], target, '请求的就是那条朋友圈图片的地址')
  assert.deepEqual(Buffer.from(res.body), png, '字节要原样转出去')
})

test('非白名单地址：400，且**根本不发请求**（这条最重要）', async () => {
  let called = false
  const handler = createSnsMediaRoute({
    fetchImpl: async () => {
      called = true
      return { ok: true, status: 200, headers: { get: () => 'image/png' }, arrayBuffer: async () => Buffer.alloc(1) }
    },
  })

  for (const bad of ['http://169.254.169.254/latest/', 'http://evil.example.com/x.png', 'file:///C:/x']) {
    const res = fakeRes()
    await handler(fakeReq(`${SNS_MEDIA_PATH}?url=${encodeURIComponent(bad)}`), res)
    assert.equal(res.status, 400, `必须 400：${bad}`)
    assert.match(String(res.body), /bad_args/)
  }
  assert.equal(called, false, '**被拒绝的地址绝不能发出真实请求**（否则就是开放代理）')
})

test('上游失败 / 不是图片 / 超时：各有各的状态码，不当成成功', async () => {
  const cases = [
    [{ ok: false, status: 404, headers: { get: () => null } }, 502, 'upstream_failed'],
    [{ ok: true, status: 200, headers: { get: () => 'text/html' }, arrayBuffer: async () => Buffer.from('<html>') }, 502, 'upstream_failed'],
    [{ throws: 'AbortError' }, 504, 'timeout'],
  ]
  for (const [behaviour, wantStatus, wantCode] of cases) {
    const handler = createSnsMediaRoute({
      fetchImpl: async () => {
        if (behaviour.throws) {
          const err = new Error('aborted')
          err.name = 'AbortError'
          throw err
        }
        return behaviour
      },
      timeoutMs: 50,
    })
    const res = fakeRes()
    await handler(fakeReq(`${SNS_MEDIA_PATH}?url=${encodeURIComponent('http://szmmsns.qpic.cn/a/0')}`), res)
    assert.equal(res.status, wantStatus, `状态码应为 ${wantStatus}`)
    assert.match(String(res.body), new RegExp(wantCode), `错误码应为 ${wantCode}`)
  }
})

test('只接受 GET / HEAD', async () => {
  const handler = createSnsMediaRoute({ fetchImpl: async () => ({ ok: true, status: 200, headers: { get: () => 'image/png' }, arrayBuffer: async () => Buffer.alloc(1) }) })
  const res = fakeRes()
  await handler(fakeReq(`${SNS_MEDIA_PATH}?url=${encodeURIComponent('http://szmmsns.qpic.cn/a/0')}`, 'POST'), res)
  assert.equal(res.status, 405)
})