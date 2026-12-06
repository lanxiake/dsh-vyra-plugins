# Agent Manager 与三条预设落地路径 — 代码考古报告

> 只读分析，未修改任何文件。
> 分析对象：`plugins/vyra-agent-manager/**`（A）、`~/.dsh/profiles/desktop/node_modules/ds-bot/src/host/skills/**`（B）、`plugins/vyra-studymate/preset/**` + `plugins/dsh-expert-orchestrator/**`（C）。
> 文中路径 `~` = `C:\Users\75791`；行号以本次读取时的文件内容为准。
> 阅读顺序建议：先看第 1 节（agent-manager 到底产出什么），再看末尾对比表，最后按需回查各节证据。

---

## 0. 一页速览

| 问题 | 一句话结论 |
|---|---|
| 1 | **是"文件"**：写一整套独立 bundle 包到 `~/.dsh/agent-manager/presets/<id>/`，再 `pluginManager.installBundle(dir)`，装成 `@local/agent-preset-<id>`。**不碰 profile 的 `cordis.patch.yml`，也不调 `ctx.agentPresets.register`**。 |
| 2 | `PresetDefinition` 本质 = `{id, name, description, order, plugins[]}`；`plugins` 里**一行 = 一个 Cordis 插件/组的挂载**。`persona` 行承载"身份提示词"，**可以只写 persona（其余全空）**——那会得到一个只有对话、没有任何工具的 Agent。 |
| 3 | **仓库里有运行时注册的直接证据**：`vyra-studymate/bin/dsh-plugin.ts:84`、`dsh-expert-orchestrator/lib/summon-preset.js:327`。**运行时注册能被新会话选中**有证据（`registry.resolve` + `agents.create({meta.agentPreset})`）；但"**列表中即时出现**"只有条件性证据，见 §3。 |
| 4 | DS Bot 官方**明确分层**：能力包/连接器/本地 ACP/独立 DSH 插件优先，"改 ds-bot 核心"是最后手段；对外**有** `/v1/*` 是有 scope 的正式 API，**没有**注册自定义 Bot 类型的接口。 |
| 5 | `tool-policy.js` 是**预设组合里的一行**（`name: 'dsh-vyra-agent-manager/tool-policy'`），在预设作用域里调 `ctx.tools.restrict({deny})`。 |
| 6 | client 用 `ctx.slots.register({name:'main'})` + `{name:'sidebar.panellist'}`，数据全靠**一个 POST `/api/agent-manager/rpc` 的 fetch**，**没有任何轮询/推送**。明显不足：手写 YAML 解析器、无实时刷、无版本/回滚、不支持声明式 payload。 |

---

## 1. agent-manager 生成的预设：文件还是 bundle？

### 结论

**是 bundle（独立包），不是"往 profile 里插一行"。** 三条落地点：

1. 产物落在自管的**包目录** `~/.dsh/agent-manager/presets/<id>/`，目录里自带 `package.json`（`name: "@local/agent-preset-<id>"`、`dsh.bundle.patch`）。
2. "让 DSH 认识它"的唯一通道是 **`ctx.get('pluginManager').installBundle(dir, { enabled: true })`** —— 即以 bundle 身份登记进 profile 的依赖与 bundle 列表。
3. 它**不写** profile 的 `cordis.patch.yml`，**也不调** `ctx.agentPresets.register()`。

> ⚠️ 所以：新插件**不能**通过"读 `cordis.patch.yml` 找预设"发现 agent-manager 的产物；要发现它，得走 `pluginManager.listBundles()` 按名字前缀 `@local/agent-preset-` 过滤，或读配置目录 `~/.dsh/agent-manager/presets/*/agent.json`。

### 证据

**目录结构与生成代码**（`plugins/vyra-agent-manager/core.js:424-451` `writeBundle`）：

| 文件 | 职责 | 代码位置 |
|---|---|---|
| `package.json` | bundle 清单：`name: @local/agent-preset-<id>`、`private`、`exports`（`./locale/*.json`、`./icon`）、`files`、`dsh.bundle.patch: './cordis.patch.yml'` | `core.js:428-434, 442` |
| `cordis.patch.yml` | 实际是一份 **JSON**（"JSON is valid YAML"），内容是一条 `insert`，插入 `id: preset-<id>`、`name: '@deepseek-ai/dsh-agent-preset'`、`config: {id,name,description,order:100,plugins: buildRows(...)}` | `core.js:435-440, 443-444` |
| `locale/en.json`、`locale/zh.json` | 侧栏/设置页里的标题与描述元数据 `{meta:{title,description}}` | `core.js:441, 445-446` |
| `icon.svg` | 由 id 哈希出色相、取名字首字母生成的占位图标 | `core.js:417-422, 447` |
| `agent.json` | **完整 spec**（编辑用的事实来源，不是给 DSH 读的）：id/name/description/summary/usage/systemPrompt/capabilities/denyTools/denyMcp/skills/team | `core.js:448`、读回在 `core.js:223-226` |
| `README.md` | 人类可读的说明（名字+描述+模式说明+如何使用） | `core.js:449` |

`package.json` 里的 `name` 由 `bundleName()` 生成：`core.js:11` `const bundleName = (id) => \`@local/agent-preset-${id}\``。

**安装动作**（`core.js:459-489` `saveAgent`）：

- `core.js:460-461`：没有 `pluginManager` 直接抛错 —— 说明**安装权在 pluginManager 手里**。
- `core.js:478` 先 `writeBundle` 落盘 → `core.js:480` 若已有旧版本先 `pm.removeBundle(...)` → `core.js:483` `await pm.installBundle(dir, { enabled: true })`。
- `core.js:484-487`：`application !== 'applied'` 时，`'restart-required'` 只**警告**、其它视为失败。

