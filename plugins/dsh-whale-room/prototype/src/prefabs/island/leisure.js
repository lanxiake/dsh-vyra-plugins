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

/* ============================================================ 海边小厨房 */

export function beachKitchen(_def, kit) {
  const g = new THREE.Group();
  const light = kit.mat(WOOD_LIGHT, { roughness: 0.86 });
  const mid = kit.mat(WOOD_MID, { roughness: 0.88 });
  const dark = kit.mat(WOOD_DARK, { roughness: 0.9 });
  const white = kit.mat(0xf7f3ea, { roughness: 0.78 });
  const stone = kit.mat(0xf2efe8, { roughness: 0.55 });
  const metal = kit.mat(0x8c98a3, { roughness: 0.42, metalness: 0.45 });
  const darkMetal = kit.mat(0x4f5860, { roughness: 0.5, metalness: 0.35 });

  const W = 2.1;
  const D = 0.8;
  const H = 0.9;
  const topY = H + 0.13; // 台面顶

  /* ---------- 长台：柜体 + 石台面 ---------- */
  part(g, new THREE.BoxGeometry(W, H, D), light, [0, H / 2 + 0.04, 0]);
  part(g, new THREE.BoxGeometry(W + 0.08, 0.09, D + 0.08), stone, [0, H + 0.085, 0]);
  part(g, new THREE.BoxGeometry(W + 0.04, 0.07, D + 0.04), mid, [0, 0.04, 0]);
  // 正面开放储物格（面向 +z）
  for (const x of [-0.52, 0.52]) {
    part(g, new THREE.BoxGeometry(0.84, 0.52, 0.035), kit.mat(0xb99362, { roughness: 0.9 }), [x, 0.46, D / 2 + 0.005]);
    for (let s = 0; s < 2; s++) {
      part(g, new THREE.BoxGeometry(0.76, 0.045, 0.09), white, [x, 0.32 + s * 0.3, D / 2 + 0.045]);
    }
    part(g, new THREE.BoxGeometry(0.88, 0.58, 0.045), mid, [x, 0.48, D / 2 - 0.005]);
  }
  // 格子里的罐子 / 碗
  const jarColors = [0xe6a05a, 0x88b78c, 0xd7c6aa, 0x7ab8c9];
  for (let i = 0; i < 4; i++) {
    const x = -0.85 + i * 0.24;
    const s = 0.9 + (i % 2) * 0.2;
    part(g, new THREE.CylinderGeometry(0.08 * s, 0.085 * s, 0.22 * s, 8), kit.mat(jarColors[i]), [x, 0.26, D / 2 + 0.08]);
    part(g, new THREE.CylinderGeometry(0.09 * s, 0.09 * s, 0.035, 8), kit.mat(0x9b6d48), [x, 0.39 + (s - 0.9) * 0.1, D / 2 + 0.08]);
  }
  for (let i = 0; i < 2; i++) {
    part(g, new THREE.CylinderGeometry(0.11, 0.09, 0.14, 8), kit.mat([0xe7b069, 0xcf7f63][i]), [0.3 + i * 0.42, 0.64, D / 2 + 0.08]);
  }

  /* ---------- 左端：披萨烤炉柜（独立朝向，炉口面向镜头） ---------- */
  const oven = new THREE.Group();
  oven.position.set(-1.52, 0, -0.05);
  oven.rotation.y = 1.118;
  part(oven, new THREE.BoxGeometry(0.98, 0.5, 0.9), light, [0, 0.29, 0]);
  part(oven, new THREE.BoxGeometry(1.04, 0.07, 0.96), stone, [0, 0.575, 0]);
  part(oven, new THREE.BoxGeometry(0.84, 0.34, 0.04), kit.mat(0xb99362, { roughness: 0.9 }), [0, 0.3, 0.455]);
  part(oven, new THREE.BoxGeometry(0.76, 0.04, 0.09), white, [0, 0.3, 0.49]);
  // 炉体：深色拱顶 + 炉口 + 炉火 + 烟囱
  part(oven, new THREE.BoxGeometry(0.86, 0.34, 0.76), darkMetal, [0, 0.78, 0]);
  part(oven, new THREE.SphereGeometry(0.43, 18, 9, 0, Math.PI * 2, 0, Math.PI / 2), darkMetal, [0, 0.95, 0], [0, 0, 0], [1, 0.72, 0.9]);
  part(oven, new THREE.PlaneGeometry(0.44, 0.26), kit.mat(0x1c1714, { roughness: 0.95 }), [0, 0.8, 0.386]);
  const ovenGlowMat = new THREE.MeshBasicMaterial({ color: 0xff9a45, transparent: true, opacity: 0.9, toneMapped: false });
  part(oven, new THREE.PlaneGeometry(0.36, 0.18), ovenGlowMat, [0, 0.79, 0.39]);
  const emberMat = new THREE.MeshBasicMaterial({ color: 0xffd27a, transparent: true, opacity: 0.9, toneMapped: false });
  part(oven, new THREE.SphereGeometry(0.07, 6, 4), emberMat, [-0.08, 0.73, 0.395], [0, 0, 0], [1.3, 0.5, 0.3]);
  part(oven, new THREE.SphereGeometry(0.055, 6, 4), emberMat, [0.07, 0.73, 0.395], [0, 0, 0], [1.3, 0.5, 0.3]);
  part(oven, new THREE.BoxGeometry(0.36, 0.035, 0.04), metal, [0, 0.94, 0.4]);
  part(oven, new THREE.CylinderGeometry(0.07, 0.08, 0.34, 8), darkMetal, [0.2, 1.32, -0.18]);
  g.add(oven);

  /* ---------- 长台左段：汤锅 + 蒸汽 ---------- */
  const potX = -0.55;
  const pot = new THREE.Group();
  pot.position.set(potX, topY, -0.1);
  part(pot, new THREE.CylinderGeometry(0.2, 0.2, 0.25, 16), darkMetal, [0, 0.125, 0]);
  part(pot, new THREE.TorusGeometry(0.205, 0.02, 5, 18), metal, [0, 0.25, 0], [Math.PI / 2, 0, 0]);
  part(pot, new THREE.CylinderGeometry(0.185, 0.185, 0.03, 16), metal, [0, 0.275, 0]);
  part(pot, new THREE.SphereGeometry(0.055, 7, 5), darkMetal, [0, 0.31, 0]);
  for (const s of [-1, 1]) part(pot, new THREE.TorusGeometry(0.075, 0.022, 5, 10, Math.PI), darkMetal, [s * 0.24, 0.19, 0], [Math.PI / 2, 0, s * Math.PI / 2]);
  g.add(pot);
  // 蒸汽（3 团半透明白雾）
  const steamMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.24, depthWrite: false, toneMapped: false });
  const steam = [];
  for (let i = 0; i < 3; i++) {
    const s = part(g, new THREE.SphereGeometry(0.1, 6, 5), steamMat, [potX, topY + 0.4, -0.1]);
    s.userData.noCast = true;
    s.userData.noReceive = true;
    s.userData.phase = i / 3;
    steam.push(s);
  }

  /* ---------- 长台中右段：切菜板 / 蔬果 / 水果碗 / 饮料 ---------- */
  part(g, new THREE.BoxGeometry(0.5, 0.045, 0.34), kit.mat(0xd7b280, { roughness: 0.85 }), [0.08, topY + 0.03, 0.04], [0, 0.08, 0]);
  // 菜刀
  part(g, new THREE.BoxGeometry(0.24, 0.025, 0.08), metal, [0.03, topY + 0.06, 0.02], [0, 0.18, 0]);
  part(g, new THREE.BoxGeometry(0.13, 0.045, 0.06), dark, [0.25, topY + 0.06, 0.03], [0, 0.18, 0]);
  // 蔬菜碎
  for (const [x, z, c] of [[-0.08, 0.08, 0x74a95e], [0.02, -0.02, 0xe1684f], [0.16, 0.1, 0xf0b24d], [0.1, -0.05, 0x74a95e]]) {
    part(g, new THREE.SphereGeometry(0.045, 6, 4), kit.mat(c), [x, topY + 0.06, z], [rnd(), rnd(), rnd()], [1.2, 0.6, 1]);
  }
  // 水果碗
  const bowl = new THREE.Group();
  bowl.position.set(0.66, topY, -0.06);
  part(bowl, new THREE.CylinderGeometry(0.23, 0.15, 0.13, 14), kit.mat(0xf7f1e5, { roughness: 0.5 }), [0, 0.065, 0]);
  const fruits = [
    [0, 0.17, 0, 0.095, 0xffa73f], [-0.12, 0.15, 0.04, 0.08, 0xf5d04c], [0.11, 0.15, 0.03, 0.082, 0xe9654f],
    [0.02, 0.14, -0.1, 0.075, 0x8fbf62], [-0.07, 0.14, -0.07, 0.07, 0xffbe5c],
  ];
  for (const [x, y, z, r, c] of fruits) {
    part(bowl, new THREE.SphereGeometry(r, 8, 6), kit.mat(c, { roughness: 0.6 }), [x, y, z], [rnd(), rnd(), rnd()]);
  }
  g.add(bowl);
  // 饮料瓶 / 调料罐
  for (const [x, z, c, h] of [[-0.2, -0.3, 0x9bd4c0, 0.3], [-0.04, -0.32, 0xf2c66f, 0.24], [0.12, -0.28, 0xd9785f, 0.2]]) {
    part(g, new THREE.CylinderGeometry(0.045, 0.05, h, 8), kit.mat(c, { roughness: 0.25, metalness: 0.05 }), [x, topY + h / 2, z]);
    part(g, new THREE.CylinderGeometry(0.03, 0.03, 0.05, 6), kit.mat(0x9b6d48), [x, topY + h + 0.025, z]);
  }
  part(g, new THREE.CylinderGeometry(0.055, 0.045, 0.16, 10), kit.mat(0xdff3ef, { transparent: true, opacity: 0.55, roughness: 0.1 }), [0.42, topY + 0.08, 0.26]);
  part(g, new THREE.CylinderGeometry(0.012, 0.012, 0.2, 4), kit.mat(0xe36b5a), [0.44, topY + 0.17, 0.26], [0.2, 0, 0.35]);
  // 台面小盆栽
  const herb = new THREE.Group();
  herb.position.set(-0.9, topY, 0.2);
  part(herb, new THREE.CylinderGeometry(0.075, 0.06, 0.14, 8), kit.mat(0xd58c6d), [0, 0.07, 0]);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    part(herb, new THREE.ConeGeometry(0.045, 0.2, 4), kit.mat(i % 2 ? LEAF_A : LEAF_B), [Math.cos(a) * 0.045, 0.22, Math.sin(a) * 0.045], [Math.sin(a) * 0.4, 0, -Math.cos(a) * 0.4]);
  }
  g.add(herb);

  // 方凳（在烤炉与长台转角前方）
  const stool = instantiateIslandModel('stool');
  if (stool) {
    stool.position.set(-1.0, 0.02, 0.98);
    stool.rotation.y = 0.5;
    stool.scale.setScalar(1.05);
    g.add(stool);
  } else {
    const s = new THREE.Group();
    s.position.set(-1.0, 0.02, 0.98);
    part(s, new THREE.BoxGeometry(0.42, 0.06, 0.42), light, [0, 0.42, 0]);
    for (const x of [-0.16, 0.16]) {
      for (const z of [-0.16, 0.16]) part(s, new THREE.BoxGeometry(0.05, 0.4, 0.05), mid, [x, 0.2, z]);
    }
    g.add(s);
  }

  // 台面角落小暖灯（夜晚）
  const lampCoreMat = new THREE.MeshBasicMaterial({ color: 0xffd69a, toneMapped: false });
  part(g, new THREE.CylinderGeometry(0.04, 0.05, 0.1, 8), dark, [0.92, topY + 0.05, 0.26]);
  part(g, new THREE.SphereGeometry(0.075, 7, 5), lampCoreMat, [0.92, topY + 0.15, 0.26]);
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
      s.position.set(potX + Math.sin(t * 1.5 + q * 6) * 0.07, topY + 0.32 + q * 0.55, -0.1 + Math.cos(t * 1.1 + q * 4) * 0.05);
      s.scale.setScalar(0.6 + q * 1.4);
      s.material.opacity = 0.26 * (1 - q);
    }
    ovenGlowMat.opacity = 0.76 + Math.sin(t * 5.3) * 0.12;
    emberMat.opacity = 0.7 + Math.sin(t * 7.1 + 1) * 0.18;
    warmLight.intensity = night * 3.6 * (0.95 + Math.sin(t * 5.8) * 0.05);
  };
  return g;
}

