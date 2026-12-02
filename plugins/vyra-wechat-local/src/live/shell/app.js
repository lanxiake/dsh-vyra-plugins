// 微信 Live 的主面板。版式：**顶栏（收起 DSH 侧栏 + 6 项横向导航 + 账号 + ⚙）+ 页面容器 + 底栏（5 项横向导航 + 状态灯）**。
//
// 自持 `active`：初始从 RPC `{ op: 'ui.get' }` 取，切换后 `{ op: 'ui.set', args: { page } }`。
// 「上次看的是哪一页」是唯一落盘的状态；页面内的筛选、滚动位置留在内存，退出即丢弃
// （设计稿 §2.3）。`ui.set` 失败不回滚、不弹窗——导航已经切过去了，下次打开顶多回到上一页。
//
// 中间那一块是**唯一**的滚动容器（`overflow: auto`），顶栏与底栏是 `flex: none`：
// 页面再长，导航都不跟着滚走。
//
// ## 高度：面板自己撑满，**不看** DSH 侧栏的脸色
//
// 真机事故（用户第二轮反馈第 1 条）：「点击左侧收起 DSH 侧边菜单时，顶部和底部菜单消失」。
// 原来 `.wl-root` 写的是 `height: 100%`——百分比高度只有在**父级有确定高度**时才成立。
// 它住在宿主 `main` 槽里，父级的高度链随时可能随侧栏收起/展开而变（侧栏收起时宿主会把
// 内容区换成另一套外壳），父级一旦变成 `height: auto`，`100%` 就回落到内容高度，
// 三个孩子里只有底栏是 `flex: none`，中间那块 `min-height: 0` 又被压到 0——顶栏与内容
// 一起塌掉，只剩底栏一条。
//
// 现在的做法（见 `styles.css` 的 `.wl-root`）：
//   - `position: absolute; inset: 0` + 父级 `position: relative`：**不依赖父级的 `height`**，
//     只要父级有定位上下文，面板就铺满它。父级是 `static` 时绝对定位相对最近的定位祖先
//     （通常是视口），仍然铺满——两种宿主布局都不会塌；
//   - `min-height: 44px * 2 + 120px`：极端情况下（父级高度为 0）顶栏、底栏与一行内容仍然在；
//   - 不用 `100vh`：那是**视口**高度，与宿主把自己的外壳排在上面时对不上，
//     而且侧栏收起/展开时它不变，会被裁掉一截。
import { h, useCallback, useEffect, useRef, useState } from '../react.js'
import { DEFAULT_PAGE, isPageId, takeRequestedPage } from '../../../lib/live/pages.js'
import { useAccount, useAccountList, useAccountNames } from '../components/account-bar.js'
import { Avatar } from '../components/avatar.js'
import { setPageNavigator } from '../navigate.js'
import { openSettings } from '../open-settings.js'
import { takeLivePage } from '../open-live.js'
import { liveRpc } from '../rpc.js'
import { toggleDshSidebar, canToggleDshSidebar } from '../toggle-sidebar.js'
import { Nav } from './nav.js'
import { pageById } from './pages.js'
import { MediaViewerHost } from '../components/media-viewer.js'

/**
 * 顶栏右上角的「账号」：**头像 + 微信名称 + wxid**，点开能换号。
 *
 * 为什么它长这样（用户原话）：「每一个 TAB 页面都有切换账号的选项，需要移除。切换账号到
 * 面板右上角切换，右上角显示账号名称和 ID 和头像，只显示 ID，我看不出来是哪个账号。」
 *
 *   - 三个页面级的账号行已经删掉（`components/account-bar.js` 文件头），这里是**唯一**入口；
 *   - 一个号都不多的时候它也是按钮：下拉里列着本机所有号（点一个就换）；
 *   - 昵称从 `useAccountNames()` 来（读 `sessions.list` 里与自己的那条会话），读不到就
 *     **只显示 wxid**——不编一个名字；
 *   - 头像走共用件 `Avatar`：`talker` 传当前 wxid，它自己拼头像路由，拿不到就是名字首字。
 */
