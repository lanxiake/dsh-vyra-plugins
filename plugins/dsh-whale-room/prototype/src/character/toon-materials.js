/**
 * 兼容旧路径：卡通材质已统一到 prototype/shared/character/toon-materials.js（单一来源）。
 */
import * as THREE from 'three';
import { createToonKit } from '../../shared/character/toon-materials.js';

export const { createToonGradient, applyToonMaterials } = createToonKit(THREE);