/**
 * 晴海小岛 · 工位与运行信息道具（v0.7 海岛慢生活）
 *   · pergola        四面镂空的浅木花架 + 工作台 + 靠背椅 + 藤蔓花 + 暖色灯串
 *   · hologram       桌面投影底座向上投出的半透明淡蓝全息屏（Agent 状态可视化）
 *   · tideStation    三根细木杆绑成的开放三角风车信息塔（潮汐/运行状态）
 */

import * as THREE from 'three';
import { part, rnd, clamp } from '../kit.js';
import { instantiateIslandModel } from './assets.js';
import { islandWind } from './wind.js';

const WOOD_LIGHT = 0xe8cc9e;
const WOOD_MID = 0xd5b07e;
const WOOD_DARK = 0xb98d5b;
const WOOD_DEEP = 0x9d7447;

const LEAF_A = 0x6f9e62;
const LEAF_B = 0x87b674;
const LEAF_C = 0x5d8b58;
const FLOWER_PINK = 0xf6b7c2;
const FLOWER_CREAM = 0xfff2dd;
const ROPE = 0xd8c19a;

/* ------------------------------------------------------------ 共用小件 */

// 藤蔓叶片 / 花不再逐个建 Mesh（一度有 ~1000 个 draw call），而是收集实例后用 InstancedMesh 合并：
// 几百片叶子 → 3 个 draw call，整帧帧率明显回升。
function addLeafCluster(sink, _kit, x, y, z, spread = 0.34, count = 4) {
  // v0.9：叶片半径 0.10、数量 +2，读作细碎叶丛而不是大块「西兰花」
  const n = count + 2;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + rnd() * 1.2;
    const r = i === 0 ? 0 : spread * (0.45 + rnd() * 0.6);
    const s = 0.55 + rnd() * 0.5;
    sink.leaves.push({
      color: i % 3 === 0 ? LEAF_C : i % 2 ? LEAF_B : LEAF_A,
      p: [x + Math.cos(a) * r, y + (rnd() - 0.5) * 0.18, z + Math.sin(a) * r * 0.8],
      r: [rnd(), rnd(), rnd()],
      s: [0.1 * s * 1.2, 0.1 * s * 0.68, 0.1 * s],
    });
  }
}

function addFlower(sink, _kit, x, y, z, rndPick) {
  const r0 = 0.085 + rnd() * 0.03;
  sink.flowers.push({
    color: rndPick > 0.45 ? FLOWER_PINK : FLOWER_CREAM,
    p: [x, y, z],
    r: [rnd(), rnd(), rnd()],
    s: [r0, r0 * 0.8, r0],
  });
  sink.petals.push({ color: 0xf5cd68, p: [x, y + 0.035, z], r: [0, 0, 0], s: [0.035, 0.035, 0.035] });
}

function flushInstances(parent, kit, items, seg, roughness) {
  if (!items.length) return;
  const geo = new THREE.SphereGeometry(1, seg[0], seg[1]);
  const groups = new Map();
  for (const it of items) {
    if (!groups.has(it.color)) groups.set(it.color, []);
    groups.get(it.color).push(it);
  }
  const dummy = new THREE.Object3D();
  for (const [color, arr] of groups) {
    const mat = kit.mat(color, { roughness });
    const mesh = new THREE.InstancedMesh(geo, mat, arr.length);
    for (let i = 0; i < arr.length; i++) {
      const it = arr[i];
      dummy.position.set(it.p[0], it.p[1], it.p[2]);
      dummy.rotation.set(it.r[0], it.r[1], it.r[2]);
      dummy.scale.set(it.s[0], it.s[1], it.s[2]);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false; // 实例铺满整个花架，避免用单位包围球误裁剪
    parent.add(mesh);
  }
}

function drawPanelBackground(ctx, w, h, color = 'rgba(60, 190, 255, 0.10)') {
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = color;
  ctx.strokeStyle = 'rgba(28, 148, 182, 0.85)';
  ctx.lineWidth = 2;
  const r = 18;
  ctx.beginPath();
  ctx.moveTo(r + 6, 1);
  ctx.lineTo(w - r - 6, 1);
  ctx.quadraticCurveTo(w - 1, 1, w - 1, r + 6);
  ctx.lineTo(w - 1, h - r - 6);
  ctx.quadraticCurveTo(w - 1, h - 1, w - r - 6, h - 1);
  ctx.lineTo(r + 6, h - 1);
  ctx.quadraticCurveTo(1, h - 1, 1, h - r - 6);
  ctx.lineTo(1, r + 6);
  ctx.quadraticCurveTo(1, 1, r + 6, 1);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  // 四角高亮短线
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.95)';
  ctx.lineWidth = 3;
  const corner = 20;
  for (const [cx, cy, sx, sy] of [[8, 8, 1, 1], [w - 8, 8, -1, 1], [8, h - 8, 1, -1], [w - 8, h - 8, -1, -1]]) {
    ctx.beginPath();
    ctx.moveTo(cx + sx * corner, cy);
    ctx.lineTo(cx, cy);
    ctx.lineTo(cx, cy + sy * corner);
    ctx.stroke();
  }
}

/* ============================================================ 花架工位 */

/* ---------- v0.10 GLB 叠加层：静态主体在 pergola.glb，这里只补藤蔓花 / 灯串 / 笔记本屏 / 暖光 ---------- */
function buildPergolaOverlay(g, kit) {
  const postX = 2.39;
  const postZ = 1.455;
  const postBase = 0.14;
  const beamY = postBase + 3.02 + 0.02;

  // 藤蔓 + 花（沿用实例化合并：几百片叶子 → 几个 draw call）
  const vine = new THREE.Group();
  const vineSink = { leaves: [], flowers: [], petals: [] };
  for (let i = 0; i < 26; i++) {
    const x = -2.45 + (i / 25) * 4.9;
    addLeafCluster(vineSink, kit, x, beamY + 0.2 + (rnd() - 0.5) * 0.12, postZ + 0.08 + (rnd() - 0.5) * 0.2, 0.34, 4);
    addLeafCluster(vineSink, kit, x + 0.12, beamY + 0.18 + (rnd() - 0.5) * 0.12, -postZ - 0.05 + (rnd() - 0.5) * 0.18, 0.32, 4);
    addLeafCluster(vineSink, kit, x, beamY + 0.14, (rnd() - 0.5) * 2.6, 0.3, 3);
    addFlower(vineSink, kit, x + 0.08, beamY + 0.34 + rnd() * 0.1, postZ + 0.12 + (rnd() - 0.5) * 0.2, rnd());
    if (i % 2 === 0) addFlower(vineSink, kit, x - 0.1, beamY + 0.32 + rnd() * 0.1, -postZ - 0.08, rnd());
  }
  for (const [px, pz] of [[-postX, postZ], [postX, postZ], [-postX, -postZ], [postX, -postZ]]) {
    for (let k = 0; k < 12; k++) {
      const y = postBase + 0.3 + k * 0.23 + rnd() * 0.1;
      const side = k % 2 ? 0.17 : -0.17;
      addLeafCluster(vineSink, kit, px + side * (pz > 0 ? 1 : -1), y, pz + side * 0.45, 0.24, 3);
      if (k % 2 === 1) addFlower(vineSink, kit, px + side * 1.02, y + 0.06, pz + side * 0.34, rnd());
    }
  }
  for (const [vx, len] of [[-2.0, 1.15], [-1.45, 0.8], [-0.9, 0.95], [-0.35, 0.65], [0.2, 1.1], [0.75, 0.78], [1.3, 0.95], [1.85, 0.7]]) {
    for (let k = 0; k < 5; k++) {
      addLeafCluster(vineSink, kit, vx + Math.sin(k * 1.4) * 0.08, beamY - 0.12 - (k / 5) * len, postZ + 0.1, 0.16, 2);
    }
    addFlower(vineSink, kit, vx + 0.04, beamY - 0.2 - len * 0.55, postZ + 0.14, rnd());
    if (len > 0.9) addFlower(vineSink, kit, vx - 0.06, beamY - 0.3 - len * 0.85, postZ + 0.12, rnd());
  }
  flushInstances(vine, kit, vineSink.leaves, [5, 4], 0.82);
  flushInstances(vine, kit, vineSink.flowers, [6, 4], 0.7);
  flushInstances(vine, kit, vineSink.petals, [5, 4], 0.6);
  g.add(vine);

  // 暖色灯串 + 两盏暖光点光源
  const bulbMat = new THREE.MeshBasicMaterial({ color: 0xffe2a8, toneMapped: false });
  const bulbs = [];
  const stringRuns = [
    { z: postZ - 0.03, sag: 0.32, y: postBase + 2.62 },
    { z: -postZ + 0.03, sag: 0.24, y: postBase + 2.62 },
  ];
  for (const run of stringRuns) {
    const pts = [];
    for (let i = 0; i <= 28; i++) {
      const u = i / 28;
      pts.push(new THREE.Vector3(-postX + u * postX * 2, run.y - Math.sin(u * Math.PI) * run.sag, run.z));
    }
    const wire = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(pts),
      new THREE.LineBasicMaterial({ color: 0x6e5a42, transparent: true, opacity: 0.7 }),
    );
    g.add(wire);
    for (let i = 2; i < 27; i += 2) {
      const p = pts[i];
      const bulb = part(g, new THREE.SphereGeometry(0.06, 7, 5), bulbMat, [p.x, p.y - 0.08, p.z], [0, 0, 0], [1, 1.25, 1]);
      bulb.userData.noCast = true;
      bulbs.push(bulb);
    }
  }
  const lightA = new THREE.PointLight(0xffb869, 0, 8.5, 2);
  lightA.position.set(0.2, postBase + 2.15, 0.6);
  const lightB = new THREE.PointLight(0xffc07a, 0, 7.5, 2);
  lightB.position.set(-0.9, postBase + 2.0, -0.8);
  g.add(lightA, lightB);

  // 笔记本电脑发光屏（贴在 GLB 翻盖内侧）
  const screenCv = document.createElement('canvas');
  screenCv.width = 192;
  screenCv.height = 122;
  const sctx = screenCv.getContext('2d');
  const bg = sctx.createLinearGradient(0, 0, 0, 122);
  bg.addColorStop(0, '#10233f');
  bg.addColorStop(1, '#0b1830');
  sctx.fillStyle = bg;
  sctx.fillRect(0, 0, 192, 122);
  const colors = ['#7fe3ff', '#ffd68a', '#9fe7b4', '#ffffff'];
  for (let i = 0; i < 7; i++) {
    sctx.fillStyle = colors[i % colors.length];
    sctx.globalAlpha = 0.7;
    sctx.fillRect(14, 16 + i * 13, 24 + ((i * 37) % 90), 4);
  }
  sctx.globalAlpha = 1;
  sctx.fillStyle = '#7fe3ff';
  sctx.fillRect(14, 16, 8, 8);
  const laptopTex = new THREE.CanvasTexture(screenCv);
  laptopTex.colorSpace = THREE.SRGBColorSpace;
  const laptopScreenMat = new THREE.MeshBasicMaterial({ map: laptopTex, toneMapped: false });
  const lid = new THREE.Group();
  lid.position.set(-0.9 - 0.38, 0.14 + 0.86 + 0.06 + 0.035, 0.74 - 0.05 - 0.2);
  lid.rotation.x = -0.24;
  part(lid, new THREE.PlaneGeometry(0.56, 0.34), laptopScreenMat, [0, 0.2, 0.016]);
  g.add(lid);

  let night = 0;
  g.userData.time = (state = {}) => {
    night = clamp(state.night ?? 0, 0, 1);
    bulbMat.color.setRGB(1, 0.82, 0.5).multiplyScalar(0.55 + night * 1.75);
    lightA.intensity = night * 4.6;
    lightB.intensity = night * 3.4;
  };
  g.userData.animate = (t) => {
    laptopScreenMat.color.setScalar(0.88 + Math.sin(t * 2.2) * 0.08);
    lightA.intensity *= 0.97 + Math.sin(t * 7.3) * 0.03;
  };
}

