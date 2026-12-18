/**
 * The single business implementation of every DSH console operation.
 *
 * One operation, two callers: the `dsh_console` agent tool and the Client panel
 * both land here. Nothing in this file knows which of them called it.
 *
 * The boundary in FORBIDDEN is the point of this plugin as much as the actions
 * are: an agent may change how the harness looks and is configured, never how
 * much authority it holds. See docs/superpowers/specs/2026-11-23-vyra-dsh-console-design.md §2.2.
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
 * Actions the console implements. `requiresClient` actions go through the Client half.
 *
 * `summary` is the plain-language, one-line explanation shown to people (and to
 * the model) in `console.actions`: what the action does, in words a non-expert
 * understands. `example`, where present, is a complete args object the caller
 * can copy and adjust. `target`, where present, names the args field that
 * identifies the operated object, so the confirmation gate can tell a malformed
 * call (no target) from a confirmable one (target named).
 */
export const ACTIONS = Object.freeze({
  'console.actions': { domain: 'console', mutating: false, destructive: false, requiresClient: false, summary: '先看这里：列出全部可用操作、是否会改动、以及被永久拒绝的操作' },
  'console.map': { domain: 'inventory', mutating: false, destructive: false, requiresClient: false, summary: '读取整机清单：已装插件、MCP、技能与工具（只看不改）' },
  'plugin.list': { domain: 'plugin', mutating: false, destructive: false, requiresClient: false, summary: '列出已安装的插件与插件包' },
  'plugin.setEnabled': { domain: 'plugin', mutating: true, destructive: false, requiresClient: false, summary: '启用或停用一个插件（可再启用恢复）', example: { name: '插件包名', enabled: true } },
  'plugin.install': { domain: 'plugin', mutating: true, destructive: false, requiresClient: false, summary: '按名称或来源安装一个插件包', example: { spec: '插件包名' } },
  'plugin.remove': { domain: 'plugin', mutating: true, destructive: true, requiresClient: false, target: 'name', summary: '卸载一个插件包（不可逆，需要用户确认）', example: { name: '插件包名' } },
  'model.list': { domain: 'model', mutating: false, destructive: false, requiresClient: false, summary: '列出可用模型服务商与当前默认模型' },
  'model.select': { domain: 'model', mutating: true, destructive: false, requiresClient: false, summary: '切换默认模型', example: { provider: '服务商id', model: '模型id' } },
  'settings.list': { domain: 'settings', mutating: false, destructive: false, requiresClient: false, summary: '列出设置命名空间' },
  'settings.get': { domain: 'settings', mutating: false, destructive: false, requiresClient: false, summary: '读取一个命名空间的设置', example: { ns: '命名空间' } },
  'settings.set': { domain: 'settings', mutating: true, destructive: false, requiresClient: false, summary: '修改一个命名空间的设置（patch 是要改的字段）', example: { ns: '命名空间', patch: {} } },
  'skill.list': { domain: 'catalog', mutating: false, destructive: false, requiresClient: false, summary: '列出已注册的技能' },
  'mcp.list': { domain: 'catalog', mutating: false, destructive: false, requiresClient: false, summary: '列出 MCP 服务与连接状态' },
  // A restart remounts the same configured entry, so it changes something real
  // but is recoverable by running it again: mutating, not destructive, and
  // therefore not behind the confirmation gate.
  'mcp.restart': { domain: 'catalog', mutating: true, destructive: false, requiresClient: false, summary: '重启一个 MCP 服务（可再重启恢复）', example: { name: 'MCP 服务名' } },
  'mcp.probe': { domain: 'catalog', mutating: false, destructive: false, requiresClient: false, summary: '探测一个 MCP 服务是否可达（只测不改）', example: { name: 'MCP 服务名' } },
  // The appearance actions are the only ones that MUST travel to the browser:
  // theme, layout and locale live in the Client realm, so `requiresClient` is
  // true for all of them and the Host half can only ask and relay the answer.
  // `appearance.state` is a read and is marked as one; the other six change what
  // the interface looks like. None of them changes what the agent may DO, so
  // none is destructive and none is behind the confirmation gate — switching a
  // theme is undone by switching back, not by asking the user first.
  'appearance.state': { domain: 'appearance', mutating: false, destructive: false, requiresClient: true, summary: '读取当前主题、语言与布局状态（只看不改）' },
  'appearance.setTheme': { domain: 'appearance', mutating: true, destructive: false, requiresClient: true, summary: '切换主题（跟随系统 / 浅色 / 深色），改错再切回即可' },
  'appearance.setFontSize': { domain: 'appearance', mutating: true, destructive: false, requiresClient: true, summary: '调整某类界面的字号', example: { role: '界面区域', px: 14 } },
  'appearance.toggleSidebar': { domain: 'appearance', mutating: true, destructive: false, requiresClient: true, summary: '展开或收起左侧栏' },
  'appearance.openRightbar': { domain: 'appearance', mutating: true, destructive: false, requiresClient: true, summary: '打开右侧栏' },
  'appearance.closeRightbar': { domain: 'appearance', mutating: true, destructive: false, requiresClient: true, summary: '关闭右侧栏' },
  'appearance.setLocale': { domain: 'appearance', mutating: true, destructive: false, requiresClient: true, summary: '切换界面语言' },
  // Interface driving. Every action reads or moves a surface that exists only in
  // the browser, so all of them are `requiresClient`. The reads are not
  // mutating; opening and closing change what the user sees but change no
  // configuration, and every one of them is undone by the user's next click —
  // so none is destructive and none sits behind the confirmation gate.
  'ui.list': { domain: 'ui', mutating: false, destructive: false, requiresClient: true, summary: '列出可打开的设置页、主面板、右栏与命令（先看这里知道能去哪）' },
  'ui.state': { domain: 'ui', mutating: false, destructive: false, requiresClient: true, summary: '读取当前开着什么界面（只看不改）' },
  'ui.open': { domain: 'ui', mutating: true, destructive: false, requiresClient: true, summary: '打开设置页 / 主面板 / 右栏，并回读确认真的打开了', example: { target: 'settings' } },
  'ui.close': { domain: 'ui', mutating: true, destructive: false, requiresClient: true, summary: '关闭设置弹窗', example: { target: 'settings' } },
  // The element layer. `ui.snapshot` is a read like `ui.list`; `ui.act` changes
  // the interface and is what makes it operable without coordinates.
  'ui.snapshot': { domain: 'ui', mutating: false, destructive: false, requiresClient: true, summary: '列出当前页面可点击/可输入的元素（弹窗打开时默认只看弹窗内；可用 query 只看含某关键词的元素）', example: { query: '保存' } },
  'ui.act': { domain: 'ui', mutating: true, destructive: false, requiresClient: true, summary: '像人一样操作一个元素：click 点击 / type 输入 / select 选择 / scroll 滚动到它 / hover 悬停 / dblclick 双击 / rightclick 右键 / clear 清空。可用 ref（先快照拿到）或直接用 name 按名字找', example: { name: '保存', action: 'click' } },
  // One tool call, several steps, executed in order inside the page. This is
  // the efficiency path: an agent that would otherwise spend a model round
  // trip per step (open → snapshot → click → state) spends one.
  'ui.batch': { domain: 'ui', mutating: true, destructive: false, requiresClient: true, summary: '一次调用连续执行多步界面操作（打开→点击→输入…），中途失败默认停下并报告第几步错了', example: { steps: [{ action: 'ui.open', args: { target: 'settings' } }, { action: 'ui.act', args: { name: '模型', action: 'click' } }] } },
  'ui.screenshot': { domain: 'ui', mutating: false, destructive: false, requiresClient: true, summary: '截取当前界面或指定区域（如 modal）为本地 PNG 图片并返回文件路径', example: { scope: 'modal' } },
  // A recorded walkthrough: the steps run in the page, the recording around them
  // is started and stopped by the host. Destructive-marked is wrong (nothing is
  // removed) but it IS irreversible in the sense that matters — it writes a
  // video file — so it stays out of the confirmation gate and reports the path
  // it wrote instead.
  'ui.record': { domain: 'ui', mutating: true, destructive: false, requiresClient: true, summary: '按步骤操作界面并录成视频文件（out 是保存路径）', example: { out: 'C:/Users/me/Desktop/demo.mp4', steps: [{ open: { target: 'settings' }, settle: 900 }] } },
  // Invoking a command runs whatever that command was written to do, which for
  // most of them changes something. Still not destructive: a command that is
  // irreversible declares itself so through its own confirmation, and this
  // plugin's gate must not pretend to be that gate.
  'ui.invoke': { domain: 'ui', mutating: true, destructive: false, requiresClient: true, summary: '触发一条界面命令（id 先用 ui.list 看）', example: { id: '命令id' } },
})

