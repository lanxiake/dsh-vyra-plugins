// Task 28 — the panel's stylesheet: does it exist, does it reach the document, does the HOST's own
// style-claimer own it, and does it stay inside the host's layout rules?
//
// Why this file exists: `lib/client/index.js` has rendered `.at-panel` / `.at-card` / `.at-head`
// since task 24, but **no CSS targeting them existed anywhere** — the panel shipped as a bare
// `<section>` with stacked `<li>`s. Unit tests could not see it, because they only ever assert
// class NAMES. These cases assert the stylesheet itself, the way the host consumes it.
//
// The claim logic below is a **transcription of the installed asar**
// (`dsh-client-modules/lib/client.js`), not an invention:
//
//   const untaggedStyles = () => new Set(document.querySelectorAll(`style:not([data-plugin])`));
//   const claimStyles = (id, before) => {
//     if (typeof document === `undefined`) return [];
//     for (const el of untaggedStyles()) if (!before.has(el)) el.setAttribute(`data-plugin`, id);
//     const owned = [];
//     for (const el of document.querySelectorAll(`style[data-plugin=${JSON.stringify(id)}]`)) owned.push(...);
//     return owned;
//   }
//
// Deviations from the host are all **stricter**:
//   * the DOM stub really maintains `children` (appendChild / remove), so double-append is visible
//     instead of silently absorbed;
//   * `querySelectorAll` is exact for the two selectors the host actually uses and throws on
//     anything else, so a test can never "pass" against a selector the norefused to implement;
//   * `getElementById` is implemented, so the dedupe path is exercised rather than skipped.
//
//   node --test plugins/dsh-vyra-agent-team/test/client-styles.test.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import vm from 'node:vm'

const ROOT = new URL('../', import.meta.url)
const read = (relative) => readFileSync(new URL(relative, ROOT), 'utf8')

/**
 * The host token names this installation actually defines.
 *
 * Derived from `@deepseek-ai/dsh-client-ui-theme/lib`'s `--dsw-*` declarations in the installed
 * asar (450 names). Pinned here as a literal so the test does not depend on the asar at run time;
 * the subset below is every token this plugin touches. A token that is not on this list fails the
 * suite — that is the guard the "120 invalid var()" incident in a sibling plugin taught us.
 *
 * @type {ReadonlyArray<string>}
 */
const HOST_TOKENS = Object.freeze([
  '--dsw-alias-bg-layer-1', '--dsw-alias-bg-layer-2',
  /**
   * 2026-12-10 加：Markdown 渲染需要"再深一层"的底衬（行内代码 / 代码块 / 表头）。
   *
   * 加之前按字节搜过安装包，确认宿主**真的定义**了它们：
   *   --dsw-alias-bg-layer-3  41 处
   *   --dsw-font-mono         14 处
   * 脚本留在 `scripts/probe-host-tokens.mjs`，任何人都能重跑复核。
   * 这两个名字不是照着变量名"猜"出来的 —— 猜正是这个用例要挡的事。
   */
  '--dsw-alias-bg-layer-3', '--dsw-font-mono',
  '--dsw-alias-border-l1', '--dsw-alias-border-l2',
  '--dsw-alias-label-primary', '--dsw-alias-label-secondary', '--dsw-alias-label-tertiary',
  '--dsw-alias-state-business-primary', '--dsw-alias-state-error-primary',
  '--dsw-alias-state-idle-primary', '--dsw-alias-state-success-primary', '--dsw-alias-state-warn-primary',
  '--dsw-radius-sm', '--dsw-radius-md',
  '--dsw-font-m-18', '--dsw-font-s-14',
])

// ---------------------------------------------------------------------------
// A DOM stub that really carries children
// ---------------------------------------------------------------------------

