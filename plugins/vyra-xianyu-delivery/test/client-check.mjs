// 客户端冒烟测试：不启动 DSH，只验证模块注册结构、slot 挂载、RPC 路径。
// 跑法：node plugins/vyra-xianyu-delivery/test/client-check.mjs
import assert from 'node:assert/strict'

const loaded = []
globalThis.window = {
  __ModuleLoader__: {
    load(def) {
      loaded.push(def)
    },
  },
}

await import('../client.js')

assert.equal(loaded.length, 1, 'client.js 应注册一个模块')
const def = loaded[0]
assert.equal(def.id, 'dsh-vyra-xianyu-delivery')

// 最小 React 替身：只检查 factory 能返回插件对象。
const reactStub = {
  createElement: () => ({}),
  useState: (v) => [v, () => {}],
  useEffect: () => {},
  useCallback: (fn) => fn,
}
const mod = def.factory((name) => {
  if (name === 'react') return reactStub
  throw new Error(`unexpected require: ${name}`)
})

assert.deepEqual(mod.inject, ['slots', 'sessions'], '需要 slots 与 sessions 服务')

const registrations = []
const ctx = {
  slots: {
    inject(name, cb) {
      cb()
    },
    register(config, component) {
      registrations.push({ config, component })
      return { dispose() {} }
    },
  },
}
mod.apply(ctx)

// 三个座位：侧栏入口、主页面、管家浮层占位。
// shell.overlay 那个只登记不渲染——它换不来 SessionProvider，那是 main 的 session 子座位才有的。
assert.equal(registrations.length, 3, '应注册侧边栏入口 + 主页面 + 管家浮层占位')
assert.equal(registrations[0].config.name, 'sidebar.panellist')
assert.equal(registrations[1].config.name, 'main')
assert.equal(registrations[1].config.key, 'xianyu-delivery')
assert.equal(registrations[2].config.name, 'shell.overlay')
assert.equal(typeof registrations[0].component, 'function')
assert.equal(typeof registrations[1].component, 'function')

// 管家浮窗靠这个子座位换 SessionProvider：少了 scope:'session'，
// main 的 props 里就没有 SessionProvider，浮窗只能退化成一句「嵌不了输入框」。
const kids = registrations[1].config.children || {}
const butlerSeat = kids['xianyu-delivery.butler']
assert.ok(butlerSeat, 'main 必须声明 xianyu-delivery.butler 子座位')
assert.equal(butlerSeat.scope, 'session', '子座位要 session 作用域，否则拿不到 SessionProvider')
assert.equal(butlerSeat.kind, 'single')

console.log('client-check ok')