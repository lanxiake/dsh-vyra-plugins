// Task 22 client badges — start from line 45 (the second test header).
import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  AGENT_BADGE,
  AGENT_BADGE_ORDER,
  BINDERS,
  TASK_BADGE,
  TONE,
  agentBadge,
  agentBadgeValue,
  applyBinding,
  bindPrompt,
  emptyBindings,
  factsOf,
  isHot,
  memberView,
  optimisticBadge,
  taskBadge,
  taskStateOf,
} from '../lib/client/badges.js'
import { AGENT_BADGE as SERVER_AGENT_BADGE, TASK_BADGE as SERVER_TASK_BADGE, agentBadge as serverAgentBadge } from '../lib/snapshot.js'

const id = (agent, tasks) => agentBadge(agent, tasks).id
test('the badge id set is the server set: `waiting` is an alias of `blocked`', { timeout: 5000 }, () => {
  // The task brief spells the waiting level "waiting"; the snapshot (and the locale keys) spell it
  // "blocked". One set, one spelling, so the panel can index its dictionary with the id directly.
  assert.equal(id({ activity: 'idle' }, [{ state: 'blocked' }]), 'blocked')
  assert.deepEqual([...AGENT_BADGE].sort(), [...SERVER_AGENT_BADGE].sort())
  assert.deepEqual([...TASK_BADGE].sort(), [...SERVER_TASK_BADGE].sort())
  assert.deepEqual([...AGENT_BADGE_ORDER].sort(), [...SERVER_AGENT_BADGE].sort(), 'the client order is a permutation of the same set')
  for (const badge of TASK_BADGE) assert.ok(typeof TONE[badge] === 'string', `tone for ${badge}`)
})

test('removed is judged first, above every task-derived level', { timeout: 5000 }, () => {
  // The documented departure (Task 16 §3.4): a member that just left, still holding a claimed
  // task, must not light "待执行".
  assert.equal(id({ activity: 'idle', status: 'removed' }, [{ status: 'claimed' }]), 'removed')
  assert.equal(id({ activity: 'idle', status: 'removed' }, [{ status: 'failed' }]), 'removed')
  assert.equal(id({ activity: 'working', status: 'removed' }, [{ status: 'in_progress' }]), 'removed')
  assert.equal(id({ activity: 'unknown', status: 'removed' }, [{ state: 'open' }]), 'removed')
  // ... and it is a level of its own, not folded into `unassigned`.
  assert.notEqual(id({ activity: 'unknown', status: 'removed' }, []), id({ activity: 'unknown' }, []))
  // The order the panel iterates (`AGENT_BADGE_ORDER`) must agree with the order the judgment
  // applies: removed first, then the spec table, unassigned last.
  assert.equal(AGENT_BADGE_ORDER[0], 'removed', 'the order the panel walks starts with removed')
  // `needs-attention`（blocked / paused）紧跟其后：人还在时它压过一切。
  assert.equal(AGENT_BADGE_ORDER[1], 'needs-attention', 'then "needs your attention"')
  assert.deepEqual(
    AGENT_BADGE_ORDER.slice(2),
    [...AGENT_BADGE].filter((badge) => badge !== 'removed' && badge !== 'needs-attention').slice(0, 6),
    'then the spec table order',
  )
  assert.equal(AGENT_BADGE.at(-1), 'removed', 'the spec table itself keeps removed last (documented departure)')
  assert.equal(AGENT_BADGE[0], 'needs-attention', 'and needs-attention leads the table')
  // `agentBadge` must agree with the order list, level by level.
  const probes = [
    [{ activity: 'working', status: 'removed' }, [{ state: 'failed' }], 'removed'],
    // 人还在、但被标了 blocked/paused → 要你去修东西，压过"工作中"与"有失败"。
    [{ activity: 'working', status: 'working', blocked: { reason: 'quota' } }, [{ state: 'failed' }], 'needs-attention'],
    [{ activity: 'working', status: 'idle' }, [{ state: 'failed' }], 'working'],
    [{ activity: 'idle', status: 'idle' }, [{ state: 'failed' }, { state: 'blocked' }], 'failed'],
    [{ activity: 'idle', status: 'idle' }, [{ state: 'blocked' }, { state: 'completed' }], 'blocked'],
    [{ activity: 'idle', status: 'idle' }, [{ state: 'completed' }], 'delivered'],
    [{ activity: 'idle', status: 'idle' }, [{ state: 'open' }], 'pending'],
    [{ activity: 'idle', status: 'idle' }, [], 'unassigned'],
  ]
  assert.deepEqual(probes.map(([agent, tasks]) => id(agent, tasks)), [...AGENT_BADGE_ORDER], 'the judgment walks AGENT_BADGE_ORDER exactly')
})

