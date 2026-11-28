// `lib/live/resources.js` —— 资源浏览页的纯函数：条目归一、四种「空」的判定、诚实性文案。
//
// 这一页最容易说错的话都在这里判定，所以逐条钉：
//   1. `total === null` 不许被当成 0 或一个估算值；
//   2. 「这次没扫到」与「本机没有」是两件事（`skipped` 单独说）；
//   3. 四种「空」互不相同，且**失败不许长成「没有媒体」**；
//   4. 坏条目跳过（拼不出地址的不画破图）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  EMPTY_COPY,
  EMPTY_REASONS,
  MEDIA_TABS,
  MEDIA_TAB_LABELS,
  clockText,
  completenessNote,
  dayText,
  deleteOutcome,
  emptyReason,
  emptyView,
  filterByTab,
  itemsForAccount,
  mediaItem,
  mediaKeyOf,
  scannedSummary,
  sizeText,
  skippedNote,
} from '../../lib/live/resources.js'
import { describeFailure } from '../../src/live/failure.js'

const ITEM = {
  talker: 'wxid_a',
  localId: 7,
  time: 1_768_478_400, // 2026-01-15 20:00 Asia/Shanghai
  kind: 'image',
  md5: 'A'.repeat(32),
  file: 'abc.dat',
  size: 2048,
  name: '小王',
}

// ---------------------------------------------------------------------------
// 条目
// ---------------------------------------------------------------------------

test('mediaItem：形状对齐、md5 转小写、键含会话+localId+时间', () => {
  const item = mediaItem(ITEM)
  assert.equal(item.talker, 'wxid_a')
  assert.equal(item.localId, 7)
  assert.equal(item.time, 1_768_478_400)
  assert.equal(item.kind, 'image')
  assert.equal(item.md5, 'a'.repeat(32), 'md5 统一小写，便于与侧车对账')
  assert.equal(item.name, '小王')
  assert.equal(item.key, mediaKeyOf({ talker: 'wxid_a', localId: 7, time: 1_768_478_400 }))
  assert.equal(item.sizeLabel, '2.0 KB')
  assert.equal(item.dayLabel, '2026-01-15')
  assert.equal(item.timeLabel, '20:00')
})

test('mediaItem：拼不出地址的条目一律跳过（不猜、不画破图）', () => {
  for (const bad of [
    null,
    undefined,
    'wxid_a',
    { ...ITEM, talker: '' },
    { ...ITEM, localId: 0 },
    { ...ITEM, localId: 1.5 },
    { ...ITEM, localId: 'seven' },
    { ...ITEM, time: 0 },
    { ...ITEM, time: 1.9e12 },
    { ...ITEM, time: undefined },
  ]) {
    assert.equal(mediaItem(bad), null, `应当跳过：${JSON.stringify(bad)}`)
  }
})

test('mediaItem：kind 只认 video，其余一律当图片（与侧车两种取值对齐）', () => {
  assert.equal(mediaItem({ ...ITEM, kind: 'video' }).kind, 'video')
  assert.equal(mediaItem({ ...ITEM, kind: 'audio' }).kind, 'image')
  assert.equal(mediaItem({ ...ITEM, kind: undefined }).kind, 'image')
})

test('mediaItem：名字缺省回落会话 id；大小未知时是 0（页面据此显示「未知」）', () => {
  const item = mediaItem({ ...ITEM, name: '', size: undefined })
  assert.equal(item.name, 'wxid_a')
  assert.equal(item.size, 0)
  assert.equal(item.sizeLabel, '', '未知大小不编一个 0 B 出来')
})

test('mediaKeyOf：local_id 跨分片撞号，所以会话与时间都要带上', () => {
  const a = mediaKeyOf({ talker: 'wxid_a', localId: 7, time: 100 })
  const b = mediaKeyOf({ talker: 'wxid_b', localId: 7, time: 100 })
  const c = mediaKeyOf({ talker: 'wxid_a', localId: 7, time: 200 })
  assert.notEqual(a, b)
  assert.notEqual(a, c)
  assert.equal(a, mediaKeyOf({ talker: 'wxid_a', localId: 7, time: 100 }), '同一个键必须稳定')
})

