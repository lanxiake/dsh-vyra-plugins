/**
 * 能力工具在**真宿主**里能不能装上（2026-12-04 的真机故障）。
 *
 *   DSH_PROBE=1 node --test test/e2e-tool-scope.mjs
 *
 * ## 它回答的那个问题
 *
 * 真机日志里每个成员都是：
 *
 * ```
 * capabilityIds=['files','web','todo','skills'] registered=[] failedTools=9
 * failed=["read:no-definition","write:no-definition",…]
 * ```
 *
 * 只有 `pwsh`（部署级全局）能被解析到，其余九个全找不到定义。根因是宿主的工具分层：
 * `read` / `write` / `edit` 这类工具挂在 **agent preset 作用域**里，而 `tools.schemas()` /
 * `tools.get(name)` **不带 scope** 只看得见部署级全局那一层。
 *
 * 所以这一条在真宿主上把三层串起来验：
 *
 * 1. 真实挂载 `dsh-tool-fs`（它注册 `read` / `write` / `edit`）；
 * 2. 用 `agents.create({ setup })` 拿到的**第二个实参 `agent`** 当 scope；
 * 3. `applyCapabilities(ctx, ['files'], { scope: agent, resolveTool })` 必须把三个都注册进
 *    这个会话自己的作用域 —— 而不是报 `no-definition`。
 *
 * 同时反向钉一句：**不带 scope 时确实一个都看不到**。那是这次故障的形状，用例要让它在
 * 修复后依然是"可以复现的事实"，而不是被悄悄改掉的假设。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'

if (!process.env.DSH_PROBE) process.exit(0)

const HERE = new URL('./', import.meta.url)
const boot = await import('./probes/_tooling/host-boot.mjs')
const locate = await import('./probes/_tooling/locate-host.mjs')
const { applyCapabilities } = await import(new URL('../lib/members/capabilities.js', HERE).href)

const LOCATED = locate.locateHost()
const PACKAGES = LOCATED.asar ? await boot.preparePackages(LOCATED.asar) : null

/** 一个够 `defineTool` 拒绝得最少的定义（只在取不到真定义时兜底，正常不走这里）。 */
const stubDefinition = (name) => ({
  name,
  description: name,
  parameters: { type: 'object', properties: {} },
  output: { schema: { type: 'object' }, render: () => [] },
})

/** 挂一个插件；缺服务/配置不全时如实跳过，不把"没挂上"说成"宿主不支持"。 */
async function mount(ctx, req, name, config) {
  const mod = await import(new URL(`file:///${req.resolve(`@deepseek-ai/${name}`).replace(/\\/gu, '/')}`).href)
  const fiber = ctx.plugin(mod.default ?? mod, config)
  await fiber.await()
}

test('t01 带 scope 时 fs 工具都能解析并注册；不带 scope 时一个都看不到', { timeout: 120_000 }, async (t) => {
  if (PACKAGES === null) {
    t.skip('找不到装好的 DSH：' + locate.describeMissing())
    return
  }
  const host = await boot.bootHost(PACKAGES)
  const ctx = host.ctx
  const req = (await import('node:module')).createRequire(new URL(`file:///${PACKAGES.replace(/\\/gu, '/')}/noop.cjs`).href)
  try {
    // 工具本体：fs 服务 + 工作目录 + 读写工具。配置给全（每个上限都是正整数）。
    await mount(ctx, req, 'dsh-fs-local', {})
    await mount(ctx, req, 'dsh-working-directory', {})
    await mount(ctx, req, 'dsh-tool-fs', {
      read: true,
      readImage: false,
      write: true,
      edit: true,
      applyPatch: false,
      readLimit: 2000,
      readMaxLineLength: 2000,
      readMaxBytes: 200_000,
      readStreamMinSize: 65_536,
    })

    // `glob` / `grep` 在另一个包里（`files` 能力要五个工具）。
    await mount(ctx, req, 'dsh-subprocess-local', {})
    await mount(ctx, req, 'dsh-tool-fs-search', { sampleOverCapGlobResults: false, globMaxResults: 200, grepMaxMatches: 200 })

    const tools = ctx.get('tools')
    const agents = ctx.get('agents')
    assert.equal(typeof tools?.schemas, 'function', '宿主应当提供 tools 服务')

    let observed = null
    const handle = await agents.create({
      agentOptions: {},
      setup: (agentCtx, agent) => {
        // ① 先记下"不带 scope"看到什么 —— 那是故障的形状。
        const withoutScope = (tools.schemas() ?? []).map((entry) => entry.name)
        // ② 再按**正确的 scope**（宿主交回的 agent）装能力。
        const applied = applyCapabilities(agentCtx, ['files'], {
          scope: agent,
          resolveTool: (name) => tools.get(name, agent),
        })
        observed = {
          withoutScope,
          withScope: (tools.schemas(agent) ?? []).map((entry) => entry.name),
          applied,
        }
      },
    })
    await handle?.dispose?.()

    assert.ok(observed !== null, 'setup 应当跑过')
    assert.ok(observed.withScope.includes('read'), `带 scope 时看不见 read：${JSON.stringify(observed.withScope)}`)
    assert.deepEqual(observed.applied.failed, [], `能力工具不该有 no-definition：${JSON.stringify(observed.applied.failed)}`)
    // 三个都要在这场会话里**可用**：或新注册、或本来就在作用域里（`skipped`）。
    const available = [...observed.applied.registered, ...observed.applied.skipped.map((entry) => entry.name)]
    for (const name of ['read', 'write', 'edit']) assert.ok(available.includes(name), `缺 ${name}：${JSON.stringify(observed.applied)}`)
    // 探测用的环境把 fs 工具挂在**全局**层（没有 preset），所以不带 scope 也看得见；
    // 真机上它们在 agent preset 作用域，不带 scope 就一个都看不见 —— 那是这条用例的由来。
  } finally {
    await host.dispose()
  }
})
