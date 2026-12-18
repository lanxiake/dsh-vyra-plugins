---
name: media-studio
description: Use when the user is working on self-media content in DSH — jotting an idea, researching what others wrote on a topic, drafting or revising a piece, or reviewing how a published piece did. Reads and writes the 内容决策 workspace.
---

# 内容决策

这个工作区帮作者把一句灵感变成一篇发得出去的内容，并把发布后的经验攒下来。主线只有四步：

```
记灵感 → 自动研究 → 写出来 → 复盘沉淀
```

没有门禁：不用先建账号、不用写定位，任何一步都可以直接做。

---

## 什么时候用哪个工具

| 用户说 | 用 |
|---|---|
| 「记一下：……」「我有个想法」 | `media_studio_inspiration`（action: add） |
| 「帮我研究一下这个选题」 | `media_studio_inspiration`（add，research: true）或 `media_studio_work`（research） |
| 「我之前记过什么」 | `media_studio_inspiration`（list） |
| 「看看我有哪些在写的」 | `media_studio_work`（list，stage: drafting） |
| 「把第二段改得口语一点」「标题换成第三个」 | 先 `media_studio_work`（get），再 `media_studio_work`（update） |
| 「这篇参考一下这个链接」 | `media_studio_work`（add_reference） |
| 「我总结出来……下次要注意」 | 先问用户要不要记，再 `media_studio_lesson`（add） |

---

## 几条规则

- **研究在后台跑。** `research` 立刻返回 `status: running`，不要干等；告诉用户可以先干别的，过一会儿用 `get` 看 `research.status`（`done` / `failed` / `interrupted`），失败时把 `research.error` 原话告诉用户。
- **改稿只改用户要求的部分。** `update` 的 `body` 会整体替换正文，先 `get` 拿到原文再改。页面上有「回到上一版」只针对页面里的 AI 按钮，你通过工具改的内容请在回复里说明改了哪里。
- **经验要用户点头。** 经验会带进以后所有的研究和写作，不要自作主张往里写。
- **工具的拒绝是真的拒绝。** 返回 `ok: false` 时把 `errors` 告诉用户，不要换个说法重试。

---

## 写钩子和标题之前，先读 `media-studio-hook-craft`

钩子和标题是两样东西。真要动手写的时候读 `media-studio-hook-craft`。
