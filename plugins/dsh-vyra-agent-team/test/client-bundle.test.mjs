// Task 29  -  the bundle must FINISH materializing.
//
// Why this file exists: 1001 tests were green while the generated `client.js` threw
// `ReferenceError: Cannot access 'SOURCE_ORDER' before initialization` on every call of
// `factory(require)`. The host registers the factory when the script runs, then materializes it later
// and uses the return value verbatim:
//
//   materialize(id) { const record = { exports: registered.factory(makeRequire(ownerId, edges)), … } }
//
// and it never checks that `exports` is an object  - so the failure surfaced at the very end of web
// boot as `dsh-vyra-agent-team: loading` with no reason, and the sidebar row these other cases
// prove `apply()` registers never had a bundle to come from.
//
// Every other case in this plugin stops one step short:
//
//   * `client-panel.test.mjs` captures the definition off `__ModuleLoader__.load` and calls
//     `factory` from then on (in `bootBundle`, `loadBundle().factory(...)`)  -  which is exactly
//     the host's order, but only once the definition has been captured *successfully*;
//   * `build-client.mjs --check` compares text, so a bundle that is faithfully down to date with
//     source is still allowed to be broken;
//   * `vm.runInNewContext` only runs the top-level script, which for this bundle is just `load()`.
//
// So this file loads the REAL generated `client.js` and does what `dsh-client-modules` does, in its
// order, on the object it hands back. The fake host is stricter than the host where it matters:
//
//   * `load()` is the ONLY thing that sees the script; the factory is stored and called afterwards
//     from `test()`, so an exception in the factory is attributable to the factory, not the script;
//   * a factory that throws or hands back a non-object is recorded as a host-shaped failure and
//     reported with the message, instead of failing later with `undefined.apply`;
//   * `console.error` is captured, so "any silent-ish failure must at least log one prefixed line"
//     is an assertion, not a preference.
//
//   node --test plugins/dsh-vyra-agent-team/test/client-bundle.test.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import vm from 'node:vm'

const ROOT = new URL('../', import.meta.url)
const bundleSource = readFileSync(new URL('client.js', ROOT), 'utf8')

/** The package name the host composes the boot graph from (`package.json` `name`). */
const PACKAGE_NAME = JSON.parse(readFileSync(new URL('package.json', ROOT), 'utf8')).name

/** Every diagnostic this bundle prints must start with this: that is how a user greps the console. */
const PREFIX = '[dsh-vyra-agent-team]'

/**
 * A React stub with the hooks `apply()` reads. It is deliberately *not* a renderer: this file is
 * about materialization, not about what the panel draws (that is `client-panel.test.mjs`'s job).
 */
function createReactStub() {
  return {
    createElement: (type, props, ...children) => ({ type, props: { ...props, children } }),
    Fragment: Symbol('Fragment'),
    useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
    useEffect: () => {},
    useLayoutEffect: () => {},
    useRef: (initial) => ({ current: initial }),
    useCallback: (callback) => callback,
    useMemo: (factory) => factory(),
    useContext: () => ({}),
    memo: (component) => component,
  }
}

/** The DOM surfaces `lib/client/styles.js` touches when `apply()` installs the stylesheet. */
function createDocumentStub(appended) {
  const element = (tagName) => ({
    tagName: String(tagName).toUpperCase(),
    id: '',
    textContent: '',
    attributes: {},
    children: [],
    setAttribute(name, value) {
      this.attributes[name] = value
    },
    getAttribute(name) {
      return this.attributes[name] ?? null
    },
    appendChild(child) {
      this.children.push(child)
      return child
    },
    append(child) {
      return this.appendChild(child)
    },
    remove() {},
  })
  return {
    head: {
      append: (child) => appended.push(child),
      appendChild: (child) => {
        appended.push(child)
        return child
      },
    },
    body: element('body'),
    createElement: element,
    getElementById: () => null,
    querySelectorAll: () => [],
    documentElement: element('html'),
  }
}

/**
 * Run `client.js` the way the host does and return the definition it registered.
 *
 * The script only registers (`load()`); nothing here calls the factory yet  -  that is the host's
 * order (`arriveGraphRow` → `materialize`), and keeping the two apart is what lets a factory
 * failure be reported as a factory failure.
 *
 * @returns {{ id: string, factory: Function, window: object, document: object, appended: object[] }}
 */
