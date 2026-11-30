/**
 * 房间能力：每一件「房间里能做的真事」。
 *
 * 能力**不知道自己在房间的哪个位置**——那是锚点和绑定的事。
 * 同一份「会话列表」能力，可以绑到书架、也可以绑到通讯塔，还能同时绑两处。
 *
 * 每个能力：
 *   id         唯一标识（命名空间.动作）
 *   label      人类可读的名字（配置面板显示）
 *   source     'dsh' 表示宿主原生提供
 *   render     渲染面板内容，返回 DOM 节点数组
 *   preview    可选，返回锚点角标 { kind, value }
 *
 * 渲染约定（沿用原来的）：先画骨架，再异步填数据；数据没来显示「读取中」，
 * 不要显示「没有」——那是误导。
 */

import { PREVIEW } from '../model.js'
import { createRender } from '../render.js'
import { createSettingsPanel } from '../config/settings-panel.js'

/**
 * 建能力表。
 *
 * 依赖（host / world / chat / close）**在 render 时注入**，不在这里预绑定。
 * 原因：能力表要在场景建好之前就注册（绑定要在建场景前解析），
 * 那时候 world 还不存在。预绑定会拿到一堆 null。
 *
 * @param deps  { host, world, chat, close } —— 也可以是 getter，
 *              这样场景建好后自动拿到最新值
 */