test('filterByTab：三档，顺序原样保留（侧车已按时间倒序给）', () => {
  const items = [
    mediaItem({ ...ITEM, localId: 1, kind: 'image' }),
    mediaItem({ ...ITEM, localId: 2, kind: 'video' }),
    mediaItem({ ...ITEM, localId: 3, kind: 'image' }),
  ]
  assert.deepEqual(filterByTab(items, 'all').map((i) => i.localId), [1, 2, 3])
  assert.deepEqual(filterByTab(items, 'image').map((i) => i.localId), [1, 3])
  assert.deepEqual(filterByTab(items, 'video').map((i) => i.localId), [2])
  assert.deepEqual(filterByTab(null, 'all'), [])
  assert.deepEqual(MEDIA_TABS, ['all', 'image', 'video'])
  assert.deepEqual(MEDIA_TAB_LABELS, { all: '全部', image: '图片', video: '视频' })
})

// ---------------------------------------------------------------------------
// 诚实性：不完整怎么说
// ---------------------------------------------------------------------------

test('completenessNote：完整时一个字都不说', () => {
  assert.equal(completenessNote({ total: 1204, truncated: false, truncatedTalkers: [] }).text, '')
  assert.equal(completenessNote({ total: 0, truncated: false }).text, '')
})

test('completenessNote：total 为 null 时说「不是全部」，且**不提任何总数**', () => {
  const note = completenessNote({ total: null, truncated: true, truncatedTalkers: ['a', 'b'] })
  assert.match(note.text, /2 个会话/)
  assert.match(note.text, /不是全部/)
  assert.doesNotMatch(note.text, /\d+\s*条/u, '不完整时不许给一个总数')
  assert.equal(note.truncatedCount, 2)
})

test('completenessNote：有表读不了时要单独说一句', () => {
  const note = completenessNote({ total: null, truncated: true, truncatedTalkers: [], scanned: { tables_failed: 3 } })
  assert.match(note.text, /3 张会话表读不了/)
})

test('skippedNote：0 时返回空串（不画），大于 0 时说清条数与原因', () => {
  assert.equal(skippedNote({ skipped: 0 }), '')
  assert.equal(skippedNote(undefined), '')
  assert.match(skippedNote({ skipped: 47 }), /47 张媒体还没下载到本机/)
  assert.match(skippedNote({ skipped: 1 }), /只在你看过之后才存下来/)
})

test('scannedSummary：只列说得出话的数（0 不提）', () => {
  assert.equal(scannedSummary({ rows: 0, images: 0, videos: 0, tables_queried: 0, unreadable: 0 }), '')
  const text = scannedSummary({ rows: 12, images: 9, videos: 3, tables_queried: 93, unreadable: 2 })
  assert.match(text, /12 条可打开的媒体（图片 9、视频 3）/)
  assert.match(text, /93 张会话表/)
  assert.match(text, /2 个文件读不到大小/)
})

// ---------------------------------------------------------------------------
// 四种「空」
// ---------------------------------------------------------------------------

test('emptyReason：没有账号 / 还在读', () => {
  assert.equal(emptyReason({ account: null, status: 'loading' }), 'no-account')
  assert.equal(emptyReason({ account: 'wxid_me', status: 'loading' }), 'loading')
  assert.equal(emptyReason({ account: 'wxid_me', status: 'idle' }), 'loading')
})

test('emptyReason：有东西 → ready', () => {
  assert.equal(emptyReason({ account: 'wxid_me', status: 'ready', count: 3, total: 3 }), 'ready')
  // 不完整但手上确实有：**照常画**，完整性由 `completenessNote` 那句话说。
  assert.equal(emptyReason({ account: 'wxid_me', status: 'ready', count: 3, total: null, truncated: true }), 'ready')
})

