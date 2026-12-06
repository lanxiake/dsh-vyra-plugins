/**
 * 模型配置页的**真宿主**验收（`model-catalog` / `save-default-model`）。
 *
 *   DSH_PROBE=1 node --test test/e2e-model-settings.mjs
 *
 * ## 它回答什么
 *
 * 面板「设置 → 默认模型」那一段的所有数据都来自这两个 op。单测用替身证明"处理函数对"，
 * 这一份证明**在真宿主、真路由、真 llm 服务**上：
 *
 * 1. 注册一个 provider 之后，`model-catalog` 真的列得出它的模型；
 * 2. `save-default-model` 真的写进宿主的 `agentDefaultModel`，并且**回读得到**（applied）；
 * 3. 之后新建的 Bot `model` 仍是 `null`（= 跟随宿主），不会被钉死在当时的默认上；
 * 4. 面板上的下拉能选回刚保存的值。
 *
 * 与其它 e2e 一样不连真模型：注册的是脚本化 adapter。
 */
import assert from 'node:assert/strict'
import os from 'node:os'
import { existsSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { test } from 'node:test'

if (!process.env.DSH_PROBE) process.exit(0)

// 隔离：必须在 import 插件之前。与 e2e-multi-bot 用**不同**的沙箱，避免两套 e2e 并行互删。
const ORIGINAL_DSH_HOME = process.env.DSH_HOME
const SANDBOX = resolve(join(os.tmpdir(), 'dsh-agent-team-model-settings'))
const DATA_ROOT = join(SANDBOX, 'agent-team')
process.env.DSH_HOME = SANDBOX
if (existsSync(SANDBOX)) {
  try {
    rmSync(SANDBOX, { recursive: true, force: true, maxRetries: 3, retryDelay: 20 })
  } catch {
    // Windows 句柄偶尔还开着；下面的断言会把它暴露出来，这里不吞成"已清空"。
  }
}

const HERE = new URL('./', import.meta.url)
const boot = await import('./probes/_tooling/host-boot.mjs')
const locate = await import('./probes/_tooling/locate-host.mjs')
const plugin = await import(new URL('../index.js', HERE).href)

const LOCATED = locate.locateHost()
const PACKAGES = LOCATED.asar ? await boot.preparePackages(LOCATED.asar) : null

/**
 * 只回一句 `stop` 的 adapter，同时把目录里的两个模型**真的列出来**。
 *
 * 两条宿主契约（看过 `@deepseek-ai/dsh-llm` 的实现才写对）：
 * - `registerAdapter` 收的是**provider id 字符串**，不是对象；
 * - `providerInfo(id)` 必须回 `{ id, name }`，且 `id` 与传入的逐字相等；
 * - `listModels(id)` 回的每条模型都要带 `provider` 字段（宿主拿它校验归属）。
 */
function catalogAdapter(host, models) {
  const { LlmAdapter } = host.modules['dsh-llm']
  return new (class Catalog extends LlmAdapter {
    providerInfo(id) {
      return { id, name: `E2E ${id}` }
    }

    listModels(provider) {
      return Promise.resolve(models.map((model) => ({ provider, id: model, name: model.toUpperCase() })))
    }

    async prepareCall(providerId, model) {
      return { model: { provider: providerId, id: model, name: model }, stream: () => this.run() }
    }

    async *run() {
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  })()
}

const REQ = { method: 'POST', url: '/api/agent-team/op', headers: { 'content-type': 'application/json' } }

/** 走面板真实那条路调 op，失败直接把信封贴进断言信息。 */
async function op(frame, name, body = {}) {
  const answer = await frame.rt.routes.handle(name, JSON.stringify(body), REQ)
  assert.ok(answer !== undefined, `${name} 没有返回`)
  const envelope = answer.envelope ?? answer
  assert.equal(envelope.ok, true, `${name} 失败：${JSON.stringify(envelope)}`)
  return envelope.value
}

const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

/** 等启动链建出团队（与 e2e-multi-bot 同一条：不自己另建一支）。 */
async function until(predicate, { ms = 30_000, label = 'condition' } = {}) {
  const started = Date.now()
  for (;;) {
    if (await predicate()) return
    if (Date.now() - started > ms) throw new Error(`等不到「${label}」（${ms}ms）`)
    await sleep(25)
  }
}

/**
 * 在真宿主上挂一个与真服务**同形**的 `agentDefaultModel`。
 *
 * 为什么不用真插件：`dsh-agent-default-model` 的 `saveSelection` 要把选择写进**profile
 * 配置**（需要真实的 loader entry + `configEditor` + 落盘的 profile 文件）。probe 宿主
 * 刻意没有 profile，那个插件在 probe 里 `fiber.entry` 是 `undefined`，`saveSelection`
 * 会直接 return —— 于是"保存后回读"这条断言永远测不到。
 *
 * 所以这里替身的是**宿主的持久层**，验的仍然是我们这一侧：调 `saveSelection` 的时机、
 * 参数形状、以及保存后用 `currentSelection()` 回读判定 applied。真机上的差别只是"谁
 * 把值写进 profile 文件"。
 */
function installDefaultModelService(ctx, initial) {
  let current = { ...initial }
  const calls = []
  const service = {
    currentSelection: () => ({ ...current }),
    saveSelection: async (next) => {
      calls.push({ ...next })
      current = { provider: next.provider, model: next.model }
    },
  }
  const dispose = ctx.provide('agentDefaultModel', service)
  return { service, calls, dispose }
}

/** 起一套真宿主 + 本插件。 */
async function bootWorld(initialDefault = { provider: 'cli-claude', model: 'default' }) {
  const host = await boot.bootHost(PACKAGES)
  const ctx = host.ctx
  const defaults = installDefaultModelService(ctx, initialDefault)
  const services = { connection: { requestRejection: () => undefined } }
  const pluginCtx = new Proxy(ctx, {
    get(target, prop) {
      if (prop === 'get') return (name) => (name in services ? services[name] : target.get(name))
      if (prop === 'sessions') return target.get('sessions')
      const value = target[prop]
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
  const rt = plugin.apply(pluginCtx, { dataRoot: DATA_ROOT })
  await until(async () => {
    const listed = await rt.listTeams().catch(() => ({ teams: [] }))
    return (listed.teams ?? []).length > 0
  }, { label: '启动链接出种子团队' })
  await rt.acquire()
  return { host, ctx, rt, defaults }
}

/**
 * 一个会在目录里列出来的 provider。
 *
 * `listModels` 是**目录**用的；真正的对话走 `stream`（这里不用）。
 */
function registerProvider(host, id, models) {
  host.services.llm.registerAdapter([id], catalogAdapter(host, models))
}

test('t01 model-catalog：真 llm 服务里的 provider 与模型都列得出来', { timeout: 60_000 }, async () => {
  const frame = await bootWorld()
  try {
    registerProvider(frame.host, 'e2e-models', ['alpha', 'beta'])

    const catalog = await op(frame, 'model-catalog')
    const found = (catalog.providers ?? []).find((row) => row.id === 'e2e-models')
    assert.ok(found !== undefined, `目录里应当有 e2e-models：${JSON.stringify(catalog.providers)}`)
    assert.deepEqual(found.models.map((row) => row.id), ['alpha', 'beta'])
    assert.equal(found.models[0].name, 'ALPHA', '名字原样带出来（面板显示它）')
    assert.ok(Object.hasOwn(catalog, 'defaultSelection'), '必须带 defaultSelection 字段')
  } finally {
    await frame.rt.dispose()
    await frame.host.dispose()
  }
})

test('t02 save-default-model：写进宿主、回读 applied、新 Bot 仍是「跟随宿主」', { timeout: 60_000 }, async () => {
  const frame = await bootWorld()
  try {
    registerProvider(frame.host, 'e2e-models', ['alpha', 'beta'])

    const saved = await op(frame, 'save-default-model', { provider: 'e2e-models', model: 'beta' })
    assert.deepEqual(saved.requested, { provider: 'e2e-models', model: 'beta' })
    assert.equal(saved.applied, true, `宿主应当回读到新选择：${JSON.stringify(saved)}`)
    assert.deepEqual(saved.defaultSelection, { provider: 'e2e-models', model: 'beta' })

    // 事实来源是宿主服务本身。
    const current = frame.ctx.get('agentDefaultModel')?.currentSelection?.()
    assert.equal(current?.provider, 'e2e-models')
    assert.equal(current?.model, 'beta')

    // ★ 新建的 Bot **不抄**这份默认：`model: null` 才是「跟随宿主」。
    const created = await op(frame, 'create-bot', { name: '跟随默认模型' })
    assert.equal(created.bot.model, null, `新建 Bot 不该被钉死在当前默认上：${JSON.stringify(created.bot)}`)

    // 面板的下拉要能把刚保存的值显示出来。
    const catalog = await op(frame, 'model-catalog')
    assert.deepEqual(catalog.defaultSelection, { provider: 'e2e-models', model: 'beta' })
  } finally {
    await frame.rt.dispose()
    await frame.host.dispose()
  }
})

test('t03 save-default-model：空 provider / 空 model 被拒绝，不动宿主当前选择', { timeout: 60_000 }, async () => {
  const frame = await bootWorld()
  try {
    registerProvider(frame.host, 'e2e-models', ['alpha'])
    await op(frame, 'save-default-model', { provider: 'e2e-models', model: 'alpha' })

    for (const body of [{ model: 'alpha' }, { provider: 'e2e-models' }, { provider: ' ', model: 'alpha' }]) {
      const answer = await frame.rt.routes.handle('save-default-model', JSON.stringify(body), REQ)
      const envelope = answer?.envelope ?? answer
      assert.equal(envelope.ok, false, `应当拒绝 ${JSON.stringify(body)}`)
      assert.equal(envelope.error.code, 'invalid')
    }
    const current = frame.ctx.get('agentDefaultModel')?.currentSelection?.()
    assert.equal(current?.model, 'alpha', '被拒绝的请求不许改动宿主选择')
  } finally {
    await frame.rt.dispose()
    await frame.host.dispose()
  }
})

process.on('exit', () => {
  if (ORIGINAL_DSH_HOME === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = ORIGINAL_DSH_HOME
})
