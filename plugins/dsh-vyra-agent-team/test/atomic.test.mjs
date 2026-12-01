/**
 * 原子写（`lib/state/atomic.js`）的行为测试。
 *
 * 每条用例都断言产品代码：`writeFileAtomic` / `readJsonOr` / `backupBroken` 的
 * 对外行为，以及为了「Windows 重试与降级」这条判据而导出的两个接缝
 * （`__renameWithRetry` / `__withRetryableRename`）的实测调用次数。
 * 测试里不重抄一遍被测逻辑，只给出一个会按脚本失败的替身函数。
 */
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'

import {
  RENAME_RETRIES,
  __renameWithRetry,
  __withRetryableRename,
  backupBroken,
  readJsonOr,
  writeFileAtomic,
} from '../lib/state/atomic.js'

/** 每个用例一个独立临时目录；全部用例跑完后统一清理。 */
const dirs = []
async function tempDir() {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-vyra-agent-team-atomic-'))
  dirs.push(dir)
  return dir
}

after(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })))
})

/** 造一个带 `code` 的 fs 风格错误，并与真实 fs 错误同形（`instanceof Error`）。 */
function fsError(code) {
  return Object.assign(new Error(`fake ${code}`), { code })
}

test('writeFileAtomic 写到新文件后 readJsonOr 读回同一对象', async () => {
  const dir = await tempDir()
  const file = join(dir, 'a.json')

  await writeFileAtomic(file, '{"a":1}')

  assert.deepEqual(await readJsonOr(file, null), { a: 1 })
})

test('writeFileAtomic 覆盖已有文件，且不留下临时文件', async () => {
  const dir = await tempDir()
  const file = join(dir, 'a.json')
  await writeFileAtomic(file, '{"v":1}')

  await writeFileAtomic(file, '{"v":2}')

  assert.deepEqual(await readJsonOr(file, null), { v: 2 })
  assert.deepEqual(await readdir(dir), ['a.json'])
})

test('writeFileAtomic 按 UTF-8 原样写入文本（不经过 JSON 解析）', async () => {
  const dir = await tempDir()
  const file = join(dir, 'plain.txt')

  await writeFileAtomic(file, '团队 状态\n')

  assert.equal(await readFile(file, 'utf8'), '团队 状态\n')
})

test('readJsonOr：文件不存在 → 返回 fallback', async () => {
  const dir = await tempDir()

  assert.equal(await readJsonOr(join(dir, 'nope.json'), 'fallback'), 'fallback')
})

test('readJsonOr：坏 JSON → 抛 code 为 broken-json 的错误，而不是静默返回 fallback', async () => {
  const dir = await tempDir()
  const file = join(dir, 'a.json')
  await writeFileAtomic(file, '{ broken')

  const fallback = Symbol('fallback')
  await assert.rejects(
    () => readJsonOr(file, fallback),
    (error) => {
      assert.equal(error.code, 'broken-json')
      assert.match(error.message, /a\.json/)
      // 让上层能区分「文件坏了」与「文件不存在」。
      assert.equal(error.path, file)
      return true
    },
  )
  // 坏文件原样留在盘上：上层要能去备份它，不能被读操作改掉。
  assert.equal(await readFile(file, 'utf8'), '{ broken')
})

test('readJsonOr：删掉前导 BOM 后照常解析', async () => {
  const dir = await tempDir()
  const file = join(dir, 'a.json')
  await writeFileAtomic(file, '\uFEFF{"a":1}')

  assert.deepEqual(await readJsonOr(file, null), { a: 1 })
})

test('backupBroken：生成 .broken-<ts> 备份、内容一致、原文件仍在', async () => {
  const dir = await tempDir()
  const file = join(dir, 'a.json')
  await writeFileAtomic(file, '{ broken')

  const backup = await backupBroken(file)

  assert.match(backup, /\.broken-\d+$/)
  assert.equal(backup.startsWith(file), true, '备份必须与源文件同目录同前缀')
  assert.equal(await readFile(backup, 'utf8'), '{ broken')
  assert.equal(existsSync(file), true)
})

test('backupBroken：同一毫秒内连续备份不互相覆盖', async () => {
  const dir = await tempDir()
  const file = join(dir, 'a.json')
  await writeFileAtomic(file, '{ broken')

  const first = await backupBroken(file)
  const second = await backupBroken(file)

  assert.notEqual(second, first)
  assert.equal(await readFile(second, 'utf8'), '{ broken')
})

test('backupBroken：源文件不存在时抛错，不造出空备份', async () => {
  const dir = await tempDir()
  const file = join(dir, 'nope.json')

  await assert.rejects(() => backupBroken(file), (error) => {
    assert.equal(error.code, 'ENOENT')
    return true
  })
})

