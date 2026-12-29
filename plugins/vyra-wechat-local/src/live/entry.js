// 客户端入口：设置页（「PC微信」）+ 微信 Live 面板，一起注册。
//
// 由 `scripts/build-client.mjs` 打包成插件根目录的 `client.js`；**那是唯一的发布产物**，
// 别手改它。React 由 DSH 宿主的模块表提供（构建里标成 external）。
//
// 样式：两份 CSS 都在这一处注入成 `data-wechat-live` 的 `<style>`，`ctx.effect` 返回时移除。
// 插件样式进的是宿主同一个 document，所以每个类名都带 `wl-` 前缀。
import liveCss from './styles.css'
import { ACCOUNT_STORE_TEST_HOOKS } from './account-store.js'
import { AVATAR_TEST_HOOKS } from './components/avatar.js'
import { registerLive } from './index.js'
import { NAVIGATION_TEST_HOOKS } from './navigate.js'
import { LIVE_PANEL_KEY, OPEN_LIVE_TEST_HOOKS, registerOpenLive } from './open-live.js'
import { OPEN_SETTINGS_TEST_HOOKS, wireSettingsOpener } from './open-settings.js'
import { serviceOf } from './service-of.js'
import { SETTINGS_WIRING_TEST_HOOKS } from './settings-wiring.js'
import { TOGGLE_SIDEBAR_TEST_HOOKS, registerToggleDshSidebar } from './toggle-sidebar.js'
import { BarChart, ChartLegend, DonutChart, LineChart } from './components/charts.js'
import { WechatPage, ChatIcon } from '../settings/index.js'
import { Component as FootprintPage } from './pages/footprint/index.js'
import { Component as ExportPage } from './pages/export/index.js'
import { Component as AiPage } from './pages/ai/index.js'
import { Component as BackupPage } from './pages/backup/index.js'
import { openTheater, theaterContent } from './shell/theater.js'

const STYLE_MARK = 'wechat-live'
const STYLE_ID = `${STYLE_MARK}: styles`

function installStyles() {
  // 没有 `document` 就什么都不挂（`node` 里直接跑产物时就是这种）：返回值仍然是清理函数，
  // 调用方不必分两种形状。**不能抛**——它在 `apply()` 里是同步调用的，一抛就会让下面
  // 所有座位（设置页 + Live 的三个）一个都登记不上，而且失败是静默的。
  if (typeof document === 'undefined' || !document?.head) return () => {}
  const style = document.createElement('style')
  style.dataset.wechatLive = STYLE_MARK
  style.textContent = liveCss
  document.head.appendChild(style)
  return () => style.remove()
}

