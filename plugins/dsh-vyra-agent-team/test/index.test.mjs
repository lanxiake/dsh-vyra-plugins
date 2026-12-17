/**
 * 宿主入口装配（Task 18）的测试。
 *
 * ## 纪律
 *
 * 1. **每条用例自己的超时**（`{ timeout: 5000 }`）：一条挂起必须在 5 秒内指名报红。
 * 2. **只有宿主那一侧是替身**：`ctx` 是 stub（`on` / `effect` / `inject` / `get` / `logger`），
 *    `setInterval` 是手摇的替身；名册、锁、账本、调度器、群逻辑、路由**全是真的**（真临时
 *    目录、真 SQLite、真 `withTeamLock`、真 `acquire`）。只有 `onIdleEdge` 是替身 —— 它是
 *    Task 15 测过的东西，这里要断言的是"装配层按什么顺序、按什么条件调它"。
 * 3. **每条用例结束时卸载**（调 `ctx.effect` 注册的 disposer），并把锁与临时目录收干净。
 *
 * ## 为什么 `onIdleEdge` 是替身，而 `kickAgent` 不是
 *
 * 真 `createGroup(rt)` 在"手上的活还没结算"时回 `busy`，于是永远走不到 `kick` 分支 —— 那
 * 就测不到"先补 work 再 kick"这条顺序。所以这一层：`rt.group` 被换成**记录调用**的替身
 * （它在真模块里的角色就是 `createGroup` 的返回值，同形：`(teamId, agentId) => Promise<{action}>`），
 * 而 `rt.scheduler.kickAgent` 是**真** `createScheduler` 的实例，被包一层记录调用。
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'

import { __ledgerFallbackStats, __openLedgers, apply, inject, name, resolveDataRoot, resolveSelfPid } from '../index.js'
import { __isAlive, acquire, isHeld, lockPath, release } from '../lib/state/lock.js'
import { listBots } from '../lib/bot/store.js'
import { __addAgent, __addTask, emptyTeam, mutateTeam, readTeam, writeTeam } from '../lib/state/team.js'

const TIMEOUT_MS = 5000

const TEAM = 't_00000001'
const LEAD = 'a_00000001'
const ALICE = 'a_00000002'
const SESSION_LEAD = 's_lead_0001'
const SESSION_ALICE = 's_alice_0001'

/**
 * 本文件里"手摇的宿主进程 pid"。
 *
 * 真实宿主里一个窗口就是一个进程，`process.pid` 天然唯一。但这个文件会在**同一个 Node 进程**
 * 里起好几次 `apply()`（每条用例一次），如果都用 `process.pid`，"两个窗口抢锁"这件事就没法
 * 造出来 —— 两边写进锁文件的 pid 一模一样，`acquire()` 会把对方认成自己。
 *
 * 所以这里用一个**活着的真实 pid**（`process.ppid`：跑测试的 pgrep，一定活着）作为每个
 * "窗口"的 pid，同时给 `lock.js` 的 `__pid` / `isHeld(root, pid)` 测试接缝显式传值 ——
 * 判据没变（"锁里写着本窗口的 pid"），只是"本窗口是谁"由用例指定。生产路径不传这两个
 * 配置键，行为就是 `process.pid`。
 */
const seedPid = process.ppid

/**
 * 时钟。默认走**真实**时间：`rt.locate` 的会话索引按 `rt.now()` 过期（2 秒），如果整个
 * 文件共用一个冻结的 `now()`，第一个用例建好的索引会永远"新鲜"，于是后来新增的会话在
 * 2 秒内查不到（`locate` 回 null、闲置边被当成"不是本团队的"）。真时间下 2 秒的 TTL
 * 不会在一条用例里过期（每条 < 1s），而不同用例之间隔得够久。
 */
let __now = () => Date.now()

/**
 * 种子阶段与 `boot` 之间共享的"写权身份"。
 *
 * `seedTeam` 要在 `boot` **之前**写名册，而写权（锁文件里的 pid）必须与之后 `apply()` 用的
 * pid 一致：`acquire()` 写的是 `__pid`，`writeTeam` 的门禁读的是 `isHeld(root, pid)`，两边
 * 是**一个**数。所以这里先按"缺省配置"拿一次写权；`boot()` 再用同一个 pid 抢一次（同一个
 * pid 抢自己持有的锁 = 可写，`lock.js` 的既有语义）。
 */

// ---------------------------------------------------------------------------
// 临时目录
// ---------------------------------------------------------------------------

const dirs = []
/** 本文件里所有 `apply()` 的卸载钩子：`after` 里统一调一次（用例已经调过的是幂等的）。 */
const disposers = []

async function tempRoot() {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-vyra-agent-team-index-'))
  dirs.push(dir)
  return dir
}

after(async () => {
  for (const dispose of disposers) {
    try {
      await dispose()
    } catch {
      // 已经卸载过了。
    }
  }
  // 本文件可能在同一进程里用别的 pid 抢过锁（锁恢复用例）：交还它们，别留给下一个文件。
  for (const dir of dirs) {
    for (const pid of [seedPid, seedPid + 1]) {
      try {
        await release(dir, { __pid: pid })
      } catch {
        // 没有锁文件。
      }
    }
  }
  const removed = []
  for (const dir of dirs) removed.push(rm(dir, { recursive: true, force: true }))
  // Windows 上 SQLite 的 WAL 句柄偶尔晚一拍才释放：删不掉不让整个文件报 EBUSY。
  await Promise.allSettled(removed)
})

/**
 * 让出一条异步链跑完。
 *
 * 闲置边那条链是 `locate`（读一次名册 + 一次 `await`）→ `onIdleEdge`（真 `createGroup` 的
 * 回调里还有几次 `readTeam`/`mentions`）→ `kickAgent`。`setImmediate` 只让出"当前这一轮
 * 微任务"之后的宏任务 —— 链上每一步 `await` 都会再产生新的微任务，所以固定几次 `setImmediate`
 * 不够稳。
 *
 * 这里在**事件循环的 check 阶段**等：一轮 `setImmediate` 之后立刻落到一个 `setTimeout(0)`，
 * 那个定时器要排在**当下所有已排队的 nextTick/微任务**之后才可能触发；反复几轮，链走完了
 * 就停。仍然是"等已排队的活做完"，不是靠 `sleep` 赌一个时长。
 */
async function flush() {
  // 轮数不是随便给的：链上有真实的 `fs` / SQLite 往返，而 `node --test` 会把多个测试文件
  // 并发跑，磁盘延迟可以被拉到远超过 5 轮（实测：全套一起跑时这里偶发"边还没走完"）。
  // 仍然只是"让出事件循环"，不是 `sleep` 一个固定时长。
  for (let i = 0; i < 40; i += 1) {
    await new Promise((resolve) => setImmediate(resolve))
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
}

/**
 * 让出一个真实的存活 pid（用 Node 自己起一个短命子进程拿它的号）。
 *
 * **在种子阶段就取**：那个子进程退出后，它的 pid 在几十毫秒内不会被 Windows 复用，
 * 所以"一个已退出的进程"这个状态是稳定的 —— 而 `seedTeam` 先拿到它、后面才写锁，
 * 顺序反了（先写锁、后等子进程退）就会遇到"子进程还活着"的竞态。
 *
 * Windows 上退出码可能不是 0（`spawnSync` 的 `EINVAL` 之类），这里只关心 pid。
 *
 * **fix round 2：加一步确定化。** 审查者提出过一个假说 —— "Windows 上刚退出的 pid 在一段
 * 时间里仍被 `process.kill(pid, 0)` 判活，于是 `__isAlive` 偶发返回 true"。本机实测**证伪**
 * 了它（`spawnSync` 与 `spawn('exit')` 各 200 次、同一死 pid 连问 5000 次、300 个死 pid 全部
 * ESRCH；见报告的 fix round 2），但"是死pid"这个**前提**不该靠一次运气，所以：
 *
 * 1. 子进程退出后**采样到 `__isAlive` 为 false 为止**（最多 1 s），采样不到就**就前提失败**
 *    报错 —— 不会把一个"可能还活着"的 pid 当成"已退出"传给用例；
 * 2. 这个前提在返回值里**带上证据**（`{ pid, probes }`），断言消息里能看见"问了 N 次才确认死"；
 * 3. 另有 `unusedPid()` 作对照：一个**从不曾是任何进程**的高号（`process.kill` 必 ESRCH），
 *    用于"对方退出"这一步的**确定死**输入，不依赖任何进程生命周期。
 *
 * @returns {{ pid: number, probes: number }}
 */
function deadPid() {
  const child = spawnSync(process.execPath, ['-e', 'process.exit(0)'], { stdio: 'ignore', timeout: 5000 })
  assert.equal(typeof child.pid, 'number', '拿不到子进程的 pid')
  const started = Date.now()
  let probes = 0
  while (__isAlive(child.pid) && Date.now() - started < 1000) {
    probes += 1
    // 忙等 → 小睡：这里是在"等操作系统回收"，不是在等被测代码。
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5)
  }
  assert.equal(__isAlive(child.pid), false, `子进程 ${child.pid} 退出后 1 s 仍被判为存活（前提失败，不是产品缺陷）`)
  return { pid: child.pid, probes }
}

/**
 * 一个**从不曾是任何进程**的 pid：高号段（`2^30` 上下），`process.kill(pid, 0)` 必 ESRCH。
 *
 * 用它当"对方已经退出"的输入，完全不依赖"子进程刚退出"这个时间窗 —— 这条路径上没有
 * "还可能活着"的可能。若某台机器上这个号真的被分配了，`kill` 会成功，函数会**换号重找**
 * 并在返回值里记下找了几次（不会静默用一个活进程当死进程）。
 *
 * @returns {{ pid: number, tries: number }}
 */
function unusedPid() {
  let candidate = 2 ** 30
  for (let tries = 1; tries <= 64; tries += 1) {
    if (!__isAlive(candidate)) return { pid: candidate, tries }
    candidate += 17_777
  }
  throw new Error('unusedPid：连找 64 个高号 pid 都被占用，这台机器不正常')
}

/**
 * 落一份真团队（两个成员、都已有会话）。
 *
 * 写之前先拿写权：`writeTeam` 的写入门禁读的是 `state/lock.js` 的 `isHeld`，而这个文件里
 * 的锁恢复用例会**在同一个进程里**换着 pid 抢锁（见 §5）。种子阶段拿的是"本文件默认那个
 * pid"（`seedPid`），与 `boot` 的缺省配置一致：`acquire({ __pid })` 与 `isHeld(root, pid)`
 * 用的是**同一个** pid。
 * @param {string} root
 * @param {{ withSessions?: boolean, setup?: (team: object) => void }} [options]
 */
async function seedTeam(root, { withSessions = true, setup } = {}) {
  // `writeTeam` 的写入门禁是 `isHeld(root, process.pid)`（`state/team.js` 不接 `__pid`）。
  // 所以种子阶段必须让 `process.pid` 这个名字持有锁 —— 它抢不到（别的用例在同一个进程里
  // 用 `seedPid` 抢过）时，先让那个持有者交还。
  await claimAs(root, process.pid)
  const team = emptyTeam({ id: TEAM, name: '重构前端', leadId: LEAD, workspaceId: 'ws_main', createdAt: 1_733_011_200_000 })
  team.phase = 'running'
  assert.equal(__addAgent(team, { id: LEAD, name: 'Lead', role: '队长', isLead: true, persona: '你是队长。' }).ok, true)
  assert.equal(__addAgent(team, { id: ALICE, name: 'Alice', persona: '你是 Alice。' }).ok, true)
  if (withSessions) {
    team.agents[LEAD].sessionId = SESSION_LEAD
    team.agents[ALICE].sessionId = SESSION_ALICE
  }
  if (typeof setup === 'function') setup(team)
  await writeTeam(root, TEAM, team)
  return team
}

/** 以 `pid` 的身份拿到 `root` 的写权；被别的 pid 占着就先让那个（本文件自己的）交还。 */
async function claimAs(root, pid) {
  let held = await acquire(root, { jitter: 0, __pid: pid })
  if (held.readOnly === true) {
    // 本文件在同一个进程里换着 pid 抢锁（锁恢复用例）。交还 `seedPid` 名下那把再抢一次。
    await release(root, { __pid: seedPid })
    held = await acquire(root, { jitter: 0, __pid: pid })
  }
  assert.equal(held.readOnly, false, `前置：要以 pid ${pid} 拿到写权（${held.reason ?? ''}）`)
  assert.equal(JSON.parse(await readFile(lockPath(root), 'utf8')).pid, pid, `锁文件里应写着 ${pid}`)
  assert.equal(await isHeld(root, pid), true, `isHeld(root, ${pid}) 应该为 true`)
}

/** 在这份名册上加一条任务（真 `__addTask`）。 */
async function addTask(root, spec) {
  let id
  await mutateTeam(root, TEAM, (team) => {
    const added = __addTask(team, spec)
    assert.equal(added.ok, true, `__addTask 失败：${JSON.stringify(added)}`)
    id = added.task.id
  })
  return id
}

// ---------------------------------------------------------------------------
// stub ctx / 手摇定时器
// ---------------------------------------------------------------------------

/**
 * 一个 Cordis ctx 的最小替身。
 *
 * - `on(name, handler)` 记下来并返回一个解绑函数（用例据此断言"卸载后监听真的没了"）。
 * - `effect(fn, label)` **立即**调用 `fn`，把它的 disposer 存起来（真 Cordis 在 apply 返回
 *   之后调，但 effect 唯一依赖的是"之后有人调它"，时机不影响断言）。
 * - `inject(names, fn)` 立即用 `this` 调 `fn`（`registerRoutes` 的写法）。
 * @param {{ services?: Record<string, unknown> }} [options]
 */