**删除**（`core.js:491-513`）：`pm.removeBundle` + `pruneStaleLink`（删 profile 里 `node_modules/@local/agent-preset-<id>` 悬空链接，`core.js:277-284`）+ 删自身目录。

**命名纪律**：`ID_RE = /^[a-z][a-z0-9-]{1,39}$/`（`core.js:6`），`RESERVED_IDS = {standard, ptc, minimal, cordis}`（`core.js:5`），`pathFor()` 防目录穿越（`core.js:13-18`）。

**README 的自述**（`README.md:18`）："每个保存的 Agent 作为真实的 `@deepseek-ai/dsh-agent-preset` bundle 安装"；`README.md:181`："Created agents are installed as bundles under `@local/agent-preset-<id>`, not `@local/dsh-agent-manager` itself"。

**它确实没动 `cordis.patch.yml`**：全仓 `Select-String "dsh-agent-preset"` 命中 `plugins/*/cordis.patch.yml` 的只有 `plugins/dsh-expert-orchestrator/cordis.patch.yml:67` 一处（C 仓库其它插件都没声明预设）；agent-manager 自己的 `cordis.patch.yml` 只有 3 行，插的是插件本体 `dsh-agent-manager`（`plugins/vyra-agent-manager/cordis.patch.yml:1-3`）。

### 对新插件的含义

- **可以复用产物，但只能"半复用"**：
  - ✅ 能读 `agent.json`（干净、有完整语义字段，比解析 YAML 强得多）→ 适合做"导入/迁移/克隆"。
  - ✅ 能吃下整个目录当 bundle 再 `installBundle` → 适合做"预设仓库/同步"。
  - ❌ **不能**就地改别人的 bundle：`core.js:472-477` 明确先查 `removable`，不可移除就整单拒绝；且 agent-manager 自己也把 `agent.json` 当作唯一编辑源，外部写入会被下次 save 覆盖。
- **若要"新插件产出的预设被 agent-manager 编辑"**，必须同时满足：目录在 `presetsRoot()` 下、有 `agent.json`、bundle 名是 `@local/agent-preset-<id>`、id 符合 `ID_RE`。否则它会把你的预设归到 `system` 分支（`core.js:327-333`）当只读展示。
- **反过来更划算**：新插件自己做声明式或运行时注册，在 UI 里**只读地**消费 agent-manager 的 `agent.json` 做"从现有 Agent 派生"，而不是改它的目录。

---

## 2. 预设的能力面怎么表达

### 结论

- **`PresetDefinition` = 一条 `@deepseek-ai/dsh-agent-preset` 行的 `config`**：`{ id, name, description, order, plugins: Row[] }`。**没有** `tools` / `skills` / `systemPrompt` 字段 —— 这三样全部下放到 `plugins` 行里。
- **`plugins` 里一行 = 一个 Cordis 插件或一个 `cordis:group` 组的挂载**，字段为 `{ id, name, config?, group?, isolate?, disabled? }`。`name` 是包名或文件 URL（相对行可解析）。
- **`persona` 行（`@deepseek-ai/dsh-persona`）承载"身份提示词"**：`config.prefix`（前置，替换默认人设）与 `config.suffix`。
- **可以只写 persona，别的行都不给**：`buildRows` 里 persona 行**无条件**是第 0 行（`core.js:399`），能力行只在 `capabilities` 命中时才追加（`core.js:402-410`，空数组 → 一行不加）。`tool-policy` 行也要条件才加（`core.js:411`）。所以 `capabilities: []` 的产物就是 **persona + 2 条 baseline**（指令 + 时间上下文 + 压缩组，见 `core.js:125-136, 400-401`），能力面接近"只能对话"。

### 证据

**`PresetDefinition` 的真实形状**（三处一致）：

- 声明式（agent-manager 生成）：`core.js:435-440`
  ```js
  { insert: [{ id: `preset-${spec.id}`, name: '@deepseek-ai/dsh-agent-preset',
      config: { id, name, description, order: 100, plugins: buildRows(spec, env) } }] }
  ```
- 声明式（手写 patch，C 仓库）：`plugins/dsh-expert-orchestrator/cordis.patch.yml:66-74`，同样的 `id/name/description/order/plugins` 键；`plugins/dsh-expert-orchestrator/cordis.patch.yml:4-9` 的注释直说"自 DSH 0.1.7-alpha 起，agent preset 就是 bundle patch 携带的声明行；旧的 `~/.dsh/.agent-presets/<id>/` 目录再没有任何东西读"。
- 运行时（`register(definition)`）：`plugins/dsh-expert-orchestrator/lib/summon-preset.js:168-177` 返回 `{ id, name, description, plugins: [...] }`，注释 `:153-155` 明写"registry.register 直收的形状：`{id, plugins}`，与 cordis.patch.yml preset 行 config 同构"。

**"一行 = 一个挂载"**：`plugins/vyra-studymate/preset/qa/agent.cordis.yml:1-16` 的头注释把这条讲得最直白：

> "**这条预设的 plugins 行就是它的工具面与身份**（`PresetDefinition` 没有 tools / skills / systemPrompt 字段）。只有四行：persona / skill-filesystem / tool-skill / studymate-qa-tools … **没有** bash / pwsh / 文件读写 / 搜索 / jobs / 子 agent / workflow / web / plan / todo / 任务 / 实验 / goal / ask-user / present / compaction——**删行才是配置层的保证，不是提示词祈祷**。"

**`persona` 行承载什么**：

