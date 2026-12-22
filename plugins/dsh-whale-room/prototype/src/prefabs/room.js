/**
 * 公共场景组件：渐变天穹、传送门。
 */

import * as THREE from 'three';
import { part, clamp } from './kit.js';

/**
 * 渐变天空球（从内向外看）。
 * stops: [[0, '#top'], [0.55, '#mid'], [1, '#bottom']]
 */
export function makeSky(stops) {
  const canvas = document.createElement('canvas');
  canvas.width = 2;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  const grad = ctx.createLinearGradient(0, 0, 0, 256);
  for (const [p, c] of stops) grad.addColorStop(p, c);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 2, 256);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.MeshBasicMaterial({ map: tex, side: THREE.BackSide, fog: false, depthWrite: false });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(85, 20, 12), mat);
  mesh.renderOrder = -10;
  return mesh;
}

/**
 * 全景天空穹顶：把 ComfyUI 生成的 2:1 天空全景映射到上半球。
 * 原球体 UV 的 v=1 在天顶、v=0.5 在地平线；这里把 v 重映射到 [0,1]，
 * 让图片底部的暖色天际线正好落在地平线，海平面以下统一取最底行颜色。
 */
export function makeSkyPanorama(texture, radius = 88, band = 0.17, base = 0.5) {
  const geo = new THREE.SphereGeometry(radius, 48, 24);
  const uv = geo.attributes.uv;
  // 把整张全景图压缩到地平线上方约 30° 的可见天空带里（原球面 v=0.5 是地平线，v=1 是天顶），
  // 否则云层会被摊到 90° 高空，站在沙滩平视时几乎看不到。
  for (let i = 0; i < uv.count; i++) {
    uv.setY(i, Math.min(1, Math.max(0, (uv.getY(i) - base) / band)));
  }
  uv.needsUpdate = true;
  const mat = new THREE.MeshBasicMaterial({
    map: texture,
    side: THREE.BackSide,
    fog: false,
    depthWrite: false,
    toneMapped: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = -10;
  mesh.userData.noCast = true;
  mesh.userData.noReceive = true;
  return mesh;
}

export function portal(def, kit) {
  const g = new THREE.Group();
  const color = def.color ?? 0xf0a85a;
  const ringMat = kit.glow(color, 1.15);
  part(g, new THREE.TorusGeometry(1.0, 0.12, 8, 32), ringMat, [0, 1.35, 0]);

  const disc = part(
    g,
    new THREE.CircleGeometry(0.9, 32),
    kit.flat(0xffcf8a, { transparent: true, opacity: 0.55, side: THREE.DoubleSide }),
    [0, 1.35, 0],
  );

  const orb = new THREE.Group();
  orb.position.set(0, 1.35, 0);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    part(orb, new THREE.SphereGeometry(0.06, 6, 5), kit.flat(0xfff4dc), [Math.cos(a) * 1.08, Math.sin(a) * 1.08, 0]);
  }
  g.add(orb);

  part(g, new THREE.CylinderGeometry(0.14, 0.2, 0.45, 6), kit.mat(0xa9774f), [-1.15, 0.22, 0]);
  part(g, new THREE.CylinderGeometry(0.14, 0.2, 0.45, 6), kit.mat(0xa9774f), [1.15, 0.22, 0]);
  part(g, new THREE.BoxGeometry(2.9, 0.12, 0.5), kit.mat(0x8c5e3c), [0, 0.06, 0]);

  g.userData.animate = (t) => {
    orb.rotation.z = t * 0.8;
    disc.material.opacity = 0.45 + Math.sin(t * 2.7) * 0.12;
    const s = clamp(1 + Math.sin(t * 2.1) * 0.035, 0.9, 1.1);
    disc.scale.set(s, s, 1);
  };
  return g;
}