/** Build the smallest document the stylesheet code + `claimStyles()` need. */
function createDocument() {
  const head = {
    children: [],
    appendChild(node) {
      if (!this.children.includes(node)) this.children.push(node)
      node.parentNode = this
      return node
    },
    removeChild(node) {
      const at = this.children.indexOf(node)
      if (at === -1) throw new Error('removeChild: not a child')
      this.children.splice(at, 1)
      node.parentNode = null
      return node
    },
  }
  const all = () => head.children
  const doc = {
    head,
    documentElement: head,
    createElement(tag) {
      const el = {
        tagName: String(tag).toUpperCase(),
        id: '',
        textContent: '',
        attributes: {},
        parentNode: null,
        setAttribute(name, value) {
          this.attributes[name] = String(value)
        },
        getAttribute(name) {
          return Object.hasOwn(this.attributes, name) ? this.attributes[name] : null
        },
        remove() {
          if (this.parentNode !== null) this.parentNode.removeChild(this)
        },
      }
      return el
    },
    getElementById(id) {
      return all().find((node) => node.id === id) ?? null
    },
    /** Only the two selectors the host uses; anything else is a test bug, not a silent pass. */
    querySelectorAll(selector) {
      if (selector === 'style:not([data-plugin])') {
        return all().filter((node) => node.tagName === 'STYLE' && !Object.hasOwn(node.attributes, 'data-plugin'))
      }
      // `removeOwnedStyles` sweeps by presence of the attribute alone.
      if (selector === 'style[data-plugin]') {
        return all().filter((node) => node.tagName === 'STYLE' && Object.hasOwn(node.attributes, 'data-plugin'))
      }
      const match = /^style\[data-plugin=(".*")\]$/u.exec(selector)
      if (match !== null) {
        const want = JSON.parse(match[1])
        return all().filter((node) => node.tagName === 'STYLE' && node.attributes['data-plugin'] === want)
      }
      throw new Error(`createDocument: unsupported selector ${JSON.stringify(selector)}`)
    },
  }
  return doc
}

/**
 * The host's `claimStyles` + `removeOwnedStyles`, transcribed from the installed asar.
 *
 * @param {object} document
 * @param {string} id
 * @param {Set<object>} before - `untaggedStyles()` sampled right before the bundle ran
 * @returns {string[]} what `claimStyles` returns (the owned `data-plugin-css` values)
 */
function claimStyles(document, id, before) {
  for (const el of document.querySelectorAll('style:not([data-plugin])')) {
    if (!before.has(el)) el.setAttribute('data-plugin', id)
  }
  const owned = []
  for (const el of document.querySelectorAll(`style[data-plugin=${JSON.stringify(id)}]`)) {
    owned.push(el.getAttribute('data-plugin-css') ?? id)
  }
  return owned
}

/** The host's `removeOwnedStyles(id)`. */
function removeOwnedStyles(document, id) {
  for (const el of document.querySelectorAll('style[data-plugin]')) {
    if (el.getAttribute('data-plugin') === id) el.remove()
  }
}

// ---------------------------------------------------------------------------
// Load the real module (for helpers) and the real bundle (for the wiring)
// ---------------------------------------------------------------------------

const styles = await import(new URL('lib/client/styles.js', ROOT).href)
const bundleSource = read('client.js')

/**
 * Evaluate `client.js` exactly like the host does and run `apply()`, with a document stub.
 *
 * @param {object} document
 * @returns {{ ctx: object, components: object, disposers: Array<() => void>, effects: object[] }}
 */
function bootWithDocument(document) {
  const calls = []
  const sandbox = {
    window: {
      __ModuleLoader__: { load: (definition) => calls.push(definition) },
      fetch: () => Promise.reject(new Error('no network in this test')),
      document,
    },
    document,
    console,
    setTimeout: () => ({ cancel: () => {} }),
    clearTimeout: () => {},
    queueMicrotask,
    Date, Promise, JSON, Error, Object, Array, Map, Set, Math, String, Number, Symbol, TypeError, URL,
  }
  sandbox.globalThis = sandbox
  sandbox.window.window = sandbox.window
  vm.runInNewContext(bundleSource, sandbox, { filename: 'client.js' })
  assert.equal(calls.length, 1)

  const reactStub = {
    createElement: (type, props, ...children) => ({ type, props: { ...props, children } }),
    useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
    useEffect: () => {},
    useRef: (initial) => ({ current: initial }),
    useCallback: (callback) => callback,
    useMemo: (factory) => factory(),
  }
  const exports = calls[0].factory((name) => {
    if (name !== 'react') throw new Error(`unexpected require(${name})`)
    return reactStub
  })

  const dispose = []
  const effects = []
  const ctx = {
    slots: {
      inject: (name, callback) => {
        callback()
        return () => {}
      },
      register: () => () => {},
    },
    locale: {
      getSnapshot: () => ({ active: 'zh', locales: ['zh', 'en'], revision: 0 }),
      subscribe: () => () => {},
      bind: () => (key) => key,
      register: () => () => {},
    },
    effect(execute, label) {
      effects.push(label)
      // cordis `_execute`: only a SYNCHRONOUS function return is collected as a disposer.
      const result = execute()
      if (typeof result === 'function') dispose.push(result)
      return result
    },
  }
  const components = exports.apply(ctx)
  return { ctx, components, disposers: dispose, effects, sandbox }
}

