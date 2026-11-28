// 聊天页的四件事：**发送（两步）**、**检索**、**跳日期**、**语音转写**。
//
// 全是纯函数（`lib/live/chat-ops.js` 不 import 任何东西），所以不用 DOM、不用侧车。
// 这里钉的是「规矩」本身：
//   1. 预览一律 `dry_run: true`，只有**确认过**的那一次才是 `false`——方向不能反；
//   2. 检索参数：`talker` 没给就不出现，`offset` / `limit` 有缺省；
//   3. 跳日期：侧车只有 `before_ts`（严格小于），策略要能用一张表说清；
//   4. 转写失败分三种结局，`voice_unavailable` 与「模型没就绪」绝不能混成一句「出错了」。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  HIGHLIGHT_MS,
  JUMP_MAX_PAGES,
  JUMP_PAGE_SIZE,
  SEARCH_DEFAULT_LIMIT,
  VOICE_GONE_TEXT,
  buildSearchArgs,
  buildSendArgs,
  classifyTranscribe,
  dayEndSeconds,
  dayStartSeconds,
  firstAtOrAfter,
  jumpWindow,
  messageKeyOf,
  missingDeps,
  nextVoiceModelAction,
  normalizeKeyword,
  sendOutcome,
  voiceModelState,
} from '../../lib/live/chat-ops.js'

// ---------------------------------------------------------------------------
// 发送
// ---------------------------------------------------------------------------

test('预览一律 dry_run，确认才真发', () => {
  assert.equal(buildSendArgs({ talker: 'a', text: 'hi' }, false).dry_run, true)
  assert.equal(buildSendArgs({ talker: 'a', text: 'hi' }, true).dry_run, false)
})

test('「确认」只认明确的 true：其它任何值都按预览处理（真发的默认值必须是不发）', () => {
  for (const value of [undefined, null, 0, 1, 'true', 'false', {}, []]) {
    assert.equal(
      buildSendArgs({ talker: 'wxid_a', text: 'hi' }, value).dry_run,
      true,
      `confirmed=${JSON.stringify(value)} 不该被当成确认`,
    )
  }
})

test('发送参数原样带出 talker 与正文（正文里的空白与换行一个字都不能改）', () => {
  const text = '第一行\n  第二行  '
  assert.deepEqual(buildSendArgs({ talker: 'room@chatroom', text }, true), {
    talker: 'room@chatroom',
    text,
    dry_run: false,
  })
})

test('空会话 / 空正文 / 非字符串正文是 bad_args，不是悄悄发一条空消息', () => {
  const cases = [
    [{ talker: '', text: 'hi' }, /缺少会话/],
    [{ talker: '   ', text: 'hi' }, /缺少会话/],
    [{ talker: 'wxid_a', text: '   \n ' }, /空的/],
    [{ talker: 'wxid_a' }, /必须是字符串/],
    [{ talker: 'wxid_a', text: 42 }, /必须是字符串/],
    [undefined, /缺少会话/],
  ]
  for (const [input, pattern] of cases) {
    assert.throws(() => buildSendArgs(input, true), (err) => {
      assert.equal(err.code, 'bad_args', `应当是可修复的参数错：${err.message}`)
      assert.match(err.message, pattern)
      return true
    })
  }
})

test('发送结果：侧车说 did not send 时绝不报成功，并把真实 error_code 带上来', () => {
  const outcome = sendOutcome({
    ok: false,
    error_code: 'user_busy',
    detail: '你在用键鼠，等不到空闲',
    suggestion: '隔一阵再发',
    stage: 'send',
  }, true)
  assert.equal(outcome.ok, false)
  assert.equal(outcome.confirmed, true)
  assert.equal(outcome.error.code, 'user_busy', '侧车的码要原样带上来，页面按码决策')
  assert.equal(outcome.error.stage, 'send')
  assert.match(outcome.error.detail, /键鼠/)
})

test('发送结果：拿不到明确的 ok:true 一律当失败（不许把没发出去说成已发送）', () => {
  for (const answer of [{}, { ok: 'true' }, { ok: 1 }, null, undefined, 'ok']) {
    const outcome = sendOutcome(answer, true)
    assert.equal(outcome.ok, false, `${JSON.stringify(answer)} 不能被当成发送成功`)
    assert.ok(outcome.error.detail, '失败必须有话说')
  }
})

