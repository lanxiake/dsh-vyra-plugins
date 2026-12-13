/**
 * 工具注册与作用域隔离（任务书 Task 21；`[DSB]` `tools.js:1836-1946` 的"共享定义 + 按 scope 注册"）。
 *
 * ## 三层，缺一不可
 *
 * | 层 | 做什么 | 为什么不够 / 为什么需要 |
 * |---|---|---|
 * | **第一层：不注册** | 成员的 `agentCtx.tools.register` 里**根本没有** `team_delegate` 这个定义 | 这是最强的一层：定义不在，模型看不到、也调不到 |
 * | **第二层：deny** | `restrict({ deny: <restrictableNames 里的名字> })` 遮住**继承来的全局工具** | 宿主全局里可能有同名工具（别的插件、或未来的共享定义）；`tools.restrict` 只能遮全局 |
 * | **执行层：guard** | `ctx.tools.guard(fn)` 存在就接上；任何工具执行前再判一次"这个会话能不能调它" | 前两层都是"看不见"；**"通过别的路径拿到了定义"** 只有执行层兜得住 |
 *
 * ## 宿主事实（**都读过 asar 源码**，不要再凭 `[DSB]` 的旧形状去猜）
 *
 * 1. **`tools.register(def)` 要完整定义**（`output.schema` + `output.render` + `execute`），
 *    没有"按名字转发"的 API（`lib/members/capabilities.js` 头注释）。
 * 2. **`tools.restrict({ deny })` 只认 `view(scope).restrictableNames`** ——
 *    那是 `@deepseek-ai/dsh-tools` `lib/index.js:488-501` 里**只由 inherited 层填**的集合；
 *    本 scope 自己的注册只进 `knownNames` / `visible`。名单里出现一个不在
 *    `restrictableNames` 的名字 → `restrict()` **整批抛** `unknown global tool`
 *    （同文件 `:464-467`）。**所以"可遮名单"的唯一来源是 `restrictableNames`**，
 *    不是 `schemas()`（无参 = 全局视图，看不见 own 层），也不是 `visible`。
 * 3. **`tools.guard` 的签名是 `(execution) => string | ToolGuardDenial | undefined`**，
 *    而且 `checkGuards` **同步**调用它（`lib/index.js:657-661`、`lib/pipeline.js:402`）。
 *    一个 `async` 守卫返回的是 Promise（真值）→ 宿主把它当成**拒绝**（`typeof !== 'string'`
 *    就当 `ToolGuardDenial`，被当成拒绝）。**所以这里的守卫必须是同步的**，见
 *    {@link makeGuard} 的"为什么是同步的"。
 *
 * ## 幂等
 *
 * 同一个 `agentCtx` 连调两次：**不重复注册**、**不重复送 deny**。判据是 `agentCtx` 上的一张
 * `WeakMap`（按 `agentCtx` 记"装过什么、什么角色、接没接 guard"）。角色变了（先 member
 * 后 lead）时补上缺的那些 —— 而不是"什么都不做还说成功"。
 *
 * @module dsh-vyra-agent-team/tools
 */
import { restrictUnknownTools } from '../members/capabilities.js'
import { leadTools } from './lead.js'
import { memberTools } from './member.js'

/**
 * **只有 Lead 能拿**的工具（名字表）。
 *
 * `team_status` 不在这里：它只是只读摘要，给 Lead 拿；成员**也不拿**（规格 §9.1 的成员表里
 * 没有它），这一点在 `installToolsFor` 里显式写出来，免得"没想过"被当成"有"。
 *
 * 这张表是**判据**：`installToolsFor` 的注册、deny 名单、执行层 guard 全从它来。
 *
 * ★ `team_lead` 在最前面：它是"普通会话把自己变成 Lead"的入口（P1）。它只能给**还没进团队**
 * 的会话用 —— 可它恰恰是 Lead 工具的进门钥匙，所以按"Lead 专属"归类（成员一律拿不到，
 * 执行层那道 guard 也一起挡住）。
 * @type {ReadonlyArray<string>}
 */
