// AI Agent 页的**对话持久化与记忆**：`~/.dsh/wechat-local/ai-agent/` 下的几个 JSON 文件。
//
// ## 为什么是文件而不是库
//
// 这一页要存的东西只有两样：**对话**（一轮轮消息）与**记忆**（这份号上值得长期记住的几句）。
// 两个都小、都是用户自己的、都要能打开看一眼（白盒）。所以：
//
//   <profile>/wechat-local/ai-agent/conversations.json   对话列表（每条带完整消息）
//   <profile>/wechat-local/ai-agent/memory.json          记忆（按账号分）
//
// 路径全从 `paths.js` 来（`liveAiRoot()`），与 `live-ui.json` / `live-cache/` 同一个父目录。
//
// ## 五条不能踩的线
//
// 1. **读不出来就说读不出来，不说「没有」**：文件坏了 / 权限不够 → 抛（`bad_response`），
//    页面画失败块。只有文件真的不存在、或里面真的是个空列表，才回空——「我没有你的对话」
//    和「你的对话读不出来」对用户是两件事。
// 2. **写坏了不留半截**：先写临时文件再改名（与 `ui-state.js` / `cache.js` 同一套）。
// 3. **写入是整份的，但有上限**：一次写的是「这家插件认识的形状」——每条消息的每个块都
//    重新挑过字段（见 `normalizeBlock`），大块内容有封顶（`MAX_TEXT_CHARS` / `MAX_TOOL_CHARS`）。
//    页面送进来的东西**不能**变成磁盘上的任意 JSON（它经过 RPC，任何人能改页面就能改请求）。
// 4. **账号是键**：记忆按账号分（同一个 DSH 上多开两个微信，记忆不该串）；对话也带 `account`。
// 5. **对话只属于本插件**：`dsSessionId` 是我们自己建的那个 DSH 会话；页面永远不用 `agents.get`
//    去碰别人的会话——只有这里记着的 id 才是「我们的对话」。
//
// ## 与 DSH 的关系
//
// 对话的**消息**不在这里生成：它们来自 DSH 那个会话（`lib/live/agent.js` 的 `readSession` 把
// 事件翻译成消息）。这里只做「存下来 + 给页面读」——没有第二套消息来源。
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { liveAiRoot } from './paths.js'

/** 一份对话里最多留几条消息（更早的丢最前面）——一份文件不该无限长。 */
export const MAX_MESSAGES = 400
/** 每个文本块 / 推理块最多留多少字。 */
export const MAX_TEXT_CHARS = 40_000
/** 一个工具块里的参数 / 结果最多留多少字。 */
export const MAX_TOOL_CHARS = 4_000
/** 一份对话的标题最多多少字（`rename` 也按它截）。 */
export const MAX_TITLE_CHARS = 60
/** 最多留多少份对话（再新建就丢最旧、且不是当前那份的）。 */
export const MAX_CONVERSATIONS = 100
/** 记忆正文最多多少字。 */
export const MAX_MEMORY_CHARS = 8_000

/** 记忆里一条最多多少字（一行 = 一条）。 */
export const MAX_MEMORY_ENTRY_CHARS = 300

/** 对话文件的形状版本：以后改形状时按它迁移（现在只有 1）。 */
const FILE_VERSION = 1

const badArgs = (detail, suggestion) => {
  const err = new Error(detail)
  err.code = 'bad_args'
  if (suggestion) err.suggestion = suggestion
  return err
}

const badResponse = (detail) => {
  const err = new Error(detail)
  err.code = 'bad_response'
  err.suggestion = '这个文件是插件自己的状态；删掉它不会删微信里的任何东西，下一轮会重新建。'
  return err
}

/** 截断一段文本（超长时在结尾说明截了——不让人以为这就是全部）。 */
function clip(text, max) {
  const value = typeof text === 'string' ? text : ''
  if (value.length <= max) return value
  return `${value.slice(0, max)}…（已截断，原 ${value.length} 字）`
}

