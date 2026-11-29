// 微信 Live 的主面板。版式：**顶栏（收起 DSH 侧栏 + 6 项横向导航 + 账号▾ ⚙）+ 页面容器 + 底栏（5 项横向导航 + 状态灯）**。
//
// 自持 `active`：初始从 RPC `{ op: 'ui.get' }` 取，切换后 `{ op: 'ui.set', args: { page } }`。
// 「上次看的是哪一页」是唯一落盘的状态；页面内的筛选、滚动位置留在内存，退出即丢弃
// （设计稿 §2.3）。`ui.set` 失败不回滚、不弹窗——导航已经切过去了，下次打开顶多回到上一页。
//
// 中间那一块是**唯一**的滚动容器（`overflow: auto`），顶栏与底栏是 `flex: none`：
// 页面再长，导航都不跟着滚走。
import { h, useEffect, useRef, useState } from '../react.js'
import { DEFAULT_PAGE, isPageId, takeRequestedPage } from '../../../lib/live/pages.js'
import { useAccount } from '../components/account-bar.js'
import { setPageNavigator } from '../navigate.js'
import { openSettings } from '../open-settings.js'
import { takeLivePage } from '../open-live.js'
import { liveRpc } from '../rpc.js'
import { toggleDshSidebar, canToggleDshSidebar } from '../toggle-sidebar.js'
import { Nav } from './nav.js'
import { pageById } from './pages.js'

/**
 * 顶栏的「账号▾」：本机微信账号清单 + 切换。
 *
 * 复用页面那一行的 `useAccount()`：清单它自己取（取不到就如实说「读不到账号」），
 * 「选了哪个号」与页面共用一份（`src/live/account-store.js`）——在这里切了，页面跟着换。
 *
 * 原来这一颗是**占位按钮**——`title` 写着「切换账号（建设中）」、没有 `onClick`，
 * 点下去什么都不发生。用户看到的就是「账号切换点击没有用」。
 */
function AccountMenu() {
  const account = useAccount()
  const [open, setOpen] = useState(false)

  const multi = account.accounts.length > 1
  const label = account.active ?? (account.status === 'error' ? '读不到账号' : '账号')

  // 一个号都没有 / 读不到：不给下拉，只如实说是哪一种。
  if (!multi) {
    return h('span', {
      className: 'wl-iconbutton wl-account-top',
      'data-tone': account.status === 'error' ? 'error' : 'muted',
      title: account.status === 'error'
        ? `读不到本机微信账号：${String(account.error?.message ?? account.error)}`
        : account.accounts.length === 1
          ? `当前账号：${label}（只有一个账号，不用切）`
          : '没有找到本机微信账号数据目录',
    }, label)
  }

  return h('span', { className: 'wl-account-menu' },
    h('button', {
      type: 'button',
      className: 'wl-iconbutton',
      title: '切换本机微信账号',
      'aria-label': '切换账号',
      'aria-haspopup': 'menu',
      'aria-expanded': open,
      onClick: () => setOpen((previous) => !previous),
    }, label, h('span', { 'aria-hidden': true }, '▾')),
    open
      ? h('div', { className: 'wl-account-pop', role: 'menu' },
        account.accounts.map((item) => h('button', {
          key: item.wxid,
          type: 'button',
          role: 'menuitemradio',
          className: 'wl-account-option',
          'aria-checked': item.wxid === account.active,
          'data-active': item.wxid === account.active ? 'true' : undefined,
          onClick: () => {
            account.pick(item.wxid)
            setOpen(false)
          },
        },
          h('span', { className: 'wl-account-option-name' }, item.wxid),
          item.running === false ? h('span', { className: 'wl-account-muted' }, '（未运行）') : null,
          item.wxid === account.active ? h('span', { className: 'wl-account-check', 'aria-hidden': true }, '✓') : null)))
      : null)
}

/**
 * 顶栏的「⚙」：跳到「PC微信」（现在叫「微信 Live」）设置页。
 *
 * 原来也是占位（`title` 写着「建设中」、没有 `onClick`），用户点设置页没有反应。
 * 怎么跳见 `src/live/open-settings.js` 的文件头（走宿主 `sidebar.settings` 那个座位的
 * store，不合成键盘事件——桌面端的可配置键位由原生桥接管，合成 DOM 事件到不了）。
 *
 * `openSettings()` 回 `false` 时**把原因说出来**（`title` + 一行说明），不假装打开了。
 */