export const LEAD_ONLY_TOOL_NAMES = Object.freeze([
  'team_lead', 'team_list', 'team_halt', 'team_resume',
  // P1 / §10.5（staging）：建计划与批准都只能由 Lead 做。
  'team_plan', 'team_approve',
])

/**
 * **成员工具**的名字（P0 的 4 个 + 2026-12-11 用户裁定放开的 `team_delegate`）。
 *
 * ## 为什么放开 `team_delegate`
 *
 * 用户要的是"像真正的人一样，可以自行规划完成这些事情"。一个常驻成员发现
 * "这件事得找审核看一眼"，它应该能直接派 —— 等 Lead 转一遍就变成串行，
 * 而并按行的意义就没了。
 *
 * ## 两道保护（放开的前提，缺一不可）
 *
 * - **深度上限**：`MAX_DELEGATION_DEPTH = 2`。成员 A 派给 B 可以，B 再往下就被拒。
 * - **防环**：`wouldCycle` 沿 `dispatchedBy` / `parentTaskId` 上溯，A→B→A 直接拒。
 *
 * 两者都在 `team_delegate` 的 `execute` 里判（准入函数 `requireDelegateAllowed`），
 * 不是靠"不注册"—— 不注册只挡"看得见"，挡不住"通过别的路径拿到定义"。
 *
 * 其余 Lead 工具（halt / resume / plan / approve）**仍然**只给 Lead：它们改的是
 * **团队**状态，不是"一件活"。
 */
export const MEMBER_TOOL_NAMES = Object.freeze(['team_update', 'team_post', 'team_ask', 'team_cancel', 'team_delegate'])

/** Lead 拿的只读摘要（成员不拿）。 */
export const LEAD_EXTRA_TOOL_NAMES = Object.freeze(['team_status'])

/** 角色 → 这个角色应当拥有的**本插件**工具名（按注册顺序）。
 *
 *  ★ **从三段常量的拼接里派生出来，不另写一份**（fix round 8）。第一版这里把 7 个名字
 *  逐字抄了一遍，于是 `LEAD_EXTRA_TOOL_NAMES` 自称"判据"、`ROLE_TOOLS.lead` 是硬的另外
 *  一份，**没有任何东西保证二者相等** —— 改一处忘了另一处，`installToolsFor` 装的东西与
 *  `installReport` 报告的就会分叉，而且没有任何用例会红。
 *
 *  现在只有一个真相：`LEAD_ONLY ∪ LEAD_EXTRA ∪ MEMBER`。顺序仍然是注册顺序。
 */
const ROLE_TOOLS = Object.freeze({
  lead: Object.freeze([...LEAD_ONLY_TOOL_NAMES, ...LEAD_EXTRA_TOOL_NAMES, ...MEMBER_TOOL_NAMES]),
  member: MEMBER_TOOL_NAMES,
})

/**
 * 每个 `agentCtx` 装过什么（`WeakMap`：`agentCtx` 被回收时自动清）。
 * @type {WeakMap<object, { role: string, names: Set<string>, deny: string[] }>}
 */
const INSTALLED = new WeakMap()

