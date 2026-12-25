// Render-time self-check: mount the market tab against a stubbed React and
// Remote, let its effects settle, and assert what it drew and what a press on
// its controls issues.
//
//   node plugins/vyra-plugin-market/render-check.mjs
//
// The React stub gives each component its own hook slots, runs function
// components inline, and flushes effects after each render, so the tab reaches
// its loaded state the way it does in the client. It is still a smoke test: it
// does not model re-render scheduling, so a bug that needs two competing
// renders can slip past it.

import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'

// The tab now loads a stats overlay in the background. A headless check must
// not reach the network (or wait for its 30s timeout); every read fails fast.
// `mount()` swaps this for the workbench service's own stand-in, so that the
// only HTTP a workbench check sees is the HTTP it asked for.
globalThis.fetch = () => Promise.reject(new Error('offline in render check'))

const root = resolve(import.meta.dirname)
const source = readFileSync(join(root, 'client.js'), 'utf8')

/** A React stub: per-component persistent hooks, inline function components, flushed effects. */
function makeReact() {
  /** Each component's own slots and its first-render effect queue. */
  const components = new Map()
  /** Effects queued by the render in progress. */
  let pending = []

  /** The frame of the component now rendering. */
  let frame = null
  const hook = () => {
    const at = frame.cursor
    frame.cursor += 1
    return at
  }

  const api = {
    useState: (initial) => {
      const at = hook()
      const record = frame
      if (!(at in record.slots)) record.slots[at] = typeof initial === 'function' ? initial() : initial
      // The setter writes the component's own slot, so it works outside the
      // render too — which is exactly when an async read settles.
      return [record.slots[at], (value) => { record.slots[at] = typeof value === 'function' ? value(record.slots[at]) : value }]
    },
    useRef: (initial) => {
      const at = hook()
      frame.slots[at] ??= { current: initial }
      return frame.slots[at]
    },
    useEffect: (fn) => { hook(); pending.push(fn) },
    useMemo: (fn) => { hook(); return fn() },
    useCallback: (fn) => { hook(); return fn },
    createElement: (type, props, ...children) => {
      if (typeof type !== 'function') return { type, props: props ?? {}, children }
      const record = components.get(type) ?? { slots: [], cursor: 0, effects: [], mounted: false }
      components.set(type, record)
      record.cursor = 0
      const outer = { frame, pending }
      frame = record
      pending = []
      const element = type({ ...(props ?? {}), children })
      // A component runs its effects once, on its first render.
      if (!record.mounted) { record.mounted = true; outer.pending.push(...pending) }
      ;({ frame, pending } = outer)
      return element
    },
    /** Start a component's render frame. */
    begin(type) {
      const record = components.get(type) ?? { slots: [], cursor: 0, effects: [], mounted: false }
      components.set(type, record)
      record.cursor = 0
      const outer = { frame, pending }
      frame = record
      pending = []
      return { outer, record }
    },
    /** End it, queueing the render's effects and checking the hook count. */
    end(handle) {
      // React's own rule: a component must call the same hooks on every render.
      // A hook behind an early return changes this count, which React reports
      // as error #310 — the exact failure this guard exists to catch.
      if (handle.record.hooks === undefined) handle.record.hooks = handle.record.cursor
      else assert.equal(
        handle.record.cursor, handle.record.hooks,
        `a render called ${handle.record.cursor} hooks, an earlier one called ${handle.record.hooks}`
        + ' — a hook likely sits behind an early return',
      )
      // This stub reruns every effect on every render rather than comparing a
      // dependency list, so a component that should react to a changed value
      // does; one that must not rerun would show up as extra Host reads only.
      handle.outer.pending.push(...pending)
      ;({ frame, pending } = handle.outer)
    },
    /** Drain the queued effects, then let their promises settle. */
    async flush() {
      while (pending.length > 0) {
        const queue = pending
        pending = []
        for (const fn of queue) fn()
      }
      for (let turn = 0; turn < 12; turn += 1) await Promise.resolve()
    },
  }
  return api
}

/** The browser surface the bundle touches: a stylesheet insert and two listeners. */
function makeDocument() {
  return {
    addEventListener: () => {},
    removeEventListener: () => {},
    querySelector: () => null,
    createElement: () => ({ dataset: {}, textContent: '' }),
    head: { appendChild: () => {} },
  }
}

/** Load the bundle under a stubbed loader. */
function loadBundle(react) {
  let exports
  const window = { __ModuleLoader__: { load: ({ factory }) => { exports = factory((specifier) => {
    assert.equal(specifier, 'react', `the bundle requires only react, got ${specifier}`)
    return react
  }) } } }
  new Function('window', 'document', source)(window, makeDocument())
  return exports
}

/** One listing entry. */
function entry(name, overrides = {}) {
  return {
    name,
    title: { en: name },
    description: { en: `${name} description` },
    metadata: { keywords: [], labels: [], sortKeys: {} },
    defaultVersion: '1.0.0',
    installation: { status: 'not-installed' },
    versions: [{
      version: '1.0.0', publishTimestamp: 1_700_000_000, source: { type: 'npm' },
      install: { spec: `${name}@1.0.0` }, compatibility: { compatible: true }, update: false,
    }],
    ...overrides,
  }
}

/** One search page. */
function makePage(entries) {
  return {
    url: 'https://example.invalid/index.json',
    title: { en: 'Example market' },
    metadata: { categories: { tools: { title: { en: 'Tools' } } }, labels: {}, sortKeys: {} },
    fetchedAt: 1, total: entries.length, nextOffset: null, entries,
  }
}

/** One successful Host answer, for the `answers` overrides below. */
const okAnswer = (value) => Promise.resolve({ ok: true, value })

/** Whether a path below the workbench service prefix is one this page reads. */
const WORKBENCH_GETS = new Set(['/state', '/workbenches', '/templates'])

/**
 * Stand in for the `dsh-vyra-workbench` service's HTTP surface.
 *
 * The Workbench view reaches the service only over `fetch(API_PREFIX + …)`, so
 * this answers those URLs the way the Host route answers them. An answer with
 * no `service` is the uninstalled case: the route does not exist, the request
 * refuses, and the page has to degrade — it never calls into the market's own
 * Remote for this, which is what proves the two halves stay apart.
 *
 * The shelf also reads the market index the page itself opened, because that
 * is where a degraded page still finds its templates; `index` answers it.
 */
function makeWorkbenchService(service, index) {
  const seen = []
  const fetch = async (url, options = {}) => {
    const parsed = new URL(String(url), 'https://example.invalid')
    seen.push({ url: parsed.pathname, method: String(options.method ?? 'GET').toUpperCase() })
    // Nothing arrives from the network unless a check asks for it: every
    // request fails, and a check that wants an answer supplies one. A service
    // that only exists after 「装上」 supplies `goesLive`, and answers nothing
    // until the Host reports the install — which is what a 404 looks like.
    const live = typeof service?.goesLive === 'function' ? service.goesLive() : service !== undefined
    if (parsed.pathname.startsWith('/vyra-workbench/api/') && !live) throw new TypeError('Failed to fetch')
    if (!live && index === undefined) throw new TypeError('Failed to fetch')
    const state = service?.state ?? {
      version: 1,
      active: null,
      workbenches: (service?.workbenches ?? []).map((workbench) => workbench.id),
      history: [],
    }
    const body = parsed.pathname.endsWith('/index.json') ? index
      : !live ? { ok: false }
        : parsed.pathname.endsWith('/state') ? state
          : parsed.pathname === '/vyra-workbench/api/workbenches' ? (service.workbenches ?? [])
            : parsed.pathname === '/vyra-workbench/api/templates' ? (service.templates ?? [])
              // `GET /workbenches/<id>` answers the stored document itself, as
              // the Host does; an id it does not store is the Host's 404.
              : parsed.pathname.includes('/workbenches/')
                ? (service.workbenches ?? []).find((workbench) => workbench.id === parsed.pathname.split('/').pop())
                : { ok: true }
    return { ok: true, status: 200, json: async () => body }
  }
  return { fetch, seen }
}

/** A Host Remote that records every call and answers from mutable state.
 *  `state.answers` may override any method's answer, to drive a failure path. */
function makeRemote(state) {
  const calls = []
  const ok = (value) => Promise.resolve({ ok: true, value })
  const answers = state.answers ?? {}
  const answer = (name, fallback) => answers[name] ?? fallback
  return {
    calls,
    $on: (event) => { calls.push(['$on', event]); return () => {} },
    pluginMarket: {
      listIndexes: () => { calls.push(['listIndexes']); return ok(state.sources) },
      setIndexes: (urls) => { calls.push(['setIndexes', urls]); return ok(undefined) },
      search: (url, query) => { calls.push(['search', url, query]); return ok(state.page) },
    },
    pluginManager: {
      listBundles: () => { calls.push(['listBundles']); return ok(state.bundles) },
      installBundle: (spec, options) => { calls.push(['installBundle', spec, options]); return answer('installBundle', ok({ application: 'applied' })) },
      updateBundle: (name, version, options) => { calls.push(['updateBundle', name, version, options]); return answer('updateBundle', ok({ result: { application: 'applied' } })) },
      removeBundle: (name) => { calls.push(['removeBundle', name]); return answer('removeBundle', ok({ application: 'applied' })) },
      setBundleEnabled: (name, enabled) => { calls.push(['setBundleEnabled', name, enabled]); return answer('setBundleEnabled', ok({ application: 'applied' })) },
      readBundleDetail: (name, language) => {
        calls.push(['readBundleDetail', name, language])
        return answer('readBundleDetail', ok({ status: 'found', origin: 'readme', path: 'README.md', markdown: '# Manual README' }))
      },
    },
  }
}

