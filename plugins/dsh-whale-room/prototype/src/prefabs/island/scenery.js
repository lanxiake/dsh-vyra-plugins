/**
 * 晴海无人小岛 · 远景与偶发事件（B″ 机位）
 * 云朵、远山剪影、海鸥群（偶发）、帆船（横渡）、鲸鱼喷水（偶发；运行中时更勤快）、跃鱼。
 * 所有坐标都是按 B″ 机位（C=[16.45,3.0,26.09] / T=[7.34,1.15,13.67]）反解出来的屏幕落点。
 */

import * as THREE from 'three';
import { part, clamp } from '../kit.js';
import { ISLAND } from './terrain.js';
import { getIslandTexture } from './assets.js';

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

  /* ---------- 动画 ---------- */
  let night = 0;
  let phase = 'day';
  let warmTint = null;
  const setTime = (state = {}) => {
    night = clamp(state.night ?? 0, 0, 1);
    phase = state.phase ?? 'day';
    // 黄昏 / 清晨给回退云团染一层柔和暖色
    warmTint = phase === 'golden' ? new THREE.Color(0xffc298) : phase === 'dawn' ? new THREE.Color(0xffdfe4) : null;
  };

  const animate = (t) => {
    // 云：缓慢飘动；夜晚收进暮色里
    for (let i = 0; i < clouds.length; i++) {
      const [c] = clouds[i];
      c.visible = night < 0.62;
      c.position.x = c.userData.homeX + Math.sin(t * 0.045 + i * 1.7) * 3.2;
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

    // 常驻盘旋海鸥：沿椭圆航线绕岛前上空滑翔，翅膀慢慢扇动、偶尔侧倾
    const orbitOn = night < 0.52;
    for (const gl of orbitGulls) {
      gl.visible = orbitOn;
      if (!orbitOn) continue;
      const d = gl.userData.def;
      const ph = gl.userData.phase;
      const a = t * d.speed + d.phase;
      const x = d.cx + Math.cos(a) * d.rx;
      const z = d.cz + Math.sin(a) * d.rz;
      const dx = -Math.sin(a) * d.rx * d.speed;
      const dz = Math.cos(a) * d.rz * d.speed;
      gl.position.set(x, d.y + Math.sin(t * 0.62 + ph) * 0.8 + Math.sin(t * 1.5 + ph) * 0.18, z);
      gl.rotation.y = Math.atan2(-dz, dx);
      gl.rotation.z = Math.sin(t * 0.7 + ph) * 0.2;
      gl.rotation.x = Math.sin(t * 0.9 + ph) * 0.06;
      const glide = 0.5 + 0.5 * Math.sin(t * 0.33 + ph); // 扇几下、滑翔一会
      const flap = Math.sin(t * (5.4 + (ph % 1.1)) + ph) * (0.18 + 0.34 * glide);
      gl.userData.wings[0].rotation.x = -flap;
      gl.userData.wings[1].rotation.x = flap;
    }

    // 远海碎浪白沫：缓缓漂移、忽明忽暗；夜晚几乎隐去
    const crestVis = 1 - night * 0.72;
    for (const c of crests) {
      const u = c.userData;
      c.visible = crestVis > 0.15;
      if (!c.visible) continue;
      const breathe = 0.5 + 0.5 * Math.sin(t * u.speed * 1.6 + u.phase);
      c.position.x = u.x0 + Math.sin(t * u.speed + u.phase) * u.sway;
      c.position.z = u.z + Math.cos(t * u.speed * 0.7 + u.phase) * 0.35;
      c.material.opacity = (0.1 + 0.34 * breathe) * crestVis;
      c.scale.x = 0.7 + 0.38 * breathe;
    }

    // 帆船：在画面内缓慢往返，两端平滑掉头（船头默认朝 +x）
    {
      const ph = (t % BOAT_PERIOD) / BOAT_PERIOD;
      const s = Math.sin(ph * Math.PI * 2);
      const turn = (a, b) => smooth(clamp01((ph - a) / (b - a)));
      const heading = Math.PI * (turn(0.2, 0.3) + turn(0.7, 0.8));
      boat.visible = true;
      boat.position.set(boatHome.x + s * BOAT_SWING, waterY + 0.18 + Math.sin(t * 1.3) * 0.08, boatHome.z + s * 0.6);
      boat.rotation.y = heading;
      boat.rotation.z = Math.sin(t * 1.1) * 0.05;
      boat.rotation.x = Math.sin(t * 0.9 + 1) * 0.04;
      // v0.12：船灯随夜色亮起并轻微呼吸；帆面吃一点月色；船尾水痕随时间流动
      const ust = boat.userData;
      if (ust.glowSprites) {
        for (let i = 0; i < ust.glowSprites.length; i++) {
          const sp = ust.glowSprites[i];
          sp.material.opacity = (0.08 + night * 0.82) * (0.84 + 0.16 * Math.sin(t * 2.7 + i * 1.9));
        }
        ust.windowMat.opacity = 0.22 + night * 0.78;
        ust.sailMat.emissiveIntensity = night * 0.16;
        ust.jibMat.emissiveIntensity = night * 0.14;
        ust.wakeMat.opacity = (0.16 + night * 0.12) * (0.75 + 0.25 * Math.sin(t * 1.9));
      }
    }

    // 鲸鱼喷水
    const busy = status.busy !== false;
    const WHALE_PERIOD = busy ? 30 : 58;
    const WHALE_ACTIVE = 9;
    const wa = t % WHALE_PERIOD;
    if (wa < WHALE_ACTIVE) {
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
    for (const j of jumpers) {
      const q = ((t + j.offset) % j.period) / j.period;
      const active = q < 0.14;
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
  };

  setTime({ night: 0, phase: 'day' });
  return { group: g, animate, setTime };
}