const plugin = {
  // `layout` is provided by the client layout plugin while plugins are starting;
  // waiting for it removes the activation-order race that used to leave the
  // "open live" / "collapse sidebar" hooks unregistered. `slots` remains the
  // only hard requirement for the settings section.
  inject: ['slots', 'layout'],
  /**
   * 测试钩子：页间跳转模块里"还没被目标页取走的目标"（`navigate.js` 的说明）。
   *
   * 为什么放在插件对象上：`test/live/*.mjs` 只能从宿主拿到的这个对象入手，而页面用的是
   * 打包在产物里的那一份 `navigate.js`——测试 import 源码拿到的是**另一份**模块实例。
   * 这个字段只是转发两个纯函数，不影响运行时行为（宿主不认识它，也不会用它）。
   */
  navigation: NAVIGATION_TEST_HOOKS,
  /**
   * 测试钩子：三张图（`components/charts.js`）。与 `navigation` 同一条理由——`charts.js`
   * 顶层 `import '../react.js'`，node 里直接 import 就是 `ERR_MODULE_NOT_FOUND`（`react`
   * 只由宿主提供），所以「没有数据就返回 `null`」这件事只能从**打包产物**里真的调一次。
   * 只是把四个组件按值交出去，宿主不认识这个字段，也不会用它。
   */
  charts: Object.freeze({ BarChart, LineChart, DonutChart, ChartLegend }),
  /**
   * 测试钩子：共用的头像组件（`components/avatar.js`）。与 `charts` 同一条理由——
   * `avatar.js` 顶层 `import '../react.js'`，node 里直接 import 源码是
   * `ERR_MODULE_NOT_FOUND`，所以「没有图时显示名字首字」「失败的 URL 不再重试」这些规矩
   * 只能从**打包产物**里真的调一次（`test/live/avatar.test.js`）。宿主不认识这个字段。
   */
  avatar: AVATAR_TEST_HOOKS,
  /**
   * 测试钩子：我的足迹页的**组件本身**（它身上挂着 `FOOTPRINT_TEST_HOOKS`）。
   *
   * 为什么从这里转出来：冒烟拿到的页面树是**已展开**的（`showFootprint()` 把函数组件都求值了），
   * 所以 `page.type` 已经是「外壳的第一块」而不是页面；要按值单独渲染「数完那一屏」，
   * 就只能从产物里拿到组件本身（与 `navigation` / `charts` 同一条理由）。
   */
  footprint: FootprintPage,
  /**
   * 测试钩子：导出页的**组件本身**（身上挂着 `EXPORT_TEST_HOOKS`）。
   * 与 `footprint` 同一条理由：冒烟拿到的页面树是**已展开**的，按值渲染「任务中心长什么样」
   * 只能从产物里拿组件本身。宿主不认识这个字段，也不会用它。
   */
  exportPage: ExportPage,
  /**
   * 测试钩子：AI Agent 页的**组件本身**（它身上挂着 `AI_TEST_HOOKS` / `PAGE_TEST_HOOKS`）。
   *
   * 与 `footprint` 同一条理由：冒烟拿到的页面树是**已展开**的，只展开一层，所以
   * 「点完之后那一屏」「投递失败那一块」只能按值单独渲染，组件本身只能从产物里拿。
   * 这一页**不改任何原有座位**：`export` 那一页有别的任务在改，所以新字段只加在这里。
   */
  ai: AiPage,
  /**
   * 测试钩子：数据库备份页的**组件本身**（身上挂着 `BACKUP_TEST_HOOKS`）。
   * 与 `footprint` / `exportPage` / `ai` 同一条理由：冒烟拿到的页面树是**已展开**的，
   * 「任务长什么样」「清单摘要长什么样」只能按值单独渲染，组件本身只能从产物里拿。
   */
  backupPage: BackupPage,
  /**
   * 测试钩子：整屏层的模块级 store（`shell/theater.js` 的 `openTheater` / `theaterContent`）。
   *
   * 只转发两个函数，调度语义不变（`openTheater` 本来就是模块级可变的）。为什么要从这里拿
   * 而不是 `import` 源码：页面用的是**打包在产物里**的那一份 `theater.js`，测试 import 源码
   * 拿到的是另一个模块实例——替换它的 `openTheater` 只会替换一个没人用的副本。
   * 「点全屏真的摆上台、离开这一页真的收台」因此只能从产物里证。
   */
  theater: { openTheater, theaterContent },
  /**
   * 测试钩子：侧栏开关那一条链路（`settings-wiring.js` + `open-live.js`）。
   *
   * 「关掉侧栏那一行，`main` 还在」这件事**只有在产物里**才证得了：`index.js` 登记座位用的是
   * 打包进来的那一份 `settings-wiring.js`，测试 import 源码拿到的是另一份实例。宿主不认识
   * 这几个字段，也不会用它们。
   */
  liveSettings: Object.freeze({
    wiring: SETTINGS_WIRING_TEST_HOOKS,
    openLive: OPEN_LIVE_TEST_HOOKS,
    openSettings: OPEN_SETTINGS_TEST_HOOKS,
    /** 「用户选了哪个号」那件事（`account-store.js`）：从外面证「顶栏与页面共用一份」。 */
    account: ACCOUNT_STORE_TEST_HOOKS,
    /** 面板左上角「收起 DSH 左侧菜单」那一条（`toggle-sidebar.js`）：同样的另一份实例问题。 */
    sidebar: TOGGLE_SIDEBAR_TEST_HOOKS,
  }),
  apply(ctx) {
    // 一行诊断：真机上「装了但侧栏没有」时，这一行是唯一能区分
    // 「apply 没被调用」与「apply 被调用但座位登记失败」的信号。
    // 走 `serviceOf`：`ctx.get('slots') ?? ctx.slots` 的右半边在反射代理上**会抛**，
    // 而它就在 apply 的第一行——诊断本身成了新的故障点。
    console.info('[wechat-live] apply 已调用，slots =', typeof serviceOf(ctx, 'slots'))
    const disposers = []
    /**
     * 登记一个座位；**一个座位失败不许连累其它座位**。
     *
     * 这些 `inject` 是**同步**调用的：它一抛，`apply` 当场中断，后面所有座位都注册不上。
     * 于是一个座位（比如某个宿主版本没有 `shell.overlay`）会让整页消失，而控制台只留一行
     * 「loading」——这次装进真客户端就是这种形状，查了很久才确定是这里。
     *
     * 失败**不吞**：打一行带座位名的 error，方便定位；但继续登记下一个。
     */
    const track = (fn, seat = '') => {
      try {
        const dispose = fn()
        if (typeof dispose === 'function') disposers.push(dispose)
      } catch (err) {
        console.error(`[wechat-live] 座位${seat ? `「${seat}」` : ''}登记失败（其余照常）:`, err?.message ?? err)
      }
    }

    // 宿主没给 `effect` 时（老版本）也照常挂样式：宁可留一份，也别让面板没样式。
    //
    // **样式挂不上不能连累座位**（这次装进真客户端才踩到）：`ctx.effect()` 会把回调立刻跑一遍，
    // 而 `installStyles` 写的是 593KB 的 CSS。它一抛（浏览器拒绝注入、`head` 还没建好、
    // 或者 `effect` 本身对返回值有要求），后面五个座位就一个都登记不上——用户看到的
    // 就是「侧栏没有这一项」，而控制台只有一行 loading，看不出是样式的问题。
    // 所以：样式失败只记一笔，座位照常登记。
    const watchStyles = () => {
      const install = () => {
        try {
          return installStyles()
        } catch (err) {
          console.error('[wechat-live] 样式注入失败（不影响面板）:', err?.message ?? err)
          return () => {}
        }
      }
      return install()
    }
    if (typeof ctx.effect === 'function') {
      try {
        ctx.effect(watchStyles, STYLE_ID)
      } catch (err) {
        console.error('[wechat-live] ctx.effect 失败，改用直接挂样式:', err?.message ?? err)
        track(watchStyles)
      }
    } else {
      track(watchStyles)
    }

    // ---- 「PC微信」设置页（两个座位，原有行为不变） ----
    //
    // `slots` 走 `serviceOf`（`ctx.get` 优先）：宿主的 ctx 是反射代理，没注入过的属性一读
    // 就抛，而 `get` 不经过那道拦截。
    const slots = serviceOf(ctx, 'slots')
    track(() => slots.inject('settings.section', () => slots.register(
      { name: 'settings.section', id: 'wechat-local', order: 41, label: '微信 Live' },
      WechatPage,
    )), 'settings.section')
    track(() => slots.inject('settings.section.icon', () => slots.register(
      { name: 'settings.section.icon', id: 'wechat-local' },
      ChatIcon,
    )), 'settings.section.icon')

    // ---- 「打开微信 Live」：设置页的跳转只能走宿主 ----
    //
    // `main` 面板由客户端服务 `layout.selectPanel(id)` 打开（未注册的 id 会抛错、当前
    // 选中不变）。拿不到 `layout` 时**不登记**：设置页那一颗按钮就会如实说「还没接上」，
    // 而不是假装打开了。
    //
    // `layout` 已写进插件的静态 `inject`（见文件底 `plugin.inject`），Cordis 会等它就绪
    // 再调 `apply`，避免早先「apply 时 layout 还没注册，跳转钩子永远没挂上」的竞态。
    // 仍用 `serviceOf` 读取：单测 / 非 Cordis 环境里 ctx 可能是普通对象，缺服务时应返回
    // `undefined` 而不是抛异常。以前 `layout` 没 inject 时裸读 `ctx.layout` 会在反射代理上
    // 当场抛，`apply` 在 `registerLive` 之前中断，三个 Live 座位一个都挂不上。
    //
    // `disposers.push` 而不是 `track(...)`：`track(fn)` 会把返回值当清理函数收下，而这里要收的
    // 就是 `registerOpenLive` 自己返回的那个；两者都对，但写成 `track(() => registerOpenLive(...))`
    // 会让「收下清理函数」与「调用注册」混成一句，读的人得绕一圈。直接 push 更直白。
    const layout = serviceOf(ctx, 'layout')
    if (layout && typeof layout.selectPanel === 'function') {
      disposers.push(registerOpenLive((panel) => layout.selectPanel(panel)))
    }

    // ---- 面板左上角「收起 DSH 左侧菜单」 ----
    //
    // 与上面的 `selectPanel` 同一个服务、同一种 `serviceOf` 查法，挨着写是因为它们是同一份
    // 服务上的两个动作。宿主没给 `toggleSidebar` 时**不登记**：那一颗按钮会变灰并把原因写在
    // `title` 上（见 `toggle-sidebar.js`），不假装点了。
    if (layout && typeof layout.toggleSidebar === 'function') {
      disposers.push(registerToggleDshSidebar(() => layout.toggleSidebar()))
    }

    // ---- 「⚙」→ 宿主的设置面板，并停在「微信 Live」那一节 ----
    //
    // 走宿主的公开服务 `settingsNavigation`：面板里那一颗 ⚙ 原来没有任何 `onClick`，
    // 点了没反应。合成快捷键在这台机器的桌面端**到不了**（可配置键位由原生桥接管，
    // DOM 事件只喂固定动作），所以别退回那条路，见 `open-settings.js` 文件头。
    // 接不上时**不中断**：面板照常可用，只是 ⚙ 会把原因写在 `title` 上。
    try {
      wireSettingsOpener(ctx)
    } catch (err) {
      console.error('[wechat-live] 设置面板的入口没接上（⚙ 会说明原因）:', err?.message ?? err)
    }

    // ---- 微信 Live 的三个座位 ----
    registerLive(ctx, track)

    return () => {
      for (const dispose of disposers) dispose()
    }
  },
}

export default plugin