- 写法 A（`prefix`，替换人设）：`core.js:399` `{ id:'persona', name:'@deepseek-ai/dsh-persona', config:{ prefix: spec.systemPrompt + hint + teamHint } }`；`plugins/vyra-agent-manager/README.md:184`："`systemPrompt` replaces the default persona; double braces `{{ }}` are forbidden"。
- 写法 B（`prefix` + `suffix:''`）：`plugins/vyra-studymate/preset/qa/agent.cordis.yml:22-29`、`preset/learning/agent.cordis.yml:22-31`、`plugins/dsh-expert-orchestrator/cordis.patch.yml:75-78`。
- 语义（"shadow 部署默认人设"）来自 `plugins/dsh-expert-orchestrator/lib/summon-preset.js:22-26` 引宿主文档："Mounted inside an agent preset it shadows the deployment persona for that one session"。
- 提示词变量：`{{model}}` 可用（`learning/agent.cordis.yml:20-21`、`expert-orchestrator/agent.cordis.yml:77`），`{{cwd}}` **不是**注册变量（`expert-orchestrator/agent.cordis.yml:57-58`）。agent-manager 因此正则禁 `{{`/`}}`（`core.js:363`）。

**能不能只写 persona**：能。最小实例见 `core.js:392-415` `buildRows`；`plugins/vyra-agent-manager/README.md:65-82` 的能力表也说明"不在能力表里的行不会出现"。留空的后果：`client.js:873` 用 `t('card.chatOnly')`（"仅对话，无工具"）标注这种卡片。

### 对新插件的含义

- **把"能力面"从预设里剥离**：预设只该声明"挂哪些行"；"这套行代表什么能力"应像 agent-manager 那样做成**可读的能力目录**（`core.js:25-123` `capabilityDefs`），并且**可用性要对着运行时核**（`core.js:153-164` `liveModules()` 读 `agentPresets.compositionInventory()` 与 `standard` 预设比对，`core.js:214-219` 据此标 `available`）。
- **`skills` 与 `team` 不是一等字段**：agent-manager 只是把技能名拼成 persona 末尾的一句话提示（`core.js:395-398`），把团队写成 `allowedAgentPresets`（`core.js:404-408`）。要真正"预装技能"，正确的行是 `@deepseek-ai/dsh-skill-filesystem` + `customSkillDirs`（`preset/qa/agent.cordis.yml:31-36`，且**必须绝对路径**，理由见该文件 `:18-20`）。
- **一行加错 = 整条预设 broken**：`preset/learning/agent.cordis.yml:107-108`、`:205-207` 反复强调"`dsh-agent-presets` 把『有一行起不来』判成整条预设 broken"。新插件如果往别人的预设里加行，必须自己保证该行在当前宿主可解析。

---

## 3. 运行时注册 vs 声明式注册

### 结论

**"未找到证据"的部分**：本仓库**没有**任何代码证明"`ctx.agentPresets.register()` 注册后**立刻出现在预设列表 UI**"（没有对 `agentPresets.list()` 返回新 id 的断言、也没有相关测试）。

**"找到证据"的部分**：

1. ✅ **`register()` 存在，且返回 disposer**。两处生产代码在用：
   - `plugins/vyra-studymate/bin/dsh-plugin.ts:66, 74, 84-89`（原生安装路径注册两条预设）。
   - `plugins/dsh-expert-orchestrator/lib/summon-preset.js:327`（per-summon 动态注册），并在 `:335-349` 用 `registry.resolve(id)` **回读**、把 `broken` 当成 fail-fast。
2. ✅ **注册出来的预设能被"新会话"立即选中**：`vyra-studymate/lib/ask/session.ts:301` `await presets.resolve('qa')` → `:318` `acquireScope(presetId)` → `:327-335` `agents.create({ meta:{cwd, agentPreset: presetId}, setup: ctx => mountPreset(ctx, presetId) })`。这是**运行时读注册表 → 建会话**，且注释 `:8-9` 说明"顺序照宿主的 `createWebhookSession`——`@deepseek-ai/dsh-webhook` 里唯一一份完整的程序化建会话范例"。
3. ✅ **`register` 是可选的、缺了不能硬要求**：`summon-preset.js:276-278` 明写"不把 `agentPresets` 加进插件 inject 声明——cordis inject 是硬依赖，缺任一声明项即 INACTIVE 拒载"，改用 `ctx.get('agentPresets')`（`:279-291`）。

### revision 钉住窗口（`acquireScope`）是什么意思

`vyra-studymate/lib/ask/session.ts:14-15`：

> "`agentPresets.resolve('qa')` → `acquireScope(preset.id)`（把预设 **revision 钉到创建窗口**结束，用完就还——照 webhook 的 `using`/`__addDisposableResource`）"

拆开讲：

- 预设注册表有 **revision**（版本号）。一次注册/注销会推进 revision。
- `resolve(id)` 解析出当前版本的定义（`session.ts:301-302`，返回的 `preset.id` 再规范化一次）。
- `acquireScope(id)` **租用**一次该 revision 的作用域：租用期间宿主不会把这个 revision 卸下，于是你拿着 `resolution` 去建会话时，会话挂载的行组合与 `resolve` 那一刻**一致**。
- 租约对象是 `AsyncDisposable`（`session.ts:257-269` `releaseScope`，优先 `Symbol.asyncDispose`，回退 `dispose`），创建完**立即归还**（`session.ts:338-342` 的 `finally`）。
- 租不到**不是致命**（`session.ts:319-322`）："租不到 revision 不是致命：创建窗口里预设照样解析得动（webhook 也只是『冷读』用）"。
- 另一个用法：`dsh-workflow-lite/lib/index.mjs:14056` 在**没有具体会话**时用 `acquireScope()`（不带 id）租默认作用域，用 `lease.key` 去 `prompt.assemble`（`:14061-14066`）。

> 这条机制在 DS Bot 里被**反向利用**：`ds-bot/src/host/roster.js:218-241` `presetFits(id)` —— `acquireScope(id)` → `systemPrompt.assemble({scope: lease.key})` → 检查 section 里有没有 `'bot-identity'`；没有就判 "DS Bot needs the Bot's own prompt, which this preset replaces"，**拒绝把这条预设给 Bot 用**。同理 `ds-bot/src/host/roster.js:246-272` 的 `effectivePreset`。

