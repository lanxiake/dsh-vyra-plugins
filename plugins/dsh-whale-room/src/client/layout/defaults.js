/**
 * 出厂绑定：哪个分区连哪个能力。
 *
 * 用户可以在「设置区」里改这些，改完存到 localStorage 覆盖这里的值。
 * 这一份只是「第一次打开房间时应该长什么样」。
 *
 * 没绑的区会显示成磨砂玻璃态「还没接上」——这是设计意图：
 * 设计图上的 8 个区，DSH 现在只填得满一半，剩下的留给插件来填。
 */

import { APPROACH, PRESENTATION, PREVIEW } from '../model.js'

export const DEFAULT_BINDINGS = {
  // 通讯区 ← 会话列表（最贴「通讯」的含义）
  comm: {
    capability: 'sessions.list',
    presentation: PRESENTATION.SIDE_PANEL,
    approach: APPROACH.WALK_GREET,
    preview: PREVIEW.COUNT,
  },

  // 作品区 ← 已装插件（展墙 = 装了什么）
  works: {
    capability: 'plugins.list',
    presentation: PRESENTATION.SIDE_PANEL,
    approach: APPROACH.WALK_GREET,
    preview: PREVIEW.COUNT,
  },

  // 设置区 ← 房间设置（用户最常想改的）
  settings: {
    capability: 'room.settings',
    presentation: PRESENTATION.SIDE_PANEL,
    approach: APPROACH.WALK,
    preview: PREVIEW.NONE,
  },

  // 工作区 ← 插件市场
  work: {
    capability: 'plugins.market',
    presentation: PRESENTATION.SIDE_PANEL,
    approach: APPROACH.WALK_GREET,
    preview: PREVIEW.NONE,
  },

  // 学习区 ← 新会话（「开卷」的隐喻）
  learn: {
    capability: 'sessions.new',
    presentation: PRESENTATION.SIDE_PANEL,
    approach: APPROACH.WALK_GREET,
    preview: PREVIEW.NONE,
  },

  // 下面三个先空着——等插件来填，或者用户自己接
  // play      娱乐区
  // create    创作区
  // rest      休息区
}