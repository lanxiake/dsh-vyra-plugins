// AI Agent 页的**持久化**（`lib/live/ai-agent-store.js`）：对话与记忆怎么落盘、怎么读回来。
//
// 这一层全是「文件」的事，所以每条用例都在临时目录里跑（`mkdtemp`），不碰 `~/.dsh/`。
//
// 要钉住的几件事：
//   1. 文件不存在 → 空表（全新安装）；文件**坏了** → 抛（读不出来 ≠ 没有）；
//   2. 送进来的东西**过一遍筛**：认不出的块丢掉、大块封顶（页面送什么不能变成磁盘上的任意 JSON）；
//   3. 排序：置顶在前，其余按 `updatedAt` 新→旧；超过上限丢最旧的、但**不丢当前那份**；
//   4. 记忆**按账号分**，写一个号不动另一个号；
//   5. 写是原子的（先写临时文件再改名，失败不留半截）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  MAX_CONVERSATIONS,
  MAX_TEXT_CHARS,
  MAX_TITLE_CHARS,
  fallbackTitle,
  normalizeBlock,
  normalizeConversation,
  normalizeMemoryEntry,
  normalizeMessage,
  normalizeUsage,
  readConversations,
  readMemory,
  sortConversations,
  writeConversations,
  writeMemory,
} from '../../lib/live/ai-agent-store.js'

