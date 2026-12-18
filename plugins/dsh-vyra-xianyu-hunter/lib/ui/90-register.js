    /* ============================================================
       10. 侧栏图标 + 注册
       ============================================================ */

    function HunterMark(props) {
      const size = (props && props.size) || 20
      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 24 24',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.7,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': true,
          focusable: 'false',
          style: { display: 'block', flex: 'none' },
        },
        h('path', { key: 'a', d: 'M3 12c2.5-3.6 5.8-5.2 9-5.2 2.6 0 4.8 1.1 6.2 2.6L16 12l2.2 2.6c-1.4 1.5-3.6 2.6-6.2 2.6-3.2 0-6.5-1.6-9-5.2z' }),
        h('circle', { key: 'b', cx: 13.6, cy: 10.8, r: 1, fill: 'currentColor', stroke: 'none' }),
        h('path', { key: 'c', d: 'M18.5 5.5 21 3M19.8 9.6h2.7' }),
      )
    }

    /** 侧栏图标：会收到 {size, active} */
    function HunterIcon(props) {
      const size = (props && props.size) || 20
      const active = !!(props && props.active)
      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 24 24',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: active ? 2 : 1.7,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': true,
          focusable: 'false',
          style: { display: 'block', flex: 'none' },
        },
        h('path', { key: 'a', d: 'M3 12c2.5-3.6 5.8-5.2 9-5.2 2.6 0 4.8 1.1 6.2 2.6L16 12l2.2 2.6c-1.4 1.5-3.6 2.6-6.2 2.6-3.2 0-6.5-1.6-9-5.2z' }),
        h('circle', { key: 'b', cx: 13.6, cy: 10.8, r: 1, fill: 'currentColor', stroke: 'none' }),
        h('path', { key: 'c', d: 'M18.5 5.5 21 3M19.8 9.6h2.7' }),
      )
    }

    function hostSessions(ctx) {
      try {
        if (ctx && typeof ctx.get === 'function') {
          const got = ctx.get('sessions')
          if (got) return got
        }
        return (ctx && ctx.sessions) || null
      } catch {
        return null
      }
    }

    return {
      inject: ['slots', 'sessions'],
      apply(ctx) {
        const sessions = hostSessions(ctx)
        ctx.slots.inject('sidebar.panellist', () =>
          ctx.slots.register(
            { name: 'sidebar.panellist', id: 'xianyu-hunter', order: 62, label: () => '闲鱼猎手' },
            HunterIcon,
          ))
        ctx.slots.inject('main', () =>
          ctx.slots.register(
            {
              name: 'main',
              key: 'xianyu-hunter',
              // 声明一个 session 作用域子座位，宿主才会把 SessionProvider /
              // renderFactorySlot 交给面板；少了它问 AI 浮窗嵌不了会话正文。
              children: { 'xianyu-hunter.assistant': { kind: 'single', scope: 'session' } },
            },
            (props = {}) => h(Panel, { ...props, sessions: sessions || (props && props.sessions) || null }),
          ))
      },
    }
  },
})
