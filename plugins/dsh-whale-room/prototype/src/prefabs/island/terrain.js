/**
 * 晴海无人小岛 · 沙滩地形（B″ 海滩工位）
 *
 * 岛体是一个大椭圆：相机站在岛的南侧高处朝西北俯看，
 * 画面里从下到上依次是：前景大沙滩（工位 + 吊床）→ 右侧泻湖 → 浅海（低多边形碎面）→ 开阔大海 → 天际线。
 * 地形用一张 heightfield 网格 + 顶点色：湿沙 → 干沙（带波纹色带）→ 泻湖洼地。
 */

import * as THREE from 'three';
import { getIslandTexture } from './assets.js';

export const ISLAND = {
  cx: 5.2,
  cz: 16.2,
  rx: 14.0,
  rz: 9.4,
  waterY: -0.62,
  // 地形网格覆盖范围（比椭圆略大一圈）
  minX: -9.4,
  maxX: 20.4,
  minZ: 6.2,
  maxZ: 26.4,
  segX: 72,
  segZ: 50,
};

/** 右侧泻湖（地形在这里挖一个浅洼，右端与外海相接；critters 往里面放水和小鱼） */
export const POOL = {
  x: 14.2,
  z: 13.4,
  rx: 4.8,
  rz: 2.2,
  floorY: -0.44,
  waterY: -0.06,
};

const smooth = (t) => t * t * (3 - 2 * t);
const clamp01 = (v) => Math.min(1, Math.max(0, v));

/** 归一化的椭圆距离：1.0 = 岸线，<1 在岛上，>1 在海里 */
export function islandDist(x, z) {
  return Math.hypot((x - ISLAND.cx) / ISLAND.rx, (z - ISLAND.cz) / ISLAND.rz);
}

/** 泻湖归一化距离：1.0 = 池边 */
export function poolDist(x, z) {
  return Math.hypot((x - POOL.x) / POOL.rx, (z - POOL.z) / POOL.rz);
}

/** 地形高度（世界 y） */
export function heightAt(x, z) {
  const d = islandDist(x, z);
  // 海底 -1.7 → 沙面 0.05（在 d≈0.93 处上岸）
  const t = clamp01((1.17 - d) / 0.24);
  let h = -1.7 + smooth(t) * 1.75;

  if (d < 0.94) {
    // 沙滩轻微起伏
    h += Math.sin(x * 0.55 + 0.6) * Math.cos(z * 0.48 - 0.2) * 0.035;
    h += Math.sin(x * 0.23 + z * 0.19) * 0.03;

    // 泻湖浅洼
    const pd = poolDist(x, z);
    if (pd < 1.3) {
      const k = smooth(clamp01((1.3 - pd) / 0.36));
      h = h + (POOL.floorY - h) * k;
    }
  }
  return h;
}

const C_WET = new THREE.Color(0xdcc7a8);
const C_SAND = new THREE.Color(0xf3e1c2);
const C_DRY = new THREE.Color(0xfaf0da);
const C_POOL = new THREE.Color(0x6fd6cc);
const _c = new THREE.Color();

function colorAt(x, z, h) {
  const d = islandDist(x, z);
  // 湿沙（水下 / 浪线附近）→ 干沙
  const wetK = clamp01((h + 0.62) / 0.42); // 0 在水下，1 在干沙
  if (h < 0.02) _c.copy(C_WET).lerp(C_SAND, clamp01(wetK));
  else _c.copy(C_SAND).lerp(C_DRY, clamp01((h - 0.02) / 0.1));
  // 沙纹：顺着岸线的大尺度浅色带 + 细碎斑驳，让大片沙面有层次
  const wave = Math.sin(x * 0.34 + z * 0.46 + Math.sin(x * 0.21) * 2.0);
  const streak = 0.5 + 0.5 * Math.sin(x * 0.9 + z * 0.35) * Math.cos(z * 0.7 - x * 0.2);
  _c.multiplyScalar(0.955 + wave * 0.042 + streak * 0.026);
  // 泻湖底：青绿色浅水底（让水面下透出绿松石色）
  if (d < 0.94 && poolDist(x, z) < 1.06) {
    const k = clamp01((1.06 - poolDist(x, z)) / 0.3);
    _c.lerp(C_POOL, 0.6 + k * 0.3);
  }
  return _c;
}

export function createTerrain(kit) {
  const { minX, maxX, minZ, maxZ, segX, segZ } = ISLAND;
  const w = maxX - minX;
  const dpt = maxZ - minZ;
  const geo = new THREE.PlaneGeometry(w, dpt, segX, segZ);
  geo.rotateX(-Math.PI / 2);
  geo.translate((minX + maxX) / 2, 0, (minZ + maxZ) / 2);

  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const sandMap = getIslandTexture('sand');
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const h = heightAt(x, z);
    pos.setY(i, h);
    const c = colorAt(x, z, h);
    if (sandMap) {
      // 贴图已经提供奶油沙底色，顶点色改为「干湿/泻湖」乘数，避免叠加变脏
      colors[i * 3] = clamp01((c.r / C_SAND.r) * 0.96);
      colors[i * 3 + 1] = clamp01((c.g / C_SAND.g) * 0.96);
      colors[i * 3 + 2] = clamp01((c.b / C_SAND.b) * 0.96);
    } else {
      colors[i * 3] = c.r;
      colors[i * 3 + 1] = c.g;
      colors[i * 3 + 2] = c.b;
    }
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();

  const material = sandMap
    ? new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: sandMap,
        vertexColors: true,
        roughness: 0.95,
        metalness: 0,
      })
    : kit.mat(0xffffff, { vertexColors: true, roughness: 0.95, metalness: 0 });
  const mesh = new THREE.Mesh(geo, material);
  mesh.userData.noCast = true;
  return mesh;
}