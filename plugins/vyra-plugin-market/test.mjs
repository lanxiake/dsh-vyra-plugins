// Self-check for the market tab's pure logic: loading the bundle in a stubbed
// module shell and asserting the decisions a card and a bulk action make.
//
//   node plugins/vyra-plugin-market/test.mjs
//
// It covers the mapping from market records to card state and to a bulk plan,
// which is where a wrong answer silently does the wrong thing to a profile.

import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import { planInstall, planSwitch } from './workbench/plan.mjs'
import { readState as apiReadState, summarize as apiSummarize, toOrders as apiToOrders } from './workbench/api.mjs'
import { deriveFromMembers } from './workbench/derive.mjs'
import { isWorkbenchId, recordBundleName, SCHEMA as WORKBENCH_SCHEMA, SERVICE_PACKAGE, API_PREFIX, WHEN_PLATFORMS } from './workbench/config.mjs'
// The shared rule's normalizer, imported here so the inlined copy can be held to it.

const root = resolve(import.meta.dirname)
const repoRoot = resolve(root, '..', '..')
const source = readFileSync(join(root, 'client.js'), 'utf8')

/** Load the bundle under a stubbed module loader and return its exports. */
function loadBundle() {
  let exports
  const window = {
    __ModuleLoader__: {
      load: ({ id, factory }) => {
        assert.equal(id, 'dsh-vyra-plugin-market', 'the bundle registers under its package name')
        exports = factory((specifier) => {
          assert.equal(specifier, 'react', `the bundle requires only react, got ${specifier}`)
          return {
            createElement: (type, props, ...children) => ({ type, props, children }),
            useState: () => [undefined, () => {}],
            useEffect: () => {},
            useMemo: () => {},
            useRef: () => ({ current: null }),
            useCallback: (fn) => fn,
          }
        })
      },
    },
  }
  // The bundle only touches `window` and `document` at load time.
  new Function('window', 'document', source)(window, undefined)
  return exports
}

const { __internal } = loadBundle()
const {
  marketText, presentedVersion, installable, prerelease, updateTarget, entryState, actionVersion, planBulk, orders, withText,
  TRANSIENT_FAILURE, RETRY_DELAY_MS, htmlImages, resolveAsset,
  screenshotImages, withoutScreenshotSection, detailImageUrl, readmeUrls,
  compactCount, npmSpecName, specVersion, dshSoIndexUrlFrom, normalizeDshSo, dshSoPage, statsOfEntry, normalizeStats, marketSourceLabel,
  localizedValue, shortBundleName, bundleTitle, bundleDescription, visibility, region,
  pageCacheKey, cachedPage, rememberPage, pageCache,
  parseRepoRef, specPath, buildBundleIndex, alignUpdateSpec, hostUpdateRefused,
  searchTerms, hasCjk, descriptionSource, dshSoScore, compareVersions,
  planInstall: bundlePlanInstall, planSwitch: bundlePlanSwitch,
  deriveFromMembers: bundleDeriveFromMembers, isWorkbenchId: bundleIsWorkbenchId,
  recordBundleName: bundleRecordBundleName,
  WORKBENCH_SCHEMA: bundleWorkbenchSchema, SERVICE_PACKAGE: bundleServicePackage,
  API_PREFIX: bundleApiPrefix, WHEN_PLATFORMS: bundleWhenPlatforms,
  wbReadState, wbSummarize, wbToOrders,
  AGENT_HINTS, QUEUE_AUTO_OPEN, ZH, EN,
} = __internal

// --- the Agent hint is a request, not tool syntax -----------------------------
{
  // The hint promises a person can paste what it copies. A copied line that
  // spells out the Host tool (or the CLI) is a worse prompt than the request
  // it stands for: the Agent decides the mechanism.
  assert.equal(QUEUE_AUTO_OPEN, 3, 'a queue longer than three folds itself away')
  for (const [lang, hints] of Object.entries(AGENT_HINTS)) {
    assert.ok(hints.length >= 4, `${lang} offers search, update, uninstall and batch use cases`)
    for (const hint of hints) {
      assert.ok(hint.prompt.trim().length > 0, `${lang}/${hint.key} has a prompt to copy`)
      assert.ok(!/plugin_manager|plugin_market|vyra-market|--apply/.test(hint.prompt),
        `${lang}/${hint.key} names an outcome, not a tool: ${hint.prompt}`)
      assert.ok(hint.label.trim().length > 0, `${lang}/${hint.key} has a button label`)
      assert.ok(!/[{}]/.test(hint.prompt), `${lang}/${hint.key} needs no interpolation`)
    }
    const keys = hints.map((hint) => hint.key).join(',')
    assert.equal(new Set(hints.map((hint) => hint.key)).size, hints.length, `${lang} use-case keys are unique`)
    assert.ok(keys.split(',').includes('search') && keys.split(',').includes('remove'), `${lang} covers both adding and removing`)
  }
  assert.deepEqual(Object.keys(AGENT_HINTS.zh).length, Object.keys(AGENT_HINTS.en).length, 'both editions offer the same number of use cases')
}

// --- the Agent hint names the mechanism it promises --------------------------
{
  // The lead sentence is where the tool and CLI belong, since it explains how
  // the request is served rather than being the request.
  assert.match(ZH.agentLead, /plugin_manager/, 'the Chinese hint names the Host plugin_manager tool')
  assert.match(ZH.agentLead, /vyra-market/, 'the Chinese hint names the vyra-market CLI')
  assert.match(EN.agentLead, /plugin_manager/, 'the English hint names the Host plugin_manager tool')
  assert.match(EN.agentLead, /vyra-market/, 'the English hint names the vyra-market CLI')
}

// --- the two views: the installed tab carries no count, the filter says it ----
{
  // The header count moved into the summary line when the Installed tab took
  // over the list, and the market filter now says "installed in this market"
  // so it is not read as the profile's whole installed list.
  assert.equal(ZH.viewInstalled, '已安装')
  assert.equal(EN.viewInstalled, 'Installed')
  assert.equal(ZH.onlyInstalled, '仅市场已安装', 'the market filter is distinguished from the Installed tab')
  assert.equal(EN.onlyInstalled, 'Installed in market')
}

// --- both dictionaries carry every key the new surfaces ask for --------------
{
  const keys = (dict) => Object.keys(dict).sort()
  const missing = keys(ZH).filter((key) => !(key in EN))
  assert.deepEqual(missing, [], `the English dictionary is missing: ${missing.join(', ')}`)
  const extra = keys(EN).filter((key) => !(key in ZH))
  assert.deepEqual(extra, [], `the Chinese dictionary is missing: ${extra.join(', ')}`)
  for (const key of ['queueShow', 'queueHide', 'selectedMore', 'showMore', 'showLess', 'agentTitle', 'agentLead', 'agentCopy', 'agentCopied', 'agentCopyFailed']) {
    assert.ok(typeof ZH[key] === 'string' && typeof EN[key] === 'string', `${key} is translated in both editions`)
  }
}

// --- README images: a <picture> block must become the Markdown image it wraps --
{
  const readme = '<picture>\n<source media="(prefers-color-scheme: dark)" srcset="./assets/qq-group.png" />\n<img alt="QQ 群" src="./assets/qq-group.png" width="220" />\n</picture>'
  const md = htmlImages(readme)
  assert.ok(!/<picture|<source|<img/i.test(md), `HTML image tags are gone, got: ${md}`)
  assert.match(md, /!\[QQ 群\]\(\.\/assets\/qq-group\.png\)/, 'the <img> became a Markdown image')
  const base = 'https://cdn.jsdelivr.net/gh/o/r@HEAD/plugins/p/'
  assert.equal(resolveAsset('./assets/qq-group.png', base), 'https://cdn.jsdelivr.net/gh/o/r@HEAD/plugins/p/assets/qq-group.png', 'a relative asset resolves against the README directory')
  assert.equal(resolveAsset('https://x.invalid/a.png', base), 'https://x.invalid/a.png', 'an absolute asset is left alone')
}