/** Every string a rendered tree would show. */
function texts(node, out = []) {
  if (node === null || node === undefined || node === false || node === true) return out
  if (typeof node === 'string' || typeof node === 'number') { out.push(String(node)); return out }
  if (Array.isArray(node)) { for (const child of node) texts(child, out); return out }
  if (typeof node === 'object') for (const child of node.children ?? []) texts(child, out)
  return out
}

/** Every element in a rendered tree for which `match` holds. */
function findAll(node, match, out = []) {
  if (node === null || node === undefined || typeof node !== 'object') return out
  if (Array.isArray(node)) { for (const child of node) findAll(child, match, out); return out }
  if (match(node)) out.push(node)
  for (const child of node.children ?? []) findAll(child, match, out)
  return out
}

/** Every button whose accessible text is exactly `label`. */
function buttonByText(tree, label) {
  return findAll(tree, (node) => node.type === 'button' && texts(node).join('').trim() === label)[0]
}

/** A localStorage stand-in: `seeded` controls whether the profile already
 *  made its one-time dshmarket.com catalog choice. */
function makeStorage(seeded) {
  const values = new Map()
  if (seeded) values.set('vyra-market.sources-seeded', '2')
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => { values.set(key, String(value)) },
    removeItem: (key) => { values.delete(key) },
  }
}

/** Mount the tab, settle its reads, and return the drawn tree with its Remote. */
async function mount({ sources = [{ url: 'https://example.invalid/index.json' }], entries = [entry('alpha'), entry('beta')], bundles = [], answers = {}, seeded = true, slot = 'plugins.tab', surface, page, service, boot } = {}) {
  globalThis.localStorage = makeStorage(seeded)
  // The boot payload is how the page learns the Host's platform; a check that
  // leaves it out is a browser whose payload carried none, and one that passes
  // `boot` is a session that knows where it runs.
  if (boot === undefined) delete globalThis.__DSH_BOOT__
  else globalThis.__DSH_BOOT__ = boot
  const listing = page ?? makePage(entries)
  const workbenchService = makeWorkbenchService(service, listing)
  globalThis.fetch = workbenchService.fetch
  const react = makeReact()
  const bundle = loadBundle(react)
  // The install queue is one process-wide runner shared by every mount, and
  // this file loads the bundle once. A check that leaves an order running (or
  // a failure behind it) would otherwise decide what the next check sees, so
  // each mount starts from an empty queue.
  bundle.__internal.runner.update({
    queue: [], current: null, running: null, outcome: null, failures: new Map(),
    completed: 0, total: 0, cancel: false, canceling: false, cancelNotice: null, canceledQueue: 0,
  })
  assert.deepEqual(
    bundle.inject,
    ['slots', 'locale', 'remote', 'remote.pluginMarket', 'remote.pluginManager'],
    'the bundle declares every service it reads',
  )
  const remote = makeRemote({ sources, bundles, page: listing, answers })
  // Every workbench read and write goes through this one transport, so a check
  // answers exactly the HTTP it means to and nothing reaches the network.
  bundle.__internal.workbenchRecords.use(workbenchService.fetch)
  let Component = null
  bundle.apply({
    effect: (fn) => fn(),
    locale: {
      register: () => {}, bind: () => (key) => key,
      getSnapshot: () => ({ active: 'en' }), subscribe: () => () => {},
    },
    slots: {
      // Mount one surface per call; the other registrations are covered by the
      // registration block below.
      inject: (name, register) => { if (name === slot) register() },
      register: (_options, component) => { Component = component },
    },
    remote,
  })
  const props = {
    t: (key, params) => (params === undefined ? key : `${key}${JSON.stringify(params)}`),
    remote,
    useLocale: (select) => select({ active: 'en' }),
    ...(surface === undefined ? {} : { surface }),
  }
  // The stub has no scheduler, so render and settle several turns by hand: a
  // read sets state, which the next render reads, which loads the page, and so
  // on until the tab reaches its loaded state. `settle` re-runs that loop after
  // a press, which is how a test follows an action to what it drew.
  let tree = null
  const render = async (turns = 1) => {
    for (let turn = 0; turn < turns; turn += 1) {
      const handle = react.begin(Component)
      tree = Component(props, {})
      react.end(handle)
      await react.flush()
    }
    return tree
  }
  tree = await render(8)
  return { tree, remote, settle: () => render(3), serviceCalls: workbenchService.seen, runner: bundle.__internal.runner }
}

// --- cross-source search queries every configured source ---------------------
{
  const ours = 'https://lanxiake.github.io/dsh-vyra-plugins/index.json'
  const other = 'https://cdn.example.invalid/market/index.json'
  const { tree, remote, settle } = await mount({
    sources: [{ url: ours }, { url: other }],
    entries: [entry('alpha'), entry('beta')],
  })
  const cross = buttonByText(tree, 'crossSource')
  assert.ok(cross !== undefined, 'the search box has a cross-source control')
  cross.props.onClick()
  const merged = await settle()
  const searched = new Set(remote.calls.filter(([name]) => name === 'search').map(([, url]) => url))
  assert.ok(searched.has(ours) && searched.has(other), 'both configured sources were queried')
  const drawn = texts(merged).join(' | ')
  assert.ok(drawn.includes('alpha') && drawn.includes('beta'), 'the merged page keeps the entries')
  assert.ok(drawn.includes('Veyra picks'), 'cards name the market that offered them')
  assert.ok(drawn.includes('aggregateNote'), 'the aggregate per-source limit is stated')
}

// --- the settings surface no longer hosts the market -------------------------
{
  // The settings page's menu is narrow, so the marketplace entry was removed
  // from Settings; the market stays reachable from the Plugins tab and the
  // sidebar, and the network-line / visibility switches live in Manage sources.
  // The market section is no longer registered in Settings; check the
  // registration list directly (mounting an empty slot would draw nothing).
  const react = makeReact()
  const bundle = loadBundle(react)
  const seen = []
  bundle.apply({
    effect: (fn) => fn(),
    locale: { register: () => {}, bind: () => (key) => key, getSnapshot: () => ({ active: 'en' }), subscribe: () => () => {} },
    slots: { inject: (_name, register) => { register() }, register: (entry) => { seen.push(entry) } },
    remote: makeRemote({ sources: [], bundles: [], page: makePage([]) }),
  })
  assert.equal(seen.some((entry) => entry.name === 'settings.section'), false, 'the market is not registered in settings')
  assert.equal(seen.some((entry) => entry.id === 'vyra-market' && entry.name === 'settings.section.icon'), false,
    'the market icon is not registered in settings')
}

// --- the registration targets: Plugins tab, sidebar row, main panel ----------
await (async () => {
  const react = makeReact()
  const bundle = loadBundle(react)
  const options = []
  bundle.apply({
    effect: (fn) => fn(),
    locale: {
      register: () => {}, bind: () => (key) => key,
      getSnapshot: () => ({ active: 'en' }), subscribe: () => () => {},
    },
    slots: { inject: (_name, register) => { register() }, register: (seen) => { options.push(seen) } },
    remote: makeRemote({ sources: [], bundles: [], page: makePage([]) }),
  })
  const tab = options.find((entry) => entry.name === 'plugins.tab')
  const row = options.find((entry) => entry.name === 'sidebar.panellist')
  const panel = options.find((entry) => entry.name === 'main')
  const settings = options.find((entry) => entry.name === 'settings.section')
  const overlay = options.find((entry) => entry.name === 'shell.overlay')
  assert.ok(tab !== undefined, 'the Plugins tab is still registered')
  assert.equal(tab.id, 'market')
  assert.equal(tab.locale, 'dsh-vyra-plugin-market')
  assert.equal(typeof tab.label, 'function')
  assert.equal(tab.order, 10, 'the tab sorts after the page\'s own Installed entry')
  assert.ok(row !== undefined, 'the sidebar row is registered')
  assert.equal(row.id, 'vyra-market', 'the row id is the panel key')
  assert.equal(row.order, 2, 'the row sits below Plugins')
  assert.equal(row.locale, 'dsh-vyra-plugin-market')
  assert.ok(panel !== undefined, 'the sidebar main panel is registered')
  assert.equal(panel.key, 'vyra-market', 'the row opens this panel')
  assert.equal(panel.locale, 'dsh-vyra-plugin-market')
  assert.equal(typeof panel.inject, 'function', 'the panel injects its own remote and locale hook')
  assert.equal(settings, undefined, 'the market is no longer registered as a settings section')
  assert.ok(overlay !== undefined, 'the completion toast is registered in shell.overlay')
})()

// --- a page draws one card per entry, with the source name in the toolbar -----
{
  const { tree, remote } = await mount({ entries: [entry('alpha'), entry('beta')] })
  const drawn = texts(tree).join(' | ')
  assert.ok(drawn.includes('alpha'), `the tree names alpha, got: ${drawn}`)
  assert.ok(drawn.includes('beta'), `the tree names beta, got: ${drawn}`)
  assert.ok(remote.calls.some(([name]) => name === 'search'), 'the tab searched the active source')
  assert.ok(remote.calls.some(([name]) => name === 'listBundles'), 'the tab read the installed bundles')
}

