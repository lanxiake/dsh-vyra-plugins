// 把 `lib/client/*.js` 与它们依赖的 `lib/constants.js` 生成进 `client.js`（宿主直接加载的客户端包）。
//
//   node scripts/build-client.mjs           生成
//   node scripts/build-client.mjs --check   只检查（不一致 → 退出码 1）
//
// `client.js` = `scripts/client-header.js`（宿主包装 + 一个极小的 ESM 求值器）
//            + 由本脚本写的模块表 `SOURCES` / `SOURCE_ORDER`（插在 `// @@GENERATED@@` 那两行之间）。
//
// 为什么需要生成：宿主加载 client 包**没有打包步骤**，一个裸 `import` 就是一次 404。真正的
// 模块仍是正常 ESM（`node --test` 直接跑），本脚本只把它们的源码文本塞进来。
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join, relative, resolve } from 'node:path'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '..')
const ENTRY = join(ROOT, 'client.js')
const LIBS = join(ROOT, 'lib')
const HEADER = join(HERE, 'client-header.js')

/** 浏览器包的根模块（其余按 import 递归进来）。 */
const ROOTS = ['client/index.js']

/** 生成区标记（`client.js` 里某一行恰好是它）。 */
const BEGIN = '// @@GENERATED-BEGIN@@'
const END = '// @@GENERATED-END@@'

const IMPORT_RE = /^import\s*\{([^}]*)\}\s*from\s*['"]([^'"]+)['"];?[ \t]*$/gm

/**
 * 读一个模块，并把它的依赖也读进来（深度优先、去重；依赖先入表）。
 * @param {string} id - 相对 `lib/` 的 POSIX 路径。
 * @param {Map<string, string>} out
 */
function collect(id, out) {
  if (out.has(id)) return
  const file = join(LIBS, ...id.split('/'))
  const source = readFileSync(file, 'utf8').replace(/\r\n/gu, '\n')
  out.set(id, source)
  for (const match of source.matchAll(IMPORT_RE)) {
    const specifier = match[2]
    if (!specifier.startsWith('.')) throw new Error(`${id}: bare import ${specifier} is not allowed in the browser bundle`)
    const target = relative(LIBS, resolve(dirname(file), specifier)).split('\\').join('/')
    collect(target, out)
  }
}

/**
 * 渲染模块表。
 * @param {Map<string, string>} modules
 * @returns {string}
 */
function renderSources(modules) {
  const ids = [...modules.keys()]
  const lines = ['const SOURCES = {']
  for (const id of ids) lines.push(`  ${JSON.stringify(id)}: ${JSON.stringify(modules.get(id))},`)
  lines.push('}')
  lines.push('')
  lines.push('/** 模块的加载顺序（依赖在前；由生成器写入）。 */')
  lines.push('const SOURCE_ORDER = {')
  for (const id of ids) lines.push(`  ${JSON.stringify(id)}: true,`)
  lines.push('}')
  return lines.join('\n')
}

/**
 * 把生成区换掉。
 * @param {string} text
 * @param {string} block
 * @returns {string}
 */
function spliceGenerated(text, block) {
  const lines = text.split('\n')
  const beginAt = lines.indexOf(BEGIN)
  const endAt = lines.indexOf(END)
  if (beginAt === -1 || endAt === -1 || endAt < beginAt) throw new Error('client.js: generated markers not found')
  return [...lines.slice(0, beginAt + 1), block, ...lines.slice(endAt)].join('\n')
}

const modules = new Map()
for (const root of ROOTS) collect(root, modules)

// `client.js` 唯一的事实来源是 `scripts/client-header.js`（含两行生成标记）：每次都从它拼。
// 不能"读现有 client.js 再替换"—— 那样一旦生成过一次，后面的源码改动就永远进不去
// （本脚本第一版就是这么错的，生成物里留着一个空表）。
const headerLines = readFileSync(HEADER, 'utf8').replace(/\r\n/gu, '\n').split('\n')
const beginAt = headerLines.indexOf(BEGIN)
const endAt = headerLines.indexOf(END)
if (beginAt === -1 || endAt === -1 || endAt < beginAt) throw new Error('client-header.js: generated markers not found')
const full = [
  ...headerLines.slice(0, beginAt + 1),
  renderSources(modules),
  ...headerLines.slice(endAt),
].join('\n')

const current = (() => {
  try {
    return readFileSync(ENTRY, 'utf8').replace(/\r\n/gu, '\n')
  } catch {
    return null
  }
})()

if (process.argv.includes('--check')) {
  if (current !== full) {
    process.stderr.write('client.js is out of date: run `node scripts/build-client.mjs`\n')
    process.exitCode = 1
  } else {
    process.stdout.write('client.js is up to date\n')
  }
} else if (current !== full) {
  writeFileSync(ENTRY, full)
  process.stdout.write(`client.js regenerated (${modules.size} modules: ${[...modules.keys()].join(', ')})\n`)
} else {
  process.stdout.write('client.js is up to date\n')
}
