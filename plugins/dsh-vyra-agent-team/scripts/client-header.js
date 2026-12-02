/**
 * 宿主直接加载的**客户端包**（`package.json` 的 `./client`、`dsh.client`）。
 *
 * ## 为什么要"内联"模块，而不是 `import`
 *
 * 宿主拿到的是这一个文件，**没有打包步骤**。`import ... from './lib/client/panel.js'` 在
 * 浏览器里就是一次 `/plugins/.../lib/client/panel.js` 的 GET —— 宿主不服务这个路径，整个包
 * 起不来（`check-installable` 原先也正是因为 `./client` 指向缺失的文件而红）。
 *
 * 所以真正的模块（`data.js` / `badges.js` / `panel.js` / `locales.js` / `index.js`，以及它们
 * import 的 `lib/constants.js`）以**源码文本**的形式内联在下面的 `SOURCES` 里，`buildModules()`
 * 按 `SOURCE_ORDER` 求值，结果挂到 `window.__DSH_TEAM_CLIENT__`。`lib/*.js` 本身仍然是正常的
 * ESM（`node --test` 直接跑），唯一的约束是：**只能互相 `import`，不能 import 裸模块、不能
 * 碰 `window` / DOM / Node 内置模块** —— `test/client-panel.test.mjs` 用一条用例钉住。
 *
 * 改 `lib/**` 之后跑 `npm run build:client`（= `node scripts/build-client.mjs`）重新生成；
 * `test/client-panel.test.mjs` 有一条"生成物与源码一致"的用例，不一致直接红，不会出现
 * "源码改了、线上还是旧的"。
 *
 * @module dsh-vyra-agent-team/client-root
 */
window.__ModuleLoader__.load({
  id: 'dsh-vyra-agent-team',
  factory(require) {
    const React = require('react')
    const modules = buildModules()
    // `buildModules()` keys by file name (`index.js`, `data.js`, …); the entry is the client index.
    const entry = modules['client/index.js'] ?? modules['index.js']
    if (typeof entry?.apply !== 'function') throw new Error('agent-team client: client/index.js did not load')

    /**
     * 宿主对同一条 entry 可能反复 `apply()`（`ClientEntries.create()` 在 `ensureId` 之后每次
     * `create(options)` 都调一次），而 `entry.apply()` 自己按 ctx 做了幂等 —— 这里不再包一层。
     * 之前这里多包了一层 `(props) => React.createElement(Panel, props)`：那一层**从不进入 slot
     * 表**（表里放的是 `entry.apply()` 交出来的组件），它只作为包裹函数被测试挂载，既不是宿主
     * 契约、也拦不住任何真实回归。现在直接交出去，多一层就多一层失灵的地方。
     *
     * @type {WeakMap<object, { Panel: Function, PanelIcon: Function }>}
     */
    const applied = new WeakMap()

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        const cached = applied.get(ctx)
        if (cached !== undefined) return cached
        // 组件只建**一次**：`entry.apply()` 把同一对 `Panel` / `PanelIcon` 注册进两个 slot，
        // 并把它们原样返回。这两者都必须是 React 组件本身（不是 `() => h(Panel)`：宿主每帧
        // 调用它，箭头函数每次都是新类型，整棵子树会被卸载重挂）。
        const components = entry.apply(ctx, {
          h: React.createElement,
          useState: React.useState,
          useEffect: React.useEffect,
          useRef: React.useRef,
          useCallback: React.useCallback,
          useMemo: React.useMemo,
          fetchImpl: typeof window.fetch === 'function' ? window.fetch.bind(window) : undefined,
          // 样式注入要往宿主 document 上挂 `<style>`（`lib/client/styles.js`）。显式传，而不是
          // 让 `styles.js` 去摸全局：这个 bundle 在宿主的 factory 里执行，`document` 是宿主的
          // 事实，传进去也让用例能注入替身。
          document: typeof window.document !== 'undefined' ? window.document : undefined,
        })
        applied.set(ctx, components)
        return components
      },
    }
  },
})

