// Live RPC 的分发与错误契约（设计文档 §8：侧车信封原样上抛，不吞成空结果）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { createLiveRpc, MAX_BODY_BYTES } from '../../lib/live/rpc.js'
import { cacheKeyOf, mediaRoot, talkerDir } from '../../lib/live/media.js'
import { SidecarError } from '../../lib/sidecar.js'
import { PAGES } from '../../lib/live/pages.js'
import { liveExportRoot } from '../../lib/live/paths.js'

/** `PAGES` 里第一个顶页面：缺省打开的那一页。 */
function firstTopPage() {
  return [...PAGES].filter((page) => page.zone === 'top').sort((a, b) => a.order - b.order)[0].id
}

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

test('抛异常路径（ERROR: 形态）也还原出 error_code 和非空 stage', async () => {
  // 这才是大多数失败的真实形态：工具抛异常 → sidecar.py 走 app.format_tool_error(e)
  // → "ERROR: {类型名}: {detail}"。第一版只认纯 JSON，这条路径全丢码。
  const rpc = createLiveRpc({ log: () => {} })
  rpc.handlers.raises = async () => {
    throw new SidecarError('ERROR: EnvError: 环境前置检查未通过：微信未运行', { code: 'tool_error' })
  }
  const payload = await callWith(rpc, request({ op: 'raises' }))
  assert.equal(payload.ok, false)
  assert.equal(payload.error_code, 'env_not_ready')
  assert.ok(payload.stage && payload.stage.length > 0, 'stage 必须非空')
  assert.equal(payload.stage, 'env')
  assert.equal(payload.detail, '环境前置检查未通过：微信未运行')
})

