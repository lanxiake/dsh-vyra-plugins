/**
 * 晴海小岛 · 天气模型（v0.13，迁自开船游戏「玻璃海」）
 *
 * 8 种天气状态（clear / fair / overcast / rain / storm / fog / hurricane / tornado），
 * 数值沿用开船游戏的 cover / wind / waves / rain / gray / fogMul / lightning / dark 模型：
 *   · 自动缓慢轮换（WX_NEXT 图，龙卷/飓风很稀有），每次切换 19–26s smoothstep 渐变；
 *   · 雷闪（lightning>0.35 时随机双脉冲闪光，世界光/云层/海面一起亮）；
 *   · 雨后放晴 / 手动触发 → 彩虹；
 *   · 海上龙卷（tornado 时生成水龙卷，过渡淡入淡出）；
 *   · 每帧把平滑后的风力 / 风向写进共享风场 islandWind。
 * 这里只维护「数值状态」，画面表现由 atmosphere / ocean / weather-fx / main 光照分别消费。
 */

import { islandWind } from './wind.js';

export const WEATHER_KEYS = Object.freeze(['cover', 'wind', 'waves', 'rain', 'gray', 'fogMul', 'lightning', 'dark']);

export const WEATHER_PRESETS = Object.freeze({
  clear: Object.freeze({ cover: 0.16, wind: 0.42, waves: 0.7, rain: 0, gray: 0.0, fogMul: 0.9, lightning: 0, dark: 0.0, label: '万里无云' }),
  fair: Object.freeze({ cover: 0.44, wind: 0.56, waves: 0.98, rain: 0, gray: 0.04, fogMul: 1.0, lightning: 0, dark: 0.0, label: '微风和煦' }),
  overcast: Object.freeze({ cover: 0.84, wind: 0.68, waves: 1.14, rain: 0, gray: 0.55, fogMul: 1.3, lightning: 0, dark: 0.12, label: '阴云密布' }),
  rain: Object.freeze({ cover: 0.95, wind: 0.78, waves: 1.24, rain: 0.6, gray: 0.72, fogMul: 1.5, lightning: 0, dark: 0.22, label: '细雨绵绵' }),
  storm: Object.freeze({ cover: 1.0, wind: 0.94, waves: 1.62, rain: 1.0, gray: 0.86, fogMul: 1.9, lightning: 1, dark: 0.36, label: '雷雨交加' }),
  fog: Object.freeze({ cover: 0.45, wind: 0.28, waves: 0.62, rain: 0, gray: 0.8, fogMul: 4.6, lightning: 0, dark: 0.1, label: '海雾弥漫' }),
  hurricane: Object.freeze({ cover: 1.0, wind: 1.0, waves: 2.12, rain: 1.0, gray: 0.9, fogMul: 1.8, lightning: 0.35, dark: 0.42, label: '狂风飓风' }),
  tornado: Object.freeze({ cover: 1.0, wind: 1.0, waves: 1.92, rain: 0.7, gray: 0.88, fogMul: 1.7, lightning: 0.8, dark: 0.4, label: '海上龙卷' }),
});

export const WEATHER_NAMES = Object.freeze(Object.keys(WEATHER_PRESETS));

const WEATHER_NEXT = {
  clear: ['fair', 'fair', 'fog'],
  fair: ['clear', 'fair', 'overcast', 'rain', 'fog'],
  overcast: ['fair', 'rain', 'rain', 'storm', 'clear'],
  rain: ['overcast', 'fair', 'storm'],
  storm: ['rain', 'overcast', 'hurricane', 'rain'],
  fog: ['fair', 'clear', 'overcast'],
  hurricane: ['rain', 'fair', 'tornado'],
  tornado: ['rain', 'overcast'],
};

const WET = { rain: 1, storm: 1, hurricane: 1, tornado: 1 };
const STORMY = { storm: 1, hurricane: 1, tornado: 1 };

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const clamp01 = (v) => clamp(v, 0, 1);
const damp = (a, b, k, dt) => a + (b - a) * (1 - Math.exp(-k * dt));
const smooth = (t) => t * t * (3 - 2 * t);

