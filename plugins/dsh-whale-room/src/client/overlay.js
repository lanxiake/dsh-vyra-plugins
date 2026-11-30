/**
 * HTML 覆盖层：名牌、聊天、功能面板。
 *
 * 全部用原生 DOM 写，不用 React——理由：
 *   · three 的渲染循环和 React 的协调模型天生不搭
 *   · 这些元素的生命周期完全由我们控制，不需要虚拟 DOM
 *
 * 这一层是分界线：**凡是渲染出来好看的交给 WebGL，凡是需要输入/无障碍的交给 DOM**。
 */

import { createInteractions } from './interactions.js'
import { createRender } from './render.js'

/**
 * @param root    根容器（.dsh-whale-room-root）
 * @param opts.world        场景
 * @param opts.anchors      锚点列表
 * @param opts.layout       resolveLayout() 的结果（锚点 × 绑定 × 能力）
 * @param opts.host         宿主适配层
 * @param opts.t            本地化函数
 * @param opts.onExit       退出沉浸模式
 */
export function createOverlay(root, opts) {
  const { world, anchors, layout, host, t, onExit } = opts

  const layers = []
  const listeners = []

  const on = (target, type, fn, o) => {
    target.addEventListener(type, fn, o)
    listeners.push(() => target.removeEventListener(type, fn, o))
  }

  /* ---------------------------------------------------------- 名牌 */

  const labelLayer = document.createElement('div')
  labelLayer.className = 'dsh-whale-room-labels'
  root.appendChild(labelLayer)
  layers.push(labelLayer)

  const labels = new Map()
  for (const station of anchors) {
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.className = 'dsh-whale-room-label'
    btn.dataset.station = station.id
    btn.style.setProperty('--accent', station.accent)
    btn.innerHTML = '<strong></strong><span></span>'

    // 名牌同时是键盘入口：Tab 能走到，Enter 能开
    on(btn, 'click', (e) => {
      e.stopPropagation()
      interactions.visitStation(station)
    })
    on(btn, 'pointerenter', () => {
      // 鼠标在名牌上时保持显示（否则移到牌子上它就消失了）
      revealLabels(true)
      interactions.setHover(station.id)
    })
    on(btn, 'pointerleave', () => {
      interactions.setHover(null)
    })

    labelLayer.appendChild(btn)
    labels.set(station.id, btn)
  }

  /**
   * 按当前绑定刷新名牌的样子。
   *
   * 分离出来是因为**用户改绑定后要立刻反映**——不用刷新页面。
   * 没接能力的锚点显示「还没接上」并进入磨砂玻璃态，
   * 让用户一眼看出「这里还能放东西」。
   */
  let currentLayout = layout
  function syncLabels() {
    for (const station of anchors) {
      const btn = labels.get(station.id)
      if (!btn) continue
      const binding = currentLayout?.byId?.get(station.id)?.binding
      const unbound = !binding?.capability

      if (unbound) btn.dataset.unbound = 'true'
      else delete btn.dataset.unbound

      // t() 找不到 key 时返回 key 本身，所以 `|| 默认值` 永远不会触发。
      // 这里显式判断一下，避免界面上出现 "station.unbound" 这种字面量。
      const missing = (key, fallback) => {
        const v = t(key)
        return v === key ? fallback : v
      }

      // 主标题永远是锚点名（书架 / 控制台），不随绑定变——
      // 用户认的是「那件家具」，不是它当前接的功能。
      btn.querySelector('strong').textContent =
        missing(`station.${station.id}`, station.title)
      btn.querySelector('span').textContent = unbound
        ? missing('station.unbound', '还没接上')
        : missing(`station.${station.id}.sub`, station.sub)
    }
  }
  syncLabels()

  function highlightLabel(id) {
    for (const [key, el] of labels) {
      if (key === id) el.dataset.active = 'true'
      else delete el.dataset.active
    }
  }

  /* ---------------------------------------------------------- 菜单按钮 */

  /**
   * 常驻的小按钮，唯一作用是「把名牌叫出来」。
   *
   * 为什么必须有它：
   *   名牌藏起来之后，用户只能靠「鼠标移到画面顶部」发现菜单——
   *   太隐晦了，新用户根本找不到。一个小按钮就解决了可发现性。
   *
   * 放在左上角：避开右上角的退出按钮和右下角的聊天面板。
   */
  const menuBtn = document.createElement('button')
  menuBtn.type = 'button'
  menuBtn.className = 'dsh-whale-room-menu-btn'
  menuBtn.setAttribute('aria-label', t('menu.open') === 'menu.open' ? '菜单' : t('menu.open'))
  menuBtn.setAttribute('aria-expanded', 'false')
  menuBtn.innerHTML = '<span></span><span></span><span></span>'
  root.appendChild(menuBtn)
  layers.push(menuBtn)

  on(menuBtn, 'click', (e) => {
    e.stopPropagation()
    // 点一下：钉住 / 取消钉住。
    // 不看 DOM 当前状态——鼠标移上来时 pointerenter 已经把牌子显示出来了，
    // 那时"当前是显示的"不代表用户想收起。按钮的语义是「钉住」。
    isSticky = !isSticky
    revealLabels(isSticky)
  })
  // 悬停只是预览：让用户看到牌子长什么样，不改变钉住状态
  on(menuBtn, 'pointerenter', () => {
    if (!isSticky) revealLabels(true)
  })

  /* ---------------------------------------------------------- 名牌显隐 */

  /**
   * 名牌默认隐藏，鼠标靠近时才出现。
   *
   * 触发区是**画面上半部**（顶部 18%）。这个高度是刻意的：
   *   · 太高（比如整屏）——牌子一直挂着，等于没隐藏
   *   · 太低——用户永远找不到菜单
   * 上半部也符合直觉：菜单从上面降下来。
   *
   * 进入触发区后**保持 2 秒**再淡出，否则鼠标一抖牌子就闪。
   */
  const LABEL_ZONE_H = 0.18       // 顶部 18% 是触发区
  const LABEL_LINGER_MS = 2000    // 移开后保持多久
  let labelTimer = null
  let labelsShown = false
  /** 用户点了菜单按钮 → 牌子钉住，不自动消失。 */
  let isSticky = false

  /**
   * 显示 / 隐藏名牌。
   *
   * 只管 DOM 和计时器，**不碰 isSticky** —— 那由调用方负责。
   * 这样"悬停预览"和"点击钉住"两条路径不会互相覆盖状态。
   *
   * aria-expanded 跟着实际显示状态走，避免按钮和 DOM 不同步。
   */
  function revealLabels(show) {
    if (labelTimer) { clearTimeout(labelTimer); labelTimer = null }

    if (show) {
      labelsShown = true
      root.dataset.labels = 'shown'
      menuBtn.setAttribute('aria-expanded', 'true')
      return
    }

    menuBtn.setAttribute('aria-expanded', 'false')
    // 延迟隐藏：鼠标短暂划出触发区不该让牌子闪一下
    labelTimer = setTimeout(() => {
      labelTimer = null
      labelsShown = false
      delete root.dataset.labels
    }, LABEL_LINGER_MS)
  }

  /**
   * 鼠标在画面上的移动：判断要不要露出名牌。
   *
   * 用 `pointermove` 挂在 canvas 上而不是 window ——
   * 面板/聊天上的移动不该触发（用户正在用面板）。
   */
  function onStagePointerMove(e) {
    // 用户手动钉住了牌子，就别自动收起
    if (isSticky) return
    const H = root.clientHeight || window.innerHeight
    const inZone = e.clientY < H * LABEL_ZONE_H
    if (inZone) revealLabels(true)
    else if (labelsShown) revealLabels(false)
  }

  const stageCanvas = root.querySelector('.dsh-whale-room-canvas')
  if (stageCanvas) on(stageCanvas, 'pointermove', onStagePointerMove)

  // Tab 也能呼出：键盘用户不能没有入口
  on(window, 'keydown', (e) => {
    if (e.key !== 'Tab') return
    revealLabels(true)
  })

  /* ---------------------------------------------------------- 退按钮 */

  const exitBtn = document.createElement('button')
  exitBtn.type = 'button'
  exitBtn.className = 'dsh-whale-room-exit'
  exitBtn.innerHTML = `${t('exit')} <kbd>Esc</kbd>`
  root.appendChild(exitBtn)
  layers.push(exitBtn)
  on(exitBtn, 'click', () => onExit())

  /* ---------------------------------------------------------- 底部提示 */

  const hints = document.createElement('div')
  hints.className = 'dsh-whale-room-hints'
  hints.innerHTML = `<span><b>${t('hint.tip')}</b></span>`
  root.appendChild(hints)
  layers.push(hints)

  /* ---------------------------------------------------------- 聊天 */

  const chat = document.createElement('div')
  chat.className = 'dsh-whale-room-chat'
  chat.setAttribute('role', 'region')
  chat.setAttribute('aria-label', '对话')
  chat.innerHTML = `
    <div class="dsh-whale-room-chat-head">
      <div class="dsh-whale-room-avatar" aria-hidden="true"></div>
      <div>
        <div class="dsh-whale-room-chat-name">大肥鱼</div>
        <div class="dsh-whale-room-chat-status">${t('chat.status')}</div>
      </div>
    </div>
    <div class="dsh-whale-room-messages" role="log" aria-live="polite"></div>
    <div class="dsh-whale-room-composer">
      <input class="dsh-whale-room-input" type="text"
             placeholder="${t('input.placeholder')}"
             aria-label="${t('input.placeholder')}">
      <button class="dsh-whale-room-send" type="button"
              aria-label="${t('input.send')}">↑</button>
    </div>`
  root.appendChild(chat)
  layers.push(chat)

  const messages = chat.querySelector('.dsh-whale-room-messages')
  const input = chat.querySelector('.dsh-whale-room-input')
  const send = chat.querySelector('.dsh-whale-room-send')

  /**
   * 追加一条消息。
   * 用 textContent 而不是 innerHTML——消息内容来自用户和模型，不能当 HTML。
   */
  function addMessage(text, self = false) {
    const div = document.createElement('div')
    div.className = 'dsh-whale-room-msg'
    if (self) div.dataset.self = 'true'
    div.textContent = String(text ?? '')
    messages.appendChild(div)
    messages.scrollTop = messages.scrollHeight
    return div
  }

  addMessage(t('greeting'))

  /** 发送：先本地回显，再走宿主通道。 */
  async function submitMessage() {
    const text = input.value.trim()
    if (!text) return
    addMessage(text, true)
    input.value = ''
    send.disabled = true

    // 上报给陪伴系统和记忆。
    //
    // **不再调 world.setAction('think')** —— 角色的 clip 由 companion
    // 统一调度。两处都改会互相覆盖（think 播到一半被 companion 的
    // update 顶掉）。让它从 onUserMessage 里决定播什么。
    opts.onUserMessage?.(text)

    try {
      const res = await host.sendMessage(text)
      if (!res.ok) {
        addMessage(`（发送失败：${res.error}）`)
      }
    } finally {
      send.disabled = false
    }
  }

  on(send, 'click', submitMessage)
  on(input, 'keydown', (e) => {
    // 输入法组词中的 Enter 不能当发送
    if (e.key === 'Enter' && !e.isComposing) {
      e.preventDefault()
      submitMessage()
    }
  })

  /* ---------------------------------------------------------- 面板 */

  // 遮罩只给 center-modal 用。放在面板之前（DOM 顺序），
  // 这样面板永远在它上面，不会被盖住。
  const scrim = document.createElement('div')
  scrim.className = 'dsh-whale-room-scrim'
  scrim.dataset.for = 'center-modal'
  root.appendChild(scrim)
  layers.push(scrim)
  on(scrim, 'click', () => interactions.closePanel())

  const panel = document.createElement('div')
  panel.className = 'dsh-whale-room-panel'
  panel.dataset.presentation = 'side-panel'
  panel.setAttribute('role', 'dialog')
  panel.setAttribute('aria-modal', 'false')
  panel.innerHTML = `
    <div class="dsh-whale-room-panel-head">
      <div>
        <div class="dsh-whale-room-panel-kicker"></div>
        <div class="dsh-whale-room-panel-title"></div>
      </div>
      <button class="dsh-whale-room-close" type="button"
              aria-label="${t('panel.close')}">✕</button>
    </div>
    <div class="dsh-whale-room-panel-body"></div>`
  root.appendChild(panel)
  layers.push(panel)

  const panelBody = panel.querySelector('.dsh-whale-room-panel-body')
  const panelTitle = panel.querySelector('.dsh-whale-room-panel-title')
  const panelKicker = panel.querySelector('.dsh-whale-room-panel-kicker')

  /* ---------------------------------------------------------- 抽屉拖拽 */

  /**
   * 底部抽屉的抓手可以上下拖，调整面板高度。
   *
   * 这是真实的交互需求：抽屉默认占 72vh，用户想看房间时想缩小它，
   * 想看长列表时想拉大。给个固定高度永远有一半场景不合适。
   *
   * 实现要点：
   *   · 用 pointer events + setPointerCapture，手指滑出面板也不会丢
   *   · 高度用 px 写到 style 上，所以拖完要清掉 max-height 的 vh 依赖
   *   · 松手后把高度存下来，下次打开还是这个高度（用户调过一次就是偏好）
   */
  let dragStartY = 0
  let dragStartH = 0
  let customSheetHeight = null

  function sheetFraction() {
    // 记住的是「占视口的比例」，换屏幕尺寸后仍然合理
    if (!customSheetHeight) return null
    const H = root.clientHeight || window.innerHeight
    return Math.round((customSheetHeight / H) * 1000) / 10
  }

  function startSheetDrag(e) {
    if (currentPresentation !== 'bottom-sheet') return
    // 关闭按钮和标题里的链接不能变成拖拽起点，否则点不动
    if (e.target?.closest?.('button, a, input, select, textarea')) return
    dragStartY = e.clientY
    dragStartH = panel.getBoundingClientRect().height
    // **捕获要设在 panelHead 上，不是 panel**。
    // 设在 panel 上时，pointermove 会被重定向到 panel，
    // 而监听器挂在 panelHead —— 收不到事件，拖拽静默失败。
    panelHead.setPointerCapture?.(e.pointerId)
    panel.dataset.dragging = 'true'
  }

  function moveSheetDrag(e) {
    if (panel.dataset.dragging !== 'true') return
    // 往上拖 = 变高，所以是减法
    const H = root.clientHeight || window.innerHeight
    const next = dragStartH + (dragStartY - e.clientY)
    // 下限 160px（至少能看见标题），上限 92vh（留点房间在顶上）
    customSheetHeight = Math.max(160, Math.min(H * 0.92, next))
    panel.style.maxHeight = `${customSheetHeight}px`
    panel.style.height = `${customSheetHeight}px`
  }

  function endSheetDrag(e) {
    if (panel.dataset.dragging !== 'true') return
    delete panel.dataset.dragging
    panelHead.releasePointerCapture?.(e.pointerId)
    // 落在很小的位置就当「收起」——下次打开回到默认高度
    if (customSheetHeight !== null && customSheetHeight < 200) {
      customSheetHeight = null
      panel.style.maxHeight = ''
      panel.style.height = ''
    }
  }

  const panelHead = panel.querySelector('.dsh-whale-room-panel-head')
  on(panelHead, 'pointerdown', startSheetDrag)
  on(panelHead, 'pointermove', moveSheetDrag)
  on(panelHead, 'pointerup', endSheetDrag)
  on(panelHead, 'pointercancel', endSheetDrag)

  /* ---------------------------------------------------------- 渲染器 */

  const render = createRender()


  /* ---------------------------------------------------------- 交互 */

  const interactions = createInteractions({
    world,
    anchors,
    layout,
    host,
    onExit,
    // 陪伴系统：点她的反应由 companion 决定
    onCharacterPoke: opts.onCharacterPoke,
    onCharacterInteraction: opts.onCharacterInteraction,
    dom: {
      root,
      canvas: root.querySelector('.dsh-whale-room-canvas'),
      chat,
      panel,
      panelTitle,
      panelKicker,
      panelBody,
      highlightLabel,
      renderPanel,
    },
  })

  /**
   * 渲染某个锚点的面板。
   *
   * 先查绑定 → 再查能力。没绑定 / 能力不存在都显示可读的原因，
   * **不要白屏**——用户会以为是插件坏了。
   *
   * builder 可能是 async 的（要拉数据），所以先清空、显示加载态，
   * 数据到了再替换。用 token 作废过期渲染——
   * 用户可能在这期间已经点了别的家具。
   */
  let renderToken = 0

  /** 当前面板用的是哪种呈现形态。inline 要每帧跟随物体。 */
  let currentPresentation = 'side-panel'
  /** inline 形态跟随哪个锚点。 */
  let inlineAnchorId = null

  /**
   * 把面板切到某种呈现形态。
   *
   * 只改 data 属性和少量内联样式，布局全交给 CSS——
   * 这样加新形态只需要写一条 CSS 规则，不用动这里。
   */
  function applyPresentation(mode, anchorId) {
    currentPresentation = mode
    inlineAnchorId = mode === 'inline' ? anchorId : null
    panel.dataset.presentation = mode
    // 遮罩只服务 center-modal。跟着面板换，别的形态不该让背景变暗。
    scrim.dataset.for = mode

    // 居中浮层是模态的：屏幕阅读器应该把它当对话框
    if (mode === 'center-modal') {
      panel.setAttribute('aria-modal', 'true')
    } else {
      panel.removeAttribute('aria-modal')
    }

    // 换形态时清掉 inline 留下的坐标，否则会带着旧位置滑进来
    if (mode !== 'inline') {
      panel.style.left = ''
      panel.style.top = ''
    } else {
      placeInlinePanel()
    }

    // 底部抽屉：用用户上次拖出来的高度（如果有）
    if (mode === 'bottom-sheet') {
      if (customSheetHeight) {
        panel.style.height = `${customSheetHeight}px`
        panel.style.maxHeight = `${customSheetHeight}px`
      } else {
        panel.style.height = ''
        panel.style.maxHeight = ''
      }
    } else if (customSheetHeight) {
      // 换成别的形态要把拖拽留下的尺寸清掉，否则会带着固定高度
      panel.style.height = ''
      panel.style.maxHeight = ''
    }
  }

  /**
   * inline 形态：把面板摆到物体旁边。
   *
   * 位置每帧重算（相机会呼吸，物体在屏幕上会微微移动）。
   *
   * 三档优先级，每一档都要保证**整块面板在视口内**：
   *   ① 物体下方 24px —— 默认，最自然
   *   ② 物体上方 24px —— 下方放不下时翻上去
   *   ③ 两侧都不够 —— 把面板压到「较大那一侧」的高度，内部滚动
   *
   * ③ 是必须的：物体在画面正中且面板很长时，上下都不够，
   * 硬钳到 top=16 会让面板底边跑出屏幕，用户看不到最后一屏内容。
   */
  function placeInlinePanel() {
    if (currentPresentation !== 'inline' || !inlineAnchorId) return
    const W = root.clientWidth || window.innerWidth

    // 窄屏下 CSS 已经把 inline 变成底部抽屉了。
    // 这时候还写 left/top 会和 CSS 打架（面板会飘到中间去）。
    if (W <= 900) {
      panel.style.left = ''
      panel.style.top = ''
      panel.style.maxHeight = ''
      panel.dataset.side = ''
      return
    }

    const p = world.projectStation?.(inlineAnchorId)
    if (!p) return

    const H = root.clientHeight || window.innerHeight
    const pw = panel.offsetWidth || 320
    const GAP = 24
    const EDGE = 16

    /*
     * 纵向排布要同时避开**名牌**——名牌就在物体 anchor 上，
     * 面板直接盖在物体位置会把名牌压住（用户就看不到自己点的是哪了）。
     * 名牌大约 34px 高，所以"下方"的起点要再往下让半个牌子的高度。
     */
    const LABEL_HALF = 22
    const belowStart = p.y + LABEL_HALF + GAP
    const aboveEnd = p.y - LABEL_HALF - GAP

    // 横向：以物体为中心，钳进视口
    const left = Math.max(EDGE, Math.min(W - pw - EDGE, p.x - pw / 2))

    // 先清掉上一帧可能留下的高度限制，量到真实内容高度
    panel.style.maxHeight = ''
    const ph = panel.offsetHeight || 320

    const belowRoom = H - EDGE - belowStart     // 下方可用高度
    const aboveRoom = aboveEnd - EDGE           // 上方可用高度

    let top
    let side
    if (ph <= belowRoom) {
      top = belowStart
      side = 'below'
    } else if (ph <= aboveRoom) {
      top = aboveEnd - ph
      side = 'above'
    } else {
      // 两侧都不够：选空间大的那侧，把高度压到它的容量
      if (belowRoom >= aboveRoom) {
        top = belowStart
        side = 'below'
        panel.style.maxHeight = `${Math.max(160, belowRoom)}px`
      } else {
        top = EDGE
        side = 'above'
        panel.style.maxHeight = `${Math.max(160, aboveRoom)}px`
      }
    }

    // 尾巴要朝物体：面板在下方时尾巴朝上，在上方时朝下
    panel.dataset.side = side
    // 尾巴的横向位置也要对准物体（面板可能被钳到视口边缘，物体不在正中了）
    const tailX = Math.max(16, Math.min(pw - 28, p.x - left - 6))
    panel.style.setProperty('--tail-x', `${tailX}px`)

    panel.style.left = `${left}px`
    panel.style.top = `${Math.max(EDGE, top)}px`
  }

  async function renderPanel(id) {
    const token = ++renderToken
    panelBody.replaceChildren()

    const item = currentLayout?.byId?.get(id)
    const capability = item?.capability

    // 呈现形态由绑定决定。没有 layout 时退回默认的右侧抽屉。
    applyPresentation(item?.binding?.presentation ?? 'side-panel', id)

    if (!item) {
      panelBody.appendChild(render.empty('这里还没有东西'))
      return
    }
    if (!capability) {
      panelBody.appendChild(render.empty(
        t('panel.unbound') === 'panel.unbound' ? '这个位置还没接上功能' : t('panel.unbound'),
      ))
      panelBody.appendChild(render.note(
        currentLayout?.missing?.includes(id)
          ? '绑定的功能不存在，可能是提供它的插件被卸载了。'
          : '可以去控制台的「房间设置」里把它接到某个功能上。',
      ))
      return
    }

    try {
      const nodes = await capability.render({
        render,
        host,
        world,
        chat: (text) => addMessage(text),
        close: () => interactions.closePanel(),
        // 设置面板要用：当前房间长什么样、能改什么。
        // 用 getter 而不是传值——用户改一次绑定时这里要能读到最新的。
        get layout() { return currentLayout },
        get bindings() { return opts.getBindings?.() ?? {} },
        capabilities: opts.capabilities,
        onBindingsChange: opts.onBindingsChange,
        onReset: opts.onReset,
        onOpenSettings: opts.onOpenSettings,
      })
      if (token !== renderToken) return
      if (!Array.isArray(nodes)) return
      panelBody.replaceChildren(...nodes)
      // 内容变了，高度也变了——inline 形态要重新算一次位置
      placeInlinePanel()
    } catch (error) {
      if (token !== renderToken) return
      panelBody.replaceChildren(render.empty(`面板出错了：${error?.message ?? error}`))
    }
  }

  /* ---------------------------------------------------------- 名牌跟随 */

  /**
   * 名牌离画面边缘至少留多少像素。
   *
   * 房间图是 2.33:1，在 16:9 屏上 cover 会横向裁切，贴边的锚点
   * （休息区、娱乐区）算出来的 x 会跑到画面外，名牌只剩半个字。
   * 这里把位置钳进安全区——**宁可牌子偏一点，也不能看不见**。
   */
  const LABEL_SAFE_MARGIN = 76

  function placeLabels() {
    const positions = world.labelPositions?.() ?? {}
    const W = root.clientWidth || window.innerWidth
    const H = root.clientHeight || window.innerHeight

    for (const [id, btn] of labels) {
      const p = positions[id]
      if (!p) continue
      // 用名牌自身宽度算钳制范围，别让长名字被切掉
      const halfW = (btn.offsetWidth || 120) / 2
      const x = Math.min(W - halfW - 8, Math.max(halfW + 8, p.x))
      const y = Math.min(H - 30, Math.max(LABEL_SAFE_MARGIN, p.y))
      btn.style.left = `${x}px`
      btn.style.top = `${y}px`
    }
  }

  let raf = 0
  let disposed = false
  function tickLabels() {
    if (disposed) return
    raf = requestAnimationFrame(tickLabels)
    placeLabels()
    // inline 面板跟着物体走。相机会呼吸，不每帧重算会漂。
    placeInlinePanel()
  }
  tickLabels()

  return {
    interactions,
    addMessage,
    renderPanel,
    placeLabels,

    /** 收起名牌并解除钉住。切到 native 视图时调用——要**立即**收，不等 2 秒延迟。 */
    closeLabels() {
      isSticky = false
      labelsShown = false
      if (labelTimer) { clearTimeout(labelTimer); labelTimer = null }
      delete root.dataset.labels
      menuBtn.setAttribute('aria-expanded', 'false')
    },

    /**
     * 换一份 layout（用户改了绑定）。
     *
     * 做两件事：刷新名牌的「还没接上」状态；如果当前面板正开着，
     * 重渲染一次——用户可能刚把自己正在看的那个功能解绑了。
     */
    setLayout(next) {
      currentLayout = next
      interactions.setLayout?.(next)
      syncLabels()
      const openId = interactions.getOpenId?.()
      if (openId) renderPanel(openId)
    },

    dispose() {
      disposed = true
      cancelAnimationFrame(raf)
      interactions.dispose()
      for (const off of listeners) {
        try { off() } catch { /* ignore */ }
      }
      listeners.length = 0
      for (const el of layers) el.remove()
      layers.length = 0
    },
  }
}