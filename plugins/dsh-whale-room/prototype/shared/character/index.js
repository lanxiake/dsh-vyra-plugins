/**
 * 鲸鱼女仆角色共享包入口（主原型 ESM / 玻璃海单文件页共用）。
 *
 * 用法：
 *   import * as THREE from 'three';
 *   import { createWhaleCharacterKit } from '../shared/character/index.js';
 *   const kit = createWhaleCharacterKit(THREE);
 *   const rig = kit.createChibiRig(gltf, { parent, height });
 *
 * 各子模块不直接 import three，全部通过 createWhaleCharacterKit(THREE) 注入，
 * 因此玻璃海（自带 UMD three r149）在 build.mjs 里把本目录源码去掉 import/export 后内联即可复用。
 */
import { CHARACTER_MANIFEST, resolveCharacterModelUrl } from './manifest.js';
import { createSpringKit } from './spring-bones.js';
import {
  EXPRESSION_KEYS,
  expressionWeights,
  CLIP_EXPRESSIONS,
  MANUAL_PRESETS,
  createFaceController,
  clipExpressionAt,
} from './face-expression.js';
import { createToonKit } from './toon-materials.js';
import { createChibiRigKit } from './chibi-rig.js';

export {
  CHARACTER_MANIFEST,
  resolveCharacterModelUrl,
  EXPRESSION_KEYS,
  expressionWeights,
  CLIP_EXPRESSIONS,
  MANUAL_PRESETS,
  createFaceController,
  clipExpressionAt,
};

/**
 * 用指定的 THREE 命名空间创建一整套角色能力。
 * @param {object} THREE three 命名空间（ESM 版或 UMD 全局）
 */
export function createWhaleCharacterKit(THREE) {
  const spring = createSpringKit(THREE);
  const toon = createToonKit(THREE);
  const rig = createChibiRigKit(THREE, {
    manifest: CHARACTER_MANIFEST,
    createSpringSystem: spring.createSpringSystem,
    WHALE_SPRING_CONFIG: spring.WHALE_SPRING_CONFIG,
    createFaceController,
    clipExpressionAt,
    applyToonMaterials: toon.applyToonMaterials,
  });
  return {
    manifest: CHARACTER_MANIFEST,
    resolveModelUrl: resolveCharacterModelUrl,
    spring,
    toon,
    face: { createFaceController, clipExpressionAt, EXPRESSION_KEYS, MANUAL_PRESETS },
    ...rig,
  };
}