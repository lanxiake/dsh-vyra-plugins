/**
 * 晴海无人小岛 · 沙滩散件（B″ 机位）
 * 贝壳、海星、鹅卵石、礁石、多肉沙草、木箱、花箱、沙滩篮、小木凳。
 * 优先使用 Blender 制作/重着色的 GLB 资产；未加载时回退到旧程序化几何体。
 * 全部按 heightAt 贴在沙面上，不参与交互（纯背景）。
 */

import * as THREE from 'three';
import { part, rnd } from '../kit.js';
import { heightAt } from './terrain.js';
import { hasIslandModel, instantiateIslandModel } from './assets.js';

/* ------------------------------------------------------------ 程序化兜底：贝壳 */

function scallopFallback(kit, color) {
  const g = new THREE.Group();
  const mat = kit.mat(color, { roughness: 0.72 });
  const ridge = kit.mat(0xffd9c9, { roughness: 0.72 });
  part(g, new THREE.SphereGeometry(0.15, 9, 4, 0, Math.PI * 2, 0, Math.PI / 2), mat, [0, 0, 0], [0, 0, 0], [1, 0.5, 0.92]);
  for (let i = -2; i <= 2; i++) {
    const a = i * 0.3;
    part(g, new THREE.BoxGeometry(0.02, 0.028, 0.15), ridge, [Math.sin(a) * 0.085, 0.042, -Math.cos(a) * 0.02 - 0.03], [0, a, 0]);
  }
  part(g, new THREE.ConeGeometry(0.05, 0.07, 5), mat, [0, 0.02, 0.13], [Math.PI / 2, 0, 0]);
  return g;
}

/* ------------------------------------------------------------ 程序化兜底：海星 */

