// `lib/live/data.js` —— 微信 Live 的数据门面。
//
// 这一层只做三件事：**拼参数、调侧车、把消息归一**。三页统计（`stats.js`）与聊天页都吃它
// 归一后的形状，所以这里钉的是「侧车实际给什么」与「我们承诺什么」之间的那层转换：
//
//   - 侧车 `msg_dict` 的 `time` 是**渲染好的字符串**，`ts` 才是秒；
//   - `from_me` **只在侧车拿到 sender 时才出现**。缺席不等于「对方发的」——一条缺字段的
//     消息被当成对方说的，三页的「我发的 / 对方发的」就全错，所以认不出就抛，不猜；
//   - `type` 是**数字** local_type（`lt & 0xFFFFFFFF`），页面要的是 `text|image|…`；
//   - 侧车失败时 `callJson` 会**返回**一个 JSON 失败信封（`index.js` 的写法），
//     这里必须把它翻成异常——返回 `[]` 就是「失败伪装成空结果」。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { createData, messageTypeOf, MESSAGE_TYPES } from '../../lib/live/data.js'
import {
  MEDIA_DIR,
  cacheKeyOf,
  createMedia,
  mediaRoot,
  safeName,
  talkerDir,
} from '../../lib/live/media.js'
import { liveCacheDir } from '../../lib/live/paths.js'
import { SidecarError } from '../../lib/sidecar.js'

/** 侧车 `handle_call` 成功时的形状：`_ok(mid, _text(json.dumps(data)))`。 */
function textBlock(value) {
  return [{ type: 'text', text: JSON.stringify(value) }]
}

/** 只记录调用的假侧车；`answers[tool](args)` 决定返回什么。 */
function fakeSidecar(answers = {}) {
  const calls = []
  const sidecar = {
    calls,
    async rawCall(tool, args) {
      calls.push({ tool, args })
      const answer = answers[tool]
      if (typeof answer === 'function') return answer(args)
      if (answer instanceof Error) throw answer
      return answer ?? textBlock({})
    },
  }
  return sidecar
}

const CACHE = { read: () => null, write: () => {} }

function dataWith(answers) {
  const sidecar = fakeSidecar(answers)
  return { sidecar, data: createData({ sidecar, cache: CACHE, log: () => {} }) }
}

/** 一条历史消息：侧车 `msg_dict` 的真实字段形状（`history()` 传了 sender/me，所以带 from_me）。 */
function rawMessage(overrides = {}) {
  return {
    time: '2026-01-15 12:00:00', // 渲染好的本地时间串——**不得**被当成时间用
    ts: 1768478400, // 2026-01-15 20:00 Asia/Shanghai
    type: 1,
    text: '你好',
    local_id: 7,
    talker: 'wxid_a',
    name: '小王',
    from_me: false,
    sender: '小王',
    ...overrides,
  }
}

/** `read_history` 的外层形状（`wechat_core.history()`）。 */
function historyPage(messages, extra = {}) {
  return {
    talker: 'wxid_a',
    name: '小王',
    count: messages.length,
    messages,
    cursor: messages.length ? Math.min(...messages.map((m) => m.ts)) : undefined,
    has_more: false,
    ...extra,
  }
}

// ---------------------------------------------------------------------------
// 账号与并发
// ---------------------------------------------------------------------------

test('每次调用都把 account 传给侧车', async () => {
  const { sidecar, data } = dataWith({ list_sessions: () => textBlock({ sessions: [] }) })
  await data.sessions('wxid_b')
  assert.deepEqual(sidecar.calls.at(-1), { tool: 'list_sessions', args: { account: 'wxid_b' } })
})

test('两个完全相同的在途请求只打一次侧车', async () => {
  let release
  const gate = new Promise((resolve) => {
    release = resolve
  })
  const { sidecar, data } = dataWith({
    list_sessions: async () => {
      await gate
      return textBlock({ sessions: [] })
    },
  })
  const first = data.sessions('wxid_a')
  const second = data.sessions('wxid_a')
  release()
  const [a, b] = await Promise.all([first, second])
  assert.equal(sidecar.calls.length, 1, '同一个请求打了两次侧车')
  // 共用的是**侧车那一次调用**；每一次 `sessions()` 仍返回自己归一后的数组
  // （共用结果是要给每个调用方各复印一份的，不能把同一个数组对象交出去两次）。
  assert.deepEqual(a, b, '两个调用方应拿到同一份结果')
  assert.notEqual(a, b, '各自是一份数组，别让一个页面改坏了另一个')
})

test('参数不同或账号不同就不合并', async () => {
  const { sidecar, data } = dataWith({
    list_sessions: () => textBlock({ sessions: [] }),
    read_history: () => textBlock(historyPage([])),
  })
  await Promise.all([data.sessions('wxid_a'), data.sessions('wxid_b')])
  await Promise.all([data.history('wxid_a', 'wxid_x', {}), data.history('wxid_a', 'wxid_y', {})])
  assert.equal(sidecar.calls.filter((c) => c.tool === 'list_sessions').length, 2, '不同账号不能合并')
  assert.equal(sidecar.calls.filter((c) => c.tool === 'read_history').length, 2, '不同会话不能合并')
})

test('失败的在途请求不会被记住：下一个请求重新打侧车', async () => {
  let attempts = 0
  const { sidecar, data } = dataWith({
    list_sessions: async () => {
      attempts += 1
      if (attempts === 1) throw new SidecarError('ERROR: env_not_ready', { code: 'tool_error' })
      return textBlock({ sessions: [{ talker: 'wxid_a', name: '小王', last: '在吗', unread: 0, ts: 10 }] })
    },
  })
  await assert.rejects(() => data.sessions('wxid_a'))
  const rows = await data.sessions('wxid_a')
  assert.equal(rows.length, 1)
  assert.equal(sidecar.calls.length, 2)
})

// ---------------------------------------------------------------------------
// 失败必须抛出
// ---------------------------------------------------------------------------

test('侧车抛错时原样抛出，不变成空数组', async () => {
  const sidecar = {
    async rawCall() {
      throw Object.assign(new SidecarError('ERROR: EnvError: 微信未运行'), { code: 'env_not_ready' })
    },
  }
  const data = createData({ sidecar, cache: CACHE, log: () => {} })
  await assert.rejects(() => data.sessions('wxid_a'), /微信未运行/)
})

test('侧车「返回」的失败信封（index.js 的 callJson 写法）也要变成异常', async () => {
  // `callJson` 只把工具失败的文本块 JSON.parse 回来，**并不抛**。不认这个信封的话，
  // 页面会拿到一个 `{ ok: false }` 当数据，再往下一步就变成一张空列表。
  const { data } = dataWith({
    list_sessions: () => textBlock({
      ok: false,
      error_code: 'env_not_ready',
      detail: '微信未运行',
      suggestion: '先打开微信',
      stage: 'env',
    }),
  })
  await assert.rejects(
    () => data.sessions('wxid_a'),
    (err) => {
      assert.equal(err.error_code, 'env_not_ready', '信封里的 error_code 必须带到异常上')
      assert.equal(err.suggestion, '先打开微信')
      assert.equal(err.stage, 'env')
      assert.match(err.message, /微信未运行/)
      return true
    },
  )
})

test('不是 JSON 的文本块是错误，不是空数据', async () => {
  const { data } = dataWith({ list_sessions: () => [{ type: 'text', text: 'ERROR: 半截文本' }] })
  await assert.rejects(() => data.sessions('wxid_a'), /半截文本/)
})

