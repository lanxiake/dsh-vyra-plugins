// `lib/live/export-file.js` —— 长图落盘的规则。
//
// 这一层只回答两个问题：**落在哪**、**叫什么**。两个都不信调用方：
//   - 目录永远由 paths.js 的 liveExportRoot() 决定（Task 14 定稿为 ~/Documents/微信 Live/）
//     ——这里断的是「跟着那个函数走」，以及**最后一段就是它**（不再自己拼一层）；
//   - 名字来自微信库里的群名 / 好友名，`../`、盘符、Windows 保留设备名、结尾的点
//     都只能「变成文件名的一部分」，不能指到外面去。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { liveExportRoot } from '../../lib/live/paths.js'
import { MAX_EXPORT_BYTES, exportName, saveExport } from '../../lib/live/export-file.js'

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
test('落点只来自 liveExportRoot()：真写下去的就是那些字节', async () => {
  // 这里断的是「跟着那个函数走」，不是路径字面：目录取它的返回值，测完只删本次写的那几个文件。
  const root = liveExportRoot()
  const before = existsSync(root)
  const file = join(root, '2025-年度报告.png')
  try {
    const saved = saveExport(PNG, '2025-年度报告.png')
    assert.equal(dirname(saved.path), root, `落点只能是 liveExportRoot()：${saved.path}`)
    assert.equal(saved.path, file)
    assert.equal(saved.fileName, '2025-年度报告.png', '中文名要保得住')
    assert.equal(saved.bytes, PNG.length)
    assert.deepEqual(readFileSync(saved.path), PNG)
  } finally {
    rmSync(file, { force: true })
    if (!before) rmSync(root, { recursive: true, force: true })
  }
})

test('文件名：../ 与盘符只变成文件名的一部分，中文原样留着', () => {
  assert.equal(exportName('2025-和小李.png'), '2025-和小李.png')
  assert.equal(exportName('../../etc/passwd.png'), 'passwd.png', '只剩最后一段')
  assert.equal(exportName('C:\\Windows\\win.ini'), 'win.png', '盘符那段被切成文件名，扩展名钉成 .png')
  assert.equal(exportName('a/b/2025-和小李.jpg'), '2025-和小李.png', '.jpg 进来也是 .png（我们交的是 PNG 字节）')
})

// ⚠️ **仅兜底，生产不可达**（终审 C8）：今天唯一的调用方是 `annual-report` 页，它永远带
// `exportFileName(view)` 那句「2025-年度报告」，过完中和一定非空；**没有任何生产路径**能把
// 名字清成空。下面这几条钉的是「万一走到这里」的行为（`exportName` 是导出面），不是
// 「生产上会发生」——别把它们当成页面证据。
test('文件名：危险的东西被中和，完全不可用的退回时间戳（仅兜底，生产不可达）', () => {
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
  // 落点由 `liveExportRoot()` 定（`~/Documents/微信 Live/`），测完只删本次写的那几个文件。
  const root = liveExportRoot()
  const before = existsSync(root)
  const fromBase64 = saveExport(PNG.toString('base64'), 'a.png')
  assert.deepEqual(readFileSync(fromBase64.path), PNG)
  try {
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
  } finally {
    rmSync(fromBase64.path, { force: true })
    if (!before) rmSync(root, { recursive: true, force: true })
  }
})

test('写不进去：报 export_write_failed（盘满 / 没权限时说的就是这句）', () => {
  // 用「同名文件占住上一级」造一个注定建不出来的目录：mkdir 必 ENOTDIR，写盘必然失败。
  const parent = join(tmpdir(), 'live-export-blocked-probe')
  mkdirSync(parent, { recursive: true })
  const root = join(parent, 'blocked')
  writeFileSync(root, 'not a directory', 'utf8')
  try {
    assert.throws(() => saveExport(PNG, 'a.png', { root }), (err) => {
      assert.equal(err.code, 'export_write_failed')
      assert.match(err.message, /存不下来/)
      assert.match(String(err.suggestion), /磁盘|目录/)
      return true
    })
  } finally {
    rmSync(parent, { recursive: true, force: true })
  }
})
