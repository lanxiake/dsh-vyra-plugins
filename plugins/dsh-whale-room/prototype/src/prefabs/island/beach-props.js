/**
 * 晴海无人小岛 · 沙滩散件（B″ 机位）
 * 贝壳、海星、鹅卵石、礁石、沙草、桌边小木箱。
 * 全部按 heightAt 贴在沙面上，不参与交互（纯背景）。
 * 坐标按 B″ 机位反解：前景左下 / 右下各一组礁石，泻湖右侧远处浅水礁石，前景散落贝壳海星。
 */

import * as THREE from 'three';
import { part, rnd } from '../kit.js';
import { heightAt } from './terrain.js';

/* ------------------------------------------------------------ 贝壳 */

function scallop(kit, color) {
  const g = new THREE.Group();
  const mat = kit.mat(color, { roughness: 0.72 });
  const ridge = kit.mat(0xffd9c9, { roughness: 0.72 });
  // 扇面（半个压扁的球）
  part(g, new THREE.SphereGeometry(0.15, 9, 4, 0, Math.PI * 2, 0, Math.PI / 2), mat, [0, 0, 0], [0, 0, 0], [1, 0.5, 0.92]);
  // 扇棱
  for (let i = -2; i <= 2; i++) {
    const a = i * 0.3;
    part(g, new THREE.BoxGeometry(0.02, 0.028, 0.15), ridge, [Math.sin(a) * 0.085, 0.042, -Math.cos(a) * 0.02 - 0.03], [0, a, 0]);
  }
  // 铰合部
  part(g, new THREE.ConeGeometry(0.05, 0.07, 5), mat, [0, 0.02, 0.13], [Math.PI / 2, 0, 0]);
  return g;
}

/* ------------------------------------------------------------ 海星 */

function starfish(kit, color) {
  const g = new THREE.Group();
  const mat = kit.mat(color, { roughness: 0.75 });
  for (let k = 0; k < 5; k++) {
    const arm = new THREE.Group();
    arm.rotation.y = (k / 5) * Math.PI * 2;
    part(arm, new THREE.ConeGeometry(0.05, 0.25, 4), mat, [0, 0.035, 0.125], [Math.PI / 2, 0, 0], [1, 1, 0.42]);
    g.add(arm);
  }
  part(g, new THREE.SphereGeometry(0.06, 6, 4), mat, [0, 0.035, 0], [0, 0, 0], [1, 0.5, 1]);
  return g;
}

/* ------------------------------------------------------------ 沙草 / 多肉植物 */

function tuft(kit, scale = 1, colorA = 0x8cc47a, colorB = 0xa9d68e) {
  const g = new THREE.Group();
  for (let k = 0; k < 5; k++) {
    const a = (k - 2) * 0.5;
    part(
      g,
      new THREE.ConeGeometry(0.05, 0.34 + (k % 2) * 0.14, 4),
      kit.mat(k % 2 ? colorA : colorB),
      [Math.sin(a) * 0.1, 0.16, Math.cos(a) * 0.06],
      [0.22 * (k - 2) * 0.4, k * 0.6, (k - 2) * 0.14],
    );
  }
  g.scale.setScalar(scale);
  return g;
}

/** 礁石边上的芦荟状多肉（叶片更宽、朝外放射） */
function aloe(kit, scale = 1) {
  const g = new THREE.Group();
  const leafA = kit.mat(0x7fb77a, { roughness: 0.8 });
  const leafB = kit.mat(0x9ccd8c, { roughness: 0.8 });
  for (let k = 0; k < 7; k++) {
    const a = (k / 7) * Math.PI * 2 + 0.3;
    const tilt = 0.55 + (k % 2) * 0.22;
    part(
      g,
      new THREE.ConeGeometry(0.075, 0.5, 4),
      k % 2 ? leafA : leafB,
      [Math.cos(a) * 0.16, 0.2, Math.sin(a) * 0.16],
      [Math.sin(a) * tilt, 0, -Math.cos(a) * tilt],
    );
  }
  part(g, new THREE.ConeGeometry(0.07, 0.42, 4), leafB, [0, 0.3, 0]);
  g.scale.setScalar(scale);
  return g;
}

