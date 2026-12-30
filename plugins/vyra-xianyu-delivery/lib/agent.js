// 用 DSH 自己的 agent 生成回复。
//
// ctx.agents.create 创建一个绑定指定 agent preset / provider / model 的会话；
// 回复通过一个临时工具交回来，不去猜 session 事件的结构。
// 插件不 import DSH 内部包：sessionId 和用户消息都是普通对象/字符串。
import { randomUUID } from 'node:crypto'

const HELP_TOOL = 'ask_owner_for_help'

function sessionIdOf(sessionKey) {
  return 'xianyu-' + (String(sessionKey || 'chat').replace(/[^0-9a-zA-Z_-]/g, '') || 'chat')
}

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
  // 会话还没建时就收到的卖家发言：先存着，等 ask() 建好会话带进去。
  const pendingOwnerNotes = new Map()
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
    // 默认模型取不到时必须把原因记下来。以前只记 route=none，
    // 查的时候完全看不出是「服务没有」还是「有服务但返回空」还是「抛异常」。
    let defaultProbe = ''
    if (!agentOptions) {
      try {
        const sel = getDefaultModel?.()
        defaultProbe = sel ? `sel=${JSON.stringify({ p: sel.provider, m: sel.model })}` : 'sel=null'
        if (sel?.provider && sel?.model) agentOptions = { provider: sel.provider, model: sel.model }
      } catch (e) {
        defaultProbe = `throw=${String(e?.message || e).slice(0, 80)}`
      }
      if (typeof noteDiag === 'function') noteDiag({ stage: 'route-resolve', defaultProbe, hasAgentOptions: Boolean(agentOptions) })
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
    const slot = replySlots.get(sessionId) ?? { text: '', mode: 'reply', reason: '' }
    slot.text = ''
    slot.mode = 'reply'
    slot.reason = ''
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
            text: { type: 'string', description: '发给买家的完整回复，不要带引号或解释；mode=reply 时必填' },
            mode: {
              type: 'string',
              enum: ['reply', 'silent', 'ask_owner'],
              description: 'reply=正常回复；silent=这轮不回（与商品无关/骚扰/已答复过）；ask_owner=拿不准，转给卖家',
            },
            reason: { type: 'string', description: 'mode 不是 reply 时必填，一句话说明为什么' },
          },
          required: [],
          additionalProperties: false,
        },
        output: {
          // The schema has to list every field `execute` returns: the host
          // validates the result against it, and `additionalProperties: false`
          // turns a returned `mode` into "value.mode 不是已声明字段，回复无法送达买家".
          // That error is invisible in the panel and means the buyer gets nothing,
          // so the declaration and the return value must stay in step.
          schema: {
            type: 'object',
            properties: { ok: { type: 'boolean' }, mode: { type: 'string' } },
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
          const mode = ['reply', 'silent', 'ask_owner'].includes(String(args?.mode || ''))
            ? String(args.mode)
            : 'reply'
          const text = String(args?.text || '').trim()
          // mode=reply 却没给正文，按「没交付」处理，让上层走兜底而不是静默空转。
          target.text = mode === 'reply' ? text : ''
          target.mode = mode
          target.reason = String(args?.reason || '').trim()
          return { ok: true, mode }
        },
      })
      try {
        agentCtx.tools.register({
          name: HELP_TOOL,
          description: '拿不准、不该由你回答、或需要卖家拍板时用它：把问题原样交给卖家，买家看不到。',
          parameters: {
            type: 'object',
            properties: {
              question: { type: 'string', description: '要问卖家的问题，可以在买家原话基础上补充背景' },
              reason: { type: 'string', description: '为什么拿不准：退款/投诉/价格底线/商品细节缺失…' },
            },
            required: ['question'],
            additionalProperties: false,
          },
          output: {
            schema: { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'], additionalProperties: false },
            render: () => [{ type: 'text', text: 'ok' }],
            presentationMeta: () => ({ expandable: false }),
          },
          execute: async (args) => {
            const target = replySlots.get(sessionId) || slot
            target.text = ''
            target.mode = 'ask_owner'
            target.reason = String(args?.reason || '').trim()
            target.question = String(args?.question || '').trim()
            return { ok: true }
          },
        })
      } catch (err) {
        noteDiag({ stage: 'setup-help-tool-failed', error: String(err?.message || err) })
      }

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
        // DSH 自己已经在跑这个会话：先判断它能不能复用，再决定装不装 setup。
        const liveAgent = unwrap(live)
        // 先判断这个残留 agent 能不能直接用（**必须在 setup 之前判断**）。
        // setup 会给它注册回复工具，一旦先 setup 再检查，这项检查就永远通过，
        // 残留会话永远被判定可用——这正是「老客户一直不回」的成因之一。
        const liveCtxPre = liveAgent?.ctx ?? live?.ctx
        let usable = Boolean(liveCtxPre) && typeof liveAgent?.followup === 'function'
        if (usable) {
          try {
            const names = (liveCtxPre.tools?.schemas?.() || []).map((t) => t?.name).filter(Boolean)
            // 只有「这个 ctx 明显是空壳」时才判不可用：一个工具都没有，
            // 也没有我们需要的回复工具，说明它是重启前的残留上下文。
            if (names.length === 0 && Array.isArray(allowedTools) && allowedTools.length) {
              usable = false
            }
          } catch {
            // 读不到 schema 就当能用
          }
        }
        if (usable && liveCtxPre) {
          try {
            setup(liveCtxPre)
          } catch (err) {
            logger(`re-install setup on live agent failed: ${err?.message || err}`)
          }
        }
        if (!usable) {
          // 残留的 live agent 不可用就直接扔掉，让下面按**同一个 sessionId**
          // resume/create 重建——绝不加时间戳另起一个会话。
          // 一个买家+一个商品 = 一个固定会话，这是和闲鱼一致的语义。
          logger(`live agent ${sessionId} is not reusable (ctx/followup/${REPLY_TOOL}); dropping cached handle`)
          liveHandles.delete(sessionId)
        } else {
          handle = { agent: liveAgent, dispose: async () => {} }
        }
        if (!handle) {
          try {
            handle = await agentsNow.resume({ resumeSessionId: sessionId, ...createOptions })
          } catch {
            try {
              handle = await agentsNow.create({ sessionId, ...createOptions })
            } catch (err) {
              logger(`create ${sessionId} failed after unusable live agent: ${err?.message || err}`)
              return { text: null, error: String(err?.message || err) }
            }
          }
          // resume/create 的 setup 由 DSH 异步执行，但重试路径拿到句柄后要立刻能发消息，
          // 所以这里显式再装一次（幂等：同一个 ctx 只会注册一次工具并重新 restrict）。
          const rebuilt = unwrap(handle)
          if (rebuilt?.ctx) {
            try {
              setup(rebuilt.ctx)
              logger(`rebuild ${sessionId}: reply tool re-installed`)
            } catch (err) {
              logger(`rebuild ${sessionId} setup failed: ${err?.message || err}`)
            }
          }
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
    // 把 header.cwd 一并交给 attachSession：DSH 的 Web 历史加载把 cwd 缺失的会话判为
    // session/not-found，只有带 cwd 的会话挂上去才打得开。
    if (typeof attachSession === 'function') {
      try {
        await attachSession(sessionId, unwrap(handle)?.session?.header?.cwd)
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

    // 空回复不再新建会话。
    //
    // 以前这里会 create 一个 `${sessionId}-r${时间戳}` 的一次性会话来重试，
    // 结果一次失败就永久留下一个会话目录——现场单个买家最多堆到 46 份，
    // 侧栏里「闲鱼客服」工作区被这些副本淹没，而且不会自愈。
    //
    // 现在：只丢掉内存里这个 handle，下一轮仍用**同一个 sessionId** 重来。
    // 一个买家 + 一个商品 = 一个固定会话，和闲鱼本身的逻辑一致。
    const deliberate = slot.mode === 'silent' || slot.mode === 'ask_owner'
    if (!slot.text && !deliberate) {
      logger(`agent returned no reply (session ${sessionId}); will retry same session next round`)
      liveHandles.delete(sessionId)
    }

    // 记的是**真正生效**的模型，不是 ask() 的入参。
    // 以前这里写的是 model（客服配置），客服留空「跟随宿主」时它恒为 null，
    // 于是 detail 永远是 route=none——把人往「没配模型」上引，实际模型是好的。
    // 入参只是「客服硬指定」的那一路，默认模型与回退都在 agentOptions 里。
    const effective = (typeof agentOptions === 'object' && agentOptions?.provider && agentOptions?.model)
      ? `${agentOptions.provider}:${agentOptions.model}`
      : (model && model.provider && model.model ? `${model.provider}:${model.model}` : 'none')
    const routeSource = model && model.provider && model.model
      ? 'service'
      : (effective === 'none' ? 'none' : 'default')
    return {
      text: slot.text || null,
      mode: deliberate ? slot.mode : 'reply',
      reason: String(slot.reason || ''),
      question: String(slot.question || ''),
      error: (slot.text || deliberate) ? '' : 'empty-reply',
      detail: slot.text
        ? ''
        // 空回复时把现场信息带出去，便于判断是模型没调工具、还是被限制/超时。
        : `route=${effective}(${routeSource}) probe=${defaultProbe || 'n/a'} allowedTools=${Array.isArray(allowedTools) ? allowedTools.length : 'all'} session=${sessionId} slotHadText=${Boolean(replySlots.get(sessionId)?.text)}`,
    }
  }

  // 卖家在闲鱼里亲自回过买家：把这句话也送进同一个 Agent 会话，
  // 下一轮模型才不会自相矛盾（「我刚说不退款，AI 接着答应了」）。
  // 会话还没建好时先存着，下一轮 ask() 通过 ownerNotes 带进去。
  async function feedOwnerMessage(sessionKey, text) {
    const body = String(text || '').trim()
    if (!body) return { ok: false, reason: 'empty' }
    const id = sessionIdOf(sessionKey)
    const agentsNow = liveAgents()
    const raw = liveHandles.get(id) || (agentsNow.get ? agentsNow.get(id) : null)
    const active = raw && raw.agent ? raw.agent : raw
    if (active && typeof active.followup === 'function') {
      try {
        active.followup(userMessage('（系统通知，不是买家消息）卖家刚刚在闲鱼里亲自回了买家：' + body.slice(0, 200)))
        return { ok: true }
      } catch (err) {
        logger('feedOwnerMessage failed: ' + String(err?.message || err))
      }
    }
    pendingOwnerNotes.set(id, body.slice(0, 200))
    return { ok: false, reason: 'deferred' }
  }

  function takeOwnerNotes(sessionKey) {
    const id = sessionIdOf(sessionKey)
    const note = pendingOwnerNotes.get(id) || ''
    pendingOwnerNotes.delete(id)
    return note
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
    feedOwnerMessage,
    takeOwnerNotes,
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
