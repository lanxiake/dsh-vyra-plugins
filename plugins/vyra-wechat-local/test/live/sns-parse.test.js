// 朋友圈解析的**移植门禁**：`vendor/wechat/vyra_sns.py` 是不是真的把 WeFlow `engine/sns.py`
// 的要点搬过来了，以及本任务额外要求的两条（坏 XML 要计数、媒体不编造本地路径）。
//
// 三层：
//   1. 源码文本门禁 —— 不需要 Python，任何机器都跑。钉的是「那几个名字 / 那几张表还在」：
//      它们是 WeFlow 的做法与库里列名的对应关系，改名就等于换了一套解析。
//   2. 真跑 Python 单测（`vendor/wechat/vyra_sns_test.py`）—— 用固定的朋友圈 XML 逐条验：
//      纯文字 / 三图 / 视频 / 带位置 / 坏 XML 跳过并计数 / 每一支类型的判定。找不到解释器时
//      **跳过并说明**，不假装通过。
//   3. 注册面 —— 两个工具必须在 `vyra_live.DISPATCH` 里（`vyra_live_smoke.py` 与
//      `sidecar-registration.test.js` 一起管），且 `live_sns_usernames` 不再被当成桩。
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { whichSync } from '../../lib/runtime.js'

const here = dirname(fileURLToPath(import.meta.url))
const vendor = join(here, '..', '..', 'vendor', 'wechat')
const source = readFileSync(join(vendor, 'vyra_sns.py'), 'utf8')
const liveSource = readFileSync(join(vendor, 'vyra_live.py'), 'utf8')
const smokeSource = readFileSync(join(vendor, 'vyra_live_smoke.py'), 'utf8')

test('移植了 WeFlow 的解析要点（表名、字段、判据）', () => {
  for (const needle of [
    'TimelineObject',
    'ContentObject',
    'mediaList/media',
    'createTime',
    'contentDesc',
    'SnsTimeLine',
    'SnsMessage_tmp3',
    'del_status',
    'sns/sns.db',
  ]) {
    assert.ok(source.includes(needle), `vyra_sns.py 里缺少「${needle}」`)
  }
})

test('帖子类型的四支判据都在（15 / 3 / 5 / 7 / 1）', () => {
  const body = source.slice(source.indexOf('def post_type_of'), source.indexOf('def judge_media'))
  assert.match(body, /if 6 in media_types or xml_type == 15:/u, '视频：媒体 type 6 或 ContentObject type 15')
  assert.match(body, /if xml_type in \(3, 5\):/u, 'ContentObject type 3 / 5 原样当类型')
  assert.match(body, /if xml_type == 7:/u, '分享链接')
  assert.match(body, /return 1$/mu, '其余一律是纯文字')
})

test('坏 XML 回 None 且调用方**计数**（不静默丢）', () => {
  assert.match(source, /except ET\.ParseError:\s*\n\s*return None/u, '解析失败要回 None')
  const body = source.slice(source.indexOf('def sns_posts'), source.indexOf('def _accounts_names'))
  assert.match(body, /if post is None:\s*\n\s*skipped \+= 1/u, '跳过的必须计数')
  assert.match(source, /"skipped": skipped/u, '计的数必须带出到返回值')
})

