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
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4])
  const calls = []
  const handler = createSnsMediaRoute({
    fetchImpl: async (url, init) => {
      calls.push(url)
      assert.equal(init.headers.referer, undefined, '带 Referer 时 CDN 只回占位图')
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
  // content-type 现在按**字节本身**给（不信上游）：上游那张占位图也自称 image/png。
  assert.equal(res.headers['content-type'], 'image/png')
  assert.equal(calls.length, 1, '只向上游请求一次')
  assert.equal(calls[0], target.replace('http://', 'https://'), '请求升级成 https 的同一张图')
  assert.deepEqual(Buffer.from(res.body), png, '字节要原样转出去')
})

test('加密且给了 key：先解密再给页面（上一版漏了这一步）', async () => {
  // 造一段"加密"数据：用 ISAAC64 的密钥流异或一张小 JPEG。
  const { keystream } = await import('../../lib/live/sns-crypto.js')
  const plain = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 1, 2, 3, 4, 5, 6])
  const ks = keystream('123456', plain.length)
  const cipher = Buffer.from(plain.map((byte, index) => byte ^ ks[index]))

  const handler = createSnsMediaRoute({
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      headers: new Map([['content-type', 'application/octet-stream']]),
      arrayBuffer: async () => cipher,
    }),
  })
  const res = fakeRes()
  await handler(fakeReq(`${SNS_MEDIA_PATH}?url=${encodeURIComponent('http://szmmsns.qpic.cn/a/0')}&key=123456`), res)
  assert.equal(res.status, 200)
  assert.equal(res.headers['content-type'], 'image/jpeg', '解密后要按真实文件头给类型')
  assert.deepEqual(Buffer.from(res.body), plain, '页面拿到的必须是解密后的字节')
})

test('加密但没给 key：明确报 decrypt_required，不把密文当图片给页面', async () => {
  const cipher = Buffer.from([0x13, 0x37, 0x99, 0x01, 0x55, 0xAA, 0xBB, 0xCC, 0x11, 0x22, 0x33, 0x44])
  const handler = createSnsMediaRoute({
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      headers: new Map([['content-type', 'application/octet-stream']]),
      arrayBuffer: async () => cipher,
    }),
  })
  const res = fakeRes()
  await handler(fakeReq(`${SNS_MEDIA_PATH}?url=${encodeURIComponent('http://szmmsns.qpic.cn/a/0')}`), res)
  assert.equal(res.status, 502)
  assert.match(String(res.body), /decrypt_required/)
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
    // 上游 404：真的取不到
    [{ ok: false, status: 404, headers: { get: () => null } }, 502, 'upstream_failed'],
    // 上游回了 HTML：不是图片，也不是能解开的密文 → decrypt_required
    //   （以前这里报 upstream_failed；现在分得更细：我们确实收到了字节，
    //     只是它不是图片——那种情况要么是加密的、要么是错误页，都会落到这一档）
    [{ ok: true, status: 200, headers: { get: () => 'text/html' }, arrayBuffer: async () => Buffer.from('<html>x</html>') },
      502, 'decrypt_required'],
    // 超时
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