function makeCtx({ services = {} } = {}) {
  const listeners = new Map()
  const effects = []
  const injected = []
  const logs = { warn: [], info: [] }
  const ctx = {
    services,
    listeners,
    effects,
    injected,
    logs,
    on(event, handler) {
      const set = listeners.get(event) ?? new Set()
      set.add(handler)
      listeners.set(event, set)
      return () => {
        set.delete(handler)
      }
    },
    emit(event, ...args) {
      // 真实 Cordis 把**全部实参**交给监听者（`session/event` 就是 `(session, event)`）；
      // 只传第一个会让"按两参数写的监听"永远丢第二个 —— 那正是 2026-12-04 的 bug。
      for (const handler of [...(listeners.get(event) ?? [])]) handler(...args)
      return (listeners.get(event) ?? new Set()).size
    },
    effect(fn, label) {
      const dispose = fn()
      effects.push({ dispose, label })
      return dispose
    },
    async disposeAll() {
      const out = []
      while (effects.length > 0) {
        const entry = effects.pop()
        // disposer 可能**返回一个 Promise**（入口的卸载窗口是"有界等待在途边之后再关账本"，
        // fix round 1 / I-3）。`await` 一个非 Promise 是空操作，所以一层 `await` 就够；
        // 宿主不 await 它也没关系 —— 用例等它，才测得到"卸载真的做完了"。
        out.push(await entry.dispose?.())
      }
      return out
    },
    inject(names, fn) {
      injected.push(names)
      // 与真 Cordis 一致：`inject` 只把"本 ctx 的某个切片"交出来，切片上**有**这些服务
      // （`ctx.webServer` 等），以及 `effect` / `get`。没有 `webServer` 时（服务还没起来）
      // 本替身**不调** `fn` —— 那正是 `ctx.inject` 的语义（服务出现时再调）。
      const owner = {
        effect: ctx.effect,
        get: ctx.get,
        logger: ctx.logger,
        services,
      }
      for (const serviceName of names) {
        if (services[serviceName] !== undefined) owner[serviceName] = services[serviceName]
      }
      if (names.every((serviceName) => services[serviceName] !== undefined)) fn(owner)
    },
    get(serviceName) {
      return services[serviceName]
    },
    logger: {
      info: (message) => logs.info.push(String(message)),
      warn: (message) => logs.warn.push(String(message)),
    },
    sessions: { flush: async () => undefined },
  }
  return ctx
}

/**
 * 活体注册表的替身（与 `scheduler.test.mjs` 的 `fakeAgents` 同形）：会话登记为 `idle`。
 *
 * **任何**被问到的会话都答 `idle`，不是只认种子里那两条：真宿主的 `AgentRegistry` 里
 * 一条 `agent/status` idle 边到达时，它自己的 Agent **一定**在表里（边就是从它身上发的）。
 * 只认固定两条的话，用例在"另一条用例留下的闲置边略晚到达"时会拿到 `absent` →
 * `mayWake` 答 false → 那次真群逻辑的判忙就看见了另一条 work，判决随执行顺序漂移。
 * 这个替身不做判定，只回答"这条会话现在是什么状态"。
 */
function makeLiveAgents() {
  return {
    get(sessionId) {
      return typeof sessionId === 'string' && sessionId !== '' ? { id: sessionId, status: 'idle' } : undefined
    },
  }
}

/**
 * `webServer` 的替身：`register(route)` 记下路由并返回解绑函数（`registerRoutes` 用它）。
 * @returns {{ routes: Array<object>, disposed: number, register(route: object): () => void }}
 */
function makeWebServer() {
  const server = {
    routes: [],
    disposed: 0,
    register(route) {
      server.routes.push(route)
      let off = false
      return () => {
        if (off) return
        off = true
        server.disposed += 1
      }
    },
  }
  return server
}

/**
 * 手摇定时器：`config.setInterval` 的替身。`tick()` 让它跑一次，`stop()` 记下被清掉了。
 */
function makeTimer() {
  let callback = null
  let cleared = false
  const handle = {
    unref() {
      return handle
    },
    clear() {
      cleared = true
      callback = null
    },
  }
  return {
    /** 传进 `config.setInterval` 的那个函数。 */
    setInterval(fn) {
      callback = fn
      cleared = false
      return handle
    },
    get cleared() {
      return cleared
    },
    async tick() {
      // 真 `setInterval` 的回调**不**是 async 的；这里也返回 undefined，让调用方自己 flush。
      callback?.()
    },
  }
}

/**
 * 起一个真的装配。
 *
 * @param {object} [options]
 * @param {string} [options.root]
 * @param {Record<string, unknown>} [options.services]
 * @param {(rt: object, root: string) => Promise<void> | void} [options.before] - 装配前对数据目录做的事
 */
async function boot({ root: given, services = {}, before, config = {} } = {}) {
  const root = given ?? (await tempRoot())
  if (typeof before === 'function') await before(root)
  const full = {
    webServer: makeWebServer(),
    // 活体注册表：会话登记为 `idle`（与 scheduler.test.mjs 的替身同形）。缺它时 `mayWake`
    // 归成 `no-service`（不派），那是"降级"用例专门测的东西，不是缺省。
    agents: makeLiveAgents(),
    ...services,
  }
  const ctx = makeCtx({ services: full })
  const timer = makeTimer()
  const defaults = {
    dataRoot: root,
    // `__now` 是一个**函数**（文件级可变，用来推时间），所以这里要调用它。
    // 第一版写成 `() => __now`（漏了括号）：`config.now()` 返回的是函数本身，
    // 时间戳比较一律 `NaN`，心跳永远判"到期"—— 岗位心跳的时间闸整个失效。
    ...(typeof config.now === 'function' ? {} : { now: () => __now() }),
    setInterval: timer.setInterval,
    acquireOptions: { jitter: 0 },
    // **关掉**会话索引的快路径：本文件的尺子是"边到了就发生了什么"，不是性能。开着它的话，
    // 2 秒内物化出来的会话会被一份旧名册挡在 `locate` 外面（那在真机上也不会发生 ——
    // 真机的时间流逝是真的），用例就变成在赌时序。`SESSION_INDEX_TTL_MS = 0` 让每条边都
    // 现读一次名册，语义与真机等价、时间无关。
    sessionIndexTtlMs: 0,
  }
  // **`config` 覆盖缺省**：要测缓存语义（生产缺省 TTL）的用例传 `sessionIndexTtlMs`。
  const rt = apply(ctx, { ...defaults, ...config })
  // 用例自己会卸载；漏掉一条也不会把账本句柄漏到进程外（`after` 兜底）。
  disposers.push(() => ctx.disposeAll())
  // 启动时的那次 acquire 是"本窗口"（缺省 `process.pid`）的身份；种子阶段的 `writeTeam`
  // 门禁要的也是它 —— 等它落定再返回，否则第一条 seed 会撞上"另一个 DSH 窗口持有写权"。
  await (rt.writeState().readOnly === true ? rt.acquire().catch(() => undefined) : Promise.resolve())
  await flush()
  return { ctx, rt, root, timer }
}

/** 把一个成员的会话 app-idle 事件打进 ctx。 */
const idleEdge = (sessionId) => ({ agent: { id: sessionId }, status: 'idle' })

/**
 * 等一个条件成立（每轮让出一次事件循环，最多 40 轮）。**不是** sleep：只是把"链走完了"
 * 这件事变成可观察的（链上每一步都要读盘，轮数比链长多得多）。
 * @param {() => boolean} predicate
 */
async function waitFor(predicate) {
  // 谓词**可以是异步的**（读 `bots/` 要 await）。同步谓词照旧工作：
  // `await` 一个布尔是合法的，代价是每条多一次微任务。
  for (let i = 0; i < 40 && !(await predicate()); i += 1) await flush()
  return await predicate()
}

/**
 * 等 `rt.writeState().readOnly === false`，最多 `ms` 毫秒（每 20 ms 看一次）。
 *
 * **为什么这条等待不算掩盖问题**（fix round 2）：
 *
 * - 被测的保证是"**定时器这一拍会发起一次重试并接管**"，不是"它在 5 个宏任务之内完成"。
 *   `acquire` 是异步的（读锁 → 判活 → rename 覆写）；在一台被别的 node 进程反复 spawn/kill
 *   的机器上，实测这一步可以花到 10–60 ms，"让出 5 次"只保证约 5×`setTimeout(0)` 的事件
 *   循环步数，**不**保证 I/O 回来。原用例在噪声下 200 次红 3 次，就是这个差。
 * - 轮询**只放大等待，不放大重试**：`timer.tick()` 仍然只调一次，之后只是读内存里的
 *   `writeState()`。如果 tick 根本没发起重试（真正的 bug），状态永远不变，2 s 后照样红；
 *   如果是"恢复了但锁里不是本窗口的 pid"，紧跟其后的两条断言也会红。
 * - 前提**单独断言**：`timer.tick()` 之前先确认 `writeState().readOnly === true`（否则
 *   "等它变 false"可能是它本来就是 false 的假绿），见用例里的前置。
 *
 * @param {object} rt
 * @param {number} [ms]
 * @returns {Promise<{ ok: boolean, waitedMs: number }>}
 */
async function waitForWritable(rt, ms = 2000) {
  const started = Date.now()
  while (rt.writeState().readOnly !== false && Date.now() - started < ms) {
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  return { ok: rt.writeState().readOnly === false, waitedMs: Date.now() - started }
}

/** 在 `ctx` 上打一条空闲边，并确认它**被接住**了（0 个监听就是装配没接上）。 */function emitIdle(ctx, sessionId) {
  const seen = ctx.emit('agent/status', idleEdge(sessionId))
  assert.equal(seen, 1, `agent/status 应该恰好有 1 个监听（装配层），实际 ${seen}`)
}

/** 收紧 `rt.group` 成可记录的替身（见文件头注释）。 */
function stubIdleEdge(rt, action) {
  const calls = []
  rt.group = async (teamId, agentId) => {
    calls.push([teamId, agentId])
    if (typeof action === 'function') return action(teamId, agentId)
    return { action, outcome: { ok: action === 'kick' } }
  }
  return calls
}

/**
 * 给真调度器装一个**可观测的调用记录**。
 *
 * 入口持有的是 `createScheduler(rt)` 的返回值本身（不是每次读 `rt.scheduler.kickAgent`），
 * 所以替换 `rt.scheduler.kickAgent` 是看不见的 —— 这里改的是**同一个对象上的方法**，
 * 入口调到的就是它。
 * @returns {{ kickAgent: Array<unknown[]>, dispose: number }}
 */
function spyScheduler(rt) {
  const calls = { kickAgent: [], dispose: 0 }
  const scheduler = rt.scheduler
  assert.ok(scheduler !== null && scheduler !== undefined, 'rt.scheduler 必须是真调度器')
  const originalKick = scheduler.kickAgent
  const originalDispose = scheduler.dispose
  scheduler.kickAgent = (...args) => {
    calls.kickAgent.push(args)
    return originalKick.apply(scheduler, args)
  }
  scheduler.dispose = () => {
    calls.dispose += 1
    return originalDispose.call(scheduler)
  }
  return calls
}

// ---------------------------------------------------------------------------
// 1) 接口：inject / name / 导出面
// ---------------------------------------------------------------------------

test('inject 只有那 5 个，且不含 agents / agentPresets / connection / pluginManager / webServer', { timeout: TIMEOUT_MS }, () => {
  assert.deepEqual(
    [...inject].sort(),
    ['sessionController', 'sessions', 'systemPrompt', 'tools', 'workspaceRegistry'],
  )
  assert.equal(inject.length, 5)
  for (const forbidden of ['agents', 'agentPresets', 'connection', 'pluginManager', 'webServer', 'skills']) {
    assert.ok(!inject.includes(forbidden), `顶层 inject 不许含 ${forbidden}（可选服务一律 ctx.get）`)
  }
  assert.equal(name, 'dsh-vyra-agent-team')
  assert.equal(typeof apply, 'function')
  assert.equal(apply.length, 1, 'apply(ctx, config = {})：第二个参数必须有缺省值')
})

// ---------------------------------------------------------------------------
// 2) 装配：rt 的形状
// ---------------------------------------------------------------------------

test('apply 之后 rt 上有 scheduler / routes / tools / group（计划 Step 1 第 2 条）', { timeout: TIMEOUT_MS }, async () => {
  const { ctx, rt } = await boot({ before: seedTeam })
  try {
    assert.equal(rt.root !== undefined, true)
    assert.equal(typeof rt.scheduler.kickAgent, 'function')
    assert.equal(typeof rt.scheduler.kick, 'function')
    assert.equal(typeof rt.scheduler.dispatchTo, 'function')
    assert.equal(typeof rt.routes.handle, 'function')
    assert.equal(typeof rt.routes.respond, 'function')
    // Task 25（D1）：`rt.tools` 只有 `install` 一个成员 —— 第一版那三个 `defs` / `lead` /
    // `member` 空数组删掉了（两套机制并存比没有更糟；它们永远是空的，`install()` 恒回 `[]`）。
    assert.equal(typeof rt.tools.install, 'function')
    assert.deepEqual(Object.keys(rt.tools), ['install'], 'rt.tools 只有 install（死字段已删）')
    assert.equal(typeof rt.group, 'function', 'rt.group 是 createGroup(rt) 的回调')
    assert.equal(rt.installError, null)
  } finally {
    await ctx.disposeAll()
  }
})

test('rt 能回答"谁是 lead / 团队在哪 / 调度器在哪"/ rt.teams / rt.leadOf / rt.locate', { timeout: TIMEOUT_MS }, async () => {
  const { ctx, rt, root } = await boot({ before: seedTeam })
  try {
    const teams = await rt.teams()
    assert.deepEqual(teams, [{ id: TEAM, name: '重构前端', leadId: LEAD, workspaceId: 'ws_main', phase: 'running', halted: false }])
    const lead = await rt.leadOf(TEAM)
    assert.equal(lead.teamId, TEAM)
    assert.equal(lead.leadId, LEAD)
    assert.equal(lead.sessionId, SESSION_LEAD)
    assert.equal(await rt.leadOf('t_ffffffff'), null)

    // "我是谁"：Lead 与成员分开答
    assert.deepEqual(await rt.locate(SESSION_ALICE), { teamId: TEAM, agentId: ALICE, isLead: false })
    assert.deepEqual(await rt.locate(SESSION_LEAD), { teamId: TEAM, agentId: LEAD, isLead: true })
    assert.equal(await rt.locate('s_nobody'), null)
    assert.equal(await rt.locate(''), null)

    // 数据面：真名册、真账本、真根目录
    assert.equal(typeof rt.root, 'string')
    assert.equal(rt.root, root)
    assert.equal((await rt.dataRoot()), root)
    const team = await rt.readTeam(TEAM)
    assert.equal(team.agents[ALICE].name, 'Alice')
    const db = await rt.db()
    assert.equal(typeof db.createWork, 'function')
    assert.equal(typeof rt.scheduler.__stats, 'function')
    assert.equal(typeof rt.scheduler.dispose, 'function')
  } finally {
    await ctx.disposeAll()
  }
})

test('rt.workspacePathOf 是同步的，且整个数据根只有一个工作区（用户 2026-12-05）', { timeout: TIMEOUT_MS }, async () => {
  const { ctx, rt, root } = await boot({ before: seedTeam })
  try {
    const path = rt.workspacePathOf(TEAM)
    assert.equal(typeof path, 'string')
    assert.ok(path.startsWith(root), `工作区必须落在数据根目录里：${path}`)
    // ★ 不再按 workspaceId 分层：一个数据根 = 一个工作区（"智能团队工作区越来越多"）。
    assert.equal(rt.workspacePathOf('t_another_team'), path, '换一支团队也是同一个目录')
    // 恶意 id 也带不出根目录（路径已经与 id 无关）。
    const evil = rt.workspacePathOf('../../etc')
    assert.ok(evil.startsWith(root), `不能被 id 带出根目录：${evil}`)
    assert.ok(!evil.includes('..'))
  } finally {
    await ctx.disposeAll()
  }
})

test('惰性服务：agents 在装配后才出现也能读到（不在 apply 时缓存成 undefined）', { timeout: TIMEOUT_MS }, async () => {
  const ctx = makeCtx({ services: {} })
  const timer = makeTimer()
  const root = await tempRoot()
  try {
    const rt = apply(ctx, { dataRoot: root, setInterval: timer.setInterval, acquireOptions: { jitter: 0 } })
    assert.equal(rt.agents, undefined)
    const late = { get: () => undefined }
    ctx.services.agents = late
    // Task 25（D2）：`rt.agents` 是宿主注册表的**接口形状**（`create` / `get` 绑好 this），
    // 不是 `ctx.get('agents')` 那个实例本身。所以判据是"绑到了同一把注册表"，
    // 而不是 `=== late`。
    assert.notEqual(rt.agents, undefined, 'rt.agents 必须每次现取 ctx.get("agents")')
    assert.equal(rt.agents.registry, late, '包装对象指向同一把注册表')
    assert.equal(typeof rt.agents.get, 'function', 'get 绑好了（presence 用 get.call）')
    assert.equal(rt.get('agents'), late, 'rt.get 仍然是裸服务')
  } finally {
    await ctx.disposeAll()
  }
})

test('resolveDataRoot：config.dataRoot 优先；非法值回落并 warn', { timeout: TIMEOUT_MS }, () => {
  assert.equal(resolveDataRoot({ dataRoot: './x' }).endsWith('x'), true)
  const warnings = []
  const fallback = resolveDataRoot({ dataRoot: '' }, (message) => warnings.push(message))
  assert.ok(fallback.length > 0)
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /dataRoot/)
})