/** 一个块 → 认识的那几个字段。**认不出的块直接丢掉**（不把任意 JSON 写进磁盘）。 */
export function normalizeBlock(raw) {
  if (!raw || typeof raw !== 'object') return null
  const type = typeof raw.type === 'string' ? raw.type : ''
  if (type === 'text') {
    const text = clip(raw.text, MAX_TEXT_CHARS)
    return text ? { type: 'text', text } : null
  }
  if (type === 'reasoning') {
    const text = clip(raw.text, MAX_TEXT_CHARS)
    return text ? { type: 'reasoning', text } : null
  }
  if (type === 'tool') {
    const name = clip(typeof raw.name === 'string' ? raw.name : '', 120)
    if (!name) return null
    const callId = typeof raw.callId === 'string' ? raw.callId.slice(0, 200) : ''
    const state = raw.state === 'error' || raw.state === 'running' ? raw.state : 'done'
    return {
      type: 'tool',
      name,
      ...(callId ? { callId } : {}),
      state,
      arguments: clip(typeof raw.arguments === 'string' ? raw.arguments : '', MAX_TOOL_CHARS),
      result: clip(typeof raw.result === 'string' ? raw.result : '', MAX_TOOL_CHARS),
    }
  }
  if (type === 'attachment') {
    const dataUrl = typeof raw.dataUrl === 'string' && raw.dataUrl.startsWith('data:image/') ? raw.dataUrl : ''
    // 一张图也就几十 KB～几 MB：超过 1.5 MB 的 base64 不收（一份对话文件不该被几张图撑爆）。
    if (!dataUrl || dataUrl.length > 1_500_000) return null
    return { type: 'attachment', name: clip(raw.name ?? '图片', 120), dataUrl }
  }
  return null
}

/** 一个用法块 → 认识的那几个数字（不认识的键丢掉）。 */
export function normalizeUsage(raw) {
  if (!raw || typeof raw !== 'object') return null
  const num = (value) => (Number.isFinite(value) && value >= 0 ? Math.floor(value) : null)
  const inputTokens = num(raw.inputTokens)
  const outputTokens = num(raw.outputTokens)
  const totalTokens = num(raw.totalTokens)
  const elapsedMs = num(raw.elapsedMs)
  if (inputTokens === null && outputTokens === null && totalTokens === null && elapsedMs === null) return null
  return {
    ...(inputTokens === null ? {} : { inputTokens }),
    ...(outputTokens === null ? {} : { outputTokens }),
    ...(totalTokens === null ? {} : { totalTokens }),
    ...(elapsedMs === null ? {} : { elapsedMs }),
  }
}

/** 一条消息 → 认得的形状（`role` 只有 user / assistant，别的丢掉整条）。 */
export function normalizeMessage(raw) {
  if (!raw || typeof raw !== 'object') return null
  const role = raw.role === 'user' || raw.role === 'assistant' ? raw.role : ''
  if (!role) return null
  const blocks = (Array.isArray(raw.blocks) ? raw.blocks : [])
    .map(normalizeBlock)
    .filter(Boolean)
  const id = typeof raw.id === 'string' && raw.id ? raw.id.slice(0, 200) : randomUUID()
  const ts = Number.isFinite(raw.ts) && raw.ts > 0 ? Math.floor(raw.ts) : Date.now()
  const usage = normalizeUsage(raw.usage)
  const status = raw.status === 'streaming' || raw.status === 'error' || raw.status === 'stopped' ? raw.status : 'done'
  const errorText = typeof raw.error === 'string' && raw.error ? clip(raw.error, 2_000) : ''
  return {
    id,
    role,
    ts,
    blocks,
    status,
    ...(errorText ? { error: errorText } : {}),
    ...(usage ? { usage } : {}),
  }
}

/** 一份对话 → 认得的形状。`null` 表示这一条认不出来（调用方丢掉它）。 */
export function normalizeConversation(raw) {
  if (!raw || typeof raw !== 'object') return null
  const id = typeof raw.id === 'string' && raw.id ? raw.id.slice(0, 200) : ''
  if (!id) return null
  const messages = (Array.isArray(raw.messages) ? raw.messages : [])
    .map(normalizeMessage)
    .filter(Boolean)
  const title = clip(typeof raw.title === 'string' ? raw.title : '', MAX_TITLE_CHARS).trim()
  const createdAt = Number.isFinite(raw.createdAt) && raw.createdAt > 0 ? Math.floor(raw.createdAt) : Date.now()
  const updatedAt = Number.isFinite(raw.updatedAt) && raw.updatedAt > createdAt ? Math.floor(raw.updatedAt) : createdAt
  return {
    id,
    title: title || '新对话',
    titleGenerated: raw.titleGenerated === true,
    account: typeof raw.account === 'string' ? raw.account : '',
    dsSessionId: typeof raw.dsSessionId === 'string' ? raw.dsSessionId : '',
    createdAt,
    updatedAt,
    pinned: raw.pinned === true,
    messages: messages.length > MAX_MESSAGES ? messages.slice(messages.length - MAX_MESSAGES) : messages,
  }
}

