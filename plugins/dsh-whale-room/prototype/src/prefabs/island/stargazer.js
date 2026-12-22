/**
 * 晴海小岛 v0.15 · 沙丘观星木阁（Stargazer Pavilion · B 案）
 *
 * 造型主体在 Blender 生成的 stargazer.glb（scripts/island_assets/blender52/props_stargazer.py）：
 *   架高圆形木平台 + 8 根细木柱 + 贝壳状镂空木肋穹顶 + 黄铜天窗环 + 望远镜 + 星图桌 + 坐垫 + 暖灯串 + 月牙 + 壳片风铃。
 *
 * 这里叠加 three.js 动态部分：
 *   · 桌面圆形星图画布（星座 / 银河 / 刻度，缓慢旋转，夜间微微发光）
 *   · 暖色点光源（随夜色点亮，轻微呼吸/闪烁）
 *   · 望远镜 Star_Telescope 自动缓慢扫掠北天（俯仰 + 方位），夜间更活跃
 *   · 月牙 Star_Moon 轻摆、罗盘 Star_CompassNeedle 顺风偏转、4 串壳片风铃 Star_Chime0..3 由共享风场驱动
 *   · 灯泡 / 灯球 / 月牙 / 镜片的自发光强度随昼夜调节
 */

import * as THREE from 'three';
import { part, clamp } from '../kit.js';
import { instantiateIslandModel } from './assets.js';
import { islandWind } from './wind.js';

const DECK_T = 0.36;
const TBL = { x: 1.34, z: 0.26 };
const TBL_TOP = DECK_T + 0.70;
const LIGHT_NAMES = new Set(['Stargazer_Bulb', 'Stargazer_GlobeGlow', 'Stargazer_MoonGlow', 'Stargazer_Lens']);

