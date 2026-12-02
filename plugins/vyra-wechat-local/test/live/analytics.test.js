// `lib/live/analytics.js` —— 聊天分析页的**纯函数**门禁。
//
// 本任务里最要紧的两条性质，先钉的也是它们：
//
//   1. **排除一个会话，每个数字都变小**（不是「把那一行藏起来」）：总数、我/对方/系统、
//      每日曲线、类型占比、小时/星期直方图都要真的扣掉那一家贡献的那一份；
//   2. **不完整的扫描不许画成完整的**：`total` 是 `null` 时怎么排除都还是 `null`，
//      页面永远有一句「这次没扫全」。
//
// 之后才是时区（与 `stats.test.js` 同一条纪律：与进程 `TZ` 无关）与缓存形状。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  ANALYTICS_CACHE,
  DEGRADED_COPY,
  TOP_ROWS,
  analyticsFromCache,
  applyExclusions,
  cacheMismatch,
  completeness,
  contactLabel,
  donutSlices,
  exclusionNote,
  exclusionSet,
  fillDaily,
  loadAnalytics,
  nextDay,
  normalizeStats,
  pageStage,
  saveAnalytics,
  splitLine,
  stampText,
  totalNote,
  typeLabel,
} from '../../lib/live/analytics.js'
import { createCache } from '../../lib/live/cache.js'

/** 侧车 `live_stats` 的一份完整返回（本机形状，数字自洽）。 */
function stats(overrides = {}) {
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
    byType: { 1: 60, 3: 20, 49: 15, 10000: 5 },
    byDay: [{ day: '2026-11-26', count: 30 }, { day: '2026-11-27', count: 40 }, { day: '2026-11-28', count: 30 }],
    byHour: Array.from({ length: 24 }, (_, hour) => (hour === 10 ? 60 : 0)).map((n, hour) => (hour === 21 ? 40 : n)),
    byWeekday: [10, 20, 15, 10, 10, 20, 15],
    topContacts: [
      { talker: 'wxid_a', name: '小王', count: 50 },
      { talker: 'wxid_b', name: '小李', count: 30 },
      { talker: 'gh_promo', name: '某某号', count: 20 },
    ],
    scanned: { tables_total: 3, tables_queried: 3, tables_failed: 0, rows: 100 },
    ...overrides,
  }
}

/** 侧车按会话给的拆分（排除时要扣的那一份）。 */
const COUNTS = {
  'gh_promo': {
    count: 20,
    mine: 0,
    theirs: 20,
    system: 0,
    byType: { 49: 15, 1: 5 },
    byDay: { '2026-11-28': 20 },
    byHour: Object.assign(Array(24).fill(0), { 21: 20 }),
    byWeekday: [0, 0, 0, 0, 0, 20, 0],
  },
}

// ---------------------------------------------------------------------------
// ① 排除必须让每个数字变小
// ---------------------------------------------------------------------------

test('排除一个会话：总数、我/对方/系统、排行都减少，且扣的是它真的贡献的那一份', () => {
  const before = normalizeStats(stats())
  const after = applyExclusions(before, ['gh_promo'], { counts: COUNTS })
  assert.equal(after.total, 80, '总数要少 20（不是只把那一行藏起来）')
  assert.equal(after.mine, 40, '这个会话没有我发的消息，我就不该变')
  assert.equal(after.theirs, 35, '对方少了 20')
  assert.equal(after.system, 5)
  assert.equal(after.removed, 20)
  assert.deepEqual(after.topContacts.map((row) => row.talker), ['wxid_a', 'wxid_b'])
  // 入参不动：页面拿 before 当「排除之前」的那一份对照着画。
  assert.equal(before.total, 100)
  assert.equal(before.topContacts.length, 3)
})

