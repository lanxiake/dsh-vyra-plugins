// `lib/live/paths.js` 的路径口径。
//
// 钉两件事：
//   1. `liveCacheDir('')` 之类的值**绝不**落回缓存根本身（否则一次 `clear('')` 会删掉整棵树）；
//   2. 账号名里的路径分隔符被中和，逃不出 `live-cache/`。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dirname, join, resolve } from 'node:path'
import { homedir } from 'node:os'
import { liveCacheDir, liveExportRoot, liveRoot, liveUiFile, sanitizeSegment } from '../../lib/live/paths.js'

// ---------------------------------------------------------------------------
// 导出根：设计文档 §5.8 定稿的位置。**这条断言就住在这里**——它是 `paths.js` 的事。
// （`export.test.js` 的 M8 变异「把导出根改回 profile 里」以前只有那一条测试会红；搬到这里，
//   改 `paths.js` 的人第一眼看到的就是它。）
// ---------------------------------------------------------------------------
test('liveExportRoot 定稿为 ~/Documents/微信 Live/', () => {
  assert.equal(liveExportRoot(), join(homedir(), 'Documents', '微信 Live'))
  // 不再落在 profile 里（那是插件自己的中间状态，用户翻不到）
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = join(resolve(homedir(), 'Documents'), 'some-profile')
  try {
    assert.equal(liveExportRoot(), join(homedir(), 'Documents', '微信 Live'), '导出根不跟 profile 走')
  } finally {
    if (previous === undefined) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previous
  }
})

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

// ---------------------------------------------------------------------------
// 页面 id：Host（ui.set）与页面（导航/渲染）必须用**同一条**规则。
//
// 以前两半各写一份：Host 侧 `isPageId` 不认识就抛 `bad_args`，客户端 `pageById` 不认识就
// 静默回缺省页。两边只在「当前这份 id 表」上碰巧一致——改个名字，一半会选中另一半点不到的页。
// ---------------------------------------------------------------------------

test('页面 id 只有一个判定入口：isPageId', async () => {
  const pages = await import('../../lib/live/pages.js')
  assert.equal(typeof pages.isPageId, 'function')
  assert.equal(pages.isPageId('chat'), true)
  assert.equal(pages.isPageId('no-such-page'), false)
  assert.equal(pages.isPageId(''), false)
  assert.equal(pages.isPageId(undefined), false)
  // 每个真页面都认。
  for (const page of pages.PAGES) assert.equal(pages.isPageId(page.id), true, `${page.id} 应当被认`)
})

test('映射不认识的值时不自己造规则，而是走同一个判定', async () => {
  const pages = await import('../../lib/live/pages.js')
  // `pageById` 只在认识时返回值；不认识一律 undefined，由调用方决定回哪一页。
  assert.equal(pages.pageById('footprint').id, 'footprint')
  assert.equal(pages.pageById('no-such-page'), undefined)
  assert.equal(pages.pageById(''), undefined)
})
