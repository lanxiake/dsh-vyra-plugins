// 诊断：浏览器产物里到底哪一处带了 `node:`。
//
// 构建脚本只报「产物里出现了 node: 说明符」，不说是哪一行。这个脚本
// 用同样的 esbuild 配置打一份，把出现 `node:` 的上下文打出来。
//
// 跑法：node scripts/diagnose-node-leak.mjs
import { build } from 'esbuild'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

const result = await build({
  entryPoints: [join(root, 'src/live/entry.js')],
  bundle: true,
  write: false,
  format: 'iife',
  platform: 'browser',
  target: 'es2022',
  external: ['react', 'react-dom', 'react-dom/client'],
  loader: { '.css': 'text' },
  logLevel: 'silent',
})

const bundle = result.outputFiles[0].text
const matches = [...bundle.matchAll(/\bnode:[a-z_/]+/g)]
console.log(`产物 ${bundle.length} 字节，出现 node: 共 ${matches.length} 处`)

for (const [index, match] of matches.slice(0, 10).entries()) {
  const at = match.index ?? 0
  const before = bundle.slice(Math.max(0, at - 160), at)
  const after = bundle.slice(at, Math.min(bundle.length, at + 80))
  console.log(`\n[${index}] 位置 ${at}`)
  console.log('  ...' + before.replace(/\n/g, ' ⏎ '))
  console.log('  >>> ' + after.replace(/\n/g, ' ⏎ '))
}

// 顺便看看是哪些源文件被打了进来（找可疑的宿主模块）
const suspicious = ['agent.js', 'backup.js', 'cache.js', 'ai-agent-store.js', 'paths.js']
console.log('\n产物里是否含这些宿主模块的特征字符串：')
for (const name of suspicious) {
  // 用模块里的独特字符串判断
  const markers = {
    'agent.js': 'createConversation',
    'backup.js': 'gzipSync',
    'cache.js': 'liveCacheDir',
    'ai-agent-store.js': 'readConversations',
    'paths.js': 'liveExportRoot',
  }
  const marker = markers[name]
  console.log(`  ${name.padEnd(20)} ${bundle.includes(marker) ? '**在产物里**' : '不在'}`)
}