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
import { readFileSync } from 'node:fs'
import {
  HIGHLIGHT_MS,
  JUMP_MAX_PAGES,
  JUMP_PAGE_SIZE,
  JUMP_STEP_DAYS,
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
  nextJumpWindow,
  nextVoiceModelAction,
  normalizeKeyword,
  sendOutcome,
  sidecarConfirmedPreview,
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

test('预览回执只认明确的 dry_run === true：缺失 / false / \'true\' 都不算「这次没发」', () => {
  // 侧车 `tool_send` 无论预览还是真发都回 `ok:true`，唯一的区别是 `dry_run`——
  // 所以「是不是预览」只能靠这一个字段判，且只认布尔 true。
  assert.equal(sidecarConfirmedPreview({ ok: true, dry_run: true }), true)
  assert.equal(sidecarConfirmedPreview({ dry_run: false }), false, '真发的回执不能当预览')
  assert.equal(sidecarConfirmedPreview({ ok: true }), false, '没给字段 = 没确认 = 按「可能发了」处理')
  assert.equal(sidecarConfirmedPreview({ dry_run: 'true' }), false, '字符串不是布尔')
  assert.equal(sidecarConfirmedPreview({ dry_run: 1 }), false)
  for (const answer of [null, undefined, 'x', [], {}]) {
    assert.equal(sidecarConfirmedPreview(answer), false)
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

test('`firstAtOrAfter`：`NaN` 时间戳永不命中（NaN 与任何数比都是 false，会混过「早于目标」）', () => {
  // 探针（审阅时实测会返回 NaN 那条——那是个真实的契约错误）。
  assert.deepEqual(
    firstAtOrAfter([{ time: NaN, localId: 1 }, { time: 300, localId: 2 }], 0),
    { time: 300, localId: 2 },
  )
  // ±Infinity 也别当成「很大/很小的合法时间」。
  assert.deepEqual(
    firstAtOrAfter([{ time: Infinity, localId: 3 }, { time: 500, localId: 4 }], 0),
    { time: 500, localId: 4 },
  )
  assert.equal(firstAtOrAfter([{ time: NaN, localId: 1 }], 0), null)
  assert.equal(firstAtOrAfter([{ time: -Infinity, localId: 1 }], 0), null)
})

test('nextJumpWindow：按天翻倍往回拉，但绝不越过目标那天 0 点（严格小于的下界是 start+1）', () => {
  const { start, before } = jumpWindow('2026-01-15')
  // 第一次：从「次日 0 点」往回 1 天正好是 `start`，但那是**非法**窗口（0 点整那条取不回来），
  // 所以被夹到 `start + 1`。这一轮仍能命中「那天 0 点整」的消息。
  assert.equal(nextJumpWindow({ before, start, stepDays: 1 }), start + 1)
  // 再往回一档（2 天）同样被 floor 夹住：窗口不许早于 start。
  assert.equal(nextJumpWindow({ before: start, start, stepDays: 2 }), start + 1)
  // 离得很远时是真的翻倍：1 天 → 2 天 → 4 天，请求数是对数级的。
  const far = start + 300 * 86400
  const w1 = nextJumpWindow({ before: far, start, stepDays: 1 })
  const w2 = nextJumpWindow({ before: w1, start, stepDays: 2 })
  const w3 = nextJumpWindow({ before: w2, start, stepDays: 4 })
  assert.equal(w1, far - 86400)
  assert.equal(w2, far - 3 * 86400)
  assert.equal(w3, far - 7 * 86400)
  // 怪输入：步长 0 / 负数 / NaN 都当默认 1 天，不返回 NaN。
  for (const stepDays of [0, -5, NaN, undefined]) {
    assert.ok(Number.isFinite(nextJumpWindow({ before: far, start, stepDays })))
  }
})

test('跳日期的轮数上限与步长是正数，且上限小到「一个跳转不会发几十次请求」', () => {
  assert.ok(Number.isInteger(JUMP_MAX_PAGES) && JUMP_MAX_PAGES >= 1)
  assert.ok(JUMP_MAX_PAGES <= 20, '轮数上限别大到一个跳转要几十次请求')
  assert.ok(Number.isInteger(JUMP_STEP_DAYS) && JUMP_STEP_DAYS >= 1)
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


// ---------------------------------------------------------------------------
// 终审 C8：`nextVoiceModelAction` 必须**真的有生产调用方**
//
// 它原来有一整套用例，却没有一处生产代码调它——聊天页的 `ensureModel` 在页面里另写了一份
// 「下载 / 轮询 / 阻挡」的判断，分支还不一样（缺依赖时照样去点 download）。于是「测过的」
// 与「跑的」是两套东西。这条守的是**调用方本身**：谁把那一处改回自己判断，这里就红。
// ---------------------------------------------------------------------------

test('聊天页的模型准备真的走 nextVoiceModelAction（不再自己写一套）', () => {
  const source = readFileSync(new URL('../../src/live/pages/chat/index.js', import.meta.url), 'utf8')
  const calls = source.match(/nextVoiceModelAction\(/g) ?? []
  assert.ok(calls.length >= 2, `ensureModel 至少要调它两次（status 之后、轮询里）：${calls.length}`)
  // 旧的私货判断必须消失：缺依赖时**不许**自己去点 download（那是「看着进度条空等 82 MB」）。
  // 只看**代码**（注释里会引用这个条件来解释历史，那是说明，不是判断）。
  const code = source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .filter((line) => !line.trim().startsWith('//'))
    .join('\n')
  assert.doesNotMatch(code, /deps\?\.ok === false|state\.deps && state\.deps\.ok === false/u,
    '缺依赖那一支要交给 nextVoiceModelAction 的 blocked，不许在页面里另判一遍')
})
