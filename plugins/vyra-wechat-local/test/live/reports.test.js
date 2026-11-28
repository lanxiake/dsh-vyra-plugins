// `lib/live/reports.js` —— 年度报告页那份**纯逻辑**的钉子。
//
// 年界是「差一天」的经典现场，所以最先钉的就是它：
//   `2024-12-31 23:59:59`（上海）属于 2024——尽管它在 UTC 里已经是 2025-01-01 了。
// 之后是连续天数（跨年不拆）、渐进年份表（先给缓存、超时降级）、双人对比（0 与「不知道」
// 必须分开），最后是这一页容易说错的几句话。
//
// 与 `stats.test.js` 同一条纪律：**与进程时区无关**——不改 `TZ` 也能过，改了 `TZ` 结论不变。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  WORD_ROWS,
  busiestDay,
  currentYear,
  dualLine,
  dualSummary,
  exportText,
  heatLevel,
  heatmapCells,
  incompleteNote,
  longestStreak,
  monthCounts,
  nextDayText,
  pageStage,
  splitLine,
  streakOf,
  streakText,
  wordRows,
  wordScale,
  wordTone,
  yearList,
  yearNote,
  yearOf,
  yearOptions,
  yearRange,
} from '../../lib/live/reports.js'

/** 上海墙上时间 → unix 秒（与 `stats.test.js` 的 `shanghai()` 同一个写法）。 */
function shanghai(y, mo, d, h = 12, mi = 0, s = 0) {
  return Date.UTC(y, mo, d, h - 8, mi, s) / 1000
}

const tick = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// ---------------------------------------------------------------------------
// 年界：先钉这个
// ---------------------------------------------------------------------------

test('年界按上海算，而且是闭区间：2024-12-31 23:59:59 属于 2024', () => {
  const range = yearRange(2024)

  // `2024-12-31 23:59:59`（上海）那一秒**必须在** 2024 里。
  const lastSecond = shanghai(2024, 11, 31, 23, 59, 59)
  assert.equal(range.end, lastSecond, 'end 就是上海 12-31 23:59:59 那一秒（不是次年 0 点）')
  assert.ok(lastSecond <= range.end && lastSecond >= range.start, '最后一秒落在区间里')

  // 它在 UTC 里是 2024-12-31 15:59:59，而按 UTC 的「2025 起点」看它已经是 2025 了。
  assert.equal(new Date(lastSecond * 1000).toISOString(), '2024-12-31T15:59:59.000Z')
  assert.equal(yearOf(lastSecond), 2024, '这一秒在报告里算 2024 年')

  // 区间的两个邻居各钉一次：外面一秒就不在 2024 了。
  assert.equal(yearOf(range.start - 1), 2023, 'start 前一秒是 2023')
  assert.equal(yearOf(range.end + 1), 2025, 'end 后一秒是 2025')

  // 上海 2025-01-01 00:00:00 = UTC 2024-12-31 16:00：按 UTC 算年界会把它算进 2024。
  const firstOf2025 = shanghai(2025, 0, 1, 0, 0, 0)
  assert.equal(new Date(firstOf2025 * 1000).toISOString(), '2024-12-31T16:00:00.000Z')
  assert.equal(yearOf(firstOf2025), 2025, '元旦 0 点那一刻属于新的一年')
  assert.equal(yearRange(2025).start, firstOf2025)
})

test('年界的字符串与秒数对得上：startDay / endDay', () => {
  const range = yearRange(2025)
  assert.equal(range.year, 2025)
  assert.equal(range.startDay, '2025-01-01')
  assert.equal(range.endDay, '2025-12-31')
  // 两端各自落在名字所说的那一天（`yearOf` / `dayKey` 都是上海口径）。
  assert.equal(yearOf(range.start), 2025)
  assert.equal(yearOf(range.end), 2025)
  // 一整年的秒数就是 365 天（2025 不是闰年）；2024 是闰年，多一天。
  assert.equal(range.end - range.start + 1, 365 * 86_400)
  assert.equal(yearRange(2024).end - yearRange(2024).start + 1, 366 * 86_400)
})

