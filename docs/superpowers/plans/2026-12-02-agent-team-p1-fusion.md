# P1 实施计划：三源融合（AGENT 管理 · DS-BOT · AGENT 团队）

> 日期：2026-12-02 ｜ 状态：**部分落地：T5（任务 DAG）已做；T1/T2/T3/T4/T6/T7 未做；T8 部分**
> 原型：[2026-12-02-agent-team-fusion-prototype.md](../prototypes/2026-12-02-agent-team-fusion-prototype.md)
> 规格：[2026-12-01-dsh-vyra-agent-team-design.md](../specs/2026-12-01-dsh-vyra-agent-team-design.md) §11.3（P1 原条目）
> 已完成的前置：P1-a（普通会话 = 团队 Lead），提交 `0039f003`

## 0. 这一期的目标与边界

**目标**：把三份来源的强项**融进现有插件**，并让"运行态"可见。

**不做**：不改 ds-bot / agent-manager 的代码；不新起插件。

**判据**：P1 结束时，用户能在一屏里回答三个问题：
1. 这个团队现在谁在干活、谁被什么挡住？（任务状态 + 依赖）
2. 卡住是"模型在想"还是"调度没送到"？（调度健康）
3. 想加一个"只读不改文件"的成员，要几步？（能力目录 + 一句话起草）

## 1. 任务总览

| # | 任务 | 来源 | 依赖 | 预估 |
|---|---|---|---|---|
| T1 | 能力目录扩项（6 → 13，带 group / risk / tools） | AGENT 管理 | — | 0.5 天 |
| T2 | 能力目录进快照，面板按组渲染 + 风险徽标 | AGENT 管理 | T1 | 0.5 天 |
| T3 | 调度健康 `health` 段（在途 / 停驻 / 卡住 / 重试 / 预算） | DS-BOT | — | 1 天 |
| T4 | 任务执行时间线（调度事件 + 工具调用 + 数据流转） | DS-BOT | T3 | 1.5 天 |
| T5 | 任务 DAG 视图（列 = 依赖深度） | AGENT 团队 | — | 1 天 |
| T6 | 关系图（SVG + 三种边 + 点节点跳详情） | AGENT 团队 | — | 1 天 |
| T7 | `unlisted` 回填（成员拿到工具的当轮就能用） | DS-BOT | — | 0.5 天 |
| T8 | 面板：运行看板 / 任务 / 能力 / 群聊 四视图 | 全部 | T1–T6 | 2 天 |
| T9 | 端到端与回归 | — | 全部 | 1 天 |

合计约 9 个工作日。T1/T3/T4/T5/T7 可以两两并行。

---

## T1 · 能力目录扩项

**改哪**：`lib/members/capabilities.js`

现在的 `CAPABILITIES` 是 `{ id, label, tools }`。扩成：

```js
{
  id: 'files',
  group: 'file',                    // 新：分组键（§3.5 的目录表）
  label: { zh: '文件读写与搜索', en: 'Files' },
  description: { zh: '...', en: '...' },   // 新：面板上那句说明
  risk: 'write',                    // 新：'none' | 'write' | 'exec' | 'admin'
  tools: ['read', 'write', 'edit', 'glob', 'grep'],
  platform: 'any',                  // 新：'any' | 'win' | 'posix'（shell 用）
}
```

扩到 13 项（对齐 agent-manager `core.js:25-123`）：files / shell / jobs / web / skills /
delegation / schedule / goal / todo / ask-user / present / plugin-manager，外加本插件已有的
`team`（团队工具，成员默认开）。

**验收**：
```bash
node --test test/capabilities.test.mjs
```
- 新增用例：每项的 `group` ∈ 5 个已知组；`risk` ∈ 4 个已知值；
- `platform: 'win'` 的项在 `process.platform === 'win32'` 时 tools 是 `['pwsh']`，否则 `['bash']`；
- 兼容：只传旧形状（无 group / risk）的自定义项不炸（`normalizeCapability` 补默认值）。

**回滚点**：这是纯数据扩展，回滚即恢复旧表的 6 项。

---

## T2 · 能力目录进快照

**改哪**：`lib/snapshot.js`（加 `capabilities` 段）、`lib/web-routes.js`（快照信封已有 ETag）、
`lib/client/*`（渲染）。

快照新增：

```js
capabilities: CAPABILITY_IDS.map(id => ({ id, group, label, description, risk, tools, enabled: 哪些成员开了 }))
```

**验收**：`node --test test/snapshot.test.mjs test/web-routes.test.mjs`
- 快照里 `capabilities.length === 13`；
- `enabled` 的 id 与各成员 `capabilities` 的并集一致（不能有第二份判据）。

---

## T3 · 调度健康

**改哪**：`lib/snapshot.js`（`health` 段）、`lib/state/db.js`（新查询，只读）

```js
health: {
  inFlight:  // work.status IN ('queued','running','waiting') 的条数
  parked:    // 停驻记号命中、且 attempt 还没结算的条数
  stuck:     // running 且 updated_at 早于 now - STUCK_MS（默认 120s）
  retries:   // 任务 attempt > 1 的条数
  budget:    // { tokens, limit } —— 宿主 token-meter 服务可取则取，取不到为 null（不猜）
  lastKickAt
}
```

**为什么放在服务端算**：`[S]` AgentTeams §6.4「服务端组装，模型没按协议更新状态也不会骗人」。
客户端不该自己从 work 行推一遍。