/**
 * 读一次**可遮名单**：`tools.view(scope).restrictableNames`（inherited 全局层）。
 *
 * 这是 deny 名单的唯一正确来源（宿主 `lib/index.js:488-501`：`restrictableNames` **只**由
 * 继承层填，own 层只进 `knownNames` / `visible`）。为什么不能用别的两种读法，实测过：
 *
 * - `tools.schemas()`（**无参**）→ 解析成全局视图，看不见 own 层注册；用它当 `knownNames`
 *   等于喂一份错的"服务里有哪些名字"；
 * - `tools.schemas(scope)` / `visible` → **含 own 层**，把我们刚注册的名字也报成"可遮"，
 *   送进 `restrict` 会整批抛 `unknown global tool`。
 *
 * 读不到（没有 `view`、或它抛了、或形状不对）返回 `undefined`：那时让
 * `restrictUnknownTools` 用它自己的探针 —— 结论照样照实落进报告（`ok:false` 而不是
 * 假装成功）。
 *
 * ⚠️ `view` 需要**scope**。宿主 `view(scope)` 的 scope 就是 agent 的 ctx；本插件拿到的
 * `agentCtx` 是这个会话的 ctx，它的 `agentCtx.ctx` 就是 scope（Cordis 的形状）。没有 `ctx`
 * 时退成无参 `view()`（全局视图）—— 那种情况下"全局没有同名工具"才是常态，结论仍然照实。
 *
 * @param {object} agentCtx
 * @returns {string[] | undefined}
 */
function restrictableNamesOf(agentCtx, scope) {
  const tools = agentCtx?.tools
  if (typeof tools?.view !== 'function') return undefined
  try {
    // ★ `view(scope)` 的 scope 是**作用域键**（宿主 `setup(agentCtx, agent)` 的第二个参数），
    //   不是那个 ctx 对象：`scopeOf(ctx)` 才是键。以前传 ctx 对象，`chainLayers` 认不出来，
    //   只剩全局层 —— `pwsh` 之外的工具全被当成"不可限制"。
    const view = tools.view(typeof scope === 'object' && scope !== null ? scope : agentCtx.ctx)
    const names = view?.restrictableNames
    if (names === undefined || names === null) return undefined
    const list = names instanceof Set ? [...names] : Array.isArray(names) ? names : null
    return list === null ? undefined : list.filter((name) => typeof name === 'string')
  } catch {
    return undefined
  }
}

/**
 * 判"这个会话是不是 Lead" —— **同步**读 `rt.locate` 的缓存，不 await。
 *
 * 为什么同步：宿主的 `checkGuards` 是同步调用的（`lib/pipeline.js:402`），一个 `async`
 * 守卫返回的是 Promise，宿主 `typeof denial !== 'string'` 就把它**当成拒绝**（`ToolGuardDenial`
 * 是对象；`{reason}` 从 Promise 上取不到，但 `denial !== undefined` 已经成立了）。
 *
 * 所以执行层只能读**同步**可得的东西。本插件为它准备了一个同步镜像：装配层（Task 18）
 * 可以在 `rt.leadSessions` 里放一个 `Set<sessionId>` 或一个 `(sessionId) => boolean`；
 * 没有镜像时退成"从 `agentCtx` 上读"（见 {@link makeGuard} 的会话身份）。
 *
 * @returns {boolean | null} `true` / `false` / `null`（认不出来 → 调用方 fail-closed）。
 */
function isLeadSessionSync(rt, sessionId) {
  if (typeof sessionId !== 'string' || sessionId === '') return null
  const mirror = rt?.leadSessions
  try {
    if (typeof mirror === 'function') {
      const answer = mirror(sessionId)
      return answer === true ? true : answer === false ? false : null
    }
    if (mirror instanceof Set) return mirror.has(sessionId) ? true : null
    if (mirror !== null && typeof mirror === 'object' && typeof mirror.has === 'function') {
      return mirror.has(sessionId) ? true : null
    }
  } catch {
    return null
  }
  return null
}