test('yearRange 认不出的年份当场抛 bad_args（不静默给一个别的年份）', () => {
  for (const bad of [2024.5, '2024', null, undefined, NaN, 1969, 2101]) {
    assert.throws(() => yearRange(bad), (err) => err.code === 'bad_args', `yearRange(${String(bad)}) 必须抛 bad_args`)
  }
})

test('currentYear 按上海算：UTC 的 12 月 31 日 16:00 已经是新的一年', () => {
  assert.equal(currentYear(Date.UTC(2024, 11, 31, 15, 59, 59)), 2024)
  assert.equal(currentYear(Date.UTC(2024, 11, 31, 16, 0, 0)), 2025)
  assert.equal(currentYear(new Date(Date.UTC(2025, 0, 1, 3, 0, 0))), 2025)
})

test('年界与进程时区无关（TZ 换成 UTC / New_York / Shanghai 结论一样）', () => {
  const original = process.env.TZ
  const results = []
  try {
    for (const tz of ['UTC', 'America/New_York', 'Asia/Shanghai']) {
      process.env.TZ = tz
      results.push(JSON.stringify({
        range: yearRange(2024),
        year: yearOf(shanghai(2024, 11, 31, 23, 59, 59)),
        current: currentYear(Date.UTC(2024, 11, 31, 16, 0, 0)),
        streak: longestStreak(['2024-12-31', '2025-01-01']),
      }))
    }
  } finally {
    if (original === undefined) delete process.env.TZ
    else process.env.TZ = original
  }
  assert.equal(results[1], results[0], 'America/New_York 与 UTC 必须一样')
  assert.equal(results[2], results[0], 'Asia/Shanghai 与 UTC 必须一样')
})

// ---------------------------------------------------------------------------
// 连续天数
// ---------------------------------------------------------------------------

test('连续天数按本地日期去重后求最长', () => {
  const days = ['2026-01-01', '2026-01-02', '2026-01-03', '2026-01-05']
  assert.equal(longestStreak(days), 3)
  // 顺序无关、重复也只算一天。
  assert.equal(longestStreak(['2026-01-05', '2026-01-03', '2026-01-02', '2026-01-02', '2026-01-01']), 3)
})

test('连续天数**不**被年界拆开：12-30 / 12-31 / 01-01 是连着的 3 天', () => {
  assert.equal(longestStreak(['2024-12-30', '2024-12-31', '2025-01-01']), 3,
    '跨年那两天是相邻的日历日，不能因为年份变了就断开')
  // 差一天就不是连续的：01-01 之后是 01-02，不是 01-03。
  assert.equal(longestStreak(['2024-12-30', '2024-12-31', '2025-01-03']), 2)
})

test('闰年的 02-29 也算一天：02-28 / 02-29 / 03-01 是 3 天', () => {
  assert.equal(longestStreak(['2024-02-28', '2024-02-29', '2024-03-01']), 3)
  // 2023 没有 02-29：那天不存在，不参与（也不会把它当 03-01 的邻居）。
  assert.equal(longestStreak(['2023-02-28', '2023-02-29', '2023-03-01']), 2)
})

test('streakOf 给得出最长那一段的首尾；认不出的日期跳过而不是断开', () => {
  const streak = streakOf(['2026-01-01', 'not-a-day', '2026-01-02', '2026-01-03', '2026-01-10'])
  assert.equal(streak.days, 3)
  assert.equal(streak.from, '2026-01-01')
  assert.equal(streak.to, '2026-01-03')
  // 侧车给的是对象（只有有消息的天），数组也给——两种都认。
  assert.equal(streakOf({ '2026-01-01': 1, '2026-01-02': 5 }).days, 2)
  assert.equal(streakOf([{ day: '2026-01-01' }, { day: '2026-01-02' }]).days, 2)
  assert.deepEqual(streakOf([]), { days: 0, from: '', to: '' })
  assert.deepEqual(streakOf(null), { days: 0, from: '', to: '' })
})

// ---------------------------------------------------------------------------
// 渐进年份表
// ---------------------------------------------------------------------------