test('task levels: failed > blocked > delivered > pending, and pending carries its kind', { timeout: 5000 }, () => {
  assert.equal(id({ activity: 'idle' }, [{ state: 'completed' }, { state: 'failed' }]), 'failed', 'failed beats delivered')
  assert.equal(id({ activity: 'idle' }, [{ state: 'completed' }, { state: 'blocked' }]), 'blocked', 'blocked beats delivered')
  assert.equal(id({ activity: 'idle' }, [{ state: 'blocked' }, { state: 'open' }]), 'blocked')
  assert.equal(id({ activity: 'idle' }, [{ state: 'failed' }, { state: 'blocked' }]), 'failed', 'failed beats blocked')
  assert.equal(id({ activity: 'idle' }, [{ state: 'blocked' }, { state: 'failed' }]), 'failed', 'order-independent')
  assert.equal(id({ activity: 'idle' }, [{ state: 'completed' }]), 'delivered')
  // Delivered needs EVERY task completed — a cancelled one is not "delivered".
  assert.equal(id({ activity: 'idle' }, [{ state: 'completed' }, { state: 'cancelled' }]), 'pending')
  assert.equal(agentBadge({ activity: 'idle' }, [{ state: 'completed' }]).pending, 'delivered')
  assert.equal(agentBadge({ activity: 'idle' }, [{ state: 'open' }]).pending, 'open')
  assert.equal(agentBadge({ activity: 'idle' }, [{ state: 'claimed' }]).pending, 'claimed')
  assert.equal(agentBadge({ activity: 'idle' }, [{ state: 'running' }, { state: 'open' }]).pending, 'running', 'a running task outranks a merely open one')
  assert.equal(agentBadge({ activity: 'idle' }, [{ state: 'running' }, { state: 'claimed' }]).pending, 'running', 'a running task outranks a merely claimed one (only the claimed-only case says claimed)')
  assert.equal(agentBadge({ activity: 'idle' }, [{ state: 'claimed' }, { state: 'open' }]).pending, 'claimed', 'claimed outranks open')
  assert.equal(agentBadge({ activity: 'idle' }, [{ state: 'completed' }]).tone, 'success')
})

test('an unknown activity is NOT working', { timeout: 5000 }, () => {
  assert.equal(id({ activity: 'unknown' }, []), 'unassigned', 'no evidence is not "running"')
  assert.equal(id({ activity: 'RUNNING' }, []), 'unassigned', 'a value this module does not know is treated as unknown')
  assert.equal(id({ activity: 'idle' }, []), 'unassigned')
  // A persisted `status: 'working'` never outranks the live layer: activity is the authority.
  assert.equal(id({ activity: 'idle', status: 'working' }, []), 'unassigned', 'the persisted `status` is not the badge')
  assert.equal(id({ activity: 'unknown', status: 'idle' }, [{ state: 'failed' }]), 'failed')
})

