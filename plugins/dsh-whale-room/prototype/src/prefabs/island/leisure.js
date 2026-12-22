/**
 * 晴海小岛 · 海岛慢生活道具（v0.7）
 *   · beachKitchen   海边小厨房：烤炉 / 汤锅 / 切菜板 / 水果碗 / 饮料 / 小木凳
 *   · fishingPier    泻湖钓鱼码头：木栈桥 / 栏杆 / 鱼竿 / 木桶 / 折凳 / 救生圈 / 灯笼
 *   · loungeSet      棕榈树下休闲角：躺椅 / 小圆几 / 木吉他 / 野餐篮
 *   · campfire       篝火角：石圈 / 篝火 / 原木坐凳 / 火星
 */

import * as THREE from 'three';
import { part, rnd, clamp } from '../kit.js';
import { instantiateIslandModel } from './assets.js';

const WOOD_LIGHT = 0xe8cc9e;
const WOOD_MID = 0xd5b07e;
const WOOD_DARK = 0xb98d5b;
const WOOD_DEEP = 0x9d7447;
const LEAF_A = 0x6f9e62;
const LEAF_B = 0x87b674;
const ROPE = 0xd8c19a;

function cylinderBetween(parent, a, b, radius, material, segments = 6) {
  const from = new THREE.Vector3(...a);
  const to = new THREE.Vector3(...b);
  const dir = to.clone().sub(from);
  const len = dir.length();
  const mesh = part(parent, new THREE.CylinderGeometry(radius, radius, len, segments), material, [0, 0, 0]);
  mesh.position.copy(from).addScaledVector(dir, 0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
  return mesh;
}

/* ============================================================ 海边小厨房（v0.9：L 形白台面 + 圆顶披萨炉） */

/* ---------- v0.10 GLB 叠加层：柜体/烤炉/台面物件/方凳主体在 beach-kitchen.glb，这里补蒸汽 / 炉火光 / 节日暖光 ---------- */
function buildBeachKitchenOverlay(g, kit, model) {
  const topY = 0.98;
  const potX = -0.32;
  const light = kit.mat(WOOD_LIGHT, { roughness: 0.86 });
  const mid = kit.mat(WOOD_MID, { roughness: 0.88 });
  const dark = kit.mat(WOOD_DARK, { roughness: 0.9 });

  // 烤炉口的炉火亮光（与 GLB 烤炉同一变换）+ 炉内点光
  const oven = new THREE.Group();
  oven.position.set(-0.92, topY, -0.06);
  oven.rotation.y = 0.62;
  const ovenGlowMat = new THREE.MeshBasicMaterial({ color: 0xff8a2e, toneMapped: false });
  const glowPlane = part(oven, new THREE.PlaneGeometry(0.2, 0.15), ovenGlowMat, [0, 0.17, 0.318]);
  glowPlane.userData.noCast = true;
  const ovenLight = new THREE.PointLight(0xff9440, 1.6, 3.2, 2);
  ovenLight.position.set(0, 0.22, 0.5);
  oven.add(ovenLight);
  g.add(oven);

  // 汤锅蒸汽（3 团半透明白雾）
  const steamMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.24, depthWrite: false, toneMapped: false });
  const steam = [];
  for (let i = 0; i < 3; i++) {
    const s = part(g, new THREE.SphereGeometry(0.1, 6, 5), steamMat, [potX, topY + 0.4, -0.12]);
    s.userData.noCast = true;
    s.userData.noReceive = true;
    s.userData.phase = i / 3;
    steam.push(s);
  }

  // 方凳（台面前偏左）
  const stool = instantiateIslandModel('stool');
  if (stool) {
    stool.position.set(0.26, 0.02, 1.1);
    stool.rotation.y = 0.5;
    stool.scale.setScalar(1.05);
    g.add(stool);
  } else {
    const s = new THREE.Group();
    s.position.set(0.26, 0.02, 1.1);
    part(s, new THREE.BoxGeometry(0.42, 0.06, 0.42), light, [0, 0.42, 0]);
    for (const x of [-0.16, 0.16]) {
      for (const z of [-0.16, 0.16]) part(s, new THREE.BoxGeometry(0.05, 0.4, 0.05), mid, [x, 0.2, z]);
    }
    g.add(s);
  }

  // 台面角落小暖灯：GLB 里有 Kitchen_LampCore 发光球，这里只补点光 + 夜间提亮
  let lampCoreMat = null;
  model.traverse((c) => {
    if (!c.isMesh) return;
    const ms = Array.isArray(c.material) ? c.material : [c.material];
    for (const m of ms) if (m && m.name === 'Kitchen_LampCore') lampCoreMat = m;
  });
  const warmLight = new THREE.PointLight(0xffb86b, 0, 7, 2);
  warmLight.position.set(-0.4, topY + 0.8, 0.35);
  g.add(warmLight);

  let night = 0;
  g.userData.time = (state = {}) => {
    night = clamp(state.night ?? 0, 0, 1);
    warmLight.intensity = night * 3.6;
    if (lampCoreMat) lampCoreMat.emissiveIntensity = 0.55 + night * 1.05;
  };
  g.userData.animate = (t) => {
    for (const s of steam) {
      const q = (t * 0.22 + s.userData.phase) % 1;
      s.position.set(potX + Math.sin(t * 1.5 + q * 6) * 0.07, topY + 0.3 + q * 0.55, -0.12 + Math.cos(t * 1.1 + q * 4) * 0.05);
      s.scale.setScalar(0.6 + q * 1.4);
      s.material.opacity = 0.26 * (1 - q);
    }
    ovenGlowMat.color.setRGB(1, 0.5 + Math.sin(t * 5.3) * 0.06, 0.16 + Math.sin(t * 5.3) * 0.04);
    ovenLight.intensity = 1.4 + Math.sin(t * 6.2) * 0.3 + night * 1.2;
    warmLight.intensity = night * 3.6 * (0.95 + Math.sin(t * 5.8) * 0.05);
  };
}