test('排除同时扣每日曲线、类型占比、小时与星期直方图（四张图一起变小）', () => {
  const before = normalizeStats(stats())
  const after = applyExclusions(before, ['gh_promo'], { counts: COUNTS })
  const day = (list, key) => list.find((row) => row.day === key)?.count ?? 0
  assert.equal(day(before.byDay, '2026-11-28'), 30)
  assert.equal(day(after.byDay, '2026-11-28'), 10, '那一家在 11-28 说的 20 条要扣掉')
  assert.equal(day(after.byDay, '2026-11-27'), 40, '别的天不动')
  assert.equal(after.byType['49'], undefined, '链接/文件：15 - 15 = 0，这一类整个消失')
  assert.equal('49' in after.byType, false, '扣到 0 的类型不在环形图里留一条 0 长的扇区')
  assert.equal(after.byType['1'], 55, '文字：60 - 5')
  assert.equal(after.byType['3'], 20)
  // 直方图的**合计**必须等于新的总数：图与数字对不上，比少扣一条更让人不信。
  assert.equal(after.byHour.reduce((a, b) => a + b, 0), after.total)
  assert.equal(after.byWeekday.reduce((a, b) => a + b, 0), after.total)
  assert.equal(after.byDay.reduce((a, b) => a + b.count, 0), after.total)
  assert.equal(after.byType && Object.values(after.byType).reduce((a, b) => a + b, 0), after.total)
  assert.equal(after.byHour[21], 20, '21 点：40 - 20')
})

test('不排除任何东西时原样返回，且明确标出「没有扣」', () => {
  const before = normalizeStats(stats())
  for (const empty of [[], new Set(), {}, null, undefined, 'gh_promo']) {
    const same = applyExclusions(before, empty)
    assert.equal(same.total, 100)
    assert.deepEqual(same.excluded, [])
    assert.equal(same.removed, 0)
    assert.equal(same.topContacts.length, 3)
  }
})

test('排除的话术要点名数量与少掉的条数', () => {
  const after = applyExclusions(normalizeStats(stats()), ['gh_promo'], { counts: COUNTS })
  assert.match(exclusionNote(after), /已排除 1 个会话/u)
  assert.match(exclusionNote(after), /少了 20 条/u)
  assert.equal(exclusionNote(applyExclusions(normalizeStats(stats()), [])), '', '没有排除就不画那一句')
})

// 复审 C3：`degraded` 是「按会话的拆分没存下来」的诚实信号。它不能只是一个**只写不读**
// 的字段——复审把它删掉整套门禁全绿，正说明没有东西依赖它。下面的用例把它两段都钉住：
// Host 什么时候置真，以及页面怎么把那句话画出来（冒烟的第 12 组画那一句）。
test('拿不到某家的拆分时标 degraded，并说「曲线没有扣」（不假装扣过）', () => {
  // ① 根本没给 `counts`（调用方连这一本账都没传）。
  const noCounts = applyExclusions(normalizeStats(stats()), ['gh_promo'])
  assert.equal(noCounts.degraded, true, '一条拆分都没有：曲线没扣，必须说出来')
  assert.ok(exclusionNote(noCounts).includes(DEGRADED_COPY), `要画出「曲线没有扣」那一句：${exclusionNote(noCounts)}`)
  assert.match(DEGRADED_COPY, /曲线没有扣/u)
  // ② **真机上最常见的那一种**：侧车只给「扫到了的那几家」的细账，被排除的一家如果
  //    `unknown` 或这段时间一条都没有，`exclusions` 里就缺它——而 `analytics-data.js`
  //    的 `exclusionDetails()` 永远返回一个**对象**（缺人时就是 `{}`，不是 `null`），
  //    所以 `if (!counts)` 那一条兜不住，必须由「这一家没拿到拆分」那一条置真。
  const missingOne = applyExclusions(normalizeStats(stats()), ['gh_promo'], { counts: { wxid_a: COUNTS.gh_promo } })
  assert.equal(missingOne.degraded, true, '被排除的那一家不在 counts 里：它的曲线没有扣')
  assert.ok(exclusionNote(missingOne).includes(DEGRADED_COPY))
  // ③ 拆分的账齐全时**不许**说这句话（一句天天可见的警告，等于没有）。
  const full = applyExclusions(normalizeStats(stats()), ['gh_promo'], { counts: COUNTS })
  assert.equal(full.degraded, false)
  assert.ok(!exclusionNote(full).includes(DEGRADED_COPY))

  // 复审变异（两种都试过）：删掉 `if (!counts) degraded = true` → ① 红；
  // 删掉循环里 `else degraded = true` → ② 红。
})