function drawStarChart(canvas) {
  const ctx = canvas.getContext('2d');
  const W = canvas.width;
  const H = canvas.height;
  const cx = W / 2;
  const cy = H / 2;
  const R = W / 2 - 10;

  let seed = 20261222;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  ctx.clearRect(0, 0, W, H);
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, Math.PI * 2);
  ctx.clip();

  // 深靛蓝夜空底
  const bg = ctx.createRadialGradient(cx * 0.85, cy * 0.8, 20, cx, cy, R);
  bg.addColorStop(0, '#1d4266');
  bg.addColorStop(0.5, '#102a47');
  bg.addColorStop(1, '#071321');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // 斜向银河带
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(-0.72);
  const mw = ctx.createLinearGradient(0, -105, 0, 105);
  mw.addColorStop(0, 'rgba(110, 160, 225, 0)');
  mw.addColorStop(0.35, 'rgba(130, 175, 235, 0.11)');
  mw.addColorStop(0.5, 'rgba(235, 215, 175, 0.17)');
  mw.addColorStop(0.65, 'rgba(130, 175, 235, 0.11)');
  mw.addColorStop(1, 'rgba(110, 160, 225, 0)');
  ctx.fillStyle = mw;
  ctx.fillRect(-R * 1.5, -105, R * 3, 210);
  for (let i = 0; i < 220; i++) {
    const x = (rand() * 2 - 1) * R * 1.3;
    const spread = (rand() + rand() - 1) * 88;
    const r = 0.6 + rand() * 1.6;
    ctx.fillStyle = `rgba(225, 235, 255, ${0.15 + rand() * 0.45})`;
    ctx.beginPath();
    ctx.arc(x, spread, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  // 细碎背景星
  for (let i = 0; i < 190; i++) {
    const a = rand() * Math.PI * 2;
    const rr = Math.sqrt(rand()) * R * 0.94;
    const x = cx + Math.cos(a) * rr;
    const y = cy + Math.sin(a) * rr;
    const r = 0.7 + rand() * 1.5;
    ctx.fillStyle = `rgba(255, 248, 230, ${0.25 + rand() * 0.55})`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // 星座连线（归一化坐标 → 圆盘内）
  const pos = (p) => [cx + p[0] * R * 0.86, cy + p[1] * R * 0.86];
  const constellations = [
    {
      name: '北斗',
      labelAt: [-0.62, 0.36],
      stars: [[-0.60, 0.24], [-0.42, 0.14], [-0.26, 0.22], [-0.10, 0.18], [-0.14, 0.39], [0.03, 0.48], [0.20, 0.42]],
      lines: [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 6]],
      big: [0, 1, 4, 6],
    },
    {
      name: '仙后',
      labelAt: [0.26, -0.50],
      stars: [[0.22, -0.34], [0.33, -0.14], [0.44, -0.31], [0.55, -0.10], [0.65, -0.25]],
      lines: [[0, 1], [1, 2], [2, 3], [3, 4]],
      big: [0, 2, 4],
    },
    {
      name: '猎户',
      labelAt: [-0.38, 0.34],
      stars: [[-0.25, -0.30], [0.02, -0.30], [-0.14, -0.05], [-0.02, -0.02], [0.10, 0.00], [-0.18, 0.28], [0.08, 0.28]],
      lines: [[0, 2], [1, 4], [2, 3], [3, 4], [2, 5], [4, 6], [5, 6], [0, 1]],
      big: [0, 1, 2, 4, 5, 6],
    },
    {
      name: '天鹅',
      labelAt: [0.42, -0.46],
      stars: [[0.17, 0.30], [0.23, 0.10], [0.28, -0.14], [0.32, -0.40], [0.03, 0.02], [0.46, 0.18]],
      lines: [[0, 1], [1, 2], [2, 3], [4, 1], [1, 5]],
      big: [1, 3],
    },
  ];

  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const c of constellations) {
    const stars = c.stars.map(pos);
    ctx.strokeStyle = 'rgba(150, 205, 255, 0.48)';
    ctx.lineWidth = 1.8;
    for (const [a, b] of c.lines) {
      ctx.beginPath();
      ctx.moveTo(stars[a][0], stars[a][1]);
      ctx.lineTo(stars[b][0], stars[b][1]);
      ctx.stroke();
    }
    for (let i = 0; i < stars.length; i++) {
      const [x, y] = stars[i];
      const big = c.big?.includes(i);
      const rad = big ? 5.2 : 3.4;
      const g = ctx.createRadialGradient(x, y, 0, x, y, rad * 3.4);
      g.addColorStop(0, big ? 'rgba(255, 244, 205, 0.95)' : 'rgba(235, 246, 255, 0.85)');
      g.addColorStop(0.32, big ? 'rgba(255, 220, 140, 0.42)' : 'rgba(170, 215, 255, 0.30)');
      g.addColorStop(1, 'rgba(255, 220, 140, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, rad * 3.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = big ? '#fff4cf' : '#eef7ff';
      ctx.beginPath();
      ctx.arc(x, y, rad * 0.55, 0, Math.PI * 2);
      ctx.fill();
      if (big) {
        ctx.strokeStyle = 'rgba(255, 244, 205, 0.65)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(x - rad * 1.8, y);
        ctx.lineTo(x + rad * 1.8, y);
        ctx.moveTo(x, y - rad * 1.8);
        ctx.lineTo(x, y + rad * 1.8);
        ctx.stroke();
      }
    }
    if (c.labelAt) {
      const [lx, ly] = pos(c.labelAt);
      ctx.fillStyle = 'rgba(242, 222, 176, 0.72)';
      ctx.font = '600 15px "Noto Sans SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(c.name, lx, ly);
    }
  }
  ctx.restore();

  // 外圈刻度 + 双环边框
  ctx.strokeStyle = 'rgba(232, 196, 122, 0.9)';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(232, 196, 122, 0.45)';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.arc(cx, cy, R - 12, 0, Math.PI * 2);
  ctx.stroke();
  for (let i = 0; i < 72; i++) {
    const a = (i / 72) * Math.PI * 2;
    const major = i % 6 === 0;
    const r0 = R - (major ? 19 : 14);
    const r1 = R - 5;
    ctx.strokeStyle = major ? 'rgba(244, 216, 152, 0.85)' : 'rgba(232, 196, 122, 0.45)';
    ctx.lineWidth = major ? 2.2 : 1.1;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
    ctx.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
    ctx.stroke();
  }
}

function makeChartTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  drawStarChart(canvas);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  texture.center.set(0.5, 0.5);
  return texture;
}

