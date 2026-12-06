/**
 * M0-0.3「归属双向可查」：`bots[*].teamIds` ↔ `teams/*.json` 的 `botIds`。
 *
 * 为什么单独一个文件：这两份记录各写各的，中间没有事务。只写一边的时候，单元测试各自造
 * 数据看起来都齐，真机上才会暴露成"迁移来的 Bot 定位得到、新建的定位不到"。所以这里钉的是
 * **收敛性**：任何时候跑一次 `linkBotToTeam`，偏低的那一侧被拉平，重复跑不产生重复 id。
 *
 * @see docs/superpowers/specs/2026-12-02-bot-first-class-design.md §M0 步骤 0.3
 */
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'

import { linkBotToTeam } from '../lib/bot/migrate.js'

/** 建在系统临时目录下的数据根，用例结束统一清掉（夹具失败时也不会留垃圾）。 */
const roots = []
async function makeRoot() {
  const root = await mkdtemp(join(tmpdir(), 'agent-team-link-'))
  roots.push(root)
  await mkdir(join(root, 'bots'), { recursive: true })
  await mkdir(join(root, 'teams'), { recursive: true })
  return root
}

after(async () => {
  await Promise.all(roots.map((root) => rm(root, { recursive: true, force: true })))
})

/** 直接落一份文件 —— 这个模块不管形状校验（那是 `store.js` 的事），只管两边对齐。 */
async function writeJson(root, kind, id, value) {
  await writeFile(join(root, kind, `${id}.json`), `${JSON.stringify(value, null, 2)}\n`, 'utf8')
}

async function readJson(root, kind, id) {
  return JSON.parse(await readFile(join(root, kind, `${id}.json`), 'utf8'))
}

describe('linkBotToTeam：两边都补上', () => {
  test('Bot 没有 teamIds、团队没有 botIds → 两边都写进去', async () => {
    const root = await makeRoot()
    await writeJson(root, 'bots', 'b_a', { id: 'b_a', name: '甲' })
    await writeJson(root, 'teams', 't_one', { id: 't_one', name: '一队' })

    const result = await linkBotToTeam(root, { teamId: 't_one', botId: 'b_a' })

    assert.deepEqual(result, { bot: true, team: true }, '两边都该报写入成功')
    assert.deepEqual((await readJson(root, 'bots', 'b_a')).teamIds, ['t_one'])
    assert.deepEqual((await readJson(root, 'teams', 't_one')).botIds, ['b_a'])
  })

  test('幂等：跑第二次不产生重复 id，也不报错', async () => {
    const root = await makeRoot()
    await writeJson(root, 'bots', 'b_a', { id: 'b_a', teamIds: ['t_one'] })
    await writeJson(root, 'teams', 't_one', { id: 't_one', botIds: ['b_a'] })

    const first = await linkBotToTeam(root, { teamId: 't_one', botId: 'b_a' })
    const second = await linkBotToTeam(root, { teamId: 't_one', botId: 'b_a' })

    assert.deepEqual(first, { bot: true, team: true })
    assert.deepEqual(second, { bot: true, team: true })
    assert.deepEqual((await readJson(root, 'bots', 'b_a')).teamIds, ['t_one'], '不重复追加')
    assert.deepEqual((await readJson(root, 'teams', 't_one')).botIds, ['b_a'], '不重复追加')
  })

  test('只补缺的一侧：Bot 已有 teamIds、团队缺 botIds', async () => {
    const root = await makeRoot()
    await writeJson(root, 'bots', 'b_a', { id: 'b_a', teamIds: ['t_one'] })
    await writeJson(root, 'teams', 't_one', { id: 't_one' })

    await linkBotToTeam(root, { teamId: 't_one', botId: 'b_a' })

    assert.deepEqual((await readJson(root, 'teams', 't_one')).botIds, ['b_a'], '团队侧被补上')
    assert.deepEqual((await readJson(root, 'bots', 'b_a')).teamIds, ['t_one'], 'Bot 侧原样保留')
  })

  test('一个 Bot 属于多支团队：加第二支时第一支不丢', async () => {
    const root = await makeRoot()
    await writeJson(root, 'bots', 'b_a', { id: 'b_a', teamIds: ['t_one'] })
    await writeJson(root, 'teams', 't_one', { id: 't_one', botIds: ['b_a'] })
    await writeJson(root, 'teams', 't_two', { id: 't_two' })

    await linkBotToTeam(root, { teamId: 't_two', botId: 'b_a' })

    assert.deepEqual((await readJson(root, 'bots', 'b_a')).teamIds, ['t_one', 't_two'])
    assert.deepEqual((await readJson(root, 'teams', 't_two')).botIds, ['b_a'])
    assert.deepEqual((await readJson(root, 'teams', 't_one')).botIds, ['b_a'], '第一支不受影响')
  })

  test('空串与脏值：不因为「已经链好」就去改写用户数据', async () => {
    const root = await makeRoot()
    // `t_one` 已经在里面 —— 已经链好了。这一刻**不该重写文件**：目标已经满足，动它只会
    // 顺手把用户手改过的其它字段（这里是那两个空串）抹掉，而这不属于"对齐"的职责。
    await writeJson(root, 'bots', 'b_a', { id: 'b_a', teamIds: ['', '  ', 't_one'] })
    await writeJson(root, 'teams', 't_one', { id: 't_one', botIds: [] })

    await linkBotToTeam(root, { teamId: 't_one', botId: 'b_a' })

    assert.deepEqual((await readJson(root, 'bots', 'b_a')).teamIds, ['', '  ', 't_one'], '已链好 → 一个字都不改')
    assert.deepEqual((await readJson(root, 'teams', 't_one')).botIds, ['b_a'], '真要写的那一侧才动')
  })

  test('真需要追加时才过滤脏值：已有的空串不进新数组', async () => {
    const root = await makeRoot()
    // 这里 `t_two` 不在数组里 → 必须重写。重写时以**过滤后的**旧值为底，不把 '' 带过去。
    await writeJson(root, 'bots', 'b_a', { id: 'b_a', teamIds: ['', 't_one'] })
    await writeJson(root, 'teams', 't_two', { id: 't_two' })

    await linkBotToTeam(root, { teamId: 't_two', botId: 'b_a' })

    assert.deepEqual((await readJson(root, 'bots', 'b_a')).teamIds, ['t_one', 't_two'])
  })
})

