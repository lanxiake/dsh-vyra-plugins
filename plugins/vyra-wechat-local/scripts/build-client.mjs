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
 * 浏览器产物里**不许出现** Node 内建绑定（`randomUUID`、`readFileSync` 之类）。
 *
 * ## 这里以前是一条「按行删 import」的变换，那是错的
 *
 * 它的安全论证是「被删的绑定只出现在浏览器不可达的函数里，tree-shaking 会连引用一起删掉，
 * 真有人用会当场报符号未定义」。**这个论证不成立**，实测：让浏览器可达的路径引用
 * `randomUUID` 之后，`node scripts/build-client.mjs` 照样 **exit 0**，产物里留一个裸
 * `randomUUID`、零声明——浏览器跑到那一行才 `ReferenceError`。原因是那条 import 被删掉以后，
 * esbuild 从头到尾没见过这个绑定，也就没有任何东西可校验。默认导入更糟：它会被改名成
 * `node_fs_default` 并替换成一个 `{}`，于是「用一下就会炸」也指望不上。
 * 顺带它还会误伤：模板字符串里的 `from 'node:fs'` 会被删掉，而
 * `import fs from 'node:fs'` / `import 'node:fs'` 又漏网。
 *
 * ## 现在的做法：不删任何东西，只在产物上**查**
 *
 * 边界挪到源码里——`lib/live/scope-prompt.js` 是纯的，页面只 import 它；Host 侧的
 * `lib/live/agent.js` 才碰 `node:crypto`，而它不进浏览器产物。于是这里不需要变换，
 * 只需要一个**如实报错**的守卫。
 *
 * ## 判据：认「Node 的调用形态」，不认裸名字
 *
 * 第一版按裸名字数出现次数，结果把 CSS 的 `position: relative`、wrapper 自己的
 * `factory(require)` 全算成了违规。名字会撞车，**用法不会**：真正需要拦的是
 * `node:<模块>` 说明符，以及 `readFileSync(...)` / `randomUUID(...)` 这种「从 Node 模块里拿来的
 * 函数被调用」。所以判据是两条：
 *
 *   1. 产物里出现 `node:` 说明符 —— 说明有 import 漏进了浏览器图；
 *   2. 产物里调用了一个**已知只在 Node 里存在的**函数名（下方 `NODE_FUNCTIONS`），
 *      而它前面不是声明、也不是 `fn.call` 那类方法名位置。
 *
 * 白名单式：**所有** Node 内建模块的导出名都得列进来。漏一个新的，就是它没被守卫到——
 * 但漏掉的只会是「这个构建变绿」，不会像旧做法那样悄悄产出一个坏包。加名字比加正则安全。
 */
const NODE_FUNCTIONS = [
  // node:crypto
  'randomUUID', 'randomBytes', 'randomFillSync', 'createHash', 'createHmac', 'createCipheriv',
  'createDecipheriv', 'pbkdf2Sync', 'scryptSync', 'timingSafeEqual', 'generateKeyPairSync',
  // node:fs / node:fs/promises
  'readFileSync', 'writeFileSync', 'appendFileSync', 'mkdirSync', 'readdirSync', 'statSync',
  'lstatSync', 'rmSync', 'unlinkSync', 'renameSync', 'copyFileSync', 'openSync', 'closeSync',
  'readSync', 'writeSync', 'existsSync', 'realpathSync', 'accessSync', 'mkdtempSync',
  'createReadStream', 'createWriteStream', 'readFile', 'writeFile', 'mkdir', 'readdir', 'stat',
  'lstat', 'realpath', 'mkdtemp', 'copyFile', 'unlink', 'rename', 'mkdtemp',
  // node:path（只认**方法调用**形态：`path.join(` 的 `join` 太普通，单列出来会误伤）
  'fileURLToPath', 'pathToFileURL', 'toNamespacedPath',
  // node:os
  'homedir', 'tmpdir', 'networkInterfaces', 'userInfo', 'freemem', 'totalmem',
  // node:child_process
  'execFileSync', 'execSync', 'spawnSync', 'execFile',
  // node:zlib / node:util / node:stream
  'gzipSync', 'gunzipSync', 'brotliCompressSync', 'promisify', 'inherits',
]

