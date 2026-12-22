/**
 * 晴海小岛 · 共享风场（v0.13）
 *
 * 天气系统每帧把「风力 / 风向」写进来，椰叶、流云、海面浪幅、帆船、风铃/风车、
 * 落花飞叶与雨丝都从这里采样同一阵风，整个小岛的风感才一致。
 * 纯确定性函数（由时间 t 算阵风包络），暂停动画时风也会一起冻结。
 */

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const damp = (a, b, k, dt) => a + (b - a) * (1 - Math.exp(-k * dt));

export const islandWind = {
  /** 平滑后的风力（0 = 无风，~1 = 强风；weather.wind 量程 0.26–1.0） */
  speed: 0.56,
  /** 风吹去的方向（弧度）：x = sin(dir), z = cos(dir) */
  dir: 0.9,
  targetSpeed: 0.56,
  targetDir: 0.9,

  /** 设置目标风力与风向（weather.update 每帧调用，内部做阻尼过渡） */
  setWind(speed, dir) {
    if (Number.isFinite(speed)) this.targetSpeed = clamp(speed, 0, 1.6);
    if (Number.isFinite(dir)) this.targetDir = dir;
  },

  /** 立即对齐（切天气快照 / 初始化时用） */
  snap(speed, dir) {
    if (Number.isFinite(speed)) {
      this.targetSpeed = clamp(speed, 0, 1.6);
      this.speed = this.targetSpeed;
    }
    if (Number.isFinite(dir)) {
      this.targetDir = dir;
      this.dir = dir;
    }
  },

  reset() {
    this.speed = 0.56;
    this.dir = 0.9;
    this.targetSpeed = 0.56;
    this.targetDir = 0.9;
  },

  /** 逐帧阻尼趋近目标风（由 weather.update 统一调用一次） */
  update(dt, t = 0) {
    const d = clamp(dt || 0, 0, 0.1);
    this.speed = damp(this.speed, this.targetSpeed, 0.9, d);
    // 风向缓慢摆动（围绕目标方向 ±0.18 rad），避免死板
    const wobbleDir = this.targetDir + Math.sin(t * 0.17) * 0.14 + Math.sin(t * 0.41 + 1.3) * 0.06;
    let diff = wobbleDir - this.dir;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    this.dir += diff * (1 - Math.exp(-d * 0.7));
  },

  /**
   * 采样此刻风感（确定性）：
   *   speed  — 当前风速（含阵风包络，可能略高于平均）
   *   gust   — 1 左右的风力倍率（0.86–1.32）
   *   x / z  — 世界 XZ 方向分量（已乘风速）
   */
  sample(t = 0) {
    const base = this.speed;
    // 长周期阵风（偶尔一阵更强的海风）+ 短周期抖动
    const swell = Math.pow(Math.max(0, Math.sin(t * 0.19 + 1.1) * 0.5 + 0.5), 3);
    const flutter = Math.sin(t * 0.73) * Math.sin(t * 0.31 + 1.0) * 0.5 + 0.5;
    const gust = 0.86 + (0.16 * swell + 0.10 * flutter) * (0.55 + base * 0.6);
    const speed = Math.max(0, base * gust);
    const dir = this.dir + Math.sin(t * 0.9) * 0.05;
    return { speed, gust, dir, x: Math.sin(dir) * speed, z: Math.cos(dir) * speed };
  },
};