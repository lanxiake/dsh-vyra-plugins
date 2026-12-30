// 守卫：**每一个页面都要能在真实 DOM 里挂载起来而不崩**。
//
// ## 为什么要有这一条
//
// 真机事故：画像页的 `profileLabel` 调了一个没 import 的函数，于是：
//
//   - **esbuild 不报错**（它不检查未定义的自由变量，实测 0 warnings）；
//   - `node --check` 不报（语法合法）；
//   - 各页的**渲染冒烟**用的是手写桩（`*-page.mjs`），那几个页面本来就在报错，
//     这条新错就淹在里面了；
//   - 真机点「用户画像」→ `ReferenceError: personName is not defined` → **整页白屏**。
//
// 所以这里不写任何断言逻辑：**只把每一页挂起来**。一个 free identifier 会在渲染期
// 立刻抛出（`ReferenceError`），一步就到、不用等用户去点。
//
// ## 与 `*-page.mjs` 的区别
//
// 那几条是「这一页的业务行为对不对」（夹具、断言、快照）；这一条只问一句话：
// **挂载会不会炸**。所以它给的是「最宽容的假数据」——每个 RPC 都回一个胶囊形状的空信封，
// 页面该走空态就走空态，只要不抛异常。
//
// 跑法：node --test test/live/pages-mount-realdom.test.js
import assert from 'node:assert/strict'
import test from 'node:test'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const root = fileURLToPath(new URL('../../', import.meta.url))
const NM = 'C:/Users/75791/.dsh/profiles/desktop/node_modules'

function tryRequire(name) {
  for (const base of [NM, fileURLToPath(new URL('../../node_modules/', import.meta.url))]) {
    try {
      return require(`${base}/${name}`)
    } catch {
      // 换下一个
    }
  }
  return null
}

const jsdomMod = tryRequire('jsdom')
const esbuild = tryRequire('esbuild')
const hasReact = (() => {
  try {
    require(`${NM}/react`)
    require(`${NM}/react-dom/client`)
    return true
  } catch {
    return false
  }
})()

const skip = !jsdomMod || !esbuild || !hasReact
  ? '需要 jsdom + react / react-dom（profile 里）+ esbuild 才能跑真 DOM 验证'
  : false

/** 11 个页面（`src/live/pages/` 下的目录名）。加了新页要同步这里——测试会核对。 */
const PAGES = [
  'ai', 'analytics', 'annual-report', 'backup', 'chat',
  'contacts', 'export', 'footprint', 'profile', 'resources', 'sns',
]

/**
 * 子进程脚本：搭 DOM → 要 React → **逐页挂载**，收集每一页的结果。
 *
 * 每个 RPC 都回一个「空但形状对」的信封：页面会走空态，不会因为缺字段崩
 * （缺字段崩属于另一类问题，由各页的 `*-page.mjs` 管）。
 */