export function createBeachProps(kit) {
  const g = new THREE.Group();

  /* ---------- 贝壳 / 海星 / 鹅卵石 ---------- */
  const shellColors = [0xffe0d6, 0xfff2e0, 0xf8dde4, 0xfdeacc, 0xffe9d2];
  const shellSpots = [
    [12.0, 21.2], [9.45, 20.65], [13.0, 19.6], [10.9, 17.0], [12.95, 16.55], [11.6, 21.4],
    [8.9, 20.9], [14.7, 17.9], [6.3, 21.6], [9.0, 17.4], [13.5, 16.1], [11.2, 19.35],
    [15.5, 17.3], [7.95, 22.05], [10.1, 21.75], [12.25, 18.25], [10.36, 22.55], [13.9, 18.2],
  ];
  for (let i = 0; i < shellSpots.length; i++) {
    const [x, z] = shellSpots[i];
    const sh = scallop(kit, shellColors[i % shellColors.length]);
    sh.position.set(x, heightAt(x, z) + 0.015, z);
    sh.rotation.y = rnd() * Math.PI * 2;
    sh.rotation.x = (rnd() - 0.5) * 0.3;
    // 前景的大贝壳放大，作为画面点缀
    sh.scale.setScalar((i === 16 ? 2.0 : 0.95) + rnd() * 0.5);
    g.add(sh);
  }
  const starSpots = [
    [11.4, 20.75, 0xff8a6b], [14.4, 19.65, 0xff9a72], [9.3, 21.55, 0xff7f66], [13.35, 18.85, 0xff9a72],
  ];
  for (const [x, z, c] of starSpots) {
    const st = starfish(kit, c);
    st.position.set(x, heightAt(x, z) + 0.01, z);
    st.rotation.y = rnd() * Math.PI * 2;
    st.scale.setScalar(1.15 + rnd() * 0.45);
    g.add(st);
  }
  const pebbleColors = [0xd9d2c2, 0xc7bfae, 0xe6dfd0, 0xb9b2a2];
  const pebbleSpots = [
    [10.2, 20.2], [12.4, 20.9], [8.4, 21.3], [13.6, 19.0], [9.8, 16.6], [11.4, 18.0],
    [14.0, 16.8], [7.2, 21.9], [12.9, 17.6], [10.6, 22.3], [15.0, 18.6], [8.2, 22.2],
    [11.8, 16.2], [13.1, 21.0], [9.2, 19.4],
  ];
  for (let i = 0; i < pebbleSpots.length; i++) {
    const [x, z] = pebbleSpots[i];
    const s = 0.12 + rnd() * 0.13;
    part(
      g,
      new THREE.DodecahedronGeometry(s, 0),
      kit.mat(pebbleColors[i % pebbleColors.length]),
      [x, heightAt(x, z) + s * 0.4, z],
      [rnd(), rnd(), rnd()],
      [1.2, 0.7, 1],
    );
  }

  /* ---------- 礁石 ---------- */
  const rockColors = [0x9a9484, 0x8b8f82, 0xa6a091, 0x7f8a84];
  const rockSpots = [
    // 左下角前景礁石群（贴着画面左下角）
    [7.55, 0.14, 22.55, 1.15, [0.3, 0.5, 0.1], 0, 0.72],
    [8.75, 0.06, 23.15, 0.95, [0.2, 1.1, 0.35], 1, 0.7],
    [9.55, 0.02, 22.45, 0.68, [0.4, 0.2, 0.1], 2, 0.68],
    [6.75, 0.02, 21.75, 0.66, [0.15, 0.7, 0.25], 3, 0.68],
    // 右下角前景礁石群
    [16.15, 0.14, 18.75, 1.05, [0.25, 0.35, 0.15], 1, 0.7],
    [15.15, 0.04, 19.55, 0.78, [0.5, 0.8, 0.2], 2, 0.68],
    [16.45, 0.02, 19.7, 0.6, [0.2, 1.2, 0.3], 0, 0.7],
    // 泻湖外侧浅水里的礁石
    [13.9, -0.7, 8.98, 1.0, [0.3, 0.4, 0.2], 2, 0.8],
    [14.65, -0.74, 6.9, 0.8, [0.2, 0.9, 0.1], 0, 0.8],
    [15.9, -0.72, 9.7, 0.66, [0.4, 0.6, 0.25], 1, 0.8],
  ];
  for (const [x, y, z, s, rot, ci, flat] of rockSpots) {
    part(
      g,
      new THREE.DodecahedronGeometry(0.62, 0),
      kit.mat(rockColors[ci % rockColors.length]),
      [x, y, z],
      rot,
      [s * 1.3, s * flat, s],
    );
  }

  /* ---------- 沙草 / 多肉（礁石边上） ---------- */
  const plantSpots = [
    [7.4, 22.1, 1.05], [8.3, 22.75, 0.85], [9.95, 22.1, 0.8],
    [15.55, 19.35, 1.0], [16.4, 19.15, 0.85], [14.75, 19.95, 0.75],
    [6.3, 20.9, 0.8], [11.25, 17.3, 0.7],
  ];
  for (const [x, z, s] of plantSpots) {
    const t = aloe(kit, s);
    t.position.set(x, heightAt(x, z) - 0.01, z);
    t.rotation.y = rnd() * Math.PI * 2;
    g.add(t);
  }
  const tuftSpots = [
    [8.05, 21.7, 0.85], [16.05, 20.0, 0.8], [12.6, 15.9, 0.7], [10.2, 17.8, 0.65],
  ];
  for (const [x, z, s] of tuftSpots) {
    const t = tuft(kit, s);
    t.position.set(x, heightAt(x, z) - 0.01, z);
    t.rotation.y = rnd() * Math.PI * 2;
    g.add(t);
  }

  /* ---------- 工位边的小木箱（装饰） ---------- */
  const crate = (x, z, rot, s = 1) => {
    const c = new THREE.Group();
    const wood = kit.mat(0xd9b98e);
    const woodDark = kit.mat(0xb9966b);
    part(c, new THREE.BoxGeometry(0.52, 0.4, 0.42), wood, [0, 0.2, 0]);
    part(c, new THREE.BoxGeometry(0.56, 0.06, 0.46), woodDark, [0, 0.42, 0]);
    part(c, new THREE.BoxGeometry(0.56, 0.06, 0.46), woodDark, [0, 0.04, 0]);
    part(c, new THREE.BoxGeometry(0.06, 0.42, 0.46), woodDark, [-0.24, 0.22, 0]);
    part(c, new THREE.BoxGeometry(0.06, 0.42, 0.46), woodDark, [0.24, 0.22, 0]);
    c.position.set(x, heightAt(x, z), z);
    c.rotation.y = rot;
    c.scale.setScalar(s);
    return c;
  };
  g.add(crate(3.95, 21.25, 0.5, 1.0));
  g.add(crate(3.65, 20.95, -0.3, 0.8));
  g.add(crate(2.55, 20.55, 0.3, 0.9));

  return g;
}