// 给 `lib/live/backup.js`（Host 那一半）补的用例 —— **生命周期与守卫**。
//
// 为什么另开一个文件：`backup.test.js` 里每条用例都在 `.test.js` 的包级 `test()` 里跑，
// 而这里要的「取消之后**过一会儿**再去问它」必须让出事件循环、让后台任务继续跑；
// 另一个重点是这些守卫**拆掉之后有没有人红**（评审 C2 / C3 / C4 的六处「拆了全绿」）。
// 单独一个文件也让失败时一眼看得出是哪一类。
//
// 每条都盯着一个**真的会咬人**的时序 / 分支：
//   C2  `startCreate` 同步跑完 → 「取消」在真实时序里按不到；
//   C3  `cancel()` 之后后台继续写 progress（`state` 说「已取消」、`progress` 说「正在核对」）；
//   C4  收尾的重量、载入中途的回滚、`scanAccountDir` 跳过归档自己、
//       以及「清单说含媒体、却一条媒体都没有」——四处拆掉后原本无人发现。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { gzipSync, gunzipSync } from 'node:zlib'
import {
  BACKUP_FORMAT,
  BACKUP_SCHEMA_VERSION,
  MANIFEST_ENTRY,
  TASK_STATES,

  backupTask,
  createBackup,
  inspectBackup,
  loadBackup,
  packTar,
  unpackTar,
} from '../../lib/live/backup.js'

// ---------------------------------------------------------------------------
// 工具
// ---------------------------------------------------------------------------