**验收**：`node --test test/snapshot.test.mjs`
- 造 3 条 work（1 done / 1 running / 1 waiting）→ `inFlight === 2`；
- `updated_at` 调到 200s 前 → `stuck === 1`；
- 账本不可用（`rt.db()` 回 null）→ `health` 为 `null` 而不是全 0（"读不到"与"没有"必须分开）。

---

## T4 · 任务执行时间线

**改哪**：`lib/snapshot.js`（按任务取时间线）、`lib/state/db.js`、`lib/web-routes.js`（新 op `task-trace`）

时间线来源三处（原型里的假数据就对这三处）：

| 段落 | 真实来源 |
|---|---|
| 派发 / 落盘 / 投递 / 结算 | `work` 行 + `events/<teamId>.jsonl` 的 `dispatch` / `settle` |
| 模型处理 / 工具调用 | 会话事件（`turn/*`、工具调用记录） |
| 数据流转（attempt 令牌、idempotencyKey、team_ask） | 投递 payload 与 `call` 行 |

**验收**：`node --test test/web-routes.test.mjs`
- `task-trace` 对一条真实跑过的任务返回 ≥ 4 个步骤，且步骤的 `t` 单调递增；
- 对一条从未跑过的任务返回空数组 + `reason: 'not-started'`（不伪造步骤）。

---

## T5 · 任务 DAG

**改哪**：`lib/snapshot.js`（任务加 `depth`）、客户端渲染。

`depth` = 依赖链最长路径（纯函数，已有 `dependencies`）。无依赖的任务 `depth = 0`。

**验收**：新增 `test/dag.test.mjs`
- 链式依赖 `k1→k2→k3` → depth 0/1/2；
- 菱形依赖 `k1→{k2,k3}→k4` → k4 的 depth 是 2（取最长路径，不是最短）；
- 环（数据里手改出来的）→ 不死循环，标 `depth: null` + `reason: 'cycle'`。

---

## T6 · 关系图

**改哪**：`lib/client/*`（SVG 渲染）

**节点** = 成员，颜色与名册一致。**边**三种：实线 = 派活（Lead → 成员）、虚线 = 成员互问、细线 = 回报。
边上标次数（来自任务 `dispatchedBy` 与 `call` 行）。布局：Lead 居中，其余环绕；> 8 个成员时切换到环形网格。

**验收**：`node --test test/client-*.test.mjs`
- 给定 3 成员 5 条派活 → SVG 里 3 个节点、3 条边（聚合后）；
- 点节点 → 打开同一个成员详情抽屉（不是新页面）。

---

## T7 · `unlisted` 回填

**改哪**：`lib/session/assemble-hook.js`

现在钩子只做"补注册"。补上 ds-bot 的第二半：注册之后，把**本轮装配里还没列出的**名字
从 `ctx.tools.schemas(agent)` 回填进 `assembled.tools`。

**为什么必须先有这个再放 P1**：T1 把能力目录扩到 13 项之后，新建成员一轮里会同时装进 4–5 个工具，
"当轮看不见"的概率比现在更高。

**验收**：`node --test test/assemble-hook.test.mjs`
- 装配结果里人为去掉一个刚注册的工具名 → 钩子跑完后它回来了；
- 没有工具被漏掉时**不改写** `assembled`（引用相等，证明不是无谓的拷贝）。

---

## T8 · 面板四视图

**改哪**：`lib/client/index.js`、`lib/client/panel.js`、`lib/client/styles.js`、`build-client.mjs`

四视图：运行看板 / 任务与依赖 / 能力与成员 / 团队群聊。**关系图是"任务与依赖"里的一个分段控件**，不换页。

**验收**：
```bash
node scripts/build-client.mjs --check
node --test test/client-bundle.test.mjs test/client-panel.test.mjs
npm run check:client
```
- 四视图各有一条渲染用例；
- 切换视图不重拉快照（用同一份，切视图是纯渲染）。

---

## T9 · 端到端与回归

**新增**：`test/e2e-fusion.mjs`（并入 `scripts/run-e2e.mjs`）

真宿主里：建团队 → 加一个"只读审查"成员（能力只开 files）→ 派活 → 断言
`health.inFlight` 变成 1 → 任务进 `running` → `task-trace` 有步骤 → 结算后
`health` 归零、任务进 `completed`。

**全量门槛**：
```bash
node --test test/*.test.mjs          # 现有 1051 + 新增
node scripts/run-e2e.mjs             # t00–t09
node ../../scripts/check-installable.mjs
node scripts/build-client.mjs --check
```

## 2. 风险

| 风险 | 影响 | 应对 |
|---|---|---|
| 能力扩到含 `delegation` 后与 `team_*` 互相遮蔽 | 成员可能拿到 `subagent` 而丢 `team_update` | 目录里显式标注"与团队工具互斥"；注册顺序固定 team_* 优先 |
| 时间线要读会话事件，可能很慢 | 抽屉打开卡顿 | 按需拉取（`task-trace` 是独立 op），不塞进 1Hz 快照 |
| 关系图在成员多时变成毛线团 | 不可读 | > 8 成员切环形网格；边按"最近 N 条"聚合 |
| 服务端组装 `health` 增加每次快照的查询 | 1Hz 轮询成本上升 | `health` 走独立 SQL 聚合；必要时进 ETag 之外的第二段 |

## 3. 批准之后的第一步

按 T1 → T3 → T5（互不依赖，可并行）开始，每条都先写测试再写实现。T7 建议提前到 T1 之前，
因为它防的是"扩项之后当轮看不见工具"这个新引入的风险。