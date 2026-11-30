# 鲸屋 · 陪伴模式 · 设计讨论记录

> 2026-11-29 · 状态：**已收敛为正式文档**
>
> 这份文件保留**讨论过程和调研原文**。
> 正式的规范请看：
>
> - 需求 → [`companion-requirements.md`](./companion-requirements.md)
> - 设计 → [`companion-design.md`](./companion-design.md)
>
> 两者冲突时**以正式文档为准**（它们是评审过的定稿）。

---

## 0. 定位变化

| | 之前 | 现在 |
|---|---|---|
| 核心 | 把菜单变成房间里的家具 | **看着她**，她在做自己的事 |
| 用户的注意 | 找功能 | 陪伴 |
| 交互类比 | 桌面快捷方式 | 养成游戏 / 桌宠 |
| 屏幕上的她 | 站在中央待命 | 有日程、有情绪、会主动 |

**关键判断**：一旦用户觉得「这是个菜单」，沉浸感就没了。
所以宁可少几个功能入口，也要保住「她是个活的东西」。

---

## 1. 双视图

| 视图 | 内容 | 用途 |
|---|---|---|
| `scene` | 全屏场景 + 全部交互 | 沉浸、陪伴 |
| `native` | 原生 DSH + 场景作半透明背景 | 干活 |

### 1.1 透明度

- 范围 **0% ~ 70%**，默认 **35%**
- 超过 70% 原生界面的文字不可读
- **透明度与模糊反向联动**：透明度越低，`backdrop-filter: blur()` 越强。
  否则视频里的鱼、灯笼会透过文字，干扰阅读。
  ```
  opacity 35% → blur(2px)
  opacity 10% → blur(10px)
  opacity 0%  → 不渲染（省 GPU）
  ```

### 1.2 native 视图里她还在

**她仍然可见，缩小靠边**（约原尺寸的 55%，贴右下）。
只有背景视频就只是壁纸，不是陪伴。

### 1.3 切换方式

- 快捷键（建议 `Ctrl+Shift+R`）
- 设置面板里一个开关
- 无快捷键冲突时也可以做「双击她」切换

---

## 2. 角色行为系统

### 2.1 两层结构

```
Activity（在做什么）      粗粒度，45秒~几分钟，带位置
  ├ 发呆 / 摸鱼 / 玩手机 / 睡觉 / 做任务 / 健身
  └ 每个有 stand 点、循环视频、持续时长

Reaction（瞬时反应）      细粒度，1~3秒，不改变位置
  ├ 被点到 / 收到消息 / 任务完成 / 报错 / 被夸奖
  └ 打断 Activity → 播完 → 回到原 Activity
```

**为什么分两层**：Activity 要「位置 + 长循环」，Reaction 要「短片段 + 表情」。
混在一起会让每个动作都要考虑所有情况。

### 2.2 事件优先级

```
1. 用户直接交互（点她、发消息）      ← 最高，立刻打断
2. 系统事件（任务完成、报错、IM）
3. 日程（到点了、深夜了）
4. 随机游走（没规则时自己找事做）    ← 最低
```

**这条链保证她不会在用户打字时突然跑去睡觉。**

### 2.3 转场：走还是切

- 距离 < 3 米：走过去（播走路视频）
- 距离 ≥ 3 米：淡出 → 淡入到新位置（约 400ms）
- 理由：走 5 秒观众会盯着看，很尴尬

### 2.4 素材契约

**加动作不改代码**：

```js
{
  id: 'slack',
  label: '摸鱼',
  stand: { x: -5.4, z: 1.2 },      // 站哪
  clip: 'slack.webm',              // 循环视频
  hold: [45, 120],                 // 持续时长（秒）
  weight: 3,                       // 随机权重
  enter: 'walk',                   // walk | fade
  requires: { hour: [9, 22] },     // 什么条件下才会出现
}
```

---

## 3. 养成：事件驱动 + 长期记忆

### 3.1 明确不做

- ❌ 好感度数值条
- ❌ 「聊天 +1 亲密」这类可刷的机制
- ❌ 三条以上的状态条

### 3.2 做什么

**两个由真实事件驱动的状态**（不是可刷的数值）：

| 状态 | 升 | 降 |
|---|---|---|
| 精力 | 用户发消息、任务完成、白天 | 长时间无交互、深夜 |
| 心情 | 任务成功、被点到 | 报错、连续失败 |

**养成感来自长期记忆**——她记得昨天你在赶 deadline，今天会问「那个跑完了吗」。
这比数值条高级，实现成本反而更低。

### 3.3 记忆的分层（已定稿，来自调研）