/* ============================================================ 钓鱼码头 */

export function fishingPier(_def, kit) {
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

/* ============================================================ 棕榈树下休闲角 */

export function loungeSet(_def, kit) {
  const g = new THREE.Group();
  const light = kit.mat(WOOD_LIGHT, { roughness: 0.86 });
  const mid = kit.mat(WOOD_MID, { roughness: 0.88 });
  const dark = kit.mat(WOOD_DARK, { roughness: 0.9 });
  const cream = kit.mat(0xf6eedf, { roughness: 0.92 });
  const creamDark = kit.mat(0xe8dcc6, { roughness: 0.92 });

  /* ---------- 躺椅（木框 + 奶油色软垫，朝 +z） ---------- */
  const chair = new THREE.Group();
  chair.position.set(0, 0, 0);
  // 底座木框
  for (const x of [-0.36, 0.36]) {
    part(chair, new THREE.BoxGeometry(0.08, 0.08, 1.55), mid, [x, 0.32, 0]);
    part(chair, new THREE.BoxGeometry(0.07, 0.34, 0.07), dark, [x, 0.16, 0.68]);
    part(chair, new THREE.BoxGeometry(0.07, 0.34, 0.07), dark, [x, 0.16, -0.68]);
  }
  // 座面 + 靠背倾斜
  const seat = new THREE.Group();
  seat.position.set(0, 0.42, 0.22);
  part(seat, new THREE.BoxGeometry(0.68, 0.12, 1.1), cream, [0, 0.08, 0]);
  part(seat, new THREE.BoxGeometry(0.72, 0.05, 1.12), mid, [0, 0.0, 0]);
  for (let i = 0; i < 4; i++) part(seat, new THREE.BoxGeometry(0.07, 0.122, 1.1), kit.mat(0xeadfc8, { roughness: 0.92 }), [-0.24 + i * 0.16, 0.08, 0]);
  chair.add(seat);
  const back = new THREE.Group();
  back.position.set(0, 0.5, -0.45);
  back.rotation.x = -0.58;
  part(back, new THREE.BoxGeometry(0.68, 1.05, 0.12), cream, [0, 0.5, 0]);
  part(back, new THREE.BoxGeometry(0.72, 1.08, 0.05), mid, [0, 0.5, -0.075]);
  for (let i = 0; i < 4; i++) part(back, new THREE.BoxGeometry(0.07, 1.05, 0.122), kit.mat(0xeadfc8, { roughness: 0.92 }), [-0.24 + i * 0.16, 0.5, 0]);
  // 靠背木条
  for (let i = 0; i < 4; i++) part(back, new THREE.BoxGeometry(0.08, 0.99, 0.05), mid, [-0.31 + i * 0.206, 0.5, -0.11]);
  // 小枕头
  part(back, new THREE.BoxGeometry(0.42, 0.28, 0.12), creamDark, [0.05, 0.78, 0.1], [0.1, 0, 0.05]);
  chair.add(back);
  // 扶手
  for (const x of [-0.38, 0.38]) {
    part(chair, new THREE.BoxGeometry(0.07, 0.06, 0.9), mid, [x, 0.58, 0.1]);
    part(chair, new THREE.BoxGeometry(0.06, 0.24, 0.06), dark, [x, 0.46, 0.5]);
  }
  g.add(chair);

  /* ---------- 小圆几 + 饮料 ---------- */
  const table = new THREE.Group();
  table.position.set(-1.17, 0, 0.42);
  part(table, new THREE.CylinderGeometry(0.34, 0.34, 0.06, 14), light, [0, 0.56, 0]);
  part(table, new THREE.CylinderGeometry(0.045, 0.06, 0.52, 6), mid, [0, 0.28, 0]);
  part(table, new THREE.CylinderGeometry(0.24, 0.26, 0.045, 12), dark, [0, 0.025, 0]);
  // 柠檬水
  part(table, new THREE.CylinderGeometry(0.07, 0.055, 0.2, 10), kit.mat(0xe9f7f2, { transparent: true, opacity: 0.62, roughness: 0.12 }), [0.1, 0.69, 0.04]);
  part(table, new THREE.CylinderGeometry(0.062, 0.05, 0.13, 10), kit.mat(0xf6d36b, { transparent: true, opacity: 0.75, roughness: 0.2 }), [0.1, 0.66, 0.04]);
  part(table, new THREE.CylinderGeometry(0.01, 0.01, 0.22, 4), kit.mat(0xe36b5a), [0.13, 0.8, 0.04], [0, 0, -0.25]);
  part(table, new THREE.SphereGeometry(0.04, 6, 5), kit.mat(0xf4d54d), [0.1, 0.79, 0.04], [0, 0, 0], [1.3, 0.4, 1.3]);
  // 小盆栽
  part(table, new THREE.CylinderGeometry(0.075, 0.06, 0.13, 8), kit.mat(0xd58c6d), [-0.14, 0.65, -0.06]);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    part(table, new THREE.ConeGeometry(0.045, 0.16, 4), kit.mat(i % 2 ? LEAF_A : LEAF_B), [-0.14 + Math.cos(a) * 0.045, 0.78, -0.06 + Math.sin(a) * 0.045], [Math.sin(a) * 0.5, 0, -Math.cos(a) * 0.5]);
  }
  g.add(table);

  /* ---------- 木吉他（靠在木桩上） ---------- */
  const guitar = new THREE.Group();
  guitar.position.set(0.37, 0, 0.44);
  guitar.rotation.set(0.08, 0.2, -0.28);
  const gwood = kit.mat(0xd99a5d, { roughness: 0.62 });
  const gdark = kit.mat(0x8d5a36, { roughness: 0.66 });
  part(guitar, new THREE.SphereGeometry(0.28, 12, 8), gwood, [0, 0.3, 0], [0, 0, 0], [1, 1.08, 0.34]);
  part(guitar, new THREE.SphereGeometry(0.22, 12, 8), gwood, [0, 0.66, 0], [0, 0, 0], [1, 0.95, 0.32]);
  part(guitar, new THREE.CylinderGeometry(0.06, 0.06, 0.03, 12), gdark, [0, 0.38, 0.095], [Math.PI / 2, 0, 0]);
  part(guitar, new THREE.CylinderGeometry(0.05, 0.06, 0.72, 7), gdark, [0, 1.1, -0.02]);
  part(guitar, new THREE.BoxGeometry(0.15, 0.22, 0.045), gdark, [0, 1.5, -0.04]);
  for (let i = 0; i < 3; i++) {
    part(guitar, new THREE.CylinderGeometry(0.015, 0.015, 0.07, 5), kit.mat(0xf2ead9), [-0.05 + i * 0.05, 1.52, 0.02], [Math.PI / 2, 0, 0]);
  }
  // 琴弦
  for (let i = 0; i < 3; i++) {
    cylinderBetween(guitar, [-0.025 + i * 0.025, 0.4, 0.085], [-0.02 + i * 0.02, 1.5, 0.01], 0.004, kit.mat(0xf0eadc), 4);
  }
  // 木桩（吉他靠着的木墩）
  part(g, new THREE.CylinderGeometry(0.18, 0.2, 0.42, 9), mid, [1.01, 0.21, 0.92]);
  part(g, new THREE.CylinderGeometry(0.19, 0.19, 0.05, 9), light, [1.01, 0.44, 0.92]);
  g.add(guitar);

  /* ---------- 野餐篮 + 水果 ---------- */
  const basket = new THREE.Group();
  basket.position.set(1.53, 0, 1.09);
  part(basket, new THREE.CylinderGeometry(0.26, 0.22, 0.28, 10), kit.mat(0xd7b280, { roughness: 0.92 }), [0, 0.14, 0]);
  part(basket, new THREE.TorusGeometry(0.24, 0.03, 5, 14, Math.PI), kit.mat(0xc49a67, { roughness: 0.9 }), [0, 0.3, 0], [0, 0, 0]);
  part(basket, new THREE.TorusGeometry(0.2, 0.022, 5, 14, Math.PI), kit.mat(0xb98c5a, { roughness: 0.9 }), [0, 0.4, 0]);
  for (const [x, z, c] of [[-0.08, 0.03, 0xffa73f], [0.08, 0.02, 0xe9654f], [0, -0.06, 0xf5d04c]]) {
    part(basket, new THREE.SphereGeometry(0.085, 7, 5), kit.mat(c, { roughness: 0.6 }), [x, 0.31, z]);
  }
  g.add(basket);

  // 小暖灯在桌边（夜晚）
  const lampCoreMat = new THREE.MeshBasicMaterial({ color: 0xffd28a, toneMapped: false });
  part(g, new THREE.CylinderGeometry(0.03, 0.045, 0.11, 6), dark, [-1.17, 0.63, 0.67]);
  part(g, new THREE.SphereGeometry(0.065, 7, 5), lampCoreMat, [-1.17, 0.75, 0.67]);
  const nightLight = new THREE.PointLight(0xffbe74, 0, 6.5, 2);
  nightLight.position.set(-1.17, 0.95, 0.67);
  g.add(nightLight);

  let night = 0;
  g.userData.time = (state = {}) => {
    night = clamp(state.night ?? 0, 0, 1);
    lampCoreMat.color.setRGB(1, 0.82, 0.52).multiplyScalar(0.55 + night * 1.7);
    nightLight.intensity = night * 2.8;
  };
  g.userData.animate = (t) => {
    back.rotation.x = -0.58 + Math.sin(t * 0.6) * 0.01;
    nightLight.intensity = night * 2.8 * (0.94 + Math.sin(t * 5.7) * 0.06);
  };
  return g;
}