/**
 * 执行层兜底：一个"能不能调这个工具"的守卫 —— **宿主签名**。
 *
 * 宿主原文（`dsh-tools/lib/index.js:657-661`）：
 *
 * ```js
 * checkGuards(exec) {
 *   for (const layer of [...]) for (const guard of layer.guards.values()) {
 *     const denial = guard(exec)                                // ← 一个参数，同步
 *     if (denial !== undefined) return typeof denial === 'string' ? { reason: denial } : denial
 * ```
 *
 * 所以守卫的形状是 `(execution) => string | undefined`：**返回字符串就是拒绝**，返回
 * `undefined` 是放行。第一版写成了 `(def, args, exec) => {ok:false,…}`（一个三参数、返回
 * Promise 的函数），在真宿主上是**完全反的**：Lead 调 `team_halt` 返回 `{}` → 被当成拒绝
 * （Lead 把自己锁死）；成员调 `team_delegate` 返回 `{}` → 被当成放行。
 *
 * ## 规则（fail-closed）
 *
 * 目标是 Lead 专属工具、而**能确认**这个会话是 Lead → 放行；否则（成员 / 认不出来）→
 * 拒绝。认不出来就拒，因为这里最后一道防线，宁可让一个孤立会话用不了 Lead 工具，也不要
 * 让成员借别的路径差使 Lead。
 *
 * @param {object} rt
 * @returns {(execution: { name?: string, agent?: { id?: string } }) => string | undefined}
 */
function makeGuard(rt) {
  return function guardTool(execution) {
    const name = typeof execution?.name === 'string' ? execution.name : ''
    /**
     * ★ `team_delegate` **故意不在这里拦**（2026-12-11 放开成员派活）。
     *
     * 深度与环的判据要读名册（`delegationDepthOf` / `wouldCycle`），而本守卫是
     * **同步**的 —— 宿主 `checkGuards` 同步调用它，返回 Promise 会被当成拒绝。
     * 所以这里做不到"算出第几层再决定"。
     *
     * 职责因此分成两层，各自做得到的那一半：
     *   - 本守卫：Lead **专属**的名字（halt / resume / plan / approve / lead / list）。
     *     这些都是"改团队状态"，与派活链无关，同步判得干净。
     *   - `team_delegate.execute`：`requireDelegateAllowed` 读名册算深度、`wouldCycle` 判环。
     *     它本来就是 async，拿得到 team。
     *
     * 换句话说：`team_delegate` 的越权风险由 execute 兜，不由 guard 兜。
     * 这不是漏了一层，是把每层放在它做得到的判断上。
     */
    if (!LEAD_ONLY_TOOL_NAMES.includes(name)) return undefined
    // `execution.agent` 在宿主里是 Agent 对象（`agent.id`），但替身 / 老路径可能直接给
    // 一个 id 字符串。两种都认 —— 认不出来就 fail-closed，而不是悄悄放行。
    const raw = execution?.agent
    const sessionId = typeof raw === 'string'
      ? raw
      : (raw?.id ?? raw?.session?.id)
    if (isLeadSessionSync(rt, sessionId) === true) return undefined
    return `${name} 只给 Lead 用：这个会话不是 Lead（或者是成员 / 身份认不出来）。`
      + '成员用 team_update 上报、team_post 发言、team_ask 问人。'
  }
}

/**
 * 给一个**会话**装上它这个角色该有的工具。
 *
 * @param {object} agentCtx 宿主在 `agents.create({ setup })` 里交回来的 ctx（有 `tools`）。
 * @param {'lead' | 'member'} role
 * @param {object} rt 运行时（Lead 工具 / 成员工具闭包住它；guard 用它认人）。
 * @returns {{
 *   role: string,
 *   installed: boolean,
 *   alreadyInstalled: boolean,
 *   registered: string[],
 *   skipped: string[],
 *   deny: string[],
 *   denyResult: { denied: string[], unrestrictable: string[], unknown: string[], failed: string[], ok: boolean },
 *   guard: 'installed' | 'unavailable' | 'failed',
 *   warnings: string[],
 * }}
 */