/** 一份记忆 → 一行行（`{ title, body, updatedAt }`）。 */
export function normalizeMemoryEntry(raw) {
  if (!raw || typeof raw !== 'object') return null
  const title = clip(typeof raw.title === 'string' ? raw.title : '', MAX_MEMORY_ENTRY_CHARS).trim()
  const body = clip(typeof raw.body === 'string' ? raw.body : '', MAX_MEMORY_CHARS).trim()
  if (!title && !body) return null
  const updatedAt = Number.isFinite(raw.updatedAt) && raw.updatedAt > 0 ? Math.floor(raw.updatedAt) : 0
  return { title, body, updatedAt }
}

// ---------------------------------------------------------------------------
// 落盘：先写临时文件再改名（与 `ui-state.js` 同一套）
// ---------------------------------------------------------------------------

function writeJson(file, value) {
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
  writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
  try {
    renameSync(tmp, file)
  } catch (err) {
    rmSync(tmp, { force: true })
    throw err
  }
}

/**
 * 读一个 JSON 文件。
 *
 * - 文件不存在 → `{ missing: true }`（调用方给缺省值：全新安装就是这样）；
 * - 文件在、但读不出来 / 不是 JSON / 不是对象 → **抛**（`bad_response`）：那份文件是坏的，
 *   说成「没有」会让用户以为对话被删了。
 */
function readJson(file) {
  let text
  try {
    text = readFileSync(file, 'utf8')
  } catch (err) {
    if (err?.code === 'ENOENT') return { missing: true }
    throw badResponse(`读不出「${file}」：${String(err?.message ?? err)}`)
  }
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch (err) {
    throw badResponse(`「${file}」不是合法的 JSON：${String(err?.message ?? err)}`)
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw badResponse(`「${file}」不是一个对象`)
  }
  return { value: parsed }
}

// ---------------------------------------------------------------------------
// 对话
// ---------------------------------------------------------------------------

const EMPTY_CONVERSATIONS = Object.freeze({ conversations: [], activeId: '' })

/**
 * 对话表：`{ conversations, activeId }`。按 `updatedAt` 倒序给页面（置顶的排前面）。
 *
 * 坏掉的**单条**对话丢掉、其余照常：一条认不出的记录不该让整张表读不出来
 * （与「整份文件坏了」是两件事，后者要抛）。
 */
export function readConversations(file = join(liveAiRoot(), 'conversations.json')) {
  const read = readJson(file)
  if (read.missing) return { ...EMPTY_CONVERSATIONS, conversations: [], activeId: '' }
  const raw = read.value
  const rows = Array.isArray(raw.conversations) ? raw.conversations : []
  // 先排序再定「当前是哪一份」：`activeId` 落空时要落回**表里第一条**（也就是最新的那份），
  // 而不是磁盘上碰巧写在第一个的那条（两者的顺序根本不是一回事）。
  const conversations = sortConversations(rows.map(normalizeConversation).filter(Boolean))
  const activeId = typeof raw.activeId === 'string' && conversations.some((row) => row.id === raw.activeId)
    ? raw.activeId
    : conversations[0]?.id ?? ''
  return { conversations, activeId }
}

/** 置顶在前，其余按 `updatedAt` 新→旧（同一毫秒按 id 定序，保证两次读的顺序一样）。 */
export function sortConversations(conversations) {
  return [...conversations].sort((left, right) => {
    if (left.pinned !== right.pinned) return left.pinned ? -1 : 1
    if (right.updatedAt !== left.updatedAt) return right.updatedAt - left.updatedAt
    return left.id < right.id ? -1 : left.id > right.id ? 1 : 0
  })
}