### 证据补充：运行时的三个硬边界

- **同名幂等**：重复注册抛 `Duplicate agent preset`（`summon-preset.js:331-334` 用消息匹配来做"复用"分支）。
- **broken 会驻留**：`summon-preset.js:342-347` 警告 broken 定义会留在 registry，同内容键后续召唤会持续 fail-fast，需要热重载/重启清理。
- **注销的粒度**：`register` 的 disposer 可按引用计数归还（`summon-preset.js:231-257` `releaseSummonPreset`），说明运行时注册的定义**可以随时消失** —— 这正是运行时路径"不能当持久预设"的关键。

### 对新插件的含义

- 想要"**持久、能被所有入口（新会话 picker / DS Bot / subagent）看见**"：走**声明式**（路径②），别赌运行时。
- 想要"**per-run / per-call 的临时身份与工具面**"：运行时注册最合适——expert-orchestrator 就是范例，并且它给出了完整的生命周期纪律（内容 hash 去重、引用计数、`ctx.effect` 兜底注销、`resolve().broken` fail-fast）。
- 需要"**等某个预设就绪再建会话**"：照抄 `resolve → acquireScope → agents.create(setup:mount) → releaseScope` 五步（`session.ts:293-342`），别忘了 `setup` 里 `mount` 必须**先于**其它 scoped 注册（`session.ts:333`）。

---

## 4. DS Bot 官方对"第三方在其上扩展"的边界

### 结论

- DS Bot 官方给出了一条**明确的降级决策树**（由简到繁）；"改 ds-bot 核心"是**最后手段**，且需用户显式确认。
- **有对外服务/API**：① Cordis 服务 `dsBotPlugins` / `dsBotBrowser`（第三方 DSH 插件 `inject` 后可用）；② 公开 SDK 子路径 `ds-bot/plugin-sdk`、`ds-bot/browser-provider`；③ HTTP 外部 API `/v1/*`（按 token scope 授权）。
- **不能**注册一个"看起来是 Bot、但不是 DS Bot 的 Bot"：
  - 没有"Bot 类型/适配器"扩展点；Bot 由 `roster.js` 的 `createBot` 统一创建，且 `BOT_FIELDS` 白名单只有 `name/role/instructions/color/avatar/model/effort`（`ds-bot/src/host/api/routes.js:19`）——**连 `agentPreset` 都不在 API 可写字段里**。
  - 插件被硬性要求"不许冒充"：不得使用保留 id（`plugin id 'bot'`、路由前缀 `local-*` / `local-acp-*`、`CONNECTOR_IDS`）。
  - 反过来，**插件也别指望把自己的预设塞给 Bot**：`roster.js:218-241` 要求预设必须保留 `bot-identity` section。

### 证据

**A. 决策树**（`ds-bot-plugin-dev/SKILL.md:10-23`），按优先级：

1. **Live Team Capability**（`save_capability` + `attach_capability`，`kind: 'skill' | 'mcp' | 'pack'`）——"默认首选，零重启、随升级干净存活"。
2. **Team Connector**（`list_connectors` / `request_connector`，OAuth/API key/keyless，走 loopback gateway）。
3. **Custom Local Agent CLI**（`local-acp-<id>`，`Settings → Models → Local agents`，经 `LoopbackMcp` / `mcp-stdio.js` 拿到 DS Bot 的团队工具）。
4. **Standalone DSH Plugin 或改 core `ds-bot`** —— "**last resort**"，"Required only for new DSH kernel/Cordis services, client UI views, HTTP endpoints (`/api/bot`), or IM platform adapters"，"**Always obtain explicit user confirmation first**"。

**B. 护栏**（`SKILL.md:25-32`）：

- 独立 DSH 插件 **必须**在 `peerDependencies` 声明 `"@deepseek-ai/*": "*"`（`SKILL.md:31`，细则 `references/dsh-plugins-and-connectors.md:62`："打包重复的 `@deepseek-ai/*` 会破坏 Cordis context/singleton"）。
- "respect `sessionId !== botId`"、**"never claim `id: bot`, `local-*`, or `local-acp-*`"**、**"never edit live `cordis.patch.yml`, `package.json`, or `bot/state.json`"**（`SKILL.md:31`，`references/dsh-plugins-and-connectors.md:93-95`）。
- Bot 写的脚本/本地 MCP 一律放 `<workspace>/plugins/<name>`，**绝不**放 `<DSH_HOME>` 或 `bot/`（`SKILL.md:29`）。

**C. 对外暴露的服务与 API**：

1. **Cordis 服务**：`ds-bot/src/host/plugins/index.js:3085-3105` —— "Provide real Cordis services so third-party DSH plugins can inject `dsBotPlugins` / `dsBotBrowser`"，`ctx.provide('dsBotPlugins', …)` / `ctx.provide('dsBotBrowser', …)`。服务面：`registerPlugin/unregisterPlugin/listPlugins/getSlotActive/defineBotPlugin`、`registerProvider/unregisterProvider/listProviders/getActive/defineBrowserProvider`（`:3086-3101`）。
2. **公开 SDK 子路径**：`ds-bot/package.json` 的 `exports` 含 `./plugin-sdk` 与 `./browser-provider`（都指向 `./src/host/plugins/sdk.js`）；`sdk.js:1-3` 自述"Third-party DSH plugins can import these helpers from `ds-bot/plugin-sdk` or `ds-bot/browser-provider` and register via `ctx.dsBotPlugins` / `ctx.dsBotBrowser`"。
   - 注意 `sdk.js:53-59`：原生 `mount()` 只能是 `trusted-worker` 档，声明 confined 档会直接抛错。
