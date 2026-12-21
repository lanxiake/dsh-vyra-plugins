/**
 * dsh-whale-room — client 入口（v2：沉浸式鲸屋 + 玻璃海场景）。
 *
 * 在 `shell.overlay` 插槽上挂一个满屏层，用 iframe 加载 Host 路由提供的
 * 鲸屋 3D 原型（`/plugins/dsh-whale-room/prototype/index.html`）：
 *   · 原型三个场景：午后工坊（island）/ 云上书房（sky）/ 玻璃海（glass-water，岛上右侧传送门进入）
 *   · 点「退出鲸屋」回到 DSH 原生界面；同一会话里可再点右下角「进入鲸屋」重进
 *   · 配置 `enabled: false` 时什么都不渲染
 *
 * 三条边界（沿袭 v1 的教训）：
 *   ① Bundle client 的 factory 只拿得到 `require`：样式自己注入，配置走本包自己的
 *      只读路由；不要碰 `host` / `styles` / `console` 这些动态插件才有的座位。
 *   ② 卸载必须干净：移除 keydown 监听、移除注入的 <style>；iframe 卸载即销毁 WebGL。
 *   ③ iframe 同源，但 Esc 在原型里有自己的用途（切跟随/自由视角、关面板），不抢；
 *      退出用浮层上的按钮；焦点在 DSH 父文档上时 Esc 也能退出。
 *
 * 本文件由 `scripts/build-client.mjs` 原样包上文件头后输出为根目录的 `client.js`，
 * 不要直接改 `client.js`。
 */
