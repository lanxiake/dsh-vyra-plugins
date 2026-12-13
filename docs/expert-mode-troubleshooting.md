# 专家模式（Agent Team）为什么用不起来 —— 三个独立故障的排查记录

> 日期：2026-12-09 ｜ 症状："我在会话中想要用 AGENT 团队完成任务，上面的对话，似乎是不行的"
> 涉及：`dsh-expert-orchestrator`（专家召唤）、`@nanmicoder/dsh-agent-teams`（AgentTeams 服务）

用户的主观感受是"AGENT 团队不能用"。实际拆开是**三个互不相干**的故障，
而且每一个的表象都把排查引向错误方向。这份记录的目的是让下一个遇到的人
不用再走一遍。

---

## 故障一：`list_experts` 报"合并花名册不可用"

```
Error: 合并花名册不可用（expert-sources/merged/roster.json 缺失）——请先在设置页完成来源下载并重启
```

### 这条提示是误导

它让用户去"设置页下载来源再重启"。但真相是：**下载来源并不能解决**，
只是下载来源这个动作会顺带把 `sources.json` 写出来，从而**凑巧**触发了下面
那个本该早就跑过的重建。用户看到"下载完就好了"，于是把它归因为"没下载"。

只要不装任何来源（bundled-core 之外一个都不要），这个错误就永远修不好。

### 根因 A：首次安装从不重建

`lib/index.js` 的 `apply()` 里：

```js
const migration = migrateLegacyExperts(dst, { log })
if (migration.registered || existsSync(sourcesJsonPath(dst))) {
  rebuildMergedView(dst, { log })
}
```

全新安装时：没有 legacy 专家可迁移（`registered === false`）、`sources.json`
还没被写过（`!existsSync`）——**两个条件同时为假**，重建一次都不跑。

而 `merged/` 是 roster 的**唯一产地**。core 专家此时已经被部署到
`skills/expert-orchestration/experts/`（11 个文件都在），但没经过这次重建就
进不了花名册，于是 `loadRoster()` 返回 `null`，工具直接报错。

### 根因 B：hash 短路会永久卡死（比 A 更严重）

```js
const want = typeof opts.force === 'boolean' ? opts.force : state.mergedStateHash !== mergedStateHash(dst)
if (!want) return { skipped: true }
```

`mergedStateHash(dst)` 只对**输入**做哈希：core 文件内容 + 每个来源的 manifest
+ 禁用表 + 自定义专家。它**从不检查 `merged/` 自己还在不在**。

于是一旦出现"hash 已持久化、派生目录却没了"的组合，等式恒成立、`want` 恒为
false，**再也不会重建**。这个组合不是假想：

- 中断的 `apply()`（rebuild 前半段 `rmSync` 掉了目录，后半段没写完）
- 任何清理动作删掉了 `merged/`
- 我在复现时手动删一次就成功造出来了

实测：目录删掉后连跑两次 `rebuildMergedView`，两次都返回 `{skipped:true}`，
`roster.json` 始终不存在。**用户重启多少次都没用。**

### 修法

两处都改（`lib/index.js`）：

1. `rebuildMergedView` 把"roster.json 缺失"并入判据：
   ```js
   const rosterMissing = !existsSync(join(mergedDirOf(dst), 'roster.json'))
   const want = rosterMissing || (typeof opts.force === 'boolean' ? opts.force : state.mergedStateHash !== mergedStateHash(dst))
   ```
   `rebuildMergedView` 自带 hash 短路，内容没变时仍然 `{skipped:true}`，重复调用无代价。

2. `apply()` 的触发条件补上"名单不存在就必须建"：
   ```js
   if (migration.registered || existsSync(sourcesJsonPath(dst)) || !existsSync(join(mergedDirOf(dst), 'roster.json'))) {
   ```

### 验证

```
rebuildMergedView(dst, { force: true }) → {"skipped":false,"fileCount":11,"conflicts":0}
loadRoster(dst) → OK，11 位可召唤候选
```

---

## 故障二：`summon_expert` 永远报 invalid output

```
tool "summon_expert" returned invalid output:
"value.stopReason" is not a declared property (additionalProperties: false)
```

### 这个故障最有欺骗性

**专家每次都跑完了、答案也对**。用户看到的是"专家用不了"，实际上是
"专家干完活，回包在最后一步被自己的 schema 拒收"。

