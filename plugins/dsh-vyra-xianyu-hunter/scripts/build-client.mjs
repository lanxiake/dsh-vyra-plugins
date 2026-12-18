// 把 lib/ui/*.js 片段按文件名顺序拼成 lib/client.js（宿主直接加载的客户端包）。
//
//   node scripts/build-client.mjs           生成
//   node scripts/build-client.mjs --check   只检查（不一致 → 退出码 1）
//
// 为什么是「拼接」而不是模块：宿主经 window.__ModuleLoader__ 加载 client.js，没有打包步骤，
// 裸 import 会 404。各片段共享同一个 factory 作用域（React、h、rpc、配色 token 都在 00-head.js）。
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const PARTS = join(ROOT, 'lib', 'ui')
const ENTRY = join(ROOT, 'lib', 'client.js')
const BANNER = '// 本文件由 scripts/build-client.mjs 从 lib/ui/*.js 生成：请改 lib/ui 下的片段，再运行该脚本。\n'

/** 读取全部「两位数字-名字.js」片段，按文件名排序拼接，统一 LF */
function build() {
  const names = readdirSync(PARTS).filter((n) => /^\d{2}-[\w-]+\.js$/.test(n)).sort()
  if (!names.length) throw new Error(`${PARTS} 下没有片段`)
  return BANNER + names.map((n) => readFileSync(join(PARTS, n), 'utf8').replace(/\r\n/g, '\n')).join('')
}

const full = build()
let current = null
try {
  current = readFileSync(ENTRY, 'utf8').replace(/\r\n/g, '\n')
} catch {
  current = null
}

if (process.argv.includes('--check')) {
  if (current !== full) {
    process.stderr.write('lib/client.js 与 lib/ui 不一致：请运行 node scripts/build-client.mjs\n')
    process.exitCode = 1
  } else {
    process.stdout.write('lib/client.js is up to date\n')
  }
} else if (current !== full) {
  writeFileSync(ENTRY, full)
  process.stdout.write('lib/client.js regenerated\n')
} else {
  process.stdout.write('lib/client.js is up to date\n')
}