3. **HTTP 外部 API `/v1/*`**：`ds-bot/src/host/api/routes.js:1052-1354` `handleV1`。资源：`health`、`capabilities`、`bots`（list/get/create/PATCH/messages GET+POST/memory）、`groups`（+`goal`）、`team/memory`、`runs`（含 `events` SSE、`cancel`、`respond`）、`uploads`、`files`、`events`（`stream` SSE + `ingest`）。
   - 授权按 **scope**：`read` / `message` / `memory:read` / `memory:write` / `event:ingest` / `team:manage` / `card:respond`（`routes.js:374, 404, 432, 488, 535, 566, 624, 748`）。
   - `capabilities()` 的返回里**没有** `presets` 这一项（`routes.js:344-371`）。
4. **节目内 HTTP**：`POST /api/bot`（端点名分派）+ feed。第三方插件可在**同一宿主内**借路由访问而不必自建凭据 —— 本仓库 `plugins/dsh-im/plugin-src/host/ds-bot-client.mjs:22-41` 就是范例：`connection.createSharedFetchHandler('/api').fetch(new Request('http://localhost/api/bot', …), harnessPeer(ctx))`，注释 `:20-21`："Read DS Bot through the current Host's registered route, without a second runtime, credentials, or assumptions about its configured storage directory."

**D. 为什么"伪装成 Bot"走不通**：

- Bot 只有一种构造路径：`ds-bot/src/host/roster.js:433-543` `createBot` / `:546-` `buildBot`，state 结构固定（`roster.js:469-487`）。
- API 写 Bot 的字段白名单是 `BOT_FIELDS`（`routes.js:19`），`createBot`/`updateBot` 走 `safeFields` 强校验（`routes.js:750, 761`）—— 未列字段直接 400。
- Bot 的身份提示词来自 `ds-bot/src/host/prompt.js:87-104` 注册的 `bot-identity` section（order 10300）；**预设若把这个 section 覆盖掉，Bot 选择器就拒收这条预设**（`roster.js:212-241`）。

### 对新插件的含义

- 如果新插件是"**另一个 Bot 产品**"：官方立场是**不要**寄生在 DS Bot 的 Bot 概念上。要么做一个**独立的预设/Agent**（走路径②），要么做**DS Bot 的插件**（`ctx.dsBotPlugins.registerPlugin`），要么做**外部客户端**（`/v1/*` + token scope）。
- 如果只是想"给 DS Bot 加一点能力"：官方**首选**是能力包/连接器（零重启、无 peer 冲突），不是新写一个 bundle。新插件要说服用户"必须走插件层"时，理由只能是：新增 Cordis 服务、客户端 UI、新的 HTTP 端点、IM 平台适配器（`SKILL.md:22`）。
- **`sessionId !== botId`** 这条会被反复踩：本仓库 `dsh-im` 的注释与实现都按 sessionId 走（`ds-bot-client.mjs:56-63` 用 `bot.sessionId`）。
- 若新插件要"让 Bot 用我的预设"：必须**保留 `bot-identity` section**（别把 `@deepseek-ai/dsh-persona` 的 prefix 当成唯一身份来源而排掉 Bot 自己的 section），否则 `roster.js` 会拒收，且错误文案很明确（`:228`）。

---

## 5. 工具面收窄：`tool-policy.js`

### 结论

`tool-policy.js` 是**一个"可被预设挂载"的极小 Cordis 插件**（`inject: ['tools']`）。它**不挂**在 `cordis.patch.yml` 上、**不是**全局服务，而是被 **agent-manager 写进生成预设的 `plugins` 行**（`id: 'tool-policy'`，`name: 'dsh-vyra-agent-manager/tool-policy'`）。运行时它调 **`ctx.tools.restrict({ deny: [...] })`**，于是只在该预设作用域内把这些全局工具"藏掉"。

### 证据

**挂在哪**：`core.js:411-413`

```js
if (spec.denyTools.length || spec.denyMcp.length) {
  rows.push({ id: 'tool-policy', name: POLICY_MODULE, config: { deny: spec.denyTools, denyMcp: spec.denyMcp } });
}
```

`POLICY_MODULE = 'dsh-vyra-agent-manager/tool-policy'`（`core.js:7`），对应该包 `exports` 的 `"./tool-policy": "./tool-policy.js"`（`package.json:9`）。

**怎么藏**：`tool-policy.js:1-24`

- `:2` `inject = ['tools']`；`:4` `apply(ctx, config)`。
- `:7` 空名单直接返回（**不调用 restrict**）。
- `:8` MCP 收窄是**前缀匹配**：`mcp__<server>__`（`:8`），因为 MCP 工具是"普通全局工具"，没有单独的服务面可收（`core.js:182` 注释）。
- `:9` 先取 `ctx.tools.definitions()` 的现名集合，`:10` 注释点明原因："`restrict()` throws on unknown names, so only names that exist right now may be passed through"。
- `:16-23` `ctx.effect(() => ctx.tools.restrict({ deny: names }), 'agent-manager.tool-policy')`，`try/catch` 失败只 warn（`:20`），不让整条预设崩。

**同款第二例**（独立实现，可交叉验证语义）：`plugins/dsh-expert-orchestrator/lib/summon-preset-restrict.js:1-43`

- `:1-18` 头注释把语义说全：行插件在 **preset generation scope** 挂载期执行一次 `ctx.tools.restrict(config)`，把收窄"记录到该 generation 的 restriction 层"，绑定到本预设的子代理经 **scope 链（child → generation → root）** 继承，"等价于 ≤alpha.2 直传通道里宿主 `applyChildOverrides` 的 `childCtx.tools.restrict`"。
- `:14-16` 两个硬约束：未知名会让 `restrict` 抛（引用 `dsh-tools lib/index.js:2984`）；**allow/deny 双缺的空过滤器宿主直接 throw**（引用 `dsh-tools lib/index.js:2977`）。
- `:17-18` 必须在 **scoped context** 里调用（引用 `dsh-tools lib/index.js:2974`）。

