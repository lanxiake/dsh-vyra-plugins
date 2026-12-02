# dsh-vyra-workbench

工作台（Workbench）服务的 Host 半边。用户自己的工作台定义存在磁盘上，这个包负责把它们安全地读回来、写下去、回滚。

> 这一版只有**存储层**：路径白名单、`vyra.workbench/1` 校验、原子写、快照与撤销。HTTP 端点、Agent 工具、记录包由后续任务加在同一个包里；`index.js` 目前只是 bundle 的行。

## 存在哪里

```
~/.dsh/workbench-suites/
├── workbenches/<id>.json      # 每个工作台一个文件
├── state.json                 # 当前启用的工作台 + 动作历史
├── history/<id>/              # 快照，每个工作台最多 20 份
└── packages/                  # 记录包（后续任务生成）
```

根目录可用环境变量 `DSH_WORKBENCH_HOME` 覆盖（测试与"数据放别处"都靠它）。目录名沿用 `workbench-suites`，磁盘路径不作为产品名词；产品层与文档一律叫「工作台」。

## 硬规则

| 项 | 规则 |
|---|---|
| 依赖 | 只用 `node:` 内建，`node xx.mjs` 直接可跑，装了插件也没有 `node_modules` |
| id | `^[a-z0-9][a-z0-9-]{1,39}$`；拒绝绝对路径、`..`、空 id |
| 写盘 | 先写同目录 `.tmp` 再 `rename`，崩在半路也只会看到旧文件或新文件 |
| 凭据 | 任何深度上命中 `token` / `apiKey` / `apiToken` / `password` / `secret` / `authorization` / `credentials` 的键**从输出里删掉**，并把 JSON 路径记进 `stripped` 交还调用方 —— 不静默丢，也不落盘（设计 §9） |
| 未知键 | 顶层只认白名单；其余键**静默丢弃**（旧版本不该对每个新字段报警告） |
| 快照 | 每次写盘、删除前自动快照；每台工作台保留最近 20 份 |
| 校验失败 | 返回 `{ ok: false, errors }`，绝不抛错——输入来自用户粘贴的 JSON |
| 撤销 | `undo()` 逐级回退：恢复最近一份快照并把它消耗掉，所以再按一次会退到更早的那一步；撤销本身不产生快照，因此不会在前两个状态之间来回跳 |

## 模块

- `lib/paths.mjs` — `workbenchRoot()`、`workbenchesDir()`、`statePath()`、`historyDir()`、`packagesDir()`、`assertInside(root, target)`
- `lib/schema.mjs` — `validateUserWorkbench(value)`、`isWorkbenchId(id)`、`recordBundleName(id)`
- `lib/store.mjs` — `createStore({ root })`：`list / read / write / remove / state / setState / snapshot / undo / history`，全部同步

`isWorkbenchId` 与 `recordBundleName` 与市场的 `workbench/config.mjs` 是同一条规则的两份实现；两个包运行时互不 import，`test/store.test.mjs` 同时导入两边逐项比对，漂移只会在那里暴露。

## 测试

```bash
node --test 'test/*.test.mjs'
```

## 交流群

有问题、想提功能、或者想看看别人怎么用，欢迎加 QQ 群（群号 1121362543）。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/qq-group.png" />
  <img alt="QQ 交流群二维码，群号 1121362543" src="./assets/qq-group.png" width="220" />
</picture>