export function beachKitchen(_def, kit) {
  const kitchenModel = instantiateIslandModel('beach-kitchen');
  if (kitchenModel) {
    const gg = new THREE.Group();
    gg.add(kitchenModel);
    buildBeachKitchenOverlay(gg, kit, kitchenModel);
    return gg;
  }
  const g = new THREE.Group();
  const light = kit.mat(WOOD_LIGHT, { roughness: 0.86 });
  const mid = kit.mat(WOOD_MID, { roughness: 0.88 });
  const dark = kit.mat(WOOD_DARK, { roughness: 0.9 });
  const deep = kit.mat(WOOD_DEEP, { roughness: 0.92 });
  const white = kit.mat(0xfbf8f1, { roughness: 0.7 });
  const stone = kit.mat(0xf7f5ef, { roughness: 0.42 });
  const metal = kit.mat(0xa9b4bd, { roughness: 0.4, metalness: 0.45 });
  const darkMetal = kit.mat(0x565d66, { roughness: 0.5, metalness: 0.35 });
  const ovenShell = kit.mat(0x6f6a67, { roughness: 0.62, metalness: 0.12 });
  const ovenTrim = kit.mat(0x8f8883, { roughness: 0.5, metalness: 0.2 });

  // 长台：x -1.32 .. 1.2（W = 2.52），深 0.8，台面高 0.98
  const W = 2.52;
  const D = 0.8;
  const H = 0.88;
  const topY = H + 0.1; // 台面顶

  /* ---------- 柜体 + 白色石台面 ---------- */
  part(g, new THREE.BoxGeometry(W, H, D), light, [-0.06, H / 2 + 0.03, 0]);
  part(g, new THREE.BoxGeometry(W + 0.1, 0.1, D + 0.1), stone, [-0.06, H + 0.05, 0]);
  part(g, new THREE.BoxGeometry(W + 0.02, 0.07, D + 0.02), mid, [-0.06, 0.035, 0]);
  // 木纹竖条（柜体正面）
  for (let i = 0; i < 9; i++) {
    const x = -1.28 + i * 0.3;
    part(g, new THREE.BoxGeometry(0.03, H - 0.08, 0.02), mid, [x, H / 2 + 0.02, D / 2 + 0.005]);
  }

  /* ---------- 左段：开放格（收纳篮 / 陶罐） ---------- */
  part(g, new THREE.BoxGeometry(0.72, 0.56, 0.03), kit.mat(0xe7d2ad, { roughness: 0.95 }), [-0.9, 0.42, D / 2 + 0.002]);
  for (const s of [0, 1]) part(g, new THREE.BoxGeometry(0.76, 0.045, 0.1), white, [-0.9, 0.2 + s * 0.42, D / 2 + 0.04]);
  part(g, new THREE.BoxGeometry(0.3, 0.2, 0.024), kit.mat(0xd9b98c, { roughness: 0.95 }), [-0.98, 0.3, D / 2 + 0.03]);
  part(g, new THREE.BoxGeometry(0.3, 0.034, 0.03), kit.mat(0xc49a67, { roughness: 0.95 }), [-0.98, 0.4, D / 2 + 0.035]);
  part(g, new THREE.CylinderGeometry(0.1, 0.12, 0.26, 9), kit.mat(0xd8cdb8, { roughness: 0.8 }), [-0.76, 0.66, D / 2 - 0.02]);
  part(g, new THREE.CylinderGeometry(0.105, 0.105, 0.035, 9), dark, [-0.76, 0.8, D / 2 - 0.02]);

  /* ---------- 中段：开放格（锅 / 碗 / 罐） ---------- */
  part(g, new THREE.BoxGeometry(0.86, 0.56, 0.03), kit.mat(0xe7d2ad, { roughness: 0.95 }), [-0.1, 0.42, D / 2 + 0.002]);
  part(g, new THREE.BoxGeometry(0.9, 0.045, 0.1), white, [-0.1, 0.42, D / 2 + 0.04]);
  part(g, new THREE.CylinderGeometry(0.13, 0.11, 0.2, 10), kit.mat(0xd9785f, { roughness: 0.6 }), [-0.38, 0.3, D / 2 - 0.03]);
  part(g, new THREE.CylinderGeometry(0.12, 0.12, 0.03, 10), dark, [-0.38, 0.41, D / 2 - 0.03]);
  part(g, new THREE.CylinderGeometry(0.11, 0.09, 0.2, 10), kit.mat(0x6e9fb8, { roughness: 0.5 }), [-0.08, 0.3, D / 2 - 0.04]);
  for (let i = 0; i < 3; i++) {
    part(g, new THREE.CylinderGeometry(0.075, 0.075, 0.035, 10), kit.mat([0xf2e6cf, 0xe9a25c, 0x8fb98a][i]), [0.16, 0.23 + i * 0.06, D / 2 - 0.02]);
  }
  part(g, new THREE.BoxGeometry(0.16, 0.2, 0.14), kit.mat(0xd9785f, { roughness: 0.7 }), [0.32, 0.3, D / 2 - 0.04]);
  part(g, new THREE.CylinderGeometry(0.08, 0.09, 0.22, 10), kit.mat(0x9bd4c0, { roughness: 0.3 }), [-0.06, 0.62, D / 2 + 0.02]); // 上格
  part(g, new THREE.CylinderGeometry(0.085, 0.085, 0.035, 10), dark, [-0.06, 0.74, D / 2 + 0.02]);

  /* ---------- 右段：白色抽屉柜 ---------- */
  part(g, new THREE.BoxGeometry(0.62, H - 0.1, 0.05), white, [0.7, H / 2 + 0.04, D / 2 + 0.01]);
  for (let i = 0; i < 2; i++) {
    part(g, new THREE.BoxGeometry(0.54, 0.32, 0.035), white, [0.7, 0.26 + i * 0.38, D / 2 + 0.045]);
    part(g, new THREE.BoxGeometry(0.54, 0.012, 0.04), kit.mat(0xded7c8), [0.7, 0.42 + i * 0.38, D / 2 + 0.05]);
    part(g, new THREE.SphereGeometry(0.035, 7, 5), kit.mat(0xd6a86a, { roughness: 0.5 }), [0.7, 0.26 + i * 0.38, D / 2 + 0.075]);
  }
  // 右端侧面挂板（小木牌）
  part(g, new THREE.BoxGeometry(0.03, 0.16, 0.24), mid, [1.27, 0.6, 0.1]);

  /* ---------- 圆顶披萨烤炉（放在台面左端，炉口朝右前方） ---------- */
  const oven = new THREE.Group();
  oven.position.set(-0.92, topY, -0.06);
  oven.rotation.y = 0.62;
  // 底座石板
  part(oven, new THREE.BoxGeometry(0.74, 0.05, 0.66), darkMetal, [0, 0.025, 0]);
  part(oven, new THREE.BoxGeometry(0.62, 0.04, 0.54), kit.mat(0x3c3f45, { roughness: 0.7 }), [0, 0.06, 0]);
  // 炉体：半圆柱拱顶（轴向沿 z，炉口朝 +z）
  const arch = part(oven, new THREE.CylinderGeometry(0.3, 0.3, 0.5, 18, 1, false, 0, Math.PI), ovenShell, [0, 0.26, 0.02], [Math.PI / 2, 0, Math.PI / 2]);
  arch.scale.set(1, 1, 1.12);
  part(oven, new THREE.BoxGeometry(0.56, 0.2, 0.5), ovenShell, [0, 0.16, 0.02]);
  // 顶部小烟囱钮
  part(oven, new THREE.CylinderGeometry(0.07, 0.08, 0.07, 10), ovenTrim, [0, 0.59, -0.02]);
  part(oven, new THREE.SphereGeometry(0.045, 7, 5), ovenTrim, [0, 0.64, -0.02]);
  // 炉口：金属门框 + 拱形开口 + 炉火亮光 + 披萨
  part(oven, new THREE.BoxGeometry(0.46, 0.24, 0.05), ovenTrim, [0, 0.2, 0.285]);
  part(oven, new THREE.CircleGeometry(0.115, 14, 0, Math.PI), darkMetal, [0, 0.2, 0.312]);
  part(oven, new THREE.BoxGeometry(0.23, 0.12, 0.012), darkMetal, [0, 0.14, 0.312]);
  const ovenGlowMat = new THREE.MeshBasicMaterial({ color: 0xff8a2e, toneMapped: false });
  part(oven, new THREE.PlaneGeometry(0.2, 0.15), ovenGlowMat, [0, 0.17, 0.318]);
  const emberMat = new THREE.MeshBasicMaterial({ color: 0xffd27a, toneMapped: false });
  // 炉里的披萨（圆盘 + 橙黄芝士）
  const pizza = new THREE.Group();
  pizza.position.set(0.0, 0.13, 0.325);
  part(pizza, new THREE.CylinderGeometry(0.075, 0.075, 0.012, 12), kit.mat(0xf2c271, { roughness: 0.8 }), [0, 0, 0], [Math.PI / 2, 0, 0]);
  part(pizza, new THREE.CylinderGeometry(0.06, 0.06, 0.014, 12), kit.mat(0xffb347, { roughness: 0.7 }), [0, 0, 0.003], [Math.PI / 2, 0, 0]);
  oven.add(pizza);
  // 炉内火光
  const ovenLight = new THREE.PointLight(0xff9440, 1.6, 3.2, 2);
  ovenLight.position.set(0, 0.22, 0.5);
  oven.add(ovenLight);
  // 烤炉提手
  for (const s of [-1, 1]) part(oven, new THREE.TorusGeometry(0.045, 0.014, 5, 10, Math.PI), metal, [s * 0.32, 0.31, 0.0], [0, 0, -s * Math.PI / 2]);
  g.add(oven);

  /* ---------- 台面物件 ---------- */
  const potX = -0.32;
  const pot = new THREE.Group();
  pot.position.set(potX, topY, -0.12);
  part(pot, new THREE.CylinderGeometry(0.19, 0.19, 0.24, 16), darkMetal, [0, 0.12, 0]);
  part(pot, new THREE.TorusGeometry(0.195, 0.018, 5, 18), metal, [0, 0.24, 0], [Math.PI / 2, 0, 0]);
  part(pot, new THREE.CylinderGeometry(0.175, 0.175, 0.028, 16), metal, [0, 0.262, 0]);
  part(pot, new THREE.SphereGeometry(0.05, 7, 5), darkMetal, [0, 0.295, 0]);
  for (const s of [-1, 1]) {
    part(pot, new THREE.BoxGeometry(0.16, 0.035, 0.06), darkMetal, [s * 0.26, 0.2, 0], [0, 0, s * 0.12]);
  }
  g.add(pot);
  // 蒸汽（3 团半透明白雾）
  const steamMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.24, depthWrite: false, toneMapped: false });
  const steam = [];
  for (let i = 0; i < 3; i++) {
    const s = part(g, new THREE.SphereGeometry(0.1, 6, 5), steamMat, [potX, topY + 0.4, -0.12]);
    s.userData.noCast = true;
    s.userData.noReceive = true;
    s.userData.phase = i / 3;
    steam.push(s);
  }

  // 木托盘 + 三只调料罐
  part(g, new THREE.BoxGeometry(0.44, 0.035, 0.2), kit.mat(0xd9b98c, { roughness: 0.9 }), [0.02, topY + 0.02, -0.3], [0, 0.06, 0]);
  for (const [dx, c, h] of [[-0.13, 0xd9785f, 0.15], [0, 0xe9a25c, 0.17], [0.13, 0xf2e6cf, 0.13]]) {
    part(g, new THREE.CylinderGeometry(0.042, 0.045, h, 8), kit.mat(c, { roughness: 0.45 }), [0.02 + dx, topY + 0.04 + h / 2, -0.3]);
    part(g, new THREE.CylinderGeometry(0.03, 0.03, 0.03, 6), kit.mat(0x8d5a36), [0.02 + dx, topY + 0.06 + h, -0.3]);
  }
  // 高瓶 + 一杯柠檬水
  part(g, new THREE.CylinderGeometry(0.04, 0.05, 0.3, 10), kit.mat(0xeef7f2, { transparent: true, opacity: 0.72, roughness: 0.15 }), [0.34, topY + 0.15, -0.24]);
  part(g, new THREE.CylinderGeometry(0.025, 0.04, 0.08, 8), kit.mat(0x9fc7b8, { roughness: 0.3 }), [0.34, topY + 0.34, -0.24]);
  part(g, new THREE.CylinderGeometry(0.06, 0.05, 0.14, 10), kit.mat(0xf6d76e, { transparent: true, opacity: 0.8, roughness: 0.2 }), [0.56, topY + 0.07, -0.22]);
  part(g, new THREE.CylinderGeometry(0.011, 0.011, 0.2, 4), kit.mat(0xe36b5a), [0.59, topY + 0.17, -0.22], [0.15, 0, -0.3]);
  part(g, new THREE.SphereGeometry(0.05, 7, 5), kit.mat(0x6fae6a), [0.56, topY + 0.15, -0.22], [0, 0, 0], [1.1, 0.5, 1.1]);
  // 切菜板 + 面包片 + 刀
  part(g, new THREE.BoxGeometry(0.54, 0.04, 0.36), kit.mat(0xd7b280, { roughness: 0.85 }), [0.2, topY + 0.025, 0.16], [0, 0.06, 0]);
  for (const [dx, dz, c] of [[-0.12, 0.02, 0xf5deb0], [0.02, 0.04, 0xf8e7c2], [0.13, 0.0, 0xf2d69e]]) {
    part(g, new THREE.BoxGeometry(0.18, 0.035, 0.11), kit.mat(c, { roughness: 0.85 }), [0.24 + dx, topY + 0.065, 0.16 + dz], [0, 0.3 + dz * 2, 0]);
  }
  part(g, new THREE.BoxGeometry(0.22, 0.02, 0.06), metal, [0.12, topY + 0.09, 0.2], [0, 0.5, 0]);
  part(g, new THREE.BoxGeometry(0.1, 0.035, 0.045), deep, [0.0, topY + 0.095, 0.215], [0, 0.5, 0]);
  // 小浅碗（红色蘸酱）
  part(g, new THREE.CylinderGeometry(0.11, 0.085, 0.07, 12), white, [0.56, topY + 0.05, 0.2]);
  part(g, new THREE.CylinderGeometry(0.085, 0.085, 0.02, 12), kit.mat(0xd9503f, { roughness: 0.5 }), [0.56, topY + 0.075, 0.2]);
  // 大水果碗
  const bowl = new THREE.Group();
  bowl.position.set(0.84, topY, 0.02);
  part(bowl, new THREE.CylinderGeometry(0.25, 0.15, 0.15, 16), kit.mat(0xfbf6ec, { roughness: 0.5 }), [0, 0.075, 0]);
  part(bowl, new THREE.CylinderGeometry(0.26, 0.26, 0.02, 16), kit.mat(0xf0e6d2, { roughness: 0.5 }), [0, 0.15, 0]);
  const fruits = [
    [0, 0.21, 0, 0.1, 0xff9f3f], [-0.13, 0.19, 0.05, 0.085, 0xf5d04c], [0.12, 0.19, 0.04, 0.088, 0xe9654f],
    [0.02, 0.18, -0.11, 0.08, 0x8fbf62], [-0.08, 0.18, -0.08, 0.075, 0xffbe5c], [0.14, 0.2, -0.07, 0.07, 0xf2e2c0],
  ];
  for (const [x, y, z, r, c] of fruits) {
    part(bowl, new THREE.SphereGeometry(r, 9, 7), kit.mat(c, { roughness: 0.55 }), [x, y, z], [rnd(), rnd(), rnd()]);
  }
  part(bowl, new THREE.SphereGeometry(0.07, 7, 5), kit.mat(0x6fae6a), [0.02, 0.26, -0.02], [0, 0.3, 0.4], [1.2, 0.5, 0.9]);
  g.add(bowl);
  // 台面左后角的小盆栽
  const herb = new THREE.Group();
  herb.position.set(-1.18, topY, -0.28);
  part(herb, new THREE.CylinderGeometry(0.075, 0.06, 0.14, 8), kit.mat(0xd58c6d), [0, 0.07, 0]);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    part(herb, new THREE.ConeGeometry(0.045, 0.2, 4), kit.mat(i % 2 ? LEAF_A : LEAF_B), [Math.cos(a) * 0.045, 0.22, Math.sin(a) * 0.045], [Math.sin(a) * 0.4, 0, -Math.cos(a) * 0.4]);
  }
  g.add(herb);

  // 方凳（台面前偏左，v6 画面 (318,972) 处）
  const stool = instantiateIslandModel('stool');
  if (stool) {
    stool.position.set(0.26, 0.02, 1.1);
    stool.rotation.y = 0.5;
    stool.scale.setScalar(1.05);
    g.add(stool);
  } else {
    const s = new THREE.Group();
    s.position.set(0.26, 0.02, 1.1);
    part(s, new THREE.BoxGeometry(0.42, 0.06, 0.42), light, [0, 0.42, 0]);
    for (const x of [-0.16, 0.16]) {
      for (const z of [-0.16, 0.16]) part(s, new THREE.BoxGeometry(0.05, 0.4, 0.05), mid, [x, 0.2, z]);
    }
    g.add(s);
  }

  // 台面角落小暖灯（夜晚）
  const lampCoreMat = new THREE.MeshBasicMaterial({ color: 0xffd69a, toneMapped: false });
  part(g, new THREE.CylinderGeometry(0.04, 0.05, 0.1, 8), dark, [1.08, topY + 0.05, 0.28]);
  part(g, new THREE.SphereGeometry(0.075, 7, 5), lampCoreMat, [1.08, topY + 0.15, 0.28]);
  const warmLight = new THREE.PointLight(0xffb86b, 0, 7, 2);
  warmLight.position.set(-0.4, topY + 0.8, 0.35);
  g.add(warmLight);

  let night = 0;
  g.userData.time = (state = {}) => {
    night = clamp(state.night ?? 0, 0, 1);
    warmLight.intensity = night * 3.6;
    lampCoreMat.color.setRGB(1, 0.83, 0.55).multiplyScalar(0.6 + night * 1.6);
  };
  g.userData.animate = (t) => {
    for (const s of steam) {
      const q = (t * 0.22 + s.userData.phase) % 1;
      s.position.set(potX + Math.sin(t * 1.5 + q * 6) * 0.07, topY + 0.3 + q * 0.55, -0.12 + Math.cos(t * 1.1 + q * 4) * 0.05);
      s.scale.setScalar(0.6 + q * 1.4);
      s.material.opacity = 0.26 * (1 - q);
    }
    ovenGlowMat.color.setRGB(1, 0.5 + Math.sin(t * 5.3) * 0.06, 0.16 + Math.sin(t * 5.3) * 0.04);
    emberMat.opacity = 0.7 + Math.sin(t * 7.1 + 1) * 0.18;
    ovenLight.intensity = 1.4 + Math.sin(t * 6.2) * 0.3 + night * 1.2;
    warmLight.intensity = night * 3.6 * (0.95 + Math.sin(t * 5.8) * 0.05);
  };
  return g;
}