// ---------------------------------------------------------------------------
// 1. The stylesheet exists at all (the bug this file is for)
// ---------------------------------------------------------------------------

test('★ 28: a stylesheet for the panel classes exists — the panel is not shipped unstyled', { timeout: 5000 }, async () => {
  assert.equal(typeof styles.CSS, 'string', 'styles.js exports a CSS string')
  assert.ok(styles.CSS.length > 1200, `the stylesheet carries real rules, got ${styles.CSS.length} chars`)

  // Every class the panel actually renders must be styled. Taken from the renderer, not from prose.
  const rendered = new Set()
  for (const source of [read('lib/client/index.js')]) {
    for (const match of source.matchAll(/className: '([a-z][a-z0-9-]*)'/gu)) rendered.add(match[1])
    // Template-literal classes (`at-card ${…}`, `at-task ${…}`) and the badge helper.
    for (const match of source.matchAll(/className: `([a-z][a-z0-9-]*) /gu)) rendered.add(match[1])
  }
  // `at-badge` is built by a helper (`badgeClass()` returns `at-badge at-badge--<x>`), so it never
  // appears as a literal class in the renderer; assert the helper instead of hard-coding a pass.
  assert.match(read('lib/client/panel.js'), /return `at-badge at-badge--\$\{/u, 'badgeClass() emits at-badge')
  rendered.add('at-badge')
  for (const required of ['at-panel', 'at-head', 'at-title', 'at-agents', 'at-card', 'at-card-name', 'at-card-sub', 'at-tasks', 'at-task', 'at-task-subject', 'at-btn', 'at-notice', 'at-badge']) {
    assert.equal(rendered.has(required), true, `${required} is a class the renderer emits`)
    assert.match(styles.CSS, new RegExp(`\\.${required}[{,:]`, 'u'), `.${required} has a rule in the stylesheet`)
  }
})

test('★ 28: every var(--…) in the stylesheet names a token this host really defines', { timeout: 5000 }, async () => {
  const used = [...new Set([...styles.CSS.matchAll(/var\((--dsw-[a-z0-9-]+)/gu)].map((match) => match[1]))]
  assert.ok(used.length > 8, 'the sheet really uses host tokens for colour/spacing')
  const unknown = used.filter((token) => !HOST_TOKENS.includes(token))
  assert.deepEqual(unknown, [], `no invented tokens (a sibling plugin shipped 120 dead var()s): ${unknown.join(', ')}`)

  // The exported whitelist and the sheet must describe the same set — no drift either way.
  const declared = [...styles.HOST_TOKENS]
  assert.deepEqual([...declared].sort(), [...used].sort(), 'HOST_TOKENS lists exactly what the CSS uses')

  // And nothing outside `--dsw-*` is referenced (no `--wl-*`, no bare custom names).
  for (const match of styles.CSS.matchAll(/var\((--[a-z0-9-]+)/gu)) {
    assert.match(match[1], /^--dsw-/u, `only host tokens: ${match[1]}`)
  }
})

// ---------------------------------------------------------------------------
// 2. Layout discipline (the `.wl-root` lesson, encoded)
// ---------------------------------------------------------------------------

/**
 * 把样式表里"两族宿主强制浮层"的规则剔掉，只留下面板自己的。
 *
 * 按 `}` 切块之后，每一块形如 `.prev{…}` 或 `…}.prev{…`，所以不能用 `^\.at-ov` 锚死在
 * 块首 —— 要用"这一块里出现的**最后一个**选择器是不是浮层"来判断，或者干脆只剔除
 * 那些**包含**浮层类名的块。
 *
 * @param {string} css
 * @returns {string}
 */
function withoutHostFloats(css) {
  return css
    .split('}')
    .map((chunk) => chunk.trim())
    .filter((chunk) => chunk !== '')
    .filter((chunk) => !/\.at-ov[\w-]*\s*\{/u.test(chunk))
    .join('}')
}

test('★ 28: the panel never leaves the document flow (no absolute/fixed on the slot container)', { timeout: 5000 }, async () => {
  // The whole point of `.wl-root`'s regression: DSH panel slots sit in a STATIC parent, so an
  // absolutely positioned root covers the viewport and swallows the host chrome.
  //
  // ⚠️ 这条禁令**只适用于"住在我自己那张卡里"的东西**。唯一的例外是 `shell.overlay`
  // 的活动浮层 —— 它的 catalog 原话是 "Frame-wide floating layer, above every column"。
  // 除 `.at-ov*` 之外，任何规则都不许脱离文档流。
  //
  // （`@` agent 类目**没有**样式：它走宿主 `inputTriggers`，菜单由宿主渲染。）
  const ALLOWED = /\.at-ov[\w-]*\s*\{/u
  const outside = styles.CSS
    .split('}')
    .map((chunk) => chunk.trim())
    .filter((chunk) => chunk !== '')
    .filter((chunk) => !ALLOWED.test(chunk))
    .join('}')
  assert.doesNotMatch(outside, /position\s*:\s*(absolute|fixed)/iu, 'no absolute/fixed outside the activity floater')
  // `sticky` is not needed by this panel either; allowing it invites the same class of bug.
  assert.doesNotMatch(outside, /position\s*:\s*sticky/iu)
  // 活动浮层确实是 fixed（它是宿主给的独立层，不是被误放进主面板的）。
  assert.match(styles.CSS, /\.at-ov\{[^}]*position:fixed/u, '★ 只有活动浮层是 fixed')

  const panelRule = /\.at-panel\{([^}]*)\}/u.exec(styles.CSS)
  assert.ok(panelRule !== null, '.at-panel has a rule')
  const declarations = panelRule[1]
  assert.match(declarations, /height:100%/u, 'the root fills the slot height')
  assert.match(declarations, /display:flex/u, 'the root is a flex column')
  assert.match(declarations, /flex-direction:column/u)
  assert.match(declarations, /min-height:0/u, 'min-height:0 is what lets flex children shrink')
  assert.doesNotMatch(declarations, /position:/u, 'the root itself declares no positioning')

  const tasksRule = /\.at-tasks\{([^}]*)\}/u.exec(styles.CSS)
  assert.ok(tasksRule !== null)
  assert.match(tasksRule[1], /flex:1/u, 'the list grows into the remaining space')
  assert.match(tasksRule[1], /overflow:auto/u, 'and scrolls instead of overflowing the panel')
  assert.match(tasksRule[1], /min-height:0/u)

  // No vertical sidebar inside the panel (the other reported symptom).
  assert.doesNotMatch(styles.CSS, /\baside\b/u)
  assert.doesNotMatch(read('lib/client/index.js'), /h\(\s*'aside'/u, 'the panel renders no <aside>')
})

test('★ 28: cards and tasks are laid out in a row/grid, and wrap below ~720px', { timeout: 5000 }, async () => {
  // Members: an auto-filling grid (several cards per row), not a vertical stack of big blocks.
  const agents = /\.at-agents\{([^}]*)\}/u.exec(styles.CSS)
  assert.ok(agents !== null)
  assert.match(agents[1], /display:grid/u)
  assert.match(agents[1], /repeat\(auto-fill,minmax\(\d+px,1fr\)\)/u, 'cards fill the row and wrap by width')

  // Tasks: one row per task, badge | subject | folded count on the same line.
  const task = /\.at-task\{([^}]*)\}/u.exec(styles.CSS)
  assert.ok(task !== null)
  assert.match(task[1], /display:flex/u)
  assert.match(task[1], /align-items:center/u)

  // The name and its badge share a line (a wrapper element, not a bare stack of spans).
  const top = /\.at-card-top\{([^}]*)\}/u.exec(styles.CSS)
  assert.ok(top !== null, '.at-card-top groups the name + badge on one line')
  assert.match(top[1], /display:flex/u)

  // Narrow screens collapse the grid to a single column and let task subjects wrap.
  assert.match(styles.CSS, /@media \(max-width:720px\)\{/u, 'there is a narrow-screen rule at 720px')
  const narrow = /@media \(max-width:720px\)\{([^]*)\}\s*$/u.exec(styles.CSS)
  assert.ok(narrow !== null)
  assert.match(narrow[1], /\.at-agents\{grid-template-columns:1fr\}/u, 'cards stack on a phone')
})

// ---------------------------------------------------------------------------
// 3. The stylesheet actually reaches the document, and the HOST claims it
// ---------------------------------------------------------------------------

test('★ 28: apply() appends exactly one <style>, and the host claimStyles() adopts it', { timeout: 5000 }, async () => {
  const document = createDocument()
  // The host samples untagged styles BEFORE running the bundle (`untaggedStyles()`).
  const before = new Set(document.querySelectorAll('style:not([data-plugin])'))
  const { effects } = bootWithDocument(document)

  const appended = document.head.children.filter((node) => node.tagName === 'STYLE')
  assert.equal(appended.length, 1, 'exactly one <style> is appended (a second one would double every rule)')
  assert.equal(appended[0].textContent, styles.CSS, 'the element carries the real stylesheet, not a stub')
  assert.equal(appended[0].id, styles.STYLE_ID)

  // THE CONTRACT: the plugin must NOT pre-stamp data-plugin. The host stamps it with the entry id;
  // a mismatched hand-written value would survive removeOwnedStyles() and leak across hot reloads.
  assert.equal(Object.hasOwn(appended[0].attributes, 'data-plugin'), false, 'the plugin leaves data-plugin to the host')

  const owned = claimStyles(document, 'dsh-vyra-agent-team', before)
  assert.deepEqual(owned, ['dsh-vyra-agent-team'], 'the host claims it under this entry id')
  assert.equal(appended[0].getAttribute('data-plugin'), 'dsh-vyra-agent-team')

  // Disposal (hot reload / entry teardown) is handled two ways that must agree:
  // the host's sweep by attribute, and our own effect disposer when we made it.
  removeOwnedStyles(document, 'dsh-vyra-agent-team')
  assert.equal(document.head.children.length, 0, 'removeOwnedStyles() finds and removes it')

  assert.equal(effects.includes('agent-team: stylesheet'), true, 'injection is owned by its own ctx.effect')
})

test('★ 28: disposing the stylesheet effect removes the element (no orphan left in head)', { timeout: 5000 }, async () => {
  const document = createDocument()
  const { disposers } = bootWithDocument(document)
  assert.equal(document.head.children.length, 1)
  assert.ok(disposers.length >= 1)
  for (const dispose of disposers) dispose()
  assert.equal(document.head.children.length, 0, 'every disposer ran and nothing is left in head')
})

test('★ 28: a second install reuses the element instead of appending a duplicate', { timeout: 5000 }, async () => {
  const document = createDocument()
  const first = styles.installStyles(document)
  const second = styles.installStyles(document)
  assert.equal(document.head.children.length, 1, 'still one <style>')
  assert.equal(typeof first, 'function')
  assert.equal(typeof second, 'function')
  second()
  assert.equal(document.head.children.length, 0)
})

test('★ 28: without a document the module degrades silently (Node/SSR must not throw)', { timeout: 5000 }, async () => {
  assert.equal(styles.installStyles(undefined), undefined)
  assert.equal(styles.installStyles({}), undefined, 'a document-shaped object with no createElement is ignored')
  assert.equal(styles.installStyles({ createElement: () => ({}) }), undefined, 'no head => nothing to append to')
})

// ---------------------------------------------------------------------------
// 真机渲染回归（2026-12-03）：用真 React + jsdom 渲染后看到的三处布局错误
// ---------------------------------------------------------------------------

test('★ 自己发的消息必须占满可用宽度（曾经被压成"一行一个字"竖排）', { timeout: 5000 }, () => {
  // `.at-msg--own` 把列顺序换成 [内容, 26px 头像]；如果 `.at-msgbody` 的 grid-column 又写成 2，
  // 它就会落进 26px 那一列 —— 真机截图里每条自己的话都竖着排成一列。
  const own = /\.at-msg--own\{([^}]*)\}/u.exec(styles.CSS)
  assert.ok(own !== null, '.at-msg--own 有规则')
  assert.match(own[1], /grid-template-columns:minmax\(0,1fr\) 26px/u, '第一列是有限宽的内容列')

  const bodyRule = /\.at-msg--own \.at-msgbody\{([^}]*)\}/u.exec(styles.CSS)
  assert.ok(bodyRule !== null, '.at-msg--own .at-msgbody 有规则')
  assert.match(bodyRule[1], /grid-column:1/u, '★ 内容必须在第 1 列（26px 的是头像列）')
})

test('★ 弹窗：居中显示、可滚动、底部按钮不被裁', { timeout: 5000 }, () => {
  // 用户 2026-12-03：大屏上侧边抽屉不好看，改成居中弹窗。
  const dialog = /\.at-dialog\{([^}]*)\}/u.exec(styles.CSS)
  assert.ok(dialog !== null, '.at-dialog 有规则')
  assert.match(dialog[1], /max-height:100%/u, '弹窗不能超出面板')
  assert.match(dialog[1], /min-height:0/u, '不给 min-height:0，flex 子项撑不下去')
  assert.match(dialog[1], /flex-direction:column/u)

  const scrim = /\.at-scrim\{([^}]*)\}/u.exec(styles.CSS)
  assert.ok(scrim !== null, '.at-scrim 有规则')
  assert.match(scrim[1], /place-items:center/u, '★ 居中靠布局，不靠绝对定位')

  const body = /\.at-dialog-b\{([^}]*)\}/u.exec(styles.CSS)
  assert.ok(body !== null)
  assert.match(body[1], /overflow:auto/u, '内容超长时内部滚动，底部按钮固定可见')
  assert.match(body[1], /flex:1/u)

  const footer = /\.at-dialog-f\{([^}]*)\}/u.exec(styles.CSS)
  assert.ok(footer !== null)
  assert.match(footer[1], /border-top/u)
  assert.doesNotMatch(footer[1], /position:/u)
})

