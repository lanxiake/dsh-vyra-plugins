// 问 AI 浮窗背后的宿主接口：建真会话、改名、发上下文、发消息。
import assert from 'node:assert/strict'
import { mkdtempSync, existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { apply } from '../lib/index.js'

const dataDir = mkdtempSync(join(tmpdir(), 'xianyu-hunter-assistant-'))
const calls = []
const controller = {
  async create(request) {
    calls.push(['create', request])
    return { sessionId: 'session-hunter-1' }
  },
  async rename(request) {
    calls.push(['rename', request])
    return { title: request.title }
  },
  async prompt(request) {
    calls.push(['prompt', request])
    return { accepted: true }
  },
}

const routes = []
const disposers = []
const ctx = {
  logger: { info: () => {}, warn: () => {}, error: () => {} },
  get(name) {
    if (name === 'sessionController') return controller
    return undefined
  },
  effect(factory) {
    const dispose = factory()
    if (typeof dispose === 'function') disposers.push(dispose)
    return dispose
  },
  inject(names, callback) {
    callback(this)
  },
  tools: {
    register() {
      return () => {}
    },
  },
  webServer: {
    register(route) {
      routes.push(route)
      return async () => {}
    },
  },
}

apply(ctx, {
  dataDir,
  snapshotDir: dataDir,
  inventoryFile: join(dataDir, 'inventory.json'),
})

const route = routes.find((r) => r.path === '/api/xianyu-hunter/rpc')
assert.ok(route, '挂上了 RPC 路由')

async function rpc(body) {
  const stream = Readable.from([Buffer.from(JSON.stringify(body))])
  stream.socket = { remoteAddress: '127.0.0.1' }
  const out = { status: 0, body: '' }
  await route.handler(stream, {
    writeHead(status) { out.status = status },
    end(text) { out.body = text },
  })
  assert.equal(out.status, 200)
  const payload = JSON.parse(out.body)
  assert.equal(payload.ok, true, payload.error)
  return payload.data
}

const initial = await rpc({ action: 'assistant.state' })
assert.equal(initial.sessionId, '', '还没建过会话时返回空 id')

await rpc({ action: 'assistant.select', id: 'kw-xhs', name: '小红书下载' })
const created = await rpc({ action: 'assistant.session' })
assert.equal(created.ok, true)
assert.equal(created.sessionId, 'session-hunter-1')
assert.equal(created.title, '闲鱼猎手 · AI 助手')
assert.equal(created.renamed, true)
assert.equal(created.seeded, true)

const createCall = calls.find(([name]) => name === 'create')
assert.deepEqual(createCall[1], { cwd: dataDir })
assert.ok(existsSync(dataDir), '会话工作目录存在')
const renameCall = calls.find(([name]) => name === 'rename')
assert.equal(renameCall[1].sessionId, 'session-hunter-1')
assert.equal(renameCall[1].title, '闲鱼猎手 · AI 助手')
const seedCall = calls.find(([name]) => name === 'prompt')
assert.ok(seedCall[1].content[0].text.includes('小红书下载'), '开场上下文带上当前研究对象')

const after = await rpc({ action: 'assistant.state' })
assert.equal(after.sessionId, 'session-hunter-1', '会话 id 落盘')

const sent = await rpc({ action: 'assistant.prompt', text: '值不值得上？', id: 'kw-xhs', name: '小红书下载' })
assert.equal(sent.ok, true)
const promptCall = calls.filter(([name]) => name === 'prompt').at(-1)
assert.equal(promptCall[1].sessionId, 'session-hunter-1')
assert.equal(promptCall[1].content[0].text, '值不值得上？')

const saved = JSON.parse(readFileSync(join(dataDir, 'assistant.json'), 'utf8'))
assert.equal(saved.sessionId, 'session-hunter-1')
assert.deepEqual(saved.context, { id: 'kw-xhs', name: '小红书下载' })

for (const dispose of disposers) {
  try { dispose() } catch { /* 清理 */ }
}

console.log('assistant-rpc-test ok')