/* ============================================================ 钓鱼码头 */

/* ---------- v0.10 GLB 叠加层：栈桥/栏杆/木桶/折凳/鱼竿/灯笼主体在 fishing-pier.glb，这里补浮漂 / 涟漪 / 摆动 / 灯火 ---------- */
function buildFishingPierOverlay(g, kit, model) {
  const deckY = 0.42;
  const rodGroup = model.getObjectByName('Pier_Rod');
  const lantern = model.getObjectByName('Pier_Lantern');
  let lanternCoreMat = null;
  model.traverse((c) => {
    if (!c.isMesh) return;
    const ms = Array.isArray(c.material) ? c.material : [c.material];
    for (const m of ms) if (m && m.name === 'Pier_LanternCore') lanternCoreMat = m;
  });

  const bobberPos = [0.22, -0.03, 6.7];
  const bobber = new THREE.Group();
  bobber.position.set(...bobberPos);
  part(bobber, new THREE.SphereGeometry(0.075, 8, 6), kit.mat(0xf7f4ec), [0, 0, 0]);
  part(bobber, new THREE.SphereGeometry(0.078, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2), kit.mat(0xe25f4e), [0, 0.03, 0]);
  part(bobber, new THREE.CylinderGeometry(0.012, 0.012, 0.12, 4), kit.mat(0xe25f4e), [0, 0.12, 0]);
  g.add(bobber);
  const rippleMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.42, depthWrite: false, toneMapped: false, side: THREE.DoubleSide });
  const rippleGeo = new THREE.RingGeometry(0.7, 1.0, 24);
  rippleGeo.rotateX(-Math.PI / 2);
  const ripple = part(g, rippleGeo, rippleMat, [bobberPos[0], bobberPos[1] + 0.015, bobberPos[2]]);
  ripple.userData.noCast = true;
  ripple.userData.noReceive = true;
  ripple.renderOrder = 4;

  const lanternLight = new THREE.PointLight(0xffbe72, 0, 7, 2);
  lanternLight.position.set(0.74, deckY + 1.34, 0.42);
  g.add(lanternLight);

  let night = 0;
  g.userData.time = (state = {}) => {
    night = clamp(state.night ?? 0, 0, 1);
    if (lanternCoreMat) lanternCoreMat.emissiveIntensity = 0.55 + night * 1.25;
    lanternLight.intensity = night * 3.4;
  };
  g.userData.animate = (t) => {
    const bob = Math.sin(t * 1.8) * 0.025;
    bobber.position.y = bobberPos[1] + bob;
    bobber.rotation.z = Math.sin(t * 1.3) * 0.12;
    const q = (t * 0.45) % 1;
    ripple.position.set(bobberPos[0], bobberPos[1] + 0.01, bobberPos[2]);
    ripple.scale.setScalar(0.22 + q * 0.72);
    rippleMat.opacity = (1 - q) * 0.42;
    // GLB 里灯笼的 -0.2 倾斜/鱼竿的底角已烘焙进模型，这里只叠加小幅摆动
    if (lantern) lantern.rotation.z = Math.sin(t * 1.9) * 0.08;
    if (rodGroup) rodGroup.rotation.z = Math.sin(t * 0.8) * 0.015;
    lanternLight.intensity = night * 3.4 * (0.94 + Math.sin(t * 5.5) * 0.06);
  };
}