test('拆分的账比总数还大：标记 clamped（总数扣到 0，不出现负数）', () => {
  // `counts` 与总数不是同一次扫出来的（库被清理过 / 缓存是上一版侧车写的）。
  const stale = applyExclusions(normalizeStats(stats({ total: 10, totalExact: true })), ['gh_promo'], { counts: COUNTS })
  assert.equal(stale.total, 0, '总数扣到 0 为止，不出现负数')
  assert.equal(stale.clamped, true)
  // 拆分的账是**齐全**的（侧车给了这一家），所以这里不该多说一句「曲线没有扣」——
  // 曲线确实扣了。`degraded` 只在「拿不到拆分」时说，否则那句话天天可见、等于没有。
  assert.equal(stale.degraded, false, '这一家拿到了拆分，曲线确实扣了')
})

test('每日曲线认侧车的两种形状（对象 map 与 {day,count} 数组），且都排好序', () => {
  // 侧车 `live_stats` 给的是对象（`stats.js` 的 perDay 口径）；只认数组会让曲线悄悄全 0。
  const fromMap = normalizeStats(stats({ byDay: { '2026-11-28': 3, '2026-11-26': 1 } }))
  assert.deepEqual(fromMap.byDay, [{ day: '2026-11-26', count: 1 }, { day: '2026-11-28', count: 3 }])
  const fromList = normalizeStats(stats({ byDay: [{ day: '2026-11-28', count: 3 }, { day: '2026-11-26', count: 1 }] }))
  assert.deepEqual(fromList.byDay, fromMap.byDay, '两种形状归一之后必须一模一样')
  // 坏行 / 坏值直接丢掉，不变成 0 计数的一天。
  assert.deepEqual(
    normalizeStats(stats({ byDay: { '2026-11-27': 2, 'not-a-day': 5, '2026-11-26': -1 } })).byDay,
    [{ day: '2026-11-27', count: 2 }],
  )
})

// ---------------------------------------------------------------------------
// ② 不完整的扫描永远不完整
// ---------------------------------------------------------------------------

test('total 为 null 时，怎么排除都还是 null（null - 5 不是 0，也不是 -5）', () => {
  const partial = normalizeStats(stats({ total: null, totalExact: false, truncated: true, truncatedTalkers: ['wxid_a'] }))
  assert.equal(partial.total, null, '侧车说不完整时，那只「像模像样」的数不能留下来')
  const after = applyExclusions(partial, ['gh_promo'], { counts: COUNTS })
  assert.equal(after.total, null, '排除不能把「不知道」变成「0」')
  assert.equal(after.theirs, 35, '能扣的仍然要扣（那是它真的贡献的）')
})

test('侧车说 totalExact:false 却给了数字：normalizeStats 一律置 null', () => {
  assert.equal(normalizeStats(stats({ totalExact: false })).total, null)
  assert.equal(normalizeStats(stats({ totalExact: undefined })).total, null, '老侧车没有这个字段 = 不知道')
  assert.equal(normalizeStats(stats({ totalExact: true, total: -3 })).total, null)
})

// 复审 C7：`total` 缺席（`undefined`，不是 `normalizeStats` 的产物，但 `applyExclusions`
// 是导出函数）时归一成 `null`——与 `normalizeStats` 的输出形状一致，页面不必同时认两种「不知道」。
test('total 缺席归一成 null（不是原样透传一个 undefined）', () => {
  const halfCached = normalizeStats(stats())
  delete halfCached.total
  const after = applyExclusions(halfCached, ['gh_promo'], { counts: COUNTS })
  assert.equal(after.total, null, '「不知道」只有一种写法')
  assert.ok(!Object.hasOwn(after, 'total') || after.total === null)
  assert.match(totalNote(after), /没扫全/u)
  assert.equal(exclusionNote(after).includes('总数不给'), true)
})

