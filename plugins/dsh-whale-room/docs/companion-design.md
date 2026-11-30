# 陪伴模式 · 设计文档

> 2026-11-29 · 版本 1.0 · 配套 `companion-requirements.md`

---

## 1. 设计从哪里来

这份设计**没有一处是凭空想的**。每一块都对应一个已验证的开源实现：

| 模块 | 参考项目 | 抄了什么 |
|---|---|---|
| 三层状态 + TTL | `dsh-whale-girl-live2d` | `rig.base / override / user` |
| 空闲调度 | `VPet` | `max(保底, cycle - quietTicks)` |
| 打断优先级 | `clawd-on-desk` | `STATE_PRIORITY` 表 + `minDisplay` / `autoReturn` |
| 情绪映射 | `dsh-whale-girl-live2d` | `MOOD_FACE` 表 |
| 时间感知 | `VPet` | `DayTime` 位标志，默认全开 |
| 记忆分层 | `Memobase` | 画像 / 事件 / 反思 |
| 记忆排序 | `Generative Agents` | `0.5*recency + 3*importance + 2*relevance` |
| 记忆写入 | `Memobase` | buffer 触发（不每轮写） |
| 事件表 | `Cataclysm-DDA` EOC | `condition / effect / deactivate` |
| 防重复 | `SillyTavern` | `sticky / cooldown / delay` |

调研笔记见 `companion-mode.md` §7。

---

## 2. 模块划分

```
src/client/
  companion/                    ← 新增
    state.js        三层状态 rig（base / override / user）+ TTL 解析
    scheduler.js    空闲调度：心跳、无聊值、活动切换
    activities.js   活动定义表（数据，不是代码）
    moods.js        情绪定义 + MOOD_FACE 映射
    time.js         时间感知：DayTime 位标志
    memory/
      store.js      记忆存储（JSON，可读可改）
      extract.js    事件抽取（关键词打标，无模型）
      recall.js     检索打分
    companion.js    装配：把上面几个接起来，对外暴露 tick()
  view-mode.js      ← 已有
```

**为什么拆这么多文件**：每一块都能独立单测，而且
「加一个活动」「改一条情绪」都只碰一个数据文件。

---

## 3. 状态层：三层 rig

### 3.1 数据结构

```js
const rig = {
  // ① base —— 由 agent 状态决定，是「此刻本该是什么样」
  base: {
    activity: 'idle',        // 当前活动 id
    clip: 'idle',            // 视频名
    stand: { x: 0, z: 2.04 },// 站位
    mood: 'neutral',
    props: new Set(),        // 常驻道具（书架、手机…）
    since: 0,                // 什么时候进入的
  },

  // ② override —— 一次性反应，**强制带 until**
  override: null,  // { clip, mood, props, until, minDisplay, exclusive }

  // ③ user —— 用户手动选的，也带时限
  user: { face: null, until: 0 },
}
```

### 3.2 解析（每帧，纯函数）

```js
function resolveRig(rig, now) {
  // 先清过期的
  if (rig.override && now >= rig.override.until) rig.override = null
  if (rig.user.face && now >= rig.user.until) rig.user.face = null

  const ov = rig.override

  // clip：override 有就用，否则 base
  const clip = ov?.clip ?? rig.base.clip

  // face：override > user > base
  const face = ov && ov.face !== undefined
    ? ov.face
    : (rig.user.face || rig.base.mood)

  // props 是并集，除非 override 声明 exclusive
  const props = new Set(rig.user.props ?? [])
  if (!ov?.exclusive) for (const p of rig.base.props) props.add(p)
  if (ov) for (const p of ov.props ?? []) props.add(p)

  return { clip, face, props, mood: ov?.mood ?? rig.base.mood }
}
```

### 3.3 为什么这个结构能避免最常见的两个 bug

| bug | 为什么不会发生 |
|---|---|
| **特效做完回不去** | `override` 必须有 `until`，到期自动清。**没有「记得清理」这条路径** |
| **两个动作叠着播** | 解析结果只有一个 `clip`，播放器只认它 |

### 3.4 兜底复位

即使上面都对，也留一道保险：

```js
// 每 2 秒检查：只要 agent 空闲、没有一次性表演在放，base 必须是「平常」
setInterval(() => {
  if (agent.status !== 'idle') return
  if (rig.override) return
  if (rig.base.mood !== 'neutral') setBase({ mood: 'neutral' })
}, 2000)
```