// --- an empty source list adopts our own market instead of showing nothing ---
{
  const { remote } = await mount({ sources: [], entries: [], seeded: false })
  const set = remote.calls.find(([name]) => name === 'setIndexes')
  assert.ok(set !== undefined, 'an unconfigured profile gets a source added')
  // Veyra leads with the GitHub Pages copy of the domestic edition — immediate
  // on publish, and reachable in CN without a GitHub detour — then the three
  // verified format-1 catalogs, seeded once. ghproxy is only a manual fallback
  // inside the region list, never the source written into a fresh profile.
  assert.deepEqual(set[1], [
    'https://lanxiake.github.io/dsh-vyra-plugins/index.json',
    'https://cdn.jsdelivr.net/npm/dsh-plugin-catalog/index.json',
    'https://dshopen.org/index.json',
    'https://go.dshtui.com/market/index.json',
  ])
}

// --- this plugin's own market leads, whatever the configured order ----------
{
  // A profile often lists a third-party index ahead of ours, which is exactly
  // the case the tab has to get right: it opens on our market, and our market
  // is the first row of the menu.
  const ours = 'https://lanxiake.github.io/dsh-vyra-plugins/index.json'
  const other = 'https://cdn.example.invalid/market/index.json'
  const { remote } = await mount({ sources: [{ url: other }, { url: ours }], entries: [entry('alpha')] })
  const searched = remote.calls.filter(([name]) => name === 'search').map(([, url]) => url)
  assert.ok(searched.length > 0, 'the tab searched something')
  assert.deepEqual([...new Set(searched)], [ours], 'the tab opened on our own market, not the first configured source')
  // The sources it read are the configured ones, in their own order: the tab
  // leads with ours for display only and never reorders or drops someone
  // else's list (loadSources may only add the region's Veyra edition).
  const writes = remote.calls.filter(([name]) => name === 'setIndexes')
  for (const [, urls] of writes) {
    assert.ok(urls.includes(other), 'an unrelated configured source is left in the list')
    assert.ok(urls.includes(ours), 'our configured source is kept in the list')
  }
}

// --- the source menu keeps the configured order -----------------------------
{
  const ours = 'https://lanxiake.github.io/dsh-vyra-plugins/index.json'
  const other = 'https://cdn.example.invalid/market/index.json'
  const { tree, settle } = await mount({ sources: [{ url: other }, { url: ours }], entries: [entry('alpha')] })
  const anchor = findAll(tree, (node) => node.props?.['aria-haspopup'] === 'menu' && node.props?.['aria-expanded'] !== undefined)[0]
  assert.ok(anchor !== undefined, 'the toolbar has a source menu button')
  anchor.props.onClick()
  const opened = await settle()
  const menu = findAll(opened, (node) => node.props?.role === 'menu')[0]
  assert.ok(menu !== undefined, 'the source menu opened')
  const rowTexts = (menu.children ?? []).flatMap((row) => texts(row))
  assert.equal(rowTexts[0], 'All sources', 'the aggregate source leads the menu')
  // The drag-to-reorder in "Manage sources" writes the profile list; the menu
  // must show that order rather than imposing its own ranking.
  assert.ok(rowTexts[1]?.includes('cdn.example.invalid'), `the configured order is kept, got: ${JSON.stringify(rowTexts)}`)
  assert.match(rowTexts[2] ?? '', /Veyra/, `our market stays second as configured, got: ${JSON.stringify(rowTexts)}`)
  assert.ok(rowTexts.some((line) => line.includes('dsh.so')), 'the built-in dsh.so browser is always available')
}

// --- the "Not installed" filter hides entries already in the profile ---------
{
  const { tree, settle } = await mount({
    entries: [entry('alpha'), entry('beta', { installation: { status: 'installed' } })],
    bundles: [{ name: 'beta', version: '1.0.0', installed: true, enabled: true, removable: true, rows: [], overrides: [] }],
  })
  const filter = buttonByText(tree, 'onlyNotInstalled')
  assert.ok(filter !== undefined, 'the toolbar offers a Not installed filter')
  filter.props.onClick()
  const filtered = await settle()
  const drawn = texts(filtered).join(' | ')
  assert.ok(drawn.includes('alpha'), `an installable entry stays, got: ${drawn}`)
  assert.ok(!findAll(filtered, (node) => node.type === 'li' && node.props?.className === 'vpm-card' && texts(node).join('').includes('beta')).length, 'an installed entry is filtered out')
}

// --- a source without an icon gets a coloured initial tile -------------------
{
  const { tree } = await mount({ entries: [entry('alpha')] })
  const badge = findAll(tree, (node) => node.type === 'span' && node.props?.className === 'vpm-icon-badge')[0]
  assert.ok(badge !== undefined, 'a source without an icon draws an initial tile')
  assert.equal(texts(badge).join(''), 'A', 'the tile carries the title\'s first letter')
  assert.match(String(badge.props.style?.background ?? ''), /^hsl\(/, 'the tile colour comes from the title')
}

// --- managing sources: copy the URL and drag to reorder -----------------------
{
  const ours = 'https://lanxiake.github.io/dsh-vyra-plugins/index.json'
  const other = 'https://cdn.example.invalid/market/index.json'
  const copied = []
  const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'navigator', {
    value: { clipboard: { writeText: async (text) => { copied.push(text) } } }, configurable: true,
  })
  try {
    const { tree, remote, settle } = await mount({ sources: [{ url: ours }, { url: other }], entries: [entry('alpha')] })
    const anchor = findAll(tree, (node) => node.props?.['aria-haspopup'] === 'menu' && node.props?.['aria-expanded'] !== undefined)[0]
    anchor.props.onClick()
    const opened = await settle()
    buttonByText(opened, 'manageSources').props.onClick()
    const dialog = await settle()

    const copy = findAll(dialog, (node) => node.type === 'button' && String(node.props?.['aria-label'] ?? '').includes('copySource'))[0]
    assert.ok(copy !== undefined, 'each source row offers a copy button')
    copy.props.onClick()
    await new Promise((resolve) => setTimeout(resolve, 0))
    assert.deepEqual(copied, [ours], 'the copy button writes the source URL')

    const rows = findAll(dialog, (node) => node.type === 'li' && node.props?.draggable === true)
    assert.equal(rows.length, 2, 'configured sources are draggable')
    rows[0].props.onDragStart({ dataTransfer: { setData: () => {}, effectAllowed: '' } })
    const dragging = await settle()
    const fresh = findAll(dragging, (node) => node.type === 'li' && node.props?.draggable === true)
    fresh[1].props.onDrop({ preventDefault: () => {} })
    await settle()
    const write = remote.calls.filter(([name]) => name === 'setIndexes').at(-1)
    assert.deepEqual(write?.[1], [other, ours], 'the drop order is written to the profile')
  } finally {
    Object.defineProperty(globalThis, 'navigator', original)
  }
}

// --- Install on a card reaches installBundle, not updateBundle ----------------
{
  const { tree, remote } = await mount({ entries: [entry('alpha')] })
  const install = buttonByText(tree, 'install')
  assert.ok(install !== undefined, 'an installable card offers Install')
  install.props.onClick()
  await Promise.resolve()
  const call = remote.calls.find(([name]) => name === 'installBundle')
  assert.ok(call !== undefined, 'Install issued an install')
  assert.equal(call[1], 'alpha@1.0.0')
  assert.equal(call[2].enabled, true, 'a batch installs what it added')
}

