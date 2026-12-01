// Task 24 — the team panel: the bundle shape, the `apply(ctx)` slots, and the pure render helpers.
//
// Like `plugins/vyra-agent-manager/test/client.test.mjs`, the bundle is read as **text** and
// evaluated inside a `vm` sandbox with a fake `window.__ModuleLoader__`: that is exactly how the
// host loads a client plugin, and it is the only way to assert "the bundle registers itself under
// `dsh-vyra-agent-team`" without a browser.
//
// Unlike that file, the factory here is **not** required to synchronously return React components:
// the panel's structure comes from pure helpers exported on `__internal`, which the test drives
// directly. That is deliberate — see task-24-report.md §5: React cannot be tested without the
// host's renderer, and inventing a fake one would test the fake.
//
//   node --test plugins/dsh-vyra-agent-team/test/client-panel.test.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'

const ROOT = new URL('../', import.meta.url)
const read = (relative) => readFileSync(new URL(relative, ROOT), 'utf8')

const bundleSource = read('client.js')
const panelSource = read('lib/client/panel.js')
const localesSource = read('lib/client/locales.js')
const indexPath = new URL('lib/client/index.js', ROOT)

/** Evaluate an ES module file and take its exports (the helpers are pure; no React is involved). */
async function loadModule(relative) {
  return import(new URL(relative, ROOT).href)
}

/**
 * Load the bundle the way the host does: a `window.__ModuleLoader__.load({ id, factory })` call
 * inside a sandbox. `factory` is returned unevaluated — the host calls it when a slot first needs
 * the component.
 *
 * @returns {{ id: string, factory: Function, source: string }}
 */
function loadBundle() {
  const calls = []
  const sandbox = {
    window: { __ModuleLoader__: { load: (definition) => calls.push(definition) } },
    console,
    setTimeout,
    clearTimeout,
    queueMicrotask,
  }
  sandbox.globalThis = sandbox
  // Browser globals the bundle reads as bare identifiers (`window`, `Date`, `fetch`-less paths).
  sandbox.window.window = sandbox.window
  sandbox.Date = Date
  sandbox.Promise = Promise
  sandbox.JSON = JSON
  sandbox.Error = Error
  sandbox.Object = Object
  sandbox.Array = Array
  sandbox.Map = Map
  sandbox.Set = Set
  sandbox.Math = Math
  sandbox.String = String
  sandbox.Number = Number
  sandbox.Symbol = Symbol
  sandbox.TypeError = TypeError
  sandbox.URL = URL
  vm.runInNewContext(bundleSource, sandbox, { filename: 'client.js' })
  assert.equal(calls.length, 1, 'the bundle calls __ModuleLoader__.load exactly once')
  return { ...calls[0], source: bundleSource }
}

const panel = await loadModule('lib/client/panel.js')
const locales = await loadModule('lib/client/locales.js')

/** A snapshot shaped like `snapshot.js`'s output (derived fields included, as the server sends them). */
function snapOf(overrides = {}) {
  return {
    schemaVersion: 1,
    team: { id: 't_0000aaaa', name: 'Team', phase: 'running', halted: false },
    agents: [
      {
        id: 'a_0000aaaa',
        name: 'Lead',
        role: 'lead',
        isLead: true,
        status: 'idle',
        activity: 'idle',
        badge: 'working',
        badgeTone: 'active',
        progress: 40,
        counts: { total: 2, completed: 1, failed: 0, cancelled: 0 },
        currentTask: 'k_0000aaaa',
        unread: 2,
      },
      {
        id: 'a_0000bbbb',
        name: 'Bob',
        role: 'member',
        isLead: false,
        status: 'removed',
        activity: 'working',
        badge: 'removed',
        badgeTone: 'muted',
        progress: 0,
        counts: { total: 0, completed: 0, failed: 0, cancelled: 0 },
        currentTask: null,
        unread: null,
      },
    ],
    tasks: [
      { id: 'k_0000aaaa', subject: 'Do the thing', status: 'in_progress', state: 'running', badge: 'running', assignee: 'a_0000aaaa', depth: 0, inCycle: true },
      { id: 'k_0000bbbb', subject: 'Then the other', status: 'pending', state: 'open', badge: 'open', assignee: null, depth: 1, inCycle: false },
    ],
    cycleTaskIds: ['k_0000aaaa'],
    messageCount: 3,
    inbox: 'ok',
    ...overrides,
  }
}

