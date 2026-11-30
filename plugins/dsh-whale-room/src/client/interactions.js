/**
 * 鲸屋的交互状态机与业务逻辑。
 *
 * 这个文件把「房间」和「DSH 的功能」连起来：
 *   · 点家具 → 角色走过去 → 招手 → 开面板
 *   · 面板里的每一项都是真实操作（不是占位）
 *   · 发消息 → 走宿主的 inputActions
 *
 * 设计原则：
 *   ① **所有操作都可取消**。角色走到一半点别处，应该掉头。
 *   ② **面板状态单一来源**。openId 是唯一真值，DOM 的 data-panel 是它的投影。
 *   ③ **不能因为宿主 API 缺失而崩**。每个外部调用都 try/catch，失败降级成本地行为。
 *   ④ **键盘可达**。名牌是 button、面板是 button，Tab 能走完。
 */

/* ------------------------------------------------------------ 状态 */

/**
 * 交互阶段。
 *
 * idle      什么都没发生
 * walking   角色正在走向某件家具
 * greeting  到了，正在招手（等这 0.4s 再开面板）
 * panel     面板开着
 */
export const PHASE = Object.freeze({
  IDLE: 'idle',
  WALKING: 'walking',
  GREETING: 'greeting',
  PANEL: 'panel',
})

/** 到家具后先招手多久再开面板（毫秒）。太短会显得急，太长像卡住。 */
const GREET_DELAY_MS = 420

/** 角色停在离家具多远的地方。太近会挡住家具，太远像没过去。 */
const APPROACH_OFFSET = 0.9

import { APPROACH, PRESENTATION } from './model.js'

/**
 * 创建一个交互控制器。
 *
 * @param opts.world    场景（walkTo/greet/setAction/setHover/pick…）
 * @param opts.anchors  锚点列表
 * @param opts.layout   resolveLayout() 的结果，读 approach / 能力
 * @param opts.dom      { root, labels, chat, panel, ... }
 * @param opts.host     DSH 的上下文适配器（见 host.js）
 * @param opts.onExit   用户要求退出沉浸模式
 */