function buildStargazerOverlay(g, model) {
  const telescope = model.getObjectByName('Star_Telescope');
  const moon = model.getObjectByName('Star_Moon');
  const needle = model.getObjectByName('Star_CompassNeedle');
  const chimes = [];
  for (let i = 0; i < 4; i++) {
    const piece = model.getObjectByName(`Star_Chime${i}`);
    if (piece) chimes.push({ piece, phase: i * 1.37 });
  }

  // 收集自发光材质（灯泡 / 灯球 / 月牙 / 镜片），保存 GLB 原始强度
  const glows = new Map();
  model.traverse((c) => {
    if (!c.isMesh) return;
    const mats = Array.isArray(c.material) ? c.material : [c.material];
    for (const m of mats) {
      if (!m || !LIGHT_NAMES.has(m.name) || glows.has(m.uuid)) continue;
      glows.set(m.uuid, { mat: m, name: m.name, base: m.emissiveIntensity ?? 1 });
    }
  });

  // 桌面星图画布（圆盘，略高于 GLB 里的深蓝底盘）
  const chartTex = makeChartTexture();
  const chartMat = new THREE.MeshStandardMaterial({
    map: chartTex,
    roughness: 0.58,
    metalness: 0.0,
    emissive: 0xffffff,
    emissiveMap: chartTex,
    emissiveIntensity: 0.32,
    side: THREE.DoubleSide,
  });
  const chart = part(g, new THREE.CircleGeometry(0.302, 48), chartMat, [TBL.x, TBL_TOP + 0.015, TBL.z], [-Math.PI / 2, 0, 0]);
  chart.name = 'Star_Chart';
  chart.userData.noCast = true;

  // 暖色点光源：夜里把灯串 / 月牙周围照亮
  const glowLight = new THREE.PointLight(0xffc98a, 0, 11, 2);
  glowLight.position.set(0, 2.25, 0.15);
  g.add(glowLight);
  // 天窗环下一颗很弱的冷色补光，让望远镜黄铜有高光
  const skyLight = new THREE.PointLight(0x9cc8ff, 0.0, 6, 2);
  skyLight.position.set(0, 3.2, -0.2);
  g.add(skyLight);

  g.userData.stargazer = { telescope, moon, needle, chimes, chart, chartMat, glowLight, glows: [...glows.values()] };

  let night = 0;
  g.userData.time = (state = {}) => {
    night = clamp(state.night ?? 0, 0, 1);
    chartMat.emissiveIntensity = 0.28 + night * 1.35;
    skyLight.intensity = 0.15 + night * 0.75;
  };

  let lastT = null;
  let yaw = 0.15;
  let tilt = -0.62;
  if (telescope) telescope.rotation.order = 'YXZ';

  g.userData.animate = (t, dt) => {
    const d = Number.isFinite(dt) ? Math.min(0.1, Math.max(0, dt)) : lastT == null ? 0 : Math.min(0.1, Math.max(0, t - lastT));
    lastT = t;
    const w = islandWind.sample(t);

    // 望远镜缓慢扫掠北天：夜里扫得更专注，风大时略受扰动
    const targetYaw = Math.sin(t * 0.082) * 0.86 + Math.sin(t * 0.031 + 1.2) * 0.22 + w.dir * 0.08;
    const high = 0.5 + 0.5 * Math.sin(t * 0.067 + 0.8);
    const targetTilt = -(0.46 + high * 0.28 + night * 0.10);
    const k = 1 - Math.exp(-d * (1.1 + night * 0.5));
    yaw += (targetYaw - yaw) * k;
    tilt += (targetTilt - tilt) * k;
    if (telescope) {
      telescope.rotation.y = yaw;
      telescope.rotation.x = tilt;
    }

    if (moon) {
      moon.rotation.y = Math.sin(t * 0.45) * 0.48 + Math.sin(t * 1.05) * 0.04;
      moon.rotation.z = Math.sin(t * 0.72) * 0.085;
    }
    if (needle) needle.rotation.y = Math.sin(t * 0.52) * 0.62 + w.dir * 0.45 + Math.sin(t * 1.4) * 0.05;
    if (chartTex) chartTex.rotation = t * 0.011;

    const chimeAmp = 0.09 + w.speed * 0.22;
    for (const c of chimes) {
      c.piece.rotation.z = Math.sin(t * 2.1 + c.phase) * chimeAmp + Math.sin(t * 5.0 + c.phase * 1.6) * 0.03 * w.speed;
      c.piece.rotation.x = Math.sin(t * 1.6 + c.phase * 0.8) * chimeAmp * 0.7 + Math.cos(t * 4.2 + c.phase) * 0.024 * w.speed;
    }

    const flicker = 0.93 + Math.sin(t * 4.1) * 0.05 + Math.sin(t * 7.3) * 0.02;
    glowLight.intensity = night * 4.3 * flicker;
    chartMat.emissiveIntensity = 0.28 + night * (1.25 + Math.sin(t * 1.3) * 0.10);
    const boosts = { Stargazer_Lens: 0.25, Stargazer_MoonGlow: 0.42, Stargazer_GlobeGlow: 0.5, Stargazer_Bulb: 0.58 };
    for (const [i, item] of [...glows.values()].entries()) {
      const boost = boosts[item.name] ?? 0.5;
      const wave = 0.96 + Math.sin(t * 2.7 + i * 1.9) * 0.04;
      item.mat.emissiveIntensity = item.base * (0.45 + night * boost) * wave;
    }
  };
}

