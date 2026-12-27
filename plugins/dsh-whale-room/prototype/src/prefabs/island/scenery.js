/**
 * 晴海无人小岛 · 远景与偶发事件（B″ 机位）
 * 云朵、远山剪影、海鸥群（偶发）、帆船（横渡）、鲸鱼喷水（偶发；运行中时更勤快）、跃鱼。
 * 所有坐标都是按 B″ 机位（C=[16.45,3.0,26.09] / T=[7.34,1.15,13.67]）反解出来的屏幕落点。
 */

import * as THREE from 'three';
import { part, clamp } from '../kit.js';
import { ISLAND, heightAt, islandDist, poolDist } from './terrain.js';
import { getIslandTexture } from './assets.js';
import { createHeadlands } from './headlands.js';
import { islandWind } from './wind.js';

const smooth = (t) => t * t * (3 - 2 * t);
const clamp01 = (v) => Math.min(1, Math.max(0, v));

/* ------------------------------------------------------------ 云 */

function makeCloud(kit, scale = 1) {
  const g = new THREE.Group();
  // 纯白不受光的云团：干净、松软，不会出现灰块阴面
  // toneMapped:false —— 绕过 ACES 色调映射，否则纯白会被压成灰白
  const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, fog: true, toneMapped: false });
  const shade = new THREE.MeshBasicMaterial({ color: 0xf3f9fd, fog: true, toneMapped: false });
  const puffs = [
    [0, 0, 0, 5.2, 1.7, 3.2],
    [-3.6, 0.35, 0.4, 3.6, 1.4, 2.6],
    [3.9, 0.2, -0.2, 3.9, 1.5, 2.7],
    [-1.4, 1.0, -0.5, 2.8, 1.25, 2.0],
    [2.0, 1.1, 0.3, 2.6, 1.1, 1.8],
    [6.2, -0.3, 0.3, 2.8, 1.0, 1.9],
    [-6.0, -0.4, 0.1, 2.4, 0.9, 1.7],
  ];
  for (let i = 0; i < puffs.length; i++) {
    const [x, y, z, sx, sy, sz] = puffs[i];
    part(g, new THREE.SphereGeometry(1, 8, 6), i < 4 ? mat : shade, [x, y, z], [0, 0, 0], [sx, sy, sz]);
  }
  g.scale.setScalar(scale);
  g.userData.noCast = true;
  g.userData.noReceive = true;
  return g;
}

/* ------------------------------------------------------------ 海鸥 */

function makeGull(kit) {
  const g = new THREE.Group();
  // 不受光纯白/浅灰，避免从下方看时海鸥被背光压成灰块
  const white = new THREE.MeshBasicMaterial({ color: 0xffffff, fog: true });
  const gray = new THREE.MeshBasicMaterial({ color: 0xaec4d4, fog: true });
  // v0.12：流线水滴形身体 + 后掠渐尖的双翼（带深色翼尖），远看不再是白纸片
  const wingMat = new THREE.MeshBasicMaterial({ color: 0xd7e4ec, fog: true, side: THREE.DoubleSide });
  const tipMat = new THREE.MeshBasicMaterial({ color: 0x5d7284, fog: true, side: THREE.DoubleSide });
  part(g, new THREE.SphereGeometry(0.42, 8, 6), white, [0.06, 0, 0], [0, 0, 0], [1.9, 0.52, 0.5]);
  part(g, new THREE.ConeGeometry(0.1, 0.32, 5), kit.mat(0xf5b041), [0.92, -0.01, 0], [0, 0, -Math.PI / 2]);
  // 尾羽小三角
  part(g, new THREE.ConeGeometry(0.2, 0.38, 3), gray, [-0.78, 0, 0], [0, 0, Math.PI / 2], [1, 0.32, 0.3]);
  const makeWing = (side) => {
    const s = new THREE.Shape();
    s.moveTo(0.42, 0);
    s.quadraticCurveTo(0.32, side * 0.78, -0.16, side * 1.5);
    s.quadraticCurveTo(-0.34, side * 0.86, -0.4, 0);
    s.closePath();
    const geo = new THREE.ShapeGeometry(s, 8);
    geo.rotateX(Math.PI / 2);
    const gWing = new THREE.Group();
    const m = new THREE.Mesh(geo, wingMat);
    m.userData.noCast = true;
    gWing.add(m);
    // 深色翼尖：在后掠翼梢再叠一小片
    const tipS = new THREE.Shape();
    tipS.moveTo(-0.02, side * 1.06);
    tipS.quadraticCurveTo(0.1, side * 1.3, -0.16, side * 1.5);
    tipS.quadraticCurveTo(-0.26, side * 1.26, -0.24, side * 1.04);
    tipS.closePath();
    const tipGeo = new THREE.ShapeGeometry(tipS, 4);
    tipGeo.rotateX(Math.PI / 2);
    const tm = new THREE.Mesh(tipGeo, tipMat);
    tm.position.y = 0.01;
    tm.userData.noCast = true;
    gWing.add(tm);
    return gWing;
  };
  const wingL = makeWing(-1);
  wingL.position.set(0.02, 0.06, -0.05);
  const wingR = makeWing(1);
  wingR.position.set(0.02, 0.06, 0.05);
  g.add(wingL, wingR);
  g.userData.wings = [wingL, wingR];
  g.scale.setScalar(1.0);
  return g;
}

/* ------------------------------------------------------------ v0.13 访客与生态模型 */

// 海豚：流线身体 + 背鳍/胸鳍 + 会摆动的尾鳍（约 2.6m 长，远海看轮廓清晰）
function makeDolphin(kit) {
  const g = new THREE.Group();
  const body = kit.mat(0x5e8399, { roughness: 0.42, metalness: 0.06 });
  const belly = kit.mat(0xdfeaee, { roughness: 0.5 });
  const fin = kit.mat(0x48697f, { roughness: 0.46 });
  part(g, new THREE.SphereGeometry(1, 10, 8), body, [0.1, 0, 0], [0, 0, 0], [2.0, 0.72, 0.78]);
  part(g, new THREE.SphereGeometry(0.9, 8, 6), belly, [0.14, -0.22, 0], [0, 0, 0], [1.5, 0.4, 0.64]);
  part(g, new THREE.ConeGeometry(0.34, 1.05, 7), body, [2.12, -0.04, 0], [0, 0, -Math.PI / 2], [0.92, 1, 0.85]);
  part(g, new THREE.ConeGeometry(0.32, 0.72, 5), fin, [0.02, 0.62, 0], [0, 0, 0.36], [0.5, 1, 1]);
  part(g, new THREE.ConeGeometry(0.22, 0.72, 5), fin, [0.95, -0.24, 0.6], [0, 0, -0.25], [0.55, 1, 1]);
  part(g, new THREE.ConeGeometry(0.22, 0.72, 5), fin, [0.95, -0.24, -0.6], [0, 0, -0.25], [0.55, 1, 1]);
  const tail = new THREE.Group();
  tail.position.set(-1.76, 0, 0);
  part(tail, new THREE.CylinderGeometry(0.12, 0.36, 0.75, 6), body, [-0.26, 0, 0], [0, 0, Math.PI / 2]);
  part(tail, new THREE.ConeGeometry(0.42, 0.92, 4), fin, [-0.58, 0, 0.35], [Math.PI / 2, 0, 0], [0.95, 1, 0.24]);
  part(tail, new THREE.ConeGeometry(0.42, 0.92, 4), fin, [-0.58, 0, -0.35], [-Math.PI / 2, 0, 0], [0.95, 1, 0.24]);
  g.add(tail);
  g.userData.tail = tail;
  g.scale.setScalar(0.68);
  return g;
}