export function createWeather({ start = 'fair', auto = true } = {}) {
  const startName = WEATHER_PRESETS[start] ? start : 'fair';
  const state = { name: startName, label: WEATHER_PRESETS[startName].label };
  for (const k of WEATHER_KEYS) state[k] = WEATHER_PRESETS[startName][k];
  state.flash = 0;
  state.rainbow = 0;
  state.tornado = 0;
  state.windDir = islandWind.dir;
  state.transitioning = false;

  const from = {};
  for (const k of WEATHER_KEYS) from[k] = state[k];
  let targetName = startName;
  let target = WEATHER_PRESETS[startName];
  let t = 1;
  let dur = 19;
  let prevLabel = state.label;

  let autoOn = auto !== false;
  let timer = 58 + Math.random() * 30; // 开场先稳定一阵，方便看默认海景
  let localTime = 0;
  let nightAmt = 0; // v0.14：宿主夜间（DSH 深色主题）时自动天气偏向晴朗，避免星空被阴雨遮没

  let windAng = 0.9;
  let pendingRainbow = false;
  let rainbowAmt = 0;
  let rainbowT = 0;
  let tornadoAmt = 0;
  const flash = { at: -99, intensity: 0 };
  let nextLightning = 2.6;

  islandWind.setWind(state.wind, windAng);
  if (t >= 1) islandWind.snap(state.wind, windAng);

  function triggerRainbow(seconds = 24) {
    rainbowT = Math.max(rainbowT, seconds);
    rainbowAmt = Math.max(rainbowAmt, 0.02);
  }

  function triggerLightning() {
    flash.at = localTime;
    const age = Math.max(0, localTime - flash.at);
    const base = Math.max(Math.exp(-age * 12) * 0.95, Math.exp(-Math.abs(age - 0.17) * 30) * 0.8);
    flash.intensity = base * Math.max(0.45, state.lightning || 0.6);
    state.flash = flash.intensity;
  }

  function nextWeather() {
    // v0.14：夜里自动轮换只放晴 / 微风，偶尔薄云；雨雷雾飓风龙卷留给白天或用户手动切换
    if (nightAmt > 0.55) {
      const roll = Math.random();
      const n = roll < 0.62 ? 'clear' : roll < 0.94 ? 'fair' : 'overcast';
      setWeather(n);
      return n;
    }
    const opts = WEATHER_NEXT[targetName] || ['fair'];
    let n = opts[Math.floor(Math.random() * opts.length)];
    // 龙卷 / 飓风保持稀有：自动轮换时大概率降级成普通雨/多云
    if (n === 'tornado' && Math.random() < 0.55) n = 'rain';
    if (n === 'hurricane' && Math.random() < 0.3) n = 'overcast';
    setWeather(n);
    return n;
  }

  /**
   * 切换天气。默认 19–26s 平滑过渡；snap=true 时立即切到目标状态（调试/手动选择天气用）。
   * @param {string} name
   * @param {{ snap?: boolean }} [opts]
   */
  function setWeather(name, opts = {}) {
    const snap = !!opts.snap;
    if (!WEATHER_PRESETS[name]) return false;
    if (name === targetName && t >= 1) {
      if (!snap) timer = 28 + Math.random() * 18;
      return true;
    }
    const prevName = targetName;
    const wasWet = !!WET[prevName] || state.rain > 0.2;
    for (const k of WEATHER_KEYS) from[k] = state[k];
    prevLabel = state.label;
    state.name = name;
    targetName = name;
    target = WEATHER_PRESETS[name];
    dur = STORMY[name] ? 26 : name === 'fog' ? 24 : 19;
    t = snap ? 1 : 0;
    timer = STORMY[name] ? 26 + Math.random() * 12 : 30 + Math.random() * 22;
    pendingRainbow = wasWet && !WET[name] && (name === 'fair' || name === 'clear');
    if (STORMY[name] || target.lightning > 0.3) {
      nextLightning = Math.min(nextLightning, localTime + 1.0 + Math.random() * 1.8);
    }
    if (snap) {
      for (const k of WEATHER_KEYS) state[k] = target[k];
      state.label = target.label;
      tornadoAmt = name === 'tornado' ? 1 : 0;
      state.tornado = tornadoAmt;
      islandWind.snap(state.wind, windAng);
      if (pendingRainbow) {
        pendingRainbow = false;
        triggerRainbow();
      }
      if (name === 'tornado' || name === 'storm') triggerLightning();
    }
    state.transitioning = t < 1;
    return true;
  }

  function setAuto(v) {
    autoOn = !!v;
    if (autoOn) timer = 40 + Math.random() * 26;
    return autoOn;
  }

  function setNight(v) {
    nightAmt = clamp01(v ?? 0);
  }

  /**
   * 逐帧推进天气。dt 秒；暂停动画时不会被调用（天气也会停在当前帧）。
   */
  function update(dt, time = 0) {
    const d = clamp(dt || 0, 0, 0.1);
    localTime += d;

    if (autoOn) {
      timer -= d;
      if (timer <= 0) nextWeather();
    }

    if (t < 1) {
      t = Math.min(1, t + d / Math.max(dur, 1));
      state.transitioning = t < 1;
    }
    const e = t >= 1 ? 1 : smooth(t);
    if (t >= 1) {
      for (const k of WEATHER_KEYS) state[k] = target[k];
      state.label = target.label;
    } else {
      for (const k of WEATHER_KEYS) state[k] = from[k] + (target[k] - from[k]) * e;
      state.label = t > 0.62 ? target.label : prevLabel;
    }
    state.name = targetName;

    // 龙卷在场淡入淡出（具体水龙卷外观由 weather-fx 用 tornado 量驱动）
    const tTor = targetName === 'tornado' ? 1 : 0;
    tornadoAmt = damp(tornadoAmt, tTor, 0.75, d);
    if (Math.abs(tornadoAmt - tTor) < 0.003) tornadoAmt = tTor;
    state.tornado = tornadoAmt;

    // 雨后 / 手动彩虹
    if (pendingRainbow && t >= 0.86) {
      pendingRainbow = false;
      triggerRainbow();
    }
    if (rainbowT > 0) {
      rainbowT -= d;
      rainbowAmt = Math.min(1, rainbowAmt + d * 0.45);
    } else if (rainbowAmt > 0) {
      rainbowAmt = Math.max(0, rainbowAmt - d * 0.32);
    }
    state.rainbow = rainbowAmt;

    // 风向缓慢偏转 + 阵风由 wind.sample 提供
    windAng += (Math.sin(localTime * 0.045) * 0.6 + 0.35) * d * 0.1;
    state.windDir = windAng;
    islandWind.setWind(state.wind, windAng);
    islandWind.update(d, localTime);

    // 雷电：lightning > 0.35 时随机双脉冲闪光
    if (state.lightning > 0.35 && localTime > nextLightning) {
      nextLightning = localTime + 2.6 + Math.random() * 5.5;
      flash.at = localTime;
    }
    const age = localTime - flash.at;
    if (age >= 0 && age < 0.6) {
      flash.intensity =
        Math.max(Math.exp(-age * 12) * 0.95, Math.exp(-Math.abs(age - 0.17) * 30) * 0.8) * state.lightning;
    } else {
      flash.intensity = 0;
    }
    state.flash = flash.intensity;
  }

  function getInfo() {
    const out = { name: state.name, label: state.label, auto: autoOn, transitioning: t < 1, progress: +t.toFixed(3) };
    for (const k of WEATHER_KEYS) out[k] = state[k];
    out.flash = state.flash;
    out.rainbow = state.rainbow;
    out.tornado = state.tornado;
    out.windDir = state.windDir;
    return out;
  }

  return {
    state,
    presets: WEATHER_PRESETS,
    names: WEATHER_NAMES,
    update,
    setWeather,
    nextWeather,
    setAuto,
    setNight,
    triggerRainbow,
    triggerLightning,
    getInfo,
    get auto() {
      return autoOn;
    },
    get targetName() {
      return targetName;
    },
  };
}