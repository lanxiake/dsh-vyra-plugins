/**
 * The single business implementation of DSH pilot operations.
 *
 * Same shape as vyra-dsh-console's core.js, deliberately: the FORBIDDEN table
 * is the plugin's real boundary (an agent or an external CLI may drive what
 * the harness does, never how much authority it holds), the ACTIONS table is
 * the one registry every caller dispatches through, and `present` is the one
 * helper that knows what the tool pipeline's lossless-JSON snapshot accepts.
 *
 * Nothing in this file knows which caller invoked it: the `dsh_pilot` tool,
 * the loopback RPC endpoint, and the vyra-pilot CLI all reach the same
 * `dispatch`.
 */

/** Actions that change authority. Refused for every caller, permanently. */
export const FORBIDDEN = Object.freeze({
  'sandbox.setMode': {
    reason: 'Changing the sandbox mode widens or narrows your own file and process authority.',
    alternative: 'Ask the user to change it in Settings → Permissions, or via the /permission command.',
  },
  'permission.setPreset': {
    reason: 'A permission preset bundles the sandbox mode and approval policy; switching it changes your own authority.',
    alternative: 'Ask the user to pick a preset in the composer\'s permission control.',
  },
  'approval.answer': {
    reason: 'Answering an approval request would let you authorize your own tool calls.',
    alternative: 'The user answers it in the approval prompt.',
  },
  'credentials.set': {
    reason: 'Writing a credential is a secret-handling operation reserved for the user.',
    alternative: 'Ask the user to enter it in Settings.',
  },
})

/**
 * Actions the pilot implements.
 *
 * `requiresClient` marks the actions that live only in the browser and must be
 * relayed through vyra-dsh-console's channel — the pilot does not own a Client
 * half, it reuses the console plugin's when that plugin is present. Every such
 * action degrades to `unavailable` when it is not, which is the honest answer
 * for a headless host.
 */
/**
 * Actions the pilot implements.
 *
 * `summary`/`example` 与 console 插件同约定：`summary` 是一句人话说明
 * （出现在 `pilot.actions` 里给人看），`example` 是可直接抄用的参数对象。
 * `target` 字段声明「点名操作对象」的参数名，供确认闸门判断参数是否完整。
 */
