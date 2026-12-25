/**
 * 鲸鱼女仆 · Chibi 骨架装配层（「模型层」，主原型与玻璃海共用）
 *
 * 负责把 whale_chibi_anim.glb 装配成可直接驱动的虚拟角色模型，与行为状态机解耦：
 *   1. 卡通材质替换（toon-materials.js）
 *   2. 按蒙皮后的真实包围盒等比缩放到指定身高并居中贴地（脚底 y=0、正面朝 +Z）
 *   3. AnimationMixer：CLIP_SPECS 标注循环/一次性；一次性动作播完回调 onFinished
 *   4. 弹簧骨物理（spring-bones.js）：头发/裙摆/尾巴/呆毛/耳朵
 *   5. 表情形态键（face-expression.js）：按动作时间轴切表情 + 自动眨眼 + 可选表情覆盖
 *
 * 通过 createChibiRigKit(THREE, deps) 注入 THREE 与依赖，不直接 import three，
 * 因此同一份代码既能跑在主原型（ESM three）里，也能被玻璃海单文件页（UMD three r149）内联使用。
 *
 * 每帧驱动顺序与 viewer/chibi.html 一致：
 *   mixer.update(dt) → model.updateMatrixWorld(true) → spring.update(dt) → face.setExpression(...) → face.update(dt)
 */
