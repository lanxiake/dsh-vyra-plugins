/**
 * prefab 基础设施：共享材质缓存、几何体挂载工具、确定性随机数。
 */

import * as THREE from 'three';

export function createKit() {
  const standard = new Map();
  const basic = new Map();

  const mat = (color, opts = {}) => {
    const key = `${color}|${JSON.stringify(opts)}`;
    let m = standard.get(key);
    if (!m) {
      m = new THREE.MeshStandardMaterial({
        color,
        roughness: 0.86,
        metalness: 0.03,
        flatShading: true,
        ...opts,
      });
      standard.set(key, m);
    }
    return m;
  };

  const glow = (color, intensity = 1) =>
    mat(color, { emissive: color, emissiveIntensity: intensity, roughness: 0.55 });

  const flat = (color, opts = {}) => {
    const key = `${color}|${JSON.stringify(opts)}`;
    let m = basic.get(key);
    if (!m) {
      m = new THREE.MeshBasicMaterial({ color, ...opts });
      basic.set(key, m);
    }
    return m;
  };

  /** 高动态范围自发光色（>1 才会被 Bloom 捕捉）。 */
  const hdr = (color, intensity = 1.8, opts = {}) => {
    const key = `hdr|${color}|${intensity}|${JSON.stringify(opts)}`;
    let m = basic.get(key);
    if (!m) {
      const c = new THREE.Color(color).multiplyScalar(intensity);
      m = new THREE.MeshBasicMaterial({ color: c, ...opts });
      basic.set(key, m);
    }
    return m;
  };

  return {
    mat,
    glow,
    flat,
    hdr,
    dispose() {
      for (const m of standard.values()) m.dispose();
      for (const m of basic.values()) m.dispose();
      standard.clear();
      basic.clear();
    },
  };
}

export function part(parent, geometry, material, pos = [0, 0, 0], rot = [0, 0, 0], scale = [1, 1, 1]) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(pos[0], pos[1], pos[2]);
  mesh.rotation.set(rot[0], rot[1], rot[2]);
  mesh.scale.set(scale[0], scale[1], scale[2]);
  parent.add(mesh);
  return mesh;
}

let seed = 20261218;
export function rnd() {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed / 0x7fffffff;
}

export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
