// 从宿主 ctx 上安全地取一个客户端服务。
//
// ## 为什么不能直接 `ctx.layout` / `ctx.slots`
//
// 宿主的 `ctx` 是**反射代理**：读一个没 inject 过的属性不是返回 `undefined`，而是当场抛
// `cannot get property "<name>" without inject`（宿主里 `ReflectService.handler.get`
// 就这么写）。插件静态声明了 `inject: ['slots', 'layout']`，但 `settingsNavigation`
// 这类可选服务不在声明里，所以：
//
//   · `if (ctx.layout && …)` —— 必抛，而且抛在 `apply()` 中间；
//   · `ctx.get('slots') ?? ctx.slots` —— `??` 挡不住异常，`get` 返回空时当场炸。
//
// 两处都踩过。第一处让「微信 Live」的左栏那一行在真机上一直不出现：早年 `layout` 没写进
// `inject`，`apply` 在挂完两个设置页座位之后、`registerLive()` 之前裸读它而抛掉，
// `sidebar.panellist` / `main` / `shell.overlay` 一个都没登记。控制台只有一行
// `cannot get property "layout" without inject`，看起来像「这版宿主没有 layout」，
// 实际是**守卫本身**在抛。现在 `layout` 已经进了静态 `inject`，但 `serviceOf` 仍保留。
//
// ## 取法
//
// 1. `ctx.get(name)` —— 走服务解析，不经过那道拦截，宿主里其他插件（`vyra-dsh-console`、
//    `dsh-client-ui-sidebar` 读 `uiWorkspace`）都是这么拿的；
// 2. 退到属性读，但**包在 try 里** —— 拿不到就是 `undefined`，不往外抛。
//
// 顺序是刻意的：`get` 可能因为服务还没注册而返回 `undefined`，那时属性面反而有值。

/**
 * @param {object} ctx 宿主上下文（Cordis 反射代理）
 * @param {string} name 服务名（`slots` / `layout` / `sidebarRight` …）
 * @returns {unknown} 服务实例，或 `undefined`（不抛）
 */
export function serviceOf(ctx, name) {
  if (typeof ctx?.get === 'function') {
    try {
      const viaGet = ctx.get(name)
      if (viaGet !== undefined && viaGet !== null) return viaGet
    } catch {
      // 服务没注册：继续试属性面
    }
  }
  try {
    return ctx?.[name]
  } catch {
    // 反射代理拦下了：当作没有
    return undefined
  }
}