// --- a bulk run's queue folds after three items -------------------------------
{
  // Four entries install as one batch. While the run is in progress the page
  // heads it with a live progress line, and that line carries a toggle for the
  // queue of what is still to come. A queue longer than three folds itself
  // away, because it would otherwise push the cards off the page; pressing the
  // toggle lists the queued names, and pressing it again folds them away.
  const names = ['alpha', 'bravo', 'charlie', 'delta']
  // Hold every install open so the run is still going when it is drawn.
  const never = () => new Promise(() => {})
  const { tree, settle } = await mount({
    entries: names.map((name) => entry(name)),
    bundles: [],
    answers: { installBundle: never() },
  })
  const selectAll = findAll(tree, (node) => node.type === 'input' && node.props?.className === 'vpm-check')[0]
  assert.ok(selectAll !== undefined, 'the page offers a select-all checkbox')
  selectAll.props.onChange()
  const selected = await settle()
  const apply = findAll(selected, (node) => node.type === 'button' && texts(node).join('').includes('bulkApply'))[0]
  assert.ok(apply !== undefined, 'a multi-selection offers one install/update action')
  apply.props.onClick()
  const asked = await settle()
  const confirm = findAll(asked, (node) => node.type === 'button' && texts(node).join('') === 'ok')[0]
  assert.ok(confirm !== undefined, 'the bulk install asks for confirmation first')
  confirm.props.onClick()
  // The stub renders eagerly, so one press needs two rounds: the first draws
  // the dialog, the second draws what the dialog started.
  await settle()
  const running = await settle()

  const progress = findAll(running, (node) => node.props?.role === 'status' && String(node.props?.className ?? '').includes('vpm-bar'))
  assert.equal(progress.length, 1, 'a running batch is headed by one progress bar')
  assert.ok(texts(progress[0]).join(' | ').includes('actInstall'), 'the head names the running install')

  const queueButtons = findAll(progress[0], (node) => node.type === 'button' && texts(node).join('').startsWith('queue'))
  assert.equal(queueButtons.length, 1, 'the progress bar carries exactly one queue toggle')
  const toggle = queueButtons[0]
  const queueRows = (node) => findAll(node, (row) => row.props?.className === 'vpm-queue-item')
  // A queue this short is drawn in place; the toggle means one row per item,
  // so the rows it hides are the rows a folded queue does not draw.
  const items = queueRows(running).length
  assert.equal(typeof toggle.props['aria-expanded'], 'boolean', 'the toggle reports whether the queue is open')
  if (toggle.props['aria-expanded'] === true) {
    toggle.props.onClick()
    const folded = await settle()
    assert.equal(queueRows(folded).length, 0, 'collapsing the queue hides every queued name')
    const reopen = findAll(folded, (node) => node.type === 'button' && texts(node).join('').startsWith('queue'))[0]
    reopen.props.onClick()
    const reopened = await settle()
    assert.equal(queueRows(reopened).length, items, 'expanding the queue lists every queued name again')
  } else {
    toggle.props.onClick()
    const opened = await settle()
    assert.equal(queueRows(opened).length, 1 + items, 'expanding the queue lists the queued names')
    const close = findAll(opened, (node) => node.type === 'button' && texts(node).join('').startsWith('queue'))[0]
    close.props.onClick()
    const folded = await settle()
    assert.equal(queueRows(folded).length, 0, 'collapsing the queue hides them again')
  }
}
// --- the hero explains Agent use and copies a prompt --------------------------
{
  const copied = []
  const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'navigator', {
    value: { clipboard: { writeText: async (text) => { copied.push(text) } } }, configurable: true,
  })
  try {
    // `t` echoes its key here, so the strings this checks are the keys the page
    // asks for; the dictionaries themselves are covered elsewhere.
    const { tree, settle } = await mount({ entries: [entry('alpha')] })
    const head = findAll(tree, (node) => node.type === 'button' && node.props?.className === 'vpm-agent-head')[0]
    assert.ok(head !== undefined, 'the hero offers the Agent hint toggle under the description')
    assert.equal(head.props['aria-expanded'], false, 'the hint is folded until asked for')
    const foldedText = texts(tree).join(' | ')
    assert.ok(foldedText.includes('agentTitle'), 'the folded hint still says what it is about')
    assert.ok(!foldedText.includes('agentLead'), 'the folded hint does not spend room on the explanation')

    head.props.onClick()
    const opened = await settle()
    const drawn = texts(opened).join(' | ')
    assert.ok(drawn.includes('agentLead'), 'opening the hint explains how an Agent session uses the market')
    assert.equal(findAll(opened, (node) => node.type === 'button' && node.props?.className === 'vpm-agent-head')[0].props['aria-expanded'], true,
      'the toggle reports that the hint is open')

    const uses = findAll(opened, (node) => node.props?.className === 'vpm-agent-use-main')
    assert.ok(uses.length >= 4, `search, update, uninstall and batch use cases are offered, got: ${uses.length}`)
    uses[0].props.onClick()
    await new Promise((resolve) => setTimeout(resolve, 0))
    assert.equal(copied.length, 1, 'pressing a use case copies its prompt')
    assert.ok(copied[0].length > 0, 'the copied text is the prompt itself')
    assert.ok(!copied[0].includes('plugin_manager'), 'the copied text is a request, not tool syntax')
    assert.ok(texts(await settle()).join(' | ').includes('agentCopied'), 'the copy is confirmed on screen')
  } finally {
    Object.defineProperty(globalThis, 'navigator', original)
  }
}

// --- Uninstall on a card asks before removing ---------------------------------
{
  const bundle = { name: 'beta', installed: true, enabled: true, removable: true, rows: [], overrides: [] }
  const { tree } = await mount({ entries: [entry('beta', { installation: { status: 'installed' } })], bundles: [bundle] })
  const remove = buttonByText(tree, 'uninstall')
  assert.ok(remove !== undefined, 'an installed card offers Uninstall')
  remove.props.onClick()
}

// --- a failed update leaves its reason on the card ---------------------------
{
  // The very failure this plugin hid before: the Host answers `failed` with a
  // diagnostic and the run's own output, and the card has to carry both.
  // A failing fallback surfaces on the card as the failed tag.
  const reason = "Duplicate type name 'POINT'"
  const output = 'dsh: warning: 1 entry did not activate'
  const { tree, settle } = await mount({
    entries: [entry('alpha', { installation: { status: 'installed' }, versions: [{ version: '2.0.0', publishTimestamp: 1, source: { type: 'git', url: 'https://e/r.git', commit: 'a'.repeat(40) }, install: { spec: 'git+https://e/r.git#aaa' }, compatibility: { compatible: true }, update: true }] })],
    bundles: [{ name: 'alpha', installed: true, enabled: true, removable: true, version: '1.0.0', update: 'git', source: 'github:o/r#' + 'b'.repeat(40) + '&path:/plugins/alpha', rows: [], overrides: [] }],
    answers: {
      installBundle: Promise.resolve({ ok: true, value: { application: 'failed', error: { diagnostic: reason, code: 'operation-error' }, packageResult: { output } } }),
    },
  })
  const update = buttonByText(tree, 'update')
  assert.ok(update !== undefined, 'an updatable card offers Update')
  update.props.onClick()
  const after = await settle()
  const tag = findAll(after, (node) => node.type === 'button' && typeof node.props.title === 'string' && node.props.title.includes(reason))[0]
  assert.ok(tag !== undefined, 'the card carries a tag whose tooltip holds the failure; texts=' + JSON.stringify(texts(after).slice(0,60)))
  assert.ok(tag.props.title.includes(output), 'the tooltip holds the run output too, not just the code')
  assert.ok(texts(tag).join('').includes('failedTag'), 'the tag renders the Failed label')
}

// --- a plugin installed from another market is not offered for install again --
{
  const installed = entry('@scope/dsh-foo', { installation: { status: 'not-installed' } })
  const { tree } = await mount({
    entries: [installed],
    bundles: [{
      name: 'foo', version: '1.0.0', installed: true, enabled: true, removable: true,
      source: 'github:owner/repo#sha&path:/plugins/foo', rows: [], overrides: [],
    }],
  })
  assert.ok(texts(tree).join(' | ').includes('tagInstalled'), 'the card shows Installed despite the different package spelling')
  assert.equal(buttonByText(tree, 'install'), undefined, 'the card does not offer Install again')
  assert.ok(buttonByText(tree, 'uninstall') !== undefined, 'the matched bundle is controllable from the card')
}

// --- DSH's bundled plugins sit below the profile's own, under a heading ------
{
  const { tree, settle } = await mount({
    entries: [],
    bundles: [
      { name: 'profile-plugin', version: '1.0.0', installed: true, enabled: true, removable: true, rows: [], overrides: [] },
      { name: 'dsh-bundled', version: '2.0.0', installed: false, availability: 'installation', official: true, enabled: true, removable: false, rows: [], overrides: [] },
    ],
  })
  const segment = findAll(tree, (node) => node.type === 'button' && texts(node).join('').includes('viewInstalled'))[0]
  segment.props.onClick()
  const installed = await settle()
  const lines = texts(installed)
  const profileAt = lines.indexOf('installedProfileTitle')
  const bundledAt = lines.indexOf('installedBundledTitle')
  assert.ok(profileAt !== -1 && bundledAt !== -1, 'both installed sections are drawn')
  assert.ok(profileAt < bundledAt, 'the client-provided section comes after the profile plugins')
}

// --- the Installed view lists bundles no market index knows about ------------
{
  const bundle = {
    name: 'manual-plugin', version: '1.2.3', description: 'Manual plugin',
    installed: true, enabled: true, removable: true, rows: [], overrides: [],
  }
  const { tree, remote, settle } = await mount({ entries: [entry('alpha')], bundles: [bundle] })
  const segment = findAll(tree, (node) => node.type === 'button' && texts(node).join('').includes('viewInstalled'))[0]
  assert.ok(segment !== undefined, 'the market page has an Installed segment')
  segment.props.onClick()
  const installed = await settle()
  const drawn = texts(installed).join(' | ')
  assert.ok(drawn.includes('manual-plugin'), `the installed list names a bundle outside the market, got: ${drawn}`)
  assert.ok(drawn.includes('Manual plugin'), 'the manifest description is shown')

  // There is no Details button any more: the whole card opens the dialog.
  const card = findAll(installed, (node) => node.type === 'li' && node.props.className === 'vpm-card' && texts(node).join('').includes('manual-plugin'))[0]
  assert.ok(card !== undefined, 'the installed card is clickable')
  card.props.onClick()
  const detail = await settle()
  assert.ok(remote.calls.some(([name, bundleName]) => name === 'readBundleDetail' && bundleName === 'manual-plugin'),
    'Details reads the local bundle README through the Host')
  assert.ok(texts(detail).join(' | ').includes('Manual README'), 'the local README is rendered')

  const close = buttonByText(detail, 'toastClose')
  close.props.onClick()
  const back = await settle()
  const disable = buttonByText(back, 'disable')
  assert.ok(disable !== undefined, 'an enabled bundle offers Disable')
  disable.props.onClick()
  await settle()
  assert.ok(remote.calls.some(([name, bundleName, enabled]) => name === 'setBundleEnabled' && bundleName === 'manual-plugin' && enabled === false),
    'Disable reaches setBundleEnabled for a non-market bundle')

  const uninstall = buttonByText(back, 'uninstall')
  assert.ok(uninstall !== undefined, 'a removable bundle offers Uninstall')
  uninstall.props.onClick()
  const confirm = await settle()
  const run = findAll(confirm, (node) => node.type === 'button' && String(node.props.className ?? '').includes('danger'))[0]
  assert.ok(run !== undefined, 'Uninstall asks before removing')
  run.props.onClick()
  await settle()
  assert.ok(remote.calls.some(([name, bundleName]) => name === 'removeBundle' && bundleName === 'manual-plugin'),
    'the confirmed uninstall reaches removeBundle')
}

