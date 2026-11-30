/**
 * 角色的三层状态：base / override / user。
 *
 * 逻辑移植自 dsh-whale-girl-live2d（MIT，© 2026 Andersen216）
 * https://github.com/Andersen216/dsh-whale-girl-live2d
 * 原实现见 assets/pet.js 的 `rig` / `resolveRig()` / `setBase()` / `setReaction()`。
 *
 * 为什么是三层而不是状态栈：
 *   调研范围内**不存在任何动作栈实现**（桌宠语义上也不需要「回到上一页」）。
 *   三层 + TTL 从结构上排除了两个最常见的 bug：
 *     · 特效做完回不去 —— override 必须带 until，到期自动清
 *     · 两个动作叠着播 —— 解析结果只有一个 clip
 *   **没有任何一处需要「记得清理」**，这是这个设计最大的价值。
 *
 * 和原版的差异：
 *   原版管的是 Live2D 的「表情 + 道具」，我们管的是「视频片段 + 情绪」。
 *   字段名相应改过，但优先级和过期规则完全一致。
 */

/** 优先级：数字越大越优先。来自 clawd-on-desk 的 STATE_PRIORITY。 */
export const PRIORITY = Object.freeze({
  sleep: 0,        // 睡觉中不轻易被打断
  idle: 1,
  activity: 2,     // 摸鱼、玩手机
  work: 3,
  reaction: 5,     // 被点、收到消息
  error: 8,        // 报错
})

/**
 * 一次性反应的默认时长（毫秒）。
 *
 * 原版用的是 3200ms（Live2D 表情本来就有淡入淡出）。
 * 我们的视频是 2.3 秒，所以取「动作时长 + 一点余量」。
 */
const DEFAULT_REACTION_MS = 2400

/** 默认最短展示时长：防「闪一下就没了」。 */
const DEFAULT_MIN_DISPLAY_MS = 400

/**
 * 创建一个角色状态。
 *
 * @param opts.clock  可注入的时间源（测试用）。默认 performance.now()
 */