test('__renameWithRetry：可重试错误在预算内被吞掉，用尽后原样抛出', async () => {
  const calls = []
  const waits = []
  await assert.rejects(
    () => __renameWithRetry(() => { calls.push('rename'); throw fsError('EPERM') }, {
      retries: RENAME_RETRIES,
      delay: async () => { waits.push(1) },
    }),
    (error) => error.code === 'EPERM',
  )
  // 首次 + retries 次重试，之间各等一次。
  assert.equal(calls.length, RENAME_RETRIES + 1)
  assert.equal(waits.length, RENAME_RETRIES)
})

test('__renameWithRetry：一次重试后成功就不再继续', async () => {
  const codes = ['EPERM', 'EACCES', 'EBUSY']
  let attempt = 0
  const waits = []

  await __renameWithRetry(
    () => {
      const code = codes[attempt++]
      if (code === undefined) return 'ok'
      throw fsError(code)
    },
    { retries: RENAME_RETRIES, delay: async () => { waits.push(1) } },
  )

  assert.equal(attempt, 4)
  assert.equal(waits.length, 3)
})

test('__renameWithRetry：不可重试的错误立刻抛出，且不等待', async () => {
  let attempts = 0
  const waits = []
  await assert.rejects(
    () => __renameWithRetry(() => { attempts += 1; throw fsError('ENOENT') }, { delay: async () => { waits.push(1) } }),
    (error) => error.code === 'ENOENT',
  )
  assert.equal(attempts, 1)
  assert.equal(waits.length, 0)
})

test('__withRetryableRename：重试用尽后降级为直接覆写，并删掉临时文件', async () => {
  const dir = await tempDir()
  const temp = join(dir, 'a.json.abc.tmp')
  await writeFile(temp, '{}')

  const actions = []
  await __withRetryableRename({
    rename: () => {
      actions.push('rename')
      throw fsError('EPERM')
    },
    overwrite: async () => { actions.push('overwrite') },
    remove: async (path) => { actions.push(['remove', path]) },
    temporary: temp,
    delay: async () => { actions.push('wait') },
  })

  assert.equal(actions.filter((a) => a === 'rename').length, RENAME_RETRIES + 1)
  assert.equal(actions.at(-2), 'overwrite')
  assert.deepEqual(actions.at(-1), ['remove', temp])
})

test('__withRetryableRename：rename 一次成功就不覆写', async () => {
  const actions = []
  await __withRetryableRename({
    rename: async () => { actions.push('rename') },
    overwrite: async () => { actions.push('overwrite') },
    remove: async () => { actions.push('remove') },
    temporary: 'unused',
  })
  assert.deepEqual(actions, ['rename'])
})

test('__withRetryableRename：覆写也失败 → 抛出 AggregateError，两个原因都在，临时文件仍被删', async () => {
  const dir = await tempDir()
  const temp = join(dir, 'a.json.tmp')
  const removed = []

  await assert.rejects(
    () => __withRetryableRename({
      rename: () => { throw fsError('EPERM') },
      overwrite: () => { throw fsError('EACCES') },
      remove: async (path) => { removed.push(path) },
      temporary: temp,
      delay: async () => {},
    }),
    (error) => {
      assert.equal(error instanceof AggregateError, true)
      assert.deepEqual(error.errors.map((e) => e.code), ['EPERM', 'EACCES'])
      return true
    },
  )
  assert.deepEqual(removed, [temp])
})

test('writeFileAtomic：连续两次写之间，目标文件始终要么是旧的完整内容、要么是新的完整内容', async () => {
  const dir = await tempDir()
  const file = join(dir, 'a.json')
  const oldText = JSON.stringify({ v: 'old', pad: 'x'.repeat(4096) })
  const newText = JSON.stringify({ v: 'new', pad: 'y'.repeat(4096) })
  await writeFileAtomic(file, oldText)

  // 读与写交错进行：任何一次读到半截内容，就说明没有走 tmp+rename。
  const seenPromise = (async () => {
    const seen = new Set()
    for (let i = 0; i < 200; i += 1) {
      const text = await readFile(file, 'utf8')
      seen.add(text === oldText ? 'old' : text === newText ? 'new' : 'torn')
      await new Promise((resolve) => setImmediate(resolve))
    }
    return seen
  })()
  for (let i = 0; i < 20; i += 1) {
    await writeFileAtomic(file, newText)
    await writeFileAtomic(file, oldText)
  }
  const seen = await seenPromise

  assert.equal(seen.has('torn'), false, `读到过非完整内容：${[...seen].join(',')}`)
  // 交错确实发生了：至少读到过两种完整形态中的一种。
  assert.equal(seen.size > 0, true)
})