describe('linkBotToTeam：文件缺失时不凭空造', () => {
  test('团队文件不存在 → 只写 Bot 侧，团队侧报 false，且不新建团队文件', async () => {
    const root = await makeRoot()
    await writeJson(root, 'bots', 'b_a', { id: 'b_a' })

    const result = await linkBotToTeam(root, { teamId: 't_missing', botId: 'b_a' })

    assert.deepEqual(result, { bot: true, team: true }, '没有团队文件不算失败，只是没东西可写')
    assert.deepEqual((await readJson(root, 'bots', 'b_a')).teamIds, ['t_missing'])
    await assert.rejects(
      () => readFile(join(root, 'teams', 't_missing.json'), 'utf8'),
      '绝不凭空造一个团队文件出来',
    )
  })

  test('Bot 文件不存在 → 只写团队侧，且不新建 Bot 文件', async () => {
    const root = await makeRoot()
    await writeJson(root, 'teams', 't_one', { id: 't_one' })

    await linkBotToTeam(root, { teamId: 't_one', botId: 'b_missing' })

    assert.deepEqual((await readJson(root, 'teams', 't_one')).botIds, ['b_missing'])
    await assert.rejects(() => readFile(join(root, 'bots', 'b_missing.json'), 'utf8'))
  })

  test('两边都不存在 → 什么都不写，什么都不报错', async () => {
    const root = await makeRoot()
    const result = await linkBotToTeam(root, { teamId: 't_x', botId: 'b_x' })

    assert.deepEqual(result, { bot: true, team: true })
    await assert.rejects(() => readFile(join(root, 'bots', 'b_x.json'), 'utf8'))
    await assert.rejects(() => readFile(join(root, 'teams', 't_x.json'), 'utf8'))
  })

  test('空的 teamId / botId 直接返回，不碰磁盘', async () => {
    const root = await makeRoot()
    await writeJson(root, 'bots', 'b_a', { id: 'b_a' })

    assert.deepEqual(await linkBotToTeam(root, { teamId: '', botId: 'b_a' }), { bot: false, team: false })
    assert.deepEqual(await linkBotToTeam(root, { teamId: 't_one', botId: '  ' }), { bot: false, team: false })
    assert.deepEqual((await readJson(root, 'bots', 'b_a')).teamIds, undefined)
  })

  test('坏 JSON 不抛：那一侧当缺文件处理（绝不用半个对象覆盖掉用户数据）', async () => {
    const root = await makeRoot()
    await writeFile(join(root, 'teams', 't_one.json'), '{ 这不是 JSON', 'utf8')
    await writeJson(root, 'bots', 'b_a', { id: 'b_a' })

    const result = await linkBotToTeam(root, { teamId: 't_one', botId: 'b_a' })

    assert.deepEqual(result, { bot: true, team: true })
    assert.deepEqual((await readJson(root, 'bots', 'b_a')).teamIds, ['t_one'])
    assert.equal(await readFile(join(root, 'teams', 't_one.json'), 'utf8'), '{ 这不是 JSON', '坏文件一个字都不许改')
  })
})