test('年份表：**同步**就把缓存里的年份交出来，不等扫描', async () => {
  let resolve
  const fetched = new Promise((r) => { resolve = r })
  const list = yearList({
    cached: [{ year: 2025, count: 1200 }],
    fetch: () => fetched,
    timeoutMs: 10_000,
    now: Date.UTC(2026, 5, 1),
  })
  // 同步返回：扫描还没回来，年份已经在手上了。
  assert.equal(list.pending, true)
  assert.deepEqual(list.years, [{ year: 2025, count: 1200 }], '缓存里的那一年先给出来')
  assert.equal(list.note, 'cached')
  assert.equal(list.source, 'cached')
  // 扫描回来之后换成真的那一份（带上新学到的 2024）。
  resolve({ years: [{ year: 2024, count: 30 }, { year: 2025, count: 1500 }] })
  const settled = await list.settled
  assert.equal(settled.degraded, false)
  assert.deepEqual(settled.years, [{ year: 2024, count: 30 }, { year: 2025, count: 1500 }])
})

test('年份表：扫描超时**降级成已知年份**，不抛、不空、不卡页面', async () => {
  const never = new Promise(() => {})
  const started = Date.now()
  const list = yearList({
    cached: [{ year: 2024, count: 7 }],
    known: [2025],
    fetch: () => never,
    timeoutMs: 20,
    now: Date.UTC(2026, 5, 1),
  })
  // 同步返回就已经能用：缓存那一年带条数，已知那一年「还没数过」。
  assert.deepEqual(list.years, [{ year: 2024, count: 7 }, { year: 2025, count: null }],
    '缓存里的年份带上条数，已知年份补进来（count 是 null，不是 0）')
  const settled = await list.settled
  assert.ok(Date.now() - started < 1000, '超时就该立刻交出降级的那一份')
  assert.equal(settled.degraded, true)
  assert.equal(settled.timedOut, true)
  assert.deepEqual(settled.years, [{ year: 2024, count: 7 }, { year: 2025, count: null }],
    '降级不是空表：已知的年份照样能选')
})

test('年份表：扫描**失败**也降级（error 带原因），选择器照样能用', async () => {
  const list = yearList({
    cached: [{ year: 2025, count: 3 }],
    fetch: async () => { throw new Error('侧车 15 秒没有回应') },
    timeoutMs: 5000,
    now: Date.UTC(2026, 5, 1),
  })
  const settled = await list.settled
  assert.equal(settled.degraded, true)
  assert.equal(settled.timedOut, false)
  assert.match(String(settled.error?.message), /15 秒/)
  assert.deepEqual(settled.years, [{ year: 2025, count: 3 }], '失败不吞掉缓存里的年份')
})

test('年份表：没有缓存、没有已知年份时是空表（不是「有 0 条」），也不开始扫', async () => {
  const list = yearList({ now: Date.UTC(2026, 5, 1) })
  assert.deepEqual(list.years, [])
  assert.equal(list.source, 'empty')
  assert.equal(list.note, '')
  assert.equal(list.pending, false, '没给 fetch 就不该假装在扫')
  assert.equal(list.current, 2026)
  const settled = await list.settled
  assert.deepEqual(settled.years, [])
  assert.equal(settled.degraded, false)
})

test('年份表：坏行跳过；同一个年份重复时带上条数的那一条赢', async () => {
  const list = yearList({
    cached: [{ year: '2025', count: 10 }, { year: 2025, count: null }, { year: 'x' }, { year: 1800, count: 1 }],
    timeoutMs: 1000,
    now: Date.UTC(2026, 5, 1),
  })
  assert.deepEqual(list.years, [{ year: 2025, count: 10 }], '先见到 10，后来的 null 不许把它抹掉')
})

test('yearOptions 把「今年」补进来：用户今年才第一次打开这一页也能选', () => {
  const rows = yearOptions([{ year: 2025, count: 1200 }, { year: 2024, count: 30 }],
    { now: Date.UTC(2026, 0, 15) })
  assert.deepEqual(rows.map((row) => row.year), [2026, 2025, 2024], '从大到小')
  assert.equal(rows[0].count, null, '今年还没数过：null，不是 0')
})

// ---------------------------------------------------------------------------
// 双人对比：0 与「不知道」必须分开
// ---------------------------------------------------------------------------