---

## 4. 调度器

### 4.1 核心公式（来自 VPet）

```js
const HEARTBEAT_MS = 5000
const INTERACTION_CYCLE = 60   // 越闲越容易做事
const MIN_FLOOR = 8            // 保底：再闲也至少 1/8 的频率

let quietTicks = 0             // 连续安静了几个心跳

function heartbeat() {
  if (agent.status !== 'idle') return   // 干活时不动
  if (rig.override) return              // 有一次性表演在放

  // 越闲，分母越小，越容易命中
  const range = Math.max(MIN_FLOOR, INTERACTION_CYCLE - quietTicks)

  // 干活状态下坐得更稳（VPet 同款公式）
  const effective = agent.busy ? range * 2 + 20 : range

  if (Math.random() * effective < 1) {
    quietTicks = 0
    switchActivity(pickActivity())
  } else {
    quietTicks = Math.min(INTERACTION_CYCLE, quietTicks + 1)
  }
}
```

**任何用户交互都清零 `quietTicks`**——这样用户连续操作时她不会抢戏。

### 4.2 参数怎么定的

VPet 原值是 15s 心跳 / cycle 200 / 保底 20。
折算到我们（动作 2~4 秒）：

| 参数 | 值 | 理由 |
|---|---|---|
| `HEARTBEAT_MS` | 5000 | 动作最短 2.3s，5 秒够播完 |
| `INTERACTION_CYCLE` | 60 | 5 分钟才到「最活泼」 |
| `MIN_FLOOR` | 8 | 最活泼时 40 秒换一次 |

**第一次打开时 `quietTicks = 0`**，即 1/60 概率 → 平均 5 分钟才有第一次活动。
这符合「她不是一直在动」的观感。

### 4.3 活动选择：加权随机 + 条件过滤

```js
function pickActivity() {
  const now = Date.now()
  const ctx = { hour: new Date().getHours(), energy, busy: agent.busy }

  const candidates = ACTIVITIES.filter((a) => {
    if (a.requires) return matches(a.requires, ctx)
    return true
  })

  const total = candidates.reduce((s, a) => s + a.weight, 0)
  let r = Math.random() * total
  for (const a of candidates) {
    r -= a.weight
    if (r < 0) return a
  }
  return candidates[0]
}
```

### 4.4 活动定义（数据文件）

```js
// activities.js
export const ACTIVITIES = [
  {
    id: 'idle',
    label: '发呆',
    clip: 'idle',
    stand: { x: 0, z: 2.04 },
    hold: [20, 50],          // 秒
    weight: 40,              // 权重最高，因为这是常态
    enter: 'fade',
  },
  {
    id: 'slack',
    label: '摸鱼',
    clip: 'slack',
    stand: { x: -5.4, z: 1.2 },
    hold: [45, 120],
    weight: 25,
    enter: 'walk',
  },
  {
    id: 'phone',
    label: '玩手机',
    clip: 'phone',
    stand: { x: -5.6, z: 1.4 },
    hold: [60, 180],
    weight: 15,
    enter: 'walk',
    requires: { hour: [8, 23] },   // 白天才玩
  },
  {
    id: 'sleep',
    label: '睡觉',
    clip: 'sleep',
    stand: { x: -5.6, z: 1.4 },
    hold: [300, 900],
    weight: 8,
    enter: 'walk',
    requires: { hour: [23, 7], energy: [0, 30] },  // 深夜或低精力
  },
  {
    id: 'work',
    label: '做任务',
    clip: 'think',
    stand: { x: 0, z: -2.4 },
    hold: [60, 180],
    weight: 12,
    enter: 'walk',
    requires: { busy: true },       // 只在 agent 有任务时
  },
]
```

**加活动 = 加一条对象 + 一个视频文件。不改任何逻辑。**

### 4.5 转场

```js
function transitionTo(activity) {
  const from = rig.base.stand
  const to = activity.stand
  const dist = Math.hypot(to.x - from.x, to.z - from.z)

  if (dist < 3) {
    world.walkTo(to)          // 走过去
    return { kind: 'walk', ms: dist * 450 }
  }
  // 跨区太远：淡出 → 换位置 → 淡入
  return { kind: 'fade', ms: 400 }
}
```

**为什么 3 米**：房间地毯半径约 6 米。走 3 米约 1.4 秒，
再远观众会盯着看，很尴尬。

