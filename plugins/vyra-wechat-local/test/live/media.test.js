// `lib/live/media.js` + `lib/live/media-route.js` —— 媒体字节服务。
//
// 这一层有四条不能越的线，每条都对应下面的一组用例：
//
//   1. **请求不能指定文件**：请求里只有 account / talker / localId / ts / kind，路径全由服务端拼。
//      `../`、反斜杠、驱动器盘符塞进 talker / account 之后，落盘的路径必须仍在媒体缓存根里；
//   2. **缓存命中不打侧车**：同一请求解析两次，侧车只被调一次；
//   3. **失败就是失败**：侧车的 `env_not_ready` 必须原样上抛，不许变成空文件或泛泛的 internal_error；
//   4. **Range 解析正确**：首段 / 中段 / 开区间 / 后缀 / 越界，逐条钉住。
//
// 外加路由层的状态码契约（400 / 404 / 409 / 416 / 206 / 304 / 503），用真实的 http 服务器跑一遍。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, relative } from 'node:path'
import { createServer } from 'node:http'
import {
  createMedia,
  insideMediaRoot,
  parseMediaQuery,
  parseRange,
  safeName,
  VIDEO_MISSING,
} from '../../lib/live/media.js'
import { createMediaRoute, statusOf } from '../../lib/live/media-route.js'
import { SidecarError } from '../../lib/sidecar.js'

// ---------------------------------------------------------------------------
// 夹具
// ---------------------------------------------------------------------------

/** 侧车 `handle_call` 成功时的形状：`[{ type: 'text', text: JSON.stringify(data) }]`。 */
function textBlock(value) {
  return [{ type: 'text', text: JSON.stringify(value) }]
}

/** 1×1 的 PNG（67 字节），用它当「解密出来的图」。 */
const PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)

/** 只记录调用的假侧车；`answers[tool](args)` 决定返回什么。 */
function fakeSidecar(answers = {}) {
  const calls = []
  return {
    calls,
    async rawCall(tool, args) {
      calls.push({ tool, args })
      const answer = answers[tool]
      if (typeof answer === 'function') return answer(args)
      if (answer instanceof Error) throw answer
      return answer ?? textBlock({ ok: false, error_code: 'bad_args', detail: `测试没有安排 ${tool}` })
    },
  }
}

/** 临时缓存根：`createMedia({ cache: { root } })` 用它代替 `~/.dsh/...`。 */
function tempRoot() {
  return mkdtempSync(join(tmpdir(), 'wechat-live-media-'))
}

const IMAGE_REQUEST = { account: 'wxid_me', talker: 'wxid_a', localId: 7, ts: 1_768_459_200, kind: 'image' }

/** 一次成功的取图。 */
function imageAnswer(extra = {}) {
  return () => textBlock({
    ok: true,
    talker: 'wxid_a',
    local_id: 7,
    source: 'bubble',
    mime: 'image/png',
    bytes: PNG_BYTES.length,
    data: PNG_BYTES.toString('base64'),
    ...extra,
  })
}

function setup(answers, { root = tempRoot() } = {}) {
  const sidecar = fakeSidecar(answers)
  const media = createMedia({ sidecar, cache: { root }, log: () => {} })
  return { sidecar, media, root }
}

/** 断言 `file` 在 `root` 里面（不是「看起来像」，而是 `relative` 之后不越界）。 */
function assertInside(root, file) {
  assert.ok(isAbsolute(file), `应当是绝对路径：${file}`)
  const rel = relative(root, file)
  // 按**段**判：中和后的名字可能以 `..` 开头（`../../etc/passwd` → `.._.._etc_passwd`），
  // 那仍然在根里面；真正跑出去时 `relative` 会给出 `..` 段或绝对路径。
  assert.ok(rel && !rel.split(/[\\/]/).includes('..') && !isAbsolute(rel), `路径跑出了缓存根：root=${root} file=${file}`)
  assert.ok(insideMediaRoot(root, file), `insideMediaRoot 也要认：${file}`)
}