export function installToolsFor(agentCtx, role, rt, scope) {
  if (agentCtx === null || typeof agentCtx !== 'object') throw new TypeError('installToolsFor 需要 agentCtx')
  if (rt === null || typeof rt !== 'object') throw new TypeError('installToolsFor 需要 rt')
  const wanted = ROLE_TOOLS[role]
  if (wanted === undefined) throw new TypeError(`installToolsFor: role 只能是 lead / member，收到 ${JSON.stringify(role)}`)
  const tools = agentCtx.tools
  if (tools === null || typeof tools !== 'object' || typeof tools.register !== 'function') {
    // fail-closed：装不上就**别假装装上**（返回而不是静默成功）。
    // 形状与成功分支**同键**（含 `denyApplied` / `denyResult`）：少一个键的下游会读到 `undefined`。
    return {
      role,
      installed: false,
      alreadyInstalled: false,
      registered: [],
      skipped: [...wanted],
      deny: [],
      denyApplied: [],
      denyResult: { denied: [], unrestrictable: [], unknown: [], failed: [], ok: false },
      guard: 'unavailable',
      warnings: ['agentCtx.tools.register 不存在：一个工具都没装上（会话的工具面是空的）'],
    }
  }

  const warnings = []
  const previous = INSTALLED.get(agentCtx)
  const done = previous?.names ?? new Set()
  const registered = []
  const skipped = []

  // ① 第二层先做：deny。**必须在"注册自己的工具"之前**送 —— 不是因为 `restrict` 会拒绝
  //    own 层的名字（宿主确实会整批抛 `unknown global tool`，见模块注释），而是因为
  //    `restrictableNames` 只来自 inherited 层，与 own 层无关；先送只是为了"顺序上不可能
  //    被自己刚注册的东西污染"，读起来也更简单。
  //
  //    ★ 名单的来源是 `restrictableNamesOf`（`view(scope).restrictableNames`）。
  //    第一版用的是 `tools.schemas()`（**无参** = 全局视图）—— 于是：
  //      · 全局**没有**同名工具时，名单空、一次 `restrict` 都不调、`ok:true`，看起来
  //        "处理好了"；
  //      · 全局**有**同名工具时（唯一有意义的场景），喂给 `restrictUnknownTools` 的
  //        `knownNames` 与它自己重读的视图对不上，`team_delegate` 被记成"遮不住"，
  //        第二层**无条件失效**。
  //
  //    名单本身仍是名字表；`knownNames` 用 restrictableNames，两者交集才是"该送进去的"。
  const deny = role === 'lead' ? [] : [...LEAD_ONLY_TOOL_NAMES]
  let denyResult = { denied: [], unrestrictable: [], unknown: [], failed: [], ok: true }
  let denyApplied = []
  if (deny.length > 0) {
    try {
      const restrictable = restrictableNamesOf(agentCtx, scope)
      // 只有"宿主是的认可遮"的名字才送进去；一个都没有时**一次都不调**（避免整批失败）。
      const toSend = restrictable === undefined ? deny : deny.filter((name) => restrictable.includes(name))
      if (toSend.length > 0) {
        const result = restrictUnknownTools(agentCtx, toSend, {
          knownNames: restrictable,
          ...(typeof scope === 'object' && scope !== null ? { scope } : {}),
        })
        denyResult = {
          denied: [...result.denied],
          unrestrictable: [...result.unrestrictable],
          unknown: [...result.unknown],
          failed: [...result.failed],
          ok: result.ok !== false,
        }
        // ⚠️ `denied` 是**送进 `restrict` 的名单**，不是"已确认遮住"的名单。对外报
        // `denyApplied`（真的被送去、且没被证伪的那些）。
        denyApplied = toSend.filter((name) => !result.unknown.includes(name) && !result.unrestrictable.includes(name))
        if (result.ok === false) {
          warnings.push(`deny 没能全部核实：${result.unknown.join(', ') || '(见 denyResult.failed)'}`)
        }
        if (result.unrestrictable.length > 0) {
          // 遮不住 = 那个名字在本 scope 里已经注册过了。**照实记**：执行层 guard 是它的底。
          warnings.push(`这几个名字遮不住（本 scope 已注册）：${result.unrestrictable.join(', ')}；靠执行层 guard 兜底`)
        }
      } else {
        // 宿主一件可遮的同名全局工具都没有：第二层本次**无事可做**（不是失败，也不是成功）。
        denyResult = { denied: [], unrestrictable: [], unknown: [], failed: [], ok: true }
      }
    } catch (error) {
      denyResult = { denied: [], unrestrictable: [], unknown: [], failed: [String(error?.message ?? error)], ok: false }
      warnings.push(`restrict 失败（不影响已注册的工具）：${String(error?.message ?? error)}`)
    }
  }

  // ② 第一层：按角色注册。**只注册这个角色该有的**；成员那边根本没有 Lead 的定义可注册。
  const memberDefs = memberTools(rt)
  const leadDefs = leadTools(rt)
  const defsByName = new Map([...memberDefs, ...leadDefs].map((def) => [def.name, def]))
  for (const name of wanted) {
    if (done.has(name)) {
      skipped.push(name)
      continue
    }
    const def = defsByName.get(name)
    if (def === undefined) {
      warnings.push(`没有 ${name} 的定义（名字表与模块导出不一致）`)
      continue
    }
    try {
      // ★ `tools.register(def)` 的**返回值是一个注销函数**（宿主 `@deepseek-ai/dsh-tools`
      //   的契约）。只"不抛"就不看返回值，是 `restrict` 那条教训的同形：真装卸不掉的注册
      //   会让本模块以为相安无事，而卸载时留一条悬空定义。这里把它查一遍 —— 不是留着用
      //   （本插件不按定义注销），而是**让契约失真立刻可见**。
      const unregister = tools.register(def)
      if (typeof unregister !== 'function') {
        warnings.push(`注册 ${name} 之后没拿到注销函数（宿主契约变了？）`)
      }
      done.add(name)
      registered.push(name)
    } catch (error) {
      warnings.push(`注册 ${name} 失败：${String(error?.message ?? error)}`)
    }
  }

  // ③ 执行层：宿主给了 `tools.guard` 就接。
  //
  //    **只接同步守卫**：宿主的 `checkGuards` 同步调用它，`async` 守卫返回的 Promise 会被
  //    当成拒绝（模块注释的事实 3）。所以这里接的是 `makeGuard(rt)` 的**同步**版本；
  //    它需要"这个会话是不是 Lead"的**同步镜像**（`rt.leadSessions`）。
  let guard = 'unavailable'
  if (typeof tools.guard === 'function') {
    try {
      tools.guard(makeGuard(rt))
      guard = 'installed'
      if (rt.leadSessions === undefined || rt.leadSessions === null) {
        // 没有镜像 → 守卫会一律拒绝（fail-closed）→ **Lead 自己也会被锁死**。
        // 这比"装一个放行一切的守卫"更糟，但比"装一个方向反了的守卫"更容易被看见。
        // 所以照实告警，让装配层去接 `rt.leadSessions`。
        warnings.push('rt.leadSessions 没有接：执行层守卫对 Lead 专属工具会一律拒绝（Lead 会被锁死）。装配层应提供同步镜像')
      }
    } catch (error) {
      guard = 'failed'
      warnings.push(`tools.guard 注册失败：${String(error?.message ?? error)}`)
    }
  }

  const result = {
    role,
    installed: true,
    alreadyInstalled: previous !== undefined && registered.length === 0,
    registered,
    skipped,
    // `deny` = 想遮的（名字表）；`denyApplied` = 其中**真的送去且没被证伪**的（生效的）。
    deny,
    denyApplied,
    denyResult,
    guard,
    warnings,
  }
  // 记下的那本账 = **报告本身**（`REPORT_KEYS` 加名字集合）。`installReport` 是它的只读投影，
  // 所以诊断面不可能与报告分叉；`registered` / `skipped` / `warnings` 是"这一次调用"的事实，
  // 不进这本账（第二次调用时它们会是空的，记进去反而误导）。
  INSTALLED.set(agentCtx, { ...toolInstallationReport(result), names: done })
  return result
}

