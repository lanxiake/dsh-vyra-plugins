/**
 * 晴海无人小岛 · 泻湖与小生物（状态具现化）
 *
 * · 泻湖水面（透明浅水，底下是地形挖出的沙洼）
 * · 小鱼 = 子 Agent 会话：status.agents[i].state === 'running' 时在泻湖里活跃巡游，
 *   身后拖一串上浮的气泡与涟漪；idle 时靠在岸边打盹（不冒泡）
 * · 小虾 = 沙滩上的两只粉色小虾（装饰，随机挪两步）
 */

import * as THREE from 'three';
import { part, clamp } from '../kit.js';
import { POOL, heightAt } from './terrain.js';

const MAX_AGENTS = 4;
const FISH_COLORS = [0xff8a4c, 0xffd08a, 0x5fc0ee, 0xffc24a];
const FISH_SCALE = 1.75;

/* ------------------------------------------------------------ 小鱼 */

function makeFish(kit, color) {
  const g = new THREE.Group();
  const mat = kit.mat(color, { roughness: 0.55 });
  const dark = kit.mat(new THREE.Color(color).multiplyScalar(0.8).getHex(), { roughness: 0.6 });
  const belly = kit.mat(0xfff4e2, { roughness: 0.7 });
  // 身体朝 +z，尾巴在 -z（纺锤形 + 大尾鳍 + 背鳍 + 胸鳍，从俯视角也一眼是鱼）
  part(g, new THREE.SphereGeometry(0.085, 8, 6), mat, [0, 0, 0], [0, 0, 0], [0.72, 0.8, 1.6]);
  part(g, new THREE.SphereGeometry(0.085, 6, 4), belly, [0, -0.03, 0.02], [0, 0, 0], [0.55, 0.5, 1.25]);
  // 尾鳍：两片扇开的三角
  for (const s of [-1, 1]) {
    part(g, new THREE.ConeGeometry(0.055, 0.17, 4), dark, [s * 0.035, 0.01, -0.2], [-Math.PI / 2, 0, s * 0.55], [1, 1, 0.35]);
  }
  // 背鳍
  part(g, new THREE.ConeGeometry(0.045, 0.1, 4), dark, [0, 0.075, -0.02], [0, 0, 0], [0.45, 1, 1]);
  // 胸鳍（左右各一片）
  for (const sx of [-1, 1]) {
    part(g, new THREE.ConeGeometry(0.035, 0.1, 4), dark, [sx * 0.07, -0.01, 0.03], [0, 0, -sx * 1.15], [1, 1, 0.35]);
  }
  // 眼睛
  for (const sx of [-1, 1]) part(g, new THREE.SphereGeometry(0.016, 5, 4), kit.mat(0x1f2a38), [sx * 0.045, 0.018, 0.105]);
  return g;
}

/* ------------------------------------------------------------ 小虾 */

function makeShrimp(kit) {
  const g = new THREE.Group();
  const shell = kit.mat(0xff9d80, { roughness: 0.62 });
  const shellDark = kit.mat(0xf07f66, { roughness: 0.62 });
  // 头胸 → 腹节 → 尾扇（沿 +z 为头）
  part(g, new THREE.SphereGeometry(0.075, 7, 5), shell, [0, 0.06, 0.04], [0, 0, 0], [0.8, 0.85, 1.25]);
  part(g, new THREE.SphereGeometry(0.06, 7, 5), shellDark, [0, 0.07, 0.13], [0, 0, 0], [0.78, 0.85, 1.0]);
  part(g, new THREE.SphereGeometry(0.046, 6, 5), shell, [0, 0.075, 0.2], [0, 0, 0], [0.76, 0.85, 0.95]);
  part(g, new THREE.ConeGeometry(0.05, 0.12, 4), shellDark, [0, 0.095, 0.285], [-0.9, 0, 0], [1, 0.5, 1]);
  // 额剑 + 眼睛
  part(g, new THREE.ConeGeometry(0.02, 0.1, 4), shellDark, [0, 0.085, 0.14], [Math.PI / 2 - 0.15, 0, 0]);
  for (const sx of [-1, 1]) {
    part(g, new THREE.SphereGeometry(0.016, 5, 4), kit.mat(0x2a2f3a), [sx * 0.045, 0.095, 0.1]);
    // 触须
    part(g, new THREE.CylinderGeometry(0.006, 0.004, 0.26, 4), shellDark, [sx * 0.05, 0.08, 0.26], [1.15, 0, sx * 0.35]);
  }
  // 步足
  for (let i = 0; i < 3; i++) {
    for (const sx of [-1, 1]) {
      part(g, new THREE.BoxGeometry(0.012, 0.06, 0.012), shellDark, [sx * 0.06, 0.02, -0.01 + i * 0.06], [0, 0, sx * 0.5]);
    }
  }
  return g;
}