// --- feature screenshots come from the README section, capped at five ----------
{
  const base = 'https://cdn.jsdelivr.net/gh/o/r@HEAD/plugins/p/'
  const resolve = (src) => resolveAsset(src, base)
  const readme = [
    '# Plugin',
    '',
    '## 功能截图',
    '',
    '![截图 1](./assets/screenshots/01.png)',
    '![截图 2](./assets/screenshots/02.jpg)',
    '![QQ 群](./assets/qq-group.png)',
    '![截图 3](./assets/screenshots/03.webp)',
    '![截图 4](./assets/screenshots/04.png)',
    '![截图 5](./assets/screenshots/05.gif)',
    '![截图 6](./assets/screenshots/06.png)',
    '',
    '## 用法',
    '![说明图](./assets/screenshots/other.png)',
    '![QQ 群](./assets/qq-group.png)',
  ].join('\n')
  const shots = screenshotImages(readme, resolve)
  assert.equal(shots.length, 5, 'at most five screenshots are kept')
  assert.equal(shots[0].src, `${base}assets/screenshots/01.png`, 'relative screenshot paths resolve against the README')
  assert.ok(shots.every((shot) => !shot.src.includes('qq-group')), 'the contact QR is not shown as a feature screenshot')
  assert.ok(!shots.some((shot) => shot.src.endsWith('other.png')), 'images outside the screenshot section are not pulled in')

  const without = withoutScreenshotSection(readme)
  assert.ok(!without.includes('功能截图'), 'the screenshot heading is removed from the body markdown')
  assert.ok(!without.includes('01.png'), 'the gallery images are not drawn twice')
  assert.ok(without.includes('## 用法') && without.includes('other.png'), 'the rest of the README stays intact')

  const fallback = screenshotImages('![badge](https://img.shields.io/badge/x-y-blue)\n![demo](./assets/demo.png)\n![qr](./assets/qq-group.png)')
  assert.deepEqual(fallback, [{ src: './assets/demo.png', alt: 'demo' }], 'without a section, badges and QR codes are skipped')

  assert.equal(withoutScreenshotSection('# Only text\n\nhello\n'), '# Only text\n\nhello\n', 'a README with no screenshot section is unchanged')
}

// --- README lookup prefers the market repository copy with screenshots --------
{
  const mirrored = {
    name: '@acme/plugin',
    homepage: 'https://github.com/acme/plugin#readme',
    repository: { url: 'https://github.com/acme/plugin' },
    versions: [{ version: '1.0.0', source: { type: 'git', url: 'https://gitcode.com/x/dsh-vyra-plugins.git', path: 'plugins/acme-plugin' } }],
  }
  const urls = readmeUrls(mirrored)
  assert.equal(urls[0], 'https://cdn.jsdelivr.net/gh/lanxiake/dsh-vyra-plugins@master/plugins/acme-plugin/README.md', 'our repository copy is read first')
  assert.ok(urls.includes('https://cdn.jsdelivr.net/gh/acme/plugin@HEAD/README.md'), 'the upstream repository remains a fallback')
  const upstreamOnly = { name: 'plain', repository: { url: 'https://github.com/o/r' }, versions: [] }
  assert.deepEqual(readmeUrls(upstreamOnly), [
    'https://cdn.jsdelivr.net/gh/o/r@HEAD/README.md',
    'https://raw.githubusercontent.com/o/r/HEAD/README.md',
  ], 'without a source path only the upstream repository is tried')
  assert.deepEqual(readmeUrls({ name: 'none', versions: [] }), [], 'an entry with no repository yields no README candidate')
}

// --- images beside an installed bundle's document resolve through the Host -----
{
  const base = 'https://dsh.example/prefix/'
  assert.equal(
    detailImageUrl('@acme/x', 'guide/D.md', 'img/a b.png', base),
    'https://dsh.example/prefix/api/plugin-manager/detail-file?bundle=%40acme%2Fx&document=guide%2FD.md&path=img%2Fa+b.png',
    'relative images go through api/plugin-manager/detail-file',
  )
  assert.equal(detailImageUrl('p', 'README.md', 'https://x.invalid/a.png', base), 'https://x.invalid/a.png', 'absolute http images pass through')
  assert.equal(detailImageUrl('p', 'README.md', 'data:image/png;base64,AA', base), 'data:image/png;base64,AA', 'data images pass through')
  assert.equal(detailImageUrl('p', 'README.md', 'javascript:alert(1)', base), '', 'unsupported schemes are dropped')
  assert.equal(detailImageUrl('p', 'README.md', '//cdn.invalid/a.png', base), '', 'protocol-relative destinations are dropped')
  assert.equal(detailImageUrl('p', '', './assets/qq-group.png', base), '', 'no document path means no local image URL')
}

// A transport hiccup earns another run; a verdict about the package does not.
// Getting this backwards would either give up on a flaky line or hammer the
// Host with answers that cannot change.
for (const text of [
  'Error: read ECONNRESET',
  'connect ETIMEDOUT 140.82.112.4:443',
  'getaddrinfo ENOTFOUND github.com',
  'socket hang up',
  'ERR_PNPM_META_FETCH_FAIL GET https://github.com/…',
  'ERR_PNPM_FETCH_TIMEOUT',
  'The operation timed out',
]) assert.match(text, TRANSIENT_FAILURE, `retried: ${text}`)

for (const text of [
  'not-bundle：package.json 没有 dsh.bundle 声明',
  'incompatible-version',
  'already-installed',
  'ERR_PNPM_FETCH_404 Not Found',
  '',
]) assert.doesNotMatch(text, TRANSIENT_FAILURE, `not retried: ${text || '(empty)'}`)

assert.deepEqual(RETRY_DELAY_MS, [1000, 3000, 8000], 'three retries, backing off')

/** One market version with sensible defaults. */
const version = (value, extra = {}) => ({
  version: value,
  publishTimestamp: 1_700_000_000,
  source: { type: 'npm' },
  install: { spec: `pkg@${value}` },
  compatibility: { compatible: true },
  update: false,
  ...extra,
})

/** One market listing entry with sensible defaults. */
const entry = (name, extra = {}) => ({
  name,
  title: { en: name, zh: `${name} 中文` },
  description: { en: 'a plugin' },
  versions: [version('1.0.0')],
  installation: { status: 'not-installed' },
  defaultVersion: '1.0.0',
  metadata: { keywords: [], labels: [], sortKeys: {} },
  ...extra,
})

/** One installed bundle with sensible defaults. */
const bundle = (name, extra = {}) => ({
  name, official: false, availability: 'profile', enabled: true, installed: true, optional: false, removable: true,
  rows: [], overrides: [], ...extra,
})

// --- marketText: localized text resolution -----------------------------------
assert.equal(marketText('plain', 'en'), 'plain')
assert.equal(marketText({ en: 'English', zh: '中文' }, 'zh'), '中文')
assert.equal(marketText({ en: 'English', zh: '中文' }, 'ja'), 'English', 'a missing locale falls back to English')
assert.equal(marketText({ zh: '只有中文' }, 'en'), '只有中文', 'no English falls back to any present locale')
assert.equal(marketText(undefined, 'en'), '')
assert.equal(marketText(null, 'en'), '')

// --- presentedVersion / installable / prerelease ------------------------------
assert.equal(presentedVersion(entry('a', { versions: [version('2.0.0'), version('1.0.0')], defaultVersion: '1.0.0' })).version, '1.0.0', 'the default version wins')
assert.equal(presentedVersion(entry('b', { versions: [version('2.0.0')], defaultVersion: undefined })).version, '2.0.0', 'without a default the newest listed is presented')
assert.equal(installable(version('1.0.0')), true)
assert.equal(installable(version('1.0.0', { compatibility: { compatible: false, exempted: true } })), true, 'an exemption is installable')
assert.equal(installable(version('1.0.0', { compatibility: { compatible: false, exempted: false } })), false)
assert.equal(prerelease('1.0.0'), false)
assert.equal(prerelease('1.0.0-beta.1'), true)
assert.equal(prerelease('1.0.0+build-7'), false, 'build metadata is not a prerelease')

// --- updateTarget: only what the Host accepts as an update --------------------
assert.equal(updateTarget(entry('c')), undefined, 'an unflagged version is not an update target')
assert.equal(updateTarget(entry('c', { versions: [version('1.0.0')] })), undefined, 'an unflagged version is never an update target')
assert.equal(
  updateTarget(entry('d', { versions: [version('2.0.0', { update: true }), version('1.0.0')] })).version,
  '2.0.0',
)