// 过路鱼群单鱼（深蓝背 + 银腹 + 背鳍 + 摆尾）
function makeSchoolFish(kit, color = 0x4c8aa3) {
  const g = new THREE.Group();
  const back = kit.mat(color, { roughness: 0.4, metalness: 0.12 });
  const silver = kit.mat(0xd8e8ee, { roughness: 0.35, metalness: 0.1 });
  const fin = kit.mat(0x35657b, { roughness: 0.5 });
  part(g, new THREE.SphereGeometry(0.34, 8, 6), back, [0, 0, 0], [0, 0, 0], [1.85, 0.62, 0.5]);
  part(g, new THREE.SphereGeometry(0.3, 7, 5), silver, [0.02, -0.06, 0], [0, 0, 0], [1.65, 0.42, 0.46]);
  part(g, new THREE.ConeGeometry(0.16, 0.3, 4), fin, [0.02, 0.27, 0], [0, 0, 0.4], [0.5, 1, 1]);
  const tail = new THREE.Group();
  tail.position.set(-0.58, 0, 0);
  part(tail, new THREE.ConeGeometry(0.24, 0.46, 4), fin, [-0.2, 0, 0], [Math.PI / 2, 0, 0], [1, 1, 0.26]);
  g.add(tail);
  g.userData.tail = tail;
  g.scale.setScalar(1.28);
  return g;
}

// 停栖海鸥：收拢的灰翅 + 白身 + 橙嘴橙腿
function makePerchedGull(kit) {
  const g = new THREE.Group();
  const white = kit.mat(0xfbfbf6, { roughness: 0.75 });
  const gray = kit.mat(0xb6c7d4, { roughness: 0.78 });
  const dark = kit.mat(0x5e7385, { roughness: 0.75 });
  const orange = kit.mat(0xf2a53c, { roughness: 0.6 });
  part(g, new THREE.SphereGeometry(0.22, 8, 6), white, [0, 0.34, 0], [0, 0, 0], [1.7, 0.9, 0.85]);
  const head = new THREE.Group();
  head.position.set(0.24, 0.46, 0);
  part(head, new THREE.SphereGeometry(0.13, 8, 6), white, [0, 0, 0]);
  part(head, new THREE.ConeGeometry(0.04, 0.16, 5), orange, [0.16, -0.02, 0], [0, 0, -Math.PI / 2]);
  part(head, new THREE.SphereGeometry(0.022, 5, 4), dark, [0.07, 0.04, 0.1]);
  part(head, new THREE.SphereGeometry(0.022, 5, 4), dark, [0.07, 0.04, -0.1]);
  g.add(head);
  part(g, new THREE.SphereGeometry(0.2, 7, 5), gray, [-0.04, 0.37, 0.15], [0, 0, 0], [1.1, 0.55, 0.4]);
  part(g, new THREE.SphereGeometry(0.2, 7, 5), gray, [-0.04, 0.37, -0.15], [0, 0, 0], [1.1, 0.55, 0.4]);
  part(g, new THREE.ConeGeometry(0.12, 0.34, 4), dark, [-0.38, 0.33, 0], [0, 0, Math.PI / 2], [1, 0.35, 0.9]);
  part(g, new THREE.CylinderGeometry(0.012, 0.014, 0.18, 5), orange, [0.02, 0.1, 0.08]);
  part(g, new THREE.CylinderGeometry(0.012, 0.014, 0.18, 5), orange, [0.02, 0.1, -0.08]);
  g.userData.head = head;
  g.scale.setScalar(0.9);
  return g;
}

// 彩色小鸟（白天在棕榈/花架/沙滩间跳来跳去，偶尔短飞换枝）
function makeSongbird(kit, color) {
  const g = new THREE.Group();
  const body = kit.mat(color, { roughness: 0.72 });
  const cream = kit.mat(0xfff3dd, { roughness: 0.78 });
  part(g, new THREE.SphereGeometry(0.16, 8, 6), body, [0, 0, 0], [0, 0, 0], [1.28, 0.95, 0.9]);
  part(g, new THREE.SphereGeometry(0.11, 7, 6), body, [0.14, 0.1, 0]);
  part(g, new THREE.ConeGeometry(0.035, 0.13, 5), kit.mat(0xf2a53c), [0.3, 0.09, 0], [0, 0, -Math.PI / 2]);
  part(g, new THREE.ConeGeometry(0.085, 0.28, 4), cream, [-0.24, 0.03, 0], [0, 0, Math.PI / 2], [1, 0.36, 0.85]);
  const wings = [];
  for (const side of [-1, 1]) {
    const pg = new THREE.Group();
    pg.position.set(-0.02, 0.07, side * 0.06);
    g.add(pg);
    part(pg, new THREE.SphereGeometry(0.15, 6, 4), body, [0, 0, side * 0.07], [0, 0, 0], [0.72, 0.24, 1.2]);
    wings.push(pg);
  }
  g.userData.wings = wings;
  g.scale.setScalar(0.72);
  return g;
}

// 蝴蝶：两片彩色小翅 + 细身，围绕花草区扑扇
function makeButterfly(kit, color) {
  const g = new THREE.Group();
  const wingMat = new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, toneMapped: false });
  const wingMat2 = new THREE.MeshBasicMaterial({ color: 0xfff1cf, side: THREE.DoubleSide, toneMapped: false });
  const wingGeo = new THREE.CircleGeometry(0.16, 8);
  wingGeo.rotateX(-Math.PI / 2);
  const wings = [];
  for (const side of [-1, 1]) {
    const pg = new THREE.Group();
    g.add(pg);
    const m = new THREE.Mesh(wingGeo, side > 0 ? wingMat : wingMat2);
    m.position.set(0.03, 0, side * 0.14);
    m.scale.set(1.15, 1, 0.85);
    m.userData.noCast = true;
    m.userData.noReceive = true;
    pg.add(m);
    wings.push(pg);
  }
  part(g, new THREE.SphereGeometry(0.035, 5, 4), kit.mat(0x4a3a32), [0, 0, 0], [0, 0, 0], [2.6, 0.8, 0.8]);
  g.userData.wings = wings;
  g.scale.setScalar(0.95);
  return g;
}

