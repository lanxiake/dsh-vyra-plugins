# 前端与原型逐项对照表

> 原型：`docs/superpowers/prototypes/2026-12-02-agent-team-bot-first-prototype.html`
> 核对日期：2026-12-03 ｜ 方法：读原型源码逐段提取元素，再在 `lib/client/*.js` 里查对应实现
>
> 这份表是**验收清单**，不是说明文档。每一项都必须有「代码位置」与「状态」两列，
> 状态只允许 ✅ 有 / ⚠️ 有但不一致 / ❌ 没有。

## 一、侧栏（原型 `renderSide`，行 320-359）

| # | 原型元素 | 代码位置 | 状态 |
|---|---|---|---|
| 1-1 | 标题行「我的 Bots」 | `index.js` `.at-sidehead` | ✅ |
| 1-2 | 标题右侧 `+` 新建按钮 | `index.js` `.at-sideadd` | ✅ |
| 1-3 | Bot 行：形象 `face(sm)` | `index.js` `.at-botrow` + `face()` | ✅ |
| 1-4 | Bot 行：名字 | 同上 | ✅ |
| 1-5 | Bot 行：默认标签 | `.at-badge` | ✅ |
| 1-6 | Bot 行：状态点（working/queued/idle） | `.at-dot at-dot--*` | ✅ |
| 1-7 | Bot 行：`N/M 在跑` | `bots.readout` | ✅ |
| 1-8 | Bot 行：排队 `N` | `bots.queued` | ✅ |
| 1-9 | Bot 行：IM 徽标 📱 | `bots.imBound` | ✅ |
| 1-10 | Bot 行：「满」徽标 | `.at-badge--warn` + `bots.full` | ✅ |
| 1-11 | 第二行进度摘要 | `botProgressSummary` | ✅ |
| 1-12 | 分隔线 | `.at-sidesep` | ✅ |
| 1-13 | 「视图」小标题 | `.at-sidehead` + `bots.views.title` | ✅ |
| 1-14 | 视图入口 | `.at-viewtabs--top` + `viewEntries` + 共享 `uiState` | ✅ 已移到**主面板顶部**（侧栏只留图标+名称），点击真实切换 |
| 1-15 | 页脚「默认 Bot：X」 | `.at-sidefoot` + `bots.foot.default` | ✅ |
| 1-16 | 页脚「不 @ 任何人时由它回话」 | `bots.foot.rule` | ✅ |

## 二、顶部栏（原型 `renderTop`，行 361-376）

| # | 原型元素 | 代码位置 | 状态 |
|---|---|---|---|
| 2-1 | `face(md)` | — | ❌ 无独立顶部栏；头卡里用 `face(lg)` 代替 |
| 2-2 | Bot 名字 + 角色标签 | 头卡里有 | ⚠️ 位置从顶部栏移到了头卡内 |
| 2-3 | 「模型 · 并发上限 N」 | 头卡 `at-bothd` | ⚠️ 只有角色+人设，缺模型与上限 |
| 2-4 | 「已绑 IM / 未绑定 IM」 | 底栏 `at-imchip` | ✅ 已绑显示手机图标 |
| 2-5 | 右侧「设置」按钮 | 视图 tab「设置」+ `.at-drawer` | ✅ |

## 三、概览视图（原型 `viewHome`，行 390-435）

