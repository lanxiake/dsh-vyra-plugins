/**
 * 大肥鱼（鲸鱼女仆）· 真实 3D 角色（Chibi 骨骼动画版）—— 主原型的「行为状态机」层
 *
 * 模型与装配的唯一来源：prototype/shared/character/（manifest + 装配层，玻璃海胖墩船长用同一份）
 *   · 换模型只改 shared/character/manifest.js（modelPath/height/clips/…）+ 替换 GLB 文件
 *   · 模型装配（卡通材质/量高贴地/弹簧骨/表情）见 shared/character/chibi-rig.js
 *   · 模型：prototype/assets/character/whale_v2.glb（详见同目录 NOTICE.md）
 *
 * 动画映射（state.mode）：
 *   idle → V2_Observe（穿插呼吸、点头、笑、鞠躬）
 *   walk → V2_Walk（原地小碎步循环；位移由本模块按 walkSpeed 推进，播放倍率与移动速度成正比）
 *   wave → V2_Greet（举手挥手循环；时长由 wave(duration) 控制，结束回 idle）
 *
 * 对外接口与原程序化角色保持一致：
 *   createCharacter() -> { root, inner, update, walkTo, wave, stop, reset, setLookPoint, mode, state, ready, animations, model }
 *
 * 加载状态写入 document.body.dataset.character：'loading' | 'ready' | 'error'（供 e2e 等待）
 */
import * as THREE from 'three';
import { GLTFLoader } from '../vendor/addons/loaders/GLTFLoader.js';
import { createWhaleCharacterKit } from '../shared/character/index.js';

/** 注入 three 的共享角色套件（模型/动作/装配配置均来自 shared/character/manifest.js） */
import { CHARACTER_MANIFEST_V2, CHARACTER_MANIFEST } from '../shared/character/manifest.js';

const legacy = new URLSearchParams(location.search).get('character') === 'v1';
const kit = createWhaleCharacterKit(THREE, { manifest: legacy ? CHARACTER_MANIFEST : CHARACTER_MANIFEST_V2 });
const { CLIP, CHARACTER_HEIGHT, createChibiRig, manifest } = kit;

export const CHARACTER_MODEL_URL = new URL('../' + manifest.modelPath, import.meta.url).href;
export { CHARACTER_HEIGHT };

const DEFAULT_CLIP = CLIP.IDLE;
const WALK_CLIP = CLIP.WALK;
const WAVE_CLIP = CLIP.WAVE;
/** 生活动作 → 模型层 clip 名（chibi_anim.py 由 poses_v2/clips_v2 烘焙并合并进 GLB） */
const ACTION_CLIPS = {
  jump: CLIP.JUMP,
  eat: CLIP.EAT,
  type: CLIP.TYPE,
  sleep: CLIP.SLEEP,
  talk: CLIP.TALK,
  think: CLIP.THINK,
  wave: WAVE_CLIP,
};
/** 循环生活动作的默认持续时长（秒）；jump 由 clip 播完事件 / 兜底计时结束 */
const ACTION_DURATIONS = { jump: 1.6, eat: 3.2, type: 4.6, sleep: 5.2, talk: 3.2, think: 3.8, wave: 1.05 };
/** 按角色清单的生活动作调参：{ speed 播放倍率, minDuration 最短时长 }（旧模型无配置时为空） */
const ACTION_TUNING = manifest.actions ?? {};

/** idle 时随机穿插的小动作（配置来自 manifest.idleFidgets） */
const IDLE_FIDGETS = manifest.idleFidgets;
const [FIDGET_GAP_MIN, FIDGET_GAP_MAX] = manifest.fidgetGap;

/** 行走调参（配置来自 manifest.walk） */
const WALK_BASE_SPEED = manifest.walk.baseSpeed;
const WALK_CLIP_TIME_SCALE = manifest.walk.clipTimeScale;
const WALK_STRIDE_SPEED = manifest.walk.strideSpeed ?? 0;

