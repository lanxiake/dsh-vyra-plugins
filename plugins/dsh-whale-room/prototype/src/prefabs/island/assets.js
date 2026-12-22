/**
 * 晴海小岛 3D 资产加载器：GLB 模型缓存/实例化 + 贴图缓存。
 *
 * 设计：
 *   - 启动时 preloadIslandAssets() 并行加载，失败只告警不阻断场景（各 prefab 保留旧程序化兜底）；
 *   - 场景构建保持同步：加载完成后 instantiateIslandModel(name) 直接 clone 缓存原型；
 *   - 新增/替换资产只改 shared/island-assets/manifest.js。
 */
import * as THREE from 'three';
import { GLTFLoader } from '../../../vendor/addons/loaders/GLTFLoader.js';
import {
  ISLAND_ASSET_ROOT,
  ISLAND_MATERIAL_TEXTURES,
  ISLAND_MODELS,
  ISLAND_PBR_MATERIAL_TEXTURES,
  ISLAND_PBR_MODELS,
  ISLAND_TEXTURES,
  ISLAND_TILEABLE_TEXTURES,
} from '../../../shared/island-assets/manifest.js';

const PROTOTYPE_ROOT = new URL('../../../', import.meta.url);

const models = new Map();
const textures = new Map();
const glbTextureVariants = new Map(); // `${key}@${repeat}` → GLB 专用克隆（flipY=false + 独立 repeat）
let loaded = false;
let preloadPromise = null;

function assetUrl(relativePath) {
  return new URL(`${ISLAND_ASSET_ROOT}${relativePath}`, PROTOTYPE_ROOT).href;
}

function tuneMaterial(material) {
  if (!material) return;
  material.metalness = 0;
  if ('roughness' in material) material.roughness = Math.max(material.roughness ?? 0.8, 0.55);
  const textureKey = ISLAND_MATERIAL_TEXTURES[material.name];
  const map = textureKey ? textures.get(textureKey) : null;
  if (map) {
    material.map = map;
    material.color.set(0xfff6e8);
    material.needsUpdate = true;
  }
}

/**
 * GLB 专用贴图变体：glTF 的 UV 原点在左上、UV 以米为单位，所以克隆一份 flipY=false 的贴图并按每米平铺次数设 repeat。
 * 共享同一张底图（image），不重复加载文件。
 */
function glbTexture(key, repeat) {
  const cacheKey = `${key}@${repeat}`;
  const cached = glbTextureVariants.get(cacheKey);
  if (cached) return cached;
  const base = textures.get(key);
  if (!base) return null;
  const clone = base.clone();
  clone.name = `island-glb:${key}`;
  clone.flipY = false;
  clone.wrapS = THREE.RepeatWrapping;
  clone.wrapT = THREE.RepeatWrapping;
  clone.repeat.set(repeat, repeat);
  clone.offset.set(0, 0);
  clone.needsUpdate = true;
  glbTextureVariants.set(cacheKey, clone);
  return clone;
}

/** v0.10 Blender GLB 材质：按材质名挂细节/花色贴图（保留 GLB 的 PBR / 透明 / 自发光属性） */
function tunePbrMaterial(material) {
  if (!material) return;
  const spec = ISLAND_PBR_MATERIAL_TEXTURES[material.name];
  if (!spec) return;
  const map = glbTexture(spec.texture, spec.repeat ?? 1);
  if (!map) return;
  material.map = map;
  material.color.set(spec.tint ?? 0xffffff);
  if (spec.roughness !== undefined) material.roughness = spec.roughness;
  material.needsUpdate = true;
}

function tuneModel(root, key) {
  const pbr = ISLAND_PBR_MODELS.has(key);
  root.traverse((child) => {
    if (!child.isMesh) return;
    const materials = Array.isArray(child.material) ? child.material : [child.material];
    if (pbr) {
      // v0.10 Blender 件：保留 GLB 自带的 PBR/透明/自发光；透明件（玻璃、水体）不投影不接收影
      const transparent = materials.some((m) => m && (m.transparent || m.depthWrite === false));
      child.castShadow = !transparent;
      child.receiveShadow = !transparent;
      for (const material of materials) tunePbrMaterial(material);
      return;
    }
    child.castShadow = true;
    child.receiveShadow = true;
    for (const material of materials) tuneMaterial(material);
  });
}

async function loadTexture(key, relativePath) {
  const url = assetUrl(relativePath);
  const texture = await new THREE.TextureLoader().loadAsync(url);
  texture.name = `island:${key}`;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  if (ISLAND_TILEABLE_TEXTURES.has(key)) {
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
  } else {
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.ClampToEdgeWrapping;
  }
  if (key === 'sand') texture.repeat.set(5.0, 7.4);
  if (key === 'fabric') texture.repeat.set(2.2, 2.2);
  textures.set(key, texture);
}

async function loadModel(key, relativePath) {
  const url = assetUrl(relativePath);
  const gltf = await new GLTFLoader().loadAsync(url);
  const root = gltf.scene;
  root.name = `island-model:${key}`;
  tuneModel(root, key);
  models.set(key, root);
}

export function preloadIslandAssets() {
  if (preloadPromise) return preloadPromise;
  preloadPromise = (async () => {
    const textureJobs = Object.entries(ISLAND_TEXTURES).map(async ([key, rel]) => {
      try {
        await loadTexture(key, rel);
      } catch (error) {
        console.warn(`[island-assets] 贴图加载失败 ${key}：`, error);
      }
    });
    const modelJobs = Object.entries(ISLAND_MODELS).map(async ([key, rel]) => {
      try {
        await loadModel(key, rel);
      } catch (error) {
        console.warn(`[island-assets] 模型加载失败 ${key}：`, error);
      }
    });
    // 先等贴图就绪再加载模型：tuneModel 里要按材质名挂贴图（贴图缺失会静默不挂）
    await Promise.all(textureJobs);
    await Promise.all(modelJobs);
    loaded = true;
  })();
  return preloadPromise;
}

export function isIslandAssetsLoaded() {
  return loaded;
}

export function getIslandTexture(key) {
  return textures.get(key) ?? null;
}

/** 返回资产原型的深拷贝；未加载/加载失败返回 null，让调用方走旧程序化兜底。 */
export function instantiateIslandModel(key) {
  const source = models.get(key);
  if (!source) return null;
  const clone = source.clone(true);
  clone.name = `island-instance:${key}`;
  return clone;
}

export function hasIslandModel(key) {
  return models.has(key);
}