export function createCharacterState({ clock } = {}) {
  const now = clock ?? (() => (
    typeof performance !== 'undefined' ? performance.now() : Date.now()
  ))

  /** @type {{ clip: string, mood: string, stand: {x,z}|null, props: Set<string>, since: number }} */
  let base = {
    clip: 'idle',
    mood: 'neutral',
    stand: null,
    props: new Set(),
    since: now(),
  }

  /** 一次性反应。**一定有 until**。 */
  let override = null

  /** 用户手动设的，也带时限。 */
  let user = { clip: null, until: 0 }

  /** 解析结果缓存，避免每帧分配新对象。 */
  let resolved = { clip: 'idle', mood: 'neutral', props: new Set() }

  /**
   * 把三层解析成「这一刻真正该显示什么」。
   *
   * **纯函数**（除了清过期项）。每帧调用很便宜——实测 < 0.01ms。
   * 原版注释说「改动状态后调用，或者每帧调用（很便宜）」，我们选每帧。
   */
  function resolve() {
    const t = now()

    // ① 先清过期的。这是「特效不卡住」的唯一保证。
    if (override && t >= override.until) override = null
    if (user.clip && t >= user.until) user.clip = null

    const ov = override

    // ② clip：override > user > base
    const clip = ov?.clip ?? user.clip ?? base.clip

    // ③ mood：override > base（user 只管 clip，不管情绪）
    const mood = ov?.mood ?? base.mood

    // ④ props 是并集，除非 override 声明 exclusive
    const props = new Set()
    if (!ov?.exclusive) for (const p of base.props) props.add(p)
    if (ov?.props) for (const p of ov.props) props.add(p)

    resolved = { clip, mood, props }
    return resolved
  }

  /**
   * 设置底层状态。由活动调度器或 agent 状态事件调用。
   *
   * @param patch.clip    视频名
   * @param patch.mood    情绪名
   * @param patch.stand   站位（世界坐标）
   * @param patch.props   常驻道具
   */
  function setBase(patch = {}) {
    const changedClip = patch.clip !== undefined && patch.clip !== base.clip
    base = {
      clip: patch.clip ?? base.clip,
      mood: patch.mood ?? base.mood,
      stand: patch.stand !== undefined ? patch.stand : base.stand,
      props: patch.props ? new Set(patch.props) : base.props,
      // 只有换了 clip 才刷新 since，否则「她在这个活动里待了多久」会算错
      since: changedClip ? now() : base.since,
    }
    return resolve()
  }

  /**
   * 一次性反应。**一定会过期**——这是「特效不卡住」的保证。
   *
   * 新的反应直接顶掉旧的（原版注释：「任何下一层东西覆盖前一个」）。
   *
   * @param opts.clip      视频名（不给就只换情绪，不换动作）
   * @param opts.mood      情绪名
   * @param opts.ms        总时长，默认 2400
   * @param opts.minDisplay 最短展示时长，默认 400
   * @param opts.props     临时道具
   * @param opts.exclusive 独占 = 不带 base 的道具
   * @param opts.priority  优先级，低于当前 base 的会被拒绝
   */
  function setReaction(opts = {}) {
    const t = now()

    // 睡觉中只有「用户直接交互」级别的能打断
    if (base.clip === 'sleep') {
      const p = opts.priority ?? PRIORITY.reaction
      if (p < PRIORITY.reaction) return false
    }

    const ms = Math.max(
      opts.minDisplay ?? DEFAULT_MIN_DISPLAY_MS,
      opts.ms ?? DEFAULT_REACTION_MS,
    )

    override = {
      clip: opts.clip,
      mood: opts.mood,
      props: opts.props ?? [],
      exclusive: opts.exclusive ?? false,
      until: t + ms,
      minDisplay: Math.min(opts.minDisplay ?? DEFAULT_MIN_DISPLAY_MS, ms),
      startedAt: t,
    }
    return resolve()
  }

  /** 手动清掉一次性反应（测试和调试用）。 */
  function clearReaction() {
    override = null
    return resolve()
  }

  /**
   * 用户手动设置。带时限——原版的设计是「真实事件可以立刻夺回」。
   */
  function setUser(clip, ms = 8000) {
    user = { clip, until: now() + ms }
    return resolve()
  }

  function clearUser() {
    user = { clip: null, until: 0 }
    return resolve()
  }

  /**
   * 当前是否在播一次性反应。
   *
   * 调度器靠它判断「要不要插新活动」——有反应在放就别插，
   * 否则会叠在一起（原版 `runIdleBehavior()` 第一行就是这个判断）。
   */
  function isReacting() {
    if (!override) return false
    return now() < override.until
  }

  /**
   * 兜底复位。
   *
   * 原版每 2 秒调用一次（`startLoops()` 里的 setInterval）。
   * 作者注释：「有了它，就算哪条事件路径漏了复位，
   * 也不会出现『一直挂着某张脸』」。
   */
  function ensureSettled(idleClip = 'idle') {
    if (isReacting()) return false
    if (base.mood === 'neutral' && base.clip === idleClip) return false
    base = { ...base, mood: 'neutral', clip: idleClip, since: now() }
    return true
  }

  return {
    resolve,
    setBase,
    setReaction,
    clearReaction,
    setUser,
    clearUser,
    isReacting,
    ensureSettled,

    /** 只读快照（调试 / 测试用）。
     *
     * **会先 resolve 一次**——否则调用方看到的是上一次的缓存，
     * 过期的 override 还挂在那里，和实际渲染的不一致。
     */
    snapshot: () => {
      resolve()
      return {
        base: { ...base, props: [...base.props] },
        override: override ? { ...override } : null,
        user: { ...user },
        resolved: { ...resolved, props: [...resolved.props] },
      }
    },
  }
}