// 用 DSH 自己的 agent 生成回复。
//
// ctx.agents.create 创建一个绑定指定 agent preset / provider / model 的会话；
// 回复通过一个临时工具交回来，不去猜 session 事件的结构。
// 插件不 import DSH 内部包：sessionId 和用户消息都是普通对象/字符串。
import { randomUUID } from 'node:crypto'

const REPLY_TOOL = 'send_buyer_reply'

/** 插件自带的客服 agent：不依赖 Agent Manager 里的 preset。 */
export const BUILTIN_AGENT = 'builtin'

// 排查用的环形诊断缓冲：把「每一轮到底走了哪条岔路」记下来，
// 通过 RPC `agentDiag` 读回，不用去翻宿主日志。
const DIAG_LIMIT = 200
const diag = []
function noteDiag(entry) {
  try {
    diag.push({ at: new Date().toISOString(), ...entry })
    if (diag.length > DIAG_LIMIT) diag.splice(0, diag.length - DIAG_LIMIT)
  } catch {
    // 诊断本身绝不能影响发货/回复
  }
}
export function readAgentDiag(limit = 50) {
  return diag.slice(-Math.max(1, Number(limit) || 50))
}
export function clearAgentDiag() {
  diag.length = 0
}

function userMessage(text) {
  return {
    id: randomUUID(),
    role: 'user',
    content: [{ type: 'text', text }],
    source: { kind: 'user' },
  }
}