test('task badges keep claimed and running apart', { timeout: 5000 }, () => {
  const claimed = taskBadge({ status: 'claimed', state: 'claimed' })
  const running = taskBadge({ status: 'in_progress', state: 'running' })
  assert.equal(claimed.id, 'claimed')
  assert.equal(running.id, 'running')
  assert.notEqual(claimed.id, running.id)
  assert.notEqual(claimed.tone, running.tone, 'the two are visually distinguishable, not merely differently named')
})

test('task state: `state` wins, `status` is the fallback, `pending` maps to `open`', { timeout: 5000 }, () => {
  assert.equal(taskStateOf({ status: 'pending', state: 'blocked' }), 'blocked', 'the server-derived state wins')
  assert.equal(taskStateOf({ status: 'pending' }), 'open', 'pending alone cannot tell open from blocked; open is the only honest guess')
  assert.equal(taskStateOf({ status: 'in_progress' }), 'running')
  assert.equal(taskStateOf({ status: 'failed' }), 'failed')
  assert.equal(taskStateOf({ status: 'weird', state: 'weird' }), null)
  assert.equal(taskStateOf(null), null)
  assert.equal(taskStateOf('pending'), null)
})

test('unknown input never throws and never guesses', { timeout: 5000 }, () => {
  for (const value of [null, undefined, 0, '', 'agent', [], [1, 2]]) {
    assert.equal(taskStateOf(value), null)
    assert.deepEqual(taskBadge(value), { id: 'unknown', tone: 'muted' })
    assert.deepEqual(agentBadge(value, []), { id: 'unknown', tone: 'muted', pending: null })
  }
  // An object with nothing in it is a perfectly legal member record: no tasks, no activity.
  assert.equal(id({}, []), 'unassigned')
  // A non-array task list means "no task information", not "no tasks historically".
  assert.equal(id({ activity: 'idle' }, undefined), 'unassigned')
  assert.equal(id({ activity: 'idle' }, null), 'unassigned')
  assert.equal(id({ activity: 'idle' }, 'soon'), 'unassigned', 'a string is not a task list')
  // Non-string task entries and spread-out junk are skipped, not counted.
  assert.equal(id({ activity: 'idle' }, [{}, null, 7, { state: 'nonsense' }]), 'unassigned')
  assert.equal(id({ activity: 'idle' }, [{ state: 'failed', subject: 'x' }, 7]), 'failed')
  // A task map (`{ taskId: state }`) is accepted too.
  assert.equal(id({ activity: 'idle' }, { k_1: 'failed' }), 'failed')
  assert.equal(id({ activity: 'idle' }, { k_1: 'open' }), 'pending')
  assert.equal(id({ activity: 'idle' }, { k_1: 'nope' }), 'unassigned')
  assert.ok(AGENT_BADGE.every((badge) => typeof TONE[badge] === 'string'))
  // A throw is worse than a null: these must not raise on hostile shapes.
  const hostile = { get activity() { throw new Error('boom') }, get status() { throw new Error('boom') }, get tasks() { throw new Error('boom') } }
  assert.doesNotThrow(() => memberView(hostile))
  assert.doesNotThrow(() => isHot({ agents: [hostile], tasks: [hostile] }))
})

test('agentBadgeValue agrees with the server function on every combination', { timeout: 5000 }, () => {
  // Same table, value-shaped signature. 4 * 4 * 7 = 112 combinations, then a handful of malformed ones.
  const activities = [undefined, 'working', 'idle', 'unknown']
  const statuses = [undefined, 'idle', 'working', 'removed']
  const stateLists = [[], ['failed'], ['blocked'], ['completed', 'completed'], ['open'], ['claimed'], ['completed', 'failed']]
  let checked = 0
  for (const activity of activities) {
    for (const status of statuses) {
      for (const taskStates of stateLists) {
        const input = { activity, status, taskStates }
        assert.equal(agentBadgeValue(input), serverAgentBadge(input), JSON.stringify(input))
        checked += 1
      }
    }
  }
  for (const malformed of [null, undefined, 'x', {}, { taskStates: 'failed' }, { taskStates: [7, 'failed'] }, { activity: 'working ', status: 'Removed' }]) {
    assert.equal(agentBadgeValue(malformed), serverAgentBadge(malformed), JSON.stringify(malformed))
    checked += 1
  }
  assert.equal(checked, 119, 'exactly the combination count this test intends')
  // The member view does not recompute an authoritative badge; it uses the server's.
  assert.equal(memberView({ badge: 'removed', activity: 'working', status: 'idle' }).badge, 'removed')
  assert.equal(memberView({ badge: 'delivered', activity: 'idle', status: 'idle' }).authoritative, true)
  // ... and derives one only when the server did not attach it.
  assert.equal(memberView({ activity: 'working', status: 'idle' }).badge, 'working')
  assert.equal(memberView({ activity: 'working', status: 'idle' }).authoritative, false)
})

