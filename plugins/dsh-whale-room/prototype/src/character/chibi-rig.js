/**
 * 鲸鱼女仆 · Chibi 骨架装配层（「模型层」）
 *
 * 负责把 whale_chibi_anim.glb 装配成可直接驱动的虚拟角色模型，与行为状态机（character.js）解耦：
 *   1. 卡通材质替换（toon-materials.js）
 *   2. 按蒙皮后的真实包围盒等比缩放到 CHARACTER_HEIGHT 并居中贴地（脚底 y=0、正面朝 +Z）
 *   3. AnimationMixer：11 段动作（CLIP_SPECS 标注循环/一次性；一次性动作播完回调 onFinished）
 *   4. 弹簧骨物理（spring-bones.js）：头发/裙摆/尾巴/呆毛/耳朵
 *   5. 表情形态键（face-expression.js）：按动作时间轴切表情 + 自动眨眼
 *
 * 每帧驱动顺序与 viewer/chibi.html 一致：
 *   mixer.update(dt) → model.updateMatrixWorld(true) → spring.update(dt) → face.setExpression(...) → face.update(dt)
 */
import * as THREE from 'three';
import { createSpringSystem, WHALE_SPRING_CONFIG } from './spring-bones.js';
import { createFaceController, clipExpressionAt } from './face-expression.js';
import { applyToonMaterials } from './toon-materials.js';

/** 场景用到的动作名（其余动作仍可通过 play(name) 调用） */
export const CLIP = {
  IDLE: 'Chibi_Idle',
  WALK: 'Chibi_Walk',
  WAVE: 'Chibi_Wave',
};

/** 动作表：loop=false 为一次性动作（LoopOnce + clampWhenFinished，播完触发 onFinished） */
export const CLIP_SPECS = {
  Chibi_Idle: { loop: true },
  Chibi_Happy_Bounce: { loop: true },
  Chibi_Wave: { loop: true },
  Chibi_Bow: { loop: false },
  Chibi_Shy: { loop: true },
  Chibi_Twirl: { loop: false },
  Chibi_Walk: { loop: true },
  Chibi_Clap: { loop: true },
  Video_Wave: { loop: true },
  Video_Happy_Bounce: { loop: true },
  Video_Bow: { loop: false },
};

/** 目标身高（世界单位）：与场景家具/镜头高度标定一致 */
export const CHARACTER_HEIGHT = 2.15;

/**
 * 蒙皮/表情后的真实包围盒（当前姿势）。
 * @param {THREE.Object3D} model
 * @returns {THREE.Box3}
 */
export function measureSkinnedBox(model) {
  model.updateMatrixWorld(true);
  const box = new THREE.Box3();
  model.traverse((o) => {
    if (!o.isMesh || !o.visible) return;
    if (o.isSkinnedMesh) {
      o.skeleton.update();
      o.computeBoundingBox();
      box.union(o.boundingBox.clone().applyMatrix4(o.matrixWorld));
    } else {
      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
      box.union(o.geometry.boundingBox.clone().applyMatrix4(o.matrixWorld));
    }
  });
  return box;
}

/**
 * 把模型等比缩放到 height 高，并把包围盒底边中心对齐到原点（脚底 y=0）。
 * @param {THREE.Object3D} model
 * @param {number} height
 */
function fitToHeight(model, height) {
  const raw = measureSkinnedBox(model);
  const rawHeight = Math.max(raw.max.y - raw.min.y, 1e-4);
  model.scale.setScalar(height / rawHeight);
  const fitted = measureSkinnedBox(model);
  const center = fitted.getCenter(new THREE.Vector3());
  model.position.set(-center.x, -fitted.min.y, -center.z);
  model.updateMatrixWorld(true);
}

/**
 * 装配角色模型。
 * @param {{ scene: THREE.Group, animations: THREE.AnimationClip[] }} gltf GLTFLoader 结果
 * @param {{ parent: THREE.Object3D, height?: number }} opts parent 为挂载节点（character.inner）
 */
export function createChibiRig(gltf, { parent, height = CHARACTER_HEIGHT }) {
  const model = gltf.scene;
  model.name = 'whale-chibi-model';
  const meshCount = applyToonMaterials(model);
  fitToHeight(model, height);
  parent.add(model);
  model.updateMatrixWorld(true);

  const mixer = new THREE.AnimationMixer(model);
  const clips = new Map(gltf.animations.map((c) => [c.name, c]));
  const actions = new Map();
  let current = null;
  let currentName = '';
  let onFinished = null;

  const spring = createSpringSystem(model, WHALE_SPRING_CONFIG);
  const face = createFaceController(model);

  mixer.addEventListener('finished', (e) => {
    if (e.action === current && currentName !== CLIP.IDLE && onFinished) onFinished(currentName);
  });

  function ensureAction(name) {
    let action = actions.get(name);
    if (!action) {
      const loop = CLIP_SPECS[name]?.loop ?? true;
      action = mixer.clipAction(clips.get(name));
      action.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, loop ? Infinity : 1);
      action.clampWhenFinished = !loop;
      actions.set(name, action);
    }
    return action;
  }

  /**
   * 平滑切换动作。同名动作不重启，只更新播放速率。
   * @param {string} name 动作名
   * @param {{ fade?: number, speed?: number, force?: boolean }} [opts]
   * @returns {boolean} 动作是否存在
   */
  function play(name, { fade = 0.25, speed = 1, force = false } = {}) {
    if (!clips.has(name)) return false;
    if (name === currentName && current && !force) {
      current.setEffectiveTimeScale(speed);
      return true;
    }
    const next = ensureAction(name);
    const prev = current;
    next.reset();
    next.enabled = true;
    next.setEffectiveTimeScale(speed);
    next.setEffectiveWeight(1);
    next.play();
    if (prev && prev !== next) {
      if (fade > 0) next.crossFadeFrom(prev, fade, false);
      else prev.stop();
    }
    current = next;
    currentName = name;
    return true;
  }

  /** 按当前动作时间同步表情（形态键）。 */
  function syncFace(dt) {
    face.setExpression(clipExpressionAt(currentName, current ? current.time : 0));
    face.update(dt);
  }

  /** 每帧驱动：动画 → 骨骼矩阵 → 弹簧骨 → 表情。 */
  function update(dt) {
    mixer.update(dt);
    model.updateMatrixWorld(true);
    spring.update(dt);
    syncFace(dt);
  }

  /** 切场景/瞬移复位：清空残留淡出动作，回到待机第一帧并把弹簧骨同步到当前姿势。 */
  function reset() {
    mixer.stopAllAction();
    for (const a of actions.values()) a.stop();
    current = null;
    currentName = '';
    play(CLIP.IDLE, { fade: 0, force: true });
    mixer.update(0);
    model.updateMatrixWorld(true);
    spring.reset();
    syncFace(1);
  }

  return {
    model,
    play,
    update,
    reset,
    /** 一次性动作播完后回调（参数为动作名）；传 null 取消 */
    setFinishedHandler(fn) { onFinished = fn; },
    get clip() { return currentName; },
    get clipTime() { return current ? current.time : 0; },
    get animations() { return [...clips.keys()]; },
    spring,
    face,
    stats: {
      meshes: meshCount,
      bones: countBones(model),
      springJoints: spring.count,
      faceTargets: face.count,
      animations: clips.size,
      height,
    },
  };
}

function countBones(model) {
  let n = 0;
  model.traverse((o) => { if (o.isBone) n++; });
  return n;
}