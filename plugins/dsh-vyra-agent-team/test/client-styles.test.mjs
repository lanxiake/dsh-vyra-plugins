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

test('★ 28: the panel never leaves the document flow (no absolute/fixed on the slot container)', { timeout: 5000 }, async () => {
  // The whole point of `.wl-root`'s regression: DSH panel slots sit in a STATIC parent, so an
  // absolutely positioned root covers the viewport and swallows the host chrome.
  assert.doesNotMatch(styles.CSS, /position\s*:\s*(absolute|fixed)/iu, 'no absolute/fixed anywhere in the sheet')
  // `sticky` is not needed by this panel either; allowing it invites the same class of bug.
  assert.doesNotMatch(styles.CSS, /position\s*:\s*sticky/iu)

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