function starfishFallback(kit, color) {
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

/* ------------------------------------------------------------ 程序化兜底：沙草 / 多肉 */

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

function aloeFallback(kit, scale = 1) {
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

function crateFallback(kit, s = 1) {
  const c = new THREE.Group();
  const wood = kit.mat(0xd9b98e);
  const woodDark = kit.mat(0xb9966b);
  part(c, new THREE.BoxGeometry(0.52, 0.4, 0.42), wood, [0, 0.2, 0]);
  part(c, new THREE.BoxGeometry(0.56, 0.06, 0.46), woodDark, [0, 0.42, 0]);
  part(c, new THREE.BoxGeometry(0.56, 0.06, 0.46), woodDark, [0, 0.04, 0]);
  part(c, new THREE.BoxGeometry(0.06, 0.42, 0.46), woodDark, [-0.24, 0.22, 0]);
  part(c, new THREE.BoxGeometry(0.06, 0.42, 0.46), woodDark, [0.24, 0.22, 0]);
  c.scale.setScalar(s);
  return c;
}

/* ------------------------------------------------------------ 组装 */

export function createBeachProps(kit) {
  const g = new THREE.Group();
  const hasScallop = hasIslandModel('scallop');
  const hasStarfish = hasIslandModel('starfish');
  const hasSucculent = hasIslandModel('succulent');

  /* ---------- 扇贝 / 海螺 / 海星 ---------- */
  const shellColors = [0xffe0d6, 0xfff2e0, 0xf8dde4, 0xfdeacc, 0xffe9d2];
  const shellSpots = [
    [12.0, 21.2], [9.45, 20.65], [13.0, 19.6], [10.9, 17.0], [12.95, 16.55], [11.6, 21.4],
    [8.9, 20.9], [14.7, 17.9], [6.3, 21.6], [9.0, 17.4], [13.5, 16.1], [11.2, 19.35],
    [15.5, 17.3], [7.95, 22.05], [10.1, 21.75], [12.25, 18.25], [10.36, 22.55], [13.9, 18.2],
  ];
  for (let i = 0; i < shellSpots.length; i++) {
    const [x, z] = shellSpots[i];
    let sh;
    if (hasScallop) {
      sh = instantiateIslandModel('scallop');
      // 模型宽约 0.68m；前景第 17 个放大成主视觉贝壳
      sh.scale.setScalar(i === 16 ? 1.02 : 0.4 + rnd() * 0.22);
    } else {
      sh = scallopFallback(kit, shellColors[i % shellColors.length]);
      sh.scale.setScalar((i === 16 ? 2.0 : 0.95) + rnd() * 0.5);
    }
    sh.position.set(x, heightAt(x, z) + 0.012, z);
    sh.rotation.y = rnd() * Math.PI * 2;
    sh.rotation.x = (rnd() - 0.5) * 0.24;
    g.add(sh);
  }

  // Poly Haven Lambis 海螺：前景大贝壳，低模重着色
  const conchSpots = [
    [11.18, 22.18, 1.08, 0.4], [12.85, 18.55, 0.82, 1.9], [9.05, 19.55, 0.68, 2.6],
  ];
  for (const [x, z, s, ry] of conchSpots) {
    const conch = instantiateIslandModel('conch');
    if (!conch) break;
    conch.position.set(x, heightAt(x, z) + 0.01, z);
    conch.rotation.y = ry;
    conch.rotation.z = 0.12;
    conch.scale.setScalar(s);
    g.add(conch);
  }

  const starSpots = [
    [11.4, 20.75, 0xff8a6b], [14.4, 19.65, 0xff9a72], [9.3, 21.55, 0xff7f66], [13.35, 18.85, 0xff9a72],
  ];
  for (const [x, z, c] of starSpots) {
    let st;
    if (hasStarfish) {
      st = instantiateIslandModel('starfish');
      st.scale.setScalar(0.52 + rnd() * 0.24);
    } else {
      st = starfishFallback(kit, c);
      st.scale.setScalar(1.15 + rnd() * 0.45);
    }
    st.position.set(x, heightAt(x, z) + 0.008, z);
    st.rotation.y = rnd() * Math.PI * 2;
    g.add(st);
  }

  /* ---------- 鹅卵石 ---------- */
  const pebbleColors = [0xd9d2c2, 0xc7bfae, 0xe6dfd0, 0xb9b2a2];
  const pebbleSpots = [
    [10.2, 20.2], [12.4, 20.9], [8.4, 21.3], [13.6, 19.0], [9.8, 16.6], [11.4, 18.0],
    [14.0, 16.8], [7.2, 21.9], [12.9, 17.6], [10.6, 22.3], [15.0, 18.6], [8.2, 22.2],
    [11.8, 16.2], [13.1, 21.0], [9.2, 19.4],
  ];
  for (let i = 0; i < pebbleSpots.length; i++) {
    const [x, z] = pebbleSpots[i];
    const s = 0.1 + rnd() * 0.11;
    part(
      g,
      new THREE.DodecahedronGeometry(s, 0),
      kit.mat(pebbleColors[i % pebbleColors.length]),
      [x, heightAt(x, z) + s * 0.35, z],
      [rnd(), rnd(), rnd()],
      [1.2, 0.65, 1],
    );
  }

  /* ---------- 礁石：Poly Haven rock_09 / moon_rock_03 低模重着色 ---------- */
  const hasRock = hasIslandModel('rockLarge') && hasIslandModel('rockSmall');
  const rockColors = [0x9a9484, 0x8b8f82, 0xa6a091, 0x7f8a84];
  const rockSpots = [
    // 左下角前景礁石群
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
  if (hasRock) {
    for (let i = 0; i < rockSpots.length; i++) {
      const [x, y, z, s, rot, ci, flat] = rockSpots[i];
      const key = ci % 2 === 0 ? 'rockLarge' : 'rockSmall';
      const rock = instantiateIslandModel(key);
      rock.position.set(x, y, z);
      rock.rotation.set(rot[0], rot[1], rot[2]);
      // 大石基准宽 1.15m / 小石 0.72m，按旧散件体量换算并保留扁平比例
      rock.scale.set(s * 1.14, s * flat * 1.12, s * 1.14);
      g.add(rock);
    }
  } else {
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
  }

  /* ---------- 多肉 / 沙草（礁石边上） ---------- */
  const plantSpots = [
    [7.4, 22.1, 1.05], [8.3, 22.75, 0.85], [9.95, 22.1, 0.8],
    [15.55, 19.35, 1.0], [16.4, 19.15, 0.85], [14.75, 19.95, 0.75],
    [6.3, 20.9, 0.8], [11.25, 17.3, 0.7],
  ];
  for (const [x, z, s] of plantSpots) {
    let t;
    if (hasSucculent) {
      t = instantiateIslandModel('succulent');
      t.scale.setScalar(s * 1.18);
    } else {
      t = aloeFallback(kit, s);
    }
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

  /* ---------- 工位边的小木箱（Poly Haven wooden_crate_01 低模重着色） ---------- */
  const hasCrate = hasIslandModel('crate');
  const crateSpots = [
    [3.95, 21.25, 0.5, 1.0],
    [3.65, 20.95, -0.3, 0.8],
    [2.55, 20.55, 0.3, 0.9],
  ];
  for (const [x, z, rot, s] of crateSpots) {
    const c = hasCrate ? instantiateIslandModel('crate') : crateFallback(kit, s);
    if (hasCrate) c.scale.setScalar(s * 0.84);
    c.position.set(x, heightAt(x, z), z);
    c.rotation.y = rot;
    g.add(c);
  }

  /* ---------- 新增大件氛围道具：花箱 + 多肉、沙滩篮、小木凳 ---------- */
  const planter = instantiateIslandModel('planter');
  if (planter) {
    const cluster = new THREE.Group();
    const px = 4.42;
    const pz = 20.72;
    cluster.position.set(px, heightAt(px, pz), pz);
    cluster.rotation.y = 0.42;
    planter.scale.setScalar(0.82);
    cluster.add(planter);
    if (hasSucculent) {
      for (const [lx, lz, ss] of [[-0.2, 0.02, 0.5], [0.16, -0.04, 0.58], [0.36, 0.06, 0.42]]) {
        const su = instantiateIslandModel('succulent');
        su.position.set(lx, 0.17, lz);
        su.rotation.y = lx * 4.0;
        su.scale.setScalar(ss);
        cluster.add(su);
      }
    }
    g.add(cluster);
  }

  const basket = instantiateIslandModel('basket');
  if (basket) {
    const bx = 13.55;
    const bz = 18.35;
    basket.position.set(bx, heightAt(bx, bz), bz);
    basket.rotation.y = 0.55;
    basket.scale.setScalar(0.82);
    g.add(basket);
  }

  const stool = instantiateIslandModel('stool');
  if (stool) {
    const sx = 9.72;
    const sz = 19.72;
    stool.position.set(sx, heightAt(sx, sz), sz);
    stool.rotation.y = 0.5;
    stool.scale.setScalar(0.86);
    g.add(stool);
  }

  return g;
}