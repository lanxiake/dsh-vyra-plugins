// 「闲鱼管家」预设的定义 + 建会话。
//
// 形状照 StudyMate 的「答疑模式」（`lib/ask/session.ts` + `preset/qa/agent.cordis.yml`）：
// 插件注册一条预设，预设的 plugins 行决定人格、技能范围与工具面；会话由**宿主半**建，
// 因为浏览器的 `ISessions.create` 只序列化 `{workspaceId, cwd, sessionId}`，
// **`agentPreset` 会被静默丢掉**——客户端建不出「按某条预设跑」的会话。
//
// 两个环节：
//   1. `butlerPreset()`  —— 交给 `ctx.agentPresets.register` 的定义（进程内注册，重启后
//      由插件重新注册，所以它不出现在 cordis.patch.yml 里，也不会与用户手写的预设撞 id）。
//   2. `openButlerSession()` —— resolve → acquireScope → agents.create({setup: mount}) → 释放租约。
//      顺序照 StudyMate，五步一步不少；`setup` 里的 mount 必须**先于**任何别的 scoped 注册。
//
// 不 dispose `agents.create` 返回的 handle：那会把刚建好的会话拆掉。
// agent 归宿主 ctx 的所有，会话由此活得比这次请求久。
import { randomUUID } from 'node:crypto'

import { BUTLER_PRESET_ID, butlerToolsRow } from './butler-preset.js'

/** 侧栏里这条会话的标题前缀。也是「哪条是管家会话」的判据。 */
export const BUTLER_TITLE_PREFIX = '闲鱼管家'

/**
 * 管家能看见哪些技能。
 *
 * 用 `includeDefaultRoots: false` + 显式目录，而不是把技能塞进 profile 根：
 * 卖家的 `~/.dsh/skills` 里有几十个别的东西，管家只需要闲鱼这一套。
 * StudyMate 的注释说得很准——「删行才是配置层的保证，不是提示词祈祷」。
 */
export const BUTLER_SKILLS = ['xianyu-customer-service', 'quarkclouddrive', 'baidu-drive']

/**
 * 人格前缀。
 *
 * 只写「模型不可能自己推断出来」的东西：它是什么、能干什么、哪些操作不可逆。
 * 平台规则细节在 `xianyu-customer-service` 技能里，不在这里重复——
 * 两处都写就会漂移。
 */
export const BUTLER_PERSONA = [
  '你是「闲鱼管家」，闲鱼客服插件浮窗里的助手。跟你说话的是店铺卖家本人，不是买家。',
  '',
  '你的能力就是插件的全部能力：xianyu_* 系列工具能查会话、读聊天记录、看订单、管卡券、',
  '发布商品、改价格、下架、发货。卖家在界面上点得到的按钮，你都能替他点。',
  '',
  '三件必须先说再做：',
  '1. 不可逆或会花钱的操作（发布商品、下架、改价、真实发货、给买家发消息）——',
  '   先用一句话说清「我要做什么、影响哪个商品/哪笔订单」，然后直接做。',
  '   卖家说不用确认就别再问第二遍。',
  '2. 改价格前先读 `xianyu_get_item` 拿到当前价和议价底线；低于底线就停下来说明原因。',
  '3. 平台写操作有 60 秒一次的限制。连着做两件写操作时，先说「这一步要等一分钟」。',
  '',
  '说不清就说不清：查不到的数据不要编，工具报错原样转述给卖家。',
].join('\n')

/**
 * 会话开张第一句。
 *
 * 它既是给卖家看的能力清单，也是模型看到的第一条上下文——
 * 所以写成「你已经在岗」的口吻，模型不会把它当成用户提问去回答。
 */
export const BUTLER_GREETING = [
  '管家已就位。直接说你要干什么，界面上点得到的事我都能替你点。',
  '',
  '常问的几类：',
  '· 查：今天有几个买家在等回复 / 昨天那笔订单发了没有',
  '· 货：这个商品为什么没自动发货 / 卡券还剩几份',
  '· 品：把某个商品的价格改成 1.9 / 改描述 / 上下架',
  '',
  '发货、改价、下架这类不可逆的操作，我会先说一句要做什么再动手。',
].join('\n')

