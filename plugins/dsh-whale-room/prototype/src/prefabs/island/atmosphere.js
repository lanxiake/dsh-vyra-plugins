/**
 * 晴海小岛大气层：白天全景天穹 / 夜晚高清银河星空 / 月亮与海面月光 / 萤火虫 / 太阳柔光
 * v0.12：星空改为「高清星空全景 + 独立闪烁星 shader + 高清月面 + 月晕 + 流云 + 流星」，
 * 并随时间昼夜平滑切换；保留 children[0..6] 顺序供既有断言使用。
 *
 * 与主渲染器的时间系统解耦：只接收 `{ night, palette }`，在 0..1 之间平滑切换。
 */

import * as THREE from 'three';
import { clamp } from '../kit.js';
import { makeSky, makeSkyPanorama } from '../room.js';
import { ISLAND } from './terrain.js';

const TAU = Math.PI * 2;

/* ------------------------------------------------------------ 确定性随机（不干扰全局场景随机序列） */

function makeRand(seed = 20261221) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** 近似正态分布（4 个均匀分布相加），用于银河星带 / 云层的不规则偏移。 */
function gauss(rand) {
  return (rand() + rand() + rand() + rand() - 2) / 1.15;
}

/* ------------------------------------------------------------ 小贴图 */

function makeStarTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.25, 'rgba(235,245,255,0.85)');
  g.addColorStop(0.6, 'rgba(180,210,255,0.25)');
  g.addColorStop(1, 'rgba(120,160,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeGlowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d');
  const grad = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, 'rgba(255,250,232,1)');
  grad.addColorStop(0.25, 'rgba(255,246,215,0.6)');
  grad.addColorStop(0.6, 'rgba(255,240,200,0.2)');
  grad.addColorStop(1, 'rgba(255,236,190,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** 月亮外圈柔光（单独一层 Sprite，叠加在月盘后面）。 */
function makeMoonHaloTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(128, 128, 10, 128, 128, 128);
  g.addColorStop(0, 'rgba(214,230,255,0.55)');
  g.addColorStop(0.18, 'rgba(178,206,255,0.36)');
  g.addColorStop(0.42, 'rgba(140,178,255,0.16)');
  g.addColorStop(0.72, 'rgba(108,148,236,0.05)');
  g.addColorStop(1, 'rgba(90,130,230,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/* ------------------------------------------------------------ 高清月面（512²：月海 / 环形山 / 辐射纹 / 颗粒） */

function makeMoonTexture() {
  const S = 512;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const ctx = c.getContext('2d');
  const cx = S / 2;
  const cy = S / 2;
  const R = 116;
  const r = makeRand(55221);

  // 外圈极淡柔光（主体光晕由独立 moonHalo 负责）
  const halo = ctx.createRadialGradient(cx, cy, R * 0.9, cx, cy, S * 0.5);
  halo.addColorStop(0, 'rgba(232,242,255,0.5)');
  halo.addColorStop(0.35, 'rgba(190,214,255,0.14)');
  halo.addColorStop(1, 'rgba(150,180,255,0)');
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, S, S);

  // 月盘裁切
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, TAU);
  ctx.clip();

  // 月面底色：亮部偏暖白，边缘带一点冷灰的临边昏暗
  const disc = ctx.createRadialGradient(cx - 26, cy - 28, 8, cx, cy, R * 1.02);
  disc.addColorStop(0, '#fffdf5');
  disc.addColorStop(0.42, '#fbf5e6');
  disc.addColorStop(0.72, '#efe9d8');
  disc.addColorStop(0.9, '#dcdcd9');
  disc.addColorStop(1, '#bfc6d4');
  ctx.fillStyle = disc;
  ctx.fillRect(0, 0, S, S);

  // 月海：不规则暗斑（多组重叠椭圆渐变，避免「卡通圆点」）
  const maria = [
    [212, 214, 54, 42], [246, 198, 38, 26], [268, 232, 44, 36], [224, 262, 48, 42],
    [188, 252, 28, 22], [294, 272, 36, 28], [260, 306, 28, 24], [316, 224, 22, 18],
    [176, 300, 22, 16], [286, 336, 20, 16], [218, 318, 26, 18], [304, 190, 20, 14],
  ];
  for (const [mx, my, rx, ry] of maria) {
    ctx.save();
    ctx.translate(mx, my);
    ctx.rotate(r() * 1.2 - 0.6);
    ctx.scale(1, ry / rx);
    const g = ctx.createRadialGradient(0, 0, 2, 0, 0, rx);
    g.addColorStop(0, 'rgba(126,142,168,0.46)');
    g.addColorStop(0.55, 'rgba(132,148,172,0.34)');
    g.addColorStop(1, 'rgba(140,156,178,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, rx, 0, TAU);
    ctx.fill();
    ctx.restore();
  }
  // 月海内部更细碎的暗纹
  for (let i = 0; i < 60; i++) {
    const a = r() * TAU;
    const d = Math.pow(r(), 0.7) * R * 0.72;
    const x = cx + Math.cos(a) * d;
    const y = cy + Math.sin(a) * d;
    const rad = 4 + r() * 14;
    const g = ctx.createRadialGradient(x, y, 0, x, y, rad);
    g.addColorStop(0, `rgba(120,136,162,${0.06 + r() * 0.08})`);
    g.addColorStop(1, 'rgba(120,136,162,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, rad, 0, TAU);
    ctx.fill();
  }

  // 环形山：暗坑底 + 亮环壁
  for (let i = 0; i < 54; i++) {
    const a = r() * TAU;
    const d = Math.sqrt(r()) * (R - 12);
    const x = cx + Math.cos(a) * d;
    const y = cy + Math.sin(a) * d;
    const cr = 1.6 + Math.pow(r(), 2.2) * 9;
    ctx.fillStyle = `rgba(104,118,142,${0.16 + r() * 0.14})`;
    ctx.beginPath();
    ctx.ellipse(x, y, cr, cr * (0.78 + r() * 0.3), r() * TAU, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = `rgba(255,251,236,${0.22 + r() * 0.2})`;
    ctx.lineWidth = Math.max(0.6, cr * 0.22);
    ctx.beginPath();
    ctx.arc(x - cr * 0.12, y - cr * 0.1, cr * 0.96, Math.PI * 0.95, Math.PI * 1.95);
    ctx.stroke();
  }

  // 第谷环形山：亮斑 + 放射纹（在月面右下象限）
  {
    const tx = cx + 42;
    const ty = cy + 82;
    const tg = ctx.createRadialGradient(tx, ty, 0, tx, ty, 20);
    tg.addColorStop(0, 'rgba(255,255,248,0.85)');
    tg.addColorStop(0.3, 'rgba(255,250,235,0.4)');
    tg.addColorStop(1, 'rgba(255,248,230,0)');
    ctx.fillStyle = tg;
    ctx.beginPath();
    ctx.arc(tx, ty, 20, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,252,240,0.16)';
    ctx.lineWidth = 1.4;
    for (let i = 0; i < 22; i++) {
      const a = (i / 22) * TAU + r() * 0.15;
      const len = 34 + r() * 54;
      ctx.beginPath();
      ctx.moveTo(tx + Math.cos(a) * 5, ty + Math.sin(a) * 5);
      ctx.lineTo(tx + Math.cos(a) * len, ty + Math.sin(a) * len);
      ctx.stroke();
    }
  }
  // 哥白尼环形山亮斑
  {
    const tx = cx - 46;
    const ty = cy + 12;
    const g = ctx.createRadialGradient(tx, ty, 0, tx, ty, 16);
    g.addColorStop(0, 'rgba(255,252,242,0.55)');
    g.addColorStop(1, 'rgba(255,250,235,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(tx, ty, 16, 0, TAU);
    ctx.fill();
  }

  // 细颗粒（月壤质感）
  for (let i = 0; i < 5200; i++) {
    const a = r() * TAU;
    const d = Math.sqrt(r()) * R;
    const x = cx + Math.cos(a) * d;
    const y = cy + Math.sin(a) * d;
    ctx.fillStyle = r() > 0.5 ? `rgba(255,255,250,${0.03 + r() * 0.05})` : `rgba(90,104,132,${0.03 + r() * 0.05})`;
    ctx.fillRect(x, y, 1, 1);
  }

  // 临边阴影（球体感）
  const limb = ctx.createRadialGradient(cx - 14, cy - 16, R * 0.45, cx, cy, R);
  limb.addColorStop(0, 'rgba(30,40,70,0)');
  limb.addColorStop(0.82, 'rgba(30,40,70,0.02)');
  limb.addColorStop(1, 'rgba(24,34,64,0.30)');
  ctx.fillStyle = limb;
  ctx.fillRect(0, 0, S, S);
  ctx.restore();

  // 月盘边缘一圈极细亮线
  ctx.strokeStyle = 'rgba(255,252,240,0.55)';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.arc(cx, cy, R - 0.5, 0, TAU);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeMoonlightTexture() {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 512;
  const ctx = c.getContext('2d');
  // 纵向长条月光倒影：靠近远处亮而窄，靠近镜头渐宽渐淡
  for (let i = 0; i < 26; i++) {
    const y = (i / 26) * 512;
    const taper = 0.32 + Math.sin((i / 26) * Math.PI) * 0.55;
    const alpha = (0.05 + 0.16 * (1 - i / 26)) * (0.6 + 0.4 * Math.sin(i * 1.7));
    const w = 128 * taper * 0.8;
    const grad = ctx.createLinearGradient(64 - w / 2, 0, 64 + w / 2, 0);
    grad.addColorStop(0, 'rgba(210,230,255,0)');
    grad.addColorStop(0.5, `rgba(232,242,255,${alpha})`);
    grad.addColorStop(1, 'rgba(210,230,255,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(64 - w / 2, y, w, 22 + (i % 3) * 6);
  }
  const vg = ctx.createLinearGradient(0, 0, 0, 512);
  vg.addColorStop(0, 'rgba(0,0,0,0)');
  vg.addColorStop(0.32, 'rgba(0,0,0,1)');
  vg.addColorStop(0.8, 'rgba(0,0,0,0.8)');
  vg.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.globalCompositeOperation = 'destination-in';
  ctx.fillStyle = vg;
  ctx.fillRect(0, 0, 128, 512);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/* ------------------------------------------------------------ 夜晚星空全景（v0.12：等距虚拟坐标绘制，银河 / 星云 / 尘埃带 / 星团 / 星座在屏幕上不变形） */

// 夜空穹顶把 360° 水平压进 3072px、把约 31° 垂直压进 1536px；直接在 3072×1536 上画圆会被横向拉宽约 6 倍。
// 因此星图统一画在 3072×264 的「等距虚拟画布」上，再整体拉伸到 3072×1536，保证星点 / 光晕 / 星芒在屏幕上都是正圆。
const SKY_W = 3072;
const SKY_VH = 264;
const GALAXY_TILT = -0.1;
const GALAXY_CORE_U = 0.77;

function galaxyY(x) {
  return SKY_VH * 0.62 + (x - SKY_W * GALAXY_CORE_U) * GALAXY_TILT;
}
function galaxyBulge(x) {
  const dx = (x - SKY_W * GALAXY_CORE_U) / (SKY_W * 0.075);
  return Math.exp(-dx * dx);
}

function makeNightSkyTexture() {
  const W = SKY_W;
  const VH = SKY_VH;
  const H = 1536;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d');
  const r = makeRand(986317);
  const STAR_TINTS = ['#ffffff', '#e4eeff', '#c4d9ff', '#fff3dd', '#ffe2c4', '#d8e6ff'];

  /* ---- 1. 夜空底色：顶部深空靛蓝 → 地平线偏亮蓝紫（主画布全分辨率） ---- */
  const grad = ctx.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, '#01030d');
  grad.addColorStop(0.16, '#02081b');
  grad.addColorStop(0.36, '#04103a');
  grad.addColorStop(0.56, '#071c4c');
  grad.addColorStop(0.74, '#0c295f');
  grad.addColorStop(0.88, '#16386c');
  grad.addColorStop(1, '#2a4c78');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);
  // 左右大尺度冷暖变化（避免纯平色）
  for (let i = 0; i < 8; i++) {
    const x = (i / 8) * W + r() * 200;
    const g = ctx.createRadialGradient(x, H * 0.25, 0, x, H * 0.25, H * 0.8);
    const col = i % 2 ? '80,110,220' : '60,150,190';
    g.addColorStop(0, `rgba(${col},0.05)`);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  }

  /* ---- 2. 银河层（等距虚拟画布 W×VH，横向平铺 ×3） ---- */
  const layer = document.createElement('canvas');
  layer.width = W;
  layer.height = VH;
  const g = layer.getContext('2d');
  g.globalCompositeOperation = 'lighter';

  // 2a. 宽幅柔和星云辉光（蓝紫 / 淡青 / 暖核）
  for (let i = 0; i < 190; i++) {
    const x = r() * W;
    const bulge = galaxyBulge(x);
    const y = galaxyY(x) + gauss(r) * (10.5 + bulge * 7);
    const rad = 12 + r() * 25 + bulge * 12;
    const warm = r() < 0.2 + bulge * 0.28;
    const col = warm ? '255,206,164' : r() < 0.45 ? '128,158,255' : '104,190,238';
    const alpha = 0.035 + r() * 0.055 + bulge * 0.025;
    const rg = g.createRadialGradient(x, y, 0, x, y, rad);
    rg.addColorStop(0, `rgba(${col},${alpha})`);
    rg.addColorStop(0.45, `rgba(${col},${alpha * 0.5})`);
    rg.addColorStop(1, `rgba(${col},0)`);
    g.fillStyle = rg;
    g.beginPath();
    g.arc(x, y, rad, 0, TAU);
    g.fill();
  }

  // 2b. 彩色星云团（品红 / 青绿 / 琥珀，低饱和点缀）
  const nebulaCols = ['196,120,232', '96,210,224', '255,176,128', '120,150,255'];
  for (let i = 0; i < 42; i++) {
    const nearCore = r() < 0.6;
    const x = nearCore ? W * GALAXY_CORE_U + gauss(r) * W * 0.1 : r() * W;
    const y = galaxyY(x) + gauss(r) * 15;
    const rad = 4.5 + r() * 11;
    const col = nebulaCols[Math.floor(r() * nebulaCols.length)];
    const rg = g.createRadialGradient(x, y, 0, x, y, rad);
    rg.addColorStop(0, `rgba(${col},${0.09 + r() * 0.08})`);
    rg.addColorStop(1, `rgba(${col},0)`);
    g.fillStyle = rg;
    g.beginPath();
    g.arc(x, y, rad, 0, TAU);
    g.fill();
  }

  // 2c. 银河星云：一万多颗细碎星点（密度沿带中心最高）
  for (let i = 0; i < 9200; i++) {
    const x = r() * W;
    const bulge = galaxyBulge(x);
    const y = galaxyY(x) + gauss(r) * (9 + bulge * 5.5);
    const size = 0.14 + Math.pow(r(), 3.2) * 0.62 * (0.8 + bulge * 0.45);
    g.globalAlpha = 0.16 + r() * 0.54;
    g.fillStyle = r() < 0.72 ? '#ffffff' : STAR_TINTS[Math.floor(r() * STAR_TINTS.length)];
    g.beginPath();
    g.arc(x, y, size, 0, TAU);
    g.fill();
  }
  g.globalAlpha = 1;

  // 2d. 银河核心额外亮斑（更暖更密）
  for (let i = 0; i < 560; i++) {
    const x = W * GALAXY_CORE_U + gauss(r) * W * 0.07;
    const y = galaxyY(x) + gauss(r) * (6.5 + galaxyBulge(x) * 4);
    g.globalAlpha = 0.35 + r() * 0.55;
    g.fillStyle = r() < 0.45 ? '#fff1d8' : '#ffffff';
    g.beginPath();
    g.arc(x, y, 0.16 + Math.pow(r(), 2) * 0.55, 0, TAU);
    g.fill();
  }
  g.globalAlpha = 1;

  ctx.globalCompositeOperation = 'lighter';
  for (const dx of [-W, 0, W]) ctx.drawImage(layer, dx, 0, W, H);

  /* ---- 3. 银河暗尘裂缝（虚拟画布上画深色软笔触，再整幅压回主画布 ×3） ---- */
  const dust = document.createElement('canvas');
  dust.width = W;
  dust.height = VH;
  const dctx = dust.getContext('2d');
  for (let k = 0; k < 3; k++) {
    const laneOff = (k - 1) * 5.2 + (r() - 0.5) * 2;
    for (let i = 0; i < 260; i++) {
      const x = (i / 260) * W + (r() - 0.5) * 10;
      const wobble = Math.sin((i / 260) * 10 + k * 2.1) * 4.2 + Math.sin((i / 260) * 25 + k) * 1.8;
      const y = galaxyY(x) + laneOff + wobble + gauss(r) * 2.2;
      const rad = 1.6 + r() * 4.8;
      const rg = dctx.createRadialGradient(x, y, 0, x, y, rad);
      rg.addColorStop(0, 'rgba(4,8,24,0.2)');
      rg.addColorStop(0.6, 'rgba(4,8,24,0.09)');
      rg.addColorStop(1, 'rgba(4,8,24,0)');
      dctx.fillStyle = rg;
      dctx.beginPath();
      dctx.arc(x, y, rad, 0, TAU);
      dctx.fill();
    }
  }
  ctx.globalCompositeOperation = 'source-over';
  for (const dx of [-W, 0, W]) ctx.drawImage(dust, dx, 0, W, H);

  /* ---- 4. 前景星图（等距虚拟画布：清晰星点 / 光晕 / 星芒 / 星座 / 地平线薄云） ---- */
  const fg = document.createElement('canvas');
  fg.width = W;
  fg.height = VH;
  const f = fg.getContext('2d');

  const drawBrightStar = (x, y, rad, tint, spike = false) => {
    // 光晕（虚拟半径 3~10，对应屏幕约 7~24px）
    const glowR = rad * (spike ? 8.6 : 6);
    const rg = f.createRadialGradient(x, y, 0, x, y, glowR);
    rg.addColorStop(0, 'rgba(255,255,255,0.96)');
    rg.addColorStop(0.12, tint);
    rg.addColorStop(0.34, 'rgba(160,196,255,0.12)');
    rg.addColorStop(1, 'rgba(120,160,255,0)');
    f.fillStyle = rg;
    f.beginPath();
    f.arc(x, y, glowR, 0, TAU);
    f.fill();
    if (spike) {
      f.save();
      f.globalCompositeOperation = 'lighter';
      f.strokeStyle = 'rgba(235,244,255,0.5)';
      f.lineWidth = 0.34;
      f.beginPath();
      f.moveTo(x - rad * 9, y);
      f.lineTo(x + rad * 9, y);
      f.moveTo(x, y - rad * 9);
      f.lineTo(x, y + rad * 9);
      f.stroke();
      f.strokeStyle = 'rgba(210,228,255,0.2)';
      f.lineWidth = 0.26;
      f.beginPath();
      f.moveTo(x - rad * 4.2, y - rad * 4.2);
      f.lineTo(x + rad * 4.2, y + rad * 4.2);
      f.moveTo(x + rad * 4.2, y - rad * 4.2);
      f.lineTo(x - rad * 4.2, y + rad * 4.2);
      f.stroke();
      f.restore();
    }
    f.fillStyle = '#ffffff';
    f.beginPath();
    f.arc(x, y, rad, 0, TAU);
    f.fill();
  };

  // 4a. 全天天区星（偏重默认机位可见区域 + 银河带附近）
  for (let i = 0; i < 2400; i++) {
    const inView = i < 1350;
    let x;
    if (inView) x = W * 0.75 + (r() - 0.5) * W * 0.38;
    else x = r() * W;
    if (x < 0) x += W;
    if (x >= W) x -= W;
    const nearBand = r() < 0.36;
    const y = nearBand ? galaxyY(x) + gauss(r) * 16 : Math.pow(r(), 0.85) * VH * 0.95;
    const yy = clamp(y, 2, VH * 0.96);
    const mag = Math.pow(r(), 4.6);
    const rad = 0.16 + mag * 0.95;
    f.globalAlpha = 0.35 + r() * 0.55 + mag * 0.1;
    f.fillStyle = STAR_TINTS[Math.floor(r() * STAR_TINTS.length)];
    f.beginPath();
    f.arc(x, yy, rad, 0, TAU);
    f.fill();
  }
  f.globalAlpha = 1;

  // 4b. 全天最亮的几十颗（光晕，极少数带十字星芒）
  for (let i = 0; i < 44; i++) {
    const inView = i < 32;
    let x = inView ? W * 0.75 + (r() - 0.5) * W * 0.32 : r() * W;
    if (x < 30) x += 60;
    if (x > W - 30) x -= 60;
    const y = 14 + Math.pow(r(), 0.9) * (VH * 0.72);
    const rad = 0.5 + r() * 0.36;
    const tint = r() < 0.4 ? 'rgba(208,228,255,0.9)' : r() < 0.65 ? 'rgba(255,238,208,0.9)' : 'rgba(255,214,180,0.85)';
    drawBrightStar(x, y, rad, tint, i % 7 === 0);
  }

  /* ---- 5. 星座（细线极淡 + 节点为真实亮星） ---- */
  const drawConstellation = (pts, lines, alpha = 0.18, bright = []) => {
    f.save();
    f.strokeStyle = `rgba(164,196,255,${alpha})`;
    f.lineWidth = 0.42;
    f.lineJoin = 'round';
    for (const [a, b] of lines) {
      f.beginPath();
      f.moveTo(pts[a][0], pts[a][1]);
      f.lineTo(pts[b][0], pts[b][1]);
      f.stroke();
    }
    for (let i = 0; i < pts.length; i++) {
      const [x, y] = pts[i];
      const isBright = bright.includes(i);
      const rad = isBright ? 0.78 : 0.46;
      const tint = isBright ? 'rgba(255,236,206,0.95)' : 'rgba(214,230,255,0.92)';
      drawBrightStar(x, y, rad, tint, isBright);
    }
    f.restore();
  };

  // 猎户座（左下方低空，腰带三连星 + 佩剑）
  drawConstellation(
    [[1996, 178], [2092, 188], [2022, 204], [2048, 210], [2074, 216], [2010, 244], [2116, 238], [2036, 160], [2054, 228]],
    [[7, 0], [7, 1], [0, 2], [1, 4], [2, 3], [3, 4], [2, 5], [4, 6], [5, 6], [3, 8]],
    0.16,
    [0, 1, 4, 6],
  );
  // 仙后座（银河左上方的 W 形）
  drawConstellation(
    [[1931, 150], [2001, 180], [2071, 152], [2145, 182], [2221, 152]],
    [[0, 1], [1, 2], [2, 3], [3, 4]],
    0.17,
    [2, 3],
  );
  // 天鹅座（银河右上方的北十字）
  drawConstellation(
    [[2452, 140], [2520, 156], [2588, 170], [2652, 186], [2526, 182], [2482, 208]],
    [[0, 1], [1, 2], [2, 3], [1, 4], [1, 5]],
    0.16,
    [0, 3, 5],
  );
  // 天琴座风格小菱形
  drawConstellation(
    [[2382, 196], [2420, 180], [2458, 198], [2420, 214]],
    [[0, 1], [1, 2], [2, 3], [3, 0]],
    0.13,
    [0],
  );
  // 北斗七星（右侧中高空，勺柄朝右上）
  drawConstellation(
    [[2604, 180], [2652, 162], [2704, 168], [2740, 148], [2798, 142], [2846, 124], [2908, 128]],
    [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 6]],
    0.18,
    [4, 6],
  );
  // 天蝎座心宿二附近（右下贴近地平线，极淡）
  drawConstellation(
    [[2318, 220], [2362, 208], [2412, 216], [2440, 236], [2408, 250]],
    [[0, 1], [1, 2], [2, 3], [3, 4]],
    0.12,
    [2],
  );

  /* ---- 6. 地平线薄云（夜雾 / 薄层云，柔和横向笔触） + 大气辉光 ---- */
  for (let i = 0; i < 30; i++) {
    const x = r() * W;
    const y = VH * (0.78 + r() * 0.16);
    const rx = 28 + r() * 58;
    const ry = 2 + r() * 4.6;
    const isWarm = r() < 0.25;
    const g2 = f.createRadialGradient(0, 0, 0, 0, 0, rx);
    g2.addColorStop(0, isWarm ? 'rgba(128,140,178,0.2)' : 'rgba(98,130,186,0.2)');
    g2.addColorStop(0.55, isWarm ? 'rgba(110,126,170,0.09)' : 'rgba(84,112,170,0.09)');
    g2.addColorStop(1, 'rgba(70,100,160,0)');
    f.save();
    f.translate(x, y);
    f.scale(1, ry / rx);
    f.fillStyle = g2;
    f.beginPath();
    f.arc(0, 0, rx, 0, TAU);
    f.fill();
    f.restore();
  }
  const hg = f.createLinearGradient(0, VH * 0.7, 0, VH);
  hg.addColorStop(0, 'rgba(80,120,180,0)');
  hg.addColorStop(0.65, 'rgba(86,126,192,0.22)');
  hg.addColorStop(1, 'rgba(134,168,220,0.42)');
  f.fillStyle = hg;
  f.fillRect(0, VH * 0.7, W, VH * 0.3);

  // 合成前景星图（等比放大到主画布，屏幕上是正圆）
  ctx.globalCompositeOperation = 'source-over';
  for (const dx of [-W, 0, W]) ctx.drawImage(fg, dx, 0, W, H);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  return tex;
}

function makeNightSkyMesh(texture, radius = 86, band = 0.24, base = 0.48) {
  const geo = new THREE.SphereGeometry(radius, 64, 32);
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    uv.setY(i, Math.min(1, Math.max(0, (uv.getY(i) - base) / band)));
  }
  uv.needsUpdate = true;
  const mat = new THREE.MeshBasicMaterial({
    map: texture,
    side: THREE.BackSide,
    fog: false,
    depthWrite: false,
    transparent: true,
    opacity: 0,
    toneMapped: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = -9;
  mesh.userData.noCast = true;
  mesh.userData.noReceive = true;
  return mesh;
}

/* ------------------------------------------------------------ 独立闪烁星（Shader Points：清晰星点 + 光晕 + 大星十字星芒） */

function makeTwinkleStars() {
  const rand = makeRand(77123);
  const count = 680;
  const positions = new Float32Array(count * 3);
  const sizes = new Float32Array(count);
  const phases = new Float32Array(count);
  const speeds = new Float32Array(count);
  const colors = new Float32Array(count * 3);
  const tints = [
    [0.82, 0.89, 1.0],
    [1.0, 1.0, 1.0],
    [1.0, 0.94, 0.82],
    [1.0, 0.84, 0.68],
    [0.74, 0.86, 1.0],
    [0.95, 0.88, 1.0],
  ];
  const radius = 84;
  for (let i = 0; i < count; i++) {
    // 68% 集中在默认机位正前方扇区（az≈-π/2），其余环绕天空
    const az = i < count * 0.68 ? -Math.PI / 2 + (rand() * 2 - 1) * 0.8 : rand() * TAU;
    const el = 0.05 + Math.pow(rand(), 0.85) * 0.98;
    positions[i * 3] = Math.cos(az) * Math.cos(el) * radius;
    positions[i * 3 + 1] = Math.sin(el) * radius;
    positions[i * 3 + 2] = Math.sin(az) * Math.cos(el) * radius;
    const big = rand() > 0.965;
    sizes[i] = big ? 4.2 + rand() * 1.8 : 1.05 + Math.pow(rand(), 1.6) * 1.85;
    phases[i] = rand() * TAU;
    speeds[i] = 0.5 + rand() * 1.9;
    const t = tints[Math.floor(rand() * tints.length)];
    const b = big ? 1 : 0.72 + rand() * 0.28;
    colors[i * 3] = t[0] * b;
    colors[i * 3 + 1] = t[1] * b;
    colors[i * 3 + 2] = t[2] * b;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
  geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
  geo.setAttribute('aSpeed', new THREE.BufferAttribute(speeds, 1));
  geo.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: 0 },
      uPixelRatio: { value: Math.min(2, window.devicePixelRatio || 1) },
    },
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      attribute float aSize;
      attribute float aPhase;
      attribute float aSpeed;
      attribute vec3 aColor;
      uniform float uTime;
      uniform float uOpacity;
      uniform float uPixelRatio;
      varying vec3 vColor;
      varying float vAlpha;
      varying float vBig;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        float tw = 0.72 + 0.28 * sin(uTime * aSpeed + aPhase);
        float tw2 = 0.6 + 0.4 * sin(uTime * aSpeed * 2.3 + aPhase * 1.7);
        float horizonFade = smoothstep(0.0, 0.12, normalize(position).y);
        vAlpha = (0.62 + 0.38 * tw * mix(0.62, 1.0, tw2)) * uOpacity * horizonFade;
        vColor = aColor;
        vBig = step(3.9, aSize);
        gl_PointSize = aSize * uPixelRatio * (0.88 + 0.2 * tw);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;
      varying float vAlpha;
      varying float vBig;
      void main() {
        vec2 p = gl_PointCoord - 0.5;
        float d = length(p);
        if (d > 0.5) discard;
        float core = smoothstep(0.24, 0.02, d);
        float halo = exp(-d * d * 22.0) * 0.26;
        float cross = exp(-abs(p.x) * 42.0) * exp(-abs(p.y) * 9.0) + exp(-abs(p.y) * 42.0) * exp(-abs(p.x) * 9.0);
        float spike = cross * 0.34 * vBig;
        float a = (core + halo * (1.0 - vBig) + spike) * vAlpha;
        gl_FragColor = vec4(vColor * (1.0 + core * 0.3), a);
      }
    `,
  });
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  points.visible = false;
  points.userData.noCast = true;
  points.userData.noReceive = true;
  return { points, mat };
}

/* ------------------------------------------------------------ 流云（白天 / 黄昏 / 夜晚都会缓慢飘过远空） */

function makeCloudSpriteTexture(seed = 1) {
  const W = 512;
  const H = 256;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d');
  const r = makeRand(seed * 7919 + 13);
  // 60 多个柔边云团堆成一条横向云带（低不透明度叠加，边缘更柔、不糊成实心白块）
  for (let i = 0; i < 64; i++) {
    const x = 50 + r() * (W - 100);
    const y = 152 - Math.sin((x / W) * Math.PI) * 20 + gauss(r) * 20;
    const rad = 24 + r() * 54;
    const rg = ctx.createRadialGradient(x, y - rad * 0.2, rad * 0.08, x, y, rad);
    const a = 0.085 + r() * 0.12;
    rg.addColorStop(0, `rgba(255,255,255,${a})`);
    rg.addColorStop(0.42, `rgba(255,255,255,${a * 0.5})`);
    rg.addColorStop(0.78, `rgba(255,255,255,${a * 0.14})`);
    rg.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = rg;
    ctx.beginPath();
    ctx.arc(x, y, rad, 0, TAU);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeDriftClouds() {
  const group = new THREE.Group();
  const r = makeRand(91827);
  const layers = [
    { tex: makeCloudSpriteTexture(3), items: [
      { x: -96, y: 15.8, z: -188, sx: 118, sy: 22, speed: 0.5, base: 0.6 },
      { x: 44, y: 17.4, z: -205, sx: 138, sy: 25, speed: 0.4, base: 0.54 },
      { x: 142, y: 15.0, z: -182, sx: 104, sy: 20, speed: 0.58, base: 0.56 },
    ] },
    { tex: makeCloudSpriteTexture(7), items: [
      { x: -130, y: 11.2, z: -162, sx: 92, sy: 14, speed: 0.68, base: 0.4 },
      { x: -22, y: 12.0, z: -168, sx: 80, sy: 13, speed: 0.62, base: 0.36 },
      { x: 92, y: 11.4, z: -160, sx: 96, sy: 14, speed: 0.66, base: 0.38 },
      { x: 168, y: 12.4, z: -176, sx: 86, sy: 13, speed: 0.56, base: 0.34 },
    ] },
  ];
  const sprites = [];
  for (const layer of layers) {
    for (const it of layer.items) {
      const mat = new THREE.SpriteMaterial({
        map: layer.tex,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        fog: false,
        toneMapped: false,
      });
      const sp = new THREE.Sprite(mat);
      sp.position.set(it.x, it.y, it.z);
      sp.scale.set(it.sx, it.sy, 1);
      sp.renderOrder = -7;
      sp.userData = { ...it, phase: r() * TAU };
      sp.visible = false;
      group.add(sp);
      sprites.push(sp);
    }
  }
  return { group, sprites };
}

/* ------------------------------------------------------------ 流星 */

function makeShootingStars() {
  const group = new THREE.Group();
  const W = 128;
  const H = 16;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, W, 0);
  g.addColorStop(0, 'rgba(255,255,255,0)');
  g.addColorStop(0.55, 'rgba(200,224,255,0.45)');
  g.addColorStop(0.9, 'rgba(255,255,255,0.95)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.ellipse(W / 2, H / 2, W / 2 - 1, 2.4, 0, 0, TAU);
  ctx.fill();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const defs = [
    { from: new THREE.Vector3(-62, 48, -62), to: new THREE.Vector3(-6, 34, -70), period: 11.5, offset: 2.2, len: 16, width: 0.62, tilt: -0.42 },
    { from: new THREE.Vector3(40, 46, -64), to: new THREE.Vector3(12, 26, -74), period: 17.5, offset: 8.9, len: 13, width: 0.5, tilt: 0.55 },
  ];
  const stars = [];
  for (const d of defs) {
    const mat = new THREE.MeshBasicMaterial({
      map: tex,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false,
      toneMapped: false,
    });
    const geo = new THREE.PlaneGeometry(d.len, d.width);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.visible = false;
    mesh.renderOrder = -8;
    mesh.userData.noCast = true;
    mesh.userData.noReceive = true;
    mesh.userData.def = d;
    group.add(mesh);
    stars.push(mesh);
  }
  return { group, stars };
}

/* ------------------------------------------------------------ 萤火虫 */

function makeFireflies(kit) {
  const group = new THREE.Group();
  const r = makeRand(44119);
  const spots = [
    [6.0, 19.6, 2.6, 2.4, 14],
    [8.8, 21.2, 2.2, 2.0, 8],
    [13.6, 19.9, 2.4, 2.2, 12],
    [14.6, 18.4, 2.0, 1.8, 8],
  ];
  const spriteTex = makeStarTexture();
  const clusters = [];
  for (const [cx, , cz, spread, count] of spots) {
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      positions[i * 3] = cx + (r() - 0.5) * spread * 2;
      positions[i * 3 + 2] = cz + (r() - 0.5) * spread * 2;
      positions[i * 3 + 1] = 0.35 + r() * 2.1;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.PointsMaterial({
      color: 0xd6ff8e,
      size: 0.22,
      map: spriteTex,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      sizeAttenuation: true,
      toneMapped: false,
      fog: false,
    });
    const pts = new THREE.Points(geo, mat);
    pts.userData.phase = r() * 6;
    pts.userData.baseX = cx;
    pts.userData.baseZ = cz;
    pts.visible = false;
    group.add(pts);
    clusters.push(pts);
  }
  return { group, clusters };
}

/* ------------------------------------------------------------ 主入口 */

export function createAtmosphere(kit, { skyTexture = null } = {}) {
  const g = new THREE.Group();

  /* ---------- 白天：全景天空（失败回退渐变天穹） ---------- */
  let daySky;
  if (skyTexture) {
    // 半径取 760：天空球必须大于海面可见范围，否则它会挡住远处海面，地平线被压低到 249px（v6 为 212px）。
    // band/base 按「相机偏离球心 12.5」把旧半径 88 的观感换算回来，天空云层观感保持不变。
    daySky = makeSkyPanorama(skyTexture, 760, 0.15, 0.4895);
    daySky.material.transparent = true;
    daySky.material.opacity = 1;
  } else {
    daySky = makeSky([
      [0, '#3c8ad6'], [0.34, '#5da7e3'], [0.42, '#8ec9ee'], [0.455, '#aedbf3'], [0.475, '#d0e9f7'],
      [0.487, '#f0f7f4'], [0.494, '#fdf6e4'], [0.50, '#fbf1dc'], [0.56, '#f8eed8'], [1, '#efe3cd'],
    ]);
    daySky.material.transparent = true;
    daySky.material.opacity = 1;
  }
  g.add(daySky); // children[0]

  /* ---------- 太阳柔光 ---------- */
  const sunHalo = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: makeGlowTexture(),
      transparent: true,
      opacity: skyTexture ? 0.16 : 0.34,
      depthWrite: false,
      fog: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    }),
  );
  sunHalo.position.set(-72, 30, -84);
  sunHalo.scale.set(48, 48, 1);
  g.add(sunHalo); // children[1]

  /* ---------- 夜晚：高清银河星空 / 闪烁星 / 月亮 / 海面月光 ---------- */
  const nightSky = makeNightSkyMesh(makeNightSkyTexture(), 750, 0.172, 0.4717);
  g.add(nightSky); // children[2]

  const { points: twinkleStars, mat: starMat } = makeTwinkleStars();
  g.add(twinkleStars); // children[3]

  const moon = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: makeMoonTexture(),
      transparent: true,
      opacity: 0,
      depthWrite: false,
      fog: false,
      toneMapped: false,
    }),
  );
  moon.position.set(-25, 11.6, -55);
  moon.scale.set(11.6, 11.6, 1);
  moon.visible = false;
  g.add(moon); // children[4]

  const moonReflectionMat = new THREE.MeshBasicMaterial({
    map: makeMoonlightTexture(),
    transparent: true,
    opacity: 0,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: false,
    toneMapped: false,
  });
  const moonReflectionGeo = new THREE.PlaneGeometry(8, 34);
  moonReflectionGeo.rotateX(-Math.PI / 2);
  const moonReflection = new THREE.Mesh(moonReflectionGeo, moonReflectionMat);
  moonReflection.position.set(-11, ISLAND.waterY + 0.11, -24);
  moonReflection.rotation.y = 0.5;
  moonReflection.visible = false;
  moonReflection.renderOrder = 5;
  moonReflection.userData.noCast = true;
  moonReflection.userData.noReceive = true;
  g.add(moonReflection); // children[5]

  /* ---------- 萤火虫 ---------- */
  const fireflies = makeFireflies(kit);
  g.add(fireflies.group); // children[6]

  /* ---------- v0.12 新增层（追加在 6 之后，保持既有 children 索引不变） ---------- */
  const moonHaloMat = new THREE.SpriteMaterial({
    map: makeMoonHaloTexture(),
    transparent: true,
    opacity: 0,
    depthWrite: false,
    fog: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });
  const moonHalo = new THREE.Sprite(moonHaloMat);
  moonHalo.position.copy(moon.position);
  moonHalo.position.z -= 1.2;
  moonHalo.scale.set(42, 42, 1);
  moonHalo.visible = false;
  moonHalo.renderOrder = -8;
  moonHalo.userData.noCast = true;
  moonHalo.userData.noReceive = true;
  g.add(moonHalo); // children[7]

  const driftClouds = makeDriftClouds();
  g.add(driftClouds.group); // children[8]

  const shooting = makeShootingStars();
  g.add(shooting.group); // children[9]

  /* ---------- 状态 ---------- */
  let night = 0;
  let skyTint = new THREE.Color(0xffffff);
  const cloudColorDay = new THREE.Color(0xffffff);
  const cloudColorNight = new THREE.Color(0x56709f);
  const cloudColorGolden = new THREE.Color(0xffd7b4);
  const cloudColorDawn = new THREE.Color(0xffe2e6);
  let phase = 'day';

  const apply = () => {
    const n = clamp(night, 0, 1);
    daySky.visible = n < 0.985;
    daySky.material.opacity = 1 - n * 0.96;
    daySky.material.color.copy(skyTint);
    sunHalo.material.opacity = (1 - n) * (skyTexture ? 0.16 : 0.34) * 1.2;
    sunHalo.material.color.copy(skyTint);
    sunHalo.visible = n < 0.95;

    nightSky.visible = n > 0.01;
    nightSky.material.opacity = n;
    twinkleStars.visible = n > 0.02;
    starMat.uniforms.uOpacity.value = n;
    moon.visible = n > 0.02;
    moon.material.opacity = n;
    moonHalo.visible = n > 0.02;
    moonHaloMat.opacity = n * 0.7;
    moonReflection.visible = n > 0.02;
    moonReflectionMat.opacity = n * 0.46;
    fireflies.group.visible = n > 0.03;
    for (const c of fireflies.clusters) {
      c.visible = n > 0.03;
      c.material.opacity = n * 0.85;
    }

    // 流云：白天是柔软白云，黄昏 / 清晨染暖，夜晚变成月光下的蓝灰薄云
    let cloudCol;
    let cloudVis;
    if (n > 0.55) {
      cloudCol = cloudColorNight;
      cloudVis = 0.9;
    } else if (phase === 'golden') {
      cloudCol = cloudColorGolden;
      cloudVis = 0.95;
    } else if (phase === 'dawn') {
      cloudCol = cloudColorDawn;
      cloudVis = 0.9;
    } else {
      cloudCol = cloudColorDay;
      cloudVis = 0.85;
    }
    for (const sp of driftClouds.sprites) {
      const u = sp.userData;
      const nightFade = n > 0.55 ? 0.52 + 0.28 * Math.sin(u.phase) : 1;
      sp.material.color.copy(cloudCol);
      sp.material.opacity = u.base * cloudVis * (n > 0.55 ? 0.72 : 1) * nightFade;
      sp.visible = sp.material.opacity > 0.02;
    }
  };

  const setTime = (state = {}) => {
    if (typeof state.night === 'number') night = state.night;
    if (typeof state.phase === 'string') phase = state.phase;
    const tint = state.palette?.skyTint;
    if (tint !== undefined) skyTint.set(tint);
    apply();
  };

  const animate = (t) => {
    starMat.uniforms.uTime.value = t;
    if (night > 0.02) {
      twinkleStars.rotation.y = Math.sin(t * 0.012) * 0.05 + t * 0.0016;
      moon.material.opacity = night * (0.97 + Math.sin(t * 0.7) * 0.03);
      moonHaloMat.opacity = night * (0.78 + Math.sin(t * 0.55) * 0.1);
      moonReflectionMat.opacity = night * (0.4 + Math.sin(t * 1.3) * 0.08);
      // 月光倒影轻微左右摆动
      moonReflection.rotation.y = 0.5 + Math.sin(t * 0.35) * 0.06;
      moonReflection.scale.x = 1 + Math.sin(t * 0.9) * 0.08;
      for (const c of fireflies.clusters) {
        const u = c.userData;
        c.position.x = Math.sin(t * 0.35 + u.phase) * 0.42;
        c.position.z = Math.cos(t * 0.28 + u.phase * 1.3) * 0.34;
        c.position.y = Math.sin(t * 0.6 + u.phase) * 0.14;
        c.material.opacity = night * (0.58 + Math.sin(t * 1.9 + u.phase) * 0.26);
      }
    }
    // 流云缓慢向右飘动，出界后从左侧循环回来
    for (const sp of driftClouds.sprites) {
      const u = sp.userData;
      const span = 360;
      let x = u.x + t * u.speed;
      x = ((((x + 180) % span) + span) % span) - 180;
      sp.position.x = x;
      sp.position.y = u.y + Math.sin(t * 0.12 + u.phase) * 0.5;
    }
    // 流星：每 ~11.5s / 17.5s 划过夜空
    for (const m of shooting.stars) {
      const d = m.userData.def;
      const cyc = (t + d.offset) % d.period;
      const dur = 1.15;
      if (night > 0.5 && cyc < dur) {
        const q = cyc / dur;
        m.visible = true;
        const pos = new THREE.Vector3().lerpVectors(d.from, d.to, q);
        m.position.copy(pos);
        m.lookAt(0, 0, 0);
        m.rotateZ(d.tilt);
        const fade = Math.sin(q * Math.PI);
        m.material.opacity = night * fade * 0.9;
        m.scale.set(0.5 + q * 1.1, 1, 1);
      } else if (m.visible) {
        m.visible = false;
      }
    }
  };

  setTime({ night: 0 });

  return {
    group: g,
    setTime,
    animate,
    get night() {
      return night;
    },
    parts: { daySky, nightSky, moon, moonHalo, moonReflection, twinkleStars, fireflies, driftClouds, shooting },
  };
}