/** 点击拾取代理：不可见的胶囊体，避免对 16 万三角形逐帧做 raycast */
const HIT_PROXY_RADIUS = 0.7;
const HIT_PROXY_HEIGHT = CHARACTER_HEIGHT;

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

/** 撞到障碍（水线 / 物件碰撞体）时依次尝试的滑动偏转角（先小角度贴边滑，再大角度绕开） */
const SLIDE_ANGLES = [Math.PI / 6, -Math.PI / 6, Math.PI / 3, -Math.PI / 3, Math.PI / 2, -Math.PI / 2];

/**
 * 带滑动的位移：先试完整位移，被挡住就把位移旋转 ±30° / ±60° / ±90° 再试（任意朝向的碰撞面都能贴边滑）。
 * @returns {boolean} 是否至少移动了一部分
 */
function slideMove(pos, dx, dz, bounds) {
  const tryMove = (mx, mz) => {
    let x = pos.x + mx;
    let z = pos.z + mz;
    if (bounds) {
      if (Number.isFinite(bounds.minX)) x = clamp(x, bounds.minX, bounds.maxX);
      if (Number.isFinite(bounds.minZ)) z = clamp(z, bounds.minZ, bounds.maxZ);
    }
    if (bounds?.constrain && !bounds.constrain(x, z)) return false;
    pos.x = x;
    pos.z = z;
    return true;
  };
  if (tryMove(dx, dz)) return true;
  for (const a of SLIDE_ANGLES) {
    const c = Math.cos(a);
    const s = Math.sin(a);
    if (tryMove(dx * c - dz * s, dx * s + dz * c)) return true;
  }
  return false;
}