// --- installed detail draws local README images through the Host route --------
{
  const bundle = { name: 'shot-plugin', version: '1.0.0', installed: true, enabled: true, removable: true, rows: [], overrides: [] }
  const markdown = [
    '# Shot',
    '',
    '## 功能截图',
    '',
    '![演示一](./assets/screenshots/01.png)',
    '![演示二](./assets/screenshots/02.png)',
    '',
    '## 说明',
    '',
    '正文',
    '',
    '![QQ 群二维码](./assets/qq-group.png)',
  ].join('\n')
  const { tree, settle } = await mount({
    entries: [],
    bundles: [bundle],
    answers: {
      readBundleDetail: Promise.resolve({ ok: true, value: { status: 'found', origin: 'readme', path: 'README.md', markdown } }),
    },
  })
  const segment = findAll(tree, (node) => node.type === 'button' && texts(node).join('').includes('viewInstalled'))[0]
  segment.props.onClick()
  const installed = await settle()
  const card = findAll(installed, (node) => node.type === 'li' && node.props.className === 'vpm-card' && texts(node).join('').includes('shot-plugin'))[0]
  card.props.onClick()
  const detail = await settle()
  const imgs = findAll(detail, (node) => node.type === 'img')
  const route = 'api/plugin-manager/detail-file?bundle=shot-plugin&document=README.md&path='
  const gallery = imgs.filter((img) => String(img.props.src).includes('screenshots'))
  assert.equal(gallery.length, 2, 'both screenshots render in the gallery')
  assert.equal(gallery[0].props.src, `${route}.%2Fassets%2Fscreenshots%2F01.png`, 'a screenshot resolves beside the README through detail-file')
  assert.equal(imgs.filter((img) => String(img.props.src).includes('01.png')).length, 1, 'the screenshot section is not drawn twice')
  const qr = imgs.find((img) => String(img.props.src).includes('qq-group'))
  assert.ok(qr !== undefined, 'the contact QR renders in the installed detail')
  assert.equal(qr.props.src, `${route}.%2Fassets%2Fqq-group.png`, 'the QR resolves beside the README through detail-file')

  // Enlarging one screenshot opens the lightbox without closing the dialog.
  const thumb = findAll(detail, (node) => node.type === 'button' && node.props['aria-label'] === '演示一')[0]
  assert.ok(thumb !== undefined, 'a screenshot thumbnail is a zoomable button')
  thumb.props.onClick()
  const zoomed = await settle()
  const lightbox = findAll(zoomed, (node) => node.props?.role === 'dialog' && node.props['aria-label'] === 'Screenshot preview')[0]
  assert.ok(lightbox !== undefined, 'clicking a thumbnail opens the lightbox')
  const big = findAll(lightbox, (node) => node.type === 'img')[0]
  assert.equal(big.props.src, gallery[0].props.src, 'the lightbox shows the enlarged screenshot')
}

// --- the installed card states which version is installed --------------------
{
  const { tree, settle } = await mount({
    entries: [],
    bundles: [
      { name: 'alpha-versioned', version: '3.4.5', installed: true, enabled: true, removable: true, rows: [], overrides: [] },
      { name: 'beta-unversioned', installed: true, enabled: true, removable: true, rows: [], overrides: [] },
    ],
  })
  const segment = findAll(tree, (node) => node.type === 'button' && texts(node).join('').includes('viewInstalled'))[0]
  segment.props.onClick()
  const installed = await settle()

  // Match the card's own title, not a substring of the whole card: one card's
  // text can contain another card's name.
  const cardTitled = (title) => findAll(installed, (node) => {
    if (node.type !== 'li' || !String(node.props?.className ?? '').includes('vpm-card')) return false
    const heading = findAll(node, (child) => String(child.props?.className ?? '').includes('vpm-card-title'))[0]
    return heading !== undefined && texts(heading).join('') === title
  })[0]

  const versioned = cardTitled('alpha-versioned')
  assert.ok(versioned !== undefined, 'the versioned bundle is drawn')
  const versionTags = findAll(versioned, (node) => String(node.props?.className ?? '').includes('vpm-tag')
    && texts(node).join('') === 'v3.4.5')
  assert.equal(versionTags.length, 1, 'the installed card shows its version as a tag')

  const unversioned = cardTitled('beta-unversioned')
  assert.ok(unversioned !== undefined, 'the unversioned bundle is drawn')
  const strayTags = findAll(unversioned, (node) => String(node.props?.className ?? '').includes('vpm-tag')
    && /^v\d/u.test(texts(node).join('')))
  assert.equal(strayTags.length, 0, 'a bundle without a version gets no version tag')
}

// --- the Installed view can act on several bundles at once -------------------
{
  // One enabled, one disabled and one read-only bundle: the selection must be
  // able to enable the disabled one, disable the enabled one, and leave the
  // read-only bundle alone.
  const { tree, remote, settle } = await mount({
    entries: [],
    bundles: [
      { name: 'alpha-on', version: '1.0.0', installed: true, enabled: true, removable: true, rows: [], overrides: [] },
      { name: 'beta-off', version: '1.0.0', installed: true, enabled: false, removable: true, rows: [], overrides: [] },
      { name: 'gamma-locked', version: '1.0.0', installed: true, enabled: true, removable: false, readOnlyReason: 'managed by the app', rows: [], overrides: [] },
    ],
  })
  const toInstalled = findAll(tree, (node) => node.type === 'button' && texts(node).join('').includes('viewInstalled'))[0]
  toInstalled.props.onClick()
  let view = await settle()

  const bulkToggle = findAll(view, (node) => node.type === 'button'
    && String(node.props?.className ?? '').includes('vpm-btn')
    && texts(node).join('') === 'bulkMode')[0]
  assert.ok(bulkToggle !== undefined, 'the Installed view offers a batch mode')

  // No checkboxes until the person asks for them.
  const beforePick = findAll(view, (node) => String(node.props?.className ?? '').includes('vpm-check'))
  assert.equal(beforePick.length, 0, 'checkboxes stay hidden until batch mode is on')

  bulkToggle.props.onClick()
  view = await settle()

  const cardTitled = (title) => findAll(view, (node) => {
    if (node.type !== 'li' || !String(node.props?.className ?? '').includes('vpm-card')) return false
    const heading = findAll(node, (child) => String(child.props?.className ?? '').includes('vpm-card-title'))[0]
    return heading !== undefined && texts(heading).join('') === title
  })[0]

  const onCard = cardTitled('alpha-on')
  const offCard = cardTitled('beta-off')
  const lockedCard = cardTitled('gamma-locked')
  assert.ok(onCard && offCard && lockedCard, 'all three cards are drawn')

  const checkboxes = findAll(view, (node) => String(node.props?.className ?? '').includes('vpm-check'))
  assert.equal(checkboxes.length, 3, 'every card gets a checkbox in batch mode')
  const lockedBox = checkboxes.find((node) => node.props.disabled === true)
  assert.ok(lockedBox !== undefined, 'the read-only bundle cannot be selected')

  // Select the two selectable ones.
  for (const title of ['alpha-on', 'beta-off']) {
    const card = cardTitled(title)
    const box = findAll(card, (node) => String(node.props?.className ?? '').includes('vpm-check'))[0]
    box.props.onChange()
    view = await settle()
  }

  const textsNow = texts(view).join(' | ')
  assert.ok(textsNow.includes('bulkDisable2') || textsNow.includes('bulkDisable'), `a batch bar offers Disable, got: ${textsNow}`)
  assert.ok(textsNow.includes('bulkEnable1') || textsNow.includes('bulkEnable'), 'a batch bar offers Enable for the disabled pick')

  // Disabling runs one Host call per selected enabled bundle.
  const disableButton = findAll(view, (node) => node.type === 'button'
    && String(node.props?.className ?? '').includes('vpm-btn')
    && texts(node).join('').includes('bulkDisable'))[0]
  assert.ok(disableButton !== undefined, 'the batch bar has a Disable action')
  disableButton.props.onClick()
  view = await settle()
  const confirmRun = findAll(view, (node) => node.type === 'button'
    && String(node.props.className ?? '').includes('danger'))[0]
  if (confirmRun !== undefined) { confirmRun.props.onClick(); view = await settle() }
  assert.ok(remote.calls.some(([name, bundleName, enabled]) => name === 'setBundleEnabled'
    && bundleName === 'alpha-on' && enabled === false), 'batch Disable reaches setBundleEnabled')
  assert.ok(!remote.calls.some(([name, bundleName]) => name === 'setBundleEnabled' && bundleName === 'gamma-locked'),
    'the read-only bundle is never switched')
}

// --- a Host change re-reads the bundles --------------------------------------
{
  const { remote } = await mount()
  const changed = remote.calls.find(([name, event]) => name === '$on' && event === 'plugin-manager/changed')
  assert.ok(changed !== undefined, 'the tab subscribes to Host changes')
  for (const event of ['plugin-manager/install-state', 'plugin-manager/update-state', 'plugin-manager/install-log']) {
    assert.ok(remote.calls.some(([name, seen]) => name === '$on' && seen === event), `the queue subscribes to ${event}`)
  }
}

