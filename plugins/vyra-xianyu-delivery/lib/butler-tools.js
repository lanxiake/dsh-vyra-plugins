// 「闲鱼管家」预设里那条工具行（`agent.cordis.yml` 的 `id: xianyu-butler-tools`）。
//
// 这个文件被**预设作用域**加载，不是插件根。所以它只拿得到预设作用域里的服务：
// `tools` 在，`cli` / `store` / `im` 这些插件私有的东西**不在**。
//
// 于是工具必须从插件根通过一个服务够回来。这里用的是 cordis 的标准做法：
// 插件根 `apply()` 里 `ctx.provide('xianyuButler')`（见 index.js），这个文件
// `inject: ['tools', 'xianyuButler']` 把它要回来。别改成去 import 插件根的状态——
// 那是另一个 fiber，拿到的是一份没初始化过的模块。
import { registerButlerTools } from './butler-preset.js'

/** 预设行要的：工具面 + 插件根交出来的工具清单。 */
export const inject = ['tools', 'xianyuButler']

/**
 * @param {object} ctx - 预设作用域的 ctx。
 */
export function apply(ctx) {
  const butler = ctx.xianyuButler
  if (!butler?.tools) {
    // 插件根不在（被禁用 / 启动失败）：如实报出来，不要让这条预设静默变成空工具面。
    ctx.logger?.warn?.('xianyu-butler: 插件根没提供 xianyuButler 服务，管家的工具面是空的')
    return
  }
  registerButlerTools(ctx, { tools: butler.tools })
}

export default { inject, apply }