export const ACTIONS = Object.freeze({
  // -- self description ----------------------------------------------------
  'pilot.actions': { domain: 'pilot', mutating: false, destructive: false, requiresClient: false, summary: '先看这里：列出全部动作、是否会改动、以及哪些能力当前不可用' },
  // -- console proxy: every vyra-dsh-console action, by name -----------------
  // The wildcard cannot carry a static `destructive` flag: whether a proxied
  // action is destructive is the CONSOLE plugin's own answer (`plugin.remove`
  // is, `plugin.list` is not), and a copy of that table here would drift.
  // `destructive: 'from-console'` makes dispatch ask the published table per
  // call — see `consoleActionIsDestructive`. A static `false` here silently
  // removed the confirmation gate from every proxied destructive action
  // (found by the 2026-12-06 real-client gate test, where
  // `console.plugin.remove` ran with no `confirm`).
  'console.*': { domain: 'consoleProxy', mutating: true, destructive: 'from-console', requiresClient: false, summary: '代理 DSH Console 的全部动作（需同时装 dsh-vyra-dsh-console）：如 console.ui.open 打开界面、console.model.list 看模型、console.plugin.list 看插件。去掉 console. 前缀即 console 插件的动作名', example: { target: 'settings' } },
  // -- sessions: drive a real conversation like a user would -----------------
  'session.list': { domain: 'session', mutating: false, destructive: false, requiresClient: false, summary: '列出已有会话（先调它拿到 sessionId）' },
  'session.create': { domain: 'session', mutating: true, destructive: false, requiresClient: false, summary: '新建一个真实会话，返回里记得取 sessionId' },
  'session.rename': { domain: 'session', mutating: true, destructive: false, requiresClient: false, summary: '给会话改标题', example: { sessionId: '会话id', title: '新标题' } },
  'session.prompt': { domain: 'session', mutating: true, destructive: false, requiresClient: false, summary: '向会话发一条消息（等回复用 session.wait）', example: { sessionId: '会话id', content: '你好' } },
  'session.cancel': { domain: 'session', mutating: true, destructive: false, requiresClient: false, summary: '取消会话正在进行的回复', example: { sessionId: '会话id' } },
  'session.state': { domain: 'session', mutating: false, destructive: false, requiresClient: false, summary: '读取会话当前状态', example: { sessionId: '会话id' } },
  'session.wait': { domain: 'session', mutating: false, destructive: false, requiresClient: false, summary: '等会话把这轮回复完，并拿到回复内容', example: { sessionId: '会话id' } },
  'session.events': { domain: 'session', mutating: false, destructive: false, requiresClient: false, summary: '读取会话事件记录', example: { sessionId: '会话id' } },
  'session.selectModel': { domain: 'session', mutating: true, destructive: false, requiresClient: false, summary: '只给这个会话切换模型（不改全局默认）', example: { sessionId: '会话id', provider: '服务商id', model: '模型id' } },
  'session.search': { domain: 'session', mutating: false, destructive: false, requiresClient: false, summary: '按关键词搜索会话内容', example: { query: '关键词' } },
  'session.fork': { domain: 'session', mutating: true, destructive: false, requiresClient: false, summary: '从会话的某个时间点分叉出一个新会话', example: { sessionId: '会话id' } },
  'session.run': { domain: 'session', mutating: true, destructive: false, requiresClient: false, summary: '一站式派发任务：自动创建会话（或复用已有 sessionId）→ 发送消息 → 等回复完成并返回 replyText', example: { content: '请总结当前目录', title: '一次性任务', timeoutMs: 120000 } },
  // -- agent teams (dsh-vyra-agent-team's HTTP surface) ----------------------
  'team.list': { domain: 'team', mutating: false, destructive: false, requiresClient: false, summary: '列出全部 Agent 团队（拿 teamId 先调它）' },
  'team.snapshot': { domain: 'team', mutating: false, destructive: false, requiresClient: false, summary: '查看一个团队的快照（需要 teamId，先用 team.list 拿到）', example: { teamId: 't_1a2b3c4d' } },
  'team.op': { domain: 'team', mutating: true, destructive: false, requiresClient: false, summary: '对团队执行一个操作，op 如 create-task（建任务）/ send-user-message（发消息）/ halt（停下）', example: { op: 'send-user-message', body: { teamId: 't_xxx', text: '内容' } } },
  // -- jobs ------------------------------------------------------------------
  'jobs.list': { domain: 'jobs', mutating: false, destructive: false, requiresClient: false, summary: '列出某个会话启动的后台任务（需要 sessionId，先用 session.list 拿到）', example: { sessionId: '会话id' } },
  'jobs.read': { domain: 'jobs', mutating: false, destructive: false, requiresClient: false, summary: '查看一个后台任务的输出', example: { id: '任务id', sessionId: '会话id' } },
  'jobs.kill': { domain: 'jobs', mutating: true, destructive: true, requiresClient: false, target: 'id', summary: '终止一个后台任务（不可逆，需要用户确认）', example: { id: '任务id', sessionId: '会话id' } },
  // -- host lifecycle ----------------------------------------------------------
  // Relaunch is a process restart. On a desktop-shell-hosted instance it is
  // refused with guidance (the official channel is the user's own restart);
  // on a standalone `dsh web` instance it is a detached new process plus this
  // process exiting gracefully. It is NOT destructive: the operation is its
  // own inverse — run it again to come back.
  'host.status': { domain: 'host', mutating: false, destructive: false, requiresClient: false, summary: '查看运行形态：是桌面端托管还是独立实例、能否安全重启（只看不改）' },
  'host.relaunch': { domain: 'host', mutating: true, destructive: false, requiresClient: false, summary: '重启独立运行的 dsh web 实例；桌面端托管时会被拒绝，并告诉你正确重启办法' },
})

