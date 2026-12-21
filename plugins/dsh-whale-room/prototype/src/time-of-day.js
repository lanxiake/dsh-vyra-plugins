/**
 * 晴海小岛时间系统：本地时段（清晨 / 白天 / 黄昏 / 夜晚）+ DSH 深色主题强制夜晚。
 *
 * 只描述「目标氛围」数据：颜色、灯光、曝光、Bloom、调色；渲染层逐帧插值应用，
 * 场景外壳（天空 / 星星 / 夜灯 / 生物）通过 timeHandlers 同步 night 系数。
 */

export const TIME_PHASES = Object.freeze(['dawn', 'day', 'golden', 'night'])

export const TIME_PHASE_LABELS = Object.freeze({
  dawn: '清晨',
  day: '白天',
  golden: '黄昏',
  night: '夜晚',
})

export const TIME_PRESETS = Object.freeze({
  dawn: {
    night: 0,
    skyTint: 0xffd9c8,
    bg: 0xb7d6ee,
    fog: 0xeadff0,
    fogDensity: 0.0012,
    hemiSky: 0xffe9dc,
    hemiGround: 0xe6d2be,
    hemiIntensity: 0.86,
    dirColor: 0xffcf9f,
    dirIntensity: 1.62,
    fillColor: 0xbcd4ff,
    fillIntensity: 0.42,
    exposure: 1.04,
    bloomStrength: 0.28,
    bloomThreshold: 0.88,
    saturation: 1.03,
    contrast: 1.02,
    vignette: 0.12,
    tint: [1.02, 0.99, 0.97],
  },
  day: {
    night: 0,
    skyTint: 0xffffff,
    bg: 0xbfe8f7,
    fog: 0xdff2f6,
    fogDensity: 0.0011,
    hemiSky: 0xeaf7ff,
    hemiGround: 0xf3e2c6,
    hemiIntensity: 0.9,
    dirColor: 0xfff3da,
    dirIntensity: 2.05,
    fillColor: 0xbfe4ff,
    fillIntensity: 0.5,
    exposure: 1.06,
    bloomStrength: 0.26,
    bloomThreshold: 0.9,
    saturation: 1.02,
    contrast: 1.02,
    vignette: 0.12,
    tint: [1.01, 1.0, 0.985],
  },
  golden: {
    night: 0,
    skyTint: 0xffc48b,
    bg: 0xe8bd9a,
    fog: 0xf4cfaa,
    fogDensity: 0.00125,
    hemiSky: 0xffddc2,
    hemiGround: 0xdcae8c,
    hemiIntensity: 0.88,
    dirColor: 0xffb267,
    dirIntensity: 2.0,
    fillColor: 0x9fb9ff,
    fillIntensity: 0.4,
    exposure: 1.04,
    bloomStrength: 0.34,
    bloomThreshold: 0.84,
    saturation: 1.06,
    contrast: 1.03,
    vignette: 0.14,
    tint: [1.045, 0.985, 0.93],
  },
  night: {
    night: 1,
    skyTint: 0x1d3158,
    bg: 0x071226,
    fog: 0x0b1a36,
    fogDensity: 0.00135,
    hemiSky: 0x3d5b8f,
    hemiGround: 0x1a2236,
    hemiIntensity: 0.78,
    dirColor: 0x9dbcf8,
    dirIntensity: 0.95,
    fillColor: 0x2b4a7a,
    fillIntensity: 0.34,
    exposure: 1.0,
    bloomStrength: 0.56,
    bloomThreshold: 0.62,
    saturation: 1.03,
    contrast: 1.04,
    vignette: 0.2,
    tint: [0.9, 0.95, 1.08],
  },
})

/** 仅按本地钟点判断时段（5–8 清晨，8–16:30 白天，16:30–19:20 黄昏，其余夜晚）。 */
export function phaseForHour(hour) {
  const h = ((Number(hour) % 24) + 24) % 24
  if (h >= 5 && h < 8) return 'dawn'
  if (h >= 8 && h < 16.5) return 'day'
  if (h >= 16.5 && h < 19.33) return 'golden'
  return 'night'
}

/**
 * 解析当前应该呈现的时段。
 *   · override 显式指定时优先（测试 / 调试用）
 *   · DSH 深色主题强制进入夜晚
 *   · 其余按本地时间
 */
export function resolveTimePhase({ dark = false, date = new Date(), override = null } = {}) {
  if (override && Object.prototype.hasOwnProperty.call(TIME_PRESETS, override)) return override
  if (dark) return 'night'
  const hour = date.getHours() + date.getMinutes() / 60 + date.getSeconds() / 3600
  return phaseForHour(hour)
}

/** 给测试 / 调试看的时段摘要。 */
export function timeSummary(phase) {
  return {
    phase,
    label: TIME_PHASE_LABELS[phase] ?? phase,
    night: TIME_PRESETS[phase]?.night ?? 0,
  }
}