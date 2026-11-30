/**
 * 宿主适配层。
 *
 * 把「鲸屋需要对 DSH 做的事」集中成一组接口：
 *   · 读会话列表
 *   · 新建会话
 *   · 发消息
 *   · 读子 Agent 状态
 *   · 读/写插件配置
 *
 * 为什么单独一层：
 *   ① DSH 的 API 会变，集中在这里改一处
 *   ② 每个调用都必须能失败而不影响其他功能
 *   ③ 测试时可以用假宿主替换
 *
 * **所有方法都返回 Promise，且不会 reject**——失败时返回带 fallback 标记的结果。
 * 界面根据 `ok` 决定显示真实数据还是「还没接上」。
 */

/**
 * @param ctx  DSH 的 cordis 上下文（可能为 null，比如预览环境）
 */
export function createHostBridge(ctx) {
  /** 安全地取一个服务。拿不到返回 null，不抛。 */
  function service(name) {
    try {
      return ctx?.get?.(name) ?? ctx?.[name] ?? null
    } catch {
      return null
    }
  }

  /** 包一层：任何异常都转成 { ok:false, error }。 */
  async function attempt(fn, fallback) {
    try {
      const value = await fn()
      return { ok: true, value }
    } catch (error) {
      return { ok: false, error: String(error?.message ?? error), value: fallback }
    }
  }

  return {
    /**
     * 最近会话。
     *
     * DSH 的会话状态在 `sessions` 服务里。不同版本字段名可能不同，
     * 所以这里做归一化，UI 只认 `{ id, title, updatedAt, active }`。
     */
    async listSessions(limit = 20) {
      return attempt(async () => {
        const sessions = service('sessions')
        if (!sessions) throw new Error('sessions service unavailable')

        // 优先用官方 hook 形态；退回到读 store
        let raw = null
        if (typeof sessions.list === 'function') raw = await sessions.list()
        else if (Array.isArray(sessions.items)) raw = sessions.items
        else if (typeof sessions.get === 'function') raw = sessions.get()
        if (!Array.isArray(raw)) throw new Error('sessions returned no array')

        return raw.slice(0, limit).map((s) => ({
          id: s.id ?? s.sessionId ?? String(s),
          title: s.title ?? s.name ?? s.preview ?? '未命名会话',
          updatedAt: s.updatedAt ?? s.updated_at ?? s.mtime ?? null,
          active: Boolean(s.active ?? s.selected),
        }))
      }, [])
    },

    /** 切到一个已有会话。 */
    async openSession(id) {
      return attempt(async () => {
        const sessions = service('sessions')
        if (!sessions) throw new Error('sessions service unavailable')
        if (typeof sessions.select === 'function') return sessions.select(id)
        if (typeof sessions.open === 'function') return sessions.open(id)
        throw new Error('sessions.select unavailable')
      }, null)
    },

    /** 新建会话。 */
    async newSession() {
      return attempt(async () => {
        const sessions = service('sessions')
        if (!sessions) throw new Error('sessions service unavailable')
        if (typeof sessions.create === 'function') return sessions.create()
        if (typeof sessions.new === 'function') return sessions.new()
        throw new Error('sessions.create unavailable')
      }, null)
    },

    /**
     * 发送一条消息。
     *
     * DSH 的输入是两步的：先 setDraft，再 submit。
     * **没有一次性 API**——直接调 submit 会发空消息。
     */
    async sendMessage(text) {
      return attempt(async () => {
        const actions = service('inputActions')
        if (!actions) throw new Error('inputActions service unavailable')
        if (typeof actions.setDraft !== 'function' || typeof actions.submit !== 'function') {
          throw new Error('inputActions missing setDraft/submit')
        }
        actions.setDraft(text)
        await Promise.resolve()
        actions.submit()
        return true
      }, false)
    },

    /**
     * 子 Agent 状态。
     *
     * 来自 `subagentCatalog` projection：每个条目的 `activity` 是
     * `running` 或 `inactive`。房间里一只玩偶对应一个子 Agent。
     */
    async listSubagents() {
      return attempt(async () => {
        let catalog = null
        if (typeof ctx?.projection === 'function') {
          catalog = await ctx.projection('subagentCatalog')
        } else {
          const proj = service('projections')
          if (proj && typeof proj.get === 'function') {
            catalog = await proj.get('subagentCatalog')
          }
        }
        if (!catalog) throw new Error('subagentCatalog unavailable')

        const items = Array.isArray(catalog) ? catalog : (catalog.items ?? catalog.agents ?? [])
        if (!Array.isArray(items)) throw new Error('subagentCatalog returned no array')

        return items.map((a) => ({
          id: a.id ?? a.agentId ?? String(a),
          name: a.name ?? a.title ?? '子 Agent',
          role: a.role ?? a.description ?? '',
          running: (a.activity ?? a.status) === 'running',
        }))
      }, [])
    },

    /** 已安装的插件。 */
    async listPlugins() {
      return attempt(async () => {
        const plugins = service('plugins')
        if (!plugins) throw new Error('plugins service unavailable')
        let raw = null
        if (typeof plugins.list === 'function') raw = await plugins.list()
        else if (Array.isArray(plugins.items)) raw = plugins.items
        if (!Array.isArray(raw)) throw new Error('plugins returned no array')

        return raw.map((p) => ({
          id: p.id ?? p.name ?? String(p),
          name: p.name ?? p.id ?? '未命名插件',
          version: p.version ?? '',
          enabled: p.enabled !== false,
        }))
      }, [])
    },

    /** 打开宿主的设置页。 */
    async openSettings() {
      return attempt(async () => {
        const nav = service('navigation')
        if (nav && typeof nav.open === 'function') return nav.open('settings')
        const layout = service('layout')
        if (layout && typeof layout.selectPanel === 'function') return layout.selectPanel('settings')
        throw new Error('navigation service unavailable')
      }, false)
    },

    /** 打开插件市场。 */
    async openMarket() {
      return attempt(async () => {
        const nav = service('navigation')
        if (nav && typeof nav.open === 'function') return nav.open('plugin-market')
        throw new Error('navigation service unavailable')
      }, false)
    },

    /* ---- 界面辅助 ---- */

    /** 取本地化文案。宿主没给就返回 fallback。 */
    label(_key, fallback) {
      return fallback ?? ''
    },

    /** 把焦点给聊天输入框。 */
    focusInput() {
      try {
        const input = document.querySelector('.dsh-whale-room-input')
        input?.focus()
        input?.select?.()
      } catch { /* ignore */ }
    },

    isInputFocused() {
      try {
        return document.activeElement?.classList?.contains('dsh-whale-room-input') ?? false
      } catch {
        return false
      }
    },

    blurInput() {
      try {
        document.activeElement?.blur?.()
      } catch { /* ignore */ }
    },

    /** 埋点钩子，宿主有就调，没有就跳过。 */
    onPanelOpen() {},
    onPanelClose() {},
    onCharacterClick() {},
  }
}