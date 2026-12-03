import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { materialize } from '../lib/members/materialize.js'

/**
 * 真机 bug：`workspacePathOf` 的契约是"同步、不落盘"，而宿主**不会**替我们建目录。
 * 于是 `agents.create({ meta: { cwd } })` 拿到一个不存在的 cwd，物化在宿主内部失败：
 * session 建不出来、activity 永远是 unknown、群里发的话只能排队 —— 表现是"没人回话"，
 * 账本上却没有任何错误。
 *
 * 这条用例钉住"物化之前目录已经存在"。
 */
test('★ 物化前必须建好工作区目录（真机踩过：目录不存在 → Agent 一条消息都不回）', async () => {
  const root = await mkdtemp(join(tmpdir(), 'at-ws-'))
  const workspace = join(root, 'workspaces', 'default')
  try {
    // 前置：目录确实不存在
    await assert.rejects(stat(workspace), '测试前置条件：目录原本不存在')

    const created = []
    const rt = {
      root,
      workspacePathOf: () => workspace,
      agents: {
        async create(options) {
          // ★ 这就是断言的核心：create 被调用时，cwd 那个目录必须已经存在。
          //   宿主在真实环境里会在这里失败（而失败是静默的）。
          const cwd = options?.meta?.cwd
          assert.equal(typeof cwd, 'string')
          const info = await stat(cwd)
          assert.equal(info.isDirectory(), true, 'cwd 必须是一个真实存在的目录')
          created.push(options)
          return { agent: { id: 'session-ws' }, dispose: async () => undefined }
        },
      },
      sessions: { flush: () => undefined },
      warn: () => undefined,
      tools: { install: () => undefined },
      bots: { of: () => null },
      // 物化的入口守卫要这几个（缺一个就 no-host 回退，测不到 cwd 那段）。
      readTeam: async () => team,
      mutateTeam: async (_id, fn) => { if (typeof fn === 'function') await fn(team) },
    }

    const team = {
      id: 't_ws',
      name: 'ws',
      leadId: 'a_ws',
      phase: 'running',
      agents: {
        a_ws: {
          id: 'a_ws', name: 'Lead', isLead: true, persona: '你是队长。',
          capabilities: [], denyTools: [], skills: [],
          status: 'idle', stopping: false, spawnError: null,
          sessionId: null, segments: [], model: null, reasoningEffort: null,
          runtimeSetup: null, createdAt: 1,
        },
      },
      tasks: {},
    }

    const outcome = await materialize(rt, team, 'a_ws')
    assert.equal(outcome.ok, true, `物化应当成功：${JSON.stringify(outcome)}`)
    assert.equal(created.length, 1, 'create 被调用了一次')

    const info = await stat(workspace)
    assert.equal(info.isDirectory(), true, '物化之后目录真的建出来了')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})