/**
 * 程序化 Q 版大肥鱼。
 *
 * 全部由 Three.js 几何体拼装，不依赖模型文件、贴图或视频。
 * 对外只暴露：root（挂到场景里的 Group）、update(dt, time)、walkTo、wave、reset。
 *
 * 层级：
 *   root（脚底为原点，rotation.y = 朝向）
 *     └─ inner（呼吸/走路的上下起伏）
 *          ├─ legL / legR（髋关节 pivot）
 *          ├─ skirt / torso / apron
 *          ├─ armL / armR（肩关节 pivot）
 *          ├─ tail（鲸尾）
 *          └─ head（含眼睛、头发、呆毛、鳍耳）
 */

import * as THREE from 'three';

const SKIN = 0xffe2cc;
const HAIR = 0x1c2f78;
const HAIR_LIGHT = 0x2b46a8;
const NAVY = 0x1b2549;
const CREAM = 0xf7f1e3;
const PINK = 0xff7eb0;
const MUSTARD = 0xe8b04a;
const SLIPPER = 0xe08a72;
const EYE = 0x16203a;
const TAIL = 0x2b62d9;

function mat(color, opts = {}) {
  return new THREE.MeshStandardMaterial({
    color,
    roughness: 0.82,
    metalness: 0.04,
    flatShading: true,
    ...opts,
  });
}

function part(parent, geometry, material, [x, y, z] = [0, 0, 0], rotation = [0, 0, 0]) {
  const m = new THREE.Mesh(geometry, material);
  m.position.set(x, y, z);
  m.rotation.set(...rotation);
  parent.add(m);
  return m;
}