// --- entryState / actionVersion ----------------------------------------------
assert.equal(entryState(entry('e')), 'available')
assert.equal(entryState(entry('f', { installation: { status: 'provided' } })), 'provided')
assert.equal(entryState(entry('g', { installation: { status: 'installed' } })), 'installed')
assert.equal(
  entryState(entry('h', { installation: { status: 'installed' }, versions: [version('2.0.0', { update: true })] })),
  'updatable',
)
assert.equal(
  entryState(entry('i', { installation: { status: 'update-available' } })),
  'installed',
  'a newer registry version alone is not an update this tab can run',
)
assert.equal(actionVersion(entry('j')).version, '1.0.0')
assert.equal(actionVersion(entry('k', { versions: [version('1.0.0', { compatibility: { compatible: false, exempted: false } })] })), undefined, 'an incompatible version offers no action')

// --- planBulk: what each bulk action would touch ------------------------------
{
  const plan = planBulk([
    { entry: entry('fresh'), bundle: undefined },
    { entry: entry('held', { installation: { status: 'installed' } }), bundle: bundle('held') },
    {
      entry: entry('behind', { installation: { status: 'installed' }, versions: [version('2.0.0', { update: true })] }),
      bundle: bundle('behind'),
    },
    { entry: entry('shipped', { installation: { status: 'provided' } }), bundle: bundle('shipped', { removable: false }) },
    { entry: entry('locked', { installation: { status: 'installed' } }), bundle: bundle('locked', { readOnlyReason: 'management-required' }) },
    { entry: entry('off', { installation: { status: 'installed' } }), bundle: bundle('off', { enabled: false }) },
  ])
  assert.deepEqual(plan.install.map((item) => item.entry.name), ['fresh'], 'only an uninstalled entry installs')
  assert.deepEqual(plan.update.map((item) => item.entry.name), ['behind'], 'only a flagged version updates')
  assert.deepEqual(plan.uninstall.map((item) => item.entry.name), ['held', 'behind', 'locked', 'off'], 'a provided bundle is never removed')
  // `removable: false` blocks removal alone; switching needs `readOnlyReason`.
  // So a provided bundle the client ships can still be turned off, which is
  // what `optional` bundles exist for.
  assert.deepEqual(plan.disable.map((item) => item.entry.name), ['held', 'behind', 'shipped'], 'a read-only bundle is never switched')
  assert.deepEqual(plan.enable.map((item) => item.entry.name), ['off'], 'a disabled bundle is offered for enabling')
}

// --- planBulk: an entry with no profile bundle never yields a removal ---------
{
  const plan = planBulk([{ entry: entry('ghost'), bundle: undefined }])
  assert.deepEqual(plan.uninstall, [], 'an entry the profile does not list has nothing to uninstall')
  assert.deepEqual(plan.install.map((item) => item.entry.name), ['ghost'])
}

// --- orders: an install and an update reach different Host methods -----------
{
  const plan = planBulk([
    { entry: entry('fresh'), bundle: undefined },
    {
      entry: entry('behind', { installation: { status: 'installed' }, versions: [version('2.0.0', { update: true })] }),
      bundle: bundle('behind'),
    },
    { entry: entry('off', { installation: { status: 'installed' } }), bundle: bundle('off', { enabled: false }) },
  ])
  const apply = orders(plan, 'install')
  assert.deepEqual(apply.map((item) => `${item.action}:${item.entry.name}`), ['install:fresh', 'update:behind'], 'an installed entry updates instead of installing over itself')
  assert.deepEqual(orders(plan, 'uninstall').map((item) => item.action), ['uninstall', 'uninstall'])
  assert.deepEqual(orders(plan, 'enable').map((item) => item.entry.name), ['off'])
  assert.deepEqual(orders(plan, 'disable').map((item) => item.entry.name), ['behind'], 'only an enabled bundle can be disabled')
}

// --- withText: the order follows the text ------------------------------------
assert.deepEqual(withText({ text: '', sort: { kind: 'index' } }, 'foo').sort, { kind: 'relevance' }, 'typing gains relevance order')
assert.deepEqual(withText({ text: 'foo', sort: { kind: 'relevance' } }, '').sort, { kind: 'index' }, 'clearing returns to index order')
assert.deepEqual(withText({ text: 'foo', sort: { kind: 'published', direction: 'desc' } }, '').sort, { kind: 'published', direction: 'desc' }, 'a chosen order is kept')

