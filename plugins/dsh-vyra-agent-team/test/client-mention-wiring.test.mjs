import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

/**
 * `@` agent 类目的**装配链路**用例（用户 2026-12-07 第 1 条）。
 *
 * ## 为什么这个文件必须存在
 *
 * 第一版我做成了自己的浮层（`conversation.input.overlay`），判定用例全绿、链路也"通"，
 * 但用户实测「输入 @ 只看到文件与文件夹和对话的列表，没有看到 agent 分类的列表数据」。
 *
 * 原因：宿主的 `@` **本来就是** `inputTriggers` 那套系统，我那一层只是在旁边多画了一个
 * 从来没被触发的浮层。**只有从 bundle 的 `apply()` 走一遍、断言"它真的调了
 * registerSource"**，才能抓住这一类"注册位置根本不对"的错误。
 */

const ROOT = new URL('../', import.meta.url)
const bundleSource = readFileSync(new URL('client.js', ROOT), 'utf8')

const h = (type, props, children) => ({
  type,
  props: { ...(props ?? {}), children: children === undefined ? [] : (Array.isArray(children) ? children : [children]) },
})

function createReactStub() {
  return {
    createElement: h,
    useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
    useMemo: (factory) => factory(),
    useEffect: () => {},
    useRef: (initial) => ({ current: initial }),
  }
}

/**
 * 最小宿主 ctx。
 *
 * `@` 的注册走 **`ctx.inject(['inputTriggers'], cb)`**（cordis 的可选服务作用域）——
 * 不是 `ctx.get`，也不是写进 `inject` 数组。前两种写法在真机上都错了：
 *
 * | 写法 | 真机结果 |
 * |---|---|
 * | `ctx.get(...)` 判 undefined | 静默跳过：@ 永远没有 agent，日志也没有 |
 * | `inject: [..., 'inputTriggers']` | 服务不可用时**整个插件 pending**，面板一起消失 |
 *
 * 所以这里的 stub 必须实现 `inject`，且**只在服务存在时**调 callback —— 与 cordis 同语义。
 *
 * @param {object} [options]
 * @param {boolean} [options.withTriggers] - 是否提供 inputTriggers（默认 true）
 */
function createHostCtx({ withTriggers = true } = {}) {
  const registrations = []
  const dictionaries = new Map()
  const sources = []
  const logs = []
  const widget = {
    registerSource(source) {
      sources.push(source)
      return () => {
        const at = sources.indexOf(source)
        if (at >= 0) sources.splice(at, 1)
      }
    },
  }
  const resolve = (name) => {
    if (name === 'log') return { info: (line) => logs.push(String(line)), warn: (line) => logs.push(String(line)) }
    if (name === 'inputTriggers') return withTriggers === true ? widget : undefined
    return undefined
  }
  const base = {
    slots: {
      inject(name, callback) {
        callback()
        return () => {}
      },
      register(descriptor, component) {
        registrations.push({ descriptor, component })
        return () => {}
      },
    },
    locale: {
      getSnapshot: () => ({ active: 'zh', locales: [], revision: 0 }),
      subscribe: () => () => {},
      bind: () => (key) => dictionaries.get('dsh-vyra-agent-team')?.zh?.[key] ?? key,
      register: (ns, tables) => {
        dictionaries.set(ns, tables)
        return () => dictionaries.delete(ns)
      },
    },
    layout: { selectPanel: () => {} },
    effect: (execute) => {
      const dispose = execute()
      return () => {
        if (typeof dispose === 'function') dispose()
      }
    },
    get: resolve,
    /**
     * cordis 的可选服务作用域：依赖都在 → 建作用域并调 callback；缺任何一个 → **不调**。
     * 返回值是卸载函数（cordis 会把它当 effect 的 dispose）。
     */
    inject(deps, callback) {
      if (!Array.isArray(deps)) throw new Error('inject(deps, cb) expected')
      const missing = deps.filter((name) => resolve(name) === undefined)
      if (missing.length > 0) return () => {}
      const scoped = Object.create(base)
      for (const name of deps) scoped[name] = resolve(name)
      scoped.get = resolve
      const dispose = callback(scoped)
      return () => {
        if (typeof dispose === 'function') dispose()
      }
    },
    log: (line) => logs.push(String(line)),
    warn: (line) => logs.push(String(line)),
  }
  return { ctx: base, registrations, sources, logs }
}