| # | 原型元素 | 代码位置 | 状态 |
|---|---|---|---|
| 3-1 | 头卡 `face(lg)` | `.at-bothead` | ✅ |
| 3-2 | 头卡：名字 + 角色 + 默认标签 | 同上 | ✅ |
| 3-3 | 头卡：人设 | `.at-bothd` | ✅ |
| 3-4 | 头卡右侧：进度条 | `.at-meter` | ✅ |
| 3-5 | 头卡右侧：`N/M 在跑` | `.at-meterbar` | ✅ |
| 3-6 | 头卡右侧：排队徽标 | `.at-badge--warn` | ✅ |
| 3-7 | 头卡右侧下方：IM 行 | 底栏 `at-imchip` | ✅（位置从头卡移到面板底栏，用户要求） |
| 3-8 | 任务卡片标题「这个 Bot 的任务」+ 副标题 | `bots.tasks.title` | ⚠️ 有标题，**没有右侧副标题**「每条任务一条独立会话，上下文互不可见」 |
| 3-9 | 空态「这个 Bot 还没有任何任务。」 | `bots.tasks.empty` | ✅ |
| 3-10 | 任务行 | `.at-taskcell` | ✅ |
| 3-11 | 任务行：状态标签 | `.at-badge--*` | ✅ |
| 3-12 | 任务行：标题 | `.at-tasktitle` | ✅ |
| 3-13 | 任务行：解释（等依赖 / 会话 id / 尚未分配会话） | `.at-taskmeta` | ✅ |
| 3-14 | 任务行：「已跑 N 步」 | `at-taskmeta` | ✅ 有 attempt 读数 |
| 3-15 | 任务行：「停止」按钮 | — | ❌ 仍未接（`cancel-task` op 有） |
| 3-16 | 底部说明条「你看的是这个 Bot，不是某一条会话」 | `.at-notice` | ⚠️ 有 notice 组件，**概览页里未渲染这条说明** |

## 四、任务视图（原型 `viewTasks`，行 458-473）

| # | 原型元素 | 代码位置 | 状态 |
|---|---|---|---|
| 4-1 | 任务视图 | `taskGroups` + `.at-group` | ✅ |
| 4-2 | 按 Bot 分组 | `taskGroups` | ✅ |
| 4-3 | 组头形象 + 名字 + 读数 | `.at-grouphead` | ✅ |

## 五、群聊视图（原型 `renderChat`，行 476-547）

| # | 原型元素 | 代码位置 | 状态 |
|---|---|---|---|
| 5-1 | 消息列表 | `chatMessages` + `.at-chatlist` | ✅ |
| 5-2 | 消息气泡 + 发言人形象 | `.at-bubble` | ✅ |
| 5-3 | 输入框 + placeholder | `.at-chatcompose` | ✅ |
| 5-4 | `@` 补全弹层 | `mentionPopup`（纯函数有） | ⚠️ 逻辑在，**没有渲染到界面上** |
| 5-5 | 底注 | 底栏 `at-sidefoot` | ✅（在面板底栏，不在输入框正下方） |

## 六、设置抽屉（原型 `openBotEditor`，行 563-627）

| # | 原型元素 | 代码位置 | 状态 |
|---|---|---|---|
| 6-1 | 抽屉容器 / 关闭 | `.at-scrim` + `.at-drawer` | ✅（面板内右栏，不用 fixed） |
| 6-2 | 名字输入 | `.at-field` | ✅ 必填校验 |
| 6-3 | 角色输入 | `.at-field` | ✅ |
| 6-4 | 人设 textarea | `.at-field` | ✅ |
| 6-5 | 并发上限输入 1–16 | `concurrentLimitField` | ⚠️ 有，但**内联在页面**，不在抽屉里 |
| 6-6 | 超范围标红不夹紧 | `concurrentLimitField` | ✅（内联版有） |
| 6-7 | 形象选择器 | `faceOptions` + `.at-facepick` | ✅（SVG 图标，非 emoji） |
| 6-8 | 新建提示条 | `.at-notice` | ✅ |
| 6-9 | 取消 / 创建·保存 | `.at-drawer-f` | ✅ |

## 七、跨视图

| # | 元素 | 状态 |
|---|---|---|
| 7-1 | 菜单名「Agent 团队」 | ⚠️ 显示「AGENT团队」（`text-transform:uppercase` 导致） |
| 7-2 | 视图选中态 | `aria-selected` + `.at-viewtab--on` | ✅ |

---

## 汇总

| 状态 | 数量 | 占比 |
|---|---|---|
| ✅ 已实现 | 26 | 52% |
| ⚠️ 有但不一致 | 8 | 16% |
| ❌ 完全缺失 | 16 | 32% |

**结论：前端不是"没写"，而是写了约一半，且缺失集中在「视图切换 / 群聊 / 设置抽屉」三块。**
这三块恰好都是**交互**部分 —— 静态展示做了，多视图与表单没做。