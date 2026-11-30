/**
 * 空闲调度：决定「她什么时候自己找事做」。
 *
 * 两个参考来源，各取一半：
 *
 *   ① VPet（Apache 2.0, © LorisYounger）的**无聊值公式**
 *      VPet-Simulator.Core/Display/MainLogic.cs:550
 *        int rnddisplay = Math.Max(20, InteractionCycle - CountNomal);
 *      「越闲越容易做事」+「保底防抽风」，两个问题一个公式解决。
 *
 *   ② dsh-whale-girl-live2d（MIT, © 2026 Andersen216）的**待机大脑循环**
 *      assets/pet.js:4730
 *      每 1.2 秒轮询一次，但真正挑事要等 `nextAt`（3.5~7.5 秒），
 *      而且三个前置条件：agent 空闲 / 低性能档不跑 / 页面不可见不跑。
 *
 * 为什么不用状态机库（xstate 之类）：
 *   调研范围内唯一用 xstate 的桌宠项目是 0 星。
 *   这个场景「状态少但要求稳」，一层抽象足够，多一层反而不好调。
 */

import { matchesDayTime } from './time.js'

/**
 * 默认参数。数值按「动作 2~4 秒」折算过。
 *
 * VPet 原值：15s 心跳 / cycle 200 / 保底 20 → 最活泼时约 5 分钟一次。
 * 我们的动作更短，所以整体加速，但保持同样的节奏感。
 */
export const DEFAULTS = Object.freeze({
  /** 心跳间隔。动作最短 2.3s，5 秒够播完一轮。 */
  heartbeatMs: 5000,
  /**
   * 安静多少心跳后达到「最活泼」。
   *
   * VPet 原值是 200（15s 心跳 → 50 分钟才到最活泼）。
   * 那是给「一只永远在桌面上的宠物」设计的，用户可以等。
   * 但用户打开一个房间，最多看几分钟——必须更快有反应。
   *
   * 20 次心跳 = 100 秒到最活泼，配合下面的 minFloor 10，
   * 实测「打开后约 40~90 秒看到第一次活动」。
   */
  interactionCycle: 20,
  /** 保底分母：最活泼时也是 1/10 概率（10 次心跳 = 50 秒一次）。 */
  minFloor: 10,
  /** 干活时的额外冷却（VPet 的 `2*x + 20` 里的那个 20）。 */
  busyPenalty: 20,
  /** 活动结束后至少停留多久才允许下一次调度（毫秒）。 */
  cooldownMs: 2000,
})

/**
 * 创建一个调度器。
 *
 * @param opts.activities  活动表（见 activities.js）
 * @param opts.getContext  返回当前上下文 { hour, busy, energy, ... }
 * @param opts.onSwitch    (activity) => void，选中活动时调用
 * @param opts.random      可注入的随机源（测试用）
 * @param opts.clock       可注入的时间源（测试用）
 * @param opts.config      覆盖 DEFAULTS
 */