function registerBundle() {
  const registrations = []
  const appended = []
  const document = createDocumentStub(appended)
  const window = {
    __ModuleLoader__: { load: (definition) => registrations.push(definition) },
    // A real browser window always has `fetch` and `document`; the bundle binds both in apply().
    fetch: () => Promise.reject(new Error('no network in the materialization test')),
    document,
  }
  window.window = window
  const sandbox = { window, document, console, Date, Promise, JSON, Error, URL, setTimeout, clearTimeout, queueMicrotask }
  sandbox.globalThis = sandbox
  vm.runInNewContext(bundleSource, sandbox, { filename: 'client.js' })
  assert.equal(registrations.length, 1, 'the script calls __ModuleLoader__.load exactly once')
  const [definition] = registrations
  assert.equal(typeof definition.factory, 'function', 'the registration carries a factory')
  return { ...definition, window, document, appended }
}

/**
 * What `ClientModuleSystem#materialize(id)` does with a registration, minus the parts that need the
 * rest of the module system: call the factory with the host's `require`, keep its return value.
 * A throw or a non-object return is a *recorded* failure here (the host would carry `undefined`
 * onward and the entry would sit at `loading` with an empty reason).
 */
function materialize(registration, react) {
  const required = []
  const result = { exports: undefined, error: null }
  try {
    result.exports = registration.factory((specifier) => {
      required.push(specifier)
      if (specifier === 'react') return react
      // The host seed words are the shell's modules; a bundle requiring anything else is a build
      // drift, and the real loader throws for it too.
      throw new Error(`client-modules: require("${specifier}") missed the module table`)
    })
  } catch (error) {
    result.error = error
  }
  // Stricter than the host on purpose (task 29): the real `materialize()` stores whatever came back
  // and never looks at it, so a `undefined` export walks on until it is a mute `loading` entry.
  // Here it is a failure at the point it happens.
  if (result.error === null && (typeof result.exports !== 'object' || result.exports === null)) {
    result.error = new Error(`factory returned ${result.exports === null ? 'null' : typeof result.exports}, not the entry object`)
  }
  result.required = required
  return result
}

/** Capture everything the bundle writes to the console while `run` executes. */
function withCapturedConsole(run) {
  const lines = []
  const original = { error: console.error, warn: console.warn, log: console.log }
  console.error = (...args) => lines.push(['error', args.map(String).join(' ')])
  console.warn = (...args) => lines.push(['warn', args.map(String).join(' ')])
  console.log = (...args) => lines.push(['log', args.map(String).join(' ')])
  try {
    const value = run()
    return { value, lines }
  } finally {
    console.error = original.error
    console.warn = original.warn
    console.log = original.log
  }
}

// ---------------------------------------------------------------------------
// The case the old suite was missing
// ---------------------------------------------------------------------------

test('★ 29: the real client.js materializes  -  factory(require) SYNCHRONOUSLY returns the entry object', { timeout: 5000 }, () => {
  const registration = registerBundle()
  // The host looks the factory up by the entry id; `stripClientSuffix` means the package name and
  // `${name}/client` both land here, and `register()` keys `factories` by that same id.
  assert.equal(registration.id, PACKAGE_NAME, 'registers under the package name the boot graph is composed from')

  const react = createReactStub()
  const { value, lines } = withCapturedConsole(() => materialize(registration, react))
  assert.equal(value.error, null, 'factory(require) threw: ' + String(value.error && (value.error.stack ?? value.error.message)))
  assert.ok(lines.length === 0, 'a successful materialization logs nothing: ' + JSON.stringify(lines))
  // The host's own contract, verbatim: `const exports = registered.factory(require)` and then
  // `exports.apply(...)` from the cordis entry. An `undefined` here is the `loading`-forever bug.
  const entry = value.exports
  assert.equal(typeof entry, 'object', `factory returned ${typeof entry}, not the entry object`)
  assert.notEqual(entry, null, 'factory returned null')
  assert.equal(typeof entry.apply, 'function', 'typeof exports.apply === "function"')

  // The face the entry descriptor relies on (the host reads it when it wires services).
  assert.equal(Array.isArray(entry.inject), true, 'inject is the service list cordis waits on')
  assert.deepEqual([...entry.inject], ['slots', 'locale'])

  // The factory's synchronous path stays small: the inlined modules (one `new Function` each) and
  // the stylesheet belong to `apply()`. Deferring them is what keeps the factory from throwing.
  assert.equal(registration.window.__DSH_TEAM_CLIENT__, undefined, 'no module table is built inside the factory')
  assert.equal(registration.appended.length, 0, 'no <style> is appended inside the factory')
  assert.deepEqual(value.required, ['react'], 'require() is used for the host React and nothing else')
})