export function fishingPier(_def, kit) {
  const pierModel = instantiateIslandModel('fishing-pier');
  if (pierModel) {
    const gg = new THREE.Group();
    gg.add(pierModel);
    buildFishingPierOverlay(gg, kit, pierModel);
    return gg;
  }
  const g = new THREE.Group();
  const light = kit.mat(WOOD_LIGHT, { roughness: 0.86 });
  const mid = kit.mat(WOOD_MID, { roughness: 0.88 });
  const dark = kit.mat(WOOD_DARK, { roughness: 0.9 });
  const deep = kit.mat(WOOD_DEEP, { roughness: 0.92 });
  const ropeMat = kit.mat(ROPE, { roughness: 0.95 });
  const metal = kit.mat(0x8d99a4, { roughness: 0.45, metalness: 0.4 });

  const deckY = 0.42;
  const deckW = 1.34;
  const len = 5.1;
  const plankCount = 17;
  /* ---------- 桥面木板 ---------- */
  for (let i = 0; i < plankCount; i++) {
    const z = 0.15 + (i / (plankCount - 1)) * len;
    part(
      g,
      new THREE.BoxGeometry(deckW + (rnd() - 0.5) * 0.06, 0.075, 0.27),
      i % 4 === 0 ? mid : light,
      [(rnd() - 0.5) * 0.03, deckY, z],
      [0, (rnd() - 0.5) * 0.035, (rnd() - 0.5) * 0.012],
    );
  }
  // 纵向承重梁
  for (const x of [-0.5, 0.5]) {
    part(g, new THREE.BoxGeometry(0.11, 0.13, len + 0.5), dark, [x, deckY - 0.09, 0.15 + len / 2]);
  }
  // 入口两级台阶
  part(g, new THREE.BoxGeometry(1.25, 0.07, 0.34), mid, [0, 0.27, -0.12]);
  part(g, new THREE.BoxGeometry(1.25, 0.07, 0.34), light, [0, 0.13, -0.42]);

  /* ---------- 桥桩 ---------- */
  const postZ = [0.22, 1.65, 3.1, 4.7];
  for (const z of postZ) {
    for (const x of [-0.64, 0.64]) {
      part(g, new THREE.CylinderGeometry(0.085, 0.1, 1.75, 8), dark, [x, -0.05, z]);
      part(g, new THREE.CylinderGeometry(0.1, 0.1, 0.07, 8), deep, [x, 0.72, z]);
    }
  }
  // 栏杆（靠岸端 + 两侧，尽头留空钓鱼）
  for (const x of [-0.64, 0.64]) {
    for (const z of [0.22, 1.65, 3.1]) {
      part(g, new THREE.CylinderGeometry(0.045, 0.055, 0.85, 6), mid, [x, deckY + 0.44, z]);
    }
    // 扶手绳/木杆（两段）
    cylinderBetween(g, [x, deckY + 0.84, 0.22], [x, deckY + 0.82, 1.65], 0.035, ropeMat, 6);
    cylinderBetween(g, [x, deckY + 0.82, 1.65], [x, deckY + 0.8, 3.1], 0.035, ropeMat, 6);
    cylinderBetween(g, [x, deckY + 0.45, 0.22], [x, deckY + 0.45, 1.65], 0.022, ropeMat, 5);
    cylinderBetween(g, [x, deckY + 0.45, 1.65], [x, deckY + 0.45, 3.1], 0.022, ropeMat, 5);
  }
  // 入口两侧立柱
  part(g, new THREE.CylinderGeometry(0.07, 0.08, 1.0, 7), mid, [-0.64, deckY + 0.42, 0.22]);
  part(g, new THREE.CylinderGeometry(0.07, 0.08, 1.0, 7), mid, [0.64, deckY + 0.42, 0.22]);

  /* ---------- 救生圈（挂在左侧栏杆） ---------- */
  const ring = new THREE.Group();
  ring.position.set(-0.71, deckY + 0.5, 1.9);
  ring.rotation.y = Math.PI / 2;
  part(ring, new THREE.TorusGeometry(0.2, 0.065, 7, 20), kit.mat(0xf8f3e8, { roughness: 0.75 }), [0, 0, 0]);
  for (let i = 0; i < 4; i++) {
    const arc = part(ring, new THREE.TorusGeometry(0.2, 0.068, 7, 6, 0.45), kit.mat(0xe56b58, { roughness: 0.7 }), [0, 0, 0], [0, 0, i * (Math.PI / 2) + 0.15]);
    arc.userData.noCast = false;
  }
  g.add(ring);

  /* ---------- 尽头：鱼竿 / 鱼线 / 浮漂 / 水波 ---------- */
  const rodGroup = new THREE.Group();
  rodGroup.position.set(0.34, deckY + 0.08, 4.5);
  const rodMat = kit.mat(0x6b4f35, { roughness: 0.55 });
  const rodGeo = new THREE.CylinderGeometry(0.014, 0.035, 2.8, 6);
  rodGeo.translate(0, 1.4, 0);
  const rod = part(rodGroup, rodGeo, rodMat, [0, 0, 0], [0.86, 0, -0.12]);
  part(rodGroup, new THREE.CylinderGeometry(0.05, 0.05, 0.09, 8), metal, [0, 0.18, 0.14], [0.86, 0, -0.12]);
  part(rodGroup, new THREE.CylinderGeometry(0.025, 0.025, 0.14, 6), kit.mat(0xd8b06b, { roughness: 0.5 }), [0.02, 0.15, 0.06], [0.86, 0, -0.12]);
  g.add(rodGroup);
  // 竿尖 ≈ local ( -0.32? let's compute approximate: rotation affects, but set line endpoints visually )
  const tipLocal = [-0.3, deckY + 2.35, 6.5];
  const bobberPos = [0.22, -0.03, 6.7];
  cylinderBetween(g, tipLocal, [bobberPos[0] + 0.02, bobberPos[1] + 0.12, bobberPos[2] - 0.03], 0.008, kit.mat(0xe9eef2, { roughness: 0.5 }), 4);
  const bobber = new THREE.Group();
  bobber.position.set(...bobberPos);
  part(bobber, new THREE.SphereGeometry(0.075, 8, 6), kit.mat(0xf7f4ec), [0, 0, 0]);
  part(bobber, new THREE.SphereGeometry(0.078, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2), kit.mat(0xe25f4e), [0, 0.03, 0]);
  part(bobber, new THREE.CylinderGeometry(0.012, 0.012, 0.12, 4), kit.mat(0xe25f4e), [0, 0.12, 0]);
  g.add(bobber);
  const rippleMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.42, depthWrite: false, toneMapped: false, side: THREE.DoubleSide });
  const rippleGeo = new THREE.RingGeometry(0.7, 1.0, 24);
  rippleGeo.rotateX(-Math.PI / 2);
  const ripple = part(g, rippleGeo, rippleMat, [bobberPos[0], bobberPos[1] + 0.015, bobberPos[2]]);
  ripple.userData.noCast = true;
  ripple.userData.noReceive = true;
  ripple.renderOrder = 4;

  /* ---------- 木桶 / 折叠小凳 ---------- */
  const bucket = new THREE.Group();
  bucket.position.set(-0.28, deckY + 0.04, 3.95);
  part(bucket, new THREE.CylinderGeometry(0.2, 0.17, 0.34, 12, 1, false), mid, [0, 0.17, 0]);
  part(bucket, new THREE.CylinderGeometry(0.205, 0.205, 0.035, 12), dark, [0, 0.28, 0]);
  part(bucket, new THREE.CylinderGeometry(0.175, 0.175, 0.035, 12), dark, [0, 0.06, 0]);
  part(bucket, new THREE.TorusGeometry(0.18, 0.02, 5, 14, Math.PI), metal, [0, 0.34, 0], [0, 0, 0]);
  // 桶里的小鱼
  part(bucket, new THREE.SphereGeometry(0.07, 7, 5), kit.mat(0x7dc8dc), [0.06, 0.32, 0], [0.3, 0, 0.4], [1.6, 0.65, 0.7]);
  part(bucket, new THREE.ConeGeometry(0.06, 0.12, 4), kit.mat(0x7dc8dc), [-0.08, 0.33, 0], [0, 0, Math.PI / 2], [1, 1, 0.4]);
  g.add(bucket);

  const stool = new THREE.Group();
  stool.position.set(0.12, deckY + 0.04, 3.7);
  part(stool, new THREE.BoxGeometry(0.42, 0.045, 0.32), light, [0, 0.38, 0]);
  for (const x of [-0.16, 0.16]) {
    cylinderBetween(stool, [x, 0.36, -0.12], [x, 0, 0.14], 0.025, metal, 5);
    cylinderBetween(stool, [x, 0.36, 0.12], [x, 0, -0.14], 0.025, metal, 5);
  }
  part(stool, new THREE.BoxGeometry(0.3, 0.03, 0.2), kit.mat(0xf2e3c2), [0, 0.42, 0]);
  g.add(stool);

  /* ---------- 入口灯笼（夜晚暖光） ---------- */
  const lantern = new THREE.Group();
  lantern.position.set(0.64, deckY + 0.92, 0.22);
  part(lantern, new THREE.CylinderGeometry(0.025, 0.025, 0.35, 5), dark, [0, 0.26, 0], [0, 0, 0.4]);
  part(lantern, new THREE.CylinderGeometry(0.1, 0.1, 0.045, 8), dark, [0.14, 0.46, 0]);
  const glassMat = new THREE.MeshStandardMaterial({ color: 0xffe7b8, transparent: true, opacity: 0.55, roughness: 0.2 });
  const lanternGlass = part(lantern, new THREE.CylinderGeometry(0.085, 0.075, 0.18, 8), glassMat, [0, 0.37, 0]);
  const lanternCoreMat = new THREE.MeshBasicMaterial({ color: 0xffd18a, toneMapped: false });
  part(lantern, new THREE.SphereGeometry(0.055, 7, 5), lanternCoreMat, [0, 0.37, 0]);
  part(lantern, new THREE.CylinderGeometry(0.075, 0.085, 0.04, 8), dark, [0, 0.27, 0]);
  g.add(lantern);
  lantern.rotation.z = -0.2;

  const lanternLight = new THREE.PointLight(0xffbe72, 0, 7, 2);
  lanternLight.position.set(0.74, deckY + 1.34, 0.42);
  g.add(lanternLight);

  let night = 0;
  g.userData.time = (state = {}) => {
    night = clamp(state.night ?? 0, 0, 1);
    lanternCoreMat.color.setRGB(1, 0.82, 0.52).multiplyScalar(0.55 + night * 1.7);
    lanternLight.intensity = night * 3.4;
  };
  g.userData.animate = (t) => {
    const bob = Math.sin(t * 1.8) * 0.025;
    bobber.position.y = bobberPos[1] + bob;
    bobber.rotation.z = Math.sin(t * 1.3) * 0.12;
    const q = (t * 0.45) % 1;
    ripple.position.set(bobberPos[0], bobberPos[1] + 0.01, bobberPos[2]);
    ripple.scale.setScalar(0.22 + q * 0.72);
    rippleMat.opacity = (1 - q) * 0.42;
    lantern.rotation.z = -0.2 + Math.sin(t * 1.9) * 0.08;
    rodGroup.rotation.z = Math.sin(t * 0.8) * 0.015;
    lanternLight.intensity = night * 3.4 * (0.94 + Math.sin(t * 5.5) * 0.06);
  };
  return g;
}

