/**
 * 晴海小岛 · 浅色木板步道
 * 从前景蜿蜒到花架工位 / 厨房 / 钓鱼码头 / 篝火休闲区，贴沙面铺设。
 */

import * as THREE from 'three';
import { part, rnd } from '../kit.js';
import { heightAt } from './terrain.js';

const PATHS = [
  // 主干：前景 → 岛中央
  [[11.95, 23.35], [11.55, 22.15], [10.7, 21.1], [9.9, 20.0], [9.35, 18.9], [8.95, 17.95]],
  // 主干 → 花架工位平台
  [[9.9, 20.0], [9.1, 19.85], [8.35, 19.75], [7.7, 19.75]],
  // 主干 → 海边厨房
  [[10.7, 21.1], [9.65, 21.8], [8.6, 22.15], [7.95, 22.3]],
  // 主干 → 钓鱼码头入口
  [[9.9, 20.0], [10.65, 19.0], [11.15, 18.0], [11.3, 17.15]],
  // 主干 → 篝火 / 躺椅休闲区
  [[11.55, 22.15], [12.55, 21.35], [13.5, 20.55], [14.2, 19.75]],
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
        new THREE.BoxGeometry(0.62 + rnd() * 0.04, 0.065, 0.25 + rnd() * 0.025),
        i % 3 === 0 ? matB : matA,
        [p.x + (rnd() - 0.5) * 0.03, y, p.z],
        [0, Math.atan2(tan.x, tan.z) + (rnd() - 0.5) * 0.07, (rnd() - 0.5) * 0.025],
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
        new THREE.BoxGeometry(0.68, 0.05, 0.08),
        matEdge,
        [p.x, heightAt(p.x, p.z) + 0.012, p.z],
        [0, Math.atan2(tan.x, tan.z), 0],
      );
    }
  }
  return g;
}