// ---------------------------------------------------------------------------
// 3) agent/status → onIdleEdge → kickAgent
// ---------------------------------------------------------------------------

test('idle 边：先 onIdleEdge、再 kickAgent（顺序），且 action !== "kick" 时不 kick', { timeout: TIMEOUT_MS }, async () => {
  const { ctx, rt } = await boot({ before: seedTeam })
  try {
    const calls = spyScheduler(rt)
    const order = []
    const edges = stubIdleEdge(rt, (teamId, agentId) => {
      order.push(['onIdleEdge', teamId, agentId])
      return { action: 'kick', outcome: { ok: true } }
    })
    // 再把 kickAgent 包一层，和上面的顺序共用一条时间线
    const originalKick = rt.scheduler.kickAgent
    rt.scheduler.kickAgent = (...args) => {
      order.push(['kickAgent', ...args.slice(0, 2)])
      return originalKick(...args)
    }

    emitIdle(ctx, SESSION_ALICE)
    await flush()

    assert.deepEqual(edges, [[TEAM, ALICE]])
    assert.deepEqual(order, [
      ['onIdleEdge', TEAM, ALICE],
      ['kickAgent', TEAM, ALICE],
    ], '必须先补 work（onIdleEdge）再 kickAgent —— Task 15 §9.1')
    assert.equal(calls.kickAgent.length, 1)
  } finally {
    await ctx.disposeAll()
  }
})

test('idle 边：action 为 nothing / blocked 时不 kickAgent（按字面量比，不当布尔用）', { timeout: TIMEOUT_MS }, async () => {
  const { ctx, rt } = await boot({ before: seedTeam })
  try {
    for (const action of ['nothing', 'blocked', '']) {
      const calls = spyScheduler(rt)
      const edges = stubIdleEdge(rt, () => ({ action, outcome: {} }))
      emitIdle(ctx, SESSION_ALICE)
      await flush()
      assert.equal(edges.length, 1, `action=${action}：onIdleEdge 必须被调一次`)
      assert.equal(calls.kickAgent.length, 0, `action=${action} 不许 kick`)
    }
  } finally {
    await ctx.disposeAll()
  }
})

test('running 边不派单（onIdleEdge 一次都不调）', { timeout: TIMEOUT_MS }, async () => {
  const { ctx, rt } = await boot({ before: seedTeam })
  try {
    const edges = stubIdleEdge(rt, 'kick')
    const calls = spyScheduler(rt)
    ctx.emit('agent/status', { agent: { id: SESSION_ALICE }, status: 'running' })
    await flush()
    assert.deepEqual(edges, [])
    assert.equal(calls.kickAgent.length, 0)
  } finally {
    await ctx.disposeAll()
  }
})

test('每次闲置只补一条：两条 idle 边 → onIdleEdge 两次、kickAgent 两次（不是一个循环）', { timeout: TIMEOUT_MS }, async () => {
  const { ctx, rt } = await boot({ before: seedTeam })
  try {
    const edges = stubIdleEdge(rt, 'kick')
    const calls = spyScheduler(rt)
    emitIdle(ctx, SESSION_ALICE)
    emitIdle(ctx, SESSION_ALICE)
    await flush()
    // "每次闲置只补一条"是 onMemberIdle 的保证（Task 15 已单测）；装配层不许**放大**它：
    // 两条边 = 两次调用，不是两倍。若这里写了一个 while 循环，数字会大于 2。
    assert.equal(edges.length, 2)
    assert.equal(calls.kickAgent.length, 2)
  } finally {
    await ctx.disposeAll()
  }
})

test('不是本团队成员 / 不认识的会话：idle 边什么都不做，也不抛', { timeout: TIMEOUT_MS }, async () => {
  const { ctx, rt } = await boot({ before: seedTeam })
  try {
    const edges = stubIdleEdge(rt, 'kick')
    const calls = spyScheduler(rt)
    ctx.emit('agent/status', idleEdge('s_someone_else'))
    ctx.emit('agent/status', { agent: {}, status: 'idle' })
    ctx.emit('agent/status', { status: 'idle' })
    ctx.emit('agent/status', undefined)
    await flush()
    assert.deepEqual(edges, [])
    assert.equal(calls.kickAgent.length, 0)
  } finally {
    await ctx.disposeAll()
  }
})

test('真群逻辑 + 真调度器：空跑不派；补上 work 后恰好叫醒一次（端到端）', { timeout: TIMEOUT_MS }, async () => {
  const { ctx, rt } = await boot({ before: seedTeam })
  try {
    const calls = spyScheduler(rt)
    // 这里**不**换掉真实现：`rt.onIdleEdge` 就是 `createGroup` 的回调，照常跑；只是把"它
    // 返回了什么"记下来（失败时能说清是 `nothing-queued` 还是 `busy`）。
    const realOnIdleEdge = rt.onIdleEdge
    const verdicts = []
    rt.group = async (teamId, agentId) => {
      const verdict = await realOnIdleEdge(teamId, agentId)
      verdicts.push(verdict)
      return verdict
    }

    // ① 名册里没有任何任务 → nothing-queued → 不 kick（只在补到 work 时才 kick，Task 15 §9.1）。
    emitIdle(ctx, SESSION_ALICE)
    await waitFor(() => verdicts.length >= 1)
    assert.equal(verdicts.at(-1)?.outcome?.reason, 'nothing-queued', `空跑：应当什么都不补（看到 ${JSON.stringify(verdicts.at(-1)?.outcome)}）`)
    assert.equal(calls.kickAgent.length, 0)

    // ② 给 Alice 一条**指名给她**的排队任务（没有 work）：真补上了一张 work → kick。
    // 先单等第一条判决落地，再清空 —— 否则第一条判决可能晚到、被当成"补充 work 之后"的那条。
    await waitFor(() => verdicts.length >= 1)
    await rt.scheduler.idle()
    verdicts.length = 0
    await addTask(rt.root, { subject: '改接口', assignee: ALICE })
    const queued = Object.values((await readTeam(rt.root, TEAM)).tasks)
    assert.equal(queued.length, 1, '前置：名册上恰好一条排队任务')

    emitIdle(ctx, SESSION_ALICE)
    await waitFor(() => verdicts.length >= 1)
    assert.equal(
      verdicts.at(-1)?.action,
      'kick',
      `补上 work 时必须 kick（看到 ${JSON.stringify(verdicts.map((v) => v.outcome ?? v))}）`,
    )

    const team = await rt.readTeam(TEAM)
    const tasks = Object.values(team.tasks)
    assert.equal(tasks.length, 1)
    assert.equal(typeof tasks[0].outgoing?.workId, 'string', '补的 work 必须挂回任务（不变量 ①）')
    // 不变量 ②：同一成员同一时刻**最多一条**未结算的 work。
    const db = await rt.db()
    const open = await db.listOpenWorks(TEAM)
    assert.equal(open.filter((work) => work.to === ALICE).length, 1, '一次闲置只补一条（不变量 ②）')
  } finally {
    await ctx.disposeAll()
  }
})

test('会话索引：命中走缓存；**未命中必回源**（新物化的成员不会被 2 秒缓存挡住）', { timeout: TIMEOUT_MS }, async () => {
  // 这一条用**冻结的时钟 + 生产缺省 TTL（2000ms）**：`boot()` 缺省关掉快路径（见那里的注释），
  // 这里把它开回来，并让 `now()` 停住 —— 否则真实时间可能让索引跨过 2 秒，`fresh` 变成 false，
  // 用例就在"测回源"与"测过期重建"之间随机器速度漂移。
  const { ctx, rt } = await boot({
    before: seedTeam,
    config: { sessionIndexTtlMs: 2_000, now: () => 1_800_000_000_000 },
  })
  try {
    // 先把索引热起来（位面 ①：命中缓存）
    assert.deepEqual(await rt.locate(SESSION_ALICE), { teamId: TEAM, agentId: ALICE, isLead: false })
    // 再把名册换成"新会话已经物化"的样子 —— 缓存里没有它（位面 ②：未命中必须回源）
    const { mutateTeam: mutate } = await import('../lib/state/team.js')
    await mutate(rt.root, TEAM, (team) => {
      team.agents[ALICE].sessionId = 's_alice_0002'
    })
    assert.deepEqual(await rt.locate('s_alice_0002'), { teamId: TEAM, agentId: ALICE, isLead: false })
    // 不认识的会话仍然答 null（缓存不能凭空造人）
    assert.equal(await rt.locate('s_nobody_0002'), null)
  } finally {
    await ctx.disposeAll()
  }
})

// ---------------------------------------------------------------------------
// 4) 卸载
// ---------------------------------------------------------------------------

test('卸载：监听解绑、定时器清掉、scheduler.dispose()、账本关掉，且**不** dispose 会话', { timeout: TIMEOUT_MS }, async () => {
  const agents = {
    disposed: [],
    async create() {
      throw new Error('测试不该真的建会话')
    },
    async dispose(id) {
      agents.disposed.push(id)
    },
  }
  const { ctx, rt, timer } = await boot({ before: seedTeam, services: { agents } })
  assert.equal(ctx.listeners.get('agent/status')?.size, 1, '装配后应有 1 个 agent/status 监听')
  const stats = rt.scheduler.__stats()
  assert.equal(stats.disposed, false)

  // 记下 effect 注册的 disposer 是在 `ctx.effect` 里返回的那个
  assert.ok(ctx.effects.length >= 1, 'ctx.effect 必须收到卸载钩子（计划 Step 1 第 4 条）')
  await ctx.disposeAll()

  assert.equal(ctx.listeners.get('agent/status')?.size ?? 0, 0, '卸载后监听必须解绑')
  assert.equal(timer.cleared, true, '卸载后定时器必须清掉')
  assert.equal(rt.scheduler.__stats().disposed, true, '卸载必须 dispose 调度器')
  assert.deepEqual(agents.disposed, [], '规格 §4.5：绝不 dispose 任何会话')
  // 卸载之后再来的边：什么都不做（监听已解绑），且不会漏进调度器
  const suppressedBefore = rt.scheduler.__stats().suppressed ?? 0
  assert.equal(ctx.emit('agent/status', idleEdge(SESSION_ALICE)), 0, '卸载后不该还有任何监听')
  await flush()
  assert.equal(rt.scheduler.__stats().suppressed ?? 0, suppressedBefore, '解绑干净 → 没有边被吞')
  assert.equal(await rt.isHeld(), false, '卸载后写权一律 false')
})

