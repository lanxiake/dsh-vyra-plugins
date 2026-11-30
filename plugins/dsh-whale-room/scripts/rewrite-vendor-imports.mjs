/**
 * 把 vendor/addons 里的 bare specifier `from 'three'` 改写成相对路径。
 *
 * 为什么必须这么做：
 *   浏览器的 ES module 解析器**不认 bare specifier**，除非页面里有 importmap。
 *   而 importmap 必须在任何模块开始解析之前就出现在文档里——插件的 client.js
 *   是启动后才注入的，那时候模块图已经开始建了，后插 importmap 不可靠。
 *
 *   addons 全部 `import { ... } from 'three'`，直接用会全部加载失败。
 *   把它们改成 `from '../../three.module.js'` 就行——纯文本替换，
 *   不改变任何语义，也不需要打包器。
 *
 * 这个脚本是幂等的：已经改过的不再动。
 *
 * 用法：
 *   node scripts/rewrite-vendor-imports.mjs          # 改写
 *   node scripts/rewrite-vendor-imports.mjs --check  # 只检查
 */
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const VENDOR = path.join(ROOT, 'assets', 'vendor')
const THREE_FILE = path.join(VENDOR, 'three.module.js')
const ADDONS = path.join(VENDOR, 'addons')

const BARE = /(from\s+['"])three(['"])/g

/** 递归列出所有 .js 文件。 */
function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry)
    const info = statSync(full)
    if (info.isDirectory()) walk(full, out)
    else if (entry.endsWith('.js')) out.push(full)
  }
  return out
}

/** 从某个文件回到 vendor 根目录的相对路径。 */
function relToThree(file) {
  const rel = path.relative(path.dirname(file), THREE_FILE)
  return rel.split(path.sep).join('/')
}

const check = process.argv.includes('--check')
const files = walk(ADDONS)

let changed = 0
let already = 0
const stale = []

for (const file of files) {
  const src = readFileSync(file, 'utf8')
  if (!BARE.test(src)) {
    // 已经改过（没有 bare three 了）：验证它确实指向 three.module.js
    if (/three\.module\.js/.test(src)) already++
    BARE.lastIndex = 0
    continue
  }
  BARE.lastIndex = 0

  const target = relToThree(file)
  const out = src.replace(BARE, (_, p1, p2) => `${p1}${target}${p2}`)

  if (check) {
    stale.push(path.relative(ROOT, file))
  } else {
    writeFileSync(file, out)
    changed++
  }
}

if (check) {
  if (stale.length) {
    console.error(`以下文件还有 bare 'three' import，请运行 node scripts/rewrite-vendor-imports.mjs:`)
    for (const f of stale) console.error('  ' + f)
    process.exit(1)
  }
  console.log(`vendor 正常：${already} 个文件已指向 three.module.js`)
} else {
  console.log(`已改写 ${changed} 个文件，${already} 个本来就是对的`)
}