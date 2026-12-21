/**
 * 晴海小岛 · 海岛慢生活道具（v0.7）
 *   · beachKitchen   海边小厨房：烤炉 / 汤锅 / 切菜板 / 水果碗 / 饮料 / 小木凳
 *   · fishingPier    泻湖钓鱼码头：木栈桥 / 栏杆 / 鱼竿 / 木桶 / 折凳 / 救生圈 / 灯笼
 *   · loungeSet      棕榈树下休闲角：躺椅 / 小圆几 / 木吉他 / 野餐篮
 *   · campfire       篝火角：石圈 / 篝火 / 原木坐凳 / 火星
 */

import * as THREE from 'three';
import { part, rnd, clamp } from '../kit.js';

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

  const W = 2.75;
  const D = 0.92;
  const H = 0.9;

  /* ---------- 柜体 + 台面 ---------- */
  part(g, new THREE.BoxGeometry(W, H, D), light, [0, H / 2 + 0.04, 0]);
  part(g, new THREE.BoxGeometry(W + 0.1, 0.09, D + 0.1), stone, [0, H + 0.085, 0]);
  part(g, new THREE.BoxGeometry(W + 0.04, 0.07, D + 0.04), mid, [0, 0.04, 0]);
  // 正面开放储物格（面向 +z）
  for (const x of [-0.86, 0, 0.86]) {
    part(g, new THREE.BoxGeometry(0.72, 0.52, 0.035), kit.mat(0xb99362, { roughness: 0.9 }), [x, 0.46, D / 2 + 0.005]);
    for (let s = 0; s < 2; s++) {
      part(g, new THREE.BoxGeometry(0.64, 0.045, 0.09), white, [x, 0.32 + s * 0.3, D / 2 + 0.045]);
    }
    // 木柜门框
    part(g, new THREE.BoxGeometry(0.76, 0.58, 0.045), mid, [x, 0.48, D / 2 - 0.005]);
  }
  // 格子里的罐子 / 碗 / 小盆栽
  const jarColors = [0xe6a05a, 0x88b78c, 0xd7c6aa, 0x7ab8c9, 0xf0c777];
  for (let i = 0; i < 5; i++) {
    const x = -1.12 + i * 0.29;
    const s = 0.9 + (i % 2) * 0.2;
    part(g, new THREE.CylinderGeometry(0.08 * s, 0.085 * s, 0.22 * s, 8), kit.mat(jarColors[i]), [x, 0.26, D / 2 + 0.08]);
    part(g, new THREE.CylinderGeometry(0.09 * s, 0.09 * s, 0.035, 8), kit.mat(0x9b6d48), [x, 0.39 + (s - 0.9) * 0.1, D / 2 + 0.08]);
  }
  for (let i = 0; i < 3; i++) {
    part(g, new THREE.CylinderGeometry(0.11, 0.09, 0.14, 8), kit.mat([0xe7b069, 0xf3e3c1, 0xcf7f63][i]), [-0.84 + i * 0.84, 0.64, D / 2 + 0.08]);
  }

  /* ---------- 台面左侧：小烤炉 ---------- */
  const oven = new THREE.Group();
  oven.position.set(-0.9, H + 0.13, -0.08);
  part(oven, new THREE.BoxGeometry(0.62, 0.42, 0.5), darkMetal, [0, 0.21, 0]);
  part(oven, new THREE.CylinderGeometry(0.31, 0.31, 0.5, 14, 1, false, 0, Math.PI), darkMetal, [0, 0.42, 0], [0, 0, 0], [1, 0.45, 0.8]);
  // 炉口与暖光
  part(oven, new THREE.PlaneGeometry(0.42, 0.24), kit.mat(0x1c1714, { roughness: 0.95 }), [0, 0.16, 0.254]);
  const ovenGlowMat = new THREE.MeshBasicMaterial({ color: 0xff9a45, transparent: true, opacity: 0.9, toneMapped: false });
  part(oven, new THREE.PlaneGeometry(0.34, 0.16), ovenGlowMat, [0, 0.15, 0.258]);
  const emberMat = new THREE.MeshBasicMaterial({ color: 0xffd27a, transparent: true, opacity: 0.9, toneMapped: false });
  part(oven, new THREE.SphereGeometry(0.07, 6, 4), emberMat, [-0.08, 0.13, 0.26], [0, 0, 0], [1.3, 0.5, 0.3]);
  part(oven, new THREE.SphereGeometry(0.055, 6, 4), emberMat, [0.07, 0.13, 0.26], [0, 0, 0], [1.3, 0.5, 0.3]);
  part(oven, new THREE.BoxGeometry(0.36, 0.035, 0.04), metal, [0, 0.34, 0.27]);
  part(oven, new THREE.BoxGeometry(0.16, 0.09, 0.4), dark, [0.36, 0.26, 0]);
  part(oven, new THREE.BoxGeometry(0.04, 0.34, 0.3), dark, [0.26, 0.2, 0]);
  g.add(oven);

  /* ---------- 台面中间：汤锅 + 蒸汽 ---------- */
  const pot = new THREE.Group();
  pot.position.set(-0.12, H + 0.13, -0.12);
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
    const s = part(g, new THREE.SphereGeometry(0.1, 6, 5), steamMat, [-0.12, H + 0.52, -0.12]);
    s.userData.noCast = true;
    s.userData.noReceive = true;
    s.userData.phase = i / 3;
    steam.push(s);
  }

  /* ---------- 台面右侧：切菜板 / 蔬果 / 水果碗 / 饮料 ---------- */
  part(g, new THREE.BoxGeometry(0.56, 0.045, 0.38), kit.mat(0xd7b280, { roughness: 0.85 }), [0.5, H + 0.16, 0.04], [0, 0.08, 0]);
  // 菜刀
  part(g, new THREE.BoxGeometry(0.26, 0.025, 0.08), metal, [0.44, H + 0.19, 0.02], [0, 0.18, 0]);
  part(g, new THREE.BoxGeometry(0.14, 0.045, 0.06), dark, [0.68, H + 0.19, 0.03], [0, 0.18, 0]);
  // 蔬菜碎
  for (const [x, z, c] of [[0.32, 0.08, 0x74a95e], [0.42, -0.02, 0xe1684f], [0.58, 0.1, 0xf0b24d], [0.52, -0.05, 0x74a95e]]) {
    part(g, new THREE.SphereGeometry(0.045, 6, 4), kit.mat(c), [x, H + 0.19, z], [rnd(), rnd(), rnd()], [1.2, 0.6, 1]);
  }
  // 水果碗
  const bowl = new THREE.Group();
  bowl.position.set(1.02, H + 0.13, -0.1);
  part(bowl, new THREE.CylinderGeometry(0.25, 0.16, 0.14, 14), kit.mat(0xf7f1e5, { roughness: 0.5 }), [0, 0.07, 0]);
  const fruits = [
    [0, 0.18, 0, 0.1, 0xffa73f], [-0.13, 0.16, 0.04, 0.085, 0xf5d04c], [0.12, 0.16, 0.03, 0.088, 0xe9654f],
    [0.02, 0.15, -0.11, 0.08, 0x8fbf62], [-0.08, 0.15, -0.08, 0.075, 0xffbe5c],
  ];
  for (const [x, y, z, r, c] of fruits) {
    part(bowl, new THREE.SphereGeometry(r, 8, 6), kit.mat(c, { roughness: 0.6 }), [x, y, z], [rnd(), rnd(), rnd()]);
  }
  part(bowl, new THREE.CylinderGeometry(0.015, 0.015, 0.08, 4), kit.mat(0x6c4a2f), [0.12, 0.26, 0.03], [0.2, 0, 0.3]);
  g.add(bowl);
  // 饮料瓶 / 玻璃杯 / 小调料罐
  for (const [x, z, c, h] of [[0.02, -0.3, 0x9bd4c0, 0.3], [0.2, -0.32, 0xf2c66f, 0.24], [0.36, -0.28, 0xd9785f, 0.2]]) {
    part(g, new THREE.CylinderGeometry(0.045, 0.05, h, 8), kit.mat(c, { roughness: 0.25, metalness: 0.05 }), [x, H + 0.13 + h / 2, z]);
    part(g, new THREE.CylinderGeometry(0.03, 0.03, 0.05, 6), kit.mat(0x9b6d48), [x, H + 0.13 + h + 0.025, z]);
  }
  part(g, new THREE.CylinderGeometry(0.055, 0.045, 0.16, 10), kit.mat(0xdff3ef, { transparent: true, opacity: 0.55, roughness: 0.1 }), [0.88, H + 0.21, 0.3]);
  part(g, new THREE.CylinderGeometry(0.012, 0.012, 0.2, 4), kit.mat(0xe36b5a), [0.9, H + 0.3, 0.3], [0.2, 0, 0.35]);
  // 台面小盆栽
  const herb = new THREE.Group();
  herb.position.set(-0.44, H + 0.13, -0.28);
  part(herb, new THREE.CylinderGeometry(0.075, 0.06, 0.14, 8), kit.mat(0xd58c6d), [0, 0.07, 0]);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    part(herb, new THREE.ConeGeometry(0.045, 0.2, 4), kit.mat(i % 2 ? LEAF_A : LEAF_B), [Math.cos(a) * 0.045, 0.22, Math.sin(a) * 0.045], [Math.sin(a) * 0.4, 0, -Math.cos(a) * 0.4]);
  }
  g.add(herb);

  // 小木凳（左前方）
  const stool = new THREE.Group();
  stool.position.set(-1.72, 0.02, 0.55);
  part(stool, new THREE.CylinderGeometry(0.21, 0.21, 0.07, 10), light, [0, 0.42, 0]);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + 0.6;
    part(stool, new THREE.BoxGeometry(0.055, 0.42, 0.055), mid, [Math.cos(a) * 0.14, 0.21, Math.sin(a) * 0.14], [Math.sin(a) * 0.12, 0, -Math.cos(a) * 0.12]);
  }
  part(stool, new THREE.BoxGeometry(0.34, 0.04, 0.05), dark, [0, 0.14, 0]);
  g.add(stool);

  // 台面角落小暖灯（夜晚）
  const lampCoreMat = new THREE.MeshBasicMaterial({ color: 0xffd69a, toneMapped: false });
  part(g, new THREE.CylinderGeometry(0.04, 0.05, 0.1, 8), dark, [-1.28, H + 0.18, 0.28]);
  part(g, new THREE.SphereGeometry(0.075, 7, 5), lampCoreMat, [-1.28, H + 0.28, 0.28]);
  const warmLight = new THREE.PointLight(0xffb86b, 0, 7, 2);
  warmLight.position.set(-0.6, H + 0.8, 0.35);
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
      s.position.set(-0.12 + Math.sin(t * 1.5 + q * 6) * 0.07, H + 0.45 + q * 0.55, -0.12 + Math.cos(t * 1.1 + q * 4) * 0.05);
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

  const deckY = 0.55;
  const deckW = 1.34;
  const len = 4.55;
  const plankCount = 15;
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
  part(g, new THREE.BoxGeometry(1.25, 0.07, 0.34), mid, [0, 0.34, -0.12]);
  part(g, new THREE.BoxGeometry(1.25, 0.07, 0.34), light, [0, 0.17, -0.42]);

  /* ---------- 桥桩 ---------- */
  const postZ = [0.22, 1.5, 2.78, 4.18];
  for (const z of postZ) {
    for (const x of [-0.64, 0.64]) {
      part(g, new THREE.CylinderGeometry(0.085, 0.1, 1.75, 8), dark, [x, -0.05, z]);
      part(g, new THREE.CylinderGeometry(0.1, 0.1, 0.07, 8), deep, [x, 0.72, z]);
    }
  }
  // 栏杆（靠岸端 + 两侧，尽头留空钓鱼）
  for (const x of [-0.64, 0.64]) {
    for (const z of [0.22, 1.5, 2.78]) {
      part(g, new THREE.CylinderGeometry(0.045, 0.055, 0.85, 6), mid, [x, deckY + 0.44, z]);
    }
    // 扶手绳/木杆（两段）
    cylinderBetween(g, [x, deckY + 0.84, 0.22], [x, deckY + 0.82, 1.5], 0.035, ropeMat, 6);
    cylinderBetween(g, [x, deckY + 0.82, 1.5], [x, deckY + 0.8, 2.78], 0.035, ropeMat, 6);
    cylinderBetween(g, [x, deckY + 0.45, 0.22], [x, deckY + 0.45, 1.5], 0.022, ropeMat, 5);
    cylinderBetween(g, [x, deckY + 0.45, 1.5], [x, deckY + 0.45, 2.78], 0.022, ropeMat, 5);
  }
  // 入口两侧立柱
  part(g, new THREE.CylinderGeometry(0.07, 0.08, 1.0, 7), mid, [-0.64, deckY + 0.42, 0.22]);
  part(g, new THREE.CylinderGeometry(0.07, 0.08, 1.0, 7), mid, [0.64, deckY + 0.42, 0.22]);

  /* ---------- 救生圈（挂在左侧栏杆） ---------- */
  const ring = new THREE.Group();
  ring.position.set(-0.71, deckY + 0.5, 1.75);
  ring.rotation.y = Math.PI / 2;
  part(ring, new THREE.TorusGeometry(0.2, 0.065, 7, 20), kit.mat(0xf8f3e8, { roughness: 0.75 }), [0, 0, 0]);
  for (let i = 0; i < 4; i++) {
    const arc = part(ring, new THREE.TorusGeometry(0.2, 0.068, 7, 6, 0.45), kit.mat(0xe56b58, { roughness: 0.7 }), [0, 0, 0], [0, 0, i * (Math.PI / 2) + 0.15]);
    arc.userData.noCast = false;
  }
  g.add(ring);

  /* ---------- 尽头：鱼竿 / 鱼线 / 浮漂 / 水波 ---------- */
  const rodGroup = new THREE.Group();
  rodGroup.position.set(0.34, deckY + 0.08, 3.95);
  const rodMat = kit.mat(0x6b4f35, { roughness: 0.55 });
  const rodGeo = new THREE.CylinderGeometry(0.014, 0.035, 2.8, 6);
  rodGeo.translate(0, 1.4, 0);
  const rod = part(rodGroup, rodGeo, rodMat, [0, 0, 0], [0.86, 0, -0.12]);
  part(rodGroup, new THREE.CylinderGeometry(0.05, 0.05, 0.09, 8), metal, [0, 0.18, 0.14], [0.86, 0, -0.12]);
  part(rodGroup, new THREE.CylinderGeometry(0.025, 0.025, 0.14, 6), kit.mat(0xd8b06b, { roughness: 0.5 }), [0.02, 0.15, 0.06], [0.86, 0, -0.12]);
  g.add(rodGroup);
  // 竿尖 ≈ local ( -0.32? let's compute approximate: rotation affects, but set line endpoints visually )
  const tipLocal = [-0.3, deckY + 2.35, 5.95];
  const bobberPos = [0.22, -0.03, 6.15];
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
  bucket.position.set(-0.28, deckY + 0.04, 3.5);
  part(bucket, new THREE.CylinderGeometry(0.2, 0.17, 0.34, 12, 1, false), mid, [0, 0.17, 0]);
  part(bucket, new THREE.CylinderGeometry(0.205, 0.205, 0.035, 12), dark, [0, 0.28, 0]);
  part(bucket, new THREE.CylinderGeometry(0.175, 0.175, 0.035, 12), dark, [0, 0.06, 0]);
  part(bucket, new THREE.TorusGeometry(0.18, 0.02, 5, 14, Math.PI), metal, [0, 0.34, 0], [0, 0, 0]);
  // 桶里的小鱼
  part(bucket, new THREE.SphereGeometry(0.07, 7, 5), kit.mat(0x7dc8dc), [0.06, 0.32, 0], [0.3, 0, 0.4], [1.6, 0.65, 0.7]);
  part(bucket, new THREE.ConeGeometry(0.06, 0.12, 4), kit.mat(0x7dc8dc), [-0.08, 0.33, 0], [0, 0, Math.PI / 2], [1, 1, 0.4]);
  g.add(bucket);

  const stool = new THREE.Group();
  stool.position.set(0.12, deckY + 0.04, 3.28);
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
  chair.add(seat);
  const back = new THREE.Group();
  back.position.set(0, 0.5, -0.45);
  back.rotation.x = -0.58;
  part(back, new THREE.BoxGeometry(0.68, 1.05, 0.12), cream, [0, 0.5, 0]);
  part(back, new THREE.BoxGeometry(0.72, 1.08, 0.05), mid, [0, 0.5, -0.075]);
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
  table.position.set(1.04, 0, -0.05);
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
  guitar.position.set(-0.95, 0, -0.18);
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
  part(g, new THREE.CylinderGeometry(0.18, 0.2, 0.42, 9), mid, [-1.18, 0.21, -0.28]);
  part(g, new THREE.CylinderGeometry(0.19, 0.19, 0.05, 9), light, [-1.18, 0.44, -0.28]);
  g.add(guitar);

  /* ---------- 野餐篮 + 水果 ---------- */
  const basket = new THREE.Group();
  basket.position.set(0.55, 0, 1.02);
  part(basket, new THREE.CylinderGeometry(0.26, 0.22, 0.28, 10), kit.mat(0xd7b280, { roughness: 0.92 }), [0, 0.14, 0]);
  part(basket, new THREE.TorusGeometry(0.24, 0.03, 5, 14, Math.PI), kit.mat(0xc49a67, { roughness: 0.9 }), [0, 0.3, 0], [0, 0, 0]);
  part(basket, new THREE.TorusGeometry(0.2, 0.022, 5, 14, Math.PI), kit.mat(0xb98c5a, { roughness: 0.9 }), [0, 0.4, 0]);
  for (const [x, z, c] of [[-0.08, 0.03, 0xffa73f], [0.08, 0.02, 0xe9654f], [0, -0.06, 0xf5d04c]]) {
    part(basket, new THREE.SphereGeometry(0.085, 7, 5), kit.mat(c, { roughness: 0.6 }), [x, 0.31, z]);
  }
  g.add(basket);

  // 小暖灯在桌边（夜晚）
  const lampCoreMat = new THREE.MeshBasicMaterial({ color: 0xffd28a, toneMapped: false });
  part(g, new THREE.CylinderGeometry(0.03, 0.045, 0.11, 6), dark, [1.04, 0.63, 0.2]);
  part(g, new THREE.SphereGeometry(0.065, 7, 5), lampCoreMat, [1.04, 0.75, 0.2]);
  const nightLight = new THREE.PointLight(0xffbe74, 0, 6.5, 2);
  nightLight.position.set(1.04, 0.95, 0.2);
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
  seatA.position.set(-1.18, 0, -0.28);
  seatA.rotation.y = 0.55;
  part(seatA, new THREE.CylinderGeometry(0.25, 0.27, 1.35, 10), logMat, [0, 0.26, 0], [0, 0, Math.PI / 2]);
  part(seatA, new THREE.CylinderGeometry(0.255, 0.255, 0.045, 10), kit.mat(0xd7b58b, { roughness: 0.85 }), [0.68, 0.26, 0], [0, 0, Math.PI / 2]);
  part(seatA, new THREE.CylinderGeometry(0.255, 0.255, 0.045, 10), kit.mat(0xd7b58b, { roughness: 0.85 }), [-0.68, 0.26, 0], [0, 0, Math.PI / 2]);
  g.add(seatA);

  const seatB = new THREE.Group();
  seatB.position.set(0.55, 0, 1.36);
  seatB.rotation.y = 0.9;
  part(seatB, new THREE.CylinderGeometry(0.24, 0.26, 1.25, 10), logLight, [0, 0.25, 0], [0, 0, Math.PI / 2]);
  part(seatB, new THREE.CylinderGeometry(0.245, 0.245, 0.045, 10), kit.mat(0xd7b58b, { roughness: 0.85 }), [0.63, 0.25, 0], [0, 0, Math.PI / 2]);
  part(seatB, new THREE.CylinderGeometry(0.245, 0.245, 0.045, 10), kit.mat(0xd7b58b, { roughness: 0.85 }), [-0.63, 0.25, 0], [0, 0, Math.PI / 2]);
  g.add(seatB);

  // 小木墩（放杯子/小灯）
  const stump = new THREE.Group();
  stump.position.set(1.08, 0, 0.32);
  part(stump, new THREE.CylinderGeometry(0.24, 0.27, 0.44, 10), mid(), [0, 0.22, 0]);
  part(stump, new THREE.CylinderGeometry(0.245, 0.245, 0.05, 10), light(), [0, 0.45, 0]);
  g.add(stump);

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