// 访客钓鱼船：暖木小木船 + 条纹凉棚 + 灯笼 + 鱼竿浮标 + 船尾水痕，会路过并在近海停靠钓鱼
function makeFishingBoat(kit) {
  const g = new THREE.Group();
  const wood = kit.mat(0xcf9a68, { roughness: 0.72 });
  const woodDark = kit.mat(0x9d6e48, { roughness: 0.78 });
  const deck = kit.mat(0xf4e3c6, { roughness: 0.8 });
  const teal = kit.mat(0x4f9698, { roughness: 0.68 });
  const cream = kit.mat(0xfff3df, { roughness: 0.8 });
  // 船壳
  part(g, new THREE.BoxGeometry(2.3, 0.42, 0.86), wood, [0, 0.14, 0]);
  part(g, new THREE.BoxGeometry(2.0, 0.18, 0.68), woodDark, [-0.04, -0.12, 0]);
  part(g, new THREE.ConeGeometry(0.43, 1.0, 6), wood, [1.58, 0.12, 0], [0, 0, -Math.PI / 2], [0.9, 1, 0.98]);
  part(g, new THREE.CylinderGeometry(0.42, 0.42, 0.48, 10, 1, false, 0, Math.PI), woodDark, [-1.16, -0.03, 0], [Math.PI / 2, 0, 0], [1, 1, 0.92]);
  part(g, new THREE.BoxGeometry(2.05, 0.08, 0.74), deck, [-0.04, 0.38, 0]);
  // 船舷压条
  part(g, new THREE.BoxGeometry(2.2, 0.07, 0.07), cream, [0.02, 0.44, 0.4]);
  part(g, new THREE.BoxGeometry(2.2, 0.07, 0.07), cream, [0.02, 0.44, -0.4]);
  // 条纹凉棚
  for (const px of [-0.62, 0.62]) {
    for (const pz of [-0.31, 0.31]) {
      part(g, new THREE.CylinderGeometry(0.03, 0.03, 1.08, 5), wood, [px, 0.92, pz]);
    }
  }
  part(g, new THREE.BoxGeometry(1.55, 0.07, 0.84), cream, [0, 1.48, 0]);
  part(g, new THREE.BoxGeometry(1.57, 0.075, 0.18), teal, [0, 1.485, 0.3]);
  part(g, new THREE.BoxGeometry(1.57, 0.075, 0.18), teal, [0, 1.485, -0.3]);
  // 乘客剪影（草帽 + 上衣）
  part(g, new THREE.CylinderGeometry(0.11, 0.16, 0.42, 7), teal, [0.12, 0.63, 0.04]);
  part(g, new THREE.SphereGeometry(0.115, 7, 6), kit.mat(0xf0c8a2, { roughness: 0.7 }), [0.12, 0.93, 0.04]);
  part(g, new THREE.ConeGeometry(0.24, 0.14, 9), kit.mat(0xe0bb7a, { roughness: 0.75 }), [0.12, 1.06, 0.04]);
  // 船头灯笼
  const glowTex = makeBoatGlowTexture();
  const glowMat = new THREE.SpriteMaterial({ map: glowTex, color: 0xffc98a, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending });
  const glow = new THREE.Sprite(glowMat);
  glow.position.set(1.18, 0.98, 0);
  glow.scale.setScalar(2.6);
  g.add(glow);
  const lanternCore = part(g, new THREE.SphereGeometry(0.075, 6, 5), new THREE.MeshBasicMaterial({ color: 0xffd18a, toneMapped: false }), [1.18, 0.92, 0]);
  part(g, new THREE.CylinderGeometry(0.016, 0.016, 0.36, 5), woodDark, [1.18, 0.68, 0]);
  // 钓鱼竿（船尾伸出）+ 垂线 + 浮标 + 咬钩涟漪
  const rod = new THREE.Group();
  rod.position.set(-0.8, 0.52, 0.24);
  rod.rotation.z = 1.02;
  part(rod, new THREE.CylinderGeometry(0.012, 0.024, 1.35, 5), woodDark, [0, 0.68, 0]);
  g.add(rod);
  const lineMat = new THREE.MeshBasicMaterial({ color: 0xf4f7f8, transparent: true, opacity: 0.45, depthWrite: false });
  part(g, new THREE.CylinderGeometry(0.008, 0.008, 1.12, 4), lineMat, [-1.9, 0.66, 0.24]);
  const bobber = part(g, new THREE.SphereGeometry(0.055, 6, 5), kit.mat(0xe7654f, { roughness: 0.5 }), [-1.9, -0.12, 0.24]);
  const rippleGeo = new THREE.RingGeometry(0.12, 0.2, 16);
  rippleGeo.rotateX(-Math.PI / 2);
  const rippleMat = kit.flat(0xffffff, { transparent: true, opacity: 0.4, depthWrite: false, side: THREE.DoubleSide });
  const ripple = new THREE.Mesh(rippleGeo, rippleMat);
  ripple.position.set(-1.9, -0.17, 0.24);
  ripple.userData.noCast = true;
  ripple.userData.noReceive = true;
  g.add(ripple);
  // 船尾水痕
  const wakeMat = new THREE.MeshBasicMaterial({ map: makeWakeTexture(), transparent: true, opacity: 0.2, depthWrite: false, toneMapped: false });
  const wake = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 0.7).rotateX(-Math.PI / 2), wakeMat);
  wake.position.set(-2.3, -0.17, 0);
  wake.userData.noCast = true;
  wake.userData.noReceive = true;
  g.add(wake);
  g.userData.rod = rod;
  g.userData.bobber = bobber;
  g.userData.ripple = ripple;
  g.userData.glowMat = glowMat;
  g.userData.lanternCore = lanternCore;
  g.userData.wake = wake;
  g.userData.wakeMat = wakeMat;
  g.userData.lineMat = lineMat;
  return g;
}

/* ------------------------------------------------------------ 帆船 */

function makeBoatGlowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,246,220,1)');
  g.addColorStop(0.22, 'rgba(255,214,140,0.85)');
  g.addColorStop(0.55, 'rgba(255,170,90,0.3)');
  g.addColorStop(1, 'rgba(255,140,70,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeWakeTexture() {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 32;
  const ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 128, 0);
  g.addColorStop(0, 'rgba(255,255,255,0)');
  g.addColorStop(0.35, 'rgba(240,252,255,0.35)');
  g.addColorStop(0.85, 'rgba(255,255,255,0.75)');
  g.addColorStop(1, 'rgba(255,255,255,0.9)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.ellipse(64, 16, 62, 7, 0, 0, Math.PI * 2);
  ctx.fill();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeFoamTexture() {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 16;
  const ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 128, 0);
  g.addColorStop(0, 'rgba(255,255,255,0)');
  g.addColorStop(0.3, 'rgba(255,255,255,0.55)');
  g.addColorStop(0.55, 'rgba(255,255,255,0.9)');
  g.addColorStop(0.8, 'rgba(255,255,255,0.48)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.ellipse(64, 8, 62, 3.2, 0, 0, Math.PI * 2);
  ctx.fill();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function sailFromPoints(mat, pts) {
  const shape = new THREE.Shape();
  shape.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) shape.lineTo(pts[i][0], pts[i][1]);
  shape.closePath();
  const geo = new THREE.ShapeGeometry(shape);
  return new THREE.Mesh(geo, mat);
}

function makeSailboat(kit) {
  const g = new THREE.Group();
  const hull = kit.mat(0xd98a63, { roughness: 0.7 });
  const hullDark = kit.mat(0xb56d50, { roughness: 0.75 });
  const deck = kit.mat(0xf6ead4, { roughness: 0.8 });
  const wood = kit.mat(0xb98a5e, { roughness: 0.78 });
  const sailMat = new THREE.MeshStandardMaterial({ color: 0xfffaf0, roughness: 0.9, side: THREE.DoubleSide, emissive: 0x2a3a55, emissiveIntensity: 0 });
  const jibMat = new THREE.MeshStandardMaterial({ color: 0xfff1dd, roughness: 0.88, side: THREE.DoubleSide, emissive: 0x2a3a55, emissiveIntensity: 0 });
  const red = kit.mat(0xe46b5a, { roughness: 0.7 });
  const dark = kit.mat(0x5a4636, { roughness: 0.82 });

  // 船身（船头朝 +x）：圆润船壳 + 深色吃水线 + 收尖船艏 + 圆尾
  part(g, new THREE.BoxGeometry(2.9, 0.5, 0.86), hull, [0, 0.12, 0]);
  part(g, new THREE.BoxGeometry(2.55, 0.22, 0.68), hullDark, [-0.05, -0.18, 0]);
  part(g, new THREE.ConeGeometry(0.44, 1.25, 6), hull, [2.12, 0.12, 0], [0, 0, -Math.PI / 2], [0.9, 1, 0.98]);
  part(g, new THREE.CylinderGeometry(0.43, 0.43, 0.5, 10, 1, false, 0, Math.PI), hullDark, [-1.52, -0.05, 0], [Math.PI / 2, 0, 0], [1, 1, 0.9]);
  part(g, new THREE.BoxGeometry(2.5, 0.1, 0.74), deck, [-0.05, 0.4, 0]);
  part(g, new THREE.BoxGeometry(2.7, 0.06, 0.9), dark, [0, 0.34, 0]);
  // 船舱 + 两侧舷窗（夜晚点亮）
  part(g, new THREE.BoxGeometry(0.86, 0.38, 0.58), deck, [-0.85, 0.62, 0]);
  part(g, new THREE.BoxGeometry(1.0, 0.07, 0.7), hull, [-0.85, 0.84, 0]);
  const windowMat = new THREE.MeshBasicMaterial({ color: 0xffc27a, transparent: true, opacity: 0.25, toneMapped: false });
  for (const sz of [0.295, -0.295]) {
    const win = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 0.14), windowMat);
    win.position.set(-0.85, 0.64, sz);
    win.rotation.y = sz > 0 ? 0 : Math.PI;
    win.userData.noCast = true;
    g.add(win);
  }
  // 栏杆（细木柱 + 扶手）
  for (const sz of [0.38, -0.38]) {
    for (const px of [-1.2, -0.35, 0.55, 1.35]) {
      part(g, new THREE.CylinderGeometry(0.022, 0.026, 0.34, 5), wood, [px, 0.6, sz]);
    }
    part(g, new THREE.CylinderGeometry(0.022, 0.022, 2.65, 5), wood, [0.08, 0.76, sz], [0, 0, Math.PI / 2]);
  }

  // 桅杆 + 横桁 + 船首斜桅
  part(g, new THREE.CylinderGeometry(0.045, 0.06, 3.6, 6), wood, [0.25, 2.15, 0]);
  part(g, new THREE.CylinderGeometry(0.035, 0.04, 2.0, 5), wood, [-0.5, 3.05, 0], [0, 0, Math.PI / 2]);
  part(g, new THREE.CylinderGeometry(0.03, 0.045, 1.1, 5), wood, [2.0, 0.92, 0], [0, 0, Math.PI / 2 - 0.3]);

  // 鼓风主帆（后缘弧线）+ 前帆：侧看是饱满的三角帆，比旧直锥更自然
  const mainSail = sailFromPoints(sailMat, [
    [0.3, 0.86],
    [0.24, 3.42],
    [-0.12, 3.02],
    [-0.52, 2.5],
    [-0.92, 1.95],
    [-1.26, 1.42],
    [-1.52, 0.98],
    [-0.6, 0.86],
  ]);
  mainSail.userData.noCast = true;
  g.add(mainSail);
  const jib = sailFromPoints(jibMat, [
    [0.38, 0.86],
    [0.32, 3.22],
    [0.78, 2.72],
    [1.22, 2.08],
    [1.62, 1.38],
    [2.08, 0.86],
  ]);
  jib.userData.noCast = true;
  g.add(jib);
  // 帆角小旗
  part(g, new THREE.ConeGeometry(0.2, 0.46, 4), red, [0.06, 3.88, 0], [0, 0, -Math.PI / 2], [0.24, 1, 1]);

  // 船灯（船尾灯 + 桅顶灯，夜晚暖光）
  const glowTex = makeBoatGlowTexture();
  const glowSprites = [];
  for (const [x, y, z, s] of [[-1.42, 0.92, 0.2, 1.15], [0.25, 3.64, 0, 0.85], [0.25, 2.3, 0.34, 0.6]]) {
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, transparent: true, opacity: 0.1, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, toneMapped: false }));
    sp.position.set(x, y, z);
    sp.scale.set(s, s, 1);
    sp.renderOrder = 6;
    g.add(sp);
    glowSprites.push(sp);
  }

  // 船尾水痕（夜间也在，只是更淡）
  const wakeMat = new THREE.MeshBasicMaterial({ map: makeWakeTexture(), transparent: true, opacity: 0.2, depthWrite: false, toneMapped: false, side: THREE.DoubleSide });
  const wakeGeo = new THREE.PlaneGeometry(4.6, 0.7);
  wakeGeo.rotateX(-Math.PI / 2);
  const wake = new THREE.Mesh(wakeGeo, wakeMat);
  wake.position.set(-3.35, 0.03, 0);
  wake.userData.noCast = true;
  wake.userData.noReceive = true;
  g.add(wake);

  g.userData.noCast = true;
  g.userData.glowSprites = glowSprites;
  g.userData.windowMat = windowMat;
  g.userData.sailMat = sailMat;
  g.userData.jibMat = jibMat;
  g.userData.wakeMat = wakeMat;
  return g;
}