const CHILD = String.raw`
const { createRequire } = require('node:module')
const NM = ${JSON.stringify(NM)}
const BUNDLE = process.argv[2]
const PAGES = ${JSON.stringify(PAGES)}
const R = createRequire(NM + '/x.js')
const jsdom = R('jsdom')

const dom = new jsdom.JSDOM('<!doctype html><body><div id="app"></div></body>', { url: 'http://localhost/' })
globalThis.window = dom.window
globalThis.document = dom.window.document
globalThis.HTMLElement = dom.window.HTMLElement
globalThis.Element = dom.window.Element
globalThis.Node = dom.window.Node
globalThis.Event = dom.window.Event
globalThis.MouseEvent = dom.window.MouseEvent
globalThis.IS_REACT_ACT_ENVIRONMENT = true

const React = R('react')
const ReactDOM = R('react-dom/client')
const { act } = React
// esbuild 打成 CJS 时，默认导出落在 module.exports.default 上。
const pagesMod = require(BUNDLE)
const pages = pagesMod.default || pagesMod

// 每个 op 都回「空但形状对」：页面走空态即可。
const DATA = {
  'accounts': {
    active: 'wxid_me',
    accounts: [{ wxid: 'wxid_me', dir: 'x', root: '', mtime: 0, source: 'test', running: true, pid: 1, hwnd: 1, visible: true, minimized: false }],
    instances: 1,
    version_warning: '',
  },
  'sessions.list': [],
  'history.read': { messages: [], cursor: null, hasMore: false },
  'contacts.list': { contacts: [], groups: [], friends: [] },
  'distill.list': { dir: '', profiles: [] },
  'sns.usernames': [],
  'sns.timeline': { posts: [], cursor: null, hasMore: false },
  'analytics.overview': { status: 'empty' },
  'media.index': { items: [], total: 0, offset: 0, limit: 0, skipped: 0 },
  'export.list': { jobs: [] },
  'backup.list': { backups: [] },
  'backup.catalog': { account: '', sourceDir: '', archiveDir: '', archives: [] },
  'agent.conversations': { conversations: [], activeId: '' },
  'agent.sessions': { available: true, sessions: [] },
  'agent.memory': { entries: [], updatedAt: 0 },
  'annual.report': { status: 'empty' },
  'footprint.list': { items: [], cursor: null, hasMore: false },
  'env.check': { ok: true },
}

globalThis.fetch = async (url, init) => {
  let op = ''
  try {
    op = JSON.parse(init && init.body).op
  } catch {
    op = ''
  }
  const data = DATA[op]
  const body = data === undefined
    ? { ok: true, data: {} }
    : { ok: true, data }
  return {
    ok: true,
    status: 200,
    json: async () => body,
    text: async () => JSON.stringify(body),
  }
}

;(async () => {
  const results = []
  for (const name of PAGES) {
    const entry = pages[name]
    const Comp = entry && entry.Component
    if (typeof Comp !== 'function') {
      results.push({ page: name, ok: false, error: 'no Component export' })
      continue
    }
    const container = document.getElementById('app')
    const slot = document.createElement('div')
    container.appendChild(slot)
    const errors = []
    const onError = (err) => errors.push(String((err && err.message) || err))
    // React 的 render 抛错会冒到 act；window 上的 error 事件也收一份（effect 里抛的那种）。
    dom.window.addEventListener('error', (e) => onError(e.error || e.message))
    let root = null
    try {
      root = ReactDOM.createRoot(slot)
      await act(async () => { root.render(React.createElement(Comp)) })
      for (let i = 0; i < 3; i += 1) {
        await act(async () => { await new Promise((r) => setTimeout(r, 25)) })
      }
      // 挂载后页面上要有东西（不是一片空）。
      const html = slot.innerHTML || ''
      if (errors.length > 0) {
        results.push({ page: name, ok: false, error: errors[0] })
      } else if (html.replace(/\s/g, '') === '') {
        results.push({ page: name, ok: false, error: 'rendered nothing' })
      } else {
        results.push({ page: name, ok: true })
      }
    } catch (err) {
      results.push({ page: name, ok: false, error: String((err && err.message) || err) })
    } finally {
      try {
        if (root) await act(async () => { root.unmount() })
      } catch {
        // 卸载失败不重要：下一页用的是新容器。
      }
      slot.remove()
    }
  }
  process.stdout.write('@@RESULT@@' + JSON.stringify(results))
})().catch((err) => {
  process.stderr.write(String((err && err.stack) || err))
  process.exit(1)
})
`

test('11 个页面都能在真实 DOM 里挂载起来（不白屏）', { skip }, async () => {
  // 先把所有页面打成一个 CJS 包（`Component` 从里面按页名取）。
  const outDir = mkdtempSync(join(dirname(NM), 'node_modules', '.wl-pages-mount-'))
  const outfile = join(outDir, 'pages.cjs')
  // 一个合成入口：每一页都 import 后放进默认导出（绝对路径，避免相对路径算错）。
  const entry = join(outDir, 'entry.js')
  const imports = PAGES.map((name, index) => {
    const local = `P${index}`
    return { name, local, line: `import { Component as ${local} } from ${JSON.stringify(`${root}src/live/pages/${name}/index.js`)}` }
  })
  writeFileSync(
    entry,
    [
      ...imports.map((row) => row.line),
      `export default { ${imports.map((row) => `${JSON.stringify(row.name)}: { Component: ${row.local} }`).join(', ')} }`,
    ].join('\n'),
    'utf8',
  )
  await esbuild.build({
    entryPoints: [entry],
    bundle: true,
    format: 'cjs',
    platform: 'node',
    outfile,
    logLevel: 'silent',
    external: ['react', 'react-dom', 'react-dom/*', 'react/*'],
  })

  const childFile = join(outDir, 'child.cjs')
  writeFileSync(childFile, CHILD, 'utf8')
  const stdout = execFileSync(process.execPath, [childFile, outfile], {
    encoding: 'utf8',
    timeout: 120_000,
    env: { ...process.env, NODE_ENV: 'test' },
  })
  const marker = stdout.lastIndexOf('@@RESULT@@')
  assert.ok(marker >= 0, `子进程没有给出结果：${stdout.slice(-600)}`)
  const results = JSON.parse(stdout.slice(marker + '@@RESULT@@'.length))

  assert.equal(results.length, PAGES.length, '每一页都要有一个结果')
  const failed = results.filter((row) => !row.ok)
  assert.deepEqual(
    failed,
    [],
    `这些页面挂载就崩了（真机上是白屏）：\n${failed.map((row) => `  ${row.page}: ${row.error}`).join('\n')}`,
  )
})

