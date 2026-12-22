/**
 * 晴海无人小岛 · 沙滩点缀（v0.7 海岛慢生活）
 * 大幅精简散件：只在角落与步道边放少量成组的贝壳 / 海星 / 礁石 / 多肉，
 * 中央留白给花架工位、厨房、码头与篝火休闲区。
 */

import * as THREE from 'three';
import { part, rnd } from '../kit.js';
import { heightAt } from './terrain.js';
import { hasIslandModel, instantiateIslandModel } from './assets.js';

function scallopFallback(kit, color) {
  const g = new THREE.Group();
  const mat = kit.mat(color, { roughness: 0.72 });
  part(g, new THREE.SphereGeometry(0.15, 9, 4, 0, Math.PI * 2, 0, Math.PI / 2), mat, [0, 0, 0], [0, 0, 0], [1, 0.5, 0.92]);
  for (let i = -2; i <= 2; i++) {
    const a = i * 0.3;
    part(g, new THREE.BoxGeometry(0.02, 0.028, 0.15), kit.mat(0xffd9c9), [Math.sin(a) * 0.085, 0.042, -Math.cos(a) * 0.02 - 0.03], [0, a, 0]);
  }
  return g;
}

function starfishFallback(kit, color) {
  const g = new THREE.Group();
  const mat = kit.mat(color, { roughness: 0.75 });
  for (let k = 0; k < 5; k++) {
    const arm = new THREE.Group();
    arm.rotation.y = (k / 5) * Math.PI * 2;
    part(arm, new THREE.ConeGeometry(0.055, 0.25, 4), mat, [0, 0.035, 0.125], [Math.PI / 2, 0, 0], [1, 1, 0.42]);
    g.add(arm);
  }
  part(g, new THREE.SphereGeometry(0.06, 6, 4), mat, [0, 0.035, 0], [0, 0, 0], [1, 0.5, 1]);
  return g;
}

function aloeFallback(kit, scale = 1) {
  const g = new THREE.Group();
  const leafA = kit.mat(0x7fb77a, { roughness: 0.8 });
  const leafB = kit.mat(0x9ccd8c, { roughness: 0.8 });
  for (let k = 0; k < 7; k++) {
    const a = (k / 7) * Math.PI * 2 + 0.3;
    const tilt = 0.55 + (k % 2) * 0.22;
    part(g, new THREE.ConeGeometry(0.07, 0.44, 4), k % 2 ? leafA : leafB, [Math.cos(a) * 0.14, 0.18, Math.sin(a) * 0.14], [Math.sin(a) * tilt, 0, -Math.cos(a) * tilt]);
  }
  g.scale.setScalar(scale);
  return g;
}

/* ------------------------------------------------------------ 冲浪板 + 救生圈架（v6：泻湖远岸右侧） */

function surfboard(kit) {
  const g = new THREE.Group();
  // 板身：上尖下圆，用拉伸的圆角轮廓
  const shape = new THREE.Shape();
  shape.moveTo(-0.23, 0.05);
  shape.lineTo(-0.23, 1.25);
  shape.quadraticCurveTo(-0.2, 1.62, 0, 1.78);
  shape.quadraticCurveTo(0.2, 1.62, 0.23, 1.25);
  shape.lineTo(0.23, 0.05);
  shape.quadraticCurveTo(0.22, -0.02, 0, -0.02);
  shape.quadraticCurveTo(-0.22, -0.02, -0.23, 0.05);
  const geo = new THREE.ExtrudeGeometry(shape, { depth: 0.06, bevelEnabled: false, curveSegments: 10 });
  geo.translate(0, 0, -0.03);
  part(g, geo, kit.mat(0x3f9fd0, { roughness: 0.45 }), [0, 0, 0]);
  // 白色中线 + 尾鳍
  part(g, new THREE.BoxGeometry(0.07, 1.62, 0.066), kit.mat(0xfffaf0, { roughness: 0.5 }), [0, 0.83, 0]);
  part(g, new THREE.ConeGeometry(0.07, 0.2, 4), kit.mat(0x2b7fb0), [0, 0.14, -0.07], [-Math.PI / 2, 0, 0], [0.5, 1, 1]);
  return g;
}

function lifeRingStand(kit) {
  const g = new THREE.Group();
  const wood = kit.mat(0xe2c8a0);
  const woodDark = kit.mat(0xc4a67c);
  for (const x of [-0.36, 0.36]) part(g, new THREE.BoxGeometry(0.08, 1.02, 0.08), wood, [x, 0.51, 0]);
  part(g, new THREE.BoxGeometry(0.9, 0.08, 0.1), woodDark, [0, 1.0, 0]);
  part(g, new THREE.BoxGeometry(0.8, 0.06, 0.08), woodDark, [0, 0.22, 0]);
  // 救生圈：白色圈 + 四段珊瑚红
  const ring = new THREE.Group();
  ring.position.set(0, 0.66, 0.09);
  part(ring, new THREE.TorusGeometry(0.29, 0.085, 8, 24), kit.mat(0xfffaf0, { roughness: 0.6 }));
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    part(ring, new THREE.TorusGeometry(0.29, 0.09, 8, 6, 0.5), kit.mat(0xe8674f, { roughness: 0.6 }), [0, 0, 0], [0, 0, a - 0.25]);
  }
  g.add(ring);
  return g;
}