export function pergola(_def, kit) {
  const pergolaModel = instantiateIslandModel('pergola');
  if (pergolaModel) {
    const gg = new THREE.Group();
    gg.add(pergolaModel);
    buildPergolaOverlay(gg, kit);
    return gg;
  }
  const g = new THREE.Group();
  const light = kit.mat(WOOD_LIGHT, { roughness: 0.86 });
  const mid = kit.mat(WOOD_MID, { roughness: 0.88 });
  const dark = kit.mat(WOOD_DARK, { roughness: 0.9 });
  const deep = kit.mat(WOOD_DEEP, { roughness: 0.92 });
  const white = kit.mat(0xf8f3e8, { roughness: 0.8 });
  const metal = kit.mat(0xb8c2cb, { roughness: 0.4, metalness: 0.4 });

  /* ---------- 平台（浅色木板，四面通透） ---------- */
  const deckW = 5.5;
  const deckD = 3.8;
  const deckTop = 0.14;
  const planks = 13;
  for (let i = 0; i < planks; i++) {
    const w = deckW / planks - 0.025;
    const x = -deckW / 2 + (i + 0.5) * (deckW / planks);
    part(
      g,
      new THREE.BoxGeometry(w, 0.12, deckD),
      i % 3 === 0 ? mid : light,
      [x, deckTop - 0.06, 0],
      [0, 0, (rnd() - 0.5) * 0.008],
    );
  }
  // 平台边梁
  part(g, new THREE.BoxGeometry(deckW + 0.1, 0.16, 0.16), dark, [0, 0.06, deckD / 2]);
  part(g, new THREE.BoxGeometry(deckW + 0.1, 0.16, 0.16), dark, [0, 0.06, -deckD / 2]);
  part(g, new THREE.BoxGeometry(0.16, 0.16, deckD), dark, [deckW / 2, 0.06, 0]);
  part(g, new THREE.BoxGeometry(0.16, 0.16, deckD), dark, [-deckW / 2, 0.06, 0]);
  // 正面小台阶（对着中央栈道）
  part(g, new THREE.BoxGeometry(1.9, 0.08, 0.52), light, [0.5, 0.05, deckD / 2 + 0.33]);
  part(g, new THREE.BoxGeometry(1.9, 0.06, 0.32), mid, [0.5, 0.015, deckD / 2 + 0.72]);

  /* ---------- 四面镂空花架：粗立柱 + 柱帽 + 斜撑 + 顶梁 + 格栅（无任何封闭背板/木墙/矮横梁） ---------- */
  const postX = 2.39;
  const postZ = 1.455;
  const postH = 3.02;
  const postBase = deckTop;
  for (const x of [-postX, postX]) {
    for (const z of [-postZ, postZ]) {
      part(g, new THREE.BoxGeometry(0.28, postH, 0.28), light, [x, postBase + postH / 2, z]);
      // 柱脚小石墩 + 柱帽
      part(g, new THREE.BoxGeometry(0.38, 0.12, 0.38), kit.mat(0xcfc5b2, { roughness: 0.95 }), [x, postBase + 0.06, z]);
      part(g, new THREE.BoxGeometry(0.44, 0.16, 0.44), mid, [x, postBase + postH - 0.06, z]);
      // 柱顶 45° 斜撑（沿两个方向各一根，镂空不挡视线）
      const sx = x > 0 ? -1 : 1;
      const sz = z > 0 ? -1 : 1;
      part(g, new THREE.BoxGeometry(0.13, 1.0, 0.13), mid, [x + sx * 0.36, postBase + postH - 0.42, z], [0, 0, sx * 0.78]);
      part(g, new THREE.BoxGeometry(0.13, 1.0, 0.13), mid, [x, postBase + postH - 0.42, z + sz * 0.36], [-sz * 0.78, 0, 0]);
    }
  }
  // 顶部四边梁
  const beamY = postBase + postH + 0.02;
  for (const z of [-postZ, postZ]) {
    part(g, new THREE.BoxGeometry(postX * 2 + 0.6, 0.24, 0.24), light, [0, beamY, z]);
  }
  for (const x of [-postX, postX]) {
    part(g, new THREE.BoxGeometry(0.24, 0.2, postZ * 2 + 0.3), mid, [x, beamY - 0.02, 0]);
  }
  // 顶部落叶格栅（沿 Z 方向的木条）
  for (let i = 0; i < 9; i++) {
    const x = -2.2 + (i / 8) * 4.4;
    part(g, new THREE.BoxGeometry(0.13, 0.12, postZ * 2 + 0.5), i % 2 ? light : mid, [x, beamY + 0.17, 0]);
  }
  // 格栅下两根横撑
  for (const z of [-0.7, 0.7]) {
    part(g, new THREE.BoxGeometry(postX * 2, 0.09, 0.1), mid, [0, beamY + 0.06, z]);
  }

  /* ---------- 藤蔓 + 花（只爬柱子和顶梁，保持四面通透；用实例化合并绘制） ---------- */
  const vine = new THREE.Group();
  const vineSink = { leaves: [], flowers: [], petals: [] };
  // 顶部藤蔓沿横梁走向（v0.9：细碎叶丛成片，像 v6 那样茂盛）
  for (let i = 0; i < 26; i++) {
    const x = -2.45 + (i / 25) * 4.9;
    addLeafCluster(vineSink, kit, x, beamY + 0.2 + (rnd() - 0.5) * 0.12, postZ + 0.08 + (rnd() - 0.5) * 0.2, 0.34, 4);
    addLeafCluster(vineSink, kit, x + 0.12, beamY + 0.18 + (rnd() - 0.5) * 0.12, -postZ - 0.05 + (rnd() - 0.5) * 0.18, 0.32, 4);
    addLeafCluster(vineSink, kit, x, beamY + 0.14, (rnd() - 0.5) * 2.6, 0.3, 3);
    addFlower(vineSink, kit, x + 0.08, beamY + 0.34 + rnd() * 0.1, postZ + 0.12 + (rnd() - 0.5) * 0.2, rnd());
    if (i % 2 === 0) addFlower(vineSink, kit, x - 0.1, beamY + 0.32 + rnd() * 0.1, -postZ - 0.08, rnd());
  }
  // 柱子上的攀爬藤蔓（左右前柱为主，不封背面）
  for (const [px, pz] of [[-postX, postZ], [postX, postZ], [-postX, -postZ], [postX, -postZ]]) {
    for (let k = 0; k < 12; k++) {
      const y = postBase + 0.3 + k * 0.23 + rnd() * 0.1;
      const side = k % 2 ? 0.17 : -0.17;
      addLeafCluster(vineSink, kit, px + side * (pz > 0 ? 1 : -1), y, pz + side * 0.45, 0.24, 3);
      if (k % 2 === 1) addFlower(vineSink, kit, px + side * 1.02, y + 0.06, pz + side * 0.34, rnd());
    }
  }
  // 顶梁垂下的藤条 + 粉玫瑰
  for (const [vx, len] of [[-2.0, 1.15], [-1.45, 0.8], [-0.9, 0.95], [-0.35, 0.65], [0.2, 1.1], [0.75, 0.78], [1.3, 0.95], [1.85, 0.7]]) {
    for (let k = 0; k < 5; k++) {
      addLeafCluster(vineSink, kit, vx + Math.sin(k * 1.4) * 0.08, beamY - 0.12 - (k / 5) * len, postZ + 0.1, 0.16, 2);
    }
    addFlower(vineSink, kit, vx + 0.04, beamY - 0.2 - len * 0.55, postZ + 0.14, rnd());
    if (len > 0.9) addFlower(vineSink, kit, vx - 0.06, beamY - 0.3 - len * 0.85, postZ + 0.12, rnd());
  }
  flushInstances(vine, kit, vineSink.leaves, [5, 4], 0.82);
  flushInstances(vine, kit, vineSink.flowers, [6, 4], 0.7);
  flushInstances(vine, kit, vineSink.petals, [5, 4], 0.6);
  g.add(vine);

  /* ---------- 暖色灯串 ---------- */
  const bulbMat = new THREE.MeshBasicMaterial({ color: 0xffe2a8, toneMapped: false });
  const wireMat = new THREE.MeshBasicMaterial({ color: 0x6e5a42 });
  const bulbs = [];
  const stringRuns = [
    { z: postZ - 0.03, sag: 0.32, y: postBase + 2.62 },
    { z: -postZ + 0.03, sag: 0.24, y: postBase + 2.62 },
  ];
  for (const run of stringRuns) {
    const pts = [];
    for (let i = 0; i <= 28; i++) {
      const u = i / 28;
      const x = -postX + u * postX * 2;
      const y = run.y - Math.sin(u * Math.PI) * run.sag;
      pts.push(new THREE.Vector3(x, y, run.z));
    }
    const wire = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(pts),
      new THREE.LineBasicMaterial({ color: 0x6e5a42, transparent: true, opacity: 0.7 }),
    );
    g.add(wire);
    for (let i = 2; i < 27; i += 2) {
      const p = pts[i];
      const bulb = part(
        g,
        new THREE.SphereGeometry(0.06, 7, 5),
        bulbMat,
        [p.x, p.y - 0.08, p.z],
        [0, 0, 0],
        [1, 1.25, 1],
      );
      bulb.userData.noCast = true;
      bulbs.push(bulb);
    }
  }
  // 两盏暖光点光源（夜晚亮起）
  const lightA = new THREE.PointLight(0xffb869, 0, 8.5, 2);
  lightA.position.set(0.2, postBase + 2.15, 0.6);
  const lightB = new THREE.PointLight(0xffc07a, 0, 7.5, 2);
  lightB.position.set(-0.9, postBase + 2.0, -0.8);
  g.add(lightA, lightB);

  /* ---------- 工作台 + 靠背椅 ---------- */
  const desk = new THREE.Group();
  desk.position.set(-0.9, deckTop, 0.74);
  const deskW = 2.05;
  const deskD = 0.7;
  const deskH = 0.86;
  part(desk, new THREE.BoxGeometry(deskW, 0.1, deskD), white, [0, deskH, 0]);
  part(desk, new THREE.BoxGeometry(deskW + 0.04, 0.05, deskD + 0.04), mid, [0, deskH - 0.08, 0]);
  // 桌腿
  for (const x of [-deskW / 2 + 0.12, deskW / 2 - 0.12]) {
    part(desk, new THREE.BoxGeometry(0.12, deskH - 0.06, 0.12), light, [x, (deskH - 0.06) / 2, -deskD / 2 + 0.12]);
    part(desk, new THREE.BoxGeometry(0.12, deskH - 0.06, 0.12), light, [x, (deskH - 0.06) / 2, deskD / 2 - 0.12]);
  }
  // 右侧抽屉柜
  part(desk, new THREE.BoxGeometry(0.58, deskH - 0.12, deskD - 0.12), light, [deskW / 2 - 0.36, (deskH - 0.12) / 2, 0]);
  for (let i = 0; i < 2; i++) {
    part(desk, new THREE.BoxGeometry(0.46, 0.22, 0.03), white, [deskW / 2 - 0.36, 0.3 + i * 0.3, deskD / 2 - 0.05]);
    part(desk, new THREE.BoxGeometry(0.16, 0.035, 0.05), metal, [deskW / 2 - 0.36, 0.3 + i * 0.3, deskD / 2 - 0.02]);
  }

  // 笔记本电脑
  const laptop = new THREE.Group();
  laptop.position.set(-0.38, deskH + 0.06, -0.05);
  part(laptop, new THREE.BoxGeometry(0.62, 0.035, 0.42), kit.mat(0xd9dee4, { roughness: 0.45, metalness: 0.3 }), [0, 0.018, 0]);
  const screenCv = document.createElement('canvas');
  screenCv.width = 192;
  screenCv.height = 122;
  const sctx = screenCv.getContext('2d');
  const drawLaptop = () => {
    const bg = sctx.createLinearGradient(0, 0, 0, 122);
    bg.addColorStop(0, '#10233f');
    bg.addColorStop(1, '#0b1830');
    sctx.fillStyle = bg;
    sctx.fillRect(0, 0, 192, 122);
    const colors = ['#7fe3ff', '#ffd68a', '#9fe7b4', '#ffffff'];
    for (let i = 0; i < 7; i++) {
      sctx.fillStyle = colors[i % colors.length];
      const w = 24 + ((i * 37) % 90);
      sctx.globalAlpha = 0.7;
      sctx.fillRect(14, 16 + i * 13, w, 4);
    }
    sctx.globalAlpha = 1;
    sctx.fillStyle = '#7fe3ff';
    sctx.fillRect(14, 16, 8, 8);
  };
  drawLaptop();
  const laptopTex = new THREE.CanvasTexture(screenCv);
  laptopTex.colorSpace = THREE.SRGBColorSpace;
  const laptopScreenMat = new THREE.MeshBasicMaterial({ map: laptopTex, toneMapped: false });
  const lid = new THREE.Group();
  lid.position.set(0, 0.035, -0.2);
  lid.rotation.x = -0.24;
  part(lid, new THREE.BoxGeometry(0.62, 0.4, 0.028), kit.mat(0xd0d6dd, { roughness: 0.45, metalness: 0.25 }), [0, 0.2, 0]);
  part(lid, new THREE.PlaneGeometry(0.56, 0.34), laptopScreenMat, [0, 0.2, 0.016]);
  laptop.add(lid);
  desk.add(laptop);

  // 桌面从左到右：台灯（独立物件）· 笔记本 · 笔筒 · 漂流瓶（独立物件）· 小钟 · 杯子 · 盆栽
  part(desk, new THREE.CylinderGeometry(0.075, 0.065, 0.17, 8), kit.mat(0xe7a35c), [0.02, deskH + 0.14, -0.2]);
  const penColors = [0x5aa6d8, 0xe36b5b, 0x7fc28a];
  for (let i = 0; i < 3; i++) {
    part(
      desk,
      new THREE.CylinderGeometry(0.012, 0.012, 0.24, 5),
      kit.mat(penColors[i]),
      [0.02 + (i - 1) * 0.03, deskH + 0.28, -0.2 + (i % 2) * 0.02],
      [(i - 1) * 0.16, 0, (i - 1) * 0.14],
    );
  }
  // 小圆钟（蓝色表盘 + 白色指针）
  const clock = new THREE.Group();
  clock.position.set(0.42, deskH + 0.05, -0.22);
  clock.rotation.y = -0.2;
  part(clock, new THREE.CylinderGeometry(0.09, 0.09, 0.05, 16), kit.mat(0x4a90c2), [0, 0.12, 0], [Math.PI / 2, 0, 0]);
  part(clock, new THREE.CylinderGeometry(0.075, 0.075, 0.052, 16), kit.mat(0xfdfbf5), [0, 0.12, 0.002], [Math.PI / 2, 0, 0]);
  part(clock, new THREE.BoxGeometry(0.008, 0.06, 0.006), kit.mat(0x2b3a4a), [0, 0.145, 0.03]);
  part(clock, new THREE.BoxGeometry(0.045, 0.008, 0.006), kit.mat(0x2b3a4a), [0.02, 0.12, 0.03]);
  part(clock, new THREE.BoxGeometry(0.07, 0.03, 0.06), kit.mat(0x4a90c2), [0, 0.015, 0]);
  desk.add(clock);
  // 杯子
  part(desk, new THREE.CylinderGeometry(0.06, 0.055, 0.12, 8), kit.mat(0xf5efe4), [0.62, deskH + 0.11, -0.05]);
  part(desk, new THREE.TorusGeometry(0.045, 0.013, 5, 10, Math.PI), kit.mat(0xf5efe4), [0.68, deskH + 0.13, -0.05], [0, 0, -Math.PI / 2]);
  // 小书
  part(desk, new THREE.BoxGeometry(0.26, 0.06, 0.2), kit.mat(0x7fae86), [-0.62, deskH + 0.085, -0.24], [0, -0.12, 0]);
  part(desk, new THREE.BoxGeometry(0.24, 0.05, 0.18), kit.mat(0xf0c777), [-0.62, deskH + 0.14, -0.24], [0, 0.08, 0]);
  g.add(desk);

  // 靠背椅（在书桌右端前方，略微转向笔记本）
  const chair = new THREE.Group();
  chair.position.set(-0.38, deckTop, 1.58);
  chair.rotation.y = 0.6;
  const seatY = 0.56;
  part(chair, new THREE.BoxGeometry(0.54, 0.08, 0.5), light, [0, seatY, 0]);
  part(chair, new THREE.BoxGeometry(0.48, 0.04, 0.44), kit.mat(0xf7e0b7), [0, seatY + 0.06, 0]);
  for (const x of [-0.21, 0.21]) {
    for (const z of [-0.19, 0.19]) {
      part(chair, new THREE.BoxGeometry(0.07, seatY, 0.07), mid, [x, seatY / 2, z]);
    }
    // 椅背立柱
    part(chair, new THREE.BoxGeometry(0.07, 0.78, 0.07), mid, [x, seatY + 0.39, 0.23], [-0.08, 0, 0]);
  }
  // 椅背横板
  for (let i = 0; i < 3; i++) {
    part(chair, new THREE.BoxGeometry(0.46, 0.12, 0.05), light, [0, seatY + 0.4 + i * 0.17, 0.26 + i * 0.015], [-0.08, 0, 0]);
  }
  g.add(chair);

  // 台面右端的小盆栽
  const pot = new THREE.Group();
  pot.position.set(0.85, deskH + 0.05, -0.2);
  part(pot, new THREE.CylinderGeometry(0.1, 0.075, 0.16, 8), kit.mat(0xd58c6d), [0, 0.08, 0]);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    part(pot, new THREE.ConeGeometry(0.055, 0.19, 5), kit.mat(i % 2 ? LEAF_A : LEAF_B), [Math.cos(a) * 0.06, 0.23, Math.sin(a) * 0.06], [Math.sin(a) * 0.55, 0, -Math.cos(a) * 0.55]);
  }
  desk.add(pot);

  // 后左角的小木箱（收在书桌后面，不挡过道）
  const crate = new THREE.Group();
  crate.position.set(-2.05, deckTop, -1.35);
  part(crate, new THREE.BoxGeometry(0.62, 0.42, 0.46), mid, [0, 0.21, 0]);
  part(crate, new THREE.BoxGeometry(0.66, 0.06, 0.5), dark, [0, 0.44, 0]);
  part(crate, new THREE.BoxGeometry(0.66, 0.06, 0.5), dark, [0, 0.03, 0]);
  part(crate, new THREE.BoxGeometry(0.05, 0.42, 0.5), deep, [-0.26, 0.22, 0]);
  part(crate, new THREE.BoxGeometry(0.05, 0.42, 0.5), deep, [0.26, 0.22, 0]);
  g.add(crate);

  // 平台边缘小盆栽（[x, y, z, 缩放]）
  for (const [px, py, pz, s] of [[2.25, deckTop, 1.75, 0.9], [2.62, deckTop, 1.2, 0.8], [-2.2, deckTop, 1.75, 0.85], [-2.25, deckTop, -1.75, 0.8]]) {
    const p = new THREE.Group();
    p.position.set(px, py, pz);
    p.scale.setScalar(s);
    part(p, new THREE.CylinderGeometry(0.16, 0.12, 0.28, 8), kit.mat(0xd58c6d), [0, 0.14, 0]);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      part(p, new THREE.ConeGeometry(0.07, 0.36, 4), kit.mat(i % 2 ? LEAF_A : LEAF_C), [Math.cos(a) * 0.09, 0.4, Math.sin(a) * 0.09], [Math.sin(a) * 0.4, 0, -Math.cos(a) * 0.4]);
    }
    g.add(p);
  }

  // 平台左侧沙地上的小矮凳 + 两盆绿植（v6：花架左后方）
  const bench = new THREE.Group();
  bench.position.set(-3.3, 0, 0.5);
  part(bench, new THREE.BoxGeometry(1.2, 0.07, 0.42), mid, [0, 0.4, 0]);
  for (const x of [-0.48, 0.48]) {
    for (const z of [-0.14, 0.14]) part(bench, new THREE.BoxGeometry(0.07, 0.38, 0.07), light, [x, 0.19, z]);
  }
  for (const [bx, s] of [[-0.3, 0.9], [0.32, 0.75]]) {
    const p = new THREE.Group();
    p.position.set(bx, 0.435, 0);
    p.scale.setScalar(s);
    part(p, new THREE.CylinderGeometry(0.15, 0.11, 0.26, 8), kit.mat(0xd58c6d), [0, 0.13, 0]);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      part(p, new THREE.ConeGeometry(0.07, 0.36, 4), kit.mat(i % 2 ? LEAF_A : LEAF_C), [Math.cos(a) * 0.09, 0.39, Math.sin(a) * 0.09], [Math.sin(a) * 0.4, 0, -Math.cos(a) * 0.4]);
    }
    bench.add(p);
  }
  g.add(bench);

  /* ---------- 夜间灯光 ---------- */
  let night = 0;
  g.userData.time = (state = {}) => {
    night = clamp(state.night ?? 0, 0, 1);
    bulbMat.color.setRGB(1, 0.82, 0.5).multiplyScalar(0.55 + night * 1.75);
    lightA.intensity = night * 4.6;
    lightB.intensity = night * 3.4;
  };
  g.userData.animate = (t) => {
    laptopScreenMat.color.setScalar(0.88 + Math.sin(t * 2.2) * 0.08);
    lightA.intensity *= 0.97 + Math.sin(t * 7.3) * 0.03;
  };

  return g;
}