// ---------------------------------------------------------------------------
// 归一：fromMe
// ---------------------------------------------------------------------------

test('没有 from_me 但 sender 是「我」→ fromMe 为 true', async () => {
  const raw = rawMessage({ sender: '我' })
  delete raw.from_me
  const { data } = dataWith({ read_history: () => textBlock(historyPage([raw])) })
  const page = await data.history('wxid_a', 'wxid_a', {})
  assert.equal(page.messages[0].fromMe, true)
})

test('from_me 与 sender 都认不出时抛错，绝不悄悄当成「对方的」', async () => {
  // 一条字段缺失的消息 `=== false` 会变成「对方发的」，三页的我/对方拆分就全反了。
  const raw = rawMessage({ sender: '(未知)' })
  delete raw.from_me
  const { data } = dataWith({ read_history: () => textBlock(historyPage([raw])) })
  await assert.rejects(() => data.history('wxid_a', 'wxid_a', {}), /from_me|人称/)
})

test('侧车完全不带 sender 字段（sender=None）也算认不出', async () => {
  const raw = rawMessage()
  delete raw.from_me
  delete raw.sender
  const { data } = dataWith({ read_history: () => textBlock(historyPage([raw])) })
  await assert.rejects(() => data.history('wxid_a', 'wxid_a', {}), /from_me|人称/)
})

test('from_me 优先于 sender：侧车说「是我」就以它为准', async () => {
  const { data } = dataWith({
    read_history: () => textBlock(historyPage([rawMessage({ from_me: true, sender: '小王' })])),
  })
  const page = await data.history('wxid_a', 'wxid_a', {})
  assert.equal(page.messages[0].fromMe, true)
})

test('群消息带说话人名字；「(未知)」不当作某个人的名字', async () => {
  const raw = [
    rawMessage({ local_id: 1, sender: '张三', from_me: false, talker: 'room@chatroom' }),
    rawMessage({ local_id: 2, sender: '我', from_me: true, talker: 'room@chatroom' }),
    rawMessage({ local_id: 3, sender: '(未知)', from_me: false, talker: 'room@chatroom' }),
  ]
  const { data } = dataWith({ read_history: () => textBlock(historyPage(raw)) })
  const page = await data.history('room@chatroom', 'room@chatroom', {})
  // 我发的保留「我」（页面要显示），「(未知)」清空（它会在联系人排行里变成一个叫「(未知)」的人）。
  assert.deepEqual(page.messages.map((m) => m.sender), ['张三', '我', ''])
})

test('单聊不带 sender（对方就是会话本身）；我发的仍带「我」', async () => {
  const raw = [
    rawMessage({ local_id: 1, from_me: false, sender: '小王', talker: 'wxid_a' }),
    rawMessage({ local_id: 2, from_me: true, sender: '我', talker: 'wxid_a' }),
  ]
  const { data } = dataWith({ read_history: () => textBlock(historyPage(raw)) })
  const page = await data.history('wxid_a', 'wxid_a', {})
  assert.deepEqual(page.messages.map((m) => [m.fromMe, m.sender]), [[false, ''], [true, '我']])
})

// ---------------------------------------------------------------------------
// 归一：time / type / sender / 截断
// ---------------------------------------------------------------------------

test('time 取 ts（秒），不用渲染好的 time 串', async () => {
  const raw = rawMessage({
    ts: 1768478400,
    time: '1999-01-01 00:00:00', // 侧车在**另一个时区**渲染的字符串：一旦被采信就错了
    type: 34,
    text: '[语音 3.2 秒]',
  })
  const { data } = dataWith({ read_history: () => textBlock(historyPage([raw])) })
  const page = await data.history('wxid_a', 'wxid_a', {})
  const [message] = page.messages
  assert.equal(message.time, 1768478400, 'time 必须是 ts 原值（秒），不能除以 1000')
  assert.equal(typeof message.time, 'number')
})

test('数字 local_type 映射：文本/图片/语音/视频/链接/系统/其余', async () => {
  const cases = [
    [1, 'text'],
    [3, 'image'],
    [34, 'voice'],
    [43, 'video'],
    [49, 'link'], // 公众号文章、文件、合并转发、引用…整族都是 appmsg
    [10000, 'system'], // 撤回、入群、拍一拍
    [10002, 'system'],
    [47, 'other'], // 表情
    [48, 'other'], // 位置
    [999999, 'other'],
  ]
  for (const [type, expected] of cases) {
    assert.equal(messageTypeOf(type), expected, `local_type=${type}`)
  }
  assert.deepEqual(
    [...MESSAGE_TYPES],
    ['text', 'image', 'video', 'voice', 'file', 'link', 'system', 'other'],
    'stats.js 认的这八类就是全部取值',
  )
  // 真实消息里 `local_type` 是负数（高位带标志），侧车用 `& 0xFFFFFFFF` 归一后才拿出来。
  assert.equal(messageTypeOf(0x100000031), 'other', '超过 32 位的原始值不该被猜成文本')
  assert.equal(messageTypeOf(-1 >>> 0), 'other')
})

test('归一后的消息就是 stats.js 的形状：talker/localId/time/fromMe/type/sender', async () => {
  const { data } = dataWith({
    read_history: () => textBlock(historyPage([rawMessage({ local_id: 42, type: 3, text: '[图片 17KB]' })])),
  })
  const page = await data.history('wxid_a', 'wxid_a', {})
  assert.deepEqual(page.messages[0], {
    talker: 'wxid_a',
    localId: 42,
    time: 1768478400,
    fromMe: false,
    type: 'image',
    sender: '',
    // 侧车没给 `sender_id` → 空串。这个字段是给聊天页取**群成员头像**用的
    // （用户第 1 条：群里的头像都没有了），单聊/缺字段时就是空。
    senderId: '',
    name: '小王',
    text: '[图片 17KB]',
    truncated: false,
    // 侧车没给 `text_len`（没截断）：手上这段就是全部。
    textLen: 9,
    fullLength: null,
    imageMd5: null,
    imageName: null,
    videoMd5: null,
    videoLen: 0,
    atMe: false,
    agentSent: false,
  })
})

test('群消息带上 sender_id 之后，归一结果里有 senderId（取头像要用）', async () => {
  const { data } = dataWith({
    read_history: () => textBlock(historyPage([rawMessage({
      talker: '123@chatroom',
      local_id: 7,
      type: 1,
      text: '在吗',
      sender: '张三',
      sender_id: 'wxid_zhangsan',
      from_me: false,
    })])),
  })
  const page = await data.history('wxid_a', '123@chatroom', {})
  const message = page.messages[0]
  // 展示名与真实 wxid 是两个字段：**头像只能用后者**（前者查不到图，只会 404）。
  assert.equal(message.sender, '张三', 'sender 是展示名')
  assert.equal(message.senderId, 'wxid_zhangsan', 'senderId 是真实 wxid')
})

test('长消息被侧车截断时要留痕：truncated + textLen，并把 text_more 接在后面', async () => {
  const raw = rawMessage({
    text: 'x'.repeat(400),
    text_len: 1200,
    text_more: 'y'.repeat(500),
  })
  const { data } = dataWith({ read_history: () => textBlock(historyPage([raw])) })
  const page = await data.history('wxid_a', 'wxid_a', {})
  const [message] = page.messages
  assert.equal(message.truncated, true, '被截断必须能看出来，不能把前 400 字当全文')
  assert.equal(message.text.length, 900, '侧车给的 text + text_more 应当都交出去')
  assert.equal(message.text.slice(0, 400), 'x'.repeat(400))
  // `textLen` 是**这段正文的长度**（页面用 `textLen - text.length` 算「还差多少字」）。
  // 侧车的 `text_len` 是全文长度，但它对 u32 超长消息（`text_len` 是原值 & 0xFFFFFFFF）
  // 可能比前段还小——所以不能直接当成「全文多长」用，也不能拿它当 `textLen`。
  assert.equal(message.textLen, 900)
  // 侧车声称全文 1200，这一侧只有 900：页面据此说「还有 300 字未读到」。
  assert.equal(message.fullLength, 1200)
})