test('★ 29: apply() builds the modules, installs the stylesheet and registers both slots', { timeout: 5000 }, () => {
  const registration = registerBundle()
  const react = createReactStub()
  const client = createHostCtx('zh')
  const { value, lines } = withCapturedConsole(() => materialize(registration, react))
  assert.equal(value.error, null, 'factory threw: ' + String(value.error))
  const entry = value.exports

  const returned = entry.apply(client.ctx)
  assert.ok(lines.length === 0, 'a healthy apply() logs nothing: ' + JSON.stringify(lines))
  // cordis reads a plugin's return value as an effect: a plain object is `TypeError: Invalid effect`
  // (task 30). The components are in the slot registry, which is what the host renders.
  assert.equal(returned, undefined, 'apply() returns undefined, not the component pair')

  // The module table exists only now  -  built by apply(), keyed by file basename.
  const moduleTable = registration.window.__DSH_TEAM_CLIENT__
  assert.equal(typeof moduleTable, 'object', 'apply() built the inlined module table')
  // `markdown.js` / `markdown-view.js` 是 2026-12-10 加的（群聊 Markdown 渲染）：
  // 解析器与 vnode 渲染分两个文件，两个都必须进表，否则 `import` 在线上就是 404。
  assert.deepEqual(
    Object.keys(moduleTable).sort(),
    ['archive-view.js', 'badges.js', 'bot-card.js', 'bot-first.js', 'bot-manager.js', 'capabilities.js', 'chat-window.js', 'constants.js', 'data.js', 'editor-choices.js', 'editor-fields.js', 'graph-view-mode.js', 'graph-view.js', 'graph.js', 'icons.js', 'index.js', 'locales.js', 'markdown-view.js', 'markdown.js', 'mention-source.js', 'model-settings.js', 'overlay-model.js', 'overlay-view.js', 'overview.js', 'panel.js', 'plan-view.js', 'styles.js', 'task-detail.js'],
    'every inlined module is in the table: ' + Object.keys(moduleTable ?? {}).join(', '),
  )
  assert.equal(typeof moduleTable['index.js'].apply, 'function', 'the entry module is in the table under index.js')

  // The slots the sidebar row / main outlet / activity floater depend on.
  // ⚠️ `@` agent 类目**不是 slot** —— 它是宿主 `inputTriggers` 的一个 source（见 `mention-source.js`）。
  assert.deepEqual([...client.injected].sort(), ['main', 'shell.overlay', 'sidebar.panellist'])
  assert.equal(client.entriesOf('sidebar.panellist').length, 1)
  assert.equal(client.entriesOf('main').length, 1)
  assert.equal(client.entriesOf('shell.overlay').length, 1, '★ 活动浮层只登记一次（重复登记会在浮层里画两遍）')
  assert.equal(typeof client.entriesOf('sidebar.panellist')[0].component, 'function', 'the sidebar holds an icon component')
  assert.equal(typeof client.entriesOf('main')[0].component, 'function', 'the main outlet holds the panel component')
  assert.equal(client.entriesOf('main')[0].descriptor.key, client.entriesOf('sidebar.panellist')[0].descriptor.id)

  // The stylesheet went in through `<style>`, produced by `document.createElement('style')`.
  assert.equal(registration.appended.length, 1, 'exactly one stylesheet was appended')
  const [style] = registration.appended
  assert.equal(style.tagName, 'STYLE')
  assert.equal(style.id, 'dsh-vyra-agent-team-styles')
  assert.match(style.textContent, /\.at-panel/u, 'the panel classes are in it')
  // The host claims untagged <style> elements; tagging it ourselves would make `removeOwnedStyles`
  // miss it after a hot reload.
  assert.equal(style.getAttribute('data-plugin'), null, 'the bundle does not tag its own <style>')

  // A second apply() on the same ctx is the host's repeat-create path: no second declaration, no
  // second style, and still nothing handed back (the guard returns before rebuilding anything).
  const again = entry.apply(client.ctx)
  assert.equal(again, undefined, 'the second apply() returns undefined too')
  assert.deepEqual([...client.injected].sort(), ['main', 'shell.overlay', 'sidebar.panellist'], 'the slots were declared once (three seats, not six): ' + client.injected.join(', '))
  assert.equal(client.entriesOf('main').length, 1, 'the main outlet still holds exactly one entry')
  assert.equal(client.entriesOf('shell.overlay').length, 1, 'and the activity floater still holds exactly one')
  assert.equal(registration.appended.length, 1, 'no duplicate stylesheet')
})