test('emptyReason：`env_not_ready` 靠 stage 分成「微信没运行」与「图片密钥没就绪」', () => {
  assert.equal(
    emptyReason({ account: 'wxid_me', status: 'error', error: { code: 'env_not_ready' } }),
    'env',
  )
  assert.equal(
    emptyReason({ account: 'wxid_me', status: 'error', error: { code: 'env_not_ready', stage: 'media' } }),
    'image-key',
  )
  // 侧车挂在异常上的 `error_code` 也认（与 `envelope.js` 同一口径）。
  assert.equal(
    emptyReason({ account: 'wxid_me', status: 'error', error: { code: 'tool_error', error_code: 'env_not_ready', stage: 'media' } }),
    'image-key',
  )
})

test('emptyReason：其它错误一律是 error —— **不伪装成「没有媒体」**', () => {
  for (const code of ['timeout', 'not_running', 'db_error', 'bad_response', 'internal_error']) {
    assert.equal(emptyReason({ account: 'wxid_me', status: 'error', error: { code } }), 'error', code)
  }
  assert.equal(emptyReason({ account: 'wxid_me', status: 'error', error: new Error('boom') }), 'error')
})

test('emptyReason：真 0 条且扫描完整 → no-media', () => {
  assert.equal(emptyReason({ account: 'wxid_me', status: 'ready', count: 0, total: 0 }), 'no-media')
})

test('emptyReason：判定走 `describeFailure` —— 侧车**默认的** stage（live）下「图片密钥没就绪」不说成「微信没运行」', () => {
  // 侧车 `vyra_live.live_fail(...)` 的默认 `stage='live'`（`tool_media_index` 这一版**没有任何一处**
  // 给 `stage:'media'`）。所以真机上「图片密钥没就绪」到页面时是这个形状：
  //   { code: 'env_not_ready', detail: '图片 AES 密钥还没抓过', stage: 'live' }
  // 以前页面自己写的那套判定只认 `stage === 'media'`，漏了「侧车默认 stage」这件事——但那条
  // 判据的另一种形态（工具层笼统码 + 挂在 `error_code` 上的 `env_not_ready`）以前就漏过：
  // 它被判成 `error`（「出错了」）。现在判定走 `describeFailure`，两种挂法都认（复审 C8）。
  const fromSidecar = { code: 'env_not_ready', message: '图片 AES 密钥还没抓过', stage: 'live' }
  const view = emptyView({ account: 'wxid_me', status: 'error', error: fromSidecar })
  // **同一个判定**：页面画的那句话必须与 `describeFailure` 说的一字不差，不能再有第二套说法。
  const failure = describeFailure(fromSidecar)
  assert.equal(view.reason, 'env')
  assert.equal(view.title, failure.title)
  assert.equal(view.hint, failure.hint)
  assert.match(view.detail, /图片 AES 密钥/u, '原始原因要露出来')

  // 工具层笼统码 + 挂着的 `env_not_ready`：`describeFailure` 说的是「微信没运行」（不是「出错了」）。
  const carried = { code: 'tool_error', error_code: 'env_not_ready', message: '图片 AES 密钥还没抓过', stage: 'live' }
  assert.equal(emptyReason({ account: 'wxid_me', status: 'error', error: carried }), 'env')
  assert.equal(describeFailure(carried).title, '微信没运行', '同一条判据要认出挂着的码')

  // 真正的「微信没运行」（侧车同样只给 stage:'live'）说的仍是「微信没运行」。
  const offline = { code: 'env_not_ready', message: '环境前置检查未通过：微信未运行', stage: 'live' }
  assert.equal(emptyView({ account: 'wxid_me', status: 'error', error: offline }).title, '微信没运行')
})

test('emptyReason：没有码的异常不冒充「微信没运行」，走「出错了」', () => {
  // `env` 是**结论**：侧车回来的 `env_not_ready` 才算。我们自己的裸异常（没有码）落到 error。
  assert.equal(emptyReason({ account: 'wxid_me', status: 'error', error: new Error('boom') }), 'error')
  assert.equal(describeFailure(new Error('boom')).env, false)
})