export function createCharacter() {
  const root = new THREE.Group();
  root.name = 'dafeiyu';
  root.scale.setScalar(1.12);
  const inner = new THREE.Group();
  root.add(inner);

  const skin = mat(SKIN);
  const hair = mat(HAIR);
  const hairLight = mat(HAIR_LIGHT);
  const navy = mat(NAVY);
  const white = mat(CREAM);
  const pink = mat(PINK);
  const mustard = mat(MUSTARD);
  const slipper = mat(SLIPPER);
  const gold = mat(0xd9a441);
  const tailMat = mat(TAIL, { emissive: 0x0b2a6b, emissiveIntensity: 0.25 });
  const eyeMat = mat(EYE, { roughness: 0.35, metalness: 0.1 });
  const rose = mat(0x9a4a5a, { roughness: 0.6 });
  const outlineMat = new THREE.MeshBasicMaterial({ color: 0x1a1f3a, side: THREE.BackSide });

  /** 给主体加一圈卡通描边（背面放大壳）。 */
  const addOutline = (mesh, s = 1.035) => {
    const o = new THREE.Mesh(mesh.geometry, outlineMat);
    o.scale.setScalar(s);
    o.userData.outline = true;
    mesh.add(o);
    return mesh;
  };

  /* ---------- 腿 ---------- */
  const legGeo = new THREE.CylinderGeometry(0.08, 0.065, 0.56, 6);
  const shoeGeo = new THREE.BoxGeometry(0.17, 0.1, 0.25);
  const sockGeo = new THREE.CylinderGeometry(0.074, 0.066, 0.12, 6);
  const legL = new THREE.Group();
  legL.position.set(-0.13, 0.64, 0);
  addOutline(part(legL, legGeo, skin, [0, -0.28, 0]));
  part(legL, sockGeo, white, [0, -0.49, 0]);
  part(legL, shoeGeo, slipper, [0, -0.59, 0.04]);
  inner.add(legL);

  const legR = new THREE.Group();
  legR.position.set(0.13, 0.64, 0);
  addOutline(part(legR, legGeo, skin, [0, -0.28, 0]));
  part(legR, sockGeo, white, [0, -0.49, 0]);
  part(legR, shoeGeo, slipper, [0, -0.59, 0.04]);
  inner.add(legR);

  /* ---------- 裙子 / 身体 ---------- */
  addOutline(part(inner, new THREE.CylinderGeometry(0.2, 0.45, 0.5, 8), navy, [0, 0.88, 0]), 1.03);
  part(inner, new THREE.CylinderGeometry(0.44, 0.465, 0.075, 8), white, [0, 0.655, 0]);
  part(inner, new THREE.BoxGeometry(0.34, 0.4, 0.08), white, [0, 0.86, 0.26]);
  part(inner, new THREE.BoxGeometry(0.5, 0.07, 0.1), white, [0, 1.07, 0.26]);
  addOutline(part(inner, new THREE.CylinderGeometry(0.17, 0.2, 0.36, 8), navy, [0, 1.22, 0]), 1.035);
  // 白色小圆领
  for (const side of [-1, 1]) {
    part(inner, new THREE.SphereGeometry(0.1, 8, 6), white, [side * 0.11, 1.38, 0.1], [0, 0, side * -0.35], [1.25, 0.55, 0.85]);
  }
  part(inner, new THREE.BoxGeometry(0.2, 0.1, 0.06), mustard, [0, 1.32, 0.18]);
  // 围裙口袋上的小鲸鱼
  part(inner, new THREE.SphereGeometry(0.075, 8, 6), tailMat, [0.02, 0.83, 0.31], [0, 0, 0]).scale.set(1.25, 0.72, 0.2);
  part(inner, new THREE.ConeGeometry(0.045, 0.08, 4), tailMat, [0.13, 0.84, 0.31], [0, 0, -Math.PI / 2]).scale.set(1, 1, 0.2);

  /* ---------- 手臂 ---------- */
  const armGeo = new THREE.CylinderGeometry(0.06, 0.05, 0.38, 6);
  const handGeo = new THREE.SphereGeometry(0.065, 8, 6);
  const armL = new THREE.Group();
  armL.position.set(-0.27, 1.36, 0);
  part(armL, new THREE.SphereGeometry(0.09, 8, 6), white, [0, 0.0, 0]);
  addOutline(part(armL, armGeo, skin, [0, -0.19, 0]));
  part(armL, handGeo, skin, [0, -0.4, 0]);
  inner.add(armL);

  const armR = new THREE.Group();
  armR.position.set(0.27, 1.36, 0);
  part(armR, new THREE.SphereGeometry(0.09, 8, 6), white, [0, 0.0, 0]);
  addOutline(part(armR, armGeo, skin, [0, -0.19, 0]));
  part(armR, handGeo, skin, [0, -0.4, 0]);
  // 喝茶用的小杯子（只在 sip 动作里显示）
  const cup = new THREE.Group();
  part(cup, new THREE.CylinderGeometry(0.065, 0.055, 0.12, 8), white, [0, 0, 0]);
  part(cup, new THREE.CylinderGeometry(0.05, 0.05, 0.015, 8), gold, [0, 0.062, 0]);
  cup.position.set(0, -0.44, 0.08);
  cup.visible = false;
  armR.add(cup);
  inner.add(armR);

  /* ---------- 头部 ---------- */
  const head = new THREE.Group();
  head.position.set(0, 1.68, 0);
  inner.add(head);

  addOutline(part(head, new THREE.SphereGeometry(0.3, 16, 12), skin, [0, 0, 0]), 1.03);

  // 眼睛（可眨眼：scale.y）
  const eyeGeo = new THREE.SphereGeometry(0.06, 10, 8);
  const eyeL = part(head, eyeGeo, eyeMat, [-0.11, 0.02, 0.263]);
  const eyeR = part(head, eyeGeo, eyeMat, [0.11, 0.02, 0.263]);
  eyeL.scale.set(1, 1.18, 0.55);
  eyeR.scale.set(1, 1.18, 0.55);
  // 眼睛高光
  const highlightMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  part(head, new THREE.SphereGeometry(0.02, 6, 5), highlightMat, [-0.092, 0.05, 0.302]);
  part(head, new THREE.SphereGeometry(0.02, 6, 5), highlightMat, [0.128, 0.05, 0.302]);
  part(head, new THREE.SphereGeometry(0.009, 5, 4), highlightMat, [-0.128, -0.005, 0.305]);
  part(head, new THREE.SphereGeometry(0.009, 5, 4), highlightMat, [0.092, -0.005, 0.305]);

  // 微笑的小嘴
  const mouth = part(head, new THREE.TorusGeometry(0.042, 0.011, 5, 10, Math.PI), rose, [0, -0.105, 0.279], [0.1, 0, Math.PI]);

  // 腮红
  const blushMat = mat(PINK, { transparent: true, opacity: 0.55 });
  for (const x of [-0.19, 0.19]) {
    const b = part(head, new THREE.SphereGeometry(0.045, 8, 6), blushMat, [x, -0.07, 0.23]);
    b.scale.set(1.2, 0.65, 0.3);
  }

  // 头发：头顶 + 刘海 + 侧发 + 后发
  // 头顶发盖 + 后脑/两侧（正面留出脸部开口，不能盖住眼睛）
  part(head, new THREE.SphereGeometry(0.325, 16, 8, 0, Math.PI * 2, 0, Math.PI * 0.36), hair, [0, 0.015, 0]);
  const backHair = part(
    head,
    new THREE.SphereGeometry(0.325, 16, 10, Math.PI * 0.5 + 0.62, Math.PI * 2 - 1.24, Math.PI * 0.3, Math.PI * 0.48),
    hair,
    [0, 0.015, 0],
  );
  backHair.scale.set(1, 1.02, 1.02);

  // 刘海（尖端在眼睛上方）
  for (const [x, r] of [[-0.15, -0.3], [-0.05, -0.1], [0.05, 0.1], [0.15, 0.3]]) {
    part(head, new THREE.ConeGeometry(0.09, 0.24, 5), hairLight, [x, 0.17, 0.27], [Math.PI, 0, r]);
  }
  // 侧发（双马尾）
  for (const side of [-1, 1]) {
    part(head, new THREE.CylinderGeometry(0.075, 0.05, 0.6, 6), hair, [side * 0.34, -0.18, -0.02], [0, 0, side * 0.2]);
    part(head, new THREE.ConeGeometry(0.085, 0.3, 6), hairLight, [side * 0.42, -0.58, -0.02], [Math.PI, 0, 0]);
    // 鳍耳
    const fin = part(head, new THREE.ConeGeometry(0.1, 0.3, 4), tailMat, [side * 0.35, 0.16, -0.02], [0.2, 0, side * -0.9]);
    fin.scale.set(0.55, 1, 1.1);
  }

  // 后发
  part(head, new THREE.SphereGeometry(0.27, 10, 8), hair, [0, -0.14, -0.16]).scale.set(1, 1.15, 0.75);

  // 呆毛
  part(head, new THREE.ConeGeometry(0.045, 0.24, 4), hairLight, [0.04, 0.38, 0], [0, 0, -0.45]);

  // 发丝高光（浅蓝小簇）
  const shine = mat(0x4a70d8, { roughness: 0.5, emissive: 0x2445a8, emissiveIntensity: 0.2 });
  for (const [x, y, z, s] of [[-0.15, 0.24, 0.14, 1], [-0.05, 0.28, 0.18, 0.8], [0.1, 0.27, 0.15, 0.9]]) {
    part(head, new THREE.SphereGeometry(0.055, 6, 5), shine, [x, y, z], [0.3, 0, -0.4], [1.4 * s, 0.35 * s, 0.8 * s]);
  }

  // 芥末黄蝴蝶结发饰
  const bow = new THREE.Group();
  bow.position.set(0.3, 0.25, 0.08);
  for (const side of [-1, 1]) {
    part(bow, new THREE.ConeGeometry(0.075, 0.17, 4), mustard, [side * 0.07, 0, 0], [0, 0, side * Math.PI / 2]);
  }
  part(bow, new THREE.SphereGeometry(0.035, 6, 5), mustard, [0, 0, 0.02]);
  head.add(bow);

  /* ---------- 鲸尾 ---------- */
  const tail = new THREE.Group();
  tail.position.set(0, 0.86, -0.3);
  inner.add(tail);
  addOutline(part(tail, new THREE.ConeGeometry(0.16, 0.55, 5), tailMat, [0, 0.08, -0.28], [-Math.PI / 2, 0, 0]), 1.05);
  for (const side of [-1, 1]) {
    addOutline(part(tail, new THREE.ConeGeometry(0.13, 0.34, 4), tailMat, [side * 0.15, 0.1, -0.58], [-Math.PI / 2, 0, side * 0.55]), 1.06);
  }

  /* ---------- 状态机 ---------- */

  const state = {
    mode: 'idle', // idle | walk | wave | stretch | sip
    walkTarget: null,
    walkDone: null,
    walkSpeed: 2.6,
    waveT: 0,
    waveDur: 1.05,
    waveDone: null,
    actionT: 0,
    nextIdleAt: 8,
    blinkAt: 2.5,
    blinkT: 0,
    lookPoint: null,
    headYaw: 0,
    headPitch: 0,
    phase: 0,
    time: 0,
  };

  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const smooth = (x) => x * x * (3 - 2 * x);

  function faceTowards(angle, dt) {
    let d = angle - root.rotation.y;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    root.rotation.y += d * Math.min(1, dt * 10);
  }

  function walkTo(target, onArrive) {
    state.mode = 'walk';
    state.walkTarget = new THREE.Vector3(target.x, 0, target.z);
    state.walkDone = onArrive ?? null;
    state.waveT = 0;
    state.waveDone = null;
    cup.visible = false;
    document.body.dataset.walking = 'true';
  }

  function wave(duration, onDone) {
    state.mode = 'wave';
    state.walkTarget = null;
    state.walkDone = null;
    state.waveT = 0;
    state.waveDur = duration ?? 1.05;
    state.waveDone = onDone ?? null;
    cup.visible = false;
    document.body.dataset.walking = 'false';
  }

  function stop() {
    state.mode = 'idle';
    state.walkTarget = null;
    state.walkDone = null;
    state.waveDone = null;
    cup.visible = false;
    document.body.dataset.walking = 'false';
  }

  function reset() {
    stop();
    state.waveT = 0;
    state.actionT = 0;
    state.nextIdleAt = 8;
    state.time = 0;
    state.phase = 0;
    inner.position.y = 0;
    armL.rotation.set(0, 0, 0);
    armR.rotation.set(0, 0, 0);
    legL.rotation.set(0, 0, 0);
    legR.rotation.set(0, 0, 0);
    head.rotation.set(0, 0, 0);
    tail.rotation.set(0, 0, 0);
  }

  function update(dt, time, bounds) {
    state.time = time;

    /* ---- 移动 ---- */
    if (state.mode === 'walk' && state.walkTarget) {
      const pos = root.position;
      const dx = state.walkTarget.x - pos.x;
      const dz = state.walkTarget.z - pos.z;
      const dist = Math.hypot(dx, dz);
      if (dist < 0.06) {
        pos.x = state.walkTarget.x;
        pos.z = state.walkTarget.z;
        state.mode = 'idle';
        state.walkTarget = null;
        const cb = state.walkDone;
        state.walkDone = null;
        document.body.dataset.walking = 'false';
        if (cb) cb();
      } else {
        faceTowards(Math.atan2(dx, dz), dt);
        const step = Math.min(dist, state.walkSpeed * dt);
        pos.x += (dx / dist) * step;
        pos.z += (dz / dist) * step;
        if (bounds) {
          pos.x = clamp(pos.x, bounds.minX, bounds.maxX);
          pos.z = clamp(pos.z, bounds.minZ, bounds.maxZ);
        }
        state.phase += dt * state.walkSpeed * 4.2;
      }
    }

    /* ---- 空闲小动作：伸懒腰 / 喝茶 ---- */
    if (state.mode === 'idle' && time > state.nextIdleAt) {
      state.mode = Math.random() < 0.5 ? 'stretch' : 'sip';
      state.actionT = 0;
      state.nextIdleAt = time + 14 + Math.random() * 12;
      cup.visible = state.mode === 'sip';
    }

    /* ---- 姿态 ---- */
    const walking = state.mode === 'walk';
    const waving = state.mode === 'wave';
    const stretching = state.mode === 'stretch';
    const sipping = state.mode === 'sip';
    let bob = 0;
    let headExtraX = 0;
    let legSwing = 0;
    let armSwing = 0;

    if (walking) {
      legSwing = Math.sin(state.phase) * 0.6;
      armSwing = -Math.sin(state.phase) * 0.45;
      bob = Math.abs(Math.sin(state.phase)) * 0.05;
      legL.rotation.x = legSwing;
      legR.rotation.x = -legSwing;
      armL.rotation.x = armSwing;
      armR.rotation.x = -armSwing;
      armL.rotation.z = 0;
      armR.rotation.z = 0;
      head.rotation.x = -0.04;
    } else {
      legL.rotation.x += (0 - legL.rotation.x) * Math.min(1, dt * 10);
      legR.rotation.x += (0 - legR.rotation.x) * Math.min(1, dt * 10);
      armL.rotation.x += (Math.sin(time * 1.9) * 0.06 - armL.rotation.x) * Math.min(1, dt * 8);
      armR.rotation.x += (Math.sin(time * 1.9 + 0.4) * 0.06 - armR.rotation.x) * Math.min(1, dt * 8);
      bob = Math.sin(time * 2.0) * 0.012;
      head.rotation.x += (0 - head.rotation.x) * Math.min(1, dt * 6);
    }

    if (waving) {
      state.waveT += dt;
      const p = clamp(state.waveT / 0.22, 0, 1); // 抬起
      const q = state.waveT > state.waveDur - 0.22 ? clamp((state.waveDur - state.waveT) / 0.22, 0, 1) : 1;
      const lift = smooth(p) * smooth(q);
      armR.rotation.z = lift * (2.35 + Math.sin(state.waveT * 13) * 0.22);
      armR.rotation.x = -lift * 0.25;
      // 被点的时候先「诶？」式歪一下头
      const tilt = Math.sin(clamp(state.waveT / 0.45, 0, 1) * Math.PI) * 0.2;
      head.rotation.z = lift * 0.06 + tilt;
      if (state.waveT >= state.waveDur) {
        state.mode = 'idle';
        state.waveT = 0;
        armR.rotation.z = 0;
        armR.rotation.x = 0;
        head.rotation.z = 0;
        const cb = state.waveDone;
        state.waveDone = null;
        if (cb) cb();
      }
    } else if (stretching || sipping) {
      state.actionT += dt;
      const dur = 1.5;
      const p = clamp(state.actionT / 0.35, 0, 1);
      const q = state.actionT > dur - 0.35 ? clamp((dur - state.actionT) / 0.35, 0, 1) : 1;
      const lift = smooth(p) * smooth(q);
      if (stretching) {
        armL.rotation.z = -lift * 2.35;
        armR.rotation.z = lift * 2.35;
        armL.rotation.x = -lift * 0.15;
        armR.rotation.x = -lift * 0.15;
        headExtraX = -lift * 0.14;
        bob += lift * 0.04;
      } else {
        armR.rotation.x = -lift * 1.25;
        armR.rotation.z = -lift * 1.4;
        armL.rotation.z = lift * 0.12;
        headExtraX = lift * 0.1;
        head.rotation.z = lift * 0.06;
      }
      if (state.actionT >= dur) {
        state.mode = 'idle';
        state.actionT = 0;
        cup.visible = false;
        armL.rotation.z = 0;
        armR.rotation.z = 0;
        armR.rotation.x = 0;
        head.rotation.z = 0;
      }
    } else {
      armL.rotation.z += (0 - armL.rotation.z) * Math.min(1, dt * 8);
      if (!walking) armR.rotation.z += (0 - armR.rotation.z) * Math.min(1, dt * 10);
      head.rotation.z += (0 - head.rotation.z) * Math.min(1, dt * 8);
      cup.visible = false;
    }

    /* ---- 尾巴 ---- */
    tail.rotation.y = Math.sin(time * 1.6) * 0.18;
    tail.rotation.x = Math.sin(time * 1.2) * 0.06;

    /* ---- 眨眼 ---- */
    if (time > state.blinkAt) {
      state.blinkT = time;
      state.blinkAt = time + 2.4 + Math.random() * 3.2;
    }
    const blinking = time - state.blinkT < 0.12;
    const eyeScale = blinking ? 0.12 : 1;
    eyeL.scale.y += (1.15 * eyeScale - eyeL.scale.y) * Math.min(1, dt * 22);
    eyeR.scale.y += (1.15 * eyeScale - eyeR.scale.y) * Math.min(1, dt * 22);

    /* ---- 看向目标 ---- */
    let yaw = 0;
    let pitch = 0;
    if (state.lookPoint) {
      const dx = state.lookPoint.x - root.position.x;
      const dz = state.lookPoint.z - root.position.z;
      const dy = state.lookPoint.y - (root.position.y + 1.68);
      yaw = Math.atan2(dx, dz) - root.rotation.y;
      while (yaw > Math.PI) yaw -= Math.PI * 2;
      while (yaw < -Math.PI) yaw += Math.PI * 2;
      yaw = clamp(yaw, -0.7, 0.7);
      pitch = clamp(-Math.atan2(dy, Math.hypot(dx, dz)), -0.35, 0.35);
    } else if (!walking) {
      yaw = Math.sin(time * 0.7) * 0.08;
    }
    state.headYaw += (yaw - state.headYaw) * Math.min(1, dt * 4);
    state.headPitch += (pitch - state.headPitch) * Math.min(1, dt * 4);
    head.rotation.y = state.headYaw;
    if (!walking) head.rotation.x = state.headPitch + headExtraX;

    inner.position.y = bob;

    return { walking, waving };
  }

  return {
    root,
    inner,
    update,
    walkTo,
    wave,
    stop,
    reset,
    setLookPoint(point) {
      state.lookPoint = point ? new THREE.Vector3(point.x, point.y ?? 1.4, point.z) : null;
    },
    get mode() { return state.mode; },
    state,
  };
}