test('认不出的 ERROR: 形态：internal_error 且原文保留在 detail', async () => {
  const rpc = createLiveRpc({ log: () => {} })
  const text = 'ERROR: KeyError: 某个完全没见过的内部结构'
  rpc.handlers.unknownShape = async () => {
    throw new SidecarError(text, { code: 'tool_error' })
  }
  const payload = await callWith(rpc, request({ op: 'unknownShape' }))
  assert.equal(payload.ok, false)
  assert.equal(payload.error_code, 'internal_error')
  assert.equal(payload.stage, 'internal')
  assert.equal(payload.detail, '某个完全没见过的内部结构')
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

test('handler 返回信封形状时会被再包一层——失败必须 throw', async () => {
  // 「只有一种 handler 形状」的运行时代价，钉死在这里：
  // 返回值永远是 data，哪怕它长得像信封。想透传错误就 throw（见上面的 SidecarError 用例）。
  const rpc = createLiveRpc({ log: () => {} })
  rpc.handlers.wrapped = async () => ({ ok: true, data: { x: 1 } })
  const payload = await callWith(rpc, request({ op: 'wrapped' }))
  assert.deepEqual(payload, { ok: true, data: { ok: true, data: { x: 1 } } })
})

test('请求体读到一半中断：报「读取中断」，不能说成版本不匹配', async () => {
  const rpc = createLiveRpc({ log: () => {} })
  const req = Readable.from([Buffer.from('{"op":"ping"}', 'utf8')])
  req.method = 'POST'
  req.headers = { 'content-type': 'application/json' }
  // 读完第一块后抛：模拟传输中断。
  req[Symbol.asyncIterator] = async function* () {
    yield Buffer.from('{"op":', 'utf8')
    throw new Error('ECONNRESET')
  }
  const payload = await callWith(rpc, req)
  assert.equal(payload.ok, false)
  assert.equal(payload.error_code, 'bad_args')
  assert.match(payload.detail, /请求体读取中断/)
  // 诊断误导的回归点：这句该是「未知的 op」，且带着「插件版本不匹配」的重试建议。
  assert.doesNotMatch(payload.detail, /未知的 op/)
  assert.doesNotMatch(String(payload.suggestion ?? ''), /版本/)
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

// ---------------------------------------------------------------------------
// ui.get / ui.set —— 「上次打开的是哪一页」。
//
// 页面状态（筛选、滚动位置）只留在内存，落盘的只有这一项（设计文档 §2.3）。
// 读写的是 `paths.js` 的 `liveUiFile()`；`DSH_PROFILE_DIR` 让测试落进临时目录。
// ---------------------------------------------------------------------------

/** 在临时 profile 目录里跑 `fn`，跑完删掉。 */
async function withProfile(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'live-ui-'))
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = dir
  try {
    return await fn({ dir, uiFile: join(dir, 'wechat-local', 'live-ui.json') })
  } finally {
    if (previous === undefined) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previous
    rmSync(dir, { recursive: true, force: true })
  }
}

test('ui.get 没写过时回到第一个顶页面', async () => {
  await withProfile(async () => {
    const rpc = createLiveRpc({ log: () => {} })
    const payload = await callWith(rpc, request({ op: 'ui.get' }))
    assert.deepEqual(payload, { ok: true, data: { page: firstTopPage() } })
    assert.ok(firstTopPage(), '缺省页必须就是 PAGES 里的第一个顶页面')
  })
})

test('ui.set 落盘，ui.get 读回同一页', async () => {
  await withProfile(async ({ uiFile }) => {
    const rpc = createLiveRpc({ log: () => {} })
    const saved = await callWith(rpc, request({ op: 'ui.set', args: { page: 'annual-report' } }))
    assert.deepEqual(saved, { ok: true, data: { page: 'annual-report' } })
    assert.ok(existsSync(uiFile), '必须真的写进 live-ui.json')
    assert.equal(JSON.parse(readFileSync(uiFile, 'utf8')).page, 'annual-report')
    // 新建一个实例再读：模拟「刷新页面」，证明不是内存里的状态。
    const again = createLiveRpc({ log: () => {} })
    assert.deepEqual(await callWith(again, request({ op: 'ui.get' })), {
      ok: true,
      data: { page: 'annual-report' },
    })
  })
})

test('ui.set 拒绝未知页面，且不覆盖已保存的页', async () => {
  await withProfile(async ({ uiFile }) => {
    const rpc = createLiveRpc({ log: () => {} })
    await callWith(rpc, request({ op: 'ui.set', args: { page: 'contacts' } }))
    const payload = await callWith(rpc, request({ op: 'ui.set', args: { page: '<script>' } }))
    assert.equal(payload.ok, false)
    assert.equal(payload.error_code, 'bad_args')
    assert.match(payload.detail, /<script>/)
    assert.equal(JSON.parse(readFileSync(uiFile, 'utf8')).page, 'contacts', '被拒绝的写入不得改动磁盘')
  })
})

test('ui.set 缺 page 参数回 bad_args（抛错，不是静默成功）', async () => {
  await withProfile(async () => {
    const rpc = createLiveRpc({ log: () => {} })
    for (const args of [undefined, {}, { page: '' }, { page: 42 }]) {
      const payload = await callWith(rpc, request({ op: 'ui.set', args }))
      assert.equal(payload.ok, false, `args=${JSON.stringify(args)} 应当失败`)
      assert.equal(payload.error_code, 'bad_args')
    }
  })
})

test('live-ui.json 写坏了：ui.get 回到缺省页，不抛错', async () => {
  await withProfile(async ({ uiFile }) => {
    mkdirSync(dirname(uiFile), { recursive: true })
    writeFileSync(uiFile, '{半截 json', 'utf8')
    const rpc = createLiveRpc({ log: () => {} })
    assert.deepEqual(await callWith(rpc, request({ op: 'ui.get' })), {
      ok: true,
      data: { page: firstTopPage() },
    })
  })
})

test('live-ui.json 里存的是已下线的页面：ui.get 回到缺省页', async () => {
  await withProfile(async ({ uiFile }) => {
    mkdirSync(dirname(uiFile), { recursive: true })
    writeFileSync(uiFile, JSON.stringify({ page: 'removed-page' }), 'utf8')
    const rpc = createLiveRpc({ log: () => {} })
    assert.deepEqual(await callWith(rpc, request({ op: 'ui.get' })), {
      ok: true,
      data: { page: firstTopPage() },
    })
  })
})

test('ui.set 的磁盘写失败要抛出去，不能假装存好了', async () => {
  await withProfile(async ({ dir }) => {
    // 用同名文件占住 `wechat-local` 这层目录：mkdir 会 ENOTDIR，写盘必然失败。
    writeFileSync(join(dir, 'wechat-local'), 'not a directory', 'utf8')
    const rpc = createLiveRpc({ log: () => {} })
    const payload = await callWith(rpc, request({ op: 'ui.set', args: { page: 'chat' } }))
    assert.equal(payload.ok, false)
    assert.ok(payload.detail, '失败原因要留在 detail 里，不能吞成空结果')
  })
})

// ---------------------------------------------------------------------------
// 聊天页的四个读 op：`sessions.list` / `history.read` / `search` / `unread.list`。
//
// 它们只是 `data.js` 的转接，钉两件事：**返回值就是 data**（不套信封），以及
// **侧车失败原样变成顶层信封**（`ok:false` + `error_code`），而不是一张空列表。
// ---------------------------------------------------------------------------

/** 一个只回文本块的假侧车；`tools[tool]` 决定返回什么。 */
function liveSidecar(tools) {
  return {
    async rawCall(tool) {
      const answer = tools[tool]
      if (answer instanceof Error) throw answer
      return [{ type: 'text', text: JSON.stringify(answer) }]
    },
  }
}

const ONE_MESSAGE = {
  time: '2026-01-15 20:00:00',
  ts: 1768478400,
  type: 1,
  text: '在吗',
  local_id: 1,
  talker: 'wxid_a',
  name: '小王',
  from_me: false,
  sender: '小王',
}

test('sessions.list / history.read / search / unread.list 把 data 原样交出去', async () => {
  const sidecar = liveSidecar({
    list_sessions: [{ talker: 'wxid_a', name: '小王', last: '在吗', unread: 1, ts: 1768478400 }],
    read_history: {
      talker: 'wxid_a',
      name: '小王',
      count: 1,
      messages: [ONE_MESSAGE],
      cursor: 1768478400,
      has_more: true,
    },
    search_messages: {
      keyword: '在吗',
      count: 1,
      offset: 0,
      limit: 50,
      scanned_per_talker: 3000,
      truncated: false,
      messages: [ONE_MESSAGE],
    },
    list_unread: { count: 1, sessions: [{ talker: 'wxid_a', name: '小王', last: '在吗', unread: 1 }] },
  })
  const rpc = createLiveRpc({ sidecar, log: () => {} })

  const sessions = await callWith(rpc, request({ op: 'sessions.list', args: { account: 'wxid_a' } }))
  assert.deepEqual(sessions, {
    ok: true,
    data: [{ talker: 'wxid_a', name: '小王', last: '在吗', unread: 1, ts: 1768478400 }],
  })

  const page = await callWith(rpc, request({
    op: 'history.read',
    args: { account: 'wxid_a', talker: 'wxid_a', beforeTs: 1768459300, limit: 20 },
  }))
  assert.equal(page.ok, true)
  assert.equal(page.data.messages.length, 1)
  assert.equal(page.data.messages[0].type, 'text')
  assert.equal(page.data.messages[0].fromMe, false)
  assert.equal(page.data.cursor, 1768478400)
  assert.equal(page.data.hasMore, true)

  const hits = await callWith(rpc, request({ op: 'search', args: { account: 'wxid_a', query: '在吗' } }))
  assert.equal(hits.ok, true)
  assert.equal(hits.data.count, 1)
  assert.equal(hits.data.messages[0].localId, 1)

  const unread = await callWith(rpc, request({ op: 'unread.list', args: { account: 'wxid_a' } }))
  assert.deepEqual(unread.data, [{ talker: 'wxid_a', name: '小王', last: '在吗', unread: 1, ts: 0 }])
})

test('读 op 的侧车失败还原成顶层信封，不是空列表', async () => {
  const rpc = createLiveRpc({
    sidecar: liveSidecar({ list_sessions: new SidecarError('ERROR: EnvError: 微信未运行', { code: 'tool_error' }) }),
    log: () => {},
  })
  const payload = await callWith(rpc, request({ op: 'sessions.list', args: { account: 'wxid_a' } }))
  assert.equal(payload.ok, false)
  assert.equal(payload.error_code, 'env_not_ready')
  assert.match(payload.detail, /微信未运行/)
  assert.ok(payload.stage, 'stage 必须非空，页面据此区分「环境」与「参数」')
})

test('缺 account 的读 op 是 bad_args（不悄悄读当前选中的号）', async () => {
  const rpc = createLiveRpc({ sidecar: liveSidecar({}), log: () => {} })
  const payload = await callWith(rpc, request({ op: 'history.read', args: { talker: 'wxid_a' } }))
  assert.equal(payload.ok, false)
  assert.equal(payload.error_code, 'bad_args')
  assert.match(payload.detail, /账号/)
})

// ---------------------------------------------------------------------------
// 通讯录：`contacts.list` 只是 `data.contacts()` 的转接。
//
// 钉三件事：每次读都带 `account` 打侧车（多开时不能读当前选中的号）、返回值就是 data、
// **侧车失败还原成顶层信封**（页面要显示「微信没运行」，不是「没有联系人」）。
// ---------------------------------------------------------------------------

const CONTACT_ROW = {
  talker: 'wxid_a',
  name: '小王',
  remark: '',
  alias: 'wang',
  type: 'friend',
  isFriend: true,
  deleted: false,
  basis: 'local_type=1',
  memberCount: null,
  memberCountKnown: null,
}

test('contacts.list 带 account 打 live_contacts，把归一后的载荷交出去', async () => {
  const sidecar = liveSidecar({
    live_contacts: {
      ok: true,
      account: 'wxid_me',
      self: { talker: 'wxid_me', name: '我' },
      contacts: [CONTACT_ROW, { ...CONTACT_ROW, talker: 'room@chatroom', name: '项目群', type: 'group', memberCount: 12, memberCountKnown: true }],
      counts: { friend: 1, group: 1, official: 0, former_friend: 0, blocked: 0 },
      total: 2,
      offset: 0,
      limit: 0,
    },
  })
  const seen = []
  const wrapped = {
    async rawCall(tool, args) {
      seen.push({ tool, args })
      return sidecar.rawCall(tool, args)
    },
  }
  const rpc = createLiveRpc({ sidecar: wrapped, log: () => {} })
  const payload = await callWith(rpc, request({ op: 'contacts.list', args: { account: 'wxid_me' } }))
  assert.equal(payload.ok, true)
  assert.equal(seen[0].tool, 'live_contacts')
  assert.equal(seen[0].args.account, 'wxid_me')
  assert.equal(payload.data.contacts.length, 2)
  assert.deepEqual(payload.data.counts, { friend: 1, group: 1, official: 0, former_friend: 0, blocked: 0 })
  assert.equal(payload.data.countsComplete, true, '侧车把五类都说全了')
})

test('contacts.list 的侧车失败还原成顶层信封，页面不会显示成「没有联系人」', async () => {
  const rpc = createLiveRpc({
    sidecar: liveSidecar({ live_contacts: new SidecarError('ERROR: EnvError: 环境前置检查未通过：微信未运行', { code: 'tool_error' }) }),
    log: () => {},
  })
  const payload = await callWith(rpc, request({ op: 'contacts.list', args: { account: 'wxid_me' } }))
  assert.equal(payload.ok, false)
  assert.equal(payload.error_code, 'env_not_ready')
  assert.match(payload.detail, /微信未运行/)
  assert.equal('contacts' in payload, false, '失败信封里没有 contacts：页面不可能把它当空列表')
})

test('contacts.list 缺 account 是 bad_args，且不打侧车', async () => {
  const calls = []
  const rpc = createLiveRpc({
    sidecar: { async rawCall(tool) { calls.push(tool); return [{ type: 'text', text: '{}' }] } },
    log: () => {},
  })
  const payload = await callWith(rpc, request({ op: 'contacts.list', args: {} }))
  assert.equal(payload.ok, false)
  assert.equal(payload.error_code, 'bad_args')
  assert.match(payload.detail, /账号/)
  assert.deepEqual(calls, [], '参数不对就不该惊动侧车')
})

// ---------------------------------------------------------------------------
// 资源浏览：`media.index` / `media.delete`
//
// 分发这一层只做转接，钉的是三件页面必须相信的事：
//   1. `since` / `until` 原样交给侧车（闭区间由 `time-range.js` 算，这里不加工）；
//   2. `total: null` **穿过信封时还是 null**（不能在外面被兜成 0）；
//   3. `media.delete` 只接受定位参数，请求里的 `file` / `path` 到不了侧车与磁盘。
// ---------------------------------------------------------------------------

const MEDIA_ITEM = {
  talker: 'wxid_a',
  localId: 7,
  time: 1_768_478_400,
  kind: 'image',
  md5: 'a'.repeat(32),
  file: 'deadbeef.dat',
  size: 2048,
  name: '小王',
}

test('media.index 把时间窗与 kind 原样交给 live_media_index', async () => {
  const seen = []
  const rpc = createLiveRpc({
    sidecar: {
      async rawCall(tool, args) {
        seen.push({ tool, args })
        return [{
          type: 'text',
          text: JSON.stringify({
            ok: true,
            items: [MEDIA_ITEM],
            total: 1,
            totalExact: true,
            offset: 0,
            limit: 200,
            truncated: false,
            truncatedTalkers: [],
            rescan: true,
            scanned: { tables_total: 1, tables_queried: 1, tables_failed: 0, rows: 1, images: 1, videos: 0, skipped: 0, unreadable: 0 },
          }),
        }]
      },
    },
    log: () => {},
  })
  const payload = await callWith(rpc, request({
    op: 'media.index',
    args: { account: 'wxid_me', kind: 'video', since: 1_768_454_400, until: 1_768_540_799, limit: 60, offset: 120 },
  }))
  assert.equal(payload.ok, true)
  assert.deepEqual(seen[0], {
    tool: 'live_media_index',
    args: { account: 'wxid_me', kind: 'video', since: 1_768_454_400, until: 1_768_540_799, limit: 60, offset: 120 },
  })
  assert.equal(payload.data.total, 1)
  assert.equal(payload.data.items[0].md5, 'a'.repeat(32))
})

test('media.index：total: null 穿过信封还是 null（不补成 0）', async () => {
  const rpc = createLiveRpc({
    sidecar: liveSidecar({
      live_media_index: {
        ok: true,
        items: [],
        total: null,
        totalExact: false,
        offset: 0,
        limit: 200,
        truncated: true,
        truncatedTalkers: ['room@chatroom'],
        rescan: false,
        scanned: { tables_total: 2, tables_queried: 1, tables_failed: 1, rows: 0, images: 0, videos: 0, skipped: 9, unreadable: 0 },
      },
    }),
    log: () => {},
  })
  const payload = await callWith(rpc, request({ op: 'media.index', args: { account: 'wxid_me' } }))
  assert.equal(payload.ok, true)
  assert.ok('total' in payload.data, 'total 键必须在')
  assert.equal(payload.data.total, null, '不完整就是 null，不能是 0')
  assert.deepEqual(payload.data.truncatedTalkers, ['room@chatroom'])
  assert.equal(payload.data.scanned.skipped, 9)
})

test('media.index 的侧车失败还原成顶层信封（不是「没有媒体」）', async () => {
  const rpc = createLiveRpc({
    sidecar: liveSidecar({ live_media_index: new SidecarError('ERROR: EnvError: 环境前置检查未通过：微信未运行', { code: 'tool_error' }) }),
    log: () => {},
  })
  const payload = await callWith(rpc, request({ op: 'media.index', args: { account: 'wxid_me' } }))
  assert.equal(payload.ok, false)
  assert.equal(payload.error_code, 'env_not_ready')
  assert.equal('items' in payload, false, '失败信封里没有 items：页面不可能把它当空结果')
})

test('media.index 参数不对是 bad_args，一个都不打侧车', async () => {
  const calls = []
  const rpc = createLiveRpc({
    sidecar: { async rawCall(tool) { calls.push(tool); return [{ type: 'text', text: '{}' }] } },
    log: () => {},
  })
  for (const args of [
    {},
    { account: 'wxid_me', kind: 'audio' },
    { account: 'wxid_me', since: 1.5 },
  ]) {
    const payload = await callWith(rpc, request({ op: 'media.index', args }))
    assert.equal(payload.ok, false)
    assert.equal(payload.error_code, 'bad_args', `${JSON.stringify(args)} 应当是 bad_args`)
  }
  assert.deepEqual(calls, [])
})

test('media.delete 只转定位参数：请求里的 file / path 到不了侧车与磁盘', async () => {
  const seen = []
  // 临时 profile：`liveCacheDir(account)` 落在它下面，删缓存不会碰用户真正的 `~/.dsh`。
  const profile = mkdtempSync(join(tmpdir(), 'wechat-live-rpc-delete-'))
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = profile
  try {
    const rpc = createLiveRpc({
      sidecar: { async rawCall() { seen.push('sidecar'); return [] } },
      log: () => {},
    })
    const payload = await callWith(rpc, request({
      op: 'media.delete',
      args: { account: 'wxid_me', talker: 'wxid_a', localId: 7, ts: 100, file: 'C:\\Windows\\win.ini', path: 'C:\\Windows\\win.ini' },
    }))
    assert.equal(payload.ok, true)
    assert.deepEqual(payload.data, { removed: false, bytes: 0, file: null }, '缓存里没有它：removed:false，不是失败')
    assert.deepEqual(seen, [], '删缓存不调侧车')
  } finally {
    if (previous === undefined) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previous
    rmSync(profile, { recursive: true, force: true })
  }
})

test('media.delete 把条目自己的 kind 转下去：视频条目删的是视频那份（复审 C3）', async () => {
  const profile = mkdtempSync(join(tmpdir(), 'wechat-live-rpc-kind-'))
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = profile
  try {
    // 真的放一份「视频缓存」在生产公式给出的位置：`mediaRoot(account)/<talker>-<哈希>/<key>.<ext>`。
    const dir = talkerDir(mediaRoot('wxid_me'), 'wxid_a')
    mkdirSync(dir, { recursive: true })
    const file = join(dir, `${cacheKeyOf({ talker: 'wxid_a', localId: 7, ts: 100, kind: 'video' })}.bin`)
    writeFileSync(file, Buffer.alloc(16, 1))
    const rpc = createLiveRpc({ sidecar: liveSidecar({}), log: () => {} })

    // 不带 kind：按图片找，找不到 —— `removed:false`（页面据此说「本来就没有」）。
    const withoutKind = await callWith(rpc, request({
      op: 'media.delete',
      args: { account: 'wxid_me', talker: 'wxid_a', localId: 7, ts: 100 },
    }))
    assert.deepEqual(withoutKind, { ok: true, data: { removed: false, bytes: 0, file: null } })
    assert.equal(existsSync(file), true)

    // 带 kind:'video'：转到了 `deleteMedia` 的参数里，真的删到了。
    const withKind = await callWith(rpc, request({
      op: 'media.delete',
      args: { account: 'wxid_me', talker: 'wxid_a', localId: 7, ts: 100, kind: 'video' },
    }))
    assert.equal(withKind.ok, true)
    assert.equal(withKind.data.removed, true, `视频那份没被删掉：${JSON.stringify(withKind)}`)
    assert.equal(existsSync(file), false)
  } finally {
    if (previous === undefined) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previous
    rmSync(profile, { recursive: true, force: true })
  }
})

test('media.delete 的 kind 不认识时是 bad_args（不悄悄当图片）', async () => {
  const rpc = createLiveRpc({ sidecar: liveSidecar({}), log: () => {} })
  const payload = await callWith(rpc, request({
    op: 'media.delete',
    args: { account: 'wxid_me', talker: 'wxid_a', localId: 7, ts: 100, kind: 'audio' },
  }))
  assert.equal(payload.ok, false)
  assert.equal(payload.error_code, 'bad_args')
  assert.match(payload.detail, /kind/)
})

test('media.delete 缺 talker / localId 是 bad_args（不是「删掉了」）', async () => {  const rpc = createLiveRpc({ sidecar: liveSidecar({}), log: () => {} })
  for (const args of [
    { account: 'wxid_me', localId: 7 },
    { account: 'wxid_me', talker: 'wxid_a' },
    { account: 'wxid_me', talker: 'wxid_a', localId: 0 },
  ]) {
    const payload = await callWith(rpc, request({ op: 'media.delete', args }))
    assert.equal(payload.ok, false, `${JSON.stringify(args)} 应当失败`)
    assert.equal(payload.error_code, 'bad_args')
  }
})

// ---------------------------------------------------------------------------
// 聊天分析：`analytics.get` / `analytics.refresh` / `analytics.exclude`
//
// 分发这一层要钉的是三件页面与评审都盯着的事：
//   1. `get` **不打侧车**（缓存就是「上次分析于 X」，它不会因为进页面而变成「刚才」）；
//   2. `refresh` / `exclude` 真的把时间窗与**排除表**交给 `live_stats`，并把侧车给的
//      按会话拆分（`exclusions`）真的扣到数字里——排除之后总数变小；
//   3. 缓存落在 `<profile>/wechat-local/live-cache/<账号>/analytics.json`，
//      再 `get` 回来是同一份；侧车失败仍是顶层信封，不会变成「这段时间没有消息」。
// ---------------------------------------------------------------------------

/** 侧车 `live_stats` 的一份返回（`exclude: ['gh_promo']` 时带按会话的拆分）。 */
function statsPayload(overrides = {}) {
  return {
    ok: true,
    account: 'wxid_me',
    total: 100,
    totalExact: true,
    truncated: false,
    truncatedTalkers: [],
    mine: 40,
    theirs: 55,
    system: 5,
    sessions: 3,
    byType: { 1: 60, 49: 20, 3: 20 },
    byDay: { '2026-11-27': 40, '2026-11-28': 60 },
    byHour: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 60, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 40, 0, 0],
    byWeekday: [100, 0, 0, 0, 0, 0, 0],
    topContacts: [
      { talker: 'wxid_a', name: '小王', count: 60 },
      { talker: 'gh_promo', name: '某某号', count: 40 },
    ],
    exclusions: {},
    scanned: { tables_total: 3, tables_queried: 3, tables_failed: 0, rows: 100 },
    ...overrides,
  }
}

/** 那一家的真实贡献（`live_stats` 的 `exclusions[<talker>]`）。 */
const PROMO_DETAIL = {
  count: 40,
  mine: 0,
  theirs: 40,
  system: 0,
  byType: { 49: 20, 1: 20 },
  byDay: { '2026-11-28': 30, '2026-11-27': 10 },
  byHour: Object.assign(Array(24).fill(0), { 10: 20, 21: 20 }),
  byWeekday: [40, 0, 0, 0, 0, 0, 0],
}

/** 一个用临时 profile 起的分发器（缓存落在临时目录里，不碰用户真正的 `~/.dsh`）。 */
function analyticsRpc(tools, profile) {
  const calls = []
  const rpc = createLiveRpc({
    sidecar: {
      async rawCall(tool, args) {
        calls.push({ tool, args })
        const answer = tools[tool]
        if (answer instanceof Error) throw answer
        return [{ type: 'text', text: JSON.stringify(answer) }]
      },
    },
    log: () => {},
  })
  return { rpc, calls, profile }
}

test('analytics.get 只读缓存、不打侧车（没有缓存就是 null）', async () => {
  await withProfile(async () => {
    const { rpc, calls } = analyticsRpc({ live_stats: statsPayload() })
    const payload = await callWith(rpc, request({ op: 'analytics.get', args: { account: 'wxid_me' } }))
    assert.equal(payload.ok, true)
    assert.equal(payload.data.cached, null, '第一次进来没有「上次分析」')
    assert.deepEqual(calls, [], '读缓存不该惊动侧车：否则「上次分析于 X」永远等于「刚才」')
  })
})

test('超长的自定义范围在 Host 这边也被拒：绕过页面也扫不了十一年（终审 C6）', async () => {
  await withProfile(async () => {
    const { rpc, calls } = analyticsRpc({ live_stats: statsPayload() })
    // 页面上 `resolveRange('custom')` 已经拦过一次；这里模拟**绕过页面**的调用（脚本、以后的新
    // 页面）：直接把 2015 → 2025 的 range 塞进 `analytics.refresh`。
    const payload = await callWith(rpc, request({
      op: 'analytics.refresh',
      args: {
        account: 'wxid_me',
        since: 1_420_070_400,
        until: 1_766_284_799,
        range: { start: 1_420_070_400, end: 1_766_284_799, preset: 'custom', startDay: '2015-01-01', endDay: '2025-12-31', days: 4018 },
      },
    }))
    assert.equal(payload.ok, false, `十一年必须被拒：${JSON.stringify(payload).slice(0, 200)}`)
    assert.equal(payload.error_code, 'bad_args')
    assert.match(payload.detail, /4018 天/u)
    assert.match(payload.detail, /400 天的上限/u)
    assert.match(String(payload.suggestion), /会话表/u, '要说出为什么（会去扫每一张会话表）')
    assert.deepEqual(calls, [], '被拒的请求**一次侧车都不打**（不然还是那个十分钟）')
  })
})

test('边界的 400 天在 Host 这边照样放行（别把护栏设成「什么都拒」）', async () => {
  await withProfile(async () => {
    const { rpc, calls } = analyticsRpc({ live_stats: statsPayload() })
    const payload = await callWith(rpc, request({
      op: 'analytics.refresh',
      args: {
        account: 'wxid_me',
        since: 1_735_689_600,
        until: 1_770_000_000,
        range: { start: 1_735_689_600, end: 1_770_000_000, preset: 'custom', startDay: '2025-01-01', endDay: '2026-02-04', days: 400 },
      },
    }))
    assert.equal(payload.ok, true, JSON.stringify(payload).slice(0, 300))
    assert.equal(calls.length, 1, '400 天内照常扫一次')
  })
})

test('analytics.refresh 把时间窗交给 live_stats，并把结果落成 analytics.json', async () => {
  await withProfile(async ({ dir: profile }) => {
    const { rpc, calls } = analyticsRpc({ live_stats: statsPayload() })
    const range = { start: 1_764_201_600, end: 1_764_806_399, preset: '7d', startDay: '2026-11-22', endDay: '2026-11-28', days: 7 }
    const payload = await callWith(rpc, request({
      op: 'analytics.refresh',
      args: { account: 'wxid_me', since: range.start, until: range.end, range },
    }))
    assert.equal(payload.ok, true, JSON.stringify(payload))
    assert.equal(calls[0].tool, 'live_stats')
    assert.equal(calls[0].args.account, 'wxid_me')
    assert.equal(calls[0].args.since, range.start, '闭区间的两端原样交给侧车')
    assert.equal(calls[0].args.until, range.end)
    assert.equal('exclude' in calls[0].args, false, '没有排除时不该带这个键')
    assert.equal(payload.data.stats.total, 100)
    assert.equal(payload.data.completeness.complete, true)
    assert.equal(payload.data.range.preset, '7d')

    // 落盘：`<profile>/wechat-local/live-cache/<账号>/analytics.json`
    const file = join(profile, 'wechat-local', 'live-cache', 'wxid_me', 'analytics.json')
    assert.equal(existsSync(file), true, `缓存没落盘：${file}`)
    const stored = JSON.parse(readFileSync(file, 'utf8'))
    assert.equal(stored.value.stats.total, 100)
    assert.equal(stored.value.range.preset, '7d')

    // 再进页面：`get` 读回来的就是刚才那一份（同样不打侧车）。
    const before = calls.length
    const again = await callWith(rpc, request({ op: 'analytics.get', args: { account: 'wxid_me' } }))
    assert.equal(again.ok, true)
    assert.equal(again.data.cached.stats.total, 100)
    assert.equal(again.data.cached.range.preset, '7d')
    assert.equal(calls.length, before, 'get 仍然不惊动侧车')
  })
})

test('analytics.exclude：排除表交给侧车，总账真的变小（不是只把那一行藏起来）', async () => {
  await withProfile(async () => {
    const { rpc, calls } = analyticsRpc({
      live_stats: statsPayload({ exclusions: { 'gh_promo': PROMO_DETAIL } }),
    })
    const payload = await callWith(rpc, request({
      op: 'analytics.exclude',
      args: {
        account: 'wxid_me',
        since: 1_764_201_600,
        until: 1_764_806_399,
        excluded: ['gh_promo'],
        range: { start: 1_764_201_600, end: 1_764_806_399, preset: '7d', startDay: '2026-11-22', endDay: '2026-11-28', days: 7 },
      },
    }))
    assert.equal(payload.ok, true, JSON.stringify(payload))
    assert.deepEqual(calls[0].args.exclude, ['gh_promo'], '排除表要一起交给侧车（它才拆得出那一家贡献多少）')
    const data = payload.data
    assert.deepEqual(data.excluded, ['gh_promo'])
    assert.equal(data.stats.total, 60, '100 - 40：总数必须变小')
    assert.equal(data.stats.theirs, 15, '55 - 40')
    assert.equal(data.stats.mine, 40, '那一家没有我发的消息')
    assert.equal(data.stats.topContacts.find((row) => row.talker === 'gh_promo'), undefined)
    assert.deepEqual(data.stats.byDay, [{ day: '2026-11-27', count: 30 }, { day: '2026-11-28', count: 30 }], '两天各扣掉它在那天说的条数（11-28 剩 60-30）')
    assert.equal(data.completeness.complete, true)
  })
})

test('analytics.exclude 不给 excluded 是 bad_args（不悄悄当成「清空」）', async () => {
  await withProfile(async () => {
    const { rpc, calls } = analyticsRpc({ live_stats: statsPayload() })
    const payload = await callWith(rpc, request({ op: 'analytics.exclude', args: { account: 'wxid_me' } }))
    assert.equal(payload.ok, false)
    assert.equal(payload.error_code, 'bad_args')
    assert.match(payload.detail, /excluded/)
    assert.deepEqual(calls, [], '参数不对就不该惊动侧车')
  })
})

test('analytics 的侧车失败还原成顶层信封（不是「这段时间没有消息」）', async () => {
  await withProfile(async () => {
    const { rpc } = analyticsRpc({
      live_stats: new SidecarError('ERROR: EnvError: 环境前置检查未通过：微信未运行', { code: 'tool_error' }),
    })
    const payload = await callWith(rpc, request({
      op: 'analytics.refresh',
      args: { account: 'wxid_me' },
    }))
    assert.equal(payload.ok, false)
    assert.equal(payload.error_code, 'env_not_ready')
    assert.equal('stats' in payload, false, '失败信封里没有 stats：页面不可能把它当空结果')
  })
})

test('analytics.refresh 的不完整扫描穿过信封仍然是 total: null', async () => {
  await withProfile(async () => {
    const { rpc } = analyticsRpc({
      live_stats: statsPayload({ total: null, totalExact: false, truncated: true, truncatedTalkers: ['room@chatroom'] }),
    })
    const payload = await callWith(rpc, request({ op: 'analytics.refresh', args: { account: 'wxid_me' } }))
    assert.equal(payload.ok, true)
    assert.equal(payload.data.stats.total, null, '不完整就是 null，不能是 0')
    assert.equal(payload.data.completeness.complete, false)
    assert.match(payload.data.completeness.note, /没有算全|没扫全|读不了/u)
  })
})

// ---------------------------------------------------------------------------
// 年度报告：`reports.years` / `reports.annual` / `reports.dual` + 导出落盘 `export.save`
//
// 分发这一层要钉的是四件页面必须相信的事：
//   1. **年份表能只读缓存**（`refresh: false` 时一个请求都不打侧车）：选择器进来先给缓存；
//      扫完之后**落盘**，下次进页面还是它；
//   2. `annual` / `dual` 只把**年份**交给侧车，**年界由 Host 自己算**（页面传秒数就会有
//      两处年界，跨年那条消息迟早落错一年）；
//   3. `total: null` 穿过信封还是 null（不完整永远不完整）；
//   4. `export.save` 的落点**只**由 `paths.js` 的 `liveExportRoot()` 决定，传进来的
//      `../` / 盘符 / 保留名都只会变成文件名的一部分。
// ---------------------------------------------------------------------------

/** 侧车 `live_reports(years)` 的一份返回。 */
function yearsPayload(overrides = {}) {
  return {
    ok: true,
    account: 'wxid_me',
    years: [{ year: 2024, count: 120 }, { year: 2025, count: 34 }],
    scanned: { tables_total: 2, tables_queried: 2, tables_failed: 0 },
    generatedAt: 1_768_478_400,
    ...overrides,
  }
}

/** 侧车 `live_reports(annual)` 的一份返回（合计自洽）。 */
function annualPayload(overrides = {}) {
  return {
    ok: true,
    account: 'wxid_me',
    year: 2025,
    since: 1_735_660_800,
    until: 1_767_196_799,
    total: 39,
    totalExact: true,
    truncated: false,
    truncatedTalkers: [],
    scanned: { tables_total: 2, tables_queried: 2, tables_failed: 0, rows: 39 },
    mine: 20,
    theirs: 18,
    system: 1,
    sessions: 2,
    byType: { 1: 39 },
    byDay: { '2025-03-08': 21, '2025-01-01': 18 },
    byHour: Object.assign(Array(24).fill(0), { 21: 39 }),
    byWeekday: [0, 0, 0, 0, 0, 39, 0],
    topContacts: [{ talker: 'wxid_b', name: '小李', count: 3 }, { talker: 'wxid_a', name: '小王', count: 36 }],
    topContactsPartial: false,
    topWords: [{ word: '天气', mine: 9, theirs: 7, total: 16 }],
    wordsPartial: false,
    longestStreak: { days: 2, from: '2025-03-08', to: '2025-03-09' },
    textSkipped: 0,
    generatedAt: 1_768_478_400,
    ...overrides,
  }
}

test('reports.years：refresh:false 只读缓存、一个请求都不打侧车；扫过的那一份落成 reports-years.json', async () => {
  await withProfile(async ({ dir: profile }) => {
    const { rpc, calls } = analyticsRpc({ live_reports: yearsPayload() })
    const cold = await callWith(rpc, request({ op: 'reports.years', args: { account: 'wxid_me', refresh: false } }))
    assert.equal(cold.ok, true)
    assert.deepEqual(cold.data.rows, [], '第一次进来还没有缓存：空表，不是「0 条」')
    assert.deepEqual(calls, [], '只读缓存时不惊动侧车')

    const warm = await callWith(rpc, request({ op: 'reports.years', args: { account: 'wxid_me' } }))
    assert.equal(warm.ok, true, JSON.stringify(warm))
    assert.deepEqual(warm.data.rows, [{ year: 2024, count: 120 }, { year: 2025, count: 34 }])
    assert.equal(calls[0].tool, 'live_reports')
    assert.equal(calls[0].args.action, 'years')
    assert.equal(calls[0].args.account, 'wxid_me')

    const file = join(profile, 'wechat-local', 'live-cache', 'wxid_me', 'reports-years.json')
    assert.equal(existsSync(file), true, `年份表没落盘：${file}`)
    const cached = await callWith(rpc, request({ op: 'reports.years', args: { account: 'wxid_me', refresh: false } }))
    assert.deepEqual(cached.data.rows, warm.data.rows, '缓存里就是刚才那一份')
    assert.equal(cached.data.cached, true)
    assert.equal(calls.length, 1, '读缓存仍然不惊动侧车')
  })
})

test('reports.annual：只把年份交给侧车，年界由 Host 算（页面不传秒数）', async () => {
  await withProfile(async () => {
    const { rpc, calls } = analyticsRpc({ live_reports: annualPayload() })
    const payload = await callWith(rpc, request({
      op: 'reports.annual',
      // 页面**故意**多传了 since / until：Host 不认它们，只认年份。
      args: { account: 'wxid_me', year: 2025, since: 1, until: 2 },
    }))
    assert.equal(payload.ok, true, JSON.stringify(payload))
    assert.deepEqual(calls[0].args, { action: 'annual', year: 2025, account: 'wxid_me' },
      '交给侧车的只有 action / year / account：年界不在这一层拼')
    // 交回来的年界是 Host 算的那一份（上海、闭区间），且与 `yearRange` 一致。
    assert.equal(payload.data.range.endDay, '2025-12-31')
    assert.equal(payload.data.byDay[0].day, '2025-01-01', '每日数归一成 [{day,count}] 并按日期升序')
    assert.equal(payload.data.topContacts[0].talker, 'wxid_a', '排行按条数降序')
    assert.equal(payload.data.longestStreak.days, 2)
  })
})

test('reports.annual：不完整时 total 是 null（不补成 0），truncatedTalkers 点名', async () => {
  await withProfile(async () => {
    const { rpc } = analyticsRpc({
      live_reports: annualPayload({ total: null, totalExact: false, truncated: true, truncatedTalkers: ['room@chatroom'] }),
    })
    const payload = await callWith(rpc, request({ op: 'reports.annual', args: { account: 'wxid_me', year: 2025 } }))
    assert.equal(payload.ok, true)
    assert.ok('total' in payload.data, 'total 键必须在')
    assert.equal(payload.data.total, null, '不完整就是 null，不能是 0')
    assert.equal(payload.data.totalExact, false)
    assert.deepEqual(payload.data.truncatedTalkers, ['room@chatroom'])
  })
})

test('reports.dual：talker 必填、原样交给侧车；两个数各自交出来', async () => {
  await withProfile(async () => {
    const { rpc, calls } = analyticsRpc({
      live_reports: {
        ok: true, account: 'wxid_me', year: 2025, talker: 'wxid_a', name: '小王', isGroup: false,
        since: 1_735_660_800, until: 1_767_196_799, total: 33, totalExact: true,
        truncated: false, truncatedTalkers: [],
        scanned: { tables_total: 1, tables_queried: 1, tables_failed: 0, rows: 33 },
        aCount: 20, bCount: 13,
        byDay: { '2025-03-08': 9 }, byHour: Array(24).fill(0),
        commonWords: [{ word: '天气', mine: 9, theirs: 7, total: 16 }],
        wordsPartial: false,
        longestStreak: { days: 1, from: '2025-03-08', to: '2025-03-08' },
        textSkipped: 0,
      },
    })
    const ok = await callWith(rpc, request({ op: 'reports.dual', args: { account: 'wxid_me', year: 2025, talker: 'wxid_a' } }))
    assert.equal(ok.ok, true, JSON.stringify(ok))
    assert.deepEqual(calls[0].args, { action: 'dual', year: 2025, talker: 'wxid_a', account: 'wxid_me' })
    assert.equal(ok.data.aCount, 20)
    assert.equal(ok.data.bCount, 13)
    assert.equal(ok.data.name, '小王')

    // 不给 talker：bad_args，**不**惊动侧车，也**不**猜「和谁比」。
    const before = calls.length
    for (const args of [{ account: 'wxid_me', year: 2025 }, { account: 'wxid_me', year: 2025, talker: '  ' }]) {
      const bad = await callWith(rpc, request({ op: 'reports.dual', args }))
      assert.equal(bad.ok, false, `${JSON.stringify(args)} 应当失败`)
      assert.equal(bad.error_code, 'bad_args')
      assert.match(bad.detail, /talker|选一个人/u)
    }
    assert.equal(calls.length, before, '参数不对就不该惊动侧车')
  })
})

test('reports.*：year 认不出是 bad_args（不悄悄给一个别的年份），缺 account 也是', async () => {
  await withProfile(async () => {
    const { rpc, calls } = analyticsRpc({ live_reports: annualPayload() })
    for (const year of [undefined, '2025', 2025.5, 1800, 3000]) {
      const payload = await callWith(rpc, request({ op: 'reports.annual', args: { account: 'wxid_me', year } }))
      assert.equal(payload.ok, false, `year=${String(year)} 应当失败`)
      assert.equal(payload.error_code, 'bad_args')
    }
    for (const op of ['reports.years', 'reports.annual', 'reports.dual']) {
      const payload = await callWith(rpc, request({ op, args: { year: 2025, talker: 'wxid_a' } }))
      assert.equal(payload.ok, false, `${op} 没有账号应当失败`)
      assert.equal(payload.error_code, 'bad_args')
    }
    assert.deepEqual(calls, [], '参数不对就不该惊动侧车')
  })
})

test('reports 的侧车失败还原成顶层信封（不是「这一年没有消息」）', async () => {
  await withProfile(async () => {
    const { rpc } = analyticsRpc({
      live_reports: new SidecarError('ERROR: EnvError: 环境前置检查未通过：微信未运行', { code: 'tool_error' }),
    })
    const payload = await callWith(rpc, request({ op: 'reports.annual', args: { account: 'wxid_me', year: 2025 } }))
    assert.equal(payload.ok, false)
    assert.equal(payload.error_code, 'env_not_ready')
    assert.equal('byDay' in payload, false, '失败信封里没有数字：页面不可能把它当「这一年没有消息」')
  })
})

test('export.save：落在 liveExportRoot()，名字里的 ../ 与盘符都只变成文件名的一部分', async () => {
  // 落点由 `paths.js` 定（Task 14 定稿为 `~/Documents/微信 Live/`），这里**只调那个函数**：
  // 目录跟着它走，不再跟着 `DSH_PROFILE_DIR` 走（那是 profile 里的中间状态）。
  const root = liveExportRoot()
  const before = existsSync(root)
  // 只清掉**这一次**会写的那几个文件：根目录里可能已经有用户真导出的东西，不整个删。
  const files = ['2025-和小李.png']
  try {
    const { rpc } = analyticsRpc({})
    const data = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]).toString('base64')
    const payload = await callWith(rpc, request({
      op: 'export.save',
      args: { account: 'wxid_me', name: '../../etc/2025-和小李.png', data },
    }))
    assert.equal(payload.ok, true, JSON.stringify(payload))
    assert.equal(payload.data.fileName, '2025-和小李.png', '中文名要保得住')
    assert.equal(payload.data.path, join(root, '2025-和小李.png'), '落点只能来自 liveExportRoot()')
    assert.equal(dirname(payload.data.path), root, '就是导出根那一层')
    assert.equal(payload.data.bytes, 7)
    assert.deepEqual([...readFileSync(payload.data.path)], [0x89, 0x50, 0x4e, 0x47, 1, 2, 3], '写进去的就是那些字节')
    assert.equal(existsSync(join(root, '..', '..', 'etc', '2025-和小李.png')), false, '不许逃出导出目录')
  } finally {
    for (const file of files) rmSync(join(root, file), { force: true })
    if (!before) rmSync(root, { recursive: true, force: true })
  }
})