test('dualSummary：两侧都有数时各给各的，共同话题只收两边都说过一次以上的词', () => {
  const summary = dualSummary(
    { total: 120 },
    { total: 80 },
    {
      words: [
        { word: '天气', mine: 9, theirs: 7 },
        { word: '加班', mine: 12, theirs: 0 },
        { word: '晚安', mine: 0, theirs: 20 },
        { word: ' ', mine: 1, theirs: 1 },
      ],
      byDay: { '2025-01-01': 3, '2025-01-02': 1 },
    },
  )
  assert.equal(summary.aCount, 120)
  assert.equal(summary.bCount, 80)
  assert.equal(summary.total, 200)
  assert.deepEqual(summary.commonWords, [{ word: '天气', mine: 9, theirs: 7, total: 16 }],
    '只在我这边（加班）或只在对方那边（晚安）的都不是「共同」')
  assert.equal(summary.longestStreak, 2)
  assert.equal(summary.noReply, false)
})

test('dualSummary：对方 0 条是**真的 0**，不是「不知道」', () => {
  const summary = dualSummary({ count: 40 }, { count: 0 }, { words: [{ word: '在吗', mine: 3, theirs: 0 }] })
  assert.equal(summary.aCount, 40)
  assert.equal(summary.bCount, 0)
  assert.deepEqual(summary.commonWords, [], '对方一句没说，就没有「共同话题」')
  assert.equal(summary.noReply, true, '对方一条都没回：页面要能换一句话说')
  assert.equal(dualLine(summary).tone, 'one-sided')
  assert.match(dualLine(summary).text, /对方一条都没回/u)
})

test('dualSummary：一侧**缺席**（total: null / 没有数据）是「不知道」，不是 0', () => {
  for (const missing of [null, undefined, { total: null }, { count: null }, { total: 'x' }]) {
    const summary = dualSummary({ total: 10 }, missing)
    assert.equal(summary.bCount, null, `缺席的那一侧必须是 null：${JSON.stringify(missing)}`)
    assert.equal(summary.total, null, '一侧不知道，合计也就不知道')
    assert.equal(summary.noReply, false, '不知道不等于「没回」')
  }
  // 两侧都缺席：全 null、连续 0、共同话题空。
  const none = dualSummary(null, null)
  assert.deepEqual(
    [none.aCount, none.bCount, none.total, none.longestStreak, none.commonWords.length],
    [null, null, null, 0, 0],
  )
  // 只有 Array 这种怪形状也当不知道（不当 0，也不当条数）。
  assert.equal(dualSummary([1, 2, 3], { total: 5 }).aCount, null)
})

// C4：`countOrNull` 的 null 分支。坏值 / 负数一律「不知道」，**不许**悄悄变成「真的是 0」。
// 复审的 M5a 把 `null` 分支改成 `0`，门禁全绿——因为此前没有一条喂过坏值。
test('dualSummary：坏值 / 负数是「不知道」（null），不是 0', () => {
  // 负数：侧车算错时可能给出来；当成 0 会把「算错了」说成「一条没说」。
  for (const bad of [-5, -1]) {
    assert.equal(dualSummary({ total: bad }, { total: 10 }).aCount, null, `total: ${bad} 必须当不知道`)
    assert.equal(dualSummary({ total: 10 }, { total: bad }).bCount, null, `对方 total: ${bad} 同样`)
    assert.equal(dualSummary({ count: bad }, { count: 3 }).aCount, null, `count: ${bad} 同样`)
  }
  // 非整数 / 非有限 / 非数字：全是「不知道」。
  for (const bad of [1.5, NaN, Infinity, -Infinity, '12', {}, []]) {
    assert.equal(dualSummary({ total: bad }, { total: 5 }).aCount, null, `${JSON.stringify(bad)} 认不出就当不知道`)
  }
  // 坏值不许被当成 0 用：「对方一条都没回」是**结论**，出处必须是已知的 0。
  const bad = dualSummary({ total: 3 }, { total: -5 })
  assert.equal(bad.bCount, null)
  assert.equal(bad.total, null, '一侧不知道，合计也就不知道')
  assert.equal(bad.noReply, false, '算不出来的对方 `bCount` 不是「没回」')
  assert.equal(dualLine(bad).tone, 'unknown', '画出来是「不比」，不是「对方一条都没回」')
})