function loadApply() {
  let registered = null
  const sandbox = {
    window: {
      __DSH_TEAM_CLIENT__: undefined,
      __ModuleLoader__: {
        load(entry) {
          registered = entry
        },
      },
    },
    document: undefined,
    console,
    fetch: () => Promise.resolve({ ok: false, status: 0, json: () => Promise.resolve({}) }),
  }
  sandbox.globalThis = sandbox
  vm.createContext(sandbox)
  vm.runInContext(bundleSource, sandbox, { filename: 'client.js' })
  assert.ok(registered !== null, 'bundle 调用了 __ModuleLoader__.load(...)')
  return registered.factory((name) => {
    if (name === 'react') return createReactStub()
    throw new Error('unexpected require(' + name + ')')
  })
}

test('★ 装配：apply() 真的调了 inputTriggers.registerSource（这是上一版缺失的一步）', () => {
  const index = loadApply()
  const host = createHostCtx()
  index.apply(host.ctx, createReactStub())

  assert.equal(host.sources.length, 1, '★ 必须注册一个 @ source —— 不注册就永远不会出现在菜单里')
  const source = host.sources[0]
  assert.equal(source.trigger, '@', '★ 挂在 @ 上（不是 /）')
  assert.equal(source.name, 'agent', '★ 组名 agent（与宿主的 reference 组区分）')
  assert.equal(typeof source.candidates, 'function', '宿主会问候选')
  assert.equal(typeof source.onPick, 'function', '宿主会把选中交回来')
})

test('★ 候选：宿主问什么就回什么形状（name 必填，onPick 能插引用）', async () => {
  const index = loadApply()
  const host = createHostCtx()
  index.apply(host.ctx, createReactStub())
  const source = host.sources[0]

  // 没有快照（Node 里没有 fetch）→ 空数组，**不抛**。
  // ⚠️ 用 `.length` 而不是 `deepEqual([])`：bundle 跑在 `vm` 沙箱里，它的 `Array` 是**另一个
  //    realm 的构造函数**，`deepEqual` 会判不相等（报错信息是 "actual: [] expected: []"，
  //    看起来像断言写错了）。
  const empty = await source.candidates({}, { query: '' })
  assert.equal(Array.isArray(empty), true, '要回数组')
  assert.equal(empty.length, 0, '★ 没有团队时回空数组，不能抛 —— 抛错会染红整次 @ 菜单')

  // 选中路径：给一个手搓的 pick，确认返回 insert 而不是 text。
  const outcome = source.onPick({ candidate: { name: '架构师', value: 'b_arch' } })
  assert.ok(outcome?.insert !== undefined, '★ 必须返回 insert（引用 chip）')
  assert.equal(outcome.insert.label, '@架构师')
})