// ---------------------------------------------------------------------------
// The failure path must be diagnosable, not silent
//
// A note on what CANNOT be pinned here: `load()`'s build-failure `catch` and `apply()`'s `catch` are
// both reporting branches. The build branch sits inside the apply branch, so they share one line.
// The build branch is unreachable from a healthy bundle  -  the inlined modules are static text, and
// `client.js` has exactly one `new Function` compile site  -  so no fixture can make it throw without
// rewriting the product. What IS pinned is that the build happens inside the lazy load rather than
// in the factory (that is the TDZ regression this task fixed), and that a throw reaching `apply()`
// is reported once, prefixed.
// ---------------------------------------------------------------------------

test('★ 29: an apply() that throws is at least logged with the bundle prefix', { timeout: 5000 }, () => {
  // The `apply()` half of the rule "any synchronous throw carries `[dsh-vyra-agent-team]`": the
  // error keeps the plugin prefix and one prefixed line reaches the console. (The other branch
  //  -  `load()`'s build-failure reporting  -  cannot be reached from a healthy static bundle; see
  // the note above this section.)
  const registration = registerBundle()
  const react = createReactStub()
  const entry = materialize(registration, react).exports
  assert.equal(typeof entry.apply, 'function', 'the healthy materialization worked')
  const client = createHostCtx('zh')
  // A host whose locale service is broken: `bind()` throws on the first line of `apply()`.
  const busted = {
    slots: client.ctx.slots,
    locale: { ...client.ctx.locale, bind: () => { throw new Error('locale service is broken') } },
    effect: (fn) => fn(),
  }
  const { lines } = withCapturedConsole(() => {
    assert.throws(() => entry.apply(busted), (error) => {
      assert.ok(error instanceof Error)
      assert.ok(error.message.startsWith(PREFIX), 'the message is greppable: ' + error.message)
      assert.match(error.message, /locale service is broken/u, 'the underlying reason survives: ' + error.message)
      return true
    })
  })
  assert.ok(lines.length >= 1, 'the failure left a line in the console')
  assert.ok(
    lines.some(([level, line]) => level === 'error' && line.startsWith(PREFIX)),
    'at least one console.error line carries the prefix: ' + JSON.stringify(lines),
  )
  assert.deepEqual(client.injected, [], 'nothing was registered by the failed apply()')
})

test('★ 29: a throw inside apply() is logged ONCE, prefixed and with its cause', { timeout: 5000 }, () => {
  // Two promises about the failure path, both of them things a user can observe:
  //
  //   1. the failure is loud and greppable  -  one `console.error` line starting with
  //      `[dsh-vyra-agent-team]` that contains the cause, not another mute `loading`;
  //   2. it caches nothing: the next `apply()` on a working host installs the panel. A host calls
  //      `create()` again (a reload, a reconciliation), and a sticky failure would keep the panel
  //      dead for the rest of the session.
  //
  // The throw comes from the one seam the bundle hands out that this test can move  -  the host
  // `require('react')`. `client.js` reads `React.useState` on the first line of `apply()` (to pass it
  // to the panel), so a sabotage there lands in `apply()`'s reporting `catch`. (`load()` has its own
  // catch with the same shape; it sits *inside* this one, so either stage reports exactly once.)
  const registration = registerBundle()
  const saboteur = createReactStub()
  Object.defineProperty(saboteur, 'useState', {
    get() {
      throw new Error('sabotaged react bridge')
    },
  })
  const entry = materialize(registration, saboteur).exports
  assert.equal(typeof entry.apply, 'function', 'materialization itself succeeded (the throw belongs to apply)')

  const client = createHostCtx('zh')
  const { lines } = withCapturedConsole(() => {
    assert.throws(() => entry.apply(client.ctx), (error) => {
      assert.ok(error.message.startsWith(PREFIX), 'the message is greppable: ' + error.message)
      assert.match(error.message, /sabotaged react bridge/u, 'and keeps the underlying reason: ' + error.message)
      return true
    })
  })
  const reported = lines.filter(([, line]) => line.startsWith(PREFIX))
  assert.equal(reported.length, 1, 'exactly one prefixed console line (no double reporting): ' + JSON.stringify(lines))
  assert.equal(reported[0][0], 'error', 'it is console.error, not a warning or a log')
  assert.match(reported[0][1], /sabotaged react bridge/u, 'the console line names the cause, not just "something failed"')
  assert.deepEqual(client.injected, [], 'a failed apply() registers nothing')

  // Nothing was cached by the failure: a healthy bridge (a fresh factory, hence a fresh bundle)
  // installs the panel on the very next apply().
  const healed = registerBundle()
  const healthy = materialize(healed, createReactStub()).exports
  const healedCtx = createHostCtx('zh')
  withCapturedConsole(() => healthy.apply(healedCtx.ctx))
  assert.equal(healedCtx.entriesOf('main').length, 1, 'a later, healthy apply() still registers the panel')
})