test('send_not_confirmed 要提醒「可能已经发出去了」，不能让人重发一遍', () => {
  const outcome = sendOutcome({ ok: false, error_code: 'send_not_confirmed' }, true)
  assert.equal(outcome.ok, false)
  assert.match(outcome.error.detail, /可能已经发出去/)
})

test('发送结果：成功时带出 via / attempts / visible_in_client', () => {
  const outcome = sendOutcome({
    ok: true,
    detail: '已发送',
    talker: 'wxid_a',
    name: '小王',
    target_account: 'wxid_me',
    dry_run: false,
    via: 'uia',
    attempts: 2,
    visible_in_client: true,
  }, true)
  assert.equal(outcome.ok, true)
  assert.equal(outcome.confirmed, true)
  assert.equal(outcome.via, 'uia')
  assert.equal(outcome.attempts, 2)
  assert.equal(outcome.visibleInClient, true)
  assert.equal(outcome.targetAccount, 'wxid_me')
})

// ---------------------------------------------------------------------------
// 检索
// ---------------------------------------------------------------------------

test('检索参数：talker 只在给了的时候出现', () => {
  assert.deepEqual(buildSearchArgs('在吗', { talker: 'wxid_a' }), {
    keyword: '在吗',
    talker: 'wxid_a',
    offset: 0,
    limit: SEARCH_DEFAULT_LIMIT,
  })
  const all = buildSearchArgs('在吗')
  assert.equal(Object.hasOwn(all, 'talker'), false, '不限会话时请求里不能出现 talker 键')
  assert.equal(Object.hasOwn(buildSearchArgs('在吗', { talker: '' }), 'talker'), false, '空串等于不限会话')
  assert.equal(Object.hasOwn(buildSearchArgs('在吗', { talker: undefined }), 'talker'), false)
})

test('检索参数：offset / limit 有缺省，给了就照给', () => {
  assert.equal(buildSearchArgs('x').offset, 0)
  assert.equal(buildSearchArgs('x').limit, SEARCH_DEFAULT_LIMIT)
  const nextPage = buildSearchArgs('x', { offset: 50, limit: 20 })
  assert.equal(nextPage.offset, 50)
  assert.equal(nextPage.limit, 20)
  // 显式给 0 偏移也要带出来（页面上「回到第一页」是 0，不是「没给」）。
  assert.equal(buildSearchArgs('x', { offset: 0 }).offset, 0)
})

test('检索参数：时间窗只在 > 0 时出现（0 = 不设这一档）', () => {
  assert.equal(Object.hasOwn(buildSearchArgs('x', { since: 0, until: 0 }), 'since'), false)
  assert.equal(Object.hasOwn(buildSearchArgs('x', { since: 0, until: 0 }), 'until'), false)
  const windowed = buildSearchArgs('x', { since: 100, until: 200, limit: 10 })
  assert.equal(windowed.since, 100)
  assert.equal(windowed.until, 200)
})

test('检索参数：越界的 limit / offset / 时间窗是 bad_args', () => {
  for (const [options, pattern] of [
    [{ limit: 0 }, /limit/],
    [{ limit: -1 }, /limit/],
    [{ limit: 1.5 }, /limit/],
    [{ limit: 5000 }, /limit/],
    [{ offset: -1 }, /offset/],
    [{ offset: 2.5 }, /offset/],
    [{ since: -5 }, /since/],
    [{ until: 1.5 }, /until/],
    [{ talker: 42 }, /缺少会话/],
  ]) {
    assert.throws(() => buildSearchArgs('x', options), (err) => {
      assert.equal(err.code, 'bad_args')
      assert.match(err.message, pattern)
      return true
    })
  }
})

test('关键词归一：去首尾空白、内部空白保留；非字符串当空关键词', () => {
  assert.equal(normalizeKeyword('  在吗 '), '在吗')
  assert.equal(normalizeKeyword('在 吗'), '在 吗')
  assert.equal(normalizeKeyword(null), '')
  assert.equal(normalizeKeyword(undefined), '')
  assert.equal(buildSearchArgs('  在吗  ').keyword, '在吗')
})

// ---------------------------------------------------------------------------
// 跳日期
// ---------------------------------------------------------------------------