test('★ 候选必须**自己取数据**，不能等团队面板的轮询（第四个坑）', () => {
  // 上一版读 `sourceOf().state().snap` —— 那是**面板自己轮询**的快照。
  // 用户在普通会话里打 @ 时面板没打开、轮询没启动，那份快照永远是空的
  // → candidates 回 [] → 宿主不渲染这一组 → 症状与"没注册"完全一样。
  //
  // 这条用例钉住"它自己去调 op"，而不是读别人的状态。
  const src = readFileSync(new URL('lib/client/index.js', ROOT), 'utf8')
  assert.match(src, /const collectBots = async \(\)/u, '★ 必须有自己取数据的 collectBots')
  assert.match(src, /client\.call\('list-teams'/u, '★ 自己调 list-teams')
  assert.match(src, /client\.call\('snapshot'/u, '★ 自己调 snapshot')
  // candidates 不能再读面板那份快照。
  const candidatesBlock = /async candidates\(_session, req\) \{[\s\S]*?\n      \},/u.exec(src)
  assert.ok(candidatesBlock !== null, '找得到 candidates 实现')
  assert.doesNotMatch(candidatesBlock[0], /sourceOf\(\)\.state\(\)/u, '★ candidates 不该读面板的 state')
  assert.match(candidatesBlock[0], /collectBots\(\)/u, '★ 应该走 collectBots')
})

test('★ 候选带宽缓存与在途去重（每次按键都算，不能每个字符打一轮 op）', () => {
  const src = readFileSync(new URL('lib/client/index.js', ROOT), 'utf8')
  assert.match(src, /MENTION_CACHE_MS/u, '★ 要有缓存窗口')
  assert.match(src, /mentionBotsInFlight/u, '★ 要有在途去重（连打三个字只发一轮）')
})

test('★ 候选对畸形 req 不抛（宿主可能给 undefined）', async () => {
  const index = loadApply()
  const host = createHostCtx()
  index.apply(host.ctx, createReactStub())
  const source = host.sources[0]
  for (const req of [undefined, null, {}, { query: 42 }]) {
    await assert.doesNotReject(() => source.candidates({}, req), `req=${JSON.stringify(req)}`)
  }
})

test('★ 宿主没有 inputTriggers → 面板照常装，只是少了 @ 那一组（不抛、不静默）', () => {
  const index = loadApply()
  const host = createHostCtx({ withTriggers: false })
  assert.doesNotThrow(() => index.apply(host.ctx, createReactStub()), '★ 可选作用域缺依赖时不该影响插件')
  assert.equal(host.sources.length, 0, '没有服务就注册不了')
  // 面板必须照常挂上 —— 这正是"不能写进 inject 数组"的理由。
  assert.equal(host.registrations.filter((item) => item.descriptor.name === 'main').length, 1, '★ 主面板仍然在')
  assert.equal(host.registrations.filter((item) => item.descriptor.name === 'sidebar.panellist').length, 1, '侧栏仍然在')
})

test('★ 注册成功后留一条 info 日志（用户第 2 条：要能排查）', () => {
  const index = loadApply()
  const host = createHostCtx()
  index.apply(host.ctx, createReactStub())
  assert.equal(host.logs.some((line) => /@ agent 类目已注册/u.test(line)), true)
})

test('★ 卸载时会撤掉注册（这条 effect 的 dispose 真的接到了 registerSource 上）', () => {
  const index = loadApply()
  const host = createHostCtx()
  // 收集 effect 的 disposer（模拟宿主卸载插件时的行为）。
  const disposers = []
  const realEffect = host.ctx.effect
  host.ctx.effect = (execute) => {
    const dispose = realEffect(execute)
    disposers.push(dispose)
    return dispose
  }
  index.apply(host.ctx, createReactStub())
  assert.equal(host.sources.length, 1)
  for (const dispose of disposers) dispose()
  assert.equal(host.sources.length, 0, '★ 卸载后 source 要撤掉，否则重装会出现两组同名 source（宿主会 throw）')
})

test('★★ 注册的 source 上必须带 codec（缺了它用户一发送就报 no serializer）', () => {
  const index = loadApply()
  const host = createHostCtx()
  index.apply(host.ctx, createReactStub())
  const source = host.sources[0]

  assert.ok(source.codec !== undefined, '★ 这个字段就是 `shift+发送` 时被查的东西')
  assert.equal(typeof source.codec.clipboardText, 'function')
  assert.equal(typeof source.codec.serialize, 'function')

  // ★ 而且 `insert.source` 必须等于 `source.name` —— 宿主的 `serializeReference`
  //   按 `s.name === source` 反查 owner；名字对不上就找不到 codec、发送被拒。
  const outcome = source.onPick({ candidate: { name: '架构师', value: 'b_arch' } })
  assert.equal(outcome.insert.source, source.name, '★ 两套名字必然对不上的老 bug 就在这里')
})

test('★★ 端到端：pick 之后 codec.serialize 能给出 @名字（不是 @agentId）', async () => {
  const index = loadApply()
  const host = createHostCtx()
  index.apply(host.ctx, createReactStub())
  const source = host.sources[0]

  const outcome = source.onPick({ candidate: { name: '审核', value: 'b_qa' } })
  const serialized = await source.codec.serialize(outcome.insert.ref, new AbortController().signal)
  assert.equal(serialized, '@审核', '★ 发给模型的应该是人看得懂的名字')
})

test('★ 源码：组名与 trigger 是常量，不是散落的字面量', () => {
  const src = readFileSync(new URL('lib/client/mention-source.js', ROOT), 'utf8')
  assert.match(src, /name: 'agent'/u, '组名写在一处')
  assert.match(src, /trigger: '@'/u, 'trigger 写在一处')
  // 引用 source 必须由组名派生，不能另写一份字面量。
  assert.match(src, /export const MENTION_REF_SOURCE = MENTION_SOURCE\.name/u, '★ 只有一处真相')
})