**更强的替代：组合级省略**。`plugins/dsh-expert-orchestrator/lib/summon-preset.js:16-21` 明说："副本**整体省略 delegation 组**……**组合级省略比 ≤alpha.2 的 restrict deny 更强**：那些工具本就是 generation 层名字，全局视域探测从来探不到、deny 不进去，而组合省略让它们在子代理链上根本不存在"。这与 `preset/qa/agent.cordis.yml:15-16` 的"删行才是配置层的保证"是同一个结论。

### 对新插件的含义

- **首选"不给行"（组合级省略），而不是"给了再 deny"**：deny 只对**全局层**有效，preset 自己挂的行（generation 层）deny 不掉。
- 若必须 deny 全局工具：复制 `tool-policy.js` 的三条纪律 —— ①只传当下存在的名字；②空名单不调 `restrict`；③用 `ctx.effect` 包住以便跟随作用域销毁。
- MCP 工具收窄只能用前缀（`mcp__<server>__`），不能指望按单个 MCP 工具名 deny —— 如果新插件需要细粒度 MCP 收窄，得自己做名字展开。
- `restrict` 抛错会让**整条预设挂载失败**（`summon-preset-restrict.js:20-22`），而 `tool-policy.js:19-22` 选择吞掉。两者是**两种安全姿态**：前者 fail-loud（安全优先），后者 fail-open（可用性优先）。新插件要明确选一个，并在 UI 上如实显示。

---

## 6. UI 做法对比：agent-manager 的 client

### 结论

- **插槽**：两处 —— `sidebar.panellist`（侧栏图标，`order: 5`）与 `main`（主区域面板，`key: 'agent-manager'`）。
- **数据方式**：**单一 POST RPC**（`/api/agent-manager/rpc`）+ 一次性 `load()`；**没有轮询、没有 WS/SSE 订阅、没有服务端推送**。刷新靠：① 自己操作后 `await load()`；② 窗口重新聚焦时 `load()`。
- **显著不足**（决定新插件要不要重画）：
  1. **手写 YAML 解析器**读系统预设（`parseEntryYaml`，60+ 行），只为在详情页显示系统预设的 persona 与模块；且"能力"是**猜出来的**（模块名做子串/集合匹配）。
  2. **没有实时状态**：别的窗口/别的插件改了预设，这个面板不会自己更新；`installed` / `bundle.enabled` / `broken` 都可能过期。
  3. **编辑面写死**：`capabilities` 是一个固定的 12 项闭集（`core.js:28-113`），预设的 `plugins` 行**无法被自由编辑**；能力表外的行（如 `plan-mode`、`tool-subagent-codex`）在 UI 上根本表达不出来。
  4. **无版本/回滚/草稿**：`save` 是"删旧 bundle → 装新 bundle"（`core.js:479-483`），失败即中断；没有 diff、没有历史。
  5. **删除是双击确认**（`client.js:836-837, 884`，3.5s 内再点一次），无 undo。

### 证据

**插槽注册**（`client.js:1431-1446`）：

```js
inject: ['slots', 'locale'],
apply(ctx) {
  ctx.effect(() => ctx.locale.register(NS, { zh: ZH, en: EN }), 'agent-manager: dictionaries');
  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({ name:'sidebar.panellist', id:'agent-manager', order:5, label:() => t('app.title') }, PanelIcon));
  ctx.slots.inject('main', () => ctx.slots.register({
    name:'main', key:'agent-manager',
    inject: () => ({ workspace: () => ctx.get('uiWorkspace') }),   // 懒读，面板可能先挂
  }, props => h(Boundary, {...}, h(AgentManager, props))));
}
```

客户端入口是 `window.__ModuleLoader__.load({ id, factory(require) {...} })`（`client.js:3-5`），`React` 由宿主 `require` 注入。

**RPC**：

- 客户端：`client.js:10-31` —— `fetch('/api/agent-manager/rpc', {method:'POST', body: JSON.stringify({op, ...payload}), cache:'no-store', signal: AbortSignal.timeout(180000)})`，防御性 `response.text()` + `JSON.parse`（应对宿主半启动时返回纯文本 `"unauthorized"`/`"not found"`）。
- 宿主：`index.js:76-91` —— `ctx.inject(['webServer'], owner => owner.effect(() => owner.webServer.register({kind:'exact', path, handler})))`；`index.js:71-75` 的注释解释了为什么必须用 `inject` 而非 `ctx.get`（早 apply 时 `webServer` 还没绑端口，直接 `get` 会永久丢端点）。
- 操作表：`index.js:58-69`（`meta / agents / get / save / delete / preview / stats`）。

**渲染：系统预设 vs 自建预设的卡片差异**（`client.js:834-885` `AgentCard`）：

| 维度 | 系统预设（`item.spec` 为空） | 自建 Agent |
|---|---|---|
| 类型判定 | `const sys = !item.spec`（`:838`） | 有 `spec` |
| 描述 | `item.description \|\| t('card.sysDesc')`（`:842`） | `spec.description` |
| 能力 chip | `item.capabilities`（宿主端**推断**出来的，`core.js:245-251, 327-333`） | `spec.capabilities`（**声明**的） |
| 状态 chip | `card.shipped`（系统内置）或 `card.external`（外部），`broken` 则 error（`:850-851`） | `needsRepair` / `unknown` / `active` / `inactive`（按 `bundle.present` + `installed`，`:852-856`） |
| 额外 chip | 无 | 技能数、团队数、屏蔽工具数、`chatOnly`（`:870-873`） |
| 按钮 | `新建会话` + `查看详情`（`:875-877`） | `新建会话` + `AI 修改` + (`修复安装`) + `详情` + `编辑` + `删除`（`:878-884`） |
| 样式 | `className: 'am-card sys'`（`:858`） | `'am-card'` |