/* ============================================================ 棕榈树下休闲角（v0.9：后仰 40° 的低矮木架躺椅） */

/* ---------- v0.10 GLB 叠加层：躺椅/圆几/吉他/木桩/野餐篮主体在 lounge-set.glb，这里补夜间暖光灯 ---------- */
function buildLoungeSetOverlay(g, model) {
  let lampCoreMat = null;
  model.traverse((c) => {
    if (!c.isMesh) return;
    const ms = Array.isArray(c.material) ? c.material : [c.material];
    for (const m of ms) if (m && m.name === 'Lounge_LampCore') lampCoreMat = m;
  });
  const nightLight = new THREE.PointLight(0xffbe74, 0, 6.5, 2);
  nightLight.position.set(-0.68, 0.95, 0.86);
  g.add(nightLight);

  let night = 0;
  g.userData.time = (state = {}) => {
    night = clamp(state.night ?? 0, 0, 1);
    if (lampCoreMat) lampCoreMat.emissiveIntensity = 0.55 + night * 1.15;
    nightLight.intensity = night * 2.8;
  };
  g.userData.animate = (t) => {
    nightLight.intensity = night * 2.8 * (0.94 + Math.sin(t * 5.7) * 0.06);
  };
}

export function loungeSet(_def, kit) {
  const loungeModel = instantiateIslandModel('lounge-set');
  if (loungeModel) {
    const gg = new THREE.Group();
    gg.add(loungeModel);
    buildLoungeSetOverlay(gg, loungeModel);
    return gg;
  }
  const g = new THREE.Group();
  const light = kit.mat(WOOD_LIGHT, { roughness: 0.86 });
  const mid = kit.mat(WOOD_MID, { roughness: 0.88 });
  const dark = kit.mat(WOOD_DARK, { roughness: 0.9 });
  const cream = kit.mat(0xf7efe0, { roughness: 0.93 });
  const creamDark = kit.mat(0xe9dcc4, { roughness: 0.93 });
  const creamLine = kit.mat(0xeee2cb, { roughness: 0.93 });

  /* ---------- 躺椅（木框 + 奶油色软垫，朝 +z；靠背后仰 40°，总高约 0.9） ---------- */
  const chair = new THREE.Group();
  const BACK_TILT = 0.71; // 靠背与水平面夹角（40.7°）
  const seatY = 0.40;
  // 座垫（水平略抬）+ 木托板
  part(chair, new THREE.BoxGeometry(0.64, 0.11, 0.8), cream, [0, seatY + 0.07, 0.3], [-0.06, 0, 0]);
  part(chair, new THREE.BoxGeometry(0.68, 0.05, 0.82), mid, [0, seatY - 0.008, 0.3], [-0.06, 0, 0]);
  for (let i = 0; i < 4; i++) part(chair, new THREE.BoxGeometry(0.06, 0.115, 0.8), creamLine, [-0.21 + i * 0.14, seatY + 0.07, 0.3], [-0.06, 0, 0]);
  // 靠背（从座面后端向后上方倾斜 40°，背面木条可见）
  const backLen = 0.84;
  const back = new THREE.Group();
  back.position.set(0, seatY + 0.03, -0.08);
  back.rotation.x = -(Math.PI / 2 - BACK_TILT); // 局部 +y 指向后上方
  const backMid = backLen / 2;
  part(back, new THREE.BoxGeometry(0.64, backLen, 0.1), cream, [0, backMid, 0.045]);
  part(back, new THREE.BoxGeometry(0.68, backLen + 0.02, 0.045), mid, [0, backMid, -0.03]);
  for (let i = 0; i < 4; i++) part(back, new THREE.BoxGeometry(0.06, backLen, 0.105), creamLine, [-0.21 + i * 0.14, backMid, 0.045]);
  for (let i = 0; i < 4; i++) part(back, new THREE.BoxGeometry(0.06, backLen + 0.06, 0.035), light, [-0.27 + i * 0.18, backMid, -0.07]);
  // 靠背上的小枕头
  part(back, new THREE.BoxGeometry(0.4, 0.26, 0.1), creamDark, [0.02, backMid + 0.2, 0.13], [0.12, 0, 0.04]);
  chair.add(back);
  // 两侧木框（座框 + 斜靠背框 + 腿 + 扶手）
  for (const s of [-1, 1]) {
    const x = s * 0.35;
    part(chair, new THREE.BoxGeometry(0.06, 0.08, 0.86), mid, [x, seatY, 0.3], [-0.06, 0, 0]);
    const rail = part(chair, new THREE.BoxGeometry(0.06, 0.08, backLen + 0.04), mid, [x, 0, 0]);
    rail.position.set(x, seatY + 0.03 + Math.sin(BACK_TILT) * backMid, -0.08 - Math.cos(BACK_TILT) * backMid);
    rail.rotation.x = BACK_TILT;
    part(chair, new THREE.BoxGeometry(0.065, 0.32, 0.065), dark, [x, 0.16, 0.63]);
    part(chair, new THREE.BoxGeometry(0.065, 0.3, 0.065), dark, [x, 0.15, -0.02]);
    // 扶手：从靠背中段斜着伸到前面
    part(chair, new THREE.BoxGeometry(0.07, 0.05, 0.66), light, [x + s * 0.02, 0.56, 0.2], [0.12, 0, 0]);
    part(chair, new THREE.BoxGeometry(0.055, 0.2, 0.055), dark, [x + s * 0.02, 0.48, 0.5]);
  }
  // 搭在前扶手上的小毛巾
  part(chair, new THREE.BoxGeometry(0.62, 0.04, 0.24), kit.mat(0x9fd0c4, { roughness: 0.9 }), [0, 0.6, 0.52], [0.12, 0, 0]);
  part(chair, new THREE.BoxGeometry(0.3, 0.22, 0.035), kit.mat(0x9fd0c4, { roughness: 0.9 }), [0.2, 0.48, 0.635], [0.12, 0, 0]);
  g.add(chair);

  /* ---------- 小圆几 + 饮料（在躺椅前方偏左，v6 画面 (1610,845) 处） ---------- */
  const table = new THREE.Group();
  table.position.set(-0.49, 0, 0.76);
  part(table, new THREE.CylinderGeometry(0.33, 0.33, 0.055, 16), light, [0, 0.55, 0]);
  part(table, new THREE.CylinderGeometry(0.045, 0.06, 0.52, 6), mid, [0, 0.28, 0]);
  part(table, new THREE.CylinderGeometry(0.22, 0.24, 0.045, 12), dark, [0, 0.025, 0]);
  // 柠檬水
  part(table, new THREE.CylinderGeometry(0.07, 0.055, 0.2, 10), kit.mat(0xe9f7f2, { transparent: true, opacity: 0.62, roughness: 0.12 }), [0.1, 0.68, 0.04]);
  part(table, new THREE.CylinderGeometry(0.062, 0.05, 0.13, 10), kit.mat(0xf6d36b, { transparent: true, opacity: 0.78, roughness: 0.2 }), [0.1, 0.65, 0.04]);
  part(table, new THREE.CylinderGeometry(0.01, 0.01, 0.22, 4), kit.mat(0xe36b5a), [0.13, 0.79, 0.04], [0, 0, -0.25]);
  part(table, new THREE.SphereGeometry(0.04, 6, 5), kit.mat(0xf4d54d), [0.1, 0.78, 0.04], [0, 0, 0], [1.3, 0.4, 1.3]);
  // 小盆栽
  part(table, new THREE.CylinderGeometry(0.07, 0.06, 0.12, 8), kit.mat(0xd58c6d), [-0.13, 0.64, -0.06]);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    part(table, new THREE.ConeGeometry(0.045, 0.16, 4), kit.mat(i % 2 ? LEAF_A : LEAF_B), [-0.13 + Math.cos(a) * 0.045, 0.77, -0.06 + Math.sin(a) * 0.045], [Math.sin(a) * 0.5, 0, -Math.cos(a) * 0.5]);
  }
  g.add(table);

  /* ---------- 两只木桩（躺椅右侧）+ 木吉他（斜靠在椅侧与木桩之间，v6 画面 (1792,898) 处） ---------- */
  for (const [sx, sz, sr, sh] of [[0.9, 0.06, 0.19, 0.42], [1.3, 0.42, 0.17, 0.34]]) {
    part(g, new THREE.CylinderGeometry(sr, sr * 1.1, sh, 10), mid, [sx, sh / 2, sz]);
    part(g, new THREE.CylinderGeometry(sr * 1.02, sr * 1.02, 0.045, 10), light, [sx, sh + 0.02, sz]);
    part(g, new THREE.CylinderGeometry(sr * 0.7, sr * 0.7, 0.012, 10), creamDark, [sx, sh + 0.046, sz]);
  }
  const guitar = new THREE.Group();
  guitar.position.set(0.84, 0, 0.5);
  guitar.rotation.set(0.08, 0.22, -0.3);
  const gwood = kit.mat(0xd99a5d, { roughness: 0.62 });
  const gdark = kit.mat(0x8d5a36, { roughness: 0.66 });
  part(guitar, new THREE.SphereGeometry(0.25, 12, 8), gwood, [0, 0.27, 0], [0, 0, 0], [1, 1.08, 0.34]);
  part(guitar, new THREE.SphereGeometry(0.2, 12, 8), gwood, [0, 0.59, 0], [0, 0, 0], [1, 0.95, 0.32]);
  part(guitar, new THREE.CylinderGeometry(0.055, 0.055, 0.03, 12), gdark, [0, 0.34, 0.088], [Math.PI / 2, 0, 0]);
  part(guitar, new THREE.CylinderGeometry(0.045, 0.055, 0.66, 7), gdark, [0, 1.0, -0.02]);
  part(guitar, new THREE.BoxGeometry(0.14, 0.2, 0.04), gdark, [0, 1.36, -0.04]);
  for (let i = 0; i < 3; i++) {
    part(guitar, new THREE.CylinderGeometry(0.014, 0.014, 0.065, 5), kit.mat(0xf2ead9), [-0.045 + i * 0.045, 1.38, 0.02], [Math.PI / 2, 0, 0]);
  }
  for (let i = 0; i < 3; i++) {
    cylinderBetween(guitar, [-0.022 + i * 0.022, 0.36, 0.078], [-0.018 + i * 0.018, 1.36, 0.01], 0.004, kit.mat(0xf0eadc), 4);
  }
  g.add(guitar);

  /* ---------- 野餐篮 + 水果（躺椅右前，v6 画面 (1932,965) 处） ---------- */
  const basket = new THREE.Group();
  basket.position.set(1.7, 0, 0.3);
  part(basket, new THREE.CylinderGeometry(0.25, 0.21, 0.27, 10), kit.mat(0xd7b280, { roughness: 0.92 }), [0, 0.135, 0]);
  part(basket, new THREE.TorusGeometry(0.23, 0.03, 5, 14, Math.PI), kit.mat(0xc49a67, { roughness: 0.9 }), [0, 0.29, 0], [0, 0, 0]);
  part(basket, new THREE.TorusGeometry(0.19, 0.022, 5, 14, Math.PI), kit.mat(0xb98c5a, { roughness: 0.9 }), [0, 0.39, 0]);
  for (const [x, z, c] of [[-0.08, 0.03, 0xffa73f], [0.08, 0.02, 0xe9654f], [0, -0.06, 0xf5d04c]]) {
    part(basket, new THREE.SphereGeometry(0.085, 7, 5), kit.mat(c, { roughness: 0.6 }), [x, 0.3, z]);
  }
  // 篮边露出的法棍
  part(basket, new THREE.CylinderGeometry(0.045, 0.04, 0.4, 7), kit.mat(0xe6b877, { roughness: 0.85 }), [0.16, 0.38, -0.1], [0.3, 0, -0.5]);
  g.add(basket);

  // 小暖灯在桌边（夜晚）
  const lampCoreMat = new THREE.MeshBasicMaterial({ color: 0xffd28a, toneMapped: false });
  part(g, new THREE.CylinderGeometry(0.03, 0.045, 0.11, 6), dark, [-0.68, 0.62, 0.86]);
  part(g, new THREE.SphereGeometry(0.065, 7, 5), lampCoreMat, [-0.68, 0.74, 0.86]);
  const nightLight = new THREE.PointLight(0xffbe74, 0, 6.5, 2);
  nightLight.position.set(-0.68, 0.95, 0.86);
  g.add(nightLight);

  let night = 0;
  g.userData.time = (state = {}) => {
    night = clamp(state.night ?? 0, 0, 1);
    lampCoreMat.color.setRGB(1, 0.82, 0.52).multiplyScalar(0.55 + night * 1.7);
    nightLight.intensity = night * 2.8;
  };
  g.userData.animate = (t) => {
    nightLight.intensity = night * 2.8 * (0.94 + Math.sin(t * 5.7) * 0.06);
  };
  return g;
}

