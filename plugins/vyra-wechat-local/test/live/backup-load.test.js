// 给 `lib/live/backup.js` / `lib/live/rpc.js` 补的用例 —— **载入**那一半的语义。
//
// 评审 C1 是设计问题，不是笔误：生产路径上「载入」的目标目录 `backupDirFor(account)` 与
// 「创建」的来源目录是**同一个**。于是
//   今天做的备份 → 现在载回当前账号：每个文件都是 `existed`，`added: 0`——什么都没发生；
//   先清缓存、再载一份**旧**备份：新写进去 2 个、没被删的 1 个**留在旧版本上**，也没人说。
// 这一页原来把它写成「载入只补缺」，两种方向都静默。这里钉的是：
//   1. 载入结论**自己**说得清（`outcome` + `message`），`added: 0` 必须有一句话；
//   2. 目标里「比这份备份新」的文件要点数说出来（`newer`）——静默降级不许再发生；
//   3. `added / existed / leftAlone` 三个数加得起来（C6）；
//   4. 走分发层（`backup.load`）也是同一个结论，并且页面能拿到；
//   5. 数据块被改坏时，**真的被抓到**、并说出原因（C5）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync, gunzipSync } from 'node:zlib'
import { backupTask, createBackup, inspectBackup, loadBackup, packTar } from '../../lib/live/backup.js'
import { createLiveRpc } from '../../lib/live/rpc.js'
import { liveCacheDir } from '../../lib/live/paths.js'

// ---------------------------------------------------------------------------
// 工具
// ---------------------------------------------------------------------------

