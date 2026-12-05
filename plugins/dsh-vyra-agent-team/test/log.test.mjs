/**
 * 运行日志（`lib/log.js`）的行为测试。
 *
 * ## 要钉住的东西
 *
 * 1. **NDJSON + 上下文**：一行一个 JSON，带 `ts` / `pid` / `lvl` / `ev` 与调用方给的上下文；
 * 2. **级别闸门**：`level: 'warn'` 时不写 info/debug（连字符串都不拼）；
 * 3. **正文脱敏**：默认只记长度 + 前 80 字，`bodies: true` 才记更多；
 * 4. **永不抛**：目录不可写时 `log()` 仍然正常返回；
 * 5. **轮转**：超过上限滚成 `.1`；
 * 6. **`child()` 带固定上下文**，且与父共用同一个队列（顺序不乱）。
 */
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'

import { LEVELS, MAX_BYTES, createLog, readLogTail } from '../lib/log.js'

const TIMEOUT_MS = 5000
const dirs = []

async function tempRoot() {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-agent-team-log-'))
  dirs.push(dir)
  return dir
}

after(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })))
})

/** 读日志全文并按行解析。 */
async function rowsOf(root) {
  const text = await readFile(join(root, 'logs', 'agent-team.log'), 'utf8')
  return text.split('\n').filter((line) => line.trim() !== '').map((line) => JSON.parse(line))
}

describe('日志：形状与级别', () => {
  test('★ 一行一个 JSON，带 ts / pid / lvl / ev 与上下文', { timeout: TIMEOUT_MS }, async () => {
    const root = await tempRoot()
    const log = createLog({ root, now: () => 1000 })
    log.log('info', 'dispatch.claim', { team: 't_1', agent: 'a_2', task: 'k_3' })
    await log.flush()

    const rows = await rowsOf(root)
    assert.equal(rows.length, 1)
    assert.deepEqual(
      { ts: rows[0].ts, lvl: rows[0].lvl, ev: rows[0].ev, team: rows[0].team, agent: rows[0].agent, task: rows[0].task },
      { ts: 1000, lvl: 'info', ev: 'dispatch.claim', team: 't_1', agent: 'a_2', task: 'k_3' },
    )
    assert.equal(typeof rows[0].pid, 'number')
  })

  test('★ 级别闸门：warn 档不写 info / debug', { timeout: TIMEOUT_MS }, async () => {
    const root = await tempRoot()
    const log = createLog({ root, level: 'warn', now: () => 1 })
    log.log('debug', 'a')
    log.log('info', 'b')
    log.log('warn', 'c')
    log.log('error', 'd')
    await log.flush()

    const rows = await rowsOf(root)
    assert.deepEqual(rows.map((row) => row.ev), ['c', 'd'], '只有 warn 与 error 落盘')
    assert.equal(LEVELS.error < LEVELS.warn, true, 'error 比 warn 更严重（数值更小）')
  })

  test('关闭时不写任何文件', { timeout: TIMEOUT_MS }, async () => {
    const root = await tempRoot()
    const log = createLog({ root, enabled: false })
    log.log('info', 'x')
    await log.flush()
    await assert.rejects(readFile(join(root, 'logs', 'agent-team.log'), 'utf8'))
  })
})

describe('日志：脱敏', () => {
  test('★ 默认只记正文长度 + 前 80 字', { timeout: TIMEOUT_MS }, async () => {
    const root = await tempRoot()
    const log = createLog({ root, now: () => 1 })
    const long = 'x'.repeat(300)
    log.log('info', 'group.message', { text: long })
    await log.flush()

    const [row] = await rowsOf(root)
    assert.equal(row.textLen, 300, '★ 长度必须完整（空串与长文靠它区分）')
    assert.ok(row.text.length <= 80, `截断后总长应 ≤ 80 字，实际 ${row.text.length}`)
    assert.ok(row.text.endsWith('…'), '截断要有标记，不能看起来像完整正文')
    assert.equal(row.text.includes(long), false, '正文不能原样落盘')
  })

  test('logBodies: true 时记更多，但仍封顶 1000', { timeout: TIMEOUT_MS }, async () => {
    const root = await tempRoot()
    const log = createLog({ root, bodies: true, now: () => 1 })
    log.log('info', 'group.message', { text: 'y'.repeat(5000) })
    await log.flush()

    const [row] = await rowsOf(root)
    assert.ok(row.text.length <= 1000, `封顶 1000，实际 ${row.text.length}`)
    assert.ok(row.text.length > 81, '记录得比默认多')
  })

  test('函数 / Error / undefined 都能安全序列化', { timeout: TIMEOUT_MS }, async () => {
    const root = await tempRoot()
    const log = createLog({ root, now: () => 1 })
    log.log('info', 'edge', { fn: () => 1, err: new Error('坏了'), missing: undefined })
    await log.flush()

    const [row] = await rowsOf(root)
    assert.equal(row.fn, '[fn]')
    assert.equal(row.err, '坏了')
    assert.equal(row.missing, null)
  })
})

