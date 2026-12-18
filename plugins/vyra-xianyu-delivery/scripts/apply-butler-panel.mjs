// 把闲鱼管家的浮窗插进 client.js 的 XianyuDelivery 里。
//
// 为什么是插入而不是新建一个文件：client.js 是一个自包含的 __ModuleLoader__ 工厂
// （不能有裸 import），所有组件都在那个闭包里。硬拆出去要改加载方式，风险不成比例。
//
// 两步：
//   1. 在 XianyuDelivery 的 return 之前插一个 <ButlerDock>（浮窗按钮 + 浮窗本体）；
//   2. 在闭包里加 ButlerDock / ButlerPanel 两个组件。
//
// 每步 assert 命中，命中不到就退出，绝不半改。
import { readFileSync, writeFileSync } from 'node:fs'

const p = 'plugins/vyra-xianyu-delivery/client.js'
let s = readFileSync(p, 'utf8')
const before = s.length

/* ── 1. 组件定义：插在 Icon 之前（Icon 是闭包里最后一个函数） ── */

const ANCHOR = `    function Icon(props) {`

if (!s.includes(ANCHOR)) {
  console.error('ANCHOR (Icon) NOT FOUND')
  process.exit(1)
}

const COMPONENTS = `    /* ── 闲鱼管家 ────────────────────────────────────────────────────────
       浮窗里嵌的是**宿主的** conversation.content，不是自己画的气泡列表。
       所以上传、模型选择、权限模式、真正的流式输出全都有——复刻不出来。

       两件事必须一起做对，否则画出来是空的：
         · 「新建会话」走 RPC butlerSession（宿主半建）。浏览器的 ISessions.create 会把
           agentPreset 静默丢掉，客户端建不出「按闲鱼管家预设跑」的会话。
         · 拿到 sessionId 后 sessions.retain(id) 换成一个 SessionReference，再交给
           SessionProvider 的 session prop。传 id 字符串不行，它要的是引用对象。
       ─────────────────────────────────────────────────────────────────── */

    // 浮窗的初始位置与尺寸。中间偏右，别挡住左侧会话列表。
    function butlerBox() {
      const vw = typeof window === 'undefined' ? 1200 : (window.innerWidth || 1200)
      const vh = typeof window === 'undefined' ? 800 : (window.innerHeight || 800)
      const width = Math.max(360, Math.min(600, Math.round(vw * 0.4)))
      const height = Math.max(320, Math.min(680, Math.round(vh * 0.66)))
      return {
        left: Math.max(8, vw - width - 28),
        top: Math.max(8, Math.round((vh - height) / 2)),
        width,
        height,
      }
    }

    // 夹回屏幕内。窗口拖到边上之后缩小浏览器，不该剩半个在外面。
    function clampButlerBox(next) {
      const vw = window.innerWidth
      const vh = window.innerHeight
      const width = Math.max(340, Math.min(next.width, vw - 16))
      const height = Math.max(280, Math.min(next.height, vh - 16))
      return {
        left: Math.max(8, Math.min(next.left, vw - width - 8)),
        top: Math.max(8, Math.min(next.top, vh - height - 8)),
        width,
        height,
      }
    }

    /**
     * 宿主的会话正文 + 输入框。
     *
     * 没拿到 kit 时不假装能用：明确说一句为什么，而不是画一个自己拼的输入框——
     * 那会让人以为「发出去了」，实际没进任何会话。
     */
    function ButlerHost({ SessionProvider, renderFactorySlot, reference }) {
      const noKit = typeof SessionProvider !== 'function' || typeof renderFactorySlot !== 'function'
      if (noKit) {
        return h('div', { style: { padding: '18px', fontSize: '13px', lineHeight: 1.75, opacity: 0.75 } },
          '这个宿主没把会话正文交给插件，浮窗里嵌不了输入框。',
          h('br'),
          '可以在左侧会话列表里找到「闲鱼管家」那条，直接在那里说话。')
      }
      // 没拿到 reference 时**不传** session：传 null 会让 SessionProvider 认为
      // 你要显示一个空会话，而省略它才是「用外层作用域」。
      const props = reference ? { session: reference } : {}
      return h(SessionProvider, props,
        // embedded：按面板尺寸排版；hero:false：去掉大页面的空会话引导。
        renderFactorySlot('conversation.content', { variant: 'embedded', phase: 'active', hero: false }))
    }

    /** 浮窗本体。 */
    function ButlerPanel({ onClose, SessionProvider, renderFactorySlot, sessions }) {
      const [box, setBox] = useState(butlerBox)
      const [info, setInfo] = useState({ loading: true, available: false, reason: '', sessionId: '', models: [], model: '' })
      const [reference, setReference] = useState(null)
      const [starting, setStarting] = useState(false)
      const [notice, setNotice] = useState('')
      const drag = useRef(null)

      // 打开时问一次：有没有保存过的会话、预设装没装上、能用哪些模型。
      const loadInfo = useCallback(async () => {
        try {
          const d = await rpc({ op: 'butlerState' }, 20000)
          setInfo({ loading: false, ...d })
        } catch (err) {
          setInfo({ loading: false, available: false, reason: String(err.message || err), sessionId: '', models: [], model: '' })
        }
      }, [])
      useEffect(() => { void loadInfo() }, [loadInfo])

      // 有会话就立刻 retain 它。retain 出来的引用要在卸载时还回去，
      // 否则宿主那边的引用计数只增不减。
      const sessionId = info.sessionId || ''
      useEffect(() => {
        if (!sessionId || !sessions || typeof sessions.retain !== 'function') return undefined
        let held = null
        try {
          held = sessions.retain(sessionId, { source: 'xianyuButler' })
          setReference(held)
        } catch (err) {
          // 会话可能已经被删了：让用户按「新建会话」，不要静默显示一段别人的对话。
          setReference(null)
          setNotice('这条管家会话打不开了（可能已被删除），点「新建会话」。')
        }
        return () => {
          setReference(null)
          try { held && held.release && held.release() } catch { /* 还不回去不该影响关闭 */ }
        }
      }, [sessionId, sessions])

      const startSession = useCallback(async () => {
        setStarting(true)
        setNotice('')
        try {
          const r = await rpc({ op: 'butlerSession', model: info.model || '' }, 120000)
          if (!r || r.ok === false) {
            setNotice(r && r.reason ? r.reason : '建会话失败')
            return
          }
          setNotice('')
          await loadInfo()
        } catch (err) {
          setNotice(String(err.message || err))
        } finally {
          setStarting(false)
        }
      }, [info.model, loadInfo])

      const pickModel = useCallback(async (value) => {
        setInfo((s) => ({ ...s, model: value }))
        try {
          await rpc({ op: 'setSetting', key: 'butler.model', value }, 20000)
        } catch {
          // 存不上不影响本次使用，下次打开会回到默认
        }
      }, [])

      // 拖动：监听器挂 window，不挂元素。快速拖拽时指针会跑出把手，
      // 挂元素的 mousemove 当场就收不到了。
      const follow = useCallback((compute) => {
        const onMove = (event) => {
          if (!drag.current) return
          event.preventDefault()
          setBox(clampButlerBox(compute(drag.current.start, event)))
        }
        const onUp = () => {
          drag.current = null
          window.removeEventListener('mousemove', onMove)
          window.removeEventListener('mouseup', onUp)
          window.removeEventListener('blur', onUp)
          document.body.style.userSelect = ''
        }
        window.addEventListener('mousemove', onMove)
        window.addEventListener('mouseup', onUp)
        window.addEventListener('blur', onUp)
        document.body.style.userSelect = 'none'
      }, [])

      const beginDrag = useCallback((event) => {
        if (event.button !== 0) return
        // 点标题栏里的按钮是「点」，不是「开始拖」
        if (event.target.closest('button')) return
        event.preventDefault()
        drag.current = { start: { ...box, x: event.clientX, y: event.clientY } }
        follow((start, now) => ({
          ...start,
          left: start.left + (now.clientX - start.x),
          top: start.top + (now.clientY - start.y),
        }))
      }, [box, follow])

      useEffect(() => {
        const onResize = () => setBox((cur) => clampButlerBox(cur))
        window.addEventListener('resize', onResize)
        return () => window.removeEventListener('resize', onResize)
      }, [])

      const models = Array.isArray(info.models) ? info.models : []
      const modelValue = info.model || ''
      const currentModelLabel = (() => {
        const hit = models.find((m) => (m.provider + ':' + m.model) === modelValue)
        return hit ? (hit.name || hit.model) : '跟随当前模型'
      })()

      return h('div', {
        style: {
          position: 'fixed', zIndex: 70, pointerEvents: 'auto',
          left: box.left, top: box.top, width: box.width, height: box.height,
          // 内联 box-sizing：宿主的全局 reset 比 class 更 specific，
          // 写成 CSS 实际还是 content-box，窗口会比设定值大 2px。
          boxSizing: 'border-box',
          display: 'flex', flexDirection: 'column', overflow: 'hidden',
          borderRadius: '14px', border: '1px solid rgba(127,127,127,.3)',
          background: 'var(--dsw-alias-bg-layer-1, #232324)', color: 'inherit',
          boxShadow: '0 18px 48px rgba(0,0,0,.42)',
          font: 'inherit',
        },
        role: 'dialog', 'aria-label': '闲鱼管家', 'aria-modal': 'false',
      },
        // 标题栏 = 拖动把手
        h('div', {
          onMouseDown: beginDrag,
          title: '拖动标题栏可以移动',
          style: {
            display: 'flex', alignItems: 'center', gap: '8px', flex: 'none',
            padding: '10px 12px', cursor: 'move', userSelect: 'none',
            borderBottom: '1px solid rgba(127,127,127,.18)',
          },
        },
          h('span', { style: { fontSize: '14px', fontWeight: 700 } }, '闲鱼管家'),
          h('span', { style: { fontSize: '11.5px', opacity: 0.5, maxWidth: '180px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }, title: modelValue || '跟随宿主当前默认模型' },
            currentModelLabel),
          h('span', { style: { flex: 1 } }),
          h('button', {
            style: { ...S.btn, padding: '3px 10px', fontSize: '12px' },
            disabled: starting || !info.available,
            title: info.available ? '开一段新的管家对话（旧对话还在左侧列表里）' : (info.reason || '管家不可用'),
            onClick: () => { void startSession() },
          }, starting ? '创建中…' : '新建会话'),
          h('button', {
            style: { ...S.btn, padding: '3px 10px', fontSize: '12px' },
            onClick: onClose,
            'aria-label': '关闭管家',
          }, '关闭')),

        // 模型下拉：为了隐私数据选本地模型时，这里是唯一的口子。
        // 换模型只影响**下一次新建会话**——已有会话的模型在建立时就定了。
        h('div', {
          style: {
            display: 'flex', alignItems: 'center', gap: '8px', flex: 'none',
            padding: '7px 12px', borderBottom: '1px solid rgba(127,127,127,.12)', fontSize: '12px',
          },
        },
          h('span', { style: { opacity: 0.55, flex: 'none' } }, '模型'),
          h('select', {
            style: { ...S.input, padding: '3px 8px', fontSize: '12px', flex: 1, minWidth: 0 },
            value: modelValue,
            onChange: (e) => { void pickModel(e.target.value) },
            title: '换模型只影响下一次新建会话',
          },
            h('option', { value: '' }, '跟随宿主当前模型'),
            models.map((m) => h('option', { key: m.provider + ':' + m.model, value: m.provider + ':' + m.model },
              (m.provider ? m.provider + ' · ' : '') + (m.name || m.model))))),

        notice ? h('div', {
          style: { flex: 'none', padding: '7px 12px', fontSize: '12px', color: '#d97706', borderBottom: '1px solid rgba(127,127,127,.12)' },
        }, notice) : null,

        !info.loading && !info.available
          ? h('div', { style: { padding: '18px', fontSize: '13px', lineHeight: 1.75, opacity: 0.8 } },
            '管家现在还开不了：',
            h('br'),
            String(info.reason || '未知原因'))
          : null,

        !info.loading && info.available && !sessionId
          ? h('div', { style: { padding: '18px', fontSize: '13px', lineHeight: 1.75, opacity: 0.85 } },
            '还没有管家对话。',
            h('br'),
            '点右上角「新建会话」，它会在你的账号上开一条独立对话——',
            '能查会话、看订单、管卡券、改商品，界面上点得到的它都能替你点。')
          : null,

        info.loading
          ? h('div', { style: { padding: '18px', fontSize: '13px', opacity: 0.6 } }, '读取中…')
          : null,

        info.available && sessionId
          ? h('div', { style: { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' } },
            h(ButlerHost, { SessionProvider, renderFactorySlot, reference }))
          : null,

        // 右下角缩放角。原生 resize:both 拿不回自己的尺寸，下次打开不知道用户调过多大。
        h('div', {
          'aria-hidden': 'true',
          title: '拖动右下角调整大小',
          style: {
            position: 'absolute', right: 0, bottom: 0, width: '16px', height: '16px',
            cursor: 'nwse-resize', zIndex: 2, opacity: 0.5,
            background: 'linear-gradient(135deg, transparent 50%, rgba(127,127,127,.6) 50%)',
          },
          onMouseDown: (event) => {
            if (event.button !== 0) return
            event.preventDefault()
            drag.current = { start: { ...box, x: event.clientX, y: event.clientY } }
            follow((start, now) => ({
              ...start,
              width: start.width + (now.clientX - start.x),
              height: start.height + (now.clientY - start.y),
            }))
          },
        }))
    }

    /**
     * 常驻的浮动按钮 + 浮窗。
     *
     * 座位在 shell.overlay（整框浮层、不在滚动容器里），但面板画在这里——
     * 因为只有 main 那棵树拿得到 SessionProvider。按钮一直显示，
     * 「有时看不见的助手」比「一点就能叫出来的助手」更糟。
     */
    function ButlerDock({ SessionProvider, renderFactorySlot, sessions }) {
      const [open, setOpen] = useState(false)
      return h('div', null,
        open
          ? h(ButlerPanel, {
            onClose: () => setOpen(false),
            SessionProvider, renderFactorySlot, sessions,
          })
          : null,
        open ? null : h('button', {
          type: 'button',
          onClick: () => setOpen(true),
          title: '打开闲鱼管家（一个真实的 DSH 会话，能替你操作插件）',
          'aria-label': '打开闲鱼管家',
          style: {
            position: 'fixed', right: '24px', bottom: '24px', zIndex: 70,
            // shell.overlay 整层是点击穿透的，每个条目必须自己声明 pointer-events。
            pointerEvents: 'auto',
            display: 'inline-flex', alignItems: 'center', gap: '7px',
            padding: '10px 15px', borderRadius: '999px', cursor: 'pointer',
            border: '1px solid rgba(127,127,127,.32)',
            background: 'var(--dsw-alias-bg-layer-1, #232324)', color: 'inherit',
            font: 'inherit', fontSize: '13px', fontWeight: 600,
            boxShadow: '0 8px 24px rgba(0,0,0,.35)',
          },
        }, h('span', { 'aria-hidden': 'true' }, '✦'), h('span', null, '闲鱼管家')))
    }

    function Icon(props) {`