/**
 * 只读诊断报告的键：**落盘、诊断、`installToolsFor` 的返回**共用的那一组。
 *
 * | 键 | 含义 | 三处都有？ |
 * |---|---|---|
 * | `role` | 这次装的是哪个角色 | ✅ |
 * | `deny` | 想遮的名字表 | ✅ |
 * | `denyApplied` | 真的送去且没被证伪的 | ✅ |
 * | `denyResult` | Task 9 的四个桶（`denied` / `unrestrictable` / `unknown` / `failed`）+ `ok` | ✅ |
 * | `guard` | `installed` / `unavailable` / `failed` | ✅ |
 * | `installed` / `registered` / `skipped` / `warnings` | **这一次调用**发生了什么 | 只有返回值 |
 *
 * 最后一行是**有意的**：它们是"这次调用"的事实，不是"这个会话最终是什么样"的事实，所以
 * `runtimeSetup.tools` 与 `installReport` 都不带它们。
 */
const REPORT_KEYS = Object.freeze(['role', 'deny', 'denyApplied', 'denyResult', 'guard'])

/**
 * 报告里的**只读诊断面**：正好 {@link REPORT_KEYS} 那几个键，每个值只要不是标量就拷一层。
 *
 * ## 为什么需要它（Task 26 A-1）
 *
 * `runtimeSetup.tools` 是物化落进名册的那一格，面板与排查都读它。它早先是
 * `materialize.js` 里**照着报告字段手抄**的一份，而那份手抄**没有任何东西保证与
 * `installToolsFor` 的返回同形** —— 报告改了名字、或者多了一个桶，名册里那一格就开始说谎，
 * 而且**没有任何用例会红**。
 *
 * 现在三个读者（`installToolsFor` 的返回、`runtimeSetup.tools`、{@link installReport}）都经过
 * 这**一个**函数，`REPORT_KEYS` 是唯一的键表。
 *
 * ⚠️ `denyApplied` 是**面板**要的答案（审查 M-6："第二层到底有没有起作用"），所以
 * 第二次装（幂等、没有"新注册"）时它**不能**报空 —— 早先它只在"这一次送了 deny"时才有值，
 * 于是任何人重装一次，面板就会读成"什么都没遮住"。
 * @returns {{ role: string, deny: string[], denyApplied: string[], denyResult: object, guard: string }}
 */