test('export.start：时间范围原样交到任务中心（页面选了「今天」就必须真的只导今天）', async () => {
  // 交接层最容易丢东西：页面发了 `since/until`，`rpc.js` 不往 `start()` 里传，Host 就按
  // 「全部历史」导——文件是真的、量磁盘全过、任务报 done，只是不是用户要的那一份。
  const seen = []
  const { rpc } = analyticsRpc({})
  rpc.setExport({
    start: (account, options) => {
      seen.push({ account, options })
      return 'export-1'
    },
  })
  const payload = await callWith(rpc, request({
    op: 'export.start',
    args: {
      account: 'wxid_me',
      talkers: ['wxid_a'],
      format: 'md',
      since: 1_700_000_000,
      until: 1_700_863_999,
    },
  }))
  assert.equal(payload.ok, true, JSON.stringify(payload))
  assert.equal(seen.length, 1)
  assert.equal(seen[0].options.since, 1_700_000_000, 'since 不许在路上丢掉')
  assert.equal(seen[0].options.until, 1_700_863_999, 'until 不许在路上丢掉')
  // 没给范围时也原样是 undefined（不自己编一个「全部历史」的哨兵值）
  await callWith(rpc, request({ op: 'export.start', args: { account: 'wxid_me', talkers: ['wxid_a'], format: 'md' } }))
  assert.equal(seen[1].options.since, undefined)
  assert.equal(seen[1].options.until, undefined)
})

