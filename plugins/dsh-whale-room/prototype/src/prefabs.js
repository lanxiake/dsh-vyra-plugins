/**
 * prefab 注册表 + 场景构建。
 *
 * 每个 prefab 是 builder(def, kit, ctx) → THREE.Group。
 * 场景 def 只引用 prefab 名字和参数；渲染层不知道具体场景是什么。
 */

import * as THREE from 'three';
import { createKit } from './prefabs/kit.js';
import { portal } from './prefabs/room.js';
import { islandShell, hammock, bottle } from './prefabs/island.js';
import { desk, notebook, lamp, toolbox } from './prefabs/desk.js';
import {
  cozyBookshelf,
  pegboard,
  snackCart,
  memoBoard,
  memoPad,
  fishTank,
  cozyNook,
  archway,
  umbrella,
} from './prefabs/furniture.js';
import { pergola, hologram, tideStation } from './prefabs/island/workstation.js';
import { beachKitchen, fishingPier, loungeSet, campfire } from './prefabs/island/leisure.js';
import { stargazer } from './prefabs/island/stargazer.js';
import { createCollision } from './collision.js';

export { createKit };

export const PREFABS = {
  'island-shell': islandShell,
  portal,
  desk,
  notebook,
  lamp,
  toolbox,
  hammock,
  bottle,
  'cozy-bookshelf': cozyBookshelf,
  pegboard,
  'snack-cart': snackCart,
  'memo-board': memoBoard,
  'memo-pad': memoPad,
  'fish-tank': fishTank,
  'cozy-nook': cozyNook,
  archway,
  umbrella,
  // v0.7 海岛慢生活
  pergola,
  hologram,
  'tide-station': tideStation,
  'beach-kitchen': beachKitchen,
  'fishing-pier': fishingPier,
  'lounge-set': loungeSet,
  campfire,
  // v0.15 沙丘观星木阁（B 案）
  stargazer,
};

/**
 * 按场景数据构建整个世界。
 *
 * 返回 { def, group, objects, byId, kit, animatables, timeHandlers, lighting }：
 *   objects 每一项 { def, group, anchor: Vector3 }
 *   byId    id → 对象，供拾取和交互使用
 *   lighting 场景灯光引用（时间系统插值用）
 *   timeHandlers 每个 prefab 的 userData.time(state) 回调
 */