`lib/tools.js` 里 `runExpert` 的成功路径回传三件东西：

```js
return { expert: expert.name ?? query, answer: text, stopReason: result?.stopReason ?? null }
```

但工具的输出 schema 是：

```js
output: {
  schema: {
    type: 'object',
    additionalProperties: false,          // ← 只允许声明的键
    properties: { expert: {...}, answer: {...} },   // ← 没有 stopReason
  },
}
```

`additionalProperties: false` + 未声明的 `stopReason` = 整次调用判失败。

### 为什么 `summon_experts`（复数）不受影响

它的 schema 是 `results: { type: 'array', items: { type: 'json' } }` ——
`type: 'json'` 不校验内部字段，所以同样的 `stopReason` 塞进去没事。

**这一个差异解释了"为什么只有单个召唤会坏"，也是定位过程中最有用的线索。**

### 修法

`lib/tools.js` 的 schema 补声明（不能写成 required —— 拿不到时上游给的是 `null`）：

```js
properties: {
  expert: { type: 'string', required: true },
  answer: { type: 'string', required: true },
  stopReason: { type: 'string' },
}
```

---

## 故障三：`tool-agent-team` 一直 pending，等 `agentTeams` 服务

这个**与上面两个无关**，是另一套实现。

- `tool-agent-team` 这个工具在整个 `dsh-vyra-plugins` 仓库里**搜不到**，
  它来自用户那个会话装的另一个插件。
- 它依赖 `agentTeams` 服务，而该服务由 `@nanmicoder/dsh-agent-teams`
  （插件 id `agent-teams`）提供 —— 见该插件 `lib/index.js:41`：

  ```js
  export const name = 'agent-teams'
  export const inject = ['tools', 'llm', 'subagents', 'systemPrompt', 'agents']
  ```

- 当前 profile 的 bundles **没有它**：

  ```json
  "bundles": ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-web-app",
              "dsh-vyra-dsh-pilot", "dsh-vyra-dsh-console", "dsh-vyra-agent-team"]
  ```

所以服务永远注册不上，那个工具就一直 pending。

→ 要解就把 `@nanmicoder/dsh-agent-teams` 装进当前 profile。
  注意它和 `dsh-vyra-agent-team` 是**两套不同的团队实现**，别混。

---

## 第四个坑（不是 bug，是操作纪律）：改了代码但跑的是另一份

排查中最浪费时间的一步：我改完文件、验证脚本也 Done，行为却一点没变。
因为宿主加载的是 **profile 里装的 registry 版本**，不是我改的工作区那份：

```
宿主实际加载： ~/.dsh/profiles/desktop/node_modules/dsh-expert-orchestrator
               = registry 2.14.2（11/18 的文件）
我改的：       plugins/dsh-expert-orchestrator = 2.14.3（12/09 15:15）
```

而且**顺序很重要**：链接必须在重启**之前**建立。我那次先重启（15:20:50）
再建链接（15:22:51），等于白重启一次。

### 正确顺序

1. 改工作区代码
2. 把 profile 依赖改成 `link:` 指过去
   ```json
   "dsh-expert-orchestrator": "link:C:/.../plugins/dsh-expert-orchestrator"
   ```
3. 跑该 profile 自己的 pnpm 让它落到 `node_modules`：
   ```
   node <runtime>/pnpm/bin/pnpm.mjs install --dir ~/.dsh/profiles/desktop
   ```
4. **再重启宿主**
5. 跑 `scripts/verify-expert-fixes.mjs` 确认加载路径下确实是新代码

### 已经做成脚本的部分

`scripts/verify-expert-fixes.mjs` 检查的是**宿主实际加载路径**下的文件，
而不是工作区 —— 因为"工作区改好了"和"宿主跑的是它"是两件事。
它验 7 项：版本、两个修复标志、`apply()` 触发条件、roster 存在、
core 专家数、`mergedStateHash` 同步写入。

---

## 一句话总结

| 故障 | 表象 | 真实原因 |
|---|---|---|
| 一 | "去下载来源再重启" | 首次安装漏重建 + hash 短路让目录一旦丢失就永久卡死 |
| 二 | "专家用不了" | 专家跑完了，回包被自己 schema 的 `additionalProperties:false` 拒收 |
| 三 | "AGENT 团队待处理" | 另一套实现，服务提供者压根没装 |
| 四 | "改了没生效" | 加载的是 profile 里的另一份，且链接晚于重启 |

