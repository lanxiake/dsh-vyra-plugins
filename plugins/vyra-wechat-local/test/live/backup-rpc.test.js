// 数据库备份页的三条 op（`backup.create` / `backup.inspect` / `backup.load`）在**分发层**的样子。
//
// 这一层只钉三件事：
//   1. 路径**不由页面指定**：备份哪个目录、载入到哪，都由 `backupDirFor(account)` 算；
//   2. 失败**必须抛**（信封是顶层 `{ok:false}`，不是 `data` 里再套一个）；
//   3. 后台任务：`create` / `load` 立刻回 `taskId`，进度与结论从 `backup.task` 上看。
//
// 真的打包 / 校验 / 载入由 `backup.test.js` 逐条钉；这里用真文件、假引擎定时钟。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createLiveRpc } from '../../lib/live/rpc.js'
import { backupTask, createBackup } from '../../lib/live/backup.js'
import { liveCacheDir } from '../../lib/live/paths.js'

/** 临时 profile + 临时归档根；用完删掉。 */
async function withProfile(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'live-backup-rpc-'))
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = dir
  try {
    return await fn(dir)
  } catch (err) {
    throw err
  } finally {
    if (previous === undefined) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previous
    rmSync(dir, { recursive: true, force: true })
  }
}

function request(body) {
  const req = Readable.from([Buffer.from(JSON.stringify(body), 'utf8')])
  req.method = 'POST'
  req.headers = { 'content-type': 'application/json' }
  return req
}

function response() {
  return {
    statusCode: 0,
    headers: {},
    body: '',
    writeHead(status, headers = {}) {
      this.statusCode = status
      this.headers = headers
      return this
    },
    end(chunk = '') {
      this.body += String(chunk)
      return this
    },
  }
}

async function call(rpc, body) {
  const res = response()
  await rpc.handle(request(body), res)
  return res.body ? JSON.parse(res.body) : null
}

/** 等到任务不再是「跑着」（后台任务真的会自己跑完）。 */
async function settled(rpc, taskId, { steps = 200 } = {}) {
  for (let i = 0; i < steps; i += 1) {
    const payload = await call(rpc, { op: 'backup.task', args: { taskId } })
    assert.equal(payload.ok, true, JSON.stringify(payload))
    const task = payload.data.task
    if (task.state !== 'running') return task
    await new Promise((done) => setTimeout(done, 5))
  }
  throw new Error(`任务 ${taskId} 一直没跑完`)
}

/** 一个账号的缓存目录里放一份真 JSON。 */
function seed(account) {
  const dir = liveCacheDir(account)
  mkdirSync(join(dir, 'media', `${account}-abcd1234`), { recursive: true })
  writeFileSync(join(dir, 'index.json'), JSON.stringify({ schemaVersion: 1, value: { n: 1 } }))
  writeFileSync(join(dir, 'media', `${account}-abcd1234`, 'a.png'), Buffer.from([1, 2, 3, 4]))
  return dir
}

test('backup.create：目录由 Host 算（页面给不了路径），任务跑完报 done 并量出字节数', async () => {
  await withProfile(async (dir) => {
    seed('wxid_me')
    const rpc = createLiveRpc({ log: () => {} })
    rpc.setBackup(backupTask({ outDir: join(dir, 'out'), log: () => {} }))
    const payload = await call(rpc, {
      op: 'backup.create',
      // 页面**故意**塞一个 dir：它不该被采信。
      args: { account: 'wxid_me', includeMedia: false, dir: join(dir, 'elsewhere') },
    })
    assert.equal(payload.ok, true, JSON.stringify(payload))
    assert.equal(typeof payload.data.taskId, 'string')
    assert.equal(payload.data.task.includeMedia, false, 'includeMedia 原样带到任务上')

    const task = await settled(rpc, payload.data.taskId)
    assert.equal(task.state, 'done', JSON.stringify(task))
    assert.equal(task.manifest.account, 'wxid_me')
    assert.equal(task.manifest.includesMedia, false)
    assert.equal(task.manifest.counts.media, 0, '不含媒体')
    assert.ok(task.archiveBytes > 0, '归档大小是量出来的')
    assert.ok(existsSync(task.archivePath))
    assert.equal(existsSync(join(dir, 'elsewhere')), false, '页面给的 dir 一个字都没被用到')
  })
})