/* ------------------------------------------------------------ 鲸鱼 */

function makeWhale(kit) {
  const g = new THREE.Group();
  const body = kit.mat(0x4f7288, { roughness: 0.65 });
  const belly = kit.mat(0x9fc0d2, { roughness: 0.7 });
  // 背部露出水面的圆丘
  const hump = new THREE.Group();
  part(hump, new THREE.SphereGeometry(1, 12, 8), body, [0, 0, 0], [0, 0, 0], [2.8, 1.15, 1.45]);
  part(hump, new THREE.SphereGeometry(1, 10, 6), belly, [0.2, -0.62, 0], [0, 0, 0], [2.3, 0.6, 1.2]);
  // 背鳍
  part(hump, new THREE.ConeGeometry(0.42, 0.9, 4), body, [-0.4, 1.05, 0], [0, 0, 0.35], [1, 1, 0.4]);
  g.add(hump);
  // 尾鳍
  const tail = new THREE.Group();
  part(tail, new THREE.ConeGeometry(0.5, 1.9, 4), body, [0, 0, -0.95], [-Math.PI / 2, 0, 0], [1, 1, 0.35]);
  part(tail, new THREE.ConeGeometry(0.5, 1.9, 4), body, [0, 0, 0.95], [Math.PI / 2, 0, 0], [1, 1, 0.35]);
  part(tail, new THREE.CylinderGeometry(0.35, 0.6, 1.5, 6), body, [0, -0.6, 0]);
  tail.position.set(-2.4, 0, 0);
  g.add(tail);
  // 水柱（小水珠：更粗更明显，喷得更高）
  const spoutMat = kit.flat(0xffffff, { transparent: true, opacity: 0.9 });
  const spout = [];
  for (let i = 0; i < 12; i++) {
    const b = part(g, new THREE.SphereGeometry(0.42, 6, 5), spoutMat, [0, 0, 0]);
    b.userData.noCast = true;
    b.userData.noReceive = true;
    b.visible = false;
    spout.push(b);
  }
  // 水面涟漪
  const ringGeo = new THREE.RingGeometry(0.72, 1.0, 40);
  ringGeo.rotateX(-Math.PI / 2);
  const ripple = new THREE.Mesh(ringGeo, kit.flat(0xffffff, { transparent: true, opacity: 0.5, depthWrite: false }));
  ripple.position.y = 0.06;
  ripple.userData.noCast = true;
  ripple.userData.noReceive = true;
  g.add(ripple);

  return { group: g, hump, tail, spout, ripple };
}

/* ------------------------------------------------------------ 跃鱼 */

function makeJumper(kit, color) {
  const g = new THREE.Group();
  const mat = kit.mat(color, { roughness: 0.6 });
  part(g, new THREE.SphereGeometry(0.22, 6, 5), mat, [0, 0, 0], [0, 0, 0], [0.7, 0.85, 1.5]);
  part(g, new THREE.ConeGeometry(0.16, 0.3, 4), mat, [0, 0, -0.38], [-Math.PI / 2, 0, 0]);
  g.scale.setScalar(1.3);
  g.visible = false;
  return g;
}

/* ------------------------------------------------------------ 组装 */

