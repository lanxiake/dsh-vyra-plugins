/**
 * 轻量弹簧骨（参考 VRM SpringBone 算法；移植自插件内 viewer/spring_bones.js）
 *
 * 与主原型 / 玻璃海共用：通过 createSpringKit(THREE) 注入各场景自己的 THREE 命名空间
 * （主原型用 ESM three，玻璃海单文件页用自带 UMD three r149），本文件不直接 import three。
 *
 * 每根骨的尾端做 Verlet 积分，受惯性(drag)、回弹(stiffness)、重力与球形碰撞体约束，
 * 再把方向写回骨骼局部旋转。必须在 AnimationMixer.update 之后每帧调用 update(dt)。
 */
export function createSpringKit(THREE) {
  const _v1 = new THREE.Vector3();
  const _v2 = new THREE.Vector3();
  const _q1 = new THREE.Quaternion();
  const _q2 = new THREE.Quaternion();

  /** Blender 骨架坐标 (x,y,z) -> Three 骨架节点局部坐标 (x,z,-y)。 */
  function blenderToThree(p) {
    return new THREE.Vector3(p[0], p[2], -p[1]);
  }

  /** 单根弹簧骨关节：记录初始局部旋转、骨轴、长度与尾端位置历史。 */
  class SpringJoint {
    /**
     * @param {THREE.Bone} bone 被驱动的骨骼
     * @param {THREE.Vector3} tailLocal 骨骼局部空间中的尾端偏移（子骨位置或沿用父段长度）
     * @param {object} params {stiffness, drag, gravity, hitRadius, maxAngle}
     */
    constructor(bone, tailLocal, params) {
      this.bone = bone;
      this.params = params;
      this.initialLocalRot = bone.quaternion.clone();
      this.boneAxis = tailLocal.clone().normalize();
      this.localLength = tailLocal.length();
      bone.updateWorldMatrix(true, false);
      const tail = bone.localToWorld(tailLocal.clone());
      this.currentTail = tail.clone();
      this.prevTail = tail.clone();
    }

    /** 世界尺度下的骨长（随模型缩放）。 */
    worldLength() {
      this.bone.getWorldScale(_v1);
      return this.localLength * _v1.x;
    }

    /** 推进一步模拟并把结果写回骨骼旋转。 */
    step(dt, colliders, gravityDir) {
      const { stiffness, drag, gravity, hitRadius } = this.params;
      const bone = this.bone;
      const parent = bone.parent;
      parent.updateWorldMatrix(true, false);
      bone.updateWorldMatrix(false, false);
      const head = _v2.setFromMatrixPosition(bone.matrixWorld).clone();
      const parentRot = parent.getWorldQuaternion(_q1);
      const restDir = this.boneAxis.clone().applyQuaternion(_q2.copy(parentRot).multiply(this.initialLocalRot));
      const len = this.worldLength();

      const next = this.currentTail.clone()
        .add(_v1.copy(this.currentTail).sub(this.prevTail).multiplyScalar(1 - drag))
        .add(restDir.clone().multiplyScalar(stiffness * dt * len * 10))
        .add(gravityDir.clone().multiplyScalar(gravity * dt * len * 10));
      next.sub(head).normalize().multiplyScalar(len).add(head);
      this.limitAngle(next, head, restDir, len);

      for (const c of colliders) {
        const center = c.worldCenter();
        const r = c.worldRadius() + hitRadius * len;
        const d = next.distanceTo(center);
        if (d < r && d > 1e-6) {
          next.sub(center).normalize().multiplyScalar(r).add(center);
          next.sub(head).normalize().multiplyScalar(len).add(head);
        }
      }

      this.prevTail.copy(this.currentTail);
      this.currentTail.copy(next);

      const toWorld = next.clone().sub(head).normalize();
      const invBase = _q2.copy(parentRot).multiply(this.initialLocalRot).invert();
      const toLocal = toWorld.applyQuaternion(invBase);
      const delta = new THREE.Quaternion().setFromUnitVectors(this.boneAxis, toLocal);
      bone.quaternion.copy(this.initialLocalRot).multiply(delta);
      bone.updateMatrixWorld(true);
    }

    /** 把尾端方向限制在离 rest 方向 maxAngle 度以内（防止头发/尾巴被甩成水平）。 */
    limitAngle(next, head, restDir, len) {
      const maxAngle = this.params.maxAngle;
      if (!maxAngle) return;
      const dir = next.clone().sub(head).normalize();
      const angle = dir.angleTo(restDir);
      const limit = THREE.MathUtils.degToRad(maxAngle);
      if (angle <= limit) return;
      const axis = new THREE.Vector3().crossVectors(restDir, dir);
      if (axis.lengthSq() < 1e-10) return;
      axis.normalize();
      const clamped = restDir.clone().applyAxisAngle(axis, limit);
      next.copy(head).add(clamped.multiplyScalar(len));
    }

    /** 瞬移（切换动作/重置）时把尾端历史同步到当前姿势，避免甩飞。 */
    reset() {
      this.bone.quaternion.copy(this.initialLocalRot);
      this.bone.updateWorldMatrix(true, false);
      const tail = this.bone.localToWorld(this.boneAxis.clone().multiplyScalar(this.localLength));
      this.currentTail.copy(tail);
      this.prevTail.copy(tail);
    }
  }

  /** 附着在骨骼上的球形碰撞体（rest 时把世界中心换算为骨骼局部偏移）。 */
  class SphereCollider {
    constructor(bone, worldCenter, worldRadius) {
      this.bone = bone;
      bone.updateWorldMatrix(true, false);
      this.offset = bone.worldToLocal(worldCenter.clone());
      bone.getWorldScale(_v1);
      this.localRadius = worldRadius / _v1.x;
    }

    worldCenter() {
      return this.bone.localToWorld(this.offset.clone());
    }

    worldRadius() {
      this.bone.getWorldScale(_v1);
      return this.localRadius * _v1.x;
    }
  }

  /**
   * 按配置建立弹簧骨系统。
   * @param {THREE.Object3D} model glTF 场景根（需已缩放并加入场景层级）
   * @param {object} config {chains:[{match:RegExp, params}], colliders:[{bone, center:[bx,by,bz], radius, groups}]}
   *   center/radius 使用 Blender 骨架 rest 坐标（与 Python 脚本一致），chains 的 colliderGroups 选择碰撞体组
   */
  function createSpringSystem(model, config) {
    const bones = {};
    model.traverse((o) => { if (o.isBone) bones[o.name] = o; });
    const rootBone = bones.Root || Object.values(bones).find((b) => !b.parent || !b.parent.isBone);
    const armNode = rootBone.parent;
    armNode.updateWorldMatrix(true, true);
    armNode.getWorldScale(_v1);
    const armScale = _v1.x;

    const colliders = {};
    for (const c of config.colliders) {
      const bone = bones[c.bone];
      if (!bone) continue;
      const world = armNode.localToWorld(blenderToThree(c.center));
      const col = new SphereCollider(bone, world, c.radius * armScale);
      for (const g of c.groups) (colliders[g] ||= []).push(col);
    }

    const joints = [];
    for (const chain of config.chains) {
      const names = Object.keys(bones).filter((n) => chain.match.test(n)).sort();
      for (const name of names) {
        const bone = bones[name];
        const child = bone.children.find((c) => c.isBone);
        let tailLocal;
        if (child) {
          tailLocal = child.position.clone();
        } else {
          const prevLen = bone.position.length() || 0.03;
          tailLocal = new THREE.Vector3(0, prevLen, 0);
        }
        if (tailLocal.length() < 1e-5) continue;
        const groupCols = (chain.colliderGroups || []).flatMap((g) => colliders[g] || []);
        joints.push({ joint: new SpringJoint(bone, tailLocal, chain.params), colliders: groupCols, depth: depthOf(bone) });
      }
    }
    joints.sort((a, b) => a.depth - b.depth);

    const gravityDir = new THREE.Vector3(0, -1, 0);
    let enabled = true;
    return {
      /** 每帧在 mixer.update 之后调用；大 dt 拆成子步保证稳定。 */
      update(dt) {
        if (!enabled) return;
        const steps = Math.max(1, Math.ceil(dt / (1 / 60)));
        const sub = dt / steps;
        for (let i = 0; i < steps; i++) {
          for (const j of joints) j.joint.step(sub, j.colliders, gravityDir);
        }
      },
      reset() { joints.forEach((j) => j.joint.reset()); },
      setEnabled(v) {
        enabled = v;
        if (!v) joints.forEach((j) => { j.joint.bone.quaternion.copy(j.joint.initialLocalRot); });
        else this.reset();
      },
      count: joints.length,
    };
  }

  /** 骨骼在层级中的深度（父链长度），保证父骨先于子骨模拟。 */
  function depthOf(bone) {
    let d = 0;
    for (let p = bone.parent; p; p = p.parent) d++;
    return d;
  }

  /** 鲸鱼女仆默认弹簧骨配置（Blender 骨架 rest 坐标）。 */
  const WHALE_SPRING_CONFIG = {
    colliders: [
      { bone: 'Head', center: [0, -0.13, 0.63], radius: 0.15, groups: ['head'] },
      { bone: 'Spine02', center: [0, -0.122, 0.45], radius: 0.085, groups: ['body'] },
      { bone: 'Hip', center: [0, -0.112, 0.32], radius: 0.085, groups: ['body', 'hips'] },
      { bone: 'L_Thigh', center: [0.074, -0.113, 0.2], radius: 0.055, groups: ['legs'] },
      { bone: 'R_Thigh', center: [-0.078, -0.111, 0.2], radius: 0.055, groups: ['legs'] },
      { bone: 'L_Calf', center: [0.084, -0.117, 0.1], radius: 0.045, groups: ['legs'] },
      { bone: 'R_Calf', center: [-0.089, -0.115, 0.1], radius: 0.045, groups: ['legs'] },
    ],
    chains: [
      { match: /^Hair\d+_\d+$/, params: { stiffness: 0.6, drag: 0.3, gravity: 0.15, hitRadius: 0.15, maxAngle: 20 }, colliderGroups: ['head', 'body'] },
      { match: /^Skirt\d+_\d+$/, params: { stiffness: 2.0, drag: 0.5, gravity: 0.3, hitRadius: 0.2, maxAngle: 30 }, colliderGroups: ['legs', 'hips'] },
      { match: /^Tail0[1-5]$/, params: { stiffness: 1.4, drag: 0.4, gravity: 0.05, hitRadius: 0.2, maxAngle: 20 }, colliderGroups: ['legs', 'hips'] },
      { match: /^Ahoge_\d$/, params: { stiffness: 1.6, drag: 0.15, gravity: 0.0, hitRadius: 0.1, maxAngle: 30 }, colliderGroups: [] },
      { match: /^Ear_[LR]$/, params: { stiffness: 2.5, drag: 0.3, gravity: 0.0, hitRadius: 0.1, maxAngle: 20 }, colliderGroups: [] },
    ],
  };

  return { blenderToThree, createSpringSystem, WHALE_SPRING_CONFIG };
}