test('卸载后再调 kickAgent：被调度器吞掉并留痕（Task 14 §8-4 / I-2）', { timeout: TIMEOUT_MS }, async () => {
  const { ctx, rt } = await boot({ before: seedTeam })
  await ctx.disposeAll()
  rt.scheduler.kickAgent(TEAM, ALICE)
  assert.equal(rt.scheduler.__stats().suppressed, 1)
})

test('★ A-3 rt.dispose()：宿主没调 disposer 时，账本句柄也放得掉（幂等、可再 await）', { timeout: TIMEOUT_MS }, async () => {
  // 为什么要这条：`host.dispose()` 在真宿主上**不一定**跑 `ctx.effect` 的 disposer（探针实测：
  // dispose 之后 `rt.db()` 仍返回账本，沙箱目录删不掉）。于是"卸载干净"必须有第二个出口。
  // 这条钉住那个出口本身：它关账本、它幂等、它与 disposer 是**同一个**函数（不是第二套实现）。
  const { ctx, rt, root } = await boot({ before: seedTeam })
  // 前置：账本真的开着，而且台账里点得出它。
  assert.notEqual(await rt.db(), null, '前置：装配之后账本是开着的')
  assert.ok(__openLedgers().includes(root), '前置：台账里有这个数据根')

  // 故意**不**调 ctx.disposeAll()：模拟宿主没跑到 disposer。
  await rt.dispose()
  assert.equal(await rt.db(), null, '★ rt.dispose() 之后 rt.db() 回 null（判别式，不是抛错）')
  assert.equal(__openLedgers().includes(root), false, '★ rt.dispose() 之后台账里不再有它')

  // 幂等：再来一次不抛、不改结论；而且它就是把 disposer 那个函数重新跑一遍的同一个闸。
  await rt.dispose()
  assert.equal(await rt.db(), null)
  assert.equal(__openLedgers().includes(root), false)

  // 收尾：宿主之后真的调了 disposer（重复卸载）也不许抛/不许重复关。
  await ctx.disposeAll()
  assert.equal(__openLedgers().includes(root), false)
})

test('★ A-3 兜底链可证：exit 钩子装上（install=1）、卸载真的关过账本（closed 涨）', { timeout: TIMEOUT_MS }, async () => {
  // 为什么需要它：e2e 的 t06 断言"兜底链被调用过"，而用户从进程外面**看不到** \`exit\` 钩子
  // 跑没跑。所以这里把两个可证的事实钉在单测里：
  //   · 钩子已装（install ≥ 1）—— 装不上 = 退出时没人关账本；
  //   · 卸载真的经过计数关账（closed 涨）—— 不是"没异常就算关过"。
  const before = __ledgerFallbackStats()
  const { ctx, rt, root } = await boot({ before: seedTeam })
  const afterBoot = __ledgerFallbackStats()
  assert.ok(afterBoot.install >= 1, `exit 兜底钩子必须被装上（实际 ${JSON.stringify(afterBoot)}）`)
  const closedBefore = afterBoot.closed
  const calledBefore = afterBoot.called
  await rt.dispose()
  const afterDispose = __ledgerFallbackStats()
  assert.equal(afterDispose.closed, closedBefore + 1, '★ 卸载必须真的关掉一个账本（计数 +1）')
  assert.equal(afterDispose.called, calledBefore + 1, '★ 卸载必须真的走到兜底执行体（called +1）')
  // 幂等：再卸一次不会把计数再推上去（没东西可关）。
  await rt.dispose()
  assert.equal(__ledgerFallbackStats().closed, afterDispose.closed, '重复卸载不许重复计数')
  assert.equal(__ledgerFallbackStats().called, afterDispose.called, '重复卸载不接活')
  // 同一进程里再开一个挂载点：它自己的账本照样关得掉（"已经关过一个"不该让它关不掉）。
  const second = await boot({ before: seedTeam })
  await second.rt.dispose()
  assert.equal(__ledgerFallbackStats().closed, afterDispose.closed + 1, '★ 新挂载点的账本也必须关得掉')
  assert.equal(__openLedgers().includes(second.root), false)
  assert.equal(__openLedgers().includes(root), false)
  await ctx.disposeAll()
  await second.ctx.disposeAll()
  assert.ok(before.install <= afterBoot.install)
})

// ---------------------------------------------------------------------------
// 5) 锁恢复
// ---------------------------------------------------------------------------

test('定时重试（对方还在 → 保持只读；对方退出 → 恢复写权）', { timeout: TIMEOUT_MS }, async () => {
  const root = await tempRoot()
  await seedTeam(root)
  // fix round 2：两个"对方"都是**确定**的 ——
  //   stillThere  一个活着的 pid（父进程，必然是活的）；
  //   gone        一个从不曾是任何进程的高号 pid（`unusedPid()`，必 ESRCH）。
  // 原来这里用 `deadPid()`（"刚退出的子进程"），那就是在赌"子进程真的已经被回收"。
  const stillThere = { pid: process.ppid, probes: 0 }
  const gone = unusedPid()
  // 本窗口在另一个 pid 上抢锁：它抢到之后锁里写的是**本窗口**的 pid（父进程的号，一定活着）。
  // 抢到的前提是种子那把（`process.pid`）已经交还 —— `boot()` 里启动时的 acquire 会看到
  // 别人持有的锁而只读，正好是"对方还在"的起点。
  await release(root, { __pid: process.pid })
  const { ctx, rt, timer } = await boot({ root, config: { pid: seedPid + 1, pidIsOtherWindow: true } })
  try {
    await rt.acquire()
    assert.equal(rt.writeState().readOnly, false, '前置：本窗口持锁')
    assert.equal(await rt.isHeld(), true)

    // ① 对方还在：把锁改成一个**活着的**别人的 pid（父进程必然活着）→ 只读
    assert.equal(__isAlive(stillThere.pid), true, '前提："对方还在"的那个 pid 真的活着')
    await writeFile(lockPath(root), JSON.stringify({ pid: stillThere.pid, at: Date.now() }))
    await rt.acquire()
    assert.equal(rt.writeState().readOnly, true, '对方还在 → 只读')
    assert.equal(await rt.isHeld(), false, '对方还在 → 写权不在本窗口')

    // ② 对方退出：锁里换成一个**确定不存在**的 pid → 手摇一次定时器 → 恢复写权
    assert.equal(__isAlive(gone.pid), false, '前提："对方退出"的那个 pid 真的不存在')
    await writeFile(lockPath(root), JSON.stringify({ pid: gone.pid, at: Date.now() }))
    await timer.tick()
    await flush()
    // fix round 2：断言**轮询到 2 s 为止**，而不是"让出 5 次之后必须已经变"。
    // 这不是"掩盖问题"，理由：被测的保证是"**定时器这一拍会**发起重试并接管"，不是"它在
    // 5 个宏任务之内完成"。`acquire` 是异步的（读锁文件 → 判活 → rename），在一个被别的
    // node 进程反复 spawn/kill 的机器上，这一串可以花到 10–60 ms；"让出 5 次"只保证约
    // 5×setTimeout(0) 的事件循环步数，**不**保证 I/O 回来。轮询**只放大等待，不放大重试**
    // —— tick 只调一次，`rt.writeState()` 只是读内存；若 tick 根本没发起重试（真正的 bug），
    // 状态永远不会变，2 s 后照样红。而且超时之前每一步的中间状态都是可观察的（断言消息里
    // 带 readState），真出问题时能看见它是"还是只读"还是"恢复了但锁里不是本窗口"。
    const recovered = await waitForWritable(rt, 2000)
    assert.equal(rt.writeState().readOnly, false, `对方退出后定时器必须恢复写权（等了 ${recovered.waitedMs}ms）`)
    assert.equal(await rt.isHeld(), true)
    assert.equal(JSON.parse(await readFile(lockPath(root), 'utf8')).pid, seedPid + 1, '接管之后锁里是本窗口的 pid')
    assert.ok(
      ctx.logs.info.some((line) => line.includes('恢复了写权')),
      '恢复写权要有一行 info（可观测）',
    )
  } finally {
    await ctx.disposeAll()
  }
})

test('写操作前重试：对方退出后第一次写就恢复；对方还在时保持只读且不改写对方的锁', { timeout: TIMEOUT_MS }, async () => {
  const root = await tempRoot()
  await seedTeam(root)
  // fix round 2：同上面的理由 —— "对方退出"用**确定不存在**的 pid，不再靠"刚退出的子进程"。
  const gone = unusedPid()
  const { ctx, rt } = await boot({ root, config: { pid: seedPid + 1, pidIsOtherWindow: true } })
  try {
    // ① 对方还在（父进程）→ isHeld 答 false，且**不改写**对方的锁
    const otherLock = JSON.stringify({ pid: process.ppid, at: 1 })
    await writeFile(lockPath(root), otherLock)
    assert.equal(await rt.isHeld(), false, '对方还在时必须保持只读')
    assert.equal(await rt.canWrite(TEAM), false)
    assert.equal(await readFile(lockPath(root), 'utf8'), otherLock, '只读的一方绝不改写对方的锁')

    // ② 对方退出 → 下一次写前重试就恢复（不需要等定时器）
    await writeFile(lockPath(root), JSON.stringify({ pid: gone.pid, at: 2 }))
    assert.equal(await rt.isHeld(), true, '对方退出后第一次写前重试必须拿到写权')
    assert.equal(rt.writeState().readOnly, false)
    assert.equal(JSON.parse(await readFile(lockPath(root), 'utf8')).pid, seedPid + 1, '接管之后锁里是本窗口的 pid')
  } finally {
    await ctx.disposeAll()
  }
})

test('死 pid 的前提本身是确定的（fix round 2）：deadPid 采样到死、unusedPid 从不曾是进程', { timeout: TIMEOUT_MS }, () => {
  const dead = deadPid()
  assert.equal(__isAlive(dead.pid), false, `deadPid ${dead.pid} 必须确定是死的`)
  assert.ok(dead.probes >= 0 && dead.probes < 1000)
  const unused = unusedPid()
  assert.equal(__isAlive(unused.pid), false, 'unusedPid 必须确定不存在')
  assert.ok(unused.pid >= 2 ** 30, `unusedPid 取自高号段：${unused.pid}`)
  // 对照：活着的号必须判活（否则"判死"这件事本身没有意义）
  assert.equal(__isAlive(process.pid), true, '本进程必然活着')
  assert.equal(__isAlive(process.ppid), true, '父进程必然活着')
})

test('写权到手时定时器不碰磁盘（每个 tick 只在只读时才重试）', { timeout: TIMEOUT_MS }, async () => {
  const root = await tempRoot()
  await seedTeam(root)
  const { ctx, rt, timer } = await boot({ root })
  try {
    assert.equal(rt.writeState().readOnly, false)
    // 对方在 tick 之前抢了锁 —— 但本窗口仍以为自己是写者，所以这一 tick 不该改写它
    const otherLock = JSON.stringify({ pid: process.ppid, at: 3 })
    await writeFile(lockPath(root), otherLock)
    await timer.tick()
    await flush()
    assert.equal(await readFile(lockPath(root), 'utf8'), otherLock, '写权在手时 tick 不碰磁盘')
    // 而写操作前重试会如实发现它已经不在自己手里
    assert.equal(await rt.isHeld(), false)
  } finally {
    await ctx.disposeAll()
  }
})

// ---------------------------------------------------------------------------
// 5b) 写权身份（fix round 1 / I-1、M-2）
// ---------------------------------------------------------------------------

test('写权身份一致：一个 pid 源 —— 持锁身份 = isHeld 问的身份 = 落盘门禁认的身份；不一致时明说', { timeout: TIMEOUT_MS }, async () => {
  const root = await tempRoot()
  await seedTeam(root)

  // ① 生产：不传 pid → 三个都是 process.pid，写得了
  const prod = await boot({ root })
  try {
    assert.equal(await prod.rt.isHeld(), true, '持锁')
    assert.equal(await prod.rt.canWrite(TEAM), true)
    await prod.rt.mutateTeam(TEAM, (team) => {
      team.name = '改名（生产身份）'
    })
    assert.equal((await readTeam(root, TEAM)).name, '改名（生产身份）')
  } finally {
    await prod.ctx.disposeAll()
  }

  // ② "另一个窗口"：以 seedPid+1 持锁 —— isHeld/canWrite 认，但 writeTeam 的门禁不认。
  //    这时 rt.writeTeam / rt.mutateTeam **必须自己说出来**（read-only-identity-mismatch），
  //    不能静默变成一句"没有写权"。
  await release(root, { __pid: process.pid })
  const other = await boot({ root, config: { pid: seedPid + 1, pidIsOtherWindow: true } })
  try {
    assert.equal(await other.rt.isHeld(), true, '本窗口以自己的身份持着锁')
    assert.equal(await other.rt.canWrite(TEAM), true)
    await assert.rejects(
      other.rt.mutateTeam(TEAM, (team) => {
        team.name = '不该写进去'
      }),
      (error) => error.code === 'read-only-identity-mismatch',
      '身份不一致必须点名 code，而不是让 writeTeam 静默回 read-only',
    )
    await assert.rejects(
      other.rt.writeTeam(TEAM, { ...(await readTeam(root, TEAM)), name: '也不该写进去' }),
      (error) => error.code === 'read-only-identity-mismatch',
    )
    assert.equal((await readTeam(root, TEAM)).name, '改名（生产身份）', '被拒绝的写没有落盘')
  } finally {
    await other.ctx.disposeAll()
  }
})

test('config.pid 校验：非法值忽略；不等于 process.pid 又没声明 pidIsOtherWindow 时忽略并 warn', { timeout: TIMEOUT_MS }, () => {
  const warnings = []
  const warn = (message) => warnings.push(message)
  assert.equal(resolveSelfPid({}, warn), process.pid)
  assert.equal(warnings.length, 0, '没给 pid 不该有 warn')
  assert.equal(resolveSelfPid({ pid: -1 }, warn), process.pid)
  assert.match(warnings.at(-1), /正整数/u)
  assert.equal(resolveSelfPid({ pid: 1.5 }, warn), process.pid)
  assert.equal(resolveSelfPid({ pid: '1234' }, warn), process.pid)
  // 不等于 process.pid 又没声明：忽略 + 点名
  const impostor = process.pid + 1
  assert.equal(resolveSelfPid({ pid: impostor }, warn), process.pid)
  assert.match(warnings.at(-1), /pidIsOtherWindow/u)
  // 声明了才生效（测试接缝）
  assert.equal(resolveSelfPid({ pid: impostor, pidIsOtherWindow: true }, warn), impostor)
})

