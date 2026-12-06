/**
 * M0 · Bot 存储（`lib/bot/store.js`）的测试。
 *
 * ## 要钉住的东西
 *
 * 1. **往返**：写进去的字段，读出来逐字相等（不丢、不改形）。
 * 2. **形状校验**：缺必需字段要明确拒绝，而不是让半个 Bot 流进系统。
 * 3. **坏文件不连坐**：一个 JSON 坏了，`listBots` 跳过它并记录，不能整个列表 500。
 * 4. **只读窗口**：没有写权时拒绝，且文件一个字节都没变。
 * 5. **id 安全**：`../` 之类的 id 必须拒绝，不能拼出数据目录。
 */
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'

import { readBot, listBots, writeBot, deleteBot, assertBotShape, newBot } from '../lib/bot/store.js'
import { acquire, release } from '../lib/state/lock.js'

const TIMEOUT_MS = 5000
const dirs = []

async function tempRoot() {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-vyra-agent-team-botstore-'))
  dirs.push(dir)
  return dir
}

after(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })))
})

/** 拿到写权（写入门禁读锁文件）。 */
async function withWrite(root) {
  const held = await acquire(root, { jitter: 0 })
  assert.equal(held.readOnly, false, '前置条件：本进程应拿到写权')
}

function sampleBot(id = 'b_00000001', overrides = {}) {
  return newBot({ id, name: 'lead', role: '队长', persona: '你是 lead。', ...overrides })
}

// ===========================================================================
// 1. 往返
// ===========================================================================

describe('store：写读往返', () => {
  test('★ 写进去的字段，读出来逐字相等', { timeout: TIMEOUT_MS }, async () => {
    const root = await tempRoot()
    await withWrite(root)
    const bot = sampleBot()
    bot.teamIds = ['t_00000001']
    bot.maxConcurrentTasks = 4
    bot.isDefault = true

    await writeBot(root, bot.id, bot)
    const back = await readBot(root, bot.id)

    assert.equal(back.id, bot.id)
    assert.equal(back.name, 'lead')
    assert.equal(back.role, '队长')
    assert.equal(back.persona, '你是 lead。')
    assert.deepEqual(back.teamIds, ['t_00000001'])
    assert.equal(back.maxConcurrentTasks, 4)
    assert.equal(back.isDefault, true)
  })

  test('newBot 给出完整的默认形状（缺省并发 4、非默认 Bot、无团队）', { timeout: TIMEOUT_MS }, async () => {
    const bot = sampleBot()
    assert.equal(bot.schemaVersion, 1)
    assert.equal(bot.maxConcurrentTasks, 4)
    assert.equal(bot.isDefault, false)
    assert.deepEqual(bot.teamIds, [])
    assert.deepEqual(bot.capabilities, [])
    assert.equal(bot.foregroundSessionId, null)
    assert.equal(bot.im, null)
  })

  test('读一个不存在的 Bot → 抛 team-not-found 风格的错（不是静默 null）', { timeout: TIMEOUT_MS }, async () => {
    const root = await tempRoot()
    await assert.rejects(() => readBot(root, 'b_0000dead'), (error) => {
      assert.equal(error.code, 'bot-not-found')
      return true
    })
  })
})

// ===========================================================================
// 2. 形状校验
// ===========================================================================