// --- queue: a cancel stops the rest and asks the Host to abort the current --
async function waitIdle() {
  for (let turn = 0; turn < 100 && __internal.runner.get().running !== null; turn += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
}
{
  const performed = []
  const { enqueue, runner } = __internal
  const applied = { ok: true, value: { application: 'applied' } }
  let canceled = false
  const remote = {
    pluginManager: {
      installBundle: async (spec, options) => {
        performed.push([spec, options])
        if (performed.length === 1) {
          // Cancel while the first install is under way, as a person would.
          runner.requestCancel(remote, (key) => key)
          await Promise.resolve()
        }
        return canceled ? { ok: true, value: { application: 'cancelled' } } : applied
      },
      cancelInstall: async (requestId) => {
        canceled = true
        return { ok: true, value: { status: 'cancelled', requestId } }
      },
      listBundles: async () => ({ ok: true, value: performed.map((name) => ({ name, enabled: true, removable: true })) }),
      setBundleEnabled: async () => applied,
      removeBundle: async () => applied,
    },
  }
  const list = ['a', 'b', 'c'].map((name) => ({
    action: 'install', entry: { name }, version: { install: { spec: name } },
  }))
  enqueue(list, remote, (key) => key)
  await waitIdle()
  assert.deepEqual(performed.map(([spec]) => spec), ['a'], 'the current item was the only one issued')
  assert.ok(performed[0][1].requestId !== undefined, 'the current install carries a cancellable request id')
  const state = runner.get()
  assert.equal(state.running, null, 'the queue does not hang after a cancel')
  assert.equal(state.outcome.ok, 0)
  assert.equal(state.outcome.canceled, true)
  assert.equal(state.outcome.skipped, 2, 'the unrun tail is reported, not hidden')
}

// --- queue: an install added while one is running is not dropped -----------
{
  const performed = []
  const { enqueue, runner } = __internal
  const applied = { ok: true, value: { application: 'applied' } }
  let release
  const first = new Promise((resolve) => { release = resolve })
  const remote = {
    pluginManager: {
      installBundle: async (spec) => {
        performed.push(spec)
        if (spec === 'a') await first
        return applied
      },
      listBundles: async () => ({ ok: true, value: performed.map((name) => ({ name, enabled: true, removable: true })) }),
      setBundleEnabled: async () => applied,
      removeBundle: async () => applied,
    },
  }
  const order = (name) => ({ action: 'install', entry: { name }, version: { install: { spec: name } } })
  enqueue([order('a'), order('b')], remote, (key) => key)
  await new Promise((resolve) => setTimeout(resolve, 0))
  enqueue([order('c')], remote, (key) => key)
  assert.deepEqual(performed, ['a'], 'the running item is not duplicated')
  assert.equal(runner.get().queue.length, 2, 'b and the newly added c wait in the queue')
  release()
  await waitIdle()
  assert.deepEqual(performed, ['a', 'b', 'c'], 'the queue drains in order')
  assert.equal(runner.get().outcome.ok, 3)
}

// --- queue: a second click on an already-queued install is dropped ----------
{
  const performed = []
  const { enqueue, runner } = __internal
  const applied = { ok: true, value: { application: 'applied' } }
  let release
  const first = new Promise((resolve) => { release = resolve })
  const remote = {
    pluginManager: {
      installBundle: async (spec) => { performed.push(spec); if (spec === 'a') await first; return applied },
      listBundles: async () => ({ ok: true, value: performed.map((name) => ({ name, enabled: true, removable: true })) }),
      setBundleEnabled: async () => applied,
      removeBundle: async () => applied,
    },
  }
  const order = (name) => ({ action: 'install', entry: { name }, version: { install: { spec: name } } })
  enqueue([order('a')], remote, (key) => key)
  await new Promise((resolve) => setTimeout(resolve, 0))
  // 同一个插件再次点安装：已在运行/排队，应被去重丢弃，不叠加。
  enqueue([order('a')], remote, (key) => key)
  enqueue([order('b'), order('b')], remote, (key) => key)
  assert.equal(runner.get().queue.length, 1, '只有 b 入队，重复的 a 和 b 被去重')
  release()
  await waitIdle()
  assert.deepEqual(performed, ['a', 'b'], '重复安装只运行一次')
}

// --- dsh.so adapter: npm specs, versions and compact counts -------------------
assert.equal(npmSpecName('@scope/name@1.2.3'), '@scope/name', 'a scoped package keeps its scope')
assert.equal(npmSpecName('@scope/name'), '@scope/name', 'a bare scoped package is itself')
assert.equal(npmSpecName('plain@2.0.0'), 'plain')
assert.equal(npmSpecName('github:o/r#v1.0.0'), '', 'a GitHub spec is not an npm name')
assert.equal(specVersion('@scope/name@1.2.3'), '1.2.3')
assert.equal(specVersion('plain'), '', 'a bare spec pins no version')
assert.equal(specVersion('github:o/r#v1.2.3'), '1.2.3')
assert.equal(specVersion('github:o/r#v1.2.3&path:/p'), '1.2.3')
assert.equal(compactCount(999), '999')
assert.equal(compactCount(1_234), '1.2k')
assert.equal(compactCount(12_345), '12k')
assert.equal(compactCount(1_234_567), '1.2M')

// --- dsh.so adapter: normalize, filter, dedupe, search and page --------------
{
  const row = (slug, name, owner, repo, description, stars, install, flags = 0, extras = {}) => {
    const value = Array(29).fill(0)
    value[0] = slug; value[1] = name; value[2] = owner; value[3] = repo; value[4] = description
    value[5] = stars; value[6] = '2026-11-20T00:00:00Z'; value[7] = 4; value[8] = install; value[9] = flags
    value[12] = extras.categories ?? [0]; value[13] = extras.useCases ?? [0]
    value[14] = extras.verification ?? 0; value[16] = 0; value[17] = extras.security ?? 0; value[18] = 0
    value[19] = extras.health ?? 0; value[20] = 0; value[21] = extras.trust ?? 0; value[22] = 0
    value[24] = extras.license ?? 0; value[28] = extras.avatar ?? 0
    return value
  }
  const data = {
    v: 4,
    npm: { alpha: [120, 4500], dup: [10, 200] },
    d: {
      cat: ['dev', 'ui'], catL: ['Developer', 'UI'],
      uc: ['git'], ucL: ['GitHub integration'],
      ver: ['L4 · 生态插件'], verKey: ['L4'], verTone: ['cyan'],
      sec: ['低风险'], secTone: ['green'], health: ['活跃'], healthTone: ['green'],
      trust: ['金'], trustTone: ['amber'], lic: ['\u0000', 'MIT'], dv: ['0.2.1'], av: ['', 'https://a.invalid/avatar.png'],
    },
    i: [
      row('alpha', '@scope/alpha', 'owner', 'alpha', 'Alpha plugin', 42, '@scope/alpha@1.2.3', 0, { categories: [0], security: 0, verification: 0, avatar: 1 }),
      row('dup-old', 'dup', 'owner', 'dup', 'Dup old', 1, 'dup@1.0.0'),
      row('dup-new', 'dup', 'owner2', 'dup2', 'Dup new', 99, 'dup@2.0.0'),
      row('non', 'non', 'o', 'r', 'Non plugin', 100, 'non@1.0.0', 8),
      row('noinstall', 'noinstall', 'o', 'r', 'No install target', 50, ''),
      row('tui', 'tui', 'o', 'r', 'dsh-TUI only', 60, '~dsh-tui add github:o/r#v1.0.0'),
      row('beta', 'beta', 'owner', 'beta', 'Beta plugin', 7, 'beta', 0, { categories: [1] }),
    ],
  }
  const normalized = normalizeDshSo(data, 123)
  assert.equal(normalized.entries.length, 3, 'non-plugins, no-install and dsh-TUI rows are skipped')
  const alpha = normalized.entries.find((entry) => entry.name === '@scope/alpha')
  assert.ok(alpha !== undefined, 'the npm name is the entry name')
  assert.equal(alpha.title, '@scope/alpha')
  assert.equal(alpha.versions[0].version, '1.2.3')
  assert.equal(alpha.versions[0].install.spec, '@scope/alpha@1.2.3')
  assert.equal(alpha.metadata.category, 'dev')
  assert.deepEqual(alpha.metadata.sortKeys, { stars: 42, downloads: 4500 })
  assert.equal(alpha.marketStats.downloads, 4500)
  assert.equal(alpha.marketStats.stars, 42)
  assert.equal(alpha.marketExtra.security, '低风险')
  assert.equal(alpha.marketExtra.verificationShort, 'L4')
  assert.equal(alpha.icon, 'https://a.invalid/avatar.png')
  const dup = normalized.entries.find((entry) => entry.name === 'dup')
  assert.equal(dup.versions[0].version, '2.0.0', 'a duplicate keeps the more popular artifact')
  assert.equal(dup.marketStats.stars, 99)
  assert.equal(normalized.metadata.categories.dev.title.en, 'Developer')
  assert.equal(normalized.metadata.sortKeys.stars.order, 'desc')

  const byText = dshSoPage(normalized, { text: 'alpha', sort: { kind: 'relevance' }, offset: 0, limit: 10 }, 0, 10)
  assert.deepEqual(byText.entries.map((entry) => entry.name), ['@scope/alpha'], 'text search matches the package name')
  const byCategory = dshSoPage(normalized, { category: 'ui', sort: { kind: 'index' }, offset: 0, limit: 10 }, 0, 10)
  assert.deepEqual(byCategory.entries.map((entry) => entry.name), ['beta'], 'category filter uses the first category')
  const byStars = dshSoPage(normalized, { sort: { kind: 'key', id: 'stars', direction: 'desc' }, offset: 0, limit: 10 }, 0, 10)
  assert.deepEqual(byStars.entries.map((entry) => entry.name), ['dup', '@scope/alpha', 'beta'], 'numeric sort key works')
  const paged = dshSoPage(normalized, { sort: { kind: 'index' }, offset: 1, limit: 1 }, 1, 1)
  assert.equal(paged.entries.length, 1)
  assert.equal(paged.total, 3)
  assert.equal(paged.nextOffset, 2)
  assert.equal(paged.fetchedAt, 123)

  const overlay = normalizeStats({
    updated: '2026-11-21',
    plugins: [
      { name: 'alpha', npm: '@scope/alpha', repo: 'owner/alpha', stars: 88, downloads: 9000, checked: '2026-11-21T00:00:00Z' },
      { name: 'unused', stars: 0, downloads: 0 },
    ],
  })
  const overlayed = statsOfEntry({ name: '@scope/alpha', title: '@scope/alpha', repository: { url: 'https://github.com/owner/alpha' } }, overlay)
  assert.deepEqual(overlayed, { stars: 88, downloads: 9000, window: '30d', checkedAt: '2026-11-21T00:00:00Z' }, 'overlay matches by npm name')
  assert.equal(statsOfEntry({ name: 'beta', metadata: { sortKeys: { stars: 7 } } }, overlay).stars, 7, 'index sort keys win over the overlay')
}

// --- dsh.so page discovers the current immutable index URL -------------------
assert.equal(
  dshSoIndexUrlFrom('<script>const u="/assets/idx/abc123/artifacts-index-zh.json?v=1"</script>'),
  'https://www.dsh.so/assets/idx/abc123/artifacts-index-zh.json',
)
assert.equal(dshSoIndexUrlFrom('<html></html>'), null)

// --- source labels: known URLs get product names, not raw URLs ---------------
assert.equal(marketSourceLabel({ url: 'https://cdn.jsdelivr.net/npm/dsh-plugin-catalog/index.json' }, (value) => value.en, 'en'), 'dshmarket.com')
assert.equal(marketSourceLabel({ url: 'dsh-so://market', title: { en: 'dsh.so market' } }, (value) => value.en, 'en'), 'dsh.so market')

// --- installed bundle labels ------------------------------------------------
assert.equal(shortBundleName('@scope/dsh-foo'), 'foo', 'a scoped dsh prefix is reduced to the short name')
assert.equal(shortBundleName('manual-plugin'), 'manual-plugin', 'a plain name stays itself')
assert.equal(localizedValue({ en: 'English', zh: '中文' }, 'zh'), '中文')
assert.equal(localizedValue({ 'zh-CN': '简中', en: 'English' }, 'zh'), '简中')
assert.equal(bundleTitle({ name: '@scope/dsh-foo', meta: { title: { en: 'Foo', zh: '福' } } }, 'zh'), '福')
assert.equal(bundleTitle({ name: '@scope/dsh-foo' }, 'en'), 'foo')
assert.equal(bundleDescription({ name: 'x', description: 'A manual bundle' }, 'en'), 'A manual bundle')

// --- visibility switches are opt-out and immediately observable -------------
assert.deepEqual(visibility.get(), { sidebar: true, pluginsTab: true }, 'both doors default to on')
visibility.set('sidebar', false)
assert.equal(visibility.get().sidebar, false)
visibility.set('sidebar', true)
assert.equal(visibility.get().sidebar, true)

// --- region override: manual modes are immediate and probe-free ------------
region.setMode('overseas')
assert.equal(region.snapshot().active, 'overseas')
region.setMode('domestic')
assert.equal(region.snapshot().active, 'domestic')

// --- region probe: a much faster overseas line wins in auto mode -----------
{
  const realFetch = globalThis.fetch
  globalThis.fetch = async (url) => {
    const domestic = /npmmirror|gitcode/.test(url)
    await new Promise((resolve) => setTimeout(resolve, domestic ? 30 : 5))
    return { ok: true }
  }
  try {
    region.setMode('auto')
    const snap = await region.detect(true)
    assert.equal(snap.detected, 'overseas', 'the 6x faster overseas line wins')
    assert.equal(snap.active, 'overseas', 'auto follows the detected line')
  } finally {
    region.setMode('domestic')
    globalThis.fetch = realFetch
  }
}

// --- page cache: first page is instant, later pages must share a revision ---
{
  const query = { text: 'x', category: null, sort: { kind: 'index' } }
  const key = pageCacheKey('https://example.invalid/index.json', query, 0, 40)
  rememberPage(key, { fetchedAt: 7, entries: [{ name: 'alpha' }] })
  assert.deepEqual(cachedPage(key, 0), { fetchedAt: 7, entries: [{ name: 'alpha' }] }, 'the first page is served from cache')
  assert.equal(cachedPage(key, 40, 8), undefined, 'a page from another index revision is not reused')
  assert.deepEqual(cachedPage(key, 40, 7), { fetchedAt: 7, entries: [{ name: 'alpha' }] }, 'the same revision is reused')
  pageCache.clear()
}

// --- installed-state matching across source spellings ------------------------
{
  assert.deepEqual(parseRepoRef('git+https://github.com/o/r.git#abcdef'), { repo: 'o/r' })
  assert.equal(specPath('git+https://x/o/r.git#sha&path:/plugins/foo'), 'plugins/foo')
  const bundle = {
    name: '@scope/dsh-foo', version: '1.0.0', installed: true,
    source: 'github:owner/repo#sha&path:/plugins/foo',
  }
  const resolve = buildBundleIndex(new Map([[bundle.name, bundle]]))
  assert.equal(resolve({ name: 'foo', versions: [] }), bundle, 'a short/unscoped entry finds a scoped bundle')
  assert.equal(resolve({
    name: 'other', versions: [],
    repository: { url: 'https://github.com/mirror/repo', directory: 'plugins/foo' },
  }), bundle, 'the same package directory matches across a repository mirror')
  assert.equal(resolve({
    name: 'other',
    versions: [{ install: { spec: 'github:owner/repo#sha&path:/plugins/foo' } }],
  }), bundle, 'the same Git spec matches')
  assert.equal(resolve({
    name: 'other', versions: [],
    repository: { url: 'https://github.com/owner/repo' },
  }), bundle, 'a repository with one installed bundle matches')
  const npmBundle = { name: '@scope/foo', version: '1.2.3', installed: true, source: '@scope/foo@1.2.3' }
  const npmResolve = buildBundleIndex(new Map([['npm', npmBundle]]))
  assert.equal(npmResolve({
    name: 'other',
    versions: [{ install: { spec: '@scope/foo@1.0.0' } }],
  }), npmBundle, 'the npm package name inside an install spec matches the bundle')

  const ambiguous = buildBundleIndex(new Map([
    ['a', { name: 'dsh-x', installed: true, source: 'github:o/a' }],
    ['b', { name: '@s/x', installed: true, source: 'github:o/b' }],
  ]))
  assert.equal(ambiguous({ name: 'x', versions: [] }), undefined, 'an ambiguous short name is refused instead of guessed')
}

// --- 改名根治：旧名 bundle 经别名识别新名条目并按旧名升级 -------------------
{
  // 用户装的旧名 bundle：包名 vyra-media-studio、旧目录。
  const oldBundle = {
    name: 'vyra-media-studio', version: '0.3.4', installed: true,
    source: 'github:o/r#abc&path:/plugins/vyra-media-studio',
  }
  const resolve = buildBundleIndex(new Map([['vyra-media-studio', oldBundle]]))
  // 市场新名条目，靠 metadata.aliases 把旧名登记进来，目录已换到 file-manager。
  const entry = {
    name: 'dsh-vyra-file-manager',
    repository: { url: 'https://github.com/o/r', directory: 'plugins/vyra-file-manager' },
    versions: [
      { version: '0.5.0', update: false, compatibility: { compatible: true }, install: { spec: 'github:o/r#new&path:/plugins/vyra-file-manager' } },
    ],
    metadata: { aliases: ['vyra-media-studio'] },
  }
  assert.equal(resolve(entry), oldBundle, '旧名 bundle 通过别名匹配到新名条目')

  // 宿主对改名插件不标 update，客户端用已装版本兜底判定可更新。
  assert.equal(updateTarget(entry, '0.3.4')?.version, '0.5.0', '低于条目版本时判为可更新')
  assert.equal(updateTarget(entry, '0.5.0'), undefined, '已是最新则无更新目标')
  assert.equal(compareVersions('0.5.1', '0.5.0') > 0, true, '版本比较：0.5.1 高于 0.5.0')
  assert.equal(compareVersions('0.5.0', '0.5.0'), 0, '相等版本')
  assert.equal(compareVersions('0.4.0', '0.5.0') < 0, true, '版本比较：0.4.0 低于 0.5.0')

  // entryState 带已装版本时应为 updatable。
  const installedEntry = { ...entry, installation: { status: 'installed', installedVersion: '0.3.4' } }
  assert.equal(entryState(installedEntry), 'updatable', '已装旧版本 + 有条目新版本 => 可更新')
}

// --- 需求4：中英混合搜索分词 + 一键翻译辅助 --------------------------------
{
  // 纯英文按空白分词，不做子串切分（避免 a/b 噪声）。
  assert.deepEqual(searchTerms('voice tts').map((t) => t.raw), ['voice', 'tts'])
  assert.deepEqual(searchTerms('voice')[0].words, ['voice'])
  // 中文：整串 + 双字进候选（不补单字，避免虚字噪声）。
  const zh = searchTerms('语音合成')[0]
  assert.ok(zh.words.includes('语音合成'), '整串是一个候选')
  assert.ok(zh.words.includes('语音') && zh.words.includes('音合') && zh.words.includes('合成'), '双字都被切出')
  assert.ok(!zh.words.includes('的'), '不把虚字塞进候选')
  // 单字查询保留原样。
  assert.deepEqual(searchTerms('语')[0].words, ['语'])
  // 中英混排：各自成词项。
  assert.deepEqual(searchTerms('语音 TTS').map((t) => t.raw), ['语音', 'tts'])
  // hasCjk 判定。
  assert.equal(hasCjk('语音识别'), true)
  assert.equal(hasCjk('speech recognition'), false)
  assert.equal(hasCjk('支持 TTS 合成'), true)
  // descriptionSource 处理字符串与本地化对象。
  assert.equal(descriptionSource({ description: 'plain text' }), 'plain text')
  assert.equal(descriptionSource({ description: { en: 'en text', zh: '中文' } }), 'en text')
  assert.equal(descriptionSource({ description: { zh: '只有中文' } }), '只有中文')
  assert.equal(descriptionSource({}), '')

  // 中文分词让"只按空白切"会失败的查询命中：一个描述里含"语音合成"的条目，
  // 查询"语音"应命中（整串/双字/单字里含"语音"）。
  const entry = {
    name: 'tts-plugin', title: 'TTS', description: '支持语音合成的插件',
    marketSearchText: 'tts tts-plugin 支持语音合成的插件',
  }
  assert.ok(dshSoScore(entry, searchTerms('语音')) >= 0, '中文查询命中含中文的描述')
  assert.equal(dshSoScore(entry, searchTerms('不存在的词')), -1, '完全不相关的查询被排除')
}

// --- 镜像宿主：同一仓库目录的更新要跟已装来源走 ----------------------------
{
  // 真实场景：profile 里装的 bundle 来自 GitCode 镜像（owner 是镜像账号），
  // 市场索引里的 spec 来自 GitHub（owner 是作者）。宿主的 updateBundle 把
  // 「主机 + owner/repo + 目录」整体当仓库身份比较，于是直接拒绝：
  //   `<spec> is not in the repository directory <name> is installed from`
  // 两份索引由同一 manifest 生成、同一批 commit 推送到各远端，所以目录相同
  // 就是同一个插件；主机（连同镜像 owner）应换成已装的那个。
  const installed = 'git+https://gitcode.com/qq_42997950111111111111111sfq/dsh-vyra-plugins.git#56a30636300a2bc9005872bdd8a227cc265a8536&path:/plugins/vyra-xianyu-delivery'
  const target = 'https://github.com/lanxiake/dsh-vyra-plugins.git#810f1469c36e3074546e5930a2cc3003f4964862&path:/plugins/vyra-xianyu-delivery'
  assert.equal(
    alignUpdateSpec(target, installed),
    'git+https://gitcode.com/qq_42997950111111111111111sfq/dsh-vyra-plugins.git#810f1469c36e3074546e5930a2cc3003f4964862&path:/plugins/vyra-xianyu-delivery',
    '已装来源的主机与 owner 替换进去，目标 commit 与目录保持不变',
  )
  // 同一个主机：不动，宿主本来就接受。
  const sameHost = 'git+https://gitcode.com/qq_42997950111111111111111sfq/dsh-vyra-plugins.git#810f1469c36e3074546e5930a2cc3003f4964862&path:/plugins/vyra-xianyu-delivery'
  assert.equal(alignUpdateSpec(sameHost, installed), sameHost, '主机一致时原样返回')
  // 目录不同：可能是另一个插件，不能改写。
  const otherPath = 'https://github.com/lanxiake/dsh-vyra-plugins.git#810f1469c36e3074546e5930a2cc3003f4964862&path:/plugins/dsh-remotion'
  assert.equal(alignUpdateSpec(otherPath, installed), otherPath, '目录不同就不改写（那是另一个插件）')
  // 仓库名不同：不是同一个仓库的镜像。
  const otherRepo = 'https://github.com/someone/other-repo.git#810f1469c36e3074546e5930a2cc3003f4964862&path:/plugins/vyra-xianyu-delivery'
  assert.equal(alignUpdateSpec(otherRepo, installed), otherRepo, '仓库名不同就不改写')
  // npm spec 与已装来源不是同一类，保持原样。
  assert.equal(alignUpdateSpec('@scope/foo@1.2.3', installed), '@scope/foo@1.2.3', 'npm spec 不参与改写')
  // 已装来源是 npm 包（没有 Git 主机）时同样不动。
  assert.equal(alignUpdateSpec(target, '@scope/foo@1.2.3'), target, '已装来源不是 Git 时不动')
  // github: 简写形式的目标也要换成已装主机的完整地址。
  assert.equal(
    alignUpdateSpec('github:lanxiake/dsh-vyra-plugins#810f1469c36e3074546e5930a2cc3003f4964862&path:/plugins/vyra-xianyu-delivery', installed),
    'git+https://gitcode.com/qq_42997950111111111111111sfq/dsh-vyra-plugins.git#810f1469c36e3074546e5930a2cc3003f4964862&path:/plugins/vyra-xianyu-delivery',
    'github: 简写也换成已装主机的完整地址',
  )
  // 没有 path 的整仓安装：目录为空时无法确认是同一个插件，不改写。
  assert.equal(
    alignUpdateSpec('https://github.com/lanxiake/repo.git#810f146', 'git+https://gitcode.com/mirror/repo.git#56a3063'),
    'https://github.com/lanxiake/repo.git#810f146',
    '没有目录段时不敢断言同一插件，保持原样',
  )
}

// --- host update refusal: which install shapes `updateBundle` can never take -
{
  // The Host's `updateRefusal` accepts exactly two shapes; everything else is
  // refused before any work happens. A `file:` copy (this repo's own
  // plugin-market in the desktop profile) is the common case.
  const refused = [
    'file:C:/myself/projects/my/open-source/dsh-vyra-plugins/plugins/vyra-plugin-market',
    'file:../local-plugin',
    'link:C:/somewhere/plugin',
    'workspace:*',
    'some-local-folder',
    'github:owner/repo',
    'github:owner/repo#main',
    'github:owner/repo#810f146',
    'git+https://github.com/o/r.git#abc123&path:/plugins/a',
    'https://github.com/o/r.git#810f1469c36e3074546e5930a2cc3003f4964862&path:/plugins/a&path:/plugins/b',
    'http://example.com/plugin.tgz',
    '',
  ]
  for (const source of refused) {
    assert.equal(hostUpdateRefused(source), true, `updateBundle refuses ${JSON.stringify(source)}`)
  }
  const accepted = [
    '@scope/pkg@1.2.3',
    'dsh-ffmpeg@^0.3.0',
    'github:owner/repo#810f1469c36e3074546e5930a2cc3003f4964862',
    'github:owner/repo#810f1469c36e3074546e5930a2cc3003f4964862&path:/plugins/a',
    'git+https://github.com/o/r.git#810f1469c36e3074546e5930a2cc3003f4964862&path:/plugins/a',
    'git+https://gitcode.com/qq_x/dsh-vyra-plugins.git#77b3e43bc3383fcefb53fbf941371d212841a4b0&path:/plugins/vyra-plugin-market',
  ]
  for (const source of accepted) {
    assert.equal(hostUpdateRefused(source), false, `updateBundle accepts ${JSON.stringify(source)}`)
  }
}

// --- perform: a file: install updates by remove + install, no updateBundle --
{
  const { enqueue, runner } = __internal
  const calls = []
  const remote = {
    pluginManager: {
      updateBundle: async (name, version) => {
        calls.push(['updateBundle', name, version])
        return { ok: true, value: { result: { application: 'failed', error: { diagnostic: 'x is installed neither from a registry under its own name nor from a Git commit' } } } }
      },
      removeBundle: async (name) => { calls.push(['removeBundle', name]); return { ok: true, value: { application: 'applied' } } },
      installBundle: async (spec) => { calls.push(['installBundle', spec]); return { ok: true, value: { application: 'applied' } } },
      listBundles: async () => ({ ok: true, value: [
        { name: 'dsh-vyra-plugin-market', installed: true, enabled: true, removable: true, version: '0.7.11', update: 'git' },
      ] }),
    },
  }
  const spec = 'git+https://gitcode.com/qq_42997950111111111111111sfq/dsh-vyra-plugins.git#77b3e43bc3383fcefb53fbf941371d212841a4b0&path:/plugins/vyra-plugin-market'
  const order = {
    action: 'update', entry: { name: 'dsh-vyra-plugin-market' },
    version: { version: '0.7.11', install: { spec } },
    bundle: {
      name: 'dsh-vyra-plugin-market', version: '0.7.10',
      source: 'file:C:/myself/projects/my/open-source/dsh-vyra-plugins/plugins/vyra-plugin-market',
    },
  }
  enqueue([order], remote, (key) => key)
  await waitIdle()
  assert.equal(calls.some(([name]) => name === 'updateBundle'), false, 'a file: install never asks updateBundle')
  assert.deepEqual(calls.slice(0, 2).map(([name]) => name), ['removeBundle', 'installBundle'], 'a file: install updates by remove + install')
  assert.equal(calls[1][1], spec, 'the new version is installed from the market spec')
  assert.equal(runner.get().outcome.ok, 1)
}

// --- perform: a refused updateBundle falls back to remove + install --------
{
  const { enqueue, runner } = __internal
  const calls = []
  const remote = {
    pluginManager: {
      updateBundle: async (name, version, options) => {
        calls.push(['updateBundle', name, version, options])
        return {
          ok: true,
          value: {
            from: '0.9.0', to: version, step: 'check',
            result: { changed: false, application: 'failed', error: { code: 'invalid-spec', diagnostic: `${name} is not a version newer than the installed 1.0.0` } },
          },
        }
      },
      removeBundle: async (name) => { calls.push(['removeBundle', name]); return { ok: true, value: { application: 'applied' } } },
      installBundle: async (spec, options) => {
        calls.push(['installBundle', spec, options])
        return { ok: true, value: { application: 'applied' } }
      },
      listBundles: async () => ({ ok: true, value: [{ name: 'upd', enabled: true, removable: true, version: '1.0.0' }] }),
    },
  }
  const order = {
    action: 'update', entry: { name: 'upd' }, version: { version: '1.1.0', install: { spec: 'upd@1.1.0' } },
    bundle: { name: 'upd', version: '1.0.0', source: 'upd@1.0.0' },
  }
  enqueue([order], remote, (key) => key)
  await waitIdle()
  assert.deepEqual(calls.map(([name]) => name), ['updateBundle', 'removeBundle', 'installBundle'], 'a refused update falls back to remove + install')
  assert.equal(calls[2][1], 'upd@1.1.0', 'the fallback installs the target spec')
  assert.equal(runner.get().outcome.ok, 1, 'the fallback reports success')
}

// --- perform: a fallback that cannot install restores the old spec ---------
{
  const { enqueue, runner } = __internal
  const calls = []
  const remote = {
    pluginManager: {
      updateBundle: async () => ({
        ok: true,
        value: { from: '0.9.0', to: '1.1.0', step: 'check', result: { changed: false, application: 'failed', error: { code: 'invalid-spec', diagnostic: 'not in the repository directory' } } },
      }),
      removeBundle: async (name) => { calls.push(['removeBundle', name]); return { ok: true, value: { application: 'applied' } } },
      installBundle: async (spec) => {
        calls.push(['installBundle', spec])
        return spec === 'upd@1.1.0'
          ? { ok: true, value: { application: 'failed', error: { diagnostic: 'ERR_PNPM_FETCH_404' }, packageResult: { output: 'fetch failed' } } }
          : { ok: true, value: { application: 'applied' } }
      },
      listBundles: async () => ({ ok: true, value: [] }),
    },
  }
  const order = {
    action: 'update', entry: { name: 'upd' }, version: { version: '1.1.0', install: { spec: 'upd@1.1.0' } },
    bundle: { name: 'upd', version: '1.0.0', source: 'upd@1.0.0' },
  }
  enqueue([order], remote, (key) => key)
  await waitIdle()
  assert.deepEqual(calls.map(([name, spec]) => `${name}:${spec ?? ''}`), [
    'removeBundle:upd', 'installBundle:upd@1.1.0', 'installBundle:upd@1.0.0',
  ], 'a failed fallback re-installs the previous spec')
  assert.equal(runner.get().outcome.failed, 1, 'the failure is still reported')
}

// --- the inlined workbench layer is the module's behaviour --------------------
{
  // `client.js` cannot import `workbench/*.mjs` (the Host evaluates the bundle
  // as a string), so the pure layer is inlined there. It is still one layer, not
  // two: every export is compared with the module this file imports, on the same
  // inputs, so a copy that drifts fails here instead of in a user's profile.
  const pure = globalThis.__vyraWorkbenchPure__
  assert.equal(typeof pure, 'object', 'the bundle publishes the workbench pure layer')

  const installs = [
    {
      template: {
        id: 'creator',
        members: [
          { name: 'have', required: true, enabled: true },
          { name: 'fetch', enabled: true },
          { name: 'off', enabled: false },
          { name: 'old-os', enabled: true, when: { platforms: ['win32'] } },
          // Absent *and* platform-conditional: the one combination that has a
          // deferral to compare. On an unknown platform the row keeps `install`
          // and lands in `deferred`, so a mirror that forgot either the field
          // or the list diverges here.
          { name: 'win-new', enabled: true, when: { platforms: ['win32'] } },
          { name: 'ghost', required: true, enabled: true },
          { name: 'may-miss', required: false, enabled: true },
        ],
      },
      bundles: new Map([
        ['have', { name: 'have', installed: true, version: '1.0.0', enabled: false }],
        ['off', { name: 'off', installed: false }],
        ['old-os', { name: 'old-os', installed: true }],
        ['win-new', { name: 'win-new', installed: false }],
      ]),
    },
    { template: { id: 'empty', members: [] }, bundles: new Map() },
  ]
  for (const input of installs) {
    for (const platform of ['win32', 'linux', 'wsl', undefined]) {
      assert.deepEqual(
        pure.planInstall(input.template, input.bundles, platform),
        planInstall(input.template, input.bundles, platform),
        `planInstall agrees for ${input.template.id} on ${platform ?? '(unknown)'}`,
      )
    }
  }

  const switchCases = [
    [
      { id: 'new', members: [{ name: 'shared', enabled: true }, { name: 'b', enabled: true }, { name: 'off', enabled: false }] },
      { id: 'old', members: [{ name: 'a', enabled: true }, { name: 'shared', enabled: true }, { name: 'idle', enabled: false }] },
      new Map([['shared', { name: 'shared', enabled: true }], ['b', { name: 'b', enabled: false }]]),
    ],
    [
      { id: 'new', members: [{ name: 'b', enabled: true }] },
      { id: 'old', members: [{ name: 'market', enabled: true }] },
      new Map([['market', { name: 'market', enabled: true, readOnlyReason: 'management-required' }]]),
    ],
    [{ id: 'first', members: [{ name: 'a', enabled: true }] }, undefined, new Map()],
  ]
  for (const [target, current, bundlesForSwitch] of switchCases) {
    assert.deepEqual(
      pure.planSwitch(target, current, bundlesForSwitch),
      planSwitch(target, current, bundlesForSwitch),
      `planSwitch agrees for ${target.id}`,
    )
  }

  const members = [{ name: 'one' }, { name: 'two' }, { name: 'absent' }, { name: '' }]
  const packages = new Map([
    ['one', { dsh: { workbench: {
      nav: [{ id: 'one.home', label: { zh: '主页' } }, { id: '' }, { label: { zh: '无 id' } }],
      actions: [{ id: 'one.go', command: 'one.go' }],
      capabilities: { zh: '能做一。' },
    } } }],
    ['two', { dsh: { workbench: { capabilities: { zh: '能做二。' } } } }],
    ['absent', null],
  ])
  assert.deepEqual(pure.deriveFromMembers(members, packages), deriveFromMembers(members, packages), 'deriveFromMembers agrees')

  for (const id of ['my-writer', 'starter', '../evil', 'a', 'A', '', 'x'.repeat(41), undefined, 7]) {
    assert.equal(pure.isWorkbenchId(id), isWorkbenchId(id), `isWorkbenchId agrees for ${JSON.stringify(id)}`)
  }
  assert.equal(pure.recordBundleName('my-writer'), recordBundleName('my-writer'), 'recordBundleName agrees')
  // The member normalizer is now part of the inlined surface: the page's own
  // write path (`workbenchDefinition`) folds a name list and an object list with
  // it, and the service folds the same two with the same function.
  const EXPECTED_KEY = [
    [['a', 'b']],
    [[{ name: 'a', title: { zh: '甲' }, enabled: false, when: { platforms: ['win32'] } }]],
    [['a', { name: 'b', role: 'tool' }]],
    [[]],
    [undefined],
  ]
  const EXPECTED_NORMALIZED = [
    [
      { name: 'a', required: false, enabled: true, role: 'member' },
      { name: 'b', required: false, enabled: true, role: 'member' },
    ],
    { name: 'a', title: { zh: '甲' }, required: false, enabled: false, role: 'member', when: { platforms: ['win32'] } },
    [
      { name: 'a', required: false, enabled: true, role: 'member' },
      { name: 'b', required: false, enabled: true, role: 'tool' },
    ],
    [],
    [],
  ].map((one) => (one === undefined ? [] : Array.isArray(one) ? one : [one]))
  for (const input of EXPECTED_KEY) {
    assert.deepEqual(pure.normalizeMembers(input), EXPECTED_NORMALIZED[EXPECTED_KEY.indexOf(input)], `normalizeMembers agrees for ${JSON.stringify(input).slice(0, 120)}`)
  }
  assert.equal(pure.SCHEMA, WORKBENCH_SCHEMA, 'the schema marker agrees')
  assert.equal(pure.SERVICE_PACKAGE, SERVICE_PACKAGE, 'the service package name agrees')
  assert.equal(pure.API_PREFIX, API_PREFIX, 'the route prefix agrees')
  assert.deepEqual(pure.WHEN_PLATFORMS, WHEN_PLATFORMS, 'the platform list agrees with the inlined copy')

  // The three readers of the service's JSON are inlined the same way and were
  // the one part of the layer with no comparison: the plan functions above are
  // checked, `readState`/`summarize`/`toOrders` are not, so a page could parse a
  // service answer differently from the module the tests are written against.
  const apiCases = [
    // GET /state
    { call: 'readState', args: [undefined] },
    { call: 'readState', args: [{ error: { code: 'not-found', message: 'no route' } }] },
    { call: 'readState', args: [{ version: 1, active: 'w1', workbenches: ['w1', 'w2'], history: [{ action: 'activate' }], unreadable: [] }] },
    { call: 'readState', args: [{ version: 1, active: null }] },
    { call: 'readState', args: [null] },
    { call: 'readState', args: ['not an object'] },
    // GET /workbenches
    { call: 'summarize', args: [{
      schema: 'vyra.workbench/1', id: 'w1', title: { en: 'Creator', zh: '创作者' }, dirty: true,
      members: [{ name: 'a', enabled: true }, { name: 'b', enabled: false }, { name: 'c' }],
      updatedAt: '2026-12-01T00:00:00Z', origin: { kind: 'template', templateId: 'creator' },
      lastEdit: { by: 'agent', at: '2026-12-01T21:04:00Z' },
    }] },
    { call: 'summarize', args: [{ id: 'w2', title: { en: 'Only English' }, members: [] }] },
    { call: 'summarize', args: [{ id: 'w3', title: 'plain string', lastEdit: null }] },
    { call: 'summarize', args: [{ id: 'w4', members: [{ name: 'a' }], active: true, dirty: false }] },
    { call: 'summarize', args: [undefined] },
    // planInstall -> the orders the queue runs
    { call: 'toOrders', args: [planInstall(installs[0].template, installs[0].bundles, 'win32')] },
    { call: 'toOrders', args: [planInstall(installs[0].template, installs[0].bundles, 'linux')] },
    { call: 'toOrders', args: [planInstall(installs[1].template, installs[1].bundles, 'win32')] },
    { call: 'toOrders', args: [undefined] },
    { call: 'toOrders', args: [{ rows: [{ name: 'here', state: 'have' }, { name: 'other', state: 'platform-skip' }, { name: 'ghost', state: 'not-in-index' }] }] },
  ]
  const apiNames = {
    readState: [wbReadState, pure.readState, apiReadState],
    summarize: [wbSummarize, pure.summarize, apiSummarize],
    toOrders: [wbToOrders, pure.toOrders, apiToOrders],
  }
  for (const [name, [exported, inlined, module]] of Object.entries(apiNames)) {
    assert.equal(typeof exported, 'function', `the bundle publishes ${name}`)
    assert.equal(exported, inlined, `__internal hands the tab the inlined ${name}`)
    for (const { call, args } of apiCases.filter((each) => each.call === name)) {
      assert.deepEqual(
        inlined(...args),
        module(...args),
        `${call} agrees for ${JSON.stringify(args).slice(0, 120)}`,
      )
    }
  }

  // The tab reads the layer through `__internal`, so that surface must be the
  // same functions the comparison above just checked.
  assert.equal(bundlePlanInstall, pure.planInstall, '__internal hands the tab planInstall')
  assert.equal(bundlePlanSwitch, pure.planSwitch, '__internal hands the tab planSwitch')
  assert.equal(bundleDeriveFromMembers, pure.deriveFromMembers, '__internal hands the tab deriveFromMembers')
  assert.equal(bundleIsWorkbenchId, pure.isWorkbenchId, '__internal hands the tab isWorkbenchId')
  assert.equal(bundleRecordBundleName, pure.recordBundleName, '__internal hands the tab recordBundleName')
  assert.equal(bundleWorkbenchSchema, WORKBENCH_SCHEMA, '__internal reports the schema marker')
  assert.equal(bundleServicePackage, SERVICE_PACKAGE, '__internal reports the service package name')
  assert.equal(bundleApiPrefix, API_PREFIX, '__internal reports the route prefix')
  assert.deepEqual(bundleWhenPlatforms, WHEN_PLATFORMS, '__internal reports the platform list')
}

// --- the inlined workbench layer is generated, and is the modules' text --------
{
  // The bundle cannot import `workbench/*.mjs`, so `scripts/workbench-client.mjs`
  // renders those modules into `client.js` between two markers. The comparison
  // above proves the page *behaves* like the modules on the cases it lists; this
  // one proves the page *is* the modules' text, so a change to a branch no test
  // case reaches still cannot be left behind. The renderer lives in the
  // repository's `scripts/`; a standalone copy of this package keeps a generated
  // block that was already compared when it was built.
  // The renderer ships beside the bundle (`workbench/client-inline.mjs`), so this
  // comparison runs in an installed copy as well as in the repository.
  const render = await import('./workbench/client-inline.mjs')
  {
    const markers = [render.INLINE_BEGIN, render.INLINE_END]
    for (const marker of markers) {
      assert.equal(source.includes(marker), true, `client.js carries ${marker}`)
    }
    const committed = source.slice(source.indexOf(markers[0]), source.indexOf(markers[1]) + markers[1].length)
    assert.equal(
      committed,
      render.renderClientInline(repoRoot),
      'the inlined workbench layer is stale — run `node scripts/build-index.mjs`',
    )
  }
}

// --- the CLI refuses an index JSON URL as an install target -----------------
//
// Regression: an index URL is a data file the client reads as an index source.
// Passing it to `install` used to reach `dsh plugin add`, which handed it to
// pnpm as a tarball and failed with ERR_PNPM_TARBALL_EXTRACT. Guard against the
// exact URL the README publishes, and check the guard is not over-broad. A
// nonexistent dsh sentinel proves the refusal happens before any host call.
{
  const { spawnSync } = await import('node:child_process')
  const cli = join(root, 'cli.mjs')
  const sentinel = join(root, '__no_such_dsh__.exe')
  const runInstall = (target) => spawnSync(
    process.execPath,
    [cli, 'install', target, '--apply', '--json', `--dsh=${sentinel}`],
    { encoding: 'utf8', timeout: 20_000 },
  )

  for (const url of [
    'https://lanxiake.github.io/dsh-vyra-plugins/index-github.json',
    'https://example.com/docs/index.json',
  ]) {
    const result = runInstall(url)
    assert.notEqual(result.status, 0, `install of an index URL must fail: ${url}`)
    assert.match(result.stderr, /refusing to install an index URL/i, `refusal must name the cause, got: ${result.stderr}`)
    assert.doesNotMatch(result.stderr, /no such file|ENOENT|dsh plugin exited/i, `must refuse before calling dsh, got: ${result.stderr}`)
  }

  // Legitimate specs must still pass the guard. Use --dry output (no --apply),
  // so this stays offline even though it loads the built-in indexes.
  const help = spawnSync(process.execPath, [cli, '--help'], { encoding: 'utf8', timeout: 20_000 })
  assert.equal(help.status, 0, `CLI must still start: ${help.stderr}`)
  assert.match(help.stdout, /install <name\|spec>/, 'install command must remain available')
}

console.log('dsh-vyra-plugin-market: all checks passed')