// ---------------------------------------------------------------------------
// 5c) 不 await kick（Task 14 §8-5，fix round 1）
// ---------------------------------------------------------------------------

test('不 await kick：探针返回一个永不结清的 Promise，卸载照样完成（卸载没被它钉住）', { timeout: TIMEOUT_MS }, async () => {
  const kicks = []
  const { ctx, rt } = await boot({
    before: seedTeam,
    config: {
      // 一个**永远不结清**的 Promise：只要那条链 `await` 了它，链就永远停在 kick 这一步。
      kick: (teamId, agentId) => {
        kicks.push([teamId, agentId])
        return new Promise(() => undefined)
      },
    },
  })
  try {
    const realOnIdleEdge = rt.onIdleEdge
    const verdicts = []
    rt.group = async (teamId, agentId) => {
      const verdict = await realOnIdleEdge(teamId, agentId)
      verdicts.push(verdict)
      return verdict
    }
    await addTask(rt.root, { subject: '改接口', assignee: ALICE })
    emitIdle(ctx, SESSION_ALICE)
    await waitFor(() => verdicts.length >= 1)
    assert.equal(verdicts.at(-1)?.action, 'kick')
    await waitFor(() => kicks.length >= 1)
    assert.deepEqual(kicks, [[TEAM, ALICE]], 'kick 发起了一次')

    // 卸载必须**立刻**完成：入口没有等 kick 的 Promise（waitFor 以 let 调用的形式在链上
    // 出现时，那条挂住永不结清的 await 会把这个计时拖到**宽限上限 1000ms**）。
    const started = Date.now()
    await ctx.disposeAll()
    const took = Date.now() - started
    assert.ok(took < 900, `卸载被 kick 的 Promise 钉住了：等了 ${took}ms（宽限 1000ms）`)
  } finally {
    // disposeAll 已调；幂等。
  }
})

// ---------------------------------------------------------------------------
// 5d) 卸载窗口（fix round 1 / I-3）
// ---------------------------------------------------------------------------

test('卸载窗口：在途的闲置边不撞已关的账本 —— 它停在检查点并留痕，卸载有界等待', { timeout: TIMEOUT_MS }, async () => {
  const { ctx, rt } = await boot({ before: seedTeam })
  const realOnIdleEdge = rt.onIdleEdge
  let gate
  const opened = new Promise((resolve) => {
    gate = resolve
  })
  let entered = false
  // 让边**在补 work 之后**卡住：真群逻辑已经跑完（`disposed` 还是 false），然后停在回链上。
  // 卸载就发生在这一刻 —— 门放开之后它撞上的才是"已卸载"，那正是要测的窗口。
  rt.group = async (teamId, agentId) => {
    const verdict = await realOnIdleEdge(teamId, agentId)
    entered = true
    await opened
    return verdict
  }
  await addTask(rt.root, { subject: '改接口', assignee: ALICE })
  emitIdle(ctx, SESSION_ALICE)
  await waitFor(() => entered)
  assert.equal(entered, true, '前置：这条边已经补完 work、卡在回链上')

  // 卸载（带在途边）。disposer 返回 Promise —— 它是"卸载真的做完"的信号。
  const unloading = ctx.disposeAll()
  // 放行那条在途的边：它应该看到 `disposed` 并在检查点停下，而不是去读已关的账本。
  gate()
  await unloading

  assert.ok(
    ctx.logs.info.some((line) => line.includes('卸载窗口') && line.includes('停在')),
    `在途的边必须在检查点留一行 info：${JSON.stringify(ctx.logs.info)}`,
  )
  assert.equal(rt.scheduler.__stats().suppressed, 0, '解绑干净 → 解绑之后到达的边仍是 0（另一本账）')
  assert.equal(rt.scheduler.__stats().disposed, true, '调度器已 dispose')
  // 账本关掉之后：`rt.db()` 回 null（判别式），而不是抛 statement has been finalized
  assert.equal(await rt.db(), null)
  // 而且在途的边没有把 write-failed 当成业务错误写进 warn
  assert.ok(
    !ctx.logs.warn.some((line) => line.includes('finalized') || line.includes('write-failed')),
    `不该有 finalized/write-failed：${JSON.stringify(ctx.logs.warn)}`,
  )
})


// ---------------------------------------------------------------------------
// 6) 降级：缺可选服务 / 账本打不开
// ---------------------------------------------------------------------------

test('缺 agents 不拒载：rt.agents 是 undefined，装配照常', { timeout: TIMEOUT_MS }, async () => {
  // `boot()` 的缺省会补一个 `agents` 替身；这里显式把它置空（`null` 覆写），证明**缺了**也不拒载。
  const { ctx, rt } = await boot({ before: seedTeam, services: { agents: null } })
  try {
    assert.equal(rt.agents, null, 'rt.agents 现取 ctx.get("agents")，没有就是 null/undefined')
    assert.equal(rt.installError, null)
    assert.equal(typeof rt.scheduler.kickAgent, 'function')
  } finally {
    await ctx.disposeAll()
  }
})

test('缺 connection 时路由仍挂上，且照常可用（2026-12-03 起不再 503）', { timeout: TIMEOUT_MS }, async () => {
  const { ctx, rt } = await boot({ before: seedTeam })
  try {
    assert.notEqual(rt.routes, null, '没有 connection 不该让路由装不起来')
    assert.deepEqual(ctx.injected[0], ['webServer'], 'webServer 只能经内层 ctx.inject 注册')
    const answer = await rt.routes.handle('list-teams', {}, { method: 'POST', headers: {}, url: '/api/agent-team/' })
    const response = rt.routes.respond(answer)
    // 以前这里断言 503（"没有 connection → 503，不是免鉴权"）。栅栏移除之后，
    // 缺 connection 不再是错误：鉴权不参与，路由照常答业务。
    assert.equal(response.status, 200, '没有 connection 也能读团队列表')
    assert.equal(JSON.parse(response.body).ok, true)
  } finally {
    await ctx.disposeAll()
  }
})

test('有一个合法的 connection：401 栅栏不再把请求挡成 401（同一请求一律放行业务）', { timeout: TIMEOUT_MS }, async () => {
  // 原用例叫「路由按 401/放行 工作」，断言 `requestRejection: () => 401` 时回 401。
  // 真机证明那正是面板空转的根源（`dsh-app://` 页面拿不到凭据）。现在同一个栅栏下必须放行。
  const services = {
    connection: {
      requestRejection: () => 401,
    },
  }
  const { ctx, rt } = await boot({ before: seedTeam, services })
  try {
    const req = { method: 'POST', headers: {}, url: '/api/agent-team/' }
    const denied = rt.routes.respond(await rt.routes.handle('list-teams', {}, req))
    assert.equal(denied.status, 200, '401 栅栏不再拦：应直接走业务')
    const body = JSON.parse(denied.body)
    assert.equal(body.ok, true)
    assert.equal(body.value.writable, true, '本窗口已持写权 → writable:true')
  } finally {
    await ctx.disposeAll()
  }
})

test('路由自检 ok:false（缺件）只 warn、不阻止挂路由（Task 17 §11.4）', { timeout: TIMEOUT_MS }, async () => {
  // 真装配的 rt 总能通过自检，所以"自检不 ok 也照挂"只能用 `config.checkRuntime` 接缝造出来。
  const webServer = makeWebServer()
  const { ctx, rt } = await boot({
    before: seedTeam,
    services: { webServer },
    config: { checkRuntime: () => ({ ok: false, missing: ['readTeam'], warnings: [] }) },
  })
  try {
    // ① 路由真的挂了：`rt.routes` 在，`webServer.register` 收到了路由
    assert.notEqual(rt.routes, null)
    assert.ok(webServer.routes.length >= 1, '路由必须真的注册到 webServer 上')
    // ② 自检结论真的被采纳（有一行 warn 说"缺了 readTeam"），而不是被忽略
    assert.ok(
      ctx.logs.warn.some((line) => line.includes('readTeam')),
      `自检结论必须落成一行 warn：${JSON.stringify(ctx.logs.warn)}`,
    )
    // ③ 不是因为"装不起来"才 warn 的
    assert.equal(rt.installError, null)
  } finally {
    await ctx.disposeAll()
  }
})

test('账本打不开不拒载：rt.db() 是 null，派活照常返回判别式结果（ledger-unavailable）', { timeout: TIMEOUT_MS }, async () => {
  const root = await tempRoot()
  await seedTeam(root)
  // 把数据根目录换成一个"存在但 work.sqlite 打不开"的形状：造一个同名目录即可。
  const { mkdir } = await import('node:fs/promises')
  await mkdir(join(root, 'work.sqlite'), { recursive: true })
  const { ctx, rt } = await boot({ root })
  try {
    assert.equal(rt.installError, null, '账本坏不是装配错误')
    assert.equal(await rt.db(), null)
    assert.ok(ctx.logs.warn.some((line) => line.includes('账本打不开')))
    // 真群逻辑遇到 null 账本回 ledger-unavailable（不抛）
    const outcome = await rt.group(TEAM, ALICE)
    assert.equal(outcome.action, 'blocked')
    assert.equal(outcome.outcome.reason, 'ledger-unavailable')
  } finally {
    await ctx.disposeAll()
  }
})

// ---------------------------------------------------------------------------
// 7) 装配期自检
// ---------------------------------------------------------------------------

/**
 * 宿主 `agents` 注册表的**真形状**：`create` / `get` 都是**用到 `this` 的方法**。
 *
 * 这是 Task 25 在真机上抓到的 D2 的替身：`ctx.get('agents')` 交出去的是**服务实例**，
 * 上面的 `create` / `get` 挂在原型上、依赖 `this`。如果入口把它原样交出去：
 *
 * - `materialize` 的 `rt.agents.create(...)` 里 `this` 是那个**包装对象**（或 `undefined`），
 *   真机上就是一次 `Cannot read properties of undefined`；
 * - `presence.activityDetailOf` 的 `get.call(agents, id)` 同样指错。
 *
 * 所以这两个方法都读 `this._table`：`this` 错了就会抛 —— 用例据此判"绑没绑"。
 */
function makeHostAgents() {
  const created = []
  const table = new Map()
  let seq = 0
  // ★ 关键形状：`create` / `get` 挂在**不可枚举的原型**上（真宿主的 `AgentRegistry extends
  //   Service` 就是这样），并依赖 `this`。外面再包一层 `create` / `get` **访问器**，模拟
  //   "宿主服务的 `ctx.get('agents')` 交回来的是 service 实例，读它的 `create` 会拿到一个
  //   未绑定方法"。
  //
  //   这正是 D2 在真机上的样子：`rt.agents.create(...)` 的 `this` 是包装对象（没有 `_table`）
  //   → 抛错。`hostAgentsView` 用 `bind` 把它接回来。
  class HostAgents {
    constructor() {
      this._table = table
    }
  }
  Object.defineProperty(HostAgents.prototype, 'create', {
    configurable: true,
    writable: true,
    value: async function create(options) {
      if (!(this instanceof HostAgents)) throw new Error('agents.create 丢了 this')
      seq += 1
      const id = options.sessionId ?? `s_created_${seq}`
      // 真宿主在 create **里面** await `setup(agentCtx)`。这里同构：一个最小 `agentCtx`
      // 交给我们自己的 `compose`，跑完之后 `runtimeSetup.tools` 就有事实可查。
      const registered = []
      const agentCtx = {
        ctx: {},
        tools: {
          register(def) { registered.push(def.name); return () => undefined },
          schemas() { return registered.map((name) => ({ name })) },
          guard() { return () => undefined },
        },
        systemPrompt: { section() {} },
      }
      await options.setup(agentCtx)
      created.push({ id, options, registered })
      return { agent: { id, session: { id }, followup: async () => ({ ok: true }) }, dispose: async () => undefined }
    },
  })
  Object.defineProperty(HostAgents.prototype, 'get', {
    configurable: true,
    writable: true,
    value: function get(sessionId) {
      if (!(this instanceof HostAgents)) throw new Error('agents.get 丢了 this')
      return this._table.get(sessionId)
    },
  })
  // 服务实例上只有**访问器**：`create` / `get` 读出来是原型方法（**未绑定**），这样
  // `rt.agents.create(...)` 的 `this` 是 `rt.agents` 那个包装对象（没有 `_table`）→ 抛错 ——
  // 真机上的 D2 就是这个形状。
  //
  // 宿主实际给 `ctx.get('agents')` 的东西**知道**自己是谁：`Service` 的方法读的是 `this` 的
  // 服务实例。所以 getter 用 `Object.getPrototypeOf(registry)` 上的实现、把 `this` 绑到**实例**
  // 上：读出来的方法**自身**能用（`mayWake` 走 `get.call(agents, …)` 是对的），但换一个
  // 接收者（`rt.agents.create(...)`）就丢 `this` → `hostAgentsView` 的 `bind` 才是必要的。
  const inner = new HostAgents()
  const registry = Object.create(inner)
  // 访问器返回**未绑定**的原型方法（`inner.create` 是函数对象，不是闭包）。`rt.agents.create(...)`
  // 的 `this` 因此是 `rt.agents` 包装对象 —— 没有 `_table` → 抛错。`hostAgentsView` 的 `bind`
  // 把它接回 `inner`。而 `get.call(registry, id)`（`mayWake` 的走法）是对的：`this` 是实例。
  Object.defineProperty(registry, 'create', { get() { return inner.create } })
  Object.defineProperty(registry, 'get', { get() { return inner.get } })
  return { registry, created, table, inner }
}

