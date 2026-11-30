import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createAgentWatcher } from '../src/client/companion/agent-watcher.js'

/**
 * agent 状态监听器的测试。
 *
 * 核心价值：**真实 API 未知时，把各种可能的形态都试一遍**。
 * 所以测试的重点不是「某个 API 能跑」，而是「换成另一种形态也不炸」。
 */

function makeHost(responses) {
  let i = 0
  return {
    async listSubagents() {
      const r = responses[Math.min(i, responses.length - 1)]
      i += 1
      return r
    },
    _calls: () => i,
  }
}

function setup(responses) {
  const statuses = []
  const events = []
  const host = makeHost(responses)
  const watcher = createAgentWatcher({
    host,
    onStatus: (s) => statuses.push(s),
    onEvent: (e) => events.push(e),
  })
  return { watcher, statuses, events, host }
}

const ok = (value) => ({ ok: true, value })

/* ---------------------------------------------------------- 归一化：数组形态 */

test('数组 + status 字段', async () => {
  const { watcher, statuses } = setup([
    ok([
      { id: 'a', status: 'running' },
      { id: 'b', status: 'idle' },
    ]),
  ])
  const snap = await watcher.tick()
  assert.equal(snap.running, 1)
  assert.equal(snap.total, 2)
  assert.deepEqual(statuses, ['working'])
})

test('数组里的多种运行态写法都认得', async () => {
  for (const s of ['running', 'active', 'working', 'busy', 'RUNNING']) {
    const { watcher } = setup([ok([{ id: 'x', status: s }])])
    const snap = await watcher.tick()
    assert.equal(snap.running, 1, `status=${s} 应该算运行中`)
  }
})

test('数组里数出失败数', async () => {
  const { watcher } = setup([
    ok([
      { id: 'a', status: 'failed' },
      { id: 'b', status: 'error' },
      { id: 'c', status: 'idle' },
    ]),
  ])
  const snap = await watcher.tick()
  assert.equal(snap.failed, 2)
})

/* ---------------------------------------------------------- 归一化：对象形态 */

test('{ items } 形态', async () => {
  const { watcher } = setup([
    ok({ items: [{ id: 'a', status: 'running' }] }),
  ])
  assert.equal((await watcher.tick()).running, 1)
})

test('带计数的对象形态', async () => {
  const { watcher } = setup([
    ok({ running: 3, total: 5, failed: 0 }),
  ])
  const snap = await watcher.tick()
  assert.equal(snap.running, 3)
  assert.equal(snap.total, 5)
})

test('对象里的 active / count 别名', async () => {
  const { watcher } = setup([ok({ active: 2, count: 4 })])
  const snap = await watcher.tick()
  assert.equal(snap.running, 2)
  assert.equal(snap.total, 4)
})

test('有 list() 方法的对象', async () => {
  const { watcher } = setup([
    ok({ list: () => [{ id: 'a', status: 'running' }] }),
  ])
  assert.equal((await watcher.tick()).running, 1)
})

/* ---------------------------------------------------------- 容错 */

test('API 失败时不误判成「完成了」', async () => {
  const { watcher, events } = setup([
    ok([{ id: 'a', status: 'running' }]),
    { ok: false, error: 'boom' },          // 失败
    ok([{ id: 'a', status: 'running' }]),  // 恢复
  ])
  await watcher.tick()   // running
  await watcher.tick()   // 失败 —— 不该发 done
  assert.deepEqual(events, [], '拿不到数据时不能当成「干完了」')
})

test('空数组', async () => {
  const { watcher } = setup([ok([])])
  const snap = await watcher.tick()
  assert.equal(snap.running, 0)
  assert.equal(snap.total, 0)
})

test('null / undefined 不炸', async () => {
  const { watcher } = setup([ok(null)])
  assert.doesNotThrow(() => watcher.tick())
  const { watcher: w2 } = setup([ok(undefined)])
  assert.doesNotThrow(() => w2.tick())
})

test('列表里有脏数据不炸', async () => {
  const { watcher } = setup([ok([null, undefined, {}, { id: 'a' }])])
  assert.doesNotThrow(() => watcher.tick())
})

test('host 没有 listSubagents 时不炸', async () => {
  const watcher = createAgentWatcher({ host: {} })
  assert.doesNotThrow(() => watcher.tick())
})

/* ---------------------------------------------------------- 状态变化 */

test('状态没变不重复通知', async () => {
  const idle = ok([{ id: 'a', status: 'idle' }])
  const { watcher, statuses } = setup([idle, idle, idle])
  await watcher.tick()
  await watcher.tick()
  await watcher.tick()
  assert.equal(statuses.length, 1, '应该只通知一次')
})

test('idle → working → idle', async () => {
  const { watcher, statuses } = setup([
    ok([]),
    ok([{ id: 'a', status: 'running' }]),
    ok([{ id: 'a', status: 'idle' }]),
  ])
  await watcher.tick()
  await watcher.tick()
  await watcher.tick()
  assert.deepEqual(statuses, ['idle', 'working', 'idle'])
})

/* ---------------------------------------------------------- 一次性事件 */

test('★ running 从有到无 → done 事件', async () => {
  const { watcher, events } = setup([
    ok([{ id: 'a', status: 'running' }]),
    ok([{ id: 'a', status: 'idle' }]),
  ])
  await watcher.tick()
  await watcher.tick()
  assert.deepEqual(events, ['done'])
})

test('一直是 idle 不发 done', async () => {
  const idle = ok([])
  const { watcher, events } = setup([idle, idle, idle])
  await watcher.tick()
  await watcher.tick()
  await watcher.tick()
  assert.deepEqual(events, [])
})

test('首帧不发 done（没有上一帧可比）', async () => {
  const { watcher, events } = setup([ok([])])
  await watcher.tick()
  assert.deepEqual(events, [], '首帧不该误报完成')
})

test('★ 失败数增加 → error 事件', async () => {
  const { watcher, events } = setup([
    ok([{ id: 'a', status: 'idle' }]),
    ok([{ id: 'a', status: 'failed' }]),
  ])
  await watcher.tick()
  await watcher.tick()
  assert.ok(events.includes('error'))
})

test('★ 报错优先于完成', async () => {
  // 同一帧里既有任务结束又有失败 → 应该报 error 而不是 done
  const { watcher, events } = setup([
    ok([{ id: 'a', status: 'running' }]),
    ok([{ id: 'a', status: 'failed' }]),
  ])
  await watcher.tick()
  await watcher.tick()
  assert.deepEqual(events, ['error'], '报错更该被看见')
})

/* ---------------------------------------------------------- 生命周期 */

test('start / stop 幂等', () => {
  const { watcher } = setup([ok([])])
  watcher.start()
  watcher.start()
  watcher.stop()
  watcher.stop()
  watcher.dispose()
  assert.doesNotThrow(() => watcher.dispose())
})

test('dispose 后 tick 不再通知', async () => {
  const { watcher, statuses } = setup([
    ok([]),
    ok([{ id: 'a', status: 'running' }]),
  ])
  await watcher.tick()
  const before = statuses.length
  watcher.dispose()
  await watcher.tick()
  assert.equal(statuses.length, before)
})

test('snapshot / status 可读', async () => {
  const { watcher } = setup([ok([{ id: 'a', status: 'running' }])])
  await watcher.tick()
  assert.equal(watcher.status(), 'working')
  assert.equal(watcher.snapshot().running, 1)
})