test('侧车的 text_len 不可信（u32 回绕成比前段还小）时也不丢那 400 字', async () => {
  // 真实形态：全文 2^32 + 100 字，`& 0xFFFFFFFF` 之后 `text_len === 100`。
  const raw = rawMessage({ text: 'x'.repeat(400), text_len: 100 })
  const { data } = dataWith({ read_history: () => textBlock(historyPage([raw])) })
  const page = await data.history('wxid_a', 'wxid_a', {})
  const [message] = page.messages
  assert.equal(message.text.length, 400, '已经拿到的正文一个字都不能少')
  assert.equal(message.textLen, 400)
  assert.equal(message.fullLength, null, '侧车声称的全文比自己给的还短：这个数不可信，不给页面')
  assert.equal(message.truncated, false, '侧车没给更多正文就不声称残缺（拿不准时宁可不说）')
})

test('text_len 不大于 text 时不算截断（不把正常消息标成截断）', async () => {
  const { data } = dataWith({
    read_history: () => textBlock(historyPage([rawMessage({ text: '短消息', text_len: 3 })])),
  })
  const page = await data.history('wxid_a', 'wxid_a', {})
  assert.equal(page.messages[0].truncated, false)
})

test('图片/视频的 md5 传播到归一结果（聊天页占位要用）', async () => {
  const { data } = dataWith({
    read_history: () => textBlock(historyPage([
      rawMessage({ local_id: 1, type: 3, image_md5: 'a'.repeat(32), image_name: 'b'.repeat(32) }),
      rawMessage({ local_id: 2, type: 43, video_md5: 'c'.repeat(32), video_len: 2048 }),
    ])),
  })
  const page = await data.history('wxid_a', 'wxid_a', {})
  assert.equal(page.messages[0].imageMd5, 'a'.repeat(32))
  assert.equal(page.messages[0].imageName, 'b'.repeat(32))
  assert.equal(page.messages[1].videoMd5, 'c'.repeat(32))
  assert.equal(page.messages[1].videoLen, 2048)
})

test('时间戳不是有限的非负秒就抛错（不悄悄落到 1970）', async () => {
  for (const ts of [undefined, null, NaN, -5, 1.7e12, String(1768478400)]) {
    const raw = rawMessage({ ts })
    const { data } = dataWith({ read_history: () => textBlock(historyPage([raw])) })
    await assert.rejects(() => data.history('wxid_a', 'wxid_a', {}), /时间戳/, `ts=${String(ts)} 应当拒绝`)
  }
})

// ---------------------------------------------------------------------------
// 分页 / 会话 / 检索 / 未读
// ---------------------------------------------------------------------------

test('history 带上 before_ts 与 limit，并回传 cursor / hasMore', async () => {
  const { sidecar, data } = dataWith({
    read_history: () => textBlock(historyPage([rawMessage({ ts: 100 }), rawMessage({ ts: 200, local_id: 8 })], {
      cursor: 100,
      has_more: true,
    })),
  })
  const page = await data.history('wxid_a', 'wxid_a', { beforeTs: 300, limit: 2 })
  const call = sidecar.calls.at(-1)
  assert.equal(call.args.account, 'wxid_a', 'sessionlist 也要带 account')
  assert.equal(call.args.talker, 'wxid_a')
  assert.equal(call.args.before_ts, 300)
  assert.equal(call.args.limit, 2)
  assert.equal(page.cursor, 100)
  assert.equal(page.hasMore, true)
  assert.equal(page.count, 2)
  assert.deepEqual(page.messages.map((m) => m.time), [100, 200], '侧车顺序（时间正序）原样保留')
})

test('首页不带 before_ts（0 = 最新一页）', async () => {
  const { sidecar, data } = dataWith({ read_history: () => textBlock(historyPage([])) })
  await data.history('wxid_a', 'wxid_a', {})
  const call = sidecar.calls.at(-1)
  assert.equal(call.args.before_ts, undefined)
})

test('空会话：0 条、没有 cursor、hasMore 为 false——这是「真没有消息」而不是错误', async () => {
  const { data } = dataWith({ read_history: () => textBlock(historyPage([])) })
  const page = await data.history('wxid_a', 'wxid_a', {})
  assert.deepEqual(page.messages, [])
  assert.equal(page.count, 0)
  assert.equal(page.hasMore, false)
  assert.equal(page.cursor, null)
})

test('会话列表归一：unread 一定是数字、名字回落 talker', async () => {
  // `tool_sessions()` 的返回值原样进 `json.dumps`——是**数组**。
  const rows = []
  rows.push({ talker: 'wxid_a', name: '小王', last: '在吗', unread: 2, ts: 1768478400 })
  rows.push({ talker: 'room@chatroom', name: '', last: '', unread: null, ts: 0 })
  const { data } = dataWith({ list_sessions: () => textBlock(rows) })
  const sessions = await data.sessions('wxid_a')
  assert.deepEqual(sessions[0], { talker: 'wxid_a', name: '小王', last: '在吗', unread: 2, ts: 1768478400 })
  assert.equal(sessions[1].name, 'room@chatroom', '没有名字时回落 talker')
  assert.equal(sessions[1].unread, 0, 'unread 为 null 时必须是 0，不能是 null 让页面算 NaN')
  assert.equal(sessions[1].ts, 0, 'ts 为 0 时保持 0，页面不会因为 undefined 算出 NaN')
})

test('会话列表包在 { sessions: [] } 里也认', async () => {
  const { data } = dataWith({
    list_sessions: () => textBlock({ sessions: [{ talker: 'wxid_a', name: '小王', last: '', unread: 0, ts: 0 }] }),
  })
  assert.equal((await data.sessions('wxid_a')).length, 1)
})
test('search 的查询参数与结果形状', async () => {
  const { sidecar, data } = dataWith({
    search_messages: () => textBlock({
      keyword: '合同',
      count: 1,
      offset: 0,
      limit: 20,
      scanned_per_talker: 3000,
      truncated: true,
      messages: [rawMessage({ text: '合同在这里' })],
    }),
  })
  const result = await data.search('wxid_a', '合同', { talker: 'wxid_a', limit: 20, offset: 0 })
  const call = sidecar.calls.at(-1)
  assert.equal(call.args.keyword, '合同')
  assert.equal(call.args.talker, 'wxid_a')
  assert.equal(call.args.limit, 20)
  assert.equal(result.truncated, true, '被扫描上限截断要如实带出来')
  assert.equal(result.messages[0].type, 'text')
})

test('unread 归一成会话形状', async () => {
  const { data } = dataWith({
    list_unread: () => textBlock({
      count: 1,
      sessions: [{ talker: 'wxid_a', name: '小王', last: '在吗', unread: 3 }],
    }),
  })
  assert.deepEqual(await data.unread('wxid_a'), [
    { talker: 'wxid_a', name: '小王', last: '在吗', unread: 3, ts: 0 },
  ])
})

