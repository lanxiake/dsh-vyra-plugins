// 客户端入口：设置页（「PC微信」）+ 微信 Live 面板，一起注册。
//
// 由 `scripts/build-client.mjs` 打包成插件根目录的 `client.js`；**那是唯一的发布产物**，
// 别手改它。React 由 DSH 宿主的模块表提供（构建里标成 external）。
//
// 样式：两份 CSS 都在这一处注入成 `data-wechat-live` 的 `<style>`，`ctx.effect` 返回时移除。
// 插件样式进的是宿主同一个 document，所以每个类名都带 `wl-` 前缀。
import liveCss from './styles.css'
import { registerLive } from './index.js'
import { NAVIGATION_TEST_HOOKS } from './navigate.js'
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
  const style = document.createElement('style')
  style.dataset.wechatLive = STYLE_MARK
  style.textContent = liveCss
  document.head.appendChild(style)
  return () => style.remove()
}

const plugin = {
  inject: ['slots'],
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
  apply(ctx) {
    const disposers = []
    const track = (fn) => {
      const dispose = fn()
      if (typeof dispose === 'function') disposers.push(dispose)
    }

    // 宿主没给 `effect` 时（老版本）也照常挂样式：宁可留一份，也别让面板没样式。
    if (typeof ctx.effect === 'function') ctx.effect(installStyles, STYLE_ID)
    else track(installStyles)

    // ---- 「PC微信」设置页（两个座位，原有行为不变） ----
    track(() => ctx.slots.inject('settings.section', () => ctx.slots.register(
      { name: 'settings.section', id: 'wechat-local', order: 41, label: 'PC微信' },
      WechatPage,
    )))
    track(() => ctx.slots.inject('settings.section.icon', () => ctx.slots.register(
      { name: 'settings.section.icon', id: 'wechat-local' },
      ChatIcon,
    )))

    // ---- 微信 Live 的三个座位 ----
    registerLive(ctx, track)

    return () => {
      for (const dispose of disposers) dispose()
    }
  },
}

export default plugin
