/**
 * 情绪系统：事件裁决，不是数值累加。
 *
 * ## 为什么不做好感度数值
 *
 * 「聊天 +1 亲密」是可刷的——用户三天就看穿它是假的。
 * 调研了 12 个开源桌宠 / 伴侣项目，**没有任何一个用数值驱动行为调度**
 * （唯一的 VPet 用数值做「状态分级」，不做「该不该摸鱼」的概率权重）。
 * 原因很实在：数值驱动的行为会让人觉得「被系统推着走」，
 * 而陪伴的核心体验是「她有自己的生活」。
 *
 * ## 为什么不做衰减曲线
 *
 * 调研结论：**没有任何开源项目实现连续的情绪衰减函数**。
 * 要么无衰减（VPet 的阈值覆盖），要么事件计数降级（pwnagotchi 的 epoch）。
 * 硬造一条曲线只会让它看起来像在演算法。
 *
 * ## 做什么：事件裁决 + 正向覆盖
 *
 * 移植自 pwnagotchi（9.3k★）的 `automata.py`。它的精髓是：
 *
 *   if was_stale:  set_angry() if factor >= 2.0 else set_lonely()
 *   elif sad_for:  set_angry() if factor >= 2.0 else set_sad()
 *
 * 注意 `set_lonely` 那段——**负面事件被正向条件改写**：
 * 「孤独」时如果朋友多，就变成「感激」。
 *
 * 我们也一样：连续报错该沮丧，但如果当天有过成功，
 * 就变成「担心」而不是「生气」。这不是数值加减，
 * 是**事件重新裁决**。
 */

/** 情绪枚举。值用作 MOOD_FACE 的 key。 */
export const MOOD = Object.freeze({
  NEUTRAL: 'neutral',
  HAPPY: 'happy',
  SURPRISED: 'surprised',
  WORRIED: 'worried',
  FRUSTRATED: 'frustrated',
  CONFUSED: 'confused',
  SHY: 'shy',
  SLEEPY: 'sleepy',
  // ---- 以下素材齐全后才加进来的 ----
  EXCITED: 'excited',
  PROUD: 'proud',
  RELIEVED: 'relieved',
  GRATEFUL: 'grateful',
  EMBARRASSED: 'embarrassed',
  NERVOUS: 'nervous',
  BORED: 'bored',
  SAD: 'sad',
  MOVED: 'moved',
  SMUG: 'smug',
  JEALOUS: 'jealous',
})

/**
 * 情绪 → 视频片段。
 *
 * 移植自 dsh-whale-girl-live2d 的 `MOOD_FACE`，但换成视频名。
 * 原版是 20 个情绪 → 15 个 Live2D 表情；我们是 8 个情绪 → 现有视频。
 *
 * **`neutral` 映射到 null 是关键**——平常状态不压任何表情/动作，
 * 让当前活动的 clip 自己决定长什么样。如果 neutral 也映射到 idle，
 * 那么「在摸鱼时被夸」会突然跳回待机，很出戏。
 */
export const MOOD_FACE = {
  // neutral 不压任何表情 —— 让活动自己的 clip 说了算
  [MOOD.NEUTRAL]: null,

  [MOOD.HAPPY]: 'laugh',
  [MOOD.SURPRISED]: 'surprised',
  [MOOD.WORRIED]: 'worried',
  [MOOD.FRUSTRATED]: 'angry',
  [MOOD.CONFUSED]: 'confused',
  [MOOD.SHY]: 'shy',
  [MOOD.SLEEPY]: 'sleepy',

  [MOOD.EXCITED]: 'excited',
  [MOOD.PROUD]: 'proud',
  [MOOD.RELIEVED]: 'relieved',
  [MOOD.GRATEFUL]: 'grateful',
  [MOOD.EMBARRASSED]: 'embarrassed',
  [MOOD.NERVOUS]: 'nervous',
  [MOOD.BORED]: 'bored',
  [MOOD.SAD]: 'sad',
  [MOOD.MOVED]: 'moved',
  [MOOD.SMUG]: 'smug',
  [MOOD.JEALOUS]: 'jealous',
}

/** 事件的默认时效：30 分钟。超过就不影响判断了。 */
const EVENT_TTL_MS = 30 * 60 * 1000

