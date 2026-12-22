/**
 * 晴海小岛 · 浅色木板步道
 * 从前景蜿蜒到花架工位 / 厨房 / 钓鱼码头 / 篝火休闲区，贴沙面铺设。
 */

import * as THREE from 'three';
import { part, rnd } from '../kit.js';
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

const WOOD_A = 0xe6c89a;
const WOOD_B = 0xd9b883;
const WOOD_EDGE = 0xc7a06c;

export function createBoardwalk(kit) {
  const g = new THREE.Group();
  g.name = 'boardwalk';
  const matA = kit.mat(WOOD_A, { roughness: 0.88 });
  const matB = kit.mat(WOOD_B, { roughness: 0.9 });
  const matEdge = kit.mat(WOOD_EDGE, { roughness: 0.9 });

  for (const path of PATHS) {
    const curve = new THREE.CatmullRomCurve3(path.map(([x, z]) => new THREE.Vector3(x, 0, z)));
    const length = curve.getLength();
    const spacing = 0.34;
    const count = Math.max(2, Math.round(length / spacing));
    for (let i = 0; i <= count; i++) {
      const u = i / count;
      const p = curve.getPoint(u);
      const tan = curve.getTangent(u);
      const y = heightAt(p.x, p.z) + 0.022;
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