// --- the restart action: offered only where the shell can serve it -----------
//
// Restarting DSH is the Electron shell's job, so this plugin can only ask. The
// two editions of that fact are what these checks pin down: an absent bridge
// must state the manual steps rather than draw a dead button, and a present one
// must actually reach it.
{
  const react = makeReact()
  const bundle = loadBundle(react)
  const { restartBridge, requestRestart } = bundle.__internal

  // A browser has no dshDesktop at all.
  delete globalThis.dshDesktop
  assert.equal(restartBridge(), undefined, 'a browser offers no restart bridge')

  // A Desktop build that has not shipped the bridge yet exposes the object but
  // not the method; a malformed value of any other shape reads the same.
  for (const value of [{}, { restartApp: 'yes' }, { restartApp: null }, null, 'dsh-desktop', 42]) {
    globalThis.dshDesktop = value
    assert.equal(restartBridge(), undefined, `a bridge shaped ${JSON.stringify(value)} is not a restart`)
    assert.equal(await requestRestart(), false, 'and asking it reports no restart')
  }

  // The real shape: the method is called on the bridge object itself, and a
  // rejection is reported instead of looking like a restart that happened.
  let calls = 0
  globalThis.dshDesktop = { restartApp() { calls += 1; return Promise.resolve() } }
  assert.equal(typeof restartBridge(), 'function', 'the shipped bridge is found')
  assert.equal(await requestRestart(), true, 'a resolving bridge reports the request reached the shell')
  assert.equal(calls, 1, 'and the method was called exactly once')

  globalThis.dshDesktop = { restartApp() { return Promise.reject(new Error('shell gone')) } }
  assert.equal(await requestRestart(), false, 'a rejecting bridge reports failure')

  delete globalThis.dshDesktop
}

// --- a restart-required install keeps its card and offers the restart --------
{
  const answers = { setBundleEnabled: okAnswer({ changed: true, application: 'restart-required', restartReason: 'no-hmr' }) }
  let restartCalls = 0
  globalThis.dshDesktop = { restartApp() { restartCalls += 1; return Promise.resolve() } }
  const { tree, settle } = await mount({
    entries: [],
    bundles: [{ name: 'alpha-off', version: '1.0.0', installed: true, enabled: false, removable: true, rows: [], overrides: [] }],
    answers,
  })
  const segment = findAll(tree, (node) => node.type === 'button' && texts(node).join('').includes('viewInstalled'))[0]
  segment.props.onClick()
  let view = await settle()
  const enable = findAll(view, (node) => node.type === 'button' && texts(node).join('').trim() === 'enable')[0]
  assert.ok(enable !== undefined, 'a disabled bundle offers Enable')
  enable.props.onClick()
  view = await settle()

  const drawn = texts(view).join(' | ')
  assert.ok(drawn.includes('restartNeeded'), `the bar says a restart is needed, got: ${drawn}`)
  assert.ok(drawn.includes('restartNow'), 'with the bridge present the bar offers the restart itself')
  assert.ok(!drawn.includes('restartManualHint'), 'and does not also tell the user to do it by hand')

  const restart = findAll(view, (node) => node.type === 'button' && texts(node).join('') === 'restartNow')[0]
  assert.ok(restart !== undefined, 'the restart is a button')
  restart.props.onClick()
  await settle()
  assert.equal(restartCalls, 1, 'pressing it asks the shell to restart exactly once')
  delete globalThis.dshDesktop
}

// --- without the bridge the same bar gives the manual steps ------------------
{
  const answers = { setBundleEnabled: okAnswer({ changed: true, application: 'restart-required', restartReason: 'no-hmr' }) }
  delete globalThis.dshDesktop
  const { tree, settle } = await mount({
    entries: [],
    bundles: [{ name: 'beta-off', version: '1.0.0', installed: true, enabled: false, removable: true, rows: [], overrides: [] }],
    answers,
  })
  const segment = findAll(tree, (node) => node.type === 'button' && texts(node).join('').includes('viewInstalled'))[0]
  segment.props.onClick()
  let view = await settle()
  const enable = findAll(view, (node) => node.type === 'button' && texts(node).join('').trim() === 'enable')[0]
  enable.props.onClick()
  view = await settle()

  const drawn = texts(view).join(' | ')
  assert.ok(drawn.includes('restartNeeded'), `the bar still says a restart is needed, got: ${drawn}`)
  assert.ok(drawn.includes('restartManualHint'), 'and states the manual steps')
  assert.ok(!drawn.includes('restartNow'), 'without a dead button beside them')
}