export function createScenery(kit, status = {}) {
  const g = new THREE.Group();
  const { waterY } = ISLAND;
  const shores = createHeadlands(waterY);
  g.add(shores.group);
  const hasSkyPanorama = !!getIslandTexture('sky');

  /* ---------- 云（B″：远处全是开阔大海。天空全景已自带云层，只有回退渐变天穹时才摆 3D 云团） ---------- */
  const clouds = [];
  const cloudMats = [];
  if (!hasSkyPanorama) {
    const cloudSpots = [
      [makeCloud(kit, 1.5), -46, 16, -87],
      [makeCloud(kit, 1.1), -16, 17, -87],
      [makeCloud(kit, 1.3), 23, 16, -87],
      [makeCloud(kit, 0.9), 55, 15, -87],
    ];
    for (const [c, x, y, z] of cloudSpots) {
      c.position.set(x, y, z);
      c.userData.homeX = x;
      clouds.push([c, x, y, z]);
      g.add(c);
      c.traverse((o) => {
        if (o.isMesh) cloudMats.push({ mat: o.material, base: o.material.color.clone() });
      });
    }
  }

  /* ---------- 海鸥群（偶发：44s 一轮，飞 24s，从右上天际斜飞到左中） ---------- */
  const GULL_PERIOD = 44;
  const GULL_TRAVEL = 24;
  const gullStart = new THREE.Vector3(26, 11.5, -22);
  const gullEnd = new THREE.Vector3(-22, 8.5, -8);
  const gullFormation = [
    [0, 0, 0], [-1.4, 0.5, 0.9], [-2.8, -0.25, 1.5], [-4.2, 0.35, 2.1], [-2.0, 1.0, 2.0],
  ];
  const gulls = gullFormation.map((off, i) => {
    const gl = makeGull(kit);
    gl.userData.offset = off;
    gl.userData.phase = i * 1.7;
    gl.visible = false;
    g.add(gl);
    return gl;
  });

  /* ---------- 常驻盘旋海鸥（v0.12：除了偶尔过境的编队，白天总有三四只在岛前上空盘旋） ---------- */
  const orbitDefs = [
    { cx: 9.5, cz: -23, rx: 13, rz: 5.2, y: 7.6, speed: 0.085, phase: 0.4, scale: 0.72 },
    { cx: 12, cz: -27, rx: 20, rz: 7.5, y: 9.6, speed: -0.062, phase: 2.2, scale: 0.58 },
    { cx: 3.5, cz: -19, rx: 8.5, rz: 4.2, y: 6.8, speed: 0.115, phase: 4.0, scale: 0.5 },
    { cx: 15, cz: -30, rx: 16, rz: 6, y: 10.4, speed: 0.07, phase: 5.4, scale: 0.54 },
  ];
  const orbitGulls = orbitDefs.map((d, i) => {
    const gl = makeGull(kit);
    gl.scale.setScalar(d.scale);
    gl.userData.def = d;
    gl.userData.phase = i * 1.9;
    gl.visible = false;
    g.add(gl);
    return gl;
  });

  /* ---------- 远海碎浪白沫（v0.12：给中远景海面一点流动的呼吸感） ---------- */
  const crestTex = makeFoamTexture();
  const crestDefs = [
    [3.2, -4.2, 2.6], [7.8, -1.2, 3.1], [13.4, 1.6, 2.7], [16.8, -3.4, 3.4], [1.6, 2.2, 2.1],
    [5.6, -7.4, 3.6], [11.2, -8.2, 3.8], [15.6, -10.5, 3.9], [9.2, -13, 3.5],
  ];
  const crests = crestDefs.map(([x, z, w], i) => {
    const mat = new THREE.MeshBasicMaterial({ map: crestTex, transparent: true, opacity: 0, depthWrite: false, toneMapped: false, side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, 0.42), mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.rotation.z = (i % 2 ? 1 : -1) * 0.16;
    mesh.position.set(x, waterY + 0.045, z);
    mesh.userData = { x0: x, z, w, phase: i * 1.37, speed: 0.22 + (i % 4) * 0.045, sway: 1.3 + (i % 3) * 0.6 };
    mesh.visible = false;
    mesh.renderOrder = 2;
    g.add(mesh);
    return mesh;
  });

  /* ---------- 帆船（v6：始终停在画面中右的海面上，缓慢往返） ---------- */
  const BOAT_PERIOD = 120;
  const boatHome = new THREE.Vector3(11.5, 0, -42);
  const BOAT_SWING = 4.5;
  const boat = makeSailboat(kit);
  boat.scale.setScalar(1.2);
  boat.visible = true;
  g.add(boat);

  /* ---------- 鲸鱼喷水（运行中更勤快） ---------- */
  const whaleHome = new THREE.Vector3(-18, waterY, -14);
  const whale = makeWhale(kit);
  whale.group.position.copy(whaleHome);
  whale.group.visible = false;
  g.add(whale.group);

  /* ---------- 跃鱼 ---------- */
  const jumpers = [
    { mesh: makeJumper(kit, 0xffb37a), x: 16.6, z: 18.6, period: 11, offset: 2.5, dir: 0.5 },
    { mesh: makeJumper(kit, 0x8fd6e6), x: 3.0, z: -6.0, period: 14, offset: 8.0, dir: -0.8 },
  ];
  for (const j of jumpers) g.add(j.mesh);

  /* ---------- v0.13：游弋/路过访客与近岛生态 ---------- */
  // 海豚群：三只沿岛前椭圆航线巡游，轮流跃出水面换气
  const dolphinCenter = new THREE.Vector3(6.5, 0, -13.5);
  const DOLPHIN_RX = 20;
  const DOLPHIN_RZ = 7.4;
  const DOLPHIN_OMEGA = 0.075;
  const dolphins = [];
  for (let i = 0; i < 3; i++) {
    const mesh = makeDolphin(kit);
    mesh.visible = false;
    g.add(mesh);
    const ringMat = kit.flat(0xffffff, { transparent: true, opacity: 0, depthWrite: false });
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.5, 0.82, 22).rotateX(-Math.PI / 2), ringMat);
    ring.position.y = waterY + 0.07;
    ring.visible = false;
    ring.userData.noCast = true;
    ring.userData.noReceive = true;
    g.add(ring);
    dolphins.push({ mesh, ring, angularOffset: i * 0.09, phase: i * 1.7, leapOffset: i * 2.45, leapPeriod: 7.6 + i * 1.35 });
  }

  // 过路鱼群：七条银蓝海鱼贴着水面成群巡游
  const SCHOOL_CENTER = new THREE.Vector3(10.5, waterY, -8.4);
  const SCHOOL_RX = 10.2;
  const SCHOOL_RZ = 3.1;
  const fishSchool = [];
  const fishLat = [-1.15, 0.85, -0.35, 1.3, -1.45, 0.35, 1.05];
  for (let i = 0; i < 7; i++) {
    const mesh = makeSchoolFish(kit, i % 3 === 1 ? 0x5b9db3 : 0x4c8aa3);
    mesh.visible = false;
    g.add(mesh);
    fishSchool.push({
      mesh,
      back: Math.floor(i / 2) * 1.25 + (i % 2) * 0.62,
      lat: fishLat[i],
      phase: i * 0.9,
    });
  }

  // 访客钓鱼船：从左侧远海驶来，在近海停靠钓鱼，再向右离去
  const fishingBoat = makeFishingBoat(kit);
  fishingBoat.visible = false;
  g.add(fishingBoat);
  const FISHBOAT_PERIOD = 150;
  const FISHBOAT_A = new THREE.Vector3(-27, waterY, -17.5);
  const FISHBOAT_ANCHOR = new THREE.Vector3(2.6, waterY, -13.6);
  const FISHBOAT_B = new THREE.Vector3(37, waterY, -17.2);

  // 彩色小鸟：白天在棕榈/花架/沙滩间跳来跳去，偶尔短飞换枝（都放在中景，避开近景镜头）
  const groundY = (x, z) => heightAt(x, z) + 0.16;
  const songDefs = [
    { color: 0xf28b6b, a: new THREE.Vector3(5.1, 2.95, 18.1), b: new THREE.Vector3(7.5, groundY(7.5, 17.5), 17.5), cycle: 15.5, fly: 2.1, phase: 0 },
    { color: 0xf2c35c, a: new THREE.Vector3(3.9, 2.9, 19.6), b: new THREE.Vector3(10.4, groundY(10.4, 23.6), 23.6), cycle: 17.5, fly: 2.2, phase: 5.2 },
    { color: 0x6fc3d0, a: new THREE.Vector3(19.0, 3.0, 18.1), b: new THREE.Vector3(6.4, groundY(6.4, 24.6), 24.6), cycle: 18.5, fly: 2.6, phase: 2.6 },
    { color: 0xea93b5, a: new THREE.Vector3(3.4, groundY(3.4, 25.0), 25.0), b: new THREE.Vector3(6.2, 2.9, 18.0), cycle: 16.5, fly: 2.2, phase: 9.1 },
  ];
  const songbirds = songDefs.map((def, i) => {
    const mesh = makeSongbird(kit, def.color);
    mesh.visible = false;
    g.add(mesh);
    return { mesh, def, phase: i * 1.9 };
  });

  // 蝴蝶：围着花架与泻湖边的花草低飞
  const bflyDefs = [
    { x: 6.6, z: 19.8, y: 2.0, c: 0xffd27a }, { x: 11.6, z: 16.8, y: 1.8, c: 0xffa3bd },
    { x: 15.8, z: 22.6, y: 1.5, c: 0x9fd9ff }, { x: 13.4, z: 18.9, y: 1.9, c: 0xfff0b0 },
    { x: 7.8, z: 16.6, y: 2.2, c: 0xffc08a }, { x: 16.6, z: 15.8, y: 1.6, c: 0xf7a8d8 },
    { x: 4.2, z: 21.0, y: 2.3, c: 0xa6e3d0 },
  ];
  const butterflies = bflyDefs.map((def, i) => {
    const mesh = makeButterfly(kit, def.c);
    mesh.visible = false;
    g.add(mesh);
    return { mesh, def, phase: i * 1.37 };
  });

  // 停栖海鸥：白天落在岸边沙滩上歇脚、张望（中景沙地，避开泻湖与物件）
  const perchCandidates = [[10.4, 23.6], [6.4, 24.6], [7.5, 17.5], [3.4, 25.0], [9.8, 13.8], [14.5, 14.5]];
  const perchedGulls = [];
  for (const [px, pz] of perchCandidates) {
    if (perchedGulls.length >= 3) break;
    if (islandDist(px, pz) > 0.92 || poolDist(px, pz) < 1.26) continue;
    const py = heightAt(px, pz);
    if (py < 0.0) continue;
    const mesh = makePerchedGull(kit);
    mesh.position.set(px, py + 0.02, pz);
    mesh.rotation.y = (perchedGulls.length * 2.1) % (Math.PI * 2) - 1.2;
    mesh.visible = false;
    g.add(mesh);
    perchedGulls.push({ mesh, baseY: py + 0.02, baseYaw: mesh.rotation.y, phase: perchedGulls.length * 2.3 });
  }

  /* ---------- 动画 ---------- */
  let night = 0;
  let phase = 'day';
  let warmTint = null;
  let wx = { waves: 0.98, wind: 0.56, rain: 0, gray: 0.04, fogMul: 1, dark: 0, flash: 0, cover: 0.44 };
  let cloudDrift = 0;
  const setTime = (state = {}) => {
    night = clamp(state.night ?? 0, 0, 1);
    phase = state.phase ?? 'day';
    // 黄昏 / 清晨给回退云团染一层柔和暖色
    warmTint = phase === 'golden' ? new THREE.Color(0xffc298) : phase === 'dawn' ? new THREE.Color(0xffdfe4) : null;
  };
  const setWeather = (next) => {
    if (next) wx = next;
  };

  const animate = (t, dt = 0) => {
    shores.update(t, night);
    const w = islandWind.sample(t);
    const waveK = clamp(0.72 + wx.waves * 0.38 + w.speed * 0.2, 0.7, 1.85);
    const rainAmt = clamp(wx.rain ?? 0, 0, 1);
    const fogAmt = wx.fogMul ?? 1;
    const grayAmt = clamp(wx.gray ?? 0, 0, 1);
    cloudDrift += (dt || 0.016) * (0.25 + w.speed);

    // 云：缓慢飘动；随共享风速增加漂移幅度；夜晚/阴天收进云层里
    for (let i = 0; i < clouds.length; i++) {
      const [c] = clouds[i];
      c.visible = night < 0.62 && grayAmt < 0.8;
      if (!c.visible) continue;
      c.position.x = c.userData.homeX + Math.sin(t * 0.045 + i * 1.7) * 3.2 + Math.sin(cloudDrift * 0.035 + i * 1.5) * (1.3 + w.speed * 3.4);
    }
    for (const cm of cloudMats) {
      if (warmTint) cm.mat.color.copy(cm.base).lerp(warmTint, phase === 'golden' ? 0.68 : 0.38);
      else cm.mat.color.copy(cm.base);
    }

    // 海鸥：白天/黄昏活跃，夜晚归巢；清晨与黄昏更勤快一些
    const gullPeriod = phase === 'dawn' ? 36 : phase === 'golden' ? 30 : 44;
    const gullTravel = gullPeriod * 0.55;
    const gp = (t % gullPeriod) / gullTravel;
    if (night < 0.48 && gp <= 1) {
      for (const gl of gulls) {
        const u = gl.userData;
        const p = clamp01(gp - u.phase * 0.003);
        gl.visible = true;
        const x = gullStart.x + (gullEnd.x - gullStart.x) * p + u.offset[0];
        const z = gullStart.z + (gullEnd.z - gullStart.z) * p + u.offset[2];
        const y = gullStart.y + (gullEnd.y - gullStart.y) * p + u.offset[1] + Math.sin(t * 1.8 + u.phase) * 0.45;
        gl.position.set(x, y, z);
        gl.rotation.y = Math.atan2(-(gullEnd.z - gullStart.z), gullEnd.x - gullStart.x);
        gl.rotation.z = Math.sin(t * 1.4 + u.phase) * 0.12;
        const flap = Math.sin(t * 7.2 + u.phase) * 0.55;
        gl.userData.wings[0].rotation.x = -flap;
        gl.userData.wings[1].rotation.x = flap;
      }
    } else {
      for (const gl of gulls) gl.visible = false;
    }

    // 常驻盘旋海鸥：沿椭圆航线绕岛前上空滑翔，翅膀慢慢扇动、偶尔侧倾（暴雨/浓雾时归巢）
    const orbitOn = night < 0.52 && rainAmt < 0.68 && fogAmt < 3.0;
    for (const gl of orbitGulls) {
      gl.visible = orbitOn;
      if (!orbitOn) continue;
      const d = gl.userData.def;
      const ph = gl.userData.phase;
      const a = t * d.speed * (0.85 + w.speed * 0.45) + d.phase;
      const x = d.cx + Math.cos(a) * d.rx;
      const z = d.cz + Math.sin(a) * d.rz;
      const dx = -Math.sin(a) * d.rx * d.speed;
      const dz = Math.cos(a) * d.rz * d.speed;
      gl.position.set(x, d.y + Math.sin(t * 0.62 + ph) * 0.8 + Math.sin(t * 1.5 + ph) * 0.18 + w.speed * 0.6, z);
      gl.rotation.y = Math.atan2(-dz, dx);
      gl.rotation.z = Math.sin(t * 0.7 + ph) * 0.2 + w.x * 0.12;
      gl.rotation.x = Math.sin(t * 0.9 + ph) * 0.06;
      const glide = 0.5 + 0.5 * Math.sin(t * 0.33 + ph); // 扇几下、滑翔一会
      const flap = Math.sin(t * (5.4 + (ph % 1.1)) + ph) * (0.18 + 0.34 * glide);
      gl.userData.wings[0].rotation.x = -flap;
      gl.userData.wings[1].rotation.x = flap;
    }

    // 远海碎浪白沫：缓缓漂移、忽明忽暗；起风/大浪时更多更明显，夜晚几乎隐去
    const crestVis = (1 - night * 0.72) * clamp(0.55 + wx.waves * 0.45, 0.5, 1.4) * (1 - rainAmt * 0.2);
    for (const c of crests) {
      const u = c.userData;
      c.visible = crestVis > 0.15;
      if (!c.visible) continue;
      const breathe = 0.5 + 0.5 * Math.sin(t * u.speed * 1.6 * (0.8 + w.speed * 0.6) + u.phase);
      c.position.x = u.x0 + Math.sin(t * u.speed * (0.75 + w.speed * 0.55) + u.phase) * u.sway;
      c.position.z = u.z + Math.cos(t * u.speed * 0.7 + u.phase) * 0.35;
      c.material.opacity = Math.min(0.6, (0.1 + 0.34 * breathe) * crestVis);
      c.scale.x = 0.7 + 0.38 * breathe;
    }

    // 帆船：在画面内缓慢往返，两端平滑掉头（船头默认朝 +x）；风浪越大摇得越明显
    {
      const ph = (t % BOAT_PERIOD) / BOAT_PERIOD;
      const s = Math.sin(ph * Math.PI * 2);
      const swing = BOAT_SWING * (0.85 + w.speed * 0.32);
      const turn = (a, b) => smooth(clamp01((ph - a) / (b - a)));
      const gustLean = Math.sin(t * 1.7) * 0.025 * w.speed;
      const heading = Math.PI * (turn(0.2, 0.3) + turn(0.7, 0.8)) + gustLean;
      boat.visible = true;
      boat.position.set(boatHome.x + s * swing, waterY + 0.18 + Math.sin(t * 1.3) * 0.08 * waveK, boatHome.z + s * 0.6);
      boat.rotation.y = heading;
      boat.rotation.z = Math.sin(t * 1.1) * 0.055 * waveK + Math.sin(t * 0.47) * 0.025 * w.speed;
      boat.rotation.x = Math.sin(t * 0.9 + 1) * 0.045 * waveK;
      // v0.12：船灯随夜色亮起并轻微呼吸；帆面吃一点月色；船尾水痕随时间流动
      const ust = boat.userData;
      if (ust.glowSprites) {
        for (let i = 0; i < ust.glowSprites.length; i++) {
          const sp = ust.glowSprites[i];
          sp.material.opacity = (0.08 + night * 0.82) * (0.84 + 0.16 * Math.sin(t * 2.7 + i * 1.9)) * (1 - grayAmt * 0.15);
        }
        ust.windowMat.opacity = 0.22 + night * 0.78;
        ust.sailMat.emissiveIntensity = night * 0.16;
        ust.jibMat.emissiveIntensity = night * 0.14;
        ust.wakeMat.opacity = (0.16 + night * 0.12) * (0.75 + 0.25 * Math.sin(t * 1.9)) * (1 - grayAmt * 0.35);
      }
    }

    // 鲸鱼喷水
    const busy = status.busy !== false;
    const WHALE_PERIOD = busy ? 30 : 58;
    const WHALE_ACTIVE = 9;
    const wa = t % WHALE_PERIOD;
    const whaleOn = rainAmt < 0.75 && fogAmt < 3.4;
    if (whaleOn && wa < WHALE_ACTIVE) {
      whale.group.visible = true;
      const rise = smooth(clamp01(wa / 1.4));
      const dive = smooth(clamp01((WHALE_ACTIVE - wa) / 1.6));
      const env = Math.min(rise, dive);
      whale.hump.position.y = waterY - 0.5 + env * 1.15;
      whale.hump.rotation.z = Math.sin(wa * 1.1) * 0.1;
      whale.hump.rotation.y = Math.sin(wa * 0.5) * 0.08;
      // 水柱
      const spoutOn = wa > 1.0 && wa < 4.8;
      for (let i = 0; i < whale.spout.length; i++) {
        const b = whale.spout[i];
        if (!spoutOn) {
          b.visible = false;
          continue;
        }
        const u = (wa - 1.0) / 3.8;
        const phase = (u * 2.1 + i / whale.spout.length) % 1;
        const spread = 0.3 + phase * 1.25;
        b.visible = true;
        b.position.set(
          Math.sin(i * 1.9 + phase * 2.2) * spread * 0.85 + Math.sin(phase * 3.1) * 0.25,
          whale.hump.position.y + 0.9 + phase * 4.2 - phase * phase * 0.7,
          Math.cos(i * 1.3 + phase * 1.7) * spread * 0.55,
        );
        b.scale.setScalar((0.6 + Math.sin(phase * Math.PI) * 0.9) * (1 - phase * 0.4));
      }
      // 尾鳍（下潜前翘起）
      const tailOn = wa > 5.4;
      whale.tail.visible = tailOn;
      if (tailOn) {
        const tr = clamp01((wa - 5.4) / 1.2) * clamp01((WHALE_ACTIVE - wa) / 0.8);
        whale.tail.position.set(-2.6 - (1 - tr) * 0.6, 0.2 + tr * 0.7, 0);
        whale.tail.rotation.z = 0.5 + tr * 0.5 + Math.sin(wa * 2.6) * 0.25;
      }
      // 涟漪
      const rq = wa / WHALE_ACTIVE;
      whale.ripple.scale.setScalar(2.4 + rq * 6.5);
      whale.ripple.material.opacity = 0.42 * (1 - rq);
    } else {
      whale.group.visible = false;
    }

    // 跃鱼
    const jumperOn = night < 0.82 && rainAmt < 0.72;
    for (const j of jumpers) {
      const q = ((t + j.offset) % j.period) / j.period;
      const active = jumperOn && q < 0.14;
      j.mesh.visible = active;
      if (!active) continue;
      const u = q / 0.14;
      j.mesh.position.set(
        j.x + (u - 0.5) * 2.4 * Math.cos(j.dir),
        waterY + Math.sin(u * Math.PI) * 1.15,
        j.z + (u - 0.5) * 2.4 * Math.sin(j.dir),
      );
      j.mesh.rotation.y = Math.atan2(-Math.sin(j.dir), Math.cos(j.dir));
      j.mesh.rotation.x = (0.5 - u) * Math.PI * 1.1;
    }

    /* ---------- v0.13 海豚群：沿椭圆航线巡游，轮流跃水 ---------- */
    const dolphinOn = night < 0.68 && rainAmt < 0.62 && fogAmt < 3.0;
    for (const d of dolphins) {
      const a = t * DOLPHIN_OMEGA + d.angularOffset;
      const bx = dolphinCenter.x + Math.cos(a) * DOLPHIN_RX;
      const bz = dolphinCenter.z + Math.sin(a) * DOLPHIN_RZ;
      const tx = -Math.sin(a) * DOLPHIN_RX;
      const tz = Math.cos(a) * DOLPHIN_RZ;
      const tl = Math.hypot(tx, tz) || 1;
      const ux = tx / tl;
      const uz = tz / tl;
      const lq = ((t + d.leapOffset) % d.leapPeriod) / 1.55;
      const leaping = dolphinOn && lq < 1;
      const m = d.mesh;
      m.visible = leaping;
      const ringU = (t + d.leapOffset) % d.leapPeriod;
      const ringVisible = dolphinOn && ringU < 1.15;
      d.ring.visible = ringVisible;
      if (ringVisible) {
        const rq = ringU / 1.15;
        d.ring.position.set(bx + ux * 2.1, waterY + 0.07, bz + uz * 2.1);
        d.ring.scale.setScalar(0.8 + rq * 2.2);
        d.ring.material.opacity = Math.sin(Math.PI * rq) * 0.34;
      }
      if (!leaping) continue;
      const travel = (lq - 0.5) * 4.2;
      m.position.set(bx + ux * travel, waterY - 0.42 + Math.sin(lq * Math.PI) * 2.25, bz + uz * travel);
      m.rotation.set(0, Math.atan2(-uz, ux), Math.cos(lq * Math.PI) * 0.62 + 0.1);
      m.userData.tail.rotation.y = Math.sin(t * 8.5 + d.phase) * 0.4;
    }

    /* ---------- v0.13 过路鱼群：贴着水面成群巡游 ---------- */
    const fishOn = night < 0.74 && rainAmt < 0.58 && fogAmt < 2.7;
    for (const f of fishSchool) {
      const m = f.mesh;
      m.visible = fishOn;
      if (!fishOn) continue;
      const ang = -t * 0.13 - f.back * 0.035;
      const cx = SCHOOL_CENTER.x + Math.cos(ang) * SCHOOL_RX;
      const cz = SCHOOL_CENTER.z + Math.sin(ang) * SCHOOL_RZ;
      const tx = -Math.sin(ang) * SCHOOL_RX;
      const tz = Math.cos(ang) * SCHOOL_RZ;
      const tl = Math.hypot(tx, tz) || 1;
      const ux = tx / tl;
      const uz = tz / tl;
      const lat = f.lat + Math.sin(t * 0.8 + f.phase) * 0.22;
      m.position.set(cx - uz * lat, waterY + 0.13 + Math.sin(t * 2.1 + f.phase) * 0.05, cz + ux * lat);
      m.rotation.set(0, Math.atan2(-uz, ux), Math.sin(t * 1.8 + f.phase) * 0.08);
      m.userData.tail.rotation.y = Math.sin(t * (8.5 + (f.phase % 1.4)) + f.phase) * 0.5;
    }

    /* ---------- v0.13 访客钓鱼船：远海驶来 → 近海抛竿停靠 → 驶离 ---------- */
    {
      const fb = (t % FISHBOAT_PERIOD) / FISHBOAT_PERIOD;
      let bx = 0;
      let bz = 0;
      let heading = 0;
      let travel = 0;
      let linger = 0;
      let visible = false;
      if (fb < 0.24) {
        const u = smooth(clamp01(fb / 0.24));
        bx = FISHBOAT_A.x + (FISHBOAT_ANCHOR.x - FISHBOAT_A.x) * u;
        bz = FISHBOAT_A.z + (FISHBOAT_ANCHOR.z - FISHBOAT_A.z) * u;
        heading = Math.atan2(-(FISHBOAT_ANCHOR.z - FISHBOAT_A.z), FISHBOAT_ANCHOR.x - FISHBOAT_A.x);
        travel = Math.sin(Math.PI * clamp01(fb / 0.24));
        visible = true;
      } else if (fb < 0.68) {
        bx = FISHBOAT_ANCHOR.x + Math.sin(t * 0.33) * 0.28;
        bz = FISHBOAT_ANCHOR.z + Math.cos(t * 0.29) * 0.22;
        heading = 0.04 + Math.sin(t * 0.4) * 0.08;
        linger = 1;
        visible = true;
      } else if (fb < 0.9) {
        const raw = clamp01((fb - 0.68) / 0.22);
        const u = smooth(raw);
        bx = FISHBOAT_ANCHOR.x + (FISHBOAT_B.x - FISHBOAT_ANCHOR.x) * u;
        bz = FISHBOAT_ANCHOR.z + (FISHBOAT_B.z - FISHBOAT_ANCHOR.z) * u;
        heading = Math.atan2(-(FISHBOAT_B.z - FISHBOAT_ANCHOR.z), FISHBOAT_B.x - FISHBOAT_ANCHOR.x);
        travel = Math.sin(Math.PI * raw);
        visible = true;
      }
      fishingBoat.visible = visible;
      if (visible) {
        fishingBoat.position.set(bx, waterY + 0.14 + Math.sin(t * 1.25 + 0.4) * 0.055 * waveK, bz);
        fishingBoat.rotation.order = 'YXZ';
        fishingBoat.rotation.y = heading + Math.sin(t * 0.8) * 0.03 * linger;
        fishingBoat.rotation.x = Math.sin(t * 0.9 + 0.6) * 0.045 * waveK;
        fishingBoat.rotation.z = Math.sin(t * 1.1) * 0.06 * waveK + Math.sin(t * 0.47) * 0.02 * w.speed;
        const fu = fishingBoat.userData;
        const bite = linger * Math.pow(Math.max(0, Math.sin(t * 0.52 + 0.8)), 12);
        fu.rod.rotation.z = 1.02 + Math.sin(t * 1.3) * 0.035 - bite * 0.18 + (linger ? 0.02 : -0.12) * 0;
        fu.bobber.position.y = -0.12 - bite * 0.16 + Math.sin(t * 2.3) * 0.02;
        const rq = (t * 0.45) % 1;
        fu.ripple.scale.setScalar((1 + rq * 2.4) * (0.7 + waveK * 0.25));
        fu.ripple.material.opacity = linger * Math.sin(Math.PI * rq) * (0.26 + bite * 0.4);
        fu.wakeMat.opacity = (0.07 + travel * 0.26 + night * 0.05) * (1 - grayAmt * 0.35);
        fu.wake.position.x = -2.25 - travel * 0.25;
        fu.glowMat.opacity = night * (0.7 + 0.16 * Math.sin(t * 2.5)) * (1 - grayAmt * 0.18);
        fu.lanternCore.material.color.setRGB(1, 0.82, 0.54).multiplyScalar(0.55 + night * 1.9);
        fu.lineMat.opacity = 0.3 + night * 0.22;
      }
    }

    /* ---------- v0.13 彩色小鸟：白天在棕榈/花架/沙滩间停栖、跳步、短飞 ---------- */
    const songOn = night < 0.56 && rainAmt < 0.45 && fogAmt < 2.6;
    for (const s of songbirds) {
      const m = s.mesh;
      m.visible = songOn;
      if (!songOn) continue;
      const def = s.def;
      const full = def.cycle * 2;
      const p = (t + s.phase) % full;
      const leg = p < def.cycle ? 0 : 1;
      const lp = p % def.cycle;
      const from = leg ? def.b : def.a;
      const to = leg ? def.a : def.b;
      const dwell = def.cycle - def.fly;
      const wings = m.userData.wings;
      if (lp < dwell) {
        const hop = Math.abs(Math.sin(t * 2.4 + s.phase)) * 0.035;
        m.position.set(from.x + Math.sin(t * 0.9 + s.phase) * 0.06, from.y + hop, from.z + Math.cos(t * 0.8 + s.phase) * 0.05);
        m.rotation.set(0, Math.sin(t * 0.55 + s.phase) * 0.85 + (leg ? Math.PI : 0), 0);
        wings[0].rotation.x = 0;
        wings[1].rotation.x = 0;
      } else {
        const u = clamp01((lp - dwell) / def.fly);
        const e = smooth(u);
        const dx = to.x - from.x;
        const dz = to.z - from.z;
        const dist = Math.hypot(dx, dz) || 1;
        m.position.set(
          from.x + dx * e + Math.sin(u * Math.PI) * (-dz / dist) * 0.35,
          from.y + (to.y - from.y) * e + Math.sin(u * Math.PI) * (0.55 + dist * 0.05),
          from.z + dz * e + Math.sin(u * Math.PI) * (dx / dist) * 0.35,
        );
        m.rotation.set(0, Math.atan2(-dz, dx), Math.sin(u * Math.PI * 2) * 0.12);
        const flap = Math.sin(t * 22 + s.phase) * 0.62;
        wings[0].rotation.x = -flap;
        wings[1].rotation.x = flap;
      }
    }

    /* ---------- v0.13 蝴蝶：围绕花架与泻湖花草低飞 ---------- */
    const bflyOn = night < 0.5 && rainAmt < 0.34 && fogAmt < 2.3 && w.speed < 1.15;
    for (const b of butterflies) {
      const m = b.mesh;
      m.visible = bflyOn;
      if (!bflyOn) continue;
      const d = b.def;
      const ph = b.phase;
      const x = d.x + Math.sin(t * 0.62 + ph) * 1.35 + Math.sin(t * 1.7 + ph * 2) * 0.45;
      const z = d.z + Math.cos(t * 0.5 + ph * 1.3) * 1.15 + Math.cos(t * 1.9 + ph) * 0.35;
      const y = d.y + Math.sin(t * 0.83 + ph) * 0.4 + Math.sin(t * 2.4 + ph) * 0.12;
      m.position.set(x, y, z);
      m.rotation.y = Math.sin(t * 0.6 + ph) * 0.8;
      const flap = Math.sin(t * 17 + ph) * 0.95;
      m.userData.wings[0].rotation.x = -flap;
      m.userData.wings[1].rotation.x = flap;
    }

    /* ---------- v0.13 停栖海鸥：白天在沙滩歇脚张望，偶尔小跳 ---------- */
    const perchOn = night < 0.5 && rainAmt < 0.5 && fogAmt < 2.7;
    for (const pg of perchedGulls) {
      const m = pg.mesh;
      m.visible = perchOn;
      if (!perchOn) continue;
      m.position.y = pg.baseY + Math.abs(Math.sin(t * 0.55 + pg.phase)) * 0.025;
      m.rotation.y = pg.baseYaw + Math.sin(t * 0.33 + pg.phase) * 0.3;
      m.userData.head.rotation.y = Math.sin(t * 0.85 + pg.phase) * 0.65 + Math.sin(t * 0.37 + pg.phase * 1.7) * 0.25;
    }
  };

  setTime({ night: 0, phase: 'day' });
  g.userData.visitors = { dolphins, fishSchool, fishingBoat, songbirds, butterflies, perchedGulls };
  return { group: g, animate, setTime, setWeather };
}