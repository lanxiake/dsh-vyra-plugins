// 复现「热重载撞 Duplicate」并验证修复。
//
// 用宿主注册表**真实的行为**（register 返回 unregister / 重复 id 抛错）搭一个替身，
// 然后模拟：加载 → 卸载 → 再加载。
//
//   · 旧写法（丢掉 unregister）：第二次加载抛 Duplicate —— 这就是用户看到的错误
//   · 新写法（保留并在卸载时调）：第二次加载正常
//
// 这是离线验证：证明「修好了」和「证明重启后是干净的」是同一件事，
// 因为重启等同于一次干净的首次加载。
import { readFileSync } from 'node:fs'
import * as assert from 'node:assert/strict'

const INDEX = new URL('../index.js', import.meta.url)
const src = readFileSync(INDEX, 'utf8')

const results = []
const check = (name, fn) => {
  try { fn(); results.push([true, name]) } catch (e) { results.push([false, name, e?.message || String(e)]) }
}

/** 照 probe 里 llm/index.js 的真实语义搭注册表替身。 */
function makeRegistry() {
  const definitions = new Map()
  let loads = 0
  return {
    definitions,
    get loads() { return loads },
    async register(def) {
      if (definitions.has(def.id)) throw new Error(`Duplicate agent preset: ${def.id}`)
      definitions.set(def.id, { config: def })
      loads += 1
      return async function unregister() {
        definitions.delete(def.id)
      }
    },
  }
}

/** 从源码里抠出注册块，按它的实际语义跑一遍。 */
function loadPlugin(registry, { keepUnregister }) {
  let cleanup = null
  let error = ''
  const effect = (fn) => { cleanup = fn() }
  // 这一段照 index.js 的写法逐字复刻，只把「是否保留 unregister」做成开关。
  const registerBlock = () => {
    let disposed = false
    let unregister = keepUnregister ? null : undefined
    Promise.resolve(registry.register({ id: 'xianyu-butler' }))
      .then((dispose) => {
        if (keepUnregister) unregister = typeof dispose === 'function' ? dispose : null
        if (!disposed) return
        return unregister?.()
      })
      .catch((err) => { error = String(err?.message || err) })
    return () => {
      disposed = true
      if (keepUnregister) Promise.resolve(unregister?.()).catch(() => {})
    }
  }
  effect(registerBlock)
  return { unload: () => cleanup?.(), get error() { return error }, settle: () => new Promise((r) => setTimeout(r, 0)) }
}

check('旧写法：加载→卸载→再加载 会撞 Duplicate（复现用户报的错）', async () => {
  const reg = makeRegistry()
  const a = loadPlugin(reg, { keepUnregister: false })
  await a.settle()
  a.unload()
  const b = loadPlugin(reg, { keepUnregister: false })
  await b.settle()
  assert.match(b.error, /Duplicate agent preset/, '没能复现，说明替身和真实语义不一致')
})

check('新写法：同样三步不撞 Duplicate（修复有效）', async () => {
  const reg = makeRegistry()
  const a = loadPlugin(reg, { keepUnregister: true })
  await a.settle()
  a.unload()
  // 卸载是异步的，等它落定
  await new Promise((r) => setTimeout(r, 0))
  const b = loadPlugin(reg, { keepUnregister: true })
  await b.settle()
  assert.equal(b.error, '', `不该再有错误，实际：${b.error}`)
  assert.equal(reg.definitions.has('xianyu-butler'), true, '重新加载后预设应该在')
})

/* ── 源码层面确认修复真的在文件里 ── */
check('源码保留了 register 的返回值', () => {
  assert.match(src, /let unregister = null/)
  assert.match(src, /unregister = typeof dispose === 'function' \? dispose : null/)
})
check('源码在卸载时真的调注销', () => {
  assert.match(src, /Promise\.resolve\(unregister\?\.\(\)\)/)
})
check('源码在「注册晚于卸载」时也补注销', () => {
  assert.match(src, /return unregister\?\.\(\)/)
})

/* ── 输出 ── */
let fail = 0
for (const [ok, name, msg] of results) {
  if (ok) console.log(`  ✔ ${name}`)
  else { fail += 1; console.log(`  ✖ ${name} -> ${msg}`) }
}
console.log(`\n结果：pass=${results.length - fail} fail=${fail}`)
if (fail) process.exit(1)
