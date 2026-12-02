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
 * ## factory 必须**先返回、后干活**（task 29：真机上只有一条 `loading`）
 *
 * 宿主的取包只有两句话：`loadBundle()` 里 `new Function(code)` 只**登记**这个 factory
 * （`register()`），entry 要等 `arriveGraphRow()` 之后 `materialize()` 才调
 * `factory(require)`，并**原样**把返回值当模块导出。所以：
 *
 * - **体量大的 / 可能失败的 / 会碰宿主环境的工作一律不在 factory 的同步路径里做。**
 *   真正在真机上死掉的那一版是 `const modules = buildModules()` 紧跟 `factory` 的 `require`
 *   （`SOURCES` / `SOURCE_ORDER` 是这之后才初始化的 `const`，TDZ）—— factory 抛
 *   `ReferenceError`，宿主连"它没导出"都判不出来（`materialize()` 不检查 undefined），
 *   fiber 停在 `loading`。诊断由宿主"1 entry did not activate"+ 空 `reason` 暴露。
 * - 现在 `buildModules()` 在里面先跑，**捕获后打一行 `[dsh-vyra-agent-team]` 开头的
 *   `console.error`**，再把 `apply()` 每次重试；再失败也不静默。
 * - 每一处可能同步抛的地方都带 `[dsh-vyra-agent-team]` 前缀：宿主日志里一搜就有。
 *
 * ## 不许用 `function buildModules()`（TDZ 不是玩笑）
 *
 * 上一版写成函数声明，靠"函数声明会提升"以为没事 —— 提升的只是**声明**，函数体里读的
 * `SOURCE_ORDER` 仍是 `const`、仍在 TDZ。`test/client-bundle.test.mjs` 直接加载真实的
 * `client.js` 跑一遍 factory，把这条钉死。
 *
 * @module dsh-vyra-agent-team/client-root
 *
 * ## 整个 bundle 必须包在 IIFE 里（task 30 的真根因之二）
 *
 * 宿主用 `<script>` 把这份文件放进**页面的全局作用域**，再调 `__ModuleLoader__.load(...)`。
 * 顶层 `const PREFIX` / `const SOURCES` 因此是**全局词法声明**：同页任何一个别的 bundle 只要也
 * 写了同名顶层 `const`，第二个脚本就 `SyntaxError: Identifier 'X' has already been declared`，
 * 整个 bundle 一行都不执行 —— 控制台里连 `[dsh-vyra-agent-team]` 都没有。
 *
 * 这不是假设：本插件自己就跑出过 `Identifier 'PREFIX' has already been declared`（真加载器探针
 * `test/probes/t7-client-loader.mjs` 抓到的）。所以整份文件包进一个 IIFE：里面怎么写都行，
 * 外面一个符号都不泄漏。
 */