test('★ D2：真装配 + 真调度器 → 派活一路走到 agents.create（rt.agents 是接口形状，不是服务实例）', { timeout: TIMEOUT_MS }, async () => {
  // 这条用例是 Task 25 的 D2 回归：**必须**走 `apply()` → `dispatchTo` → `materialize` →
  // `agents.create`。第一版 955 条测试里没有任何一条走过这条路 —— `boot()` 的缺省 `agents`
  // 只有一个 `get`（`makeLiveAgents`），所以 `materialize` 每次在 `no-host` 处就退回了，
  // 而"派活成功"这件事从来没人断言过。
  const { registry, created } = makeHostAgents()
  const { ctx, rt, root } = await boot({ before: seedTeam, services: { agents: registry } })
  try {
    // 先造一条**有 work** 的任务（空闲边只补 work，不建任务）。
    const id = await addTask(root, { subject: '改接口', assignee: ALICE })
    const db = await rt.db()
    const workId = await db.createWork({ teamId: TEAM, kind: 'delegation', from: LEAD, to: ALICE, priority: 0, payload: { text: '改接口' } })
    await mutateTeam(root, TEAM, (team) => {
      team.tasks[id].outgoing = { workId }
    })

    const outcome = await rt.scheduler.dispatchTo(TEAM, ALICE, { byAgentId: LEAD })
    assert.equal(outcome.ok, true, `★ 派活必须成功（实际 ${JSON.stringify(outcome)}）`)
    assert.equal(outcome.reason, 'delivered')
    // 2026-12-04：真任务各建一条自己的会话 —— 先物化成员的前台会话（主对话那条，复用），
    // 再为这一单新开一条。所以 `agents.create` 会调**两次**：一条前台、一条任务。
    assert.ok(created.length >= 1, '★ materialize 真的调到了 agents.create（D2）')
    assert.ok(created.length <= 2, `最多两条（前台 + 任务），实际 ${created.length}`)
    // setup 在 create 里跑过：工具面挂上了（这正是 D1 在会话侧的那一半）。
    const setup = created[0].options?.setup
    assert.equal(typeof setup, 'function', 'agents.create 必须收到 setup')
    const team = await readTeam(root, TEAM)
    // ★ 两件事分开断言（这条用例以前偶发红，就是因为它把两者混成了一句）：
    //   `working` 是**名册上的持久状态**，由派单事务写；`in_progress` 是任务推进。
    //   真宿主里 turn 跑完之后 idle 边会把成员写回 `idle`，所以"派完立刻读到 working"
    //   是一个**时序敏感**的断言。这条用例要证明的是"链路走到了 agents.create 并把任务
    //   推成 in_progress"，不是"某一瞬间 status 的字面值"。
    assert.equal(team.tasks[id].status, 'in_progress', '★ 任务被派出去了（in_progress）')
    assert.ok(['working', 'idle'].includes(team.agents[ALICE].status), `成员状态只能是 working / idle，实际 ${team.agents[ALICE].status}`)
    assert.equal(team.agents[ALICE].spawnError ?? null, null, '派活成功不该留下 spawnError')
    assert.equal(typeof team.agents[ALICE].runtimeSetup?.tools, 'object', 'setup 里装了工具面（D1 会话侧）')
  } finally {
    await ctx.disposeAll()
  }
})

test('★ 派单把会话 id 写进名册（面板每行任务的"会话"一栏靠它）', { timeout: TIMEOUT_MS }, async () => {
  // 以前没有任何代码写 `task.sessionId`：真机上**每一条任务**都写着「尚未分配会话」，
  // 连正在跑的那条也一样 —— 用户分不清"在跑"和"在排队"（真机渲染实测）。
  const { registry } = makeHostAgents()
  const { ctx, rt, root } = await boot({ before: seedTeam, services: { agents: registry } })
  try {
    const id = await addTask(root, { subject: '查会话', assignee: ALICE })
    const db = await rt.db()
    const workId = await db.createWork({ teamId: TEAM, kind: 'delegation', from: LEAD, to: ALICE, priority: 0, payload: { text: '查会话' } })
    await mutateTeam(root, TEAM, (team) => { team.tasks[id].outgoing = { workId } })

    const outcome = await rt.scheduler.dispatchTo(TEAM, ALICE, { byAgentId: LEAD })
    assert.equal(outcome.ok, true, JSON.stringify(outcome))

    const team = await readTeam(root, TEAM)
    assert.deepEqual(ctx.logs.warn.filter((line) => line.includes('写进任务')), [], '写会话 id 不该有告警')
    const sessionId = team.tasks[id].sessionId
    assert.equal(typeof sessionId, 'string', `★ 派单之后任务要有会话 id（实际 ${JSON.stringify(team.tasks[id])}）`)
    assert.ok(sessionId.length > 0)
    // ★ 2026-12-04：派出去的真任务（`kind: 'task'`）各有一条**自己的**会话，名字里带任务号。
    //   以前这条断言写的是"任务用的就是成员那条会话"—— 那是"所有任务挤一条会话"时代的
    //   形状；现在只有日常对话（`kind: 'chat'`）才复用成员的前台会话。
    const { taskIdFromSessionId } = await import('../lib/bot/spawn.js')
    assert.equal(taskIdFromSessionId(sessionId), id, `任务会话的名字里要能反查出任务号：${sessionId}`)
    assert.notEqual(sessionId, team.agents[ALICE].sessionId, '★ 任务会话不占用成员的前台会话')
  } finally {
    await ctx.disposeAll()
  }
})

// ===========================================================================
// ★ 常驻岗位心跳：定时器 → 到期的成员 → 投进他的会话
//
// 这条链路以前**一条用例都没有**，代价是它在真机上坏了整整一天：
// `beatDuties` 原本引用 `writeState`，而那是 `apply()` 作用域里的 `let`，模块级函数
// 看不到它 —— 每次心跳都 `ReferenceError: writeState is not defined`，日志里每 60 秒
// 一条 `duty.tick-failed`。三类单元测试（`duty.test.mjs` 的纯函数、`tools-*` 的工具面、
// 路由）都不会碰到"定时器回调真的接线了"这件事，所以它一直绿着。
//
// 这里用 `config.dutySetInterval` 这个**独立接缝**手摇一拍，断言三件事：
// 1. 这一拍**没有**抛错（作用域问题会在 `.catch` 里变成 `duty.tick-failed`）；
// 2. 到期的成员真的收到了一条 `followup`；
// 3. 还不到期的成员**没有**被叫醒（否则 `everyMs` 形同虚设）。
// ===========================================================================
test('★ 岗位心跳：手摇一拍 → 到期的成员收到 followup，不到期的不叫醒', { timeout: TIMEOUT_MS }, async () => {
  const everyMs = 10 * 60 * 1000
  const BOB = 'a_00000009'
  const SESSION_BOB = 's_bob_000090'
  // 时间由文件级的 `__now` 驱动（`boot` 的缺省就是它）—— 这样两拍之间能推进时间。
  const t0 = Date.now()
  __now = () => t0
  // 手摇接缝：`dutySetInterval` 与别的定时器**分开**，所以这一拍就是心跳本身。
  let dutyTick = null
  const { ctx, rt, root } = await boot({
    config: {
      dutySetInterval: (fn) => {
        dutyTick = fn
        return { unref() {}, clear() { dutyTick = null } }
      },
    },
    before: async (dir) => {
      await seedTeam(dir, {
        setup: (team) => {
          team.agents[ALICE].duty = { everyMs, prompt: '检查闲鱼新订单' }
          assert.equal(__addAgent(team, { id: BOB, name: 'Bob', persona: '你是 Bob。' }).ok, true)
          team.agents[BOB].sessionId = SESSION_BOB
          team.agents[BOB].duty = { everyMs, prompt: '看一眼库存' }
        },
      })
    },
  })
  const deliveries = []
  const remember = __now
  try {
    assert.equal(typeof dutyTick, 'function', '★ 心跳定时器必须真的挂上（dutySetInterval 被调过）')
    assert.equal(rt.writeState().readOnly, false, '前置：本进程持有写权（只读窗口会主动跳过心跳）')
    // 宿主的活体注册表：`get(sessionId)` → `{ agent: { followup } }`。
    // ★ 键是**会话 id**，不是 agentId —— 真机 bug 就在这一处：传 agentId 恒得
    //   `no-live-agent`，岗位心跳一次都没真正投递成功过，日志上却只是"跳过"。
    ctx.services.agents = {
      get(sessionId) {
        if (sessionId !== SESSION_ALICE && sessionId !== SESSION_BOB) return undefined
        return {
          agent: {
            followup(message) {
              deliveries.push({ sessionId, message })
            },
          },
        }
      },
    }

    // 心跳的日志走 `createLog`（写进 `<root>/logs/agent-team.log`），**不**经过 `ctx.logger`。
    // 第一版断在 `ctx.logs` 上，永远看不到 `duty.*` —— 断言恒真，等于没测。
    const dutyLog = async () => {
      const raw = await readFile(join(root, 'logs', 'agent-team.log'), 'utf8').catch(() => '')
      return raw.split('\n').filter((line) => line.includes('"ev":"duty.'))
    }

    // 第 1 拍：两个岗位都到期。
    dutyTick()
    await flush()
    const round1 = await dutyLog()
    assert.equal(
      round1.some((line) => line.includes('duty.tick-failed')),
      false,
      `★ 这一拍不该抛错（实际 ${JSON.stringify(round1)}）`,
    )
    assert.equal(
      round1.some((line) => line.includes('no-live-agent')),
      false,
      `★ 不该再是 no-live-agent（注册表要按 sessionId 查）；实际 ${JSON.stringify(round1)}`,
    )
    assert.deepEqual(
      deliveries.map((item) => item.sessionId).sort(),
      [SESSION_ALICE, SESSION_BOB].sort(),
      '★ 两个到期的成员各收到一条',
    )
    {
      // content 现在是块数组（宿主 v4 形状），文本拼出来再断言。
      const delivered = deliveries.find((item) => item.sessionId === SESSION_ALICE).message
      const text = Array.isArray(delivered.content)
        ? delivered.content.map((block) => block?.text ?? '').join('')
        : delivered.content
      assert.match(text, /闲鱼/u, '投的是他自己的岗位提示词')
      // ★ 消息必须是合法 v4 UserMessage：缺 id / source 会把会话写成
      //   「stored log is corrupt: format v4 message requires a producer-owned source kind」。
      assert.ok(typeof delivered.id === 'string' && delivered.id.length > 0, '心跳消息必须带非空 id')
      assert.ok(delivered.source && typeof delivered.source.kind === 'string' && delivered.source.kind.length > 0, '心跳消息必须带 source.kind')
      assert.notEqual(delivered.source.kind, 'plugin', 'v4 拒绝 plugin 来源')
    }

    // 第 2 拍（同一时刻）：`lastBeat` 刚写过，两个都还没到期 → 一个都不该叫醒。
    deliveries.length = 0
    dutyTick()
    await flush()
    assert.deepEqual(
      deliveries,
      [],
      `★ 没到期就不叫醒（everyMs 生效）；实际 ${JSON.stringify(deliveries.map((d) => d.sessionId))} / dutyLog=${JSON.stringify(await dutyLog())}`,
    )

    // 第 3 拍（时间推进一整拍）：又都到期了。
    __now = () => t0 + everyMs
    dutyTick()
    await flush()
    assert.deepEqual(
      deliveries.map((item) => item.sessionId).sort(),
      [SESSION_ALICE, SESSION_BOB].sort(),
      '★ 过了 everyMs 之后再次叫醒',
    )
  } finally {
    __now = remember
    await ctx.disposeAll()
  }
})

test('★ 岗位心跳：会话已不在（宿主重启过）→ 重新物化一次再投，而不是每拍 no-live-agent', { timeout: TIMEOUT_MS }, async () => {
  // 真机第二症状：名册里的 `sessionId` 是持久记录，宿主重启后会话表空了 ——
  // 于是 `agents.get()` 恒 undefined，岗位静默停摆（每拍一条 no-live-agent）。
  const everyMs = 10 * 60 * 1000
  const t0 = Date.now()
  __now = () => t0
  const remember = __now
  let dutyTick = null
  const { ctx, rt, root } = await boot({
    config: {
      dutySetInterval: (fn) => {
        dutyTick = fn
        return { unref() {}, clear() { dutyTick = null } }
      },
    },
    before: async (dir) => {
      await seedTeam(dir, {
        setup: (team) => {
          team.agents[ALICE].duty = { everyMs, prompt: '查闲鱼新订单' }
        },
      })
    },
  })
  const deliveries = []
  // 物化接缝：模拟"重开成功"——把会话登记成活体。
  const rematerialized = []
  rt.__materialize = async (_rt, teamId, agentId) => {
    rematerialized.push({ teamId, agentId })
    return { ok: true, sessionId: SESSION_ALICE, reused: false }
  }
  try {
    assert.equal(typeof dutyTick, 'function')
    // 第一拍：注册表里**没有**这个会话 → no-live-agent → 触发物化 → 重投成功。
    let live = false
    ctx.services.agents = {
      get(sessionId) {
        if (!live || sessionId !== SESSION_ALICE) return undefined
        return { agent: { followup(message) { deliveries.push({ sessionId, message }) } } }
      },
    }
    dutyTick()
    await flush()
    const raw1 = await readFile(join(root, 'logs', 'agent-team.log'), 'utf8').catch(() => '')
    assert.ok(raw1.includes('duty.rematerialized'), `★ 会话不在时要重开一次；日志 ${JSON.stringify(raw1.split('\n').filter((l) => l.includes('duty.')))}`)
    assert.deepEqual(rematerialized, [{ teamId: TEAM, agentId: ALICE }], '★ 只重开那一个成员')
    assert.deepEqual(deliveries, [], '重开之后这一拍还没投（下一次投）')

    // 第二拍：会话已经活了 → 直接投递，不再重开。
    live = true
    deliveries.length = 0
    dutyTick()
    await flush()
    assert.equal(rematerialized.length, 1, '★ 会话活着时不该再重开')
    assert.deepEqual(deliveries.map((d) => d.sessionId), [SESSION_ALICE], '★ 这一拍投出去了')
  } finally {
    __now = remember
    await ctx.disposeAll()
  }
})

