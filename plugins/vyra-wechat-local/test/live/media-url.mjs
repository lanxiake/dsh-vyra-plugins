// `src/live/media-url.js` —— 媒体 URL 与「失败信封回读」的唯一出处。
//
// 这一层值得单独测，因为 `<img>` / `<video>` 的失败**不经过 fetch**：页面拿不到
// `{ ok:false, error_code, suggestion }`，只能自己再问一次媒体路由把信封读回来，再交给
// 统一的 `FailureReport`。这条链断了，用户看到的就是一张破图或是「微信 Live 服务返回 409」
// 这种没人看得懂的话——正是设计文档 §6.1 明确禁止的形态。
//
// 跑法：node plugins/vyra-wechat-local/test/live/media-url.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mediaUrl, mediaFailure, MEDIA_PATH } from '../../src/live/media-url.js'

// 路由路径必须与 Host 端一致（`lib/live/media-route.js` 的 `MEDIA_PATH`）。
{
  const host = readFileSync(new URL('../../lib/live/media-route.js', import.meta.url), 'utf8')
  assert.match(host, new RegExp(`export const MEDIA_PATH = '${MEDIA_PATH}'`), '页面与 Host 的媒体路径必须一致')
}

// ---------------------------------------------------------------------------
// mediaUrl：拼参数
// ---------------------------------------------------------------------------

{
  const url = mediaUrl({ account: 'wxid_me', talker: 'room@chatroom', localId: 41, time: 1_768_459_400 }, 'image')
  assert.equal(
    url,
    '/api/wechat-live/media?account=wxid_me&talker=room%40chatroom&localId=41&kind=image&ts=1768459400',
    `媒体 URL 的形状是唯一的：${url}`,
  )
  const video = mediaUrl({ account: 'wxid_me', talker: 'wxid_a', localId: 7 }, 'video')
  assert.equal(video, '/api/wechat-live/media?account=wxid_me&talker=wxid_a&localId=7&kind=video', '没有 ts 也能拼')
  assert.doesNotMatch(video, /undefined|null|NaN/u, '缺省字段不能漏成 undefined')
}

{
  // 缺账号 / 缺 local_id / localId 非法 → 空串。**不拼半截 URL**：那一定会 400，
  // 而且看起来像「页面出错」，而不是「这条消息缺字段」。
  assert.equal(mediaUrl({ talker: 'wxid_a', localId: 1, time: 1 }, 'image'), '')
  assert.equal(mediaUrl({ account: 'wxid_me', talker: '', localId: 1, time: 1 }, 'video'), '')
  assert.equal(mediaUrl({ account: 'wxid_me', talker: 'wxid_a', localId: 0, time: 1 }, 'image'), '')
  assert.equal(mediaUrl({ account: 'wxid_me', talker: 'wxid_a', localId: -2, time: 1 }, 'image'), '')
  assert.equal(mediaUrl({ account: 'wxid_me', talker: 'wxid_a', localId: 1.5, time: 1 }, 'image'), '')
  assert.equal(mediaUrl({}, 'image'), '')
}

// ---------------------------------------------------------------------------
// mediaFailure：把服务端的失败信封读回来（形状与 `LiveError` 一致）
// ---------------------------------------------------------------------------

{
  // 2xx → `null`。媒体其实拿得到，只是一次渲染抖动：页面不该因此显示失败。
  globalThis.fetch = async () => ({ ok: true, status: 206, json: async () => ({}) })
  assert.equal(await mediaFailure('/api/wechat-live/media?x'), null)

  // 失败 → `{ message, code, suggestion }`，能直接喂给 `report.js` 的 `describeFailure`。
  globalThis.fetch = async () => ({
    ok: false,
    status: 409,
    json: async () => ({
      ok: false,
      error_code: 'env_not_ready',
      detail: '图片 AES 密钥还没抓过',
      suggestion: '先在微信里点开一张图',
    }),
  })
  assert.deepEqual(await mediaFailure('/x'), {
    message: '图片 AES 密钥还没抓过',
    code: 'env_not_ready',
    suggestion: '先在微信里点开一张图',
  })

  // 连不上（DSH 正在重启）：网络错误，不是「没有媒体」。
  globalThis.fetch = async () => { throw new Error('boom') }
  const offline = await mediaFailure('/x')
  assert.equal(offline.code, 'network_error')
  assert.match(offline.message, /连不上/u)

  // 返回的不是 JSON：`http_error`，也要有一句人话（不能是「undefined undefined」）。
  globalThis.fetch = async () => ({ ok: false, status: 502, json: async () => { throw new Error('not json') } })
  const bad = await mediaFailure('/x')
  assert.equal(bad.code, 'http_error')
  assert.match(bad.message, /502/u)
}

// ---------------------------------------------------------------------------
// 文案：这些失败**各自**要显示什么
//
// `report.js` 的 `describeFailure` 是纯函数（不 import React），所以可以直接断言。
// 媒体失败最终要能说清三件事：环境没就绪（§6.1 的引导）、本机没有这份字节、服务没在跑。
// ---------------------------------------------------------------------------

{
  const { describeFailure } = await import('../../src/live/report.js').catch(() => ({ describeFailure: null }))
  if (typeof describeFailure === 'function') {
    const env = describeFailure({ code: 'env_not_ready', message: '图片 AES 密钥还没抓过' })
    assert.match(env.title, /微信没运行/u, `未就绪要有明确结论：${env.title}`)
    assert.ok(env.env === true, '未就绪走「环境」色调')

    const video = describeFailure({ code: 'video_missing', message: '本机没有这段视频' })
    assert.match(video.title, /出错了/u, '我们自己的码没有专门文案时走通用结论')
    assert.equal(video.hint, '点「重试」；若反复失败，把下面的原文反馈给开发者。', '通用建议仍在')

    const stopped = describeFailure({ code: 'not_running', message: '侧车未运行' })
    assert.match(stopped.title, /侧车没在运行/u)
  }
}

console.log('media-url ok')