test('backup.create：含媒体时清单说 true，且真的打进去了', async () => {
  await withProfile(async (dir) => {
    seed('wxid_me')
    const rpc = createLiveRpc({ log: () => {} })
    rpc.setBackup(backupTask({ outDir: join(dir, 'out'), log: () => {} }))
    const payload = await call(rpc, { op: 'backup.create', args: { account: 'wxid_me', includeMedia: true } })
    const task = await settled(rpc, payload.data.taskId)
    assert.equal(task.state, 'done', JSON.stringify(task))
    assert.equal(task.manifest.includesMedia, true)
    assert.equal(task.manifest.counts.media, 1)
    // 再走一遍只读校验：清单与归档对得上
    const checked = await call(rpc, { op: 'backup.inspect', args: { archivePath: task.archivePath } })
    assert.equal(checked.ok, true, JSON.stringify(checked))
    assert.deepEqual(checked.data.manifest, task.manifest)
    assert.equal(checked.data.archive.bytes, task.archiveBytes)
  })
})

test('backup.create：账号没给 / includeMedia 不是布尔 —— 当场 bad_args，不交一个注定失败的任务', async () => {
  await withProfile(async () => {
    const rpc = createLiveRpc({ log: () => {} })
    rpc.setBackup(backupTask({ log: () => {} }))
    for (const [args, pattern] of [
      [{ includeMedia: true }, /账号/u],
      [{ account: 'wxid_me', includeMedia: 'yes' }, /includeMedia/u],
    ]) {
      const payload = await call(rpc, { op: 'backup.create', args })
      assert.equal(payload.ok, false, JSON.stringify(payload))
      assert.equal(payload.error_code, 'bad_args')
      assert.match(payload.detail, pattern)
    }
    const list = await call(rpc, { op: 'backup.list', args: {} })
    assert.deepEqual(list.data.tasks, [], '参数不对时不该留下任何任务')
  })
})

test('backup.create：没有缓存的账号 —— 任务记 failed，原因带着「空」', async () => {
  await withProfile(async (dir) => {
    const rpc = createLiveRpc({ log: () => {} })
    rpc.setBackup(backupTask({ outDir: join(dir, 'out'), log: () => {} }))
    const payload = await call(rpc, { op: 'backup.create', args: { account: 'wxid_never_used' } })
    const task = await settled(rpc, payload.data.taskId)
    assert.equal(task.state, 'failed')
    assert.equal(task.error.code, 'backup_empty')
    assert.match(task.error.detail, /没有可备份|空/u)
    assert.ok(task.error.suggestion, '失败要给出下一步')
  })
})

test('backup.inspect：坏归档抛成顶层信封（码是 backup_corrupt），不是 data 里再套一层', async () => {
  await withProfile(async (dir) => {
    const file = join(dir, 'broken.tar.gz')
    writeFileSync(file, 'not a backup')
    const rpc = createLiveRpc({ log: () => {} })
    const payload = await call(rpc, { op: 'backup.inspect', args: { archivePath: file } })
    assert.equal(payload.ok, false)
    assert.equal(payload.error_code, 'backup_corrupt')
    assert.equal(payload.data, undefined, '失败不许同时带一份 data')
    assert.match(payload.detail, /不是一份完整的备份|不完整/u)

    // 不存在是调用方给错路径
    const missing = await call(rpc, { op: 'backup.inspect', args: { archivePath: join(dir, 'nope.tar.gz') } })
    assert.equal(missing.error_code, 'bad_args')
    assert.match(missing.detail, /找不到/u)
  })
})

test('backup.load：别的号的备份 —— 任务记 failed（backup_account_mismatch），目标目录一个字都不写', async () => {
  await withProfile(async (dir) => {
    const src = seed('wxid_a')
    const { archivePath } = await createBackup({ dir: src, account: 'wxid_a', includeMedia: false, outDir: join(dir, 'out') })
    const rpc = createLiveRpc({ log: () => {} })
    rpc.setBackup(backupTask({ log: () => {} }))
    const payload = await call(rpc, { op: 'backup.load', args: { account: 'wxid_b', archivePath } })
    assert.equal(payload.ok, true, JSON.stringify(payload))
    const task = await settled(rpc, payload.data.taskId)
    assert.equal(task.state, 'failed')
    assert.equal(task.error.code, 'backup_account_mismatch')
    assert.match(task.error.detail, /wxid_a/u)
    assert.equal(existsSync(liveCacheDir('wxid_b')), false, 'wxid_b 的缓存目录一个字节都没被建/写')
  })
})