;(function dshVyraAgentTeamClientBundle() {
  'use strict'

  /**
 * 所有诊断信息的前缀：用户在控制台里搜这一个词就能找到本插件的问题。
 *
 * **必须在 `load({...})` 之前声明**：宿主可以先登记 factory、再看时机调用它，而 `factory` 里
 * 第一行就要用这个字符串。写成 `const` 声明在文件后半段会是 TDZ —— 正是 task 29 的同一个坑。
 */
const PREFIX = '[dsh-vyra-agent-team]'

window.__ModuleLoader__.load({
  id: 'dsh-vyra-agent-team',
  factory(require) {
    // 真机二分点 1/2（task 30）：这一行出现 = bundle 被宿主的 `materialize()` 真正执行了。
    // 它**在** `require('react')` 之前打，所以 React 拿不到也能看到；不带 `console.error`，
    // 正常启动时它只是一条 info。
    console.info(PREFIX + ' factory called (materialized by the host loader)')
    const React = require('react')
    /**
     * ## `apply()` 绝不许 `return` 那个 `{ Panel, PanelIcon }`（task 30 的真根因）
     *
     * cordis 把插件函数的**返回值当 effect 来校验**（`Fiber._execute`）：函数收作 disposer；
     * `undefined` / `null` 放行；有 `then` 的等它；可迭代的逐个收；**其余对象一律
     * `throw new TypeError('Invalid effect')`**。`{ Panel, PanelIcon }` 正落进最后一格。
     *
     * 后果不是"抛出后继续"：`_execute` 的报错被 `_reload` 捕获后记在 fiber 上、epoch 打回
     * INACTIVE —— 于是 `entry.fiber.state` 永远不是 2（ACTIVE），宿主 `reconcile()` 最后那个
     * 循环就报 `client-modules: <id> is waiting for activation`，控制台只有一句
     * `web boot: warning: 1 entry did not activate`。侧栏自然没有入口。
     *
     * 组件本来就由 `entry.apply()` 自己注册进 slot 表（见 `lib/client/index.js`），宿主
     * **不读**这个返回值（`ClientEntries.create()` 的 JSDoc 写得很清楚）。所以这里**返回
     * `undefined`**。
     *
     * 验证在 `test/client-loader.test.mjs`：它用**真 cordis**（从 asar 解出来的）跑这条路径，
     * 返回对象就红 —— 这正是前四轮用例漏掉的那一环（那些用例都走的是手写的 ctx 替身）。
     *
     * @type {WeakMap<object, { Panel: Function, PanelIcon: Function }>}
     */
    const applied = new WeakMap()
    /** 每次 `apply()` 都重试；成功一次就缓存，不再重建。**失败什么都不缓存** —— 见 `load()`。 */
    let loaded = null
    const load = () => {
      if (loaded !== null) return loaded
      try {
        const modules = buildModules()
        // `buildModules()` keys by file name (`index.js`, `data.js`, …); the entry is the client index.
        const entry = modules['client/index.js'] ?? modules['index.js']
        if (typeof entry?.apply !== 'function') {
          throw new Error('agent-team client: client/index.js did not load (no apply()); modules: ' + Object.keys(modules).join(', '))
        }
        loaded = entry
        return entry
      } catch (error) {
        // 不吞：宿主日志里一行 `[dsh-vyra-agent-team]`，比一句没有 reason 的 `loading` 有用得多。
        console.error(PREFIX + ' client bundle failed to build its modules; the panel will not appear:', error)
        throw new Error(PREFIX + ' client bundle failed to build its modules: ' + describe(error), { cause: error })
      }
    }

    return {
      // 宿主 `parseDshClient` 会把这里当成 cordis 的 `inject` 名（`Fibers.inject`）：
      // 每一个都必须在客户端 cordis 里真实存在，否则 fiber 永远停在 `pending`。
      // `slots` 由 `@deepseek-ai/dsh-client-ui-slots` 提供，`locale` 由
      // `@deepseek-ai/dsh-client-locale` 提供 —— 两者都在 asar 里核过（见 README §宿主契约）。
      inject: ['slots', 'locale'],
      /**
       * @param {object} ctx - 宿主注入的 ctx（`slots` + `locale`）。
       * @param {{ view?: 'bots'|'classic' }} [options] - 视图选择。宿主不传 → 缺省 `'bots'`。
       * @returns {void} **必须**是 `undefined` —— 见上面「apply() 绝不许 return 普通对象」。
       */
      apply(ctx, options) {
        // 真机二分点 2/2（task 30）：这一行出现 = cordis 真的调用了 `apply()`（它的 `inject`
        // 等到了 `slots` 与 `locale`）。有第一行、没有这一行 = 注入没满足或 cordis 装配问题。
        console.info(PREFIX + ' apply called (slots=' + typeof ctx?.slots + ', locale=' + typeof ctx?.locale + ')')
        if (applied.has(ctx)) return
        const entry = load()
        // 组件只建**一次**：`entry.apply()` 把同一对 `Panel` / `PanelIcon` 注册进两个 slot。
        // 这两者都必须是 React 组件本身（不是 `() => h(Panel)`：宿主每帧调用它，箭头函数每次都
        // 是新类型，整棵子树会被卸载重挂）。
        let components
        try {
          components = entry.apply(ctx, {
            h: React.createElement,
            useState: React.useState,
            useEffect: React.useEffect,
            useRef: React.useRef,
            useCallback: React.useCallback,
            useMemo: React.useMemo,
            fetchImpl: typeof window.fetch === 'function' ? window.fetch.bind(window) : undefined,
            // 样式注入要往宿主 document 上挂 `<style>`（`lib/client/styles.js`）。显式传，而不是
            // 让 `styles.js` 去摸全局：这个 bundle 在宿主的 apply() 里执行，`document` 是宿主的
            // 事实，传进去也让用例能注入替身。
            document: typeof window.document !== 'undefined' ? window.document : undefined,
            // ★ 视图选择：**缺省 `bots`**（M5 的交付形态）——宿主不传这个字段，所以真机拿到的就是
            //   先列 Bot 的那一组组件。`dsh-client-modules` 没有"用户设定视图"的通道，这里也就不
            //   读任何宿主配置。
            //
            // ★ **必须透传**：这个 bundle 的 `apply(ctx, options)` 转发给 `entry.apply()`，如果只
            //   传 `ctx`，用例（或将来任何调用方）在第二参上给的 `view` 会被这里悄悄吃掉 —— 真机
            //   上就出现过"传了 `{ view: 'classic' }` 却渲染出 Bot 视图"（DBG 打印：入参
            //   `{view:'bots'}`）。宿主本身不传第二参，所以缺省仍然落到 `'bots'`。
            view: options?.view === 'classic' ? 'classic' : 'bots',
          })
        } catch (error) {
          // `entry.apply()` 自己的报错已经带了 `dsh-vyra-agent-team client:` 前缀（见
          // `lib/client/index.js`）；这里只保证**任何**异常在宿主日志里都能搜到。
          console.error(PREFIX + ' client bundle apply() failed; the panel will not appear:', error)
          throw error instanceof Error && error.message.startsWith(PREFIX)
            ? error
            : new Error(PREFIX + ' client bundle apply() failed: ' + describe(error), { cause: error })
        }
        applied.set(ctx, components)
        // 注册已经由 `entry.apply()` 完成（`ctx.slots.inject(...)`）。**不返回** components：
        // cordis 把插件函数的返回值当 effect 校验，普通对象 `{Panel, PanelIcon}` 直接触发
        // `TypeError: Invalid effect`，fiber 永远到不了 ACTIVE —— task 30 的真根因。
        return undefined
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
 * 把任意 throw 出来的东西描述成一行。
 * @param {unknown} error
 * @returns {string}
 */
function describe(error) {
  if (error instanceof Error) return error.message
  try {
    return String(error)
  } catch {
    return 'unknown error'
  }
}

/**
 * 求值模块表。每个模块的 ESM 顶层 `import {…} from '…'` 换成 `__require('…')`、`export`
 * 换成往 `__exports` 上挂 —— 只认本仓库这几个文件用到的那几种写法（没有默认导出、没有
 * `export *`、没有动态 `import`）。模块之间**没有环**，按 `SOURCE_ORDER` 顺序递归即可。
 *
 * **它只被 `apply()` 调用，绝不在 factory 的同步路径里调用**：见文件头"factory 必须先进后退"。
 *
 * @returns {Record<string, object>} 以文件名（`data.js` / `index.js` / …）为键的导出表。
 */
function buildModules() {
  const cache = Object.create(null)
  const load = (id) => {
    if (Object.hasOwn(cache, id)) return cache[id]
    const source = SOURCES[id]
    if (typeof source !== 'string') throw new Error('missing module ' + id)
    const exports = {}
    cache[id] = exports
    let factory
    try {
      factory = new Function('__require', '__exports', rewrite(source, id) + '\n//# sourceURL=agent-team/' + id)
    } catch (error) {
      throw new Error('cannot compile module ' + id + ': ' + describe(error), { cause: error })
    }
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
})()

// @@GENERATED-END@@