test('★ 29: an apply() that fails is logged with the bundle prefix, and the next apply() recovers', { timeout: 5000 }, () => {
  // Two promises about the failure path, both of them things a user can observe:
  //
  //   1. the failure is loud and greppable (`console.error` with the `[dsh-vyra-agent-team]` prefix),
  //      not another mute `loading`;
  //   2. it caches nothing  -  the load is re-attempted by the next `apply()`, because a host can
  //      call `create()` again (a reload, a reconciliation) and a sticky failure would keep the
  //      panel dead for the rest of the session.
  //
  // The first failure is `lib/client/index.js`'s own precondition: a ctx with no slot service. That
  // check runs before the module body (so it is not a build failure), and its throw reaches the
  // bundle's `catch` **after** the load committed  -  exactly the state M6 in the mutation table
  // leaves behind if the catch branch is made to cache.
  const registration = registerBundle()
  const react = createReactStub()
  const entry = materialize(registration, react).exports
  const client = createHostCtx('zh')
  const broken = { locale: client.ctx.locale, effect: (fn) => fn() }

  const { lines } = withCapturedConsole(() => {
    assert.throws(() => entry.apply(broken), (error) => {
      assert.ok(error instanceof Error)
      assert.ok(error.message.startsWith(PREFIX), 'the message is greppable: ' + error.message)
      return true
    })
  })
  assert.ok(lines.length >= 1, 'the failure left a line in the console')
  assert.ok(
    lines.every(([level, line]) => level === 'error' && line.startsWith(PREFIX)),
    'every logged line is a prefixed console.error: ' + JSON.stringify(lines),
  )
  assert.deepEqual(client.injected, [], 'nothing was registered by the failed apply()')

  // The same entry, a healthy ctx: what the failed attempt learned is reused, not remembered as failure.
  const { value } = withCapturedConsole(() => entry.apply(client.ctx))
  assert.equal(value, undefined, 'the retried apply() returns undefined')
  assert.equal(client.entriesOf('main').length, 1, 'and the panel really registers on the retry')
  assert.equal(typeof client.entriesOf('main')[0].component, 'function', 'the main outlet holds the panel component')
  assert.equal(registration.appended.length, 1, 'the stylesheet is installed once, on the successful call')
})

/**
 * The smallest ctx that satisfies `lib/client/index.js`'s preconditions and records what it does,
 * shaped after the host's `slots`/`locale` services.
 *
 * @param {string} language
 */
function createHostCtx(language) {
  const injected = []
  const registrations = []
  let inInject = false
  const dictionaries = new Map()
  const slots = {
    inject(name, callback) {
      injected.push(name)
      inInject = true
      try {
        callback()
      } finally {
        inInject = false
      }
      return () => {}
    },
    register(descriptor, component) {
      if (!inInject) throw new Error(`slots.register("${descriptor?.name}") outside a slots.inject declaration`)
      registrations.push({ descriptor, component })
      return () => {}
    },
  }
  const locale = {
    getSnapshot: () => ({ active: language, locales: ['zh', 'en'], revision: 0 }),
    subscribe: () => () => {},
    bind: () => (key) => dictionaries.get('dsh-vyra-agent-team')?.[language]?.[key] ?? key,
    register: (ns, tables) => {
      dictionaries.set(ns, tables)
      return () => dictionaries.delete(ns)
    },
  }
  const ctx = {
    slots,
    locale,
    effect(execute) {
      return execute()
    },
  }
  return {
    ctx,
    injected,
    registrations,
    entriesOf: (name) => registrations.filter((entry) => entry.descriptor.name === name),
  }
}
