/**
 * 时间感知：把一天切成四段，用位标志表示。
 *
 * 逻辑移植自 VPet（Apache 2.0，© LorisYounger）
 * https://github.com/LorisYounger/VPet
 * 原实现见 VPet-Simulator.Windows.Interface/Mod/ClickText.cs 的 `DayTime` 枚举。
 *
 * 为什么用位标志而不是枚举：
 *   一个活动可能「早晨和下午都能做」，位标志可以直接 OR 起来表达。
 *   枚举就得写成数组再 includes，麻烦且容易写错。
 *
 * **默认值是 ALL（15）** —— 这是原版最关键的一个设计。
 *   它让「时间限定」变成**可选增强，不是必填负担**：
 *   20 个活动里只有 3~4 个需要标注时段，其余不写就等于「全时段有效」。
 *   如果默认是某个具体时段，每个活动都得被迫标注，维护成本立刻翻倍。
 */

export const DAY_TIME = Object.freeze({
  MORNING: 1,    // 6~12
  AFTERNOON: 2,  // 12~18
  NIGHT: 4,      // 18~23
  MIDNIGHT: 8,   // 23~6
})

/** 全时段。对应 VPet 里 `dayTime = 15` 的默认值。 */
export const ALL = DAY_TIME.MORNING | DAY_TIME.AFTERNOON | DAY_TIME.NIGHT | DAY_TIME.MIDNIGHT

/**
 * 给一个小时数（0~23）返回对应的时段位。
 *
 * 分界点和 VPet 一致：6 / 12 / 18 / 23。
 * 注意 23~6 都算 MIDNIGHT——深夜横跨午夜，不是从 0 点开始算的。
 */
export function dayTimeOf(hour) {
  const h = ((Number(hour) % 24) + 24) % 24   // 支持负数和 >24 的输入
  if (h < 6) return DAY_TIME.MIDNIGHT
  if (h < 12) return DAY_TIME.MORNING
  if (h < 18) return DAY_TIME.AFTERNOON
  if (h < 23) return DAY_TIME.NIGHT
  return DAY_TIME.MIDNIGHT
}

/** 某个时段是否落在允许的掩码里。 */
export function matchesDayTime(mask, hour) {
  if (mask === undefined || mask === null) return true   // 没标注 = 全时段
  return (mask & dayTimeOf(hour)) !== 0
}

/**
 * 时段的语义名，用于调试和日志。
 */
export function dayTimeName(mask) {
  if (mask === ALL) return 'all'
  const names = []
  if (mask & DAY_TIME.MORNING) names.push('morning')
  if (mask & DAY_TIME.AFTERNOON) names.push('afternoon')
  if (mask & DAY_TIME.NIGHT) names.push('night')
  if (mask & DAY_TIME.MIDNIGHT) names.push('midnight')
  return names.join('|') || 'none'
}

/**
 * 灯光色温：不同时段给场景不同的色调。
 *
 * 这是「场景即状态」里最容易见效的一条——不需要任何 DSH 接口，
 * 只要知道现在几点，房间就能「活」起来。
 *
 * 注意：**不改背景视频**（视频是别人画好的，改不了色），
 * 改的是叠加在它上面的光效层。
 */
const LIGHT_BY_TIME = {
  [DAY_TIME.MIDNIGHT]: { tint: 0xffb877, intensity: 0.55, label: '深夜' },
  [DAY_TIME.NIGHT]: { tint: 0xffd4a0, intensity: 0.78, label: '傍晚' },
  [DAY_TIME.MORNING]: { tint: 0xfff0dd, intensity: 0.92, label: '早晨' },
  [DAY_TIME.AFTERNOON]: { tint: 0xffffff, intensity: 1.0, label: '午后' },
}

/** 按小时返回该时段的灯光参数。 */
export function lightForHour(hour) {
  return LIGHT_BY_TIME[dayTimeOf(hour)] ?? LIGHT_BY_TIME[DAY_TIME.AFTERNOON]
}

/**
 * 是否「该困了」。
 *
 * 深夜或凌晨算困。这个判断驱动打哈欠 / 睡觉的调度，
 * 不需要精确的昼夜节律——用户看到的就是「深夜她犯困」这个直觉。
 */
export function isSleepyHour(hour) {
  const t = dayTimeOf(hour)
  return t === DAY_TIME.MIDNIGHT
}