/**
 * 一句人话版的影响说明，供确认闸门回答时展示给用户看。
 *
 * 闸门只说「不可逆」还不够：用户（和模型转述给用户的那句话）需要知道到底
 * 要对什么做什么、装不装得回来。按动作给出具体影响；认不出的动作回退到
 * 通用句，而不是编一个看起来很具体的假影响。
 *
 * @param action - 动作名（裸名，如 `plugin.remove`）。
 * @param args - 调用方给的参数（可能为空对象）。
 * @returns 可读的影响说明。
 */
export function confirmImpact(action, args = {}) {
  if (action === 'plugin.remove') {
    const name = typeof args?.name === 'string' && args.name !== '' ? args.name : '该插件包'
    return `将卸载插件包「${name}」。卸载后需要重新安装才能恢复，此操作不可逆，请先向用户确认。`
  }
  if (action === 'jobs.kill' || action === 'console.jobs.kill') {
    const id = typeof args?.id === 'string' && args.id !== '' ? args.id : '该后台任务'
    return `将终止后台任务「${id}」。任务被终止后无法恢复，请先向用户确认。`
  }
  return '该操作不可逆，执行前请先向用户确认。'
}

/**
 * 调用参数是否点名了要操作的对象（动作表用 `target` 字段声明）。
 *
 * 确认闸门拦下一次调用时说「加 confirm: true 再跑一次」——如果这次调用
 * 本身就缺了目标字段（没写要卸载哪个插件），用户确认了也只是把参数错误
 * 推迟到第二遍。所以闸门先让位置给域处理器的参数校验：没点名目标时
 * 不触发闸门，由处理器回答「缺哪个字段」。
 *
 * @param spec - 动作表行（可能带 `target`）。
 * @param args - 调用方给的参数。
 * @returns true 表示参数已点名目标（或该动作根本不需要目标）。
 */