---

## 5. 打断与优先级

### 5.1 优先级表

```js
// 数字越大越优先
export const PRIORITY = Object.freeze({
  sleep: 0,          // 睡觉中不轻易被打断
  idle: 1,
  activity: 2,       // 摸鱼、玩手机
  work: 3,
  reaction: 5,       // 被点、收到消息
  error: 8,          // 报错
})
```

### 5.2 一次性动作的时序

每个 override 必须声明两个时长：

```js
setReaction({
  clip: 'surprised',
  mood: 'surprised',
  minDisplay: 400,    // 至少播这么久才允许被打断
  autoReturn: 1600,   // 播完多久自动回到 base
})
```

- `minDisplay` 防「闪一下就没了」
- `autoReturn` 就是 TTL 的 `until`

参考值（clawd-on-desk）：`attention 4000 / error 5000 / 一般反应 3000`。
我们动作只有 2.3 秒，按比例缩到 `1600~2600`。

### 5.3 睡觉的特殊处理

```js
function canInterrupt(currentPriority, nextPriority) {
  // 睡觉：只有「用户直接交互」能打断
  if (rig.base.activity === 'sleep') {
    return nextPriority >= PRIORITY.reaction
  }
  return nextPriority > currentPriority
}
```

---

## 6. 情绪系统

### 6.1 不做衰减曲线

调研发现**没有任何开源项目实现连续的情绪衰减函数**。
要么阈值覆盖（VPet），要么事件计数降级（pwnagotchi）。

我们照 pwnagotchi 做**事件裁决 + 正向覆盖**：

```js
// moods.js
export function decideMood(events, ctx) {
  const recent = events.filter((e) => ctx.now - e.ts < 30 * 60 * 1000)

  const errors = recent.filter((e) => e.type === 'error').length
  const successes = recent.filter((e) => e.type === 'success').length

  if (errors >= 3) {
    // ★ 正向覆盖：如果当天有过成功，改成心疼而不是生气
    return successes > 0 ? 'worried' : 'frustrated'
  }
  if (successes > 0) return 'happy'
  if (ctx.hour >= 23 || ctx.hour < 6) return 'sleepy'

  return 'neutral'
}
```

**这一段是整个情绪系统的全部逻辑。** 没有数值，没有衰减。

### 6.2 情绪 → 表情/动作

```js
// MOOD_FACE —— 来自 dsh-whale-girl-live2d
export const MOOD_FACE = {
  neutral:    null,        // null = 不覆盖，让动作自己带
  happy:      'laugh',
  surprised:  'surprised',
  confused:   'think',
  shy:        'shy',
  sleepy:     'sleepy',
  worried:    'worried',
  frustrated: 'frustrated',
}
```

`neutral` 映射到 `null` 是关键的：**平常状态不压任何表情**，
让 base 的动作自己决定长什么样。

---

## 7. 时间感知

### 7.1 四段位标志（来自 VPet）

```js
// time.js
export const DAY_TIME = Object.freeze({
  MORNING: 1,    // 6~12
  AFTERNOON: 2,  // 12~18
  NIGHT: 4,      // 18~23
  MIDNIGHT: 8,   // 23~6
})

export function dayTimeOf(hour) {
  if (hour < 6) return 0          // 返回位标志
  if (hour < 12) return DAY_TIME.MORNING
  if (hour < 18) return DAY_TIME.AFTERNOON
  if (hour < 23) return DAY_TIME.NIGHT
  return DAY_TIME.MIDNIGHT
}
```

**默认值是 `15`（全部置位）**——这个默认值是关键设计：
让「时间限定」变成**可选增强，不是必填负担**。

只给 3~4 个活动加时间限定，其余不标注。

### 7.2 灯光色温

```js
const LIGHT_BY_TIME = {
  [DAY_TIME.MIDNIGHT]: { tint: 0xffb877, intensity: 0.55 },
  [DAY_TIME.NIGHT]:    { tint: 0xffd4a0, intensity: 0.75 },
  [DAY_TIME.MORNING]:  { tint: 0xfff0dd, intensity: 0.9 },
  [DAY_TIME.AFTERNOON]:{ tint: 0xffffff, intensity: 1.0 },
}
```

作用在场景的 ambient light 和 bloom 上，**不改背景视频**——
背景是视频，改不了。改的是叠加在它上面的光效层。

---

## 8. 记忆系统

### 8.1 数据结构

