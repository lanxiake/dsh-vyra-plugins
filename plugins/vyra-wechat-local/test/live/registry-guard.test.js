// Registry 的守卫：`pageComponent` 只认真的页面 id，认不出要**当场拒**。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { acquireSharedArtifactLock } from './shared-artifact-lock.mjs'

test('registry.js 的取值只走 isPageId 一条规则', () => {
  const source = readFileSync(new URL('../../src/live/shell/registry.js', import.meta.url), 'utf8')
  // 判定只此一条：与 Host 的 `ui.set`、导航、`pageById` 同一个 `isPageId`。
  assert.match(source, /import \{[^}]*isPageId[^}]*\} from '\.\.\/\.\.\/\.\.\/lib\/live\/pages\.js'/u,
    'registry.js 要从 lib/live/pages.js 借 isPageId，而不是自己再写一套')
  assert.match(source, /isPageId\(id\)/u, 'pageComponent 要先过 isPageId')
  // 注释里说的「谁扫这个目录」必须是真的那一个：扫描在构建脚本里，不在 pages.js。
  assert.doesNotMatch(source, /`pages\.js` 构建时会扫这个目录/u, 'scanner 是 scripts/build-client.mjs')
  assert.match(source, /build-client\.mjs/u, 'registry.js 要指名真正的扫描者')
})

test('产物里 pageComponent 认不出就返回 undefined（不是某个默认页）', () => {
  // 产物是闭包，只有从里面问才知道它认什么。这里读产物文本，钉住那三条返回路径。
  const releaseRead = acquireSharedArtifactLock('registry:bundle')
  let bundle
  try {
    bundle = readFileSync(new URL('../../client.js', import.meta.url), 'utf8')
  } finally {
    releaseRead()
  }
  const at = bundle.indexOf('function pageComponent')
  assert.ok(at >= 0, '产物里要有 pageComponent')
  const body = bundle.slice(at, at + 400)
  assert.match(body, /isPageId\(id\)/u, `pageComponent 必须先过 isPageId：${body}`)
  assert.match(body, /return void 0/u, '认不出返回 undefined')
  // 不许出现「不认识就回缺省页」那类软规则。
  assert.doesNotMatch(body, /DEFAULT_PAGE/u, 'registry 不许替调用方决定回哪一页')
})