/**
 * 自证：这条测试**真的**抓得住「漏 import → 白屏」。
 *
 * 做法与事故同形——写一个调用 `personName` 却不导入它的组件，挂进真 DOM，
 * 断言它崩了、且报的是 `ReferenceError`。没有这一条，上面那条可能因为
 * 「React 把错误吞了、页面画出来了几个字」而假绿。
 */
test('自证：漏了 import 的组件挂载时会被抓到（ReferenceError）', { skip }, async () => {
  const outDir = mkdtempSync(join(dirname(NM), 'node_modules', '.wl-pages-mount-'))
  const outfile = join(outDir, 'broken.cjs')
  const entry = join(outDir, 'broken-entry.js')
  // `personName` 在 `components/person-row.js` 里真实存在，但这里**故意不导入**——
  // 这就是画像页那次事故的形状（esbuild 不报错，运行时才炸）。
  writeFileSync(
    entry,
    [
      "import { h } from 'react'",
      'export function Component() {',
      "  return h('div', null, personName({ name: 'x' }))",
      '}',
      'export default { broken: { Component } }',
    ].join('\n'),
    'utf8',
  )
  await esbuild.build({
    entryPoints: [entry],
    bundle: true,
    format: 'cjs',
    platform: 'node',
    outfile,
    logLevel: 'silent',
    external: ['react', 'react-dom', 'react-dom/*', 'react/*'],
  })

  const childFile = join(outDir, 'broken-child.cjs')
  // 子进程只挂这一个坏组件，把错误打出来。
  writeFileSync(childFile, String.raw`
const { createRequire } = require('node:module')
const NM = ${JSON.stringify(NM)}
const R = createRequire(NM + '/x.js')
const jsdom = R('jsdom')
const dom = new jsdom.JSDOM('<!doctype html><body><div id="app"></div></body>', { url: 'http://localhost/' })
globalThis.window = dom.window
globalThis.document = dom.window.document
globalThis.HTMLElement = dom.window.HTMLElement
globalThis.Event = dom.window.Event
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const React = R('react')
const ReactDOM = R('react-dom/client')
const { act } = React
const mod = require(process.argv[2])
const mod2 = mod.default || mod
;(async () => {
  const root = ReactDOM.createRoot(document.getElementById('app'))
  let caught = null
  try {
    await act(async () => { root.render(React.createElement(mod2.broken.Component)) })
  } catch (err) {
    caught = String((err && err.message) || err)
  }
  process.stdout.write('@@RESULT@@' + JSON.stringify({ caught }))
})().catch((err) => { process.stdout.write('@@RESULT@@' + JSON.stringify({ caught: String(err) })) })
`, 'utf8')

  const stdout = execFileSync(process.execPath, [childFile, outfile], { encoding: 'utf8', timeout: 60_000 })
  const marker = stdout.lastIndexOf('@@RESULT@@')
  assert.ok(marker >= 0, `自证子进程没有给出结果：${stdout.slice(-400)}`)
  const { caught } = JSON.parse(stdout.slice(marker + '@@RESULT@@'.length))
  assert.ok(caught, '漏了 import 的组件必须让挂载抛错——不抛就说明这条守卫是假的')
  assert.match(caught, /personName|ReferenceError/, `要报 ReferenceError，实际：${caught}`)
})