function namesItsTarget(spec, args) {
  const target = spec?.target
  if (typeof target !== 'string' || target === '') return true
  const value = args?.[target]
  return typeof value === 'string' && value !== ''
}

/**
 * 一行动作的完整描述（动作表对外的唯一形状）。
 *
 * `listActions()` 与 `console.actions` 域回答都走这里，避免两处各拼一半
 * 字段、加一个字段就漂移一处。风险等级由spec派生：不可逆=high（需要确认）、
 * 会改动=medium、只读=low；确认提示只在不可逆动作上出现。
 *
 * @param name - 动作名（裸名）。
 * @param spec - ACTIONS 表行。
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
 * A tool return value is snapshotted as lossless JSON
 * (`dsh-tools/src/pipeline.ts` snapshotToolValue → `dsh-util-values`
 * walkJsonValue). That walk visits the value recursively, so a key holding
 * `undefined` — at any depth, not only the top level — makes the whole value
 * unserializable and the snapshot fails as INVALID_TOOL_OUTPUT. An optional
 * field must therefore be omitted, never assigned as `undefined`.
 *
 * This filters one level. Use {@link presentDeep} for a value that came from
 * elsewhere and may carry `undefined` below its own top-level keys.
 */
export function present(entries) {
  const out = {}
  for (const [key, value] of Object.entries(entries)) {
    if (value !== undefined) out[key] = value
  }
  return out
}

