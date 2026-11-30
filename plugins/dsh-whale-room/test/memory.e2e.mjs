// 长期记忆的端到端验证。
//
// 单独成文件的原因：preview.e2e.mjs 已经 677 行，变量名开始互相冲突
// （`before` / `afterReload` 撞了两次）。记忆这块有独立的完整链路
// （打字 → 抽取 → 落盘 → 刷新后还在 → 标记已解决），值得单独跑。
//
// 检查项：
//   1. 发消息后写入记忆
//   2. 带时间承诺的识别成 schedule
//   3. 寒暄不写记忆
//   4. 落盘到 localStorage
//   5. 刷新后还在
//   6. 「搞定了」会把 schedule 标记为已解决
import { chromium } from '../../../plugins/vyra-free-theme/node_modules/playwright-core/index.mjs'

const URL = 'http://127.0.0.1:5180/'

const browser = await chromium.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  args: ['--use-angle=default', '--enable-gpu'],
})
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })

const errors = []
page.on('pageerror', (e) => errors.push(e.message))

const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`)
}

await page.goto(URL, { waitUntil: 'networkidle' })
await page.evaluate(() => localStorage.clear())
await page.reload({ waitUntil: 'networkidle' })
await page.waitForTimeout(4500)

const input = page.locator('.dsh-whale-room-input')

/* 1) 发一句话，应该被记住 */
await input.fill('我明天要上线一个新功能，deadline 是后天')
await input.press('Enter')
await page.waitForTimeout(900)

const mem = await page.evaluate(() => {
  const m = window.__WHALE_ROOM__.__companion.memory
  return { stats: m.stats(), last: m.get().events.at(-1) ?? null }
})
check('发消息后写入记忆', mem.stats.events >= 1, `事件数=${mem.stats.events}`)
check(
  '识别成 schedule（带时间承诺）',
  mem.last?.kind === 'schedule',
  `kind=${mem.last?.kind} importance=${mem.last?.importance}`,
)
check('重要性被提高', (mem.last?.importance ?? 0) >= 7, `importance=${mem.last?.importance}`)

/* 2) 寒暄不该进记忆库 */
const beforeJunk = mem.stats.events
await input.fill('嗯')
await input.press('Enter')
await page.waitForTimeout(700)
const afterJunk = await page.evaluate(() => window.__WHALE_ROOM__.__companion.memory.stats())
check('寒暄不写记忆', afterJunk.events === beforeJunk,
  `之前 ${beforeJunk} 条，之后 ${afterJunk.events} 条`)

/* 3) 落盘 */
const persisted = await page.evaluate(() => {
  const raw = localStorage.getItem('dsh-whale-room:memory:v1')
  return raw ? JSON.parse(raw).events.length : 0
})
check('记忆写进了 localStorage', persisted >= 1, `${persisted} 条`)

/* 4) 刷新后还在 —— 这才叫「长期」记忆 */
await page.reload({ waitUntil: 'networkidle' })
await page.waitForTimeout(4000)
const afterReload = await page.evaluate(() => window.__WHALE_ROOM__.__companion.memory.stats())
check('刷新后记忆还在', afterReload.events >= 1, `${afterReload.events} 条`)

/* 5) 待跟进识别 —— 「她记得你昨天在赶 deadline」 */
await page.evaluate(() => {
  // 手动造一条 36 小时前的 pending schedule，
  // 真等一天不现实，但 recency 用的就是 ts，行为完全一致
  window.__WHALE_ROOM__.__companion.memory.add({
    text: '用户在赶一个 deadline',
    kind: 'schedule',
    importance: 9,
    ts: Date.now() - 36 * 3600 * 1000,
  })
})
const greeting = await page.evaluate(() => {
  const g = window.__WHALE_ROOM__.__companion.getGreetingContext('deadline')
  return { hasFollowUp: g.hasFollowUp, count: g.memories.length, prompt: g.prompt }
})
check('能识别出待跟进的事', greeting.hasFollowUp, JSON.stringify({ n: greeting.count }))
check(
  '问候上下文里带上了那条记忆',
  greeting.prompt.includes('deadline'),
  greeting.prompt.slice(0, 60).replace(/\n/g, ' '),
)

/* 6) 说「搞定了」应该把它标记为已解决 */
const input2 = page.locator('.dsh-whale-room-input')
await input2.fill('搞定了')
await input2.press('Enter')
await page.waitForTimeout(900)

const resolved = await page.evaluate(() => {
  const evs = window.__WHALE_ROOM__.__companion.memory.get().events
  return evs.filter((e) => e.kind === 'schedule' && e.resolvedAt != null).length
})
check('说「搞定了」会把 schedule 标记为已解决', resolved >= 1, `${resolved} 条已解决`)

/* 7) 解决之后不再待跟进 —— 否则她会一直问 */
const afterResolve = await page.evaluate(
  () => window.__WHALE_ROOM__.__companion.getGreetingContext('deadline').hasFollowUp,
)
check('解决后不再待跟进', afterResolve === false, `hasFollowUp=${afterResolve}`)

/* 7.5) 三层结构：事件 → 画像 → 反思
 *
 *     这是「她记得的」和「她知道的」的区别。
 *     事件是流水账，画像是「关于你的稳定事实」，反思是「规律」。 */
await page.evaluate(() => {
  const m = window.__WHALE_ROOM__.__companion.memory
  m.clear()
  // 造一批同主题的高重要性事件，跨几天
  const DAY = 24 * 3600 * 1000
  const now = Date.now()
  m.add({ text: '在赶一个 deadline', importance: 8, ts: now - 3 * DAY })
  m.add({ text: '项目要上线了', importance: 7, ts: now - 2 * DAY })
  m.add({ text: '又在加班改需求', importance: 6, ts: now - 1 * DAY })
  m.consolidate()
})

const layers = await page.evaluate(() => {
  const m = window.__WHALE_ROOM__.__companion.memory
  const d = m.get()
  return {
    stats: m.stats(),
    profile: d.profiles[0] ?? null,
    reflection: d.reflections[0] ?? null,
  }
})
check('提炼出画像', layers.stats.profiles >= 1,
  layers.profile ? `${layers.profile.topic}: ${layers.profile.content}` : '无')
check('画像归到「工作」主题', layers.profile?.topic === '工作', `topic=${layers.profile?.topic}`)
check('提炼出反思', layers.stats.reflections >= 1,
  layers.reflection ? layers.reflection.text : '无')
check('反思来自多条事件', (layers.reflection?.derivedFrom?.length ?? 0) >= 3,
  `${layers.reflection?.derivedFrom?.length} 条`)

// 重复提炼不产生重复
const beforeDup = await page.evaluate(() => {
  const m = window.__WHALE_ROOM__.__companion.memory
  const n = m.stats()
  m.consolidate()
  m.consolidate()
  return { before: n, after: m.stats() }
})
check(
  '重复提炼不产生重复条目',
  beforeDup.after.profiles === beforeDup.before.profiles
    && beforeDup.after.reflections === beforeDup.before.reflections,
  `${JSON.stringify(beforeDup.before)} → ${JSON.stringify(beforeDup.after)}`,
)

// 画像是长期层：清掉事件后它还在
await page.evaluate(() => {
  const m = window.__WHALE_ROOM__.__companion.memory
  const d = m.get()
  // 直接把事件的 ts 改到 60 天前，触发一次 prune
  for (const e of d.events) e.ts = Date.now() - 60 * 24 * 3600 * 1000
  m.add({ text: '新的一天', importance: 3 })
})
const afterPrune = await page.evaluate(() => window.__WHALE_ROOM__.__companion.memory.stats())
check('事件过期后画像还在', afterPrune.profiles >= 1,
  `profiles=${afterPrune.profiles} events=${afterPrune.events}`)

/* 8) 清空 —— 用户主动「让她忘掉」 */
await page.evaluate(() => window.__WHALE_ROOM__.__companion.memory.clear())
const cleared = await page.evaluate(() => window.__WHALE_ROOM__.__companion.memory.stats())
check('能清空记忆', cleared.events === 0 && cleared.profiles === 0, JSON.stringify(cleared))

/* 9) agent 状态驱动她的反应
 *
 *     真实 DSH 的 subagent API 我们没法在预览环境验证，
 *     但**归一化逻辑**可以：直接替换 companion 内部的 host，
 *     喂几种不同的 API 形态，看她的反应对不对。 */
const agentDriven = await page.evaluate(async () => {
  const c = window.__WHALE_ROOM__.__companion
  const out = {}

  // 造一个假 host：返回带一个 running 的列表
  const fakeHost = {
    _value: [{ id: 'a', status: 'running' }],
    async listSubagents() { return { ok: true, value: this._value } },
  }
  const w = c._watcherForTest(fakeHost)
  if (!w) return { error: 'watcher 未暴露' }

  // ① 有任务在跑 → working
  await w.tick()
  out.first = { status: w.status(), ...w.snapshot() }

  // ② 任务消失 → idle + done 事件
  //    注意顺序：先让 watcher 看到 running（建立基准），再改成空
  const events = []
  const fake2host = {
    _value: [{ id: 'a', status: 'running' }],
    async listSubagents() { return { ok: true, value: this._value } },
  }
  const w2 = c._watcherForTest(fake2host, (e) => events.push(e))
  await w2.tick()                       // 基准：running
  fake2host._value = []                 // 任务没了
  await w2.tick()                       // 应该发 done
  out.afterDone = { status: w2.status(), events }

  // ③ 失败
  const events2 = []
  const fake2 = {
    _value: [{ id: 'a', status: 'idle' }],
    async listSubagents() { return { ok: true, value: this._value } },
  }
  const w3 = c._watcherForTest(fake2, (e) => events2.push(e))
  await w3.tick()
  fake2._value = [{ id: 'a', status: 'failed' }]
  await w3.tick()
  out.afterError = { events: events2 }

  return out
})

check(
  '有任务在跑 → working',
  agentDriven.first?.status === 'working',
  JSON.stringify(agentDriven.first),
)
check(
  '任务结束 → 发 done 事件',
  agentDriven.afterDone?.events?.includes('done'),
  JSON.stringify(agentDriven.afterDone),
)
check(
  '任务失败 → 发 error 事件',
  agentDriven.afterError?.events?.includes('error'),
  JSON.stringify(agentDriven.afterError),
)

check('无运行时错误', errors.length === 0, errors.slice(0, 2).join(' | ') || '无')

await browser.close()

const passed = results.filter((r) => r.ok).length
console.log(`\n${passed}/${results.length} 通过`)
process.exit(results.every((r) => r.ok) ? 0 : 1)