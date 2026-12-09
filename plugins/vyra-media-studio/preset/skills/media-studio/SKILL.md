---
name: media-studio
description: Use when the user is working on self-media content decisions in DSH — choosing what to write, tearing down a viral post, judging a topic, or reviewing what a published piece did. Reads and writes the 内容决策 workspace.
---

# 内容决策

这个工作区把「写什么」和「从数据里学到什么」放在一起。主线是：

```
发现 → 拆解 → 选题 → 工单 → 发布 → 归因
```

**它不生成内容。** 生成交给「自媒体工作台」（`dsh-vyra-media-desk`）；这里只做决策。

---

## 什么时候用哪个工具

| 用户说 | 用 |
|---|---|
| 「我现在该做什么」「有什么要写的」 | `media_studio_today` |
| 「看看我有哪些选题」 | `media_studio_idea`（action: list） |
| 「记一个选题」「这条选题行不行」 | `media_studio_idea`（action: create / update） |
| 「拆解这条爆款」 | `media_studio_teardown` |
| 「找几个同行的爆款」 | `media_studio_discover`（action: search） |
| 「把这条选题变成稿子」 | `media_studio_draft`（action: create） |
| 「交给工作台生成」 | `media_studio_draft`（action: dispatch） |
| 「帮我看看这条内容的数据」 | `media_studio_publish` → `media_studio_attribute` |
| 「我学到什么了」 | `media_studio_attribute`（action: list）或读画像 |
| 「改我的定位 / 受众」 | `media_studio_assets` |

---

## 这几条是硬规则，不要绕过

工具的拒绝是真的拒绝——它和界面上同一个校验函数。遇到拒绝时**不要换个说法重试**，而是告诉用户具体哪一格不合格：

- **选题**：人群要含处境+岗位（「职场人」会被拒）；问题要是一件具体的事（「效率低」会被拒）；角度必填。
- **钩子**：≤25 字。超了就是段落，不是钩子。
- **拆解**：五层都要有落点句才能 `complete`；不满意会返回 `missing` 列表，照着补。
- **工单**：必须由选题派生，状态只准逐级推进（`idea→outline→draft→ready→published`）。
- **派工**：没有钩子不能派。
- **发布**：`go` 会跑敏感词检查，返回 `blocked:true` 时把命中的词告诉用户。
- **归因**：一条内容只能归一次因；要重来先撤销。

---

## 写钩子和标题之前，先读 `media-studio-hook-craft`

钩子和标题是两样东西，这份文件不展开。真要动手写的时候读 `media-studio-hook-craft`，它讲清楚三件事：

- 钩子 ≤25 字，标题不受这个限制（**别把钩子当标题**）
- 先定读者手里攥着什么具体物件，别写「插件」「数据」这类类别
- 标题要承诺结果，不是描述状态；而且承诺必须真做得到



---

## 拆解的五层

1. **人群层** — 写给谁、他卡在哪、**他会搜的原话**（照抄，不要概括）
2. **钩子层** — 封面/标题/正文第一行的原文，真缺口还是假缺口
3. **结构层** — 逐段：这一段还了上一段什么、又欠下什么
4. **动作层** — 读者拿走的那件东西、引导的下一步、可信度来自哪
5. **分发层** — 内容标签、账号标签、靠哪个信号过关

填满五层后 `complete` 会产出一个**结构模型**，可以被选题引用 —— 这是「拆完能搬到自己产品上」的具体形态。

---

## 归因的三条回写

`media_studio_attribute` 的 `apply` 有两个独立目标：

- `evidence` — 写进账号画像的「已验证事实」，影响**未来所有选题的评分**
- `priority` — 调整**同源选题**的优先级，影响**眼前排产**

两个都不选 = 只存档。每条回写都能单独撤销（`action: undo`）。

**不要替用户决定写回哪个** —— 先给诊断结论，让他选。

---

## 与自媒体工作台的握手

- `dispatch` 返回一份**写作包**（三格 + 结构模型 + 钩子 + 红线）和一个标签 `studio:<工单id>`，由工作台那边写入。
- `collect` 按该标签读回成稿，幂等。
- 工作台没装时，两个动作都会说明原因 —— **不要假装成功**。