/* ------------------------------------------------------------ 寄居蟹（黄昏 / 夜晚出来活动） */

function makeCrab(kit) {
  const g = new THREE.Group();
  const shell = kit.mat(0xe3b98d, { roughness: 0.72 });
  const shellDark = kit.mat(0xb9845b, { roughness: 0.75 });
  const body = kit.mat(0xd9795e, { roughness: 0.7 });
  // 螺壳
  part(g, new THREE.SphereGeometry(0.13, 8, 6), shell, [0.04, 0.11, 0], [0.2, 0, 0], [1.25, 0.9, 1.0]);
  part(g, new THREE.ConeGeometry(0.09, 0.18, 6), shellDark, [-0.11, 0.15, 0], [0, 0, 1.1]);
  // 身体 + 眼睛 + 钳子
  part(g, new THREE.SphereGeometry(0.075, 7, 5), body, [0.12, 0.07, 0], [0, 0, 0], [1.1, 0.75, 1]);
  for (const s of [-1, 1]) {
    part(g, new THREE.SphereGeometry(0.022, 5, 4), kit.mat(0x1f2a38), [0.17, 0.13, s * 0.045]);
    part(g, new THREE.SphereGeometry(0.045, 6, 4), body, [0.22, 0.05, s * 0.1], [0, 0, 0], [1.25, 0.7, 0.8]);
    for (let i = 0; i < 3; i++) {
      part(g, new THREE.CylinderGeometry(0.012, 0.012, 0.14, 4), shellDark, [0.05 + i * 0.045, 0.035, s * 0.1], [s * 0.8, 0, 0]);
    }
  }
  return g;
}

function makePlanktonTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(16, 16, 0, 16, 16, 16);
  g.addColorStop(0, 'rgba(220,255,250,1)');
  g.addColorStop(0.35, 'rgba(120,245,230,0.75)');
  g.addColorStop(1, 'rgba(60,200,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 32, 32);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/* ------------------------------------------------------------ 泻湖与小生物 */

/** 沿泻湖倾斜方向（skew）拉伸后的单位圆 / 圆环，放在泻湖中心 */
function shearedDisc(r0, r1, segs = 48) {
  const geo = r0 > 0 ? new THREE.RingGeometry(r0, r1, segs) : new THREE.CircleGeometry(r1, segs);
  geo.rotateX(-Math.PI / 2);
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i) * POOL.rx;
    const z = p.getZ(i) * POOL.rz;
    p.setXYZ(i, x, 0, z + x * POOL.skew);
  }
  p.needsUpdate = true;
  geo.computeBoundingSphere();
  return geo;
}

