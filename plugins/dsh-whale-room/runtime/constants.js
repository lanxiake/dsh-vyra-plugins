/**
 * 宿主层运行时共用常量：消息源、模式、场景、默认偏好、Dock 菜单定义。
 *
 * 菜单顺序遵循「DSH 原有菜单在前，鲸屋自己的在后」：
 *   底部常驻（8）：对话 / 新会话 / 历史会话 / 任务便签 / 子 Agent / 已装插件 / 插件市场 / 设置
 *   「更多」浮层（4）：房间设置 / 休息角 / 玻璃海 / 隐去界面（返回界面）
 */

export const HOST_SOURCE = 'whale-host'
export const FRAME_SOURCE = 'whale-frame'

export const MODES = Object.freeze(['immersive', 'skin'])
export const CAMERA_MODES = Object.freeze(['fixed', 'follow'])
/** Dock 菜单的弹出边：底部 / 左侧 / 右侧 / 顶部 */
export const DOCK_PLACEMENTS = Object.freeze(['bottom', 'left', 'right', 'top'])
export const DOCK_PLACEMENT_LABELS = Object.freeze({ bottom: '底部', left: '左侧', right: '右侧', top: '顶部' })

/** 固定机位自定义视角（相对场景默认构图）的合法范围：yaw/pitch 弧度偏移，zoom 为默认距离倍率。 */
export const CAMERA_VIEW_LIMITS = Object.freeze({
  yaw: Math.PI,
  pitch: Math.PI / 2,
  zoomMin: 0.5,
  zoomMax: 1.7,
})

/** HUD 自由拖动位置（视口 px）保存上限；实际展示时按当前视口夹紧。 */
export const HUD_POSITION_MAX = 10000

export const SCENE_OPTIONS = Object.freeze([
  { id: 'island', label: '晴海小岛' },
  { id: 'glass-water', label: '玻璃海' },
])

export const SCENE_IDS = new Set(SCENE_OPTIONS.map((s) => s.id))

/** 时段光景（对应原型 time-of-day 的 TIME_PRESETS；auto = 跟随本地时间） */
export const TIME_OPTIONS = Object.freeze([
  { id: 'auto', label: '自动' },
  { id: 'dawn', label: '清晨' },
  { id: 'day', label: '白天' },
  { id: 'golden', label: '黄昏' },
  { id: 'night', label: '夜晚' },
])

export const TIME_PHASES = new Set(TIME_OPTIONS.map((t) => t.id))

/** 大肥鱼生活动作（与原型 LIFE_ACTIONS 的 kind 一一对应，经 embed 消息 action 触发） */
export const ACTION_OPTIONS = Object.freeze([
  { id: 'wave', label: '挥手' },
  { id: 'jump', label: '跳跃' },
  { id: 'talk', label: '说话' },
  { id: 'think', label: '思考' },
  { id: 'type', label: '打字' },
  { id: 'eat', label: '吃饭' },
  { id: 'sleep', label: '睡觉' },
])

export const ACTION_IDS = new Set(ACTION_OPTIONS.map((a) => a.id))

/** 默认待办（与旧原型 state.status.todos 一致；之后可在 HUD 里勾选并落盘） */
export const DEFAULT_TODOS = Object.freeze([
  { text: '重构鲸屋 3D 场景', state: 'doing' },
  { text: '写 3D 原型需求', state: 'todo' },
  { text: '更新 0.4.0 发布说明', state: 'done' },
  { text: '整理插件市场索引', state: 'todo' },
].map((t) => Object.freeze({ ...t })))

/** Agent / 任务演示状态（后续可接真实 DSH 会话状态，结构保持不变） */
export const DEFAULT_AGENTS = Object.freeze([
  Object.freeze({ name: '小鲸', task: '写代码', state: 'running' }),
  Object.freeze({ name: '小泡', task: '查资料', state: 'running' }),
  Object.freeze({ name: '小尾', task: '跑测试', state: 'idle' }),
])
export const DEFAULT_TASKS = Object.freeze({ doing: 1, todo: 2, done: 1 })

export const DEFAULT_PREFS = Object.freeze({
  mode: 'immersive',
  scene: 'island',
  surfaceAlpha: 0.15,
  veil: 0.06,
  paused: false,
  officeOpen: true,
  dockExpanded: false,
  /** Dock 弹出位置：bottom / left / right / top */
  dockPlacement: 'bottom',
  /** Dock 沿边位置比例（0..1，0.5 = 该边居中） */
  dockOffset: 0.5,
  hudVisible: true,
  /** HUD 胶囊自定义位置 {x, y}（视口 px）；null = 默认右上角 */
  hudPosition: null,
  cameraMode: 'fixed',
  /** 各场景固定机位自定义视角：{ [sceneId]: { yaw, pitch, zoom } }（相对默认构图） */
  fixedCameraViews: Object.freeze({}),
  /** 瞬态（不落盘）：用户操作人物后自动进入跟随，直到手动切回固定 */
  cameraAutoFollow: false,
  /** 瞬态（不落盘）：隐去工作界面，只留 3D 场景 + Dock + HUD + 浮钮 */
  sceneOnly: false,
  /** 场景时段光景：auto（跟随本地时间）/ dawn / day / golden / night */
  timePhase: 'auto',
  todos: DEFAULT_TODOS,
})

/**
 * 底部 Dock 菜单。
 *   action: 宿主层动作名（见 entries/main.js 的 runAction）
 *   icon:   prototype/src/icons.js 的 DOCK_ICONS key
 *   propId: 点击后让原型里的大肥鱼走向哪个道具（纯氛围，不阻塞原生功能）
 */
export const DOCK_ITEMS = Object.freeze([
  /* ---------- DSH 原生菜单（前） ---------- */
  { id: 'desk', label: '对话', icon: 'chat', action: 'chat', propId: 'desk', native: true },
  { id: 'bottle', label: '新会话', icon: 'sessions.new', action: 'newSession', propId: 'bottle', native: true },
  { id: 'bookshelf', label: '历史会话', icon: 'sessions.list', action: 'sidebar', propId: 'tide', native: true },
  { id: 'memo', label: '任务便签', icon: 'tasks.list', action: 'tasks', propId: 'memo', native: true },
  { id: 'fishtank', label: '子 Agent', icon: 'agents.list', action: 'subagents', propId: 'hologram', native: true },
  { id: 'pegboard', label: '已装插件', icon: 'plugins.list', action: 'plugins', propId: 'tide', native: true },
  { id: 'cart', label: '插件市场', icon: 'plugins.market', action: 'pluginMarket', propId: 'cart', native: true },
  { id: 'toolbox', label: '设置', icon: 'settings.open', action: 'settings', propId: 'toolbox', native: true },
  /* ---------- 鲸屋自有（收在「更多」浮层里） ---------- */
  { id: 'lamp', label: '房间设置', icon: 'room.settings', action: 'roomSettings', propId: 'lamp', native: false },
  { id: 'hammock', label: '休息角', icon: 'room.rest', action: 'rest', propId: 'hammock', native: false },
  { id: 'portal-sea', label: '玻璃海', icon: 'scene:glass-water', action: 'scene', scene: 'glass-water', propId: 'portal-sea', native: false },
  { id: 'focus', label: '隐去界面', icon: 'room.focus', action: 'sceneOnly', propId: null, native: false },
])

export const PREFS_STORAGE_KEY = 'whale.room.prefs.v3'
export const SWITCH_DEBOUNCE_MS = 280