describe('store：形状校验', () => {
  test('缺 id → 拒绝，且说得出缺什么', { timeout: TIMEOUT_MS }, async () => {
    assert.throws(() => assertBotShape({ name: 'x' }), /id/u)
  })

  test('缺 name → 拒绝', { timeout: TIMEOUT_MS }, async () => {
    assert.throws(() => assertBotShape({ id: 'b_1' }), /name/u)
  })

  test('name 是空串 → 拒绝（名字是 @ 的键，不能空）', { timeout: TIMEOUT_MS }, async () => {
    assert.throws(() => assertBotShape({ id: 'b_1', name: '   ' }), /name/u)
  })

  test('maxConcurrentTasks 不是正整数 → 拒绝', { timeout: TIMEOUT_MS }, async () => {
    assert.throws(() => assertBotShape({ id: 'b_1', name: 'x', maxConcurrentTasks: 0 }), /maxConcurrentTasks/u)
    assert.throws(() => assertBotShape({ id: 'b_1', name: 'x', maxConcurrentTasks: 1.5 }), /maxConcurrentTasks/u)
  })

  test('teamIds 不是字符串数组 → 拒绝', { timeout: TIMEOUT_MS }, async () => {
    assert.throws(() => assertBotShape({ id: 'b_1', name: 'x', teamIds: 't_1' }), /teamIds/u)
  })

  test('未知字段允许存在（前向兼容）', { timeout: TIMEOUT_MS }, async () => {
    const bot = { ...sampleBot(), futureField: { a: 1 } }
    assert.doesNotThrow(() => assertBotShape(bot))
  })
})

// ===========================================================================
// 3. 坏文件不连坐
// ===========================================================================

describe('store：listBots 的健壮性', () => {
  test('★ 一个坏 JSON 不会让整个列表失败，它进 skipped', { timeout: TIMEOUT_MS }, async () => {
    const root = await tempRoot()
    await withWrite(root)
    await writeBot(root, 'b_00000001', sampleBot('b_00000001'))
    await mkdir(join(root, 'bots'), { recursive: true })
    await writeFile(join(root, 'bots', 'b_00000002.json'), '{ this is not json', 'utf8')

    const listed = await listBots(root)
    assert.equal(listed.bots.length, 1)
    assert.equal(listed.bots[0].id, 'b_00000001')
    assert.equal(listed.skipped.length, 1)
    assert.match(String(listed.skipped[0].reason ?? listed.skipped[0]), /json|parse/i)
  })

  test('空目录（还没建）→ 空列表，不抛', { timeout: TIMEOUT_MS }, async () => {
    const root = await tempRoot()
    const listed = await listBots(root)
    assert.deepEqual(listed.bots, [])
    assert.deepEqual(listed.skipped, [])
  })
})

// ===========================================================================
// 4. 只读窗口
// ===========================================================================

describe('store：写权', () => {
  test('★ 只读窗口 → 拒绝写，且原文件一个字节都没变', { timeout: TIMEOUT_MS }, async () => {
    const root = await tempRoot()
    await withWrite(root)
    const bot = sampleBot()
    await writeBot(root, bot.id, bot)
    const before = await readFile(join(root, 'bots', `${bot.id}.json`), 'utf8')

    // 把写权交给另一个活进程（父进程），本进程之后的重试会一直退让
    await release(root, { __pid: process.pid })
    await writeFile(join(root, 'state.lock'), JSON.stringify({ pid: process.ppid, at: Date.now() }), 'utf8')

    const changed = { ...bot, name: 'changed' }
    await assert.rejects(() => writeBot(root, bot.id, changed), (error) => {
      assert.equal(error.code, 'read-only')
      return true
    })
    const after = await readFile(join(root, 'bots', `${bot.id}.json`), 'utf8')
    assert.equal(after, before, '被拒的写不该改动文件')
  })
})

// ===========================================================================
// 5. id 安全 + 删除
// ===========================================================================

describe('store：id 安全与删除', () => {
  test('★ 含路径穿越的 id → 拒绝（不能拼出数据目录）', { timeout: TIMEOUT_MS }, async () => {
    const root = await tempRoot()
    await withWrite(root)
    for (const bad of ['../evil', 'a/b', 'a\\b', 'a:b', '..']) {
      await assert.rejects(() => writeBot(root, bad, sampleBot(bad)), /id/u, `应拒绝 id=${bad}`)
    }
  })

  test('删除存在的 Bot → true；删不存在的 → false（幂等，不抛）', { timeout: TIMEOUT_MS }, async () => {
    const root = await tempRoot()
    await withWrite(root)
    await writeBot(root, 'b_00000001', sampleBot('b_00000001'))
    assert.equal(await deleteBot(root, 'b_00000001'), true)
    assert.equal(await deleteBot(root, 'b_00000001'), false)
  })
})