/**
 * 裁决当前情绪。
 *
 * **这是整个情绪系统的全部逻辑**——没有数值，没有衰减。
 *
 * @param events  [{ type: 'error'|'success'|'poke'|'message', ts }]
 * @param ctx     { hour, now, busy }
 * @returns 情绪名
 */
export function decideMood(events, ctx = {}) {
  const now = ctx.now ?? Date.now()
  const recent = (Array.isArray(events) ? events : []).filter(
    (e) => e && typeof e.ts === 'number' && now - e.ts < EVENT_TTL_MS,
  )

  const errors = recent.filter((e) => e.type === 'error').length
  const successes = recent.filter((e) => e.type === 'success').length

  // ① 连续报错 —— 负面
  if (errors >= 3) {
    // ★ 正向覆盖（pwnagotchi 的 set_grateful）：
    //   如果这段时间里也有过成功，说明不是「她做错了」，
    //   而是「事情不顺利」，那该是担心而不是生气。
    //   用户修好之后看到她松一口气，比看到她甩脸色舒服得多。
    return successes > 0 ? MOOD.WORRIED : MOOD.FRUSTRATED
  }

  if (errors >= 1 && successes === 0) return MOOD.CONFUSED

  // ② 有成功 —— 正面
  if (successes > 0) return MOOD.HAPPY

  // ③ 深夜 —— 困
  if (isSleepy(ctx.hour)) return MOOD.SLEEPY

  return MOOD.NEUTRAL
}

/** 深夜判断。23 点到早上 6 点。 */
function isSleepy(hour) {
  if (!Number.isFinite(hour)) return false
  const h = ((hour % 24) + 24) % 24
  return h >= 23 || h < 6
}

/**
 * 点击反应：根据当前状态选择「被点」的反馈。
 *
 * 这是交互设计里最容易做砸的地方——每次点都一样，
 * 用户点三次就不点了。这些规则让反应有变化。
 *
 * @param opts.activity  当前活动 id
 * @param opts.pokeCount 连续点击次数（由调用方维护）
 * @returns { mood, ms, priority }
 */
export function pokeReaction({ activity, pokeCount = 1 } = {}) {
  // 连续点太多次 → 嗔怪。第 6 次开始无视。
  if (pokeCount >= 6) {
    return { mood: MOOD.FRUSTRATED, ms: 1200, priority: 2, ignore: true }
  }
  // 3~5 次：从「烦」到「真的生气」——用两个不同的素材，
  // 让用户感觉到她情绪在升级，而不是同一张脸重复播
  if (pokeCount >= 5) {
    return { mood: MOOD.FRUSTRATED, clip: 'stubborn', ms: 1600, priority: 5 }
  }
  if (pokeCount >= 3) {
    return { mood: MOOD.FRUSTRATED, clip: 'angry', ms: 1400, priority: 5 }
  }

  // 睡觉被吵醒 → 先懵（揉眼睛的感觉），优先级高才能打断
  if (activity === 'sleep') {
    return { mood: MOOD.CONFUSED, clip: 'rub-eyes', ms: 1500, priority: 5 }
  }

  // 在忙 → 抬头看一眼就继续。时间短，不打断手上的事。
  if (activity === 'work' || activity === 'read' || activity === 'wait') {
    return { mood: MOOD.SURPRISED, ms: 900, priority: 5 }
  }

  // 坐着的时候被点 → 惊讶地抬头
  if (activity?.startsWith?.('sit')) {
    return { mood: MOOD.SURPRISED, clip: 'look-up', ms: 1200, priority: 5 }
  }

  // 默认：先惊讶再害羞。两段式比一直一个表情自然。
  return { mood: MOOD.SHY, ms: 1600, priority: 5 }
}

/**
 * 事件 → 情绪反应。
 *
 * 系统事件（任务完成、报错）触发的短反应。
 */
export function eventReaction(type) {
  switch (type) {
    case 'success':
      return { mood: MOOD.HAPPY, clip: 'laugh', ms: 2200, priority: 5 }
    case 'error':
      return { mood: MOOD.FRUSTRATED, ms: 2400, priority: 8 }
    case 'message':
      return { mood: MOOD.SURPRISED, ms: 1600, priority: 7 }
    default:
      return null
  }
}