/**
 * 写回对话表（`conversations` 已排序，`activeId` 在里面或空串）。
 * 超过 `MAX_CONVERSATIONS` 时丢最旧的（**不丢当前那份**）。
 *
 * **写下去的每一行都重新过一遍 `normalizeConversation`**：页面送什么进来是一回事，磁盘上
 * 只该有这里认识的那几个字段（否则「这一份对话」就会变成「调用方能往用户 profile 里写任意
 * JSON」）。认不出的行整行丢掉；丢完是空的就什么都不做——不拿一个空表盖掉用户已有的对话。
 */
export function writeConversations({ conversations, activeId }, file = join(liveAiRoot(), 'conversations.json')) {
  const rows = sortConversations(
    (Array.isArray(conversations) ? conversations : []).map(normalizeConversation).filter(Boolean),
  )
  const kept = rows.length > MAX_CONVERSATIONS
    ? rows.filter((row, index) => index < MAX_CONVERSATIONS || row.id === activeId)
    : rows
  // 当前那份被丢了（理论上不会，上面保了它）时，`activeId` 要跟着落回第一条。
  const wanted = typeof activeId === 'string' ? activeId : ''
  const active = kept.some((row) => row.id === wanted) ? wanted : kept[0]?.id ?? ''
  writeJson(file, { version: FILE_VERSION, activeId: active, conversations: kept })
  return { conversations: kept, activeId: active }
}

/** 一份对话的标题：第一句用户话的前 24 字（没标题时用）。 */
export function fallbackTitle(text) {
  const flat = String(text ?? '').replace(/\s+/g, ' ').trim()
  if (!flat) return '新对话'
  return flat.length > 24 ? `${flat.slice(0, 24)}…` : flat
}

// ---------------------------------------------------------------------------
// 记忆（按账号）
// ---------------------------------------------------------------------------

/**
 * 读记忆：`{ entries: [{ title, body, updatedAt }] }`。
 *
 * 记忆按账号存（文件里是 `accounts: { <account>: { entries, updatedAt } }`）；没有那个账号
 * 就是空表——那是「这个号还没建过记忆」，不是读不到。
 */
export function readMemory(account, file = join(liveAiRoot(), 'memory.json')) {
  const read = readJson(file)
  if (read.missing) return { entries: [], updatedAt: 0 }
  const accounts = read.value.accounts && typeof read.value.accounts === 'object' && !Array.isArray(read.value.accounts)
    ? read.value.accounts
    : {}
  const own = account && typeof accounts[account] === 'object' && accounts[account] !== null ? accounts[account] : null
  if (!own) return { entries: [], updatedAt: 0 }
  const entries = (Array.isArray(own.entries) ? own.entries : []).map(normalizeMemoryEntry).filter(Boolean)
  const updatedAt = Number.isFinite(own.updatedAt) && own.updatedAt > 0 ? Math.floor(own.updatedAt) : 0
  return { entries, updatedAt }
}

/**
 * 写记忆（**整份替换这个账号的那一段**，别的账号原样留着）。
 *
 * `entries` 里的每一项都过一遍 `normalizeMemoryEntry`；全是空的就当「清空」写空数组。
 * 文件里**别的键也不带过去**：那可能是旧版本或手改留下的，原样搬回去等于绕过了这里的筛。
 */
export function writeMemory(account, entries, file = join(liveAiRoot(), 'memory.json')) {
  if (typeof account !== 'string' || !account.trim()) {
    throw badArgs('缺少账号：记忆是按微信账号分的', '先选一个微信账号，再保存记忆。')
  }
  const read = readJson(file)
  const existing = read.missing ? {} : read.value
  const accounts = existing.accounts && typeof existing.accounts === 'object' && !Array.isArray(existing.accounts)
    ? { ...existing.accounts }
    : {}
  const normalized = (Array.isArray(entries) ? entries : []).map(normalizeMemoryEntry).filter(Boolean)
  const updatedAt = Date.now()
  accounts[account.trim()] = { entries: normalized, updatedAt }
  writeJson(file, { version: FILE_VERSION, accounts })
  return { entries: normalized, updatedAt }
}

/** 给测试用：两个文件的路径（生产路径永远走 `liveAiRoot()`）。 */
export function aiFiles(root = liveAiRoot()) {
  return {
    conversations: join(root, 'conversations.json'),
    memory: join(root, 'memory.json'),
  }
}
