/**
 * 角色卡通材质：把 GLB 自带的 PBR 材质换成 MeshToonMaterial（5 级柔和渐变），
 * 并隐藏建模管线遗留的辅助球体（icosphere）。来源：viewer/chibi.html buildToonSwap。
 */
import * as THREE from 'three';

/** 柔和的 5 级卡通渐变（线性过滤）：两色硬分层在 AI 网格的嘈杂法线上会出现大片灰斑。 */
export function createToonGradient() {
  const levels = new Uint8Array([120, 165, 205, 235, 255]);
  const tex = new THREE.DataTexture(levels, levels.length, 1, THREE.RedFormat);
  tex.minFilter = tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

/**
 * 把模型网格换成卡通材质，并统一设置阴影/裁剪/贴图过滤等渲染属性。
 * @param {THREE.Object3D} model glTF 场景根
 * @returns {number} 被替换的网格数量
 */
export function applyToonMaterials(model) {
  const gradientMap = createToonGradient();
  let count = 0;
  model.traverse((o) => {
    if (!o.isMesh) return;
    if (/icosphere/i.test(o.name)) {
      o.visible = false;
      return;
    }
    const orig = o.material;
    const toon = new THREE.MeshToonMaterial({
      map: orig.map || null,
      color: orig.color ? orig.color.clone() : new THREE.Color(0xffffff),
      side: orig.side,
      gradientMap,
    });
    if (toon.map) toon.map.anisotropy = 4;
    o.material = toon;
    o.castShadow = true;
    o.receiveShadow = false; // 卡通材质自阴影容易发脏，只投影不接收
    o.frustumCulled = false; // 蒙皮/表情网格的包围球随骨骼变形不可靠（仅 23 个网格，不做裁剪开销可忽略）
    o.raycast = () => {}; // 点击拾取交给 hitProxy，避免 16 万三角形 raycast
    count++;
  });
  return count;
}