test('★ 弹窗与内容叠在同一格（不再靠"只渲染一个面"绕开高度问题）', { timeout: 5000 }, () => {
  const panel = /\.at-panel--bots\{([^}]*)\}/u.exec(styles.CSS)
  assert.ok(panel !== null)
  assert.match(panel[1], /display:grid/u, '★ 单格叠放：内容与弹窗共存')
  assert.match(panel[1], /grid-template-areas/u)
  assert.doesNotMatch(panel[1], /position:/u, '主面板自己不脱离文档流')
  // 面板内部仍然不脱离文档流（两个浮层是**别的槽**，见上一条用例）。
  const outsideFloats = withoutHostFloats(styles.CSS)
  assert.doesNotMatch(outsideFloats, /position\s*:\s*(absolute|fixed)/iu, '面板仍然不脱离文档流')

  const src = read('lib/client/index.js')
  assert.match(src, /className: 'at-stack'/u, '内容包在 at-stack 里')
  assert.match(src, /className: 'at-scrim'/u, '弹窗用 at-scrim')
})

test('★ 28: cards and tasks are laid out in a row/grid, and wrap below ~720px', { timeout: 5000 }, async () => {
  // Members: an auto-filling grid (several cards per row), not a vertical stack of big blocks.
  const agents = /\.at-agents\{([^}]*)\}/u.exec(styles.CSS)
  assert.ok(agents !== null)
  assert.match(agents[1], /display:grid/u)
  assert.match(agents[1], /repeat\(auto-fill,minmax\(\d+px,1fr\)\)/u, 'cards fill the row and wrap by width')

  // Tasks: one row per task, badge | subject | folded count on the same line.
  const task = /\.at-task\{([^}]*)\}/u.exec(styles.CSS)
  assert.ok(task !== null)
  assert.match(task[1], /display:flex/u)
  assert.match(task[1], /align-items:center/u)

  // The name and its badge share a line (a wrapper element, not a bare stack of spans).
  const top = /\.at-card-top\{([^}]*)\}/u.exec(styles.CSS)
  assert.ok(top !== null, '.at-card-top groups the name + badge on one line')
  assert.match(top[1], /display:flex/u)

  // Narrow screens collapse the grid to a single column and let task subjects wrap.
  assert.match(styles.CSS, /@media \(max-width:720px\)\{/u, 'there is a narrow-screen rule at 720px')
  const narrow = /@media \(max-width:720px\)\{([^]*)\}\s*$/u.exec(styles.CSS)
  assert.ok(narrow !== null)
  assert.match(narrow[1], /\.at-agents\{grid-template-columns:1fr\}/u, 'cards stack on a phone')
})

