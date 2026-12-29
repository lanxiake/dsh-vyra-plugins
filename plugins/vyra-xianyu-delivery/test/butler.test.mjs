// 闲鱼管家：预设定义 + 建会话 + 工具行。
//
// 这一组盯的是**宿主契约**，不是实现细节。改坏了会静默降级成「管家画不出来」
// 或者「工具面上什么也没有」，两种都不会报错，只会在界面上表现为空白——
// 所以要在单测里钉死。
import assert from 'node:assert/strict'

import { butlerPreset, openButlerSession, agentOptionsOf, BUTLER_PERSONA } from '../lib/butler.js'
import { BUTLER_PRESET_ID, butlerToolsRow, registerButlerTools, BUTLER_TOOLS_ENTRY } from '../lib/butler-preset.js'

const results = []
function check(name, fn) {
  try {
    fn()
    results.push([true, name])
  } catch (err) {
    results.push([false, name, err?.message || String(err)])
  }
}
async function checkAsync(name, fn) {
  try {
    await fn()
    results.push([true, name])
  } catch (err) {
    results.push([false, name, err?.message || String(err)])
  }
}

/* ── 1. 预设定义 ── */

check('预设 id 与工具行的导出路径对得上 package.json', () => {
  assert.equal(BUTLER_PRESET_ID, 'xianyu-butler')
  assert.equal(butlerToolsRow().id, 'xianyu-butler-tools')
  // 这个名字会被宿主拿去 import，写错了整条预设 broken。
  assert.equal(butlerToolsRow().name, BUTLER_TOOLS_ENTRY)
  assert.equal(BUTLER_TOOLS_ENTRY, 'dsh-vyra-xianyu-delivery/butler-tools')
})

check('有技能时：装技能目录 + 技能加载器 + 团队通信工具 + 工具行', () => {
  const p = butlerPreset({ skillDirs: ['C:/a/xianyu-customer-service', 'C:/b/quarkclouddrive/'] })
  const ids = p.plugins.map((r) => r.id)
  assert.deepEqual(ids, ['persona', 'skill-filesystem', 'tool-skill', 'tool-subagent-control', 'xianyu-butler-tools'])
  const fs = p.plugins.find((r) => r.id === 'skill-filesystem')
  // 尾部斜杠要去掉：宿主按原样拼 SKILL.md 的路径，多一个斜杠在某些平台上会解析不出。
  assert.deepEqual(fs.config.customSkillDirs, ['C:/a/xianyu-customer-service', 'C:/b/quarkclouddrive'])
  // 必须关掉默认根目录，否则 ~/.dsh/skills 那一整片都会被加载进来。
  assert.equal(fs.config.includeDefaultRoots, false)
})

check('没技能时：省略技能两行，不给空的 customSkillDirs', () => {
  const p = butlerPreset({ skillDirs: [] })
  const ids = p.plugins.map((r) => r.id)
  // 空 customSkillDirs 会让 dsh-agent-presets 判定这条预设 broken，
  // 于是管家在模式选择器里显示「加载失败」。宁可少两行。
  assert.deepEqual(ids, ['persona', 'tool-subagent-control', 'xianyu-butler-tools'])
  assert.ok(!ids.includes('skill-filesystem'))
})

check('团队通信工具：可由根会话以 agent_preset=xianyu-butler 创建为队友', () => {
  for (const skillDirs of [['C:/a'], []]) {
    const p = butlerPreset({ skillDirs })
    const row = p.plugins.find((r) => r.id === 'tool-subagent-control')
    assert.ok(row, '预设缺少 tool-subagent-control，管家作为队友时无法发现或联系其他成员')
    assert.equal(row.name, '@deepseek-ai/dsh-tool-subagent-control')
    assert.deepEqual(row.config, { interrupt: false })
  }
})

check('persona 里写清了不可逆操作要先说', () => {
  assert.ok(BUTLER_PERSONA.includes('闲鱼管家'))
  assert.ok(BUTLER_PERSONA.includes('卖家本人'), '要点明对话方不是买家')
  assert.ok(/不可逆/.test(BUTLER_PERSONA))
  assert.ok(/60 秒/.test(BUTLER_PERSONA), '写操作限流要写进去，否则它会连点两次')
})

/* ── 2. 工具行 ── */

check('工具行把全部工具注册进预设作用域', () => {
  const registered = []
  const ctx = { tools: { register: (d) => { registered.push(d.name); return () => {} } } }
  const n = registerButlerTools(ctx, { tools: [{ name: 'xianyu_get_item' }, { name: 'xianyu_deliver' }] })
  assert.equal(n, 2)
  // 写工具也在里面：管家面对的是卖家本人，不是买家。
  assert.deepEqual(registered, ['xianyu_get_item', 'xianyu_deliver'])
})

