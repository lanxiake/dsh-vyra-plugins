/**
 * 天空之城场景外壳：云海、浮岛、瀑布、彩虹、热气球、风车、浮空灯、飞鸟。
 */

import * as THREE from 'three';
import { part } from './kit.js';
import { makeSky } from './room.js';

export function skyShell(_def, kit) {
  const g = new THREE.Group();

  g.add(makeSky([[0, '#4c9ee0'], [0.36, '#93cdf2'], [0.62, '#cfe9fb'], [0.8, '#ffd9b8'], [1, '#ffe9cf']]));

  const sun = part(g, new THREE.SphereGeometry(1.9, 14, 12), kit.hdr(0xfff1cf, 2.3), [-10, 8.5, -24]);
  sun.userData.noCast = true;
  part(g, new THREE.SphereGeometry(3.0, 14, 12), kit.hdr(0xffe6b8, 1.25, { transparent: true, opacity: 0.24 }), [-10, 8.5, -24]);

  /* ---------- 浮岛本体 ---------- */
  const grass = kit.mat(0x9ccf8a);
  part(g, new THREE.CylinderGeometry(6.8, 7.2, 0.3, 14), grass, [0, -0.15, 0.6]);
  part(g, new THREE.CylinderGeometry(1.8, 2.0, 0.06, 10), kit.mat(0xa8d896), [-1.6, 0.01, 0.4]);
  part(g, new THREE.CylinderGeometry(1.4, 1.6, 0.06, 10), kit.mat(0xa8d896), [2.2, 0.01, 2.4]);

  // 倒锥形岩石
  const rock = kit.mat(0xb09bb8);
  part(g, new THREE.ConeGeometry(6.8, 5.6, 10, 3), rock, [0, -3.0, 0.6], [Math.PI, 0.3, 0]);
  part(g, new THREE.ConeGeometry(3.0, 3.2, 7, 2), kit.mat(0x94809e), [-2.8, -5.2, -0.6], [Math.PI, 0.8, 0.18]);
  part(g, new THREE.ConeGeometry(2.4, 2.6, 7, 2), kit.mat(0x94809e), [2.9, -4.9, 1.8], [Math.PI, 0.2, -0.15]);

  // 垂下的藤蔓
  const vines = [];
  const vineMat = kit.mat(0x6fa85a);
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2 + 0.2;
    const x = Math.cos(a) * 6.6;
    const z = 0.6 + Math.sin(a) * 6.6;
    const v = new THREE.Group();
    v.position.set(x, -0.2, z);
    part(v, new THREE.CylinderGeometry(0.04, 0.02, 1.1 + (i % 3) * 0.4, 4), vineMat, [0, -(0.55 + (i % 3) * 0.2), 0]);
    part(v, new THREE.SphereGeometry(0.09, 5, 4), kit.mat(0x7fbf66), [0, -(1.1 + (i % 3) * 0.4), 0]);
    vines.push(v);
    g.add(v);
  }

  /* ---------- 瀑布 ---------- */
  const fall = new THREE.Group();
  fall.position.set(5.95, -0.1, 2.6);
  fall.rotation.y = -0.55;
  const fallMat = kit.flat(0xd8f2ff, { transparent: true, opacity: 0.72, side: THREE.DoubleSide });
  part(fall, new THREE.PlaneGeometry(1.7, 5.4), fallMat, [0, -2.5, 0]);
  const fallStripes = [];
  for (let i = 0; i < 4; i++) {
    const s = part(fall, new THREE.PlaneGeometry(0.28 + (i % 2) * 0.16, 1.1), kit.flat(0xffffff, { transparent: true, opacity: 0.55, side: THREE.DoubleSide }), [-0.55 + i * 0.36, -1, 0.02]);
    s.userData.phase = i / 4;
    fallStripes.push(s);
  }
  const mist = [];
  for (let i = 0; i < 6; i++) {
    const m = part(fall, new THREE.SphereGeometry(0.4, 7, 5), kit.flat(0xffffff, { transparent: true, opacity: 0.4 }), [-0.6 + i * 0.24, -5.4, 0.1]);
    m.userData.phase = i * 1.3;
    mist.push(m);
  }
  g.add(fall);

  /* ---------- 彩虹 ---------- */
  const rainbow = new THREE.Group();
  rainbow.position.set(-11, 1.6, -19);
  const rbColors = [0xff8a7a, 0xffc46a, 0xffe680, 0x9be7a3, 0x8fc7e8];
  for (let i = 0; i < rbColors.length; i++) {
    part(
      rainbow,
      new THREE.TorusGeometry(8.2 - i * 0.34, 0.13, 5, 30, Math.PI),
      kit.flat(rbColors[i], { transparent: true, opacity: 0.42 }),
      [0, 0, 0],
      [0, 0, 0],
    );
  }
  g.add(rainbow);

  /* ---------- 云海 ---------- */
  const driftClouds = [];
  const cloudMat = kit.flat(0xffffff, { transparent: true, opacity: 0.93 });
  const cloudMatPink = kit.flat(0xfff0e0, { transparent: true, opacity: 0.9 });
  const makeCloud = (x, y, z, s, phase, mat) => {
    const c = new THREE.Group();
    c.position.set(x, y, z);
    c.scale.setScalar(s);
    for (const [dx, dy, dz, r] of [[0, 0, 0, 1.7], [1.8, -0.25, 0, 1.3], [-1.8, -0.2, 0.1, 1.35], [0.7, 0.55, -0.2, 1.05], [-0.6, 0.45, 0.2, 1.0]]) {
      part(c, new THREE.SphereGeometry(r, 7, 5), mat, [dx, dy, dz], [0, 0, 0], [1.25, 0.6, 1]);
    }
    c.userData = { baseX: x, phase };
    driftClouds.push(c);
    g.add(c);
  };
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2 + 0.4;
    const r = 7.5 + (i % 4) * 3.4;
    makeCloud(Math.cos(a) * r, -3.6 - (i % 3) * 0.7, 0.6 + Math.sin(a) * r * 0.7, 0.95 + (i % 3) * 0.25, i * 1.3, i % 2 ? cloudMat : cloudMatPink);
  }
  // 高处的云
  makeCloud(-16, 10, -26, 1.3, 0.5, cloudMat);
  makeCloud(10, 12, -30, 1.6, 2.2, cloudMat);
  makeCloud(22, 9, -20, 1.1, 4.0, cloudMatPink);

  /* ---------- 热气球 ---------- */
  const balloon = new THREE.Group();
  balloon.position.set(-10.5, 6.2, -15);
  const bEnv = part(balloon, new THREE.SphereGeometry(1.7, 12, 10), kit.mat(0xf2a35a), [0, 0, 0], [0, 0, 0], [1, 1.12, 1]);
  part(balloon, new THREE.SphereGeometry(1.72, 12, 10, 0, Math.PI * 0.55), kit.mat(0xfff1d8), [0, 0, 0], [0, 0, 0], [1, 1.12, 1]);
  part(balloon, new THREE.CylinderGeometry(0.55, 0.75, 0.9, 8), kit.mat(0xe98c4a), [0, -1.8, 0]);
  part(balloon, new THREE.BoxGeometry(0.7, 0.5, 0.7), kit.mat(0x9c6b43), [0, -2.7, 0]);
  for (const x of [-0.45, 0.45]) {
    for (const z of [-0.45, 0.45]) part(balloon, new THREE.CylinderGeometry(0.015, 0.015, 1.05, 4), kit.mat(0x6b4a33), [x, -2.05, z]);
  }
  g.add(balloon);

  /* ---------- 风车 ---------- */
  const windmill = new THREE.Group();
  windmill.position.set(4.6, 0, -3.9);
  part(windmill, new THREE.CylinderGeometry(0.42, 0.62, 2.8, 7), kit.mat(0xfff1d8), [0, 1.4, 0]);
  part(windmill, new THREE.ConeGeometry(0.58, 0.7, 7), kit.mat(0xd97a5a), [0, 3.1, 0]);
  part(windmill, new THREE.BoxGeometry(0.5, 0.7, 0.1), kit.mat(0x9c6b43), [0, 0.42, 0.52]);
  const blades = new THREE.Group();
  blades.position.set(0, 2.75, 0.6);
  const bladeMat = kit.mat(0xfff6e8);
  for (let i = 0; i < 4; i++) {
    const b = new THREE.Group();
    b.rotation.z = (i * Math.PI) / 2;
    part(b, new THREE.BoxGeometry(0.1, 1.25, 0.05), kit.mat(0x9c6b43), [0, 0.72, 0]);
    part(b, new THREE.BoxGeometry(0.36, 0.95, 0.04), bladeMat, [0.16, 0.86, 0.03]);
    blades.add(b);
  }
  part(blades, new THREE.SphereGeometry(0.12, 6, 5), kit.mat(0xd97a5a), [0, 0, 0.05]);
  windmill.add(blades);
  g.add(windmill);

  /* ---------- 花草 ---------- */
  const swaying = [];
  const flowerColors = [0xff9ec7, 0xffe08a, 0xfff6e8, 0xc8a2ff, 0xffa45b];
  for (let i = 0; i < 8; i++) {
    const a = i * 1.8 + 0.5;
    const r = 1.8 + (i % 4) * 0.8;
    const fg = new THREE.Group();
    fg.position.set(Math.cos(a) * r, 0, 0.6 + Math.sin(a) * r);
    part(fg, new THREE.CylinderGeometry(0.02, 0.025, 0.3, 4), kit.mat(0x6fa85a), [0, 0.15, 0]);
    part(fg, new THREE.SphereGeometry(0.09, 6, 5), kit.mat(flowerColors[i % flowerColors.length]), [0, 0.34, 0]);
    part(fg, new THREE.SphereGeometry(0.035, 5, 4), kit.mat(0xfff0a8), [0, 0.42, 0]);
    g.add(fg);
    swaying.push(fg);
  }
  for (let i = 0; i < 10; i++) {
    const a = i * 1.5 + 0.2;
    const r = 1.4 + (i % 5) * 0.9;
    const tuft = new THREE.Group();
    tuft.position.set(Math.cos(a) * r, 0, 0.6 + Math.sin(a) * r);
    for (let k = 0; k < 3; k++) {
      part(tuft, new THREE.ConeGeometry(0.07, 0.3, 4), kit.mat(k % 2 ? 0x8fce73 : 0xa8d896), [(k - 1) * 0.08, 0.15, 0], [0, 0, (k - 1) * 0.25]);
    }
    g.add(tuft);
    swaying.push(tuft);
  }

  /* ---------- 告示牌 / 工具板木架 ---------- */
  const post = kit.mat(0xa9774f);
  for (const x of [0.8 - 1.05, 0.8 + 1.05]) part(g, new THREE.BoxGeometry(0.14, 2.6, 0.14), post, [x, 1.3, -3.8]);
  part(g, new THREE.BoxGeometry(2.4, 0.12, 0.16), post, [0.8, 2.62, -3.8]);
  for (const x of [-3.85 - 1.05, -3.85 + 1.05]) part(g, new THREE.BoxGeometry(0.14, 2.6, 0.14), post, [x, 1.3, -3.45]);
  part(g, new THREE.BoxGeometry(2.4, 0.12, 0.16), post, [-3.85, 2.62, -3.45]);

  /* ---------- 浮空灯 ---------- */
  const skyLanterns = [];
  for (let i = 0; i < 8; i++) {
    const lg = new THREE.Group();
    const a = (i / 8) * Math.PI * 2 + 0.5;
    const r = 4.6 + (i % 3) * 2.2;
    part(lg, new THREE.CylinderGeometry(0.12, 0.15, 0.3, 6), kit.glow(0xffc46a, 1.3), [0, 0, 0]);
    part(lg, new THREE.CylinderGeometry(0.16, 0.12, 0.05, 6), kit.mat(0xd97a5a), [0, 0.17, 0]);
    lg.userData = { a, r, baseY: 1.2 + (i % 4) * 1.1, phase: i * 1.2, speed: 0.2 + (i % 3) * 0.04 };
    skyLanterns.push(lg);
    g.add(lg);
  }

  /* ---------- 悬浮小石岛 ---------- */
  const floatingRocks = [];
  for (const [x, y, z, s] of [[-8.2, 2.2, -4.0, 0.8], [8.4, 3.2, 1.0, 0.65], [-6.6, 5.2, -9.0, 0.55]]) {
    const rk = new THREE.Group();
    rk.position.set(x, y, z);
    rk.scale.setScalar(s);
    part(rk, new THREE.CylinderGeometry(1.1, 1.25, 0.26, 8), grass, [0, 0, 0]);
    part(rk, new THREE.ConeGeometry(1.1, 1.9, 8, 2), rock, [0, -1.05, 0], [Math.PI, 0.3, 0]);
    part(rk, new THREE.ConeGeometry(0.46, 0.9, 5), vineMat, [0.2, 0.4, 0]);
    rk.userData = { baseY: y, phase: x };
    floatingRocks.push(rk);
    g.add(rk);
  }

  /* ---------- 飞鸟 ---------- */
  const birds = [];
  const birdMat = kit.flat(0xffffff);
  for (let i = 0; i < 3; i++) {
    const bird = new THREE.Group();
    part(bird, new THREE.BoxGeometry(0.14, 0.08, 0.4), birdMat, [0, 0, 0]);
    const wings = [];
    for (const side of [-1, 1]) {
      const wing = new THREE.Group();
      wing.position.set(side * 0.06, 0.02, 0);
      part(wing, new THREE.BoxGeometry(0.66, 0.03, 0.2), birdMat, [side * 0.33, 0, 0]);
      bird.add(wing);
      wings.push(wing);
    }
    bird.userData = { wings, radius: 11 + i * 2, height: 7.2 + i * 0.9, speed: 0.16 + i * 0.03, offset: i * 2.1 };
    birds.push(bird);
    g.add(bird);
  }

  /* ---------- 飘落的花瓣 ---------- */
  const petals = [];
  const petalColors = [0xffd1dc, 0xffe3c8, 0xffc2cf];
  for (let i = 0; i < 14; i++) {
    const p = part(g, new THREE.SphereGeometry(0.07, 5, 4), kit.flat(petalColors[i % 3], { transparent: true, opacity: 0.85 }), [0, 0, 0], [0, 0, 0], [1.4, 0.25, 0.8]);
    p.userData = { x: -5 + (i % 7) * 1.7, z: -2 + (i % 5) * 1.5, phase: i * 0.77, speed: 0.18 + (i % 3) * 0.04 };
    petals.push(p);
  }

  /* ---------- 动效 ---------- */
  g.userData.animate = (t) => {
    for (const c of driftClouds) {
      c.position.x = c.userData.baseX + Math.sin(t * 0.06 + c.userData.phase) * 2.2 + Math.sin(t * 0.14 + c.userData.phase) * 0.4;
      c.position.y += 0; // 固定高度
    }
    for (const s of fallStripes) {
      const q = (t * 0.5 + s.userData.phase) % 1;
      s.position.y = -0.2 - q * 4.8;
    }
    for (const m of mist) {
      m.position.y = -5.3 + Math.sin(t * 1.3 + m.userData.phase) * 0.25;
      const s = 0.8 + Math.sin(t * 1.7 + m.userData.phase) * 0.2;
      m.scale.setScalar(s);
    }
    blades.rotation.z = t * 0.55;
    for (const v of vines) v.rotation.z = Math.sin(t * 0.9 + v.position.x) * 0.06;
    for (let i = 0; i < swaying.length; i++) swaying[i].rotation.z = Math.sin(t * 1.2 + i * 0.8) * 0.08;
    for (const lg of skyLanterns) {
      const u = lg.userData;
      const a = t * u.speed + u.phase;
      const y = u.baseY + Math.sin(t * 0.5 + u.phase) * 0.9;
      lg.position.set(Math.cos(a) * u.r, y, 0.4 + Math.sin(a) * u.r * 0.7);
      lg.rotation.y = -a;
      lg.scale.setScalar(0.9 + Math.sin(t * 2 + u.phase) * 0.08);
    }
    for (const rk of floatingRocks) {
      rk.position.y = rk.userData.baseY + Math.sin(t * 0.6 + rk.userData.phase) * 0.3;
      rk.rotation.y = t * 0.05;
    }
    for (const b of birds) {
      const u = b.userData;
      const a = t * u.speed + u.offset;
      b.position.set(Math.cos(a) * u.radius, u.height + Math.sin(a * 2) * 0.5, -7 + Math.sin(a) * u.radius * 0.6);
      b.rotation.y = -a + Math.PI / 2;
      const flap = Math.sin(t * 6 + u.offset) * 0.5;
      u.wings[0].rotation.z = -flap;
      u.wings[1].rotation.z = flap;
    }
    for (const p of petals) {
      const u = p.userData;
      const q = (t * u.speed + u.phase) % 1;
      p.position.set(u.x + Math.sin(t * 0.8 + u.phase * 5) * 0.8, 4.8 - q * 5.2, u.z + Math.cos(t * 0.6 + u.phase * 3) * 0.5);
      p.rotation.set(t * 0.7 + u.phase, t * 0.9, t * 0.5);
      p.scale.setScalar(1 - Math.max(0, q - 0.85) * 4);
    }
    balloon.position.y = 6.2 + Math.sin(t * 0.45) * 0.55;
    balloon.position.x = -10.5 + Math.sin(t * 0.12) * 2.2;
    balloon.rotation.z = Math.sin(t * 0.5) * 0.04;
    sun.scale.setScalar(1 + Math.sin(t * 0.7) * 0.01);
  };

  return g;
}