// C5a：`oneSided` —— 一侧**已知为 0** 时共同话题必空（上游自相矛盾也不许画）。
// 复审的 M7 把 `oneSided` 恒设为 `false`，门禁全绿：此前只有 `bCount: 0` 且夹具词为空的那一条。
test('dualSummary：任一侧是已知的 0，共同话题一律为空（哪怕上游给了两边都有的词）', () => {
  const words = [{ word: '天气', mine: 9, theirs: 7 }]
  // 对方 0：词里却说对方说过 7 次——以上游的条数为准。
  const bZero = dualSummary({ count: 20 }, { count: 0 }, { words })
  assert.equal(bZero.bCount, 0)
  assert.deepEqual(bZero.commonWords, [], '对方一句话没说，就不可能有「共同话题」')
  // 我 0：同样成立（这一侧此前完全没有钉子）。
  const aZero = dualSummary({ count: 0 }, { count: 20 }, { words })
  assert.equal(aZero.aCount, 0)
  assert.deepEqual(aZero.commonWords, [], '一侧 0 条时「共同」也不成立')
  // 对照：两侧都不是 0 时，同一个词要留下来——否则上面两条可以靠「永远返回空」蒙过去。
  const both = dualSummary({ count: 20 }, { count: 20 }, { words })
  assert.deepEqual(both.commonWords.map((row) => row.word), ['天气'], '两侧都有话时共同话题照常给')
})

// C5b：`noReply` 需要 `aCount > 0`（复审 M6 删掉这条，门禁全绿）。
test('dualSummary：noReply 只在「我确实说过、对方确实是 0」时为 true', () => {
  assert.equal(dualSummary({ count: 40 }, { count: 0 }).noReply, true, '我说了 40 条、对方 0 条：他一条都没回')
  // 我自己也是 0：不是「他没回我」，是两个人这一年没聊——`dualLine` 另有「没有互发消息」那一句。
  const bothZero = dualSummary({ count: 0 }, { count: 0 })
  assert.equal(bothZero.noReply, false, '两个人都没说，谈不上「对方没回」')
  assert.match(dualLine(bothZero).text, /没有互发消息/u)
  // 我这一侧**不知道**：不许说「他没回」——那要拿我的条数当证据。
  const unknownMine = dualSummary(null, { count: 0 })
  assert.equal(unknownMine.aCount, null)
  assert.equal(unknownMine.noReply, false, '不知道我说了多少条，就不能断言「他没回」')
  assert.equal(dualLine(unknownMine).tone, 'unknown')
  // 对方不是 0：当然不是「没回」。
  assert.equal(dualSummary({ count: 40 }, { count: 3 }).noReply, false)
})

test('dualSummary：连续天数取两侧的并集（任何一方说话就算那天聊过）', () => {  const summary = dualSummary({ total: 3 }, { total: 3 }, {
    byDay: [{ '2025-01-01': 1 }, { '2025-01-02': 2, '2025-01-03': 1 }],
  })
  assert.equal(summary.longestStreak, 3, '我 01-01、对方 01-02 与 01-03：合起来连着 3 天')
})

test('dualSummary：同数按词码位排序，同一批数据每次顺序一样', () => {
  const words = [
    { word: 'b 词', mine: 1, theirs: 1 },
    { word: 'a 词', mine: 1, theirs: 1 },
    { word: '多 词', mine: 5, theirs: 5 },
  ]
  const order = dualSummary({ total: 1 }, { total: 1 }, { words }).commonWords.map((row) => row.word)
  assert.deepEqual(order, ['多 词', 'a 词', 'b 词'])
  const again = dualSummary({ total: 1 }, { total: 1 }, { words: [...words].reverse() }).commonWords
  assert.deepEqual(again.map((row) => row.word), order, '输入顺序不影响结果')
})

test('dualLine：两侧相等 / 都没说 / 一侧更大，各说各的话', () => {
  assert.match(dualLine({ aCount: 5, bCount: 5 }).text, /正好一样多/u)
  assert.match(dualLine({ aCount: 0, bCount: 0 }).text, /没有互发消息/u)
  assert.equal(dualLine({ aCount: 30, bCount: 10 }).tone, 'mine')
  assert.match(dualLine({ aCount: 30, bCount: 10 }).text, /^你说了 30 条/u)
  assert.equal(dualLine({ aCount: 10, bCount: 30 }).tone, 'theirs')
  assert.equal(dualLine({ aCount: null, bCount: 5 }).tone, 'unknown', '有一条不知道就不比')
  assert.match(dualLine({ aCount: null, bCount: 5 }).text, /不比/u)
})