// ---------------------------------------------------------------------------
// 1. 路径安全
// ---------------------------------------------------------------------------

test('safeName 只留白名单字符', () => {
  assert.equal(safeName('abc123'), 'abc123')
  // `../` 变成 `_`，剩下的 `..` 是字面的点号（不是父目录段）。
  assert.equal(safeName('../../etc/passwd'), '.._.._etc_passwd')
  assert.equal(safeName('a/b\\c'), 'a_b_c')
  assert.equal(safeName(''), '_')
  assert.equal(safeName('C:\\Windows\\win.ini'), 'C__Windows_win.ini')
  // 关键：结果里既没有分隔符，也没有能凑出 `..` 的连续点号之外的路径语义。
  for (const value of ['..', '../', '..\\', '%2e%2e/', 'wxid_a\u0000']) {
    const clean = safeName(value)
    assert.doesNotMatch(clean, /[\\/]/, `safeName(${JSON.stringify(value)}) 仍含分隔符：${clean}`)
  }
})

test('talker 带 ../ 或盘符时，落盘路径仍在媒体缓存根里', async () => {
  const evilTalkers = [
    '../../etc/passwd',
    '..\\..\\Windows\\System32',
    'C:\\Windows\\win.ini',
    'wxid_a/../../outside',
    '/etc/shadow',
  ]
  for (const talker of evilTalkers) {
    const { media, root, sidecar } = setup({ wechat_image_fetch: imageAnswer() })
    try {
      const resolved = await media.resolve({ ...IMAGE_REQUEST, talker })
      assertInside(root, resolved.file)
      // 而且文件真的被写出来了（不是「拒绝得连成功也一起吞掉」）。
      assert.ok(readdirSync(dirname(resolved.file)).length >= 1, '缓存文件应当写在 talker 子目录里')
      assert.equal(sidecar.calls.length, 1)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  }
})

test('account 带 ../ 时也不会跑出缓存根（生产根来自 liveCacheDir 的白名单规则）', async () => {
  // 生产路径下 `liveCacheDir(account)` 会把账号中和成一段；这里直接验证工厂在
  // 给了临时根时同样只把账号当「一段」用，不会因为账号里的斜杠而上跳。
  const { media, root } = setup({ wechat_image_fetch: imageAnswer() })
  try {
    const resolved = await media.resolve({ ...IMAGE_REQUEST, account: '../../other/account' })
    assertInside(root, resolved.file)
    assert.ok(resolved.file.startsWith(root), `${resolved.file} 应当以 ${root} 开头`)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('请求缺参数 / kind 不认识 / localId 不是正整数 → bad_args（不碰侧车、不碰磁盘）', () => {
  for (const bad of [
    { ...IMAGE_REQUEST, account: '' },
    { ...IMAGE_REQUEST, talker: '' },
    { ...IMAGE_REQUEST, kind: 'audio' },
    { ...IMAGE_REQUEST, localId: 0 },
    { ...IMAGE_REQUEST, localId: -3 },
    { ...IMAGE_REQUEST, localId: 'abc' },
    { ...IMAGE_REQUEST, ts: 1.9e12 },
  ]) {
    assert.throws(() => parseMediaQuery(bad), { code: 'bad_args' }, `应当拒绝 ${JSON.stringify(bad)}`)
  }
  const ok = parseMediaQuery({ ...IMAGE_REQUEST, localId: '7', ts: '1768459200' })
  assert.deepEqual(ok, IMAGE_REQUEST)
  assert.equal(statusOf('bad_args'), 400)
})

// ---------------------------------------------------------------------------
// 2. 缓存
// ---------------------------------------------------------------------------

test('同一请求解析两次只调一次侧车（第二次命中磁盘缓存）', async () => {
  const { media, root, sidecar } = setup({ wechat_image_fetch: imageAnswer() })
  try {
    const first = await media.resolve(IMAGE_REQUEST)
    const second = await media.resolve(IMAGE_REQUEST)
    assert.equal(sidecar.calls.filter((call) => call.tool === 'wechat_image_fetch').length, 1)
    assert.equal(first.file, second.file)
    assert.equal(second.size, PNG_BYTES.length)
    assert.equal(second.mime, 'image/png')
    assert.equal(second.etag, first.etag)
    assertInside(root, second.file)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('并发解析同一请求也只调一次侧车', async () => {
  let released
  const gate = new Promise((resolve) => { released = resolve })
  const { media, root, sidecar } = setup({
    wechat_image_fetch: async () => {
      await gate
      return textBlock({
        ok: true,
        mime: 'image/png',
        data: PNG_BYTES.toString('base64'),
      })
    },
  })
  try {
    const both = Promise.all([media.resolve(IMAGE_REQUEST), media.resolve(IMAGE_REQUEST)])
    released()
    const [a, b] = await both
    assert.equal(sidecar.calls.length, 1, `侧车被调了 ${sidecar.calls.length} 次：${JSON.stringify(sidecar.calls)}`)
    assert.equal(a.file, b.file)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('换了 ts / localId 就是另一条缓存（不会串图）', async () => {
  const { media, root } = setup({ wechat_image_fetch: imageAnswer() })
  try {
    const one = await media.resolve(IMAGE_REQUEST)
    const two = await media.resolve({ ...IMAGE_REQUEST, localId: 8 })
    assert.notEqual(one.file, two.file)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('0 字节的缓存文件当作没有，重新解密', async () => {
  const { media, root, sidecar } = setup({ wechat_image_fetch: imageAnswer() })
  try {
    const first = await media.resolve(IMAGE_REQUEST)
    writeFileSync(first.file, Buffer.alloc(0))
    const again = await media.resolve(IMAGE_REQUEST)
    assert.equal(sidecar.calls.length, 2, '0 字节缓存不能当成命中')
    assert.equal(again.size, PNG_BYTES.length)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

// ---------------------------------------------------------------------------
// 3. 失败
// ---------------------------------------------------------------------------

test('侧车 env_not_ready 原样上抛（不是 internal_error，也不是空文件）', async () => {
  const { media, root, sidecar } = setup({
    wechat_image_fetch: () => textBlock({
      ok: false,
      error_code: 'env_not_ready',
      detail: '图片 AES 密钥还没抓过：先在微信里点开一张图',
      suggestion: '运行 wechat-mcp.exe --image-key',
      stage: 'media',
    }),
  })
  try {
    await assert.rejects(media.resolve(IMAGE_REQUEST), (err) => {
      assert.equal(err.error_code, 'env_not_ready')
      assert.match(err.message, /图片 AES 密钥/u)
      return true
    })
    assert.equal(sidecar.calls.length, 1)
    // 失败**不能**留下任何缓存文件。
    let entries = []
    try {
      entries = readdirSync(join(root, 'media', 'wxid_a'))
    } catch {
      entries = []
    }
    assert.deepEqual(entries, [], `失败不该落盘，实际：${entries.join(', ')}`)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('侧车 image_missing / target_not_found / bad_args 的码都原样带出来', async () => {
  for (const code of ['image_missing', 'target_not_found', 'bad_args']) {
    const { media, root } = setup({
      wechat_image_fetch: () => textBlock({ ok: false, error_code: code, detail: `${code} 的原文` }),
    })
    try {
      await assert.rejects(media.resolve(IMAGE_REQUEST), (err) => {
        assert.equal(err.error_code, code)
        assert.equal(err.suggestion, undefined, '侧车没给 suggestion 时不要编一句')
        return true
      })
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  }
})

test('侧车回 ok:true 但 data 解出来是空 → image_missing（不返回空文件）', async () => {
  const { media, root } = setup({
    wechat_image_fetch: () => textBlock({ ok: true, mime: 'image/png', data: '' }),
  })
  try {
    await assert.rejects(media.resolve(IMAGE_REQUEST), { error_code: 'image_missing' })
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('侧车抛出来（不是返回信封）也不许变成空成功', async () => {
  const { media, root } = setup({
    wechat_image_fetch: () => { throw new SidecarError('侧车未运行', { code: 'not_running' }) },
  })
  try {
    await assert.rejects(media.resolve(IMAGE_REQUEST), (err) => {
      assert.equal(err.code, 'not_running')
      return true
    })
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

// ---------------------------------------------------------------------------
// 4. Range
// ---------------------------------------------------------------------------

test('parseRange：首段 / 中段 / 开区间 / 后缀 / 越界', () => {
  const size = 1000
  // 没有 Range、或写法不认识 → null（按规范忽略，回整份）
  assert.equal(parseRange(undefined, size), null)
  assert.equal(parseRange('', size), null)
  assert.equal(parseRange('items=0-1', size), null)
  assert.equal(parseRange('bytes=abc', size), null)
  assert.equal(parseRange('bytes=', size), null)
  assert.equal(parseRange('bytes=0-1,5-9', size), null, '多段不支持 → 忽略')
  // 首段
  assert.deepEqual(parseRange('bytes=0-99', size), { start: 0, end: 99 })
  // 中段
  assert.deepEqual(parseRange('bytes=100-199', size), { start: 100, end: 199 })
  // 开区间：到最后
  assert.deepEqual(parseRange('bytes=500-', size), { start: 500, end: 999 })
  // 末尾超界：夹到 size - 1
  assert.deepEqual(parseRange('bytes=900-5000', size), { start: 900, end: 999 })
  // 后缀：最后 N 个字节
  assert.deepEqual(parseRange('bytes=-100', size), { start: 900, end: 999 })
  assert.deepEqual(parseRange('bytes=-5000', size), { start: 0, end: 999 }, '后缀比文件大 → 整份')
  // 开着的一端就是整份
  assert.deepEqual(parseRange('bytes=0-', size), { start: 0, end: 999 })
  // 越界 → 416
  assert.deepEqual(parseRange('bytes=1000-', size), { unsatisfiable: true }, '起点等于总长')
  assert.deepEqual(parseRange('bytes=1000-1200', size), { unsatisfiable: true })
  assert.deepEqual(parseRange('bytes=200-100', size), { unsatisfiable: true }, 'end < start')
  assert.deepEqual(parseRange('bytes=-0', size), { unsatisfiable: true })
  // 0 字节文件：任何区间都落空
  assert.deepEqual(parseRange('bytes=0-', 0), { unsatisfiable: true })
  // 大小写与空白
  assert.deepEqual(parseRange(' Bytes=10-19 ', size), { start: 10, end: 19 })
})

// ---------------------------------------------------------------------------
// 5. 视频
// ---------------------------------------------------------------------------

/** 造一个「微信磁盘上的视频」：`msg/video/<月>/<stems>_<n>.mp4`。 */
function fakeWechatDisk({ md5, name, bytes }) {
  const root = mkdtempSync(join(tmpdir(), 'wechat-disk-'))
  const dir = join(root, 'msg', 'video', '2026-01')
  mkdirSync(dir, { recursive: true })
  const file = join(dir, name ?? `${md5}_1680000000.mp4`)
  writeFileSync(file, bytes)
  return { root, file, dir }
}

test('视频：侧车给了 video_path 就直接用磁盘那份（不复制、不带进内存）', async () => {
  const disk = fakeWechatDisk({ md5: 'a'.repeat(32), bytes: Buffer.alloc(4096, 1) })
  const { media, root } = setup({
    read_history: () => textBlock({
      talker: 'wxid_a',
      count: 1,
      messages: [{
        ts: IMAGE_REQUEST.ts,
        local_id: 7,
        type: 43,
        video_md5: 'a'.repeat(32),
        video_len: 4096,
        video_path: disk.file,
      }],
    }),
  })
  try {
    const resolved = await media.resolve({ ...IMAGE_REQUEST, kind: 'video' })
    assert.equal(resolved.file, disk.file, '视频读原文件，不复制进缓存')
    assert.equal(resolved.mime, 'video/mp4')
    assert.equal(resolved.size, 4096)
    assert.match(resolved.etag, /^"[0-9a-f]{32}"$/u)
  } finally {
    rmSync(root, { recursive: true, force: true })
    rmSync(disk.root, { recursive: true, force: true })
  }
})

test('视频：消息里没有 length（侧车不给 video_path）→ 如实报 video_missing，不猜路径', async () => {
  // **已知缺口**（见 `lib/live/media.js` 文件头）：磁盘文件名既不是 md5 也不是 newmd5，
  // 没有 `video_path` 就没有可信的来路；`video_file_path` 又没登记进侧车 DISPATCH。
  // 所以这里必须**诚实报缺**——放出别人的视频比放不出来糟得多。
  const disk = fakeWechatDisk({ md5: 'b'.repeat(32), bytes: Buffer.alloc(2048, 2) })
  const { media, root, sidecar } = setup({
    read_history: () => textBlock({
      talker: 'wxid_a',
      messages: [{ ts: IMAGE_REQUEST.ts, local_id: 7, type: 43, video_md5: 'b'.repeat(32) }],
    }),
    // 万一有人又去问 `video_file_path`：它没登记，侧车会拒绝——这里也照拒绝。
    'wechat_core.video_file_path': () => textBlock({
      ok: false,
      error_code: 'bad_args',
      detail: '没有这个工具',
    }),
  })
  try {
    await assert.rejects(media.resolve({ ...IMAGE_REQUEST, kind: 'video' }), (err) => {
      assert.equal(err.error_code, VIDEO_MISSING)
      assert.match(err.suggestion, /微信里点开/u, '要告诉用户怎么才能让它可播')
      return true
    })
    // 只碰了 read_history：没有去调不存在/没登记的侧车工具。
    const tools = sidecar.calls.map((call) => call.tool)
    assert.deepEqual(tools, ['read_history'], `只该读历史：${tools.join(', ')}`)
    void disk
  } finally {
    rmSync(root, { recursive: true, force: true })
    rmSync(disk.root, { recursive: true, force: true })
  }
})

test('视频：文件名的 md5 与这条消息对不上 → 拒绝（video_missing，不放别人的视频）', async () => {
  // 侧车给了一个 `video_file`（不是 `video_path`），但名字里的 md5 是别人的：
  // 形状校验必须拦住它，不能因为「文件名里有个 md5_数字.mp4」就放行。
  const disk = fakeWechatDisk({ md5: 'c'.repeat(32), name: 'someone_else_1680000000.mp4', bytes: Buffer.alloc(64) })
  const { media, root } = setup({
    read_history: () => textBlock({
      messages: [{
        ts: IMAGE_REQUEST.ts,
        local_id: 7,
        type: 43,
        video_md5: 'c'.repeat(32),
        video_file: disk.file,
      }],
    }),
  })
  try {
    await assert.rejects(media.resolve({ ...IMAGE_REQUEST, kind: 'video' }), { error_code: VIDEO_MISSING })
  } finally {
    rmSync(root, { recursive: true, force: true })
    rmSync(disk.root, { recursive: true, force: true })
  }
})

test('视频：侧车给了 video_file 且形状对得上（md5_数字.mp4）才采用', async () => {
  const md5 = 'd'.repeat(32)
  const disk = fakeWechatDisk({ md5, bytes: Buffer.alloc(512, 3) })
  const { media, root } = setup({
    read_history: () => textBlock({
      messages: [{
        ts: IMAGE_REQUEST.ts,
        local_id: 7,
        type: 43,
        video_md5: md5,
        video_file: disk.file,
      }],
    }),
  })
  try {
    const resolved = await media.resolve({ ...IMAGE_REQUEST, kind: 'video' })
    assert.equal(resolved.file, disk.file)
    assert.equal(resolved.size, 512)
  } finally {
    rmSync(root, { recursive: true, force: true })
    rmSync(disk.root, { recursive: true, force: true })
  }
})

test('视频：本地根本没有 → video_missing（不是 200 + 空正文）', async () => {
  const { media, root } = setup({
    read_history: () => textBlock({
      messages: [{ ts: IMAGE_REQUEST.ts, local_id: 7, type: 43, video_md5: 'e'.repeat(32) }],
    }),
  })
  try {
    await assert.rejects(media.resolve({ ...IMAGE_REQUEST, kind: 'video' }), (err) => {
      assert.equal(err.error_code, VIDEO_MISSING)
      assert.ok(typeof err.suggestion === 'string' && err.suggestion.length > 0, '要有一句可操作的建议')
      return true
    })
    assert.equal(statusOf(VIDEO_MISSING), 404)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

// ---------------------------------------------------------------------------
// 6. 路由（真实 http 服务器）
// ---------------------------------------------------------------------------

/** 起一个只挂了媒体路由的服务器，返回 `{ base, close }`。 */
async function serve(media) {
  const handler = createMediaRoute({ media, log: () => {} })
  const server = createServer((req, res) => { void handler(req, res) })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  return {
    base: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  }
}

const query = new URLSearchParams({
  account: 'wxid_me',
  talker: 'wxid_a',
  localId: '7',
  ts: '1768459200',
  kind: 'image',
}).toString()

test('路由：200 带 ETag / cache-control / accept-ranges', async () => {
  const { media, root } = setup({ wechat_image_fetch: imageAnswer() })
  const server = await serve(media)
  try {
    const response = await fetch(`${server.base}/?${query}`)
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('content-type'), 'image/png')
    assert.equal(response.headers.get('accept-ranges'), 'bytes')
    assert.equal(response.headers.get('cache-control'), 'private, max-age=86400')
    const etag = response.headers.get('etag')
    assert.match(etag ?? '', /^"[0-9a-f]{32}"$/u)
    const body = Buffer.from(await response.arrayBuffer())
    assert.deepEqual(body, PNG_BYTES)

    // 304：If-None-Match 命中就不回正文。
    const cached = await fetch(`${server.base}/?${query}`, { headers: { 'if-none-match': etag } })
    assert.equal(cached.status, 304)
    await cached.arrayBuffer()
  } finally {
    await server.close()
    rmSync(root, { recursive: true, force: true })
  }
})

test('路由：Range 206 / 416 都按契约回', async () => {
  // 12 字节的「视频」，直接用一张临时 mp4 冒充。
  const disk = fakeWechatDisk({ md5: 'e'.repeat(32), bytes: Buffer.from('0123456789ab') })
  const { media, root } = setup({
    read_history: () => textBlock({
      messages: [{
        ts: IMAGE_REQUEST.ts,
        local_id: 7,
        type: 43,
        video_md5: 'e'.repeat(32),
        video_len: 12,
        video_path: disk.file,
      }],
    }),
  })
  const server = await serve(media)
  const videoQuery = new URLSearchParams({
    account: 'wxid_me',
    talker: 'wxid_a',
    localId: '7',
    ts: '1768459200',
    kind: 'video',
  }).toString()
  try {
    const middle = await fetch(`${server.base}/?${videoQuery}`, { headers: { range: 'bytes=2-5' } })
    assert.equal(middle.status, 206)
    assert.equal(middle.headers.get('content-range'), 'bytes 2-5/12')
    assert.equal(middle.headers.get('content-length'), '4')
    assert.equal(await middle.text(), '2345')

    const tail = await fetch(`${server.base}/?${videoQuery}`, { headers: { range: 'bytes=-4' } })
    assert.equal(tail.status, 206)
    assert.equal(tail.headers.get('content-range'), 'bytes 8-11/12')
    assert.equal(await tail.text(), '89ab')

    const open = await fetch(`${server.base}/?${videoQuery}`, { headers: { range: 'bytes=6-' } })
    assert.equal(open.status, 206)
    assert.equal(open.headers.get('content-range'), 'bytes 6-11/12')
    assert.equal(await open.text(), '6789ab')

    const beyond = await fetch(`${server.base}/?${videoQuery}`, { headers: { range: 'bytes=99-200' } })
    assert.equal(beyond.status, 416)
    assert.equal(beyond.headers.get('content-range'), 'bytes */12')
    await beyond.arrayBuffer()
  } finally {
    await server.close()
    rmSync(root, { recursive: true, force: true })
    rmSync(disk.root, { recursive: true, force: true })
  }
})

test('路由：失败的状态码 —— 400 / 404 / 409 / 503 各有其位', async () => {
  // 400：缺 kind（不碰侧车）
  {
    const { media, root } = setup({})
    const server = await serve(media)
    try {
      const response = await fetch(`${server.base}/?account=wxid_me&talker=wxid_a&localId=7&ts=1`)
      assert.equal(response.status, 400)
      const body = await response.json()
      assert.equal(body.ok, false)
      assert.equal(body.error_code, 'bad_args')
      assert.ok(body.detail)
    } finally {
      await server.close()
      rmSync(root, { recursive: true, force: true })
    }
  }
  // 409：env_not_ready（图片密钥没抓）
  {
    const { media, root } = setup({
      wechat_image_fetch: () => textBlock({
        ok: false,
        error_code: 'env_not_ready',
        detail: '图片 AES 密钥还没抓过',
        suggestion: '先在微信里点开一张图',
      }),
    })
    const server = await serve(media)
    try {
      const response = await fetch(`${server.base}/?${query}`)
      assert.equal(response.status, 409, '未就绪不是 500')
      const body = await response.json()
      assert.equal(body.error_code, 'env_not_ready')
      assert.equal(body.suggestion, '先在微信里点开一张图')
      assert.equal(response.headers.get('cache-control'), 'no-store')
    } finally {
      await server.close()
      rmSync(root, { recursive: true, force: true })
    }
  }
  // 404：环境就绪但图不在本机
  {
    const { media, root } = setup({
      wechat_image_fetch: () => textBlock({ ok: false, error_code: 'image_missing', detail: '图没落到本地' }),
    })
    const server = await serve(media)
    try {
      const response = await fetch(`${server.base}/?${query}`)
      assert.equal(response.status, 404)
      assert.equal((await response.json()).error_code, 'image_missing')
    } finally {
      await server.close()
      rmSync(root, { recursive: true, force: true })
    }
  }
  // 503：侧车没在运行
  {
    const { media, root } = setup({
      wechat_image_fetch: () => { throw new SidecarError('侧车未运行', { code: 'not_running' }) },
    })
    const server = await serve(media)
    try {
      const response = await fetch(`${server.base}/?${query}`)
      assert.equal(response.status, 503)
      assert.equal((await response.json()).error_code, 'not_running')
    } finally {
      await server.close()
      rmSync(root, { recursive: true, force: true })
    }
  }
})

test('路由：只接受 GET / HEAD，其它方法 405', async () => {
  const { media, root } = setup({ wechat_image_fetch: imageAnswer() })
  const server = await serve(media)
  try {
    const response = await fetch(`${server.base}/?${query}`, { method: 'POST' })
    assert.equal(response.status, 405)
    assert.equal(response.headers.get('allow'), 'GET, HEAD')
    const head = await fetch(`${server.base}/?${query}`, { method: 'HEAD' })
    assert.equal(head.status, 200)
    assert.equal(head.headers.get('content-length'), String(PNG_BYTES.length))
  } finally {
    await server.close()
    rmSync(root, { recursive: true, force: true })
  }
})