// ---------------------------------------------------------------------------
// 3. The stylesheet actually reaches the document, and the HOST claims it
// ---------------------------------------------------------------------------

test('★ 28: apply() appends exactly one <style>, and the host claimStyles() adopts it', { timeout: 5000 }, async () => {
  const document = createDocument()
  // The host samples untagged styles BEFORE running the bundle (`untaggedStyles()`).
  const before = new Set(document.querySelectorAll('style:not([data-plugin])'))
  const { effects } = bootWithDocument(document)

  const appended = document.head.children.filter((node) => node.tagName === 'STYLE')
  assert.equal(appended.length, 1, 'exactly one <style> is appended (a second one would double every rule)')
  assert.equal(appended[0].textContent, styles.CSS, 'the element carries the real stylesheet, not a stub')
  assert.equal(appended[0].id, styles.STYLE_ID)

  // THE CONTRACT: the plugin must NOT pre-stamp data-plugin. The host stamps it with the entry id;
  // a mismatched hand-written value would survive removeOwnedStyles() and leak across hot reloads.
  assert.equal(Object.hasOwn(appended[0].attributes, 'data-plugin'), false, 'the plugin leaves data-plugin to the host')

  const owned = claimStyles(document, 'dsh-vyra-agent-team', before)
  assert.deepEqual(owned, ['dsh-vyra-agent-team'], 'the host claims it under this entry id')
  assert.equal(appended[0].getAttribute('data-plugin'), 'dsh-vyra-agent-team')

  // Disposal (hot reload / entry teardown) is handled two ways that must agree:
  // the host's sweep by attribute, and our own effect disposer when we made it.
  removeOwnedStyles(document, 'dsh-vyra-agent-team')
  assert.equal(document.head.children.length, 0, 'removeOwnedStyles() finds and removes it')

  assert.equal(effects.includes('agent-team: stylesheet'), true, 'injection is owned by its own ctx.effect')
})