```js
// memory.json
{
  "version": 1,

  // 画像层：几十条，长期
  "profiles": [
    {
      "id": "p_1",
      "topic": "作息",
      "subTopic": "工作时间",
      "content": "用户偏好在深夜工作，经常到凌晨 2 点",
      "updatedAt": 1764400000000,
      "pinned": false
    }
  ],

  // 事件层：几百条，30 天滚动
  "events": [
    {
      "id": "e_1",
      "ts": 1764400000000,
      "text": "用户在赶一个 deadline，22:40 提交",
      "kind": "schedule",          // event | info | schedule
      "importance": 8,             // 1~10
      "lastAccessed": 1764400000000,
      "ttl": 2592000000,           // 30 天
      "resolvedAt": null           // schedule 专用：解决时间
    }
  ],

  // 反思层：十几条，可选
  "reflections": [
    {
      "id": "r_1",
      "ts": 1764400000000,
      "text": "用户是个夜猫子，白天很少出现",
      "derivedFrom": ["e_1", "e_5"]
    }
  ]
}
```

### 8.2 `kind` 是最关键的字段

`// event // info // schedule` 三标签来自 Memobase 的中文摘要 prompt。

它直接解决「deadline 跑完了吗」：

```js
// recall.js
function pickForGreeting(events, now) {
  return events
    .filter((e) => {
      // 优先挑「未解决的 schedule」，且在 1~3 天前
      if (e.kind === 'schedule') {
        const age = now - e.ts
        return e.resolvedAt === null && age > 24 * 3600e3 && age < 72 * 3600e3
      }
      return false
    })
    .sort((a, b) => b.importance - a.importance)
    .slice(0, 3)
}
```

**不需要任何语义理解**，纯字段筛选就能实现「她记得你昨天在赶 deadline」。

### 8.3 写入：不每轮写

```js
const WRITE_TRIGGERS = {
  onSessionEnd: true,
  idleMs: 30 * 60 * 1000,     // 空闲 30 分钟
  everyNTurns: 10,
}
```

**无模型模式（默认）**：不摘要，直接存用户原话 + 关键词打标。

```js
const IMPORTANCE_KEYWORDS = {
  high: /deadline|考试|明天|周[一二三四五六日]|上线|发布|完成|面试|汇报/,
  mid: /今天|计划|想要|决定|开始/,
}
```

### 8.4 检索打分（来自 Generative Agents 源码）

```js
// recall.js
export function score(memory, ctx) {
  // ① recency：0.99 的幂次，按小时衰减
  const hours = (ctx.now - memory.lastAccessed) / 3600e3
  const recency = Math.pow(0.99, hours)

  // ② importance：归一化到 0~1
  const importance = memory.importance / 10

  // ③ relevance：关键词交集代替 embedding
  const relevance = keywordOverlap(memory.text, ctx.keywords)

  // ★ 这是 Generative Agents 源码里的实际权重，不是 1:1:1
  return 0.5 * recency + 3 * importance + 2 * relevance
}
```

**为什么 importance 权重最高**：如果你昨天说了「下周要上线」，
今天说了「吃了拉面」，显然应该记住前者，哪怕后者更新。

### 8.5 主动问候的 prompt 拼装

```
1. 角色设定（鲸鱼娘人设）
2. "## 过去事件：" + 选出的 3 条
3. ai-town 原文指令：
   Be sure to include some detail or question about a previous
   conversation in your greeting.
4. 输出格式：[emotion]台词
```

第 3 句是调研里**唯一一个明确要求「提上次细节」**的 prompt。
第 4 句来自 aituber-kit，直接喂给表情系统。

---

## 9. 视图系统

### 9.1 已实现

```js
// view-mode.js（已完成）
createViewMode({ root, canvas, storage })
  - setMode(SCENE | NATIVE | HIDDEN)
  - toggleNative()
  - setOpacity(0~0.7)
```

CSS 侧靠 `data-view` 属性 + 两个 CSS 变量驱动。

### 9.2 模糊曲线（踩过坑）

第一版 `12 * sqrt(1-o)` 给 0.35 算出 9.7px，整个房间糊成一片——
**那就成壁纸了，不是陪伴**。

最终：`4 * sqrt(1-o)`，0.45 → 3px。用户要能认出房间和她。

### 9.3 native 下她仍然可见（P1，未实现）

需要：
- 角色缩到 55%
- 移到右下角
- 仍然播 idle 循环

