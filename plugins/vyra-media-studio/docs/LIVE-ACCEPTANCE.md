# 内容决策 — 真实插件验收记录

这份文件记录「用真实运行中的插件跑通全部业务流程」这件事做到哪一步，
以及每次发现的问题。它不是设计文档，是一份现场记录。

## 结果

**59/59 通过**，跑在真实宿主上：真实 fence、真实 SQLite、真实规则。

## 怎么跑

```powershell
# 确认宿主在线（端口每次重启都可能变，以 DSH 实际为准）
node scripts/live-run.mjs http://127.0.0.1:<port>

# 单点复现某个接口的真实异常（绕过浏览器安全壳，直接看栈）
node scripts/repro.mjs
```

`live-run.mjs` 同时断言成功与拒绝——一个界面上会被拦下的输入，
在脚本里也必须被拦下，否则「跑通」就只是「没报错」。

## 环境事实

- 插件条目：`include:media-studio`（`dsh-vyra-media-studio`），不可寻址，
  无法用 `plugin.setEnabled` 重新加载 —— **改代码后必须重启宿主**。
- 数据落在 `~/.dsh/storages/media_studio.db`。
- 写接口要求同源：不带 `Origin` 头会得到 403（fence 在工作，不是 bug）。
- PowerShell 的 `Invoke-WebRequest` 会把中文正文编码搞坏，**必须**用
  UTF-8 字节体发送；否则你会看到一串 `?`，然后误以为插件坏了。

## 已发现并修复的真问题

| # | 症状 | 根因 | 状态 |
|---|------|------|------|
| 1 | 所有写接口 500 | `accountOf(query, body)` 直接读 `query.accountId`，代理只传 body 时炸 | 已修 + 回归测试 |
| 2 | 泛化受众能建号 | `validatePositioning` 只查非空，从未调用旁边的 `vagueAudienceReason` | 已修 + 回归测试 |
| 3 | 「内部错误」吞掉真实异常 | 真实异常只进宿主 logger，开发侧看不到 | 已修：同时写 stderr |

三条都已随宿主重启在线上生效：泛化受众现在被拒，只传 body 的写接口不再 500。

## 验收清单

- [x] 1 定位与账号：空账号被拒 / 泛化受众被拒 / 中文原样存取 / 缺红线被拒
- [x] 2 画像与支柱：建两个画像 / 不挂受众的支柱被拒 / 建三条支柱
- [x] 3 发现与采集：probe / 登记发现 / 同 URL 去重
- [x] 4 爆款拆解：建拆解 / 未填满层不许完成 / 填五层 / 完成后可拆选题
- [x] 5 选题库：只写标题被拒 / 记想法 / 拆选题 / 批量改状态 / 未知操作被拒
- [x] 6 脚本与派发：从选题建脚本 / 非法状态跳转被拒 / 读 media-desk 状态
- [x] 7 发布与日历：排期 / 敏感词被拦 / 标签分三层 / 发布过闸 / 按周读
- [x] 8 归因：首小时与 24 小时读数 / 漏斗倒挂被拒 / 诊断 / 写回两处 / 撤回
- [x] 9 今天做什么
- [x] 10 回收站与导出：进回收站 / 可见 / 可恢复 / 全量导出 / 状态汇总

## 接口契约备忘

过程中脚本本身错了很多次（字段名靠猜）。记下来，因为这些是**接口契约
不直观**的证据，不是插件坏了：

- 资产类型是**单数** `persona / angle / hook / series`；没有 `pillars` 类型
  —— 支柱是账号上的字段，靠 `PATCH /accounts/:id` 写。
- `PATCH /accounts/:id` 只传 `pillars` 会失败：`saveAccount` 会用收到的
  payload 重新校验定位，所以只改支柱也要把三个格子带上。
- 选题状态只有 `todo / writing / published`；`new / torn / used` 是**发现**
  （discovery）的状态，两者不是同一套。
- 选题要写 `personaId + audience + problem + angle`，只给标题会被拒。
- 排期用 `day: YYYY-MM-DD`（日历上的一天），不是 ISO 时间戳。
- 指标分两轮 `firstHour` / `day24`，字段是
  `exposure / clicks / completions / interactions`，且漏斗只能收窄。
- 发布检查读的是**工单正文**，不是发布记录；标签是 `{topic, problem, audience}`。
- 回收站：先 `POST /trash {kind, id}` 放进去，再用**回收站条目自己的 id**
  `POST /trash/:id/restore` 取回；原记录 id 在这时已不是 key。
- 归因写回要显式给 `targets: ['evidence', 'priority']`，两处独立写入；
  撤回用归因记录 id + targetId。

## 可以改进的地方

- 上面那张契约表，其实应该由插件自己说清楚：`GET /state` 可以附带
  各接口的字段约定，或者错误信息里指出缺哪个字段。现在全靠读源码。