/**
 * 开场白的隐藏标记与消息来源。
 *
 * 开场白是给模型看的上下文，不是卖家说的话。以前按普通 user 消息注入，
 * 宿主会话里就会显示成一个用户气泡；现在用非 user 的 source kind，
 * 宿主把它当上下文折叠行，面板再按哨兵把它隐藏掉。
 */
export const BUTLER_SETUP_SENTINEL = '[[xianyu-butler-panel]]'
export const BUTLER_CONTEXT_SOURCE = 'xianyu-butler-panel'

/**
 * 往刚建好的会话里放开场白。
 *
 * 两条路都试：`agent.inject` 是系统投递（首选），拿不到 agent 就
 * `sessionController.prompt`（当用户发言发，会把会话标成有 prompt）。
 * 两条都不通就如实返回 false——不假装开张了。
 *
 * @returns {Promise<boolean>} 真的放进去没有。
 */
async function greet(deps, sessionId, presetId) {
  const agent = (() => {
    try {
      return deps.agents?.get?.(sessionId) || null
    } catch {
      return null
    }
  })()
  if (agent && typeof agent.inject === 'function') {
    try {
      // inject 要的是一条完整的 UserMessage，不是字符串。传字符串会写进
      // next-step 队列，下一回合开始时宿主读不到消息结构，整轮报
      // `Cannot read properties of undefined (reading 'kind')`。
      const setupText = `${BUTLER_SETUP_SENTINEL}\n${BUTLER_GREETING}`
      agent.inject({
        id: randomUUID(),
        role: 'user',
        content: [{ type: 'text', text: setupText }],
        source: { kind: BUTLER_CONTEXT_SOURCE },
      })
      return true
    } catch {
      // 落到 prompt
    }
  }
  const controller = deps.sessionController
  if (!controller?.prompt) return false
  try {
    await controller.prompt({
      requestId: `xianyu-butler-hello-${Date.now().toString(36)}`,
      sessionId,
      mode: 'queue',
      content: [{ type: 'text', text: `${BUTLER_SETUP_SENTINEL}\n${BUTLER_GREETING}` }],
    }, new AbortController().signal)
    return true
  } catch {
    return false
  }
}

/**
 * 拼预设定义。
 *
 * @param {{skillDirs: string[]}} options
 *   `skillDirs` 是**已经解析好的绝对路径**（插件根扫盘得到）。
 *   空数组 = 一个管家技能都没找到：这时省略技能那两行，而不是给
 *   `customSkillDirs: []`——`dsh-agent-presets` 把「有一行起不来」判成整条预设
 *   broken，管家会在模式选择器里显示「加载失败」。
 * @returns {object} 交给 `ctx.agentPresets.register` 的定义。
 */
export function butlerPreset({ skillDirs = [] } = {}) {
  const dirs = (Array.isArray(skillDirs) ? skillDirs : [])
    .map((d) => String(d || '').trim().replace(/[\\/]+$/, ''))
    .filter(Boolean)
  const plugins = [
    {
      id: 'persona',
      name: '@deepseek-ai/dsh-persona',
      config: { suffix: '', prefix: BUTLER_PERSONA },
    },
    ...(dirs.length
      ? [
        {
          id: 'skill-filesystem',
          name: '@deepseek-ai/dsh-skill-filesystem',
          // 只认这几个技能目录，不读 ~/.dsh/skills 那一整片。
          config: { includeDefaultRoots: false, customSkillDirs: dirs },
        },
        { id: 'tool-skill', name: '@deepseek-ai/dsh-tool-skill' },
      ]
      : []),
    // 管家可由开启了智能体团队协作的根会话按 `agent_preset: xianyu-butler`
    // 创建成队友。任务板四件套由宿主团队模式动态注入；这里补上发现与通信
    // 工具，让管家能 list_agents / send_message / wait_agent。
    {
      id: 'tool-subagent-control',
      name: '@deepseek-ai/dsh-tool-subagent-control',
      config: { interrupt: false },
    },
    butlerToolsRow(),
  ]
  return {
    id: BUTLER_PRESET_ID,
    name: '闲鱼管家',
    description: '闲鱼客服插件的浮窗助手：查会话、看订单、管卡券、改商品，界面上能做的它都能做。',
    order: 30,
    plugins,
  }
}

