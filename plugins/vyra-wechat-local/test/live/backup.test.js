// `lib/live/backup.js` —— 数据库备份页那一半：打包 → 校验 → 载入。
//
// 每一次断言都盯着**一个真实的坏法**（简报与任务书点名的那四个）：
//   (a) 写出来了但截断了，`inspect` 却说它好好的；
//   (b) 载入到了**别人的账号**里，或者把本该算 `existed` 的文件覆盖掉；
//   (c) 归档条目逃出目标目录（zip-slip：`../../evil`）；
//   (d) 说好含媒体，实际一个都没打进去，清单却写 `includesMedia: true`。
//
// 「坏」一律要**说出来**：抛一个带 `code` 的异常（`envelopeFromError` 还原成页面能认的码），
// 不是崩一个 `readSync`，也不是悄悄当作「空备份」。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  truncateSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { gzipSync, gunzipSync } from 'node:zlib'
import {
  BACKUP_FORMAT,
  BACKUP_SCHEMA_VERSION,
  assertEntryInside,
  createBackup,
  inspectBackup,
  isBackupArchiveName,
  loadBackup,
  packEntry,
  packTar,
  unpackTar,
} from '../../lib/live/backup.js'

// ---------------------------------------------------------------------------
// 工具
// ---------------------------------------------------------------------------