/**
 * Recursively drop every `undefined`-valued key from a value read off a service.
 *
 * `present` guards the keys this plugin writes itself, but a value passed
 * through from a service (a settings descriptor, a package manager result) can
 * carry `undefined` deeper down, where `present` cannot see it — and the
 * snapshot walk that enforces lossless JSON visits every level, so one such
 * value rejects the whole result.
 *
 * A key is dropped entirely. Inside an array a gap is not representable in JSON
 * and cannot be dropped without renumbering the entries, so an array holding an
 * `undefined` element is itself dropped rather than silently shortened: a gap
 * means the producer's data is not JSON, and reporting less is better than
 * reporting something that did not happen.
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
 * Build the console over a Cordis context.
 *
 * @param ctx a Cordis context, or a bare `{ get }` stub in tests.
 * @param handlers optional `{ [domain]: (ctx, request) => Promise<object> }`; later
 *   tasks pass their domain in, so this file never imports a service directly.
 *   Every domain in this plugin has the signature `(ctx, { action, args, spec })`.
 * @param options `confirmDestructive` makes a destructive action refuse until the
 *   caller re-runs it with `confirm: true`.
 */
export function createConsole(ctx, handlers = {}, options = {}) {
  async function dispatch(action, args = {}) {
    // OWN properties only, and this is a correctness requirement rather than a
    // style choice. `FORBIDDEN[action]` walks the prototype chain, so every
    // inherited `Object.prototype` name matched: a caller sending
    // `action: "toString"` — or `"constructor"`, `"valueOf"`, `"__proto__"` —
    // was told a real operation is forbidden when no such operation exists, and
    // the spread of a function put NO `reason` and NO `alternative` in the
    // envelope. That breaks the contract this whole boundary rests on: a
    // refusal must always explain itself and name the user-facing alternative,
    // because that text is what the model and the panel show a person.
    //
    // `hasOwn` is the same guard `client.js`'s `OPS` lookup already carries for
    // the same reason. It is a LOOKUP change only: FORBIDDEN is still decided
    // first, before the ACTIONS lookup and before the confirmation gate, so no
    // option and no action name can make a forbidden operation confirmable.
    if (Object.hasOwn(FORBIDDEN, action)) {
      return { status: 'forbidden', action, ...FORBIDDEN[action] }
    }
    // The SAME prototype hazard, one line down, and the same fix. `ACTIONS` is
    // an object literal, so `ACTIONS[action]` answers a function for every
    // inherited name — truthy, so the `!spec` guard below never fired and
    // `"toString"` fell through to `spec.domain === undefined`, reported as
    // "no handler for domain undefined". The honest answer is that no such
    // action exists, which is what `hasOwn` restores.
    const spec = Object.hasOwn(ACTIONS, action) ? ACTIONS[action] : undefined
    if (!spec) {
      return { status: 'error', action, reason: `unknown action "${action}"` }
    }
    // Checked after FORBIDDEN and before the handler: the authority boundary is
    // decided first, so no option can make a forbidden action confirmable.
    // `namesItsTarget` keeps a malformed call (no object named) out of the
    // gate, so its parameter error is reported first instead of being masked
    // by "confirm it and re-run" advice that cannot succeed either.
    if (spec.destructive && options.confirmDestructive && args.confirm !== true && namesItsTarget(spec, args)) {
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
    return handler(ctx, { action, args, spec })
  }

  return {
    dispatch,
    listActions: () =>
      Object.entries(ACTIONS).map(([name, spec]) => actionMeta(name, spec)),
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
