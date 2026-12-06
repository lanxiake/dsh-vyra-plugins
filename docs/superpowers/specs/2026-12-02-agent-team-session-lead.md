# 普通会话 = 团队 Lead（P1 设计）

> 状态：已与用户对齐（2026-12-02）。用户裁定：**A 显式认领**、**不能跨团队**、**删成员 / 改人设要二次确认**。
> 依据：`docs/research/2026-12-01-ds-bot-architecture.md` §工具面、`plugins/dsh-vyra-agent-team/index.js` 现状。

## 1. 问题

`team_*` 七个工具**只在成员会话被创建时**注册：

```
materialize.js:778  →  installToolsFor(agentCtx, role, rt)
```

`agentCtx` 来自宿主的 `agents.create({ setup })` 回调。普通会话（用户直接开的对话）**没有**这个回调，
所以普通会话永远看不到 `team_*`：既不能建团队，也不能给自己派活。

同时 `rt.locate(sessionId)` 的索引只由名册里 `agents[*].sessionId` 填。`create-team` 建的 Lead
（`web-routes.js:915`）`sessionId` 恒为 `null` —— 它是一条**没有会话的名册记录**。
所以哪怕工具装上了，"我是谁"也答不出来。

这两条合在一起，就是用户上一轮看到的结论：**在普通会话里建不了团队、也用不了团队**。

## 2. 目标

1. 普通会话通过**显式动作**成为某支团队的 Lead（`team_lead`）。
2. 成为 Lead 之后，同一会话每轮都能看到并使用七个 `team_*` 工具，行为与"物化出来的 Lead 会话"一致。
3. 一个会话**只属于一支团队**；所有 `team_*` 只作用于自己那支，跨团队一律拒绝。
4. 改动类操作（删成员、改人设、停团队）要**二次确认**，防止模型一句话把团队搞乱。

## 3. 非目标

- 不改成员侧的工具面（成员仍然只拿 3 个成员工具）。
- 不引入"隐式常驻"：没认领的会话**一个** `team_*` 都看不到（用户选了 A）。
- 不重写 `locate`：认领就是把会话 id 写进名册那个 Lead 记录的 `sessionId`。

## 4. 关键设计

### 4.1 认领 = 把会话写进名册（唯一真相仍是名册）

`team_lead` 做三件事，**一次 `mutateTeam`**：

| 步骤 | 写什么 | 为什么 |
|---|---|---|
| ① 选队 | 读 `rt.teams()`；带 `team` 参数就按 id/名字找，不带就挑"还没有会话的 Lead"那支，否则新建 | 用户说"建个团队"时不该先去面板 |
| ② 写归属 | `team.agents[leadId].sessionId = 当前会话 id`，`team.leadId = leadId` | `rt.locate` 直接就能答"我是谁"，不需要第二套索引 |
| ③ 记认领 | `team.claimedSessions ??= {}`，写 `{ [sessionId]: { at, by: 'user-session' } }` | 解绑、面板展示"哪个会话在驱动团队"都要它 |

**为什么写 `agents[leadId].sessionId` 而不是新开一张表**：`rt.locate` 已经按这个字段建索引
（`index.js:618-621`）；新开一张表就变成第二份真相，两处迟早对不上。

**为什么不复用 `materialize`**：物化会 `agents.create` 出一条**新的**会话。认领的语义恰好相反：
**借用已有的这条**。所以走名册写入，不走建会话。

### 4.2 注入工具：`system-prompt/assemble` 钩子（ds-bot 的做法）

```js
ctx.on('system-prompt/assemble', async (_assembly, context, next) => {
  const agent = context?.agent              // ← 宿主每轮都告诉我们"这一轮是谁在跑"
  if (agent !== undefined) await ensureSessionTools(agent)
  return next()
})
```

- `context.agent` 是**公开契约**（`dsh-agent/src/runtime-types.ts:18-25` 的模块增强）。
- 工具注册在 `agent.ctx.tools.register(def)` 上：`agent.ctx` 是 Agent 作用域 ctx，
  「contributions are agent-local, unwind on disposal」（`runtime-types.ts:202-203`）。
  会话结束工具自动消失，不需要我们自己回收。