test('export.save：空的 / 认不出的数据与缺账号都是 bad_args（不写一个空文件）', async () => {
  {
    const { rpc } = analyticsRpc({})
    const root = liveExportRoot()
    const cases = [
      [{ account: 'wxid_me', name: 'a.png', data: '' }, /空/],
      [{ account: 'wxid_me', name: 'a.png' }, /认不出|base64/],
      [{ account: 'wxid_me', name: 'a.png', data: '不是 base64 !!' }, /base64/],
      [{ account: '', name: 'a.png', data: 'AAAA' }, /账号/],
    ]
    for (const [args, pattern] of cases) {
      const payload = await callWith(rpc, request({ op: 'export.save', args }))
      assert.equal(payload.ok, false, `${JSON.stringify(args)} 应当失败`)
      assert.equal(payload.error_code, 'bad_args')
      assert.match(payload.detail, pattern)
    }
    assert.equal(existsSync(join(root, 'a.png')), false, '失败时连一个文件都不该留下')
  }
})

// ---------------------------------------------------------------------------
// 我的足迹：`footprint.get`
//
// 分发这一层要钉的是判官盯着的那几条：
//   1. 真的到侧车（`live_footprint`），闭区间两端原样交下去，账号必须指名；
//   2. **失败必须抛**（侧车信封还原成顶层 `error_code`）——handler 绝不回一个
//      `{ok:false}` 当 data（那会让页面把「扫不了」画成「这段时间你一条也没发」）；
//   3. `total: null` 穿过信封还是 `null`（不补成 0），且补成连续自然日**按上海**算；
//   4. 侧车没就绪时是 `internal_error` + 一句「怎么办」，不是空足迹。
// ---------------------------------------------------------------------------

