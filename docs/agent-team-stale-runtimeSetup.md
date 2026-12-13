# 团队成员的 `failedTools` 是陈旧快照，不是当前故障

2026-12-07 排查记录。起因：按 pilot 技能文档实跑时，`team.snapshot` 里看到
架构师成员带着

```json
"failedTools": [
  {"name":"read","reason":"no-definition"}, {"name":"write",...}, ... 共 9 个
],
"degraded": ["capability-tools"]
```

看起来像"成员没有文件工具，团队是废的"。

## 结论：代码是对的，那是历史遗留记录

**① 传递路径完整**

- `lib/members/materialize.js` 的 `definitionOptions(rt, agent, scope)` 接收 scope，
  并把它传给 `schemas(scope)` 与 `resolveTool(name, scope)`；
- `lib/members/capabilities.js` 用 `tools.schemas(scope)` 而不是无参版本。

修复提交于 **12-05 14:34**（`1985f1be`），出问题的桌面版实例 **12-07 13:25** 启动，
所以运行的就是修复后的代码。

**② `runtimeSetup` 是物化时的落盘快照**

它记录"那一次物化的结果"，不随代码更新而重算。成员复用旧会话时，
**当年的失败记录会一直留在名册里**，而 `needsRematerialize()` 只在
`personaHash` / `capabilityIds` 变化时才触发重建——失败本身不是重建理由。

**③ 重新物化即恢复**

对架构师派一条需要 `read` 的活，它重建了会话（`mx8kpjad` → `mxcua75u`）后：

```json
"failedTools": [],
"degraded": [],
"skippedTools": [
  {"name":"read","reason":"already-registered"}, … 共 9 个
]
```

`already-registered` 是关键：这次工具**全都找到了**，只是发现已存在而跳过注册。

**④ 它真的能读文件**

> read 可用。…/package.json 前 5 行：
> 1: {
> 2:   "name": "dsh-vyra-plugins",
> 3:   "version": "0.1.0",
> 4:   "private": true,
> 5:   "type": "module",
> （文件共 36 行）

逐字核对过源文件，前 5 行与总行数（36）完全一致。

## 留下的使用陷阱（未修，需要时再做）

`team.snapshot` 会把**陈旧记录当成当前状态**报出来，没有标注它有多老。
人（和 Agent）看到 `failedTools: 9` 会判断"团队现在坏了"，而实际重建一次就好。

**建议的改法**：给 `runtimeSetup` 增加 `materializedAt` 时间戳并在快照里暴露，
让调用方（以及面板）能说"这条会话建于 X，建议重建"。

没有直接改的原因：`plugins/dsh-vyra-agent-team/` 当时有大量未提交改动
（属于其它正在进行的工作），在这个状态上叠加修改容易冲突。等那边落定再做。

## 排查方法（可复用）

想区分"陈旧记录"与"当前故障"：

```sh
# 读名册里的落盘快照，看是不是只有已物化过的成员才有 failedTools
node -e "const fs=require('fs');const p=process.env.DSH_HOME+'/agent-team/teams';
for(const n of fs.readdirSync(p).filter(x=>x.endsWith('.json'))){
  const t=JSON.parse(fs.readFileSync(p+'/'+n,'utf8'));
  if(t.id!=='<teamId>') continue;
  for(const a of Object.values(t.agents||{}))
    console.log(a.name, '| session:', !!a.sessionId,
      '| failedTools:', (a.runtimeSetup?.failedTools||[]).length);
}"
```

`runtimeSetup: null` 的成员是**从没物化过**，不是"工具坏了"。
只有 `sessionId` 有值且 `failedTools` 非空的，才是那条会话当年的记录。

然后派一条真活让它重建，再读一次 `runtimeSetup` —— 若变空且
`skippedTools` 全是 `already-registered`，就证明代码没问题。