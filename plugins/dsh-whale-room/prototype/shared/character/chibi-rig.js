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

  // The hand basis is measured from the actual bind pose. Local +Y follows
  // a digit, but neither the wrist roll nor the thumb axis is symmetric.
  function createHandPerformance(model, arms) {
    const V = THREE.Vector3, Q = THREE.Quaternion;
    const records = new Map(), saved = new Map();
    const basis = new THREE.Matrix4();
    for (const {sign, hand} of arms) {
      const digits = ['Thumb','Index','Middle','Ring','Little'].map(n =>
        model.getObjectByName((sign > 0 ? 'L_' : 'R_') + n));
      if (digits.some(d => !d)) continue;
      const forward = new V(0,1,0).applyQuaternion(digits[2].quaternion);
      const palm = digits[4].position.clone().sub(digits[1].position).cross(forward).normalize().multiplyScalar(sign);
      const across = forward.clone().cross(palm).normalize();
      const bind = new Q().setFromRotationMatrix(basis.makeBasis(across,forward,palm)).invert();
      records.set(sign,{hand, digits, bind, across, palm});
    }
    function restore() {
      for (const [bone,q] of saved) bone.quaternion.copy(q);
      saved.clear();
    }
    const props = new THREE.Group();
    props.name = 'gesture-props';
    props.position.copy(model.position);
    props.quaternion.copy(model.quaternion);
    props.scale.copy(model.scale).multiplyScalar(1/1.56);
    model.parent.add(props);
    const board = new THREE.Group();
    board.name = 'whale-keyboard';
    props.add(board);
    // Wrist, keybed and food use the same character-local units as arm IK.
    board.position.set(0,.56,.486);
    const material = (color, emissive=0) => new THREE.MeshStandardMaterial({color,emissive,roughness:.45});
    function box(x,y,z,color,glow,offset) {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(x,y,z),material(color,glow));
      mesh.position.y = offset;
      board.add(mesh);
    }
    box(.49,.024,.172,0x17426c,0x071e36,0);
    box(.492,.006,.174,0x64edff,0x279cb7,-.004);
    const keys = new THREE.InstancedMesh(new THREE.BoxGeometry(.033,.014,.031),material(0xffffff,0x102535),36);
    keys.frustumCulled = false;
    board.add(keys);
    const mat = new THREE.Matrix4(), color = new THREE.Color();
    const mealProps = new THREE.Group();
    mealProps.name = 'rice-meal';
    props.add(mealProps);
    const bowl = new THREE.Group();
    bowl.name = 'rice-bowl';
    mealProps.add(bowl);
    const porcelain = material(0x28729b), gold = material(0xfab65a), ivory = material(0xfffdf0);
    function profile(points, finish) {
      const shape = new THREE.LatheGeometry(points.map(([r,y])=>new THREE.Vector2(r,y)),40);
      bowl.add(new THREE.Mesh(shape,finish));
    }
    profile([[0,0],[.046,0],[.046,.012],[.065,.017],[.084,.032],[.101,.057],[.111,.088],[.114,.095],[.107,.097],[.095,.071],[0,.067]],porcelain);
    profile([[.11,.081],[.112,.086],[.113,.089]],ivory);
    profile([[.113,.091],[.115,.096],[.106,.099]],gold);
    profile([[.0465,.002],[.0465,.007]],gold);
    // Tightly packed grains share one draw call per serving.
    const grainShape = new THREE.SphereGeometry(1,7,5);
    function serving(parent,radius,height,count) {
      const mound = new THREE.Mesh(new THREE.SphereGeometry(1,20,12), ivory);
      mound.scale.set(radius,height,radius);
      parent.add(mound);
      const grains = new THREE.InstancedMesh(grainShape,ivory,count);
      const grain = new THREE.Object3D();
      for (let i=0;i<count;i++) {
        const angle = i*2.39996, t = Math.sqrt((i+.5)/count);
        grain.position.set(Math.cos(angle)*t*radius,Math.sqrt(1-t*t)*height,Math.sin(angle)*t*radius);
        grain.rotation.set(.4*Math.sin(i),angle*3,.48*Math.cos(i*5));
        grain.scale.set(.009,.004,.005);
        grain.updateMatrix();
        grains.setMatrixAt(i,grain.matrix);
      }
      parent.add(grains);
    }
    const rice = new THREE.Group();
    rice.position.y = .094;
    bowl.add(rice);
    serving(rice,.103,.042,245);
    const portion = new THREE.Group();
    portion.name = 'mouthful';
    mealProps.add(portion);
    serving(portion,.033,.026,28);
    const lacquer = material(0x983020), bamboo = material(0xeaa958);
    const sticks = [-1,1].map(sign => {
      const stick = new THREE.Group();
      stick.name = sign<0 ? 'chopstick-a' : 'chopstick-b';
      mealProps.add(stick);
      function segment(y,h,r0,r1,finish){
        const mesh=new THREE.Mesh(new THREE.CylinderGeometry(r1,r0,h,10),finish);
        mesh.position.y=y+h/2;
        stick.add(mesh);
      }
      segment(0,.144,.0028,.005,bamboo);
      segment(.144,.126,.005,.006,lacquer);
      segment(.247,.008,.0062,.0062,gold);
      return stick;
    });
    const foodTip = new V(), grip = new V(), shaft = new V(), up = new V(0,1,0);
    let pinch=0, scoop=0;
    function serve(t, weight) {
      const smooth = THREE.MathUtils.smoothstep;
      // Hold the rice between the tips until the bite. Withdraw before opening again.
      const reach = smooth(t,.16,.46) * (1-smooth(t,.56,.86));
      scoop = smooth(t,.03,.12)*(1-smooth(t,.16,.28));
      pinch = smooth(t,.08,.16)*(1-smooth(t,.68,.96));
      const load = smooth(t,.115,.18)*(1-smooth(t,.46,.56));
      const raise = .034*reach;
      bowl.position.set(.077,.551+raise,.448);
      bowl.scale.setScalar(Math.sqrt(weight));
      foodTip.set(.022,.715-.048*scoop,.468);
      foodTip.lerp(lipOffset.copy(lip).addScaledVector(front,.031),reach);
      foodTip.z += .052*Math.sin(reach*Math.PI);
      portion.position.copy(foodTip);
      portion.position.y += .009;
      portion.scale.setScalar(load*Math.sqrt(weight));
      portion.visible = load>.015;
      return reach;
    }
    function placeChopsticks(digits, weight) {
      // The grip follows the thumb pad and index base even during an interrupted blend.
      digits[0].localToWorld(grip.set(0,.014,0));
      digits[1].localToWorld(tip.set(0,.008,0));
      grip.lerp(tip,.67);
      model.worldToLocal(grip).multiplyScalar(1.56);
      for (let i=0;i<2;i++) {
        const stick=sticks[i], s=i===0 ? -1 : 1;
        stick.position.copy(foodTip);
        stick.position.z += s*(.032-.023*pinch);
        shaft.subVectors(grip,stick.position);
        shaft.z += s*.009;
        shaft.y += s*.004;
        stick.quaternion.setFromUnitVectors(up,shaft.normalize());
        stick.scale.setScalar(Math.sqrt(weight));
      }
    }
    props.traverse(o => {o.raycast = () => {};});
    function hide() {board.visible = mealProps.visible = false;}
    hide();
    const mouth = model.getObjectByName('mouth'), lip = new V();
    mouth?.geometry?.computeBoundingBox();
    let tap = 0, side = 1, finger = 1;
    function press(sign) {return sign === side ? tap : 0;}
    function prepare(typing,key,eating,meal) {
      board.visible = typing > .015;
      mealProps.visible = eating > .05;
      if (board.visible) {
        board.scale.setScalar(Math.sqrt(typing));
        const beat = key.time * 20 / key.getClip().duration;
        const n = Math.floor(beat);
        side = n%2 ? -1 : 1;
        finger = [1,2,2,1,3,1,2,3,1,1][n%10];
        tap = Math.sin(Math.PI*(beat-n))**2;
      }
      if (!mealProps.visible) return 0;
      if (mouth?.geometry?.boundingBox) {
        mouth.geometry.boundingBox.getCenter(lip);
        model.worldToLocal(mouth.localToWorld(lip)).multiplyScalar(1.56);
      } else lip.set(0,.83,.38);
      return serve((meal.time*2/meal.getClip().duration)%1,eating);
    }
    // Local fingertip centers from whale_v2 vertices with digit weight > .4.
    const tips = {
      1: [null,[.0018,.0276,.0003],[.0001,.0313,-.0016],[-.003,.0266,-.0014]],
      '-1': [null,[.0006,.0263,.002],[-.0004,.0311,.0022],[.0027,.0267,-.0015]],
    };
    const tip = new V();
    function strike(digit, typing) {
      digit.localToWorld(tip.fromArray(tips[side][finger]));
      model.worldToLocal(tip).multiplyScalar(1.56).sub(board.position);
      const column = THREE.MathUtils.clamp(Math.round(tip.x/.039+5.5),0,11);
      const row = THREE.MathUtils.clamp(Math.round(tip.z/.046+1),0,2);
      const index = row*12+column;
      const depth = tap*THREE.MathUtils.smoothstep(typing,.7,1);
      for (let i=0;i<36;i++) {
        const amount = i === index ? depth : 0;
        mat.makeTranslation((i%12-5.5)*.039,.021-.007*amount,(Math.floor(i/12)-1)*.046);
        keys.setMatrixAt(i,mat);
        color.setHex(i%12===0 || i%12===11 ? 0x7cc6e3 : 0xcdefff);
        keys.setColorAt(i,color.lerp(highlight,amount));
      }
      keys.instanceMatrix.needsUpdate = keys.instanceColor.needsUpdate = true;
    }
    const highlight = new THREE.Color(0x12e9ff);
    const normal = new V(), dir = new V(), lateral = new V(), curl = new V();
    const target = new Q(), inv = new Q(), modelQ = new Q(), rot = new Q();
    function orientation(q) {
      dir.normalize();
      lateral.crossVectors(dir,normal).normalize();
      normal.crossVectors(lateral,dir).normalize();
      return q.setFromRotationMatrix(basis.makeBasis(lateral,dir,normal));
    }
    function pose(sign, typing, eating) {
      const record = records.get(sign), weight = typing+eating;
      if (!record || weight < .001) return;
      const {hand,digits,bind,across,palm} = record;
      const food = eating/weight, w = Math.min(1,weight);

      dir.set(-sign*.12,-.25,1);
      normal.set(0,-1,-.12);
      if (food > 0) {
        const start = orientation(rot);
        if (sign > 0) {
          dir.set(-.84,.05,.65);
          normal.set(-.16,1,-.15);
        } else {
          dir.set(.72,.45-.24*pinch,.72);
          normal.set(.67,-.17,-.69);
        }
        orientation(target);
        target.copy(start.slerp(target,food));
      } else orientation(target);
      model.getWorldQuaternion(modelQ);
      hand.parent.getWorldQuaternion(inv).invert();
      target.multiply(bind).premultiply(modelQ).premultiply(inv);
      saved.set(hand,hand.quaternion.clone());
      hand.quaternion.slerp(target,w);
      for (let i=0;i<digits.length;i++) {
        const bone = digits[i];
        saved.set(bone,bone.quaternion.clone());
        const typingBend = i===0 ? .08 : .08+.035*i+(i===finger ? press(sign)*.3 : 0);
        const grasp = sign>0 ? (i===0 ? .13 : .29+.04*i) :
          (i===0 ? .44 : i===1 ? .45+.22*pinch : .59+.06*i);
        const bend = typingBend + (grasp-typingBend)*food;
        curl.copy(across);
        if (!i) curl.addScaledVector(palm,sign*.65).normalize();
        bone.quaternion.premultiply(rot.setFromAxisAngle(curl,bend*w));
      }
      hand.updateMatrixWorld(true);
      if (board.visible && sign === side) strike(digits[finger], typing);
      if (sign < 0 && mealProps.visible) placeChopsticks(digits,eating);
    }
    const lipOffset = new V(), front = new V(0,0,1);
    return {prepare, pose, restore, press, hide, get scoop(){return scoop;}, get lipY(){return lip.y;}, get lipZ(){return lip.z;}};
  }

  // Older gestures were authored for a different shoulder rest pose. Solve in
  // world space, with targets relative to the character, never to the camera.
  function createGestureSolver(model) {
    const arms = ['L', 'R'].map((side, i) => ({
      sign: i ? -1 : 1,
      upper: model.getObjectByName(side + '_Upperarm'),
      elbow: model.getObjectByName(side + '_Forearm'),
      hand: model.getObjectByName(side + '_Hand'),
    })).filter(a => a.upper && a.elbow && a.hand);
    const hands = createHandPerformance(model, arms);
    const saved = new Map();
    for (const { upper, elbow } of arms) {
      saved.set(upper, upper.quaternion.clone());
      saved.set(elbow, elbow.quaternion.clone());
    }
    let applied = false;
    function restore() {
      if (applied) for (const [bone, q] of saved) bone.quaternion.copy(q);
      hands.restore();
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
      const key = actions.get('Type'), meal = actions.get('Eat');
      const typing = key?.isScheduled() ? key.getEffectiveWeight() : 0;
      const eating = meal?.isScheduled() ? meal.getEffectiveWeight() : 0;
      const bite = hands.prepare(typing, key, eating, meal);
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
            case 'Type':
              x = .128 + .012 * Math.sin(t*3.92 + sign);
              y = .647 - .011 * hands.press(sign);
              z = .401 + .009 * Math.cos(t*5.88 + sign);
              break;
            case 'Eat':
              if (sign < 0) {
                x = .188 - bite * .009;
                y = .728 - .035*hands.scoop + bite * (hands.lipY - .75);
                z = .407 + .024 * Math.sin(bite * Math.PI) + bite * (hands.lipZ - .336);
              } else { x = .167; y = .534 + .034*bite; z = .384; }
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
        hands.pose(sign, typing, eating);
      }
    }
    return { restore, solve, hide: hands.hide };
  }

  /**
   * 装配角色模型。
   * @param {{ scene: THREE.Group, animations: THREE.AnimationClip[] }} gltf GLTFLoader 结果
   * @param {{ parent: THREE.Object3D, height?: number, raycast?: boolean }} opts
   *   parent 为挂载节点；raycast=true 保留网格射线拾取（玻璃海）
   */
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
    // Start an interrupted transition at the actual current pose. Three's
    // crossFadeFrom otherwise restarts the outgoing action at weight one.
    let transition = null;
    function blendTo(next, seconds) {
      const layers = [];
      for (const action of actions.values()) {
        if (!action.isScheduled() && action !== next) continue;
        const start = action.isScheduled() ? action.getEffectiveWeight() : 0;
        layers.push({ action, start, end: action === next ? 1 : 0 });
      }
      transition = { layers, seconds, age: 0 };
    }
    function advanceBlend(dt) {
      if (!transition) return;
      transition.age += dt;
      const u = Math.min(1, transition.age / transition.seconds);
      const k = u * u * (3 - 2 * u);
      for (const { action, start, end } of transition.layers) {
        if (u === 1 && !end) action.stop();
        else action.setEffectiveWeight(start + (end - start) * k);
      }
      if (u === 1) transition = null;
    }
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
    const moods = {
      work:{look_y:-.35,brow_up:.14}, rain:{look_y:.3,brow_up:.23}, evening:{smile_eyes:.18,look_x:-.2},
      happy:{smile_eyes:.28,brow_up:.32}, greet:{brow_up:.5,smile_eyes:.18},
      thought:{look_x:.29,look_y:.36,brow_sad:.14}, water:{brow_up:.58,smile_eyes:.25},
      talk:{brow_up:.3}, complain:{brow_sad:.56,look_x:-.24},
      grumble:{brow_angry:.78,look_x:.32}, sad:{brow_sad:.87,look_y:-.38},
      sleepy:{blink:.58,brow_sad:.36,look_y:-.26},
    };
    let nod = 0, tilt = 0;
    function followGaze(dt) {
      if (!useV2Face || !idleBones.head) return;
      attention.lerp(gaze, 1 - Math.exp(-dt * 5));
      const speech = face.speech;
      const age = speech?.age ?? 0, mood = speech?.mood;
      const free = currentName !== 'Sleep' && currentName !== 'Eat' && currentName !== 'Type';
      const k = 1 - Math.exp(-dt*9);
      nod += ((speech && free ? .047*Math.sin(age*7.4) + (mood==='sad' ? .06 : 0) : 0)-nod)*k;
      tilt += ((speech && free ? (mood==='grumble' ? -.085 : mood==='thought' ? .09 : .037*Math.sin(age*4)) : 0)-tilt)*k;
      if (Math.abs(attention.x)+Math.abs(nod)+Math.abs(tilt) < .001) return;
      const head = idleBones.head;
      headRest.copy(head.quaternion);
      head.parent.getWorldQuaternion(headParent);
      headAxis.set(0, 1, 0).applyQuaternion(headParent.invert());
      head.quaternion.premultiply(idleQuat.setFromAxisAngle(headAxis, .19 * attention.x));
      head.quaternion.multiply(idleQuat.setFromEuler(idleEuler.set(nod,0,tilt)));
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
      if (useV2Face) {
        if (prev && prev !== next && fade > 0) blendTo(next, fade);
        else {
          transition = null;
          for (const a of actions.values()) if (a !== next && a.isScheduled()) a.stop();
        }
      }
      // Reversing a fade must retain the phase of a still playing loop.
      if (!transition || !next.isRunning() || next.loop === THREE.LoopOnce) next.reset();
      next.enabled = true;
      next.setEffectiveTimeScale(speed);
      if (!transition) next.setEffectiveWeight(1);
      next.play();
      if (transition) advanceBlend(0);
      else if (prev && prev !== next) {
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
      const expr = {...expressionAt(currentName, current ? current.time : 0)};
      if (face.speech && currentName !== 'Sleep') Object.assign(expr, moods[face.speech.mood]);
      if (currentName === 'Eat' && current) {
        const bite = .5-.5*Math.cos(current.time*4*Math.PI/current.getClip().duration);
        expr.brow_up = .15 + bite*.38;
        expr.talk = bite*.95;
        expr.look_y = -.33*(1-bite);
      }
      face.setExpression(exprOverride ?? (gaze.lengthSq() ? {
        ...expr, look_x: gaze.x * .58, look_y: gaze.y * .45, brow_up: .12,
      } : expr));
      face.update(dt);
      if (useV2Face && currentName === 'Eat' && current && !exprOverride) {
        const u = (current.time*2/current.getClip().duration)%1;
        const open = THREE.MathUtils.smoothstep(u,.29,.43)*(1-THREE.MathUtils.smoothstep(u,.49,.57));
        const chew = u>.57 ? .19*Math.sin((u-.57)*Math.PI*7)**2 : 0;
        face.bite(1-open*.99-chew,current.getEffectiveWeight());
      }
    }

    /** 每帧驱动：（V2 复位受控形态键）→ 动画 → 骨骼矩阵 → 弹簧骨 → 表情。 */
    function update(dt) {
      // Keep mixer output separate from procedural facial offsets.
      face.beforeMix?.();
      restoreHead();
      gestures?.restore();
      advanceBlend(dt);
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
      gestures?.hide();
      face.speak?.(null);
      nod = tilt = 0;
      attention.set(0, 0);
      gaze.set(0, 0);
      transition = null;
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
      setGaze(x, y) { if (useV2Face) gaze.set(Number.isFinite(x) ? x : 0, Number.isFinite(y) ? y : 0); },
      /** 手动表情覆盖，传 null 恢复跟随动作。 */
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