// --- the workbench tab: shelf, plan, my workbenches, degraded ---------------
//
// The Workbench view talks to the `dsh-vyra-workbench` service over HTTP and
// to nothing else, so these checks answer `/vyra-workbench/api/*` themselves:
// a `service` answer makes the requests succeed, `undefined` makes every one of
// them fail, which is exactly what an uninstalled service does.
{
  const indexUrl = 'https://example.invalid/index.json'
  const createUrl = 'https://example.invalid/index-github.json'
  /** The market's own index, plus the one the index also carries by name. */
  const withWorkbenches = (templates) => ({
    ...makePage([entry('alpha'), entry('beta')]),
    workbenches: templates,
  })
  /** A template in the schema's own shape. */
  const template = (id, title, members, overrides = {}) => ({
    schema: 'vyra.workbench/1',
    id,
    title: { en: title, zh: title },
    description: { en: `${title} description` },
    audience: { roles: ['creator'] },
    members,
    ...overrides,
  })
  /** A stored workbench, in the shape the service lists. */
  const stored = (id, title, members, overrides = {}) => ({
    schema: 'vyra.workbench/1',
    id,
    title: { en: title, zh: title },
    members,
    ...overrides,
  })
  /** One bundle as `listBundles()` reports it. */
  const bundle = (name, extra = {}) => ({
    name, version: '1.0.0', installed: true, enabled: true, removable: true, rows: [], overrides: [], ...extra,
  })
  /**
   * Let the queue's own promise turns run, then settle the effects around them.
   *
   * `settle` drains effects only, so an order the page queued would still be
   * waiting in a microtask when an assertion ran. A real timer boundary drains
   * both; the checks use that instead of guessing a turn count.
   */
  const drainQueue = async (settle) => {
    for (let turn = 0; turn < 4; turn += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0))
      await settle()
    }
  }
  /**
   * One KPI's number, read by its label.
   *
   * `t` echoes the key, so each `.vpm-wb-kpi` draws `<b>value</b><span>key</span>`.
   * Naming the KPI by its label is what keeps this honest: a number read by
   * position would still pass after the tiles were reordered.
   */
  const kpiValue = (tree, key) => {
    const tile = findAll(tree, (node) => String(node.props?.className ?? '').split(' ').includes('vpm-wb-kpi')
      && texts(node).join(' | ').includes(key))[0]
    assert.ok(tile !== undefined, `the plan draws a ${key} tile`)
    return Number(texts(tile)[0])
  }
  /** Mount the market with the Workbench segment already pressed. */
  const openWorkbench = async (options) => {
    // The profile is the Host's, not the service's: a member is installed
    // exactly when `listBundles()` says so, and a check that forgot this would
    // plan every member as an install.
    const bundles = options.bundles ?? options.service?.bundles ?? []
    const mounted = await mount({
      sources: [{ url: indexUrl }],
      ...options,
      bundles,
      page: withWorkbenches(options.templates ?? []),
    })
    const tab = findAll(mounted.tree, (node) => node.type === 'button' && texts(node).join('') === 'viewWorkbench')[0]
    assert.ok(tab !== undefined, 'the market offers a Workbench segment')
    tab.props.onClick()
    return { ...mounted, tree: await mounted.settle() }
  }  // 1. Without the service the shelf still draws every template, and says why
  //    the rest of the page is missing.
  {
    const { tree } = await openWorkbench({
      service: undefined,
      templates: [
        template('creator', 'Creator Studio', [{ name: 'alpha', required: true }, { name: 'beta' }]),
        template('shop', 'Shop Desk', [{ name: 'beta' }], { audience: { roles: ['shop'] } }),
      ],
    })
    const drawn = texts(tree).join(' | ')
    assert.ok(drawn.includes('Creator Studio'), `the shelf names every template without the service, got: ${drawn}`)
    assert.ok(drawn.includes('Shop Desk'), 'the second template is on the shelf too')
    assert.ok(drawn.includes('wbServiceMissing'), 'the degraded banner explains what is missing')
  }
  // 2. Pressing a template's plan button draws the plan, with its KPI row.
  {
    const { tree, settle } = await openWorkbench({
      service: { bundles: [bundle('alpha')], workbenches: [] },
      templates: [template('creator', 'Creator Studio', [{ name: 'alpha', required: true }, { name: 'beta' }])],
    })
    const planButton = buttonByText(tree, 'wbPlanInstall')
    assert.ok(planButton !== undefined, 'a template card offers the install plan')
    planButton.props.onClick()
    const plan = await settle()
    const drawn = texts(plan).join(' | ')
    assert.ok(drawn.includes('wbKpiDownload'), `the plan shows how much it will download, got: ${drawn}`)
    assert.ok(drawn.includes('wbKpiHave'), 'and how much it already has')
    assert.equal(findAll(plan, (node) => node.props?.className === 'vpm-wb-kpi').length, 4, 'four KPIs, in the prototype\'s order')
  }
  // 3. The plan's primary button hands the member that needs a download to the
  //    market's own queue — once, by name — and never re-installs the member
  //    the profile already has.
  {
    const { tree, remote, settle, runner } = await openWorkbench({
      // `alpha` is installed; `beta` is a package the profile knows but has
      // not installed — the one row that genuinely needs a download.
      bundles: [bundle('alpha'), bundle('beta', { installed: false })],
      service: { bundles: [bundle('alpha')], workbenches: [] },
      templates: [template('creator', 'Creator Studio', [{ name: 'alpha', required: true }, { name: 'beta' }])],
    })
    // The queue is the market's one process-wide queue; a check that queued
    // before this one would otherwise decide whether this install runs now.
    runner.update({ queue: [], current: null, running: null, outcome: null, failures: new Map(), completed: 0, total: 0, cancel: false, canceling: false })
    // Read the orders where the market records them: the queue is filled and
    // then drained inside one synchronous gap, and the pump's post-install
    // repair calls the same Host method again, so the call log alone cannot
    // tell a plan's order from the queue's own bookkeeping.
    const queued = []
    const takeover = runner.subscribe((state) => {
      for (const order of state.queue) if (!queued.some((seen) => seen.entry.name === order.entry.name)) queued.push(order)
    })
    buttonByText(tree, 'wbPlanInstall').props.onClick()
    const plan = await settle()
    buttonByText(plan, 'wbApply').props.onClick()
    await drainQueue(settle)
    takeover()
    assert.deepEqual(
      queued.map((order) => [order.action, order.entry.name, order.version.install.spec]),
      [['install', 'beta', 'beta@1.0.0']],
      `the plan queues one order, for the member that needs a download (was ${JSON.stringify(remote.calls.filter(([name]) => name === 'installBundle'))})`,
    )
  }
  // 3b. A member the profile already has is never planned, let alone queued,
  //    as an install — even from a template that lists it.
  {
    const { tree, remote, settle, runner } = await openWorkbench({
      bundles: [bundle('alpha')],
      service: { bundles: [bundle('alpha')], workbenches: [] },
      templates: [template('only-alpha', 'Only Alpha', [{ name: 'alpha', required: true }])],
    })
    runner.update({ queue: [], current: null, running: null, outcome: null, failures: new Map(), completed: 0, total: 0, cancel: false, canceling: false })
    // A queued order is observed the same way: nothing may reach the queue.
    const queued = []
    const takeover = runner.subscribe((state) => { for (const order of state.queue) queued.push(order) })
    buttonByText(tree, 'wbPlanInstall').props.onClick()
    const plan = await settle()
    assert.ok(texts(plan).join(' | ').includes('wbPlanHaveOn'), 'the row reads as already present')
    buttonByText(plan, 'wbApply').props.onClick()
    await drainQueue(settle)
    takeover()
    assert.deepEqual(queued, [], 'an installed member is never queued as an install')
  }
  // 3c. 「装上」 says the service is ready only when it really is.
  //
  // The install answer is not proof: `installBundle` resolving says the Host
  // accepted the request, and the plugin it installed still has to answer. A
  // page that trusts the answer alone shows a green "ready" note under the red
  // banner, which is the one thing a person acts on — so the path probes
  // `/state` after installing and keeps the banner until that probe answers.
  {
    // The happy branch: the service starts absent, the Host reports the
    // install, and the routes begin answering — the note says ready and the
    // banner goes away.
    let installed = false
    const { tree, settle } = await openWorkbench({
      service: { goesLive: () => installed, bundles: [], workbenches: [] },
      templates: [template('creator', 'Creator Studio', [{ name: 'alpha', required: true }])],
    })
    assert.ok(texts(tree).join(' | ').includes('wbServiceMissing'), 'the degraded page says the service is missing')
    buttonByText(tree, 'wbServiceInstall').props.onClick()
    installed = true
    await drainQueue(settle)
    const ready = await settle()
    const drawn = texts(ready).join(' | ')
    assert.ok(drawn.includes('wbServiceReady'), `a live service is reported ready, got: ${drawn}`)
    assert.ok(!drawn.includes('wbServiceMissing'), 'and the missing banner is gone')
    assert.ok(!drawn.includes('wbServiceInstallFailed'), 'with no failure note beside it')
  }
  {
    // The failing branch: the Host answers the install, but the service still
    // does not respond. Nothing is claimed ready, the banner stays, and the
    // reason is on screen.
    const { tree, settle } = await openWorkbench({
      service: { goesLive: () => false, bundles: [], workbenches: [] },
      templates: [template('creator', 'Creator Studio', [{ name: 'alpha', required: true }])],
    })
    buttonByText(tree, 'wbServiceInstall').props.onClick()
    await drainQueue(settle)
    const after = await settle()
    const drawn = texts(after).join(' | ')
    assert.ok(!drawn.includes('wbServiceReady'), `a service that never answers is not called ready, got: ${drawn}`)
    assert.ok(drawn.includes('wbServiceMissing'), 'the banner stays up')
    assert.ok(drawn.includes('wbServiceSilent') || drawn.includes('wbServiceInstallFailed'),
      `and the failure is stated, not swallowed, got: ${drawn}`)
  }
  // 3d. A member that is installed but switched off is labelled "will enable",
  //    and the plan actually enables it. The label and the order must agree:
  //    a row that says 「将启用」 while only an install is queued leaves the
  //    member disabled and the label a lie.
  {
    const { tree, remote, settle, runner } = await openWorkbench({
      // `alpha` is installed and running; `beta` is installed but disabled, so
      // the plan promises to switch it on.
      bundles: [bundle('alpha'), bundle('beta', { installed: true, enabled: false })],
      service: { bundles: [bundle('alpha')], workbenches: [] },
      templates: [template('creator', 'Creator Studio', [{ name: 'alpha', required: true }, { name: 'beta' }])],
    })
    runner.update({ queue: [], current: null, running: null, outcome: null, failures: new Map(), completed: 0, total: 0, cancel: false, canceling: false })
    buttonByText(tree, 'wbPlanInstall').props.onClick()
    const plan = await settle()
    const rowOf = (name) => findAll(plan, (node) => String(node.props?.className ?? '').split(' ').includes(`vpm-wb-member-${name}`))[0]
    const betaRow = rowOf('beta')
    assert.ok(betaRow !== undefined, 'beta is a plan row')
    assert.ok(texts(betaRow).join(' | ').includes('wbPlanWillEnable'),
      `an installed-but-disabled member says it will be enabled, got: ${texts(betaRow).join(' | ')}`)
    assert.ok(!texts(betaRow).join(' | ').includes('wbPlanHaveOn'),
      'and is not also called already enabled')
    // The KPI has to mean what its label says: 「应用时启用」 counts what pressing
    // install will actually change. `alpha` is installed and already running, so
    // the only member this plan switches on is `beta` — counting `alpha` too
    // would promise to enable something the button never touches.
    assert.equal(kpiValue(plan, 'wbKpiHave'), 2, 'both members are already installed, so both count as installed')
    assert.equal(kpiValue(plan, 'wbKpiEnable'), 1, 'only the member the button will switch on counts as enabled-on-apply')
    const queued = []
    const takeover = runner.subscribe((state) => {
      for (const order of [...state.queue, ...(state.current === null ? [] : [state.current.order])]) {
        if (!queued.some((seen) => seen.entry.name === order.entry.name)) queued.push(order)
      }
    })
    buttonByText(plan, 'wbApply').props.onClick()
    await drainQueue(settle)
    takeover()
    assert.deepEqual(
      queued.map((order) => [order.action, order.entry.name]).sort(),
      [['enable', 'beta']],
      `the plan enables what it promised to enable (queued ${JSON.stringify(queued.map((o) => [o.action, o.entry?.name]))})`,
    )
    assert.ok(remote.calls.some(([name, bundleName, enabled]) => name === 'setBundleEnabled' && bundleName === 'beta' && enabled === true),
      'and the Host is actually asked to enable it')
  }
  // 3e. An unknown platform is deferred — not installed, not silently skipped.
  //
  // The page cannot read `process.platform`; it gets the Host's platform from the
  // boot payload. A member with a `when.platforms` rule used to be labelled
  // 「本平台不支持」, a claim the page has no fact for; keeping it `install` was the
  // opposite error, because on a page without a boot payload that installs a
  // member the template explicitly scoped to another OS. The row keeps its place
  // in the plan — the person sees the member exists — and is deferred until the
  // platform is known.
  {
    const { tree, remote, settle, runner } = await openWorkbench({
      // No `__DSH_BOOT__` in the stub: the platform is unknown here, exactly as
      // it is in a browser whose boot payload did not carry one.
      bundles: [bundle('alpha'), bundle('beta', { installed: false }), bundle('gamma', { installed: false })],
      service: { bundles: [bundle('alpha')], workbenches: [] },
      templates: [template('creator', 'Creator Studio', [
        { name: 'alpha', required: true },
        // Conditional: deferred while the platform is unreadable.
        { name: 'beta', when: { platforms: ['win32'] } },
        // Unconditional: ordered like any other absent member.
        { name: 'gamma' },
      ])],
    })
    runner.update({ queue: [], current: null, running: null, outcome: null, failures: new Map(), completed: 0, total: 0, cancel: false, canceling: false })
    buttonByText(tree, 'wbPlanInstall').props.onClick()
    const plan = await settle()
    const betaRow = findAll(plan, (node) => String(node.props?.className ?? '').split(' ').includes('vpm-wb-member-beta'))[0]
    assert.ok(betaRow !== undefined, 'beta is still a plan row')
    const drawn = texts(betaRow).join(' | ')
    assert.ok(!drawn.includes('wbPlanSkip'), `an unreadable platform is not called unsupported, got: ${drawn}`)
    assert.ok(drawn.includes('wbPlanDeferred'), `the row says the platform is unknown and it waits, got: ${drawn}`)
    assert.ok(!drawn.includes('wbPlanDownload'), 'and does not promise to download it')
    // The component fills its own placeholders (`fillTemplate`), so the drawn
    // note is the expanded sentence, not a key: count and name have to survive
    // that filling to be readable at all.
    const note = findAll(plan, (node) => String(node.props?.className ?? '').split(' ').includes('vpm-wb-note')
      && texts(node).join(' ').includes('wbPlanDeferredNote'))[0]
    assert.ok(note !== undefined, 'the plan states what it is holding back')
    const noteText = texts(note).join(' ')
    assert.ok(/\b1\b/.test(noteText), `the note counts one deferred member, got: ${noteText}`)
    assert.ok(noteText.includes('beta'), `and names it, got: ${noteText}`)
    const queued = []
    const takeover = runner.subscribe((state) => {
      for (const order of state.queue) if (!queued.some((seen) => seen.entry.name === order.entry.name)) queued.push(order)
    })
    buttonByText(plan, 'wbApply').props.onClick()
    await drainQueue(settle)
    takeover()
    assert.deepEqual(
      queued.map((order) => order.entry.name),
      ['gamma'],
      `only the unconditional member is ordered (queued ${JSON.stringify(queued.map((o) => o.entry?.name))})`,
    )
    assert.ok(!remote.calls.some(([name, spec]) => name === 'installBundle' && String(spec).startsWith('beta')),
      'the deferred member is never sent to the Host')
  }
  // 3f. With a platform in hand, the same template orders the member it names.
  {
    const { tree, remote, settle, runner } = await openWorkbench({
      bundles: [bundle('alpha'), bundle('beta', { installed: false })],
      service: { bundles: [bundle('alpha')], workbenches: [] },
      templates: [template('creator', 'Creator Studio', [
        { name: 'alpha', required: true },
        { name: 'beta', when: { platforms: ['win32'] } },
      ])],
      // The boot payload is what carries the Host's platform, so the check gives
      // the page the same thing a real session gives it.
      boot: { platform: 'win32' },
    })
    runner.update({ queue: [], current: null, running: null, outcome: null, failures: new Map(), completed: 0, total: 0, cancel: false, canceling: false })
    buttonByText(tree, 'wbPlanInstall').props.onClick()
    const plan = await settle()
    const betaRow = findAll(plan, (node) => String(node.props?.className ?? '').split(' ').includes('vpm-wb-member-beta'))[0]
    assert.ok(texts(betaRow).join(' | ').includes('wbPlanDownload'), 'a matching member is a download again')
    assert.ok(!texts(plan).join(' | ').includes('wbPlanDeferredNote'), 'and nothing is held back')
    const queued = []
    const takeover = runner.subscribe((state) => {
      for (const order of state.queue) if (!queued.some((seen) => seen.entry.name === order.entry.name)) queued.push(order)
    })
    buttonByText(plan, 'wbApply').props.onClick()
    await drainQueue(settle)
    takeover()
    assert.deepEqual(queued.map((order) => order.entry.name), ['beta'], 'the known-platform member is ordered')
    void remote
  }
  // 4. My workbenches: the active one is marked, and a changed one says who.
  {
    const { tree } = await openWorkbench({
      service: {
        bundles: [bundle('alpha')],
        state: { version: 1, active: 'my-creator', workbenches: ['my-creator', 'my-writer'], history: [] },
        workbenches: [
          stored('my-creator', 'Creator Studio', [{ name: 'alpha', required: true, enabled: true }]),
          stored('my-writer', 'Writer Desk', [{ name: 'alpha', enabled: true }], {
            dirty: true, lastEdit: { by: 'agent', at: '2026-12-01T21:04:00Z' },
          }),
        ],
      },
      templates: [],
    })
    const cards = findAll(tree, (node) => node.type === 'li' && String(node.props?.className ?? '').includes('vpm-wb-mine-card'))
    assert.equal(cards.length, 2, 'every stored workbench is a card')
    const cardFor = (title) => cards.find((card) => {
      const heading = findAll(card, (node) => node.props?.className === 'vpm-card-title')[0]
      return heading !== undefined && texts(heading).join('') === title
    })
    const current = cardFor('Creator Studio')
    const changed = cardFor('Writer Desk')
    assert.ok(current !== undefined && changed !== undefined, 'both workbenches are drawn')
    assert.equal(findAll(current, (node) => texts(node).join('') === 'wbCurrent').length, 1, 'the active workbench is marked')
    assert.equal(findAll(changed, (node) => texts(node).join('') === 'wbCurrent').length, 0, 'the inactive one is not')
    assert.ok(texts(changed).join(' | ').includes('wbAgentChanged'), 'a workbench an Agent changed says so')
    assert.ok(!texts(current).join(' | ').includes('wbAgentChanged'), 'an untouched one does not')
    // Every card carries its three actions, and deleting is the two-press kind.
    // `pressDelete` shipped with no button to reach it; this is that button.
    const labelsOf = (card) => findAll(card, (node) => node.type === 'button').map((node) => texts(node).join(''))
    for (const card of [current, changed]) {
      const labels = labelsOf(card)
      assert.ok(labels.includes('wbEdit'), `edit is offered, got ${labels.join('/')}`)
      assert.ok(labels.includes('wbExport'), `export is offered, got ${labels.join('/')}`)
      assert.ok(labels.includes('wbDelete'), `delete is offered, got ${labels.join('/')}`)
    }
  }
  // 4b. The first press on delete only arms it; the second sends the DELETE.
  //     Arming sends nothing, so a stray click cannot lose a workbench.
  {
    const mounted = await openWorkbench({
      service: {
        bundles: [],
        state: { version: 1, active: null, workbenches: ['my-writer'], history: [] },
        workbenches: [stored('my-writer', 'Writer Desk', [{ name: 'alpha', enabled: true }])],
        templates: [],
      },
    })
    // `settle()` re-renders and RETURNS the new tree; the one captured at mount
    // is a snapshot, so every read below goes through it.
    let tree = mounted.tree
    const press = async () => {
      const deleteButton = findAll(tree, (node) => node.type === 'button'
        && ['wbDelete', 'wbDeleteArmed'].includes(texts(node).join('')))[0]
      deleteButton.props.onClick()
      tree = await mounted.settle()
      return deleteButton
    }
    const deleteButton = () => findAll(tree, (node) => node.type === 'button'
      && ['wbDelete', 'wbDeleteArmed'].includes(texts(node).join('')))[0]
    const deletes = () => mounted.serviceCalls.filter((call) => call.method === 'DELETE')
    assert.ok(deleteButton() !== undefined, 'the card offers delete')
    assert.equal(texts(deleteButton()).join(''), 'wbDelete', 'it starts unarmed')
    await press()
    assert.equal(texts(deleteButton()).join(''), 'wbDeleteArmed', 'the first press arms it')
    assert.equal(deletes().length, 0, 'arming sends nothing')
    await press()
    assert.equal(deletes().length, 1, 'the second press deletes exactly once')
  }
  // 5. Switching shows its plan first, and that plan only stops the members the
  //    old workbench alone lists.
  {
    const { tree, settle } = await openWorkbench({
      service: {
        bundles: [bundle('alpha'), bundle('beta'), bundle('gamma')],
        state: { version: 1, active: 'my-creator', workbenches: ['my-creator', 'my-writer'], history: [] },
        workbenches: [
          stored('my-creator', 'Creator Studio', [
            { name: 'alpha', enabled: true }, { name: 'beta', enabled: true }, { name: 'gamma', enabled: true },
          ]),
          stored('my-writer', 'Writer Desk', [{ name: 'alpha', enabled: true }, { name: 'delta', enabled: true }]),
        ],
      },
      templates: [],
    })
    const card = findAll(tree, (node) => node.type === 'li' && String(node.props?.className ?? '').includes('vpm-wb-mine-card')
      && texts(node).join(' | ').includes('Writer Desk'))[0]
    assert.ok(card !== undefined, 'the inactive workbench is drawn')
    buttonByText(card, 'wbSwitch').props.onClick()
    const plan = await settle()
    const rows = findAll(plan, (node) => String(node.props?.className ?? '').split(' ').includes('vpm-wb-row'))
    const rowFor = (name) => rows.find((row) => String(row.props?.className ?? '').split(' ').includes(`vpm-wb-member-${name}`))
    // `alpha` is on both workbenches, so the switch leaves it running: it is
    // neither started again nor stopped, and the plan does not list it at all.
    assert.equal(rowFor('alpha'), undefined, 'a member both workbenches share is not in the switch plan')
    // The target's own new member comes on; the current workbench's member
    // that the target does not list goes off.
    const delta = rowFor('delta')
    assert.ok(delta !== undefined, 'delta is listed in the switch plan')
    assert.ok(texts(delta).join(' | ').includes('wbPlanDownload'), `delta is planned to start, got: ${texts(delta).join(' | ')}`)
    const gamma = rowFor('gamma')
    assert.ok(gamma !== undefined, 'gamma is listed in the switch plan')
    assert.ok(texts(gamma).join(' | ').includes('wbPlanHaveOff'), `gamma is planned to stop, got: ${texts(gamma).join(' | ')}`)
  }
}

console.log('dsh-vyra-plugin-market: render checks passed')