调研详见 §7。结论：**抄 Memobase 的分层 + Generative Agents 的排序 +
SillyTavern 的冷却**。三者拼起来正好覆盖需求，而且全都是纯规则可跑的。

#### 数据层

| 层 | 字段 | 量级 | 参考 |
|---|---|---|---|
| **画像** | `topic / subTopic / content / updatedAt / pinned` | 几十条 | Memobase `user_profiles` + Letta `Block` |
| **事件** | `id / ts / text / kind / importance / lastAccessed / ttl / resolvedAt` | 几百条，30 天滚动 | Memobase `user_events` + ai-town `memories` |
| **反思** | `id / ts / text / derivedFrom[]` | 十几条，可选 | ai-town `reflection` |

**`kind` 用 Memobase 的三标签**（`// event // info // schedule`），
这是整个设计里最关键的一个字段——它直接解决「deadline 跑完了吗」：

- `schedule` 类事件带 `resolvedAt`
- 主动问候时优先挑 `resolvedAt == null` 且 `ts` 在 1~3 天前的
- 这就是「她记得你昨天在赶 deadline」的实现，不需要任何语义理解

#### 写入时机

**不要每轮写**。三个触发条件任一满足：

- 会话结束
- 空闲 30 分钟
- 每 10 轮对话

**无模型模式**（默认）：不摘要，直接存原始用户消息 + 关键词打标。
命中 `deadline|考试|明天|周[一二三四五六日]|上线|发布|完成` → `importance = 7~9`，
否则 `3`。

**有本地小模型时**：用 Memobase 的中文摘要 prompt（`zh_summary_entry_chats.py`），
输入最近 10~20 条。

#### 读取（主动问候时）

**不注入全部**。按 Generative Agents 的公式打分取 top 3：

```
score = 0.5 * 0.99^hours + 3 * (importance/10) + 2 * keywordOverlap
```

> 这是 Generative Agents 源码里的实际权重 `gw = [0.5, 3, 2]`——
> importance 最高、relevance 次之、recency 最低。和很多文章写的 1:1:1 不一样。

`keywordOverlap` 用「昨天对话里的名词集合 ∩ 记忆关键词」代替 embedding——
**完全不需要向量库**。

token 预算 300~500 字符（几百条场景不需要更多）。

#### 主动问候 prompt（拼装，全部来自已验证的原文）

```
1. 角色设定（鲸鱼娘人设）
2. "## 过去事件：" + 选出的 3 条
3. ai-town 原文：Be sure to include some detail or question about a
   previous conversation in your greeting.
4. 输出格式：[emotion]台词      ← aituber-kit 格式，直接喂给表情系统
```

#### 存储

一个 `memory.json`（或按层拆三个），字段全是字符串/数字/布尔，
**用户可读可改**。

几百条量级下全量读入内存 + 线性打分，单次 < 1ms，不需要任何索引。
参考 Generative Agents 的 `nodes.json` 存档和 basic-memory 的「文件即真相」原则。

#### 为什么不用 mem0 / Letta

| 方案 | 不用的理由 |
|---|---|
| **mem0** | 是「事实扁平表」，天然记不住「有时态的事」（deadline 是进行时）。**没有 importance、没有衰减**（网上传的是误传，OSS 版 grep 不到）。每次 add 要 2 次 LLM 调用 |
| **Letta** | 核心记忆靠 agent 自己改，**没有强模型整个机制就瘫了**。但它的 `block(label, value, limit)` 三字段适合当画像层 |
| **Graphiti/Zep** | 需要图数据库，对几百条太重。但「双时态」（`valid_at` / `invalid_at`）的思路值得记住 |

#### 情绪：不做衰减曲线

调研发现**没有任何开源项目实现连续的情绪衰减函数**。要么无衰减（VPet 的
阈值覆盖），要么事件计数降级（pwnagotchi 的 epoch）。

照 pwnagotchi 做「**事件裁决 + 正向覆盖**」：

```
连续 3 次报错 → 沮丧
但如果当天有过一次任务成功 → 改成心疼
```

这是 pwnagotchi 的 `set_grateful()` 翻版——负面事件被正向条件覆盖。
不做好感度数值，只做状态裁决。

---

## 7. 调研结论（2026-11-29）

调研了两块：桌宠行为状态机、事件驱动养成记忆。后者已完成，前者见 §7.3。

### 7.1 记忆系统调研（已完成）

**结论**：没有一个开源项目同时满足「单机 + 无云 + 几百条 + 不用模型」，
但可以拼出来。上表 §3.3 就是拼装结果。

**关键发现**：

