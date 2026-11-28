// 从构建产物里取出宿主真正会画的主面板。
//
// 为什么不直接 `import('../../src/live/shell/app.js')`：`app.js` → `pages.js` → `registry.js`
// 链式 import 了 `src/live/react.js`，而它是 `import 'react'`——React **只由宿主提供**、
// 不在本插件目录里，在 node 里 import 就是 `ERR_MODULE_NOT_FOUND`。构建产物把 React 留成
// external，由 `__ModuleLoader__` 的 require 注入，那正是测试里已经装好的桩。
//
// 主面板在产物的闭包里，只能靠 `apply` 注册时拿：给最小宿主上下文 `apply` 一次，
// 收集三个座位的注册，`main` 座位上的那个组件就是宿主会画的面板。
import assert from 'node:assert/strict'

/** 注册插件一次，返回座位表 `[{ options, Component }]`；样式在这一步注入。 */
export function applyPlugin() {
  const plugin = globalThis.__plugin
  assert.ok(plugin && typeof plugin.apply === 'function', 'client.js 必须导出一个可 apply 的插件')
  const registrations = []
  plugin.apply({
    slots: {
      inject: (_key, fn) => fn(),
      register: (options, Component) => {
        registrations.push({ options, Component })
        return () => {}
      },
    },
    effect: (fn) => {
      fn()
      return () => {}
    },
  })
  return registrations
}

/** 主面板组件（`main` 座位）。 */
export function liveAppFrom(registrations) {
  const main = registrations.find((entry) => entry.options?.name === 'main')
  assert.ok(main, '主面板必须注册到 main 座位')
  return main.Component
}