test('不完整时页面一定有话说，而且说法里不出现任何总数', () => {
  const failed = completeness(normalizeStats(stats({ total: null, totalExact: false, scanned: { tables_total: 5, tables_queried: 4, tables_failed: 1, rows: 80 } })))
  assert.equal(failed.complete, false)
  assert.match(failed.note, /1 张会话表读不了/u)
  const capped = completeness(normalizeStats(stats({ total: null, totalExact: false, truncated: true, truncatedTalkers: ['wxid_a', 'wxid_b'] })))
  assert.match(capped.note, /2 个会话/u)
  for (const one of [failed, capped]) assert.ok(!/\d{2,}/u.test(one.note.replace(/\d+ 张|\d+ 个/u, '')), one.note)
})

test('完整的扫描不画那一句', () => {
  const ok = completeness(normalizeStats(stats()))
  assert.equal(ok.complete, true)
  assert.equal(ok.note, '')
  assert.match(totalNote(normalizeStats(stats())), /一共 100 条/u)
})

// 复审 C3：「不知道总数」这个原因**真的会走到**。
//
// 走上来的条件是「侧车给了个像样的 `total`，但自己说 `totalExact: false`」：
// `normalizeStats` 把 `total` 置成 `null`、`scanned.tables_failed` 是 0、
// `truncatedTalkers` 是空的——另外两个原因都不成立，只剩这一个能说。
//
// 为什么以前没人钉：现行侧车在 `exact` 为假时**本来就不给** `total`，于是同一份输入
// 会同时命中「tables」或「talkers」。可侧车终究是另一份代码（老版本、将来的一版、
// 或者以后改成给一个估计值），这里钉的是**我们这一侧**在那种输入下的判定，
// 而不是「今天的侧车恰好不会这么给」。
test('侧车给了数字却说「不确定」：这个原因能走到，且说法里不出现任何总数', () => {
  const unsure = normalizeStats(stats({ totalExact: false }))
  assert.equal(unsure.total, null, 'normalizeStats 先把那个数字拿掉（这是它该做的）')
  const verdict = completeness(unsure)
  assert.equal(verdict.complete, false)
  assert.deepEqual(verdict.reasons, [{ kind: 'unknown-total', count: 0 }],
    '这张输入下另外两个原因都不成立，唯一说得出的就是「不知道总数」')
  assert.match(verdict.note, /不完整/u)
  assert.ok(!/一共 \d+/u.test(verdict.note), `不许含一个数字冒充总数：${verdict.note}`)
  // 复审变异：删掉 `reasons.push({ kind: 'unknown-total' })` 这一行就红（reasons 会变空）。
})

test('「一共多少条」在没扫全时不给数字', () => {
  const note = totalNote(normalizeStats(stats({ total: null, totalExact: false, scanned: { tables_total: 3, tables_queried: 2, tables_failed: 1, rows: 80 } })))
  assert.ok(!/一共 \d+/u.test(note), `不许报一个「一共 N 条」：${note}`)
  assert.match(note, /没扫全/u)
  assert.match(note, /80 条/u, '能说的数字（这次扫到多少）照说')
})

// ---------------------------------------------------------------------------
// ③ 时区与日期（与 stats.test.js 同一条纪律：与进程 TZ 无关）
// ---------------------------------------------------------------------------

test('「上次分析于 X」按 Asia/Shanghai，与进程时区无关', async () => {
  // 2026-11-28T08:20:00Z = 上海 16:20
  const stamp = Date.UTC(2026, 10, 28, 8, 20, 0)
  assert.equal(stampText(stamp), '2026-11-28 16:20')
  // 同一毫秒在上海是 **次日** 00:30（UTC 是前一天 16:30）：换进程 TZ 也必须说 01-01。
  assert.equal(stampText(Date.UTC(2025, 11, 31, 16, 30, 0)), '2026-01-01 00:30')
  const { execFileSync } = await import('node:child_process')
  const script = `
    import { stampText } from ${JSON.stringify(new URL('../../lib/live/analytics.js', import.meta.url).href)}
    process.stdout.write(stampText(${stamp}))
  `
  for (const zone of ['UTC', 'America/New_York', 'Asia/Shanghai']) {
    const out = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
      env: { ...process.env, TZ: zone },
      encoding: 'utf8',
    })
    assert.equal(out, '2026-11-28 16:20', `TZ=${zone} 时同一毫秒必须还是上海 16:20`)
  }
})

