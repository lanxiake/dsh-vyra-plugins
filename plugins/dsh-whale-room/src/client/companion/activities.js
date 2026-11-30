/**
 * 活动表：她在空闲时能做的事。
 *
 * **素材 id 来自 `.anim-build/catalog.json`**（100 个动作的目录）。
 * 这里只声明「哪些动作能当活动用」，不重复描述动作本身的视觉内容。
 *
 * ## 字段
 *
 *   id        唯一标识
 *   label     人类可读的名字（调试用）
 *   clip      素材 id（对应 assets/anim/<clip>.webm）
 *   stand     站位（世界坐标）。null = 留在原地
 *   hold      持续时长区间（秒）。到时后重新调度
 *   weight    随机权重
 *   enter     转场方式：'walk' 走过去 | 'fade' 淡入淡出
 *   requires  出现条件（可选）
 *     hour    [from, to] 或 [[from,to],[from,to]]，支持跨午夜
 *     busy    是否要求 agent 在干活
 *
 * ## 站位点的 x 不要小于 -4
 *
 * 房间图是 2.33:1，在 16:9 屏上 cover 会横向裁切。
 * 实测 x=-5.6 投影到屏幕是 -50px（画面外），角色会被裁掉一半。
 * x=-3.4 投影到约 300px，安全。
 *
 * ## 权重的理由
 *
 * 常态活动的权重必须最高，否则她会显得一直在忙自己的事。
 * 每个偏离 1 的权重都要写理由。
 */

export const ACTIVITIES = [
  /* ==================== 常态：站着 ==================== */

  // 权重 22，占绝对多数——大部分时间她应该就是这个样子。
  {
    id: 'idle',
    label: '发呆',
    clip: 'idle',
    stand: { x: 0, z: 2.04 },   // 地毯中央
    hold: [20, 50],
    weight: 22,
    enter: 'fade',
  },

  // 站着的小动作不需要走动，权重次高——
  // 「她自己待着但有点小动作」是最真实的常态。
  { id: 'breathe', label: '静静呼吸', clip: 'idle-breathe', stand: null, hold: [15, 30], weight: 7, enter: 'fade' },
  { id: 'hum', label: '哼歌', clip: 'idle-hum', stand: null, hold: [15, 35], weight: 6, enter: 'fade' },
  { id: 'look-around', label: '四下张望', clip: 'idle-look-around', stand: null, hold: [12, 25], weight: 6, enter: 'fade' },
  { id: 'sway', label: '轻轻摇摆', clip: 'idle-sway', stand: null, hold: [15, 30], weight: 5, enter: 'fade' },
  { id: 'fidget', label: '扭来扭去', clip: 'idle-fidget', stand: null, hold: [10, 20], weight: 4, enter: 'fade' },
  { id: 'stretch', label: '伸展手指', clip: 'idle-stretch-hands', stand: null, hold: [8, 15], weight: 3, enter: 'fade' },
  { id: 'tiptoe', label: '踮脚', clip: 'idle-tiptoe', stand: null, hold: [8, 15], weight: 3, enter: 'fade' },
  { id: 'tail-wag', label: '摇尾巴', clip: 'idle-tail-wag', stand: null, hold: [10, 20], weight: 3, enter: 'fade' },

  /* ==================== 让开视线 ==================== */

  { id: 'daydream', label: '走神', clip: 'daydream', stand: { x: -3.4, z: 1.4 }, hold: [40, 90], weight: 6, enter: 'walk' },
  { id: 'music', label: '听歌', clip: 'listen-music', stand: { x: -3.4, z: 1.4 }, hold: [45, 120], weight: 5, enter: 'walk' },
  { id: 'window', label: '看窗外', clip: 'look-out-window', stand: { x: -3.4, z: 1.4 }, hold: [30, 70], weight: 4, enter: 'walk' },

  /* ==================== 坐下 ==================== */

  { id: 'sit', label: '抱膝坐着', clip: 'sit', stand: { x: -3.4, z: 1.4 }, hold: [60, 180], weight: 6, enter: 'walk' },
  { id: 'sit-swing', label: '晃腿坐着', clip: 'sit-swing', stand: { x: -3.4, z: 1.4 }, hold: [60, 150], weight: 4, enter: 'walk' },
  { id: 'sit-hug-tail', label: '抱尾巴', clip: 'sit-hug-tail', stand: { x: -3.4, z: 1.4 }, hold: [60, 180], weight: 4, enter: 'walk' },

  /* ==================== 睡觉：只在深夜 ==================== */

  {
    id: 'sleep',
    label: '睡觉',
    clip: 'sleeping',
    stand: { x: -3.4, z: 1.4 },
    hold: [300, 900],
    weight: 8,
    enter: 'walk',
    requires: {
      hour: [23, 7],             // 只在深夜
    },
  },

  /* ==================== 干活：只在 agent 忙时 ==================== */

  {
    id: 'work',
    label: '打字',
    clip: 'typing',
    stand: { x: 0, z: -2.4 },    // 工作区中央圆台前
    hold: [60, 180],
    weight: 12,
    enter: 'walk',
    requires: { busy: true },
  },
  {
    id: 'read',
    label: '看资料',
    clip: 'reading',
    stand: { x: 0, z: -2.4 },
    hold: [45, 120],
    weight: 8,
    enter: 'walk',
    requires: { busy: true },
  },
  {
    id: 'wait',
    label: '等结果',
    clip: 'loading-wait',
    stand: { x: 0, z: -2.4 },
    hold: [20, 60],
    weight: 5,
    enter: 'walk',
    requires: { busy: true },
  },
]

/** 按 id 建索引。 */
export const ACTIVITY_BY_ID = new Map(ACTIVITIES.map((a) => [a.id, a]))

export function getActivity(id) {
  return ACTIVITY_BY_ID.get(id) ?? null
}

/**
 * 从 `hold` 区间里随机出一个时长（毫秒）。
 */
export function holdDuration(activity, random = Math.random) {
  const [lo, hi] = activity?.hold ?? [20, 50]
  return (lo + random() * (hi - lo)) * 1000
}