// ---------------------------------------------------------------------------
// 下面到 @@GENERATED-END@@ 之间由 `scripts/build-client.mjs` 生成。
// 手改会与 lib/*.js 不一致，`test/client-panel.test.mjs` 会红。
// @@GENERATED-BEGIN@@
// 生成区：`const SOURCES = {…}` 与 `const SOURCE_ORDER = {…}`（由 build-client.mjs 写入）。
// @@GENERATED-END@@

/**
 * 求值模块表。每个模块的 ESM 顶层 `import {…} from '…'` 换成 `__require('…')`、`export`
 * 换成往 `__exports` 上挂 —— 只认本仓库这几个文件用到的那几种写法（没有默认导出、没有
 * `export *`、没有动态 `import`）。模块之间**没有环**，按 `SOURCE_ORDER` 顺序递归即可。
 *
 * @returns {Record<string, object>} 以文件名（`data.js` / `index.js` / …）为键的导出表。
 */
function buildModules() {
  const cache = Object.create(null)
  const load = (id) => {
    if (Object.hasOwn(cache, id)) return cache[id]
    const source = SOURCES[id]
    if (typeof source !== 'string') throw new Error('agent-team client: missing module ' + id)
    const exports = {}
    cache[id] = exports
    const factory = new Function('__require', '__exports', rewrite(source, id) + '\n//# sourceURL=agent-team/' + id)
    factory(load, exports)
    return exports
  }
  const built = {}
  for (const id of Object.keys(SOURCE_ORDER)) built[id.split('/').pop()] = load(id)
  window.__DSH_TEAM_CLIENT__ = built
  return built
}

/**
 * 把一个线性 ESM 模块换成 CommonJS 形态。
 *
 * @param {string} source
 * @param {string} id - `lib/` 下的相对路径（用来相对解析 `import` 说明符）。
 * @returns {string}
 */
function rewrite(source, id) {
  const resolveSpec = (specifier) => {
    const base = id.slice(0, id.lastIndexOf('/') + 1)
    const out = []
    for (const part of (base + specifier).split('/')) {
      if (part === '..') out.pop()
      else if (part !== '.' && part !== '') out.push(part)
    }
    return out.join('/')
  }
  const tail = []
  let body = source
  body = body.replace(/^import\s*\{([^}]*)\}\s*from\s*['"]([^'"]+)['"];?[ \t]*$/gm, (whole, names, specifier) => (
    'const {' + names + '} = __require(' + JSON.stringify(resolveSpec(specifier)) + ');'
  ))
  // `export { a, b as c }` → 挂到 __exports。
  body = body.replace(/^export\s*\{([^}]*)\};?[ \t]*$/gm, (whole, names) => names
    .split(',')
    .map((pair) => pair.trim())
    .filter((pair) => pair !== '')
    .map((pair) => {
      const parts = pair.split(/\s+as\s+/u).map((part) => part.trim())
      return '__exports.' + (parts[1] ?? parts[0]) + ' = ' + parts[0] + ';'
    })
    .join('\n'))
  // `export const X = …` / `export let X = …`：保留声明，末尾再挂一次。
  body = body.replace(/^export\s+(const|let)\s+([A-Za-z_$][\w$]*)\s*=/gm, (whole, kind, name) => {
    tail.push('__exports.' + name + ' = ' + name + ';')
    return kind + ' ' + name + ' ='
  })
  // `export function X` / `export class X`：函数声明会提升，挂载放末尾。
  body = body.replace(/^export\s+(function|class)\s+([A-Za-z_$][\w$]*)/gm, (whole, kind, name) => {
    tail.push('__exports.' + name + ' = ' + name + ';')
    return kind + ' ' + name
  })
  return body + '\n' + tail.join('\n')
}