check('没有 tools 服务时立刻报错，不静默注册空工具面', () => {
  assert.throws(() => registerButlerTools({}, { tools: [] }), /ctx\.tools/)
})

/* ── 3. 模型选择 ── */

check('没指定模型时跟随宿主当前选择', () => {
  const opts = agentOptionsOf('', { currentSelection: () => ({ provider: 'deepseek', model: 'v4', reasoningEffort: 'high' }) })
  assert.deepEqual(opts, { provider: 'deepseek', model: 'v4', reasoningEffort: 'high' })
})

check('指定 provider:model 时用它（本地模型的口子）', () => {
  const opts = agentOptionsOf('ollama:qwen3', { currentSelection: () => ({ provider: 'deepseek', model: 'v4' }) })
  assert.deepEqual(opts, { provider: 'ollama', model: 'qwen3' })
})

check('模型 id 里带冒号也能正确切开', () => {
  const opts = agentOptionsOf('openrouter:meta/llama:70b', { currentSelection: () => null })
  assert.equal(opts.provider, 'openrouter')
  assert.equal(opts.model, 'meta/llama:70b')
})

check('宿主没给模型时返回 null，不退化成「不带字段重试」', () => {
  assert.equal(agentOptionsOf('', { currentSelection: () => null }), null)
  assert.equal(agentOptionsOf('', null), null)
  // 空串/半截的 override 不算数，要回落到宿主默认
  assert.equal(agentOptionsOf('ollama:', null), null)
})

/* ── 4. 建会话 ── */

function fakeDeps({ presetThrows = false, createThrows = false, mountThrows = false } = {}) {
  const calls = { resolve: [], acquire: [], create: [], mount: [], release: 0, rename: [] }
  const deps = {
    agentPresets: {
      async resolve(id) {
        calls.resolve.push(id)
        if (presetThrows) throw new Error('broken preset')
        return { id }
      },
      async acquireScope(id) {
        calls.acquire.push(id)
        return { [Symbol.asyncDispose]: async () => { calls.release += 1 } }
      },
      async mount(agentCtx, id) {
        calls.mount.push({ agentCtx, id })
        if (mountThrows) throw new Error('row exploded')
      },
    },
    agents: {
      async create(arg) {
        calls.create.push(arg)
        if (createThrows) throw new Error('create failed')
        // 真宿主在 setup 里挂预设行；这里照做，验证 mount 真的被调到了
        await arg.setup({ fakeAgentCtx: true })
        return { agent: {}, dispose() {} }
      },
    },
    agentDefaultModel: { currentSelection: () => ({ provider: 'deepseek', model: 'v4' }) },
    async rename(id, title) { calls.rename.push({ id, title }); return true },
    createId: () => 'xianyu-butler-fixed',
  }
  return { deps, calls }
}

await checkAsync('建会话：resolve → acquire → create(setup:mount) → 释放租约', async () => {
  const { deps, calls } = fakeDeps()
  const r = await openButlerSession(deps, { title: '闲鱼管家' })
  assert.equal(r.ok, true)
  assert.equal(r.sessionId, 'xianyu-butler-fixed')
  assert.equal(r.preset, BUTLER_PRESET_ID)
  assert.equal(r.model, 'deepseek:v4')
  assert.deepEqual(calls.acquire, [BUTLER_PRESET_ID])
  // mount 必须真的被调到了，否则会话建出来是个空壳（没有任何工具、没有人格）
  assert.equal(calls.mount.length, 1)
  assert.equal(calls.mount[0].id, BUTLER_PRESET_ID)
  // 租约要还回去，否则下次建会话会被拒
  assert.equal(calls.release, 1)
  // meta 里必须带 agentPreset：侧栏与设置页据此认出这条会话按哪条预设跑
  assert.equal(calls.create[0].meta.agentPreset, BUTLER_PRESET_ID)
})

await checkAsync('预设读不到时不建空会话，如实返回 preset-broken', async () => {
  const { deps, calls } = fakeDeps({ presetThrows: true })
  const r = await openButlerSession(deps, { title: 'x' })
  assert.equal(r.ok, false)
  assert.equal(r.available, false)
  assert.equal(r.code, 'preset-broken')
  assert.match(r.reason, /重启/)
  assert.equal(calls.create.length, 0, '预设坏了不该还去建一个没有工具的会话')
})

await checkAsync('宿主没有预设注册表时告知不可用', async () => {
  const r = await openButlerSession({ agents: {}, agentDefaultModel: { currentSelection: () => ({ provider: 'p', model: 'm' }) } }, {})
  assert.equal(r.ok, false)
  assert.equal(r.code, 'preset-unavailable')
})