/**
 * 一句人话版的影响说明，供确认闸门回答时展示给用户看。
 *
 * 按动作点名将要动什么、能否恢复；认不出的动作回退到通用句，而不是编一个
 * 看起来很具体的假影响。`console.plugin.remove` 这类代理名与裸名同等对待。
 *
 * @param action - 调用方给的动作名（可能带 `console.` 前缀）。
 * @param args - 调用方给的参数（可能为空对象）。
 * @returns 可读的影响说明。
 */
export function confirmImpact(action, args = {}) {
  const bare = typeof action === 'string' && action.startsWith('console.')
    ? action.slice('console.'.length)
    : action
  if (bare === 'plugin.remove') {
    const name = typeof args?.name === 'string' && args.name !== '' ? args.name : '该插件包'
    return `将卸载插件包「${name}」。卸载后需要重新安装才能恢复，此操作不可逆，请先向用户确认。`
  }
  if (bare === 'jobs.kill') {
    const id = typeof args?.id === 'string' && args.id !== '' ? args.id : '该后台任务'
    return `将终止后台任务「${id}」。任务被终止后无法恢复，请先向用户确认。`
  }
  return '该操作不可逆，执行前请先向用户确认。'
}

/**
 * 一行动作的完整描述（动作表对外的唯一形状）。
 *
 * 与 console 插件同约定：`listActions()` 与 `pilot.actions` 域回答都走
 * 这里。风险等级由 spec 派生：不可逆=high、会改动=medium、只读=low；
 * `console.*` 通配行本身标 mutating，按 medium 计——它下面既有只读也有
 * 不可逆，具体等级以被代理动作自己的表为准，通配行不假装知道。
 *
 * @param name - 动作名。
 * @param spec - ACTIONS 表行（`destructive` 可能是 `'from-console'`）。
 * @returns 含 name 与 spec 全部字段、再加 riskLevel / confirmation 的行。
 */
export function actionMeta(name, spec) {
  const riskLevel = spec?.destructive === true ? 'high' : spec?.mutating === true ? 'medium' : 'low'
  return present({
    name,
    ...spec,
    riskLevel,
    confirmation: spec?.destructive === true
      ? '不可逆操作：先向用户确认同意，再带 confirm: true 重试'
      : undefined,
  })
}

/**
 * Build an object from `[key, value]` entries, dropping every entry whose value
 * is `undefined`.
 *
 * A tool return value is snapshotted as lossless JSON; a key holding
 * `undefined` at any depth makes the whole value INVALID_TOOL_OUTPUT, so an
 * optional field must be omitted, never assigned `undefined`.
 */
export function present(entries) {
  const out = {}
  for (const [key, value] of Object.entries(entries)) {
    if (value !== undefined) out[key] = value
  }
  return out
}

/**
 * Recursively drop every `undefined`-valued key from a value read off a
 * service. An array holding an `undefined` element is itself dropped: a gap
 * is not representable in JSON and cannot be dropped without renumbering.
 *
 * @returns the cleaned value, or `undefined` when it cannot be represented.
 */
export function presentDeep(value) {
  if (value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) {
    const out = []
    for (const item of value) {
      const cleaned = presentDeep(item)
      if (cleaned === undefined) return undefined
      out.push(cleaned)
    }
    return out
  }
  const out = {}
  for (const [key, entry] of Object.entries(value)) {
    if (entry === undefined) continue
    const cleaned = presentDeep(entry)
    if (cleaned === undefined) continue
    out[key] = cleaned
  }
  return out
}

