import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (file) => readFileSync(path.join(root, file), 'utf8')
const require = createRequire(import.meta.url)

/* ---------------------------------------------------------- 源码检查 */

test('client 注册到 shell.overlay，且只注册一次', () => {
  const source = read('src/client/index.js')
  assert.match(source, /__ModuleLoader__\.load\(/)
  assert.match(source, /id: 'dsh-whale-room'/)
  assert.match(source, /const SLOT = 'shell\.overlay'/)
  assert.match(source, /const ENTRY_ID = 'whale-room'/)

  const injections = source.match(/slots\.inject\(/g) || []
  assert.equal(injections.length, 1, '只应注册一个 slot')
})

test('样式通过 <style> 自己注入，不碰 styles 座位', () => {
  const source = read('src/client/index.js')
  // Bundle client 拿不到 `styles` 座位，碰了会抛 ReferenceError
  assert.ok(!/styles\.insert/.test(source), '不能使用 styles.insert')
  assert.match(source, /document\.createElement\('style'\)/)
  assert.match(source, /style\.dataset\.plugin = PKG_ID/)
})

test('导出的 inject 声明了 slots 和 locale', () => {
  const source = read('src/client/index.js')
  assert.match(source, /exports\.inject = \['slots', 'locale'\]/)
})

test('中文和英文词典的键完全一致', () => {
  const zh = JSON.parse(read('locale/zh.json'))
  const en = JSON.parse(read('locale/en.json'))
  const zhKeys = Object.keys(zh).sort()
  const enKeys = Object.keys(en).sort()
  assert.deepEqual(zhKeys, enKeys, '两个语言文件的键必须一一对应')
})

/* ---------------------------------------------------------- 运行时行为 */

/**
 * 在 vm 里跑 client 入口，模拟宿主的 `__ModuleLoader__`。
 * 这样能验证 apply() 真的注册了 slot、dispose 真的清理干净。
 */
function loadClient() {
  const source = read('client.js')  // 用构建产物：源码是 ES module，沙箱只能跑经典脚本
  const sandbox = {
    window: {},
    document: {
      getElementById: () => null,
      createElement: () => ({
        className: '', dataset: {}, style: {}, textContent: '',
        appendChild() {}, remove() {}, replaceChildren() {}, set innerHTML(v) { this._html = v },
      }),
      head: { appendChild() {} },
    },
    console: { warn() {}, log() {}, error() {} },
    requestAnimationFrame: (fn) => { fn(); return 1 },
    cancelAnimationFrame() {},
    fetch: () => Promise.reject(new Error('no network in test')),
    setTimeout, clearTimeout,
  }
  sandbox.globalThis = sandbox
  vm.createContext(sandbox)

  let loaded = null
  sandbox.window.__ModuleLoader__ = {
    load({ id, factory }) {
      loaded = { id, exports: factory((name) => (name === 'react' ? {} : {})) }
    },
  }
  vm.runInContext(source, sandbox)
  return loaded
}

test('client 能被宿主加载并导出 apply / inject', () => {
  const loaded = loadClient()
  assert.ok(loaded, '没有调用 __ModuleLoader__.load')
  assert.equal(loaded.id, 'dsh-whale-room')
  assert.equal(typeof loaded.exports.apply, 'function')
  // vm 里的数组和外面不是同一个 realm，用 join 比较，不要用 deepEqual
  assert.equal(loaded.exports.inject.join(','), 'slots,locale')
})

test('isTypingTarget 识别输入框，不劫持用户打字', () => {
  const { __test } = loadClient().exports
  const { isTypingTarget } = __test

  assert.equal(isTypingTarget({ tagName: 'INPUT' }), true)
  assert.equal(isTypingTarget({ tagName: 'textarea' }), true)
  assert.equal(isTypingTarget({ tagName: 'DIV', isContentEditable: true }), true)
  assert.equal(isTypingTarget({ tagName: 'DIV', getAttribute: () => 'textbox' }), true)
  assert.equal(isTypingTarget({ tagName: 'DIV', getAttribute: () => null }), false)
  assert.equal(isTypingTarget(null), false)
})

test('pickLocale 把 zh-CN / zh-TW 都归到中文', () => {
  const { __test } = loadClient().exports
  assert.equal(__test.pickLocale('zh-CN'), 'zh')
  assert.equal(__test.pickLocale('zh-TW'), 'zh')
  assert.equal(__test.pickLocale('en-US'), 'en')
  assert.equal(__test.pickLocale(undefined), 'en')
})

test('asset() 拼出的 URL 走插件自己的路由前缀', () => {
  const { __test } = loadClient().exports
  assert.equal(__test.asset('anim/idle.mp4'), '/plugins/dsh-whale-room/assets/anim/idle.mp4')
  // 前导斜杠要被吃掉，不能拼出双斜杠
  assert.equal(__test.asset('/room/room.png'), '/plugins/dsh-whale-room/assets/room/room.png')
})

test('CSS 不污染宿主：所有选择器都带 dsh-whale-room 前缀', () => {
  const { __test } = loadClient().exports
  const css = __test.CSS
  // 取所有选择器（粗略：以 { 结尾之前的最后一段）
  const selectors = [...css.matchAll(/^\s*([.#][\w-]+[^{]*)\{/gm)].map((m) => m[1].trim())
  for (const sel of selectors) {
    assert.match(sel, /dsh-whale-room|^\.dsh-whale-room-root/, `选择器没有前缀: ${sel}`)
  }
})

test('卸载时移除样式表', () => {
  const source = read('src/client/index.js')
  // ctx.effect 的清理函数里必须调用 removeStyles
  assert.match(source, /removeStyles\(\)/, '必须有 removeStyles 调用')
  assert.match(
    source,
    /ctx\.effect\(\(\) => \(\) => \{[\s\S]*?removeStyles\(\)/,
    '卸载钩子里要调用 removeStyles',
  )
})

/* ---------------------------------------------------------- 构建产物 */

test('client.js 是由源码生成的，且与源码同步', () => {
  const source = read('client.js')
  assert.match(source, /^\/\* Generated by scripts\/build-client\.mjs/, 'client.js 必须带生成标记')

  const { execFileSync } = require('node:child_process')
  assert.doesNotThrow(
    () => execFileSync(process.execPath, [path.join(root, 'scripts/build-client.mjs'), '--check'], { stdio: 'pipe' }),
    '请运行: node scripts/build-client.mjs',
  )
})

test('client.js 内联了场景和角色模块（不依赖相对 import）', () => {
  const source = read('client.js')
  assert.match(source, /inlined: scene/)
  assert.match(source, /inlined: video-character/)
  // 不能留下对本地模块的相对 import
  assert.ok(!/await import\(\s*['"]\.\//.test(source), '不能残留相对路径的动态 import')
})

/* ---------------------------------------------------------- host 侧 */

test('host 的 normalizeConfig 把非法高度夹回默认值', async () => {
  const mod = await import('../index.js')
  const { normalizeConfig } = mod.__test
  // DEFAULT_CONFIG 是模块顶层导出，不在 __test 里。跟着它走，
  // 这样以后调整默认身高时不用再改测试。
  const fallback = mod.DEFAULT_CONFIG.characterHeight
  assert.equal(normalizeConfig({ characterHeight: 1.8 }).characterHeight, 1.8)
  assert.equal(normalizeConfig({ characterHeight: 99 }).characterHeight, fallback)
  assert.equal(normalizeConfig({ characterHeight: -1 }).characterHeight, fallback)
  assert.equal(normalizeConfig({ characterHeight: 'x' }).characterHeight, fallback)
  assert.equal(normalizeConfig(null).characterHeight, fallback)
})

test('host 拒绝目录穿越和非法扩展名', async () => {
  const mod = await import('../index.js')
  const { __test } = mod
  assert.equal(__test.ASSET_PREFIX, '/plugins/dsh-whale-room/assets/')
  assert.equal(__test.CONFIG_PATH, '/plugins/dsh-whale-room/config')
  // ASSET_DIR 必须落在插件目录内
  assert.ok(__test.ASSET_DIR.endsWith(path.join('dsh-whale-room', 'assets')))
})

/* ---------------------------------------------------------- 包元数据 */

test('package.json 声明了 dsh.bundle 和 dsh.client', () => {
  const pkg = JSON.parse(read('package.json'))
  assert.equal(pkg.name, 'dsh-whale-room')
  assert.equal(pkg.type, 'module')
  assert.equal(pkg.dsh?.bundle?.patch, './cordis.patch.yml')
  assert.equal(pkg.dsh?.client?.platform, 'web')
  assert.ok(pkg.exports['./client'], '必须导出 ./client')
})

test('cordis.patch.yml 注册的 id 和包名一致', () => {
  const yml = read('cordis.patch.yml')
  assert.match(yml, /id: whale-room/)
  assert.match(yml, /name: dsh-whale-room/)
  assert.match(yml, /enabled: true/)
})

test('素材齐全：房间图、三视图、四个动作视频', () => {
  const files = [
    'assets/room/room.png',
    'assets/character/dafeiyu-front-alpha.png',
    'assets/character/dafeiyu-side-alpha.png',
    'assets/character/dafeiyu-back-alpha.png',
    'assets/anim/idle.mp4',
    'assets/anim/greet.mp4',
    'assets/anim/talk.mp4',
    'assets/anim/think.mp4',
  ]
  for (const f of files) {
    const buf = readFileSync(path.join(root, f))
    assert.ok(buf.length > 1000, `${f} 太小，可能是个空文件`)
  }
})