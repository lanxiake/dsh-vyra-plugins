/**
 * 晴海小岛 · 浅色木板步道
 * 从前景蜿蜒到花架工位 / 厨房 / 钓鱼码头 / 篝火休闲区，贴沙面铺设。
 */

import * as THREE from 'three';
import { part, rnd } from '../kit.js';
import { getIslandTexture } from './assets.js';
import { heightAt } from './terrain.js';

const PATHS = [
  // 主干：前景 → 岛中央 → 花架工位平台台阶
  [[10.5, 27.8], [9.6, 25.4], [9.0, 22.9], [8.1, 21.6], [6.95, 20.6]],
  // 主干 → 钓鱼码头入口
  [[9.0, 22.7], [9.7, 21.7], [10.26, 20.84]],
  // 主干 → 海边厨房右端
  [[9.6, 25.4], [8.2, 26.0], [6.95, 26.6]],
  // 厨房 → 前景左下
  [[6.95, 26.6], [6.2, 27.2], [5.63, 27.9]],
];

// Share arc-length samples between the mesh and the walkable surface. The
// narrow seams are bridged so feet do not bob on every plank.
const paths = PATHS.map(path => {
  const curve = new THREE.CatmullRomCurve3(path.map(([x, z]) => new THREE.Vector3(x, 0, z)));
  const count = Math.max(2, Math.round(curve.getLength() / .34));
  const boards = Array.from({ length: count + 1 }, (_, i) => {
    const p = curve.getPointAt(i / count), tan = curve.getTangentAt(i / count);
    return { p, tan, y: heightAt(p.x, p.z) + .022 };
  });
  return { curve, boards };
});

export function boardwalkY(x, z, sand) {
  if (x < 4.8 || x > 11.4 || z < 19.8 || z > 28.7) return sand;
  let top = sand;
  for (const { boards } of paths) for (const { p, tan, y } of boards) {
    const dx = x - p.x, dz = z - p.z;
    const across = Math.abs(dx * tan.z - dz * tan.x);
    if (across > .75 || Math.abs(dx * tan.x + dz * tan.z) > .25) continue;
    const edge = THREE.MathUtils.smoothstep(across, .55, .75);
    top = Math.max(top, THREE.MathUtils.lerp(y + .0325, sand, edge));
  }
  return top;
}

const WOOD_A = 0xe6c89a;
const WOOD_B = 0xd9b883;
const WOOD_EDGE = 0xc7a06c;

export function createBoardwalk(kit) {
  const g = new THREE.Group();
  g.name = 'boardwalk';
  const map = getIslandTexture('wood');
  const matA = new THREE.MeshStandardMaterial({ color: map ? 0xfff3dc : WOOD_A, map, roughness: .8 });
  const matB = new THREE.MeshStandardMaterial({ color: map ? 0xf2debd : WOOD_B, map, roughness: .86 });
  const matEdge = kit.mat(WOOD_EDGE, { roughness: 0.9 });

  for (const { curve, boards } of paths) {
    for (const [i, { p, tan, y }] of boards.entries()) {
      const plank = part(
        g,
        new THREE.BoxGeometry(1.26 + rnd() * 0.06, 0.065, 0.27 + rnd() * 0.02),
        i % 3 === 0 ? matB : matA,
        [p.x + (rnd() - 0.5) * 0.04, y, p.z],
        [0, Math.atan2(tan.x, tan.z) + (rnd() - 0.5) * 0.05, (rnd() - 0.5) * 0.02],
      );
      plank.castShadow = false;
      plank.receiveShadow = true;
    }
    // 两端的短边木条，视觉上收边
    for (const u of [0.02, 0.98]) {
      const p = curve.getPoint(u);
      const tan = curve.getTangent(u);
      part(
        g,
        new THREE.BoxGeometry(1.34, 0.05, 0.08),
        matEdge,
        [p.x, heightAt(p.x, p.z) + 0.012, p.z],
        [0, Math.atan2(tan.x, tan.z), 0],
      );
    }
  }
  return g;
}