**详情页**统一成一套版式，`detailModel`（`client.js:771-804`）把两类压成同形；系统预设"未声明"的段落显示 `viewer.notDeclared`（`client.js:1130, 1153-1176`），原始 YAML 折叠在末尾（`:1168-1172`）。

**编辑器字段**（`client.js:887-1114`，七个分区 `:950-958`）：概览 / 基本信息（+3 个模板）/ 提示词 / 能力（卡片网格，不可用的置灰 `:1016`）/ 工具（`extraTools` 开关 + MCP 服务开关）/ 技能（药丸多选）/ 团队（成员药丸）。`preview` 走 RPC 拿"将要安装的 rows"（`:960-968`）并以 `<pre>` 展示（`:1113`）。

**"新建会话"不被 RPC 包办**：`client.js:1311-1319` 走宿主的 `uiWorkspace.startSession(undefined, { clearPreviousDraft:false, agentPreset:id })`。这条与 `vyra-studymate/lib/ask/session.ts:4-7` 的记述互相印证——**浏览器侧 `ISessions.create` 会静默丢掉 `agentPreset`**，所以需要"指定预设建会话"的插件必须由 Host 半来做（见 §3）。

**刷新策略**：`client.js:1276-1283` 挂载时 `Promise.all([meta, agents])`；`:1338-1342` 监听 `window` 的 `focus` 重载；`:1331-1335` 只有切到"统计"页才拉 `stats`。全文**没有** `setInterval`、`EventSource`、`WebSocket`。

### 对新插件的含义

- **要复用而不是重画的部分**：卡片/详情/编辑三层信息架构、能力目录 → 行的映射、`preview` 先看 rows 再落盘、双击确认删除、`Boundary` 错误边界（`client.js:812-832`，一个坏预设不拖垮整面板）。
- **必须重画/补的部分**：
  1. **不要再手写 YAML 解析器**。要让系统预设进同一版式，就在**产生它的地方**留下结构化数据（像 agent-manager 自己留 `agent.json`），或直接吃 `agentPresets.inspectCompositions()` 的 `modules`（注意它的元素是 `{moduleName, baseUrl?, useHostBase}` 对象，直接渲染会 React #31 —— `core.js:228-242`、`client.js:743-756` 两处都在为此做归一）。
  2. **要有实时性**：至少事件驱动刷新（本仓库已有 `ctx.connection` / `webServer` / `connection.fetch.register` 两条路由范式，见 `index.js:76-91` 与 `vyra-studymate/lib/ask/session.ts:400-441`）。agent-manager 只能靠"手动 load + 窗口聚焦"是**可感知的产品缺口**。
  3. **开放行编辑**：若新插件要表达 `plan-mode`、`codex provider`、隔离组这类结构，闭集能力表不够用，需要"能力目录 + 高级 YAML/JSON 视图"双层。
  4. **版本与回滚**：现在 save 是"拆了再装"，用户看得到 `restart-required` 却没有任何"回到上一版"的入口。

---

## 7. 三条预设落地路径对比表

> 说明：`restart` 一列依据各路径**代码自身**的返回值/注释，不依据实测。

| 路径 | 谁在用 | 生效时机 | 是否需重启 | 冲突风险 | 适合新插件吗 |
|---|---|---|---|---|---|
| ① **agent-manager 式 bundle**：生成 `@local/agent-preset-<id>` 包目录 → `pluginManager.installBundle` | 只用 `plugins/vyra-agent-manager`（`core.js:424-489`） | **install 时**；`application` 为 `'applied'` 则本进程生效，否则返回 `'restart-required'` 并把"需要重启"塞进 warnings（`core.js:484-487`） | **可能**（取决于 install 结果） | **中**：每个预设一个独立包，命名靠 `@local/agent-preset-` 前缀避让（`core.js:11`）；但**目录 + bundle 记录两份状态**会漂移——这正是 `bundle.present === false` 的"需修复"态（`core.js:316-323`、`client.js:849-853`）与 `pruneStaleLink`（`core.js:277-284`）存在的原因 | **谨慎**。适合"批量生成大量预设、且每个都要能被 DSH 当成独立包管理/启用停用"；不适合只想加 1-2 条固定预设的插件（多出一个包、多一次 install、多一层漂移） |
| ② **声明式 `cordis.patch.yml` 插入**：在 bundle patch 里写一条 `id: preset-<id>, name: '@deepseek-ai/dsh-agent-preset'` | `plugins/dsh-expert-orchestrator`（`cordis.patch.yml:66-74`）、`plugins/vyra-studymate`（`lib/preset.ts:28-30, 640-669`） | **宿主加载该 patch 时**（`installPreset` 写入 profile，`preset.ts:663-669`；或原生 bundle 启动时注册，见③） | **是**（patch 变更随 bundle 重装/宿主重启生效） | **低-中**：id 要全局唯一（拆两条预设就两条行，`preset.ts:53-56` `presetEntryId`）；agent-manager 用的是 `preset-<id>`（`core.js:437`），expert 用 `preset-expert-orchestrator`（`cordis.patch.yml:66`），**只要 `config.id` 不撞即可**。真正的坑是**行可解析性**：一行起不来 → 整条预设 broken（`preset/learning/agent.cordis.yml:107-108`），所以 official 做法是配 `disabled: !!js <探测表达式>`（`preset.ts:62-65`、`learning/agent.cordis.yml:208-214`） | ✅ **推荐为主路径**。持久、能被所有入口（session picker / subagent / DS Bot 名单）看见、无需运行时生命周期管理 |
| ③ **运行时 `ctx.agentPresets.register(definition)`** | `plugins/vyra-studymate`（原生安装，`bin/dsh-plugin.ts:66, 74, 84-89`）、`plugins/dsh-expert-orchestrator`（per-summon，`lib/summon-preset.js:327`） | **调用即生效**；调用方随后用 `registry.resolve(id)` 回读（`summon-preset.js:335-349`）、`presets.mount(agentCtx, id)`（`session.ts:334`）或 `agents.create({meta:{agentPreset}})`（`session.ts:327-335`）即选中 | **否** | **中-高**：重复 id 抛 `Duplicate agent preset`（`summon-preset.js:331`）；broken 定义会**驻留注册表**（`summon-preset.js:342-347`）；进程重启后**全部消失**（`summon-preset.js:46-47`："跨重启本就随 registry 内存态消失"）；需要引用计数 + `ctx.effect` 兜底注销（`summon-preset.js:231-257, 358-364`） | ✅ **只适合"临时/程序化"用途**：per-run 身份、per-召喚工具面、"程序化建一条会话"。**不适合**当"用户可在列表里长期选择的预设" |

