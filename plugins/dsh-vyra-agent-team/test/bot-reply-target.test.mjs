/**
 * M2-2.3：结算回报走 `deliveryTargetOf({kind:'foreground'})`。
 *
 * ## 这条用例在防什么
 *
 * 结算以前直接读名册上的 `sessionId`。会话搬家（`rigB`/`team_move` 那一类）之后，名册里那一格
 * 是**上一次物化写下的快照**，要到下次物化才更新。中间那段时间用名册投递 = 把结果投进一条
 * 已经不在用户眼前的话里，而且**看起来是成功的**（`delivered: true`）—— 这类 bug 在真机上
 * 表现为"活干完了但没人看见回报"，本地单测各自造数据永远发现不了。
 *
 * 所以这里钉三件事：
 * 1. 注册表知道新会话时 → 投给**新**会话（名册旧值被无视）；
 * 2. 注册表答不出来时 → **退回名册**（老行为不变，不因为新路径投不出去）；
 * 3. `a_xxx` 名册 id 要能问动 `b_xxx` 的注册表条目（迁移后两套 id 并存）。
 */
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

/**
 * 造一个最小可用的"团队 + 成员 + 前台会话"夹具。
 *
 * 只写 `replyToLead` 真正读到的那几个字段 —— 造多了会让用例与实现一起漂。
 */
function makeRig({ rosterSessionId, registrySessionId, memberId = 'a_lead' }) {
  const follows = []
  const created = { teamId: 't_one' }
  const team = {
    id: 't_one',
    leadId: memberId,
    agents: { [memberId]: { id: memberId, name: '队长', sessionId: rosterSessionId } },
    tasks: {},
  }
  const rt = {
    readTeam: async () => team,
    // 注册表接口：本插件在 `index.js` 里把 `registry: () => registry` 挂在 rt 上
    registry: () => ({
      deliveryTargetOf: (address) => {
        if (address?.kind !== 'foreground') return undefined
        // ★ 关键：只认 Bot id（`b_`）。`a_` 直接问是空 —— 这正是"要试两种 id"存在的原因。
        return address.botId === 'b_lead' ? registrySessionId : undefined
      },
    }),
    agents: {
      get: (sessionId) => ({
        followup: async (message) => {
          follows.push({ sessionId, message })
        },
      }),
    },
    db: null,
  }
  return { rt, team, follows, created }
}

describe('replyToLead：投递目标优先问注册表', () => {
  test('注册表有更新的前台会话 → 投给新会话，名册的旧值被无视', async () => {
    const { replyToLead } = await import('../lib/tools/member.js')
    const rig = makeRig({ rosterSessionId: 's_old', registrySessionId: 's_new' })

    const result = await replyToLead(rig.rt, {
      team: rig.team,
      taskId: 'k_1',
      agentId: 'a_bob',
      status: 'completed',
      summary: '做完了',
      workId: 'w_1',
    })

    assert.equal(result.delivered, true)
    assert.equal(rig.follows.length, 1, '只投一次')
    assert.equal(rig.follows[0].sessionId, 's_new', '★ 投给注册表说的新会话，不是名册里的 s_old')
  })

  test('注册表答不出来（没建索引）→ 退回名册，老行为不变', async () => {
    const { replyToLead } = await import('../lib/tools/member.js')
    const rig = makeRig({ rosterSessionId: 's_only', registrySessionId: undefined })

    const result = await replyToLead(rig.rt, {
      team: rig.team,
      taskId: 'k_1',
      agentId: 'a_bob',
      status: 'completed',
      summary: '做完了',
      workId: 'w_1',
    })

    assert.equal(result.delivered, true)
    assert.equal(rig.follows[0].sessionId, 's_only', '退回名册：不能因为新路径答不上来就投不出去')
  })

  test('rt 上根本没有注册表 → 照旧用名册（老装配不受影响）', async () => {
    const { replyToLead } = await import('../lib/tools/member.js')
    const rig = makeRig({ rosterSessionId: 's_only', registrySessionId: 's_new' })
    const bare = { ...rig.rt }
    delete bare.registry

    const result = await replyToLead(bare, {
      team: rig.team,
      taskId: 'k_1',
      agentId: 'a_bob',
      status: 'completed',
      summary: '做完了',
      workId: 'w_1',
    })

    assert.equal(result.delivered, true)
    assert.equal(rig.follows[0].sessionId, 's_only')
  })

  test('注册表抛错 → 退回名册，不让回报整个失败', async () => {
    const { replyToLead } = await import('../lib/tools/member.js')
    const rig = makeRig({ rosterSessionId: 's_only', registrySessionId: 's_new' })
    const throwing = {
      ...rig.rt,
      registry: () => ({
        deliveryTargetOf: () => {
          throw new Error('索引坏了')
        },
      }),
    }

    const result = await replyToLead(throwing, {
      team: rig.team,
      taskId: 'k_1',
      agentId: 'a_bob',
      status: 'completed',
      summary: '做完了',
      workId: 'w_1',
    })

    assert.equal(result.delivered, true, '注册表故障不该让成员"白干一场"')
    assert.equal(rig.follows[0].sessionId, 's_only')
  })

  test('回递消息是合法 v4 UserMessage：带非空 id 与生产者 source.kind', async () => {
    const { replyToLead } = await import('../lib/tools/member.js')
    const rig = makeRig({ rosterSessionId: 's_only', registrySessionId: 's_new' })

    const result = await replyToLead(rig.rt, {
      team: rig.team,
      taskId: 'k_1',
      agentId: 'a_bob',
      status: 'completed',
      summary: '做完了',
      workId: 'w_1',
    })

    assert.equal(result.delivered, true)
    const m = rig.follows[0].message
    assert.equal(typeof m.id, 'string')
    assert.ok(m.id.length > 0, '缺 id 会让宿主 inbox 去重把消息拒掉')
    assert.equal(m.role, 'user')
    assert.ok(Array.isArray(m.content))
    assert.equal(m.source.kind, 'agent-team')
    assert.notEqual(m.source.kind, 'plugin', 'v4 拒绝 plugin 来源')
  })
})
