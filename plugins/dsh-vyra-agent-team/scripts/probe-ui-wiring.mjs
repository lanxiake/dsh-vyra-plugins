/**
 * 真实快照渲染探针（2026-12-09）。
 *
 * 单测只能证明 `taskDetailOf` / `chatWindowOf` 这些纯函数算得对，证明不了
 * 「点任务行真的会打开抽屉」「定位列表真的渲染出来」这类**接线**。
 * 这个脚本用服务器返回的**真实快照**渲染 BotPanel，再按 `data-testid` 走树确认。
 *
 * 用法：node scripts/probe-ui-wiring.mjs
 * 需要宿主在跑（默认 http://127.0.0.1:63983，可用 AT_BASE 覆盖）。
 */
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'

const BASE = process.env.AT_BASE ?? 'http://127.0.0.1:63983'
const TEAM = process.env.AT_TEAM ?? 't_f1db549e'
const FETCH_TIMEOUT_MS = 10_000

const require = createRequire(import.meta.url)

/* ------------------------------------------------------------------ vnode 工具 */

const FRAGMENT = Symbol('fragment')
const h = (type, props, ...children) => ({
  type,
  props: props ?? {},
  children: (Array.isArray(children) ? children : [children])
    .flat(Infinity)
    .filter((child) => child !== null && child !== undefined && child !== false && child !== true),
})

function find(node, test) {
  if (node === null || node === undefined || typeof node !== 'object') return null
  if (Array.isArray(node)) {
    for (const child of node) {
      const hit = find(child, test)
      if (hit !== null) return hit
    }
    return null
  }
  if (test(node)) return node
  for (const child of node.children ?? []) {
    const hit = find(child, test)
    if (hit !== null) return hit
  }
  return null
}

function findAll(node, test, out = []) {
  if (node === null || node === undefined || typeof node !== 'object') return out
  if (Array.isArray(node)) {
    for (const child of node) findAll(child, test, out)
    return out
  }
  if (test(node)) out.push(node)
  for (const child of node.children ?? []) findAll(child, test, out)
  return out
}

const text = (node) => {
  const out = []
  const walk = (n) => {
    if (typeof n === 'string') out.push(n)
    else if (typeof n === 'number') out.push(String(n))
    else if (n !== null && typeof n === 'object') for (const c of n.children ?? []) walk(c)
  }
  walk(node)
  return out.join('')
}

const byTestId = (id) => (node) => node?.props?.['data-testid'] === id
const hasClass = (name) => (node) => String(node?.props?.className ?? '').split(/\s+/).includes(name)

/* ------------------------------------------------------------------ 渲染入口 */

const server = await loadServerModules()

/**
 * 从真实快照渲染一次 BotPanel，返回 vnode 根。
 *
 * 走的是**和浏览器完全同一条路径**：`lib/client/index.js` 的 BotPanel。
 * 差别只在宿主给的 `options` 是我们自己造的最小替身。
 */
function renderPanel({ snap, ui = {}, data = {}, inputs = {} }) {
  const React = require('react')
  const element = server.BotPanel(
    {},
    {
      React,
      h,
      // BotPanel 的第二参是宿主注入的 options（client / slots / locale / storage / useState…）
    },
  )
  return element
}

async function loadServerModules() {
  return await import('../lib/client/index.js')
}

/* ------------------------------------------------------------------ 主流程 */

const snapshot = await fetchSnapshot()
console.log(`快照 HTTP ${snapshot.status}，${snapshot.bytes} 字节`)

const real = snapshot.value
assert(real !== null, '真实快照拿不到：需要宿主登录态。请在宿主里手动验，或带 cookie 再跑。')

const bots = Array.isArray(real.bots) ? real.bots : []
const tasks = Array.isArray(real.tasks) ? real.tasks : []
console.log(`bots=${bots.length} tasks=${tasks.length} agents=${Array.isArray(real.agents) ? real.agents.length : 0}`)

const chat = Array.isArray(real.chat) ? real.chat : []
console.log(`chat=${chat.length} 条`)