test('非法时间给空串，不画 1970', () => {
  for (const bad of [0, -1, null, undefined, NaN, 'abc']) assert.equal(stampText(bad), '')
})

test('每日曲线铺成连续自然日（缺的那天补 0，跨月跨年都对）', () => {
  const filled = fillDaily([{ day: '2026-11-27', count: 5 }, { day: '2026-11-30', count: 2 }])
  assert.deepEqual(filled.map((row) => row.day), ['2026-11-27', '2026-11-28', '2026-11-29', '2026-11-30'])
  assert.deepEqual(filled.map((row) => row.count), [5, 0, 0, 2])
  assert.deepEqual(fillDaily([], { startDay: '2026-12-31', endDay: '2027-01-02' }).map((row) => row.day),
    ['2026-12-31', '2027-01-01', '2027-01-02'])
  assert.equal(nextDay('2028-02-28'), '2028-02-29', '闰年')
  assert.equal(nextDay('2027-02-28'), '2027-03-01')
})

test('近 30 天：以范围为准铺满 30 个点，超过护栏只留最近的那一段', () => {
  const filled = fillDaily([{ day: '2026-11-28', count: 3 }], { startDay: '2026-10-30', endDay: '2026-11-28' })
  assert.equal(filled.length, 30)
  assert.equal(filled[0].day, '2026-10-30')
  assert.equal(filled[29].count, 3)
  const long = fillDaily([], { startDay: '2025-01-01', endDay: '2026-11-28', max: 62 })
  assert.equal(long.length, 62)
  assert.equal(long[long.length - 1].day, '2026-11-28', '截断要留最近的那一段')
})

// `fillDaily` 的两种入参形状。**这两条是专门为了「改回只认数组」不会再静默通删的**：
// 报里说修好并加了回归用例，但复审把 `Object.entries` 那一段改回 `: []` 之后整套门禁
// 仍然全绿——因为原来的两条用例喂的都是数组。真机上「每日曲线整条贴在 0 上」那个 bug
// 就藏在这个缝里：侧车给的 `byDay` 是**对象**，数组只在缓存里。
test('fillDaily 认对象 map（侧车的形状），与数组形式铺出来的结果一模一样', () => {
  const fromMap = fillDaily({ '2026-11-28': 3, '2026-11-26': 1 })
  const fromList = fillDaily([{ day: '2026-11-26', count: 1 }, { day: '2026-11-28', count: 3 }])
  assert.deepEqual(fromMap, fromList, '对象与数组两种形状必须铺出同一份')
  assert.deepEqual(fromMap, [
    { day: '2026-11-26', count: 1 },
    { day: '2026-11-27', count: 0 },
    { day: '2026-11-28', count: 3 },
  ], '中间那天补 0，两端的数**不许**变成 0（只认数组时这里会整条全 0）')
})

test('fillDaily 同时给 map 与 startDay/endDay（页面就是这么调的）', () => {
  // `analytics-blocks.js` 的 `DailyBlock` 传的是 `stats.byDay`（对象）**加** range 的两端。
  const filled = fillDaily({ '2026-11-26': 5, '2026-11-28': 3 }, { startDay: '2026-11-25', endDay: '2026-11-29' })
  assert.deepEqual(filled, [
    { day: '2026-11-25', count: 0 },
    { day: '2026-11-26', count: 5 },
    { day: '2026-11-27', count: 0 },
    { day: '2026-11-28', count: 3 },
    { day: '2026-11-29', count: 0 },
  ], '范围的两端要在、中间的空档补 0、有消息的两天保留原数')
})

// ---------------------------------------------------------------------------
// ④ 排除表与缓存
// ---------------------------------------------------------------------------