// ---------------------------------------------------------------------------
// Step 1-1: the bundle registers itself
// ---------------------------------------------------------------------------

test('Step 1-1: the bundle registers under `dsh-vyra-agent-team` with the inject list it needs', { timeout: 5000 }, async () => {
  const bundle = loadBundle()
  assert.equal(bundle.id, 'dsh-vyra-agent-team')
  assert.equal(typeof bundle.factory, 'function')
  // `inject` comes from `lib/client/index.js`, which is inlined into the bundle verbatim.
  const indexSource = read('lib/client/index.js')
  assert.match(indexSource, /export const inject = Object\.freeze\(\['slots', 'locale'\]\)/u)
  assert.match(bundle.source, /inject: \['slots', 'locale'\]/u, 'the host-facing descriptor declares them too')
  // The slot ids the host will look for.
  assert.match(indexSource, /sidebar\.panellist/u)
  assert.match(indexSource, /id: 'agent-team'/u)
  assert.match(indexSource, /'main'/u)
  assert.match(indexSource, /key: 'agent-team'/u)
  assert.equal(indexPath.pathname.endsWith('lib/client/index.js'), true)
  // ... and the bundle's `apply` registers exactly those two slots.
  const applied = []
  const registered = []
  const slots = {
    inject: (name, callback) => {
      applied.push(name)
      // A host resolves its services and then runs the registration callback.
      if (typeof callback === 'function') callback()
    },
    register: (descriptor, component) => {
      registered.push({ descriptor, component })
      return descriptor
    },
  }
  const ctx = { slots, locale: { bind: () => (key) => key, register: () => undefined }, effect: (fn) => fn() }
  const reactStub = { createElement: (type, props2, ...children) => ({ type, props: { ...props2, children } }), useState: () => [undefined, () => {}], useEffect: () => {}, useRef: () => ({ current: null }), useCallback: (fn) => fn, useMemo: (fn) => fn() }
  bundle.factory(() => reactStub).apply(ctx)
  assert.deepEqual(applied, ['sidebar.panellist', 'main'])
  // The component the slot gets is a function the host can render.
  assert.equal(typeof registered[0].component, 'function')
  assert.equal(registered[0].descriptor.id, 'agent-team')
  assert.equal(registered[1].descriptor.key, 'agent-team')
})

test('client.js is the generated form of lib/** (build-client.mjs --check agrees)', { timeout: 5000 }, async () => {
  const { execFileSync } = await import('node:child_process')
  const check = execFileSync(process.execPath, [fileURLToPath(new URL('scripts/build-client.mjs', ROOT)), '--check'], { encoding: 'utf8' })
  assert.match(check, /up to date/u)
})