/**
 * 在产物里找「Node 才有的东西」被引用。
 *
 * 两条判据：
 *
 * ① **`node:` 说明符**：正常情况下一个都不该出现。
 * ② **已知只在 Node 里存在的绑定被引用**——名字本身出现、且没有任何一处声明它。
 *
 * 第 ② 条为什么认「引用」而不只认「调用(`」：第一版只匹配 `名字(`，于是
 * `void randomUUID`（不带括号，等处）从我自己的注入里溜了过去——守卫只盯着函数调用，
 * 一个裸引用就绕开了它。真正要拦的是「这个名字在这个产物里无家可归」，与它后面跟不跟
 * 括号无关。所以判据是：出现了，且没被 `const/let/var/function/class`、
 * `import { … as 名字 }`、`名字 =`、或形参位置绑定过。
 *
 * 为了不误报，名字表**只收不会撞车的**：CSS 属性值（`relative` / `absolute` / `flex`）、
 * 常见变量名（`join` / `resolve` / `parse` / `format` / `separator`）一律不收，
 * 宁可漏，不要让人因为误报把这条守卫关掉。
 */
function findUndeclaredNodeCalls(bundle) {
  const found = []
  // ① `node:` 说明符：正常情况下一个都不该出现。
  //
  // ⚠️ 这里踩过一次**假阳性**：原来的正则是 `\bnode:[a-z_/]+`，
  // 于是 CSS 里一个完全正常的类名 `.wl-foot-node:last-child` 里的
  // **`node:last`** 被当成了 `node:` 说明符，整个构建失败，
  // 而报错只说"产物里出现了 node: 说明符"、不说是哪一处——
  // 排查花了几十分钟，逐文件 stash 才定位到。
  //
  // `node:` 只可能出现在两种位置：
  //   - import / require / export ... from 'node:xxx'
  //   - 字符串里 'node:xxx' / "node:xxx"
  // 所以要求它**前面是引号或 import/from/require 语法**，后面是合法的内建模组名。
  //
  // 内建模组名是有限集合（fs / path / os / crypto / url / util / …），
  // 而 CSS 伪类名（last-child / hover / focus-visible）都不在这个集合里。
  const NODE_MODULES = [
    'assert', 'buffer', 'child_process', 'cluster', 'crypto', 'dgram', 'dns', 'events',
    'fs', 'http', 'https', 'module', 'net', 'os', 'path', 'perf_hooks', 'process',
    'querystring', 'readline', 'stream', 'string_decoder', 'timers', 'tls', 'tty',
    'url', 'util', 'v8', 'vm', 'worker_threads', 'zlib',
  ]
  const specifier = new RegExp(
    `(?:['"\`]|\\bfrom\\s*|\\bimport\\s*\\(?|\\brequire\\s*\\(\\s*['"\`])`
    + `node:(?:${NODE_MODULES.join('|')})(?![a-z])`,
    'u',
  )
  if (specifier.test(bundle)) found.push('产物里出现了 node: 说明符')
  // ② 已知只在 Node 里存在的绑定被引用，且没被声明。
  for (const name of NODE_FUNCTIONS) {
    const uses = bundle.match(new RegExp(`(?<![\\w$.:'"-])${name}(?![\\w$])`, 'g'))
    if (!uses) continue
    const declared = bundle.match(new RegExp(
      `(?:\\b(?:const|let|var|function|class)\\s+${name}\\b)`
      + `|(?:\\bas\\s+${name}\\b)`
      + `|(?:\\b${name}\\s*=[^=])`
      + `|(?:[(,]\\s*${name}\\s*[,)]\\s*=>)`,
      'g',
    ))
    if (!declared) found.push(`${name}（引用了 ${uses.length} 次，没有声明）`)
  }
  return found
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
  plugins: [cssLfPlugin, pageRegistryPlugin],
  define: { 'process.env.NODE_ENV': '"production"' },
  legalComments: 'inline',
  treeShaking: true,
  write: false,
})

const bundle = result.outputFiles[0].text

// 守卫：产物里不许有裸的 Node 内建引用。**构建失败**，不是打一个坏包。
const leaked = findUndeclaredNodeCalls(bundle)
if (leaked.length > 0) {
  console.error('构建失败：浏览器产物里有未声明的 Node 内建绑定')
  for (const line of leaked) console.error(`  - ${line}`)
  console.error('  这几样只能在 Host 侧用（`lib/live/agent.js` 之类）；页面要从没有 node: 依赖的模块拿。')
  process.exit(1)
}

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