test('emptyReason：0 条但扫描不完整 → incomplete（真相是「这一批里没有」，既不是「没有」也不是「读不到」）', () => {
  for (const state of [
    { total: null },
    { total: 5, truncated: true },
    { total: 5, truncatedTalkers: 1 },
  ]) {
    assert.equal(
      emptyReason({ account: 'wxid_me', status: 'ready', count: 0, ...state }),
      'incomplete',
      JSON.stringify(state),
    )
  }
})

test('emptyView：incomplete 有自己的一句话 —— 说「没扫全」、建议放宽范围，**不说**「读不到」，也不请人贴原文', () => {
  const view = emptyView({
    account: 'wxid_me',
    status: 'ready',
    count: 0,
    total: null,
    truncated: true,
    truncatedTalkers: 3,
    scanned: { tables_failed: 2, skipped: 9 },
  })
  assert.equal(view.reason, 'incomplete')
  assert.doesNotMatch(view.title, /读不到/u, `不能长成「读不到」：${view.title}`)
  assert.doesNotMatch(view.hint, /反馈给开发者/u, '没有原文可贴时不许请人贴原文（复审 C2）')
  const saysIncomplete = (text) => text.includes('没有扫全') || text.includes('不完整')
  assert.ok(saysIncomplete(view.title) || saysIncomplete(view.hint), `要说清这次不完整：${view.title} / ${view.hint}`)
  assert.ok(view.hint.includes('近 7 天') && view.hint.includes('近 30 天'), `要建议放宽时间范围：${view.hint}`)
  assert.match(view.detail, /3 个会话/u, '要把「有几个会话没扫进来」说出来')
  assert.match(view.detail, /2 张会话表读不了/u)
  assert.match(view.detail, /9 张媒体还没下载/u)
  // 三种「空」的标题互不相同，且「没有媒体」「读不到」都不属于这一档。
  assert.notEqual(view.title, EMPTY_COPY['no-media'].title)
  assert.notEqual(view.title, EMPTY_COPY.error.title)
  assert.notEqual(view.title, EMPTY_COPY.env.title)
})

test('emptyView：incomplete 但没有具体证据（只有 total:null）时给一句通用说法，不编原因', () => {
  const view = emptyView({ account: 'wxid_me', status: 'ready', count: 0, total: null })
  assert.equal(view.reason, 'incomplete')
  assert.match(view.detail, /不完整/u)
})

test('EMPTY_COPY：每种空各有各的话，而且「没有媒体」只属于 no-media', () => {
  assert.deepEqual(EMPTY_REASONS, ['env', 'image-key', 'no-media', 'incomplete', 'error'])
  assert.match(EMPTY_COPY.env.title, /微信没运行/)
  assert.match(EMPTY_COPY['image-key'].title, /图片解密密钥/)
  assert.match(EMPTY_COPY['image-key'].hint, /点开一张图/)
  assert.match(EMPTY_COPY['no-media'].title, /这个时间范围里没有媒体/)
  assert.match(EMPTY_COPY['no-media'].hint, /近 7 天/)
  assert.ok(EMPTY_COPY.incomplete.title.includes('扫全'), `要说清这次没扫全：${EMPTY_COPY.incomplete.title}`)
  assert.doesNotMatch(EMPTY_COPY.incomplete.hint, /反馈给开发者/u)
  assert.match(EMPTY_COPY.error.title, /读不到媒体/)
  for (const reason of ['env', 'image-key', 'incomplete', 'error']) {
    // 「没有扫全」不算「没有媒体」：比的是 no-media 那一句**原话**，不是「含有『没有』」。
    assert.ok(
      !EMPTY_COPY[reason].title.includes('这个时间范围里没有媒体'),
      `${reason} 不许长成「没有媒体」：${EMPTY_COPY[reason].title}`,
    )
  }
  const titles = new Set(EMPTY_REASONS.map((reason) => EMPTY_COPY[reason].title))
  assert.equal(titles.size, EMPTY_REASONS.length, '每种空态的标题必须互不相同')
})

