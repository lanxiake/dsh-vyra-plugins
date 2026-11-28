// 微信 Live 的主面板：顶栏（导航胶囊 + 「账号▾」「⚙」）+ 页面容器 + 底栏（导航胶囊 + 状态灯）。
//
// 自持 `active`：初始从 RPC `{ op: 'ui.get' }` 取，切换后 `{ op: 'ui.set', args: { page } }`。
// 「上次看的是哪一页」是唯一落盘的状态；页面内的筛选、滚动位置留在内存，退出即丢弃
// （设计稿 §2.3）。`ui.set` 失败不回滚、不弹窗——导航已经切过去了，下次打开顶多回到上一页。
import { h, useEffect, useRef, useState } from '../react.js'
import { DEFAULT_PAGE, isPageId, takeRequestedPage } from '../../../lib/live/pages.js'
import { setPageNavigator } from '../navigate.js'
import { takeLivePage } from '../open-live.js'
import { liveRpc } from '../rpc.js'
import { Nav } from './nav.js'
import { pageById } from './pages.js'

/** 「⚙」：之后打开「PC微信」设置页；现在只把位置占住。 */
function AccountMenu() {
  return h('button', {
    type: 'button',
    className: 'wl-iconbutton',
    title: '切换账号（建设中）',
    'aria-label': '切换账号',
  }, '账号', h('span', { 'aria-hidden': true }, '▾'))
}

function GearButton() {
  return h('button', {
    type: 'button',
    className: 'wl-iconbutton',
    title: '打开「PC微信」设置（建设中）',
    'aria-label': '打开设置',
  }, h('span', { 'aria-hidden': true }, '⚙'))
}

/**
 * 右下角状态灯。三档：绿=已连接 / 黄=降级 / 红=未连接。
 * 现在只有 Live 的 RPC 能探：`ui.get` 通了就说明面板这一侧是通的，如实说「可用」而不是假装微信已连上。
 */
function StatusLight({ tone, label, detail }) {
  return h('button', {
    type: 'button',
    className: 'wl-status',
    'data-tone': tone,
    title: detail,
    'aria-label': `状态：${label}`,
  },
    h('span', { className: 'wl-status-dot', 'aria-hidden': true }),
    h('span', null, label))
}

/** 当前页面没有渲染出来的兜底：只可能出现在页面注册表被改坏的版本上。 */
function MissingPage({ id }) {
  return h('div', { className: 'wl-placeholder' },
    h('p', { className: 'wl-placeholder-text' }, `页面「${id}」不在这个版本里`))
}

/**
 * 面板主组件。
 *
 * 页面 id 的判定只有一条规则（`lib/live/pages.js` 的 `isPageId`，Host 的 `ui.set` 也用它）。
 * **兜底只发生在这两处「外来 id」的入口**：`ui.get` 读回来的页、用户点的那一项。
 * 内部状态里的 `active` 永远是合法 id，渲染时不再做「认不出就换一页」的猜测。
 */
export function LiveApp() {
  const [active, setActive] = useState(DEFAULT_PAGE)
  // 恢复期间不写回磁盘：否则「读到 A → 还没读完就把缺省页写进去」会把用户上次的页覆盖掉。
  const restored = useRef(false)
  const [status, setStatus] = useState({ tone: 'warn', label: '检查中', detail: '正在连接微信 Live 服务…' })

  useEffect(() => {
    const controller = new AbortController()
    // 「设置页说要停在某一页」在**挂载时**取一次（`lib/live/pages.js` 的 `takeRequestedPage`，
    // 设置页那一侧写的是同一份模块）。它优先于 `ui.get` 读回来的那一页：用户点「去用户画像」
    // 就是想看那一页，不该回到上次的页面。
    const requested = typeof takeLivePage === 'function' ? takeLivePage() : null
    void (async () => {
      try {
        const data = await liveRpc('ui.get', undefined, { signal: controller.signal })
        if (controller.signal.aborted) return
        // 外来 id（文件内容）：不认识就留在缺省页，与 `ui.get` 自己的归一结果一致。
        const page = isPageId(requested) ? requested : data?.page
        if (isPageId(page)) setActive(page)
        setStatus({ tone: 'ok', label: '可用', detail: '微信 Live 服务已连接；微信与侧车状态在「状态信息」里。' })
      } catch (err) {
        if (err?.name === 'AbortError') return
        // 读不到上次的页不影响使用：留在缺省页，但把原因如实说明。
        setStatus({
          tone: 'off',
          label: '未连接',
          detail: [err?.message, err?.suggestion].filter(Boolean).join('｜') || '读不到界面状态',
        })
      } finally {
        if (!controller.signal.aborted) restored.current = true
      }
    })()
    return () => controller.abort()
  }, [])

  const select = (id) => {
    // 只接受导航自己给出的 id；不认识的直接忽略，而不是悄悄跳到另一页。
    if (!isPageId(id)) return
    setActive(id)
    // 记不住不是致命问题：导航已经切过去了，下一次打开顶多回到上一页。
    if (!restored.current) return
    void liveRpc('ui.set', { page: id }).catch(() => {})
  }

  // 页面之间的跳转（`navigate.js`）只能经过这里切页。**每次渲染登记一次**：`select` 每次
  // 渲染都是新函数，但它做的事一样——登记最新那个，页面拿到的永远是与本轮 `active`、
  // `restored` 一致的那个闭包。登记本身不触发渲染，所以不会自激。
  setPageNavigator(select)

  const current = pageById(active) ?? pageById(DEFAULT_PAGE)
  const Current = current.Component ?? MissingPage

  return h('div', { className: 'wl-root', 'data-wechat-live-ui': '' },
    h('div', { className: 'wl-bar wl-bar-top' },
      h(Nav, { zone: 'top', active, onSelect: select }),
      h('div', { className: 'wl-spacer' }),
      h('div', { className: 'wl-actions' },
        h(AccountMenu),
        h(GearButton))),

    h('div', { className: 'wl-content', role: 'tabpanel', 'aria-label': current.label },
      h(Current)),

    h('div', { className: 'wl-bar wl-bar-bottom' },
      h(Nav, { zone: 'bottom', active, onSelect: select }),
      h('div', { className: 'wl-spacer' }),
      h(StatusLight, status)))
}
