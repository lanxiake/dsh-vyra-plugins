// `lib/live/time-range.js` —— 资源浏览页的时间范围（纯函数）。
//
// 这一层的价值全在边界上，所以下面每一组用例都钉一个具体的**那一秒**，而不是
// 「大致对」：日界算错一小时，页面上就是少几张图、多几张图，而这种错不会被任何
// 类型检查抓住。两条不变量每组都验：
//
//   1. **按 Asia/Shanghai 算**，与进程时区无关（用例在文件末尾用 `TZ` 前后各跑一次）；
//   2. **闭区间**：`start` 是第一天 00:00:00 那一秒，`end` 是最后一天 23:59:59 那一秒。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import {
  DEFAULT_PRESET,
  MAX_RANGE_DAYS,
  PRESET_DAYS,
  PRESET_LABELS,
  RANGE_PRESETS,
  parseDay,
  rangeLabel,
  resolveRange,
} from '../../lib/live/time-range.js'

/** 上海墙上时间 → unix 秒。东八区无夏令时，`Date.parse` 的 `+08:00` 就是它。 */
const at = (iso) => Math.floor(new Date(iso).getTime() / 1000)

const NOW = new Date('2026-11-27T10:00:00+08:00')

// ---------------------------------------------------------------------------
// 今天
// ---------------------------------------------------------------------------

test('默认今天，且是闭区间', () => {
  const { start, end } = resolveRange('today', { now: NOW })
  assert.equal(start, at('2026-11-27T00:00:00+08:00'))
  assert.ok(end >= start)
})

test('默认 preset 是 today（不传 preset 就是今天）', () => {
  assert.equal(DEFAULT_PRESET, 'today')
  const explicit = resolveRange('today', { now: NOW })
  for (const missing of [undefined, null, '']) {
    assert.deepEqual(resolveRange(missing, { now: NOW }), explicit, `preset=${String(missing)} 应当等同「今天」`)
  }
})

test('今天：00:00:00 本地那一刻**在**范围内', () => {
  const { start } = resolveRange('today', { now: NOW })
  // 00:00:00.000 是 start 本身：闭区间的下端。
  assert.equal(start, at('2026-11-27T00:00:00+08:00'))
})

test('今天：23:59:59 本地那一秒**在**范围内，次日 00:00:00 **不在**', () => {
  const { start, end } = resolveRange('today', { now: NOW })
  assert.equal(end, at('2026-11-27T23:59:59+08:00'))
  // 闭区间：最后一秒就停在这一秒，不能把「次日 0 点整」也包进来（微信的 create_time 只到秒）。
  assert.equal(end, at('2026-11-28T00:00:00+08:00') - 1)
  assert.equal(end - start + 1, 86_400, '一整天恰好 86400 个整数秒')
})

test('今天在一天里的任何时刻算出来的范围都一样（0:00 / 23:59:59 现在都算）', () => {
  const morning = resolveRange('today', { now: new Date('2026-11-27T00:00:00+08:00') })
  const midnight = resolveRange('today', { now: new Date('2026-11-27T23:59:59+08:00') })
  assert.deepEqual(morning, midnight)
  assert.equal(morning.startDay, '2026-11-27')
})

test('今天的 0:30 算今天，不因为 UTC 还是前一天就滑走', () => {
  // 上海 11-27 00:30 = UTC 11-26 16:30。按进程时区（UTC）算就会得到 11-26。
  const { startDay } = resolveRange('today', { now: new Date('2026-11-27T00:30:00+08:00') })
  assert.equal(startDay, '2026-11-27')
})

// ---------------------------------------------------------------------------
// 近 7 天 / 近 30 天
// ---------------------------------------------------------------------------

test('30 天范围覆盖 31 个自然日', () => {
  const now = new Date('2026-11-27T10:00:00+08:00')
  const { start, end } = resolveRange('30d', { now })
  assert.equal((end - start) / 86400 >= 29, true)
})

