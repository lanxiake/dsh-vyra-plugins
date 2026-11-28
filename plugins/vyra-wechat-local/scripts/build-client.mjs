/**
 * 把客户端源码打包成插件根目录的 `client.js`——**唯一发布产物**。
 *
 * 与 `plugins/vyra-file-manager/scripts/build-client.mjs` 同一套做法：
 * esbuild 打成 CommonJS，再套一层 `window.__ModuleLoader__.load({ id, factory })`，
 * `require('react')` 由 DSH 宿主的模块表提供（React / ReactDOM 标成 external，不进包）。
 *
 * 用法（在本插件目录下）：
 *   npm install --no-save esbuild@^0.28.2   # 只在需要构建时
 *   npm run build:client                    # 生成并覆盖 client.js
 *   npm run check:client                    # --check：只核对，不写盘；不一致就退出码 1
 *
 * 产物 `client.js` 要提交：使用者装插件时不会自己跑构建。正因如此，`--check` 是必需的：
 * 没有它，改了 `src/` 却忘了重新构建，过期的产物会一路被提交出去。
 */
import { build } from 'esbuild'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const packageJson = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
const pluginId = packageJson.name
const outFile = join(root, 'client.js')

/** `--check`：构建到内存、与已提交的 client.js 逐字节比对，不写盘。 */
const checkOnly = process.argv.includes('--check')

/** 页面目录：`src/live/pages/<id>/index.js` —— 见 `src/live/shell/registry.js` 的说明。 */
const pagesDir = join(root, 'src/live/pages')

/**
 * 与 `src/live/shell/registry.js` 的 `PAGE_COMPONENTS_ID` 保持一致：
 * 这个字符串是一个虚拟模块 id，不是文件路径。
 */
const PAGE_COMPONENTS_ID = 'wechat-live:page-components'

/**
 * 扫 `src/live/pages/`，产出「页面 id -> 组件模块」的注册表模块。
 *
 * 为什么在构建期扫：esbuild 的静态分析不能扫目录，而手写一张 import 表意味着每加一页都要
 * 回来改外壳文件（两个任务同时加页必然冲突）。扫出来的结果仍然是**静态 import**，
 * 浏览器端没有任何动态加载。
 */
async function pageComponentsModule() {
  let entries = []
  try {
    entries = await readdir(pagesDir, { withFileTypes: true })
  } catch {
    return { contents: 'export const components = {}', resolveDir: root }
  }
  const lines = []
  const imports = []
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue
    // 目录名就是页面 id；没有 index.js 视为这页还没实现（跳过，走占位）。
    try {
      await readFile(join(pagesDir, entry.name, 'index.js'), 'utf8')
    } catch {
      continue
    }
    // **静态 import**，不是 `() => import(...)`：动态 import 会被 esbuild 编译成返回
    // thenable 的惰性包装，而页面组件要在**同步渲染**里取——那样只能拿到 Promise 对象，
    // 整页白屏（见 registry.js 的注释）。页面代码体积很小，全部进主包即可。
    const binding = `page_${entry.name.replace(/[^A-Za-z0-9_]/g, '_')}`
    imports.push(`import * as ${binding} from ${JSON.stringify(`../pages/${entry.name}/index.js`)}`)
    lines.push(`  ${JSON.stringify(entry.name)}: ${binding},`)
  }
  const contents = lines.length === 0
    ? 'export const components = {}'
    : `${imports.join('\n')}\nexport const components = {\n${lines.join('\n')}\n}`
  // 虚拟模块里的相对 import 以 src/live/shell/ 为基准解析，与 registry.js 同级。
  return { contents, resolveDir: join(root, 'src/live/shell') }
}

/** 提供上面的虚拟模块。 */
const pageRegistryPlugin = {
  name: 'page-registry',
  setup(buildApi) {
    buildApi.onResolve({ filter: new RegExp(`^${PAGE_COMPONENTS_ID}$`) }, async () => ({
      path: PAGE_COMPONENTS_ID,
      namespace: 'page-registry',
    }))
    buildApi.onLoad({ filter: /.*/, namespace: 'page-registry' }, async () => pageComponentsModule())
  },
}

/**
 * 把 CSS 的行尾统一成 LF 再交给 esbuild。
 *
 * `loader: { '.css': 'text' }` 会把源文件当字符串嵌进来，**连同行尾**；仓库开了
 * `core.autocrlf`，于是同一份 styles.css 在 Windows 检出是 CRLF、在 Linux/CI 是 LF，
 * 产物就不同了。在这一层统一，任何机器重建出来的 client.js 都逐字节一致。
 */
const cssLfPlugin = {
  name: 'css-lf',
  setup(buildApi) {
    buildApi.onLoad({ filter: /\.css$/ }, async (args) => ({
      contents: (await readFile(args.path, 'utf8')).replace(/\r\n/g, '\n'),
      loader: 'text',
    }))
  },
}