/* ── 建会话 ────────────────────────────────────────────────────────────── */

function messageOf(error) {
  if (typeof error === 'string') return error
  const message = error instanceof Error ? error.message : ''
  if (message) return message
  // Remote 层会把 RemoteError 压成一句话，message 可能已经丢了；
  // 再兜底看 code / data，否则界面上只会出现一个光秃秃的「not found」。
  const code = typeof error?.code === 'string' ? error.code : ''
  const detail = error?.data && typeof error.data === 'object'
    ? JSON.stringify(error.data).slice(0, 300)
    : ''
  const tail = [code, detail].filter(Boolean).join(' ')
  return tail || String(error ?? 'unknown error')
}

/**
 * 从 RemoteError 里读出「现在到底有哪些预设」。
 *
 * `resolve()` 找不到时会带 `{ agentPreset, available: [...] }`，
 * 这份名单是排查「预设没注册上」最直接的证据——比一句 not found 有用得多。
 */
function availablePresetsOf(error) {
  const list = error?.data?.available
  return Array.isArray(list) ? list.map(String) : []
}

/**
 * 从 `agentDefaultModel.currentSelection()` 取 `agentOptions`。
 *
 * 取不到就不建会话。**不**退化成「不带这个字段再试一次」：那样建出来的会话看着是好的，
 * 卖家一按发送就抛 `agent has no provider/model`，比当场说「没模型」更坑。
 *
 * @param {string} [override] - 卖家在下拉里选定的 `provider:model`。
 * @param {object|null} service
 * @returns {{provider: string, model: string, reasoningEffort?: string} | null}
 */
export function agentOptionsOf(override, service) {
  const text = (value) => (typeof value === 'string' ? value.trim() : '')
  // 卖家显式指定的模型优先：他可能为了隐私数据选了本地模型。
  const chosen = text(override)
  if (chosen.includes(':')) {
    const idx = chosen.indexOf(':')
    const provider = chosen.slice(0, idx).trim()
    const model = chosen.slice(idx + 1).trim()
    if (provider && model) return { provider, model }
  }
  let selection
  try {
    selection = service?.currentSelection?.()
  } catch {
    return null
  }
  if (!selection || typeof selection !== 'object') return null
  const provider = text(selection.provider)
  const model = text(selection.model)
  if (!provider || !model) return null
  const reasoningEffort = text(selection.reasoningEffort)
  return { provider, model, ...(reasoningEffort ? { reasoningEffort } : {}) }
}

/** 还租来的预设 revision。`acquireScope` 的返回值是 AsyncDisposable。 */
async function releaseScope(scope) {
  if (!scope || typeof scope !== 'object') return
  try {
    if (typeof scope[Symbol.asyncDispose] === 'function') await scope[Symbol.asyncDispose]()
    else if (typeof scope.dispose === 'function') await scope.dispose()
  } catch {
    // 还不上就算了：租约由宿主回收，不该因为它吞掉已经建好的会话结果
  }
}

/**
 * 建一条管家会话。
 *
 * @param {object} deps
 * @param {object} deps.agentPresets - 宿主预设注册表
 * @param {object} deps.agents - 宿主会话服务
 * @param {string} deps.title
 * @param {string} [deps.cwd]
 * @param {string} [deps.model] - `provider:model`，空则跟随宿主默认
 * @param {object} [deps.agentDefaultModel]
 * @param {(id: string) => Promise<unknown>} [deps.rename] - sessionController.rename
 * @param {() => string} [deps.createId]
 * @returns {Promise<object>} 普通对象，测试能逐字段断言
 */
