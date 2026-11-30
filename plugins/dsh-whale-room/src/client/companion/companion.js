/**
 * 陪伴系统的装配层。
 *
 * 把四个纯逻辑模块接成一个门面：
 *   state.js      三层状态（做什么、什么情绪）
 *   scheduler.js  什么时候自己找事做
 *   activities.js 能做什么
 *   time.js       现在几点、灯光该多暖
 *
 * 这个文件**只做接线，不做判断**。
 * 「她该做什么」的判断在 scheduler / state 里，「看起来什么样」在场景里。
 * 这样每一层都能单独测，出问题也容易定位。
 */

import { createCharacterState, PRIORITY } from './state.js'
import { createScheduler } from './scheduler.js'
import { ACTIVITIES, getActivity, holdDuration } from './activities.js'
import { lightForHour, isSleepyHour, dayTimeOf } from './time.js'
import { decideMood, pokeReaction, eventReaction, MOOD_FACE } from './moods.js'
import { createMemoryStore } from './memory/store.js'
import { extract, looksResolved, keywordsOf } from './memory/extract.js'
import { buildGreetingContext, renderMemoryContext } from './memory/recall.js'
import { consolidate } from './memory/consolidate.js'
import { createAgentWatcher } from './agent-watcher.js'
import { createMicroActionScheduler, allowsMicroActions } from './micro-actions.js'

/** agent 状态 → base 情绪 */
const AGENT_MOOD = {
  idle: 'neutral',
  working: 'thinking',
  error: 'frustrated',
  done: 'happy',
}

/**
 * @param opts.world     场景（walkTo / setLights）
 * @param opts.character 角色（setClip / setFacing）
 * @param opts.getAgentStatus  () => 'idle' | 'working' | 'error' | 'done'
 * @param opts.getHour          () => 0~23，默认取本地时间
 * @param opts.onActivity       活动切换回调（调试/测试用）
 * @param opts.clock            可注入时钟
 * @param opts.random           可注入随机源
 * @param opts.config           覆盖调度参数
 */
