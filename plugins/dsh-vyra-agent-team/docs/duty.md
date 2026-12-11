# 常驻岗位（`duty`）：让 Agent 持续在岗

> 2026-12-11 用户要求：*「专门用一个 AGENT 来管理闲鱼客服插件，它可以一直工作替我管理闲鱼，
> 也可以随时接收我的消息，执行任务，还可以自行发送消息给我，和我交流」*

## 它是什么

给一个成员配上 `duty`，它就会在**没有用户消息**时也定时醒来跑一轮巡检。

```json
{
  "everyMs": 600000,
  "prompt": "查闲鱼新订单与未读消息；有事处理并汇报，没事保持沉默",
  "quiet": true
}
```

| 字段 | 说明 |
|---|---|
| `everyMs` | 多久醒一次。夹在 `[1 分钟, 24 小时]`，默认 5 分钟 |
| `prompt` | 这一轮要做什么。**必填** —— 没写就等于叫醒了它却不知道干嘛，白烧一次 token |
| `quiet` | `true`（默认）：没事就不说话。`false`：每轮都汇报 |

## 怎么配

### 面板

Bot 管理 → 选中 Bot → 设置里填「常驻岗位」。或者直接 `save-bot` op：

```jsonc
{ "op": "save-bot", "botId": "b_xxx",
  "duty": { "everyMs": 600000, "prompt": "查订单", "quiet": true } }
```

`duty: null` 撤销岗位。

### 建的时候就带上

```jsonc
{ "op": "create-bot", "name": "闲鱼管家", "teamId": "t_xxx", "duty": "查闲鱼订单" }
```

字符串形态会自动归一成 `{everyMs: 300000, prompt: "查闲鱼订单", quiet: true}`。

## 三道闸（为什么它不会失控）

心跳每 `everyMs` 都会**真的烧一轮 token**，所以下面三条是硬约束，写在 `lib/duty.js` 的 `shouldWake`：

| 闸 | 挡什么 |
|---|---|
| 只叫 `status === 'idle'` 的成员 | 上一轮巡检没跑完又叫 → 两个 turn 并行，上下文互相踩 |
| `blocked` / `paused` / `stopping` 一律不叫 | 熔断的成员被反复叫醒、反复失败，每次都烧钱，且永远好不了 |
| 团队 `staged`、或者本窗口只读 | 没批准的团队自己跑活；只读窗口写盘失败 |

## 让它主动给你发 IM

心跳正文里已经告诉成员入口了：

```
dsh_im_delivery_targets  → 拿 botId / targetId
dsh_im_send_message      → { botId, targetId, text }
```

并明确要求：**只用于真正需要人在外部软件里知道的事，不要为了"证明自己在跑"而发消息。**

前提：你在「设置 → IM 机器人」里配好了 bot 和投递目标。没配的话它会看到工具但发不出去。

## 一个必须知道的成本事实

`everyMs: 600000`（10 分钟）= 一天醒 **144 次**。
每次都是一轮完整的 Agent turn，即使它判断"没事"然后立刻结束，那一轮也烧了上下文。

没有订单的安静一天也是 144 轮。所以：

- 想省钱就调长间隔（30 分钟 = 一天 48 轮）
- 或者让它**先做一次廉价判断**（查一个接口的计数），变化了才深入 —— 这需要写在 `prompt` 里

## 已知边界

- **只在成员 `idle` 时叫醒**，不排队。上一轮没跑完就跳过这一拍，下一拍再试。
- **投递失败不更新 `lastBeat`**，下一拍立刻重试 —— 一个临时失败不会让岗位静默停摆一整个周期。
- **`lastBeat` 存在内存里**，宿主重启后归零 = 所有岗位立刻到期一次。这正是"起来后先巡一遍"想要的行为。
- 与「闲置会话释放」不是一回事：那个回收**任务会话**，`duty` 驱动的是**成员本身**。

## 验证方法

```bash
# 一看：这一拍该叫醒谁（不真的派活）
node --input-type=module -e "
import { readTeam } from './lib/state/team.js'
import { dueMembers } from './lib/duty.js'
const t = await readTeam('<数据根>', '<teamId>')
console.log(dueMembers({ team: t, now: Date.now(), lastBeat: new Map(), readOnly: false }))
"

# 二看：日志里有没有 duty.beat
grep '"ev":"duty.beat"' ~/.dsh/agent-team/logs/agent-team.log
```

日志事件：`duty.beat`（叫醒了谁）、`duty.skipped`（扫到了但没叫，带 reason）、
`duty.deliver-failed`（投递抛错）、`duty.tick-failed`（这一拍整体抛错）。

## 三个坑（2026-12-11 真机踩过，都有回归用例）

这一节留着，因为**三个都不是逻辑错，是"接线"错**——纯函数测试全绿，功能一个字节都没跑通。

| 症状 | 真因 | 判据 |
|---|---|---|
| 日志每 60 秒一条 `duty.tick-failed: writeState is not defined` | `beatDuties` 是**模块级**函数，却直接读 `apply()` 作用域里的 `let writeState` | 作用域内的变量必须**当参数传**（`readOnly`） |
| 每拍都 `duty.skipped: no-live-agent`，一次都没投递成功 | 宿主 `agents.get()` 的键是**会话 id**，这里传的是 **agentId**。全仓另外五处（`scheduler.js`、`group.js`、`idle-release.js`、`snapshot.js`）传的都是 sessionId | 先用名册的 `agent.sessionId` 取 handle |
| `everyMs` 完全无效，每拍都叫醒 | `hostAgentsView(rt)` 的形参是**注册表本身**，传 `rt` 会把 `rt.get` 当注册表的 `get` 绑上去 → `get(sessionId)` 变成去查一个叫 `s_alice_0001` 的服务 | 用 `rt.agents`（getter 已经包好），不要自己 `hostAgentsView(rt)` |

> 为什么三条都没被测出来：心跳的日志走 `createLog`（写文件），**不**经过 `ctx.logger`。
> 所以任何在测试里断言 `ctx.logs` 出现 `duty.*` 的写法恒真、等于没测。真判据是
> 读 `<数据根>/logs/agent-team.log`。

## 第四个坑：会话不在 ≠ 不干了

上面三条修完，日志从"抛错"变成"每拍 `no-live-agent`" —— 仍然一次都没投递成功。

真因**不是接线错，是持久与活体的错位**：名册里的 `agent.sessionId` 是**落盘**记录，
而宿主的会话表在重启后是空的。于是名册指着一个"活着的时候真的存在、现在不在"的会话。

修法：投递拿到 `no-live-agent` 时，**重新物化一次再重投**（每拍最多一次）。

- `materialize` 的既有行为是"sessionId 有效就沿用"，所以这一下只是把死引用换成活会话，
  不会每拍新开一条；
- 重开成功会打 `duty.rematerialized`，失败打 `duty.rematerialize-failed`；
- 只在 `no-live-agent` 时重开，别的失败（比如 `followup-failed`）不重开 —— 那时会话是活的，
  重开会把正在跑的成员顶掉。

> 这条也解释了为什么"常驻"在 DSH 里必须是**心跳**而不是进程：没有进程可以常驻，
> 能做的是"每次醒来先确认自己还连着，连不上就自己接上"。


