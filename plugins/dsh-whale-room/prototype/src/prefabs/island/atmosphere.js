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
import { islandWind } from './wind.js';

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
  // v0.14：中间挖空（月盘占 Sprite 半径约 27.6%），只留外圈月晕，避免把球体月面细节洗白
  g.addColorStop(0, 'rgba(214,230,255,0)');
  g.addColorStop(0.23, 'rgba(214,230,255,0)');
  g.addColorStop(0.29, 'rgba(186,212,255,0.42)');
  g.addColorStop(0.4, 'rgba(150,186,255,0.24)');
  g.addColorStop(0.6, 'rgba(118,158,242,0.1)');
  g.addColorStop(0.82, 'rgba(96,138,232,0.03)');
  g.addColorStop(1, 'rgba(90,130,230,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/* ------------------------------------------------------------ 球体月亮贴图（v0.14：1024×512 等距月面，用于 SphereGeometry 实体月亮） */

function makeMoonTexture() {
  const W = 1024;
  const H = 512;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d');
  const r = makeRand(55221);
  // 球体正面朝向相机时看到的是 u≈0.5 区域（见 createAtmosphere 里 moon.rotation.y = -π/2）
  const cx = W * 0.5;
  const cy = H * 0.5;

  // 1. 月面底色：暖白，带轻微明暗起伏
  ctx.fillStyle = '#ece6d6';
  ctx.fillRect(0, 0, W, H);
  for (let i = 0; i < 90; i++) {
    const x = r() * W;
    const y = r() * H;
    const rad = 20 + r() * 110;
    const warm = r() < 0.55;
    const rg = ctx.createRadialGradient(x, y, 0, x, y, rad);
    rg.addColorStop(0, warm ? `rgba(255,252,242,${0.06 + r() * 0.09})` : `rgba(150,162,184,${0.035 + r() * 0.055})`);
    rg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = rg;
    ctx.beginPath();
    ctx.arc(x, y, rad, 0, TAU);
    ctx.fill();
  }

  // 2. 月海：正面集中成几大片（雨海 / 静海 / 澄海 / 危海……）+ 零散暗斑，避免卡通圆点感
  const maria = [
    [cx - 104, cy - 58, 78, 56, -0.35],
    [cx - 24, cy - 84, 74, 50, 0.15],
    [cx + 42, cy - 28, 92, 74, -0.2],
    [cx + 130, cy + 6, 56, 48, 0.4],
    [cx - 58, cy + 12, 62, 48, -0.5],
    [cx + 4, cy + 34, 52, 42, 0.2],
    [cx + 86, cy + 64, 42, 32, -0.1],
    [cx - 150, cy - 4, 40, 30, 0.3],
    [cx + 148, cy - 40, 34, 26, 0.1],
    [cx - 8, cy - 132, 32, 22, 0],
    [cx + 56, cy - 112, 26, 20, 0.2],
  ];
  for (const [mx, my, rx, ry, rot] of maria) {
    ctx.save();
    ctx.translate(mx, my);
    ctx.rotate(rot);
    ctx.scale(1, ry / rx);
    const g = ctx.createRadialGradient(-rx * 0.12, -ry * 0.1, 2, 0, 0, rx);
    g.addColorStop(0, 'rgba(64,80,112,0.72)');
    g.addColorStop(0.45, 'rgba(78,94,126,0.58)');
    g.addColorStop(0.8, 'rgba(100,116,146,0.28)');
    g.addColorStop(1, 'rgba(112,128,156,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, rx, 0, TAU);
    ctx.fill();
    ctx.restore();
  }
  // 月海内部细碎纹理（用更实的深斑打散，避免糊成一团）
  for (let i = 0; i < 180; i++) {
    const a = r() * TAU;
    const d = Math.pow(r(), 0.75) * 190;
    const x = cx + Math.cos(a) * d * 1.15;
    const y = cy + Math.sin(a) * d * 0.72;
    const rad = 3 + r() * 15;
    const g = ctx.createRadialGradient(x, y, 0, x, y, rad);
    g.addColorStop(0, r() < 0.7 ? `rgba(70,86,118,${0.14 + r() * 0.18})` : `rgba(236,230,214,${0.08 + r() * 0.1})`);
    g.addColorStop(1, 'rgba(86,100,128,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, rad, 0, TAU);
    ctx.fill();
  }

  // 3. 环形山：暗坑底 + 亮环壁（正面更密）
  for (let i = 0; i < 240; i++) {
    let x;
    let y;
    if (i < 170) {
      x = cx + (r() * 2 - 1) * 250;
      y = cy + (r() * 2 - 1) * 172;
    } else {
      x = r() * W;
      y = r() * H;
    }
    const cr = 2 + Math.pow(r(), 2.05) * 13;
    ctx.fillStyle = `rgba(76,90,116,${0.16 + r() * 0.18})`;
    ctx.beginPath();
    ctx.ellipse(x, y, cr, cr * (0.72 + r() * 0.34), r() * TAU, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = `rgba(255,252,240,${0.24 + r() * 0.24})`;
    ctx.lineWidth = Math.max(0.6, cr * 0.2);
    ctx.beginPath();
    ctx.arc(x - cr * 0.12, y - cr * 0.1, cr * 0.96, Math.PI * 0.95, Math.PI * 1.95);
    ctx.stroke();
  }

  // 4. 第谷环形山（正面右下）与哥白尼环形山（正面左中）亮斑 + 放射纹
  {
    const tx = cx + 78;
    const ty = cy + 92;
    const tg = ctx.createRadialGradient(tx, ty, 0, tx, ty, 26);
    tg.addColorStop(0, 'rgba(255,255,250,0.9)');
    tg.addColorStop(0.28, 'rgba(255,251,238,0.45)');
    tg.addColorStop(1, 'rgba(255,248,230,0)');
    ctx.fillStyle = tg;
    ctx.beginPath();
    ctx.arc(tx, ty, 26, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,252,242,0.34)';
    ctx.lineWidth = 1.8;
    for (let i = 0; i < 30; i++) {
      const a = (i / 26) * TAU + r() * 0.15;
      const len = 38 + r() * 76;
      ctx.beginPath();
      ctx.moveTo(tx + Math.cos(a) * 6, ty + Math.sin(a) * 6);
      ctx.lineTo(tx + Math.cos(a) * len, ty + Math.sin(a) * len);
      ctx.stroke();
    }
  }
  {
    const tx = cx - 62;
    const ty = cy + 34;
    const g = ctx.createRadialGradient(tx, ty, 0, tx, ty, 20);
    g.addColorStop(0, 'rgba(255,253,244,0.62)');
    g.addColorStop(1, 'rgba(255,250,235,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(tx, ty, 20, 0, TAU);
    ctx.fill();
  }

  // 5. 月壤细颗粒
  for (let i = 0; i < 14000; i++) {
    const x = r() * W;
    const y = r() * H;
    ctx.fillStyle = r() > 0.5 ? `rgba(255,255,250,${0.03 + r() * 0.06})` : `rgba(84,98,126,${0.03 + r() * 0.06})`;
    ctx.fillRect(x, y, 1.2, 1.2);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.anisotropy = 4;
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

/* ------------------------------------------------------------ 夜晚星空全景（v0.14：银河云带贴图 + 少量 3D 闪星） */

// 夜空穹顶把 360° 水平压进 3072px、把约 31° 垂直压进 1024px；直接在主画布上画圆会被压成横向短划。
// 因此银河云带 / 星座 / 烘焙亮星统一画在 3072×264 的「等距虚拟画布」上，再整幅拉伸到 3072×1024，保证屏幕上不变形。
// v0.14 修正：v0.13 把普通星点画到主画布（未拉伸）反而被球面压扁；现全部回到虚拟画布，清晰星点交给独立 3D 闪星。
const SKY_W = 3072;
const SKY_VH = 264;
const SKY_H = 1024;
const SKY_BAND = 0.172;
const SKY_BASE = 0.4717;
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
  const H = SKY_H;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d');
  const r = makeRand(986317);
  // v0.13：按真实恒星光谱型调色（O/B 蓝白、A 白、F 暖白、G 黄白、K 橙、M 红橙），不再一片死白
  const STAR_TINTS = [
    '#ffffff', '#f4f8ff', '#dfeaff', '#b9d0ff', '#9dbdff',
    '#fff8ea', '#ffefd2', '#ffe2ba', '#ffd0a0', '#ffbe92',
  ];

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

  // 2a. 银河主体（v0.14：半分辨率逐像素分形噪声 → 柔和云雾带 / 暖色银核 / 暗尘裂缝，像天文摄影里的银河而非白斑）
  {
    const NG = 64;
    const grid = new Float32Array(NG * NG);
    for (let i = 0; i < grid.length; i++) grid[i] = r();
    const vnoise = (x, y) => {
      const xi = Math.floor(x);
      const yi = Math.floor(y);
      const xf = x - xi;
      const yf = y - yi;
      const u = xf * xf * (3 - 2 * xf);
      const v = yf * yf * (3 - 2 * yf);
      const x0 = ((xi % NG) + NG) % NG;
      const y0 = ((yi % NG) + NG) % NG;
      const x1 = (x0 + 1) % NG;
      const y1 = (y0 + 1) % NG;
      const a = grid[y0 * NG + x0];
      const b = grid[y0 * NG + x1];
      const c = grid[y1 * NG + x0];
      const d = grid[y1 * NG + x1];
      return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
    };
    const fbm = (x, y, oct) => {
      let sum = 0;
      let amp = 0.55;
      let fx = x;
      let fy = y;
      let norm = 0;
      for (let o = 0; o < oct; o++) {
        sum += vnoise(fx, fy) * amp;
        norm += amp;
        fx *= 2.03;
        fy *= 2.03;
        amp *= 0.5;
      }
      return sum / norm;
    };
    const LW = 1536;
    const LH = 132;
    const lc = document.createElement('canvas');
    lc.width = LW;
    lc.height = LH;
    const lg = lc.getContext('2d');
    const img = lg.createImageData(LW, LH);
    const data = img.data;
    const coreX = W * GALAXY_CORE_U;
    for (let py = 0; py < LH; py++) {
      for (let px = 0; px < LW; px++) {
        const vx = (px + 0.5) * 2;
        const vy = (py + 0.5) * 2;
        const bulge = galaxyBulge(vx);
        const gy = galaxyY(vx);
        const dy = vy - gy;
        const n1 = fbm(vx * 0.0072, vy * 0.03, 3);
        const n2 = fbm(vx * 0.028 + 13.7, vy * 0.028 + 5.1, 3);
        const wCore = 9.5 + bulge * 6.5;
        const wHalo = 24 + bulge * 8;
        const gCore = Math.exp(-(dy * dy) / (2 * wCore * wCore));
        const gHalo = Math.exp(-(dy * dy) / (2 * wHalo * wHalo));
        // 云带：宽幅柔光 × 分形扰动（明暗云团）
        let dens = (gCore * 0.5 + gHalo * 0.17) * (0.28 + 0.95 * n1) * (0.5 + 0.62 * n2);
        // 银核：暖色、更亮更密的扁椭圆；用 n2 打散层次，避免均匀白斑
        const coreDens = bulge * Math.exp(-(dy * dy) / (2 * 8.5 * 8.5)) * (0.36 + 0.5 * n2) * 0.62;
        // 暗尘裂缝：沿银道中线偏下蜿蜒的暗带 + 分叉碎云
        const laneCenter = 3 + 5.4 * Math.sin(vx * 0.011 + 0.6) + 2.4 * Math.sin(vx * 0.027 + 2.1);
        const laneDy = dy - laneCenter - (n1 - 0.5) * 5;
        const lane = Math.exp(-(laneDy * laneDy) / (2 * 3.4 * 3.4)) * (0.35 + 0.75 * n2);
        dens += coreDens;
        dens *= 1 - Math.min(0.66, lane * 0.7);
        dens *= 0.86;
        if (dens <= 0.002) continue;
        // 冷暖配色：蓝紫云带 + 暖金核心 + 青蓝丝状冷区
        const warm = Math.min(1, 0.16 + bulge * 0.72 + (n2 - 0.5) * 0.34);
        const coolShift = (n1 - 0.5) * 0.35;
        const R = 112 + warm * 138 + coolShift * 12;
        const G = 146 + warm * 72 - coolShift * 10;
        const B = 238 - warm * 50 + coolShift * 18;
        const k = (py * LW + px) * 4;
        data[k] = Math.max(0, Math.min(255, R));
        data[k + 1] = Math.max(0, Math.min(255, G));
        data[k + 2] = Math.max(0, Math.min(255, B));
        data[k + 3] = Math.max(0, Math.min(255, dens * 255));
      }
    }
    lg.putImageData(img, 0, 0);
    g.drawImage(lc, 0, 0, W, VH);
    // 银核再叠一层很淡的椭圆柔光（让核心有整体辉光，但仍保留内部纹理）
    g.save();
    g.translate(coreX, galaxyY(coreX));
    g.scale(1, 0.32);
    const cg = g.createRadialGradient(0, 0, 0, 0, 0, 150);
    cg.addColorStop(0, 'rgba(255,238,214,0.2)');
    cg.addColorStop(0.4, 'rgba(255,224,192,0.09)');
    cg.addColorStop(1, 'rgba(190,200,255,0)');
    g.fillStyle = cg;
    g.beginPath();
    g.arc(0, 0, 150, 0, TAU);
    g.fill();
    g.restore();
  }

  // 2b. 彩色星云团（低饱和点缀，压在云带里）
  const nebulaCols = ['150,118,190', '92,158,182', '214,168,140', '108,132,206'];
  for (let i = 0; i < 34; i++) {
    const nearCore = r() < 0.6;
    const x = nearCore ? W * GALAXY_CORE_U + gauss(r) * W * 0.1 : r() * W;
    const y = galaxyY(x) + gauss(r) * 16;
    const rad = 8 + r() * 22;
    const col = nebulaCols[Math.floor(r() * nebulaCols.length)];
    const rg = g.createRadialGradient(x, y, 0, x, y, rad);
    rg.addColorStop(0, `rgba(${col},${0.035 + r() * 0.04})`);
    rg.addColorStop(1, `rgba(${col},0)`);
    g.fillStyle = rg;
    g.beginPath();
    g.arc(x, y, rad, 0, TAU);
    g.fill();
  }

  // 2c. 银河贴图里的细碎星尘（虚拟画布画小圆，球面上是正圆；做成细密颗粒而不是大颗白点）
  const bandTints = ['#ffffff', '#f3f7ff', '#e4edff', '#fff8ea', '#ffefd6'];
  for (let i = 0; i < 17000; i++) {
    const x = r() * W;
    const bulge = galaxyBulge(x);
    const y = galaxyY(x) + gauss(r) * (10 + bulge * 6.5);
    const size = 0.06 + Math.pow(r(), 3) * 0.16 * (0.8 + bulge * 0.4);
    g.globalAlpha = 0.1 + r() * 0.3;
    g.fillStyle = r() < 0.25 ? bandTints[Math.floor(r() * bandTints.length)] : '#ffffff';
    g.beginPath();
    g.arc(x, y, size, 0, TAU);
    g.fill();
  }
  g.globalAlpha = 1;

  // 2d. 银河核心 / 云带里的少量清晰星点（仍保持小颗粒，3D 闪星才是真正亮星）
  for (let i = 0; i < 520; i++) {
    const x = i < 320 ? W * GALAXY_CORE_U + gauss(r) * W * 0.085 : r() * W;
    const bulge = galaxyBulge(x);
    const y = galaxyY(x) + gauss(r) * (7.5 + bulge * 4.5);
    g.globalAlpha = 0.2 + r() * 0.36;
    g.fillStyle = r() < 0.4 ? '#fff0d6' : r() < 0.7 ? '#e8f0ff' : '#ffffff';
    g.beginPath();
    g.arc(x, y, 0.13 + Math.pow(r(), 2.4) * 0.32, 0, TAU);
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

  // 4a/4b. v0.13：虚拟画布高度只有 264、会被纵向拉伸 ~5.8 倍，细小星点会被拉成椭圆；
  // 因此前景普通星 / 亮星改到主画布全分辨率绘制（见第 6b 段），这里只保留星座连线、节点与地平线薄云。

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

  /* ---- 5b. 烘焙亮星：少量带柔光 / 十字星芒的大星（等距虚拟画布，球面上是正圆） ---- */
  for (let i = 0; i < 34; i++) {
    const inView = i < 26;
    const x = inView ? W * 0.76 + (r() - 0.5) * W * 0.36 : r() * W;
    const onBand = r() < 0.55;
    const y = onBand
      ? clamp(galaxyY(x) + gauss(r) * 24, 12, VH * 0.82)
      : 16 + Math.pow(r(), 0.85) * VH * 0.62;
    const rad = 0.6 + r() * 0.55;
    const tint = r() < 0.35 ? 'rgba(190,216,255,0.95)' : r() < 0.55 ? 'rgba(255,238,210,0.95)' : 'rgba(240,247,255,0.95)';
    drawBrightStar(x, y, rad, tint, i % 6 === 0);
  }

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

  // v0.14：不再在主画布直接画普通星点（会被球面压成横向短划）；清晰星点统一由 3D 闪星 Shader 绘制。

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
  // v0.14：银河交给贴图云带，这层只保留「少量但清晰」的真实 3D 闪星（920 颗），在 16:10 / 4:3 / 竖屏上也够看
  const count = 920;
  const positions = new Float32Array(count * 3);
  const sizes = new Float32Array(count);
  const phases = new Float32Array(count);
  const speeds = new Float32Array(count);
  const colors = new Float32Array(count * 3);
  const tints = [
    [0.78, 0.86, 1.0], // O/B 蓝白
    [0.88, 0.93, 1.0],
    [1.0, 1.0, 1.0], // A 白
    [1.0, 0.97, 0.9], // F 暖白
    [1.0, 0.92, 0.8], // G 黄白
    [1.0, 0.84, 0.68], // K 橙
    [1.0, 0.78, 0.62], // M 红橙
  ];
  const radius = 84;
  for (let i = 0; i < count; i++) {
    // 70% 集中在默认机位正前方扇区（az≈-π/2），其中 20% 特意压低仰角（地平线上方的星带）
    let az;
    let el;
    if (i < count * 0.7) {
      az = -Math.PI / 2 + (rand() * 2 - 1) * 1.05;
      el = i < count * 0.2 ? 0.04 + rand() * 0.2 : 0.04 + Math.pow(rand(), 0.82) * 1.16;
    } else {
      az = rand() * TAU;
      el = 0.04 + Math.pow(rand(), 0.9) * 1.2;
    }
    positions[i * 3] = Math.cos(az) * Math.cos(el) * radius;
    positions[i * 3 + 1] = Math.sin(el) * radius;
    positions[i * 3 + 2] = Math.sin(az) * Math.cos(el) * radius;
    const roll = rand();
    const big = roll > 0.972;
    const mid = !big && roll > 0.905;
    sizes[i] = big ? 4.6 + rand() * 1.8 : mid ? 2.4 + rand() * 1.1 : 1.0 + Math.pow(rand(), 1.5) * 1.45;
    phases[i] = rand() * TAU;
    speeds[i] = 0.45 + rand() * 2.1;
    const tintRoll = rand();
    const t = tints[tintRoll < 0.34 ? 2 : tintRoll < 0.66 ? 1 : Math.floor(Math.pow(rand(), 0.85) * tints.length)];
    const b = big ? 1.0 : mid ? 0.9 : 0.68 + rand() * 0.3;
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
      varying float vTint;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        // 越靠近地平线，大气抖动（闪烁）越强、颜色分离越明显——模拟真实夜空
        float h = clamp(normalize(position).y, 0.0, 1.0);
        float horizon = 1.0 - smoothstep(0.03, 0.5, h);
        float tw = sin(uTime * aSpeed + aPhase);
        float tw2 = sin(uTime * aSpeed * 2.17 + aPhase * 1.7);
        float flicker = 0.5 + 0.5 * tw * mix(0.6, 1.0, 0.5 + 0.5 * tw2);
        float scint = mix(0.84, 0.5, horizon);
        float horizonFade = smoothstep(0.0, 0.1, normalize(position).y);
        vAlpha = (scint + (1.0 - scint) * flicker) * uOpacity * horizonFade;
        vColor = aColor;
        vBig = step(3.9, aSize);
        vTint = horizon * 0.5 + 0.5 * sin(uTime * aSpeed * 0.9 + aPhase * 2.3);
        gl_PointSize = aSize * uPixelRatio * (0.9 + 0.16 * tw + 0.08 * horizon * flicker);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;
      varying float vAlpha;
      varying float vBig;
      varying float vTint;
      void main() {
        vec2 p = gl_PointCoord - 0.5;
        float d = length(p);
        if (d > 0.5) discard;
        float core = smoothstep(0.26, 0.02, d);
        float halo = exp(-d * d * 22.0) * 0.36;
        float cross = exp(-abs(p.x) * 42.0) * exp(-abs(p.y) * 9.0) + exp(-abs(p.y) * 42.0) * exp(-abs(p.x) * 9.0);
        float spike = cross * 0.36 * vBig;
        float a = (core + halo * (1.0 - vBig) + spike) * vAlpha;
        // 低空星的轻微色散：边缘略带冷暖色边
        vec3 col = vColor * (1.0 + core * 0.28);
        col += vec3(0.05, 0.015, -0.04) * core * vTint;
        gl_FragColor = vec4(col, a);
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

/* ------------------------------------------------------------ 流星（v0.13：偶发流星 + 周期性流星雨） */

function makeMeteorTexture() {
  const W = 256;
  const H = 32;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d');
  // 长尾（左端尖细透明）→ 亮头（右侧）；头部额外叠一颗圆形光晕
  const g = ctx.createLinearGradient(0, 0, W, 0);
  g.addColorStop(0, 'rgba(255,255,255,0)');
  g.addColorStop(0.32, 'rgba(185,215,255,0.14)');
  g.addColorStop(0.68, 'rgba(220,238,255,0.5)');
  g.addColorStop(0.92, 'rgba(255,255,255,0.96)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(2, H / 2);
  ctx.quadraticCurveTo(W * 0.5, H / 2 - 4.5, W - 12, H / 2 - 5.5);
  ctx.quadraticCurveTo(W - 2, H / 2 - 3.5, W - 2, H / 2);
  ctx.quadraticCurveTo(W - 2, H / 2 + 3.5, W - 12, H / 2 + 5.5);
  ctx.quadraticCurveTo(W * 0.5, H / 2 + 4.5, 2, H / 2);
  ctx.fill();
  const hx = W * 0.93;
  const hg = ctx.createRadialGradient(hx, H / 2, 0, hx, H / 2, 19);
  hg.addColorStop(0, 'rgba(255,255,255,1)');
  hg.addColorStop(0.3, 'rgba(235,246,255,0.9)');
  hg.addColorStop(1, 'rgba(170,205,255,0)');
  ctx.fillStyle = hg;
  ctx.beginPath();
  ctx.arc(hx, H / 2, 19, 0, TAU);
  ctx.fill();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const METEOR_R = 84;

/** 流星池：同一组 26 条渐变 Streak 复用，按事件驱动（偶发 + 流星雨辐射点扇形） */
function createMeteorField() {
  const group = new THREE.Group();
  const tex = makeMeteorTexture();
  const MAX = 26;
  const geo = new THREE.PlaneGeometry(1, 1);
  const pool = [];
  for (let i = 0; i < MAX; i++) {
    const mat = new THREE.MeshBasicMaterial({
      map: tex,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false,
      toneMapped: false,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.visible = false;
    mesh.renderOrder = -8;
    mesh.frustumCulled = false;
    mesh.position.set(0, 48, -66);
    mesh.userData.noCast = true;
    mesh.userData.noReceive = true;
    group.add(mesh);
    pool.push({
      mesh,
      mat,
      busy: false,
      age: 0,
      dur: 1,
      start: new THREE.Vector3(),
      dir: new THREE.Vector3(),
      travel: 20,
      len: 12,
      width: 0.45,
      bright: 1,
      color: new THREE.Color(0xffffff),
    });
  }
  const rand = makeRand(90210);
  const state = {
    nextSporadic: 3.6 + rand() * 4.2,
    showerTimer: 46 + rand() * 22,
    shower: null,
    showerCount: 0,
    spawned: 0,
    auto: true,
  };
  const _head = new THREE.Vector3();
  const _next = new THREE.Vector3();
  const _tan = new THREE.Vector3();
  const _q = new THREE.Quaternion();
  const _v = new THREE.Vector3();
  const _w = new THREE.Vector3();

  const _dirFromAzEl = (az, el, out) =>
    out.set(Math.cos(az) * Math.cos(el), Math.sin(el), Math.sin(az) * Math.cos(el)).normalize();

  /** 在天空点 rad（单位向量）的切平面里取一个随机方向；down 越大越偏向下坠 */
  const _randTangent = (rad, down, out) => {
    for (let k = 0; k < 6; k++) {
      out.set(rand() * 2 - 1, rand() * 2 - 1 - down, rand() * 2 - 1);
      out.addScaledVector(rad, -out.dot(rad));
      if (out.lengthSq() > 1e-4) break;
    }
    return out.normalize();
  };

  const freeSlot = () => pool.find((s) => !s.busy) || null;

  function fire(slot, { start, dir, travel, dur, len, width, bright, color }) {
    if (!slot) return false;
    slot.busy = true;
    slot.age = 0;
    slot.dur = dur;
    slot.start.copy(start);
    slot.dir.copy(dir).normalize();
    slot.travel = travel;
    slot.len = len;
    slot.width = width;
    slot.bright = bright;
    slot.color.set(color);
    state.spawned++;
    return true;
  }

  /** 一颗偶发流星：从天空较高处斜着划向低空，方向随机 */
  function spawnSporadic() {
    const slot = freeSlot();
    if (!slot) return false;
    const az = -Math.PI / 2 + (rand() * 2 - 1) * 0.95;
    const el = 0.16 + rand() * 0.5;
    const start = _w.clone().multiplyScalar(1);
    _dirFromAzEl(az, el, start).multiplyScalar(METEOR_R);
    const dir = new THREE.Vector3();
    _randTangent(_v.copy(start).normalize(), 0.85 + rand() * 0.5, dir);
    // 流星往斜下方划：叠加一点水平随机侧向感
    dir.x += (rand() * 2 - 1) * 0.25;
    dir.addScaledVector(_v, -dir.dot(_v)).normalize();
    const fireball = rand() < 0.12;
    return fire(
      slot,
      {
        start,
        dir,
        travel: (fireball ? 26 : 15) + rand() * 12,
        dur: 0.52 + rand() * 0.5,
        len: (fireball ? 17 : 9) + rand() * 7,
        width: (fireball ? 0.62 : 0.3) + rand() * 0.22,
        bright: fireball ? 1.25 : 0.82 + rand() * 0.24,
        color: fireball ? (rand() < 0.5 ? 0xfff0d2 : 0xd6ffe4) : rand() < 0.72 ? 0xdcecff : 0xfff1dc,
      },
    );
  }

  /** 触发一场流星雨：从辐射点向外扇形迸发 count 颗，持续 duration 秒 */
  function startShower({ duration = 12, count = 24, az = null, el = null } = {}) {
    const radiantAz = az ?? -Math.PI / 2 + (rand() * 2 - 1) * 0.5;
    const radiantEl = el ?? 0.42 + rand() * 0.24;
    const rad = _dirFromAzEl(radiantAz, radiantEl, new THREE.Vector3());
    const queue = [];
    for (let i = 0; i < count; i++) {
      const fireball = rand() < 0.16;
      const tan = _randTangent(rad, 0.42 + rand() * 0.3, new THREE.Vector3());
      // 从辐射点附近（极小偏移）出发，沿切线向外飞
      const offset = (0.6 + rand() * 4.5) / METEOR_R;
      const start = rad
        .clone()
        .addScaledVector(tan, offset)
        .normalize()
        .multiplyScalar(METEOR_R);
      queue.push({
        delay: (i + rand() * 0.75) * (duration / count) * 0.9,
        params: {
          start,
          dir: tan,
          travel: (fireball ? 26 : 15) + rand() * 18,
          dur: 0.5 + rand() * 0.58,
          len: (fireball ? 17 : 8) + rand() * 6,
          width: (fireball ? 0.62 : 0.28) + rand() * 0.22,
          bright: fireball ? 1.25 : 0.78 + rand() * 0.26,
          color: fireball ? (rand() < 0.5 ? 0xffedc9 : 0xccffe0) : rand() < 0.7 ? 0xd9eaff : rand() < 0.5 ? 0xfff2df : 0xcfffe6,
        },
      });
    }
    // 按延迟排序，顺序出队
    queue.sort((a, b) => a.delay - b.delay);
    state.shower = { timeLeft: duration, queue };
    state.showerCount++;
    state.showerTimer = Math.max(state.showerTimer, 65 + rand() * 55);
    return { duration, count, radiant: { az: +radiantAz.toFixed(3), el: +radiantEl.toFixed(3) } };
  }

  /**
   * @param {number} dt 帧间隔（秒，已冻结在暂停时）
   * @param {number} skyVis 夜空可见度（0..1；阴云 / 下雨 / 白天会压低）
   */
  function update(dt, skyVis = 1) {
    const d = Math.min(0.1, Math.max(0, dt || 0));

    if (d > 0) {
      // 偶发流星：夜空清晰时每 4–10s 一颗
      if (state.auto && skyVis > 0.28) {
        state.nextSporadic -= d;
        if (state.nextSporadic <= 0) {
          if (skyVis > 0.45) spawnSporadic();
          state.nextSporadic = 4.2 + rand() * 5.8;
        }
      }
      // 周期性流星雨：进入夜晚后 ~46–68s 第一场，之后每 75–130s 一场
      if (state.auto && skyVis > 0.35) {
        state.showerTimer -= d;
        if (state.showerTimer <= 0 && !state.shower) {
          startShower({ duration: 10 + rand() * 4, count: 18 + Math.floor(rand() * 8) });
          state.showerTimer = 75 + rand() * 55;
        }
      }
      // 流星雨队列
      if (state.shower) {
        const sh = state.shower;
        sh.timeLeft -= d;
        while (sh.queue.length && sh.queue[0].delay <= 0) {
          const ev = sh.queue.shift();
          fire(freeSlot(), ev.params);
        }
        for (const ev of sh.queue) ev.delay -= d;
        if (sh.timeLeft <= 0 && sh.queue.length === 0) state.shower = null;
      }
    }

    let active = 0;
    for (const s of pool) {
      if (!s.busy) {
        if (s.mesh.visible) s.mesh.visible = false;
        continue;
      }
      s.age += d;
      const u = s.age / s.dur;
      if (u >= 1) {
        s.busy = false;
        s.mesh.visible = false;
        continue;
      }
      // 沿球面切线前进（始终贴在夜空天球内壁上）
      _head.copy(s.start).addScaledVector(s.dir, s.travel * u).normalize().multiplyScalar(METEOR_R);
      _next
        .copy(s.start)
        .addScaledVector(s.dir, s.travel * Math.min(1, u + 0.02))
        .normalize()
        .multiplyScalar(METEOR_R);
      _tan.copy(_next).sub(_head);
      if (_tan.lengthSq() < 1e-9) _tan.copy(s.dir);
      _tan.normalize();
      const fadeIn = Math.min(1, u / 0.1);
      const out = Math.min(1, Math.max(0, (u - 0.55) / 0.45));
      const fade = fadeIn * fadeIn * (1 - out * out * (3 - 2 * out));
      const tailK = (0.25 + 0.75 * Math.min(1, u / 0.32)) * (0.35 + 0.65 * (1 - out));
      const tailLen = s.len * tailK;
      const m = s.mesh;
      m.position.copy(_head).addScaledVector(_tan, -tailLen * 0.5);
      m.lookAt(0, 0, 0);
      _q.copy(m.quaternion).invert();
      _v.copy(_tan).applyQuaternion(_q);
      m.rotateZ(Math.atan2(_v.y, _v.x));
      m.scale.set(tailLen, s.width, 1);
      s.mat.color.copy(s.color);
      s.mat.opacity = Math.min(1, s.bright * fade * skyVis);
      m.visible = s.mat.opacity > 0.015;
      if (m.visible) active++;
    }
    return active;
  }

  function getState() {
    let active = 0;
    for (const s of pool) if (s.busy) active++;
    return {
      active,
      pool: MAX,
      showerActive: !!state.shower,
      showerPending: state.shower ? state.shower.queue.length : 0,
      showers: state.showerCount,
      spawned: state.spawned,
      nextSporadicIn: +Math.max(0, state.nextSporadic).toFixed(2),
      nextShowerIn: +Math.max(0, state.showerTimer).toFixed(1),
      auto: state.auto,
    };
  }

  return { group, update, spawnSporadic, startShower, getState, pool, state };
}

/* ------------------------------------------------------------ 行星（真实夜空里的常客：金星 / 木星 / 火星） */

function makePlanetTexture() {
  const S = 128;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.1, 'rgba(255,255,255,0.98)');
  g.addColorStop(0.2, 'rgba(235,244,255,0.72)');
  g.addColorStop(0.42, 'rgba(190,220,255,0.2)');
  g.addColorStop(1, 'rgba(150,190,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, S, S);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makePlanets() {
  const group = new THREE.Group();
  const tex = makePlanetTexture();
  // 位置按默认机位（C=[9,3.4,33] → T=[9,-0.66,13.4]）反推：都在地平线上方 2–6°，夜里肉眼可见
  const defs = [
    { key: 'jupiter', color: 0xfff0d4, x: -30, y: 13.6, z: -78, scale: 2.8, opacity: 0.95, phase: 0.4 }, // 木星：暖白
    { key: 'mars', color: 0xffb184, x: 27, y: 15.6, z: -78, scale: 2.1, opacity: 0.86, phase: 2.1 }, // 火星：橘红
    { key: 'venus', color: 0xe8f3ff, x: -8, y: 9.0, z: -84, scale: 2.4, opacity: 0.9, phase: 4.6 }, // 金星：冷白
  ];
  const items = [];
  for (const d of defs) {
    const mat = new THREE.SpriteMaterial({
      map: tex,
      color: d.color,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      fog: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    const sp = new THREE.Sprite(mat);
    sp.position.set(d.x, d.y, d.z);
    sp.scale.set(d.scale, d.scale, 1);
    sp.renderOrder = -8;
    sp.visible = false;
    sp.userData.noCast = true;
    sp.userData.noReceive = true;
    group.add(sp);
    items.push({ sprite: sp, mat, def: d });
  }
  return { group, items };
}

/* ------------------------------------------------------------ 阴云 / 雷雨云层（cover 高时压住天空） */

function makeStormClouds() {
  const group = new THREE.Group();
  const texA = makeCloudSpriteTexture(11);
  const texB = makeCloudSpriteTexture(17);
  const texC = makeCloudSpriteTexture(23);
  const defs = [
    { x: -150, y: 30, z: -196, sx: 230, sy: 58, speed: 1.5, base: 0.58, tex: texA, phase: 0.2 },
    { x: -42, y: 36, z: -210, sx: 260, sy: 70, speed: 1.1, base: 0.66, tex: texB, phase: 1.8 },
    { x: 82, y: 31, z: -200, sx: 240, sy: 60, speed: 1.35, base: 0.62, tex: texC, phase: 3.1 },
    { x: 196, y: 34, z: -206, sx: 220, sy: 54, speed: 1.5, base: 0.56, tex: texA, phase: 4.4 },
    { x: -232, y: 26, z: -186, sx: 190, sy: 46, speed: 1.25, base: 0.5, tex: texB, phase: 5.3 },
    { x: 278, y: 28, z: -190, sx: 200, sy: 48, speed: 1.4, base: 0.52, tex: texC, phase: 0.9 },
  ];
  const sprites = [];
  for (const d of defs) {
    const mat = new THREE.SpriteMaterial({
      map: d.tex,
      color: 0x9aa4ae,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      fog: false,
      toneMapped: false,
    });
    const sp = new THREE.Sprite(mat);
    sp.position.set(d.x, d.y, d.z);
    sp.scale.set(d.sx, d.sy, 1);
    sp.renderOrder = -7;
    sp.visible = false;
    sp.userData = { ...d, x0: d.x };
    group.add(sp);
    sprites.push(sp);
  }
  return { group, sprites };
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
  const smoothstep = (a, b, v) => {
    const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };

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

  // v0.14：月亮改成真实球体 Mesh + 等距月面贴图（不再是平面 Sprite 贴片）
  const moonRadius = 5.8;
  const moonTex = makeMoonTexture();
  const moon = new THREE.Mesh(
    new THREE.SphereGeometry(moonRadius, 56, 36),
    new THREE.MeshBasicMaterial({
      map: moonTex,
      color: new THREE.Color(0.66, 0.63, 0.57),
      transparent: true,
      opacity: 0,
      depthWrite: false,
      fog: false,
    }),
  );
  // 用 onBeforeCompile 给球体加一层球面边缘压暗（中心正对镜头亮、边缘暗），走标准材质管线，颜色与 Bloom 阈值稳定
  moon.material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vMoonN;\nvarying vec3 vMoonV;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvMoonN = normalize(normalMatrix * normal);\nvMoonV = normalize(-(modelViewMatrix * vec4(position, 1.0)).xyz);');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vMoonN;\nvarying vec3 vMoonV;')
      .replace('#include <map_fragment>', '#include <map_fragment>\nfloat moonMu = clamp(dot(normalize(vMoonN), normalize(vMoonV)), 0.0, 1.0);\ndiffuseColor.rgb *= 0.42 + 0.58 * pow(moonMu, 0.5);');
  };
  moon.position.set(-25, 11.6, -55);
  moon.rotation.y = -Math.PI / 2; // 让月面贴图 u≈0.5 的月海正面朝向岛南侧默认机位
  moon.visible = false;
  moon.userData.noCast = true;
  moon.userData.noReceive = true;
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

  /* ---------- v0.12 / v0.13 新增层（追加在 6 之后，保持既有 children 索引不变） ---------- */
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

  const meteors = createMeteorField();
  g.add(meteors.group); // children[9]（v0.13：偶发流星 + 流星雨）

  const planets = makePlanets();
  g.add(planets.group); // children[10]（v0.13：金 / 木 / 火三颗行星）

  const stormClouds = makeStormClouds();
  g.add(stormClouds.group); // children[11]（v0.13：阴云 / 雷雨云层）

  /* ---------- 状态 ---------- */
  let night = 0;
  let skyTint = new THREE.Color(0xffffff);
  let phase = 'day';
  let wx = { cover: 0.44, wind: 0.56, rain: 0, gray: 0.04, fogMul: 1, lightning: 0, dark: 0, flash: 0 };
  let starVis = 1;
  let moonVis = 1;
  let fireflyVis = 1;
  const cloudColorDay = new THREE.Color(0xffffff);
  const cloudColorNight = new THREE.Color(0x56709f);
  const cloudColorGolden = new THREE.Color(0xffd7b4);
  const cloudColorDawn = new THREE.Color(0xffe2e6);
  const stormSkyDay = new THREE.Color(0x7b8591);
  const stormSkyGolden = new THREE.Color(0x8d8587);
  const stormSkyDawn = new THREE.Color(0x8b8796);
  const stormSkyNight = new THREE.Color(0x121a2b);
  const stormCloudDay = new THREE.Color(0x7d8792);
  const stormCloudGolden = new THREE.Color(0x8f8584);
  const stormCloudNight = new THREE.Color(0x243250);
  const flashCol = new THREE.Color(0xdfeaff);
  const tmpCol = new THREE.Color();
  const tmpCol2 = new THREE.Color();
  const clamp01 = (v) => Math.min(1, Math.max(0, v));

  const apply = () => {
    const n = clamp(night, 0, 1);
    const cover = clamp01(wx.cover ?? 0.44);
    const gray = clamp01(wx.gray ?? 0);
    const dark = clamp01(wx.dark ?? 0);
    const rain = clamp01(wx.rain ?? 0);
    const fogMul = wx.fogMul ?? 1;
    const flash = clamp01(wx.flash ?? 0);
    const windSpeed = Math.max(0, wx.wind ?? 0.56);
    const cloudOcclude = smoothstep(0.4, 0.85, cover);
    const fogBlock = smoothstep(1.9, 4.2, fogMul);
    starVis = clamp01((1 - cloudOcclude * 0.92) * (1 - rain * 0.78) * (1 - fogBlock * 0.9) * (1 - gray * 0.35));
    moonVis = clamp01((1 - smoothstep(0.42, 0.9, cover) * 0.9) * (1 - rain * 0.72) * (1 - fogBlock * 0.95) * (1 - gray * 0.3));
    fireflyVis = clamp01((1 - rain * 1.2) * (1 - fogBlock) * (1 - Math.max(0, windSpeed - 0.82) * 2.2) * (1 - smoothstep(0.65, 0.95, cover) * 0.45));

    // 白昼天空：随天气向阴云灰蓝 / 暗灰靠拢，闪电瞬间提亮
    tmpCol.copy(skyTint);
    const grayMix = clamp01(gray * 0.82 + dark * 0.3 + cover * 0.08);
    if (phase === 'golden') tmpCol.lerp(stormSkyGolden, grayMix);
    else if (phase === 'dawn') tmpCol.lerp(stormSkyDawn, grayMix);
    else if (n > 0.55) tmpCol.lerp(stormSkyNight, grayMix);
    else tmpCol.lerp(stormSkyDay, grayMix);
    tmpCol.multiplyScalar(1 - dark * 0.34 + flash * 0.24);
    daySky.visible = n < 0.985;
    daySky.material.opacity = 1 - n * 0.96;
    daySky.material.color.copy(tmpCol);

    sunHalo.material.opacity =
      (1 - n) * (skyTexture ? 0.16 : 0.34) * 1.2 * (1 - smoothstep(0.18, 0.85, cover) * 0.92) * (1 - dark * 0.5 + flash * 0.2);
    sunHalo.material.color.copy(tmpCol);
    sunHalo.visible = n < 0.95 && sunHalo.material.opacity > 0.004;

    // 夜晚：云 / 雨 / 雾按比例遮住银河、星点、月亮与行星
    nightSky.visible = n > 0.01 && starVis > 0.01;
    nightSky.material.opacity = clamp01(n * starVis * (0.985 + flash * 0.015));
    nightSky.material.color.setScalar(1 + flash * 0.22);
    twinkleStars.visible = n > 0.02 && starVis > 0.02;
    starMat.uniforms.uOpacity.value = n * starVis;
    moon.visible = n > 0.02 && moonVis > 0.02;
    moon.material.opacity = n * moonVis;
    moonHalo.visible = moon.visible;
    moonHaloMat.opacity = n * moonVis * 0.7;
    moonReflection.visible = moon.visible;
    moonReflectionMat.opacity = n * moonVis * 0.46;
    for (const p of planets.items) {
      p.mat.color.set(p.def.color);
      p.mat.opacity = n > 0.02 ? n * starVis * p.def.opacity : 0;
      p.sprite.visible = p.mat.opacity > 0.02;
    }
    fireflies.group.visible = n > 0.03 && fireflyVis > 0.03;
    for (const c of fireflies.clusters) {
      c.visible = fireflies.group.visible;
      c.material.opacity = n * fireflyVis * 0.85;
    }

    // 云色：白天柔软白云，黄昏 / 清晨染暖，夜晚蓝灰；阴雨时压成铅灰，闪电瞬间照亮
    let cloudCol;
    let cloudVis;
    if (n > 0.55) { cloudCol = cloudColorNight; cloudVis = 0.9; }
    else if (phase === 'golden') { cloudCol = cloudColorGolden; cloudVis = 0.95; }
    else if (phase === 'dawn') { cloudCol = cloudColorDawn; cloudVis = 0.9; }
    else { cloudCol = cloudColorDay; cloudVis = 0.85; }
    const stormMix = clamp01(gray * 0.8 + dark * 0.22);
    const stormCol = n > 0.55 ? stormCloudNight : phase === 'golden' || phase === 'dawn' ? stormCloudGolden : stormCloudDay;
    tmpCol2.copy(cloudCol).lerp(stormCol, stormMix);
    if (dark > 0.01) tmpCol2.multiplyScalar(1 - dark * 0.18);
    if (flash > 0.001) tmpCol2.lerp(flashCol, Math.min(0.85, flash * 0.75));

    for (const sp of driftClouds.sprites) {
      const u = sp.userData;
      const nightFade = n > 0.55 ? 0.52 + 0.28 * Math.sin(u.phase) : 1;
      sp.material.color.copy(tmpCol2);
      sp.material.opacity = Math.min(
        0.95,
        u.base * cloudVis * (n > 0.55 ? 0.72 : 1) * nightFade * (0.86 + cover * 0.55 + dark * 0.3),
      );
      sp.visible = sp.material.opacity > 0.02;
    }
    // 阴云层：cover 升高时从高空压下来，雷雨时把天空盖成深灰蓝
    const stormVis = smoothstep(0.38, 0.9, cover) * (0.55 + dark * 0.3 + gray * 0.2);
    for (const sp of stormClouds.sprites) {
      const u = sp.userData;
      sp.material.color.copy(tmpCol2);
      sp.material.opacity = Math.min(0.92, u.base * stormVis * (0.88 + 0.12 * Math.sin(u.phase)));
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

  /** 天气数值（weather.state 的实时引用；每帧扫一遍更新天空 / 星月遮挡 / 云层） */
  const setWeather = (next) => {
    if (!next) return;
    wx = next;
    apply();
  };

  const animate = (t, dt = 0) => {
    starMat.uniforms.uTime.value = t;
    const n = clamp(night, 0, 1);
    const w = islandWind.sample(t);
    const cloudSpeedK = 0.55 + w.speed * 1.35;

    if (n > 0.02) {
      // 周日视运动：星点极慢旋转；月亮与行星保持常亮（行星几乎不闪）
      twinkleStars.rotation.y = Math.sin(t * 0.012) * 0.05 + t * 0.0016;
      if (moon.visible) {
        moon.material.opacity = n * moonVis * (0.97 + Math.sin(t * 0.7) * 0.03);
        moonHaloMat.opacity = n * moonVis * (0.78 + Math.sin(t * 0.55) * 0.1);
        moonReflectionMat.opacity = n * moonVis * (0.4 + Math.sin(t * 1.3) * 0.08);
        moonReflection.rotation.y = 0.5 + Math.sin(t * 0.35) * 0.06;
        moonReflection.scale.x = 1 + Math.sin(t * 0.9) * 0.08;
      }
      for (const p of planets.items) {
        if (p.sprite.visible) {
          p.mat.opacity = n * starVis * p.def.opacity * (0.94 + 0.06 * Math.sin(t * 0.8 + p.def.phase));
        }
      }
      if (fireflies.group.visible) {
        for (const c of fireflies.clusters) {
          const u = c.userData;
          c.position.x = Math.sin(t * 0.35 + u.phase) * 0.42;
          c.position.z = Math.cos(t * 0.28 + u.phase * 1.3) * 0.34;
          c.position.y = Math.sin(t * 0.6 + u.phase) * 0.14;
          c.material.opacity = n * fireflyVis * (0.58 + Math.sin(t * 1.9 + u.phase) * 0.26);
        }
      }
    }
    // 流云飘动：风越大飘得越快，出界后从另一侧循环回来
    for (const sp of driftClouds.sprites) {
      const u = sp.userData;
      const span = 360;
      let x = u.x + t * u.speed * cloudSpeedK;
      x = ((((x + 180) % span) + span) % span) - 180;
      sp.position.x = x;
      sp.position.y = u.y + Math.sin(t * 0.12 + u.phase) * 0.5;
    }
    // 阴云层漂移（更靠前、更快）
    for (const sp of stormClouds.sprites) {
      const u = sp.userData;
      const span = 460;
      let x = u.x0 + t * u.speed * cloudSpeedK * 0.85;
      x = ((((x + 230) % span) + span) % span) - 230;
      sp.position.x = x;
      sp.position.y = u.y + Math.sin(t * 0.09 + u.phase) * 0.9;
    }

    // 流星 / 流星雨：只在夜空清晰时出没；阴云 / 雨 / 雾会遮住
    const skyVis = clamp01(
      (1 - smoothstep(0.38, 0.85, wx.cover ?? 0.44)) *
      (1 - clamp01(wx.rain ?? 0) * 0.85) *
      (1 - smoothstep(1.9, 4.2, wx.fogMul ?? 1) * 0.9) *
      (1 - clamp01(wx.gray ?? 0) * 0.35),
    );
    meteors.update(dt, n * skyVis);
    return w;
  };

  setTime({ night: 0 });
  apply();

  return {
    group: g,
    setTime,
    setWeather,
    animate,
    triggerMeteorShower: (duration = 12, count = 24, opts = {}) => meteors.startShower({ duration, count, ...opts }),
    triggerMeteor: () => meteors.spawnSporadic(),
    getMeteorState: () => meteors.getState(),
    get night() {
      return night;
    },
    parts: {
      daySky,
      nightSky,
      moon,
      moonHalo,
      moonReflection,
      twinkleStars,
      fireflies,
      driftClouds,
      shooting: meteors.group,
      meteors,
      planets,
      stormClouds,
    },
  };
}