---

## 测试与验证（2026-12-09 补齐）

这个插件此前**一条测试都没有** —— `package.json` 连 `scripts.test` 都没写，
而且 `files` 里不含 `test`，所以上游注释提到的 `test/tools.selftest.mjs`
在打包时就被丢掉了（源码里注释还在，文件没了）。三个故障全靠真机踩出来。

现在补了两组测试 + 一个运行时校验脚本。

### 单元测试（34 条，`npm test`）

**`test/roster-and-schema.test.mjs`（24 条）** —— 覆盖故障一与故障二。

前两条是这个文件的立身之本，用**真文件系统**（临时目录）而不是 mock，
因为这两条的行为完全取决于"派生目录在不在磁盘上"：

- `★ 全新安装（没有 legacy、没有 sources.json）也会建出 roster`
  —— 直接复现首次安装那个状态，断言 `skipped === false` 且 `loadRoster` 能读到
- `★ 派生目录丢了必须能自愈`
  —— 造出那个致命组合（hash 已写入 + 目录被删），断言会重建。
  **旧代码在这里返回 `{skipped:true}`，然后永远不再重建。**
  注意比内容时要比掉 `generatedAt`，它是每次重建都刷新的时间戳，
  逐字节比会假红（我第一版就写错了）

另外把两条**安全语义**也钉住了，免得以后有人"为了更健壮"改成静默降级：

- `loadSourcesState：状态文件损坏时明确抛错` —— 状态里的 `id` 会变成
  `expert-sources/<id>/` 的路径段，静默降级等于把安全边界放行
- `loadSourcesState：越界 source id 拒绝加载` —— `../escape` 必须被拒

**`test/client-contract.test.mjs`（8 条）** —— 前后端契约。

`lib/client.js` 是宿主 `window.__ModuleLoader__` 加载的 CJS bundle（190 万字符，
无 ESM export），不能 `import` 来跑组件。真正能测、也真正会错的是它发布的
**descriptors 契约**：`EXPERT_SOURCES_DESCRIPTORS` 由 client 导出、
`lib/remote.js` 按同一份实现。

两边漂移的两种表现都测了：

- 前端在调、后端没实现 → 点了没反应
- 后端实现了、前端没声明 → 用户点不到

实测结果：**17 个方法两边完全一致，零缺失**。

还有几条容易忽略的：

- 每个写方法必须带 `expectedRevision`（乐观锁），否则那条路是无锁写。
  `saveExpertProfiles` 是例外 —— 它提交整份 `ExpertProfilesDoc`，
  语义上没有"基于哪一版改"，所以单独列出并要求它确实用整份 doc 提交
- `channel` 由 `vEnum(DOWNLOAD_CHANNELS)` 校验，枚举里必须有 `github` / `cdn`
- bundle 必须保留 `__ModuleLoader__` 包装与 `exports.inject` / `exports.apply`
- **不许有 `console.log`** —— 它会被刷进用户控制台

### 运行时校验（`scripts/verify-expert-fixes.mjs`，7 项）

检查的是**宿主实际加载路径**下的文件（`~/.dsh/profiles/desktop/node_modules/…`），
而不是工作区。因为"工作区改好了"和"宿主跑的是它"是两件事 —— 故障四就栽在这。

### 端到端（真机）

| 检查 | 结果 |
|---|---|
| `list_experts()` | 11 位专家，1 个来源 |
| `summon_expert`（单个） | ✅ 正常返回 `E2E-OK 单召唤` |
| `summon_experts`（3 个并行） | ✅ 三个全部完成 |
| agent-team 单测 | 1925/1925 |
| media-studio 单测 | 320/320 |

`summon_expert` 这条尤其关键：修复前它**每次都报 invalid output**，而专家其实
每次都跑完了。现在能拿到答案，说明"回包不再被自己的 schema 拒收"。

### 顺带修掉的清单遗漏

`package.json` 的 `files` 补上 `test`，`scripts.test` 补上命令。
不补的话，下次发布这两组测试又会被打包丢掉 —— 和上游 `tools.selftest.mjs`
消失是同一个原因。