test('streakText：0 天与 1 天各说各的话，不出现「连续 0 天」', () => {
  assert.equal(streakText({ days: 0 }), '')
  assert.match(streakText({ days: 1, from: '2025-01-01' }), /只有 2025-01-01 这一天/u)
  assert.match(streakText({ days: 3, from: '2025-01-01', to: '2025-01-03' }), /最长连续 3 天/u)
  assert.match(streakText({ days: 3 }), /最长连续 3 天有消息。/u)
})

// ---------------------------------------------------------------------------
// 词云
// ---------------------------------------------------------------------------

test('wordRows：排序、合并重复的同一个词、坏行跳过、按上限截断', () => {
  const rows = wordRows([
    { word: '加班', mine: 1, theirs: 1 },
    { word: '加班', mine: 9, theirs: 3 },
    { word: '天气', mine: 0, theirs: 2 },
    { word: '' },
    null,
    { word: '  ' },
  ])
  assert.deepEqual(rows.map((row) => [row.word, row.total]), [['加班', 12], ['天气', 2]],
    '同一个词只留一处（取大的那一次），空词跳过')
  const many = Array.from({ length: WORD_ROWS + 5 }, (_, i) => ({ word: `词${i}`, mine: i + 1, theirs: 0 }))
  assert.equal(wordRows(many).length, WORD_ROWS)
  assert.equal(wordRows(many, { limit: 3 }).length, 3)
})

test('wordScale / wordTone：字号 1–5 档，色调按「谁说得更多」分三档', () => {
  const all = [{ total: 100 }, { total: 1 }]
  assert.equal(wordScale({ total: 100 }, all), 5)
  assert.equal(wordScale({ total: 0 }, all), 1)
  assert.equal(wordScale({ total: 1 }, all) >= 1, true)
  assert.equal(wordScale({ total: 5 }, []), 1, '没有参照就最小，不画满格')
  assert.equal(wordTone({ mine: 9, theirs: 1 }).tone, 'mine')
  assert.equal(wordTone({ mine: 1, theirs: 9 }).tone, 'theirs')
  assert.equal(wordTone({ mine: 5, theirs: 5 }).tone, 'shared')
  assert.equal(wordTone({ mine: 0, theirs: 0 }).tone, 'none')
})

// ---------------------------------------------------------------------------
// 热力图与月份条
// ---------------------------------------------------------------------------

test('heatmapCells 只列有消息的天，按日期升序；heatLevel 用对数分档', () => {
  const cells = heatmapCells({ '2025-03-02': 5, '2025-01-01': 120, '2025-02-09': 0, 'bad': 1 })
  assert.deepEqual(cells.map((cell) => [cell.key, cell.count]), [['2025-01-01', 120], ['2025-03-02', 5]],
    '0 条与坏日期都不进格子（「那天没聊」不该画成最浅的一格）')
  assert.equal(cells[0].month, 1)
  assert.equal(heatLevel(120, 120), 4)
  assert.equal(heatLevel(0, 120), 0)
  assert.equal(heatLevel(1, 0), 1, '没有参照时给最浅的一档，不是 0')
  // C7：中段——对数与线性在这里给出**不同的**档位（复审 M13 把对数换线性，门禁全绿）。
  // 对数：ceil(log(61)/log(121) * 4) = ceil(3.44) = 4；线性：ceil(0.5 * 4) = 2。
  // 这一档的意义就是「一天 120 条、另一天 60 条：差的是一半，不该掉到第 2 档」。
  assert.equal(heatLevel(60, 120), 4, '一半的量应当是中上档（对数），不是被线性压到第 2 档')
  // 再钉两个中段点，避免「恰好这一个数对上」：log1p 下 12/120 → 3、1/120 → 1（最浅）。
  assert.equal(heatLevel(12, 120), 3, '十分之一也是中档（对数把低位抬起来）')
  assert.equal(heatLevel(1, 120), 1, '最少的一天仍是最浅一档')
})