export async function openButlerSession(deps, {
  title, cwd = '', model = '', sessionId = '',
} = {}) {
  const presets = deps.agentPresets
  if (!presets || typeof presets.resolve !== 'function' || typeof presets.mount !== 'function') {
    return {
      ok: false,
      available: false,
      code: 'preset-unavailable',
      reason: '这个宿主没把预设注册表交给插件（ctx.agentPresets 不在），管家会话建不出来',
    }
  }
  const agentOptions = agentOptionsOf(model, deps.agentDefaultModel)
  if (!agentOptions) {
    return {
      ok: false,
      available: false,
      code: 'model-unavailable',
      reason: '宿主没给出可用的默认模型（agentDefaultModel.currentSelection() 里没有 provider/model），先在模型设置里选一个',
    }
  }
  const agents = deps.agents
  if (!agents || typeof agents.create !== 'function') {
    return { ok: false, available: false, code: 'agents-unavailable', reason: '宿主没把会话服务交给插件（ctx.agents 不在）' }
  }

  let presetId = BUTLER_PRESET_ID
  try {
    const preset = await presets.resolve(BUTLER_PRESET_ID)
    if (preset?.id) presetId = String(preset.id).trim() || BUTLER_PRESET_ID
  } catch (error) {
    const found = availablePresetsOf(error)
    return {
      ok: false,
      available: false,
      code: 'preset-broken',
      availablePresets: found,
      reason: `读不到「闲鱼管家」预设（${messageOf(error)}）`
        + (found.length ? `。当前只有：${found.join('、')}` : '。注册表里一个预设都没有')
        + '。插件没加载成功时也会这样，重启 DSH 再看',
    }
  }

  // mount 要穿过 await 在 setup 闭包里被调，先绑好
  const mountPreset = presets.mount.bind(presets)
  let scope = null
  try {
    if (typeof presets.acquireScope === 'function') scope = await presets.acquireScope(presetId)
  } catch {
    scope = null // 租不到不是致命：创建窗口里预设照样解析得动
  }

  // cwd 传空字符串会让会话落进 `_no-cwd`：宿主的会话目录按 cwd 分目录，
  // 而 `_no-cwd` 是它给「没给工作目录」的兜底，那种会话在侧栏里挂不上项目。
  // 插件自己的数据目录比空串有意义，也比卖家的工作区安全——管家不该被当成改代码的会话。
  const workingDir = String(cwd || '').trim() || (deps.fallbackCwd ? deps.fallbackCwd() : '')
  const id = sessionId || (deps.createId ? deps.createId() : `xianyu-butler-${randomUUID()}`)
  try {
    await agents.create({
      sessionId: id,
      // meta.agentPreset 会落盘：侧栏与设置页据此认出这条会话按哪条预设跑
      meta: { ...(workingDir ? { cwd: workingDir } : {}), agentPreset: presetId },
      agentOptions,
      setup: async (agentCtx) => { await mountPreset(agentCtx, presetId) },
    })
  } catch (error) {
    return { ok: false, available: true, code: 'session-create-failed', reason: `建管家会话失败：${messageOf(error)}` }
  } finally {
    await releaseScope(scope)
  }

  let renamed = false
  if (typeof deps.rename === 'function') {
    try {
      renamed = await deps.rename(id, title) !== false
    } catch {
      renamed = false
    }
  }

  // 开张：往会话里放第一条，否则它是一条 382 字节的空壳——
  // 宿主列表按 lastPromptAt 排序，空会话根本不出现，前端 retain 也拿不到 binding。
  //
  // `inject` 是「系统投递」（不是用户发言），正好符合「这是会话的第一句」。
  // 拿不到 agent 就退回 controller.prompt：效果一样，只是身份标成用户。
  let greeted = false
  try {
    greeted = await greet(deps, id, presetId)
  } catch {
    greeted = false
  }

  return {
    ok: true,
    available: true,
    sessionId: id,
    title,
    preset: presetId,
    model: `${agentOptions.provider}:${agentOptions.model}`,
    renamed,
    greeted,
  }
}