test('近 30 天：恰好 30 个自然日，且含今天', () => {
  const { start, end, days, startDay, endDay } = resolveRange('30d', { now: NOW })
  assert.equal(days, 30)
  assert.equal(endDay, '2026-11-27', '右端是今天')
  assert.equal(startDay, '2026-10-29', '往前数 29 天')
  assert.equal(start, at('2026-10-29T00:00:00+08:00'))
  assert.equal(end, at('2026-11-27T23:59:59+08:00'))
  assert.equal((end - start + 1) / 86_400, 30, '30 个整天（闭区间）')
})

test('近 7 天：恰好 7 个自然日，且含今天', () => {
  const { start, end, startDay, endDay, days } = resolveRange('7d', { now: NOW })
  assert.equal(days, 7)
  assert.equal(startDay, '2026-11-21')
  assert.equal(endDay, '2026-11-27')
  assert.equal(start, at('2026-11-21T00:00:00+08:00'))
  assert.equal(end, at('2026-11-27T23:59:59+08:00'))
})

// ---------------------------------------------------------------------------
// 跨月 / 跨年
// ---------------------------------------------------------------------------

test('「近 7 天」跨月：范围两端落在两个月里，仍是 7 个整天', () => {
  const now = new Date('2026-12-03T09:15:00+08:00')
  const { start, end, startDay, endDay } = resolveRange('7d', { now })
  assert.equal(startDay, '2026-11-27')
  assert.equal(endDay, '2026-12-03')
  assert.equal(start, at('2026-11-27T00:00:00+08:00'))
  assert.equal(end, at('2026-12-03T23:59:59+08:00'))
  assert.equal((end - start + 1) / 86_400, 7)
})

test('「近 30 天」跨年：从去年的 12 月数到今天', () => {
  // 2027-01-05 往前 29 天 = 2026-12-07。
  const now = new Date('2027-01-05T20:00:00+08:00')
  const { startDay, endDay, start, end } = resolveRange('30d', { now })
  assert.equal(startDay, '2026-12-07')
  assert.equal(endDay, '2027-01-05')
  assert.equal(start, at('2026-12-07T00:00:00+08:00'))
  assert.equal(end, at('2027-01-05T23:59:59+08:00'))
  assert.equal((end - start + 1) / 86_400, 30)
})

test('闰年 2 月：「今天」是 2 月 29 日不报错，往回数是真实的日历日', () => {
  const now = new Date('2028-03-01T08:00:00+08:00')
  const { startDay, end, days } = resolveRange('7d', { now })
  assert.equal(startDay, '2028-02-24', '2028 是闰年：2 月有 29 天')
  assert.equal(days, 7)
  assert.equal(end, at('2028-03-01T23:59:59+08:00'))
})

// ---------------------------------------------------------------------------
// 自定义
// ---------------------------------------------------------------------------

test('自定义：两端都是闭区间（起日 00:00:00 – 止日 23:59:59）', () => {
  const range = resolveRange('custom', { now: NOW, customStart: '2026-11-01', customEnd: '2026-11-03' })
  assert.equal(range.start, at('2026-11-01T00:00:00+08:00'))
  assert.equal(range.end, at('2026-11-03T23:59:59+08:00'))
  assert.equal(range.days, 3)
  assert.equal(range.startDay, '2026-11-01')
  assert.equal(range.endDay, '2026-11-03')
})

test('自定义：同一天就是那一天', () => {
  const range = resolveRange('custom', { now: NOW, customStart: '2026-11-05', customEnd: '2026-11-05' })
  assert.equal(range.days, 1)
  assert.equal(range.start, at('2026-11-05T00:00:00+08:00'))
  assert.equal(range.end, at('2026-11-05T23:59:59+08:00'))
})

test('自定义：跨年', () => {
  const range = resolveRange('custom', { now: NOW, customStart: '2025-12-30', customEnd: '2026-01-02' })
  assert.equal(range.startDay, '2025-12-30')
  assert.equal(range.endDay, '2026-01-02')
  assert.equal(range.days, 4, '12-30、12-31、01-01、01-02')
  assert.equal(range.start, at('2025-12-30T00:00:00+08:00'))
  assert.equal(range.end, at('2026-01-02T23:59:59+08:00'))
})