test('★ D1：rt.tools.install 接到 installToolsFor —— Lead 拿到 12 个，成员抿到 4 个', { timeout: TIMEOUT_MS }, async () => {
  // Task 25 的 D1 回归：第一版 `rt.tools.install()` 恒回 `[]`，`defs/lead/member` 三个字段永远
  // 是空数组 —— 装配层**观察不到**"工具装上了"。现在它直接转调 `installToolsFor` 并交出报告。
  const { ctx, rt } = await boot({ before: seedTeam })
  try {
    const mkCtx = () => {
      const registered = []
      return {
        registered,
        ctx: {
          tools: {
            register(def) { registered.push(def.name); return () => undefined },
            schemas() { return [] },
          },
          systemPrompt: { section() {} },
        },
      }
    }
    const lead = mkCtx()
    const leadReport = rt.tools.install(lead.ctx, 'lead')
    assert.equal(leadReport.installed, true, JSON.stringify(leadReport))
    assert.deepEqual([...lead.registered].sort(), ['team_approve', 'team_ask', 'team_cancel', 'team_delegate', 'team_halt', 'team_lead', 'team_list', 'team_plan', 'team_post', 'team_resume', 'team_status', 'team_update'], '★ Lead 拿 12 个（6 个 Lead 专属 + team_status + 5 个成员工具）')
    assert.deepEqual(Object.keys(leadReport).sort(), ['alreadyInstalled', 'deny', 'denyApplied', 'denyResult', 'guard', 'installed', 'registered', 'role', 'skipped', 'warnings'], '报告原样交回（不是 name 数组）')

    const member = mkCtx()
    const memberReport = rt.tools.install(member.ctx, 'member')
    assert.deepEqual([...member.registered].sort(), ['team_ask', 'team_cancel', 'team_delegate', 'team_post', 'team_update'], '★ 成员拿 5 个（2026-12-11 起 team_delegate 也归成员）')
    assert.equal(memberReport.deny.includes('team_halt'), true, 'deny 名单里点名 Lead 专属')
    assert.equal(memberReport.deny.includes('team_delegate'), false, '★ team_delegate 已放开给成员（深度由执行层判）')
    // 幂等：同一 ctx 再装一次不重复注册。
    const again = rt.tools.install(member.ctx, 'member')
    assert.equal(again.alreadyInstalled, true)
    assert.equal(member.registered.length, 5)
  } finally {
    await ctx.disposeAll()
  }
})

test('★ D3：team_post 走真 postToGroup 写进群历史（真实装配的 rt）', { timeout: TIMEOUT_MS }, async () => {
  // Task 25 说 team_post 参数错位、永远 `unknown-agent`。这条用例用**真实装配的 rt** 与
  // **真实 postToGroup** 钉返回值与副作用：正文进群历史、`by` 是发言人、不产生 work。
  const { ctx, rt, root } = await boot({ before: seedTeam })
  try {
    const { memberTools } = await import('../lib/tools/member.js')
    const post = memberTools(rt).find((d) => d.name === 'team_post')
    const result = await post.execute({ text: '大家好 @Bob' }, { agent: { id: SESSION_ALICE } })
    assert.equal(result.ok, true, `★ team_post 必须成功（实际 ${JSON.stringify(result)}）`)
    assert.equal(result.kind, 'group')
    assert.equal(result.by, ALICE)
    const { readEventsDetailed } = await import('../lib/state/events.js')
    const { events } = await readEventsDetailed(root, TEAM)
    const said = events.filter((event) => event.kind === 'group')
    assert.equal(said.length, 1, '★ 真的进了群历史')
    assert.equal(said[0].by, ALICE, '★ 作者是发言人（不是 [object Object]）')
    assert.match(said[0].text, /@Bob/)
    const db = await rt.db()
    assert.equal((await db.listOpenWorks(TEAM)).length, 0, '零回声：不建 work')
  } finally {
    await ctx.disposeAll()
  }
})

test('装配期不做 group channel（Task 15 §9.2：只允许 Task 17 造一次）', { timeout: TIMEOUT_MS }, async () => {
  const { channelDiagnostics } = await import('../lib/group.js')
  // `channelDiagnostics().opened` 是**模块级**计数（跨本文件所有 `apply()` 累加），所以
  // 判据是"每装配一次 +1"，而不是"恒为 1"。本装配挂路由时由 `createRoutes` 造**一把**，
  // 装配层自己不造 —— 这一条钉的就是那个"恰好 +1"。
  const before = channelDiagnostics().opened
  const { ctx, rt } = await boot({ before: seedTeam })
  try {
    assert.equal(channelDiagnostics().opened, before + 1, `每次装配只允许一把群通道，实际多了 ${channelDiagnostics().opened - before}`)
    assert.equal(rt.routes.__state().channelOpened, true)
  } finally {
    await ctx.disposeAll()
  }
})

test('调度器真的能派单：rt 上要求的键都齐（Task 14 §8-1 的装配要求）', { timeout: TIMEOUT_MS }, async () => {
  const { ctx, rt } = await boot({ before: seedTeam })
  try {
    for (const key of ['root', 'db', 'readTeam', 'mutateTeam', 'agents', 'sessions', 'workspacePathOf', 'warn']) {
      assert.ok(rt[key] !== undefined, `rt 必须给 ${key}（Task 14 §8-1）`)
    }
    // 调度器拿得到账本：不派单时给出的原因是 idle 而不是 ledger-unavailable
    const outcome = await rt.scheduler.dispatchTo(TEAM, ALICE)
    assert.equal(outcome.reason, 'idle', '没有活 → idle（不是 ledger-unavailable / internal）')
  } finally {
    await ctx.disposeAll()
  }
})

test('账本是我们打开的：卸载时关掉（之后再调会抛 database is not open；rt.db() 回 null）', { timeout: TIMEOUT_MS }, async () => {
  const { ctx, rt } = await boot({ before: seedTeam })
  const db = await rt.db()
  assert.equal(typeof db.close, 'function')
  // fix round 1 / I-3：disposer 返回的 Promise 就是"卸载真的做完了"，用例等它。
  await ctx.disposeAll()
  assert.throws(() => db.__countRows('work'), /not open|closed|CLOSED/u)
  // 关掉之后 `rt.db()` 回 null：在途的读拿到判别式（ledger-unavailable），不是 finalized 异常。
  assert.equal(await rt.db(), null)
})

// ---------------------------------------------------------------------------
// 8) 反例：装配层不替用户写 stopping（规格 §6.1 / Task 14 §8-9）
// ---------------------------------------------------------------------------

test('装配层从不写 agent.stopping（要暂停一个成员，用 halted 或从名册移除）', { timeout: TIMEOUT_MS }, async () => {
  const { ctx, rt } = await boot({ before: seedTeam })
  try {
    emitIdle(ctx, SESSION_ALICE)
    await flush()
    await rt.readTeam(TEAM)
    const team = await readTeam(rt.root, TEAM)
    for (const record of Object.values(team.agents)) {
      assert.equal(record.stopping, false, '装配层不许把 stopping 改成 true（没有代码会清回来）')
    }
  } finally {
    await ctx.disposeAll()
  }
})

// ---------------------------------------------------------------------------
// 9) 一个包元数据的静态自检（不依赖 cordis.patch.yml 被谁加载）
// ---------------------------------------------------------------------------