test('unread 侧车读了 session.db 失败时返回的 error 字段要变成异常', async () => {
  // `core.unread()` 读不了库时**不抛**，返回 `{"count": 0, "sessions": [], "error": ...}`。
  const { data } = dataWith({
    list_unread: () => textBlock({ count: 0, sessions: [], error: 'session.db 读取失败: no such table' }),
  })
  await assert.rejects(() => data.unread('wxid_a'), /session\.db 读取失败/)
})

// ---------------------------------------------------------------------------
// 聊天页的后四个 op：转写 / 语音模型 / 发送预览 / 发送确认。
//
// 它们的分工在 `data.js` 的文件头之外还有一条：**`ok:false` 一律抛，码原样保留**。
// 唯一的例外是两处「结论本身就是数据」的地方（语音模型没就绪、发送预览失败），
// 理由各写各的，测试也各钉一条。
// ---------------------------------------------------------------------------

/** 侧车返回一个失败信封（`_fail(...)` 被 `json.dumps` 包成文本块）。 */
function failBlock(error_code, detail = '出错了', suggestion = '') {
  return textBlock({ ok: false, error_code, detail, suggestion, stage: 'media' })
}

test('search：参数经 chat-ops 拼装——talker 不给就不出现，offset/limit 有缺省', async () => {
  const { sidecar, data } = dataWith({
    search_messages: () => textBlock({ keyword: '', count: 0, offset: 0, limit: 50, messages: [] }),
  })
  await data.search('wxid_a', '  在吗  ')
  assert.deepEqual(sidecar.calls.at(-1).args, { keyword: '在吗', offset: 0, limit: 50, account: 'wxid_a' })
  await data.search('wxid_a', '在吗', { talker: 'wxid_b', offset: 50, limit: 20 })
  assert.deepEqual(sidecar.calls.at(-1).args, {
    keyword: '在吗', offset: 50, limit: 20, talker: 'wxid_b', account: 'wxid_a',
  })
})

test('search：侧车回失败信封时抛，码保留（不是一张空列表）', async () => {
  const { data } = dataWith({ search_messages: () => failBlock('env_not_ready', '环境前置检查未通过') })
  await assert.rejects(() => data.search('wxid_a', '在吗'), (err) => {
    assert.equal(err.error_code, 'env_not_ready')
    assert.equal(err.stage, 'media')
    return true
  })
})

test('transcribe：成功回 { text, empty:false }，参数带 talker/local_id/ts/account', async () => {
  const { sidecar, data } = dataWith({
    transcribe_voice: () => textBlock({ ok: true, text: ' 你好呀 ', local_id: 7 }),
  })
  assert.deepEqual(await data.transcribe('wxid_a', { talker: 'wxid_b', localId: 7, ts: 1768478400 }), {
    text: '你好呀',
    empty: false,
  })
  assert.deepEqual(sidecar.calls.at(-1), {
    tool: 'transcribe_voice',
    args: { talker: 'wxid_b', local_id: 7, ts: 1768478400, account: 'wxid_a' },
  })
})

test('transcribe：模型没听出字时回空文本 + empty:true，既不是错误也不是有内容', async () => {
  const { data } = dataWith({ transcribe_voice: () => textBlock({ ok: true, text: '   ' }) })
  assert.deepEqual(await data.transcribe('wxid_a', { talker: 'wxid_b', localId: 7, ts: 100 }), {
    text: '',
    empty: true,
  })
})

test('transcribe：voice_unavailable 原样抛出（码是它，不是泛指的内部错）', async () => {
  const { data } = dataWith({
    transcribe_voice: () => failBlock('voice_unavailable', '取不到这条语音的音频：VoiceInfo 里没有音频'),
  })
  await assert.rejects(() => data.transcribe('wxid_a', { talker: 'wxid_b', localId: 7, ts: 100 }), (err) => {
    assert.equal(err.error_code, 'voice_unavailable')
    assert.match(err.message, /VoiceInfo/)
    return true
  })
})

test('transcribe：asr_unavailable 也抛（页面拿码去下载模型）', async () => {
  const { data } = dataWith({
    transcribe_voice: () => failBlock('asr_unavailable', '语音模型未下载', '跑 --download-asr-model'),
  })
  await assert.rejects(() => data.transcribe('wxid_a', { talker: 'wxid_b', localId: 7, ts: 100 }), (err) => {
    assert.equal(err.error_code, 'asr_unavailable')
    assert.equal(err.suggestion, '跑 --download-asr-model')
    return true
  })
})

test('transcribe：缺 ts / localId / talker 是 bad_args，且一个都不打侧车', async () => {
  const { sidecar, data } = dataWith({})
  const cases = [
    [{ talker: '', localId: 1, ts: 100 }, /缺少会话/],
    [{ talker: 'wxid_b', ts: 100 }, /localId/],
    [{ talker: 'wxid_b', localId: 1 }, /时间戳/],
    [{ talker: 'wxid_b', localId: 1, ts: -1 }, /时间戳/],
  ]
  for (const [input, pattern] of cases) {
    await assert.rejects(() => data.transcribe('wxid_a', input), (err) => {
      assert.equal(err.code, 'bad_args')
      assert.match(err.message, pattern)
      return true
    })
  }
  assert.equal(sidecar.calls.length, 0, '参数就不对的请求不该打到侧车')
})

test('voiceModel：status / download 原样转给侧车，回执里带上归一后的 display', async () => {
  const { sidecar, data } = dataWith({
    wechat_voice_model: (args) => textBlock(args.action === 'download'
      ? { ok: false, status: 'downloading', download: { running: true, done: false, error: '' } }
      : {
        ok: false,
        deps: { pilk: true, sherpa_onnx: true, numpy: true, ok: true },
        hint: '模型未下载',
        download: { running: false, done: false, error: '' },
      }),
  })
  const status = await data.voiceModel('wxid_a')
  assert.deepEqual(sidecar.calls.at(-1), { tool: 'wechat_voice_model', args: { action: 'status', account: 'wxid_a' } })
  assert.equal(status.ok, false, '没就绪是状态，不是错误——原始载荷照给')
  assert.equal(status.display.ready, false)
  assert.equal(status.display.hint, '模型未下载')

  const download = await data.voiceModel('wxid_a', { action: 'download' })
  // 下载回执里没有 `deps` / `model_dir`：那份清单只说明「在下载」，
  // 模型到底就绪没有要看接下来轮询 `status` 的那一份。
  assert.equal(download.display.downloading, true)
  assert.equal(download.display.ready, false)
  assert.deepEqual(download.display.deps, null, '回执没有 deps 时不编一份出来')
})

test('voiceModel：不认识的 action 是 bad_args', async () => {
  const { data } = dataWith({})
  await assert.rejects(() => data.voiceModel('wxid_a', { action: 'remove' }), (err) => {
    assert.equal(err.code, 'bad_args')
    return true
  })
})

test('sendPreview：一律 dry_run:true，回 { ok, confirmed:false }', async () => {
  const { sidecar, data } = dataWith({
    send_text: () => textBlock({ ok: true, detail: '预览通过', dry_run: true, via: 'uia', text: 'hi' }),
  })
  const preview = await data.sendPreview('wxid_a', { talker: 'wxid_b', text: 'hi' })
  assert.equal(preview.ok, true)
  assert.equal(preview.confirmed, false, '预览不是发送：真发这件事只能由 sendConfirm 说')
  assert.equal(preview.result.dry_run, true)
  assert.deepEqual(sidecar.calls.at(-1).args, {
    talker: 'wxid_b', text: 'hi', dry_run: true, account: 'wxid_a',
  })
})