### 关于路径③的两个诚实声明

- **能运行时注册**：证据充分（§3）。
- **能"立即被新会话选中"**：有证据，但形式是**调用方自己拿着 id 去建会话**（`resolve` + `mount`/`meta.agentPreset`），**不是**"UI 列表里自动出现一个新选项"。**"注册后立刻出现在预设选择列表 UI"——本仓库未找到证据。** 相反，有证据表明列表来自另一条通道：`ds-bot/src/host/engine-settings.js:913` 的 `presets.compositionInventory()` 与 `:645-647` 的 `remoteExportList()` / `list()`，以及 `ds-bot/src/host/roster.js:197` 的 `presets.list()` —— 这些是否会把运行时注册的定义一并列出，**本仓库没有代码或测试能证明**，请勿假设。

### 选型建议（给新插件）

1. **默认走 ②**：在你的 bundle patch 里加一条 `preset-<your-id>` 行，配 `disabled: !!js <可解析性探测>`，并像 `preset.ts:32-34` 那样**自校验拼出来的补丁能解析**。
2. **需要"由用户数据驱动的一批预设"时叠 ①**：但要做成"**单一事实源 + 幂等 install**"，并且**自己维护 bundle 记录与目录的一致性检查**（agent-manager 用 `bundle.present` 三态 = `true/false/null`，`null` 明确表示"读不到列表，不能做决定"，`core.js:259-267, 319-322` —— 这个三态设计值得照抄）。
3. **只在"per-run/per-call"场景用 ③**，并照 `summon-preset.js` 的生命周期纪律实现：内容 hash 去重 → `register` → `resolve` 查 `broken` → 引用计数 → 归零 `unregister` → `ctx.effect` 兜底。
4. **无论走哪条**：都不要把 `agentPresets` 放进顶层 `export const inject`（`summon-preset.js:276-278` 的硬依赖会让插件在老宿主整体拒载）；用 `ctx.get('agentPresets')` 并做 `typeof register === 'function'` 判断。

---

## 附录：本次分析用到的关键文件清单

**A. `plugins/vyra-agent-manager/`**
`index.js`（入口、路由、技能）、`core.js`（CRUD、能力目录、bundle 生成/安装）、`tool.js`（`agent_manager` 工具）、`tool-policy.js`（工具收窄行）、`cordis.patch.yml`（仅一行，注册插件本体）、`package.json`（exports / dsh 元数据）、`README.md`、`client.js`（面板、卡片、编辑器、详情、RPC）。

**B. `~/.dsh/profiles/desktop/node_modules/ds-bot/src/host/skills/`**
`ds-bot-plugin-dev/SKILL.md`、`ds-bot-plugin-dev/references/{capabilities-and-mcp,dsh-plugins-and-connectors,local-agents-and-core}.md`、`ds-bot-maintenance/SKILL.md`、`ds-bot-maintenance/references/{deployment-paths,online-inspection,upgrades-and-recovery}.md`。
交叉验证读到的 DS Bot 实现：`src/host/plugins/sdk.js`、`src/host/plugins/index.js:2986-3134`、`src/host/roster.js:184-345`、`src/host/prompt.js:55-105`、`src/host/api/routes.js:330-1355`、`src/host/engine-settings.js:640-1000`、`package.json`（exports / peerDependencies / version 0.4.3）。

**C. 预设样例**
`plugins/vyra-studymate/preset/{learning,qa}/{agent.cordis.yml,preset.yml}`、`plugins/vyra-studymate/lib/preset.ts`、`plugins/vyra-studymate/bin/dsh-plugin.ts`、`plugins/vyra-studymate/lib/ask/session.ts`、`plugins/vyra-studymate/lib/tools/{qa-preset,learning-preset}.ts`、
`plugins/dsh-expert-orchestrator/{agent.cordis.yml,preset.yml,cordis.patch.yml}`、`plugins/dsh-expert-orchestrator/lib/{summon-preset.js,summon-preset-restrict.js}`、
旁证：`plugins/dsh-workflow-lite/lib/index.mjs:14030-14068`、`plugins/dsh-im/plugin-src/host/ds-bot-client.mjs:20-41`。

**未覆盖项（如实声明）**
- 未对任何路径做实际运行时验证（本任务为只读考古，不含启动/安装/重启）。
- `~/.dsh/agent-manager/presets/` 下若当前存在实例，本报告未逐一枚举其内容（结论全部来自生成代码）。
- DSH 宿主侧 `agentPresets` 服务的实现（`@deepseek-ai/dsh-agent-preset-registry`）不在本次允许的文范围内，凡涉及它内部行为的判断均已在正文标注为"引用他处注释/引用"。