test('日期 → 东八区当天 0 点（不能按 UTC 解析，否则早上 8 点前的消息跳不到）', () => {
  // 2026-01-15 00:00 Asia/Shanghai = 2026-01-14 16:00 UTC = 1768406400。
  // 顺带钉住那个坑：`Date.UTC(2026, 0, 15) / 1000` = 1768435200，按 UTC 解析会差 8 小时。
  assert.equal(dayStartSeconds('2026-01-15'), 1768406400)
  assert.equal(1768406400, Date.UTC(2026, 0, 15) / 1000 - 8 * 3600)
  assert.equal(dayEndSeconds('2026-01-15'), 1768406400 + 86400)
  assert.deepEqual(jumpWindow('2026-01-15'), {
    day: '2026-01-15',
    start: 1768406400,
    before: 1768406400 + 86400,
  })
  // 与侧车/`stats.js` 的日历日同口径：当天 0 点那一秒属于 2026-01-15。
  assert.equal(new Date(1768406400 * 1000).toISOString(), '2026-01-14T16:00:00.000Z')
})

test('日期格式不对 / 这一天不存在 → bad_args（不静默换成另一天）', () => {
  for (const day of ['', '2026-1-5', '2026/01/15', '2026-02-30', '2026-13-01', null, 20260115]) {
    assert.throws(() => dayStartSeconds(day), (err) => {
      assert.equal(err.code, 'bad_args', `day=${String(day)} 应当被拒绝`)
      return true
    }, `day=${String(day)}`)
  }
})

/**
 * 「第一条落在 at 及以后」的表：**页是时间正序**（侧车就是正序给的）。
 * `null` 表示这一页整个在 at 之前——页面要用 `cursor` 继续往前翻。
 */
test('在正序一页里找第一条 >= 目标时刻的消息（表驱动）', () => {
  const page = [
    { time: 100, localId: 1 },
    { time: 200, localId: 2 },
    { time: 300, localId: 3 },
  ]
  const cases = [
    // [说明, at, 期望]
    ['正好命中：200 那一条', 200, { time: 200, localId: 2 }],
    ['落在两条之间：取后面那条', 201, { time: 300, localId: 3 }],
    ['比整页都早：页首（最早）的那条', 50, { time: 100, localId: 1 }],
    ['比整页都晚：这一页没有，要往前翻', 400, null],
    ['等于整页最晚：仍是那一条（含边界）', 300, { time: 300, localId: 3 }],
  ]
  for (const [label, at, expected] of cases) {
    assert.deepEqual(firstAtOrAfter(page, at), expected, label)
  }
})

test('同秒多条：取 localId 小的那条（两次点同一天必须跳到同一条）', () => {
  const page = [
    { time: 200, localId: 9 },
    { time: 200, localId: 4 },
    { time: 200, localId: 7 },
    { time: 250, localId: 1 },
  ]
  assert.deepEqual(firstAtOrAfter(page, 200), { time: 200, localId: 4 })
})

test('乱序的一页也找得对（不假设调用方排序）', () => {
  const page = [
    { time: 300, localId: 3 },
    { time: 100, localId: 1 },
    { time: 200, localId: 2 },
  ]
  assert.deepEqual(firstAtOrAfter(page, 150), { time: 200, localId: 2 })
})

test('空页 / 非数组 / 坏条目都不炸', () => {
  assert.equal(firstAtOrAfter([], 100), null)
  assert.equal(firstAtOrAfter(null, 100), null)
  assert.equal(firstAtOrAfter([null, { time: 'x' }, {}], 100), null)
})

test('翻页上限与页大小是正数（页面据此止损，不会无限翻）', () => {
  assert.ok(Number.isInteger(JUMP_MAX_PAGES) && JUMP_MAX_PAGES >= 1)
  assert.ok(Number.isInteger(JUMP_PAGE_SIZE) && JUMP_PAGE_SIZE >= 1)
  assert.ok(HIGHLIGHT_MS > 0)
})

test('消息键：渲染与跳转共用同一个写法', () => {
  assert.equal(messageKeyOf({ localId: 7, time: 1768459200 }), 'm7-1768459200')
  assert.equal(messageKeyOf(null), 'mundefined-undefined')
})

// ---------------------------------------------------------------------------
// 语音转写
// ---------------------------------------------------------------------------

test('转写成功：拿到文字；模型没听出字是「空」而不是错误', () => {
  assert.deepEqual(classifyTranscribe({ ok: true, text: ' 你好呀 ' }), { kind: 'text', text: '你好呀' })
  assert.deepEqual(classifyTranscribe({ ok: true, text: '   ' }), { kind: 'empty' })
  assert.deepEqual(classifyTranscribe({ ok: true }), { kind: 'empty' })
})

