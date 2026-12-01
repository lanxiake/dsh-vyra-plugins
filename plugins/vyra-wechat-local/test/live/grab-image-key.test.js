// 「抓图片密钥」那颗按钮的行为（用户第 2 条）。
//
// 用户：「朋友圈，看不到图片，显示未缓存，weflow 可以看到呢」。
// 真机查下来是 409 `env_not_ready` —— 微信图片是 AES 加密的，密钥只在微信进程内存里，
// 从没抓过（`~/.lumii/wechat-cache/image_key.json` 不存在）。
//
// 这条测试钉住三件事，每一件都是用户会直接感受到的：
//   1. 页面上**有**这颗按钮（不然用户只能去敲命令行）；
//   2. 点了真的调 `media.imageKey`，把当前账号带过去；
//   3. **`cached: false` 是说「没扫到」，不是「成功了」**——这是最要紧的一条：
//      侧车扫不到时也正常返回，如果页面把「请求没抛异常」当成成功，用户会以为
//      「已经好了」而图片还是白的。
//
// 跑法：node --test test/live/grab-image-key.test.js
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

/**
 * 子进程：真 jsdom + 真 React 挂朋友圈页，点「抓图片密钥」，记录发出的 RPC 与页面上的结果。
 *
 * `cached` 由 `process.argv[3]` 决定（'true' / 'false'），用来分别验证两种回报。
 */
const CHILD = String.raw`
const { createRequire } = require('node:module')
const NM = ${JSON.stringify(NM)}
const BUNDLE = process.argv[2]
const CACHED = process.argv[3] === 'true'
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

// —— RPC 桩：记录每一个 op，media.imageKey 按 CACHED 回话 ——
const ops = []
globalThis.fetch = async (url, init) => {
  let op = ''
  let args = {}
  try {
    const body = JSON.parse(init && init.body)
    op = body.op
    args = body.args || {}
  } catch {
    op = ''
  }
  ops.push({ op, args })
  let data = {}
  if (op === 'accounts') {
    data = { active: 'wxid_me', accounts: [{ wxid: 'wxid_me', running: true }], instances: 1, version_warning: '' }
  } else if (op === 'media.imageKey') {
    data = {
      cached: CACHED,
      account: args.account,
      // reason 决定页面给哪一条下一步（用户第 2 条：图片一直「未缓存」）。
      reason: CACHED ? 'ok' : 'no_image_viewed',
      detail: CACHED ? '图片密钥已经抓到了。' : '没扫到图片密钥。',
    }
  } else if (op === 'sns.timeline') {
    data = { posts: [], total: 0, cursor: null, hasMore: false }
  } else if (op === 'sns.usernames') {
    data = []
  }
  const body = { ok: true, data }
  return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) }
}

const Page = require(BUNDLE).Component

;(async () => {
  const container = document.getElementById('app')
  const root2 = ReactDOM.createRoot(container)
  const out = {}

  await act(async () => { root2.render(React.createElement(Page)) })
  for (let i = 0; i < 3; i += 1) {
    await act(async () => { await new Promise((r) => setTimeout(r, 40)) })
  }

  const button = container.querySelector('[data-action="grab-image-key"]')
  out.hasButton = !!button
  if (button) {
    out.label = button.textContent || ''
    await act(async () => { button.click() })
    for (let i = 0; i < 3; i += 1) {
      await act(async () => { await new Promise((r) => setTimeout(r, 40)) })
    }
  }

  out.calls = ops.filter((row) => row.op === 'media.imageKey')
  // 页面上的结果：成功/失败各有它自己的说法，都要能读出来。
  const notice = container.querySelector('[data-image-key]')
  out.notice = notice ? notice.textContent : null
  out.text = container.textContent || ''

  await act(async () => { root2.unmount() })
  process.stdout.write('@@RESULT@@' + JSON.stringify(out))
})().catch((err) => { process.stderr.write(String((err && err.stack) || err)); process.exit(1) })
`

async function run(cached) {
  const outDir = mkdtempSync(join(dirname(NM), 'node_modules', '.wl-grab-key-'))
  const bundleFile = join(outDir, 'sns.cjs')
  await esbuild.build({
    entryPoints: [join(root, 'src/live/pages/sns/index.js')],
    bundle: true,
    format: 'cjs',
    platform: 'node',
    outfile: bundleFile,
    logLevel: 'silent',
    external: ['react', 'react-dom', 'react-dom/*', 'react/*'],
  })
  const childFile = join(outDir, 'child.cjs')
  writeFileSync(childFile, CHILD, 'utf8')
  const stdout = execFileSync(process.execPath, [childFile, bundleFile, cached ? 'true' : 'false'], {
    encoding: 'utf8',
    timeout: 90_000,
  })
  const marker = stdout.lastIndexOf('@@RESULT@@')
  assert.ok(marker >= 0, `子进程没有给出结果：${stdout.slice(-500)}`)
  return JSON.parse(stdout.slice(marker + '@@RESULT@@'.length))
}

test('朋友圈页有「抓图片密钥」按钮，点了会用当前账号去抓', { skip }, async () => {
  const out = await run(false)
  assert.equal(out.hasButton, true, '页面上必须有这颗按钮（不然用户只能去敲命令行）')
  assert.match(out.label, /抓图片密钥/)
  assert.equal(out.calls.length, 1, '点一次发一次，不重复发')
  assert.equal(out.calls[0].args.account, 'wxid_me', '要带上当前账号（密钥是账号级的）')
})

test('侧车说没扫到时，页面必须说「没扫到」，并给出具体的下一步', { skip }, async () => {
  const out = await run(false)
  assert.ok(out.notice, '要有结果提示')
  // `reason: 'no_image_viewed'` → 页面要说「先在微信里点开一张图」，
  // 这比笼统的「再试一次」有用：用户得知道卡在哪一步。
  assert.match(out.notice, /点开一张/, `要给出具体下一步，实际：${out.notice}`)
  assert.doesNotMatch(out.notice, /抓到了|成功了/, '不许把「没扫到」说成成功')
})

test('侧车说抓到时，页面说「抓到了」', { skip }, async () => {
  const out = await run(true)
  assert.ok(out.notice, '要有结果提示')
  assert.match(out.notice, /抓到了/, `抓到时要说抓到了，实际：${out.notice}`)
})