export function createDshAgent({ agents, getAgents, sessionTitle, config = {}, logger = () => {}, getPreset, workspaceCwd, getDefaultModel, attachSession, renameSession }) {
  // Cordis 的服务在插件 apply 时可能还没注册（注入顺序），必须每次现取；
  // 在 apply 时取一次会永久拿到 undefined，AI 客服就一直是关的。
  const liveAgents = () => (typeof getAgents === 'function' ? getAgents() : agents)
  // 活着的会话句柄：同一买家后续的消息续到同一个会话里，不重建。
  const liveHandles = new Map()
  // 已经装过 scoped 贡献的 agentCtx，避免重复注册同名工具/提示段。
  const preparedScopes = new WeakMap()
  // 每个会话一个回复槽，句柄复用后工具闭包仍写进同一个对象。
  const replySlots = new Map()
  const ai = config.ai || {}
  const provider = String(ai.provider || '').trim()
  const model = String(ai.model || '').trim()
  const timeoutMs = Number(ai.timeoutMs) || 90000

  const currentPreset = () => {
    const raw = String(getPreset?.() ?? ai.agentPreset ?? '').trim()
    // "builtin" 表示用插件内置的客服 prompt，不传 agentPreset。
    return raw === BUILTIN_AGENT ? '' : raw
  }

  async function ask({ prompt, sections = null, systemPrompt = '', allowedTools = null, sessionKey, title = '', model = null }) {
    if (!liveAgents()?.create) return { text: null, error: 'agents-unavailable' }
    try {
      return await askOnce({ prompt, sections, systemPrompt, allowedTools, sessionKey, title, model })
    } catch (err) {
      logger(`agent ask failed: ${err?.message || err}`)
      return { text: null, error: String(err?.message || err) }
    }
  }

  async function askOnce({ prompt, sections, systemPrompt, allowedTools, sessionKey, title, model }) {
    const preset = currentPreset()
    const route = model && model.provider && model.model
      ? { provider: model.provider, model: model.model }
      : null
    // 插件自建的会话不会自动继承 DSH 默认模型，必须显式给 provider/model，
    // 否则运行时报 "agent has no provider/model"。优先级：
    // 客服指定的模型 → 插件配置 → DSH 当前默认模型。
    let agentOptions = route ?? (provider ? { provider, model } : null)
    if (!agentOptions) {
      try {
        const sel = getDefaultModel?.()
        if (sel?.provider && sel?.model) agentOptions = { provider: sel.provider, model: sel.model }
      } catch {
        // 默认模型读不到就交给 create 报错
      }
    }
    // 旧会话 resume 会沿用创建时的模型；模型下线后每轮都报
    // UNKNOWN_MODEL / "has no configured model"。校验一次，失效就改用当前默认模型。
    const routeLabel = agentOptions ? `${agentOptions.provider}:${agentOptions.model}` : 'none'
    if (agentOptions && typeof isKnownModel === 'function' && !isKnownModel(agentOptions)) {
      logger(`model ${routeLabel} is no longer available; falling back to the current default`)
      const sessionIdForDrop = `xianyu-${String(sessionKey || 'chat').replace(/[^0-9a-zA-Z_-]/g, '') || 'chat'}`
      liveHandles.delete(sessionIdForDrop)
      try {
        const sel = getDefaultModel?.()
        if (sel?.provider && sel?.model) agentOptions = { provider: sel.provider, model: sel.model }
      } catch {
        // 保持原样，让 create 把真实原因报出来
      }
    }
    // 分层系统提示：每段单独注册，便于定位到底哪段没生效。
    const blocks = Array.isArray(sections) && sections.length
      ? sections.map((section) => ({ ...section, text: String(section?.text || "") })).filter((section) => section.text.trim())
      : (systemPrompt ? [{ name: "vyra-xianyu-cs", text: systemPrompt }] : [])
    const systemText = blocks.map((section) => section.text).join(String.fromCharCode(10,10))
    let systemDelivered = false
    // 一个买家一个会话：sessionId 固定为 xianyu-<cid>，第一次创建、之后 resume，
    // 这样 DSH 会话列表里是「一段连续对话」而不是每次一条。
    const sessionId = `xianyu-${String(sessionKey || 'chat').replace(/[^0-9a-zA-Z_-]/g, '') || 'chat'}`
    // 回复槽跟着会话走：handle 复用后，工具闭包必须写进同一个槽，
    // 而不是各自捕获一个只会用一次的局部变量。
    const slot = replySlots.get(sessionId) ?? { text: '' }
    slot.text = ''
    replySlots.set(sessionId, slot)
    // setup 里真实发生的注册结果，供诊断读取（不再靠 schemas() 猜）。
    let registeredReplyTool = false
    let registeredCount = -1
    let scopeResolved = false
    const setup = (agentCtx) => {
      const state = preparedScopes.get(agentCtx)
      if (state) {
        systemDelivered = state.system
        registeredReplyTool = Boolean(state.replyToolRegistered)
        // 关键：同一个 ctx 之前装过工具，但**每次都要重新 restrict**。
        // 以前在这里直接 return，导致复用/恢复的旧会话第二轮起就不再限制工具，
        // 模型在有全套工具的会话里经常不调 send_buyer_reply，表现为「老客户问了不回」。
        if (Array.isArray(state.allow) && state.allow.length) {
          try {
            agentCtx.tools.restrict({ allow: state.allow })
          } catch (err) {
            logger(`tools restrict (cached scope) failed: ${err?.message || err}`)
          }
        }
        return
      }
      const next = { system: false, allow: null }
      preparedScopes.set(agentCtx, next)
      // 逐项记录 setup 的真实结果：哪一步成功、哪一步抛错、抛的什么。
      noteDiag({
        stage: 'setup-begin',
        hasSystemPromptService: Boolean(agentCtx?.systemPrompt?.section),
        hasToolsService: Boolean(agentCtx?.tools?.register),
        blocks: blocks.length,
      })
      // 每段单独注册成 section，顺序稳定、互不覆盖。
      if (blocks.length) {
        try {
          blocks.forEach((block, index) => {
            agentCtx.systemPrompt.section({
              name: String(block.name || `vyra-xianyu-${index}`),
              order: 10150 + index,
              text: () => block.text,
            })
          })
          next.system = true
          systemDelivered = true
        } catch (err) {
          // 拿不到 systemPrompt 服务就退回把提示塞进用户消息，别让技能凭空消失。
          noteDiag({ stage: 'setup-system-failed', error: String(err?.message || err) })
          logger(`system prompt section failed, falling back to user message: ${err?.message || err}`)
        }
      }
      try {
        agentCtx.tools.register({
        name: REPLY_TOOL,
        description: '把最终要发给买家的回复原样交出来。必须调用且只调用一次。',
        parameters: {
          type: 'object',
          properties: {
            text: { type: 'string', description: '发给买家的完整回复，不要带引号或解释' },
          },
          required: ['text'],
          additionalProperties: false,
        },
        output: {
          schema: {
            type: 'object',
            properties: { ok: { type: 'boolean' } },
            required: ['ok'],
            additionalProperties: false,
          },
          render: () => [{ type: 'text', text: 'ok' }],
          presentationMeta: () => ({ expandable: false }),
        },
        execute: async (args) => {
          // 必须按 sessionId 现取当前槽位，不能捕获上面的 slot 变量。
          // 每轮 askOnce 都会 replySlots.get(sessionId) 拿到（并清空）同一个对象，
          // 但 setup 只在首次建立 ctx 时执行；闭包若绑死第一次的对象，
          // 之后某轮若因重建/重试换了槽，工具写进的就不是上层正在等的那个槽——
          // 表现为「工具确实被调用了，但 slotHadText 仍是 false」。
          const target = replySlots.get(sessionId) || slot
          target.text = String(args?.text || '').trim()
          return { ok: true }
        },
      })
        // 记在 scope 上：注册确实发生在这个 ctx，后续轮次直接读这个事实，
        // 不再靠 schemas() 猜（它不传 scope 时看不到 scoped 工具）。
        next.replyToolRegistered = true
        registeredReplyTool = true
        noteDiag({ stage: 'setup-registered', ok: true })
      } catch (err) {
        // 注册失败必须让人看见：工具不在场上，模型永远交不出回复。
        noteDiag({ stage: 'setup-register-failed', error: String(err?.message || err) })
        logger(`reply tool register failed: ${err?.message || err}`)
      }

      // 真正限制可用工具，而不是只在 prompt 里列名字。
      if (Array.isArray(allowedTools) && allowedTools.length > 0) {
        try {
          const schemas = agentCtx.tools.schemas?.() || []
          const present = new Set(schemas.map((tool) => tool?.name).filter(Boolean))
          const allow = [...new Set([...allowedTools, REPLY_TOOL])].filter((name) => present.has(name))
          // 回复工具必须真的在场上：被 restrict 掉的话 Agent 永远交不出回复，
          // 表现就是「客服收到了消息却不回」。
          if (!allow.includes(REPLY_TOOL)) {
            logger(`reply tool ${REPLY_TOOL} missing from agent ctx; schemas=${schemas.length}`)
          }
          if (allow.length > 0) {
            agentCtx.tools.restrict({ allow })
            // 记下来：同一 ctx 再次进来时（复用/恢复的旧会话）要重新 restrict。
            next.allow = allow
          }
        } catch (err) {
          logger(`tools restrict failed: ${err?.message || err}`)
        }
      }
    }

    // 会话落在专用工作区，DSH 侧栏会把它归到「闲鱼客服」分组下。
    const createOptions = {
      meta: {
        ...(workspaceCwd ? { cwd: workspaceCwd } : {}),
        delegationDepth: 0,
        ...(preset ? { agentPreset: preset } : {}),
      },
      ...(agentOptions ? { agentOptions } : {}),
      setup,
    }

    // DSH 各接口返回的句柄形状并不统一：
    //   resume()/create() → { agent, dispose }   （resumeWith 里 `const { agent } = await agents.resume(...)`）
    //   get()             → 可能直接就是 agent，也可能没有 ctx
    // 统一解包，避免 "handle.agent.followup is not a function" 这类炸在调用处的问题。
    const unwrap = (value) => {
      if (!value) return null
      return value.agent ?? value
    }

    const agentsNow = liveAgents()
    // 同一会话复用同一个 handle：每轮结束不 dispose，否则下一轮只能重建，
    // 一旦 resume 失败就会掉进带时间戳的「临时会话」。
    let handle = liveHandles.get(sessionId)
    if (!handle) {
      const live = agentsNow.get?.(sessionId)
      if (live) {
        // DSH 自己已经在跑这个会话：补上本轮需要的 scoped 贡献即可。
        const liveAgent = unwrap(live)
        const liveCtx = liveAgent?.ctx ?? live?.ctx
        if (liveCtx) {
          try {
            setup(liveCtx)
          } catch (err) {
            logger(`re-install setup on live agent failed: ${err?.message || err}`)
          }
        }
        // 必须确认回复工具真的在场上。残留的 live agent 可能来自
        // 「setup 从没执行过」的旧上下文（进程重启/热重载后 ctx 变了），
        // 这种会话模型手里没有任何工具，只会回一段普通文本、永远不调 send_buyer_reply。
        let usable = Boolean(liveCtx) && typeof liveAgent?.followup === 'function'
        if (usable) {
          try {
            const names = (liveCtx.tools?.schemas?.() || []).map((t) => t?.name).filter(Boolean)
            if (names.length && !names.includes(REPLY_TOOL) && Array.isArray(allowedTools) && allowedTools.length) {
              usable = false
            }
          } catch {
            // 读不到 schema 就当能用，交给空回复重试兜底
          }
        }
        if (!usable) {
          logger(`live agent ${sessionId} is not reusable (ctx/followup/${REPLY_TOOL}); rebuilding this session`)
          handle = await agentsNow.create({ ...createOptions, sessionId: `${sessionId}-r${Date.now()}` })
        } else {
          handle = { agent: liveAgent, dispose: async () => {} }
        }
      } else {
        try {
          // 已有该买家的会话就续写，保持一段连续对话。
          handle = await agentsNow.resume({ resumeSessionId: sessionId, ...createOptions })
          noteDiag({
            stage: 'resume-ok',
            sessionId,
            shape: handle && typeof handle === 'object' ? Object.keys(handle).slice(0, 12) : String(handle),
            hasAgentField: Boolean(handle?.agent),
            hasCtxOnHandle: Boolean(handle?.ctx),
            hasFollowupOnHandle: typeof handle?.followup === 'function',
          })
        } catch (resumeErr) {
          noteDiag({ stage: 'resume-failed', sessionId, error: String(resumeErr?.message || resumeErr) })
          try {
            handle = await agentsNow.create({ sessionId, ...createOptions })
            noteDiag({
              stage: 'create-ok',
              sessionId,
              shape: handle && typeof handle === 'object' ? Object.keys(handle).slice(0, 12) : String(handle),
              hasAgentField: Boolean(handle?.agent),
              hasCtxOnHandle: Boolean(handle?.ctx),
              hasFollowupOnHandle: typeof handle?.followup === 'function',
            })
          } catch (err) {
            // 会话可能正被占用：退回到一次性会话，别让买家等着。
            logger(`create ${sessionId} failed, falling back to a fresh id: ${err?.message || err} (resume: ${resumeErr?.message || resumeErr})`)
            handle = await agentsNow.create({
              ...createOptions,
              sessionId: `${sessionId}-${Date.now()}`,
            })
          }
        }
      }
      liveHandles.set(sessionId, handle)
    }

    // 挂到「闲鱼客服」工作区：不 attach 的话会话不会出现在侧栏分组里。
    if (typeof attachSession === 'function') {
      try {
        await attachSession(sessionId)
      } catch (err) {
        logger(`attach session failed: ${err?.message || err}`)
      }
    }

    // 标题：优先用官方 sessionController，退回 sessionTitle。
    if (title) {
      let renamed = false
      if (typeof renameSession === 'function') {
        try {
          renamed = await renameSession(sessionId, title) !== false
        } catch (err) {
          logger(`rename via controller failed: ${err?.message || err}`)
        }
      }
      if (!renamed && sessionTitle?.rename) {
        try {
          sessionTitle.rename(handle.agent.session, title)
        } catch (err) {
          logger(`rename session failed: ${err?.message || err}`)
        }
      }
    }

    try {
      // 系统段没装进去时把同样的内容补在用户消息前面，技能不会丢。
      const userText = systemDelivered || !systemText ? prompt : `${systemText}\n\n${prompt}`
      const active = unwrap(handle)
      // 记录这一轮真正拿到手的 agent 形状：排查「到底是接口变了还是我取错了」。
      noteDiag({
        stage: 'send',
        sessionId,
        handleKeys: handle && typeof handle === 'object' ? Object.keys(handle).slice(0, 12) : String(handle),
        hasAgentField: Boolean(handle && handle.agent),
        hasCtx: Boolean(active?.ctx),
        hasFollowup: typeof active?.followup === 'function',
        systemDelivered,
        promptChars: userText.length,
        toolSchemaCount: registeredCount,
        hasReplyTool: registeredReplyTool,
        scopeResolved: scopeResolved,
      })
      if (typeof active?.followup !== 'function') {
        throw new Error(`agent handle for ${sessionId} has no followup()`)
      }
      active.followup(userMessage(userText))
      await Promise.race([
        active.whenIdle(),
        new Promise((_, reject) => {
          setTimeout(() => reject(new Error(`agent timeout after ${timeoutMs}ms`)), timeoutMs).unref?.()
        }),
      ])
      noteDiag({ stage: 'idle', sessionId, slotTextChars: String(slot.text || '').length })
    } catch (err) {
      noteDiag({ stage: 'send-error', sessionId, error: String(err?.message || err) })
      logger(`agent ask failed: ${err?.message || err}`)
      // handle 可能已经被 DSH 卸载：丢掉缓存，下一轮重新 resume/create。
      if (/(disposed|inactive|not live|inactive context)/i.test(String(err?.message || err))) {
        liveHandles.delete(sessionId)
      }
      return { text: null, error: String(err?.message || err) }
    }

    // 空回复不能算「本轮处理完」：这一轮没交出回复，就不该把买家消息记为已处理。
    // 以前只返回 empty-reply，上层 AI 的兜底又依赖 api 模式（没配 baseUrl 就是空），
    // 结果老客户问题永远没人回。这里直接重试一次：丢掉这个绑定，用全新会话再来一遍。
    if (!slot.text) {
      logger(`agent returned no reply (session ${sessionId}); retrying with a fresh session`)
      liveHandles.delete(sessionId)
      try {
        const freshHandle = await agentsNow.create({
          ...createOptions,
          sessionId: `${sessionId}-r${Date.now()}`,
        })
        const freshAgent = unwrap(freshHandle)
        const freshSlot = replySlots.get(sessionId) ?? { text: '' }
        replySlots.set(sessionId, freshSlot)
        try {
          // setup 必须作用在解包后的 agent.ctx 上，否则工具注册到了不存在的地方。
          if (freshAgent?.ctx) setup(freshAgent.ctx)
          const userText = systemDelivered || !systemText ? prompt : `${systemText}\n\n${prompt}`
          if (typeof freshAgent?.followup !== 'function') {
            throw new Error('create() returned a handle without followup()')
          }
          freshAgent.followup(userMessage(userText))
          await Promise.race([
            freshAgent.whenIdle(),
            new Promise((_, reject) => {
              setTimeout(() => reject(new Error(`agent retry timeout after ${timeoutMs}ms`)), timeoutMs).unref?.()
            }),
          ])
        } finally {
          // 一次性会话用完即弃，别留在缓存里占位。
          await Promise.resolve(freshHandle?.dispose?.() ?? freshAgent?.dispose?.()).catch(() => {})
        }
        if (freshSlot.text) {
          logger(`retry succeeded for session ${sessionId}`)
          return { text: freshSlot.text, error: '', detail: '' }
        }
      } catch (err) {
        logger(`agent retry failed: ${err?.message || err}`)
      }
    }

    const modelChoiceSafe = model && model.provider && model.model ? `${model.provider}:${model.model}` : 'none'
    return {
      text: slot.text || null,
      error: slot.text ? '' : 'empty-reply',
      detail: slot.text
        ? ''
        // 空回复时把现场信息带出去，便于判断是模型没调工具、还是被限制/超时。
        : `route=${modelChoiceSafe} allowedTools=${Array.isArray(allowedTools) ? allowedTools.length : 'all'} session=${sessionId} slotHadText=${Boolean(replySlots.get(sessionId)?.text)}`,
    }
  }

  return {
    get available() {
      return Boolean(liveAgents()?.create)
    },
    get agentPreset() {
      return currentPreset()
    },
    get builtin() {
      return String(getPreset?.() ?? ai.agentPreset ?? '').trim() === BUILTIN_AGENT
    },
    provider,
    model,
    ask,
    // 插件卸载 / 切账号时把还活着的会话关掉。
    async disposeAll() {
      const handles = [...liveHandles.values()]
      liveHandles.clear()
      for (const handle of handles) {
        await Promise.resolve(handle.dispose?.()).catch(() => {})
      }
    },
  }
}