test('媒体判定只有一个入口 `judge_media`，这一版一律「没有本地文件」', () => {
  const body = source.slice(source.indexOf('def judge_media'), source.indexOf('def _media_items'))
  assert.match(body, /return \{"cached": False\}/u, '这一版不编造本地路径')
  // 唯一的调用点：`parse_post` 里逐项补 `cached`（定义 + 那一次调用 + 文档里的一句 = 3 处）。
  assert.equal((source.match(/judge_media\(/g) ?? []).length, 3,
    'judge_media 只该有定义 + 一处调用（别处再判一次，升级时就会漏改）')
})

test('不新增任何网络取图路径（这个插件从不连腾讯的服务器）', () => {
  for (const banned of ['requests.', 'urllib', 'http.client', 'urlopen', 'socket']) {
    assert.ok(!source.includes(banned), `vyra_sns.py 里不该出现 ${banned}`)
  }
})

test('朋友圈这几个源码文件不带「块注释紧贴非导出 function」的坑', () => {
  // 块注释后面直接跟 `function Foo(` 时，那不再是一个声明（声明有分号结尾），少了分号就被
  // 粘成 `(function Foo(){…})(<下一行>)`——组件静默变成一次调用，整块不画、也不报错。
  // 这个坑在本任务里真的踩到了（好友筛选一直只画「全部」）。导出的 `export function` 后面跟着
  // `export`，不受影响，所以只查非导出的。
  const files = ['../../src/live/pages/sns/index.js', '../../src/live/components/sns-feed.js']
  for (const file of files) {
    const text = readFileSync(new URL(file, import.meta.url), 'utf8')
    const bad = [...text.matchAll(/\*\/\s*\n\s*function [A-Z]\w*/gu)].map((match) => match[0].trim())
    assert.deepEqual(bad, [], `${file} 里有块注释紧贴函数声明：${bad.join(' / ')}`)
  }
})

test('注册面：两个工具在 DISPATCH 里，且不再是桩', () => {
  assert.match(liveSource, /"live_sns_timeline": _sns_lazy\("tool_sns_timeline"\)/u)
  assert.match(liveSource, /"live_sns_usernames": _sns_lazy\("tool_sns_usernames"\)/u)
  assert.ok(!liveSource.includes('_not_ready("live_sns_timeline")'), '不再是桩')
  assert.ok(!liveSource.includes('_not_ready("live_sns_usernames")'), '不再是桩')
  assert.ok(smokeSource.includes('"live_sns_usernames"'), '冒烟脚本要认得这个名字')
  // 桩清单里不该再有它——有的话冒烟会要求它回 not_ready。
  const stubs = /STUBS = \(([^)]*)\)/u.exec(smokeSource)?.[1] ?? ''
  assert.ok(!stubs.includes('live_sns_timeline'), `STUBS 里不该还有 live_sns_timeline：${stubs}`)
  assert.ok(!stubs.includes('live_sns_usernames'), `STUBS 里不该还有 live_sns_usernames：${stubs}`)
})

// ---------------------------------------------------------------------------
// 真跑 Python 单测（与 `sidecar-registration.test.js` 同一套解释器搜索）
// ---------------------------------------------------------------------------

const UV_ARGS = ['run', '--quiet', '--python', '3.12', '--with', 'pycryptodome', '--with', 'zstandard']

function pythonCandidates() {
  const out = []
  const uv = whichSync('uv')
  if (uv) out.push({ command: uv, args: UV_ARGS, label: 'uv run --python 3.12' })
  const py = whichSync('python') ?? whichSync('python3')
  if (py) out.push({ command: py, args: [], label: py })
  return out
}

function runScript(script) {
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
    if (res.status === 0) return { ok: true, label, log: String(res.stdout ?? '') }
    failures.push(`${label}: exit=${res.status}\n${String(res.stderr ?? '').trim().slice(0, 2000)}`)
    // 码值 3 = 脚本自己判「依赖缺失」，换下一个解释器再试；其余是真失败。
    if (res.status !== 3) break
  }
  return { ok: false, log: failures.join('\n---\n') }
}

test('固定的朋友圈 XML：五种帖子与坏 XML 的计数（真 Python）', (t) => {
  const script = join(vendor, 'vyra_sns_test.py')
  assert.ok(existsSync(script), '缺少 vendor/wechat/vyra_sns_test.py')
  if (pythonCandidates().length === 0) {
    t.skip('本机没有 uv 也没有 python，跳过朋友圈解析单测（源码门禁仍然有效）')
    return
  }
  const res = runScript(script)
  if (!res.ok) assert.fail(`朋友圈解析单测失败：\n${res.log}`)
  for (const name of [
    'test_text_only',
    'test_three_images',
    'test_video',
    'test_location',
    'test_malformed_is_none',
    'test_post_type_inference',
    'test_parse_interactions',
    'test_resolve_interactions',
    'test_filter_and_page',
  ]) {
    assert.ok(res.log.includes(`ok: ${name}`), `没有通过：${name}`)
  }
  assert.match(res.log, /SNS TEST OK/u)
})
