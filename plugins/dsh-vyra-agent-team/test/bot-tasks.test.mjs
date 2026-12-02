/**
 * M0 · 任务存储（`lib/bot/tasks.js`）的测试。
 *
 * ## 要钉住的东西
 *
 * 1. **一条任务一个文件**：写进去的读出来逐字相等。
 * 2. **按 Bot 的索引目录**：`activeTasksOf(botId)` 只读这个 Bot 的，不扫全量。
 * 3. **索引与真相一致**：任务改派（换 botId）时，旧索引要删掉。
 * 4. **已结算不进 active**：`claimed` / `in_progress` 才算占名额。
 * 5. **id 安全**：含 `../` 的 taskId / botId 必须拒绝。
 */
import assert from 'node:assert/strict'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'

import { acquire } from '../lib/state/lock.js'
import {
  ACTIVE_STATUSES,
  activeTasksOf,
  assertTaskShape,
  listTasks,
  newTask,
  readTask,
  writeTask,
} from '../lib/bot/tasks.js'

const TIMEOUT_MS = 5000
const dirs = []

async function tempRoot() {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-vyra-agent-team-bottasks-'))
  dirs.push(dir)
  return dir
}

after(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })))
})

async function withWrite(root) {
  const held = await acquire(root, { jitter: 0 })
  assert.equal(held.readOnly, false)
}

function task(id, botId, overrides = {}) {
  // ★ overrides 要**作用于 newTask 的结果**，不是塞进 newTask 的参数：
  //   newTask 只认它声明过的几个键，多加的会被忽略（`status` 就是这样被吃掉的）。
  return { ...newTask({ id, teamId: 't_00000001', botId, subject: `任务 ${id}` }), ...overrides }
}

describe('tasks：写读往返', () => {
  test('★ 一条任务一个文件，读出来逐字相等', { timeout: TIMEOUT_MS }, async () => {
    const root = await tempRoot()
    await withWrite(root)
    const t = task('k_00000001', 'b_00000001', { description: '拆 token', dependencies: ['k_00000000'] })
    await writeTask(root, t.id, t)
    const back = await readTask(root, t.id)
    assert.equal(back.id, t.id)
    assert.equal(back.botId, 'b_00000001')
    assert.equal(back.subject, '任务 k_00000001')
    assert.equal(back.description, '拆 token')
    assert.deepEqual(back.dependencies, ['k_00000000'])
    assert.equal(back.status, 'pending')
  })

  test('newTask 的默认形状：pending / kind=task / 无会话 / 无 attempt', { timeout: TIMEOUT_MS }, async () => {
    const t = task('k_00000001', 'b_00000001')
    assert.equal(t.schemaVersion, 1)
    assert.equal(t.status, 'pending')
    assert.equal(t.kind, 'task')
    assert.equal(t.sessionId, null)
    assert.equal(t.attemptId, null)
    assert.equal(t.attempt, 0)
    assert.equal(t.workKind, 'work')
    assert.deepEqual(t.segments, [])
  })
})

describe('tasks：形状', () => {
  test('缺 botId → 拒绝', { timeout: TIMEOUT_MS }, async () => {
    assert.throws(() => assertTaskShape({ id: 'k_1', teamId: 't_1', subject: 'x' }), /botId/u)
  })

  test('status 不在集合里 → 拒绝', { timeout: TIMEOUT_MS }, async () => {
    assert.throws(() => assertTaskShape({ id: 'k_1', teamId: 't_1', botId: 'b_1', subject: 'x', status: 'pausing' }), /status/u)
  })

  test('botId 允许为 null（无主任务）', { timeout: TIMEOUT_MS }, async () => {
    assert.doesNotThrow(() => assertTaskShape({ id: 'k_1', teamId: 't_1', botId: null, subject: 'x' }))
  })
})

describe('tasks：按 Bot 的索引', () => {
  test('★ activeTasksOf 只返回这个 Bot 的 claimed / in_progress', { timeout: TIMEOUT_MS }, async () => {
    const root = await tempRoot()
    await withWrite(root)

    // 顺序写：`writeTask` 会同步索引目录，并发写会让"读索引"与"写索引"交错
    const specs = [
      ['k_01', 'b_1', 'in_progress'],
      ['k_02', 'b_1', 'claimed'],
      ['k_03', 'b_1', 'pending'],
      ['k_04', 'b_1', 'completed'],
      ['k_05', 'b_2', 'in_progress'],
    ]
    for (const [id, botId, status] of specs) {
      const t = task(id, botId)
      t.status = status
      await writeTask(root, id, t)
    }

    const active = await activeTasksOf(root, 'b_1')
    assert.deepEqual(active.map((t) => t.id).sort(), ['k_01', 'k_02'])
  })

  test('★ 索引目录里只有这个 Bot 的文件名（不扫全量）', { timeout: TIMEOUT_MS }, async () => {
    const root = await tempRoot()
    await withWrite(root)
    await writeTask(root, 'k_01', task('k_01', 'b_1', { status: 'in_progress' }))
    await writeTask(root, 'k_02', task('k_02', 'b_2', { status: 'in_progress' }))

    const files = await readdir(join(root, 'tasks', 'by-bot', 'b_1'))
    assert.deepEqual(files, ['k_01.json'])
  })

  test('★ 改派（换 botId）之后，旧索引被删掉，新索引才有', { timeout: TIMEOUT_MS }, async () => {
    const root = await tempRoot()
    await withWrite(root)
    const t = task('k_01', 'b_1', { status: 'in_progress' })
    await writeTask(root, t.id, t)

    const moved = { ...t, botId: 'b_2' }
    await writeTask(root, t.id, moved)

    assert.deepEqual(await activeTasksOf(root, 'b_1'), [], '旧 Bot 名下不该还留着它')
    assert.deepEqual((await activeTasksOf(root, 'b_2')).map((x) => x.id), ['k_01'])
  })

  test('ACTIVE_STATUSES 正好是 claimed + in_progress（不含 pending）', { timeout: TIMEOUT_MS }, async () => {
    assert.deepEqual([...ACTIVE_STATUSES].sort(), ['claimed', 'in_progress'])
  })
})

describe('tasks：健壮性与 id 安全', () => {
  test('listTasks：坏文件进 skipped，不连坐', { timeout: TIMEOUT_MS }, async () => {
    const root = await tempRoot()
    await withWrite(root)
    await writeTask(root, 'k_01', task('k_01', 'b_1'))
    const { writeFile, mkdir } = await import('node:fs/promises')
    await mkdir(join(root, 'tasks', 'by-bot'), { recursive: true })
    await writeFile(join(root, 'tasks', 'k_bad.json'), '{ nope', 'utf8')

    const listed = await listTasks(root)
    assert.equal(listed.tasks.length, 1)
    assert.equal(listed.skipped.length, 1)
  })

  test('★ taskId / botId 含路径穿越 → 拒绝', { timeout: TIMEOUT_MS }, async () => {
    const root = await tempRoot()
    await withWrite(root)
    await assert.rejects(() => writeTask(root, '../evil', task('../evil', 'b_1')), /id/u)
    await assert.rejects(() => writeTask(root, 'k_01', task('k_01', '../b')), /id/u)
  })
})