test('★ 28: disposing the stylesheet effect removes the element (no orphan left in head)', { timeout: 5000 }, async () => {
  const document = createDocument()
  const { disposers } = bootWithDocument(document)
  assert.equal(document.head.children.length, 1)
  assert.ok(disposers.length >= 1)
  for (const dispose of disposers) dispose()
  assert.equal(document.head.children.length, 0, 'every disposer ran and nothing is left in head')
})

test('★ 28: a second install reuses the element instead of appending a duplicate', { timeout: 5000 }, async () => {
  const document = createDocument()
  const first = styles.installStyles(document)
  const second = styles.installStyles(document)
  assert.equal(document.head.children.length, 1, 'still one <style>')
  assert.equal(typeof first, 'function')
  assert.equal(typeof second, 'function')
  second()
  assert.equal(document.head.children.length, 0)
})

test('★ 28: without a document the module degrades silently (Node/SSR must not throw)', { timeout: 5000 }, async () => {
  assert.equal(styles.installStyles(undefined), undefined)
  assert.equal(styles.installStyles({}), undefined, 'a document-shaped object with no createElement is ignored')
  assert.equal(styles.installStyles({ createElement: () => ({}) }), undefined, 'no head => nothing to append to')
})

// ---------------------------------------------------------------------------
// 真机渲染回归（2026-12-03）：用真 React + jsdom 渲染后看到的三处布局错误
// ---------------------------------------------------------------------------

