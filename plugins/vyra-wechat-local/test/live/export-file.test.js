// `lib/live/export-file.js` —— 长图落盘的规则。
//
// 这一层只回答两个问题：**落在哪**、**叫什么**。两个都不信调用方：
//   - 目录永远由 `paths.js` 的 `liveExportRoot()` 决定（暂定值，Task 14 改成
//     `~/Documents/微信 Live/`）——这里**验**最后一段是 `live-export`，盯住「只调那个函数」；
//   - 名字来自微信库里的群名 / 好友名，`../`、盘符、Windows 保留设备名、结尾的点
//     都只能「变成文件名的一部分」，不能指到外面去。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { MAX_EXPORT_BYTES, exportName, saveExport } from '../../lib/live/export-file.js'

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

/** 在临时 profile 里跑 `fn`（`liveExportRoot()` 跟着 `DSH_PROFILE_DIR` 走）。 */
async function withProfile(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'live-export-'))
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = dir
  try {
    return await fn({ dir })
  } finally {
    if (previous === undefined) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previous
    rmSync(dir, { recursive: true, force: true })
  }
}

test('落点只来自 liveExportRoot()：真写下去的就是那些字节', async () => {
  await withProfile(async ({ dir }) => {
    const saved = saveExport(PNG, '2025-年度报告.png')
    // `paths.js` 的 `liveExportRoot()` 现在是 `<profile>/wechat-live/live-export`
    // （Task 14 会改成 `~/Documents/微信 Live/`）。这里断的是「跟着那个函数走」，不是路径字面。
    assert.equal(dirname(saved.path), join(dir, 'wechat-local', 'live-export'))
    assert.equal(saved.fileName, '2025-年度报告.png', '中文名要保得住')
    assert.equal(saved.bytes, PNG.length)
    assert.deepEqual(readFileSync(saved.path), PNG)
  })
})

test('文件名：../ 与盘符只变成文件名的一部分，中文原样留着', () => {
  assert.equal(exportName('2025-和小李.png'), '2025-和小李.png')
  assert.equal(exportName('../../etc/passwd.png'), 'passwd.png', '只剩最后一段')
  assert.equal(exportName('C:\\Windows\\win.ini'), 'win.png', '盘符那一段被切成文件名，扩展名钉成 .png')
  assert.equal(exportName('a/b/2025-和小李.jpg'), '2025-和小李.png', '.jpg 进来也是 .png（我们交的是 PNG 字节）')
})

test('文件名：危险的东西被中和，完全不可用的退回时间戳', () => {
  assert.equal(exportName('a<b>c:d|e?f*g.png'), 'a_b_c_d_e_f_g.png')
  assert.match(exportName('CON.png', 0), /^报告-\d{8}-\d{6}\.png$/u, 'CON 是 Windows 保留设备名，退回时间戳')
  assert.match(exportName('nul.png', 0), /^报告-/u, '保留设备名不分大小写')
  assert.match(exportName('..', 0), /^报告-/u)
  assert.match(exportName('', 0), /^报告-/u)
  assert.match(exportName(null, 0), /^报告-/u)
  assert.doesNotMatch(exportName('a'.repeat(200), 0), /a{81,}/u, '长度有上限')
  assert.equal(exportName('报告. . .', 0), '报告.png', '结尾的点与空格不留（Windows 会吃掉它们）')
})

test('数据：base64 与 Buffer 都认；空 / 坏 / 太大的都拒，且**不写文件**', async () => {
  await withProfile(async ({ dir }) => {
    const root = join(dir, 'wechat-local', 'live-export')
    const fromBase64 = saveExport(PNG.toString('base64'), 'a.png')
    assert.deepEqual(readFileSync(fromBase64.path), PNG)

    for (const [data, pattern] of [
      ['', /空/],
      ['   ', /空/],
      ['不是 base64 !!', /base64/],
      [42, /认不出/],
      [null, /认不出/],
    ]) {
      assert.throws(() => saveExport(data, 'b.png'), (err) => err.code === 'bad_args' && pattern.test(err.message),
        `data=${String(data)} 应当被拒`)
    }
    assert.equal(existsSync(join(root, 'b.png')), false, '被拒的导出不该留下文件')

    const huge = Buffer.alloc(MAX_EXPORT_BYTES + 1, 1)
    assert.throws(() => saveExport(huge, 'c.png'), (err) => err.code === 'bad_args' && /太大/.test(err.message))
    assert.equal(existsSync(join(root, 'c.png')), false)
  })
})

test('写不进去：报 export_write_failed 并带上目录（不是一句「导出失败」）', async () => {
  await withProfile(async ({ dir }) => {
    // 用同名文件占住 `live-export` 这层：mkdir 会 ENOTDIR，写盘必然失败。
    const root = join(dir, 'wechat-local', 'live-export')
    const parent = dirname(root)
    writeFileSync(join(dir, 'wechat-local'), 'not a directory', 'utf8')
    assert.throws(() => saveExport(PNG, 'a.png'), (err) => {
      assert.equal(err.code, 'export_write_failed')
      assert.match(err.message, /存不下来/)
      assert.match(err.message, new RegExp(parent.replace(/\\/g, '\\\\')))
      assert.match(String(err.suggestion), /磁盘|目录/)
      return true
    })
  })
})