/** 侧车 `live_footprint` 的一份返回（数字自洽：每日合计 = 总数）。 */
function footprintPayload(overrides = {}) {
  return {
    ok: true,
    account: 'wxid_me',
    since: 1_795_622_400,
    until: 1_795_878_000,
    total: 7,
    totalExact: true,
    truncated: false,
    truncatedTalkers: [],
    scanned: { tables_total: 3, tables_queried: 3, tables_failed: 0, rows: 9 },
    byDay: { '2026-11-26': 2, '2026-11-28': 1 },
    byHour: Object.assign(Array(24).fill(0), { 9: 2, 11: 1 }),
    byTalker: [
      { talker: '123@chatroom', name: '项目群', count: 4 },
      { talker: 'wxid_a', name: '小李', count: 3 },
    ],
    talkersPartial: false,
    mentions: { '2026-11-26': 2, '2026-11-28': 1 },
    atAll: { '2026-11-28': 1 },
    textSkipped: 0,
    generatedAt: 1_795_878_400,
    ...overrides,
  }
}

test('footprint.get 带 account 与闭区间打 live_footprint，把归一后的足迹交出去', async () => {
  const { rpc, calls } = analyticsRpc({ live_footprint: footprintPayload() })
  const payload = await callWith(rpc, request({
    op: 'footprint.get',
    args: { account: 'wxid_me', since: 1_795_622_400, until: 1_795_878_000, range: { preset: '7d' } },
  }))
  assert.equal(payload.ok, true, JSON.stringify(payload))
  assert.equal(calls.length, 1, '一次请求只打一次侧车')
  assert.equal(calls[0].tool, 'live_footprint')
  assert.equal(calls[0].args.account, 'wxid_me')
  assert.equal(calls[0].args.since, 1_795_622_400, '闭区间的开始原样交下去')
  assert.equal(calls[0].args.until, 1_795_878_000, '闭区间的结束原样交下去')
  assert.equal('range' in calls[0].args, false, 'range 只是回显用的，不进侧车参数')
  assert.equal('exclude' in calls[0].args, false)
  const data = payload.data
  assert.equal(data.total, 7)
  assert.equal(data.totalExact, true)
  assert.equal(data.completeness.complete, true)
  assert.deepEqual(data.byTalker.map((row) => row.talker), ['123@chatroom', 'wxid_a'], '按条数降序')
  // 补成连续自然日：11-27 那天没有我的消息，但**那一天要在**（真 0，不是缺口）。
  assert.deepEqual(data.byDay.map((row) => [row.day, row.count]), [
    ['2026-11-26', 2],
    ['2026-11-27', 0],
    ['2026-11-28', 1],
  ])
})