export function createBeachProps(kit) {
  const g = new THREE.Group();
  const hasScallop = hasIslandModel('scallop');
  const hasStarfish = hasIslandModel('starfish');

  /* ---------- 贝壳：前景一组（v6：栈道右侧沙地） ---------- */
  const shellGroups = [
    [[7.82, 27.22, 0.95], [8.16, 27.36, 0.72], [7.58, 27.42, 0.62], [8.42, 27.12, 0.55]],
  ];
  const shellColors = [0xffe0d6, 0xfff2e0, 0xf8dde4, 0xfdeacc, 0xffe9d2];
  let idx = 0;
  for (const group of shellGroups) {
    for (const [x, z, s] of group) {
      const sh = hasScallop ? instantiateIslandModel('scallop') : scallopFallback(kit, shellColors[idx % shellColors.length]);
      sh.scale.setScalar(hasScallop ? s * 0.52 : s * 1.1);
      sh.position.set(x, heightAt(x, z) + 0.012, z);
      sh.rotation.y = rnd() * Math.PI * 2;
      sh.rotation.x = (rnd() - 0.5) * 0.18;
      g.add(sh);
      idx++;
    }
  }
  // 海螺
  for (const [x, z, s, ry] of [[8.02, 27.52, 0.84, 0.4]]) {
    const conch = instantiateIslandModel('conch');
    if (!conch) break;
    conch.position.set(x, heightAt(x, z) + 0.01, z);
    conch.rotation.y = ry;
    conch.rotation.z = 0.12;
    conch.scale.setScalar(s);
    g.add(conch);
  }

  /* ---------- 海星 ---------- */
  for (const [x, z, s, ry] of [[8.32, 27.3, 0.62, 0.3]]) {
    const star = hasStarfish ? instantiateIslandModel('starfish') : starfishFallback(kit, 0xf08c63);
    star.position.set(x, heightAt(x, z) + 0.018, z);
    star.rotation.y = ry;
    star.rotation.x = -Math.PI / 2;
    star.scale.setScalar(hasStarfish ? s : s * 1.1);
    g.add(star);
  }

  /* ---------- 礁石：前景右下大岩石 + 厨房左侧两块小石头（v6） ---------- */
  const rockSpots = [
    [12.94, 27.18, 'rockSmall', 1.5, 1.2], [13.72, 27.36, 'rockLarge', 0.9, 0.3],
    [3.13, 24.73, 'rockSmall', 0.8, 2.4], [3.66, 24.88, 'rockLarge', 0.62, 0.9],
  ];
  for (const [x, z, key, s, ry] of rockSpots) {
    const model = instantiateIslandModel(key === 'rockLarge' ? 'rockLarge' : 'rockSmall');
    if (model) {
      model.position.set(x, heightAt(x, z) - 0.04, z);
      model.rotation.y = ry;
      model.scale.setScalar(s);
      g.add(model);
    } else {
      part(g, new THREE.DodecahedronGeometry(0.26 * s, 0), kit.mat(0xa9aaa4, { roughness: 0.95 }), [x, heightAt(x, z) + 0.08, z], [rnd(), ry, rnd()], [1.2, 0.75, 1]);
    }
  }

  /* ---------- 冲浪板 + 救生圈架（泻湖远岸） ---------- */
  const board = surfboard(kit);
  board.position.set(16.75, heightAt(16.75, 13.51) - 0.12, 13.51);
  board.rotation.set(-0.16, 0.35, 0.08);
  g.add(board);
  const ringStand = lifeRingStand(kit);
  ringStand.position.set(17.17, heightAt(17.17, 14.61) - 0.03, 14.61);
  ringStand.rotation.y = -0.2;
  g.add(ringStand);

  /* ---------- 多肉 / 沙草：少量点缀在道具与步道旁 ---------- */
  const plants = [
    [2.25, 23.75, 0.9], [7.75, 23.5, 0.75], [9.95, 21.05, 0.7], [12.45, 21.3, 0.8], [5.0, 24.5, 0.7],
  ];
  for (let i = 0; i < plants.length; i++) {
    const [x, z, s] = plants[i];
    const p = hasIslandModel('succulent') ? instantiateIslandModel('succulent') : aloeFallback(kit, 1);
    p.position.set(x, heightAt(x, z) + 0.01, z);
    p.rotation.y = rnd() * Math.PI * 2;
    p.scale.setScalar(hasIslandModel('succulent') ? s * 0.9 : s * 0.75);
    g.add(p);
  }
  // 少量卵石
  for (const [x, z] of [[2.6, 23.3], [8.9, 26.2], [12.6, 26.4], [15.4, 20.9], [10.1, 20.2]]) {
    part(g, new THREE.SphereGeometry(0.09 + rnd() * 0.04, 6, 4), kit.mat(0xc9c4b8, { roughness: 0.95 }), [x, heightAt(x, z) + 0.03, z], [rnd(), rnd(), rnd()], [1.3, 0.55, 1]);
  }
  return g;
}