/* ============================================================ 篝火角 */

export function campfire(_def, kit) {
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

  /* ---------- 原木坐凳 ---------- */
  const seatA = new THREE.Group();
  seatA.position.set(-1.02, 0, -0.05);
  seatA.rotation.y = -1.62;
  part(seatA, new THREE.CylinderGeometry(0.185, 0.2, 1.15, 10), logMat, [0, 0.2, 0], [0, 0, Math.PI / 2]);
  part(seatA, new THREE.CylinderGeometry(0.19, 0.19, 0.045, 10), kit.mat(0xd7b58b, { roughness: 0.85 }), [0.58, 0.2, 0], [0, 0, Math.PI / 2]);
  part(seatA, new THREE.CylinderGeometry(0.19, 0.19, 0.045, 10), kit.mat(0xd7b58b, { roughness: 0.85 }), [-0.58, 0.2, 0], [0, 0, Math.PI / 2]);
  g.add(seatA);

  const seatB = new THREE.Group();
  seatB.position.set(0.35, 0, 1.13);
  seatB.rotation.y = 0.3;
  part(seatB, new THREE.CylinderGeometry(0.18, 0.195, 1.1, 10), logLight, [0, 0.195, 0], [0, 0, Math.PI / 2]);
  part(seatB, new THREE.CylinderGeometry(0.185, 0.185, 0.045, 10), kit.mat(0xd7b58b, { roughness: 0.85 }), [0.555, 0.195, 0], [0, 0, Math.PI / 2]);
  part(seatB, new THREE.CylinderGeometry(0.185, 0.185, 0.045, 10), kit.mat(0xd7b58b, { roughness: 0.85 }), [-0.555, 0.195, 0], [0, 0, Math.PI / 2]);
  g.add(seatB);

  // 第三根原木（靠远侧）
  const seatC = new THREE.Group();
  seatC.position.set(-0.29, 0, -1.26);
  seatC.rotation.y = -2.92;
  part(seatC, new THREE.CylinderGeometry(0.18, 0.195, 1.05, 10), logLight, [0, 0.195, 0], [0, 0, Math.PI / 2]);
  part(seatC, new THREE.CylinderGeometry(0.185, 0.185, 0.045, 10), kit.mat(0xd7b58b, { roughness: 0.85 }), [0.53, 0.195, 0], [0, 0, Math.PI / 2]);
  part(seatC, new THREE.CylinderGeometry(0.185, 0.185, 0.045, 10), kit.mat(0xd7b58b, { roughness: 0.85 }), [-0.53, 0.195, 0], [0, 0, Math.PI / 2]);
  g.add(seatC);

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