test('排除表认数组也认对象，去重、去空、不认识的一律当没有', () => {
  assert.deepEqual([...exclusionSet(['a', 'a', '', '  ', 'b'])], ['a', 'b'])
  assert.deepEqual([...exclusionSet({ a: true, b: false, c: 1 })], ['a', 'c'])
  assert.deepEqual([...exclusionSet(null)], [])
  assert.deepEqual([...exclusionSet('a')], [], '一个字符串不是「排除一家」，而是读不懂')
})

test('持久的存储：写进去再读出来是同一份，且带 savedAt', () => {
  const root = mkdtempSync(join(tmpdir(), 'wl-analytics-'))
  try {
    const cache = createCache(root)
    const view = {
      savedAt: Date.UTC(2026, 10, 28, 8, 20, 0),
      range: { start: 1764349200, end: 1764435599, preset: '7d', startDay: '2026-11-28', endDay: '2026-11-28', days: 1 },
      excluded: ['gh_promo'],
      stats: applyExclusions(normalizeStats(stats()), ['gh_promo'], { counts: COUNTS }),
    }
    saveAnalytics(cache, 'wxid_me', view)
    const back = loadAnalytics(cache, 'wxid_me')
    assert.ok(back, '读回来不该是 null')
    assert.equal(back.savedAt, view.savedAt)
    assert.equal(back.stats.total, 80, '缓存里存的就是**排除之后**那一份（页面不会再算第二遍）')
    assert.deepEqual(back.excluded, ['gh_promo'])
    assert.equal(back.range.preset, '7d')
    // 落盘的文件名就是 `analytics.json`（brief 钉死的）。
    assert.equal(ANALYTICS_CACHE, 'analytics')
    assert.equal(cache.read('wxid_me', ANALYTICS_CACHE, 1).savedAt, view.savedAt)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('缓存读不懂就回到 null（欢迎页），不抛、也不编一个「上次分析于 1970」', () => {
  assert.equal(analyticsFromCache(null), null)
  assert.equal(analyticsFromCache({}), null)
  assert.equal(analyticsFromCache({ savedAt: 0, range: { start: 1, end: 2 }, stats: stats() }), null, '没有时间戳不算「上次分析」')
  assert.equal(analyticsFromCache({ savedAt: 1, range: null, stats: stats() }), null, '没有范围不算')
  const ok = analyticsFromCache({ savedAt: 1, range: { start: 1, end: 2 }, stats: stats() })
  assert.ok(ok)
  assert.equal(ok.stats.total, 100)
})

test('缓存与当前条件对不上时要说明白（不能说成「这是最新的」）', () => {
  const cached = analyticsFromCache({
    savedAt: 1,
    range: { start: 100, end: 200, startDay: '2026-11-01', endDay: '2026-11-07', preset: '7d' },
    excluded: ['wxid_a'],
    stats: stats(),
  })
  const same = cacheMismatch(cached, { start: 100, end: 200, startDay: '2026-11-01', endDay: '2026-11-07' }, ['wxid_a'])
  assert.equal(same.stale, false, '一模一样就不该啰嗦')
  const moved = cacheMismatch(cached, { start: 300, end: 400, startDay: '2026-11-28', endDay: '2026-11-28' }, [])
  assert.equal(moved.stale, true)
  assert.match(moved.note, /2026-11-01 至 2026-11-07/u)
  assert.match(moved.note, /2026-11-28 至 2026-11-28/u)
  assert.match(moved.note, /排除的会话与上次不一样/u)
})

// ---------------------------------------------------------------------------
// ⑤ 背后的状态、图表数据与文案
// ---------------------------------------------------------------------------

test('失败先判、再判有没有账号（失败不许伪装成欢迎页）', () => {
  const env = Object.assign(new Error('微信没运行'), { code: 'env_not_ready' })
  assert.equal(pageStage({ status: 'error', error: env, account: null }), 'env', '没有账号时也要先说出真实失败')
  const other = Object.assign(new Error('侧车超时'), { code: 'timeout' })
  assert.equal(pageStage({ status: 'error', error: other }), 'error')
  assert.equal(pageStage({ status: 'ready', error: null, account: null }), 'no-account')
  assert.equal(pageStage({ status: 'welcome', error: null, account: 'wxid_me' }), 'welcome')
  assert.equal(pageStage({ status: 'loading', error: null, account: 'wxid_me' }), 'loading')
  assert.equal(pageStage({ status: 'ready', error: null, account: 'wxid_me' }), 'ready')
})

test('环形图的扇区按条数降序，超出上限时合成一块**真实的**「其它」', () => {
  const slices = donutSlices({ 1: 50, 3: 30, 49: 10, 34: 6, 47: 3, 42: 1, 50: 1 })
  assert.equal(slices.length, 6)
  assert.deepEqual(slices.map((row) => row.count), [50, 30, 10, 6, 3, 2])
  assert.equal(slices[5].name, '其它')
  assert.equal(slices[5].rest, 2, '「其它」里包着 2 类')
  assert.equal(slices.reduce((sum, row) => sum + row.count, 0), 101, '合计必须等于总数（不估算）')
  assert.deepEqual(donutSlices({}).length, 0)
})

test('类型名认得出常见的那几类，认不出的照实说「类型 N」', () => {
  assert.equal(typeLabel('1'), '文字')
  assert.equal(typeLabel(43), '视频')
  assert.equal(typeLabel('10000'), '系统')
  assert.equal(typeLabel('999'), '其它（类型 999）')
  assert.equal(typeLabel(''), '其它')
})

test('「我 / 对方 / 系统」那一行：系统消息单独说，不并进任何一边', () => {
  assert.equal(splitLine({ mine: 40, theirs: 55, system: 5 }), '我发了 40 条，对方 55 条，另有 5 条系统消息。')
  assert.equal(splitLine({ mine: 1, theirs: 2, system: 0 }), '我发了 1 条，对方 2 条。')
})

test('联系人的名字：拿不到真名时说「未命名」并把 id 放进 title', () => {
  assert.deepEqual(contactLabel({ talker: 'wxid_a', name: '小王' }), { text: '小王', title: '小王' })
  assert.deepEqual(contactLabel({ talker: 'wxid_a', name: 'wxid_a' }), { text: '未命名', title: 'wxid_a' })
})

test('name 与 talker 相同但是**人名**时照常显示（topContacts 的形状）', () => {
  // `live_stats` 的 topContacts 是 `{talker: 人名, name: 人名}`：
  // 侧车把发送人的显示名同时填进两个字段。
  //
  // 旧规则「name === talker → 未命名」按**会话行**的语义写的（会话的 talker 是 wxid），
  // 用在 topContacts 上就把所有人都判成没名字——2026-12-02 用户截图里
  // 「跟谁聊得最多」五个全叫「未命名」，名字其实一直在数据里。
  assert.deepEqual(
    contactLabel({ talker: '钟钟钟欧尼（旅游一部）', name: '钟钟钟欧尼（旅游一部）' }),
    { text: '钟钟钟欧尼（旅游一部）', title: '钟钟钟欧尼（旅游一部）' },
  )
  assert.deepEqual(
    contactLabel({ talker: '严子云。', name: '严子云。' }),
    { text: '严子云。', title: '严子云。' },
  )
})

test('真像 id 的说法仍判成未命名（wxid / 群号 / 公众号）', () => {
  for (const id of ['wxid_bmr50soxlyen22', '12345678@chatroom', 'gh_abc123']) {
    const label = contactLabel({ talker: id, name: id })
    assert.equal(label.text, '未命名', `${id} 不该当人名显示`)
    assert.equal(label.title, id, `${id} 要留在 title 里`)
  }
  // `unknown` 是侧车对"反解不出发送人"的占位，它**不在** ID_PATTERN 里，
  // 所以会照常显示成 `unknown`。这是有意的：显示 `unknown` 比显示「未命名」更诚实
  // （后者会让人以为是"某个人没名字"，前者说明"这条消息的发送人没解析出来"）。
  assert.equal(contactLabel({ talker: 'unknown', name: 'unknown' }).text, 'unknown')
})

test('排行上限是个正的整数（页面按它截）', () => {
  assert.ok(Number.isSafeInteger(TOP_ROWS) && TOP_ROWS > 0)
})