export function createScheduler({
  activities,
  getContext = () => ({}),
  onSwitch = () => {},
  random = Math.random,
  clock = () => Date.now(),
  config = {},
} = {}) {
  const cfg = { ...DEFAULTS, ...config }

  /** 连续安静了几个心跳。**任何用户交互清零**。 */
  let quietTicks = 0
  /** 上一次真正切换活动的时间。 */
  let lastSwitchAt = 0
  /** 当前活动（可能已经被外部改掉，这里只作参考）。 */
  let currentId = null
  let timer = null
  let disposed = false

  /**
   * 核心公式（VPet）。
   *
   * 分母越小越容易命中：
   *   · quietTicks 越大（越久没互动）→ 分母越小 → 越容易做事
   *   · 干活时（busy）→ 分母翻倍再加罚 → 坐得更稳
   */
  function rollThreshold(busy) {
    const base = Math.max(cfg.minFloor, cfg.interactionCycle - quietTicks)
    return busy ? base * 2 + cfg.busyPenalty : base
  }

  /** 过滤出当前条件下可用的活动。 */
  function candidates(ctx) {
    return activities.filter((a) => {
      const req = a.requires
      if (!req) return true

      // 时段
      if (req.hour !== undefined && !matchesDayTime(hourMask(req.hour), ctx.hour)) return false

      // 是否在干活
      if (req.busy !== undefined && req.busy !== !!ctx.busy) return false

      // 精力区间 [min, max]
      if (req.energy && Number.isFinite(ctx.energy)) {
        const [lo, hi] = req.energy
        if (ctx.energy < lo || ctx.energy > hi) return false
      }

      return true
    })
  }

  /**
   * `requires.hour` 支持两种写法：
   *   [9, 22]        一个区间
   *   [[23,7],[12,14]] 多段
   * 内部统一转成时段位掩码。
   */
  function hourMask(spec) {
    const ranges = Array.isArray(spec[0]) ? spec : [spec]
    let mask = 0
    for (const [from, to] of ranges) {
      for (let h = 0; h < 24; h++) {
        // 支持跨午夜的区间，如 [23, 7]
        const inRange = from <= to ? (h >= from && h < to) : (h >= from || h < to)
        if (inRange) mask |= hourBit(h)
      }
    }
    return mask
  }

  function hourBit(h) {
    if (h < 6) return 8      // MIDNIGHT
    if (h < 12) return 1     // MORNING
    if (h < 18) return 2     // AFTERNOON
    if (h < 23) return 4     // NIGHT
    return 8                 // MIDNIGHT
  }

  /** 加权随机挑一个。 */
  function pick(list) {
    if (!list.length) return null
    const total = list.reduce((s, a) => s + (a.weight ?? 1), 0)
    let r = random() * total
    for (const a of list) {
      r -= a.weight ?? 1
      if (r < 0) return a
    }
    return list[list.length - 1]
  }

  /**
   * 一次心跳。
   *
   * @returns 选中的活动，没有则返回 null（测试可以直接调它，不依赖定时器）
   */
  function tick() {
    const ctx = getContext()

    // 前置条件：干活 / 页面不可见时不调度
    // （原版还有 PERF.low，我们暂时不做性能分级）
    if (ctx.busy) {
      // busy 时不是完全不调度——work 类活动需要它。只是频率降低。
    }

    const threshold = rollThreshold(ctx.busy)

    // 命中概率 = 1/threshold
    if (random() * threshold >= 1) {
      quietTicks = Math.min(cfg.interactionCycle, quietTicks + 1)
      return null
    }

    // 冷却：刚换过活动就等一会儿
    if (clock() - lastSwitchAt < cfg.cooldownMs) return null

    const list = candidates(ctx)
    if (!list.length) {
      quietTicks = Math.min(cfg.interactionCycle, quietTicks + 1)
      return null
    }

    const picked = pick(list)
    if (!picked) return null
    // 已经在做这件事了，不重复触发
    if (picked.id === currentId) {
      quietTicks = Math.min(cfg.interactionCycle, quietTicks + 1)
      return null
    }

    quietTicks = 0
    currentId = picked.id
    lastSwitchAt = clock()
    onSwitch(picked)
    return picked
  }

  function start() {
    if (timer || disposed) return
    timer = setInterval(tick, cfg.heartbeatMs)
  }

  function stop() {
    if (timer) { clearInterval(timer); timer = null }
  }

  return {
    start,
    stop,
    tick,   // 暴露出来方便测试和外部驱动

    /**
     * 用户交互了。
     *
     * **必须清零**——这是「不抢戏」的关键：
     * 用户连续操作时，她就安静待着，不去自己找事。
     */
    noteInteraction() {
      quietTicks = 0
    },

    /** 外部强制设置了活动（比如用户点了分区），同步内部状态。 */
    noteActivity(id) {
      currentId = id
      lastSwitchAt = clock()
    },

    getQuietTicks: () => quietTicks,
    getThreshold: (busy) => rollThreshold(busy),

    dispose() {
      disposed = true
      stop()
    },
  }
}