/** 兜底程序化版本（GLB 加载失败时仍能看见一座可辨认的观星木阁） */
function buildStargazerFallback(kit) {
  const g = new THREE.Group();
  const light = kit.mat(0xe8cc9e, { roughness: 0.86 });
  const dark = kit.mat(0xb98d5b, { roughness: 0.9 });
  const brass = kit.mat(0xc9a35b, { roughness: 0.36, metalness: 0.6 });
  part(g, new THREE.CylinderGeometry(2.48, 2.48, 0.1, 36), light, [0, DECK_T - 0.05, 0]);
  for (let i = 0; i < 8; i++) {
    const a = Math.PI / 8 + (i / 8) * Math.PI * 2;
    part(g, new THREE.CylinderGeometry(0.055, 0.065, 2.28, 8), i % 2 ? light : dark, [Math.cos(a) * 2.25, DECK_T + 1.14, Math.sin(a) * 2.25], [0, 0, 0.05 * Math.cos(a)], [1, 1, 1]);
  }
  part(g, new THREE.TorusGeometry(2.25, 0.055, 6, 40), dark, [0, 2.62, 0], [Math.PI / 2, 0, 0]);
  part(g, new THREE.TorusGeometry(1.52, 0.045, 6, 36), light, [0, 3.36, 0], [Math.PI / 2, 0, 0]);
  part(g, new THREE.TorusGeometry(0.62, 0.055, 7, 28), brass, [0, 3.84, 0], [Math.PI / 2, 0, 0]);
  for (let i = 0; i < 8; i++) {
    const a = Math.PI / 8 + (i / 8) * Math.PI * 2;
    const from = new THREE.Vector3(Math.cos(a) * 2.25, 2.62, Math.sin(a) * 2.25);
    const to = new THREE.Vector3(Math.cos(a) * 0.62, 3.84, Math.sin(a) * 0.62);
    const dir = to.clone().sub(from);
    const rod = part(g, new THREE.CylinderGeometry(0.045, 0.055, dir.length(), 7), light, [0, 0, 0]);
    rod.position.copy(from).addScaledVector(dir, 0.5);
    rod.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
  }
  part(g, new THREE.CylinderGeometry(0.09, 0.13, 1.1, 12), brass, [-0.58, DECK_T + 1.85, -0.62], [-0.55, 0, 0]);
  part(g, new THREE.CylinderGeometry(0.52, 0.52, 0.06, 24), light, [TBL.x, TBL_TOP, TBL.z]);
  part(g, new THREE.CylinderGeometry(0.09, 0.11, 0.66, 10), dark, [TBL.x, DECK_T + 0.34, TBL.z]);
  return g;
}

export function stargazer(_def, kit) {
  const model = instantiateIslandModel('stargazer');
  if (model) {
    const g = new THREE.Group();
    g.add(model);
    buildStargazerOverlay(g, model);
    return g;
  }
  return buildStargazerFallback(kit);
}