test('★ 自己发的消息必须占满可用宽度（曾经被压成"一行一个字"竖排）', { timeout: 5000 }, () => {
  // `.at-msg--own` 把列顺序换成 [内容, 26px 头像]；如果 `.at-msgbody` 的 grid-column 又写成 2，
  // 它就会落进 26px 那一列 —— 真机截图里每条自己的话都竖着排成一列。
  const own = /\.at-msg--own\{([^}]*)\}/u.exec(styles.CSS)
  assert.ok(own !== null, '.at-msg--own 有规则')
  assert.match(own[1], /grid-template-columns:minmax\(0,1fr\) 26px/u, '第一列是有限宽的内容列')

  const bodyRule = /\.at-msg--own \.at-msgbody\{([^}]*)\}/u.exec(styles.CSS)
  assert.ok(bodyRule !== null, '.at-msg--own .at-msgbody 有规则')
  assert.match(bodyRule[1], /grid-column:1/u, '★ 内容必须在第 1 列（26px 的是头像列）')
})


// ---------------------------------------------------------------------------
// 2026-12-04：诊断时间列 / 对话里的处理状态 / 可点卡片
// ---------------------------------------------------------------------------

test('★ 诊断日志有时间列（用户：要能确认问题出现的时机）', { timeout: 5000 }, () => {
  const rows = /\.at-diagrow\{([^}]*)\}/u.exec(styles.CSS)
  assert.ok(rows !== null)
  // 原来三列（级别 / 事件 / 正文），现在四列，第一列是时间。
  assert.match(rows[1], /grid-template-columns:84px 52px 190px minmax\(0,1fr\)/u)
  assert.ok(styles.CSS.includes('.at-diagts{'), '时间列有独立样式')
  assert.match(styles.CSS, /\.at-diagts\{[^}]*tabular-nums/u, '等宽数字，行与行能对齐')
})