export function createCritters(kit, status = {}) {
  const g = new THREE.Group();

  /* ---------- 泻湖水面 ---------- */
  // 水面铺到 1.25（略大于水线 1.19），外缘被沙面自然遮住，不露出硬边
  const poolGeo = shearedDisc(0, 1.25);
  const poolMat = new THREE.MeshStandardMaterial({
    color: 0x7fe0d8,
    transparent: true,
    opacity: 0.3,
    roughness: 0.1,
    metalness: 0.08,
    flatShading: true,
  });
  const pool = new THREE.Mesh(poolGeo, poolMat);
  pool.position.set(POOL.x, POOL.waterY, POOL.z);
  pool.userData.noCast = true;
  pool.renderOrder = 2;
  g.add(pool);
  // 泻湖边一圈浅色水线
  const rimGeo = shearedDisc(1.165, 1.205);
  const rim = new THREE.Mesh(rimGeo, kit.flat(0xffffff, { transparent: true, opacity: 0.4, depthWrite: false }));
  rim.position.set(POOL.x, POOL.waterY + 0.012, POOL.z);
  rim.userData.noCast = true;
  rim.userData.noReceive = true;
  rim.renderOrder = 3;
  g.add(rim);

  /* ---------- 小鱼（每个槽位对应一个子 Agent） ---------- */
  const fishList = [];
  // 空闲时的停靠点（靠泻湖近岸一侧、从画面上能看清；泻湖归一化坐标 u、v）
  const REST_SPOTS = [
    [-0.5, 0.74],
    [-0.12, 0.82],
    [0.3, 0.72],
    [0.62, 0.6],
  ];
  for (let i = 0; i < MAX_AGENTS; i++) {
    const f = makeFish(kit, FISH_COLORS[i]);
    f.scale.setScalar(FISH_SCALE);
    const rest = REST_SPOTS[i % REST_SPOTS.length];
    const restX = POOL.x + rest[0] * POOL.rx;
    const restZ = POOL.z + rest[1] * POOL.rz + rest[0] * POOL.rx * POOL.skew;
    f.userData = {
      slot: i,
      // 巡游椭圆半径与相位
      ax: POOL.rx * (0.56 + (i % 2) * 0.09),
      az: POOL.rz * (0.52 + (i % 2) * 0.08),
      speed: 0.8 + i * 0.13,
      phase: i * 1.9 + 0.4,
      // 空闲时的停靠点
      restX,
      restZ,
      x: POOL.x + Math.cos(i * 1.9) * POOL.rx * 0.4,
      z: POOL.z + Math.sin(i * 1.9) * POOL.rz * 0.4,
      yaw: 0,
    };
    f.position.set(f.userData.x, POOL.waterY + 0.03, f.userData.z);
    f.renderOrder = 4;
    g.add(f);
    fishList.push(f);
  }
  // 每条鱼身后的气泡（2 个、错相位）+ 涟漪圈，只在 running 时冒
  const bubbles = [];
  const wakes = [];
  const bubbleMat = kit.flat(0xffffff, { transparent: true, opacity: 0.8 });
  const wakeGeo = new THREE.RingGeometry(0.8, 1.0, 20);
  wakeGeo.rotateX(-Math.PI / 2);
  for (let i = 0; i < MAX_AGENTS; i++) {
    const pair = [];
    for (let k = 0; k < 2; k++) {
      const b = part(g, new THREE.SphereGeometry(0.035, 5, 4), bubbleMat, [POOL.x, POOL.waterY, POOL.z]);
      b.userData.noCast = true;
      b.userData.noReceive = true;
      b.visible = false;
      pair.push(b);
    }
    bubbles.push(pair);
    const wake = new THREE.Mesh(
      wakeGeo,
      kit.flat(0xffffff, { transparent: true, opacity: 0.5, depthWrite: false }),
    );
    wake.position.set(POOL.x, POOL.waterY + 0.03, POOL.z);
    wake.userData.noCast = true;
    wake.userData.noReceive = true;
    wake.userData.noReceive = true;
    wake.visible = false;
    wake.renderOrder = 3;
    g.add(wake);
    wakes.push(wake);
  }

  /* ---------- 沙滩上的两只小虾 ---------- */
  const shrimp = [];
  const shrimpSpot = [
    { x: 9.6, z: 22.9, phase: 0.4 },
    { x: 11.4, z: 26.6, phase: 2.3 },
  ];
  for (const s of shrimpSpot) {
    const sh = makeShrimp(kit);
    sh.position.set(s.x, heightAt(s.x, s.z) + 0.005, s.z);
    sh.rotation.y = s.phase * 1.4;
    sh.scale.setScalar(1.3);
    sh.userData = { baseX: s.x, baseZ: s.z, phase: s.phase, baseY: heightAt(s.x, s.z) + 0.005 };
    g.add(sh);
    shrimp.push(sh);
  }

  /* ---------- 泻湖荧光浮游生物（夜晚点亮水面） ---------- */
  const planktonCount = 46;
  const planktonPos = new Float32Array(planktonCount * 3);
  for (let i = 0; i < planktonCount; i++) {
    const a = (i * 2.399) % (Math.PI * 2);
    const r = 0.25 + ((i * 37) % 100) / 100 * 0.95;
    const px = POOL.x + Math.cos(a) * POOL.rx * r * 0.92;
    planktonPos[i * 3] = px;
    planktonPos[i * 3 + 2] = POOL.z + Math.sin(a) * POOL.rz * r * 0.88 + (px - POOL.x) * POOL.skew;
    planktonPos[i * 3 + 1] = POOL.waterY + 0.05 + ((i * 13) % 10) * 0.004;
  }
  const planktonGeo = new THREE.BufferGeometry();
  planktonGeo.setAttribute('position', new THREE.BufferAttribute(planktonPos, 3));
  const planktonMat = new THREE.PointsMaterial({
    color: 0x8ff8ee,
    size: 0.34,
    map: makePlanktonTexture(),
    transparent: true,
    opacity: 0,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    sizeAttenuation: true,
    toneMapped: false,
    fog: false,
  });
  const plankton = new THREE.Points(planktonGeo, planktonMat);
  plankton.visible = false;
  plankton.renderOrder = 6;
  g.add(plankton);

  /* ---------- 寄居蟹（黄昏 / 夜晚出来在沙滩活动） ---------- */
  const crabs = [];
  for (const [x, z, phase] of [[9.0, 23.6, 0.3], [11.8, 25.4, 2.1]]) {
    const c = makeCrab(kit);
    c.position.set(x, heightAt(x, z) + 0.015, z);
    c.scale.setScalar(1.25);
    c.visible = false;
    c.userData = { baseX: x, baseZ: z, baseY: heightAt(x, z) + 0.015, phase };
    g.add(c);
    crabs.push(c);
  }

  /* ---------- 动画 ---------- */
  let prevT = 0;
  let night = 0;
  const setTime = (state = {}) => {
    night = clamp(state.night ?? 0, 0, 1);
    poolMat.emissive.setHex(0x1a9fc0);
    poolMat.emissiveIntensity = night * 0.7;
    plankton.visible = night > 0.04;
    planktonMat.opacity = night * 0.85;
    bubbleMat.color.setRGB(0.85 + night * 0.15, 1, 1);
    for (const wake of wakes) {
      if (wake.material?.color) wake.material.color.setRGB(0.9, 1 - night * 0.02, 1);
    }
    for (const c of crabs) c.visible = night > 0.18;
  };
  const animate = (t) => {
    const dt = Math.min(0.05, Math.max(0, t - prevT));
    prevT = t;
    const k = 1 - Math.exp(-dt * 3.2);

    poolMat.opacity = 0.28 + Math.sin(t * 1.2) * 0.04;
    rim.material.opacity = 0.32 + Math.sin(t * 1.2 + 0.8) * 0.08;

    const agents = Array.isArray(status.agents) ? status.agents : [];
    for (let fi = 0; fi < fishList.length; fi++) {
      const f = fishList[fi];
      const u = f.userData;
      const agent = agents[u.slot];
      if (!agent) {
        f.visible = false;
        bubbles[fi].forEach((b) => (b.visible = false));
        wakes[fi].visible = false;
        continue;
      }
      f.visible = true;
      const running = agent.state === 'running';
      let tx;
      let tz;
      let ty = POOL.waterY + 0.05;
      let yaw;
      if (running) {
        const a = t * u.speed + u.phase;
        tx = POOL.x + Math.cos(a) * u.ax;
        tz = POOL.z + Math.sin(a) * u.az + (tx - POOL.x) * POOL.skew;
        yaw = Math.atan2(-Math.sin(a) * u.ax, Math.cos(a) * u.az);
        ty += Math.sin(t * 3 + u.phase) * 0.02 + 0.02;
      } else {
        // 空闲：靠在岸边，小幅晃动
        tx = u.restX + Math.sin(t * 0.5 + u.phase) * 0.08;
        tz = u.restZ + Math.cos(t * 0.42 + u.phase) * 0.06;
        yaw = Math.sin(t * 0.3 + u.phase) * 0.8;
      }
      u.x += (tx - u.x) * k;
      u.z += (tz - u.z) * k;
      // 朝向平滑
      let dyaw = yaw - u.yaw;
      while (dyaw > Math.PI) dyaw -= Math.PI * 2;
      while (dyaw < -Math.PI) dyaw += Math.PI * 2;
      u.yaw += dyaw * Math.min(1, dt * 5);
      f.position.set(u.x, ty, u.z);
      f.rotation.y = u.yaw;
      // 摆尾
      f.rotation.z = Math.sin(t * (running ? 9 : 2.2) + u.phase) * (running ? 0.12 : 0.04);

      // 气泡 + 涟漪
      const pair = bubbles[fi];
      const wake = wakes[fi];
      if (running) {
        for (let bi = 0; bi < pair.length; bi++) {
          const b = pair[bi];
          const q = (t * 0.55 + u.phase + bi * 0.5) % 1;
          b.visible = true;
          b.position.set(
            u.x - Math.sin(u.yaw) * (0.24 + q * 0.22) + Math.sin(t * 5 + bi * 2) * 0.03,
            POOL.waterY + 0.03 + q * 0.22,
            u.z - Math.cos(u.yaw) * (0.24 + q * 0.22),
          );
          b.scale.setScalar((0.55 + q * 0.9) * (1 - q * 0.25));
        }
        const q = (t * 0.5 + u.phase) % 1;
        wake.visible = true;
        wake.position.set(u.x, POOL.waterY + 0.035, u.z);
        wake.scale.setScalar(0.35 + q * 0.95);
        wake.material.opacity = (1 - q) * 0.45;
      } else {
        pair.forEach((b) => (b.visible = false));
        wake.visible = false;
      }
    }

    for (const sh of shrimp) {
      const u = sh.userData;
      // 白天更活跃，夜晚动作放缓
      const pace = 0.22 * (1 - night * 0.55);
      const px = u.baseX + Math.cos(t * pace + u.phase) * 0.22;
      const pz = u.baseZ + Math.sin(t * pace * 1.18 + u.phase) * 0.16;
      sh.position.set(px, u.baseY + Math.abs(Math.sin(t * 2.2 + u.phase)) * 0.012, pz);
      sh.rotation.y = u.phase * 1.4 + Math.sin(t * 0.3 + u.phase) * 1.1;
      sh.rotation.z = Math.sin(t * 3.1 + u.phase) * 0.05;
    }

    // 夜晚荧光浮游生物轻微明灭
    if (night > 0.04) {
      planktonMat.opacity = night * (0.68 + Math.sin(t * 1.7) * 0.17);
      plankton.rotation.y = Math.sin(t * 0.06) * 0.03;
    }

    // 寄居蟹：黄昏 / 夜晚出来横着挪步
    for (const c of crabs) {
      if (night <= 0.18) continue;
      const u = c.userData;
      const k = Math.min(1, (night - 0.18) / 0.35);
      const px = u.baseX + Math.sin(t * 0.55 + u.phase) * 0.42;
      const pz = u.baseZ + Math.cos(t * 0.45 + u.phase) * 0.18;
      c.position.set(px, u.baseY + Math.abs(Math.sin(t * 4.5 + u.phase)) * 0.015, pz);
      c.rotation.y = Math.sin(t * 0.55 + u.phase) * 0.6;
      c.scale.setScalar(1.25 * k);
    }
  };

  setTime({ night: 0 });
  return { group: g, animate, setTime };
}