test('voice_unavailable 走自己那条：音频不在本机，不是通用错误', () => {
  const outcome = classifyTranscribe({
    ok: false,
    error_code: 'voice_unavailable',
    detail: '取不到这条语音的音频',
  })
  assert.equal(outcome.kind, 'gone')
  assert.equal(outcome.kind === 'gone' && outcome.detail, '取不到这条语音的音频')
  // 侧车没给 detail 时也不能只有一句「出错了」：这里有一条说清楚因果的话。
  assert.equal(classifyTranscribe({ ok: false, error_code: 'voice_unavailable' }).detail, VOICE_GONE_TEXT)
  assert.match(VOICE_GONE_TEXT, /音频已经不在本机/)
})

test('asr_unavailable 是「模型没就绪」，页面该去下载而不是报错', () => {
  const outcome = classifyTranscribe({
    ok: false,
    error_code: 'asr_unavailable',
    detail: '语音转写依赖缺失：pilk',
    suggestion: '装依赖',
  })
  assert.equal(outcome.kind, 'not_ready')
  assert.equal(outcome.downloading, false, '还没开始下载：页面要显示「下载模型」按钮')
  const running = classifyTranscribe(
    { ok: false, error_code: 'asr_unavailable' },
    { downloading: true },
  )
  assert.equal(running.kind, 'not_ready')
  assert.equal(running.downloading, true, '已经在下载：页面要轮询进度，不是再点一次')
})

test('其余失败照实说，并带上侧车的码', () => {
  const outcome = classifyTranscribe({ ok: false, error_code: 'asr_failed', detail: '解码失败' })
  assert.equal(outcome.kind, 'failed')
  assert.equal(outcome.code, 'asr_failed')
  assert.equal(outcome.detail, '解码失败')
  // 侧车连 error_code 都没给：也必须是 failed，不能落进 text/empty。
  const bare = classifyTranscribe({ ok: false })
  assert.equal(bare.kind, 'failed')
  assert.equal(bare.code, 'tool_error')
  assert.ok(bare.detail)
})

test('模型状态：status 与 download 两种回法都认', () => {
  const ready = voiceModelState({
    ok: true,
    deps: { pilk: true, sherpa_onnx: true, numpy: true, ok: true },
    model_dir: 'C:/models/voice',
    hint: '',
    download: { running: false, done: true, error: '' },
  })
  assert.equal(ready.ready, true)
  assert.equal(ready.downloading, false)
  assert.equal(ready.error, '')
  assert.equal(ready.modelDir, 'C:/models/voice')

  const downloading = voiceModelState({
    ok: false,
    status: 'downloading',
    download: { running: true, done: false, error: '' },
  })
  assert.equal(downloading.ready, false)
  assert.equal(downloading.downloading, true, 'ok:false + downloading 不是失败，是「再等等」')

  const broken = voiceModelState({
    ok: false,
    deps: { pilk: true, sherpa_onnx: false, numpy: true, ok: false },
    hint: '语音转写依赖缺失：sherpa_onnx',
    download: { running: false, done: false, error: 'RuntimeError: 下载超时' },
  })
  assert.equal(broken.ready, false)
  assert.equal(broken.downloading, false)
  assert.equal(broken.error, 'RuntimeError: 下载超时', '下载线程的错只在 download.error 里，别丢掉')
  assert.deepEqual(missingDeps(broken), ['sherpa_onnx'])
})

test('下一步动作：已就绪不调、下载中轮询、缺依赖别去下模型', () => {
  assert.equal(nextVoiceModelAction({ ready: true }), null)
  assert.equal(nextVoiceModelAction({ ready: false, downloading: true }), 'status')
  assert.equal(nextVoiceModelAction({ ready: false, downloading: false }), 'download')
  assert.equal(
    nextVoiceModelAction({ ready: false, downloading: false, deps: { ok: false, pilk: false } }),
    'blocked',
    '缺依赖时下 82MB 模型是白等：要如实说缺依赖',
  )
  // 下载中且缺依赖：依赖不会因为模型下好就出现，仍然要拦。
  assert.equal(
    nextVoiceModelAction({ ready: false, downloading: true, deps: { ok: false, pilk: false } }),
    'blocked',
  )
})

test('模型状态：怪输入不炸', () => {
  for (const answer of [null, undefined, 'x', [], {}]) {
    const state = voiceModelState(answer)
    assert.equal(state.ready, false)
    assert.equal(state.downloading, false)
  }
})
