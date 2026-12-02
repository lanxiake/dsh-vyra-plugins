// 端到端验证时间轴：**侧车直出** → 页面拿到什么形状。
//
// RPC 层（`lib/live/rpc.js` 的 `footprint.timeline`）需要 DSH 主进程重启才生效，
// 但侧车那一层（`live_timeline`）现在就能验。这个脚本绕过 RPC 直接调侧车，
// 证明「数据是真的、字段是齐的」，这样重启之后页面一定能画出来。
//
// 跑法：node scripts/verify-timeline-e2e.mjs
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('../', import.meta.url))
const VENDOR = `${ROOT}vendor/wechat/`

// 用 Python 调侧车函数（与 `scripts/verify_timeline.py` 同一套），回 JSON。
//
// ⚠️ `ensure_ascii=True`（默认）是必须的：中文 Windows 的 stdout 是 GBK，
// 消息正文里有 emoji（比如 ®️ 这类变体选择符），直接输出会
// `UnicodeEncodeError: 'gbk' codec can't encode character '\\ufe0f'`。
// 转成 \\uXXXX 再传，编码问题就绕开了。
const script = `
import json, os, sys, time
sys.path.insert(0, r'${VENDOR.replace(/\\/g, '\\\\')}')
import vyra_live as live

now = time.time()
today = time.strftime('%Y-%m-%d', time.localtime(now))
start = int(time.mktime(time.strptime(today, '%Y-%m-%d')))
out = live.tool_timeline({'since': start, 'until': start + 86400})
print(json.dumps(out))   # 默认 ensure_ascii=True：全部转义成 \\uXXXX
`

const raw = execFileSync('python', ['-c', script], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 })
const data = JSON.parse(raw)

console.log('ok:', data.ok, '| 段数:', (data.segments || []).length, '| 会话:', (data.talkers || []).length)
console.log('scan:', JSON.stringify(data.scanned))

/** 页面渲染需要这些字段（`FootprintTimeline` 逐个用到）。 */
const NEED = ['talker', 'name', 'start', 'end', 'mine', 'theirs', 'replied']
let missing = 0
for (const [index, seg] of (data.segments || []).slice(0, 5).entries()) {
  const lack = NEED.filter((key) => seg[key] === undefined)
  if (lack.length > 0) {
    missing += 1
    console.log(`  ✗ 第 ${index} 段缺字段：${lack.join(', ')}`)
  }
}

const sample = (data.segments || [])[0] || {}
const clock = (seconds) => {
  const date = new Date(seconds * 1000)
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}
if (sample.start) {
  const minutes = Math.max(1, Math.round((sample.end - sample.start) / 60))
  console.log('\n页面会画成这样：')
  console.log(`  ${clock(sample.start)} 至 ${clock(sample.end)} · 持续 ${minutes} 分钟`)
  console.log(`  ${sample.name}：收到 ${sample.theirs} 条 / 发送 ${sample.mine} 条${sample.replied ? ' · 已回复' : ''}`)
  const tone = sample.theirs === 0 ? '蓝' : (sample.replied ? '绿' : '橙')
  console.log(`  圆点颜色：${tone}`)
}

console.log(missing === 0 ? '\n✓ 字段齐全，重启后页面能画出来' : `\n✗ ${missing} 段缺字段`)
process.exitCode = missing === 0 && (data.segments || []).length > 0 ? 0 : 1