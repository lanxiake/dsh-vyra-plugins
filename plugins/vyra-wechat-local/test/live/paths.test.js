// `lib/live/paths.js` 的路径口径。
//
// 钉两件事：
//   1. `liveCacheDir('')` 之类的值**绝不**落回缓存根本身（否则一次 `clear('')` 会删掉整棵树）；
//   2. 账号名里的路径分隔符被中和，逃不出 `live-cache/`。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dirname, join, resolve } from 'node:path'
import { liveCacheDir, liveRoot, liveUiFile, sanitizeSegment } from '../../lib/live/paths.js'

test('liveCacheDir 对空账号、. 与 .. 一律拒绝', () => {
  // 这三个是唯一会 join 回缓存根本身的值；放过它们就等于把「删掉整个缓存」做成合法操作。
  // 其它字符（含全空白）都会被中和成独立目录，不算逃逸——与 cache.test.js 同一口径。
  for (const account of ['', '.', '..']) {
    assert.throws(() => liveCacheDir(account), /账号/, `liveCacheDir(${JSON.stringify(account)}) 应当抛错`)
  }
})

test('liveCacheDir 永远落在 live-cache 根之下', () => {
  const root = liveRoot()
  const dir = liveCacheDir('wxid_a')
  assert.equal(resolve(dir), resolve(root, 'wxid_a'))
  assert.equal(dirname(dir), root)
})

test('liveCacheDir 中和掉账号里的路径分隔符', () => {
  const root = liveRoot()
  for (const account of ['../../evil', 'a/b', 'a\\b']) {
    const dir = liveCacheDir(account)
    assert.equal(dirname(dir), root, `${JSON.stringify(account)} 逃出了缓存根`)
    assert.ok(dir.startsWith(root))
    assert.doesNotMatch(sanitizeSegment(account), /[/\\]/)
  }
})

test('liveUiFile 与 live-cache 同级，不放进任何账号目录', () => {
  const file = liveUiFile()
  assert.equal(file, join(dirname(liveRoot()), 'live-ui.json'))
  assert.ok(!file.startsWith(liveRoot()), '界面状态不属于某个账号')
})