1. **Memobase 的中文摘要 prompt 是全网最成熟的**
   （`zh_summary_entry_chats.py`）。它的 `// event // info // schedule`
   三标签直接对应我们的「事件层 / 人物层 / 待办层」。

2. **Generative Agents 的实际权重是 `[0.5, 3, 2]`**，不是 1:1:1。
   很多文章抄错了。

3. **Generative Agents 的存档是三个纯 JSON**
   （`nodes.json` / `embeddings.json` / `kw_strength.json`）——
   这是「不用数据库也能跑」的直接先例。

4. **VPet（9.3k★ 桌宠）的状态机极其朴素但有效**：
   三条数值 → `CalMode()` 阈值判断 → 4 种 Mode → 按 `(动作, Mode)` 查帧。
   没有衰减，只有阈值覆盖。

5. **pwnagotchi 的「正向覆盖」是最值得抄的情绪设计**：
   `set_lonely()` 时如果有朋友，就变成 `set_grateful()`。

6. **Cataclysm-DDA 的 EOC 是数据驱动事件的最佳范本**：
   `{ recurrence, condition, deactivate_condition, effect[] }`。
   直接可以翻译成我们的 JSON 事件表。

7. **防重复触发的四种做法**（SillyTavern World Info 最完整）：
   `sticky`（保持 N 条）/ `cooldown`（冷却 N 条）/
   `delay`（前 N 条不触发）/ `probability`（概率）。

### 7.2 对实施的影响

**先做纯规则版，不碰 embedding 和 LLM**：

- 关键词打标（不用模型）
- 纯 JSON（不用数据库）
- 每 10 轮写一次（不用实时）

跑一周真实数据，看「昨天 deadline 今天问」能不能命中。
命中率不够再加本地小模型做摘要——**这一步是可插拔的**。

### 7.3 行为状态机调研（已完成）

**最重要的发现：GitHub 上已经有一个同平台、同角色的项目。**

`Andersen216/dsh-whale-girl-live2d`（97★）
https://github.com/Andersen216/dsh-whale-girl-live2d

DSH Web 界面的鲸鱼娘 Live2D 桌宠，`assets/pet.js` 5000 行，
有「待机大脑 / 层叠状态 / 工作轮播摸鱼 / 睡眠序列」。
**虽然它用 Live2D 而我们用视频贴图，但状态组织方式完全可抄。**

#### 核心方案：`rig` 三层覆盖 + TTL（第一优先抄）

这是唯一一个被真实用户反复打磨过、专门针对「动作少、又要显得有生命」的方案。
原作者的注释解释了为什么不用栈：

```js
// base      由 agent 状态决定（待机/思考/干活/出错），是「此刻本该是什么样」
// override  一次性反应（摸头、点击）—— 强制带时限，到期自动消失
// user      主人手动选的脸，也带时限；真实事件可以立刻夺回
//
// 每帧解析：face = override（未过期）> user（未过期）> base
// 「特效做完回不去」在结构上就不会发生——没有任何一处需要「记得清理」
```

```js
function resolveRig() {
  const now = performance.now()
  if (rig.override && now >= rig.override.until) rig.override = null
  if (rig.user.face && now >= rig.user.until) rig.user.face = null
  const ov = rig.override
  const face = ov && ov.face !== undefined ? ov.face : rig.user.face || rig.base.face || null
  rig.face = face && face in EXPR ? face : null
  mood = (ov && ov.mood) || rig.base.mood || 'neutral'
}
```

**对我们最关键的价值**：只有 < 20 个视频，最怕的就是
「状态卡死在某一段视频」和「两个动作叠着播」。
三层 + TTL 从结构上排除了这两种 bug——**没有任何一处需要「记得清理」**。

#### 调度：VPet 的「无聊值 + 保底」（第二优先抄）

**没有任何主流项目用规则引擎或 xstate，全是「条件过滤 + 加权随机」。**

VPet（7.3k★ 桌宠标杆）的 15 秒心跳只做一件事——抽一次骰子：

```csharp
if (IsIdel) {
    int rnddisplay = Math.Max(20, Core.Controller!.InteractionCycle - CountNomal);
    if (DisplayType.Type == GraphType.Work)
        rnddisplay = 2 * rnddisplay + 20;
    switch (Function.Rnd.Next(rnddisplay)) {
        case 0: case 1: case 2: DisplayMove(); break;
        case 3: case 4: case 5: DisplayIdel(); break;
        case 6: DisplayIdel_StateONE(); break;
        case 7: DisplaySleep(); break;
        ...
    }
}
```

三个设计点：

