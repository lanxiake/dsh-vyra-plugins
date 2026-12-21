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

export function createBeachProps(kit) {
  const g = new THREE.Group();
  const hasScallop = hasIslandModel('scallop');
  const hasStarfish = hasIslandModel('starfish');
  const hasRockL = hasIslandModel('rockLarge');
  const hasRockS = hasIslandModel('rockSmall');

  /* ---------- 贝壳：三组，沿前景与角落成组摆放 ---------- */
  const shellGroups = [
    [[10.05, 23.02, 0.95], [10.42, 23.14, 0.7], [9.68, 23.12, 0.62], [10.86, 22.86, 0.58], [11.32, 22.72, 0.5]],
    [[1.52, 19.95, 0.8], [1.74, 20.24, 0.55], [1.32, 20.18, 0.48]],
    [[12.18, 21.66, 0.72], [15.52, 19.26, 0.66], [15.84, 18.62, 0.52], [14.42, 17.62, 0.46]],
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
  for (const [x, z, s, ry] of [[10.82, 23.08, 0.84, 0.4], [1.92, 20.04, 0.62, 1.9], [15.2, 19.82, 0.7, 2.6]]) {
    const conch = instantiateIslandModel('conch');
    if (!conch) break;
    conch.position.set(x, heightAt(x, z) + 0.01, z);
    conch.rotation.y = ry;
    conch.rotation.z = 0.12;
    conch.scale.setScalar(s);
    g.add(conch);
  }

  /* ---------- 海星 ---------- */
  for (const [x, z, s, ry] of [[10.68, 23.28, 0.62, 0.3]]) {
    const star = hasStarfish ? instantiateIslandModel('starfish') : starfishFallback(kit, 0xf08c63);
    star.position.set(x, heightAt(x, z) + 0.018, z);
    star.rotation.y = ry;
    star.rotation.x = -Math.PI / 2;
    star.scale.setScalar(hasStarfish ? s : s * 1.1);
    g.add(star);
  }

  /* ---------- 角落礁石 ---------- */
  const rockSpots = [
    [0.85, 21.1, 'rockL', 0.82, 0.4], [0.68, 20.62, 'rockS', 0.72, 1.6],
    [15.72, 20.35, 'rockL', 0.7, 2.2], [15.32, 20.62, 'rockS', 0.68, 0.7],
    [1.58, 17.4, 'rockS', 0.58, 2.8], [15.9, 16.1, 'rockS', 0.52, 1.1],
  ];
  for (const [x, z, key, s, ry] of rockSpots) {
    const model = instantiateIslandModel(key === 'rockL' ? 'rockLarge' : 'rockSmall');
    if (model) {
      model.position.set(x, heightAt(x, z) - 0.04, z);
      model.rotation.y = ry;
      model.scale.setScalar(s);
      g.add(model);
    } else if (key === 'rockL' && hasRockL) {
      /* 已在上方实例化 */
    } else if (key === 'rockS' && hasRockS) {
      /* 已在上方实例化 */
    } else {
      part(g, new THREE.DodecahedronGeometry(0.26 * s, 0), kit.mat(0xa9aaa4, { roughness: 0.95 }), [x, heightAt(x, z) + 0.08, z], [rnd(), ry, rnd()], [1.2, 0.75, 1]);
    }
  }

  /* ---------- 多肉 / 沙草：靠花架、厨房、码头入口少量点缀 ---------- */
  const plants = [
    [4.15, 20.45, 0.95], [8.0, 19.15, 0.75], [7.18, 22.62, 0.85],
    [11.72, 17.35, 0.8], [12.2, 18.15, 0.62], [14.92, 19.98, 0.7],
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
  for (const [x, z] of [[2.6, 19.8], [4.8, 21.7], [12.9, 18.0], [15.0, 20.55], [10.1, 18.2]]) {
    part(g, new THREE.SphereGeometry(0.09 + rnd() * 0.04, 6, 4), kit.mat(0xc9c4b8, { roughness: 0.95 }), [x, heightAt(x, z) + 0.03, z], [rnd(), rnd(), rnd()], [1.3, 0.55, 1]);
  }
  return g;
}