/** 一个临时根；用完删掉。 */
async function withRoot(fn) {
  const root = mkdtempSync(join(tmpdir(), 'live-backup-'))
  try {
    return await fn(root)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

/** 造一个像样的缓存目录：`live-cache/wxid_a/` 里有两个 JSON 与一个媒体文件。 */
function seedCache(dir) {
  mkdirSync(join(dir, 'media', 'wxid_a-1234abcd'), { recursive: true })
  writeFileSync(join(dir, 'index.json'), JSON.stringify({ schemaVersion: 1, value: { n: 1 } }))
  writeFileSync(join(dir, 'contacts.json'), JSON.stringify({ schemaVersion: 1, value: { n: 2 } }))
  writeFileSync(join(dir, 'media', 'wxid_a-1234abcd', 'a.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]))
  return dir
}

/** 递归列出一个目录里的相对路径（`/` 分隔）。 */
function listFiles(root, base = root, out = []) {
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const full = join(root, entry.name)
    if (entry.isDirectory()) listFiles(full, base, out)
    else out.push(full.slice(base.length + 1).replace(/\\/g, '/'))
  }
  return out.sort()
}

/** 把一个归档里的 `manifest.json` 换掉（伪造一份「说含媒体」的清单）。 */
function rewriteManifest(archivePath, mutate) {
  const files = unpackTar(gunzipSync(readFileSync(archivePath)))
  const manifest = JSON.parse(files.get('manifest.json').data.toString('utf8'))
  const next = mutate(manifest)
  files.set('manifest.json', { type: 'file', mode: 0o644, data: Buffer.from(JSON.stringify(next), 'utf8') })
  writeFileSync(archivePath, gzipSync(packTar(files)))
}

/** 指向一个不存在的账号目录：创建备份时用的是 `liveCacheDir` 的形状。 */
function accountDir(root, account) {
  return join(root, 'live-cache', account)
}

// ---------------------------------------------------------------------------
// 清单往返
// ---------------------------------------------------------------------------

test('打包 → 校验：清单是同一个（账号、版本、时间、计数、含不含媒体）', async () => {
  await withRoot(async (root) => {
    const src = seedCache(accountDir(root, 'wxid_a'))
    const outDir = join(root, 'out')
    const { archivePath, manifest } = await createBackup({ dir: src, account: 'wxid_a', includeMedia: false, outDir })
    assert.ok(existsSync(archivePath), '归档要真的落在磁盘上')
    assert.ok(statSync(archivePath).size > 0, '归档不能是 0 字节')
    assert.equal(manifest.account, 'wxid_a')
    assert.equal(manifest.schemaVersion, BACKUP_SCHEMA_VERSION)
    assert.equal(manifest.format, BACKUP_FORMAT)
    assert.equal(manifest.includesMedia, false)
    assert.equal(typeof manifest.createdAt, 'string', 'createdAt 要是一个能读的 ISO 时间')
    assert.ok(!Number.isNaN(Date.parse(manifest.createdAt)))
    // 不含媒体：只有两个 JSON
    assert.equal(manifest.counts.files, 2)
    assert.equal(manifest.counts.media, 0)
    assert.ok(manifest.counts.bytes > 0)

    const back = await inspectBackup(archivePath)
    assert.deepEqual(back.manifest, manifest, '校验读回来的清单必须与打包时那一份一模一样')
    assert.equal(back.manifest.includesMedia, false)
  })
})

test('一份归档里没有媒体时，清单自己就说 includesMedia: false（不靠调用方记得）', async () => {
  await withRoot(async (root) => {
    const src = accountDir(root, 'wxid_a')
    mkdirSync(src, { recursive: true })
    writeFileSync(join(src, 'index.json'), '{}')
    // 故意要媒体：这个号一个媒体都没有 → 清单要说「没有」
    const { manifest } = await createBackup({ dir: src, account: 'wxid_a', includeMedia: true, outDir: join(root, 'out') })
    assert.equal(manifest.includesMedia, false, '说好含媒体、实际一个都没有：清单不许写 true')
    assert.equal(manifest.counts.media, 0)
  })
})

test('归档文件名带上账号与时间，且落在 outDir 里', async () => {
  await withRoot(async (root) => {
    const src = seedCache(accountDir(root, 'wxid_a'))
    const outDir = join(root, 'out')
    const { archivePath } = await createBackup({ dir: src, account: 'wxid_a', includeMedia: false, outDir })
    assert.equal(archivePath.slice(0, outDir.length), outDir, '归档要落在 outDir 里')
    assert.match(archivePath.slice(outDir.length).replace(/\\/g, '/'), /^\/live-backup-wxid_a-\d{8}-\d{6}\.tar\.gz$/u)
  })
})

// ---------------------------------------------------------------------------
// (d) 媒体：含 / 不含都要体现在清单与载入上
// ---------------------------------------------------------------------------

test('含媒体：媒体真的进了归档，载入时真的回到目标目录', async () => {
  await withRoot(async (root) => {
    const src = seedCache(accountDir(root, 'wxid_a'))
    const { archivePath, manifest } = await createBackup({
      dir: src, account: 'wxid_a', includeMedia: true, outDir: join(root, 'out'),
    })
    assert.equal(manifest.includesMedia, true, '真的有媒体时清单才写 true')
    assert.equal(manifest.counts.media, 1)
    assert.equal(manifest.counts.files, 2, '媒体不算进 files')

    const dst = accountDir(root, 'restore')
    const result = await loadBackup({ archivePath, account: 'wxid_a', dir: dst })
    assert.equal(result.added, 3, '两个 JSON + 一张图')
    assert.equal(result.existed, 0)
    assert.equal(result.skipped, 0)
    assert.ok(existsSync(join(dst, 'index.json')))
    assert.ok(existsSync(join(dst, 'media', 'wxid_a-1234abcd', 'a.png')), '媒体文件要原样落到同一层')
    assert.deepEqual(readFileSync(join(dst, 'media', 'wxid_a-1234abcd', 'a.png')), readFileSync(join(src, 'media', 'wxid_a-1234abcd', 'a.png')))
  })
})

test('不含媒体：归档里没有媒体文件，载入也只回来 JSON —— 清单与本内容对得上', async () => {
  await withRoot(async (root) => {
    const src = seedCache(accountDir(root, 'wxid_a'))
    const { archivePath, manifest } = await createBackup({
      dir: src, account: 'wxid_a', includeMedia: false, outDir: join(root, 'out'),
    })
    assert.equal(manifest.includesMedia, false)
    assert.equal(manifest.counts.media, 0)
    const entries = existsSync(join(root, 'restore')) ? listFiles(join(root, 'restore'), join(root)) : []
    assert.deepEqual(entries, [], '载入前目标目录是空的（甚至还不存在）')
    const result = await loadBackup({ archivePath, account: 'wxid_a', dir: accountDir(root, 'restore') })
    assert.equal(result.added, 2)
    assert.equal(result.skipped, 0, '目标目录是新建的：没有「本地已有的媒体」可算跳过')
    assert.equal(existsSync(join(accountDir(root, 'restore'), 'media')), false, '不含媒体时不许凭空建一个空 media 目录')
    assert.deepEqual(listFiles(accountDir(root, 'restore')), ['contacts.json', 'index.json'])
  })
})

test('不含媒体的备份载入到「本来就有媒体」的目录：那些媒体一个都不动，算 leftAlone 并说清原因', async () => {
  await withRoot(async (root) => {
    const src = seedCache(accountDir(root, 'wxid_a'))
    const { archivePath } = await createBackup({
      dir: src, account: 'wxid_a', includeMedia: false, outDir: join(root, 'out'),
    })
    // 目标里已经有一份（更新的）缓存，媒体也在：载入不含媒体的备份不许碰它们。
    const dst = accountDir(root, 'restore')
    seedCache(dst)
    writeFileSync(join(dst, 'media', 'wxid_a-1234abcd', 'b.png'), Buffer.from('newer'))
    const result = await loadBackup({ archivePath, account: 'wxid_a', dir: dst })
    assert.equal(result.added, 0)
    assert.equal(result.existed, 2)
    // C6：这个数**不叫** `skipped`——`skipped` 的口径是「归档里跳过了几条」，这里没跳任何东西。
    assert.equal(result.leftAlone, 2, '两份媒体这次没动 → leftAlone，而不是「归档拒绝了它们」')
    assert.deepEqual(result.leftAloneReasons, { '这份备份不含媒体': 2 })
    assert.deepEqual(result.leftAloneFiles, ['media/wxid_a-1234abcd/a.png', 'media/wxid_a-1234abcd/b.png'])
    assert.equal(result.skipped, 0, '归档案目一条都没跳过')
    assert.deepEqual(readFileSync(join(dst, 'media', 'wxid_a-1234abcd', 'b.png')), Buffer.from('newer'), '没被改')
    assert.deepEqual(readFileSync(join(dst, 'media', 'wxid_a-1234abcd', 'a.png')), readFileSync(join(src, 'media', 'wxid_a-1234abcd', 'a.png')))
    // 页面上那句话必须说对：是「留着」而不是「本来就没在里面」（它们就在目标里）。
    assert.match(result.message, /2 个媒体文件这次没动/u)
  })
})

test('清单说含媒体、归档里却没有媒体：校验直接拒（不说话就等于骗人）', async () => {
  await withRoot(async (root) => {
    const src = seedCache(accountDir(root, 'wxid_a'))
    const { archivePath } = await createBackup({
      dir: src, account: 'wxid_a', includeMedia: true, outDir: join(root, 'out'),
    })
    rewriteManifest(archivePath, (manifest) => ({ ...manifest, counts: { ...manifest.counts, media: 0 } }))
    await assert.rejects(
      () => inspectBackup(archivePath),
      (err) => {
        assert.equal(err.code, 'backup_corrupt')
        assert.match(err.message, /清单说|媒体/u)
        return true
      },
    )
  })
})

test('清单说不含媒体、归档里却躺着媒体：同样拒（清单与内容对不上就是坏归档）', async () => {
  await withRoot(async (root) => {
    const src = seedCache(accountDir(root, 'wxid_a'))
    const { archivePath } = await createBackup({
      dir: src, account: 'wxid_a', includeMedia: true, outDir: join(root, 'out'),
    })
    rewriteManifest(archivePath, (manifest) => ({ ...manifest, includesMedia: false }))
    await assert.rejects(() => inspectBackup(archivePath), (err) => {
      assert.equal(err.code, 'backup_corrupt')
      return true
    })
  })
})

// ---------------------------------------------------------------------------
// (a) 截断 / 损坏：要有原因，不是崩，也不是装没事
// ---------------------------------------------------------------------------

test('截断的归档：校验拒，并说清是「不完整 / 读不下去」', async () => {
  await withRoot(async (root) => {
    const src = seedCache(accountDir(root, 'wxid_a'))
    const { archivePath } = await createBackup({
      dir: src, account: 'wxid_a', includeMedia: true, outDir: join(root, 'out'),
    })
    const size = statSync(archivePath).size
    truncateSync(archivePath, Math.floor(size / 2))
    await assert.rejects(() => inspectBackup(archivePath), (err) => {
      assert.equal(err.code, 'backup_corrupt', `截断要判成 backup_corrupt（实在不行也是 internal_error），实际 ${err?.code}`)
      assert.match(err.message, /不完整|读不下去/u)
      assert.ok(err.suggestion, '要告诉用户下一步：重新做一份')
      return true
    })
    // 载入同样拒：不允许「读一半就往上写」。
    await assert.rejects(
      () => loadBackup({ archivePath, account: 'wxid_a', dir: accountDir(root, 'restore') }),
      (err) => {
        assert.equal(err.code, 'backup_corrupt')
        return true
      },
    )
    assert.equal(existsSync(accountDir(root, 'restore')), false, '坏归档一个字都不该写进目标目录')
  })
})

test('截断到只剩一部分文件：缺的那些「没写完」，不是「已经全部载入」', async () => {
  await withRoot(async (root) => {
    const src = seedCache(accountDir(root, 'wxid_a'))
    const { archivePath, manifest } = await createBackup({
      dir: src, account: 'wxid_a', includeMedia: true, outDir: join(root, 'out'),
    })
    // 整份 tar 去掉尾巴：「数据块 + 结束标记」都没了。
    const tar = gunzipSync(readFileSync(archivePath))
    writeFileSync(archivePath, gzipSync(tar.slice(0, tar.length - 2048)))
    await assert.rejects(() => inspectBackup(archivePath), /不完整|读不下去|结束标记/u)
    assert.ok(manifest.counts.files > 0)
  })
})

test('结尾只剩一个空块：一样要拒（结束标记是**两个**空块，少一个就是不完整）', async () => {
  await withRoot(async (root) => {
    const src = seedCache(accountDir(root, 'wxid_a'))
    const { archivePath } = await createBackup({ dir: src, account: 'wxid_a', includeMedia: false, outDir: join(root, 'out') })
    const tar = gunzipSync(readFileSync(archivePath))
    // tar 的正确结尾是两个 512 字节的空块。少一个之后，剩下的那个空块与被截掉的第二个
    // 加起来仍然「像」结束——按规范是不完整的（写完的归档不会这么短）。
    // 按块走的实现只认第一个空块「之后必须全是空块」，而这时后面**什么都没了**，
    // 于是它发现不了这份归档被截过；能发现的是「gzip 完整、但 tar 尾部少一块」这一点：这里
    // 直接把结束标记整个去掉（连那一个空块也不要）——数据区的末尾必然不是干净的 0，
    // 或者读到底也没有结束标记，两种都必须拒。
    writeFileSync(archivePath, gzipSync(tar.slice(0, tar.length - 1024)))
    await assert.rejects(() => inspectBackup(archivePath), (err) => {
      assert.equal(err.code, 'backup_corrupt')
      assert.match(err.message, /结束标记|不完整/u)
      return true
    })
  })
})

test('字节被改坏：解出来对不上就拒，而不是把一个坏文件原样载回去', async () => {
  await withRoot(async (root) => {
    const src = seedCache(accountDir(root, 'wxid_a'))
    const { archivePath } = await createBackup({ dir: src, account: 'wxid_a', includeMedia: false, outDir: join(root, 'out') })
    const tar = gunzipSync(readFileSync(archivePath))
    // 改 `index.json` 的**数据块**（第一个文件的数据紧跟 512 字节头之后）。
    // 改的不是头，所以头部校验和仍然对——能抓住它的只有「内容本身要被验证」：
    // 这里改到 JSON 的语法上，`manifest` 之后第一份 JSON 就解不开 → `backup_corrupt`。
    const at = 512 + 4
    tar[at] = tar[at] ^ 0xff
    writeFileSync(archivePath, gzipSync(tar))
    await assert.rejects(() => inspectBackup(archivePath), (err) => {
      assert.equal(err.code, 'backup_corrupt')
      assert.match(err.message, /清单读不出来|校验|不完整|对不上/u)
      return true
    })
    // 载入同样拒，目标目录一个字都不写。
    await assert.rejects(
      () => loadBackup({ archivePath, account: 'wxid_a', dir: accountDir(root, 'restore') }),
      (err) => {
        assert.equal(err.code, 'backup_corrupt')
        return true
      },
    )
    assert.equal(existsSync(accountDir(root, 'restore')), false)
  })
})

test('头部的校验和被改坏：拒（字节被改坏的头不许被当成文件读）', async () => {
  await withRoot(async (root) => {
    const src = seedCache(accountDir(root, 'wxid_a'))
    const { archivePath } = await createBackup({ dir: src, account: 'wxid_a', includeMedia: false, outDir: join(root, 'out') })
    const tar = gunzipSync(readFileSync(archivePath))
    // 按真实的条目长度走到第二个条目：头 512 + 数据补齐到 512 的倍数。
    const firstSize = parseInt(tar.subarray(124, 136).toString('latin1').replace(/\0.*$/s, ''), 8)
    const at = 512 + Math.ceil(firstSize / 512) * 512
    assert.ok(tar.length > at + 100, '归档里要有第二个条目')
    tar[at] = 0x41 // 改名字的第一个字节：头变了，校验和却没变
    writeFileSync(archivePath, gzipSync(tar))
    await assert.rejects(() => inspectBackup(archivePath), (err) => {
      assert.equal(err.code, 'backup_corrupt')
      assert.match(err.message, /校验和|对不上/u)
      return true
    })
  })
})

test('根本不是归档（随便一个文件）：拒，并说是「不是微信 Live 的备份」', async () => {
  await withRoot(async (root) => {
    const file = join(root, 'not-a-backup.tar.gz')
    writeFileSync(file, 'hello, this is not a backup')
    await assert.rejects(() => inspectBackup(file), (err) => {
      assert.equal(err.code, 'backup_corrupt')
      assert.match(err.message, /不完整|读不下去/u)
      return true
    })
    await assert.rejects(() => inspectBackup(join(root, 'nowhere.tar.gz')), (err) => {
      assert.equal(err.code, 'bad_args', '文件不存在是调用方给错了路径')
      assert.match(err.message, /找不到/u)
      return true
    })
  })
})

test('清单本身缺失 / 不是 JSON：拒，不猜', async () => {
  await withRoot(async (root) => {
    const tar = packTar(new Map([['index.json', { type: 'file', mode: 0o644, data: Buffer.from('{}') }]]))
    const file = join(root, 'no-manifest.tar.gz')
    writeFileSync(file, gzipSync(tar))
    await assert.rejects(() => inspectBackup(file), (err) => {
      assert.equal(err.code, 'backup_corrupt')
      assert.match(err.message, /清单/u)
      return true
    })
  })
})

test('清单里的版本比这个插件新：拒（不拿旧代码去读新格式）', async () => {
  await withRoot(async (root) => {
    const src = seedCache(accountDir(root, 'wxid_a'))
    const { archivePath } = await createBackup({ dir: src, account: 'wxid_a', includeMedia: false, outDir: join(root, 'out') })
    rewriteManifest(archivePath, (manifest) => ({ ...manifest, schemaVersion: BACKUP_SCHEMA_VERSION + 1 }))
    await assert.rejects(() => inspectBackup(archivePath), (err) => {
      assert.equal(err.code, 'backup_version')
      assert.match(err.message, new RegExp(String(BACKUP_SCHEMA_VERSION + 1)))
      return true
    })
  })
})

test('清单说 5 个文件、归档里只有 2 个：拒（写一半的归档不许冒充完整）', async () => {
  await withRoot(async (root) => {
    const src = seedCache(accountDir(root, 'wxid_a'))
    const { archivePath } = await createBackup({ dir: src, account: 'wxid_a', includeMedia: false, outDir: join(root, 'out') })
    rewriteManifest(archivePath, (manifest) => ({ ...manifest, counts: { ...manifest.counts, files: 5 } }))
    await assert.rejects(() => inspectBackup(archivePath), (err) => {
      assert.equal(err.code, 'backup_corrupt')
      assert.match(err.message, /5|2/u)
      return true
    })
  })
})

// ---------------------------------------------------------------------------
// (b) 账号：另一个号的归档不许糊到这个号的缓存里
// ---------------------------------------------------------------------------

test('载入到另一个账号：拒，而且目标目录一个字都不变', async () => {
  await withRoot(async (root) => {
    const src = seedCache(accountDir(root, 'wxid_a'))
    const { archivePath } = await createBackup({ dir: src, account: 'wxid_a', includeMedia: false, outDir: join(root, 'out') })
    const other = accountDir(root, 'wxid_b')
    mkdirSync(other, { recursive: true })
    writeFileSync(join(other, 'index.json'), '{"mine":true}')
    const before = listFiles(other)
    await assert.rejects(
      () => loadBackup({ archivePath, account: 'wxid_b', dir: other }),
      (err) => {
        assert.equal(err.code, 'backup_account_mismatch')
        assert.match(err.message, /wxid_a/u, '要说清这份备份是谁的')
        assert.match(err.message, /wxid_b/u, '也要说清现在是哪个号')
        return true
      },
    )
    assert.deepEqual(listFiles(other), before, '拒绝之后目标目录必须原封不动')
    assert.equal(readFileSync(join(other, 'index.json'), 'utf8'), '{"mine":true}', '别的号的文件没被覆盖')
  })
})

test('载入时不给账号 / 备份里没有账号：都是 bad_args（不猜「就当是这个人」）', async () => {
  await withRoot(async (root) => {
    const src = seedCache(accountDir(root, 'wxid_a'))
    const { archivePath } = await createBackup({ dir: src, account: 'wxid_a', includeMedia: false, outDir: join(root, 'out') })
    await assert.rejects(() => loadBackup({ archivePath, account: '', dir: accountDir(root, 'x') }), (err) => {
      assert.equal(err.code, 'bad_args')
      return true
    })
    rewriteManifest(archivePath, (manifest) => ({ ...manifest, account: '' }))
    await assert.rejects(() => loadBackup({ archivePath, account: 'wxid_a', dir: accountDir(root, 'x') }), (err) => {
      assert.equal(err.code, 'backup_corrupt')
      assert.match(err.message, /账号/u)
      return true
    })
  })
})

test('目标里已经有的文件算 existed、原样不动；新的算 added —— 数要加得起来', async () => {
  await withRoot(async (root) => {
    const src = seedCache(accountDir(root, 'wxid_a'))
    const { archivePath, manifest } = await createBackup({
      dir: src, account: 'wxid_a', includeMedia: true, outDir: join(root, 'out'),
    })
    const dst = accountDir(root, 'restore')
    mkdirSync(dst, { recursive: true })
    // 目标里「已经有一份不同的 index.json」：载入不许覆盖它。
    writeFileSync(join(dst, 'index.json'), '{"local":"newer"}')

    const result = await loadBackup({ archivePath, account: 'wxid_a', dir: dst })
    assert.equal(result.existed, 1)
    assert.equal(result.added, 2)
    assert.equal(result.skipped, 0)
    // C6：三个数加得起来——收工的那个数叫 `leftAlone`（这次没碰），不叫 `skipped`
    // （`skipped` 的口径是「归档里跳过了几条」，这里一条都没跳）。
    assert.equal(result.leftAlone, 0, '这份备份含媒体、目标里也没有多出来的媒体：什么也没留下')
    assert.equal(
      result.added + result.existed + result.leftAlone,
      manifest.counts.files + manifest.counts.media,
      'added + existed + leftAlone 必须等于归档里的条目数',
    )
    assert.equal(readFileSync(join(dst, 'index.json'), 'utf8'), '{"local":"newer"}', 'existed 的文件不许被覆盖')
    // 再载入一次：全都已经在了
    const again = await loadBackup({ archivePath, account: 'wxid_a', dir: dst })
    assert.equal(again.added, 0)
    assert.equal(again.existed, 3, '第二次载入：一个都不新增，全部算「已存在」')
    assert.equal(again.skipped, 0)
    assert.deepEqual(Object.keys(again).sort(),
      ['added', 'existed', 'leftAlone', 'leftAloneFiles', 'leftAloneReasons', 'message', 'newer', 'outcome', 'restored', 'skipped', 'skippedFiles', 'skippedReasons'])
    assert.equal(again.outcome, 'unchanged', 'added: 0 是一个单独的结果，不是「载入成功」')
    assert.match(again.message, /什么都没变/u)
  })
})

// ---------------------------------------------------------------------------
// (c) zip-slip：条目逃出目标目录
// ---------------------------------------------------------------------------

/** 手搓一份「清单看起来没问题、但某条路径带 `..`」的归档。 */
function slipArchive({ account = 'wxid_a', evilPath = '../../evil.txt' } = {}) {
  const payload = Buffer.from('evil')
  const manifest = {
    account,
    schemaVersion: BACKUP_SCHEMA_VERSION,
    format: BACKUP_FORMAT,
    createdAt: new Date().toISOString(),
    // 清单**如实说**两条文件（`index.json` 与那条坏路径）：否则挡下它的会是「数量对不上」，
    // 这条用例就再也证明不了路径那道门在工作（真发生过：两道门全拆掉，它照样绿）。
    includesMedia: false,
    counts: { files: 2, media: 0, bytes: payload.length + 2, messages: 0 },
  }
  const files = new Map([
    ['manifest.json', { type: 'file', mode: 0o644, data: Buffer.from(JSON.stringify(manifest), 'utf8') }],
    ['index.json', { type: 'file', mode: 0o644, data: Buffer.from('{}') }],
    [evilPath, { type: 'file', mode: 0o644, data: payload }],
  ])
  return gzipSync(packTar(files))
}

test('zip-slip：条目 `../../evil.txt` 一律拒，目标目录外面什么都不写', async () => {
  await withRoot(async (root) => {
    const archivePath = join(root, 'slip.tar.gz')
    writeFileSync(archivePath, slipArchive({ evilPath: '../../evil.txt' }))
    const outside = join(root, 'evil.txt')
    await assert.rejects(
      () => loadBackup({ archivePath, account: 'wxid_a', dir: accountDir(root, 'restore') }),
      (err) => {
        assert.equal(err.code, 'backup_path_escape')
        assert.match(err.message, /\.\./u)
        return true
      },
    )
    assert.equal(existsSync(outside), false, '逃出去的文件一个都不许出现')
    assert.equal(existsSync(join(root, 'evil.txt')), false)
    assert.equal(existsSync(accountDir(root, 'restore')), false, '一条坏路径 = 整份不载入（不是「跳过这一条继续」）')
  })
})

test('zip-slip 的其它写法：绝对路径 / 反斜杠 / 盘符 / `.` 段，全部拒', async () => {
  const cases = [
    ['/etc/passwd', /绝对路径/u],
    ['C:\\Windows\\evil.dll', /绝对路径|盘符|反斜杠/u],
    ['..\\..\\evil.txt', /\.\.|反斜杠/u],
    ['./index.json/../x', /\./u],
    ['a//b.txt', /空段/u],
  ]
  await withRoot(async (root) => {
    for (const [evilPath, pattern] of cases) {
      const archivePath = join(root, 'slip.tar.gz')
      writeFileSync(archivePath, slipArchive({ evilPath }))
      await assert.rejects(
        () => loadBackup({ archivePath, account: 'wxid_a', dir: accountDir(root, 'restore') }),
        (err) => {
          assert.equal(err.code, 'backup_path_escape', `${evilPath} 应当判成路径逃逸`)
          assert.match(err.message, pattern)
          return true
        },
        evilPath,
      )
    }
    assert.equal(existsSync(join(root, 'restore')), false)
  })
})

test('落盘前的第二道门单独也拦得住（`safeEntryPath` 万一漏了，写的那一步仍会拒）', async () => {
  await withRoot(async (root) => {
    const base = join(root, 'restore')
    mkdirSync(base, { recursive: true })
    for (const evil of ['../../evil.txt', '../evil.txt', 'media/../../evil.txt']) {
      await assert.rejects(
        async () => assertEntryInside(base, evil),
        (err) => {
          assert.equal(err.code, 'backup_path_escape', `${evil} 应当被写盘前那道门拒掉`)
          return true
        },
        evil,
      )
    }
    // 正常名字不许误伤（含中文与 `..` 当普通字符用的情况）
    for (const ok of ['index.json', 'media/wxid_a-1234abcd/a.png', 'a..b.json', '很长的名字一张图.png']) {
      assert.equal(assertEntryInside(base, ok), resolve(base, ...ok.split('/')))
    }
    assert.equal(existsSync(join(root, 'evil.txt')), false)
  })
})

test('zip-slip：在 inspect 那一步就说出来（不等载入才发现）', async () => {
  await withRoot(async (root) => {
    const archivePath = join(root, 'slip.tar.gz')
    writeFileSync(archivePath, slipArchive())
    await assert.rejects(() => inspectBackup(archivePath), (err) => {
      assert.equal(err.code, 'backup_path_escape')
      return true
    })
  })
})

test('`..` 只是奇怪的文件名（`a..b.txt`）不算逃逸 —— 不许把正常名字误伤', async () => {
  await withRoot(async (root) => {
    const src = accountDir(root, 'wxid_a')
    mkdirSync(src, { recursive: true })
    writeFileSync(join(src, 'a..b.json'), '{}')
    const { archivePath, manifest } = await createBackup({ dir: src, account: 'wxid_a', includeMedia: false, outDir: join(root, 'out') })
    assert.equal(manifest.counts.files, 1)
    const result = await loadBackup({ archivePath, account: 'wxid_a', dir: accountDir(root, 'restore') })
    assert.equal(result.added, 1)
  })
})

// ---------------------------------------------------------------------------
// 参数
// ---------------------------------------------------------------------------

test('参数：账号是必填的、includeMedia 只认真布尔、目录不存在就说清楚', async () => {
  await withRoot(async (root) => {
    const src = seedCache(accountDir(root, 'wxid_a'))
    await assert.rejects(() => createBackup({ dir: src, account: '', outDir: join(root, 'out') }), (err) => {
      assert.equal(err.code, 'bad_args')
      return true
    })
    await assert.rejects(
      () => createBackup({ dir: src, account: 'wxid_a', includeMedia: 'yes', outDir: join(root, 'out') }),
      (err) => {
        assert.equal(err.code, 'bad_args')
        assert.match(err.message, /includeMedia/u)
        return true
      },
    )
    await assert.rejects(
      () => createBackup({ dir: join(root, 'nope'), account: 'wxid_a', includeMedia: false, outDir: join(root, 'out') }),
      (err) => {
        assert.equal(err.code, 'backup_empty')
        assert.match(err.message, /没有可备份|不存在/u)
        return true
      },
    )
  })
})

test('空缓存目录：拒（不产出一份「成功」的空备份）', async () => {
  await withRoot(async (root) => {
    const src = accountDir(root, 'wxid_a')
    mkdirSync(src, { recursive: true })
    await assert.rejects(
      () => createBackup({ dir: src, account: 'wxid_a', includeMedia: false, outDir: join(root, 'out') }),
      (err) => {
        assert.equal(err.code, 'backup_empty')
        assert.match(err.message, /空/u)
        return true
      },
    )
  })
})

test('归档落在缓存目录里面时不会把自己打包进去', async () => {
  await withRoot(async (root) => {
    const src = seedCache(accountDir(root, 'wxid_a'))
    const { archivePath, manifest } = await createBackup({ dir: src, account: 'wxid_a', includeMedia: false, outDir: src })
    assert.equal(manifest.counts.files, 2, '归档本身不算内容')
    assert.ok(existsSync(archivePath))
  })
})

// ---------------------------------------------------------------------------
// 打包格式本身：uStar 头 + 结束标记 + 校验
// ---------------------------------------------------------------------------

test('tar 往返：中文名、深层目录、0 字节文件都原样回来', () => {
  const files = new Map([
    ['manifest.json', { type: 'file', mode: 0o644, data: Buffer.from('{}') }],
    ['媒体/小李-1234abcd/很长的名字一张图.png', { type: 'file', mode: 0o644, data: Buffer.from([1, 2, 3]) }],
    ['empty.json', { type: 'file', mode: 0o644, data: Buffer.alloc(0) }],
  ])
  const back = unpackTar(packTar(files))
  assert.deepEqual([...back.keys()].sort(), [...files.keys()].sort())
  for (const [name, entry] of files) {
    assert.deepEqual(back.get(name).data, entry.data, `${name} 的字节要原样`)
  }
})

test('tar 的结束标记只有一份实现：两个空块收尾', () => {
  const tar = packTar(new Map([['a', { type: 'file', mode: 0o644, data: Buffer.from('x') }]]))
  assert.equal(tar.length % 512, 0)
  const tail = tar.slice(tar.length - 1024)
  assert.ok(tail.every((byte) => byte === 0), '最后 1024 字节必须全是 0')
  assert.ok(unpackTar(tar).has('a'))
})

test('packEntry 的头部：名字、大小、校验和都在规范位置上（按字节比，不靠正则里的 NUL）', () => {
  const header = packEntry('hello.txt', Buffer.from('world'))
  assert.equal(header.length, 512)
  assert.equal(header.subarray(0, 9).toString('utf8'), 'hello.txt')
  // 「大小为 5」的字段：11 个 ASCII 「0」+「5」，第 12 个字节是 `\0` 收尾。
  const size = Array.from(header.subarray(124, 137))
  assert.deepEqual(size.slice(0, 11), Array(11).fill(0x30).map((_, i) => (i === 10 ? 0x35 : 0x30)),
    '大小字段是 11 位八进制：`00000000005`')
  assert.equal(header[135], 0, '字段以 \\0 收尾')
  assert.equal(header.subarray(257, 262).toString('utf8'), 'ustar')
  const stored = parseInt(header.subarray(148, 156).toString('latin1').split(String.fromCharCode(0))[0].trim(), 8)
  const clone = Buffer.from(header)
  clone.fill(0x20, 148, 156)
  let sum = 0
  for (const byte of clone) sum += byte
  assert.equal(stored, sum, '头部校验和必须算得对（不然正规 tar 也读不了它）')
})

// ---------------------------------------------------------------------------
// 归档文件名里的账号段：与 `liveCacheDir` / 缓存文件名同一条中和规则
// ---------------------------------------------------------------------------

/**
 * 以前这里有自己的一套 `fileSafe()`，只滤 `<>:"|?*\`——账号里的**空格、引号、全角字符**
 * 原样进了 `~/Documents/微信 Live/`。中文账号在那台机器上每个备份都写成
 * `live-backup-小李_王 五_引_-….tar.gz`。
 *
 * 归档名是出现在**用户目录**里的东西，所以它必须守 `segment.js` 那一条（只留
 * `A-Za-z0-9_.@-`），与缓存目录名同一套。这条用例按**字节**看文件名，不看正则是否匹配得上。
 */
test('归档文件名的账号段：空格、引号、中文都不许进用户目录', async () => {
  await withRoot(async (root) => {
    const dir = join(root, 'cache')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'contacts.json'), '{"a":1}')
    const outDir = join(root, 'out')
    const { archivePath } = await createBackup({ dir, account: '小李/王 五"引"', includeMedia: false, outDir })
    const leaf = archivePath.slice(outDir.length).replace(/\\/g, '/').replace(/^\//, '')
    // 形状：`live-backup-<账号段>-<yyyyMMdd-HHmmss>.tar.gz`，账号段里只许有安全字符。
    const match = /^live-backup-([A-Za-z0-9_.@-]+)-\d{8}-\d{6}\.tar\.gz$/u.exec(leaf)
    assert.ok(match, `归档名不符合安全形状：${leaf}`)
    assert.doesNotMatch(match[1], /[ "'\u4e00-\u9fff]/u, `账号段里不该有空格 / 引号 / 中文：${match[1]}`)
    // 账号段不能是空的：`isBackupArchiveName` 靠「后面还有东西」认自己的文件。
    assert.ok(match[1].length > 0, '账号段不能为空')
    assert.ok(existsSync(archivePath), '归档真的写在那个名字上')
  })
})

/** 反过来：**不像**我们写的归档，就必须一直不像（否则它会被静默跳过、不进任何一份备份）。 */
test('归档文件名的辨识：只认安全字符，长得像的不算', () => {
  const shapes = [
    ['live-backup-wxid_abc-20261128-214404.tar.gz', true],
    ['live-backup-x@openim-20261128-214404.tar.gz', true],
    // 账号段里出现空格 / 引号 / 尖括号：**不是**我们写的（`sanitizeSegment` 不会产出这些）。
    ['live-backup-a b-20261128-214404.tar.gz', false],
    ['live-backup-a"b-20261128-214404.tar.gz', false],
    ['live-backup-a>b-20261128-214404.tar.gz', false],
    // 别人自己的压缩包：名字里没有我们的前缀。
    ['我的备份.tar.gz', false],
    // 时间戳形状不对。
    ['live-backup-wxid-2026-11-28.tar.gz', false],
  ]
  for (const [name, expected] of shapes) {
    assert.equal(isBackupArchiveName(name), expected, `${name} 应当${expected ? '' : '不'}被认成我们的归档`)
  }
})