export function createChibiRigKit(THREE, deps) {
  const {
    manifest,
    createSpringSystem,
    WHALE_SPRING_CONFIG,
    createFaceController,
    clipExpressionAt,
    applyToonMaterials,
    applyV2Materials,
    createV2FaceController,
    v2ClipExpressionAt,
    analyzeBakedFace,
  } = deps;

  /** 角色装配档位（V2 见 manifest.CHARACTER_MANIFEST_V2.rig；旧模型缺省走原流程） */
  const RIG_OPTIONS = manifest.rig ?? {};
  const useV2Face = RIG_OPTIONS.face === 'v2';
  const expressionAt = useV2Face ? v2ClipExpressionAt : clipExpressionAt;

  /** 关闭弹簧骨时的空实现，保持 spring.update/reset/count 接口不变 */
  const NO_SPRING = { update() {}, reset() {}, count: 0 };

  /** 场景用到的语义动作名（其余动作仍可通过 play(name) 调用） */
  const CLIP = manifest.clips;
  /** 动作表：loop=false 为一次性动作（LoopOnce + clampWhenFinished，播完触发 onFinished） */
  const CLIP_SPECS = manifest.clipSpecs;
  /** 目标身高默认值（世界单位）：主原型与场景家具/镜头高度标定一致 */
  const CHARACTER_HEIGHT = manifest.height;

  /**
   * 蒙皮/表情后的真实包围盒（当前姿势）。
   * 新版 three 的 SkinnedMesh 自带 computeBoundingBox（含骨骼变换）；
   * r149 及更早没有该方法，退化为逐顶点 getVertexPosition 采样估算（含蒙皮 + 表情形态键，一次性装配开销可接受）。
   * @param {THREE.Object3D} model
   * @returns {THREE.Box3}
   */
  function measureSkinnedBox(model) {
    model.updateMatrixWorld(true);
    const box = new THREE.Box3();
    const tmp = new THREE.Vector3();
    model.traverse((o) => {
      if (!o.isMesh || !o.visible) return;
      if (o.isSkinnedMesh && typeof o.computeBoundingBox === 'function') {
        o.skeleton.update();
        o.computeBoundingBox();
        box.union(o.boundingBox.clone().applyMatrix4(o.matrixWorld));
      } else if (o.isSkinnedMesh && typeof o.getVertexPosition === 'function' && o.geometry?.attributes?.position) {
        if (o.skeleton) o.skeleton.update();
        const pos = o.geometry.attributes.position;
        const step = Math.max(1, Math.floor(pos.count / 12000));
        for (let i = 0; i < pos.count; i += step) {
          o.getVertexPosition(i, tmp);
          tmp.applyMatrix4(o.matrixWorld);
          box.expandByPoint(tmp);
        }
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
   * @param {{ parent: THREE.Object3D, height?: number, raycast?: boolean }} opts
   *   parent 为挂载节点；raycast=true 保留网格射线拾取（玻璃海）
   */
  // Older gestures were authored for a different shoulder rest pose. Solve in
  // world space, with targets relative to the character, never to the camera.
  function createGestureSolver(model) {
    const arms = ['L', 'R'].map((side, i) => ({
      sign: i ? -1 : 1,
      upper: model.getObjectByName(side + '_Upperarm'),
      elbow: model.getObjectByName(side + '_Forearm'),
      hand: model.getObjectByName(side + '_Hand'),
    })).filter(a => a.upper && a.elbow && a.hand);
    const saved = new Map();
    for (const { upper, elbow } of arms) {
      saved.set(upper, upper.quaternion.clone());
      saved.set(elbow, elbow.quaternion.clone());
    }
    let applied = false;
    function restore() {
      if (applied) for (const [bone, q] of saved) bone.quaternion.copy(q);
      applied = false;
    }
    const origin = new THREE.Vector3(), mid = origin.clone(), end = origin.clone();
    const axis = origin.clone(), pole = origin.clone(), goal = origin.clone();
    const from = origin.clone(), to = origin.clone(), joint = origin.clone();
    const rotation = new THREE.Matrix4();
    const delta = new THREE.Quaternion(), parentQ = delta.clone();
    function aim(bone, child, target, weight) {
      from.setFromMatrixPosition(child.matrixWorld);
      joint.setFromMatrixPosition(bone.matrixWorld);
      from.sub(joint).normalize();
      to.subVectors(target, joint).normalize();
      parentQ.setFromRotationMatrix(rotation.extractRotation(bone.parent.matrixWorld)).invert();
      delta.setFromUnitVectors(from.applyQuaternion(parentQ), to.applyQuaternion(parentQ));
      bone.quaternion.premultiply(delta);
      bone.quaternion.slerp(saved.get(bone), 1 - weight);
      bone.updateMatrixWorld(true);
    }
    function solve(actions) {
      let weight = 0;
      for (const [name, action] of actions) {
        if (action.isScheduled() && /^(Bow|Eat|Type|Sleep|Talk|Laugh|Nod)$/.test(name)) weight += action.getEffectiveWeight();
      }
      if (weight < 0.001) return;
      for (const [bone, q] of saved) q.copy(bone.quaternion);
      applied = true;
      for (const { sign, upper, elbow, hand } of arms) {
        origin.setFromMatrixPosition(upper.matrixWorld);
        mid.setFromMatrixPosition(elbow.matrixWorld);
        end.setFromMatrixPosition(hand.matrixWorld);
        goal.set(0, 0, 0);
        // Local units at a normalized height of 1.56. Blend targets across
        // interrupted fades too, so the elbows never jump between gestures.
        for (const [name, action] of actions) {
          if (!action.isScheduled()) continue;
          const w = action.getEffectiveWeight() / weight;
          if (!w) continue;
          const t = action.time;
          let x = .31, y = .54, z = .26;
          switch (name) {
            case 'Type': x = .145; y = .62 + sign * .019 * Math.sin(t * 15.66); z = .462; break;
            case 'Eat':
              if (sign < 0) {
                const lift = .5 - .5 * Math.cos(t * Math.PI * 4 / action.getClip().duration);
                x = .19 - lift * .095; y = .59 + lift * .235; z = .44 + lift * .045;
              } else { x = .19; y = .575; z = .435; }
              break;
            case 'Talk':
              if (sign < 0) { x = .32; y = .68 + .06 * Math.sin(t * 5); z = .395; }
              break;
            case 'Laugh': x = .16; y = .65 + .024 * Math.sin(t * 10); z = .45; break;
            case 'Sleep': x = .22; y = .56; z = .415; break;
            case 'Bow': x = .32; z = .36; break;
            case 'Nod': break;
            default: continue;
          }
          goal.x += sign * x * w; goal.y += y * w; goal.z += z * w;
        }
        goal.multiplyScalar(1 / 1.56).applyMatrix4(model.matrixWorld);
        const a = origin.distanceTo(mid), b = mid.distanceTo(end);
        axis.subVectors(goal, origin);
        const d = THREE.MathUtils.clamp(axis.length(), Math.abs(a - b) + .0001, (a + b) * .997);
        axis.normalize();
        const along = (a * a - b * b + d * d) / (2 * d);
        pole.set(sign, -.75, -.32).transformDirection(model.matrixWorld);
        pole.addScaledVector(axis, -pole.dot(axis)).normalize();
        mid.copy(origin).addScaledVector(axis, along).addScaledVector(pole, Math.sqrt(Math.max(0, a*a - along*along)));
        goal.copy(origin).addScaledVector(axis, d);
        aim(upper, elbow, mid, Math.min(1, weight));
        aim(elbow, hand, goal, Math.min(1, weight));
      }
    }
    return { restore, solve };
  }

  function createChibiRig(gltf, { parent, height = CHARACTER_HEIGHT, raycast = false }) {
    const model = gltf.scene;
    model.name = 'whale-chibi-model';
    const applyMaterials = RIG_OPTIONS.materials === 'v2' ? applyV2Materials : applyToonMaterials;
    const meshCount = applyMaterials(model, { raycast });
    fitToHeight(model, height);
    parent.add(model);
    model.updateMatrixWorld(true);

    const mixer = new THREE.AnimationMixer(model);
    const clips = new Map(gltf.animations.map((c) => [c.name, c]));
    // 兼容 Blender glTF 导出的分组动作名（如 V2_Walk_WhaleRig -> V2_Walk）
    for (const c of gltf.animations) {
      const m = c.name.match(/^(.+)_WhaleRig$/);
      if (m && !clips.has(m[1])) clips.set(m[1], c);
    }
    const gestures = useV2Face ? createGestureSolver(model) : null;
    const actions = new Map();
    let current = null;
    let currentName = '';
    let onFinished = null;
    let exprOverride = null; // 手动表情覆盖（null = 跟随动作时间轴）

    const spring = RIG_OPTIONS.spring === false ? NO_SPRING : createSpringSystem(model, WHALE_SPRING_CONFIG);
    const face = useV2Face ? createV2FaceController(model) : createFaceController(model);
    /** V2：每条动作是否已烘焙眨眼/视线（切动作时告诉表情控制器，避免双重眨眼） */
    const bakedFace = new Map();
    const gaze = new THREE.Vector2();
    const attention = new THREE.Vector2();
    const headRest = new THREE.Quaternion();
    const headAxis = new THREE.Vector3();
    const headParent = new THREE.Quaternion();
    let tracking = false;
    function restoreHead() {
      if (tracking) idleBones.head.quaternion.copy(headRest);
      tracking = false;
    }
    function followGaze(dt) {
      if (!useV2Face || !idleBones.head) return;
      attention.lerp(gaze, 1 - Math.exp(-dt * 5));
      if (Math.abs(attention.x) < .001) return;
      const head = idleBones.head;
      headRest.copy(head.quaternion);
      head.parent.getWorldQuaternion(headParent);
      headAxis.set(0, 1, 0).applyQuaternion(headParent.invert());
      head.quaternion.premultiply(idleQuat.setFromAxisAngle(headAxis, .19 * attention.x));
      head.updateMatrixWorld(true);
      tracking = true;
    }
    function syncBakedFace(name) {
      if (!useV2Face) return;
      if (!bakedFace.has(name)) bakedFace.set(name, analyzeBakedFace(clips.get(name), model));
      face.setClipBaked(bakedFace.get(name));
    }

    // 待机自然化：在 Chibi_Idle 原始循环上叠加极轻的呼吸/头部微动（每帧在 mixer 写回骨骼后再乘一个
    // 小四元数偏移，不会累积，也不影响其他动作与一次性动作结束回调）。
    const idleBones = {
      head: model.getObjectByName('Head'),
      neck: model.getObjectByName('NeckTwist01'),
      spine: model.getObjectByName('Spine02'),
      waist: model.getObjectByName('Waist'),
      armL: model.getObjectByName('L_Upperarm'),
      armR: model.getObjectByName('R_Upperarm'),
    };
    const idleEuler = new THREE.Euler();
    const idleQuat = new THREE.Quaternion();
    let idleTime = 0;
    function applyIdleLife(dt) {
      if (RIG_OPTIONS.idleLife === false || currentName !== CLIP.IDLE) return;
      idleTime += dt;
      const t = idleTime;
      const sway = (bone, rx, ry, rz) => {
        if (!bone) return;
        idleEuler.set(rx, ry, rz, 'XYZ');
        idleQuat.setFromEuler(idleEuler);
        bone.quaternion.multiply(idleQuat);
      };
      // 呼吸：腰部/脊柱极轻前后起伏 + 双肩随吸气微微上抬
      const breath = Math.sin(t * 1.55);
      sway(idleBones.waist, breath * 0.008, 0, Math.sin(t * 0.8) * 0.005);
      sway(idleBones.spine, breath * 0.011, Math.sin(t * 0.42) * 0.008, 0);
      sway(idleBones.armL, 0, 0, breath * 0.012);
      sway(idleBones.armR, 0, 0, -breath * 0.012);
      // 头部：慢速左右张望 + 轻微点头/歪头，两个不同周期叠加避免机械周期感
      const yaw = Math.sin(t * 0.58) * 0.032 + Math.sin(t * 0.23 + 0.6) * 0.016;
      const pitch = Math.sin(t * 0.86 + 0.3) * 0.014 + Math.sin(t * 0.37 + 1.1) * 0.008;
      const roll = Math.sin(t * 0.47 + 0.8) * 0.016;
      sway(idleBones.neck, pitch * 0.4, yaw * 0.35, roll * 0.4);
      sway(idleBones.head, pitch * 0.6, yaw * 0.65, roll * 0.6);
    }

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
      syncBakedFace(name);
      return true;
    }

    /** 按当前动作时间同步表情（形态键）；有手动覆盖时以覆盖为准。 */
    function syncFace(dt) {
      const expr = expressionAt(currentName, current ? current.time : 0);
      face.setExpression(exprOverride ?? (gaze.lengthSq() ? {
        ...expr, look_x: gaze.x * .58, look_y: gaze.y * .45, brow_up: .12,
      } : expr));
      face.update(dt);
    }

    /** 每帧驱动：（V2 复位受控形态键）→ 动画 → 骨骼矩阵 → 弹簧骨 → 表情。 */
    function update(dt) {
      // Keep mixer output separate from procedural facial offsets.
      face.beforeMix?.();
      restoreHead();
      gestures?.restore();
      mixer.update(dt);
      applyIdleLife(dt);
      model.updateMatrixWorld(true);
      gestures?.solve(actions);
      followGaze(dt);
      spring.update(dt);
      syncFace(dt);
    }

    /** 切场景/瞬移复位：清空残留淡出动作，回到待机第一帧并把弹簧骨同步到当前姿势。 */
    function reset() {
      restoreHead();
      gestures?.restore();
      attention.set(0, 0);
      gaze.set(0, 0);
      mixer.stopAllAction();
      for (const a of actions.values()) a.stop();
      current = null;
      currentName = '';
      idleTime = 0;
      play(CLIP.IDLE, { fade: 0, force: true });
      // Keep mixer output separate from procedural facial offsets.
      face.beforeMix?.();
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
      /** 手动表情覆盖（参数为语义表情对象，传 null 恢复跟随动作） */
      setGaze(x, y) { if (useV2Face) gaze.set(x, y); },
      setExpressionOverride(expr) { exprOverride = expr ?? null; },
      get clip() { return currentName; },
      get clipTime() { return current ? current.time : 0; },
      get animations() { return [...clips.keys()]; },
      /** 模型缩放（模型单位 → 世界单位），用于把动作里的步幅换算成世界速度 */
      get unitScale() { return model.scale.x; },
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

  return { CLIP, CLIP_SPECS, CHARACTER_HEIGHT, measureSkinnedBox, createChibiRig };
}