/* ============================================================ 篝火角 */

/* ---------- v0.10 GLB 叠加层：石圈/柴堆/原木坐凳在 campfire.glb，这里补火床 / 火焰 / 火星 / 火光 ---------- */
function buildCampfireOverlay(g) {
  // 火床（微微透出的炭火底色）
  const emberMat = new THREE.MeshBasicMaterial({ color: 0xff7a32, transparent: true, opacity: 0.8, toneMapped: false });
  const ember = part(g, new THREE.CircleGeometry(0.38, 16), emberMat, [0, 0.035, 0], [-Math.PI / 2, 0, 0]);
  ember.userData.noCast = true;

  const flameMats = [
    new THREE.MeshBasicMaterial({ color: 0xff6a2a, transparent: true, opacity: 0.78, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }),
    new THREE.MeshBasicMaterial({ color: 0xff9b3d, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }),
    new THREE.MeshBasicMaterial({ color: 0xffd36b, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }),
    new THREE.MeshBasicMaterial({ color: 0xfff0b0, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }),
  ];
  const flames = [];
  for (let i = 0; i < 4; i++) {
    const f = part(
      g,
      new THREE.ConeGeometry(0.22 - i * 0.035, 0.72 - i * 0.1, 6),
      flameMats[i],
      [Math.cos(i * 1.7) * 0.07, 0.45 + i * 0.025, Math.sin(i * 1.7) * 0.06],
      [0, i * 0.8, 0],
    );
    f.userData.noCast = true;
    f.userData.noReceive = true;
    f.userData.phase = i * 1.4;
    f.renderOrder = 5;
    flames.push(f);
  }
  const sparkMat = new THREE.MeshBasicMaterial({ color: 0xffc06a, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
  const sparks = [];
  for (let i = 0; i < 6; i++) {
    const s = part(g, new THREE.SphereGeometry(0.025, 5, 4), sparkMat, [0, 0.5, 0]);
    s.userData.noCast = true;
    s.userData.noReceive = true;
    s.userData.phase = i / 6;
    sparks.push(s);
  }

  const fireLight = new THREE.PointLight(0xff9a4d, 1.4, 9, 2);
  fireLight.position.set(0, 0.75, 0);
  g.add(fireLight);

  let night = 0;
  g.userData.time = (state = {}) => {
    night = clamp(state.night ?? 0, 0, 1);
  };
  g.userData.animate = (t) => {
    const boost = 0.82 + night * 0.55;
    for (const f of flames) {
      const p = f.userData.phase;
      const flick = 0.88 + Math.sin(t * 7.5 + p) * 0.12 + Math.sin(t * 13.1 + p * 2) * 0.05;
      f.scale.set(0.95 + Math.sin(t * 9.2 + p) * 0.08, boost * flick, 0.95 + Math.cos(t * 8.4 + p) * 0.08);
      f.rotation.y = t * 0.6 + p;
      f.position.x = Math.cos(p) * 0.06 + Math.sin(t * 5.2 + p) * 0.025;
      f.position.z = Math.sin(p) * 0.05 + Math.cos(t * 4.7 + p) * 0.025;
    }
    for (const s of sparks) {
      const q = (t * 0.32 + s.userData.phase) % 1;
      s.position.set(Math.sin(q * 7 + s.userData.phase * 12) * 0.27 * q, 0.56 + q * 1.7, Math.cos(q * 5 + s.userData.phase * 9) * 0.22 * q);
      s.scale.setScalar((1 - q * 0.75) * (0.7 + q));
      s.material.opacity = 0.9 * (1 - q);
    }
    fireLight.intensity = (1.2 + night * 4.4) * (0.9 + Math.sin(t * 8.3) * 0.07 + Math.sin(t * 15.1) * 0.04);
  };
}

export function campfire(_def, kit) {
  const campModel = instantiateIslandModel('campfire');
  if (campModel) {
    const gg = new THREE.Group();
    gg.add(campModel);
    buildCampfireOverlay(gg);
    return gg;
  }
  const g = new THREE.Group();
  const stone = kit.mat(0x9da1a0, { roughness: 0.96 });
  const stoneDark = kit.mat(0x7c8182, { roughness: 0.96 });
  const logMat = kit.mat(0x8a623f, { roughness: 0.9 });
  const logLight = kit.mat(0xb18458, { roughness: 0.85 });

  /* ---------- 石圈 ---------- */
  const stones = [];
  for (let i = 0; i < 11; i++) {
    const a = (i / 11) * Math.PI * 2;
    const r = 0.62 + (i % 2) * 0.05;
    const s = 0.15 + (i % 3) * 0.035;
    stones.push(
      part(
        g,
        new THREE.DodecahedronGeometry(s, 0),
        i % 2 ? stone : stoneDark,
        [Math.cos(a) * r, 0.1, Math.sin(a) * r],
        [rnd(), rnd(), rnd()],
        [1.15, 0.82, 1],
      ),
    );
  }

  /* ---------- 火床 + 柴堆 ---------- */
  const emberMat = new THREE.MeshBasicMaterial({ color: 0xff7a32, transparent: true, opacity: 0.8, toneMapped: false });
  part(g, new THREE.CircleGeometry(0.38, 16), emberMat, [0, 0.035, 0], [-Math.PI / 2, 0, 0]);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + 0.3;
    const log = part(
      g,
      new THREE.CylinderGeometry(0.07, 0.085, 0.72, 6),
      i % 2 ? logMat : logLight,
      [Math.cos(a) * 0.18, 0.28, Math.sin(a) * 0.18],
      [0, 0, 0],
    );
    log.rotation.z = Math.cos(a) * 0.55;
    log.rotation.x = -Math.sin(a) * 0.55;
  }
  part(g, new THREE.CircleGeometry(0.13, 10), kit.mat(0x3b2a20, { roughness: 0.9 }), [0, 0.06, 0], [-Math.PI / 2, 0, 0]);

  /* ---------- 火焰（多层半透明锥体） ---------- */
  const flameMats = [
    new THREE.MeshBasicMaterial({ color: 0xff6a2a, transparent: true, opacity: 0.78, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }),
    new THREE.MeshBasicMaterial({ color: 0xff9b3d, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }),
    new THREE.MeshBasicMaterial({ color: 0xffd36b, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }),
    new THREE.MeshBasicMaterial({ color: 0xfff0b0, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }),
  ];
  const flames = [];
  for (let i = 0; i < 4; i++) {
    const f = part(
      g,
      new THREE.ConeGeometry(0.22 - i * 0.035, 0.72 - i * 0.1, 6),
      flameMats[i],
      [Math.cos(i * 1.7) * 0.07, 0.45 + i * 0.025, Math.sin(i * 1.7) * 0.06],
      [0, i * 0.8, 0],
    );
    f.userData.noCast = true;
    f.userData.noReceive = true;
    f.userData.phase = i * 1.4;
    f.renderOrder = 5;
    flames.push(f);
  }
  // 火星
  const sparkMat = new THREE.MeshBasicMaterial({ color: 0xffc06a, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
  const sparks = [];
  for (let i = 0; i < 6; i++) {
    const s = part(g, new THREE.SphereGeometry(0.025, 5, 4), sparkMat, [0, 0.5, 0]);
    s.userData.noCast = true;
    s.userData.noReceive = true;
    s.userData.phase = i / 6;
    sparks.push(s);
  }

  /* ---------- 原木坐凳（v0.9：更细更长、平切端面，不再像木桶） ---------- */
  const cutMat = kit.mat(0xdbb98c, { roughness: 0.85 });
  const makeLogSeat = (len, r, mat, [x, z], rotY) => {
    const s = new THREE.Group();
    s.position.set(x, 0, z);
    s.rotation.y = rotY;
    part(s, new THREE.CylinderGeometry(r, r * 1.04, len, 12), mat, [0, r, 0], [0, 0, Math.PI / 2]);
    for (const sx of [-1, 1]) {
      part(s, new THREE.CylinderGeometry(r * 0.86, r * 0.86, 0.022, 12), cutMat, [sx * (len / 2 + 0.004), r, 0], [0, 0, Math.PI / 2]);
    }
    g.add(s);
    return s;
  };
  makeLogSeat(1.45, 0.168, logMat, [-0.25, -1.28], 0.1);
  makeLogSeat(1.35, 0.162, logLight, [-1.13, 0.05], -0.45);
  makeLogSeat(1.78, 0.175, logLight, [0.3, 1.05], 0.45);

  const fireLight = new THREE.PointLight(0xff9a4d, 1.4, 9, 2);
  fireLight.position.set(0, 0.75, 0);
  g.add(fireLight);

  let night = 0;
  g.userData.time = (state = {}) => {
    night = clamp(state.night ?? 0, 0, 1);
  };
  g.userData.animate = (t) => {
    const boost = 0.82 + night * 0.55;
    for (const f of flames) {
      const p = f.userData.phase;
      const flick = 0.88 + Math.sin(t * 7.5 + p) * 0.12 + Math.sin(t * 13.1 + p * 2) * 0.05;
      f.scale.set(0.95 + Math.sin(t * 9.2 + p) * 0.08, boost * flick, 0.95 + Math.cos(t * 8.4 + p) * 0.08);
      f.rotation.y = t * 0.6 + p;
      f.position.x = Math.cos(p) * 0.06 + Math.sin(t * 5.2 + p) * 0.025;
      f.position.z = Math.sin(p) * 0.05 + Math.cos(t * 4.7 + p) * 0.025;
    }
    for (const s of sparks) {
      const q = (t * 0.32 + s.userData.phase) % 1;
      s.position.set(Math.sin(q * 7 + s.userData.phase * 12) * 0.27 * q, 0.56 + q * 1.7, Math.cos(q * 5 + s.userData.phase * 9) * 0.22 * q);
      s.scale.setScalar((1 - q * 0.75) * (0.7 + q));
      s.material.opacity = 0.9 * (1 - q);
    }
    fireLight.intensity = (1.2 + night * 4.4) * (0.9 + Math.sin(t * 8.3) * 0.07 + Math.sin(t * 15.1) * 0.04);
  };

  // 本模块里坐垫木凳用的两种木色材质（避免依赖外部 kit 变量）
  function mid() {
    return kit.mat(WOOD_MID, { roughness: 0.88 });
  }
  function light() {
    return kit.mat(WOOD_LIGHT, { roughness: 0.86 });
  }

  return g;
}