test('footprint.get：侧车失败还原成顶层信封（不是「这段时间你一条也没发」）', async () => {
  const { rpc } = analyticsRpc({
    live_footprint: new SidecarError('ERROR: EnvError: 环境前置检查未通过：微信未运行', { code: 'tool_error' }),
  })
  const payload = await callWith(rpc, request({ op: 'footprint.get', args: { account: 'wxid_me' } }))
  assert.equal(payload.ok, false)
  assert.equal(payload.error_code, 'env_not_ready')
  assert.equal('total' in payload, false, '失败信封里没有数字：页面不可能把它当空足迹')
  assert.equal('byDay' in payload, false)
})

test('footprint.get：handler 绝不回信封——侧车说 ok:false 时抛，不返回 data.ok=false', async () => {
  // `live_footprint` **成功**（侧车层 ok:true）但载荷本身是失败信封：那是认不出的形状。
  // 这一条钉的是「返回值就是 data」：真回一个 `{ok:false}` 当 data，页面会把它当空足迹画。
  const { rpc } = analyticsRpc({
    live_footprint: { ok: false, error_code: 'db_error', detail: '库打不开', suggestion: '重启微信' },
  })
  const payload = await callWith(rpc, request({ op: 'footprint.get', args: { account: 'wxid_me' } }))
  assert.equal(payload.ok, false, `失败要抛成顶层信封：${JSON.stringify(payload)}`)
  assert.equal(payload.error_code, 'db_error', '侧车的码原样带出来')
  assert.equal(payload.detail, '库打不开')
  assert.equal(payload.suggestion, '重启微信')
})

