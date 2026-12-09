/**
 * `lib/catalog.js` 与 `lib/client/editor-choices.js` 的单元测试。
 *
 * 这两个模块是"编辑器四组多选"的地基：前者把宿主服务读成一份可选项目录，后者把
 * "选中集合 ↔ 请求体字段"的转换规则固化成纯函数。两者都不碰 DOM，所以能直接驱动。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { mcpServerOf, readCatalog, splitTools } from '../lib/catalog.js'
import {
  capabilityChoices,
  editorPayload,
  mcpChoices,
  orphanNames,
  skillChoices,
  toggleMcp,
  toolChoices,
} from '../lib/client/editor-choices.js'

// ---------------------------------------------------------------------------
// MCP 工具名 → 服务名
// ---------------------------------------------------------------------------

test('★ mcpServerOf：`mcp__<server>__<tool>` 取服务名；服务名自己带 __ 时只切第一个', () => {
  assert.equal(mcpServerOf('mcp__playwright__browser_click'), 'playwright')
  // 服务名本身可能是 `mcp`（`mcp__mcp__app_get`），所以只切第一个 `__`。
  assert.equal(mcpServerOf('mcp__mcp__app_get'), 'mcp')
  // 不是 MCP 工具 → 空串（不是 undefined，调用方直接比较）。
  assert.equal(mcpServerOf('read'), '')
  assert.equal(mcpServerOf(''), '')
  assert.equal(mcpServerOf(null), '')
  // 前缀对但没有第二个 `__` → 认不出服务，给空串（不编一个服务名出来）。
  assert.equal(mcpServerOf('mcp__lonely'), '')
})

test('★ splitTools：普通工具与 MCP 服务分开，服务内的工具名排序', () => {
  const { plain, servers } = splitTools([
    { name: 'read', description: '读文件' },
    { name: 'mcp__pw__b' },
    { name: 'mcp__pw__a' },
    { name: 'write' },
    { name: 'mcp__q__x' },
  ])
  assert.deepEqual(plain.map((tool) => tool.name), ['read', 'write'])
  assert.deepEqual(servers.map((server) => server.name), ['pw', 'q'])
  assert.deepEqual(servers[0].tools, ['mcp__pw__a', 'mcp__pw__b'], '服务内工具名排序')
  assert.equal(servers[0].toolCount, 2)
})

// ---------------------------------------------------------------------------
// readCatalog：服务读不到时给 unavailable，不是"这台机器什么都没有"
// ---------------------------------------------------------------------------

test('★ readCatalog：宿主服务缺席 → 空清单 + unavailable（不是抛错、也不是假装没有）', async () => {
  const warnings = []
  // 一个什么服务都没有的 rt：`get()` 恒回 undefined。
  const catalog = await readCatalog({ get: () => undefined }, { warn: (m) => warnings.push(m) })
  assert.ok(Array.isArray(catalog.capabilities) && catalog.capabilities.length > 0, '能力目录是静态的，永远有')
  assert.deepEqual(catalog.tools, [])
  assert.deepEqual(catalog.skills, [])
  assert.deepEqual(catalog.mcpServers, [])
  assert.equal(catalog.unavailable.tools, false, '工具服务缺席但没抛错 → 不是"读不到"，是"没有工具表"')
  assert.equal(catalog.unavailable.skills, true, '★ 技能读不到必须说出来')
})

test('★ readCatalog：工具表存在时读出工具，并把 MCP 从普通工具里摘走', async () => {
  const ctx = {
    get(name) {
      if (name !== 'tools') return undefined
      return {
        definitions: () => [
          { name: 'read', description: '读文件' },
          { name: 'mcp__pw__click', description: '点击' },
        ],
      }
    },
  }
  const catalog = await readCatalog({ ctx })
  assert.deepEqual(catalog.tools.map((tool) => tool.name), ['read'], '★ MCP 工具不进普通工具那一组')
  assert.deepEqual(catalog.mcpServers.map((server) => server.name), ['pw'])
})

test('★ readCatalog：技能快照的三种形状都认（skills / items / 数组）', async () => {
  for (const shape of [
    { skills: [{ name: 'a', description: 'x' }] },
    { items: [{ name: 'a', description: 'x' }] },
    [{ name: 'a', description: 'x' }],
  ]) {
    const ctx = { get: (name) => (name === 'skills' ? { snapshot: async () => shape } : undefined) }
    const catalog = await readCatalog({ ctx })
    assert.deepEqual(catalog.skills.map((skill) => skill.name), ['a'], `形状 ${JSON.stringify(Object.keys(shape))} 要认`)
  }
})

test('★ readCatalog：能力给出两种语言的文案（服务端不猜用户在看哪种）', async () => {
  const catalog = await readCatalog({ get: () => undefined })
  const files = catalog.capabilities.find((capability) => capability.id === 'files')
  assert.ok(files !== undefined, 'files 是核心能力之一')
  assert.equal(typeof files.label.zh, 'string')
  assert.equal(typeof files.label.en, 'string')
  assert.ok(Array.isArray(files.tools) && files.tools.length > 0, '能力要说明它放出哪些工具')
})

// ---------------------------------------------------------------------------
// 编辑器四组：选择 → 请求体
// ---------------------------------------------------------------------------

test('★ capabilityChoices：按语言取文案，picked 与副标题都对', () => {
  const catalog = [{ id: 'files', label: { zh: '文件读写', en: 'Files' }, tools: ['read', 'write'] }]
  const zh = capabilityChoices(catalog, ['files'], 'zh')
  assert.equal(zh[0].label, '文件读写')
  assert.equal(zh[0].picked, true)
  assert.match(zh[0].sub, /read/u)
  const en = capabilityChoices(catalog, [], 'en')
  assert.equal(en[0].label, 'Files')
  assert.equal(en[0].picked, false)
})

test('★ toolChoices 是**反向**的：`denied` 列表里没有 = 可用', () => {
  const tools = [{ name: 'read', description: 'r' }, { name: 'pwsh', description: 'p' }]
  const rows = toolChoices(tools, ['pwsh'])
  assert.equal(rows.find((row) => row.name === 'read').denied, false, 'read 可用')
  assert.equal(rows.find((row) => row.name === 'pwsh').denied, true, 'pwsh 被屏蔽')
})

test('★ mcpChoices：三态（全开 / 部分 / 全关）', () => {
  const servers = [{ name: 'pw', toolCount: 3, tools: ['mcp__pw__a', 'mcp__pw__b', 'mcp__pw__c'] }]
  assert.equal(mcpChoices(servers, [])[0].state, 'on')
  assert.equal(mcpChoices(servers, ['mcp__pw__a'])[0].state, 'partial', '★ 只屏蔽一部分 = 部分开着')
  assert.equal(
    mcpChoices(servers, ['mcp__pw__a', 'mcp__pw__b', 'mcp__pw__c'])[0].state,
    'off',
    '全部屏蔽 = 全关',
  )
})

test('★ toggleMcp：点"开着的"→ 全关；点"全关的"→ 全开', () => {
  const tools = ['mcp__pw__a', 'mcp__pw__b']
  assert.deepEqual(toggleMcp([], tools, 'on'), ['mcp__pw__a', 'mcp__pw__b'], '全开 → 点它 → 全关')
  assert.deepEqual(toggleMcp(['mcp__pw__a'], tools, 'partial'), tools, '部分 → 点它 → 全关')
  assert.deepEqual(toggleMcp(tools, tools, 'off'), [], '全关 → 点它 → 全开')
})

test('★ orphanNames：配置里有、目录里没了的名字要单独列出来（否则用户删不掉它）', () => {
  const rows = [{ name: 'installed' }]
  assert.deepEqual(orphanNames(['installed', 'gone'], rows), ['gone'])
  assert.deepEqual(orphanNames([], rows), [])
})

test('★ skillChoices：picked 来自记录，描述与来源原样带上', () => {
  const rows = skillChoices([{ name: 'a', description: 'd', source: 's' }], ['a'])
  assert.equal(rows[0].picked, true)
  assert.equal(rows[0].description, 'd')
  assert.equal(rows[0].source, 's')
})

test('★ editorPayload：三个字段都显式发（空数组也要发）、排序去重', () => {
  assert.deepEqual(editorPayload({ capabilities: ['b', 'a', 'a'], skills: [], deniedTools: ['z'] }), {
    capabilities: ['a', 'b'],
    skills: [],
    denyTools: ['z'],
  })
  // 什么都没给：仍然回三个空数组（清空是合法意图，不能靠"不发"表达）。
  assert.deepEqual(editorPayload({}), { capabilities: [], skills: [], denyTools: [] })
  assert.deepEqual(editorPayload(undefined), { capabilities: [], skills: [], denyTools: [] })
})

test('★ 端到端：屏蔽一台 MCP 服务 → 它的每个工具都进 denyTools', () => {
  const servers = [{ name: 'pw', toolCount: 2, tools: ['mcp__pw__a', 'mcp__pw__b'] }]
  const denied = toggleMcp([], servers[0].tools, 'on')
  const payload = editorPayload({ deniedTools: denied })
  assert.deepEqual(payload.denyTools, ['mcp__pw__a', 'mcp__pw__b'], '★ 关一台服务 = 它的工具全部进屏蔽清单')
})