test('factsOf separates "the server decided" from "we derived it"', { timeout: 5000 }, () => {
  assert.deepEqual(factsOf({ badge: 'pending', activity: 'idle', status: 'idle' }, [{ state: 'open' }]), {
    activity: 'idle', status: 'idle', taskStates: ['open'], badge: 'pending',
  })
  assert.equal(factsOf({ badge: 'not-a-badge', activity: 'idle' }, []).badge, null, 'an unrecognised badge is not authority')
  assert.deepEqual(factsOf(null, []), { activity: 'unknown', status: undefined, taskStates: [], badge: null })
  assert.deepEqual(factsOf({ activity: 'stopping' }, 'nonsense').taskStates, [], 'a member with no task list has no states')
  assert.equal(factsOf({ activity: 'stopping' }, []).activity, 'unknown', 'an activity this module does not know is unknown')
})

test('optimisticBadge only claims what the write itself proves', { timeout: 5000 }, () => {
  // A prompt on an idle member with nothing pending: the agent is about to start.
  assert.deepEqual(optimisticBadge({ activity: 'idle', taskStates: [] }, { activity: 'working' }), {
    value: 'working', states: [], activity: 'working',
  })
  // A prompt cannot un-start a member that is already working.
  assert.equal(optimisticBadge({ activity: 'working', taskStates: ['running'] }, { activity: 'idle' }).value, 'working')
  // A new task lands as `open`, so the member flips from "待派工" to "待执行".
  assert.equal(optimisticBadge({ activity: 'idle', taskStates: [] }, { addState: 'open' }).value, 'pending')
  // Removed stays removed: the badge is about the person, not about their queue.
  assert.equal(optimisticBadge({ activity: 'working', status: 'removed', taskStates: [] }, { activity: 'working' }).value, 'removed')
  // Nothing claimed, nothing added: the facts speak for themselves.
  assert.equal(optimisticBadge({ activity: 'idle', taskStates: ['completed'] }, null).value, 'delivered')
  // A claim this module does not recognise changes nothing.
  assert.equal(optimisticBadge({ activity: 'idle', taskStates: [] }, { activity: 'RUNNING' }).activity, 'idle')
  assert.equal(optimisticBadge({ activity: 'idle', taskStates: [] }, { addState: 'blocked?' }).states.length, 0)
})

