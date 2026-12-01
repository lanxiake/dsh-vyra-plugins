/**
 * 工具注册与作用域隔离（任务书 Task 21；`[DSB]` `tools.js:1836-1946` 的"共享定义 + 按 scope 注册"）。
 *
 * ## 两层，缺一不可
 *
 * | 层 | 做什么 | 为什么不够 / 为什么需要 |
 * |---|---|---|
 * | **第一层：不注册** | 成员的 `agentCtx.tools.register` 里**根本没有** `team_delegate` 这个定义 | 这是最强的一层：定义不在，模型看不到、也调不到 |
 * | **第二层：deny** | `restrict({ deny: <存在的 Lead 专属名字> })` 遮住**继承来的全局工具** | 宿主全局里可能有同名工具（别的插件、或未来的共享定义）；`tools.restrict` 只能遮全局，遮不住本 scope 已注册的 |
 * | **执行层：guard** | 宿主给了 `ctx.tools.guard(fn)` 就接上，任何工具执行前再判一次"这个会话能不能调它" | 前两层都是"看不见"；**"通过别的路径拿到了定义"** 只有执行层兜得住 |
 *
 * ## 三条硬事实（决定这里怎么写，别推翻）
 *
 * 1. **宿主 `tools.register(def)` 要完整定义**（`output.schema` + `output.render` + `execute`），
 *    没有"按名字转发"的 API（`lib/members/capabilities.js` 头注释）。
 * 2. **`tools.restrict({ deny })` 只遮继承来的全局工具**；对**本 scope 已注册**的名字会接受但
 *    遮不住；**未知名字整批失败**。所以 deny 名单必须先过
 *    `restrictUnknownTools`（它重读确认，返回 `denied/unrestrictable/unknown/ok`）。
 * 3. **`ctx.tools.guard` 不保证存在**。本插件**不假装**：有就接，没有就在报告里说
 *    `guard: 'unavailable'`。执行层的第一道底仍然是 Lead 工具自己的 `requireLead`
 *    （`lead.js`），`guard` 是它前面的那一层（`[DSB]` `tools.js:2290-2308` 的形状）。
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
 * **只有 Lead 能拿**的三个工具（名字表）。
 *
 * `team_status` 不在这里：它只是只读摘要，给 Lead 拿；成员**也不拿**（规格 §9.1 的成员表里
 * 没有它），这一点在 `installToolsFor` 里显式写出来，免得"没想过"被当成"有"。
 *
 * 这张表是**判据**：`installToolsFor` 的注册、deny 名单、执行层 guard 全从它来。
 * @type {ReadonlyArray<string>}
 */
export const LEAD_ONLY_TOOL_NAMES = Object.freeze(['team_list', 'team_delegate', 'team_halt'])

/** 成员工具的名字（三个角色都能拿）。 */
export const MEMBER_TOOL_NAMES = Object.freeze(['team_update', 'team_post', 'team_ask'])

/** Lead 拿的只读摘要（成员不拿）。 */
export const LEAD_EXTRA_TOOL_NAMES = Object.freeze(['team_status'])

/** 角色 → 这个角色应当拥有的**本插件**工具名（按注册顺序）。 */
const ROLE_TOOLS = Object.freeze({
  lead: Object.freeze(['team_list', 'team_delegate', 'team_status', 'team_halt', 'team_update', 'team_post', 'team_ask']),
  member: Object.freeze(['team_update', 'team_post', 'team_ask']),
})

/**
 * 每个 `agentCtx` 装过什么（`WeakMap`：`agentCtx` 被回收时自动清）。
 * @type {WeakMap<object, { role: string, names: Set<string>, deny: string[] }>}
 */
const INSTALLED = new WeakMap()

/**
 * 读一次"宿主**真的提供了**哪些工具名"，交给 `restrictUnknownTools` 的 `knownNames`。
 *
 * 为什么必须显式传（而不是让它自己探）：`restrictUnknownTools` 的默认探针读
 * `tools.schemas()` 与 `tools.view(...).restrictableNames`；**两者任一读不出/形状不对，
 * `served` 就是空集**，于是"要遮的名字一个都不在服务里" → 它一次 `restrict` 都不调、
 * `unknown` 为空、`ok: true` —— 看起来像"已经处理好了"，其实第二层一点都没做。
 *
 * 传 `knownNames` 不走这条捷径：名单里每个名字都按"宿主确实有它"对待，
 * 有就遮、遮不住就进 `unrestrictable` / `unknown`，**结论照实落进报告**。
 *
 * 读不到（没有 `schemas`、或它抛了）就返回名字表本身之外的 `undefined`：那时让
 * `restrictUnknownTools` 用它自己的探针，结论同样是照实的。
 *
 * @param {object} agentCtx
 * @returns {string[] | undefined}
 */
function servedNames(agentCtx) {
  const tools = agentCtx?.tools
  if (typeof tools?.schemas !== 'function') return undefined
  try {
    const list = tools.schemas()
    if (!Array.isArray(list)) return undefined
    const names = list.map((item) => (typeof item === 'string' ? item : item?.name)).filter((name) => typeof name === 'string')
    return names.length > 0 ? names : undefined
  } catch {
    return undefined
  }
}

/**
 * 判"这个会话是不是 Lead" —— 只经 `rt.locate`（Task 18 §8 的裁定：工具层不读 `exec.agent`
 * 的形状细节，也不自己扫名册）。
 *
 * @returns {Promise<boolean | null>} `true` / `false` / `null`（认不出来）。
 */