- `AssembleContext.agent` 在诊断装配时**缺席**，所以必须判空。

**为什么在 `next()` 之前注册**：`assemble()` 是**先**收集 tools provider（`:645-657`）、
**再**跑 waterfall（`:684-687`），而最终 `tools` 用的是收集时那一份（`:688`）。
在钩子里注册**不影响本轮**的工具表 —— 但 `agent.ctx` 有累积性，**下一轮**就有了。
主路径不是在钩子里"补"工具，而是：

- **认领那一刻**（`team_lead` 的 execute 里）就通过 `exec.agent.ctx` 把工具注册上；
- 钩子只负责**兜底**（新会话第一轮、插件重装后工具面丢了）。

### 4.3 认领的三种入口

| 入口 | 谁用 | 行为 |
|---|---|---|
| `team_lead` 工具 | 模型（用户说"用团队做 X"） | 认领 / 新建 / 解绑（`release: true`） |
| 面板「用这个会话驱动团队」 | 用户 | 只读展示当前绑定，写操作提示去会话里说 |
| `web-routes` 的 `claim-session` | 面板 / 调试 | 与 `team_lead` 共用同一个函数 |

### 4.4 边界（用户裁定）

1. **不能跨团队**：所有工具只认 `rt.locate(当前会话)` 得到的那一支。
   `team_delegate` 的 `to` 只能是同一团队的名字。认领第二支团队时，**先解绑第一支**
   （或直接拒绝并提示"先去 `team_lead release` 释放"）。
2. **改动类二次确认**：
   - `team_halt`（停团队）：已有实现在 P0 是幂等的；这里加 `confirm: true` 要求。
   - 删成员 / 改人设：**不在会话里开**。`team_lead` 只在**成员**维度暴露
     `team_member_remove` / `team_member_update`，且都要求 `confirm: "<成员名>"` ——
     把名字写对才生效，防止模型手滑。
3. 成员名**精确匹配**（沿用 `resolveAgent` 的裁定：`Alice` ≠ `alice`）。

## 5. 数据形状（向后兼容）

`teams/<teamId>.json` 只加**可选**字段，`assertTeamShape` 不要求它们：

```jsonc
{
  "claimedSessions": {
    "session-xxxx": { "at": 1796000000000, "by": "user-session" }
  }
}
```

老文件读进来没有这个字段，一切照旧；新写的文件老版本忽略它（`assertTeamShape` 允许额外字段，
见 `team.js:371-372`）。

## 6. 失败分类

| 情况 | 结果 | 用户可见文案 |
|---|---|---|
| 没有写权 | `read-only` | "本窗口只读：另一个 DSH 窗口在写" |
| 会话已认领另一支团队 | `session-busy` | "这个会话已经在驱动「X」；先 team_lead release:true" |
| 团队已停 | `halted` | "团队已停止，不能再派活" |
| 认领时团队没有空位（多支团队都已绑定） | 新建一支 | — |
| `agent.ctx.tools` 不可用 | `no-tools` | "这个会话不能注册工具（宿主版本不支持），认领成功但看不到 team_*" |

## 7. 测试策略

1. **纯函数层**：`locate` 能认出认领后的会话。
2. **工具层**：`team_lead` 认领 → 同一会话 `team_list` 可用；跨团队被拒；二次确认缺失时拒绝。
3. **钩子层**：模拟 `system-prompt/assemble` 事件，断言工具被注册到 `agent.ctx`。
4. **e2e**：真实宿主里开一个普通会话 → 认领 → 派活 → 成员回话。

## 8. 分期

- **本轮（P1-a）**：认领 / 解绑 / 钩子兜底 / 二次确认 / 不跨团队。
- **P1-b**：面板上的"当前会话驱动中"指示、解绑按钮。
- **P2**：多会话同时驱动同一团队（需要"哪条是主"的裁定）。