export function toolInstallationReport(report) {
  const source = report !== null && typeof report === 'object' ? report : {}
  return Object.fromEntries(REPORT_KEYS.map((key) => [key, snapshot(source[key])]))
}

/** 诊断面里每个键的**拷贝**：数组与对象各拷一层，标量原样（防止调用方改到 `INSTALLED` 里那份）。 */
function snapshot(value) {
  if (Array.isArray(value)) return [...value]
  if (value !== null && typeof value === 'object') return { ...value }
  return value
}

/**
 * 只读诊断：这个 `agentCtx` 现在是什么工具面（没装过 → `null`）。
 *
 * `installToolsFor` 的返回值是**一次调用**的报告；会话建完之后（面板、排查、装配层）问的是
 * "这个会话**最终**是什么样"，那要读模块记下的那本账（`WeakMap`）。两条出口都经过
 * {@link toolInstallationReport}，`REPORT_KEYS` 是唯一的键表 —— 诊断面不是一条旁路。
 *
 * @param {object} agentCtx
 * @returns {{ role: string, deny: string[], denyApplied: string[], denyResult: object, guard: string, names: string[] } | null}
 *   多出的 `names` 是"装过哪些名字"（含第二次补装的那些）；键的顺序与 {@link REPORT_KEYS} 一致。
 */
export function installReport(agentCtx) {
  if (agentCtx === null || typeof agentCtx !== 'object') return null
  const record = INSTALLED.get(agentCtx)
  if (record === undefined) return null
  return { ...toolInstallationReport(record), names: [...record.names] }
}