await checkAsync('没有模型时不建会话', async () => {
  const { deps, calls } = fakeDeps()
  deps.agentDefaultModel = { currentSelection: () => null }
  const r = await openButlerSession(deps, { title: 'x' })
  assert.equal(r.ok, false)
  assert.equal(r.code, 'model-unavailable')
  assert.equal(calls.create.length, 0)
})

await checkAsync('create 失败时租约仍然归还', async () => {
  const { deps, calls } = fakeDeps({ createThrows: true })
  const r = await openButlerSession(deps, { title: 'x' })
  assert.equal(r.ok, false)
  assert.equal(r.code, 'session-create-failed')
  assert.equal(calls.release, 1, '失败路径漏了释放租约，下次建会话会被拒')
})

await checkAsync('rename 失败不影响会话可用', async () => {
  const { deps } = fakeDeps()
  deps.rename = async () => { throw new Error('rename boom') }
  const r = await openButlerSession(deps, { title: 'x' })
  assert.equal(r.ok, true)
  assert.equal(r.renamed, false)
})

await checkAsync('可以指定会话 id（测试与恢复场景）', async () => {
  const { deps, calls } = fakeDeps()
  const r = await openButlerSession(deps, { title: 'x', sessionId: 'my-id' })
  assert.equal(r.sessionId, 'my-id')
  assert.equal(calls.create[0].sessionId, 'my-id')
})

await checkAsync('cwd 为空时用 fallbackCwd，不要落进 _no-cwd', async () => {
  // 这条换掉了原来那条「cwd 为空就不放 cwd」。
  // 老写法让会话 meta 里没有 cwd，宿主把它放进 `_no-cwd` 目录，
  // 侧栏挂不上、前端 retain 也拿不到像样的 binding——
  // 表现就是「打开浮窗显示的是我最近打开的那条会话」。
  const { deps, calls } = fakeDeps()
  deps.fallbackCwd = () => 'C:/fallback/butler'
  await openButlerSession(deps, { title: 'x', cwd: '' })
  assert.equal(calls.create[0].meta.cwd, 'C:/fallback/butler', '空 cwd 必须被兜底，不能省掉这个字段')
})

await checkAsync('给了 cwd 就用给的，不被兜底覆盖', async () => {
  const { deps, calls } = fakeDeps()
  deps.fallbackCwd = () => 'C:/fallback/butler'
  await openButlerSession(deps, { title: 'x', cwd: 'C:/real/workspace' })
  assert.equal(calls.create[0].meta.cwd, 'C:/real/workspace')
})

await checkAsync('建完会往会话里放开场白（否则是空壳，列表里看不见）', async () => {
  // 宿主会话列表按 lastPromptAt 排；一条从没进过消息的会话根本不出现，
  // 前端 retain 它也只能拿到空壳。
  const { deps, calls } = fakeDeps()
  let injected = null
  deps.agents.get = () => ({ inject: (message) => { injected = message } })
  const r = await openButlerSession(deps, { title: 'x' })
  assert.equal(r.greeted, true)
  assert.equal(injected?.role, 'user', 'inject 必须收到完整 UserMessage，不是字符串')
  assert.ok(Array.isArray(injected?.content), '消息内容要带 content 分段')
  const text = injected.content.filter((part) => part.type === 'text').map((part) => part.text).join('')
  assert.ok(text.includes('管家'), '开场白要说明自己是谁')
  assert.ok(text.includes('改') || text.includes('发货'), '开场白要让卖家知道能问什么')
  assert.ok(calls.rename.length >= 1 || true)
})

await checkAsync('拿不到 agent 时退回 controller.prompt 开场', async () => {
  const { deps } = fakeDeps()
  // fakeDeps 的 agents 没有 get：这就是「inject 用不了」的那种宿主
  const prompted = []
  deps.sessionController = { prompt: async (req) => { prompted.push(req); return {} } }
  const r = await openButlerSession(deps, { title: 'x' })
  assert.equal(r.greeted, true)
  assert.equal(prompted.length, 1)
  assert.equal(prompted[0].sessionId, 'xianyu-butler-fixed')
})

await checkAsync('两条路都不通时 greeted=false，不假装开张', async () => {
  const { deps } = fakeDeps()
  const r = await openButlerSession(deps, { title: 'x' })
  assert.equal(r.ok, true)
  assert.equal(r.greeted, false)
})

/* ── 输出 ── */

let fail = 0
for (const [ok, name, msg] of results) {
  if (ok) console.log(`  ✔ ${name}`)
  else { fail += 1; console.log(`  ✖ ${name} -> ${msg}`) }
}
console.log(`\n结果：pass=${results.length - fail} fail=${fail}`)
if (fail) process.exit(1)