test('the bundle is plain browser script: no bare `import`/`require`, no Node built-ins', { timeout: 5000 }, async () => {
  // `client.js` is loaded by the host without a bundler. A bare `import ... from` would be a
  // network fetch of a relative URL that does not exist (see task-24-report §3).
  assert.doesNotMatch(bundleSource, /^\s*import\s/mu, 'no static import in client.js')
  // The only `require` is the host's own React; anything else would be a module this bundle must inline.
  // (Comments and string literals mention `require('react')` in prose, so look at code lines only.)
  const codeLines = bundleSource
    .split('\n')
    .filter((line) => !/^\s*(\*|\/\/|\/\*)/u.test(line))
    .join('\n')
  const requires = [...codeLines.matchAll(/\brequire\('([^']+)'\)/gu)].map((match) => match[1])
  assert.ok(requires.includes('react'), 'the host module React is required')
  assert.equal(requires.every((name) => name === 'react'), true, `no dependency is required: ${requires.join(', ')}`)
  assert.doesNotMatch(bundleSource, /from 'node:/u)
  // The inlined modules are evaluated through a `new Function` factory, not imported.
  assert.match(bundleSource, /new Function\('__require', '__exports'/u)
  // The helpers the panel needs come from globals the bundle itself sets up.
  assert.match(bundleSource, /__DSH_TEAM_CLIENT__/u)
  // Every inlined module is present in the installed bundle.
  for (const id of ['client/data.js', 'client/badges.js', 'client/panel.js', 'client/locales.js', 'client/index.js', 'constants.js']) {
    assert.equal(bundleSource.includes(`"${id}":`), true, `${id} is inlined`)
  }
  // ... and the generator template carries the markers the build writes into.
  const template = read('scripts/client-header.js')
  assert.match(template, /^\/\/ @@GENERATED-BEGIN@@$/mu)
  assert.match(template, /^\/\/ @@GENERATED-END@@$/mu)
})

// ---------------------------------------------------------------------------
// Step 1-2: renderAgentCard — three states, correct badge class
// ---------------------------------------------------------------------------

test('Step 1-2: renderAgentCard badges follow the server-derived badge, for three different states', { timeout: 5000 }, async () => {
  const working = panel.renderAgentCard(snapOf().agents[0], { locale: 'zh' })
  const removed = panel.renderAgentCard(snapOf().agents[1], { locale: 'zh' })
  const leadStillRunning = panel.renderAgentCard({ id: 'a', name: 'X', badge: 'removed', activity: 'working', status: 'removed' }, { locale: 'zh' })

  assert.equal(working.badge, 'working')
  assert.ok(working.classes.includes('at-badge at-badge--working'), working.classes.join(' '))
  assert.equal(working.classes[0].includes('working'), true)
  assert.equal(working.label, locales.zh['badge.working'])

  assert.equal(removed.badge, 'removed')
  assert.ok(removed.classes.includes('at-badge at-badge--removed'))
  assert.equal(removed.label, locales.zh['badge.removed'])

  // `removed + working` is the legal double-display the brief's upstream contract calls out.
  assert.equal(leadStillRunning.stillRunning, true)
  assert.ok(leadStillRunning.classes.some((name) => name === 'at-card--still-running'), 'the card says the session is still winding down')
  assert.equal(leadStillRunning.label, locales.zh['badge.removed'])
  assert.ok(leadStillRunning.subtitle.includes(locales.zh['agent.stillRunning']))
})

test('renderAgentCard never reads `agent.status` to decide what to show', { timeout: 5000 }, async () => {
  const honest = { id: 'a', name: 'X', badge: 'working', activity: 'working', status: 'idle' }
  const lying = { id: 'a', name: 'X', badge: 'working', activity: 'working', status: 'removed' }
  const a = panel.renderAgentCard(honest, { locale: 'zh' })
  const b = panel.renderAgentCard(lying, { locale: 'zh' })
  assert.deepEqual(a, b, 'two agents with the same derived fields render identically, whatever `status` says')
  // The same source-level rule, checked on the code the bundle ships: `status` may appear in prose
  // (the doc comment says it is ignored); it must not appear as a read.
  assert.doesNotMatch(panelSource.replace(/^\s*\*.*$/gmu, ''), /\.status\b/u, 'panel.js must not read agent.status')
})

// ---------------------------------------------------------------------------
// Step 1-3: an empty team is a guide, not a blank
// ---------------------------------------------------------------------------

test('Step 1-3: an empty team renders the "not yet" guide instead of a blank', { timeout: 5000 }, async () => {
  const empty = panel.renderPanel({ snap: snapOf({ agents: [], tasks: [], cycleTaskIds: [] }), locale: 'zh' })
  assert.equal(empty.kind, 'empty')
  assert.equal(empty.title, locales.zh['empty.title'])
  assert.ok(empty.actions.length >= 1, 'the empty state offers at least one next step')
  assert.equal(empty.actions[0].op, 'create-team')
  // ... and a team that is only "not loaded yet" is NOT an empty team.
  const loading = panel.renderPanel({ snap: null, locale: 'zh' })
  assert.equal(loading.kind, 'loading')
  assert.equal(loading.title, locales.zh['loading.title'])
})

test('renderPanel: the error state names the cause and says whether retrying can help', { timeout: 5000 }, async () => {
  const readOnly = panel.renderPanel({
    snap: snapOf(),
    locale: 'zh',
    error: { code: 'read-only', message: '另一个 DSH 窗口正在管理 Agent 团队，此窗口只读。', retryable: false },
  })
  assert.equal(readOnly.kind, 'error')
  assert.equal(readOnly.title, locales.zh['error.readOnly'])
  assert.equal(readOnly.retryable, false, 'no retry button for a refusal that will not change')
  assert.match(readOnly.detail, /另一个 DSH 窗口/u)

  const transient = panel.renderPanel({ snap: null, locale: 'zh', error: { code: 'network', message: '连不上宿主', retryable: true, transient: true } })
  assert.equal(transient.kind, 'error')
  assert.equal(transient.retryable, true)
  assert.equal(transient.title, locales.zh['error.network'])
})

test('renderPanel: `inbox: unavailable` and `halted` are visible, not swallowed', { timeout: 5000 }, async () => {
  const degraded = panel.renderPanel({ snap: snapOf({ inbox: 'unavailable' }), locale: 'zh' })
  assert.equal(degraded.kind, 'team')
  const notes = degraded.notices.map((notice) => notice.id)
  assert.ok(notes.includes('inbox-unavailable'), 'the panel says the unread counts are unknown')

  const halted = panel.renderPanel({ snap: snapOf({ team: { id: 't_0000aaaa', name: 'Team', phase: 'halted', halted: true } }), locale: 'zh' })
  assert.ok(halted.notices.map((notice) => notice.id).includes('halted'))

  const cycle = panel.renderPanel({ snap: snapOf(), locale: 'zh' })
  const cycleNotice = cycle.notices.find((notice) => notice.id === 'cycle')
  assert.ok(cycleNotice, 'a team with a dependency cycle says the layout is degraded')
  assert.match(cycleNotice.text, /1 个任务/u, 'it names the size of the cycle (the fixture has one task on it)')
})

test('renderPanel: a stale snapshot is flagged, a fresh one is not', { timeout: 5000 }, async () => {
  const now = 1_000_000
  const fresh = panel.renderPanel({ snap: snapOf(), locale: 'zh', now })
  assert.ok(!fresh.notices.some((notice) => notice.id === 'stale'))
  const stale = panel.renderPanel({ snap: snapOf(), locale: 'zh', receivedAt: now - 60_000, now })
  const notice = stale.notices.find((item) => item.id === 'stale')
  assert.ok(notice, 'a snapshot older than the threshold is called out')
  assert.match(notice.text, /60/u)
})

test('renderPanel: a cycle is read from `cycleTaskIds`, never inferred from `depth === 0`', { timeout: 5000 }, async () => {
  // Two root tasks (both depth 0) and NO cycle: the panel must not call that a cycle.
  const noCycle = panel.renderPanel({
    snap: snapOf({
      tasks: [
        { id: 'k_1', subject: 'a', state: 'open', badge: 'open', depth: 0, inCycle: false },
        { id: 'k_2', subject: 'b', state: 'open', badge: 'open', depth: 0, inCycle: false },
      ],
      cycleTaskIds: [],
    }),
    locale: 'zh',
  })
  assert.ok(!noCycle.notices.some((notice) => notice.id === 'cycle'), 'depth === 0 is not a cycle')

  // A task ON a cycle (depth > 0) with `cycleTaskIds` non-empty: the panel must say so.
  const withCycle = panel.renderPanel({
    snap: snapOf({
      tasks: [{ id: 'k_1', subject: 'a', state: 'open', badge: 'open', depth: 3, inCycle: true }],
      cycleTaskIds: ['k_1', 'k_2'],
    }),
    locale: 'zh',
  })
  const notice = withCycle.notices.find((item) => item.id === 'cycle')
  assert.ok(notice, 'cycleTaskIds is what marks a cycle')
  assert.match(notice.text, /2 个任务/u)
  assert.ok(withCycle.tasks[0].inCycle, 'the row flag is the server value')
})

test('renderPanel: the task list is built from `inCycle` / `badge`, and long evidence is folded', { timeout: 5000 }, async () => {
  const view = panel.renderPanel({ snap: snapOf(), locale: 'zh' })
  assert.equal(view.kind, 'team')
  const [first, second] = view.tasks
  assert.equal(first.badge, 'running')
  assert.equal(first.inCycle, true, 'the cycle flag comes from the server, it is not recomputed')
  assert.equal(second.inCycle, false)
  assert.equal(first.classes.includes('at-task--in-cycle'), true)

  const many = panel.renderPanel({
    snap: snapOf({ tasks: [{ id: 'k_1', subject: 's', state: 'completed', badge: 'completed', inCycle: false, evidence: Array.from({ length: 50 }, (_, i) => ({ id: i })) }] }),
    locale: 'zh',
  })
  assert.equal(many.tasks[0].evidenceHidden, 47, '50 items → 3 shown + 47 folded')
  assert.equal(many.tasks[0].evidenceShown.length, 3)

  // The row flag is exactly the server's `inCycle`, not `depth === 0` (root tasks are depth 0 too).
  const rows = panel.renderPanel({
    snap: snapOf({
      tasks: [
        { id: 'k_root', subject: 'a', state: 'open', badge: 'open', depth: 0, inCycle: false },
        { id: 'k_loop', subject: 'b', state: 'open', badge: 'open', depth: 4, inCycle: true },
      ],
      cycleTaskIds: ['k_loop'],
    }),
    locale: 'zh',
  })
  const byId = new Map(rows.tasks.map((task) => [task.id, task]))
  assert.equal(byId.get('k_root').inCycle, false, 'depth 0 is not a cycle')
  assert.equal(byId.get('k_loop').inCycle, true, 'a depth-4 task can be on a cycle, and the server says so')
})

// ---------------------------------------------------------------------------
// locales / i18n
// ---------------------------------------------------------------------------

test('locales: zh and en have the same keys, and every key the panel uses exists', { timeout: 5000 }, async () => {
  assert.deepEqual(Object.keys(locales.zh).sort(), Object.keys(locales.en).sort())
  const t = locales.translator('zh', locales)
  for (const key of panel.LOCALE_KEYS) {
    assert.equal(typeof locales.zh[key], 'string', `zh.${key}`)
    assert.equal(typeof locales.en[key], 'string', `en.${key}`)
    assert.doesNotMatch(t(key), /^\{[^}]*\}$/u, `${key} has a value`)
  }
  assert.equal(locales.translator('en', locales)('empty.title'), locales.en['empty.title'])
  assert.equal(locales.translator('fr', locales)('empty.title'), locales.zh['empty.title'], 'unknown locale falls back to zh')
  // Interpolation: `{n}` is filled, an unknown placeholder is left visible (not silently dropped).
  assert.equal(t('notice.cycle', { n: 3 }).includes('3'), true)
  assert.equal(t('missing.key.entirely'), '{missing.key.entirely}', 'a missing key shows itself')
})