test('sendPreview：侧车说这次预览不过就抛（失败不许伪装成「可以发」）', async () => {
  const { data } = dataWith({
    send_text: () => textBlock({ ok: false, error_code: 'target_not_found', detail: '目标对不上', dry_run: true }),
  })
  await assert.rejects(() => data.sendPreview('wxid_a', { talker: 'wxid_b', text: 'hi' }), (err) => {
    assert.equal(err.error_code, 'target_not_found')
    assert.match(err.message, /目标对不上/)
    return true
  })
})

test('sendPreview：回执说这次**不是**预览（dry_run:false）就抛，绝不把它画成「还没发出去」', async () => {
  // 侧车 `tool_send` 预览与真发都回 `ok:true`，唯一区别是 `dry_run`。若回执里的 `dry_run`
  // 是 false，说明这条消息**可能已经发出去了**——页面照旧显示「预览（还没发出去）」就是骗人。
  const { data } = dataWith({
    send_text: () => textBlock({ ok: true, detail: '已发送', dry_run: false, via: 'uia' }),
  })
  await assert.rejects(() => data.sendPreview('wxid_a', { talker: 'wxid_b', text: 'hi' }), (err) => {
    assert.equal(err.error_code, 'bad_response', '这是「侧车没按预览回话」，不是参数问题')
    assert.match(err.message, /dry_run/)
    assert.match(err.message, /可能已经发出去了/, '要提醒用户先去看一眼，别重发')
    return true
  })
})

test('sendPreview：回执里压根没有 dry_run 也抛（没确认 ≠ 确认过）', async () => {
  const { data } = dataWith({
    send_text: () => textBlock({ ok: true, detail: '预览通过' }),
  })
  await assert.rejects(() => data.sendPreview('wxid_a', { talker: 'wxid_b', text: 'hi' }), (err) => {
    assert.equal(err.error_code, 'bad_response')
    return true
  })
})

test('sendConfirm：dry_run:false，回 { ok, confirmed:true }', async () => {
  const { sidecar, data } = dataWith({
    send_text: () => textBlock({ ok: true, detail: '已发送', dry_run: false, via: 'uia' }),
  })
  const sent = await data.sendConfirm('wxid_a', { talker: 'wxid_b', text: 'hi' })
  assert.equal(sent.ok, true)
  assert.equal(sent.confirmed, true)
  assert.equal(sidecar.calls.at(-1).args.dry_run, false, '真发必须显式传 dry_run:false')
})

test('sendConfirm：侧车说没发出去就抛，码与「可能已发出」的原话都要带上', async () => {
  const { data } = dataWith({
    send_text: () => textBlock({
      ok: false,
      error_code: 'send_not_confirmed',
      detail: '回车已按，库里没看到这条',
      dry_run: false,
    }),
  })
  await assert.rejects(() => data.sendConfirm('wxid_a', { talker: 'wxid_b', text: 'hi' }), (err) => {
    assert.equal(err.error_code, 'send_not_confirmed')
    assert.match(err.message, /库里没看到/)
    assert.equal(err.outcome.confirmed, true, '页面要能看出这是一次真发')
    assert.equal(err.result.error_code, 'send_not_confirmed', '侧车原话也要挂上，便于用户复制')
    return true
  })
})

test('发送：空正文在 data 层就被拦下（不打侧车）', async () => {
  const { sidecar, data } = dataWith({})
  await assert.rejects(() => data.sendConfirm('wxid_a', { talker: 'wxid_b', text: '   ' }), (err) => {
    assert.equal(err.code, 'bad_args')
    return true
  })
  assert.equal(sidecar.calls.length, 0)
})

// ---------------------------------------------------------------------------
// 通讯录（`live_contacts` → 页面的载荷）
//
// 形状由 `contacts.js` 的 `contactsView` 定（那六条规矩在 `contacts.test.js` 里逐条钉住）。
// 这里钉的是门面这一层：**一次全量**、**按账号缓存**、**失败即抛**、**形状不对不冒充空**。
// ---------------------------------------------------------------------------

/** 侧车 `live_contacts` 的真实返回（`tool_contacts`，见 `vendor/wechat/vyra_live.py`）。 */
function contactsPayload(contacts = []) {
  const counts = { friend: 0, group: 0, official: 0, former_friend: 0, blocked: 0 }
  for (const row of contacts) counts[row.type] += 1
  return {
    ok: true,
    account: 'wxid_me',
    self: { talker: 'wxid_me', name: '我' },
    contacts,
    counts,
    total: contacts.length,
    offset: 0,
    limit: 0,
  }
}

function contactRow(overrides = {}) {
  return {
    talker: 'wxid_a',
    name: '小王',
    remark: '',
    alias: '',
    type: 'friend',
    isFriend: true,
    deleted: false,
    basis: 'local_type=1',
    memberCount: null,
    memberCountKnown: null,
    ...overrides,
  }
}

/** 内存版缓存，形状与 `cache.js` 一致：`read` / `write`。 */
function memoryCache() {
  const saved = new Map()
  return {
    saved,
    read: (account, name) => saved.get(`${account}/${name}`)?.value ?? null,
    write(account, name, value) {
      saved.set(`${account}/${name}`, { value: JSON.parse(JSON.stringify(value)) })
    },
  }
}

test('contacts：一次全量，不带 type / query / limit，account 照传', async () => {
  const sidecar = fakeSidecar({ live_contacts: () => textBlock(contactsPayload([contactRow()])) })
  const data = createData({ sidecar, cache: CACHE, log: () => {} })
  const view = await data.contacts('wxid_me')
  const call = sidecar.calls.find((entry) => entry.tool === 'live_contacts')
  assert.ok(call, '要打 live_contacts')
  assert.equal(call.args.account, 'wxid_me')
  for (const key of ['type', 'query', 'limit', 'offset']) {
    assert.equal(key in call.args, false, `不该带 ${key}（筛选/搜索在页面这一侧做）`)
  }
  assert.equal(view.contacts.length, 1)
  assert.deepEqual(view.counts, { friend: 1, group: 0, official: 0, former_friend: 0, blocked: 0 })
  assert.equal(view.total, 1)
  assert.equal(view.hasMore, false)
  assert.deepEqual(view.self, { talker: 'wxid_me', name: '我' })
})

test('contacts：读成功后落一份按账号的缓存，带 savedAt', async () => {
  const cache = memoryCache()
  const sidecar = fakeSidecar({ live_contacts: () => textBlock(contactsPayload([contactRow()])) })
  const data = createData({ sidecar, cache, log: () => {} })
  await data.contacts('wxid_me')
  const saved = cache.saved.get('wxid_me/contacts')
  assert.ok(saved, '要写进 <账号>/contacts')
  assert.equal(saved.value.contacts.length, 1)
  assert.ok(Number.isFinite(saved.value.savedAt))
})

test('contacts：refresh:false 只给缓存，不打侧车（侧车没起来也能翻上次的通讯录）', async () => {
  const cache = memoryCache()
  const first = createData({
    sidecar: fakeSidecar({ live_contacts: () => textBlock(contactsPayload([contactRow()])) }),
    cache,
    log: () => {},
  })
  await first.contacts('wxid_me')
  // 第二次：侧车每次调用都抛（模拟没起来），但只是读缓存，不该走到它。
  const sidecar = fakeSidecar({ live_contacts: () => { throw new SidecarError('ERROR: EnvError: 微信未运行', { code: 'tool_error' }) } })
  const second = createData({ sidecar, cache, log: () => {} })
  const view = await second.contacts('wxid_me', { refresh: false })
  assert.equal(sidecar.calls.length, 0, 'refresh:false 不该打侧车')
  assert.equal(view.contacts.length, 1)
  assert.ok(Number.isFinite(view.savedAt), '要能说「这是 X 分钟前的」')
})