export function createCompanion({
  world,
  character,
  /** 宿主适配层。用来探测 agent 状态（listSubagents）。 */
  host = null,
  getAgentStatus = () => 'idle',
  getHour = () => new Date().getHours(),
  onActivity = () => {},
  clock,
  random,
  config = {},
} = {}) {
  const state = createCharacterState({ clock })

  /** 当前活动 id。和 state.base.clip 分开记——活动是语义，clip 是素材。 */
  let currentActivityId = 'idle'
  /** 活动到期的时间。到点回 idle。 */
  let holdUntil = 0
  /** 上次应用的灯光时段，避免每帧重复设。 */
  let lastDayTime = null
  let disposed = false
  /** 上次算情绪的时间。情绪不该秒级跳动，2 秒一次足够。 */
  let lastMoodAt = 0

  /**
   * 事件队列：情绪裁决的输入。
   *
   * 只存最近 30 分钟（`decideMood` 内部会过滤），所以队列长度有上限。
   * 每次写入时顺便裁掉过期的，避免无限增长。
   */
  const events = []
  /** 连续点击计数 + 上次点击时间。2 秒内算连续。 */
  let pokeCount = 0
  let lastPokeAt = 0
  /**
   * 距离上次提炼记忆过了多少轮对话。
   *
   * 不在每轮提炼——那是 Memobase 说的「hot path 上不做事」。
   * 每 10 轮跑一次，或者会话结束时跑（目前只做了前者）。
   */
  let turnsSinceConsolidate = 0
  const CONSOLIDATE_EVERY = 10

  const nowMs = clock ?? (() => Date.now())

  /** 压一条事件。裁掉超过 30 分钟的，队列不会无限长。 */
  function pushEvent(type) {
    const t = nowMs()
    events.push({ type, ts: t })
    // 30 分钟前的丢掉。用 filter 原地替换（数组很小，几毫秒的开销可忽略）
    const cutoff = t - 30 * 60 * 1000
    let keep = 0
    for (let i = 0; i < events.length; i++) {
      if (events[i].ts >= cutoff) events[keep++] = events[i]
    }
    events.length = keep
  }

  /**
   * 长期记忆。
   *
   * 默认纯 localStorage + 关键词打标，**不调用任何模型**。
   * 调研结论：Memobase 的 buffer 思路（不每轮写）+ 关键词打标
   * 在几百条量级下已经够用，先跑真实数据再决定要不要加模型。
   */
  const memory = createMemoryStore(
    undefined,                                   // 默认 localStorage
    (msg) => console.warn(`[whale-room] ${msg}`),
    clock ?? (() => Date.now()),
  )
  memory.load()

  /**
   * agent 状态由 watcher 驱动，不直接读 getAgentStatus。
   *
   * 为什么：`getAgentStatus` 是个纯函数，每次问一次答一次；
   * 而我们要的是「状态什么时候变了」。watcher 负责探测，
   * 这里只接收归一化后的结果。
   */
  let agentStatus = getAgentStatus()

  /**
   * 处理 agent 的一次性事件（完成 / 报错）。
   *
   * 抽成局部函数而不是对象方法，因为 watcher 在对象字面量构造之前
   * 就要用到它——`this.onAgentStatus` 那时候还不存在。
   */
  function handleAgentEvent(status) {
    if (status === 'error' || status === 'done') {
      const type = status === 'error' ? 'error' : 'success'
      pushEvent(type)
      const r = eventReaction(type)
      if (r) state.setReaction(r)
      return
    }

    // idle / working 改 base 情绪，不播一次性反应
    const mood = AGENT_MOOD[status]
    if (mood) state.setBase({ mood })
  }

  const watcher = createAgentWatcher({
    host,
    onStatus: (s) => {
      agentStatus = s
      // 开始干活 → 如果她正在闲着，应该往工作区走
      if (s === 'working' && currentActivityId === 'idle') {
        // 不强制切活动——调度器会在下一次心跳挑 work 类活动。
        // 这里只清掉 quietTicks，让她更快进入工作状态。
        scheduler.noteInteraction()
      }
    },
    onEvent: (type) => {
      // 一次性事件：完成 / 报错。
      // 用局部函数而不是 this.onAgentStatus —— 对象字面量还没构造完。
      handleAgentEvent(type)
    },
  })

  /**
   * 微动作调度器：她待着的时候偶尔做个小动作。
   *
   * 和主调度器分开——它们节奏差一个数量级：
   *   主调度器决定「做什么活动」（分钟级）
   *   这个决定「活动中的小动作」（秒级）
   *
   * 混在一起会让参数调不动。
   */
  const micro = createMicroActionScheduler({
    isCalm: () => allowsMicroActions(currentActivityId),
    // 转场中不插——会打断淡入淡出
    isBusy: () => world?.isTransitioning?.() === true,
    onMicro: (clip, ms) => {
      // 用 setReaction，自动带 TTL，到点她自然回到活动
      state.setReaction({ clip, ms, priority: PRIORITY.activity })
    },
    clock: clock ?? (() => Date.now()),
    random,
  })

  const scheduler = createScheduler({
    activities: ACTIVITIES,
    getContext: () => ({
      hour: getHour(),
      busy: agentStatus !== 'idle',
    }),
    onSwitch: (activity) => enterActivity(activity),
    clock: clock ?? (() => Date.now()),
    random,
    config,
  })

  /**
   * 进入一个活动。
   *
   * 顺序很重要：**先走动，再换 clip**。
   * 反过来的话会看到她「先换了衣服再走路」——走路的 clip 会被这里覆盖掉。
   *
   * 转场方式由 `moveTo` 按距离自动选：
   *   · 近处走过去（< 3 米）
   *   · 远处淡出淡入（≥ 3 米）
   * 活动表里的 `enter: 'fade'` 可以强制用淡入淡出。
   */
  function enterActivity(activity) {
    if (!activity || disposed) return
    currentActivityId = activity.id
    onActivity(activity)

    const stand = activity.stand

    if (stand) {
      // 优先用带转场的 moveTo；没有就退回 walkTo（兼容测试替身）
      if (typeof world?.moveTo === 'function') {
        world.moveTo(stand, { fade: activity.enter === 'fade' })
      } else if (typeof world?.walkTo === 'function') {
        world.walkTo(stand)
      }
    }

    state.setBase({
      clip: activity.clip,
      stand: stand ?? state.snapshot().base.stand,
    })

    // 刚换了活动，重置微动作计时——不然会刚坐下就冒一个动作
    micro.reset()

    const ms = holdDuration(activity, random ?? Math.random)
    holdUntil = (clock ?? (() => Date.now()))() + ms
  }

  /** 回到 idle。活动到期或被打断时调用。 */
  function backToIdle() {
    const idle = getActivity('idle')
    currentActivityId = 'idle'
    holdUntil = 0
    if (idle) {
      state.setBase({ clip: idle.clip, stand: idle.stand })
      onActivity(idle)
    }
  }

  /**
   * 每帧调用。把状态推给角色和场景。
   *
   * 极其便宜（纯函数 + 几个比较），可以放心每帧跑。
   */
  function update() {
    if (disposed) return

    const now = (clock ?? (() => Date.now()))()

    // ① 活动到期 → 回 idle
    if (holdUntil && now >= holdUntil) {
      backToIdle()
    }

    // ② 按时间调灯光（只在时段变化时才真的设）
    const hour = getHour()
    const dt = dayTimeOf(hour)
    if (dt !== lastDayTime) {
      lastDayTime = dt
      world?.setLights?.(lightForHour(hour))
    }

    // ③ 情绪裁决：事件 → base 情绪。
    //
    // 只在「没有一次性反应在播」时更新——否则会把「被点后的害羞」
    // 立刻覆盖成「neutral」，用户就看不到反应了。
    //
    // 也不必每帧算：`decideMood` 要遍历事件数组，虽然很小但没必要。
    // 每 2 秒算一次足够（情绪本来就不该秒级跳动）。
    if (!state.isReacting() && now - lastMoodAt > 2000) {
      lastMoodAt = now
      const mood = decideMood(events, { now, hour: getHour() })
      const snap = state.snapshot()
      if (snap.base.mood !== mood) {
        // 情绪 → 片段。neutral 映射到 null，表示「不压动作，让活动自己决定」
        const face = MOOD_FACE[mood] ?? null
        state.setBase(face ? { mood, clip: face } : { mood })
      }
    }

    // ④ 把解析结果推给角色
    const r = state.resolve()
    character?.setClip?.(r.clip)
  }

  return {
    update,
    scheduler,

    /**
     * 用户跟她互动了。
     *
     * 两件事：清零安静计数（不抢戏）+ 兜底复位（别挂着奇怪的动作）。
     */
    onUserInteraction() {
      scheduler.noteInteraction()
      state.ensureSettled('idle')
    },

    /**
     * 用户发了一条消息。
     *
     * 做三件事：
     *   ① 清零调度（不抢戏）
     *   ② 播「说话」的动作
     *   ③ 抽取记忆 —— **但不是每条都记**
     *
     * 记忆写入的时机参考 Memobase 的 buffer 思路：
     * 不在热路径上写，只在「这句话有内容」时才记。
     * `extract()` 会过滤掉「嗯」「好的」这类寒暄。
     */
    onUserMessage(text) {
      scheduler.noteInteraction()

      // 用户说话时她应该看着你，不是继续摸鱼
      state.setReaction({ clip: 'talk', mood: 'neutral', ms: 2400, priority: PRIORITY.reaction })

      // ① 先看是不是「回应了某个 pending schedule」。
      //    「搞定了」「已经提交了」这类回复要把对应的事件标记为已解决——
      //    否则她会一直问同一个问题。
      if (looksResolved(text)) {
        const pending = buildGreetingContext(
          { events: memory.get().events },
          { now: nowMs() },
          1,
        )
        for (const m of pending.memories) {
          if (m.kind === 'schedule' && m.resolvedAt == null) {
            memory.resolveEvent(m.id)
          }
        }
      }

      // ② 抽取并存入。不值得记的会被 extract 过滤掉。
      const e = extract(text, nowMs())
      if (e) memory.addEvent(e)

      // ③ 低频提炼：每 10 轮把事件归纳成画像和反思。
      //
      // 为什么不一有事件就提炼：画像是「稳定的特征」，
      // 刚说一句「好累」不该立刻变成「用户经常很累」。
      // 攒够一批再看，判断才靠谱。
      turnsSinceConsolidate += 1
      if (turnsSinceConsolidate >= CONSOLIDATE_EVERY) {
        turnsSinceConsolidate = 0
        consolidate(memory, { now: nowMs() })
      }
    },

    /**
     * 拿「主动问候」要用的上下文。
     *
     * 返回的 prompt 片段可以直接拼进系统提示词。
     * `hasFollowUp` 为 true 时，问候语应该带一句跟进
     * （「昨天那个 deadline 跑完了吗」）——那是养成感最强的地方。
     */
    getGreetingContext(query = '') {
      const ctx = buildGreetingContext(
        memory.get(),
        { now: nowMs(), keywords: keywordsOf(query) },
        3,
      )
      return {
        ...ctx,
        prompt: renderMemoryContext(ctx.memories),
      }
    },

    /** 记忆库（调试 / 用户手动查看）。 */
    memory: {
      stats: () => memory.stats(),
      get: () => memory.get(),
      add: (e) => memory.addEvent(e),
      resolve: (id) => memory.resolveEvent(id),
      clear: () => memory.clear(),
      /** 手动触发提炼（调试 / 测试用）。 */
      consolidate: () => consolidate(memory, { now: nowMs() }),
    },

    /**
     * 点击反应。
     *
     * 规则在 `moods.pokeReaction()` 里——这里只负责翻译成状态操作。
     * 用 setReaction 自动带 TTL，**不需要任何清理代码**，
     * 到期她自然回到 base。这是三层设计最省心的地方。
     */
    onPoke() {
      scheduler.noteInteraction()

      // 连续点击计数：2 秒内算连续，超过就重新开始。
      // 阈值参考调研：3 次开始有变化，6 次开始无视。
      const t = nowMs()
      if (t - lastPokeAt > 2000) pokeCount = 0
      lastPokeAt = t
      pokeCount++

      const r = pokeReaction({ activity: currentActivityId, pokeCount })

      // 点太多次 → 她开始无视。这是有意的：连续戳同一个东西本来就很烦。
      if (r.ignore) {
        state.setReaction({ mood: r.mood, ms: r.ms, priority: r.priority })
        return
      }

      // 睡觉被吵醒：先中断活动，再播反应——否则醒来还躺在沙发上
      if (currentActivityId === 'sleep') {
        state.setReaction({ mood: r.mood, ms: r.ms, priority: r.priority })
        backToIdle()
        return
      }

      state.setReaction({ mood: r.mood, ms: r.ms, priority: r.priority })
    },

    /** agent 状态变了（运行中 / 报错 / 完成）。 */
    onAgentStatus(status) {
      handleAgentEvent(status)
    },

    /**
     * 造一个临时 watcher（测试用）。
     *
     * 真实 DSH 的 subagent API 在预览环境拿不到，
     * 但归一化逻辑要能验——所以允许注入一个假 host。
     */
    /** 微动作调度器（调试 / 测试用）。 */
    _microForTest: () => micro,

    /** 直接设 base clip（调试 / 截图用）。 */
    _setBaseForTest(patch) {
      return state.setBase(patch)
    },

    _watcherForTest(hostLike, onEvent) {
      return createAgentWatcher({
        host: hostLike,
        onStatus: () => {},
        onEvent: onEvent ?? (() => {}),
      })
    },

    /** 当前在做什么（调试 / 测试用）。 */
    getActivity: () => currentActivityId,
    getState: () => state.snapshot(),

    /**
     * 一行诊断信息。e2e 和手动调试都靠它。
     *
     * `quiet` 和 `threshold` 是判断「她为什么不动」的关键：
     * 如果 quiet 一直涨但 threshold 不降，说明公式错了；
     * 如果 threshold 降到底也不动，说明概率被别的条件挡住了。
     */
    status: () => ({
      activity: currentActivityId,
      quiet: scheduler.getQuietTicks(),
      threshold: scheduler.getThreshold(agentStatus !== 'idle'),
      reacting: state.isReacting(),
      clip: state.resolve().clip,
      mood: state.resolve().mood,
      hour: getHour(),
      events: events.length,
      pokeCount,
      agent: agentStatus,
      microNext: micro.nextAt(),
    }),

    start() {
      scheduler.start()
      watcher.start()
      micro.start()
    },
    stop() {
      scheduler.stop()
      watcher.stop()
      micro.stop()
    },

    dispose() {
      disposed = true
      watcher.dispose()
      micro.dispose()
      scheduler.dispose()
    },
  }
}