function withDir(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'wl-ai-store-'))
  try {
    return fn(dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

const convo = (id, extra = {}) => ({
  id,
  title: id,
  account: 'wxid_me',
  createdAt: 1_000,
  updatedAt: 1_000,
  messages: [],
  ...extra,
})

test('文件不存在：对话与记忆都是空表（不是错误）', () => withDir((dir) => {
  assert.deepEqual(readConversations(join(dir, 'conversations.json')), {
    conversations: [],
    activeId: '',
  })
  assert.deepEqual(readMemory('wxid_me', join(dir, 'memory.json')), { entries: [], updatedAt: 0 })
}))

test('文件坏了：抛 bad_response（「读不出来」不许说成「没有」）', () => withDir((dir) => {
  const file = join(dir, 'conversations.json')
  writeFileSync(file, '{ 这不是 JSON', 'utf8')
  assert.throws(() => readConversations(file), (err) => err.code === 'bad_response')
  writeFileSync(file, '[1,2,3]', 'utf8')
  assert.throws(() => readConversations(file), (err) => err.code === 'bad_response')
}))

test('一条认不出的对话丢掉，其余照常读（一条坏记录不该让整张表读不出来）', () => withDir((dir) => {
  const file = join(dir, 'conversations.json')
  writeFileSync(file, JSON.stringify({
    version: 1,
    activeId: 'b',
    conversations: [convo('a', { updatedAt: 1_000 }), { nope: true }, null, convo('b', { updatedAt: 2_000 })],
  }), 'utf8')
  const table = readConversations(file)
  assert.deepEqual(table.conversations.map((row) => row.id), ['b', 'a'])
  assert.equal(table.activeId, 'b')
}))

test('activeId 指着一份不存在的对话时落回第一条（不把「当前」指向空）', () => withDir((dir) => {
  const file = join(dir, 'conversations.json')
  // `b` 更新，所以表里的第一条是 `b`。
  writeFileSync(file, JSON.stringify({
    activeId: 'gone',
    conversations: [convo('a', { updatedAt: 1_000 }), convo('b', { updatedAt: 2_000 })],
  }), 'utf8')
  assert.equal(readConversations(file).activeId, 'b')
}))

test('normalizeBlock：只留认识的字段，认不出的块丢掉', () => {
  assert.deepEqual(normalizeBlock({ type: 'text', text: ' 你好 ' }), { type: 'text', text: ' 你好 ' })
  // 只有空白的文本块照实留着（它可能是一条带空格的回复）；真正的空串才丢。
  assert.deepEqual(normalizeBlock({ type: 'text', text: '   ' }), { type: 'text', text: '   ' })
  assert.equal(normalizeBlock({ type: 'text', text: '' }), null)
  assert.deepEqual(normalizeBlock({ type: 'reasoning', text: '想一下' }), { type: 'reasoning', text: '想一下' })
  assert.deepEqual(normalizeBlock({
    type: 'tool',
    name: 'wechat_history',
    callId: 'c1',
    state: 'error',
    arguments: '{"n":1}',
    result: 'boom',
    evil: 'x',
  }), {
    type: 'tool',
    name: 'wechat_history',
    callId: 'c1',
    state: 'error',
    arguments: '{"n":1}',
    result: 'boom',
  })
  // 认不出的 state 落成 done；没有名字的工具块丢掉。
  assert.equal(normalizeBlock({ type: 'tool', state: 'weird' }), null)
  assert.equal(normalizeBlock({ type: 'tool', name: 'x', state: 'weird' }).state, 'done')
  // 任意类型 / 非对象：丢掉（不把页面上来的东西原样写进磁盘）。
  assert.equal(normalizeBlock({ type: 'script', src: 'x' }), null)
  assert.equal(normalizeBlock(null), null)
  assert.equal(normalizeBlock('text'), null)
  // 图片只收 data URL，而且太大不收。
  assert.equal(normalizeBlock({ type: 'attachment', dataUrl: 'https://x/y.png' }), null)
  assert.equal(normalizeBlock({ type: 'attachment', dataUrl: `data:image/png;base64,${'A'.repeat(1_600_000)}` }), null)
  assert.ok(normalizeBlock({ type: 'attachment', dataUrl: 'data:image/png;base64,AAAA', name: 'p.png' }))
})

test('normalizeBlock：超长文本封顶，并在结尾标明截了（不许假装这就是全部）', () => {
  const long = 'x'.repeat(MAX_TEXT_CHARS + 500)
  const block = normalizeBlock({ type: 'text', text: long })
  assert.ok(block.text.length < long.length)
  assert.match(block.text, /已截断/u)
})

test('normalizeMessage / normalizeConversation：形状归一（缺 id 补一个、太旧的消息丢掉最前面）', () => {
  const message = normalizeMessage({ role: 'user', blocks: [{ type: 'text', text: 'hi' }] })
  assert.equal(message.role, 'user')
  assert.ok(message.id)
  assert.equal(message.status, 'done')
  assert.equal(normalizeMessage({ role: 'system', blocks: [] }), null)
  assert.equal(normalizeMessage(null), null)

  const rows = Array.from({ length: 410 }, (_item, index) => ({
    id: `m${index}`,
    role: 'user',
    blocks: [{ type: 'text', text: String(index) }],
  }))
  const normalized = normalizeConversation({ id: 'a', messages: rows })
  assert.equal(normalized.messages.length, 400)
  assert.equal(normalized.messages[0].id, 'm10', '丢的是最前面那几条')
  assert.equal(normalized.messages.at(-1).id, 'm409')
  const longTitle = normalizeConversation({ id: 'a', title: 'x'.repeat(200) }).title
  // 截断会在结尾附一句说明（「…（已截断，原 N 字）」），所以长度比上限多一点——但不能因此
  // 就放任它变长：正文本身不超过 `MAX_TITLE_CHARS`，说明也只是一句。
  assert.ok(longTitle.startsWith('x'.repeat(MAX_TITLE_CHARS)))
  assert.match(longTitle, /已截断/u)
  assert.ok(longTitle.length < MAX_TITLE_CHARS + 40)
  assert.equal(normalizeConversation({ id: 'a', title: '' }).title, '新对话')
  assert.equal(normalizeConversation({ messages: [] }), null)
})

test('normalizeUsage：不认识的数字丢掉，全是空就 null（不补 0）', () => {
  assert.equal(normalizeUsage(null), null)
  assert.equal(normalizeUsage({}), null)
  assert.equal(normalizeUsage({ inputTokens: -1 }), null)
  assert.deepEqual(normalizeUsage({ inputTokens: 10, outputTokens: 5, elapsedMs: 1_200 }), {
    inputTokens: 10,
    outputTokens: 5,
    elapsedMs: 1_200,
  })
})

test('排序：置顶在前，其余按 updatedAt 新→旧；同一毫秒按 id 定序（两次读的顺序一样）', () => {
  const sorted = sortConversations([
    convo('a', { updatedAt: 1 }),
    convo('b', { updatedAt: 3, pinned: true }),
    convo('c', { updatedAt: 2 }),
    convo('d', { updatedAt: 2 }),
  ])
  assert.deepEqual(sorted.map((row) => row.id), ['b', 'c', 'd', 'a'])
})

test('写回再读：内容逐字一致，带上来的认得的键（页面多塞的字段不会进磁盘）', () => withDir((dir) => {
  const file = join(dir, 'conversations.json')
  const table = writeConversations({
    conversations: [convo('a', { messages: [{ id: 'm', role: 'user', blocks: [{ type: 'text', text: 'hi' }] }], evil: 'x' })],
    activeId: 'a',
  }, file)
  assert.equal(table.activeId, 'a')
  const raw = JSON.parse(readFileSync(file, 'utf8'))
  // 认不出的键不写进磁盘；认得的键（比如 `titleGenerated`）原样留着。
  assert.equal(raw.conversations[0].evil, undefined, '认不出的键不写进磁盘')
  assert.equal(raw.conversations[0].titleGenerated, false)
  const back = readConversations(file)
  assert.equal(back.conversations[0].messages[0].blocks[0].text, 'hi')
}))

test('超过上限：丢最旧的，但**不丢当前那份**', () => withDir((dir) => {
  const file = join(dir, 'conversations.json')
  const rows = Array.from({ length: MAX_CONVERSATIONS + 5 }, (_item, index) => convo(`c${index}`, { updatedAt: 1_000 + index }))
  // 当前那份是最旧的那一份：它必须留下来。
  const saved = writeConversations({ conversations: rows, activeId: 'c0' }, file)
  assert.equal(saved.conversations.length, MAX_CONVERSATIONS + 1)
  assert.ok(saved.conversations.some((row) => row.id === 'c0'))
  assert.equal(saved.activeId, 'c0')
}))

test('写是原子的：目录不存在会建出来，失败不留临时文件', () => withDir((dir) => {
  const file = join(dir, 'nested', 'deep', 'conversations.json')
  writeConversations({ conversations: [convo('a')], activeId: 'a' }, file)
  assert.ok(readConversations(file).conversations.length === 1)
  const leftovers = readdirSync(join(dir, 'nested', 'deep')).filter((name) => name.includes('.tmp'))
  assert.deepEqual(leftovers, [], '不该留下半截的临时文件')
}))

test('记忆按账号分：写一个号不动另一个号', () => withDir((dir) => {
  const file = join(dir, 'memory.json')
  writeMemory('wxid_a', [{ title: '称呼', body: '叫我老王' }], file)
  writeMemory('wxid_b', [{ title: '群', body: '「老板」指张总' }], file)
  assert.deepEqual(
    readMemory('wxid_a', file).entries.map(({ title, body }) => ({ title, body })),
    [{ title: '称呼', body: '叫我老王' }],
  )
  assert.equal(readMemory('wxid_b', file).entries[0].title, '群')
  assert.deepEqual(readMemory('wxid_c', file).entries, [], '第三个号还没建过记忆')
  // 再写 wxid_a：整份替换它那一段，wxid_b 原样。
  writeMemory('wxid_a', [], file)
  assert.deepEqual(readMemory('wxid_a', file).entries, [])
  assert.equal(readMemory('wxid_b', file).entries[0].body, '「老板」指张总')
  const raw = JSON.parse(readFileSync(file, 'utf8'))
  assert.deepEqual(Object.keys(raw.accounts).sort(), ['wxid_a', 'wxid_b'])
}))

test('记忆：缺账号是 bad_args（不猜一个号写下去）', () => withDir((dir) => {
  const file = join(dir, 'memory.json')
  assert.throws(() => writeMemory('', [{ title: 'x', body: 'y' }], file), (err) => err.code === 'bad_args')
  assert.throws(() => writeMemory('  ', [{ title: 'x', body: 'y' }], file), (err) => err.code === 'bad_args')
}))

test('记忆条目：空的丢掉，超长封顶', () => {
  assert.equal(normalizeMemoryEntry({ title: '', body: '' }), null)
  assert.equal(normalizeMemoryEntry({ title: '  ', body: '  ' }), null)
  assert.ok(normalizeMemoryEntry({ title: 't', body: 'b'.repeat(20_000) }).body.length < 20_000)
})

test('fallbackTitle：第一句压成一行、超过 24 字截断', () => {
  assert.equal(fallbackTitle('  明天见  '), '明天见')
  assert.equal(fallbackTitle(''), '新对话')
  assert.equal(fallbackTitle('一'.repeat(50)).length, 25)
  assert.match(fallbackTitle('一'.repeat(50)), /…$/u)
})