test('contacts：refresh:false 但没有缓存 → 照常打侧车（不是空通讯录）', async () => {
  const sidecar = fakeSidecar({ live_contacts: () => textBlock(contactsPayload([contactRow()])) })
  const data = createData({ sidecar, cache: memoryCache(), log: () => {} })
  const view = await data.contacts('wxid_me', { refresh: false })
  assert.equal(sidecar.calls.length, 1)
  assert.equal(view.contacts.length, 1)
})

test('contacts：缓存写失败不影响这次读取（数据已经在手上）', async () => {
  const logs = []
  const sidecar = fakeSidecar({ live_contacts: () => textBlock(contactsPayload([contactRow()])) })
  const data = createData({
    sidecar,
    cache: { read: () => null, write: () => { throw new Error('磁盘满了') } },
    log: (line) => logs.push(line),
  })
  const view = await data.contacts('wxid_me')
  assert.equal(view.contacts.length, 1)
  assert.ok(logs.some((line) => line.includes('缓存写入失败')), `要留一行日志：${logs.join(' / ')}`)
})

test('contacts：侧车失败抛出去，码原样保留（页面按码说「微信没运行」）', async () => {
  const data = createData({
    sidecar: fakeSidecar({
      live_contacts: () => textBlock({
        ok: false,
        error_code: 'env_not_ready',
        detail: '环境前置检查未通过',
        suggestion: '打开微信',
        stage: 'live:env',
      }),
    }),
    cache: CACHE,
    log: () => {},
  })
  await assert.rejects(() => data.contacts('wxid_me'), (err) => {
    assert.equal(err.error_code, 'env_not_ready')
    assert.match(err.message, /环境前置检查未通过/)
    assert.match(err.message, /读取通讯录/, '要说清是哪一步')
    return true
  })
})

test('contacts：侧车回 ok 但没有 contacts 数组 → 抛，不是「0 个联系人」', async () => {
  const data = createData({
    sidecar: fakeSidecar({ live_contacts: () => textBlock({ ok: true, account: 'wxid_me', counts: { friend: 0 } }) }),
    cache: memoryCache(),
    log: () => {},
  })
  await assert.rejects(() => data.contacts('wxid_me'), /contacts/)
})

test('contacts：缺 account 是 bad_args，不悄悄读当前选中的号', async () => {
  const sidecar = fakeSidecar({})
  const data = createData({ sidecar, cache: CACHE, log: () => {} })
  await assert.rejects(() => data.contacts(''), (err) => {
    assert.equal(err.code, 'bad_args')
    return true
  })
  assert.equal(sidecar.calls.length, 0)
})

// ---------------------------------------------------------------------------
// 资源浏览：媒体索引 + 删缓存
//
// 两条规矩在这里钉：**`total` 不完整时必须是 `null`**（页面据此说「还有更多」，
// 一个假的数字会让那句提示永远不出现）；**删缓存只认定位参数、不认路径**。
// ---------------------------------------------------------------------------

/** 侧车 `live_media_index` 的真实返回（`tool_media_index`，见 `vendor/wechat/vyra_live.py`）。 */
function mediaPayload(overrides = {}) {
  return {
    ok: true,
    account: 'wxid_me',
    items: [{
      talker: 'wxid_a',
      localId: 7,
      time: 1_768_478_400,
      kind: 'image',
      md5: 'a'.repeat(32),
      file: 'abc.dat',
      size: 1234,
      name: '小王',
    }],
    total: 1,
    totalExact: true,
    offset: 0,
    limit: 200,
    truncated: false,
    truncatedTalkers: [],
    rescan: true,
    scanned: {
      tables_total: 93,
      tables_queried: 93,
      tables_failed: 0,
      rows: 1,
      images: 1,
      videos: 0,
      skipped: 4,
      unreadable: 0,
    },
    ...overrides,
  }
}

test('mediaIndex：参数只带给了的那几个，account 照传（kind/since/until/limit/offset/talker）', async () => {
  const { sidecar, data } = dataWith({ live_media_index: () => textBlock(mediaPayload()) })
  await data.mediaIndex('wxid_me')
  assert.deepEqual(sidecar.calls.at(-1), { tool: 'live_media_index', args: { account: 'wxid_me' } },
    '什么都不给 = 两种都要、全时间窗（侧车的缺省）')

  const range = { since: 1_768_454_400, until: 1_768_540_799 }
  await data.mediaIndex('wxid_me', { kind: 'video', ...range, limit: 120, offset: 200, talker: 'wxid_a' })
  assert.deepEqual(sidecar.calls.at(-1).args, {
    account: 'wxid_me',
    kind: 'video',
    since: range.since,
    until: range.until,
    limit: 120,
    offset: 200,
    talker: 'wxid_a',
  })
})

test('mediaIndex：不传 kind / since / until 时请求里**没有**这些键（侧车按缺省处理）', async () => {
  const { sidecar, data } = dataWith({ live_media_index: () => textBlock(mediaPayload()) })
  await data.mediaIndex('wxid_me', { kind: '', since: undefined, until: null, offset: 0 })
  assert.deepEqual(Object.keys(sidecar.calls.at(-1).args).sort(), ['account'])
})

test('mediaIndex：关键的三个数原样带出去（items / truncatedTalkers / scanned.skipped）', async () => {
  const { data } = dataWith({
    live_media_index: () => textBlock(mediaPayload({
      total: null,
      totalExact: false,
      truncated: true,
      truncatedTalkers: ['room_a@chatroom', 'wxid_c'],
      scanned: { tables_total: 93, tables_queried: 90, tables_failed: 3, rows: 12, images: 9, videos: 3, skipped: 47, unreadable: 2 },
    })),
  })
  const page = await data.mediaIndex('wxid_me')
  assert.equal(page.total, null, '不完整时不许漏出一个数字')
  assert.equal(page.totalExact, false)
  assert.equal(page.truncated, true)
  assert.deepEqual(page.truncatedTalkers, ['room_a@chatroom', 'wxid_c'])
  assert.equal(page.scanned.skipped, 47, '「没下载到本机」的条数要带出去')
  assert.equal(page.scanned.tables_failed, 3)
  assert.equal(page.items.length, 1)
})

test('mediaIndex：侧车说 totalExact:true 但 truncated / 有被略去的会话 → total 仍是 null', async () => {
  // 侧车那两处信号理论上是一致的；这里钉的是门面**自己的**判定：任何一个「不全」的信号在，
  // 就不许把 total 当成完整总数交给页面。
  const { data } = dataWith({
    live_media_index: () => textBlock(mediaPayload({ total: 1204, totalExact: true, truncated: true })),
  })
  assert.equal((await data.mediaIndex('wxid_me')).total, null)

  const { data: second } = dataWith({
    live_media_index: () => textBlock(mediaPayload({ total: 1204, totalExact: true, truncatedTalkers: ['x'] })),
  })
  assert.equal((await second.mediaIndex('wxid_me')).total, null)

  const { data: third } = dataWith({
    live_media_index: () => textBlock(mediaPayload({ total: 1204, totalExact: true, truncatedTalkers: [''] })),
  })
  assert.equal((await third.mediaIndex('wxid_me')).total, 1204, '空的会话名不是一条截断信号')
})

