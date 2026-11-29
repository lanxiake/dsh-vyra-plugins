// 「PC微信」设置页：**四个页签** + 设置页图标。
//
// ## 页签与「谁管什么」
//
// | 页签 | 管什么 | 为什么在这里 |
// |---|---|---|
// | `live`（Live 设置） | `sidebar` / `notify` 两个开关 | 这是**控制**：装不装侧栏那一行、提醒要不要打扰。 |
// | `policy`（回复策略） | 名单、档位、触发条件、冷却 | 代聊的行为规则，不在任何一页里。 |
// | `account`（账号与状态） | 侧车、环境自检、工具清单、最近提醒 / 跳过 | 初始化与诊断。 |
// | `distill-link`（画像蒸馏） | **一个跳转**：去 Live 的「用户画像」 | 整页已经搬进 Live，这里不画第二份。 |
//
// ## 为什么不在设置页重复那 11 页
//
// 用户画像 / 聊天 / AI Agent / 朋友圈 / 通讯录 / 资源浏览 / 聊天分析 / 年度报告 / 我的足迹 /
// 导出 / 数据库备份，全部在微信 Live 的顶/底两栏里。设置页再画一份就是两套真相，改了一份
// 另一份还在（这个仓库以前的设置页就同时有一份「画像蒸馏」与一份 Live 页）。
//
// 所以「画像蒸馏」页签只剩一个跳转。跳转怎么走见 `src/live/open-live.js`：设置页**不 import**
// Live 的页面组件，只请宿主打开 `main` 面板并停在那页。
import React from 'react'
import { useState } from 'react'
import { DistillLinkView } from './distill-link.js'
import { LiveSettingsView } from './live.js'
import { PolicyView } from './policy.js'
import { StatusView } from './status.js'
import { Button, S } from './ui.js'

const h = React.createElement

/**
 * 四个页签，顺序固定。`id` 也是设置页自己的路由名（`data-tab`），测试按它断言。
 *
 * 第一个是缺省页：装好之后先看到「Live 设置」，而不是一屏侧车日志。
 */
const TABS = Object.freeze([
  { id: 'live', label: 'Live 设置', View: LiveSettingsView },
  { id: 'policy', label: '回复策略', View: PolicyView },
  { id: 'account', label: '账号与状态', View: StatusView },
  { id: 'distill-link', label: '画像蒸馏', View: DistillLinkView },
])

/** 认识的页签 id（不认识的回到第一个：设置页只是给自己用，不必为此抛错）。 */
const TAB_IDS = TABS.map((tab) => tab.id)

function WechatPage() {
  const [tab, setTab] = useState(TABS[0].id)
  const current = TABS.find((item) => item.id === tab) ?? TABS[0]
  const View = current.View
  return h('div', { 'data-wechat-local-ui': '', style: S.page },
    h('h2', {
      style: { fontSize: '18px', fontWeight: 600, margin: '0' },
      title: '用这台电脑上登录的微信读写消息。',
    }, '微信 Live'),
    h('div', {
      style: {
        display: 'flex',
        gap: '6px',
        flexWrap: 'wrap',
        paddingBottom: '8px',
        borderBottom: '1px solid var(--dsw-alias-border-l1)',
      },
      role: 'tablist',
      'aria-label': '微信 Live 设置',
    },
      TABS.map((item) => h(Button, {
        key: item.id,
        // 页签用 `tab` 那套底（与宿主侧栏选中项一致），**不是** `primary` 的主按钮实心色：
        // 后者在深色主题下是近白底 + 白字，选中的页签整块读不出来（真机踩过）。
        tab: item.id === current.id,
        role: 'tab',
        'aria-selected': item.id === current.id,
        'data-tab': item.id,
        onClick: () => setTab(item.id),
      }, item.label))),
    h(View))
}

function ChatIcon() {
  return h('svg', { width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true },
    h('path', { d: 'M2 3.5h12v8H6.5L3.5 14v-2.5H2z', stroke: 'currentColor', strokeWidth: 1.5, strokeLinejoin: 'round' }),
    h('path', { d: 'M5 6.5h6M5 9h4', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round' }))
}

export { WechatPage, ChatIcon, TABS, TAB_IDS }