export function buildScene(def, registries = {}) {
  const prefabs = { ...PREFABS, ...(registries.prefabs ?? {}) };
  const kit = createKit();
  const group = new THREE.Group();
  group.name = `scene:${def.id}`;
  // 传给 builder 的运行时上下文（状态具现化用；builder 只读，不持有）
  const ctx = { status: registries.status ?? {} };

  const lighting = { hemi: null, dir: null, fill: null, points: [] };
  const theme = def.theme ?? {};
  if (theme.hemi) {
    const [sky, ground, intensity = 1] = theme.hemi;
    lighting.hemi = new THREE.HemisphereLight(sky, ground, intensity);
    group.add(lighting.hemi);
  }
  if (theme.dir) {
    const [color, intensity = 1, pos = [4, 9, 6]] = theme.dir;
    const light = new THREE.DirectionalLight(color, intensity);
    light.position.set(pos[0], pos[1], pos[2]);
    // v0.12：记录初始日光方位/补光方位，主循环里做缓慢的日照漂移与云影明暗呼吸
    light.userData.basePos = light.position.clone();
    light.castShadow = true;
    light.shadow.mapSize.set(2048, 2048);
    const span = theme.shadowSpan ?? 11;
    light.shadow.camera.near = 0.5;
    light.shadow.camera.far = theme.shadowFar ?? 45;
    light.shadow.camera.left = -span;
    light.shadow.camera.right = span;
    light.shadow.camera.top = span;
    light.shadow.camera.bottom = -span;
    light.shadow.bias = -0.0006;
    light.shadow.normalBias = 0.03;
    light.shadow.radius = 3;
    if (theme.dirTarget) {
      light.target.position.set(theme.dirTarget[0], theme.dirTarget[1], theme.dirTarget[2]);
      group.add(light.target);
    }
    group.add(light);
    lighting.dir = light;
    // 冷色补光（不投影），拉出冷暖对比
    const fill = new THREE.DirectionalLight(theme.fill ?? 0xbfe2ff, theme.fillIntensity ?? 0.45);
    fill.position.set(-pos[0], pos[1] * 0.5, -pos[2]);
    fill.userData.basePos = fill.position.clone();
    group.add(fill);
    lighting.fill = fill;
  }
  for (const [color, intensity, pos] of theme.points ?? []) {
    const light = new THREE.PointLight(color, intensity, 26, 2);
    light.position.set(pos[0], pos[1], pos[2]);
    group.add(light);
    lighting.points.push(light);
  }

  const objects = [];
  const byId = new Map();
  const animatables = [];
  const timeHandlers = [];

  let shellNode = null;
  if (def.shell) {
    const builder = prefabs[def.shell.prefab];
    if (builder) {
      const shell = builder(def.shell, kit, ctx);
      shell.userData.interactive = false;
      if (typeof shell.userData.animate === 'function') animatables.push(shell.userData.animate);
      if (typeof shell.userData.time === 'function') timeHandlers.push(shell.userData.time);
      group.add(shell);
      shellNode = shell;
    }
  }

  for (const obj of def.objects ?? []) {
    const builder = prefabs[obj.prefab];
    let node;
    if (builder) {
      node = builder(obj, kit, ctx);
    } else {
      // 未知 prefab 降级为占位盒子，同时保留警告
      node = new THREE.Group();
      const warn = new THREE.Mesh(
        new THREE.BoxGeometry(0.8, 0.8, 0.8),
        new THREE.MeshStandardMaterial({ color: 0xff4d6d, wireframe: true }),
      );
      warn.position.y = 0.4;
      node.add(warn);
      console.warn(`[prefab] 未知 prefab "${obj.prefab}"，已用占位盒代替`);
    }

    const pos = obj.position ?? [0, 0, 0];
    node.position.set(pos[0], pos[1], pos[2]);
    node.rotation.y = obj.rotation ?? 0;
    if (obj.scale) node.scale.setScalar(obj.scale);
    node.traverse((child) => {
      if (child.isMesh) child.userData.interactId = obj.id;
    });
    group.add(node);

    const off = obj.labelOffset ?? [0, 2.2, 0];
    const anchor = new THREE.Vector3(pos[0] + off[0], pos[1] + off[1], pos[2] + off[2]);
    // fold：工位折叠进度（1 = 展开，0 = 收起），由 main.js 的动画循环驱动
    const entry = { def: obj, group: node, anchor, fold: 1, baseScale: node.scale.x };
    objects.push(entry);
    byId.set(obj.id, entry);
    if (typeof node.userData.animate === 'function') animatables.push(node.userData.animate);
    if (typeof node.userData.time === 'function') timeHandlers.push(node.userData.time);
  }

  // 阴影：地面/水面接收阴影；非透明、非 basic 的实体投射阴影
  group.traverse((obj) => {
    if (!obj.isMesh) return;
    const m = obj.material;
    const opaque = m && !m.transparent && !m.isMeshBasicMaterial && !m.isShaderMaterial;
    obj.castShadow = obj.userData.noCast ? false : opaque;
    obj.receiveShadow = !obj.userData.noReceive;
  });

  // v0.11 物件碰撞：地形约束（水线）+ 物件碰撞体合并成运行期 bounds（不改写共享的 def.bounds）
  let bounds = null;
  let collision = null;
  if (def.bounds) {
    collision = createCollision(def, objects, def.bounds.constrain ?? null);
    bounds = { ...def.bounds, constrain: (x, z) => collision.constrain(x, z) };
  }

  return {
    def,
    group,
    objects,
    byId,
    kit,
    animatables,
    timeHandlers,
    lighting,
    bounds,
    collision,
    shell: shellNode,
    weather: shellNode?.userData.weather ?? null,
    sky: shellNode?.userData.sky ?? null,
  };
}