test('bindings: only the ops we understand change anything, and rev counts them', { timeout: 5000 }, () => {
  const bindings = emptyBindings()
  assert.deepEqual(bindings, { rev: 0, team: {}, agents: {}, tasks: {}, createdTasks: {}, cancelledTasks: {}, prompts: {} })
  // An unknown op is not a guess: no local change, no rev bump.
  assert.equal(applyBinding(bindings, 'launch-rockets', {}, null), null)
  assert.equal(bindings.rev, 0)
  assert.deepEqual(Object.keys(BINDERS).sort(), ['cancel-task', 'create-task', 'delete-agent', 'halt', 'save-agent', 'send-user-message'])

  bindings.agents.a_1 = { id: 'a_1', name: 'Alice', role: 'worker', activity: 'idle', status: 'idle' }
  assert.equal(applyBinding(bindings, 'save-agent', { agentId: 'a_1', name: 'Alicia', role: 'reviewer', persona: 'p', capabilities: ['x'] }), 1)
  assert.equal(bindings.agents.a_1.name, 'Alicia')
  assert.equal(bindings.agents.a_1.role, 'reviewer')
  assert.equal(bindings.agents.a_1.capabilities, undefined, 'only the display fields are bound')

  // A create of a NEW member is not faked: nothing exists to bind onto.
  assert.equal(applyBinding(bindings, 'save-agent', { name: 'Bob' }), null)

  assert.equal(applyBinding(bindings, 'create-task', { assignee: 'a_1', subject: 's' }, { taskId: 'k_1' }), 2)
  assert.deepEqual(bindings.createdTasks.k_1, { state: 'open', assignee: 'a_1' })
  assert.equal(applyBinding(bindings, 'create-task', { assignee: 'a_1' }, null), null, 'no taskId in the answer → nothing to remember')

  assert.equal(applyBinding(bindings, 'cancel-task', { teamId: 't_1', taskId: 'k_1' }), 3)
  assert.equal(bindings.cancelledTasks.k_1, 'cancelled')

  assert.equal(applyBinding(bindings, 'delete-agent', { agentId: 'a_1' }), 4)
  assert.equal(bindings.agents.a_1.status, 'removed', 'the badge says "left" at once')
  assert.equal(applyBinding(bindings, 'delete-agent', { agentId: 'a_404' }), null, 'no such member → no invented one')
  assert.equal(bindings.rev, 4, 'a binding that landed nowhere does not advance rev')

  assert.equal(applyBinding(bindings, 'halt', { teamId: 't_1' }), 5)
  assert.equal(bindings.team.halted, true)

  assert.equal(applyBinding(bindings, 'send-user-message', { teamId: 't_1', text: 'hi', to: 'a_1' }), 6)
  assert.deepEqual(bindings.prompts.a_1, { activity: 'working' })
  assert.equal(applyBinding(bindings, 'send-user-message', { teamId: 't_1', text: 'hi' }), null, 'no addressee → nobody is claimed to be running')
  assert.equal(applyBinding(bindings, 'send-user-message', { teamId: 't_1', text: 'hi', broadcast: true, to: 'a_1' }), null, 'a broadcast recipient is resolved by the host, never guessed here')
  assert.equal(bindings.rev, 6)
  // bindPrompt is the same declaration, reachable directly.
  assert.deepEqual(bindPrompt(emptyBindings(), { to: 'a_1' }), { activity: 'working' })
  assert.deepEqual(bindPrompt(emptyBindings(), { assignee: 'a_1' }), { activity: 'working', addState: 'open' })
  assert.deepEqual(bindPrompt(emptyBindings(), { assignee: 'a_1', to: 'a_2' }), { activity: 'working', addState: 'open' }, 'a delegated task is about its assignee')
})

test('isHot: any live work keeps the panel on the 1 Hz tier', { timeout: 5000 }, () => {
  assert.equal(isHot({ agents: [{ activity: 'working' }], tasks: [] }), true)
  assert.equal(isHot({ agents: [], tasks: [{ state: 'open' }] }), true)
  assert.equal(isHot({ agents: [], tasks: [{ state: 'claimed' }] }), true)
  assert.equal(isHot({ agents: [], tasks: [{ state: 'running' }] }), true)
  assert.equal(isHot({ agents: [], tasks: [{ state: 'blocked' }] }), true)
  assert.equal(isHot({ agents: [{ activity: 'idle' }], tasks: [{ state: 'completed' }, { state: 'failed' }] }), false)
  assert.equal(isHot({ agents: [], tasks: [] }), false)
  assert.equal(isHot(null), false)
  assert.equal(isHot({}), false)
  // An unknown badge is not "active": a task we cannot classify does not keep the panel hot.
  assert.equal(isHot({ agents: [], tasks: [{}] }), false)
})