/* ============================================================ 全息投影屏 */

function makeHologramContent() {
  const canvas = document.createElement('canvas');
  canvas.width = 496;
  canvas.height = 400;
  const ctx = canvas.getContext('2d');
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  let lastKey = '';
  let lastDraw = 0;

  const avatar = (x, y, r, color, active) => {
    ctx.save();
    ctx.globalAlpha = active ? 0.95 : 0.55;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(8, 66, 92, 0.8)';
    ctx.beginPath();
    ctx.arc(x, y - r * 0.18, r * 0.34, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(x, y + r * 0.55, r * 0.62, r * 0.38, 0, Math.PI, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  };

  const draw = (status, force = false) => {
    const agents = Array.isArray(status.agents) ? status.agents.slice(0, 4) : [];
    const running = agents.filter((a) => a.state === 'running').length;
    const tasks = status.tasks ?? { doing: 0, todo: 0, done: 0 };
    const key = `${status.busy ? 1 : 0}|${agents.map((a) => `${a.state}:${a.task}`).join(',')}|${tasks.doing}:${tasks.todo}:${tasks.done}`;
    const now = performance.now();
    if (!force && key === lastKey && now - lastDraw < 900) return;
    lastKey = key;
    lastDraw = now;

    const w = 496;
    const h = 400;
    drawPanelBackground(ctx, w, h, 'rgba(182, 240, 250, 0.46)');

    // 顶部标题 + 运行灯（浅青半透明屏 + 深青字，v6 画面调的“全息光膜”）
    ctx.fillStyle = 'rgba(12, 82, 106, 0.9)';
    ctx.beginPath();
    ctx.arc(34, 34, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(10, 72, 94, 0.82)';
    ctx.font = '700 18px "Segoe UI", system-ui, sans-serif';
    ctx.fillText('AGENT STATUS', 52, 40);
    ctx.fillStyle = status.busy ? '#0e9a6e' : 'rgba(30, 90, 110, 0.5)';
    ctx.beginPath();
    ctx.arc(w - 36, 34, 8, 0, Math.PI * 2);
    ctx.fill();

    // 上半部：最多 4 个 Agent 行（头像 + 名称 + 状态 + 迷你进度条）
    for (let i = 0; i < 4; i++) {
      const x = 26;
      const y = 60 + i * 60;
      const cardW = w - 52;
      const cardH = 52;
      const agent = agents[i];
      ctx.fillStyle = agent ? 'rgba(255, 255, 255, 0.34)' : 'rgba(255, 255, 255, 0.12)';
      ctx.strokeStyle = agent?.state === 'running' ? 'rgba(10, 120, 150, 0.85)' : 'rgba(20, 100, 130, 0.3)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(x, y, cardW, cardH, 12);
      ctx.fill();
      ctx.stroke();
      if (agent) {
        const active = agent.state === 'running';
        avatar(x + 28, y + 26, 17, active ? '#1897bf' : '#6e92a5', active);
        ctx.fillStyle = active ? '#083f56' : 'rgba(20, 70, 90, 0.65)';
        ctx.font = '700 15px "Segoe UI", system-ui, sans-serif';
        ctx.fillText(String(agent.name ?? `A${i + 1}`).slice(0, 12), x + 56, y + 23);
        ctx.font = '600 12px "Segoe UI", system-ui, sans-serif';
        ctx.fillStyle = active ? '#0c7d5c' : 'rgba(30, 90, 110, 0.55)';
        ctx.fillText(active ? 'RUNNING' : 'IDLE', x + 56, y + 41);
        // 迷你进度条
        ctx.fillStyle = 'rgba(12, 80, 104, 0.18)';
        ctx.fillRect(x + 150, y + 23, cardW - 172, 7);
        ctx.fillStyle = active ? '#0f8fb8' : 'rgba(40, 110, 135, 0.45)';
        ctx.fillRect(x + 150, y + 23, (cardW - 172) * (active ? 0.62 + 0.2 * Math.sin(now / 500) : 0.25), 7);
      } else {
        ctx.strokeStyle = 'rgba(16, 90, 116, 0.35)';
        ctx.beginPath();
        ctx.arc(x + cardW / 2, y + cardH / 2, 14, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    // 下半部：任务计数柱 + 脉冲折线
    ctx.fillStyle = 'rgba(12, 80, 104, 0.2)';
    ctx.fillRect(26, 308, w - 52, 1.5);
    const counts = [tasks.doing ?? 0, tasks.todo ?? 0, tasks.done ?? 0];
    const cols = ['#0f8f86', '#0f86b4', '#e09a3c'];
    const max = Math.max(1, ...counts);
    for (let i = 0; i < 3; i++) {
      const x = 30 + i * 34;
      const bh = 8 + (counts[i] / max) * 50;
      ctx.fillStyle = 'rgba(12, 80, 104, 0.15)';
      ctx.fillRect(x, 380 - 58, 20, 58);
      ctx.fillStyle = cols[i];
      ctx.fillRect(x, 380 - bh, 20, bh);
    }
    const rx = 150;
    ctx.strokeStyle = 'rgba(8, 100, 128, 0.85)';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    for (let i = 0; i <= 44; i++) {
      const x = rx + i * ((w - rx - 30) / 44);
      const y = 346 + Math.sin(i * 0.55 + now / 650) * (status.busy ? 18 : 6) * Math.sin((i / 44) * Math.PI);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    for (let i = 0; i < 9; i++) {
      const x = rx + 4 + i * 34;
      const hbar = 6 + ((i * 17 + (tasks.doing ?? 0) * 9) % 22);
      ctx.fillStyle = i % 2 ? 'rgba(12, 110, 142, 0.52)' : 'rgba(214, 128, 48, 0.62)';
      ctx.fillRect(x, 386 - hbar, 12, hbar);
    }
    texture.needsUpdate = true;
  };

  return { canvas, ctx, texture, draw };
}

/* ---------- v0.10 GLB 叠加层：底座在 hologram.glb，这里补全息屏 / 光晕 / 扫描线 / 光束 / 点光 ---------- */
function buildHologramOverlay(g, ctx, model) {
  const status = ctx.status ?? {};
  const root = new THREE.Group();
  g.add(root);
  let emitterMat = null;
  model.traverse((c) => {
    if (!c.isMesh) return;
    const ms = Array.isArray(c.material) ? c.material : [c.material];
    for (const m of ms) if (m && m.name === 'Holo_Emitter') emitterMat = m;
  });

  // 光晕背板（半透明屏）
  const screenGroup = new THREE.Group();
  screenGroup.position.set(0, 1.1, 0);
  screenGroup.rotation.x = 0.06;
  root.add(screenGroup);

  const gl = ctx.status ? status : {};
  const content = makeHologramContent();
  content.draw(gl, true);
  const screenMat = new THREE.MeshBasicMaterial({
    map: content.texture,
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
  const screenW = 1.7;
  const screenH = 1.37;
  const screen = part(screenGroup, new THREE.PlaneGeometry(screenW, screenH), screenMat, [0, 0, 0]);
  screen.renderOrder = 8;
  screen.userData.noCast = true;
  screen.userData.noReceive = true;

  // 外发光（浅青白光膜）
  const glowMat = new THREE.MeshBasicMaterial({
    color: 0xa8f2ff,
    transparent: true,
    opacity: 0.2,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
  const glow = part(screenGroup, new THREE.PlaneGeometry(screenW + 0.5, screenH + 0.4), glowMat, [0, 0, -0.02]);
  glow.renderOrder = 7;
  glow.userData.noCast = true;

  // 扫描线
  const scanMat = new THREE.MeshBasicMaterial({
    color: 0xbff7ff,
    transparent: true,
    opacity: 0.26,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
  const scan = part(screenGroup, new THREE.PlaneGeometry(screenW * 0.92, 0.035), scanMat, [0, 0, 0.03]);
  scan.userData.noCast = true;

  // 底部投射光锥（从底座到屏幕下沿）
  const beamMat = new THREE.MeshBasicMaterial({
    color: 0x9fefff,
    transparent: true,
    opacity: 0.16,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
  const beamGeo = new THREE.CylinderGeometry(0.2, 0.74, 0.4, 24, 1, true);
  const beam = part(root, beamGeo, beamMat, [0, 0.4, 0]);
  beam.userData.noCast = true;
  beam.userData.noReceive = true;
  beam.renderOrder = 6;

  // 细光线框
  const frameMat = new THREE.LineBasicMaterial({ color: 0xbdf4ff, transparent: true, opacity: 0.5, toneMapped: false });
  const gx = screenW / 2;
  const gy = screenH / 2;
  const frameGeo = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(-gx, gy, 0.04), new THREE.Vector3(gx, gy, 0.04),
    new THREE.Vector3(gx, -gy, 0.04), new THREE.Vector3(-gx, -gy, 0.04),
    new THREE.Vector3(-gx, gy, 0.04),
  ]);
  const frame = new THREE.Line(frameGeo, frameMat);
  screenGroup.add(frame);

  const glowLight = new THREE.PointLight(0x6edcff, 2.2, 6.5, 2);
  glowLight.position.set(0, 1.1, 0.35);
  root.add(glowLight);

  let night = 0;
  g.userData.time = (state = {}) => {
    night = clamp(state.night ?? 0, 0, 1);
    screenMat.opacity = 0.95 + night * 0.05;
    glowMat.opacity = 0.09 + night * 0.14;
    beamMat.opacity = 0.08 + night * 0.11;
    glowLight.intensity = 1.8 + night * 2.6;
  };

  g.userData.animate = (t) => {
    content.draw(status);
    screenGroup.position.y = 1.1 + Math.sin(t * 1.35) * 0.02;
    sceneScan(scan, t, gy);
    if (emitterMat) emitterMat.emissiveIntensity = 1.1 + Math.sin(t * 3.1) * 0.22;
    glowLight.intensity = (1.8 + night * 2.6) * (0.94 + Math.sin(t * 2.7) * 0.06);
  };
  g.userData.hologram = { screen, screenMat, draw: () => content.draw(status, true) };
}

export function hologram(_def, kit, ctx = {}) {
  const hologramModel = instantiateIslandModel('hologram');
  if (hologramModel) {
    const gg = new THREE.Group();
    gg.add(hologramModel);
    buildHologramOverlay(gg, ctx, hologramModel);
    return gg;
  }
  const g = new THREE.Group();
  const status = ctx.status ?? {};
  const root = new THREE.Group();
  g.add(root);

  // 投影底座（放在桌旁平台/桌面）
  const white = kit.mat(0xeef2f5, { roughness: 0.4, metalness: 0.15 });
  const slate = kit.mat(0x45525f, { roughness: 0.5, metalness: 0.35 });
  part(root, new THREE.BoxGeometry(0.88, 0.14, 0.62), white, [0, 0.07, 0]);
  part(root, new THREE.BoxGeometry(0.76, 0.06, 0.52), slate, [0, 0.16, 0]);
  const emitterMat = new THREE.MeshBasicMaterial({ color: 0x8feaff, transparent: true, opacity: 0.95, toneMapped: false });
  part(root, new THREE.CylinderGeometry(0.17, 0.21, 0.05, 18), emitterMat, [0, 0.22, 0]);
  part(root, new THREE.TorusGeometry(0.24, 0.025, 6, 24), emitterMat, [0, 0.2, 0], [Math.PI / 2, 0, 0]);

  // 光晕背板（半透明屏）
  const screenGroup = new THREE.Group();
  screenGroup.position.set(0, 1.1, 0);
  screenGroup.rotation.x = 0.06;
  root.add(screenGroup);

  const gl = ctx.status ? status : {};
  const content = makeHologramContent();
  content.draw(gl, true);
  const screenMat = new THREE.MeshBasicMaterial({
    map: content.texture,
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
  const screenW = 1.7;
  const screenH = 1.37;
  const screen = part(screenGroup, new THREE.PlaneGeometry(screenW, screenH), screenMat, [0, 0, 0]);
  screen.renderOrder = 8;
  screen.userData.noCast = true;
  screen.userData.noReceive = true;

  // 外发光（浅青白光膜）
  const glowMat = new THREE.MeshBasicMaterial({
    color: 0xa8f2ff,
    transparent: true,
    opacity: 0.2,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
  const glow = part(screenGroup, new THREE.PlaneGeometry(screenW + 0.5, screenH + 0.4), glowMat, [0, 0, -0.02]);
  glow.renderOrder = 7;
  glow.userData.noCast = true;

  // 扫描线
  const scanMat = new THREE.MeshBasicMaterial({
    color: 0xbff7ff,
    transparent: true,
    opacity: 0.26,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
  const scan = part(screenGroup, new THREE.PlaneGeometry(screenW * 0.92, 0.035), scanMat, [0, 0, 0.03]);
  scan.userData.noCast = true;

  // 底部投射光锥（从底座到屏幕下沿）
  const beamMat = new THREE.MeshBasicMaterial({
    color: 0x9fefff,
    transparent: true,
    opacity: 0.16,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
  const beamGeo = new THREE.CylinderGeometry(0.2, 0.74, 0.4, 24, 1, true);
  const beam = part(root, beamGeo, beamMat, [0, 0.4, 0]);
  beam.userData.noCast = true;
  beam.userData.noReceive = true;
  beam.renderOrder = 6;

  // 细光线框（让全息感更强）
  const frameMat = new THREE.LineBasicMaterial({ color: 0xbdf4ff, transparent: true, opacity: 0.5, toneMapped: false });
  const gx = screenW / 2;
  const gy = screenH / 2;
  const frameGeo = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(-gx, gy, 0.04), new THREE.Vector3(gx, gy, 0.04),
    new THREE.Vector3(gx, -gy, 0.04), new THREE.Vector3(-gx, -gy, 0.04),
    new THREE.Vector3(-gx, gy, 0.04),
  ]);
  const frame = new THREE.Line(frameGeo, frameMat);
  screenGroup.add(frame);

  const glowLight = new THREE.PointLight(0x6edcff, 2.2, 6.5, 2);
  glowLight.position.set(0, 1.1, 0.35);
  root.add(glowLight);

  let night = 0;
  g.userData.time = (state = {}) => {
    night = clamp(state.night ?? 0, 0, 1);
    screenMat.opacity = 0.95 + night * 0.05;
    glowMat.opacity = 0.09 + night * 0.14;
    beamMat.opacity = 0.08 + night * 0.11;
    glowLight.intensity = 1.8 + night * 2.6;
  };

  g.userData.animate = (t) => {
    content.draw(status);
    screenGroup.position.y = 1.1 + Math.sin(t * 1.35) * 0.02;
    sceneScan(scan, t, gy);
    emitterMat.opacity = 0.78 + Math.sin(t * 3.1) * 0.16;
    glowLight.intensity = (1.8 + night * 2.6) * (0.94 + Math.sin(t * 2.7) * 0.06);
  };
  g.userData.hologram = { screen, screenMat, draw: () => content.draw(status, true) };

  return g;
}

function sceneScan(scan, t, halfH) {
  const q = (t * 0.24) % 1;
  scan.position.y = halfH * (1 - q * 2) * 0.86;
}

/* ============================================================ 潮汐风车信息塔 */

function makeTideContent() {
  const canvas = document.createElement('canvas');
  canvas.width = 300;
  canvas.height = 220;
  const ctx = canvas.getContext('2d');
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  let lastKey = '';
  let lastDraw = 0;
  const draw = (status = {}, force = false) => {
    const agents = Array.isArray(status.agents) ? status.agents : [];
    const running = agents.filter((a) => a.state === 'running').length;
    const tasks = status.tasks ?? { doing: 0, todo: 0, done: 0 };
    const key = `${status.busy ? 1 : 0}|${running}/${agents.length}|${tasks.doing}:${tasks.todo}:${tasks.done}`;
    const now = performance.now();
    if (!force && key === lastKey && now - lastDraw < 180) return;
    lastKey = key;
    lastDraw = now;
    const w = 300;
    const h = 220;
    ctx.clearRect(0, 0, w, h);
    // 深蓝绿珐琅面板
    const bg = ctx.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#10354a');
    bg.addColorStop(1, '#0b2436');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);
    const grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, '#7af0d8');
    grad.addColorStop(0.55, '#58c9e8');
    grad.addColorStop(1, '#8ee6b4');
    ctx.strokeStyle = grad;
    ctx.lineWidth = 6;
    ctx.strokeRect(5, 5, w - 10, h - 10);

    // 顶部指示灯
    for (let i = 0; i < 4; i++) {
      ctx.fillStyle = i < Math.max(1, running) ? '#7ff3c8' : i < agents.length ? '#6fd8ef' : 'rgba(120,180,200,0.35)';
      ctx.beginPath();
      ctx.arc(28 + i * 22, 30, 6, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = 'rgba(190,245,255,0.7)';
    ctx.font = '600 13px "Segoe UI", system-ui, sans-serif';
    ctx.fillText(status.busy ? 'RUNNING' : 'IDLE', w - 78, 35);

    // 潮汐波浪线
    ctx.strokeStyle = '#8cf2dc';
    ctx.lineWidth = 3;
    ctx.beginPath();
    for (let i = 0; i <= 40; i++) {
      const x = 18 + (i / 40) * (w - 36);
      const y = 88 + Math.sin(i * 0.55 + now / 700) * 9 + Math.sin(i * 0.21) * 5;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    // 第二条浅浪
    ctx.strokeStyle = 'rgba(120, 220, 245, 0.45)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let i = 0; i <= 40; i++) {
      const x = 18 + (i / 40) * (w - 36);
      const y = 104 + Math.sin(i * 0.4 - now / 950 + 1.2) * 7 + Math.sin(i * 0.28) * 4;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    // 底部 3 条状态柱
    const counts = [tasks.doing ?? 0, tasks.todo ?? 0, tasks.done ?? 0];
    const cols = ['#ffd47f', '#78dcf5', '#7ff3b0'];
    const max = Math.max(1, ...counts);
    for (let i = 0; i < 3; i++) {
      const x = 26 + i * 34;
      const bh = 14 + (counts[i] / max) * 42;
      ctx.fillStyle = 'rgba(120, 200, 225, 0.18)';
      ctx.fillRect(x, 190 - 58, 20, 58);
      ctx.fillStyle = cols[i];
      ctx.fillRect(x, 190 - bh, 20, bh);
    }
    // 右侧装饰：小风车/刻度
    ctx.strokeStyle = 'rgba(160, 235, 245, 0.5)';
    ctx.lineWidth = 2;
    for (let i = 0; i < 4; i++) {
      const a = now / 1800 + (i / 4) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(232, 156);
      ctx.lineTo(232 + Math.cos(a) * 30, 156 + Math.sin(a) * 30);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(232, 156, 8, 0, Math.PI * 2);
    ctx.stroke();
    texture.needsUpdate = true;
  };
  return { canvas, ctx, texture, draw };
}

/* ---------- v0.10 GLB 叠加层：塔架/风车/风铃等在 tide-station.glb，这里补 canvas 信息屏 + 旋转动画 + 浮球灯 ---------- */
function buildTideStationOverlay(g, ctx, model) {
  const status = ctx.status ?? {};
  const armY = 1.72;
  const wheel = model.getObjectByName('Tide_Wheel');
  const cupHead = model.getObjectByName('Tide_CupHead');
  const fish = model.getObjectByName('Tide_Fish');
  const vane = model.getObjectByName('Tide_Vane');
  const needle = model.getObjectByName('Tide_Needle');
  const chimePieces = [];
  for (let i = 0; i < 4; i++) {
    const piece = model.getObjectByName(`Tide_Chime${i}`);
    if (piece) chimePieces.push({ piece, phase: i * 1.3 });
  }
  let buoyCoreMat = null;
  model.traverse((c) => {
    if (!c.isMesh) return;
    const ms = Array.isArray(c.material) ? c.material : [c.material];
    for (const m of ms) if (m && m.name === 'Tide_BuoyCore') buoyCoreMat = m;
  });

  // 中段小木框信息屏（canvas 平面，贴在 GLB 木框正面）
  const content = makeTideContent();
  content.draw(status, true);
  const boardGroup = new THREE.Group();
  boardGroup.position.set(0, 1.08, 0.15);
  boardGroup.rotation.x = -0.08;
  const boardW = 0.74;
  const boardH = 0.56;
  const boardMat = new THREE.MeshBasicMaterial({ map: content.texture, toneMapped: false });
  const board = part(boardGroup, new THREE.PlaneGeometry(boardW - 0.06, boardH - 0.06), boardMat, [0, 0, 0.012]);
  board.userData.noCast = true;
  g.add(boardGroup);

  const glowLight = new THREE.PointLight(0xffc475, 0, 6.5, 2);
  glowLight.position.set(0.56, armY - 0.42, 0.2);
  g.add(glowLight);

  let night = 0;
  g.userData.time = (state = {}) => {
    night = clamp(state.night ?? 0, 0, 1);
    if (buoyCoreMat) buoyCoreMat.emissiveIntensity = 0.85 + night * 1.45;
    glowLight.intensity = night * 3.2;
  };

  // v0.13：风车 / 风速杯 / 风铃改为由共享风场驱动（风大转得快、风铃摆得欢）
  let windPhase = 0;
  let lastT = null;
  g.userData.animate = (t, dt) => {
    const d = Number.isFinite(dt) ? Math.min(0.1, Math.max(0, dt)) : lastT == null ? 0 : Math.min(0.1, Math.max(0, t - lastT));
    lastT = t;
    const w = islandWind.sample(t);
    const windK = 0.38 + w.speed * 1.35;
    content.draw(status);
    const busy = status.busy !== false;
    windPhase += d * (busy ? 1.55 : 0.55) * windK;
    if (wheel) wheel.rotation.z = windPhase;
    if (cupHead) cupHead.rotation.y = windPhase * 1.35;
    if (fish) fish.rotation.y = Math.sin(t * 0.55) * 0.5 + 0.2;
    if (vane) vane.rotation.y = Math.sin(t * 0.3) * 0.34 + Math.sin(w.dir * 2.0) * 0.16;
    if (needle) needle.rotation.z = Math.sin(t * 0.7) * 0.55;
    const chimeAmp = 0.1 + w.speed * 0.19;
    for (const p of chimePieces) {
      p.piece.rotation.z = Math.sin(t * 2.2 + p.phase) * chimeAmp + Math.sin(t * 5.1 + p.phase * 1.7) * 0.035 * w.speed;
      p.piece.rotation.x = Math.sin(t * 1.7 + p.phase * 0.7) * (chimeAmp * 0.7) + Math.cos(t * 4.3 + p.phase) * 0.025 * w.speed;
    }
    glowLight.intensity = night * 3.2 * (0.92 + Math.sin(t * 4.1) * 0.08);
  };
}

export function tideStation(_def, kit, ctx = {}) {
  const tideModel = instantiateIslandModel('tide-station');
  if (tideModel) {
    const gg = new THREE.Group();
    gg.add(tideModel);
    buildTideStationOverlay(gg, ctx, tideModel);
    return gg;
  }
  const g = new THREE.Group();
  const status = ctx.status ?? {};
  const light = kit.mat(WOOD_LIGHT, { roughness: 0.86 });
  const mid = kit.mat(WOOD_MID, { roughness: 0.88 });
  const dark = kit.mat(WOOD_DARK, { roughness: 0.9 });
  const brass = kit.mat(0xc9a35b, { roughness: 0.42, metalness: 0.5 });
  const brassDark = kit.mat(0x9e7a3f, { roughness: 0.48, metalness: 0.45 });
  const ropeMat = kit.mat(ROPE, { roughness: 0.95 });
  const enamel = kit.mat(0x2f8997, { roughness: 0.38, metalness: 0.18 });

  /* ---------- 三脚镂空塔架（三根细木杆在顶部用麻绳绑住） ---------- */
  const H = 2.75;
  const legAngle = (i) => (i / 3) * Math.PI * 2 + Math.PI / 6;
  const topR = 0.22;
  const baseR = 0.66;
  for (let i = 0; i < 3; i++) {
    const a = legAngle(i);
    const bx = Math.cos(a) * baseR;
    const bz = Math.sin(a) * baseR;
    const tx = Math.cos(a) * topR;
    const tz = Math.sin(a) * topR;
    const from = new THREE.Vector3(bx, 0, bz);
    const to = new THREE.Vector3(tx, H, tz);
    const dir = to.clone().sub(from);
    const len = dir.length();
    const pole = part(g, new THREE.CylinderGeometry(0.055, 0.075, len, 6), i % 2 ? light : mid, [0, 0, 0]);
    pole.position.copy(from).addScaledVector(dir, 0.5);
    pole.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
  }
  // 底部交叉木脚（打开、不封闭）
  for (let i = 0; i < 3; i++) {
    const a = legAngle(i);
    const next = legAngle((i + 1) % 3);
    part(
      g,
      new THREE.BoxGeometry(1.04, 0.055, 0.065),
      dark,
      [Math.cos((a + next) / 2 + Math.PI / 6) * 0.38, 0.2, Math.sin((a + next) / 2 + Math.PI / 6) * 0.38],
      [0, -(a + next) / 2, 0.22],
    );
  }
  // 麻绳绑扎（顶部 + 中段）
  for (const y of [2.45, 2.55, 2.2]) {
    part(g, new THREE.TorusGeometry(y > 2.5 ? 0.2 : 0.32, 0.032, 5, 14), ropeMat, [0, y, 0], [Math.PI / 2, 0, 0]);
  }

  /* ---------- 顶部六叶木风车（外框固定朝向镜头，转子绕自身 Z 轴旋转） ---------- */
  const wheelMount = new THREE.Group();
  wheelMount.position.set(0, H + 0.18, 0);
  wheelMount.rotation.y = 0.32;
  const wheel = new THREE.Group();
  wheelMount.add(wheel);
  const hub = part(wheel, new THREE.CylinderGeometry(0.09, 0.09, 0.2, 8), brass, [0, 0, 0], [0, 0, Math.PI / 2]);
  for (let i = 0; i < 6; i++) {
    const blade = new THREE.Group();
    blade.rotation.z = (i / 6) * Math.PI * 2;
    // 六片细长木叶：主叶片 + 镂空横档 + 叶尖小方块（v6 是六叶风车）
    part(blade, new THREE.BoxGeometry(0.74, 0.12, 0.035), i % 2 ? light : mid, [0.43, 0, 0]);
    part(blade, new THREE.BoxGeometry(0.62, 0.032, 0.05), dark, [0.4, 0.052, 0]);
    part(blade, new THREE.BoxGeometry(0.62, 0.032, 0.05), dark, [0.4, -0.052, 0]);
    part(blade, new THREE.BoxGeometry(0.24, 0.08, 0.05), dark, [0.74, 0, 0]);
    part(blade, new THREE.BoxGeometry(0.05, 0.14, 0.04), dark, [0.12, 0, 0]);
    wheel.add(blade);
  }
  g.add(wheelMount);
  // 顶部黄铜小鱼风向标
  const vane = new THREE.Group();
  vane.position.set(0, H + 0.72, 0);
  part(vane, new THREE.CylinderGeometry(0.025, 0.025, 0.75, 6), brassDark, [0, 0.2, 0]);
  const fish = new THREE.Group();
  fish.position.set(0.12, 0.48, 0);
  part(fish, new THREE.SphereGeometry(0.13, 8, 5), brass, [0, 0, 0], [0, 0, 0], [1.55, 0.72, 0.55]);
  part(fish, new THREE.ConeGeometry(0.11, 0.21, 4), brass, [-0.23, 0, 0], [0, 0, Math.PI / 2], [1, 1, 0.45]);
  part(fish, new THREE.ConeGeometry(0.05, 0.12, 4), brass, [0, 0.11, 0], [0, 0, 0], [0.6, 1, 0.4]);
  vane.add(fish);
  part(vane, new THREE.TorusGeometry(0.06, 0.018, 5, 12), brassDark, [0, 0.5, 0], [0, Math.PI / 2, 0]);
  g.add(vane);

  /* ---------- 横杆挂件：罗盘表盘 / 风速杯 / 玻璃浮球灯 / 贝壳风铃 ---------- */
  const armY = 1.72;
  part(g, new THREE.BoxGeometry(1.62, 0.08, 0.08), mid, [0, armY, 0]);
  // 斜撑
  part(g, new THREE.BoxGeometry(0.62, 0.045, 0.05), dark, [0.36, armY - 0.24, 0], [0, 0, 0.75]);
  part(g, new THREE.BoxGeometry(0.62, 0.045, 0.05), dark, [-0.36, armY - 0.24, 0], [0, 0, -0.75]);

  // 左侧：蓝绿珐琅航海罗盘表盘
  const compass = new THREE.Group();
  compass.position.set(-0.66, armY - 0.38, 0.03);
  part(compass, new THREE.CylinderGeometry(0.24, 0.24, 0.07, 20), enamel, [0, 0, 0], [Math.PI / 2, 0, 0]);
  part(compass, new THREE.TorusGeometry(0.245, 0.03, 6, 24), brass, [0, 0, 0.03]);
  // 表盘刻度（用浅色小方块沿圆周）
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    part(compass, new THREE.BoxGeometry(0.024, 0.06, 0.02), kit.mat(0xf3f0dc), [Math.cos(a) * 0.17, Math.sin(a) * 0.17, 0.055], [0, 0, a + Math.PI / 2]);
  }
  const needle = new THREE.Group();
  needle.position.set(0, 0, 0.075);
  part(needle, new THREE.ConeGeometry(0.035, 0.15, 4), kit.mat(0xe36f5c), [0, 0.06, 0], [0, 0, 0], [1, 1, 0.3]);
  part(needle, new THREE.ConeGeometry(0.035, 0.15, 4), kit.mat(0xf5f0df), [0, -0.06, 0], [0, 0, Math.PI], [1, 1, 0.3]);
  compass.add(needle);
  part(compass, new THREE.SphereGeometry(0.035, 6, 5), brass, [0, 0, 0.085]);
  part(g, new THREE.CylinderGeometry(0.018, 0.018, 0.22, 5), ropeMat, [-0.66, armY - 0.13, 0.02]);
  g.add(compass);

  // 中间：黄铜风速杯（三只小碗绕轴旋转）
  const cups = new THREE.Group();
  cups.position.set(-0.08, armY - 0.16, 0.02);
  part(cups, new THREE.CylinderGeometry(0.02, 0.02, 0.3, 5), brassDark, [0, 0, 0]);
  const cupHead = new THREE.Group();
  cupHead.position.set(0, -0.15, 0);
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    part(cupHead, new THREE.BoxGeometry(0.22, 0.018, 0.018), brassDark, [Math.cos(a) * 0.11, 0, Math.sin(a) * 0.11], [0, -a, 0]);
    part(cupHead, new THREE.SphereGeometry(0.06, 7, 5, 0, Math.PI * 2, 0, Math.PI / 2), brass, [Math.cos(a) * 0.22, 0.0, Math.sin(a) * 0.22], [Math.PI, a, 0]);
  }
  cups.add(cupHead);
  g.add(cups);

  // 右侧：玻璃浮球灯（黄铜网罩 + 暖色灯芯）
  const buoy = new THREE.Group();
  buoy.position.set(0.56, armY - 0.42, 0.02);
  part(g, new THREE.CylinderGeometry(0.016, 0.016, 0.3, 5), ropeMat, [0.56, armY - 0.15, 0.02]);
  const glassMat = new THREE.MeshStandardMaterial({ color: 0xd9f2ee, transparent: true, opacity: 0.45, roughness: 0.12, metalness: 0.05 });
  const buoyGlass = new THREE.Mesh(new THREE.SphereGeometry(0.18, 10, 8), glassMat);
  buoyGlass.position.set(0, 0, 0);
  buoy.add(buoyGlass);
  const buoyCoreMat = new THREE.MeshBasicMaterial({ color: 0xffdd9a, toneMapped: false });
  const core = part(buoy, new THREE.SphereGeometry(0.075, 7, 5), buoyCoreMat, [0, 0, 0]);
  // 网罩
  for (let i = 0; i < 3; i++) {
    part(buoy, new THREE.TorusGeometry(0.19, 0.012, 4, 16), brass, [0, 0, 0], [0, (i / 3) * Math.PI, 0]);
  }
  part(buoy, new THREE.CylinderGeometry(0.04, 0.05, 0.06, 8), brassDark, [0, 0.2, 0]);
  g.add(buoy);

  // 下方：贝壳风铃（4 串小贝壳 + 细绳）
  const chime = new THREE.Group();
  chime.position.set(0.16, armY, 0.01);
  const shellMatA = kit.mat(0xfff0e0, { roughness: 0.65 });
  const shellMatB = kit.mat(0xf7cdb9, { roughness: 0.65 });
  const shellMatC = kit.mat(0xbfe6dd, { roughness: 0.65 });
  const chimePieces = [];
  for (let i = 0; i < 4; i++) {
    const x = -0.16 + i * 0.11;
    const len = 0.25 + (i % 2) * 0.08;
    part(chime, new THREE.CylinderGeometry(0.006, 0.006, len, 4), ropeMat, [x, -len / 2, 0]);
    const piece = new THREE.Group();
    piece.position.set(x, -len, 0);
    part(piece, new THREE.ConeGeometry(0.055, 0.15, 5), [shellMatA, shellMatB, shellMatC][i % 3], [0, -0.06, 0], [Math.PI, 0, 0], [1, 1, 0.5]);
    chime.add(piece);
    chimePieces.push({ piece, phase: i * 1.3 });
  }
  g.add(chime);

  /* ---------- 中段小木框信息牌（运行状态） ---------- */
  const content = makeTideContent();
  content.draw(status, true);
  const boardGroup = new THREE.Group();
  boardGroup.position.set(0, 1.08, 0.15);
  boardGroup.rotation.x = -0.08;
  const boardW = 0.74;
  const boardH = 0.56;
  for (const s of [-1, 1]) {
    part(boardGroup, new THREE.BoxGeometry(0.05, boardH + 0.1, 0.055), mid, [s * (boardW / 2 + 0.018), 0, 0]);
    part(boardGroup, new THREE.BoxGeometry(boardW + 0.1, 0.05, 0.055), dark, [0, s * (boardH / 2 + 0.018), 0]);
  }
  part(boardGroup, new THREE.BoxGeometry(boardW, boardH, 0.035), kit.mat(0x123a4e, { roughness: 0.6 }), [0, 0, -0.02]);
  const boardMat = new THREE.MeshBasicMaterial({ map: content.texture, toneMapped: false });
  const board = part(boardGroup, new THREE.PlaneGeometry(boardW - 0.06, boardH - 0.06), boardMat, [0, 0, 0.012]);
  board.userData.noCast = true;
  g.add(boardGroup);
  // 小木框挂绳
  part(g, new THREE.CylinderGeometry(0.013, 0.013, 0.46, 5), ropeMat, [-0.23, 1.5, 0.12], [0, 0, -0.32]);
  part(g, new THREE.CylinderGeometry(0.013, 0.013, 0.46, 5), ropeMat, [0.23, 1.5, 0.12], [0, 0, 0.32]);

  /* ---------- 底部小装饰：多肉 / 贝壳 / 小石头（镂空不封闭） ---------- */
  for (const [x, z, s] of [[0.75, 0.5, 0.95], [-0.72, 0.48, 0.8]]) {
    const pot = new THREE.Group();
    pot.position.set(x, 0.02, z);
    pot.scale.setScalar(s);
    part(pot, new THREE.CylinderGeometry(0.15, 0.11, 0.24, 8), kit.mat(0xe6d2b0), [0, 0.12, 0]);
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      part(pot, new THREE.ConeGeometry(0.06, 0.24, 4), kit.mat(i % 2 ? LEAF_A : LEAF_B), [Math.cos(a) * 0.08, 0.31, Math.sin(a) * 0.08], [Math.sin(a) * 0.55, 0, -Math.cos(a) * 0.55]);
    }
    g.add(pot);
  }
  for (const [x, z] of [[0.3, 0.68], [-0.25, 0.72], [0.55, 0.62]]) {
    part(g, new THREE.SphereGeometry(0.1, 6, 4), kit.mat(0xffe4d6, { roughness: 0.7 }), [x, 0.06, z], [0.3, rnd() * 3, 0], [1.2, 0.5, 0.9]);
  }

  const glowLight = new THREE.PointLight(0xffc475, 0, 6.5, 2);
  glowLight.position.set(0.56, armY - 0.42, 0.2);
  g.add(glowLight);

  let night = 0;
  g.userData.time = (state = {}) => {
    night = clamp(state.night ?? 0, 0, 1);
    buoyCoreMat.color.setRGB(1, 0.82, 0.52).multiplyScalar(0.5 + night * 1.9);
    glowLight.intensity = night * 3.2;
  };

  let windPhase = 0;
  let lastT = null;
  g.userData.animate = (t, dt) => {
    const d = Number.isFinite(dt) ? Math.min(0.1, Math.max(0, dt)) : lastT == null ? 0 : Math.min(0.1, Math.max(0, t - lastT));
    lastT = t;
    const w = islandWind.sample(t);
    const windK = 0.38 + w.speed * 1.35;
    content.draw(status);
    const busy = status.busy !== false;
    windPhase += d * (busy ? 1.55 : 0.55) * windK;
    wheel.rotation.z = windPhase;
    cupHead.rotation.y = windPhase * 1.35;
    fish.rotation.y = Math.sin(t * 0.55) * 0.5 + 0.2;
    vane.rotation.y = Math.sin(t * 0.3) * 0.34 + Math.sin(w.dir * 2.0) * 0.16;
    needle.rotation.z = Math.sin(t * 0.7) * 0.55;
    const chimeAmp = 0.1 + w.speed * 0.19;
    for (const p of chimePieces) {
      p.piece.rotation.z = Math.sin(t * 2.2 + p.phase) * chimeAmp + Math.sin(t * 5.1 + p.phase * 1.7) * 0.035 * w.speed;
      p.piece.rotation.x = Math.sin(t * 1.7 + p.phase * 0.7) * (chimeAmp * 0.7) + Math.cos(t * 4.3 + p.phase) * 0.025 * w.speed;
    }
    glowLight.intensity = night * 3.2 * (0.92 + Math.sin(t * 4.1) * 0.08);
  };

  return g;
}