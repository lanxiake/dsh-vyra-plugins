// 守卫：**产物必须比源码新**（改了源码就得重新构建）。
//
// ## 为什么单独立一条
//
// `npm test` 结尾本来就有 `build-client.mjs --check`，但它有个致命的顺序问题：
//
//   ```
//   npm test            # 跑测试 → 测试用旧 client.js → 全绿 → 最后才 --check 报「不一致」
//   ```
//
// 也就是说：**改了源码、没重建，测试仍然会「通过」**（因为它测的是旧产物），
// 直到最后那一步才失败；而如果只单独跑某一个测试文件，连那一步都没有。
//
// 这一轮就踩到了：改完 `styles.css` 的色板与聊天页工具条之后单独跑页面测试，
// 拿的是**旧 client.js**，测试绿了、产物没变——用户那边自然「样式没生效」。
//
// 所以这里把顺序反过来：**先查产物是否最新**，不新就直接失败。
//
// ## 为什么只读 mtime，不调 `--check`
//
// `node --test` 会把同一批测试文件**并发**跑，而 `--check` 内部要先构建到临时路径再比对；
// 几个测试同时构建时会互相踩到对方的中间产物，报出「产物里有未声明的 Node 内建绑定
// randomUUID」这种**假失败**（单独跑永远不复现）。比 mtime 只读、无副作用、并发安全。
//
// 跑法：node --test test/live/build-freshness.test.js
import assert from 'node:assert/strict'
import test from 'node:test'
import { readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../', import.meta.url))
const BUNDLE = join(root, 'client.js')

/** 所有源文件（`src/**\/*.js|css`）。 */
function sources(dir) {
  const out = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...sources(full))
    else if (/\.(js|css)$/u.test(entry.name)) out.push(full)
  }
  return out
}

function mtimeOf(file) {
  try {
    return statSync(file).mtimeMs
  } catch {
    return 0
  }
}

test('client.js 比 src/ 新（改了源码必须先 npm run build:client）', () => {
  const bundle = mtimeOf(BUNDLE)
  assert.ok(bundle > 0, 'client.js 必须存在（`npm run build:client` 生成）')

  // 1 秒容差：同一次构建里「读源码 → 打包 → 写产物」几乎同时发生，
  // 文件系统的 mtime 精度不一定够，收得太紧会误报。
  const newer = sources(join(root, 'src'))
    .filter((file) => mtimeOf(file) > bundle + 1000)
    .map((file) => file.slice(root.length).replace(/\\/gu, '/'))

  assert.deepEqual(
    newer,
    [],
    `这些源文件比 client.js 新——先跑 \`npm run build:client\` 再跑测试，`
    + `否则页面测试测的是旧产物（这一轮因此白跑过好几遍）：\n  ${newer.join('\n  ')}`,
  )
})
