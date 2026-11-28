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
  emptyReason,
  emptyView,
  filterByTab,
  mediaItem,
  mediaKeyOf,
  scannedSummary,
  sizeText,
  skippedNote,
} from '../../lib/live/resources.js'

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

test('emptyReason：0 条但扫描不完整 → error（真相是「这一批里没有」）', () => {
  for (const state of [
    { total: null },
    { total: 5, truncated: true },
    { total: 5, truncatedTalkers: 1 },
  ]) {
    assert.equal(
      emptyReason({ account: 'wxid_me', status: 'ready', count: 0, ...state }),
      'error',
      JSON.stringify(state),
    )
  }
})

test('EMPTY_COPY：四种各有各的话，而且「没有媒体」只属于 no-media', () => {
  assert.deepEqual(EMPTY_REASONS, ['env', 'image-key', 'no-media', 'error'])
  assert.match(EMPTY_COPY.env.title, /微信没运行/)
  assert.match(EMPTY_COPY['image-key'].title, /图片解密密钥/)
  assert.match(EMPTY_COPY['image-key'].hint, /点开一张图/)
  assert.match(EMPTY_COPY['no-media'].title, /这个时间范围里没有媒体/)
  assert.match(EMPTY_COPY['no-media'].hint, /近 7 天/)
  assert.match(EMPTY_COPY.error.title, /读不到媒体/)
  for (const reason of ['env', 'image-key', 'error']) {
    assert.doesNotMatch(EMPTY_COPY[reason].title, /没有媒体/, `${reason} 不许长成「没有媒体」`)
  }
  const titles = new Set(EMPTY_REASONS.map((reason) => EMPTY_COPY[reason].title))
  assert.equal(titles.size, 4, '四种空态的标题必须互不相同')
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
