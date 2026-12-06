import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/**
 * 页面高度必须和宿主主窗口贴合：
 *   - 不能超长（内容把容器撑出滚动条 / 顶穿窗口）
 *   - 不能变短（只有一半高度，下面留一大片空白）
 *
 * 根因是 `height: 100%` + `padding` 而没有 `box-sizing: border-box`：
 * 100% 是内容盒高度，再叠加上下 padding(22px*2)，实际高度 = 父高 + 44px，
 * 于是页面比窗口高一截，右侧多出一条滚动条、底部被顶出可视区。
 * 另外在 flex 容器里必须给 minHeight: 0，否则子项无法收缩。
 */

const CLIENT = readFileSync(fileURLToPath(new URL('../client.js', import.meta.url)), 'utf8')

test('页面根容器用 border-box，padding 不会撑破 100% 高度', () => {
  const page = CLIENT.match(/page:\s*\{([^}]*)\}/)
  assert.ok(page, '找不到 S.page 定义')
  const body = page[1]
  assert.match(body, /height:\s*'100%'/, '页面应占满宿主高度')
  assert.match(body, /boxSizing:\s*'border-box'/, 'height:100% 配 padding 必须用 border-box，否则会高出 padding 那么多')
})

test('页面根容器允许在 flex 父级里收缩（minHeight: 0）', () => {
  const page = CLIENT.match(/page:\s*\{([^}]*)\}/)
  assert.ok(page, '找不到 S.page 定义')
  assert.match(page[1], /minHeight:\s*0/, 'flex 子项的默认 min-height:auto 会阻止收缩，导致超长')
})