function GearButton() {
  const [note, setNote] = useState('')
  const go = async () => {
    const opened = await openSettings()
    setNote(opened ? '' : '没能打开宿主设置面板：请从左侧栏的「设置」进去，选「微信 Live」。')
  }
  return h('span', { className: 'wl-gear' },
    h('button', {
      type: 'button',
      className: 'wl-iconbutton',
      title: note || '打开「微信 Live」设置',
      'aria-label': '打开设置',
      onClick: () => { void go() },
    }, h('span', { 'aria-hidden': true }, '⚙')),
    note ? h('span', { className: 'wl-account-muted wl-gear-note', role: 'status' }, note) : null)
}

/**
 * 顶栏左上的「收起 / 展开 DSH 左侧菜单」：一颗只有图标的按钮（宿主侧栏那条 `Ctrl+B` 同一件事）。
 *
 * 宿主的能力经 `src/live/toggle-sidebar.js` 登记进来（`entry.js` 的 `apply` 才拿得到 `ctx`）：
 *
 * - 登记上了 → 可点，点了调宿主 `layout.toggleSidebar()`；
 * - 没登记上（宿主没给 `layout`，或者那一版没有 `toggleSidebar`）→ **`disabled`**
 *   + `title` 写明原因，绝不假装点了；
 * - 真的调了但宿主那边抛了 → 在 `title` 上换成「没能切换」并说明该去哪手动收，
 *   不弹窗、也不谎称成功（与 ⚙ 那颗同一条规矩）。
 *
 * 图标当开关态用：**竖向分隔线靠右** = 试着收起（左侧那一栏会消失）；靠左 = 试着展开。
 * 这与许多编辑器的侧栏图标同一个画法，也省掉了「面板里再记一份收起状态」这套第二真相
 * （`toggle-sidebar.js` 说明了为什么不能记）。
 */
function SidebarToggle() {
  // 每次点完换一个「试过的方向」，只影响图标与 title，不声称知道宿主的真实状态。
  const [attempts, setAttempts] = useState(0)
  const [failed, setFailed] = useState(false)
  const collapsed = attempts % 2 === 1
  const hint = collapsed
    ? '再次点开 DSH 左侧菜单（Ctrl+B 也能切）'
    : '收起 DSH 左侧菜单，让面板更宽（Ctrl+B 也能切）'
  const go = async () => {
    setFailed(false)
    const ok = await toggleDshSidebar()
    if (ok) setAttempts((count) => count + 1)
    else setFailed(true)
  }
  return h('button', {
    type: 'button',
    className: 'wl-iconbutton wl-sidebar-toggle',
    'data-collapsed': collapsed ? 'true' : undefined,
    disabled: !canToggleDshSidebar(),
    title: failed
      ? '没能切换 DSH 左侧菜单：请在宿主界面上手动收起/展开（或按 Ctrl+B）'
      : canToggleDshSidebar()
        ? hint
        : '这一版 DSH 没有提供「收起左侧菜单」的能力，按钮不可用（可以按 Ctrl+B）',
    'aria-label': collapsed ? '展开 DSH 左侧菜单' : '收起 DSH 左侧菜单',
    onClick: () => { void go() },
  }, h(SidebarIcon, { collapsed }))
}

/** 24px 方框 + 左侧一条栏：分隔线靠右 = 收起、靠左 = 展开。`currentColor`，跟着主题走。 */
function SidebarIcon({ collapsed }) {
  const divider = collapsed ? 'M4.5 3.5v17' : 'M12.5 3.5v17'
  return h('svg', {
    width: 18,
    height: 18,
    viewBox: '0 0 17 24',
    fill: 'none',
    'aria-hidden': true,
  },
  h('rect', { x: 0.75, y: 2.75, width: 16.5, height: 18.5, rx: 2.5, stroke: 'currentColor', strokeWidth: 1.3 }),
  h('path', { d: divider, stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round' }))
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
    // 顶栏：左 = 收起 DSH 侧栏；中 = 「看微信」那 6 项；右 = 账号▾ 与 ⚙。
    h('div', { className: 'wl-bar wl-bar-top' },
      h('div', { className: 'wl-bar-lead' }, h(SidebarToggle)),
      h('div', { className: 'wl-bar-center' }, h(Nav, { zone: 'top', active, onSelect: select })),
      h('div', { className: 'wl-actions' },
        h(AccountMenu),
        h(GearButton))),

    // 页面容器：三栏里唯一滚动的那一块（顶/底栏都 `flex: none`）。
    h('div', { className: 'wl-content', role: 'tabpanel', 'aria-label': current.label },
      h(Current)),

    // 底栏：左 = 「算数据与产出」那 5 项；右 = 状态灯。
    h('div', { className: 'wl-bar wl-bar-bottom' },
      h('div', { className: 'wl-bar-center' }, h(Nav, { zone: 'bottom', active, onSelect: select })),
      h('div', { className: 'wl-bar-end' }, h(StatusLight, status))))
}