test('backup.load：同一个号 —— 报 added / existed / skipped，且三个数对得上归档条目数', async () => {
  await withProfile(async (dir) => {
    const { archivePath, manifest } = await createBackup({
      dir: seed('wxid_me'),
      account: 'wxid_me',
      includeMedia: true,
      outDir: join(dir, 'out'),
    })
    // 载入到**另一个空目录**（模拟「清了缓存再载回」）。生产上这里是 `liveCacheDir(account)`；
    // 用真引擎（带 `dir`）才能不复用最初那份缓存，否则一遍载进来全都是「已存在」。
    const engine = backupTask({ log: () => {} })
    const target = join(dir, 'restore')
    const firstId = engine.startLoad('wxid_me', { archivePath, dir: target })
    let one = engine.status(firstId)
    for (let i = 0; i < 200 && one.state === 'running'; i += 1) {
      await new Promise((done) => setTimeout(done, 5))
      one = engine.status(firstId)
    }
    assert.equal(one.state, 'done', JSON.stringify(one))
    // 目标目录是新建的：清单里 1 个 JSON + 1 张图 = 2 条。
    assert.equal(one.result.added, manifest.counts.files + manifest.counts.media)
    assert.equal(one.result.existed, 0)
    assert.equal(one.result.skipped, 0)
    assert.equal(one.result.added + one.result.existed + one.result.skipped, manifest.counts.files + manifest.counts.media)
    assert.equal(existsSync(join(target, 'index.json')), true)
    assert.equal(existsSync(join(target, 'media', 'wxid_me-abcd1234', 'a.png')), true, '含媒体时那张图真的回到了同一层')

    // 再来一次：全部「已存在」
    const secondId = engine.startLoad('wxid_me', { archivePath, dir: target })
    let two = engine.status(secondId)
    for (let i = 0; i < 200 && two.state === 'running'; i += 1) {
      await new Promise((done) => setTimeout(done, 5))
      two = engine.status(secondId)
    }
    assert.equal(two.state, 'done', JSON.stringify(two))
    assert.equal(two.result.added, 0)
    assert.equal(two.result.existed, manifest.counts.files + manifest.counts.media)
    // 还原出来的必须是**原来那份字节**（不是「文件在，内容随便」）。
    assert.deepEqual(
      JSON.parse(readFileSync(join(target, 'index.json'), 'utf8')),
      { schemaVersion: 1, value: { n: 1 } },
    )
  })
})

test('backup.load：没有这个任务号 —— 抛 backup_task_missing（不装成「还没有任务」）', async () => {
  await withProfile(async () => {
    const rpc = createLiveRpc({ log: () => {} })
    rpc.setBackup(backupTask({ log: () => {} }))
    const payload = await call(rpc, { op: 'backup.task', args: { taskId: 'backup-999' } })
    assert.equal(payload.ok, false)
    assert.equal(payload.error_code, 'backup_task_missing')
  })
})

test('backup.cancel：跑着的不再往下走；不认识的 id 是 bad_args', async () => {
  await withProfile(async (dir) => {
    seed('wxid_me')
    const rpc = createLiveRpc({ log: () => {} })
    rpc.setBackup(backupTask({ outDir: join(dir, 'out'), log: () => {} }))
    const payload = await call(rpc, { op: 'backup.create', args: { account: 'wxid_me' } })
    const cancelled = await call(rpc, { op: 'backup.cancel', args: { taskId: payload.data.taskId } })
    assert.equal(cancelled.ok, true, JSON.stringify(cancelled))
    assert.ok(['cancelled', 'done'].includes(cancelled.data.task.state), '取消那一刻它要么被取消、要么已经做完了')
    const unknown = await call(rpc, { op: 'backup.cancel', args: { taskId: 'nope' } })
    assert.equal(unknown.error_code, 'bad_args')
  })
})