1. **`CountNomal` 是「她安静了几个心跳」**，任何互动清零。
   所以 `InteractionCycle - CountNomal` 会随她一直不动而变小
   → **越闲越容易自己找事做**。
2. **`Math.Max(20, ...)` 是保底**：再闲也不会超过 1/20 的频率，
   防止高频抽风。
3. **工作时 `rnddisplay = 2*rnddisplay + 20`**：干活时坐得更稳。
   一套公式解决「不同基础状态的活跃度」。

**这条公式天然满足「用户连续互动时她会安静下来，不抢戏」。**

参数折算到我们（4 秒动作）：心跳 5s、`interactionCycle` 60、保底 8。

#### 打断/优先级：数值表，不是栈

**调研范围内不存在任何「动作栈 / 回到之前状态」的实现。**
全行业用优先级数值 + 覆盖。

clawd-on-desk（6.8k★）的做法：

```js
const STATE_PRIORITY = Object.freeze({
  error: 8, notification: 7, sweeping: 6, attention: 5,
  carrying: 4, juggling: 4, executing: 3.5, working: 3,
  thinking: 2, idle: 1, roam: 1, sleeping: 0,
});
```

配套两个时序参数：
- `minDisplay`（最短展示时长，防打断闪烁）
- `autoReturn`（到点自动回 idle）

**这就是「动作播一半被打断怎么办」的全部方案**——不需要栈。

#### 情绪 → 表情映射表

鲸鱼娘的 `MOOD_FACE`（20 个情绪名 → 15 个表情资源）：

```js
const MOOD_FACE = {
  neutral: null,      // 平常脸 = 不压表情
  listening: '星星眼', thinking: null,
  reading: '星星眼',   happy: '开心兴奋',
  excited: '星星眼',   love: '爱心眼',
  shy: '脸红',        pout: '调皮',
  smug: '调皮',       sad: '悲伤',
  cry: '哭',          grumpy: '生气',
  ...
}
```

配套的动作表，每个动作同时定义
`{ expr, ms, mood, key, lines }`——**动作 = 表情 + 时长 + 情绪 + 触发器 + 台词**。
这就是「表情 + 动作组合表」的最简形态。

#### 时间感知：VPet 的四段位标志

```csharp
public enum DayTime { Morning = 1, Afternoon = 2, Night = 4, Midnight = 8 }
```

**默认值是 `15`（全部置位）**——这个默认值是关键设计：
让「时间限定」变成**可选增强，不是必填负担**。

只给 4~5 个动作加时间限定（深夜打哈欠、早晨伸懒腰），其余不标注。

#### 明确不抄的

| 设计 | 原因 |
|---|---|
| 动作栈 | 调研范围内不存在；桌宠语义上不该「回到上一页」 |
| 数值驱动的行为调度（饥饿 → 摸鱼概率） | 不存在；会让角色显得被系统操控 |
| Shimeji 的 XML 行为图 + Nashorn 脚本 | 为第三方 mod 设计，自用是负担 |
| 桌面鹅的 Deck 洗牌 | 它的任务是「必须都出现」，我们要的是「安静时更常发呆」 |

#### 我们的组合方案

```
状态层：base（idle / working / error）      ← DSH agent 事件驱动
         ↑ 待机大脑每 3~7 秒尝试覆盖
       override（摸鱼 / 玩手机 / 睡觉）      ← TTL 必带
         ↑ 用户交互优先

调度：每 5s 心跳 → Math.max(8, 60 - quietTicks) 抽骰
      鼠标 3 分钟不动 → 打哈欠(2.6s) → 睡觉，一动就醒
      干活时 → 「认真 / 摸鱼」轮播，9~14s 切换

情绪：MoodFace 映射表，neutral 不覆盖
时间：深夜/早晨只挂 3~4 个专属动作
```

**这套组合里没有一行逻辑需要自己发明**——每一块都能在
`dsh-whale-girl-live2d` 或 `VPet` 找到原始实现。

#### 其他值得记的

- **VPet 的 ModeType 资源回退**：`FindGraph(name, animat, mode)` 找不到精确匹配时
  找 `mode+1`，再 `mode-1`。**每个动作只做一版，生病/高兴自动复用**
  ——20 个动作能覆盖 3 种情绪 = 60 种观感，实现成本接近零。
- **鲸鱼娘的 gazeTick 限速坑**：只调 `focus()` 限不住，框架自己还会缓动一次。
  必须**当前值和目标值一起写**，限速器才是唯一权威。
- **渲染性能**：鲸鱼娘 `app.ticker.maxFPS = 30`（低性能档 20）。
  状态和帧完全脱钩，`resolveRig()` 是纯函数，每帧调用很便宜。
