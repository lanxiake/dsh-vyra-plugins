// 自媒体工作台 Agent 接入的自检：工具 + 技能注册契约、工具动作与 service 对接。
// 不依赖宿主，用临时目录里的 Store / Settings 跑。
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDeskService } from '../src/service.js'
import { createMediaDeskTool, mediaDeskSkill } from '../src/agent.js'
import { Store } from '../src/store.js'
import { Settings } from '../src/settings.js'
import { Producer } from '../src/produce.js'

const root = await mkdtemp(join(tmpdir(), 'media-desk-agent-'))
process.env.DSH_HOME = root

// 宿主替身：没有 llm 就走本地降级路径；生图不可用。
const ctx = { get: () => undefined }
const store = new Store(join(root, 'media-desk'))
const settings = new Settings(store.root)
const producer = new Producer({ store, settings, callText: async () => { throw new Error('no model') }, generate: async () => { throw new Error('no image') }, ready: () => false })
const desk = { settings, producer, monid: null, versionCheck: null }
const service = createDeskService({ ctx, store, desk })
const tool = createMediaDeskTool({ service })

// 工具注册契约（dsh-tools/src/index.ts 的 register 检查）
assert.equal(typeof tool.name, 'string')
assert.match(tool.name, /^[a-z][a-z0-9_]*$/)
assert.equal(typeof tool.description, 'string')
assert.ok(tool.description.length > 20)
assert.equal(tool.parameters.type, 'object')
assert.ok(Array.isArray(tool.parameters.properties.action.enum))
assert.ok(tool.parameters.properties.action.enum.includes('ops'))
assert.equal(typeof tool.output.schema, 'object')
assert.equal(typeof tool.output.render, 'function')
assert.equal(typeof tool.execute, 'function')

// 技能注册契约
const skill = mediaDeskSkill()
assert.match(skill.name, /^[a-z0-9]+(?:-[a-z0-9]+)*$/)
assert.equal(typeof skill.source, 'string')
assert.ok(skill.source.length > 0)
assert.ok(skill.description && skill.description.length > 20)
assert.ok(skill.content.includes('media_desk'))
assert.ok(skill.content.includes('produce'))
assert.ok(skill.content.includes('ops'))

const state0 = await tool.execute({ action: 'state' })
assert.equal(state0.ok, true)
assert.ok(state0.state.items.length > 0)
assert.ok(state0.state.people.length > 0)
assert.ok(Array.isArray(state0.state.angles))

// 记一条灵感
const added = await tool.execute({ action: 'ops', ops: [{ op: 'add_item', title: '工具测试灵感', body: '这是一条通过 Agent 工具记下的灵感', tags: ['测试'] }] })
assert.equal(added.ok, true)
assert.equal(added.errors.length, 0, `unexpected errors: ${added.errors}`)
const newId = added.receipts[0].target
assert.ok(added.state.items.some(row => row.id === newId))

// 单条详情和筛选
const one = await tool.execute({ action: 'item', id: newId })
assert.equal(one.item.title, '工具测试灵感')
assert.equal(one.item.production, null)
const filtered = await tool.execute({ action: 'items', query: '工具测试' })
assert.ok(filtered.items.some(row => row.id === newId))

// 排期 + 状态
const scheduled = await tool.execute({ action: 'ops', ops: [{ op: 'schedule_item', id: newId, scheduledAt: '2026-12-20T12:00:00.000Z', platform: '小红书' }] })
assert.equal(scheduled.errors.length, 0)
assert.equal(scheduled.state.items.find(row => row.id === newId).status, 'outline')
assert.equal(scheduled.state.items.find(row => row.id === newId).platform, '小红书')

const bad = await tool.execute({ action: 'ops', ops: [{ op: 'set_status', id: newId, status: 'nonsense' }] })
assert.equal(bad.errors.length, 1)
assert.match(bad.errors[0], /状态无效/)

// 对话（本地降级路径）
const chat = await tool.execute({ action: 'chat', message: '把这条标题改成 测试标题', focusId: newId })
assert.equal(chat.ok, true)
assert.equal(typeof chat.answer.text, 'string')

// 成稿：没有模型也没有生图，走结构草稿并标 failed/skipped，不应抛错
const produced = await tool.execute({ action: 'produce', id: newId, withImages: false })
assert.equal(produced.ok, true)
assert.equal(produced.started[0].id, newId)
let status
for (let i = 0; i < 50; i++) {
  status = await tool.execute({ action: 'produce_status', id: newId })
  if (status.production && ['done', 'failed', 'cancelled'].includes(status.production.status)) break
  await new Promise(resolve => setTimeout(resolve, 100))
}
assert.ok(status.production, 'production should exist')
assert.ok(['done', 'failed', 'cancelled'].includes(status.production.status), `status=${status.production.status}`)

// 撤销
const undone = await tool.execute({ action: 'undo' })
assert.equal(undone.ok, true)

// 未知 action 返回失败而不是抛
const unknown = await tool.execute({ action: 'nope' })
assert.equal(unknown.ok, false)
assert.match(unknown.error, /未知 action/)

// 再测一次工具动作完整性：每个 action 都不抛未处理异常
for (const action of tool.parameters.properties.action.enum) {
  const result = await tool.execute({ action })
  assert.equal(typeof result.ok, 'boolean', `${action} should return ok boolean`)
}

// upload 动作：写一张真实 png 上传
const png = Buffer.from('89504e470d0a1a0a', 'hex')
const file = join(root, 'pixel.png')
await writeFile(file, png)
const uploaded = await tool.execute({ action: 'upload', path: file })
assert.equal(uploaded.ok, true)
assert.match(uploaded.src, /^media-desk\/files\//)
assert.equal(uploaded.kind, 'image')

await rm(root, { recursive: true, force: true })
console.log('media-desk agent tool tests passed')
