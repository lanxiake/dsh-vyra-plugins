// `vyra_live.py` 的注册面：7 个页面工具必须在侧车的 `DISPATCH` 里，且**不得**进 `TOOLS`
// 白名单（它们是给页面用的，不是给模型的第 19 个工具）。
//
// 分两层：
//   1. 源码文本门禁 —— 只要文件在、没写 `TOOLS.append`、`vyra_sidecar.py` 引了它，就过。
//      这一层不需要 Python，任何机器上都跑。
//   2. 真跑一遍 Python 冒烟（`vyra_live_smoke.py`）—— 证明模块**真能导入**（没有语法错、
//      没有依赖 `wechat_core` 的可导入副作用），且 5 个桩真的回 `not_ready`。
//      找不到解释器时**跳过并说明**，而不是假装通过。
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { whichSync } from '../../lib/runtime.js'

const here = dirname(fileURLToPath(import.meta.url))
const vendor = join(here, '..', '..', 'vendor', 'wechat')
const plugin = join(here, '..', '..')

/** 7 个页面工具：与设计文档 §3.2 的工具表一一对应。 */
const LIVE_TOOLS = [
  'live_contacts',
  'live_media_index',
  'live_stats',
  'live_reports',
  'live_footprint',
  'live_sns_timeline',
  'live_sns_annual',
]

test('vyra_live 注册了页面工具且不写进 TOOLS', () => {
  const src = readFileSync(new URL('../../vendor/wechat/vyra_live.py', import.meta.url), 'utf8')
  for (const name of LIVE_TOOLS) {
    assert.ok(src.includes(`"${name}"`), `缺少 ${name}`)
  }
  assert.ok(!src.includes('TOOLS.append'), '页面工具不得污染 TOOLS 白名单')
})

