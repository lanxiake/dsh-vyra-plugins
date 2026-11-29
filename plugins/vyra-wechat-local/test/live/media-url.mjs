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
    // 媒体侧的失败一律标 `stage: 'media'`：`report.js` 靠它把「图片密钥没拿到」与
    // 「微信没运行」分开（两者共用 `env_not_ready` 这个码）。
    stage: 'media',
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
// `describeFailure` 住在 `src/live/failure.js`（**不 import React**，复审 C8 拆出来的），
// 所以这里直接 import 就好——以前它和 `h` 在同一个文件里，只能把源码摘出来求值。
// 媒体失败最终要能说清三件事：环境没就绪（§6.1 的引导）、本机没有这份字节、服务没在跑。
// ---------------------------------------------------------------------------

{
  const { describeFailure } = await import('../../lib/live/failure.js')
  // `report.js` 仍把它再导出一次（老页面 `import { describeFailure } from './report.js'` 不用改）。
  // 这里**不能** import `report.js` 去比对（它顶层 import react，node 里解析不到），
  // 所以退一步查源码：它必须是 `failure.js` 的**同一个函数**，而不是自己又写一份。
  {
    const reportSource = readFileSync(new URL('../../src/live/report.js', import.meta.url), 'utf8')
    assert.match(reportSource, /import \{ describeFailure \} from '\.\.\/\.\.\/lib\/live\/failure\.js'/, 'report.js 必须从 failure.js 拿判定')
    assert.match(reportSource, /export \{ describeFailure \}/, 'report.js 必须原样再导出（同一份说法）')
    assert.doesNotMatch(reportSource, /function describeFailure/, 'report.js 不许自己再写一份判定')
  }
  {
    // 媒体失败**各有各的话**——一句「出错了」等于什么都没说（复审 I5）。
    const expected = {
      image_missing: '本机没有这张图片',
      video_missing: '本机没有这段视频',
      target_not_found: '对不上这条消息',
      cache_write_failed: '图片解密成功，但写不进本地缓存',
    }
    for (const [code, title] of Object.entries(expected)) {
      const report = describeFailure({ code, message: `${code} origin`, stage: 'media' })
      assert.equal(report.title, title, `${code} 要有自己的标题，不能落到通用那句：${report.title}`)
      assert.notEqual(report.title, '出错了', `${code} 不该说「出错了」`)
      assert.ok(typeof report.hint === 'string' && report.hint.length > 8, `${code} 要有可操作的建议：${report.hint}`)
    }

    // 同一个 `env_not_ready`：媒体场景说「图片密钥没拿到」（§6.1），其它场景仍是「微信没运行」。
    const mediaEnv = describeFailure({ code: 'env_not_ready', message: 'x', stage: 'media' })
    assert.equal(mediaEnv.title, '图片解密密钥还没拿到')
    assert.equal(mediaEnv.env, true, '仍然是「环境」色调')
    assert.match(mediaEnv.hint, /点开一张图/u, `要告诉用户具体做什么：${mediaEnv.hint}`)
    assert.equal(describeFailure({ code: 'env_not_ready', message: 'x' }).title, '微信没运行', '非媒体场景不变')

    // `not_archived` 也有专门文案。
    assert.equal(describeFailure({ code: 'not_archived', message: 'x' }).title, '这条消息不在归档里')
  }
}

console.log('media-url ok')
