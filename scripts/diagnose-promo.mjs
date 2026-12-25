// 诊断注入后的 client.js 为什么执行失败
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

const file = process.argv[2] || 'plugins/vyra-plugin-market/client.js'
const code = readFileSync(file, 'utf8')

// 1. 编译检查
console.log('=== 编译检查 ===')
try {
  new vm.Script(code, { filename: 'injected.js' })
  console.log('✓ 编译通过')
} catch (e) {
  console.log('✗ 编译失败:', e.message)
  console.log(e.stack.split('\n').slice(0, 5).join('\n'))
  process.exit(1)
}

// 2. 模拟浏览器环境执行
console.log('=== 执行检查 ===')
globalThis.window = globalThis
globalThis.document = {
  getElementById: () => null,
  createElement: () => ({ set textContent(v) {}, set id(v) {} }),
  head: { appendChild() {} },
}
globalThis.localStorage = (() => {
  const m = new Map()
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  }
})()
globalThis.window.__ModuleLoader__ = {
  load({ id, factory }) {
    console.log('  ModuleLoader.load 被调用: id =', id)
    globalThis.__loadedFactory = factory
  },
}

try {
  new vm.Script(code, { filename: 'injected.js' }).runInThisContext()
  console.log('✓ 执行成功')
} catch (e) {
  console.log('✗ 执行失败:', e.message)
  console.log(e.stack.split('\n').slice(0, 8).join('\n'))
  // 打印报错行
  const m = e.stack.match(/injected\.js:(\d+)/)
  if (m) {
    const ln = Number(m[1])
    const lines = code.split('\n')
    console.log('--- 报错行上下文 ---')
    for (let i = Math.max(0, ln - 4); i < Math.min(lines.length, ln + 3); i += 1) {
      console.log(`${i + 1}: ${lines[i].slice(0, 160)}`)
    }
  }
  process.exit(1)
}