export function createCharacter() {
  const root = new THREE.Group();
  root.name = 'whale-chibi';
  // 尺寸标定在模型层（chibi-rig.fitToHeight）完成，root 保持 1:1 世界单位
  root.scale.setScalar(1);

  const inner = new THREE.Group();
  inner.name = 'whale-chibi-inner';
  root.add(inner);

  // 点击代理：visible=false 时 three 的 Raycaster 仍会命中（Mesh.raycast 不检查 visible）
  const hitProxy = new THREE.Mesh(
    new THREE.CapsuleGeometry(HIT_PROXY_RADIUS, HIT_PROXY_HEIGHT - HIT_PROXY_RADIUS * 2, 4, 8),
    new THREE.MeshBasicMaterial({ visible: false }),
  );
  hitProxy.name = 'whale-chibi-hit-proxy';
  hitProxy.position.y = HIT_PROXY_HEIGHT / 2;
  hitProxy.visible = false;
  hitProxy.userData.characterHit = true;
  root.add(hitProxy);

  /* ---------- 状态机 ---------- */

  const state = {
    mode: 'idle', // idle | walk | wave
    walkTarget: null,
    walkDone: null,
    walkSpeed: WALK_BASE_SPEED,
    waveT: 0,
    waveDur: 1.05,
    waveDone: null,
    fidget: null, // 当前 idle 小动作的动作名
    fidgetT: 0,
    fidgetDur: 0, // 循环动作的截取时长；一次性动作由 finished 事件收尾
    idleT: 0, // 连续 idle 的累计时长（秒，切换场景 reset 归零）
    nextIdleAt: 8,
    lookPoint: null,
    pace: 1, // 转身与贴边时按实际位移同步步频
    phase: 0, // 走路累计相位（保留字段，兼容旧接口）
    time: 0,
    clip: '', // 当前动作名（与 model 层当前动作一致）
    // 手动移动（WASD）：世界 XZ 方向的单位向量，由 main.js 按相机方向换算后写入
    moveInput: { x: 0, z: 0 },
    manual: false, // 当前是否由 WASD 驱动行走（区别于点击地面的 walkTo）
    speedScale: 1, // 环境速度倍率（浅水涉水时由 main.js 降到 ~0.78）
    action: null, // { kind, clip, t, dur, loop, done } 当前生活动作（jump/eat/type/sleep/talk/think/wave）
  };

  /* ---------- 模型层（装配 + 驱动） ---------- */

  const lookLocal = new THREE.Vector3();
  let rig = null;
  let pending = null; // 模型加载完成前记录的期望动作 { name, fade, speed, force }

  /**
   * 行走动作播放倍率。manifest.walk.strideSpeed 存在时（V2）按真实步幅换算：
   * 倍率 = 世界移动速度 / (动作步幅速度 × 模型缩放)，支撑脚与地面相对静止；否则沿用旧的经验倍率。
   */
  function walkClipSpeed() {
    const speed = state.walkSpeed * state.speedScale;
    if (WALK_STRIDE_SPEED && rig) return speed / (WALK_STRIDE_SPEED * rig.unitScale);
    return WALK_CLIP_TIME_SCALE * (state.walkSpeed / WALK_BASE_SPEED) * state.speedScale;
  }

  /**
   * 切换动作（委托给模型层）。模型未就绪时只记录最后期望，加载完成后对齐。
   * @param {string} name 动作名
   * @param {{ fade?: number, speed?: number, force?: boolean }} [opts]
   */
  function play(name, opts = {}) {
    const target = !rig || rig.animations.includes(name) ? name : DEFAULT_CLIP;
    if (!rig) {
      pending = { name: target, fade: opts.fade ?? 0, speed: opts.speed ?? 1, force: true };
      state.clip = target;
      return;
    }
    rig.play(target, opts);
    state.clip = rig.clip;
  }

  function syncMoveAnimation(dt) {
    if (!rig) return;
    // walk 为原地小碎步循环；按实际移动速度换算播放倍率，速度变了只更新 timeScale 不重启动作
    if (state.mode === 'walk') {
      if (state.blocked) play(DEFAULT_CLIP, { fade: .18 });
      else play(WALK_CLIP, { fade: .16, speed: walkClipSpeed() * state.pace });
    }
    if (state.mode === 'idle') {
      state.idleT += dt;
      if (state.fidget) {
        if (state.fidgetDur > 0) {
          state.fidgetT += dt;
          if (state.fidgetT >= state.fidgetDur) endFidget();
        }
      } else if (state.idleT > state.nextIdleAt) {
        startFidget();
      }
    }
  }

  function startFidget() {
    const pool = IDLE_FIDGETS.filter((f) => rig.animations.includes(f.clip) && f.clip !== state.fidget);
    if (!pool.length) {
      state.nextIdleAt = state.idleT + FIDGET_GAP_MIN;
      return;
    }
    const item = pool[Math.floor(Math.random() * pool.length)];
    state.fidget = item.clip;
    state.fidgetT = 0;
    state.fidgetDur = item.once ? 0 : item.dur[0] + Math.random() * (item.dur[1] - item.dur[0]);
    state.nextIdleAt = state.idleT + FIDGET_GAP_MIN + Math.random() * (FIDGET_GAP_MAX - FIDGET_GAP_MIN);
    play(item.clip, { fade: 0.3 });
  }

  function endFidget() {
    if (!state.fidget) return;
    state.fidget = null;
    state.fidgetT = 0;
    state.fidgetDur = 0;
    if (state.mode === 'idle' && !state.walkTarget) play(DEFAULT_CLIP, { fade: 0.3 });
  }

  /* ---------- 模型加载 ---------- */

  document.body.dataset.character = 'loading';
  let resolveReady;
  const ready = new Promise((resolve) => { resolveReady = resolve; });

  new GLTFLoader().load(
    CHARACTER_MODEL_URL,
    (gltf) => {
      try {
        setupModel(gltf);
        document.body.dataset.character = 'ready';
        resolveReady(true);
      } catch (err) {
        console.error('[character] 模型初始化失败', err);
        document.body.dataset.character = 'error';
        resolveReady(false);
      }
    },
    undefined,
    (err) => {
      console.error('[character] GLB 加载失败：', CHARACTER_MODEL_URL, err);
      document.body.dataset.character = 'error';
      resolveReady(false);
    },
  );

  function setupModel(gltf) {
    rig = createChibiRig(gltf, { parent: inner, height: CHARACTER_HEIGHT });
    // 一次性小动作（转圈/鞠躬）播完自动收尾
    // Centre turns on the ankle midpoint, not the hair/tail bounding box.
    if (!legacy) inner.position.z = -0.158;
    rig.setFinishedHandler((name) => {
      if (state.mode === 'idle' && state.fidget === name) endFidget();
      else if (state.mode === 'action' && state.action?.clip === name) endAction();
    });

    // 加载完成前已经发生的状态（切场景 reset、已点走路/挥手等）在这里对齐
    if (state.mode === 'walk') play(WALK_CLIP, { fade: 0, speed: walkClipSpeed(), force: true });
    else if (state.mode === 'wave') play(WAVE_CLIP, { fade: 0, force: true });
    else if (pending) play(pending.name, { fade: 0, speed: pending.speed, force: true });
    else play(DEFAULT_CLIP, { fade: 0, force: true });
    pending = null;
  }

  /* ---------- 移动 / 状态切换 ---------- */

  function faceTowards(angle, dt) {
    const delta = angle - root.rotation.y;
    const d = Math.atan2(Math.sin(delta), Math.cos(delta));
    const limit = Math.min(0.19, 4.6 * dt);
    root.rotation.y += clamp(d * (1 - Math.exp(-10 * dt)), -limit, limit);
  }

  // 转身时先收步。保留小幅碎步，避免低帧率下按键失去响应。
  function advance(nx, nz, dt, bounds, remaining = Infinity) {
    const angle = Math.atan2(nx, nz);
    faceTowards(angle, dt);
    const alignment = clamp((Math.cos(angle - root.rotation.y) + .25) / 1.12, 0, 1);
    const stride = state.walkSpeed * state.speedScale * dt;
    const step = Math.min(remaining, stride * (.24 + .76 * alignment * alignment * (3 - 2 * alignment)));
    const pos = root.position;
    const x = pos.x, z = pos.z;
    slideMove(pos, nx * step, nz * step, bounds);
    const distance = Math.hypot(pos.x - x, pos.z - z);
    state.blocked = distance < .00001;
    state.phase += distance;
    state.pace = clamp(distance / Math.max(stride, .00001), .36, 1);
    return !state.blocked;
  }

  function walkTo(target, onArrive) {
    state.mode = 'walk';
    state.manual = false;
    state.action = null;
    delete document.body.dataset.action;
    state.walkTarget = new THREE.Vector3(target.x, 0, target.z);
    state.walkDone = onArrive ?? null;
    state.waveT = 0;
    state.waveDone = null;
    state.fidget = null;
    state.fidgetDur = 0;
    state.idleT = 0;
    document.body.dataset.walking = 'true';
    play(WALK_CLIP, { fade: 0.16, speed: walkClipSpeed() });
  }

  /**
   * 设置 WASD 手动移动方向（世界 XZ，非零即移动；传 (0,0) 表示松开按键）。
   * 实际位移 / 转向 / 动作切换在 update() 里完成，点击寻路会被手动移动抢占。
   */
  function setMoveInput(x, z) {
    state.moveInput.x = Number.isFinite(x) ? x : 0;
    state.moveInput.z = Number.isFinite(z) ? z : 0;
  }

  function wave(duration, onDone) {
    playAction('wave', { duration, onDone });
  }

  /** 结束当前生活动作并回到待机 */
  function endAction() {
    if (!state.action) return;
    const done = state.action.done;
    state.action = null;
    if (state.mode === 'action') {
      state.mode = 'idle';
      state.idleT = 0;
      state.nextIdleAt = 8 + Math.random() * 8;
      play(DEFAULT_CLIP, { fade: 0.22 });
    }
    delete document.body.dataset.action;
    if (typeof done === 'function') done();
  }

  /**
   * 播放生活动作：jump / eat / type / sleep / talk / think / wave。
   * jump 由动画播完回调收尾；其余循环动作播放 duration 秒后自动回待机。
   * @param {string} kind
   * @param {{ duration?: number, onDone?: Function }} [opts]
   */
  function playAction(kind, opts = {}) {
    const clip = ACTION_CLIPS[kind];
    if (!clip) return false;
    if (rig && !rig.animations.includes(clip)) return false;
    state.mode = 'action';
    state.manual = false;
    state.walkTarget = null;
    state.walkDone = null;
    state.waveT = 0;
    state.waveDone = null;
    state.fidget = null;
    state.fidgetDur = 0;
    state.idleT = 0;
    const tuning = ACTION_TUNING[kind] ?? {};
    state.action = {
      kind,
      facePoint: opts.facePoint,
      clip,
      t: 0,
      dur: Math.max(opts.duration ?? ACTION_DURATIONS[kind] ?? 3, tuning.minDuration ?? 0),
      loop: kind !== 'jump',
      done: opts.onDone ?? null,
    };
    document.body.dataset.walking = 'false';
    document.body.dataset.action = kind;
    play(clip, { fade: 0.18, force: true, speed: tuning.speed ?? 1 });
    return true;
  }

  function stop() {
    const needIdle = state.mode !== 'idle' || !!state.fidget;
    state.mode = 'idle';
    state.action = null;
    delete document.body.dataset.action;
    state.manual = false;
    state.walkTarget = null;
    state.walkDone = null;
    state.waveDone = null;
    state.fidget = null;
    state.fidgetDur = 0;
    state.idleT = 0;
    document.body.dataset.walking = 'false';
    if (needIdle) play(DEFAULT_CLIP, { fade: 0.22 });
  }

  function reset() {
    stop();
    state.moveInput.x = 0;
    state.moveInput.z = 0;
    state.action = null;
    delete document.body.dataset.action;
    state.speedScale = 1;
    state.waveT = 0;
    state.fidgetT = 0;
    state.idleT = 0;
    state.nextIdleAt = 8;
    state.time = 0;
    state.pace = 1;
    state.phase = 0;
    inner.position.y = 0;
    state.lookPoint = null;
    // 切场景复位：丢弃残留的淡出动作，idle 从头播放，弹簧骨同步到待机第一帧
    if (rig) {
      rig.reset();
      state.clip = rig.clip;
    } else {
      pending = { name: DEFAULT_CLIP, fade: 0, speed: 1, force: true };
      state.clip = DEFAULT_CLIP;
    }
  }

  function update(dt, time, bounds) {
    state.time = time;
    state.blocked = false;

    /* ---- 移动：WASD 手动移动优先，其次才是点击地面的 walkTo 寻路 ---- */
    const inp = state.moveInput;
    const hasInput = inp.x !== 0 || inp.z !== 0;
    if (hasInput) {
      const len = Math.hypot(inp.x, inp.z);
      const nx = inp.x / len;
      const nz = inp.z / len;
      // 手动移动抢占：取消点击寻路 / 挥手 / 小动作，切到行走动作
      if (state.mode !== 'walk' || state.manual !== true || state.walkTarget) {
        state.mode = 'walk';
        state.manual = true;
        state.action = null;
        delete document.body.dataset.action;
        state.walkTarget = null;
        state.walkDone = null;
        state.waveT = 0;
        state.waveDone = null;
        state.fidget = null;
        state.fidgetDur = 0;
        state.idleT = 0;
        document.body.dataset.walking = 'true';
        play(WALK_CLIP, { fade: 0.16, speed: walkClipSpeed() });
      }
      advance(nx, nz, dt, bounds);
    } else if (state.mode === 'walk' && state.manual) {
      // 松开 WASD：停在原地回待机
      state.manual = false;
      state.mode = 'idle';
      state.idleT = 0;
      state.nextIdleAt = 8 + Math.random() * 8;
      document.body.dataset.walking = 'false';
      play(DEFAULT_CLIP, { fade: 0.2 });
    } else if (state.mode === 'walk' && state.walkTarget) {
      const pos = root.position;
      const dx = state.walkTarget.x - pos.x;
      const dz = state.walkTarget.z - pos.z;
      const dist = Math.hypot(dx, dz);
      if (dist < .008 && bounds?.constrain && !bounds.constrain(state.walkTarget.x, state.walkTarget.z)) {
        stop();
      } else if (dist < .008) {
        pos.x = state.walkTarget.x;
        pos.z = state.walkTarget.z;
        state.mode = 'idle';
        state.walkTarget = null;
        const cb = state.walkDone;
        state.walkDone = null;
        state.idleT = 0;
        state.nextIdleAt = 8 + Math.random() * 8;
        document.body.dataset.walking = 'false';
        play(DEFAULT_CLIP, { fade: 0.22 });
        if (cb) cb();
      } else {
        const moved = advance(dx / dist, dz / dist, dt, bounds, dist);
        if (!moved) {
          // 完全被障碍挡住（无滑动空间）：停下回待机
          state.mode = 'idle';
          state.walkTarget = null;
          state.walkDone = null;
          state.idleT = 0;
          state.nextIdleAt = 8 + Math.random() * 8;
          document.body.dataset.walking = 'false';
          play(DEFAULT_CLIP, { fade: 0.22 });
        }
      }
    }

    /* ---- 生活动作计时 / 收尾 ---- */
    if (state.mode === 'action' && state.action) {
      const a = state.action;
      if (a.facePoint) {
        const dx = a.facePoint.x - root.position.x, dz = a.facePoint.z - root.position.z;
        if (dx * dx + dz * dz > .04) faceTowards(Math.atan2(dx, dz), dt);
      }
      a.t += dt;
      if ((!a.loop && a.t >= a.dur) || (a.loop && a.t >= a.dur)) endAction();
    }

    /* ---- idle 小动作穿插（含 walk 动作倍率同步） ---- */
    syncMoveAnimation(dt);

    /* ---- 模型层驱动：动画 → 弹簧骨 → 表情 ---- */
    if (rig) {
      root.updateMatrixWorld(true); // 先应用本帧位移/转向，弹簧骨惯性才能跟随
      const gaze = state.mode === 'idle' ? state.lookPoint : state.action?.kind === 'wave' ? state.action.facePoint : null;
      if (gaze) {
        // 道具的站位和朝向是 XZ 点，不能直接当 Vector3 使用。
        const p = root.worldToLocal(lookLocal.set(gaze.x, gaze.y ?? root.position.y + 1.04, gaze.z));
        const distance = Math.hypot(p.x, p.z);
        const visible = clamp(1 + p.z / Math.max(.01, distance), 0, 1);
        rig.setGaze(visible * clamp(Math.atan2(p.x, p.z), -1, 1),
          visible * clamp((p.y - 1.07) / Math.max(.5, distance), -1, 1));
      } else rig.setGaze(0, 0);
      rig.update(dt);
    }

    return { walking: state.mode === 'walk' && !state.blocked, waving: state.action?.kind === 'wave' || state.mode === 'wave', acting: state.mode === 'action', action: state.action?.kind ?? null };
  }

  return {
    root,
    inner,
    hitProxy,
    update,
    walkTo,
    setMoveInput,
    wave,
    playAction,
    setSpeedScale(scale) { state.speedScale = Number.isFinite(scale) ? Math.max(0.3, Math.min(1.5, scale)) : 1; },
    stop,
    reset,
    setLookPoint(point) {
      // 空闲时只改变视线，悬停不会带动身体旋转。
      state.lookPoint = point ? new THREE.Vector3(point.x, point.y ?? 1.4, point.z) : null;
    },
    get mode() { return state.mode; },
    get model() { return rig?.model ?? null; },
    get animations() { return rig ? rig.animations : []; },
    /** 模型层运行诊断（e2e / 调试用） */
    get stats() { return rig ? rig.stats : null; },
    get rig() { return rig; },
    ready,
    state,
  };
}