- **Live2D 的 `exp3.json` 是参数偏移不是图层**，`Blend` 三选一
  `Add / Multiply / Overwrite`。眼睛用 `Multiply` 才能盖住眨眼。
  我们用视频贴图借不到这层，只能借「情绪 → 视频片段」的映射。

---

## 4. 交互反馈设计（详细）

### 4.1 鼠标悬停人物

| 阶段 | 反馈 |
|---|---|
| 移入 | 她转头看向鼠标（0.25s 平滑），名牌浮出，光标变 `pointer` |
| 停留 1s | 眨眼频率提高，轻微歪头 |
| 停留 3s+ | 开始有「等待」的小动作（手指轻敲、看别处） |
| 移出 | 转回正面，动作停止 |

### 4.2 点击人物

| 情况 | 反应 |
|---|---|
| 空闲时点 | 惊讶（0.3s）→ 转头看你 → 微笑 |
| 忙碌中点 | 抬头看你一眼 → 继续手上的事（不打断 Activity） |
| 睡觉时点 | 被吵醒：揉眼睛 → 眯眼 → 坐起 |
| 连续点 3 次以上 | 嗔怪（叉腰 / 别过头），第 6 次开始无视 |
| 双击 | 切换视图（可选） |

### 4.3 人物移动

| 阶段 | 细节 |
|---|---|
| 起步 | 0.15s 预备（身体微倾） |
| 行走 | 循环走路视频，速度随距离自适应 |
| 到达 | 0.2s 停下 + 轻微惯性 |
| 长距离 | 淡出 → 淡入（≥3 米） |

### 4.4 点击菜单

| 情况 | 反应 |
|---|---|
| 点分区 | 转头看那个区 → 走过去 → 招手 → 开面板 |
| 面板打开中 | 站在面板旁边，**不看用户**（在看面板内容），偶尔眨眼 |
| 关闭面板 | 转回来看用户 → 等待指令 |

### 4.5 面板透明化

现在的侧栏是 `94% 不透明`，改成 **`62% + blur(24px)`** 的玻璃质感。
所有面板（含聊天）统一。

---

## 5. 场景即状态显示

### 5.1 视觉先做，数据后接

| 系统状态 | 场景表现 | 数据源 |
|---|---|---|
| Agent 运行中 | 中央圆台光屏亮起，她在旁边工作 | 需真实 API |
| 任务完成 | 她转头看你 + 举手 | 需真实 API |
| 报错 | 红灯闪 + 她皱眉 | 需真实 API |
| 收到 IM | 通讯塔亮 + 飘信封 | 需真实 API |
| **深夜** | **灯光转暖 + 她打哈欠** | **本地时间，现在能做** |
| **长时间无操作** | **她自己走开找事做** | **本地计时，现在能做** |

**最后两行是免费的**——不需要任何 DSH 接口，但能提供 80% 的「活着」的感觉。
建议最先做这两个。

### 5.2 时钟与日历

- 场景里可以有一个真实的钟（用房间图上的某个物件，或者叠加一个小圆盘）
- 深夜/清晨的灯光色温变化
- 不做完整的日历 UI——那不是陪伴的重点

---

## 6. 名牌默认隐藏

**8 个常驻名牌传递的信息是「这是个菜单」，直接杀掉沉浸感。**

新方案：
- 默认**全部隐藏**
- 鼠标移到画面上半部区域 / 按 `Tab` → 淡入（250ms）
- 移开后 2 秒淡出
- 角色本身始终可见

---

## 8. 实施顺序

| 阶段 | 内容 | 新素材 |
|---|---|---|
| **A** | 视图切换 + 透明面板 + 名牌隐藏 | 无 |
| **B** | 时间感知（灯光/哈欠）+ 空闲行为框架 | 1~2 |
| **C** | 4 个日常动作 + 转场 | 4 |
| **D** | Reaction 系统（点击/消息/报错） | 4~6 |
| **E** | 系统状态接入 | 无（需真实环境） |
| **F** | 养成记忆 | 无 |

**A 不需要任何新素材，立刻能看出方向对不对。**

### 第一批 4 个日常动作（已确认）

摸鱼 / 玩手机 / 睡觉 / 做任务 —— 覆盖「闲着 / 消遣 / 休息 / 工作」四种状态。

---

## 9. 明确不做

- ❌ 语音 TTS（暂时，可后续加）
- ❌ 好感度数值条
- ❌ 完整的日历 / 待办 UI（用 DSH 原生的）
- ❌ 她自己主动发消息打断用户（除非用户开了这个开关）