/**
 * 兼容旧路径：弹簧骨已统一到 prototype/shared/character/spring-bones.js（单一来源）。
 */
import * as THREE from 'three';
import { createSpringKit } from '../../shared/character/spring-bones.js';

export const { blenderToThree, createSpringSystem, WHALE_SPRING_CONFIG } = createSpringKit(THREE);