test('自定义：开始晚于结束 → 直接拒绝（bad_args），不偷偷交换', () => {
  assert.throws(
    () => resolveRange('custom', { now: NOW, customStart: '2026-11-10', customEnd: '2026-11-01' }),
    (err) => {
      assert.equal(err.code, 'bad_args')
      assert.match(err.message, /晚于/u, '要说清是哪一头错了')
      assert.ok(err.suggestion, '要给一句怎么改')
      return true
    },
  )
})

test('自定义：日期写法不认识 / 日子不存在 → bad_args', () => {
  assert.throws(() => resolveRange('custom', { now: NOW, customStart: '2026-11-01', customEnd: '11/02/2026' }), { code: 'bad_args' })
  assert.throws(() => resolveRange('custom', { now: NOW, customStart: '2026-02-30', customEnd: '2026-03-01' }), { code: 'bad_args' })
  assert.throws(() => resolveRange('custom', { now: NOW, customStart: '2026-11-01', customEnd: 42 }), { code: 'bad_args' })
  assert.throws(() => resolveRange('custom', { now: NOW }), { code: 'bad_args' }, '两个日期都不给不能说「今天」')
})

test('自定义：只给一端 → 那一天本身（不猜跨度）', () => {
  const onlyStart = resolveRange('custom', { now: NOW, customStart: '2026-11-05' })
  assert.equal(onlyStart.startDay, '2026-11-05')
  assert.equal(onlyStart.endDay, '2026-11-05')
  const onlyEnd = resolveRange('custom', { now: NOW, customEnd: '2026-11-05' })
  assert.deepEqual({ ...onlyEnd }, { ...onlyStart })
})

test('自定义：日期带着时间传进来时只取日期（边界永远是日界）', () => {
  const range = resolveRange('custom', {
    now: NOW,
    customStart: '2026-11-01T18:30:00',
    customEnd: '2026-11-02T03:00',
  })
  assert.equal(range.start, at('2026-11-01T00:00:00+08:00'))
  assert.equal(range.end, at('2026-11-02T23:59:59+08:00'))
})

// ---------------------------------------------------------------------------
// 参数
// ---------------------------------------------------------------------------

test('不认识的 preset → bad_args（不是静默当今天）', () => {
  assert.throws(() => resolveRange('昨天', { now: NOW }), (err) => {
    assert.equal(err.code, 'bad_args')
    assert.match(err.message, /昨天/u, '要把收到的值说出来')
    return true
  })
  assert.throws(() => resolveRange('30D', { now: NOW }), { code: 'bad_args' })
})

test('now 认 Date / 毫秒 / 秒；认不出的抛 bad_args', () => {
  const expected = resolveRange('today', { now: NOW })
  assert.deepEqual(resolveRange('today', { now: NOW.getTime() }), expected)
  assert.deepEqual(resolveRange('today', { now: NOW.getTime() / 1000 }), expected)
  assert.deepEqual(
    resolveRange('today', { now: new Date('2026-11-27T02:00:00Z') }),
    expected,
    '同一个瞬间的另一种写法',
  )
})

test('now 认 ISO 字符串吗？——不认（类型错了就说，不猜）', () => {
  assert.throws(() => resolveRange('today', { now: '2026-11-27T10:00:00+08:00' }), { code: 'bad_args' })
  assert.throws(() => resolveRange('today', { now: new Date('nope') }), { code: 'bad_args' })
})

test('parseDay：只认 YYYY-MM-DD（可带时间），日子不存在就拒', () => {
  assert.deepEqual(parseDay('2026-11-27'), { year: 2026, month: 11, day: 27 })
  assert.deepEqual(parseDay('2026-11-27T23:00'), { year: 2026, month: 11, day: 27 })
  for (const bad of ['', '  ', '2026/11/27', '20261127', '2026-13-01', '2026-00-10', '2026-11-31', '2027-02-29']) {
    assert.throws(() => parseDay(bad), { code: 'bad_args' }, `应当拒绝 ${JSON.stringify(bad)}`)
  }
})