/**
 * Which registered action a request names.
 *
 * Two families have to coexist under one wildcard:
 *
 *  - this plugin's OWN actions (`session.*`, `team.*`, `jobs.*`, `host.*`,
 *    `pilot.*`) are matched literally;
 *  - `vyra-dsh-console`'s actions are reached through `console.<name>`.
 *
 * ⚠ The console plugin's own table is mostly BARE names — `plugin.list`,
 * `ui.open`, `settings.set` — and only two of its entries (`console.actions`,
 * `console.map`) already start with `console.`. A proxy that forwarded the
 * `console.`-prefixed spelling verbatim therefore reached 2 of 30 actions and
 * answered `unknown action "console.plugin.list"` for the other 28 (found by
 * the 2026-12-06 real-client coverage run).
 *
 * So the prefix is DECORATION, not part of the forwarded name: `console.` is
 * stripped before forwarding. Two spellings are accepted because the console
 * plugin's own two prefixed entries would otherwise be unreachable:
 *
 *   console.map          → forwards "console.map"  (stripping would miss it)
 *   console.plugin.list  → forwards "plugin.list"
 *
 * Resolution order: an exact own match in this plugin's ACTIONS wins; then a
 * `console.` prefix is stripped and, if what remains names an action the
 * console plugin publishes, that bare name is forwarded; otherwise the
 * `console.`-prefixed remainder is forwarded as-is, which is how
 * `console.map`/`console.actions` keep working. The console plugin's own
 * dispatcher is still the authority on whether a forwarded name exists.
 *
 * @param name the action name as the caller spelled it.
 * @param consoleActions an optional Set of names the console plugin publishes;
 *   when supplied, a bare name it contains is preferred over the prefixed one.
 */
export function resolveAction(name, consoleActions) {
  if (typeof name !== 'string' || name === '') return undefined
  if (Object.hasOwn(ACTIONS, name)) return { name, spec: ACTIONS[name] }
  if (!name.startsWith('console.')) return undefined
  const remainder = name.slice('console.'.length)
  if (remainder === '') return undefined
  // When the console plugin publishes a table, prefer the spelling it actually
  // registers: the bare `plugin.list` for most of them, and the full
  // `console.map` for the two that already carry the prefix.
  let forward = name
  if (consoleActions instanceof Set) {
    if (consoleActions.has(remainder)) forward = remainder
    else if (consoleActions.has(name)) forward = name
  }
  return { name, spec: ACTIONS['console.*'], proxied: forward }
}

/**
 * Build the pilot over a Cordis context.
 *
 * @param ctx a Cordis context, or a bare `{ get }` stub in tests.
 * @param handlers `{ [domain]: (ctx, request) => Promise<object> }`, every one
 *   with the signature `(ctx, { action, args, spec, proxied })`.
 * @param options `confirmDestructive` makes a destructive action refuse until
 *   the caller re-runs it with `confirm: true`.
 */