describe('日志：稳健性', () => {
  test('★ 目录不可写时不抛（日志失败不能影响业务）', { timeout: TIMEOUT_MS }, async () => {
    // 用一个"父路径是文件"的 root 让 mkdir 必然失败。
    const root = await tempRoot()
    await writeFile(join(root, 'blocked'), 'x', 'utf8')
    const errors = []
    const log = createLog({ root: join(root, 'blocked', 'nested'), onError: (message) => errors.push(message) })
    assert.doesNotThrow(() => log.log('info', 'x', { a: 1 }))
    await log.flush()
    assert.equal(errors.length, 1, '失败要告警一次（且只一次）')
    log.log('info', 'y')
    await log.flush()
    assert.equal(errors.length, 1, '★ 不重复刷屏')
  })

  test('★ 超过上限滚成 .1（只留一份旧档）', { timeout: TIMEOUT_MS }, async () => {
    const root = await tempRoot()
    const log = createLog({ root, now: () => 1 })
    // 直接写一个超限的旧文件，再记一条触发轮转。
    await mkdir(join(root, 'logs'), { recursive: true })
    await writeFile(join(root, 'logs', 'agent-team.log'), 'x'.repeat(MAX_BYTES + 10), 'utf8')
    log.log('info', 'after-roll')
    await log.flush()

    const rolled = await readFile(join(root, 'logs', 'agent-team.log.1'), 'utf8')
    assert.ok(rolled.length > MAX_BYTES, '旧档被留下')
    const fresh = await rowsOf(root)
    assert.equal(fresh.length, 1)
    assert.equal(fresh[0].ev, 'after-roll')
  })

  test('child() 带固定上下文，且与父共用队列（顺序不乱）', { timeout: TIMEOUT_MS }, async () => {
    const root = await tempRoot()
    const log = createLog({ root, now: () => 1 })
    const child = log.child({ team: 't_9' })
    log.log('info', 'one')
    child.log('info', 'two', { agent: 'a_1' })
    log.log('info', 'three')
    await log.flush()

    const rows = await rowsOf(root)
    assert.deepEqual(rows.map((row) => row.ev), ['one', 'two', 'three'], '★ 顺序与调用序一致')
    assert.equal(rows[1].team, 't_9', '子记录器自动带上团队')
    assert.equal(rows[1].agent, 'a_1')
    assert.equal(rows[0].team, undefined, '父记录器不带子上下文')
  })
})

describe('日志：readLogTail', () => {
  test('★ 按条数 / 事件名 / 级别过滤，坏行跳过', { timeout: TIMEOUT_MS }, async () => {
    const root = await tempRoot()
    const log = createLog({ root, now: () => 1 })
    for (let i = 0; i < 10; i += 1) log.log('info', `ev-${i}`, { i })
    log.log('error', 'boom')
    await log.flush()

    const tail = await readLogTail(root, { lines: 3 })
    assert.equal(tail.length, 3, '只给最后 3 条')
    assert.equal(tail.at(-1).ev, 'boom')

    const onlyError = await readLogTail(root, { level: 'error' })
    assert.deepEqual(onlyError.map((row) => row.ev), ['boom'])

    const one = await readLogTail(root, { event: 'ev-4' })
    assert.equal(one.length, 1)
    assert.equal(one[0].i, 4)

    // 坏行（半截 JSON）跳过，不影响其余。
    const path = join(root, 'logs', 'agent-team.log')
    await writeFile(path, `${await readFile(path, 'utf8')}{"broken":\n`, 'utf8')
    const stillWorks = await readLogTail(root, { lines: 2 })
    assert.equal(stillWorks.length, 2, '★ 坏行被跳过，其余照读')
  })

  test('日志不存在时返回空数组（不抛）', { timeout: TIMEOUT_MS }, async () => {
    const root = await tempRoot()
    assert.deepEqual(await readLogTail(root), [])
  })
})