test('emptyView：ready 时是 null（页面据此画网格）；其余每种都带标题+怎么做', () => {
  assert.equal(emptyView({ account: 'wxid_me', status: 'ready', count: 2, total: 2 }), null)
  const view = emptyView({
    account: 'wxid_me',
    status: 'error',
    error: { code: 'env_not_ready', message: 'ERROR: EnvError: 环境前置检查未通过' },
  })
  assert.equal(view.reason, 'env')
  assert.ok(view.title && view.hint)
  assert.match(view.detail, /环境前置检查未通过/, '原始原因要留出来（用户截图能对得上）')

  const none = emptyView({ account: 'wxid_me', status: 'ready', count: 0, total: 0 })
  assert.equal(none.reason, 'no-media')
  assert.equal(none.detail, '', '「真没有」不是错误，不带原始报错')
})

// ---------------------------------------------------------------------------
// 显示格式（Asia/Shanghai，与 format.js 同口径）
// ---------------------------------------------------------------------------

test('dayText / clockText：按东八区取，与进程时区无关', () => {
  // 2026-01-15 20:00 上海 = 12:00 UTC = 07:00 纽约（当天）。三个时区看到的「哪一天」都是 15 日。
  assert.equal(dayText(1_768_478_400), '2026-01-15')
  assert.equal(clockText(1_768_478_400), '20:00')
  // 上海 00:30 = UTC 前一天 16:30：按 UTC 算会得到 14 日，这里必须是 15 日。
  const earlyMorning = Math.floor(new Date('2026-01-15T00:30:00+08:00').getTime() / 1000)
  assert.equal(dayText(earlyMorning), '2026-01-15')
  assert.equal(clockText(earlyMorning), '00:30', '午夜是 00:xx，不是 24:xx')
})

test('sizeText：与 format.js 的 bytesLabel 同一套进制', () => {
  assert.equal(sizeText(0), '')
  assert.equal(sizeText(undefined), '')
  assert.equal(sizeText(512), '512 B')
  assert.equal(sizeText(2048), '2.0 KB')
  assert.equal(sizeText(5 * 1024 * 1024), '5.0 MB')
})
// ---------------------------------------------------------------------------
// 删缓存的结局（复审 C3：`removed:false` 不许说成「已删掉」）
// ---------------------------------------------------------------------------

test('deleteOutcome：真删掉了才说「已删掉」', () => {
  const out = deleteOutcome({ removed: true, bytes: 2048, file: 'x.png' }, { name: '小王' })
  assert.equal(out.removed, true)
  assert.match(out.notice, /已删掉「小王」/u)
  assert.match(out.notice, /原文件没动/u, '谁都要知道微信里的那份不会被删')
})

test('deleteOutcome：removed:false 说「本来就没有本地缓存」，**绝不**说「已删掉」', () => {
  for (const result of [{ removed: false, bytes: 0, file: null }, undefined, {}]) {
    const out = deleteOutcome(result, { name: '小王' })
    assert.equal(out.removed, false, JSON.stringify(result))
    assert.doesNotMatch(out.notice, /已删掉/u, `没删到不许说「已删掉」：${out.notice}`)
    assert.match(out.notice, /本来就没有/u)
    assert.match(out.notice, /原文件没动/u)
  }
  // 没有名字时也不编一个。
  assert.match(deleteOutcome({ removed: false }, null).notice, /这条/u)
})

// ---------------------------------------------------------------------------
// 换号：上一号的条目一条都不能画（复审 C6）
// ---------------------------------------------------------------------------

test('itemsForAccount：只画当前账号的那一批；账号对不上或不知道是谁的，一条都不给', () => {
  const items = [{ key: 'a' }, { key: 'b' }]
  assert.deepEqual(itemsForAccount(items, 'wxid_me', 'wxid_me'), items)
  assert.deepEqual(itemsForAccount(items, 'wxid_other', 'wxid_me'), [], '上一号的条目不许画')
  assert.deepEqual(itemsForAccount(items, null, 'wxid_me'), [], '不知道是谁查的，就不画')
  assert.deepEqual(itemsForAccount(items, 'wxid_me', null), [], '还没有账号')
  assert.deepEqual(itemsForAccount(null, 'wxid_me', 'wxid_me'), [])
})