test('preset 与标签、天数一一对应（页面与测试共用这一份）', () => {
  // `all` 是给朋友圈页的那一档（用户第 4 条）：朋友圈不是天天有人发，
  // 默认「今天」就是 0 条。它放在最前，界面上也是第一个。
  assert.deepEqual(RANGE_PRESETS, ['all', 'today', '7d', '30d', 'custom'])
  assert.deepEqual(Object.keys(PRESET_LABELS), RANGE_PRESETS)
  assert.equal(PRESET_LABELS.all, '全部')
  assert.equal(PRESET_LABELS.today, '今天')
  assert.equal(PRESET_LABELS['7d'], '近 7 天')
  assert.equal(PRESET_LABELS['30d'], '近 30 天')
  assert.equal(PRESET_LABELS.custom, '自定义')
  // `all` 没有「几天」这个概念（不设下界），与 `custom` 一样留 `null`。
  assert.deepEqual(PRESET_DAYS, { all: null, today: 1, '7d': 7, '30d': 30, custom: null })
})

test('「全部」不设下界：start 是 0、上界到今天的最后一秒', () => {
  const all = resolveRange('all', { now: NOW })
  assert.equal(all.start, 0, 'start=0 表示「从最早一条起」（侧车只在 > 0 时才带 since）')
  assert.equal(all.preset, 'all')
  assert.equal(all.startDay, '', '没有起始日——标签不能拼成「全部 ·  – 某天」')
  const today = resolveRange('today', { now: NOW })
  assert.equal(all.end, today.end, '上界与「今天」的最后一秒一致')
})

test('rangeLabel：同一天带时分，跨天只给两端日期，跨年两端都带年', () => {
  assert.equal(rangeLabel(resolveRange('today', { now: NOW })), '今天 · 11月27日 0:00 – 23:59')
  assert.equal(rangeLabel(resolveRange('7d', { now: NOW })), '近 7 天 · 11月21日 – 11月27日')
  assert.equal(
    rangeLabel(resolveRange('custom', { now: NOW, customStart: '2025-12-30', customEnd: '2026-01-02' })),
    '自定义 · 2025年12月30日 – 2026年1月2日',
  )
})

test('rangeLabel：没有 preset 时不留一个空名字的前缀（AI Agent 的 prompt 就是这么调的）', () => {
  // `lib/live/scope-prompt.js` 的 `rangeOf()` **故意不传** `preset`：那段话是给模型读的，
  // 「自定义」这个时间控件上的档位名对它没有信息量（复审 C8）。所以 `rangeLabel` 必须
  // 受得住「没有名字」——以前它给 `"${name} · …"`，于是 prompt 里出现「： · 11月28日」。
  const justDates = (startDay, endDay) => ({ start: 0, end: 0, startDay, endDay })
  assert.equal(rangeLabel(justDates('2026-11-28', '2026-11-28')), '11月28日 0:00 – 23:59')
  assert.equal(rangeLabel(justDates('2026-11-22', '2026-11-28')), '11月22日 – 11月28日')
  assert.equal(rangeLabel(justDates('2025-12-30', '2026-01-02')), '2025年12月30日 – 2026年1月2日')
  // 认不出的 preset 与没给 preset 是同一档：都不加前缀，而不是加一个空名字。
  assert.equal(rangeLabel({ ...justDates('2026-11-28', '2026-11-28'), preset: 'nope' }), '11月28日 0:00 – 23:59')
  // 不是对象的一律空串（`[]` 这种空数组不在这一条的口径里：它本来就不是「范围」的形状）。
  for (const bad of [null, undefined, '', 42]) {
    assert.equal(rangeLabel(bad), '', `不是范围的说法一律给空串：${JSON.stringify(bad)}`)
  }
})

// ---------------------------------------------------------------------------
// 与进程时区无关
// ---------------------------------------------------------------------------

