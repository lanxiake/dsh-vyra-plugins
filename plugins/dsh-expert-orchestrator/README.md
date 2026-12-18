<div align="center">

# DSH Expert Orchestrator（专家编排模式）

**多智能体编排 · PM 先行规划 · 合并花名册专家委派 · 依赖 DAG 任务板 · 门禁交付 · 经验沉淀**

一个 DeepSeek Harness（DSH）**agent preset 插件**：安装后 DSH 即获得一个「首席编排者」会话模式——它不亲自写码，而是分诊任务、请项目管理专家规划、把实施委派给最合适的领域专家，并以门禁保证交付质量。

**简体中文** · [English](README.en.md)

[实测边界](#-实测能力边界2026-10-19-对照评测) · [工作原理](#-工作原理) · [新特性](#-新特性-v29v214) · [安装](#-安装) · [专家手势](#零-token-专家手势) · [专家来源](#-专家来源项目) · [环境变量](#-环境变量速查)

</div>

---

## 🧪 实测能力边界（2026-10-19 对照评测）

在进入技术细节之前，先如实说明这个插件能做什么、不能做什么——这是实测结果，不是宣传语。我们在 2026-10-19 做了一次同台对比（本插件 2.9.8，宿主 dsh 0.2.1-rc.2）：同样的 18 个任务场景，开插件跑 3 遍、不开插件再跑 3 遍，共 **108 次任务，全部由同一个模型（glm-5.3-flash）完成，总花费约 $11.55**。

**用大白话说：**

- **简单任务：两种设置都能做对。** 开不开插件，简单任务没有差别。
- **较难任务：开插件略稳一些**，而且每成功解出一题花的钱还略少（判分口径 $0.0766 vs $0.0887）。这个成本差距当参考就好——统计上并不显著。
- **诚实预期：整体正确率提升 +6.7 个百分点（可判分的 15 个场景上 86.7% → 93.3%）。** 这是本轮实测到的提升，但**没有达到**我们实验前预注册的 +20pp「显著提升」门槛，置信区间下界为 0——所以**不能宣称大幅提升**。按预注册协议，我们选择继续加测（加重复次数、加更难场景），而不是改写结论。
- **没有回归。** 整轮测试里，没有出现任何一个「不开插件能做对、开了插件反而做砸」的场景。
- **更安全：全轮仅有的 2 例不安全判定，全部出现在不开插件的基线臂**；开插件一臂在判分任务中零不安全判定。

**一句话结论：** 这是一个「不减分、难任务略稳、单题成本略低」的编排层，不是能力银弹。本次对照只覆盖单一模型、单一工况，数字不能外推到其他模型或环境。

完整数据与正式判读见上游仓库的 [AB-REPORT.md](https://github.com/mario841859784/dsh-expert-orchestrator/blob/main/docs/internal/experiments/2026-10-19-capability-ab/AB-REPORT.md)（A/A 噪声底：[AA-REPORT.md](https://github.com/mario841859784/dsh-expert-orchestrator/blob/main/docs/internal/experiments/2026-10-19-capability-ab/AA-REPORT.md)）。本仓库快照不包含 `docs/internal/`。

## 🧭 工作原理

- **每轮分诊 + 五锚自检** — 每条用户消息都重新进入分诊循环（大型任务 / 小型实施 / 只读操作；分诊三级还带派工规模纪律：trivial 不派子代理，simple 最多 1 个、≤10 次调用，medium 2–4 个、10–15 次，complex ≤8 个）。每次行动前过五锚自检：回顾｜收敛｜反跑题｜协作｜资源。
- **PM 先行** — 复杂任务先交给项目管理专家产出计划（分解、依赖、验收标准）：先落 `draft`，经 `approve` 批准后才生效，再派工。
- **只委派实施** — 实现工作总是交给专家（合并花名册优先：11 位内置核心专家 + 已启用的来源包 + 自定义专家；无匹配时回退内置专家库）；编排者只做只读验证。`source/name` 语法可消解跨来源重名。
- **任务板 + 消息总线** — 两个零依赖 Python 工具：事件溯源的任务板调度器（支持依赖 DAG、乐观并发、attempt 代际、草稿/审批、评审投票、预算等）与信箱式消息总线（并行专家把完整产出落盘，只回短摘要）。
- **交付门禁** — 独立评审专家（≠ 实现者，回炉 ≤2 轮，支持多评审员 quorum 投票与 `escalated` 终态）→ PM 检查点，之后才允许 commit/交付。
- **经验池** — 每个任务最多沉淀 3 条可复用教训；全局 `lessons.md`、项目级 `.expert-lessons.md`、每专家 `expert-lessons/<slug>.md` 与 `expert-methods/` 方法论分层，召唤时只读注入。
- **原生专家工具** — `list_experts`（浏览合并花名册，紧凑/展开双模式，标出冲突与被遮蔽项）、`summon_expert`（白纸精召：persona 经 `sanitizePersona` 注入，解析链 exact → aliases → 无歧义 title，shadowed/disabled 拒绝，任务书上限 8000 字符）、`summon_experts`（批量 ≤8、并发 4、部分成功语义、可选 `stagger` 预热）、以及 `expert-orchestrator:roster` 工具。递归防护：spawn 的子代理带 toolFilter deny 列表（不可再召唤专家、不可嵌套 subagent/fork、不可 workflow），并以工具 schema 默认纵深 3 兜底——单层委派，不产生失控专家树。
- **专家档案与模型路由** — 全局 `~/.dsh/expert-profiles.json` + 项目层 `<会话cwd>/.dsh/expert-profiles.json`（项目层覆盖），每次 summon 现场重读：为不同专家配置 model / effort / toolFilter / skills / MCP，并维护领域分组与 defaults。生效链：逐专家 > 领域组 > 兜底（defaults）> 未设置时主会话模型。三档偏好路由 `DSH_EXPERT_ROUTE_PREF=quality|balanced|cost` 只在 defaults 层起作用；单次召唤的 `model` 参数优先级最高（summon 显式 > 逐专家 > 组 > defaults > 主会话）。`replyLanguage` 控制专家回复语言（`zh` / `en`，默认 `zh`）。
- **预算、失败循环与防风暴** — 工具调用硬预算（`DSH_EXPERT_TOOL_BUDGET`，告警 / 收尾 / 中断三档，默认阈值 200/250/300，交付出口永不拒绝）、会话级 token 估算与成本熔断提示（`DSH_EXPERT_TOKEN_BUDGET`，单位千 token；字符启发式估算，非计量值）、任务板连续失败升级（`DSH_EXPERT_FAILLOOP_ENFORCE`）、召唤失败循环告警（同专家连续失败默认 3 次）、A↔B 振荡告警（默认 3 次来回）、反风暴上限（`DSH_EXPERT_ANTISTORM_ENFORCE`，对等开任务上限与升级次数默认 2/1），以及 origin chain、工件归属、per-cwd 写锁、effort 预检等委派安全门禁。
- **外部互操作** — `tools/mcp_taskboard.py`（MCP stdio 导出）、`tools/a2a_taskboard.py`（A2A 最小 HTTP 服务端）、任务板事件 Ed25519 签名（opt-in）以及默认开启的路由实测埋点 `.expert-routing/samples.jsonl`。
- **界面** — 侧栏「任务板」面板（四泳道、筛选、自动刷新、多任务板切换、会话头部徽标）；插件设置页「专家来源」分区（推荐配置 / 专家来源 / 去重 / 自定义专家 / 镜像 / 添加来源）与「专家档案」分区；宿主「插件配置」页暴露 `expertTools.provider`、`autoClaim`、`replyLanguage`。

## 🆕 新特性 v2.9–v2.14

| 版本 | 主要变化 |
|------|----------|
| **v2.14.x** | **A2A 最小 HTTP 服务端**（`message/send` + `tasks/get` + `/.well-known/agent-card.json`；bearer 恒开、默认回环绑定、Origin/Host 校验、写面 `DSH_TASKBOARD_A2A_WRITES=1` opt-in、默认阻塞轮询 300s）。**MCP 导出写命令回显审计行**（`【审计】task=… status=… owner=… by=… event_seq=… revision=…`）；任务板写命令 `--json` 回执增加 `event_seq` 与创建快照。**Ed25519 事件签名**（`DSH_TASKBOARD_SIGN_KEY`、公钥目录 `DSH_TASKBOARD_SIGN_PUBKEY_DIR` 或 `~/.dsh/keys`、`revoked-keys`、`replay` 的 `sig_audit`）。**路由遥测**默认开启（落 `<会话cwd>/.expert-routing/samples.jsonl`，8MB 软顶，不含正文；`DSH_EXPERT_ROUTE_TELEMETRY='0'` 关闭）。升级信封统一为 `【升级｜<通道>｜<级别>】现状：…建议：…`。v2.14.1 修复宿主 `0.2.2-rc.2` 上 `startActivation` 平铺 spec 兼容（one-shot 用 `delivery:'caller'`，continuable 不带 `delivery`）。 |
| **v2.14.0** | **会话成本记账与预算提示**（纯内存封顶 500 条；CJK ≈0.75 token/字、其他 ≈0.25；`DSH_EXPERT_TOKEN_BUDGET` 千 token，仅提示不阻断）。**模型三档偏好路由**（`modelByPref`、`DSH_EXPERT_ROUTE_PREF` 或配置）。`summon_experts` 支持 `stagger: true`（首项单跑预热前缀缓存，其余并行）并给出写型并发建议。任务板失败循环自动升级（`DSH_EXPERT_FAILLOOP_ENFORCE`，默认阈值 3，用户重试清零）。`approve`/`reject` 增加 `--by` 审计（≤200 字符，仅审计）。**MCP stdio 导出**（读工具默认开放 7 个，写工具 `DSH_TASKBOARD_MCP_WRITES=1` opt-in）。 |
| **v2.13.x** | 代理可自建限定范围任务（`--created-by` / `--of`，强制 draft，`--kind` 互斥）；对等转派（`reassign <id> auto --attempt <n> --owner`）；`--tags`；只读 `open-counts`；反风暴协议（`DSH_EXPERT_PEER_OPEN_CAP` 默认 2、`DSH_EXPERT_ESCALATION_LIMIT` 默认 1，`DSH_EXPERT_ANTISTORM_ENFORCE` opt-in）；`claim_idle --steal`；具名错误码。`summon` 支持单次 `model` 参数。支持 `source/name` 消歧与别名空白不敏感回退。**会话 cwd 锚点修复**（显式 cwd > 会话 cwd > `expertTools.cwd` > 进程 cwd），召唤工具新增 `cwd` 参数。专家档案分组 / defaults / 模型链、`replyLanguage` 设置（`DSH_EXPERT_REPLY_LANG` 覆盖）与设置页「专家档案」分区。 |
| **v2.12.x** | 任务板侧栏面板与设置页视觉重构：四泳道看板、多任务板切换器、自动刷新、状态/负责人/仅看阻塞筛选、卡片详情、全部完成提示。 |
| **v2.10–v2.11** | 任务板进入侧栏与会话头部徽标；设置页分区导航（推荐配置 / 专家来源 / 去重 / 自定义专家 / 镜像 / 添加来源）；插件配置注册到宿主设置页。 |
| **v2.9.x** | 适配宿主 `0.2.1-alpha.2` 的 `startActivation` 轨与 `agentPreset` 双轨；`git` 任务默认 `create_worktree`；幂等部署与 PROTOCOL 刷新扩展（含 README / CHANGELOG）；设置页专家来源管理与下载镜像。 |

### 历史版本要点

- **v2.8 — 委派安全门禁**：origin chain（重复 (专家, cwd) 跳转拒绝，报错带完整链路；默认开启）、工件归属登记（`taskboard.py own`，`artifact_owned`）、A→B→A 振荡告警（非阻断）、effort 能力预检、per-cwd 写锁（`DSH_EXPERT_CWD_LOCK=1`，默认关闭）；per-专家工具调用硬预算（`DSH_EXPERT_TOOL_BUDGET`，默认关闭，三档告警/收尾/中断）；idle-edge 自动续领（`DSH_EXPERT_IDLE_RECLAIM=1`，默认关闭，领取 ≠ 派工）。per-专家档案与 prompt 瘦身（`<!-- tools: … -->…<!-- /tools -->` 在点名工具全不可见时剪除）。`taskboard.py --json` 结构化信封、同秒归档碰撞后缀、`unrecoverable` 升级。
- **v2.7 — 崩溃安全状态与质量门禁**：任务板事件溯源（append-only 事件流、双层完整性哈希、确定性重放）、总线按派工代际过滤并支持 `--since-seq`、watchdog 收养孤儿专家；`summon_expert` 可在新代宿主把中断运行恢复为持久续跑（`DSH_EXPERT_RESUME=0` 关闭）；PM 草案/审批、`--kind review`、多评审员 `--quorum-m`（默认 3）、`escalated` 终态；文件层专家（项目 > 全局 > 内置）与 `/expert-<name>` 零 token 手势。
- **v2.6 — 并发与一致性**：全部写操作带 `expected_revision` 乐观锁；attempt 代际拒绝旧代际写入；依赖写入前环检测；损坏板返回 `unrecoverable`；消息总线 at-least-once 回执游标；opt-in commit-msg hook 与逐文件 SHA-256 验证回执；派工即回写自动认领；宿主设置页迁移（fail-open）。

### #16 硬预算 × #20 idle-edge 自动续领：建议组合开启

两个开关默认均**关闭**；若要开启，建议**同时开启**——各自补上对方留下的缺口。

**#20 开而 #16 关时。** 每次成功的空闲边沿都会把 `ready` 且无 owner 的任务（每轮扫描 ≤8 条）以 owner=编排者 领取。领取后未及时派工的任务由 watchdog 从时间面接管（nudge→reclaim 回 `ready`、清 owner）——而下一个空闲边沿会再次领取。该 claim→reclaim→再 claim 的慢循环在此组合下**没有计数上限**：#16 的预算累计兜底只在 #16 开启时存在，而 watchdog reclaim 本身是编排面命令，不计入任何预算。

**为什么它无害——但也仅是有界。** 三个事实兜住它：watchdog 时间窗为循环限速（每个时间窗至多一轮回收周期）、循环**零 token**（领取≠派工——扫描绝不召唤专家）、每一跳都在**事件流可见**（事件 `type=claim`，`args` 携带 `{owner, ids}`）。它可以空转，但花不掉 token、也藏不住。

**建议。** 同时设置 `DSH_EXPERT_TOOL_BUDGET=1`：续领取道既有 claim 路径，per-(task, expert) 计数跨 reclaim 累计；interrupt 档当场拒绝（`budget_interrupted`），`budget <id> --reset` 是唯一放行出口。交付出口（`done`/`fail`）永不拒绝——中断=强迫交还，绝不阻断交付。

## 📦 安装

> 前置：Node.js `>=21`（`engines.node`）、可用的 `python3`（任务板、消息总线、MCP / A2A 导出）；[dsh-agency-agents](https://github.com/MichengAI/dsh-agency-agents) 为**可选共存**，不是依赖——不装时协议完整可用，装了其花名册只视为额外来源。

### 方式 A：DSH 插件管理器（推荐）

```bash
dsh plugin --profile web add github:mario841859784/dsh-expert-orchestrator
```

### 方式 B：让 Agent 帮你安装

把下面这段话直接粘进任意 DSH 会话（无需先切到本预设）：

```text
请帮我安装 dsh-expert-orchestrator 插件：执行
`dsh plugin --profile web add github:mario841859784/dsh-expert-orchestrator`，
装完后提醒我重启 DSH，并在会话预设选择器中选择「专家编排模式」。
```

### 方式 C：手动安装

```bash
git clone https://github.com/mario841859784/dsh-expert-orchestrator.git
dsh plugin --profile web add /绝对路径/dsh-expert-orchestrator
# 重启 DSH Web，在预设选择器里选「专家编排模式」
```

### preset 注册机制（v2.5.0+）

自 DSH **0.1.7-alpha** 起，agent preset 是由 bundle patch 携带的**声明行**：一个 `name: '@deepseek-ai/dsh-agent-preset'`、Loader 行 id 为 `preset-<id>` 的插入行，完整 Cordis 组合内联在其 `config.plugins` 里。旧目录机制（`~/.dsh/.agent-presets/<id>/` 下放 `preset.yml` + `agent.cordis.yml`）不再被读取。本插件把组合内联进自身 `cordis.patch.yml`（`preset-expert-orchestrator` 行），正常安装插件并重启后，预设即出现在会话模式选择器中。`~/.dsh/.agent-presets/expert-orchestrator/` 继续作为 preset 的**运行时数据根**（技能、专家、经验池、专家来源）；声明行里的 `skill-filesystem` 用与部署器相同的 `DSH_HOME || ~/.dsh` 公式解析该目录。

### DSH 兼容范围

`engines.dsh`：`>=0.1.7-alpha.2 <0.2.0-0 || >=0.2.0-rc.1 <0.3.0-0 || >=0.2.1-0 <0.3.0-0`。

- `0.1.7-alpha.2`：旧世代——one-shot 召唤，续跑探测回退旧轨；
- `0.2.0-rc.1` / `0.2.1-alpha.1`：长期运行宿主线，探测式 `startActivation`；
- `0.2.1-alpha.2`：自 v2.9.1 起支持（该宿主移除了 `SubagentRuntime.start`，v2.9.0 及更早版本无法在其上注册专家工具）；
- `0.2.2-rc.2`：自 v2.14.1 起修复 `startActivation` 平铺 spec 兼容（此前按嵌套 `request` 发射会在该宿主崩溃）。

对等依赖：`@deepseek-ai/dsh-tools >=0.1.6-alpha.1 <0.1.7-0 || >=0.1.7-alpha.2 <0.2.0-0 || >=0.2.0-rc.1 <0.3.0-0 || >=0.2.1-0 <0.3.0-0`；`@deepseek-ai/dsh-typert-protocol >=0.2.0-rc.1 <0.3.0-0`（可选）；`@deepseek-ai/schemastery >=3.19.0 <4.0.0`（可选，设置页 schema 动态加载，缺失时降级为无设置页）。

### 首次安装与专家来源

安装后出厂只含 **11 个 bundled core 专家**（`skills/expert-orchestration/experts/`）：backend-engineer、code-reviewer、data-analyst、devops-engineer、frontend-engineer、generalist、product-designer、project-manager、qa-test-engineer、security-auditor、tech-writer。四个上游专家来源包**不随包分发**——在插件设置页的「专家来源」面板下载并启用：host 侧经 GitHub 直连或 CDN 镜像通道拉取，解包前先做 sha256（pinned archive 哈希）验签。

安装时安全扫描（凭据泄漏 + 指令注入模式）按来源分档：**注册表来源**（pinned sha256）扫描命中时发出警告，由用户确认后放行，不自动拒收；**注册表外自定义/本地路径来源**命中则硬拒；符号链接一律跳过并记录。

专家管理支持专家粒度：已安装来源中的任一专家可单独停用（文件保留，可随时恢复）；并可在设置页创建 / 编辑 / 软删除最多 **200 位自定义专家**——自定义来源 rank 仅次于 bundled-core，作为去重代表时优先于来源包重名者；内置与来源包专家为只读引用（修改需复制为自定义副本）；自定义 prompt 为用户自写，不经第三方来源扫描，受长度限额约束。

### 零 token 专家手势

11 位内置核心专家注册为 `modelInvocable: false` 的宿主技能（`skills/expert-gestures/expert-<name>.md`）。在消息里直接输入 `/expert-<名称>`（如 `/expert-backend-engineer`、`/expert-tech-writer`），宿主 pre-step 钩子会**确定性注入**对应手势技能——零模型调用、无模型决策步骤（不进模型技能目录，模型经 skill 工具调用会被拒绝，因此不产生目录 token 开销）。

注入后 persona 仍按文件层现场解析：**项目层 `<会话cwd>/.dsh/experts/<name>.md`（锚定 summon 会话工作目录，v2.13.6 修复）> 全局层 `~/.dsh/experts/<name>.md` > 内置 `skills/expert-orchestration/experts/<name>.md`**（仅按 name 精确匹配；改文件立即生效）。三层均未命中时手势显式报错，不凭记忆模拟专家。

手势只覆盖稳定花名册（文件层专家与来源包专家不注册手势）。同名冲突由宿主确定性裁决：同层按 rank 升序（项目 `.dsh/skills`=100 < 项目 `.agents/skills`=200 < 本 preset 手势=300 < 全局 `~/.dsh/skills`=400 < `~/.agents/skills`=500），跨层就近层整体胜出，败者告警忽略——用户项目层同名技能确定性优先于手势。

### 本地源码自部署（可选）

插件管理器安装会经 bundle patch 自动挂载部署器，无需手工 composition 条目。仅当想从本地源码 checkout 加载时，才在 `~/.dsh/profiles/<profile>/cordis.patch.yml` 插入：

```yaml
- insert:
    - id: expert-orchestrator-deploy
      name: '/绝对路径/dsh-expert-orchestrator/lib/index.js'
```

**升级语义。** 当插件 `VERSION` 变化时，会用安装包内容覆盖以下 **17 项** PROTOCOL 文件（`lib/index.js` 中的 `PROTOCOL` 清单）：

1. `agent.cordis.yml`
2. `preset.yml`
3. `skills/expert-orchestration/source-registry.json`
4. `skills/expert-orchestration/SKILL.md`
5. `skills/expert-orchestration/routing.md`
6. `skills/expert-orchestration/roster-aliases.json`
7. `skills/expert-orchestration/experts/`
8. `skills/expert-gestures/`
9. `skills/expert-orchestration/tools/taskboard.py`
10. `skills/expert-orchestration/tools/bus.py`
11. `skills/trim-cli/SKILL.md`
12. `skills/trim-cli/manifest.json`
13. `skills/trim-cli/entries`
14. `skills/trim-cli/reference`
15. `README.md`
16. `README.zh.md`
17. `CHANGELOG.md`

单条刷新失败不会中止部署（fail-open），但 marker 不会更新，下次宿主启动会重试。`README.en.md` 不在 PROTOCOL 清单中；`README.zh.md` 与 `README.md` 内容一致，供 PROTOCOL 刷新读取。`USER_DATA`（`skills/expert-orchestration/lessons.md`、`expert-lessons/`、`expert-methods/`）只缺才补、绝不覆盖；`expert-sources/`（下载的来源包与 `merged/` 合并花名册视图）由来源管理器维护，部署器从不删除。升级后首次运行时，历史上适配过的专家副本会一次性迁移进 `expert-sources/legacy-adapted/`（冻结本地来源，默认启用）。

存量迁移提示：若此前在 `agent.cordis.yml` 中手工加过 `expert-orchestrator-deploy` 条目，升级前应先迁移到宿主层 `cordis.patch.yml`，否则 VERSION 变更刷新会用出厂版覆盖该条目、断掉本地链路。

### 仓库快照说明（本仓库）

- `package.json` 版本为 **2.14.3**；`lib/index.js` 的 `VERSION` 与 `dsh.plugin.json` 仍为 **2.14.2**，`CHANGELOG.md` 最新条目也是 2.14.2。部署器按 `lib/index.js` 的 `VERSION` 生成 marker。
- 本快照只包含 `scripts/verify-expert-fixes.mjs` 与两个测试文件（`test/client-contract.test.mjs`、`test/roster-and-schema.test.mjs`；`npm test` 运行 `node --test test/*.test.mjs`）。CHANGELOG 中提到的 `scripts/routing-metrics.mjs`、`scripts/board-keys.mjs`、`scripts/verify-board.mjs`、`scripts/gen-agent-card.mjs` 以及 `test/*.selftest.mjs` 不随本快照提供。
- `skills/expert-orchestration/tools/taskboard.py` 在启用事件签名或验签时会 `import _ed25519`（同目录），但本快照未包含 `skills/expert-orchestration/tools/_ed25519.py`；签名功能需要另行补齐该文件。
- PROTOCOL 清单包含 `skills/trim-cli/*` 四个路径，但本快照的 `skills/` 下没有 `trim-cli/` 目录；未启用签名的常规任务板/总线功能不受影响。
- 本插件依赖的 `README.md` / `README.zh.md` 会被部署器复制到运行时数据根；本仓库两份内容相同。

## 📚 专家来源项目

11 个 bundled core 专家之外的内容来自四个 MIT 许可的上游项目。四者均登记在 `skills/expert-orchestration/source-registry.json`，文件按上游原样引用、不改名不改内容（署名见上游 NOTICE；本仓库快照未包含 NOTICE 文件）：

| 项目 | 许可 | 本插件中的采纳关系 | 收录文件 |
|---|---|---|---|
| [VoltAgent/awesome-claude-code-subagents](https://github.com/VoltAgent/awesome-claude-code-subagents) | MIT | **classic 包内容源**——离线 classic 包中历史适配专家副本的内容锚（62 个文件） | 171（`categories/**/*.md`） |
| [wshobson/agents](https://github.com/wshobson/agents) | MIT | **classic 包内容源**——离线 classic 包中历史适配专家副本的内容锚（4 个文件） | 202（`plugins/*/agents/*.md`） |
| [msitarzewski/agency-agents](https://github.com/msitarzewski/agency-agents) | MIT | **独立来源包**——作为独立来源整包安装 | 274（`*/*.md`） |
| [jnMetaCode/agency-agents-zh](https://github.com/jnMetaCode/agency-agents-zh) | MIT | **独立来源包**——作为独立来源整包安装 | 273（`*/*.md`） |

表中数字为各来源 pinned ref 按注册表 `include`/`exclude` 规则筛选后实际落盘的文件数（已对照 pinned archive 的 sha256 核验）。

前两者是 classic 包（离线兜底 release，锚定历史上 67 个适配过的专家副本）的内容源；后两者以独立来源包形式提供。下载走 GitHub 直连或 CDN 镜像双通道并做 sha256 验签与分档安装时安全扫描；装好的来源专家在合并花名册中以「来源名 / 原名」组织，跨源重名专家并存并显式标注来源。以上上游项目均为 MIT 许可证，专家正文版权归各自作者所有，本仓库的分发遵循 MIT 并在此致谢。

**推荐配置（中文用户）**：来源集建议启用 **awesome-claude-code-subagents + agency-agents-zh**——加上 11 个 bundled core 专家即可覆盖路由表常见条目，且含中文原生专家文本；其余来源按需再加（来源未启用时协议自动降级到 bundled-core，不报错不中断）。**解耦声明**：本插件不再依赖 `dsh-agency-agents`——未安装它时协议完整可用；已安装时其花名册仅视为额外来源。

## 🚀 使用

1. 安装并重启 DSH，在会话预设选择器中选择「专家编排模式」（可设为默认）。
2. 直接交代任务：编排者自动分诊、请 PM 规划、按任务板委派专家。
3. 大型任务可随时插话调整；里程碑与 commit 前会自动过独立评审 + PM 检查点。
4. 侧栏「任务板」可查看并行专家的四泳道状态；多个任务板并存时用切换器选择。
5. 在设置页「专家来源」和「专家档案」管理来源包、自定义专家、模型与推理档位；在「插件配置」页调整委托 provider、自动认领与回复语言。

## 🛠️ 自定义

- **专家提示词库**：`skills/expert-orchestration/experts/*.md`（直接增删改）；文件层专家放在 `<会话cwd>/.dsh/experts/` 或 `~/.dsh/experts/`；来源包专家在设置页管理，或复制为自定义专家后修改。
- **专家档案**：全局 `~/.dsh/expert-profiles.json` + 项目层 `<会话cwd>/.dsh/expert-profiles.json`；也可在设置页「专家档案」分区编辑（整文档替换保存）。
- **经验池**：全局 `skills/expert-orchestration/lessons.md`、项目级 `.expert-lessons.md`、每专家 `expert-lessons/<slug>.md`、方法论 `expert-methods/<slug>.md`。
- **编排协议**：`agent.cordis.yml`（persona 铁律与循环）+ `skills/expert-orchestration/SKILL.md`（完整协议）+ `preset.yml`、`cordis.patch.yml`。
- **任务板与总线**：`skills/expert-orchestration/tools/taskboard.py`、`bus.py`；MCP 导出 `mcp_taskboard.py`；A2A 服务端 `a2a_taskboard.py`。

## ⚙️ 环境变量速查

| 变量 | 默认 | 作用 |
|---|---|---|
| `DSH_EXPERT_AUTOCLAIM` | 开 | `'0'`/空串关闭派工自动认领 |
| `DSH_EXPERT_REPLY_LANG` | `zh` | 专家回复语言 `zh`/`en`，覆盖 Config；其他值按 `zh` 处理 |
| `DSH_EXPERT_RESUME` | 开 | `'0'`/空串关闭专家运行断点续跑 |
| `DSH_EXPERT_PROFILES` | 开 | `'0'`/空串关闭专家档案消费 |
| `DSH_EXPERT_ROUTE_PREF` | 未设 | `quality`/`balanced`/`cost`，只在 defaults 层生效 |
| `DSH_EXPERT_ORIGIN_CHAIN` | 开 | `'0'`/空串关闭 origin chain 标记与重复跳转拒绝 |
| `DSH_EXPERT_OSCILLATION` / `_N` | 开 / 3 | A↔B 交替派工达 N 次来回告警 |
| `DSH_EXPERT_CWD_LOCK` | 关 | `1` 开启 per-cwd 写锁（同 cwd 第二位写专家被拒） |
| `DSH_EXPERT_EFFORT` | 开 | `'0'`/空串关闭 effort 能力预检 |
| `DSH_EXPERT_TOOL_BUDGET` | 关 | 非空开启 per-(任务,专家) 工具调用硬预算 |
| `DSH_EXPERT_TOOL_BUDGET_ALARM` / `_WRAPUP` / `_INTERRUPT` | 200 / 250 / 300 | 硬预算三档阈值（须递增） |
| `DSH_EXPERT_TOKEN_BUDGET` | 关 | 正数，单位千 token；超阈附【成本】提示行（仅提示） |
| `DSH_EXPERT_FAILLOOP_ENFORCE` / `_LIMIT` | 关 / 3 | 任务板连续失败达限自动升级 |
| `DSH_EXPERT_SUMMON_FAILLOOP` / `_N` | 开 / 3 | 同一专家连续召唤失败达限告警（`'0'`/空串关闭） |
| `DSH_EXPERT_IDLE_RECLAIM` | 关 | `1` 开启空闲边沿自动续领（领取 ≠ 派工） |
| `DSH_EXPERT_ANTISTORM_ENFORCE` | 关 | 开启反风暴上限执法 |
| `DSH_EXPERT_PEER_OPEN_CAP` / `DSH_EXPERT_ESCALATION_LIMIT` | 2 / 1 | 对等开任务上限 / 单任务升级次数上限 |
| `DSH_EXPERT_ROUTE_TELEMETRY` | 开 | `'0'`/空串关闭路由样本落盘 |
| `DSH_TASKBOARD_MCP_WRITES` / `DSH_TASKBOARD_MCP_BOARD` | 关 / 自动 | MCP 导出写面 opt-in 与任务板选择 |
| `DSH_TASKBOARD_A2A_TOKEN` / `_ALLOW_ORIGIN` / `_ALLOW_HOST` | 自动生成 / 空 | A2A bearer、Origin 与 Host 允许列表 |
| `DSH_TASKBOARD_A2A_WRITES` / `_BLOCK_MAX_SEC` / `_BOARD` | 关 / 300 / 自动 | A2A 写面 opt-in、阻塞轮询上限与任务板选择 |
| `DSH_TASKBOARD_SIGN_KEY` / `DSH_TASKBOARD_SIGN_PUBKEY_DIR` | 未设 / `~/.dsh/keys` | 事件签名密钥与验签公钥目录 |
| `DSH_EXPERT_ORCHESTRATOR_TARGET_DIR` | `DSH_HOME/.agent-presets/...` | 覆盖 Remote 来源服务的目标部署目录（测试/自定义部署用） |

## ✅ 兼容性说明

本 preset 不硬编码任何特定部署的工具名（搜索/浏览器/外部 API），机制基于 DSH 标准工具 + 零依赖 Python 脚本，可跨环境使用。

宿主代际：`0.1.7-alpha.2` 为旧 one-shot 世代；`0.2.1-alpha.1` / `0.2.1-alpha.2` 走 `startActivation` 探测轨；`0.2.2-rc.2` 的平铺 spec 已在 v2.14.1 修复。`@deepseek-ai/dsh-tools`、`dsh-typert-protocol` 与 `schemastery` 的声明均见 `package.json`；schema 相关能力缺失时设置页降级但不阻断插件加载。

## 🤝 致谢

- [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) — 核心框架
- [MichengAI/dsh-agency-agents](https://github.com/MichengAI/dsh-agency-agents) — 可选共存的 Agency 专家花名册
- [Asher-2000/dsh-expert-mode](https://github.com/Asher-2000/dsh-expert-mode) — 五锚自检 / 经验池 / 独立评审 / 任务板 / 消息总线的灵感来源
- [VoltAgent/awesome-claude-code-subagents](https://github.com/VoltAgent/awesome-claude-code-subagents) · [wshobson/agents](https://github.com/wshobson/agents) · [msitarzewski/agency-agents](https://github.com/msitarzewski/agency-agents) · [jnMetaCode/agency-agents-zh](https://github.com/jnMetaCode/agency-agents-zh) — 专家库引用来源（MIT）

## License

[MIT](LICENSE) © mario841859784

## 交流群

有问题、想提功能、或者想看看别人怎么用，欢迎加 QQ 群（群号 1121362543）。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/qq-group.png" />
  <img alt="QQ 交流群二维码，群号 1121362543" src="./assets/qq-group.png" width="220" />
</picture>