export function createCapabilities(deps = {}) {
  const get = (key, fallback = null) => {
    const v = deps[key]
    return typeof v === 'function' && v.__lazy ? v() : (v ?? fallback)
  }
  const render = createRender()

  /* ---------------- 会话列表 ---------------- */

  const sessionsList = {
    id: 'sessions.list',
    label: '历史会话',
    source: 'dsh',
    preview: { kind: PREVIEW.COUNT },
    async render(ctx) {
      const { card, note, empty, loading } = ctx.render ?? render
      const host = ctx.host ?? get('host')
      const close = ctx.close ?? get('close', () => {})
      const chat = ctx.chat ?? get('chat', () => {})

      const wrap = document.createElement('div')
      wrap.className = 'dsh-whale-room-panel-list'
      wrap.appendChild(loading('正在翻书…'))

      const res = await host.listSessions(20)
      wrap.replaceChildren()

      if (!res.ok) {
        wrap.appendChild(empty('还没接上会话列表'))
        wrap.appendChild(note(`原因：${res.error}`))
        return [wrap]
      }
      if (!res.value.length) {
        wrap.appendChild(empty('书架上还没有书'))
        wrap.appendChild(note('开一个新会话，这里就会多一本书。'))
        return [wrap]
      }

      for (const s of res.value) {
        wrap.appendChild(card({
          title: s.title,
          sub: formatTime(s.updatedAt) + (s.active ? ' · 当前' : ''),
          onClick: async () => {
            const r = await host.openSession(s.id)
            if (r.ok) close()
            else chat(`打不开这个会话：${r.error}`)
          },
        }))
      }
      return [wrap]
    },
    async count(ctx) {
      const host = ctx?.host ?? get('host')
      const res = await host.listSessions(50)
      return res.ok ? res.value.length : null
    },
  }

  /* ---------------- 新会话 ---------------- */

  const newSession = {
    id: 'sessions.new',
    label: '新会话',
    source: 'dsh',
    render(ctx) {
      const { card, note } = ctx?.render ?? render
      const host = ctx?.host ?? get('host')
      const world = ctx?.world ?? get('world')
      const close = ctx?.close ?? get('close', () => {})
      const chat = ctx?.chat ?? get('chat', () => {})

      return [
        card({
          title: '开一封新信',
          sub: '清空当前对话，开始新会话',
          onClick: async () => {
            world?.setAction?.('greet')
            const r = await host.newSession()
            if (r.ok) close()
            else chat(`开不了新会话：${r.error}`)
          },
        }),
        note('新会话会让你回到房间中央。'),
      ]
    },
  }

  /* ---------------- 设置 ---------------- */

  const openSettings = {
    id: 'settings.open',
    label: '设置',
    source: 'dsh',
    render(ctx) {
      const { card, note } = ctx?.render ?? render
      const host = ctx?.host ?? get('host')
      const chat = ctx?.chat ?? get('chat', () => {})

      return [
        card({
          title: '打开设置页',
          sub: '模型、外观、快捷键都在那里',
          onClick: async () => {
            const r = await host.openSettings()
            if (!r.ok) chat(`打不开设置：${r.error}`)
          },
        }),
        note('控制台上的旋钮是装饰，真正的设置在这一项里。'),
      ]
    },
  }

  /* ---------------- 插件市场 ---------------- */

  const openMarket = {
    id: 'plugins.market',
    label: '插件市场',
    source: 'dsh',
    render(ctx) {
      const { card, note } = ctx?.render ?? render
      const host = ctx?.host ?? get('host')
      const chat = ctx?.chat ?? get('chat', () => {})

      return [
        card({
          title: '逛逛插件市场',
          sub: '看看有什么新东西',
          onClick: async () => {
            const r = await host.openMarket()
            if (!r.ok) chat(`打不开市场：${r.error}`)
          },
        }),
        note('装好的插件会出现在右边的应用墙上。'),
      ]
    },
  }

  /* ---------------- 已装插件 ---------------- */

  const pluginsList = {
    id: 'plugins.list',
    label: '已装插件',
    source: 'dsh',
    async render(ctx) {
      const { card, note, empty, loading } = ctx?.render ?? render
      const host = ctx?.host ?? get('host')

      const wrap = document.createElement('div')
      wrap.className = 'dsh-whale-room-panel-list'
      wrap.appendChild(loading('正在清点…'))

      const res = await host.listPlugins()
      wrap.replaceChildren()

      if (!res.ok) {
        wrap.appendChild(empty('还没接上插件列表'))
        wrap.appendChild(note(`原因：${res.error}`))
        return [wrap]
      }
      if (!res.value.length) {
        wrap.appendChild(empty('墙上还是空的'))
        return [wrap]
      }

      for (const p of res.value) {
        wrap.appendChild(card({
          title: p.name,
          sub: [p.version && `v${p.version}`, p.enabled ? '已启用' : '已停用']
            .filter(Boolean).join(' · '),
          isStatic: true,
        }))
      }
      return [wrap]
    },
    async count(ctx) {
      const host = ctx?.host ?? get('host')
      const res = await host.listPlugins()
      return res.ok ? res.value.length : null
    },
  }

  /* ---------------- 房间设置（自举） ---------------- */

  /**
   * 房间自己的设置面板：决定每件家具连什么功能。
   *
   * **它自己也是一个能力**，默认绑在控制台上——所以架构是自洽的。
   * 唯一的兜底：即使有人把控制台的绑定改成了别的，`room.settings`
   * 永远在能力列表里，能通过配置文件或重置恢复。
   */
  const roomSettings = {
    id: 'room.settings',
    label: '房间设置',
    source: 'builtin',
    render(ctx) {
      const deps = ctx ?? {}
      const layout = deps.layout ?? get('layout')
      const library = deps.capabilities ?? get('capabilityList')
      const bindings = deps.bindings ?? get('bindings', {})
      const onChange = deps.onBindingsChange ?? get('onBindingsChange')
      const onReset = deps.onReset ?? get('onReset')
      const onOpenSettings = deps.onOpenSettings ?? get('onOpenSettings')

      if (!layout || !library) {
        const { note } = deps.render ?? render
        return [note('设置面板还没准备好（房间还在装配）。')]
      }

      return createSettingsPanel({
        layout,
        capabilities: library,
        bindings,
        onChange,
        onReset,
        onOpenSettings,
      })
    },
  }

  return [sessionsList, newSession, openSettings, openMarket, pluginsList, roomSettings]
}

/* ------------------------------------------------------------ 工具 */

/** 相对时间：「3 分钟前」比「2026-11-28 21:40」好读。 */
export function formatTime(value) {
  if (!value) return ''
  let t
  if (typeof value === 'number') t = new Date(value < 1e12 ? value * 1000 : value)
  else t = new Date(value)
  if (Number.isNaN(t.getTime())) return ''

  const diff = Date.now() - t.getTime()
  if (diff < 0) return '刚刚'
  const min = Math.floor(diff / 60000)
  if (min < 1) return '刚刚'
  if (min < 60) return `${min} 分钟前`
  const hr = Math.floor(min / 60)
  if (hr < 24) return `${hr} 小时前`
  const day = Math.floor(hr / 24)
  if (day < 30) return `${day} 天前`
  return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`
}