function AccountMenu() {
  // 清单用顶栏自己那一份（`useAccountList`）：它要列**全部**号，并且换页回来会重读一次。
  const list = useAccountList()
  // 「选了哪个号」在 store 里；这里读它，是为了点完下拉之后按钮上立刻换人。
  const selection = useAccount()
  const accounts = Array.isArray(list.accounts) ? list.accounts : []
  const active = list.active ?? selection.active ?? null
  const names = useAccountNames(accounts, active)
  const [open, setOpen] = useState(false)

  const name = active ? (names[active] ?? '') : ''
  const label = active ? (name || active) : ''
  const tone = list.status === 'error' ? 'error' : (active ? 'normal' : 'muted')
  const title = list.status === 'error'
    ? `读不到本机微信账号：${String(list.error?.message ?? list.error)}`
    : active
      ? `当前账号：${name ? `${name}（${active}）` : active}${accounts.length > 1 ? ' · 点这里换号' : ''}`
      : '没有找到本机微信账号数据目录'

  // 一个号都没有 / 读不到：按钮照常画（图标与文字如实说），但**不给下拉**。
  const canSwitch = accounts.length > 0

  const head = (account) => {
    const who = String(account?.wxid ?? '')
    const nick = who ? (names[who] ?? '') : ''
    const avatar = h('span', { className: 'wl-account-face' },
      h(Avatar, {
        talker: who || undefined,
        account: who || undefined,
        name: nick || who || '?',
        size: 28,
      }))
    return { who, nick, avatar }
  }

  const current = head({ wxid: active ?? '' })

  return h('span', { className: 'wl-account-menu', 'data-tone': tone },
    h('button', {
      type: 'button',
      className: 'wl-account-button',
      title,
      'aria-label': active
        ? `当前账号 ${name ? `${name} ` : ''}${active}${canSwitch ? '，点开切换账号' : ''}`
        : '账号（读不到本机微信账号）',
      'aria-haspopup': canSwitch ? 'menu' : undefined,
      'aria-expanded': canSwitch ? open : undefined,
      disabled: !canSwitch,
      onClick: () => {
        if (!canSwitch) return
        // 每次点开都重读一遍清单与昵称：微信可能刚启动、或者刚切了号。
        list.reload()
        setOpen((previous) => !previous)
      },
    },
      current.avatar,
      h('span', { className: 'wl-account-text' },
        label ? h('span', { className: 'wl-account-name', 'data-has-name': name ? 'true' : undefined }, label) : null,
        // 昵称读不到、或昵称与 wxid 相同：只显示一个（同一个东西写两遍只是噪音）。
        name && active ? h('span', { className: 'wl-account-id' }, active) : null,
        !active ? h('span', { className: 'wl-account-name' }, list.status === 'error' ? '读不到账号' : '账号') : null),
      canSwitch ? h('span', { className: 'wl-account-caret', 'aria-hidden': true }, '▾') : null),
    open && canSwitch
      ? h('div', { className: 'wl-account-pop', role: 'menu', 'aria-label': '切换账号' },
        accounts.map((item) => {
          const row = head(item)
          return h('button', {
            key: row.who,
            type: 'button',
            role: 'menuitemradio',
            className: 'wl-account-option',
            'aria-checked': row.who === active,
            'data-active': row.who === active ? 'true' : undefined,
            title: row.who,
            onClick: () => {
              selection.pick(row.who)
              setOpen(false)
            },
          },
            row.avatar,
            h('span', { className: 'wl-account-option-text' },
              h('span', { className: 'wl-account-option-name' }, row.nick || row.who),
              row.nick ? h('span', { className: 'wl-account-option-id' }, row.who) : null),
            item.running === false ? h('span', { className: 'wl-account-muted' }, '（未运行）') : null,
            row.who === active ? h('span', { className: 'wl-account-check', 'aria-hidden': true }, '✓') : null)
        }))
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
  const [status, setStatus] = useState({ tone: 'warn', label: '检查中', detail: '正在连接微信…' })
  /**
   * 「进面板时扫到的连接结论」。与顶栏那盏灯是同一份事实，分成两个状态是因为：
   *   - `status` 只有灯要的 `{ tone, label, detail }`；
   *   - 页面要的是结构化的一份（`state` / `accounts` / `active`），据此决定要不要显示空态。
   */
  const [connection, setConnection] = useState({ state: 'unknown', accounts: [], active: null, detail: '' })

  /**
   * 进面板就**真的去连一次微信**（用户第 1 条：「进入微信 Live 菜单后，就需要扫描连接微信」）。
   *
   * 以前这里只调了 `ui.get`（读「上次停在哪一页」这份界面状态）就宣布「可用」——
   * 那证明的只是**插件后端还在**，跟微信有没有运行、侧车能不能连上半点关系没有。
   * 微信没登录时，顶栏照样亮着绿灯，用户点进聊天页才发现一片空白。
   *
   * 现在按三步走，每一步失败都说得出是哪一步：
   *   1. `ui.get`：插件后端在不在（决定能不能用这个面板）；
   *   2. `accounts`：本机找到了哪些微信数据目录、**哪一个正在运行**（`running` / `pid`）；
   *   3. 有账号但没运行 → 说「微信没开」；一个号都没有 → 说「没找到微信数据」。
   *
   * 这三步都是轻量调用（实测 `accounts` 21ms），进面板扫一次不会拖慢打开速度。
   * 结果同时写进 `status`（顶栏那盏灯）与 `connection`（页面拿它决定要不要显示空态）。
   */
  const probeConnection = useCallback(async (signal) => {
    // 第 1 步：插件后端在不在。
    let page = null
    try {
      const data = await liveRpc('ui.get', undefined, { signal })
      page = data?.page
    } catch (err) {
      if (err?.name === 'AbortError') return null
      setStatus({
        tone: 'off',
        label: '未连接',
        detail: [err?.message, err?.suggestion].filter(Boolean).join('｜') || '读不到界面状态',
      })
      return { state: 'offline', accounts: [], active: null, detail: '插件后端没连上' }
    }

    // 第 2 步：扫本机的微信（数据目录 + 进程）。
    let answer = null
    try {
      answer = await liveRpc('accounts', undefined, { signal })
    } catch (err) {
      if (err?.name === 'AbortError') return null
      setStatus({
        tone: 'off',
        label: '连不上侧车',
        detail: [err?.message, err?.suggestion].filter(Boolean).join('｜') || '读不到微信账号',
      })
      return { state: 'offline', accounts: [], active: null, detail: '侧车没响应' }
    }
    if (signal?.aborted) return null

    const list = Array.isArray(answer?.accounts) ? answer.accounts : []
    const active = typeof answer?.active === 'string' && answer.active ? answer.active : list[0]?.wxid ?? null
    const mine = list.find((row) => row?.wxid === active) ?? null
    const runningCount = list.filter((row) => row?.running === true).length

    // 第 3 步：按扫到的结果说话。
    let next
    if (list.length === 0) {
      next = {
        state: 'no-account',
        accounts: [],
        active: null,
        detail: '没找到微信的数据目录：确认这台电脑装过微信并登录过。',
      }
    } else if (runningCount === 0) {
      next = {
        state: 'not-running',
        accounts: list,
        active,
        detail: `找到 ${list.length} 个微信账号，但微信没在运行：打开并登录之后重试。`,
      }
    } else {
      next = {
        state: 'ready',
        accounts: list,
        active,
        running: runningCount,
        detail: mine?.running === true
          ? `已连接微信（${list.length} 个号，${runningCount} 个在运行）。`
          : `微信在运行（${runningCount} 个号），当前选中的这个没开。`,
      }
    }
    setStatus({
      tone: next.state === 'ready' ? 'ok' : next.state === 'not-running' ? 'warn' : 'off',
      label: next.state === 'ready' ? '已连接' : next.state === 'not-running' ? '微信没开' : '没有账号',
      detail: next.detail,
    })
    setConnection(next)
    return { page, next }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    // 「设置页说要停在某一页」在**挂载时**取一次（`lib/live/pages.js` 的 `takeRequestedPage`，
    // 设置页那一侧写的是同一份模块）。它优先于 `ui.get` 读回来的那一页：用户点「去用户画像」
    // 就是想看那一页，不该回到上次的页面。
    const requested = typeof takeLivePage === 'function' ? takeLivePage() : null
    void (async () => {
      try {
        const probe = await probeConnection(controller.signal)
        if (controller.signal.aborted || !probe) return
        // 外来 id（文件内容）：不认识就留在缺省页，与 `ui.get` 自己的归一结果一致。
        const page = isPageId(requested) ? requested : probe.page
        if (isPageId(page)) setActive(page)
      } finally {
        if (!controller.signal.aborted) restored.current = true
      }
    })()
    return () => controller.abort()
  }, [probeConnection])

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
    // ── 顶栏：**全部 11 项挤在同一行** ────────────────────────────────
    // 左 = 收起 DSH 侧栏；中 = 「看微信」6 项 + 「算数据与产出」5 项（同一排，居中）；
    // 右 = 账号 + ⚙。
    //
    // 用户第 2 条要的是「底栏搬到顶部、和顶部菜单合成一行」，不是排成两行。
    // 两组之间用一道细分隔线隔开，一眼能看出是两类入口，但不另起一行。
    h('div', { className: 'wl-bar wl-bar-top' },
      h('div', { className: 'wl-bar-lead' }, h(SidebarToggle)),
      h('div', { className: 'wl-bar-center' },
        h(Nav, { zone: 'top', active, onSelect: select }),
        h('span', { className: 'wl-bar-split', 'aria-hidden': true }),
        h(Nav, { zone: 'bottom', active, onSelect: select }),
        h('span', { className: 'wl-bar-end' }, h(StatusLight, status))),
      h('div', { className: 'wl-actions' },
        h(AccountMenu),
        h(GearButton))),

    // 页面容器：整个面板里唯一滚动的那一块（顶栏 `flex: none`）。
    h('div', {
      className: 'wl-content',
      role: 'tabpanel',
      'aria-label': current.label,
      // `data-page-key`：配色靠它给每个页面一个色相（见 styles.css 里
      // 「`--wl-page-hue`」那一节）。
      //
      // ⚠️ **不能叫 `data-page`**：导航项（`.wl-tab`）已经用 `data-page` 标自己是哪一页，
      // 测试与页面逻辑都用 `[data-page="sns"]` 找**页签**。内容区也叫这个的话，
      // 同一个选择器会匹配到两个元素——`shell-realdom.test.js` 当场就红了。
      'data-page-key': current.id,
    },
    // 连接结论交下去：页面据此说「微信没开」而不是画一片空白（用户第 1 条）。
    h(Current, { connection })),

    // 媒体查看器（用户第 5 条）：挂在 `.wl-root` 里、`position: absolute` 铺满面板，
    // 所以**只在右侧面板内放大**，不盖左侧菜单栏。
    // 页面里任何地方 `openMediaViewer(...)` 都会让它显示（模块级 store）。
    h(MediaViewerHost))
}