test('mediaIndex：total 是坏值 / 缺席时不猜，给 null', async () => {
  for (const total of [undefined, null, '1204', -1, 1.5]) {
    const { data } = dataWith({ live_media_index: () => textBlock(mediaPayload({ total })) })
    assert.equal((await data.mediaIndex('wxid_me')).total, null, `total=${String(total)}`)
  }
})

test('mediaIndex：scanned 缺字段时补 0（页面不必处理 undefined，但也不会凭空多一个数）', async () => {
  const { data } = dataWith({
    live_media_index: () => textBlock(mediaPayload({ scanned: { skipped: 'many' } })),
  })
  const page = await data.mediaIndex('wxid_me')
  assert.deepEqual(page.scanned, {
    tables_total: 0, tables_queried: 0, tables_failed: 0, rows: 0,
    images: 0, videos: 0, skipped: 0, unreadable: 0,
  })
})

test('mediaIndex：侧车失败抛出去，码原样保留（不是 0 张媒体）', async () => {
  const { data } = dataWith({
    live_media_index: () => failBlock('env_not_ready', '环境前置检查未通过：微信未运行'),
  })
  await assert.rejects(() => data.mediaIndex('wxid_me'), (err) => {
    assert.equal(err.error_code, 'env_not_ready')
    assert.match(err.message, /读取媒体索引/, '要说清是哪一步')
    return true
  })
})

test('mediaIndex：侧车回 ok 但没有 items 数组 → 抛，不是空页', async () => {
  const { data } = dataWith({ live_media_index: () => textBlock({ ok: true, total: 0 }) })
  await assert.rejects(() => data.mediaIndex('wxid_me'), /items/)
})

test('mediaIndex：参数不对是 bad_args，一个都不打侧车', async () => {
  const { sidecar, data } = dataWith({ live_media_index: () => textBlock(mediaPayload()) })
  for (const [input, pattern] of [
    [{ kind: 'audio' }, /kind/],
    [{ since: 1.5 }, /since/],
    [{ until: -1 }, /until/],
    [{ limit: 0 }, /limit/],
    [{ offset: -3 }, /offset/],
  ]) {
    await assert.rejects(() => data.mediaIndex('wxid_me', input), (err) => {
      assert.equal(err.code, 'bad_args', `${JSON.stringify(input)} 应当是 bad_args`)
      assert.match(err.message, pattern)
      return true
    })
  }
  await assert.rejects(() => data.mediaIndex(''), { code: 'bad_args' }, '缺账号不猜当前账号')
  assert.equal(sidecar.calls.length, 0)
})

test('mediaIndex：两个不同的时间范围不会共用一次扫描（在途去重带上参数）', async () => {
  let release
  const gate = new Promise((resolve) => { release = resolve })
  const { sidecar, data } = dataWith({
    live_media_index: async () => {
      await gate
      return textBlock(mediaPayload())
    },
  })
  const first = data.mediaIndex('wxid_me', { since: 100, until: 200 })
  const second = data.mediaIndex('wxid_me', { since: 300, until: 400 })
  release()
  await Promise.all([first, second])
  assert.equal(sidecar.calls.length, 2, '不同的 since/until 必须是两次扫描')
})

// ---------------------------------------------------------------------------
// 删缓存（`media.delete` → `deleteMedia`）
//
// 这一组**只走真实的两条路**（复审 C1 / C7a）：
//   - 落盘：`createMedia().resolve()` —— 生产里唯一会往缓存里写东西的地方；
//   - 删除：`createData().deleteMedia()`。
// 两个注入点（`createMedia({ cache: { root } })` 与 `createData({ mediaDir })`）是**同一个含义**
// （媒体缓存根），所以「用 A 落盘、用 B 删掉」这条用例证的正是生产上那一份文件。
// 以前这里手搭 `<root>/<safeName(talker)>/<key>.<ext>` 再去断言同一个拼法——那是在断言夹具
// 自己，生产路径少一层账号也照样绿。
// ---------------------------------------------------------------------------

const PNG_1PX = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)

/** 临时媒体缓存根。 */
function tempMediaDir() {
  return mkdtempSync(join(tmpdir(), 'wechat-live-delete-'))
}

/** 取一次图用的最小侧车：`wechat_image_fetch` 永远回这张 1×1 PNG。 */
function imageSidecar() {
  return fakeSidecar({
    wechat_image_fetch: () => textBlock({ ok: true, mime: 'image/png', data: PNG_1PX.toString('base64') }),
  })
}

const DELETE_ASK = { account: 'wxid_me', talker: 'wxid_a', localId: 7, ts: 1_768_478_400, kind: 'image' }

/**
 * 走**真实路径**落一份缓存：`createMedia().resolve()`，返回文件名（缓存真正落在哪儿由
 * `media.js` 说了算，测试不拼它）。
 */
async function cacheOneImage(root, request = DELETE_ASK) {
  const media = createMedia({ sidecar: imageSidecar(), cache: { root }, log: () => {} })
  const hit = await media.resolve(request)
  assert.equal(existsSync(hit.file), true, '夹具：取图之后缓存文件必须真的在磁盘上')
  assert.ok(hit.file.startsWith(root), `夹具：缓存必须落在这个媒体根里（${hit.file} vs ${root}）`)
  return hit.file
}