/**
 * 浏览器产物里不能有 Node 内建模块（`node:crypto` 之类）。
 *
 * 为什么需要它：`lib/live/agent.js` 是**两半共用**的——页面要 `import` 它的 `buildScopePrompt`
 * （预览的那段话必须与 Host 真的投递出去的那段**逐字相同**），而它同时要 `randomUUID` 去建
 * 会话 / 投递。把整份文件做成一个「浏览器版」是错的（两份构造迟早跑偏），所以这里按
 * **说明符**把那几个只在 Host 用的 import 去掉：`from 'node:…'` 那一行与 `'node:…'` 那个
 * 说明符本身。被去掉的绑定只出现在 Host 专用的函数里（`openScope` / `withTimeout` /
 * `createAgentBridge`），既然那些函数在浏览器里不可达，esbuild 的 tree-shaking 会把它们
 * 连同对已删绑定的引用一起删掉——真有谁在浏览器可达的路径上用到它，构建会当场报
 * 「符号未定义」而不是安静地打出一个坏包。
 *
 * ⚠️ 只认**字面量**说明符。别把 `import` 改成 `await import(...)` 之类：那一层是运行期，
 * 会给 `lib/live/rpc.js` 引入一个顶层 `await`，把整条链悄悄变成 async 模块。
 */
const NODE_BUILTIN_SOURCE = /^node:[a-z_/]+$/
const nodeBuiltinPlugin = {
  name: 'drop-node-builtin-for-browser',
  setup(buildApi) {
    // 带命名导入的写法（`import { x } from 'node:…'`）：把**整行**删掉，只留一个换行
    // （行数不变，报错里的行号还对得上）。别把它换成一个空模块——esbuild 会先核对
    // 命名导出，`No matching export` 一样会红。
    buildApi.onLoad({ filter: /\.(?:m?js|jsx)$/ }, async (args) => {
      const source = await readFile(args.path, 'utf8')
      if (!/from\s+['"]node:/u.test(source)) return undefined
      return {
        contents: source.replace(/^[ \t]*import\s*\{[^}]*\}\s*from\s*['"]node:[^'"]+['"]\s*;?[ \t]*\r?\n/gmu, '\n'),
        loader: 'js',
      }
    })
    // 兜底：任何漏网的 `node:` 说明符变成一个空模块（别让它一路报「找不到」）。
    buildApi.onResolve({ filter: NODE_BUILTIN_SOURCE }, (args) => ({
      path: args.path,
      namespace: 'node-builtin',
    }))
    buildApi.onLoad({ filter: /.*/, namespace: 'node-builtin' }, () => ({
      contents: 'export default {}',
      loader: 'js',
    }))
  },
}

const result = await build({
  entryPoints: [join(root, 'src/live/entry.js')],
  outfile: outFile,
  bundle: true,
  format: 'cjs',
  platform: 'browser',
  target: ['chrome100', 'safari15', 'firefox100'],
  external: ['react', 'react-dom', 'react-dom/client'],
  loader: { '.css': 'text' },
  plugins: [cssLfPlugin, pageRegistryPlugin, nodeBuiltinPlugin],
  define: { 'process.env.NODE_ENV': '"production"' },
  legalComments: 'inline',
  treeShaking: true,
  write: false,
})

const bundle = result.outputFiles[0].text

// 插件客户端产物会被拼进宿主的经典脚本作用域，所以一切都收在 factory 里。
const wrapped = `/*
 * ${pluginId} — generated by scripts/build-client.mjs. DO NOT EDIT.
 *
 * 由 esbuild 从 src/live/entry.js 打包（设置页 + 微信 Live 面板）。
 * 改代码请改 src/ 下的源码，然后 \`npm run build:client\` 重新生成这个文件。
 * React / ReactDOM 由 DSH 宿主的模块表提供，不打进包。
 */
window.__ModuleLoader__.load({
  id: ${JSON.stringify(pluginId)},
  factory(require) {
    var module = { exports: {} }
    var exports = module.exports
    ;(function (require, module, exports) {
${bundle}
    })(require, module, exports)
    return module.exports && module.exports.default ? module.exports.default : module.exports
  },
})
`

const next = Buffer.from(wrapped, 'utf8')

if (!checkOnly) {
  await writeFile(outFile, next)
  console.log(`client.js written (${(next.length / 1024).toFixed(1)} KiB)`)
  process.exit(0)
}

// ---- --check：只核对，不写盘 ----------------------------------------------
//
// 换行按内容比：仓库开了 `core.autocrlf`，同一个提交在 Windows 检出是 CRLF，
// 在别处是 LF；那只是 git 的表示差异，不是「产物过期」。
let committed
try {
  committed = await readFile(outFile, 'utf8')
} catch {
  console.error('client.js 不存在：请运行 npm run build:client')
  process.exit(1)
}
const normalize = (text) => text.replace(/\r\n/g, '\n')
if (normalize(committed) === normalize(wrapped)) {
  console.log(`client.js 与 src/ 一致（${(next.length / 1024).toFixed(1)} KiB）`)
  process.exit(0)
}
console.error('client.js 与 src/ 不一致，请运行 npm run build:client')
// 给出定位线索：第一处不同的偏移量与两侧上下文，免得去比整个 95 KiB 的文件。
const a = normalize(committed)
const b = normalize(wrapped)
let at = 0
while (at < a.length && at < b.length && a[at] === b[at]) at += 1
const around = (text) => JSON.stringify(text.slice(Math.max(0, at - 60), at + 60))
console.error(`  第一处差异在第 ${at} 个字符：`)
console.error(`    已提交：${around(a)}`)
console.error(`    重新生成：${around(b)}`)
process.exit(1)
