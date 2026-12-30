// 备份的按类资源选择、内容统计与目录清单。
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { backupCatalog, backupTask, createBackup, inspectBackup, loadBackup, resourceKindOf } from '../../lib/live/backup.js'

/** 用临时目录跑一段。 */
async function withRoot(run) {
  const root = mkdtempSync(join(tmpdir(), 'wl-backup-contents-'))
  try {
    await run(root)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

/** 准备一个带缓存表和三类资源的账号目录。 */
function seed(root) {
  const dir = join(root, 'cache')
  const media = join(dir, 'media', 't-1234abcd')
  mkdirSync(media, { recursive: true })
  const cache = (value) => JSON.stringify({ schemaVersion: 1, savedAt: 1, value })
  writeFileSync(join(dir, 'contacts.json'), cache({ contacts: [{}, {}, {}], counts: { friend: 3 } }))
  writeFileSync(join(dir, 'analytics.json'), cache({ excluded: [], stats: { total: 9 } }))
  writeFileSync(join(dir, 'broken.json'), '{')
  writeFileSync(join(media, 't-1-1-image.bin'), 'a')
  writeFileSync(join(media, 't-2-1-video.mp4'), 'b')
  writeFileSync(join(media, 'note.pdf'), 'c')
  return dir
}

test('资源按缓存键和扩展名分类', () => {
  assert.equal(resourceKindOf('media/x/a-1-2-image.bin'), 'images')
  assert.equal(resourceKindOf('media/x/a.png'), 'images')
  assert.equal(resourceKindOf('media/x/a.mp4'), 'videos')
  assert.equal(resourceKindOf('media/x/a.pdf'), 'files')
})

test('inspect 从实际条目算出表、记录和资源', async () => {
  await withRoot(async (root) => {
    const dir = seed(root)
    const { archivePath, manifest } = await createBackup({ dir, account: 'wxid_a', includeMedia: { images: true }, outDir: join(root, 'out') })
    assert.equal(manifest.counts.media, 1)
    assert.deepEqual(manifest.resourceKinds, ['images'])
    const { contents } = await inspectBackup(archivePath)
    assert.equal(contents.stores, 1)
    assert.equal(contents.tables, 3)
    assert.equal(contents.records, 4)
    assert.equal(contents.uncounted, 1)
    assert.deepEqual(contents.resources, { images: 1, videos: 0, files: 0, total: 1 })

    const loaded = await loadBackup({ archivePath, account: 'wxid_a', dir })
    assert.equal(loaded.leftAlone, 2, '没选的两类媒体算没动')
  })
})

test('不合法的按类选择被拒', async () => {
  await withRoot(async (root) => {
    const dir = seed(root)
    for (const includeMedia of [{}, { images: 'yes' }, { other: true }, [true], null]) {
      await assert.rejects(createBackup({ dir, account: 'wxid_a', includeMedia }), { code: 'bad_args' })
    }
  })
})

test('任务带上内容统计和数据源', async () => {
  await withRoot(async (root) => {
    const dir = seed(root)
    const engine = backupTask({ outDir: join(root, 'out') })
    const id = engine.startCreate('wxid_a', { dir, includeMedia: { videos: true, files: true } })
    let task = engine.status(id)
    while (task.state === 'running') {
      await new Promise((done) => setTimeout(done, 5))
      task = engine.status(id)
    }
    assert.equal(task.state, 'done')
    assert.deepEqual(task.resourceKinds, ['videos', 'files'])
    assert.equal(task.sourceDir, dir)
    assert.deepEqual(task.contents.resources, { images: 0, videos: 1, files: 1, total: 2 })
  })
})

test('目录清单只列这个账号的备份', async () => {
  await withRoot(async (root) => {
    for (const name of [
      'live-backup-wxid_a-20261101-100000.tar.gz',
      'live-backup-wxid_a-20261102-100000.tar.gz',
      'live-backup-wxid_a-b-20261103-100000.tar.gz',
      'other.tar.gz',
    ]) writeFileSync(join(root, name), 'x')
    const catalog = backupCatalog('wxid_a', { outDir: root })
    assert.deepEqual(catalog.archives.map((item) => item.name), [
      'live-backup-wxid_a-20261102-100000.tar.gz',
      'live-backup-wxid_a-20261101-100000.tar.gz',
    ])
    assert.ok(catalog.sourceDir.endsWith('wxid_a'))
    assert.deepEqual(backupCatalog('wxid_a', { outDir: join(root, 'none') }).archives, [])
  })
})