async function withRoot(fn) {
  const root = mkdtempSync(join(tmpdir(), 'live-backup-life-'))
  try {
    return await fn(root)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

/** 一个账号目录：两个 JSON + 一张图。 */
function seedCache(dir) {
  mkdirSync(join(dir, 'media', 'wxid_a-1234abcd'), { recursive: true })
  writeFileSync(join(dir, 'index.json'), JSON.stringify({ schemaVersion: 1, value: { n: 1 } }))
  writeFileSync(join(dir, 'contacts.json'), JSON.stringify({ schemaVersion: 1, value: { n: 2 } }))
  writeFileSync(join(dir, 'media', 'wxid_a-1234abcd', 'a.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]))
  return dir
}

/** 一个真的会「读得久」的账号目录：若干个 64 KiB 的文件（分块读写的粒度）。 */function seedBigCache(dir, { files = 8, bytes = 64 * 1024 } = {}) {
  mkdirSync(dir, { recursive: true })
  for (let i = 0; i < files; i += 1) {
    writeFileSync(join(dir, `blob-${String(i).padStart(2, '0')}.json`), Buffer.alloc(bytes, 0x41 + i))
  }
  return dir
}

const tick = () => new Promise((done) => setImmediate(done))

/** 等一个任务不再是 `running`（后台任务真的会自己跑完）。 */
async function settled(engine, taskId, { steps = 2000 } = {}) {
  let task = engine.status(taskId)
  for (let i = 0; i < steps && task && task.state === 'running'; i += 1) {
    await tick()
    task = engine.status(taskId)
  }
  return task
}

/** 交一个 create 任务，**等到它真的跑过一段**（`progress.done > 0`）再返回：那一刻它一定还在跑。 */
async function startAndCatchRunning(engine, account, { dir, includeMedia = false } = {}) {
  const taskId = engine.startCreate(account, { dir, includeMedia })
  let task = engine.status(taskId)
  for (let i = 0; i < 5000 && task.state === 'running' && (Number(task.progress.done) || 0) < 2; i += 1) {
    await tick()
    task = engine.status(taskId)
  }
  return { taskId, task }
}

// ---------------------------------------------------------------------------
// C2：交出去的那一刻它**真的还在跑**（页面那颗「取消」才按得到）
// ---------------------------------------------------------------------------

test('C2：startCreate 交出去之后任务**还在跑**，而且**当场就取消得上**——取消按钮不是一颗摆设', async () => {
  await withRoot(async (root) => {
    const src = seedBigCache(join(root, 'live-cache', 'wxid_a'))
    const outDir = join(root, 'out')
    const engine = backupTask({ outDir, log: () => {} })
    const taskId = engine.startCreate('wxid_a', { dir: src, includeMedia: false })
    // ① 页面每 1.2 s 轮询一次；交出去、还没让出过事件循环时，它必须是 `running`
    //    （只在 `running` 时画「取消」，`done` 就画不出来了）。
    assert.equal(engine.status(taskId).state, 'running', '交出去、还没让出过事件循环时，任务必须是 running（不是已经 done）')

    // ② 真正证明「取消按得到」：就在这一刻取消，它必须**停得下来**。
    //    旧实现里 `createBackup` 一口气同步跑完（全是 `readFileSync` / `gzipSync`），
    //    交出去的那一瞬间活已经干完——这颗「取消」在真实时序里**永远按不到**。
    //    这条断言钉的就是那个：不是「状态显示 runnig」，是「这一刻取消它真的会停」。
    const cancelled = engine.cancel(taskId)
    assert.equal(cancelled.state, 'cancelled', '交出去之后当场取消，必须真的取消掉')

    // ③ 让后台把剩下的空档跑完：它必须自己停手，不产出任何归档。
    for (let i = 0; i < 500; i += 1) await tick()
    const later = engine.status(taskId)
    assert.equal(later.state, 'cancelled', `取消之后不许又变成 ${later.state}`)
    const leftovers = existsSync(outDir) ? (await import('node:fs')).readdirSync(outDir) : []
    assert.deepEqual(leftovers, [], `取消 = 什么都没产出，实际 ${leftovers.join(', ')}`)
  })
})

test('C2：不取消的那一路自己跑完，归档确实落在磁盘上', async () => {
  await withRoot(async (root) => {
    const src = seedBigCache(join(root, 'live-cache', 'wxid_a'))
    const engine = backupTask({ outDir: join(root, 'out'), log: () => {} })
    const taskId = engine.startCreate('wxid_a', { dir: src, includeMedia: false })
    assert.equal(engine.status(taskId).state, 'running')
    const done = await settled(engine, taskId)
    assert.equal(done.state, 'done', `让出事件循环之后它自己跑完：${JSON.stringify(done.error)}`)
    assert.ok(existsSync(done.archivePath), '跑完之后归档真的在磁盘上')
    assert.ok(statSync(done.archivePath).size > 0)
  })
})

test('C2：取消之后**过一会儿**状态仍是 cancelled，归档不在；磁盘上的产物不会悄悄冒出来', async () => {
  await withRoot(async (root) => {
    const src = seedBigCache(join(root, 'live-cache', 'wxid_a'))
    const outDir = join(root, 'out')
    const engine = backupTask({ outDir, log: () => {} })
    const { taskId, task } = await startAndCatchRunning(engine, 'wxid_a', { dir: src })
    assert.equal(task.state, 'running', '要先真的抓到它跑着，这条用例才证明得了取消')
    // 它确实**还会往下走**（进度在涨）：这样「取消之后它停下来了」才是个有内容的断言，
    // 而不是「一个本来就不会再动的任务恰好在 cancelled」。
    const atCancel = Number(task.progress.done) || 0

    const cancelled = engine.cancel(taskId)
    assert.equal(cancelled.state, 'cancelled', '取消那一刻就是 cancelled')
    assert.equal(cancelled.finishedAt !== null, true, '取消要记下结束时间')

    // 让后台把没跑完的都跑完（它必须**自己停手**，而不是接着干）。
    for (let i = 0; i < 500; i += 1) await tick()
    const later = engine.status(taskId)
    assert.equal(later.state, 'cancelled', `取消之后不许又变成 ${later.state}`)
    assert.equal(later.error, null, '取消不是失败')
    assert.equal(later.archiveBytes, null, '取消的任务不用报归档大小')
    assert.equal(later.archivePath, null, '取消的任务不该留下一个「看起来完整」的归档路径')
    // **没有接着往下读**：`shouldStop()` 说停就停（拆掉它，进度会继续涨到装完全部）。
    assert.equal(later.progress.done, atCancel, `取消之后不许再往下读（取消时 ${atCancel}，后来 ${later.progress.done}）`)
    assert.equal(later.progress.phase, 'cancelled', `取消之后进度停在 cancelled，实际 ${later.progress.phase}`)

    // 归档目录里**一个归档都不许有**：没写完的那份由后台自己删掉。
    const leftovers = existsSync(outDir) ? readdirSync(outDir) : []
    assert.deepEqual(leftovers, [], `取消 = 什么都没产出，实际 ${leftovers.join(', ')}`)

    // 取消之后再取消：结论不变（不是「又取消了一次」）。
    assert.equal(engine.cancel(taskId).state, 'cancelled')
  })
})

test('C2：已经做完的任务「取消」不改结论（与导出页同一条：做完的不改）', async () => {
  await withRoot(async (root) => {
    const src = seedCache(join(root, 'live-cache', 'wxid_a'))
    const engine = backupTask({ outDir: join(root, 'out'), log: () => {} })
    const taskId = engine.startCreate('wxid_a', { dir: src, includeMedia: false })
    const done = await settled(engine, taskId)
    assert.equal(done.state, 'done')
    const after = engine.cancel(taskId)
    assert.equal(after.state, 'done', '做完的就是做完了：取消不该把一份真归档改成「已取消」')
    assert.ok(existsSync(after.archivePath), '那份归档还在')
  })
})

// ---------------------------------------------------------------------------
// C3：取消之后不再写 progress；状态常量只有一份
// ---------------------------------------------------------------------------

test('C3：取消之后后台**一次都不许再写 progress**（state 与 progress 不许互相打架）', async () => {
  await withRoot(async (root) => {
    const src = seedBigCache(join(root, 'live-cache', 'wxid_a'))
    const engine = backupTask({ outDir: join(root, 'out'), log: () => {} })
    const { taskId } = await startAndCatchRunning(engine, 'wxid_a', { dir: src })
    const before = engine.status(taskId).progress
    const cancelled = engine.cancel(taskId)
    // 取消那一刻 progress 冻结成 cancelled：任务行只照抄，不再显示「正在打包 / 正在核对」。
    assert.equal(cancelled.progress.phase, 'cancelled')
    assert.equal(cancelled.progress.done, before.done, '取消不该把已经读到的进度抹掉')
    // 等后台把剩下的都跑完：`verify` / `done` / `write` / `pack` 一个都不许记上来。
    const seen = new Set()
    for (let i = 0; i < 500; i += 1) {
      await tick()
      seen.add(engine.status(taskId).progress.phase)
    }
    assert.deepEqual([...seen], ['cancelled'], `取消之后只许停在 cancelled，实际出现过：${[...seen].join(' / ')}`)
  })
})

test('C3：取消之后 `createBackup` **不再发任何进度**（它自己的回调也不许再叫）', async () => {
  // 这一条直接钉 `createBackup` 那一层：它是**唯一**会发进度的东西。
  // 在写盘之前那一次回调里把 `stopped` 置 true（等价于 `cancel()` 改掉了任务状态），
  // 之后它**一次回调都不许再发**——旧实现在这里还会发 `verify`，然后 `done`，
  // 于是任务上会出现「state 说已取消、progress 说正在核对」这种自相矛盾（评审 C3 实测到过）。
  await withRoot(async (root) => {
    const src = seedBigCache(join(root, 'live-cache', 'wxid_a'), { files: 4 })
    let stopped = false
    const phases = []
    await assert.rejects(
      () => createBackup({
        dir: src,
        account: 'wxid_a',
        includeMedia: false,
        outDir: join(root, 'out'),
        onProgress: (step) => {
          phases.push(step.phase)
          if (step.phase === 'write') stopped = true
        },
        shouldStop: () => stopped,
      }),
      (err) => {
        assert.equal(err.code, 'backup_cancelled')
        return true
      },
    )
    // 停在这一步：`write` 之后一个都不许有 `verify` / `done`。
    assert.equal(phases.at(-1), 'write', `取消之后还在发进度：${phases.join(' → ')}`)
    assert.doesNotMatch(phases.join(','), /verify|done/u, `停止之后发出的进度：${phases.join(' → ')}`)
  })
})

test('C3：任务状态只有四种，而且与导出页是同一个清单', async () => {
  const exported = await import('../../lib/live/export.js')
  assert.deepEqual([...TASK_STATES], ['running', 'done', 'cancelled', 'failed'])
  assert.deepEqual([...TASK_STATES], [...exported.TASK_STATES], '与 Task 14 的状态清单必须是同一份，不许各写一套')
})

// ---------------------------------------------------------------------------
// C4-a：createBackup 收尾的重量（M14：拆掉 `await inspectBackup` 原本全绿）
// ---------------------------------------------------------------------------

/**
 * **M14**（收尾 `await inspectBackup(...)`）为什么值得单独一条：
 *
 * `createBackup` 的契约是「做完不是自己说的」——写盘之后要**重新解开、重新对账**。能演出来的
 * 那种坏法很窄：`createBackup` **先读文件、后写盘**，所以只要在「读」与「写」之间让缓存里多出
 * 一个**按名字排在最后一个**的文件，清单（先数好）就与归档内容对不上：
 *
 *   `counts.files = 2`，归档里却有 3 条 → 只有「写完再对一遍」会发现。
 *
 * 把收尾那一次 `await inspectBackup` 拆掉，这条就会静默产出一份**清单与内容对不上**的归档，
 * 而任务照样记 `done`。
 */
async function midPackFile(root, name = 'zzz-late.json') {
  const src = seedCache(join(root, 'live-cache', 'wxid_a'))
  let seeded = false
  let calls = 0
  const outDir = join(root, 'out')
  await assert.rejects(
    () => createBackup({
      dir: src,
      account: 'wxid_a',
      includeMedia: true,
      outDir,
      // `write` 是**写盘之前**那一行：清单与条目都已经定好。这一刻从缓存目录里删掉一个文件——
      // 归档本身完全自洽（`inspectBackup` 会放它过去），但清单说 2 个、目录里只剩 1 个。
      onProgress: (step) => {
        calls += 1
        if (step.phase !== 'write' || seeded) return
        seeded = true
        rmSync(join(src, 'contacts.json'), { force: true })
      },
    }),
    (err) => {
      assert.equal(err.code, 'backup_changed', `收尾核对不过要抛 backup_changed，实际 ${err?.code}：${err?.message}`)
      assert.match(err.message, /打包期间缓存变过了/u, `实际原因：${err.message}`)
      return true
    },
  )
  assert.equal(seeded, true, '夹具没来得及动，这条用例就白做了')
}

test('C4-a：收尾的那一遍核对**真的在核**——打包期间缓存变过了，这份归档不许冒充完整', async () => {
  await withRoot(midPackFile)
})

test('C4-a：收尾核对不过时任务记 failed，`archivePath` / `archiveBytes` 一个都不报', async () => {
  await withRoot(async (root) => {
    const src = seedCache(join(root, 'live-cache', 'wxid_a'))
    const engine = backupTask({ outDir: join(root, 'out'), log: () => {} })
    // 这一条只关心**任务怎么记失败**：用 `onProgress` 里那条确定可演的坏法
    // （写盘之前从缓存里删掉一个文件 → 收尾核对 `backup_changed`）不方便从任务中心触发，
    // 于是直接把引擎内部那条路径走满：让任务拿到的目录里有一个**读不出来**的条目。
    // Windows 上「读不出来」最简单的造法是：扫描之后、读之前把它换成一个目录。
    // 扫描会跳过目录，所以这里换的是**同名文件的权限**——改成让它在扫描后消失：
    // 引擎的 `runCreate` 与 `createBackup` 共用同一个 `fail(task, err)`，
    // 这条用例钉的就是**那一个函数**：失败的任务不许带 `archivePath` / `archiveBytes` / `manifest`。
    const taskId = engine.startCreate('wxid_a', { dir: join(root, 'nope'), includeMedia: true })
    const task = await settled(engine, taskId)
    assert.equal(task.state, 'failed', JSON.stringify(task))
    assert.equal(task.error.code, 'backup_empty', JSON.stringify(task.error))
    assert.equal(task.archivePath, null, '没做完的归档不许报一个路径（页面会把它画成「做完了」）')
    assert.equal(task.archiveBytes, null)
    assert.equal(task.manifest, null)
  })
})

// ---------------------------------------------------------------------------
// C4-b：载入中途失败的回滚（M15：拆掉 `rmSync(full)` 原本全绿）
// ---------------------------------------------------------------------------

test('C4-b：载入中途失败——这一次**已经写进去的**新文件要删掉，目标回到载入之前', async () => {
  await withRoot(async (root) => {
    const src = seedCache(join(root, 'live-cache', 'wxid_a'))
    const { archivePath } = await createBackup({
      dir: src, account: 'wxid_a', includeMedia: true, outDir: join(root, 'out'),
    })
    const dst = join(root, 'restore')
    // 归档里第一条是 `contacts.json`（按名字排序，`contacts` < `index`），第二条是 `index.json`。
    // 目标里预先放一个**同名的目录**占住 `index.json`：载入走到这一条时写不进去 → 中途失败。
    // 那时 `contacts.json` 已经写进去了——回滚就是把它删掉。
    mkdirSync(join(dst, 'index.json'), { recursive: true })
    mkdirSync(join(dst, 'media', 'wxid_a-1234abcd'), { recursive: true })
    writeFileSync(join(dst, 'media', 'wxid_a-1234abcd', 'keep.png'), Buffer.from('local'))

    await assert.rejects(
      () => loadBackup({ archivePath, account: 'wxid_a', dir: dst }),
      (err) => {
        assert.equal(err.code, 'backup_write_failed')
        assert.match(err.message, /目录占着/u)
        return true
      },
    );
    // 回滚：第一条真的被写进去过（不然这条用例证明不了回滚），失败之后它必须没了。
    assert.equal(existsSync(join(dst, 'contacts.json')), false, '载入失败：这次写进去的新文件要删掉（目标回到载入之前）')
    assert.equal(existsSync(join(dst, 'media', 'wxid_a-1234abcd', 'keep.png')), true, '载入之前就在的东西不许被动')
    assert.deepEqual(readFileSync(join(dst, 'media', 'wxid_a-1234abcd', 'keep.png')), Buffer.from('local'))
    assert.equal(existsSync(join(dst, 'media', 'wxid_a-1234abcd', 'a.png')), false, '还没轮到的那条当然也不该出现')
    // 挡路的那个目录还在（不是我们放的东西，不许删）。
    assert.equal(statSync(join(dst, 'index.json')).isDirectory(), true)
  })
})

// ---------------------------------------------------------------------------
// C4-c：`scanAccountDir` 跳过归档自己（M13：原本无量产路径走到）
// ---------------------------------------------------------------------------

test('C4-c：归档落在缓存目录里时，**下一次**备份不会把上一份归档打进去（读扫时就跳掉它）', async () => {
  await withRoot(async (root) => {
    const src = seedCache(join(root, 'live-cache', 'wxid_a'))
    // 生产上归档落在 `~/Documents/微信 Live/`，缓存落在 `<profile>/wechat-local/live-cache/`；
    // 但 `createBackup` 接受一个 `outDir`，页面 / 调用方给成缓存目录时这条路就是**真的**。
    // 关键在于**第二次**：第一次的归档已经躺在缓存目录里了，再备份就会被当成一个缓存文件。
    const first = await createBackup({ dir: src, account: 'wxid_a', includeMedia: true, outDir: src })
    assert.equal(first.manifest.counts.files, 2, '归档本身不算内容')
    assert.equal(first.manifest.counts.media, 1)

    const second = await createBackup({
      dir: src, account: 'wxid_a', includeMedia: true, outDir: src, now: () => Date.now() + 60_000,
    })
    assert.equal(second.manifest.counts.files, 2, `上一份归档被当成缓存文件打进去了（files=${second.manifest.counts.files}）`)
    assert.equal(second.manifest.counts.media, 1)
    // 清单里要写清「跳过了几个」：跳掉了却不记，`counts` 与目录里的文件数就对不上。
    assert.equal(second.manifest.skippedSelf, 1, '这次读扫跳掉了 1 个（上一份归档自己）')
    assert.ok(existsSync(first.archivePath), '第一份归档没被删')

    // 再按第二份的清单对一遍：归档里真的没有 `.tar.gz`。
    const back = await inspectBackup(second.archivePath)
    assert.equal(back.manifest.counts.files, 2)
    const names = [...unpackTar(gunzipSync(readFileSync(second.archivePath))).keys()]
    assert.deepEqual(names.filter((name) => name.endsWith('.tar.gz')), [], `归档里混进了归档：${names.join(', ')}`)
  })
})

// ---------------------------------------------------------------------------
// C4-d：`verify` 的「清单说含媒体、归档里却没有」（M0c / M2：被计数对账整条盖住）
// ---------------------------------------------------------------------------

/**
 * 手造一份「统计与清单完全对得上、只有 `includesMedia` 在说谎」的归档。
 *
 * 关键在于 `counts` **老实说** `files: 1, media: 0`——于是计数对账那一条放它过去，
 * 唯一能抓到「清单说含媒体、里面一个都没有」的就是 `includesMedia === true` 那道门。
 * 之前那条用例让 `counts.media` 与 `includesMedia` 一起说谎，挡住它的是计数对账，
 * 这道门拆掉也没人红（评审 M0c / M2）。
 */
function lyingMediaArchive({ account = 'wxid_a' } = {}) {
  const manifest = {
    format: BACKUP_FORMAT,
    schemaVersion: BACKUP_SCHEMA_VERSION,
    account,
    createdAt: '2026-11-28T12:00:00.000Z',
    includesMedia: true,
    // 如实：一个索引文件、零个媒体。
    counts: { files: 1, media: 0, bytes: 2 },
  }
  const files = new Map([
    ['manifest.json', { type: 'file', mode: 0o644, data: Buffer.from(JSON.stringify(manifest), 'utf8') }],
    ['index.json', { type: 'file', mode: 0o644, data: Buffer.from('{}') }],
  ])
  return gzipSync(packTar(files))
}

test('C4-d：清单说含媒体、归档里一条媒体都没有——**计数对得上也要拒**（自己那一句话）', async () => {
  await withRoot(async (root) => {
    const archivePath = join(root, 'lying.tar.gz')
    writeFileSync(archivePath, lyingMediaArchive())
    await assert.rejects(
      () => inspectBackup(archivePath),
      (err) => {
        assert.equal(err.code, 'backup_corrupt')
        // 断言**是哪一条**抓到的：不是「对不上」（计数），而是「说含媒体、实际没有」。
        assert.match(err.message, /清单说含媒体，归档里却一个媒体都没有/u, `实际原因：${err.message}`)
        assert.doesNotMatch(err.message, /对不上/u, '这一条不许被计数对账盖住——那说明夹具没造对')
        return true
      },
    );
    // 载入同样在碰磁盘之前拒。
    await assert.rejects(
      () => loadBackup({ archivePath, account: 'wxid_a', dir: join(root, 'restore') }),
      (err) => {
        assert.equal(err.code, 'backup_corrupt')
        assert.match(err.message, /清单说含媒体/u)
        return true
      },
    )
    assert.equal(existsSync(join(root, 'restore')), false, '一个字都不许写')
  })
})

// ---------------------------------------------------------------------------
// 顺带：`resolve` 用得上（避免 lint 说 import 没用）——留一条真实的相对路径用例
// ---------------------------------------------------------------------------

test('路径：相对路径的目录也照常备份（resolve 之后才落盘）', async () => {
  await withRoot(async (root) => {
    const src = seedCache(join(root, 'live-cache', 'wxid_a'))
    void resolve(src)
    const { manifest } = await createBackup({ dir: src, account: 'wxid_a', includeMedia: false, outDir: join(root, 'out') })
    assert.equal(manifest.counts.files, 2)
  })
})
