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
import { createData, messageTypeOf, MESSAGE_TYPES } from '../../lib/live/data.js'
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
    ts: 1768459200, // 2026-01-15 20:00 Asia/Shanghai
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
    ts: 1768459200,
    time: '1999-01-01 00:00:00', // 侧车在**另一个时区**渲染的字符串：一旦被采信就错了
    type: 34,
    text: '[语音 3.2 秒]',
  })
  const { data } = dataWith({ read_history: () => textBlock(historyPage([raw])) })
  const page = await data.history('wxid_a', 'wxid_a', {})
  const [message] = page.messages
  assert.equal(message.time, 1768459200, 'time 必须是 ts 原值（秒），不能除以 1000')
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
    time: 1768459200,
    fromMe: false,
    type: 'image',
    sender: '',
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
  for (const ts of [undefined, null, NaN, -5, 1.7e12, String(1768459200)]) {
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
  rows.push({ talker: 'wxid_a', name: '小王', last: '在吗', unread: 2, ts: 1768459200 })
  rows.push({ talker: 'room@chatroom', name: '', last: '', unread: null, ts: 0 })
  const { data } = dataWith({ list_sessions: () => textBlock(rows) })
  const sessions = await data.sessions('wxid_a')
  assert.deepEqual(sessions[0], { talker: 'wxid_a', name: '小王', last: '在吗', unread: 2, ts: 1768459200 })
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