test('deleteMedia ⇄ createMedia 端到端：取过的那张图删掉之后真的不在磁盘上了', async () => {
  const root = tempMediaDir()
  try {
    const file = await cacheOneImage(root)
    // 生产里两边的根都是 `mediaRoot(account)`；测试把两边都指到同一个临时**媒体根**。
    const data = createData({ sidecar: fakeSidecar({}), cache: CACHE, mediaDir: root, log: () => {} })
    const result = await data.deleteMedia('wxid_me', DELETE_ASK)
    assert.deepEqual(result, { removed: true, bytes: PNG_1PX.length, file: basename(file) })
    assert.equal(existsSync(file), false, '取图落盘的那一份必须真的被删掉（不是删旁边一个空目录）')
    assert.doesNotMatch(result.file, /[\\/]/, '回给页面的只是文件名，不带目录')
    // 再删一次：已经没有那份缓存了 —— 不是错误，也不是「删掉了」。
    assert.deepEqual(await data.deleteMedia('wxid_me', DELETE_ASK), { removed: false, bytes: 0, file: null })
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('deleteMedia：不注入根时走生产公式 —— 真的把一份缓存写进 mediaRoot 再删掉', async () => {
  // 上一组用例证的是「注入的根两边一致」；这一条证的是**不注入**时也一致：删缓存找的根
  // 与取图写的根都必须是 `media.js` 的 `mediaRoot(account)`（复审 C1：两处各写一遍 join，
  // 正是「写在一处、删在另一处」的温床）。
  //
  // 桌面插件测试默认就换 profile：
  const profile = mkdtempSync(join(tmpdir(), 'wechat-live-profile-'))
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = profile
  try {
    // 不注入任何根：两边都按生产公式现拼（`createMedia` 的 `rootOf` / `createData` 的 `mediaRoot`）。
    const file = await cacheOneImage(mediaRoot('wxid_me'), { ...DELETE_ASK, ts: 2_000_000_000 })
    assert.ok(file.startsWith(join(profile, 'wechat-local', 'live-cache')), `缓存必须落在临时 profile 里：${file}`)
    const data = createData({ sidecar: fakeSidecar({}), cache: CACHE, log: () => {} })
    const result = await data.deleteMedia('wxid_me', { ...DELETE_ASK, ts: 2_000_000_000 })
    assert.equal(result.removed, true, '不注入根时也要删得到（两边是同一个根）')
    assert.equal(existsSync(file), false)
  } finally {
    if (previous === undefined) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previous
    rmSync(profile, { recursive: true, force: true })
  }
})

test('deleteMedia：视频条目带上 kind —— 删的是那条视频的缓存，不是永远「本来就没有」', async () => {
  const root = tempMediaDir()
  try {
    // 视频本来不进解密缓存；可一旦缓存里**有**那条视频的字节（换个版本、或我们自己写进去的），
    // 删缓存就该删到它。这里直接把那一份放在 `talkerDir()` 给出的位置（目录形状仍由 media.js 定）。
    const dir = talkerDir(root, 'wxid_a')
    mkdirSync(dir, { recursive: true })
    const file = join(dir, `${cacheKeyOf({ ...DELETE_ASK, kind: 'video' })}.bin`)
    writeFileSync(file, Buffer.alloc(32, 3))
    const data = createData({ sidecar: fakeSidecar({}), cache: CACHE, mediaDir: root, log: () => {} })

    // 不带 kind = 图片（与老调用方一致）：视频那份**不**该被动到。
    assert.deepEqual(await data.deleteMedia('wxid_me', { talker: 'wxid_a', localId: 7, ts: 1_768_478_400 }), {
      removed: false, bytes: 0, file: null,
    })
    assert.equal(existsSync(file), true, '删图片缓存不许碰视频那份')

    const result = await data.deleteMedia('wxid_me', { ...DELETE_ASK, kind: 'video' })
    assert.equal(result.removed, true, '带上 kind:video 之后必须删得到')
    assert.equal(existsSync(file), false)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('deleteMedia：kind 只能是 image / video，别的值 bad_args（不猜）', async () => {
  const data = createData({ sidecar: fakeSidecar({}), cache: CACHE, mediaDir: tempMediaDir(), log: () => {} })
  await assert.rejects(() => data.deleteMedia('wxid_me', { ...DELETE_ASK, kind: 'audio' }), (err) => {
    assert.equal(err.code, 'bad_args')
    assert.match(err.message, /kind/)
    return true
  })
})

test('deleteMedia：只认定位参数 —— 请求里塞路径 / ../ 也删不到缓存根外面', async () => {
  const root = tempMediaDir()
  const outside = mkdtempSync(join(tmpdir(), 'wechat-live-outside-'))
  try {
    const victim = join(outside, 'important.txt')
    writeFileSync(victim, 'do not delete')
    const data = createData({ sidecar: fakeSidecar({}), cache: CACHE, mediaDir: root, log: () => {} })
    for (const talker of ['../../..', '..\\..\\..\\', outside, 'C:\\Windows\\System32']) {
      const result = await data.deleteMedia('wxid_me', { talker, localId: 7, ts: 1_768_478_400 })
      assert.equal(result.removed, false, `${talker} 不该删到任何东西`)
    }
    assert.equal(existsSync(victim), true, '缓存根外面的文件必须原封不动')
    // 请求里带 `file` / `path` 这类字段完全无效：它们根本不进这条 op 的参数。
    const ignored = await data.deleteMedia('wxid_me', {
      ...DELETE_ASK, file: victim, path: victim,
    })
    assert.equal(ignored.removed, false)
    assert.equal(existsSync(victim), true)
  } finally {
    rmSync(root, { recursive: true, force: true })
    rmSync(outside, { recursive: true, force: true })
  }
})

test('deleteMedia：参数不对是 bad_args，且不碰磁盘', async () => {
  const root = tempMediaDir()
  try {
    const data = createData({ sidecar: fakeSidecar({}), cache: CACHE, mediaDir: root, log: () => {} })
    for (const input of [
      { talker: '', localId: 7 },
      { talker: 'wxid_a' },
      { talker: 'wxid_a', localId: 0 },
      { talker: 'wxid_a', localId: -2 },
      { talker: 'wxid_a', localId: 'seven' },
      { talker: 'wxid_a', localId: 7, ts: 1.9e12 },
    ]) {
      await assert.rejects(() => data.deleteMedia('wxid_me', input), (err) => {
        assert.equal(err.code, 'bad_args', `${JSON.stringify(input)} 应当是 bad_args`)
        return true
      })
    }
    await assert.rejects(() => data.deleteMedia('', { talker: 'wxid_a', localId: 7 }), { code: 'bad_args' })
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('deleteMedia：不同后缀的缓存都认（png / jpg / webp / gif / bin），删掉命中的那份', async () => {
  for (const ext of ['png', 'jpg', 'webp', 'gif', 'bin']) {
    const root = tempMediaDir()
    try {
      const dir = talkerDir(root, 'wxid_a')
      mkdirSync(dir, { recursive: true })
      const file = join(dir, `${cacheKeyOf(DELETE_ASK)}.${ext}`)
      writeFileSync(file, Buffer.alloc(8, 1))
      const data = createData({ sidecar: fakeSidecar({}), cache: CACHE, mediaDir: root, log: () => {} })
      const result = await data.deleteMedia('wxid_me', DELETE_ASK)
      assert.equal(result.removed, true, `${ext} 后缀没认出来`)
      assert.equal(existsSync(file), false)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  }
})

test('deleteMedia：`<talker>/` 换成目录联接（junction）指向根外面 → 拒绝，外面的文件原封不动', async () => {
  const root = tempMediaDir()
  const outside = mkdtempSync(join(tmpdir(), 'wechat-live-junction-'))
  try {
    // 根外面的「受害者」放在**同一个相对位置**上：如果一个目录联接顶替了 talker 目录，
    // 字符串路径完全正常，只有 `realpath` 才看得出来。
    const victim = join(outside, `${cacheKeyOf(DELETE_ASK)}.png`)
    writeFileSync(victim, 'do not delete')
    mkdirSync(root, { recursive: true })
    const link = talkerDir(root, 'wxid_a')
    let linked = true
    try {
      symlinkSync(outside, link, process.platform === 'win32' ? 'junction' : 'dir')
    } catch (err) {
      // Windows 上建 junction 不需要管理员；真建不了（受限环境）就明说，别静默当通过。
      linked = false
      console.log(`（跳过：这台机器建不了目录联接：${err?.code ?? err}）`)
    }
    if (linked) {
      const data = createData({ sidecar: fakeSidecar({}), cache: CACHE, mediaDir: root, log: () => {} })
      const result = await data.deleteMedia('wxid_me', DELETE_ASK)
      assert.equal(result.removed, false, '真路径跑到媒体根外面：不许删')
      assert.equal(existsSync(victim), true, '媒体根外面的文件必须原封不动（C4）')
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
    rmSync(outside, { recursive: true, force: true })
  }
})

test('deleteMedia：`wxid/a` 与 `wxid_a` 不共用一份缓存 —— 删一个不会删掉另一个的', async () => {
  const root = tempMediaDir()
  try {
    const a = await cacheOneImage(root, { ...DELETE_ASK, talker: 'wxid/a' })
    const b = await cacheOneImage(root, { ...DELETE_ASK, talker: 'wxid_a' })
    assert.notEqual(a, b, '两个不同的会话必须是两个目录、两个文件（safeName 不单射，靠哈希分开）')
    const data = createData({ sidecar: fakeSidecar({}), cache: CACHE, mediaDir: root, log: () => {} })
    const result = await data.deleteMedia('wxid_me', { ...DELETE_ASK, talker: 'wxid_a' })
    assert.equal(result.removed, true)
    assert.equal(existsSync(b), false, '被删的正是 wxid_a 自己那份')
    assert.equal(existsSync(a), true, 'wxid/a 那份必须还在（C5）')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})