/**
 * 微动作：她待着的时候偶尔做的小动作。
 *
 * ## 为什么需要这一层
 *
 * 100 个素材里，真正能当「活动」用的只有 20 个左右（够长、能循环）。
 * 剩下 80 个是**短动作**——点头、歪头、眨眼、比心、伸懒腰。
 *
 * 这些是让她「像活的」的关键：一个人站着不动 30 秒会很假，
 * 但偶尔歪一下头、看一眼别处，就完全不一样了。
 *
 * ## 和 Reaction 的区别
 *
 *   Reaction  用户触发的（点击、收到消息）—— 有明确的原因
 *   微动作    她自发的（无缘无故）—— 没有原因，就是活着
 *
 * 两者共用同一套 `setReaction` 机制（带 TTL，自动过期），
 * 但触发条件完全不同：微动作是随机的，而且**不会打断活动**。
 *
 * ## 频率
 *
 * 不能太频繁——一直眨眼点头会很诡异。
 * 实测合适的是「平均 12~25 秒一次」，而且只在「平静的活动」里出现：
 * 走路、干活时不加，那样会显得手忙脚乱。
 */

/**
 * 可以在活动中插入微动作的活动。
 *
 * **走路和干活不在此列**——那些时候她本来就在做具体的事，
 * 再加小动作会显得手忙脚乱。
 */
const CALM_ACTIVITIES = new Set([
  'idle',
  'breathe',
  'hum',
  'look-around',
  'sway',
  'fidget',
  'stretch',
  'tiptoe',
  'tail-wag',
  'daydream',
  'music',
  'window',
  'sit',
  'sit-swing',
  'sit-hug-tail',
])

/**
 * 微动作表。每条有 `weight` 控制出现频率。
 *
 * 挑素材的原则：
 *   · 短（< 2 秒）—— 太长的微动作会打乱节奏
 *   · 不需要特定姿态 —— 站着坐着都成立
 *   · 不改变位置
 */
export const MICRO_ACTIONS = [
  // ---- 中性：最常出现 ----
  { clip: 'blink-slow', weight: 20, ms: 1800 },   // 慢慢眨眼
  { clip: 'tilt-head', weight: 14, ms: 2200 },    // 歪头
  { clip: 'look-around', weight: 10, ms: 2000 },  // 看别处
  { clip: 'look-up', weight: 8, ms: 1800 },       // 抬头
  { clip: 'look-down', weight: 8, ms: 1800 },     // 低头
  { clip: 'nod', weight: 6, ms: 1600 },           // 点头
  { clip: 'hum-note', weight: 6, ms: 2000 },      // 哼一声
  { clip: 'listen', weight: 5, ms: 2200 },        // 侧耳听
  { clip: 'scratch-head', weight: 4, ms: 2000 },  // 挠头

  // ---- 可爱：权重低一些，少了才珍贵 ----
  { clip: 'wink', weight: 3, ms: 1600 },          // 眨眼
  { clip: 'puff-cheeks', weight: 3, ms: 2000 },   // 鼓腮
  { clip: 'heart-hands', weight: 2, ms: 2200 },   // 比心

  // ---- 身体状态：偶尔 ----
  { clip: 'yawn', weight: 3, ms: 2600 },          // 打哈欠
  { clip: 'stretch-hands', weight: 2, ms: 2000 }, // 伸展
  { clip: 'sneeze', weight: 1, ms: 1600 },        // 打喷嚏
]

const TOTAL_WEIGHT = MICRO_ACTIONS.reduce((s, a) => s + a.weight, 0)

/**
 * 挑一个微动作。
 *
 * @param random 可注入随机源
 * @returns { clip, ms } 或 null
 */
export function pickMicroAction(random = Math.random) {
  let r = random() * TOTAL_WEIGHT
  for (const a of MICRO_ACTIONS) {
    r -= a.weight
    if (r <= 0) return a
  }
  return MICRO_ACTIONS[0]
}

/**
 * 这个活动期间允许插微动作吗。
 */
export function allowsMicroActions(activityId) {
  return CALM_ACTIVITIES.has(activityId)
}

/** 微动作的间隔区间（毫秒）。太频繁会很诡异。 */
const GAP_RANGE = [12000, 25000]

/**
 * 创建一个微动作调度器。
 *
 * 独立于主调度器（scheduler.js）：
 *   · 主调度器决定「做什么活动」——分钟级
 *   · 这个决定「活动中的小动作」——秒级
 *
 * 分开的理由：它们的节奏差一个数量级，混在一起会让参数调不动。
 *
 * @param opts.isCalm     () => 当前活动是否允许微动作
 * @param opts.isBusy     () => 是否正在转场 / 走路
 * @param opts.onMicro    (clip, ms) => void
 */
export function createMicroActionScheduler({
  isCalm = () => true,
  isBusy = () => false,
  onMicro = () => {},
  random = Math.random,
  clock = () => Date.now(),
} = {}) {
  let nextAt = 0
  let timer = null
  let disposed = false

  function scheduleNext() {
    const [lo, hi] = GAP_RANGE
    nextAt = clock() + lo + random() * (hi - lo)
  }

  /** 一次检查。测试可以直接调。 */
  function tick() {
    if (disposed) return null
    const now = clock()
    if (now < nextAt) return null
    // 忙的时候不打断——但也不重置计时，不然一忙完就立刻冒一个
    if (isBusy() || !isCalm()) {
      return null
    }

    const action = pickMicroAction(random)
    scheduleNext()
    onMicro(action.clip, action.ms)
    return action
  }

  return {
    start() {
      if (timer || disposed) return
      scheduleNext()
      // 1 秒检查一次足够——微动作本来就是秒级的
      timer = setInterval(tick, 1000)
    },
    stop() {
      if (timer) { clearInterval(timer); timer = null }
    },
    tick,
    /** 活动切换时调用：重置计时，避免刚坐下就冒一个动作。 */
    reset() { scheduleNext() },
    nextAt: () => nextAt,
    dispose() {
      disposed = true
      this.stop()
    },
  }
}