test('busiestDay 与 monthCounts：一年 12 个月，缺的月份是 0（完整时才是已知的 0）', () => {
  const view = { totalExact: true, byDay: { '2025-01-01': 5, '2025-01-31': 3, '2025-07-04': 9 } }
  assert.deepEqual(busiestDay(view.byDay), { key: '2025-07-04', month: 7, day: 4, count: 9 })
  const months = monthCounts(view)
  assert.equal(months.length, 12)
  assert.equal(months[0].count, 8)
  assert.equal(months[6].count, 9)
  assert.equal(months[1].count, 0)
  assert.equal(months[1].known, true, '这一年是完整的，所以「2 月没有消息」是已知的事实')
  const partial = monthCounts({ totalExact: false, byDay: { '2025-01-01': 5 } })
  assert.equal(partial[1].known, false, '没扫全时「2 月没有」只是「这一批里没有」')
})

test('nextDayText 跨月、跨年、闰年都对', () => {
  assert.equal(nextDayText('2024-12-31'), '2025-01-01')
  assert.equal(nextDayText('2024-02-28'), '2024-02-29')
  assert.equal(nextDayText('2023-02-28'), '2023-03-01')
  assert.equal(nextDayText('bad'), 'bad')
})

// ---------------------------------------------------------------------------
// 文案与判定
// ---------------------------------------------------------------------------

test('yearNote：total 为 null 时**不许**报一个数；0 条是另一句话', () => {
  assert.match(yearNote({ year: 2025, total: 1820 }), /2025 年一共 1820 条消息/u)
  assert.match(yearNote({ year: 2025, total: 0 }), /一条消息都没有/u)
  const partial = yearNote({ year: 2025, total: null, scanned: { rows: 120 } })
  assert.match(partial, /扫到了 120 条/u)
  assert.doesNotMatch(partial, /一共 \d+ 条/u, '不完整时不许出现「一共 N 条」')
  assert.match(yearNote({ year: 2025, total: null }), /不给总数/u)
})

test('splitLine：系统消息单独说；一条都不知道时不说', () => {
  assert.equal(splitLine({ total: 10, mine: 4, theirs: 5, system: 1 }), '我发了 4 条，对方 5 条，另有 1 条系统消息。')
  assert.equal(splitLine({ total: 10, mine: 4, theirs: 6, system: 0 }), '我发了 4 条，对方 6 条。')
  assert.equal(splitLine({ total: null, mine: 0, theirs: 0, system: 0 }), '', '什么都不知道就别编')
})

test('incompleteNote：只在真的不完整时说话，并点名缺在哪', () => {
  assert.equal(incompleteNote({ totalExact: true, total: 5, scanned: { tables_failed: 0 } }), '')
  assert.match(incompleteNote({ totalExact: false, total: null, scanned: { tables_failed: 2 } }), /2 张会话表读不了/u)
  assert.match(
    incompleteNote({ totalExact: false, total: null, truncatedTalkers: ['a', 'b'], scanned: { tables_failed: 0 } }),
    /2 个会话消息太多/u,
  )
  assert.match(incompleteNote({ totalExact: false, total: null }), /这次扫描的结果不完整/u)
})

test('pageStage：**失败先判**，环境问题与其它错误分开，没有账号也有自己的话', () => {
  assert.equal(pageStage({ status: 'error', error: { code: 'env_not_ready', message: '微信未运行' }, account: 'wxid' }), 'env')
  assert.equal(pageStage({ status: 'error', error: { code: 'timeout', message: '侧车超时' }, account: 'wxid' }), 'error')
  assert.equal(pageStage({ status: 'ready', account: null }), 'no-account')
  assert.equal(pageStage({ status: 'ready', account: 'wxid' }), 'ready')
  assert.equal(pageStage({ status: 'loading', account: 'wxid' }), 'loading')
  assert.equal(pageStage({ status: 'welcome', account: 'wxid' }), 'welcome')
})

test('exportText：成功给出路径，失败带路径与下一步（不只说「失败了」）', () => {
  assert.match(exportText({ path: '/tmp/微信 Live/2025-年度报告.pdf' }), /已导出到 .*2025-年度报告/u)
  const failed = exportText({ path: '/tmp/x', error: Object.assign(new Error('ENOSPC'), { code: 'cache_write_failed' }) })
  assert.match(failed, /没导出成/u)
  assert.match(failed, /\/tmp\/x/u)
  assert.match(failed, /检查磁盘剩余空间/u)
  assert.equal(exportText(null), '')
})