实现方式：在 native 模式下给角色所在的 canvas 加一个 CSS transform，
或者单独渲染一个小的角色画布。

**倾向后者**——整个房间用 3D 渲染太贵，单独画角色便宜得多。

---

## 10. 性能

### 10.1 分级帧率

| 状态 | 帧率 | 理由 |
|---|---|---|
| scene + 有交互 | 30fps | 正常 |
| scene + 空闲 | 20fps | 没人盯着细节 |
| scene + 睡觉 | 10fps | 视频本来就是慢动作 |
| native | 20fps | 是背景 |
| hidden | 0 | 完全暂停 |

### 10.2 状态与帧解耦

**关键**：调度器的 tick（5 秒）和渲染的 frame（30fps）完全独立。

```js
// 状态更新：低频
setInterval(heartbeat, 5000)

// 渲染循环：高频，但只读状态
function frame() {
  const { clip, face } = resolveRig(rig, performance.now())
  character.setClip(clip)     // 内部有缓存，同名不重播
  ...
}
```

`resolveRig()` 是纯函数，每帧调用很便宜（< 0.01ms）。

---

## 11. 降级

| 情况 | 降级 |
|---|---|
| WebGL 不可用 | 静态提示页，功能不受影响 |
| 视频加载失败 | 静态立绘兜底（已有） |
| `localStorage` 不可用 | 内存存储，刷新后丢配置 |
| 界面无动画偏好 | `prefers-reduced-motion` 时禁用所有转场 |
| 窄屏 < 900px | 面板退化成底部抽屉（已有） |

---

## 12. 测试策略

### 12.1 单测（纯逻辑）

| 模块 | 测什么 |
|---|---|
| `state.js` | TTL 过期、三层优先级、props 并集、exclusive |
| `scheduler.js` | 无聊值衰减、保底、交互清零、busy 减半 |
| `moods.js` | 正向覆盖、阈值边界 |
| `time.js` | 四个时段的边界（6/12/18/23） |
| `memory/recall.js` | 打分公式、schedule 筛选 |
| `memory/extract.js` | 关键词打标 |

**这些都是纯函数，不需要 DOM 或浏览器。**

### 12.2 e2e

| 场景 | 断言 |
|---|---|
| 待机 30 秒 | 至少切换过一次活动 |
| 连续点击 | 反应不重复 |
| 切 native | 房间不接收事件 |
| 名牌隐藏 | 点击 canvas 有效，名牌不可点 |

### 12.3 视觉回归

关键状态截图：待机、摸鱼、睡觉、报错、深夜。
**因为「看起来对不对」是这类功能的主要验收标准。**

---

## 13. 目录结构（新增部分）

```
src/client/companion/
  companion.js        装配入口
  state.js            三层 rig
  scheduler.js        空闲调度
  activities.js       活动表（数据）
  moods.js            情绪 + MOOD_FACE
  time.js             时段位标志
  memory/
    store.js          JSON 存储
    extract.js        事件抽取
    recall.js         检索打分

test/
  companion-state.test.mjs
  companion-scheduler.test.mjs
  companion-moods.test.mjs
  companion-time.test.mjs
  companion-memory.test.mjs
```

---

## 14. 已知风险

| 风险 | 影响 | 应对 |
|---|---|---|
| 素材制作跟不上 | 活动不够，重复感强 | 先做 4 个跑通框架，再按需补 |
| 调度参数调不好 | 太频繁像抽风，太安静像卡住 | 参数集中在一处，方便调 |
| native 下重渲染角色 | 性能 | 单独小画布，不做全场景 |
| DSH API 未验证 | 系统状态接不上 | 先用本地时间 + 空闲感知 |
| 记忆质量差 | 记错事，显得蠢 | 无模型模式只用关键词，不生成 |

---

## 15. 与现有代码的关系

| 现有模块 | 变化 |
|---|---|
| `scene.js` | 新增 `setLights()`、`setCharacterScale()` |
| `video-character.js` | 新增 `setClip()`（按名字切视频） |
| `interactions.js` | 点击时上报事件给 companion |
| `view-mode.js` | 已完成，只需暴露给 companion |
| `overlay.js` | 面板透明化 + 名牌逻辑（已完成） |

**核心原则**：现有模块只加**上报事件**的钩子，不塞业务逻辑。
所有「她该做什么」的判断都在 `companion/` 里。