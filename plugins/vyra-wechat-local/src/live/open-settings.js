// 「微信 Live」面板的「⚙」→ 宿主的设置面板，并停在「微信 Live」那一节。
//
// ## 为什么不是自己画一个设置面板
//
// 设置页是宿主的一个座位（`settings.section`，见 `src/live/entry.js`），归宿主的
// `ui-settings-general` 渲染。插件自己再画一份就是两套真相——这正是 README 与
// `open-live.js` 开头反复讲的那件事。
//
// ## 宿主有哪条路（以及为什么不是快捷键）
//
// 宿主登记了命令 `settings.open`（别名 `settings` / `preferences`，桌面默认 `Ctrl+,`），
// 但 `ctx.shortcuts` 的公开面（`Shortcuts`）**没有** `invoke`——底层
// `ShortcutRegistry.invoke(id, context)` 存在，只是没暴露。
//
// 曾经想「按默认键位合成一次 `keydown`，让宿主的键盘适配器去分发」。**这条路在桌面端
// 不成立**：`installKeyboard(window, registry, …, native)` 在 Windows/macOS 桌面传的是
// `native = true`，DOM 事件只喂「固定动作」，可配置绑定由原生键盘桥接管（注释原文：
// 「native input owns configurable bindings; DOM delivery only feeds fixed actions」）。
// 所以合成的 `keydown` 到不了 `settings.open`。
//
// 现实可用的、且是**公开面**的那条：`ui-settings-general` 把设置外壳的 store 作为
// `sidebar.settings` 槽位的 `store` 交出去了（注册项里 `store: shellStore`）。
// `ctx.slots.entries(key)` 是公开方法，注册项带着那个 store 句柄；它的 `create()` 返回的
// 就是宿主正在用的**同一个**实例（那边把 `create` 覆写成返回 `shellInstance`），
// `actions.openSection(id)` 一次就把面板打开并停在指定那一节。
//
// ## 拿不到时不假装成功
//
// 宿主版本变了、没有这个座位、或者 store 形状不一样：`openSettings()` 回 `false`，
// 调用方（面板那一颗 ⚙）把原因写在 `title` 上。**绝不**静默返回 `true`。
import { serviceOf } from './service-of.js'

/** 设置页那一节在宿主里的 id（与本插件 `settings.section` 的 `id` 同一个值）。 */
export const SETTINGS_SECTION_ID = 'wechat-local'

/** 当前登记的打开方式（`null` = 还没接上）。 */
let opener = null

/**
 * 登记「打开设置」的实现。由 `entry.js` 在 `apply` 里调用（它才拿得到 `ctx`）。
 *
 * @param {(sectionId: string) => boolean | Promise<boolean>} fn
 * @returns {() => void} 撤销登记
 */
export function registerOpenSettings(fn) {
  opener = typeof fn === 'function' ? fn : null
  return () => {
    if (opener === fn) opener = null
  }
}

/**
 * 打开宿主设置面板并停在「微信 Live」。
 *
 * @param {string} [sectionId] 要停的那一节（缺省就是本插件那一节）
 * @returns {Promise<boolean>} 真的交给宿主了才算 `true`
 */
export async function openSettings(sectionId = SETTINGS_SECTION_ID) {
  if (typeof opener !== 'function') return false
  try {
    return (await opener(sectionId)) === true
  } catch {
    return false
  }
}

/**
 * 从宿主的 ctx 里接上设置外壳。
 *
 * 两步都在 `try` 里：宿主的槽位注册项是公开的，但**别的版本可能没有这个座位**
 * （比如设置外壳没装），那时应当「按钮说明原因」而不是让 `apply` 中断。
 *
 * @param {object} ctx 宿主上下文
 * @returns {boolean} 接上了没有
 */
export function wireSettingsOpener(ctx) {
  let slots
  try {
    slots = serviceOf(ctx, 'slots')
  } catch {
    return false
  }
  if (!slots || typeof slots.entries !== 'function') return false
  const read = () => {
    const entries = slots.entries('sidebar.settings')
    return Array.isArray(entries) ? entries : []
  }
  // 座位是**异步**出现的（设置外壳也要等 `settings/describe` 的权限），所以 opener 每次
  // 现读一次，而不是在 apply 那一刻固定下来。
  registerOpenSettings((sectionId) => {
    for (const entry of read()) {
      const handle = entry?.store
      if (!handle || typeof handle.create !== 'function') continue
      const instance = handle.create()
      const actions = instance?.actions
      if (typeof actions?.openSection !== 'function') continue
      actions.openSection(sectionId)
      return true
    }
    return false
  })
  return true
}

/**
 * 测试与调试用：想不到的只有产物里那一个闭包能答。
 */
export const OPEN_SETTINGS_TEST_HOOKS = Object.freeze({
  registered: () => typeof opener === 'function',
  open: openSettings,
  register: registerOpenSettings,
  reset: () => {
    opener = null
  },
})
