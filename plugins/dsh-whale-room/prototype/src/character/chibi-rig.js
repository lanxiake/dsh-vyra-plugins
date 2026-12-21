/**
 * 兼容旧路径：角色装配层已统一到 prototype/shared/character/（单一来源，主原型与玻璃海共用）。
 * 这里仅保留旧导出，内部委托给共享套件；新代码请直接从 shared/character/ 引入。
 */
import * as THREE from 'three';
import { createWhaleCharacterKit } from '../../shared/character/index.js';

const kit = createWhaleCharacterKit(THREE);

export const CLIP = kit.CLIP;
export const CLIP_SPECS = kit.CLIP_SPECS;
export const CHARACTER_HEIGHT = kit.CHARACTER_HEIGHT;
export const measureSkinnedBox = kit.measureSkinnedBox;
export const createChibiRig = kit.createChibiRig;