s = s.replace(ANCHOR, COMPONENTS)

/* ── 2. 在页面里挂上 ButlerDock ── */

// 挂在最外层 div 的末尾：浮窗是 position:fixed，放在哪一层都行，
// 但必须**在 XianyuDelivery 内部**——它要拿 props 里的 SessionProvider。
const TAIL_ANCHOR = `        bindItem ? h(BindServiceDialog, {
          item: bindItem,
          services,
          current: items.find((x) => x.item_id === bindItem.item_id) || {},
          onSave: bindService,
          onClose: () => setBindItem(null),
        }) : null
      )
    }`

if (!s.includes(TAIL_ANCHOR)) {
  console.error('TAIL ANCHOR NOT FOUND')
  process.exit(1)
}

const TAIL_NEXT = `        bindItem ? h(BindServiceDialog, {
          item: bindItem,
          services,
          current: items.find((x) => x.item_id === bindItem.item_id) || {},
          onSave: bindService,
          onClose: () => setBindItem(null),
        }) : null,
        // 管家浮窗。props 里的 SessionProvider / renderFactorySlot 来自 main 的
        // session 子座位声明；没有那个声明这里是 undefined，组件会如实说一句。
        h(ButlerDock, {
          SessionProvider: props.SessionProvider,
          renderFactorySlot: props.renderFactorySlot,
          sessions,
        })
      )
    }`

s = s.replace(TAIL_ANCHOR, TAIL_NEXT)

/* ── 3. XianyuDelivery 要拿到 sessions 服务 ── */

writeFileSync(p, s, 'utf8')
console.log(`ok ${before} -> ${s.length}`)