test('footprint.get：不完整穿过信封还是 total: null（不补成 0），点名撞上限的会话', async () => {
  const { rpc } = analyticsRpc({
    live_footprint: footprintPayload({
      total: null,
      totalExact: false,
      truncated: true,
      truncatedTalkers: ['123@chatroom'],
    }),
  })
  const payload = await callWith(rpc, request({ op: 'footprint.get', args: { account: 'wxid_me' } }))
  assert.equal(payload.ok, true)
  assert.ok('total' in payload.data, 'total 键必须在（null 也是一个答案）')
  assert.equal(payload.data.total, null, '不完整就是 null，不能是 0')
  assert.equal(payload.data.totalExact, false)
  assert.deepEqual(payload.data.truncatedTalkers, ['123@chatroom'])
  assert.equal(payload.data.completeness.complete, false)
  assert.match(payload.data.completeness.note, /项目群|123@chatroom|没数进来/u)
})

test('footprint.get 缺 account / 时间参数不合法是 bad_args，一个都不打侧车', async () => {
  const { rpc, calls } = analyticsRpc({ live_footprint: footprintPayload() })
  for (const args of [
    {},
    { account: '   ' },
    { account: 'wxid_me', since: 1.5 },
    { account: 'wxid_me', since: -1 },
    { account: 'wxid_me', since: 200, until: 100 },
  ]) {
    const payload = await callWith(rpc, request({ op: 'footprint.get', args }))
    assert.equal(payload.ok, false, `${JSON.stringify(args)} 应当失败`)
    assert.equal(payload.error_code, 'bad_args', `${JSON.stringify(args)} 应当是 bad_args`)
  }
  assert.deepEqual(calls, [], '参数不对就不该惊动侧车')
})

test('footprint.get：侧车没就绪时抛（不是空足迹），而且不会把「没就绪」缓存成永久失败', async () => {
  const rpc = createLiveRpc({ log: () => {} })
  const payload = await callWith(rpc, request({ op: 'footprint.get', args: { account: 'wxid_me' } }))
  assert.equal(payload.ok, false)
  assert.equal(payload.error_code, 'internal_error')
  assert.match(payload.detail, /侧车/u)
  // 同一个实例再来一次：仍然要尝试建门面（而不是记住「上次没有」就永久失败）。
  const again = await callWith(rpc, request({ op: 'footprint.get', args: { account: 'wxid_me' } }))
  assert.equal(again.error_code, 'internal_error')
})