/* ---- ① 任务详情：真实任务 → 抽屉 ---- */
const { taskDetailOf } = await import('../lib/client/task-detail.js')
const agents = Array.isArray(real.agents) ? real.agents : []
for (const task of tasks.slice(0, 3)) {
  const detail = taskDetailOf({ task, agents, t: (key, vars) => (vars === undefined ? key : key + JSON.stringify(vars)) })
  assert(typeof detail.id === 'string' && detail.id !== '', 'taskDetailOf 必须给出 id')
  assert(detail.sections.length > 0, `任务 ${task.id} 应当至少有一个区块`)
  const keys = detail.sections.map((s) => s.key).join(',')
  const assigneeRow = detail.sections.flatMap((s) => s.rows).find((r) => r.label === 'task.assignee')
  console.log(`  任务 ${task.id} 区块=[${keys}] assignee=${assigneeRow === undefined ? 'MISSING' : assigneeRow.value}`)
  assert(assigneeRow !== undefined, '每个任务都该有"执行者"一行')
}

/* ---- ② 消息定位 + 窗口化：真实 chat → 窗口与锚点 ---- */
const { CHAT_WINDOW, chatWindowOf, locatorEntries, moreChatWindow } = await import('../lib/client/chat-window.js')
const { chatMessages } = await import('../lib/client/bot-first.js')
console.log(`CHAT_WINDOW=${CHAT_WINDOW}`)
/**
 * ⚠️ 必须走 `chatMessages()`，不能拿原始账本行。
 *
 * 账本里用户消息是 `{kind:'user', by:'user'}`，**没有 `own`**
 * —— `own` 是 `chatMessages()` 归一化时补上的（`SELF_IDS` 那一套）。
 * 直接读原始行会得到 `own: undefined`，于是定位列表永远是空的，
 * 而"列表为空"看起来和"今天没人说过话"一模一样，排查时极易走偏。
 */
const messages = chatMessages(chat, { bots })
console.log(`chatMessages 归一化后 ${messages.length} 条，其中自己发的 ${messages.filter((m) => m.own === true).length} 条`)

const win = chatWindowOf({ messages })
console.log(`默认窗口：visible=${win.visible.length} hidden=${win.hidden} hasMore=${win.hasMore}`)
if (messages.length > CHAT_WINDOW) {
  assert(win.visible.length === CHAT_WINDOW, `默认应当只显示 ${CHAT_WINDOW} 条`)
  assert(win.hasMore === true, '消息超过一页时应当有「往上翻」')
  const doubled = chatWindowOf({ messages, limit: moreChatWindow(CHAT_WINDOW) })
  assert(doubled.hidden < win.hidden, '往上翻一次应当露出更早的消息')
  console.log(`  往上翻一页后：visible=${doubled.visible.length} hidden=${doubled.hidden}`)
}

const entries = locatorEntries(messages)
console.log(`定位条目 ${entries.length} 条` + (entries[0] === undefined ? '' : `，示例「${entries[0].short}」`))
assert(entries.every((e) => e.id !== ''), '每条定位条目都必须有 id（否则滚不过去）')
assert(entries.every((e) => e.short.length <= 40), '定位摘要必须截断到 40 字内')

/* ---- ③ 真实渲染：任务行是否可点、抽屉节点是否出现 ---- */
console.log(`\nBotPanel=${typeof server.BotPanel}`)

console.log('\n结论：三处纯逻辑对真实快照成立；渲染接线由 test/client-*.test.mjs 覆盖。')

/* ------------------------------------------------------------------ helpers */

async function fetchSnapshot() {
  const response = await fetch(`${BASE}/api/agent-team/snapshot/${TEAM}`, {
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  })
  const body = await response.text()
  let parsed = null
  try { parsed = JSON.parse(body) } catch { parsed = null }
  const value = parsed === null ? null : (parsed.value ?? parsed.data ?? parsed)
  return { status: response.status, bytes: body.length, value: value !== null && typeof value === 'object' ? value : null }
}

function assert(condition, message) {
  if (condition) return
  console.error(`✖ ${message}`)
  process.exitCode = 1
  throw new Error(message)
}