test('package.json 的形状：type/module、exports ./client、dsh.bundle.patch、dsh.client.platform=web', { timeout: TIMEOUT_MS }, async () => {
  const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
  assert.equal(manifest.name, 'dsh-vyra-agent-team')
  assert.equal(manifest.type, 'module')
  assert.equal(manifest.exports['.'], './index.js')
  assert.equal(manifest.exports['./client'], './client.js')
  assert.equal(manifest.dsh.bundle.patch, './cordis.patch.yml')
  assert.equal(manifest.dsh.client.platform, 'web')
  assert.ok(Array.isArray(manifest.files))
  // `files` 里只列**此刻存在**的东西：`check-installable` 会逐条查。
  for (const required of ['index.js', 'client.js', 'cordis.patch.yml', 'README.md', 'assets/qq-group.png']) {
    assert.ok(manifest.files.includes(required), `files 必须发布 ${required}`)
  }
  // Task 24：`client.js` 已落地，所以它既在 `exports['./client']` 里、也在 `files` 里
  // （这一条之前是反过来的：入口先占位、`files` 里不列，写进去就是 `check-installable` 的一条红）。
  assert.ok(manifest.files.includes(manifest.exports['./client'].replace(/^\.\//u, '')), 'files 必须发布客户端入口')
})

test('cordis.patch.yml 的 insert 行指向本包', { timeout: TIMEOUT_MS }, async () => {
  const text = await readFile(new URL('../cordis.patch.yml', import.meta.url), 'utf8')
  assert.match(text, /^- insert:/mu)
  assert.match(text, /id: agent-team/mu)
  assert.match(text, /name: ['"]?dsh-vyra-agent-team['"]?/mu)
})

test('★ cordis.patch.yml 只声明**一条** entry（重复 id 会让左侧菜单整行消失）', { timeout: TIMEOUT_MS }, async () => {
  // 真机上踩到的：这个文件曾经有两条 `- insert:` 行、都叫 `id: agent-team`，注释还说
  // "两条行：一面一条（host half / browser half）"。**那是错的** ——
  //   客户端半边靠 `dsh.client` + 包名匹配，不需要自己的 entry；
  //   两条同名 entry 会让宿主把同一个插件注册两次，两条抢同一个 slot 的 `id`/`key`，
  //   第二次注册抛错，**左侧菜单里这一行整个不见了**（连面板图标都没有，不是空白面板）。
  //
  // 当时没有任何用例能抓：已有的那条只断言"有 id / 有 name"，多一条它照样绿。
  const text = await readFile(new URL('../cordis.patch.yml', import.meta.url), 'utf8')
  const ids = [...text.matchAll(/^\s*-\s*id:\s*(\S+)\s*$/gmu)].map((m) => m[1])
  assert.ok(ids.length >= 1, '至少要有一条 entry')
  assert.equal(new Set(ids).size, ids.length, `entry id 不能重复，实际：${JSON.stringify(ids)}`)
  const names = [...text.matchAll(/^\s*name:\s*['"]?([^'"\s]+)['"]?\s*$/gmu)].map((m) => m[1])
  assert.equal(new Set(names).size, names.length, `同一个包不该被声明两次，实际：${JSON.stringify(names)}`)
})

// ---------------------------------------------------------------------------
// 0) 启动迁移：装配完成后 `bots/` 真的被写出来
// ---------------------------------------------------------------------------

test('★ M0：装配完成后老团队被迁成 `bots/`', { timeout: TIMEOUT_MS }, async () => {
  // 真机踩到的故障链（用户报的是"面板一片「还没有 Bot，点 + 新建」"）：
  //   `apply()` 里 `migrateOnStartup(...)` 与 `ensureWriteAccess('startup')` **并发发起**，
  //   两者没有顺序。迁移先撞到 `writeBot` 时锁还没到手 → 抛 `read-only` → 被 `catch` 吞成
  //   一行 warn → `bots/` 永远是空的 → 面板空态。修法是"先拿写权，再迁移"。
  //
  // ⚠️ **这条用例证明的是"装配完成后迁移会落盘"，不是"顺序是对的"。**
  //    我试过让它抓顺序：把代码改回并发发起，它依然绿（`boot()` 自己那次 `acquire` 会把
  //    写权拿到，掩盖竞态）；改成"另一个窗口占着锁"又会让**修好的**版本也红（那种情况下
  //    本窗口本来就不该迁，对方会迁）。要确定性地测顺序，需要一个能观察调用次序的接缝，
  //    我没有为此在生产代码里加钩子。**这是一个已知的测试缺口**，写在实施记录里。
  const { ctx, root } = await boot({ before: (dataRoot) => seedTeam(dataRoot, { withSessions: false }) })
  try {
    // 迁移是**逐个 Bot 写文件**的（`for (const bot of plan.bots) await writeBot(...)`），
    // 所以"bots/ 非空"不等于"迁完了"：等到**全部**落盘再断言，否则这条用例会在
    // "恰好写了一个"的窗口里红一下（实测在所有用例一起跑、磁盘被压的时候每十几次一次）。
    await waitFor(async () => (await listBots(root)).bots.length >= 2)

    const { bots } = await listBots(root)
    assert.ok(bots.length >= 2, `老团队的成员应迁成 Bot，实际 ${bots.length} 个`)
    assert.ok(bots.some((bot) => bot.name === 'Lead'), 'Lead 在里面')
    assert.ok(bots.some((bot) => bot.isDefault === true), 'Lead 变成默认 Bot')
    // 老数据原样保留（迁移纪律第 3 条：不删老数据）
    assert.ok((await readTeam(root, TEAM)) !== null, 'teams/*.json 仍然可读')
  } finally {
    await ctx.disposeAll()
  }
})

// ---------------------------------------------------------------------------
// 0b) 会话索引
// ---------------------------------------------------------------------------

test('★ locate 的索引在名册被写之后立刻失效（认领 / 解绑不能靠 2 秒 TTL 等）', { timeout: TIMEOUT_MS }, async () => {
  // 真宿主 e2e（t08）发现的缺陷：`locate` 命中 2 秒内的缓存就直接答，而认领 / 解绑恰好改的
  // 就是 `agents[*].sessionId`。不做失效的话，解绑之后最多 2 秒内 `locate` 仍答"我是 Lead"，
  // 那个会话还能调 `team_*`。
  const { ctx, rt } = await boot({ before: (root) => seedTeam(root, { withSessions: false }) })
  try {
    assert.equal(await rt.locate(SESSION_LEAD), null, '前置：名册上还没有会话')

    // 写一次名册（认领做的就是这件事）—— 之后**立刻**问，必须答得出来。
    await rt.mutateTeam(TEAM, (team) => { team.agents[LEAD].sessionId = SESSION_LEAD })
    assert.deepEqual(await rt.locate(SESSION_LEAD), { teamId: TEAM, agentId: LEAD, isLead: true })

    // 再写一次（解绑）—— 同样必须立刻反映。
    await rt.mutateTeam(TEAM, (team) => { team.agents[LEAD].sessionId = null })
    assert.equal(await rt.locate(SESSION_LEAD), null, '解绑之后立刻答不出来（不等 TTL）')

    // `writeTeam` 那条写入口同样要失效。
    const fresh = await rt.readTeam(TEAM)
    fresh.agents[LEAD].sessionId = SESSION_LEAD
    await rt.writeTeam(TEAM, fresh)
    assert.deepEqual(await rt.locate(SESSION_LEAD), { teamId: TEAM, agentId: LEAD, isLead: true })
  } finally {
    await ctx.disposeAll()
  }
})

// ---------------------------------------------------------------------------
// 2026-12-04：团队工作区要登记进宿主的 workspaceRegistry
// ---------------------------------------------------------------------------

test('★ rt.registerTeamWorkspace：把目录登记成宿主 Workspace，并挂上名册里的会话', { timeout: TIMEOUT_MS }, async () => {
  const created = []
  const attached = []
  const renamed = []
  const registry = {
    async create(path, title) {
      created.push({ path, title })
      return { id: 'ws_test', path, title, async attachSession(id) { attached.push(id) } }
    },
  }
  const titles = { rename: (_session, title) => { renamed.push(title); return { title } } }
  // `registerTeamWorkspace` 只给 `sessions.get(id)` 拿得到的那条会话改标题，
  // 所以这里让替身认这两条会话（与名册里的 sessionId 一致）。
  const sessions = { flush: async () => undefined, get: (id) => ({ id }) }
  const { ctx, rt, root } = await boot({
    before: seedTeam,
    services: { workspaceRegistry: registry, sessionTitle: titles, sessions },
  })
  try {
    const result = await rt.registerTeamWorkspace(TEAM)
    assert.equal(result.registered, true)
    assert.equal(result.workspaceId, 'ws_test')
    // 启动链自己也会登记一次（每个团队一个工作区）：这里只要求**这条调用**登记的是
    // 这支团队的目录，且幂等（`create(path)` 对同一目录返回同一个实体）。
    const expectedPath = rt.workspacePathOf(TEAM)
    const mine = created.filter((row) => row.path === expectedPath)
    assert.ok(mine.length >= 1, `登记过这支团队的目录：${JSON.stringify(created)}`)
    assert.equal(mine[0].title, '重构前端', '标题用团队名（用户看得懂）')
    // ★ 会话标题**不带团队前缀**（用户 2026-12-05：工作区里的会话都属于这支团队）。
    assert.deepEqual([...new Set(renamed)].sort(), ['Alice', 'Lead'].sort(), `会话名只有成员名：${JSON.stringify(renamed)}`)
    // 启动链与这次调用都会挂（expressly 幂等）：断言"这两条都在"，而不是"恰好两次"。
    assert.deepEqual([...new Set(attached)].sort(), [SESSION_ALICE, SESSION_LEAD].sort(), '名册上已有的会话都挂进去')
    assert.equal(result.attached, 2, '这一次调用挂上了两条')
  } finally {
    await ctx.disposeAll()
  }
})

test('★ 工作区只登记一次：反复调用不新建实体，重复条目被收掉（用户 2026-12-05）', { timeout: TIMEOUT_MS }, async () => {
  // 真机症状：宿主 Workspace 列表里攒出一排同名的「智能团队」。
  const entities = []
  let created = 0
  const registry = {
    async create(path, title) {
      created += 1
      const entity = { id: `ws_${created}`, path, title, async attachSession() {}, async setTitle(next) { this.title = next } }
      entities.push(entity)
      return entity
    },
    list: () => [...entities],
    async delete(id) {
      const at = entities.findIndex((item) => item.id === id)
      if (at < 0) return false
      entities.splice(at, 1)
      return true
    },
  }
  const { ctx, rt, root } = await boot({ before: seedTeam, services: { workspaceRegistry: registry } })
  try {
    const path = rt.workspacePathOf(TEAM)
    // 预置一条"上一版留下的"重复登记：旧版是 `<root>/workspaces/<workspaceId>`，
    // 与新版 `<root>/workspace` 不同父目录；这两种落点都算本插件留下的。
    const legacyDir = path.replace(/[\\/][^\\/]+$/u, '')
    const stale = { id: 'ws_stale', path: `${legacyDir}/workspaces/t_old`, title: '智能团队' }
    assert.notEqual(stale.path, path, '前置：旧条目是另一个目录')
    entities.push(stale)

    await rt.registerTeamWorkspace(TEAM)
    const afterFirst = entities.length
    await rt.registerTeamWorkspace(TEAM)
    assert.equal(created, 1, '★ 同一个目录只 create 一次')
    assert.equal(entities.length, afterFirst, '★ 反复登记不再新增条目')
    assert.deepEqual(entities.map((item) => item.id), ['ws_1'], `★ 只剩本插件那一个（旧条目被收掉）：${JSON.stringify(entities.map((item) => item.id))}`)
  } finally {
    await ctx.disposeAll()
  }
})

test('★ 清理只动本插件 workspaces 目录下的条目（用户自己建的工作区不碰）', { timeout: TIMEOUT_MS }, async () => {
  const entities = []
  const registry = {
    async create(path, title) {
      const entity = { id: `ws_${entities.length + 1}`, path, title, async attachSession() {} }
      entities.push(entity)
      return entity
    },
    list: () => [...entities],
    async delete(id) {
      const at = entities.findIndex((item) => item.id === id)
      if (at < 0) return false
      entities.splice(at, 1)
      return true
    },
  }
  const { ctx, rt } = await boot({ before: seedTeam, services: { workspaceRegistry: registry } })
  try {
    entities.push({ id: 'ws_user', path: 'C:/Users/someone/my-project', title: '我自己的项目' })
    await rt.registerTeamWorkspace(TEAM)
    assert.ok(entities.some((item) => item.id === 'ws_user'), '★ 别人的工作区不许删')
  } finally {
    await ctx.disposeAll()
  }
})

test('★ rt.registerTeamWorkspace：宿主没有注册表 / 注册表抛错 → 安静返回，不影响别的', { timeout: TIMEOUT_MS }, async () => {
  const broken = { async create() { throw new Error('storageDomain 不在') } }
  const cases = [
    { label: '没有服务', services: {}, expected: 'absent' },
    { label: '注册表抛错', services: { workspaceRegistry: broken }, expected: 'absent' },
  ]
  for (const item of cases) {
    const { ctx, rt } = await boot({ before: seedTeam, services: item.services })
    try {
      const result = await rt.registerTeamWorkspace(TEAM)
      assert.equal(result.registered, false, item.label)
      assert.equal(result.attached, 0, item.label)
    } finally {
      await ctx.disposeAll()
    }
  }
})

// ---------------------------------------------------------------------------
// 2026-12-04：宿主发出的 session/event 是 (session, event) 两个位置参数
// ---------------------------------------------------------------------------

test('★ 一轮报错退出（session/event 的真实两参数形状）→ 这条会话上的任务立刻判 failed', { timeout: TIMEOUT_MS }, async () => {
  const { ctx, rt, root } = await boot({ before: seedTeam })
  try {
    const id = await addTask(root, { subject: '会失败的一轮', assignee: ALICE })
    await mutateTeam(root, TEAM, (team) => {
      team.tasks[id].status = 'in_progress'
      team.tasks[id].sessionId = SESSION_ALICE
      team.tasks[id].attemptId = 'att_0001'
    })

    // 宿主原样形状：第一个实参是 Session（带 id），第二个是这一条事件。
    ctx.emit('session/event', { id: SESSION_ALICE }, {
      type: 'turn/end',
      seq: 7,
      data: { turn: 1, reason: { kind: 'error', error: { message: 'agent "x" has no provider/model', code: 'NO_ADAPTER' } } },
    })

    const ok = await waitFor(async () => (await readTeam(root, TEAM)).tasks[id]?.status === 'failed')
    const task = (await readTeam(root, TEAM)).tasks[id]
    assert.equal(ok, true, `任务应当被判失败，实际 ${task?.status}`)
    // P2 / §12.1：这条 message 是“没配模型”，属于只有用户能修的那一类 → 分类码也一并记下。
    assert.equal(task.failure?.code, 'needs-user', '★ 没配模型 = needs-user，不是笼统的 turn-error')
    assert.equal(task.failure?.failureClass, 'needs-user')
    const member = (await readTeam(root, TEAM)).agents?.['a_00000002']
    assert.ok(member?.blocked !== undefined && member?.blocked !== null, '★ 这类错要把成员标成待修（不再灌新活）')
    assert.equal(task.failure?.message, 'agent "x" has no provider/model')
    assert.equal(task.attemptId, null, '清掉令牌：迟到的 team_update 不许把它改回去')
  } finally {
    await ctx.disposeAll()
  }
})

test('★ 正常结束（stop）不算失败：任务保持 in_progress', { timeout: TIMEOUT_MS }, async () => {
  const { ctx, root } = await boot({ before: seedTeam })
  try {
    const id = await addTask(root, { subject: '正常一轮', assignee: ALICE })
    await mutateTeam(root, TEAM, (team) => {
      team.tasks[id].status = 'in_progress'
      team.tasks[id].sessionId = SESSION_ALICE
    })
    ctx.emit('session/event', { id: SESSION_ALICE }, { type: 'turn/end', seq: 3, data: { turn: 1, reason: { kind: 'stop' } } })
    await flush()
    assert.equal((await readTeam(root, TEAM)).tasks[id].status, 'in_progress')
  } finally {
    await ctx.disposeAll()
  }
})

// ===========================================================================
// P2 / Q1: 闲置任务会话释放 —— 配置显式开启才挂定时器
// ===========================================================================

test('★ 没给 sessionSweepMs → **不挂**定时器（既有用例不受影响）', { timeout: TIMEOUT_MS }, async () => {
  const calls = { count: 0 }
  const { ctx } = await boot({
    before: seedTeam,
    services: {},
    config: {
      sessionSetInterval: () => {
        calls.count += 1
        return { unref: () => undefined }
      },
    },
  })
  try {
    assert.equal(calls.count, 0, '★ 没配就不该挂')
  } finally {
    await ctx.disposeAll()
  }
})

test('★ 给了 sessionSweepMs → 挂上，且周期就是给的那个值', { timeout: TIMEOUT_MS }, async () => {
  const seen = []
  const { ctx } = await boot({
    before: seedTeam,
    services: {},
    config: {
      sessionSweepMs: 5000,
      sessionSetInterval: (fn, ms) => {
        seen.push({ fn, ms })
        return { unref: () => undefined }
      },
    },
  })
  try {
    assert.equal(seen.length, 1, '★ 应当恰好挂一条')
    assert.equal(seen[0].ms, 5000, '★ 周期就是配置里那个')
    assert.equal(typeof seen[0].fn, 'function')
  } finally {
    await ctx.disposeAll()
  }
})

/**
 * ★ 定时器的**回调真的跑得动**（2026-12-07，真机现场逼出来的）。
 *
 * 上一条只断言"挂上了"，于是它抓不住这个 bug：`sweepIdleSessions` / `sweepStalledTasks`
 * 都**定义在模块作用域**，而它们引用 `rt` / `config` / `log` —— 那些是 `apply` 闭包里的
 * 变量。直接引用它们会拿到 `ReferenceError: rt is not defined`，而调用点是
 *
 * ```js
 * void sweepIdleSessions().catch(() => undefined)
 * ```
 *
 * —— 异常被 `.catch` 静默吞掉。结果：**那个扫描从写出来起一次都没真正跑过**，
 * 而且没有任何地方能看出来（`sessions.swept` 那行日志从来没出现过）。
 *
 * 判据用"扫描**进到函数体内**并读到了名册"：`sweepStalledTasks` 在拿到团队列表之后
 * 一定会调 `rt.readTeam`。用一个计数探针包住 `rt.readTeam`，抛 `ReferenceError` 的
 * 实现一次都到不了那里。
 */
test('★ 手摇定时器：两条扫描都真的进到函数体内（不是抛 ReferenceError 被 catch 吞掉）', { timeout: TIMEOUT_MS }, async () => {
  const seen = { stall: [], idle: [] }
  const { ctx, rt } = await boot({
    before: seedTeam,
    services: {},
    config: {
      stallSweepMs: 4000,
      stallSetInterval: (fn) => {
        seen.stall.push(fn)
        return { unref: () => undefined, clear: () => undefined }
      },
      sessionSweepMs: 4000,
      sessionSetInterval: (fn) => {
        seen.idle.push(fn)
        return { unref: () => undefined, clear: () => undefined }
      },
    },
  })
  try {
    assert.equal(seen.stall.length, 1, '★ 停滞扫描必须挂上（它不能是可选功能：不挂就永远卡着）')
    assert.equal(seen.idle.length, 1)

    // ★ 定时器回调里的第一道守卫是"只读窗口不写盘"（那是对的），所以直接验扫描本体：
    //   `rt.sweepStalled()` 是给用例/运维的同一份实现（见 index.js 里它的注释）。
    let readTeamCalls = 0
    const realReadTeam = rt.readTeam
    rt.readTeam = async (...args) => {
      readTeamCalls += 1
      return realReadTeam.apply(rt, args)
    }

    const outcome = await rt.sweepStalled()
    assert.ok(readTeamCalls > 0, '★ 停滞扫描必须真的跑到读名册那一步（到不了 = 抛了 ReferenceError 被吞掉）')
    assert.equal(Array.isArray(outcome.failed), true, '返回值形状是契约')
  } finally {
    await ctx.disposeAll()
  }
})