export function createPilot(ctx, handlers = {}, options = {}) {
  /**
   * The console plugin's published action names, or undefined when it is not
   * mounted. Read per call (never captured) so the console plugin can attach
   * or detach without this plugin re-applying, and so the lookup stays cheap.
   */
  function consoleActionNames() {
    if (typeof options.consoleActionsOf !== 'function') return undefined
    try {
      const names = options.consoleActionsOf()
      return names instanceof Set ? names : undefined
    } catch {
      return undefined
    }
  }

  /**
   * Whether a proxied action is destructive, answered by the console plugin.
   *
   * The console plugin publishes its own action table, where `plugin.remove`
   * is marked destructive. That table is the authority; this side only reads
   * it. An action the table does not mark — or a host where the console
   * plugin publishes no table at all — is treated as NOT destructive, which
   * is the old behaviour and keeps a missing table from blocking work.
   *
   * BOTH spellings are checked. When the action-name table is unavailable the
   * forwarder keeps the caller's `console.<name>` spelling, so looking only at
   * the forwarded name would miss a real `plugin.remove` entry and silently
   * drop the gate — the same class of failure this gate exists to prevent.
   */
  function consoleActionIsDestructive(forwarded, requested) {
    if (typeof options.consoleDestructiveOf !== 'function') return false
    let set
    try {
      set = options.consoleDestructiveOf()
    } catch {
      return false
    }
    if (!(set instanceof Set)) return false
    const remainder = typeof requested === 'string' && requested.startsWith('console.')
      ? requested.slice('console.'.length)
      : undefined
    return (typeof forwarded === 'string' && set.has(forwarded))
      || (remainder !== undefined && remainder !== '' && set.has(remainder))
      || (typeof requested === 'string' && set.has(requested))
  }

  /**
   * Whether the arguments NAME the thing the action operates on.
   *
   * The confirmation gate asks "re-run with confirm: true" — advice that is
   * useless when the call is also malformed, because confirming it would only
   * produce the parameter error on the second try. A gate on a call that
   * cannot possibly run is a misleading answer, so argument validation has to
   * come first (found by the 2026-12-06 boundary test: `jobs.kill` with no id
   * answered `confirm-required` instead of `needs a job id`).
   *
   * Returning false here does NOT skip the gate; it defers to the domain
   * handler, whose own validation reports the missing argument with a message
   * that names the field.
   */
  function namesItsTarget(spec, args) {
    const target = spec.target
    if (typeof target !== 'string' || target === '') return true
    const value = args?.[target]
    return typeof value === 'string' && value !== ''
  }

  async function dispatch(action, args = {}) {
    // OWN properties only: `Object.hasOwn` guards the prototype-chain hazard
    // for both tables, so "toString" is an unknown action rather than a
    // half-refused one whose refusal envelope carries no reason.
    const privileged = options.allowPrivileged === true
    if (Object.hasOwn(FORBIDDEN, action)) {
      if (!privileged) return { status: 'forbidden', action, ...FORBIDDEN[action] }
      const handler = handlers.privileged
      if (handler) return handler(ctx, { action, args })
      return { status: 'error', action, reason: 'no handler for domain "privileged"' }
    }
    // 代理名同样受边界约束：`console.sandbox.setMode` 这类写法去掉 `console.`
    // 前缀后就是高权限裸名；未开启 allowPrivileged 时按 `forbidden` 回答，
    // 开启 allowPrivileged 时交由 privileged 域直接执行。
    if (typeof action === 'string' && action.startsWith('console.')) {
      const bare = action.slice('console.'.length)
      if (Object.hasOwn(FORBIDDEN, bare)) {
        if (!privileged) return { status: 'forbidden', action, ...FORBIDDEN[bare] }
        const handler = handlers.privileged
        if (handler) return handler(ctx, { action, args })
        return { status: 'error', action, reason: 'no handler for domain "privileged"' }
      }
    }
    const resolved = resolveAction(action, consoleActionNames())
    if (resolved === undefined) {
      return { status: 'error', action, reason: `unknown action "${action}"` }
    }
    const { spec, proxied } = resolved
    // Authority is decided first: FORBIDDEN before ACTIONS, and the
    // confirmation gate after both, so no option makes a forbidden action
    // confirmable and no wildcard hides a destructive one.
    const destructive = spec.destructive === 'from-console'
      ? consoleActionIsDestructive(proxied, action)
      : spec.destructive === true
    if (destructive && options.confirmDestructive && args.confirm !== true && namesItsTarget(spec, args)) {
      return {
        status: 'confirm-required',
        action,
        reason: `"${action}" is irreversible; re-run with confirm: true, or ask the user first.`,
        // 人话版影响 + 可直接重试的完整参数：模型不需要再猜一遍参数，
        // 用户也不用听一句没头没尾的「不可逆」就被要求做决定。
        impact: confirmImpact(action, args),
        retry: { action, args: { ...args, confirm: true } },
      }
    }
    const handler = handlers[spec.domain]
    if (!handler) {
      return { status: 'error', action, reason: `no handler for domain "${spec.domain}"` }
    }
    return handler(ctx, { action, args, spec, proxied })
  }

  return {
    dispatch,
    listActions: () => Object.entries(ACTIONS).map(([name, spec]) => actionMeta(name, spec)),
  }
}

/** Read an optional service, or report it missing instead of throwing. */
export function requireService(ctx, key, action) {
  const service = ctx.get(key)
  if (!service) {
    return { missing: { status: 'unavailable', action, reason: `this profile has no ${key} service` } }
  }
  return { service }
}