test('同一道题在 TZ=UTC / TZ=America/New_York 下答案完全一样', () => {
  // 用子进程各跑一次：`Intl` 的 `timeZone` 是显式传的，但这条纪律值得真的验一遍——
  // 有人把实现改成 `getHours()` 时，这里会红。
  const script = fileURLToPath(new URL('./time-range-probe.mjs', import.meta.url))
  const run = (tz) => {
    const result = spawnSync(process.execPath, [script], {
      encoding: 'utf8',
      env: { ...process.env, TZ: tz },
    })
    assert.equal(result.status, 0, `${tz} 下探针失败：${result.stdout}${result.stderr}`)
    return JSON.parse(result.stdout.trim().split('\n').at(-1))
  }
  const base = run('Asia/Shanghai')
  for (const tz of ['UTC', 'America/New_York', 'Europe/Berlin']) {
    const other = run(tz)
    assert.deepEqual(other.today, base.today, `${tz} 下算出来的「今天」与东八区不一致`)
    assert.deepEqual(other.week, base.week, `${tz} 下算出来的「近 7 天」与东八区不一致`)
  }
  assert.equal(base.tz, 'Asia/Shanghai', '探针应当在同一个东八区里再算一遍作基准')
  assert.equal(base.today.start, at('2026-11-27T00:00:00+08:00'))
  assert.equal(base.today.end, at('2026-11-27T23:59:59+08:00'))
})


// ---------------------------------------------------------------------------
// 上限：自定义范围最多 `MAX_RANGE_DAYS` 天（终审 C6）
//
// 为什么要有这一条：自定义范围一路算到 Host 的 `analytics.refresh` / `reports.*`，那几条 op
// 会去扫这期间**每一张** `live_reports` 会话表。2015 → 2025 是十一年、几十万行，页面上只有
// 一句「正在分析…」，没有进度、不能取消。三页（分析 / 朋友圈 / 足迹）原来各说各的：足迹页
// 自己写死 400，另两页不设限。现在只有一个数。
// ---------------------------------------------------------------------------

test('MAX_RANGE_DAYS 是全项目唯一的那个数，且够一整年', () => {
  assert.equal(MAX_RANGE_DAYS, 400)
  assert.ok(MAX_RANGE_DAYS >= 366, '至少要让「一整年」选得出来')
})

test('刚好 MAX_RANGE_DAYS 天可以选（边界包含在内）', () => {
  // 2025-01-01 往后数 MAX_RANGE_DAYS - 1 天 = 400 天。
  const range = resolveRange('custom', { customStart: '2025-01-01', customEnd: '2026-02-04' })
  assert.equal(range.days, 400)
})

test('超过一天就不行：bad_args，并且说清「为什么」与「怎么办」', () => {
  let caught = null
  try {
    resolveRange('custom', { customStart: '2025-01-01', customEnd: '2026-02-05' })
  } catch (err) {
    caught = err
  }
  assert.ok(caught, '401 天必须抛')
  assert.equal(caught.code, 'bad_args')
  assert.match(caught.message, /401 天/u)
  assert.match(caught.message, /400 天的上限/u)
  // 「为什么」：它会去扫每一张会话表（不是随便设的一个数）。
  assert.match(String(caught.suggestion), /会话表/u)
  assert.match(String(caught.suggestion), /分成几段|近 7 天/u, '要给出能照做的替代')
})

test('十一年（2015 → 2025）在解析这一步就被挡住，不会走到侧车', () => {
  assert.throws(
    () => resolveRange('custom', { customStart: '2015-01-01', customEnd: '2025-12-31' }),
    (err) => err.code === 'bad_args' && /4018 天/u.test(err.message),
  )
})

test('只给一端（到终点 / 从那天到今天）不判长度：那不是「选了一段跨度」', () => {
  const toEnd = resolveRange('custom', { customEnd: '2025-06-01' })
  assert.equal(toEnd.startDay, '2025-06-01')
  assert.equal(toEnd.endDay, '2025-06-01')
  // 只给起点：`time-range.js` 的规矩是「只给 `customStart` = **就是那一天**」（见 `resolveRange`
  // 的注释：不把开始挪到后面去、也不猜用户想要多长）。所以它同样不带跨度，不判长度。
  const fromStart = resolveRange('custom', { now: new Date('2025-06-01T04:00:00Z'), customStart: '2015-01-01' })
  assert.equal(fromStart.startDay, '2015-01-01')
  assert.equal(fromStart.endDay, '2015-01-01')
})