window.__ModuleLoader__.load({
  id: 'dsh-whale-room',
  factory: (require) => {
    const module = { exports: {} }
    const exports = module.exports
    const React = require('react')

    /* ------------------------------------------------------------ 常量 */

    const SLOT = 'shell.overlay'
    const ENTRY_ID = 'whale-room'
    const ENTRY_ORDER = 900
    const STYLE_ID = 'dsh-whale-room-style'
    const CONFIG_URL = '/plugins/dsh-whale-room/config'
    const PROTOTYPE_URL = '/plugins/dsh-whale-room/prototype/index.html'

    const DEFAULT_CONFIG = { enabled: true }

    const CSS = `
.dsh-whale-room-root {
  position: fixed; inset: 0; z-index: 20;
  background: #050b16;
  font-family: "Segoe UI", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif;
  /* 关键：DSH Windows 客户端顶部有一条系统拖拽带（app-region: drag），
     覆盖窗口最上方整条；这里声明 no-drag 把自己从拖拽带里扣出来，
     否则浮层顶部的按钮会被 Electron 当成窗口拖动区域吞掉真实鼠标点击。 */
  -webkit-app-region: no-drag; app-region: no-drag;
}
.dsh-whale-room-frame {
  position: absolute; inset: 0; z-index: 1;
  width: 100%; height: 100%; border: 0; display: block;
  background: #eaf4fa;
}
.dsh-whale-room-exit {
  position: absolute; top: 14px; left: 50%; transform: translateX(-50%); z-index: 2;
  -webkit-app-region: no-drag; app-region: no-drag;
  display: inline-flex; align-items: center; gap: 6px;
  padding: 8px 15px; border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, .65);
  background: rgba(255, 250, 240, .82); color: #3e2f22;
  font: 600 12px/1 "Segoe UI", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif;
  letter-spacing: .02em; cursor: pointer;
  backdrop-filter: blur(12px);
  box-shadow: 0 10px 30px rgba(70, 45, 20, .22);
  transition: border-color .15s, background .15s, transform .15s;
}
.dsh-whale-room-exit:hover {
  border-color: #e8a54b; background: #fffdf8; transform: translateX(-50%) translateY(-1px);
}
.dsh-whale-room-launcher {
  position: fixed; right: 20px; bottom: 20px; z-index: 20;
  -webkit-app-region: no-drag; app-region: no-drag;
  display: inline-flex; align-items: center; gap: 7px;
  padding: 9px 16px; border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, .65);
  background: rgba(255, 250, 240, .92); color: #3e2f22;
  font: 600 12px/1 "Segoe UI", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif;
  letter-spacing: .02em; cursor: pointer;
  backdrop-filter: blur(12px);
  box-shadow: 0 10px 26px rgba(70, 45, 20, .24);
  transition: border-color .15s, background .15s, transform .15s;
  pointer-events: auto;
}
.dsh-whale-room-launcher:hover {
  border-color: #e8a54b; background: #fffdf8; transform: translateY(-1px);
}
.dsh-whale-room-dot {
  width: 8px; height: 8px; border-radius: 50%;
  background: #1a8d9e; box-shadow: 0 0 0 3px rgba(26, 141, 158, .22);
}
`

    /* ------------------------------------------------------------ 配置 */

    let resolvedConfig = { ...DEFAULT_CONFIG }
    const configListeners = new Set()

    function normalizeConfig(raw) {
      const input = raw && typeof raw === 'object' ? raw : {}
      return {
        enabled: typeof input.enabled === 'boolean' ? input.enabled : DEFAULT_CONFIG.enabled,
      }
    }

    async function fetchConfig() {
      try {
        const res = await fetch(CONFIG_URL, { cache: 'no-store' })
        if (!res.ok) throw new Error(`config ${res.status}`)
        return normalizeConfig(await res.json())
      } catch {
        // 路由不可用（Host 没挂上）时保持默认值，不挡界面
        return { ...DEFAULT_CONFIG }
      }
    }

    function setResolvedConfig(next) {
      resolvedConfig = next
      for (const listener of configListeners) {
        try { listener() } catch { /* 监听器自己的问题不影响别的 */ }
      }
    }

    /** 订阅配置：首帧拿模块级快照，配置到位后重渲染一次。 */
    function useConfig() {
      const [cfg, setCfg] = React.useState(resolvedConfig)
      React.useEffect(() => {
        const listener = () => setCfg(resolvedConfig)
        configListeners.add(listener)
        listener()
        return () => { configListeners.delete(listener) }
      }, [])
      return cfg
    }

    /* ------------------------------------------------------------ 样式 */

    function ensureStyles() {
      try {
        if (document.getElementById(STYLE_ID)) return
        const style = document.createElement('style')
        style.id = STYLE_ID
        style.setAttribute('data-plugin', 'dsh-whale-room')
        style.textContent = CSS
        document.head.appendChild(style)
      } catch (error) {
        console.warn('[dsh-whale-room] styles not injected:', error)
      }
    }

    function removeStyles() {
      try { document.getElementById(STYLE_ID)?.remove() } catch { /* ignore */ }
    }

    /* ------------------------------------------------------------ 覆盖层 */

    // 打开状态提到模块级：DSH 重新渲染插槽、组件卸载重挂时不会把「已退出」重置回打开。
    let overlayOpen = true
    const openListeners = new Set()

    function useOpenState() {
      const [open, setOpenState] = React.useState(overlayOpen)
      React.useEffect(() => {
        const listener = () => setOpenState(overlayOpen)
        openListeners.add(listener)
        listener()
        return () => { openListeners.delete(listener) }
      }, [])
      const setOpen = (next) => {
        overlayOpen = Boolean(next)
        for (const listener of openListeners) {
          try { listener() } catch { /* 监听器自己的问题不影响别的 */ }
        }
      }
      return [open, setOpen]
    }

    /**
     * `shell.overlay` 条目：
     *   open=true  → 满屏 iframe 加载鲸屋原型
     *   open=false → 右下角「进入鲸屋」浮标，点一下重新挂载 iframe（原型从头开始）
     *
     * 关闭 = 卸载 iframe：WebGL 上下文、渲染循环、音频一并释放，不留透明拦截层。
     */
    /* ------------------------------------------------------------ 主题桥接 */

    // DSH 客户端设计变量 → 原型 --dsh-* 字段（见 prototype/src/ui/theme.js）
    const THEME_TOKEN_MAP = {
      bgBase: '--dsw-alias-bg-base',
      bgLayer1: '--dsw-alias-bg-layer-1',
      bgLayer2: '--dsw-alias-bg-layer-2',
      bgLayer3: '--dsw-alias-bg-layer-3',
      bgModulePlatform: '--dsw-alias-bg-module-platform',
      bgDocumentPreview: '--dsw-alias-bg-document-preview',
      overlay: '--dsw-alias-bg-overlay',
      sidebarFill: '--dsw-specific-sidebar-fill',
      borderL2: '--dsw-alias-border-l2',
      borderL3: '--dsw-alias-border-l3',
      labelPrimary: '--dsw-alias-label-primary',
      labelSecondary: '--dsw-alias-label-secondary',
      labelTertiary: '--dsw-alias-label-tertiary',
      accent: '--dsw-alias-brand-primary-new-colorprimary-new-color',
      accentHover: '--dsw-alias-button-info-hover',
      onAccent: '--dsw-alias-label-on-color',
      hover: '--dsw-alias-interactive-bg-hover',
      success: '--dsw-alias-state-success-primary',
      error: '--dsw-alias-state-error-primary',
      bubble: '--dsw-specific-bubble',
      mask: '--dsw-alias-bg-mask-1',
    }
    const THEME_MSG_SOURCE = 'whale-host'
    const FRAME_MSG_SOURCE = 'whale-frame'

    /** 读取 DSH 宿主当前主题（深浅色 + 计算后的设计变量值）；读不到时字段缺省，原型走内置回退 */
    function readHostTheme() {
      try {
        const dark = document.body.hasAttribute('data-ds-dark-theme')
        const cs = getComputedStyle(document.body)
        const tokens = {}
        for (const [key, cssVar] of Object.entries(THEME_TOKEN_MAP)) {
          const value = cs.getPropertyValue(cssVar).trim()
          if (value) tokens[key] = value
        }
        return { dark, tokens }
      } catch {
        return { dark: false, tokens: {} }
      }
    }

    /**
     * 把宿主主题实时同步给鲸屋 iframe：
     *   · iframe 加载完成 / 主动发来 ready 时立即推送
     *   · 宿主 body 的 data-ds-dark-theme 或样式变化（换主题、换强调色）时 MutationObserver 推送
     */
    function useHostTheme(frameRef, active) {
      React.useEffect(() => {
        if (!active) return undefined
        let observer = null
        let raf = 0
        const send = () => {
          const win = frameRef.current?.contentWindow
          if (!win) return
          try {
            win.postMessage({ source: THEME_MSG_SOURCE, type: 'theme', theme: readHostTheme() }, '*')
          } catch { /* ignore */ }
        }
        const schedule = () => {
          if (raf) return
          raf = requestAnimationFrame(() => { raf = 0; send() })
        }
        const onMessage = (e) => {
          if (e.source !== frameRef.current?.contentWindow) return
          if (e.data?.source === FRAME_MSG_SOURCE && e.data?.type === 'ready') send()
        }
        const onLoad = () => send()
        const frame = frameRef.current
        frame?.addEventListener('load', onLoad)
        window.addEventListener('message', onMessage)
        window.addEventListener('resize', schedule)
        send()
        const retries = [150, 450, 1000].map((ms) => setTimeout(send, ms))
        try {
          observer = new MutationObserver(schedule)
          observer.observe(document.body, { attributes: true, attributeFilter: ['data-ds-dark-theme', 'class', 'style'] })
          observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style', 'data-theme'] })
        } catch { /* ignore */ }
        return () => {
          if (raf) cancelAnimationFrame(raf)
          retries.forEach(clearTimeout)
          observer?.disconnect()
          frame?.removeEventListener('load', onLoad)
          window.removeEventListener('message', onMessage)
          window.removeEventListener('resize', schedule)
        }
      }, [active])
    }

    function WhaleRoomOverlay() {
      const cfg = useConfig()
      const [open, setOpen] = useOpenState()
      const frameRef = React.useRef(null)
      useHostTheme(frameRef, open && cfg.enabled)

      React.useEffect(() => {
        if (!open) return undefined
        const onKeyDown = (e) => { if (e.key === 'Escape') setOpen(false) }
        window.addEventListener('keydown', onKeyDown)
        return () => window.removeEventListener('keydown', onKeyDown)
      }, [open])

      if (!cfg.enabled) return null

      if (!open) {
        return React.createElement('button', {
          type: 'button',
          className: 'dsh-whale-room-launcher',
          title: '进入鲸屋',
          onClick: () => setOpen(true),
        },
          React.createElement('span', { className: 'dsh-whale-room-dot' }),
          '进入鲸屋',
        )
      }

      return React.createElement('div', { className: 'dsh-whale-room-root' },
        React.createElement('iframe', {
          ref: frameRef,
          className: 'dsh-whale-room-frame',
          src: PROTOTYPE_URL,
          title: '鲸屋',
          allow: 'autoplay; fullscreen',
        }),
        React.createElement('button', {
          type: 'button',
          className: 'dsh-whale-room-exit',
          title: '回到 DSH 原生界面',
          onClick: () => setOpen(false),
        }, '✕ 退出鲸屋'),
      )
    }

    /* ------------------------------------------------------------ apply */

    function apply(ctx) {
      ensureStyles()

      try {
        ctx.effect(() => ctx.slots.inject(SLOT, () => ctx.slots.register({
          name: SLOT,
          id: ENTRY_ID,
          order: ENTRY_ORDER,
        }, () => React.createElement(WhaleRoomOverlay))), 'whale-room: overlay')
      } catch (error) {
        // 这个宿主版本没有 shell.overlay：静默不渲染，不影响应用本身
        console.warn('[dsh-whale-room] shell.overlay is unavailable:', error)
      }

      fetchConfig().then(setResolvedConfig).catch(() => {})

      ctx.effect(() => () => { removeStyles() }, 'whale-room: cleanup')
    }

    exports.apply = apply
    exports.inject = ['slots']
    exports.__test = {
      SLOT, ENTRY_ID, ENTRY_ORDER, STYLE_ID, CONFIG_URL, PROTOTYPE_URL, DEFAULT_CONFIG, CSS,
      THEME_TOKEN_MAP, THEME_MSG_SOURCE, FRAME_MSG_SOURCE,
      normalizeConfig,
      readHostTheme,
      getConfig: () => ({ ...resolvedConfig }),
      setConfigForTest: (raw) => setResolvedConfig(normalizeConfig(raw)),
    }
    return module.exports
  },
})