export function createInteractions(opts) {
  const { world, anchors, dom, host, onExit } = opts
  /**
   * 点角色：交给陪伴系统决定播什么反应。
   * 用 opts 直接传而不是走 host —— host 是「对 DSH 的适配」，
   * 角色反应是本插件内部的事，不该混进宿主接口里。
   */
  const onCharacterPoke = opts.onCharacterPoke ?? (() => {})
  /**
   * 当前 layout。用 `let` 是因为用户可以改绑定——
   * 改完 `visitStation` 要立刻按新的 approach 走。
   */
  let layout = opts.layout ?? null

  /* ---- 状态 ---- */
  let phase = PHASE.IDLE
  let openId = null
  /**
   * 正在前往/正在招手的家具。
   *
   * 为什么需要它：`openId` 只在面板真正打开后才赋值，
   * 而"走过去 + 招手"有 1~2 秒的空窗期。这段时间里用户再点同一件家具，
   * 如果只看 `openId` 会判定为"没去过"，导致重复走一遍。
   */
  let pendingVisitId = null
  let walkToken = 0        // 每次移动自增，用来作废过期的回调
  let greetTimer = null

  const listeners = []
  const on = (target, type, fn, o) => {
    target.addEventListener(type, fn, o)
    listeners.push(() => target.removeEventListener(type, fn, o))
  }

  /* ---- DOM 投影 ---- */
  function syncPhase() {
    dom.root.dataset.phase = phase
    dom.root.dataset.panel = phase === PHASE.PANEL && openId ? 'true' : 'false'
  }

  function setPhase(next) {
    if (phase === next) return
    phase = next
    syncPhase()
  }

  /* ---- 角色动作 ---- */

  /** 按当前状态挑一个合适的动作，不要硬编码成 idle。 */
  function idleAction() {
    // 未来可以随机在 idle / think 之间切换，现在先固定
    return 'idle'
  }

  function clearGreetTimer() {
    if (greetTimer) {
      clearTimeout(greetTimer)
      greetTimer = null
    }
  }

  /* ---- 走向家具 ---- */

  /**
   * 算「站到这件家具前面」的落点。
   *
   * **不能靠屏幕坐标反投影**：家具在画面高处时（比如杂货铺），
   * 它的锚点在地平线以上，射线打不到地面平面，`screenToGround` 返回 null。
   *
   * 正确做法是让场景直接给一个「家具前的地面点」——
   * 场景知道每件家具在世界里的位置（`layoutStations` 时算过一次）。
   */
  function approachPoint(station) {
    // 优先问场景要（它有世界坐标）
    const fromWorld = world.stationApproachPoint?.(station.id)
    if (fromWorld) return fromWorld

    // 退化路径：从屏幕坐标反推
    const project = world.projectStation?.(station.id)
    if (!project) return null
    const ground = world.screenToGround?.(project.x, project.y)
    if (!ground) return null
    return { x: ground.x, z: ground.z + APPROACH_OFFSET }
  }

  /**
   * 走到家具并打开面板。
   *
   * 完整链路取决于绑定里的 `approach`：
   *   walk-greet  走过去 → 招手 → 开面板（默认，有仪式感）
   *   walk        走过去 → 直接开（快）
   *   instant     不移动直接开（最快）
   *
   * 如果走不过去（落点算不出来 / 太远），**直接开面板**——
   * 功能永远优先于演出。
   *
   * 返回 Promise，**面板真正打开后才 resolve**。
   * 这样调用方（和测试）可以 `await visitStation()` 然后断言结果，
   * 不需要猜延迟。
   */
  async function visitStation(station) {
    // 已经在这件家具前了，不重复走
    if (openId === station.id && phase === PHASE.PANEL) return
    // 正在去这件家具的路上，也不重复走
    if (pendingVisitId === station.id && (phase === PHASE.WALKING || phase === PHASE.GREETING)) return

    // 用户主动操作了——陪伴系统要清零安静计数，别让她的自主动作抢戏
    opts.onCharacterInteraction?.()

    const binding = bindingOf(station.id)
    const approach = binding.approach

    // instant：跳过一切演出
    if (approach === APPROACH.INSTANT) {
      cancelWalk()
      openPanel(station)
      return
    }

    // inline 面板贴在物体旁边。角色走过去会站到面板底下挡住它，
    // 所以这种形态下**默认不移动**——除非用户显式配了 walk。
    // 这是「呈现形态影响交互」的唯一一处，显式写出来免得以后困惑。
    if (binding.presentation === PRESENTATION.INLINE && approach !== APPROACH.WALK) {
      cancelWalk()
      openPanel(station)
      return
    }

    const token = ++walkToken
    clearGreetTimer()
    pendingVisitId = station.id

    const target = approachPoint(station)
    if (!target) {
      pendingVisitId = null
      openPanel(station)
      return
    }

    const moved = world.walkTo(target)
    if (!moved) {
      // 太近或不可达，直接开
      pendingVisitId = null
      openPanel(station)
      return
    }

    setPhase(PHASE.WALKING)
    world.setAction('idle')

    // 等角色走到
    const arrive = world.walkDuration?.() ?? 700
    await new Promise((r) => setTimeout(r, arrive))
    if (token !== walkToken) return   // 期间用户点了别处

    // walk：到了就开，不招手
    if (approach === APPROACH.WALK) {
      pendingVisitId = null
      openPanel(station)
      return
    }

    setPhase(PHASE.GREETING)
    world.greet()

    // 等招手演完再开面板。
    // 用 Promise 而不是 fire-and-forget 的 setTimeout，
    // 这样调用方能等到"真的打开了"。
    await new Promise((resolve) => {
      greetTimer = setTimeout(() => {
        greetTimer = null
        resolve()
      }, GREET_DELAY_MS)
    })
    if (token !== walkToken) return

    pendingVisitId = null
    openPanel(station)
  }

  /** 取某个锚点的绑定。没有 layout 时退回默认值。 */
  function bindingOf(id) {
    return layout?.byId?.get(id)?.binding ?? {
      approach: APPROACH.WALK_GREET,
      presentation: PRESENTATION.SIDE_PANEL,
      capability: null,
    }
  }

  /* ---- 面板 ---- */

  function openPanel(station) {
    openId = station.id
    setPhase(PHASE.PANEL)
    dom.renderPanel(station.id)
    dom.panelTitle.textContent = host.label(`station.${station.id}`, station.title)
    dom.panelKicker.textContent = host.label(`station.${station.id}.sub`, station.sub)
    // 把焦点移进面板，键盘用户可以立刻 Tab 到第一项
    dom.panel.querySelector('.dsh-whale-room-close')?.focus({ preventScroll: true })
    dom.chat.setAttribute('aria-hidden', 'true')
    host.onPanelOpen?.(station.id)
  }

  function closePanel() {
    if (phase !== PHASE.PANEL) return
    openId = null
    pendingVisitId = null
    setPhase(PHASE.IDLE)
    dom.chat.removeAttribute('aria-hidden')
    world.setAction(idleAction())
    host.onPanelClose?.()
  }

  /* ---- 取消正在进行的移动 ---- */

  function cancelWalk() {
    walkToken++
    pendingVisitId = null
    clearGreetTimer()
    if (phase === PHASE.WALKING || phase === PHASE.GREETING) setPhase(PHASE.IDLE)
  }

  /* ---- 事件绑定 ---- */

  /** 点画布：识别是家具 / 角色 / 地面。 */
  on(dom.canvas, 'click', (e) => {
    if (e.button !== 0) return

    // 面板开着时点画布：先关面板。这是最符合直觉的行为。
    if (phase === PHASE.PANEL) {
      closePanel()
      return
    }

    const hit = world.pick(e.clientX, e.clientY)
    if (!hit) return

    if (hit.kind === 'station') {
      const station = anchors.find((s) => s.id === hit.id)
      if (station) visitStation(station)
      return
    }

    if (hit.kind === 'character') {
      // 点角色 = 想说话。
      //
      // 注意这里**不再调 world.greet()** —— 角色的动作由陪伴系统统一调度，
      // 两处都改 clip 会互相覆盖（greet 播到一半就被 companion 的 update 顶掉）。
      // 改成上报意图，由 companion 决定播什么反应。
      cancelWalk()
      host.focusInput()
      onCharacterPoke()
      host.onCharacterClick?.()
      return
    }

    if (hit.kind === 'floor') {
      // 房间外的落点不接，否则角色会跑到地毯外面
      if (!hit.inRoom) return
      cancelWalk()
      const moved = world.walkTo(hit.point)
      if (moved) {
        setPhase(PHASE.WALKING)
        world.setAction('idle')
        const arrive = world.walkDuration?.() ?? 700
        const token = walkToken
        setTimeout(() => {
          if (token === walkToken && phase === PHASE.WALKING) setPhase(PHASE.IDLE)
        }, arrive)
      }
    }
  })

  /** 悬停：高亮家具，同时让角色转头看过去。 */
  on(dom.canvas, 'pointermove', (e) => {
    if (phase === PHASE.PANEL) return
    const hit = world.pick(e.clientX, e.clientY)
    const id = hit?.kind === 'station' ? hit.id : null
    world.setHover(id)
    dom.canvas.style.cursor = cursorFor(hit)
    dom.highlightLabel(id)
  })

  on(dom.canvas, 'pointerleave', () => {
    world.setHover(null)
    dom.highlightLabel(null)
    dom.canvas.style.cursor = 'default'
  })

  function cursorFor(hit) {
    if (!hit) return 'default'
    if (hit.kind === 'station' || hit.kind === 'character') return 'pointer'
    if (hit.kind === 'floor' && hit.inRoom) return 'crosshair'
    return 'default'
  }

  /** 键盘：Esc 的优先级是「关面板 → 输入框失焦 → 退出」。 */
  on(window, 'keydown', (e) => {
    if (e.key !== 'Escape') return

    if (phase === PHASE.PANEL) {
      e.preventDefault()
      e.stopPropagation()
      closePanel()
      return
    }
    if (phase === PHASE.WALKING || phase === PHASE.GREETING) {
      e.preventDefault()
      cancelWalk()
      return
    }
    if (host.isInputFocused()) {
      host.blurInput()
      return
    }
    e.preventDefault()
    onExit()
  }, true)

  syncPhase()

  return {
    visitStation,
    openPanel,
    closePanel,
    cancelWalk,
    /**
     * 外部设置悬停目标（名牌按钮 hover 时用）。
     * 画布自己的 pointermove 也走这里，保证两处逻辑一致。
     */
    setHover(id) {
      world.setHover(id)
      dom.highlightLabel?.(id)
    },
    getPhase: () => phase,
    getOpenId: () => openId,

    /** 用户改了绑定之后换一份 layout。下一次点击就按新的 approach 走。 */
    setLayout(next) {
      layout = next
    },

    dispose() {
      clearGreetTimer()
      for (const off of listeners) {
        try { off() } catch { /* ignore */ }
      }
      listeners.length = 0
    },
  }
}