test('包装不修改 lumii 文件', () => {
  const sidecar = readFileSync(new URL('../../vendor/wechat/vyra_sidecar.py', import.meta.url), 'utf8')
  // 按行匹配，别用裸子串：`    # ...vyra_live...` 这种注释行也会让 includes 通过。
  assert.match(sidecar, /^import vyra_live$/m, 'vyra_sidecar 必须 import vyra_live')
  assert.match(sidecar, /^sidecar\.DISPATCH\.update\(vyra_live\.DISPATCH\)$/m,
    'vyra_sidecar 必须把 vyra_live.DISPATCH 合进侧车')
  assert.match(sidecar, /^_ACCOUNT_SCOPED = \{/m)
  for (const name of LIVE_TOOLS) {
    // 只认 `_ACCOUNT_SCOPED = {…}` 那一段里的名字：注释里提一句不该算数。
    const block = sidecar.slice(sidecar.indexOf('_ACCOUNT_SCOPED = {'))
    const body = block.slice(0, block.indexOf('}'))
    assert.ok(body.includes(`"${name}"`), `${name} 必须进 _ACCOUNT_SCOPED（多账号要能钉在某个号上）`)
  }
})

test('Agent 白名单里没有页面工具', () => {
  // `lib/tools.js` 是给模型的工具面；页面工具混进去等于给 Agent 多开 7 个只看 UI 的工具。
  const tools = readFileSync(join(plugin, 'lib', 'tools.js'), 'utf8')
  for (const name of LIVE_TOOLS) {
    assert.ok(!tools.includes(name), `${name} 不得出现在 lib/tools.js`)
  }
})

// ---------------------------------------------------------------------------
// Python 冒烟：<解释器> vendor/wechat/vyra_live_smoke.py//
// 解释器按 `lib/runtime.js` 的同一口径找：配置里的 python 优先（这里没有配置），
// 其次 `uv run --python 3.12`（插件正式运行时用的就是它），最后是 PATH 上的 `python`。
// ---------------------------------------------------------------------------

/** 冒烟脚本要的依赖：与 `runtime.js` 一致（`wechat_core` 导入 `wxkey4`/`wxread4`，`wechat_image` 要 Crypto）。 */
const UV_ARGS = [
  'run', '--quiet', '--python', '3.12',
  '--with', 'pycryptodome', '--with', 'zstandard',
]

/** 组装候选命令（顺序即优先级）；找不到的返回 null。 */
function pythonCandidates() {
  const out = []
  const uv = whichSync('uv')
  if (uv) {
    out.push({ command: uv, args: UV_ARGS, label: 'uv run --python 3.12' })
  }
  const py = whichSync('python') ?? whichSync('python3')
  if (py) {
    out.push({ command: py, args: [], label: py })
  }
  return out
}

/** 跑一个 Python 脚本；返回 `{ok, label, log}`（`ok:true` 表示退出码 0 **且**没有打印 `FAIL:`）。 */
function runPython(script) {
  const failures = []
  for (const { command, args, label } of pythonCandidates()) {
    const res = spawnSync(command, [...args, script], {
      cwd: vendor,
      encoding: 'utf8',
      timeout: 180_000,
      windowsHide: true,
    })
    if (res.error) {
      failures.push(`${label}: ${res.error.message}`)
      continue
    }
    const log = `${String(res.stdout ?? '')}${String(res.stderr ?? '')}`
    if (res.status === 0) {
      // ⚠️ 退出码 0 不等于通过：复审 C3 实测过——侧车 fixture 当时 `_fail` 抛的是普通异常，
      // `main()` 只打印一句 `FAIL:` 就走到底、照样 `exit(0)`。所以 stdout **和 stderr 一起看**，
      // 见到 `FAIL:` 就当失败（这是一层兜底；fixture 那边已经改成 `raise SystemExit(1)`）。
      if (/^FAIL:/m.test(log)) {
        failures.push(`${label}: exit=0 但打印了 FAIL\n${log.trim().slice(0, 2000)}`)
        break
      }
      return { ok: true, label, log: String(res.stdout ?? '') }
    }
    failures.push(`${label}: exit=${res.status}\n${log.trim().slice(0, 2000)}`)
    // 码值 3 = 脚本自己判「依赖缺失」，换下一个解释器再试；其余码是真失败，不用再试。
    if (res.status !== 3) break
  }
  return { ok: false, log: failures.join('\n---\n') }
}

test('vyra_live 在真 Python 里能导入，5 个桩回 not_ready', (t) => {
  const script = join(vendor, 'vyra_live_smoke.py')
  assert.ok(existsSync(script), '缺少 vendor/wechat/vyra_live_smoke.py')
  if (pythonCandidates().length === 0) {
    t.skip('本机没有 uv 也没有 python，跳过 Python 冒烟（源码门禁仍然有效）')
    return
  }
  const res = runPython(script)
  if (!res.ok) assert.fail(`Python 冒烟失败：\n${res.log}`)
  // 冒烟脚本成功时打印一行 OK：名字，便于在日志里核对跑了什么。
  assert.match(res.log, /^OK:/m, `${res.label} 没有打印 OK 行`)
})

test('live_stats：一次扫描四样数字自洽、不完整不给总数、排除按会话拆真账（真 SQL）', (t) => {
  // 分析页的一个数要是「同一遍扫描」算出来的：分成四次扫就会给出四种「一共多少条」，
  // 而页面把它们并排画在一屏上。这层用**临时 sqlite 分片**（真 SQL、真循环）钉住：
  // 四样数字互相对得上、撞上限/读不了时 `total` 是 None、`exclude` 只给点名的那几家拆账。
  const script = join(vendor, 'vyra_live_stats_test.py')
  assert.ok(existsSync(script), '缺少 vendor/wechat/vyra_live_stats_test.py')
  if (pythonCandidates().length === 0) {
    t.skip('本机没有 uv 也没有 python，跳过扫描语义单测')
    return
  }
  const res = runPython(script)
  if (!res.ok) assert.fail(`live_stats 单测失败：\n${res.log}`)
  assert.match(res.log, /^OK: \d+/m, `${res.label} 没有打印 OK 行`)
})

test('live_reports：年界按上海闭区间、连续天数跨年不断、双人报告只算两个人（真 SQL）', (t) => {
  // 年界是「差一天」最容易发生的地方：2024-12-31 23:59:59（上海）必须属于 2024，
  // 而它在 UTC 里已经是 2025 年了。这层用临时 sqlite 分片（真 SQL、真循环）钉住。
  const script = join(vendor, 'vyra_live_reports_test.py')
  assert.ok(existsSync(script), '缺少 vendor/wechat/vyra_live_reports_test.py')
  if (pythonCandidates().length === 0) {
    t.skip('本机没有 uv 也没有 python，跳过年度报告单测')
    return
  }
  const res = runPython(script)
  if (!res.ok) assert.fail(`live_reports 单测失败：\n${res.log}`)
  assert.match(res.log, /^OK: \d+/m, `${res.label} 没有打印 OK 行`)
  for (const name of [
    'test_year_boundary_is_shanghai_and_closed',
    'test_years_uses_shanghai_calendar',
    'test_streak_spans_year_boundary',
    'test_dual_counts_both_sides_and_only_that_talker',
  ]) {
    assert.ok(res.log.includes(`ok: ${name}`), `没有通过：${name}`)
  }
})

test('live_media_index：截断按会话点名、读不到的文件不计成 size 0、翻页不重复', (t) => {
  // 这些语义在真数据上验不全面（本机没有「窗口装不下」的语料），用假依赖钉住：
  // C1 的「点名被略去的会话」、I2 的「读盘失败不伪装成 size 0」、翻页不重复。
  const script = join(vendor, 'vyra_live_media_test.py')
  assert.ok(existsSync(script), '缺少 vendor/wechat/vyra_live_media_test.py')
  if (pythonCandidates().length === 0) {
    t.skip('本机没有 uv 也没有 python，跳过媒体窗口单测')
    return
  }
  const res = runPython(script)
  if (!res.ok) assert.fail(`媒体窗口单测失败：\n${res.log}`)
  for (const name of [
    'test_c1_truncated_names_omitted_sessions',
    'test_unreadable_file_is_counted_not_size_zero',
    'test_pages_do_not_repeat',
    'test_shipped_window_covers_this_machine',
  ]) {
    assert.ok(res.log.includes(`ok: ${name}`), `没有通过：${name}`)
  }
})

test('live_footprint：只数我发的、取数列序与解包对齐、TEXT 正文能解、@ 口径与页面一致（真 SQL）', (t) => {
  // 这一页的错法全是**静默**的：列序错位时整个工具回 db_error、正文是 TEXT 时那条的 @ 直接
  // 消失、`since=0`（不限）被当成参数错误——三种都在页面上长得像「这段时间就是这样」。
  // 用临时 sqlite 分片（真 SQL、真循环、表名照 `tbl_of` 取 md5）钉住。
  const script = join(vendor, 'vyra_live_footprint_test.py')
  assert.ok(existsSync(script), '缺少 vendor/wechat/vyra_live_footprint_test.py')
  if (pythonCandidates().length === 0) {
    t.skip('本机没有 uv 也没有 python，跳过我的足迹单测')
    return
  }
  const res = runPython(script)
  if (!res.ok) assert.fail(`我的足迹单测失败：\n${res.log}`)
  assert.match(res.log, /^OK: \d+/m, `${res.label} 没有打印 OK 行`)
  for (const name of [
    'test_counts_only_my_messages',
    'test_private_chats_are_filed_under_the_other_person',
    'test_mentions_follow_the_page_rules',
    'test_text_column_is_decoded',
    'test_query_columns_match_the_loop',
    'test_incomplete_is_null_not_zero',
    'test_time_window_is_closed_and_zero_means_unlimited',
    'test_duplicate_local_ids_across_chats_do_not_collide',
    'test_sidecar_shares_the_page_rules',
  ]) {
    assert.ok(res.log.includes(`ok: ${name}`), `没有通过：${name}`)
  }
})