test('★ 对话里的「正在处理」状态条：有脉冲点，且降级动效时停掉', { timeout: 5000 }, () => {
  assert.match(styles.CSS, /@keyframes at-pulse\{/u, '动画有名字，集中在样式表里')
  assert.match(styles.CSS, /\.at-activitydots i\{[^}]*animation:at-pulse/u)
  // 取出 `prefers-reduced-motion` 那一段正文（到媒体查询自己的收尾 `}` 为止），再断言里面
  // 停掉了哪些动画。以前这里用一条"到行尾"的正则，选择器一合并就断错 —— 按括号配对取更稳。
  const start = styles.CSS.indexOf('@media (prefers-reduced-motion:reduce){')
  assert.notEqual(start, -1, '必须有降低动效的媒体查询')
  const body = mediaBlockBody(styles.CSS, start)
  // 选择器是逗号合并的一条规则（`.at-face,…, .at-activitydots i,.at-activitytext{…}`），
  // 所以不能要求 `.at-activitydots i{` 紧挨着 —— 允许它后面还有别的选择器。
  assert.match(body, /\.at-activitydots i[^{]*\{[^}]*animation:none!important/u, '★ 降低动效时脉冲必须停')
  // 处理中的文字也呼吸（与 DSH 主对话同一视觉语言），同样要受降低动效管。
  assert.match(styles.CSS, /\.at-activity--running \.at-activitytext\{[^}]*animation:at-breathe/u)
  assert.match(body, /\.at-activitytext[^{]*\{[^}]*animation:none!important/u, '★ 降低动效时文字呼吸也停')
})

/** 从 `@media …{` 的 `{` 处按括号配对取出整段正文（CSS 里没有字符串里的花括号）。 */
function mediaBlockBody(css, start) {
  let depth = 0
  for (let index = css.indexOf('{', start); index < css.length; index += 1) {
    if (css[index] === '{') depth += 1
    else if (css[index] === '}') {
      depth -= 1
      if (depth === 0) return css.slice(css.indexOf('{', start) + 1, index)
    }
  }
  return ''
}

test('★ 管理卡整卡可点：有 hover / 焦点态，且不动画、不绝对定位', { timeout: 5000 }, () => {
  const clickable = /\.at-mcard--clickable\{([^}]*)\}/u.exec(styles.CSS)
  assert.ok(clickable !== null)
  assert.match(clickable[1], /cursor:pointer/u)
  assert.match(styles.CSS, /\.at-mcard--clickable:focus-visible\{[^}]*outline:/u, '键盘可达时能看见焦点')
  assert.doesNotMatch(styles.CSS, /\.at-mcard--clickable[^{]*\{[^}]*position:/u, '★ 不引入脱离文档流的定位')
})

test('★ 「正在处理」的头像格是 18px 方块（不是文本容器）', { timeout: 5000 }, () => {
  const rule = /\.at-activityname\{([^}]*)\}/u.exec(styles.CSS)
  assert.ok(rule !== null)
  assert.match(rule[1], /width:18px/u)
  assert.match(rule[1], /height:18px/u)
})


// ---------------------------------------------------------------------------
// P2 / M5：并发读数可视化
// ---------------------------------------------------------------------------

test('★ 名额满时读数变 warn 色（`.at-cardreadout--full`）', { timeout: 5000 }, () => {
  assert.match(styles.CSS, /\.at-cardreadout--full\{[^}]*state-warn-primary/u)
  // 会话列表行按 md 头像留高度（`min-height`），否则头像会把行撑破或挤在一起。
  assert.match(styles.CSS, /\.at-chatsiderow\{[^}]*min-height:/u)
})
