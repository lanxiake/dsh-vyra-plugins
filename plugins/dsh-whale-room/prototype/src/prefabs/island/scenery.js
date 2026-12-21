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
  part(g, new THREE.SphereGeometry(0.5, 8, 6), white, [0, 0, 0], [0, 0, 0], [1.45, 0.58, 0.58]);
  part(g, new THREE.ConeGeometry(0.11, 0.34, 5), kit.mat(0xf5b041), [0.79, -0.02, 0], [0, 0, -Math.PI / 2]);
  const wingGeo = new THREE.BoxGeometry(1.5, 0.05, 0.5);
  const wingL = new THREE.Group();
  part(wingL, wingGeo, gray, [0, 0, -0.42], [-0.12, 0, 0]);
  wingL.position.set(0, 0.08, -0.14);
  const wingR = new THREE.Group();
  part(wingR, wingGeo, gray, [0, 0, 0.42], [0.12, 0, 0]);
  wingR.position.set(0, 0.08, 0.14);
  g.add(wingL, wingR);
  g.userData.wings = [wingL, wingR];
  g.scale.setScalar(1.0);
  return g;
}

/* ------------------------------------------------------------ 帆船 */

function makeSailboat(kit) {
  const g = new THREE.Group();
  const hull = kit.mat(0xd98a63, { roughness: 0.7 });
  const deck = kit.mat(0xf6ead4, { roughness: 0.8 });
  const sail = kit.mat(0xfffaf0, { roughness: 0.9 });
  const red = kit.mat(0xe46b5a, { roughness: 0.7 });
  // 船身（船头朝 +x）
  part(g, new THREE.BoxGeometry(2.6, 0.55, 0.85), hull, [0, 0.1, 0]);
  part(g, new THREE.ConeGeometry(0.42, 1.1, 4), hull, [1.85, 0.1, 0], [0, 0, -Math.PI / 2], [0.8, 0.5, 1]);
  part(g, new THREE.BoxGeometry(2.3, 0.12, 0.72), deck, [-0.1, 0.42, 0]);
  part(g, new THREE.BoxGeometry(0.8, 0.4, 0.56), deck, [-0.85, 0.62, 0]);
  // 桅杆 + 主帆 + 前帆
  part(g, new THREE.CylinderGeometry(0.045, 0.055, 3.3, 5), kit.mat(0xb98a5e), [0.25, 2.0, 0]);
  part(g, new THREE.ConeGeometry(1.15, 2.5, 4), sail, [0.62, 2.05, 0], [0, 0, 0], [0.16, 1, 1]);
  part(g, new THREE.ConeGeometry(0.75, 1.75, 4), sail, [-0.5, 1.6, 0], [0, 0, 0], [0.16, 1, 1]);
  part(g, new THREE.ConeGeometry(0.22, 0.5, 4), red, [0.05, 3.72, 0], [0, 0, -Math.PI / 2], [0.2, 1, 1]);
  g.userData.noCast = true;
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
      [makeCloud(kit, 1.5), -50.9, 13.1, -11.9],
      [makeCloud(kit, 0.9), -49.8, 9.8, -28.4],
      [makeCloud(kit, 1.25), -22.8, 15.4, -42.5],
      [makeCloud(kit, 1.3), -3.2, 15.6, -46.2],
      [makeCloud(kit, 0.75), 6.7, 11.7, -60.9],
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
  const gullStart = new THREE.Vector3(2.3, 9.7, -12.9);
  const gullEnd = new THREE.Vector3(-24.3, 5.9, 5.0);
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

  /* ---------- 帆船（横渡：90s 一轮，航行 56s） ---------- */
  const BOAT_PERIOD = 90;
  const BOAT_TRAVEL = 56;
  const boatStart = new THREE.Vector3(2, 0, -8);
  const boatEnd = new THREE.Vector3(-92, 0, -24);
  const boatDir = new THREE.Vector3().subVectors(boatEnd, boatStart);
  const boat = makeSailboat(kit);
  boat.visible = false;
  g.add(boat);

  /* ---------- 鲸鱼喷水（运行中更勤快） ---------- */
  const whaleHome = new THREE.Vector3(-27.6, waterY, -6.8);
  const whale = makeWhale(kit);
  whale.group.position.copy(whaleHome);
  whale.group.visible = false;
  g.add(whale.group);

  /* ---------- 跃鱼 ---------- */
  const jumpers = [
    { mesh: makeJumper(kit, 0xffb37a), x: 2.0, z: -0.4, period: 11, offset: 2.5, dir: 0.5 },
    { mesh: makeJumper(kit, 0x8fd6e6), x: 8.0, z: 0.6, period: 14, offset: 8.0, dir: -0.8 },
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

    // 帆船
    const bp = (t % BOAT_PERIOD) / BOAT_TRAVEL;
    if (bp <= 1) {
      boat.visible = true;
      boat.position.set(boatStart.x + boatDir.x * bp, waterY + 0.18 + Math.sin(t * 1.3) * 0.08, boatStart.z + boatDir.z * bp);
      boat.rotation.y = Math.atan2(-boatDir.z, boatDir.x);
      boat.rotation.z = Math.sin(t * 1.1) * 0.05;
      boat.rotation.x = Math.sin(t * 0.9 + 1) * 0.04;
    } else {
      boat.visible = false;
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