async function withRoot(fn) {
  const root = mkdtempSync(join(tmpdir(), 'live-backup-load-'))
  try {
    return await fn(root)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

/** 一个账号目录：两个 JSON + 一张图（媒体在 `media/` 下）。 */
function seedCache(dir) {
  mkdirSync(join(dir, 'media', 'wxid_a-1234abcd'), { recursive: true })
  writeFileSync(join(dir, 'index.json'), JSON.stringify({ schemaVersion: 1, value: { n: 1 } }))
  writeFileSync(join(dir, 'contacts.json'), JSON.stringify({ schemaVersion: 1, value: { n: 2 } }))
  writeFileSync(join(dir, 'media', 'wxid_a-1234abcd', 'a.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]))
  return dir
}

const tick = () => new Promise((done) => setImmediate(done))

async function settled(engine, taskId, { steps = 4000 } = {}) {
  let task = engine.status(taskId)
  for (let i = 0; i < steps && task && task.state === 'running'; i += 1) {
    await tick()
    task = engine.status(taskId)
  }
  return task
}

/** 把一个文件的 mtime 拨到某个时刻（「本地缓存比备份新」要用到它）。 */
function setMtime(file, ms) {
  const at = new Date(ms)
  utimesSync(file, at, at)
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

/** 临时 profile（`liveCacheDir` 跟着它走）。 */
async function withProfile(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'live-backup-load-rpc-'))
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = dir
  try {
    return await fn(dir)
  } finally {
    if (previous === undefined) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previous
    rmSync(dir, { recursive: true, force: true })
  }
}

/** 归档里每个条目的位置（按规范走：头 + 数据补齐到 512）。 */
function entryOffsets(tar) {
  const out = new Map()
  let at = 0
  while (at + 512 <= tar.length) {
    const header = tar.subarray(at, at + 512)
    if (header.every((byte) => byte === 0)) break
    const size = parseInt(header.subarray(124, 136).toString('latin1').replace(/\0.*$/s, ''), 8)
    const prefix = header.subarray(345, 500).toString('utf8').replace(/\0.*$/s, '')
    const local = header.subarray(0, 100).toString('utf8').replace(/\0.*$/s, '')
    out.set(prefix ? `${prefix}/${local}` : local, { headerStart: at, dataStart: at + 512, size })
    at += 512 + Math.ceil(size / 512) * 512
  }
  return out
}

// ---------------------------------------------------------------------------
// C1：结论自己说得清
// ---------------------------------------------------------------------------

test('C1：载进一个空目录——outcome 是 restored，message 说清「新增几个」', async () => {
  await withRoot(async (root) => {
    const src = seedCache(join(root, 'live-cache', 'wxid_a'))
    const { archivePath } = await createBackup({
      dir: src, account: 'wxid_a', includeMedia: true, outDir: join(root, 'out'),
    })
    const result = await loadBackup({ archivePath, account: 'wxid_a', dir: join(root, 'restore') })
    assert.equal(result.outcome, 'restored')
    assert.equal(result.added, 3)
    assert.equal(result.existed, 0)
    assert.equal(result.newer, 0)
    assert.equal(result.leftAlone, 0)
    assert.match(result.message, /载入了 3 个文件/u)
  })
})

test('C1：目标里每个文件都已存在（added: 0）——outcome 是 unchanged，一句话说「什么都没变」', async () => {
  await withRoot(async (root) => {
    const src = seedCache(join(root, 'live-cache', 'wxid_a'))
    const { archivePath } = await createBackup({ dir: src, account: 'wxid_a', includeMedia: true, outDir: join(root, 'out') })
    const dst = join(root, 'restore')
    await loadBackup({ archivePath, account: 'wxid_a', dir: dst })

    const again = await loadBackup({ archivePath, account: 'wxid_a', dir: dst })
    assert.equal(again.added, 0)
    assert.equal(again.existed, 3)
    assert.equal(again.outcome, 'unchanged', 'added: 0 不是「载入成功」，是一个单独的结果')
    assert.match(again.message, /什么都没变/u, `added: 0 必须有一句清清楚楚的话，实际：「${again.message}」`)
    assert.match(again.message, /3 个文件已经在里面/u)
    assert.match(again.message, /不覆盖/u)
  })
})

test('C1：载到它自己备份的那个目录（生产路径）——added: 0，但不许静默', async () => {
  await withRoot(async (root) => {
    const src = seedCache(join(root, 'live-cache', 'wxid_a'))
    // 文件的 mtime 是**现在**（刚刚写出来的缓存）；把备份的「做的时间」放在一分钟前，
    // 于是「本地比备份新」这件事在时间上成立——这正是生产上「今天做的备份载回当前账号」的样子。
    const madeAt = Date.now() - 60_000
    const { archivePath } = await createBackup({
      dir: src, account: 'wxid_a', includeMedia: true, outDir: join(root, 'out'), now: () => madeAt,
    })
    // 生产上就是这样：`backup.create` 的源目录与 `backup.load` 的目标目录是同一个
    // （都来自 `backupDirFor(account)`）。所以「今天做的备份 → 现在载回」必然 added: 0。
    const result = await loadBackup({ archivePath, account: 'wxid_a', dir: src })
    assert.equal(result.added, 0, '载回自己刚备份过的目录：一个也不新增')
    assert.equal(result.existed, 3)
    assert.equal(result.outcome, 'unchanged')
    assert.match(result.message, /什么都没变/u, '「载入」什么也没做，这句话必须在屏幕上')
    assert.equal(result.newer, 3, '三个文件都是在备份之后写的（一分钟之后）：都得数出来')
    assert.match(result.message, /3 个文件比这份备份新/u)
  })
})

test('C1：先清一半缓存、再载一份旧备份——没清掉的那些比备份新，要点数说出来（静默降级到此为止）', async () => {
  await withRoot(async (root) => {
    // 源目录必须与目标目录**分开**：`live-cache/wxid_a` 是目标（载入打到这里），
    // 备份源另放一处，否则「清缓存」清的就是刚做的那份缓存本身。
    const src = seedCache(join(root, 'made'))
    const madeAt = Date.parse('2026-11-01T08:00:00.000Z')
    const { archivePath } = await createBackup({
      dir: src, account: 'wxid_a', includeMedia: true, outDir: join(root, 'out'), now: () => madeAt,
    })
    // 「清缓存」清掉了媒体与 `contacts.json`；`index.json` 还在，而且是**备份之后**才写的新版本。
    // 有的文件系统时间戳只到秒：往后拨足 10 分钟，别让精度把这条用例演成「一样新」。
    const dst = join(root, 'live-cache', 'wxid_a')
    mkdirSync(dst, { recursive: true })
    writeFileSync(join(dst, 'index.json'), JSON.stringify({ schemaVersion: 1, value: { n: 99 } }))
    setMtime(join(dst, 'index.json'), madeAt + 10 * 60 * 1000)

    const result = await loadBackup({ archivePath, account: 'wxid_a', dir: dst })
    assert.equal(result.added, 2, '被清掉的那两张（媒体 + contacts.json）该写回来')
    assert.equal(result.existed, 1)
    assert.equal(result.newer, 1, '那个没被清掉的索引文件比这份备份新——这件事必须被数出来')
    assert.equal(result.outcome, 'restored')
    assert.match(result.message, /1 个文件比这份备份新/u, `实际：${result.message}`)
    assert.match(result.message, /没有覆盖/u)
    // 新的那个**原样留着**（语义没变：existed 不覆盖），但现在至少有人说出来了。
    assert.equal(JSON.parse(readFileSync(join(dst, 'index.json'), 'utf8')).value.n, 99)
  })
})

test('C1：目标里的文件比备份**旧**——不算 newer，只说「已存在」', async () => {
  await withRoot(async (root) => {
    const src = seedCache(join(root, 'live-cache', 'wxid_a'))
    const madeAt = Date.parse('2026-11-20T08:00:00.000Z')
    const { archivePath } = await createBackup({
      dir: src, account: 'wxid_a', includeMedia: true, outDir: join(root, 'out'), now: () => madeAt,
    })
    const dst = join(root, 'restore')
    mkdirSync(dst, { recursive: true })
    for (const name of ['index.json', 'contacts.json']) {
      writeFileSync(join(dst, name), '{"old":true}')
      setMtime(join(dst, name), madeAt - 7 * 24 * 3600 * 1000)
    }
    const result = await loadBackup({ archivePath, account: 'wxid_a', dir: dst })
    assert.equal(result.existed, 2)
    assert.equal(result.newer, 0, '比备份旧的本地文件不是「比备份新」')
    assert.equal(result.added, 1)
    assert.match(result.message, /载入了 1 个文件/u)
    assert.doesNotMatch(result.message, /比这份备份新/u)
  })
})

// ---------------------------------------------------------------------------
// C6：三个数加得起来
// ---------------------------------------------------------------------------

test('C6：added + existed = 归档条目数；这次没碰的算 leftAlone，不借 skipped 去数', async () => {
  await withRoot(async (root) => {
    const src = seedCache(join(root, 'live-cache', 'wxid_a'))
    const { archivePath, manifest } = await createBackup({
      dir: src, account: 'wxid_a', includeMedia: false, outDir: join(root, 'out'),
    })
    // 目标：两个索引都在（existed）、两张媒体（这张备份不含媒体 → leftAlone）。
    const dst = join(root, 'restore')
    seedCache(dst)
    writeFileSync(join(dst, 'media', 'wxid_a-1234abcd', 'b.png'), Buffer.from('newer'))
    const result = await loadBackup({ archivePath, account: 'wxid_a', dir: dst })
    assert.equal(manifest.counts.files, 2)
    assert.equal(result.added, 0)
    assert.equal(result.existed, 2)
    assert.equal(result.leftAlone, 2, '「这次没碰的」是 leftAlone，不是 skipped')
    assert.equal(
      result.added + result.existed,
      manifest.counts.files + manifest.counts.media,
      'added + existed 必须等于归档条目数（三个数从此加得起来）',
    )
    assert.equal(result.outcome, 'unchanged')
    assert.match(result.message, /2 个媒体文件这次没动/u, '目标里现有的媒体要说清是被**留着**，不是「本来就没在里面」')
    assert.doesNotMatch(result.message, /本来就没在里面/u, '它们就在目标里，只是这份备份不含它们')
  })
})

test('C6：`skipped` 的口径是「归档里跳过了几条」——这次没有就是 0', async () => {
  await withRoot(async (root) => {
    const src = seedCache(join(root, 'live-cache', 'wxid_a'))
    const { archivePath } = await createBackup({ dir: src, account: 'wxid_a', includeMedia: false, outDir: join(root, 'out') })
    const dst = join(root, 'restore')
    seedCache(dst)
    const result = await loadBackup({ archivePath, account: 'wxid_a', dir: dst })
    assert.equal(result.skipped, 0, '`skipped` 的口径是「归档里跳过了几条」，不是「目标里有几条媒体」')
    assert.deepEqual(result.skippedFiles, [])
    assert.deepEqual(result.skippedReasons, {})
    assert.deepEqual(result.leftAloneFiles, ['media/wxid_a-1234abcd/a.png'])
    assert.deepEqual(result.leftAloneReasons, { '这份备份不含媒体': 1 })
  })
})

// ---------------------------------------------------------------------------
// C1：走分发层也是同一个结论（页面拿得到）
// ---------------------------------------------------------------------------

test('C1：backup.load 交出去的任务带着结论（页面不许自己猜「什么都没变」）', async () => {
  await withProfile(async (dir) => {
    const accountDir = liveCacheDir('wxid_me')
    seedCache(accountDir)
    const { archivePath } = await createBackup({
      dir: accountDir, account: 'wxid_me', includeMedia: true, outDir: join(dir, 'out'),
    })
    const rpc = createLiveRpc({ log: () => {} })
    const engine = backupTask({ log: () => {} })
    rpc.setBackup(engine)

    // 生产路径：载回当前账号（= 它刚备份的那个目录）→ 一个文件都不新增。
    const payload = await call(rpc, { op: 'backup.load', args: { account: 'wxid_me', archivePath } })
    assert.equal(payload.ok, true, JSON.stringify(payload))
    const task = await settled(engine, payload.data.taskId)
    assert.equal(task.state, 'done', JSON.stringify(task.error))
    assert.equal(task.result.added, 0)
    assert.equal(task.result.outcome, 'unchanged')
    assert.match(task.result.message, /什么都没变/u)
    assert.equal(task.progress.phase, 'unchanged', '进度那一格也要说得清（不然任务行只画一个「载入完成」）')
  })
})

// ---------------------------------------------------------------------------
// C5：数据块被改坏 —— 真的抓住，并说出原因
// ---------------------------------------------------------------------------

test('C5：数据块里改坏 —— 拒；解析**不许**在错的位置重新对上头（旧实现会报「健康」）', async () => {
  await withRoot(async (root) => {
    const src = seedCache(join(root, 'made'))
    const { archivePath } = await createBackup({ dir: src, account: 'wxid_a', includeMedia: false, outDir: join(root, 'out') })
    const original = gunzipSync(readFileSync(archivePath))
    const entries = entryOffsets(original)
    assert.deepEqual([...entries.keys()], ['manifest.json', 'contacts.json', 'index.json'],
      '顺序是 `createBackup` 定的：清单第一，其余按名字排序（`contacts` < `index`）')

    // 在 `manifest.json` 的**数据块**里改一个字节（头部一个字节没动，gzip 也完整）。
    // 清单本身还是合法 JSON、账号还在——**取值全都没变**——所以「清单读不出来」「没有账号」
    // 「数量对不上」一个都不会响。真正被破坏的是**解析位置**：旧实现按头里写的 `size` 往后跳，
    // 跳到的位置已经不是下一个头的开头，于是它一路读歪下去，却仍能凑巧撞上合法的头、
    // 报出一份「健康」的备份（评审 C5 说的正是这一类）。
    const target = entries.get('manifest.json')
    const tar = Buffer.from(original)
    // 数据块**末尾**的填充区（`size` 之后到 512 对齐之间）是 0；把它改成非 0，
    // 就等于让「下一个头」多出一些本来不属于任何条目的字节——只有按块走的实现会发现。
    const fillerAt = target.dataStart + target.size
    assert.equal(tar[fillerAt], 0, '夹具前提：数据块末尾是 0 填充')
    tar[fillerAt] = 0x41
    assert.deepEqual(
      tar.subarray(target.headerStart, target.headerStart + 512),
      original.subarray(target.headerStart, target.headerStart + 512),
      '头部一个字节都不许动：这条要证的是「数据区被写脏了被抓住」',
    )
    writeFileSync(archivePath, gzipSync(tar))

    await assert.rejects(() => inspectBackup(archivePath), (err) => {
      assert.equal(err.code, 'backup_corrupt')
      // **确切的原因**：这一条的数据区（含填充）里出现了不属于它的字节。
      assert.match(err.message, /数据区里出现了不属于这一条的数据/u, `实际原因：${err.message}`)
      return true
    })
    // 载入同样拒：目标目录一个字都不写。
    await assert.rejects(() => loadBackup({ archivePath, account: 'wxid_a', dir: join(root, 'restore') }), (err) => {
      assert.equal(err.code, 'backup_corrupt')
      return true
    })
    assert.equal(existsSync(join(root, 'restore')), false)

    // 另一条同一类的：数据里出现「看起来像头」的字节串，解析器不许因此重新对上后面的真头。
    // （名字长度变一格 → 后面全部错位。旧实现会在错的位置接着读「头」，然后重新同步。）
    const shifted = Buffer.from(original)
    const data = shifted.subarray(target.dataStart, target.dataStart + target.size).toString('utf8')
    const pick = data.indexOf('"schemaVersion"')
    assert.ok(pick >= 0, `夹具要在清单里找到 schemaVersion：${data.slice(0, 60)}`)
    shifted[target.dataStart + pick + 2] = 'W'.charCodeAt(0)
    writeFileSync(join(root, 'shifted.tar.gz'), gzipSync(shifted))
    await assert.rejects(() => inspectBackup(join(root, 'shifted.tar.gz')), (err) => {
      assert.equal(err.code, 'backup_corrupt', `错位到「凑巧对上了」也不许放行：${err?.message}`)
      return true
    })
  })
})

test('C5：结束标记之后又接了一份归档——拒（任何不属于头的非零块都是坏归档）', async () => {
  await withRoot(async (root) => {
    const src = seedCache(join(root, 'live-cache', 'wxid_a'))
    const { archivePath } = await createBackup({ dir: src, account: 'wxid_a', includeMedia: false, outDir: join(root, 'out') })
    const original = gunzipSync(readFileSync(archivePath))
    const extra = packTar(new Map([['late.json', { type: 'file', mode: 0o644, data: Buffer.from('{}') }]]))
    writeFileSync(archivePath, gzipSync(Buffer.concat([original, extra])))
    await assert.rejects(() => inspectBackup(archivePath), (err) => {
      assert.equal(err.code, 'backup_corrupt')
      assert.match(err.message, /结束标记之后/u, `实际原因：${err.message}`)
      return true
    })
  })
})

test('C5：头部被改坏 —— 拒，原因是**校验和**（与「数据动了」分成两条）', async () => {
  await withRoot(async (root) => {
    const src = seedCache(join(root, 'live-cache', 'wxid_a'))
    const { archivePath } = await createBackup({ dir: src, account: 'wxid_a', includeMedia: false, outDir: join(root, 'out') })
    const tar = gunzipSync(readFileSync(archivePath))
    const at = entryOffsets(tar)
    const target = at.get('contacts.json')
    // 改头里的名字（不改校验和字段）：头部校验和于是对不上。
    const name = tar.subarray(target.headerStart, target.headerStart + 100).toString('latin1')
    const pos = target.headerStart + name.indexOf('c')
    tar[pos] = 0x43 // 'C'
    writeFileSync(archivePath, gzipSync(tar))
    await assert.rejects(() => inspectBackup(archivePath), (err) => {
      assert.equal(err.code, 'backup_corrupt')
      assert.match(err.message, /头部校验和/u, `实际原因：${err.message}`)
      return true
    })
  })
})