async function isLeadSession(rt, exec) {
  const sessionId = exec?.agent?.id ?? exec?.agent?.session?.id
  if (typeof sessionId !== 'string' || sessionId === '') return null
  try {
    const where = await rt.locate(sessionId)
    if (where === null || typeof where !== 'object') return null
    return where.isLead === true
  } catch {
    return null
  }
}

/**
 * 执行层兜底：一个"能不能调这个工具"的守卫。
 *
 * 规则（**fail-closed**）：目标是 Lead 专属工具、而会话不是 Lead（或认不出来）→ 拒绝；
 * 其余放行（本 scope 只注册了自己的工具，能走到这里就已经是允许的那几个）。
 *
 * @param {object} rt
 * @returns {(def: object, args: unknown, exec: unknown) => Promise<object | undefined>}
 */
function makeGuard(rt) {
  return async function guardTool(def, args, exec) {
    void args
    const name = typeof def?.name === 'string' ? def.name : ''
    if (!LEAD_ONLY_TOOL_NAMES.includes(name)) return undefined
    const lead = await isLeadSession(rt, exec)
    if (lead === true) return undefined
    return {
      ok: false,
      code: 'not-lead',
      message: `${name} 只给 Lead 用：这个会话${lead === false ? '是成员' : '的身份认不出来'}。`
        + '成员用 team_update 上报、team_post 发言、team_ask 问人。',
    }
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
export function installToolsFor(agentCtx, role, rt) {
  if (agentCtx === null || typeof agentCtx !== 'object') throw new TypeError('installToolsFor 需要 agentCtx')
  if (rt === null || typeof rt !== 'object') throw new TypeError('installToolsFor 需要 rt')
  const wanted = ROLE_TOOLS[role]
  if (wanted === undefined) throw new TypeError(`installToolsFor: role 只能是 lead / member，收到 ${JSON.stringify(role)}`)
  const tools = agentCtx.tools
  if (tools === null || typeof tools !== 'object' || typeof tools.register !== 'function') {
    // fail-closed：装不上就**别假装装上**（返回而不是静默成功）。
    return {
      role,
      installed: false,
      alreadyInstalled: false,
      registered: [],
      skipped: [...wanted],
      deny: [],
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

  // ① 第二层先做：deny。**必须在"注册自己的工具"之前**送 —— `tools.restrict` 对本 scope
  //    已注册的名字会接受但遮不住，`restrictUnknownTools` 会把它归成 `unrestrictable`。
  //    而 `team_delegate` 这些名字**恰好在 Lead 的注册表里**（同名的定义存在），所以顺序
  //    反过来会把每一个 Lead 专属名字都记成"遮不住"，第二层就形同虚设（第一版踩过）。
  //    名单只含**真的存在的**名字（未知名字会让容器的 restrict 整批失败）。
  const deny = role === 'lead' ? [] : [...LEAD_ONLY_TOOL_NAMES]
  let denyResult = { denied: [], unrestrictable: [], unknown: [], failed: [], ok: true }
  let denyApplied = []
  if (deny.length > 0) {
    try {
      const result = restrictUnknownTools(agentCtx, deny, { knownNames: servedNames(agentCtx) })
      denyResult = {
        denied: [...result.denied],
        unrestrictable: [...result.unrestrictable],
        unknown: [...result.unknown],
        failed: [...result.failed],
        ok: result.ok !== false,
      }
      // ⚠️ `denied` 是**送进 `restrict` 的名单**，不是"已确认遮住"的名单：一个名字即使
      // 不在全局里（这里没什么可遮的），它也会出现在 `denied` 里。所以对外报的是
      // **`unknown`**（遮不住 / 核实不了的），而 `denyApplied` 只留"确实要遮且没被证伪"的那些。
      denyApplied = deny.filter((name) => !result.unknown.includes(name) && !result.unrestrictable.includes(name))
      if (result.ok === false) {
        warnings.push(`deny 没能全部核实：${result.unknown.join(', ') || '(见 denyResult.failed)'}`)
      }
      if (result.unrestrictable.length > 0) {
        // 遮不住 = 那个名字在本 scope 里已经注册过了。**照实记**：执行层 guard 是它的底。
        warnings.push(`这几个名字遮不住（本 scope 已注册）：${result.unrestrictable.join(', ')}；靠执行层 guard 兜底`)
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
      tools.register(def)
      done.add(name)
      registered.push(name)
    } catch (error) {
      warnings.push(`注册 ${name} 失败：${String(error?.message ?? error)}`)
    }
  }

  // ③ 执行层：宿主给了 `tools.guard` 就接。
  let guard = 'unavailable'
  if (typeof tools.guard === 'function') {
    try {
      tools.guard(makeGuard(rt))
      guard = 'installed'
    } catch (error) {
      guard = 'failed'
      warnings.push(`tools.guard 注册失败：${String(error?.message ?? error)}`)
    }
  }

  INSTALLED.set(agentCtx, { role, names: done, deny })
  return {
    role,
    installed: true,
    alreadyInstalled: previous !== undefined && registered.length === 0,
    registered,
    skipped,
    // `deny` = 送进 `restrict` 的名单；`denyApplied` = 其中**没有被证伪**的那些（真正生效的）。
    deny,
    denyApplied,
    denyResult,
    guard,
    warnings,
  }
}

/**
 * 只读诊断：这个 `agentCtx` 装过什么（没装过 → `null`）。
 * @param {object} agentCtx
 * @returns {{ role: string, names: string[], deny: string[] } | null}
 */
export function installReport(agentCtx) {
  const record = INSTALLED.get(agentCtx)
  if (record === undefined) return null
  return { role: record.role, names: [...record.names], deny: [...record.deny] }
}
