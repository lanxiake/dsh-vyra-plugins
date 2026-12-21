/**
 * 大肥鱼 · 真实 3D 角色（GLB 骨骼动画版）
 *
 * 模型：prototype/assets/character/dafeiyu.glb（23.6MB，详见同目录 NOTICE.md）
 *   来源：Deepseek 大肥鱼 Q 版 3D 模型（PekolandBBQ/Deepseek-Dafeiyu-Chibi-3D-Model refine）
 *   许可：CC BY-NC-SA 4.0（署名：上善无形 / ZipZipPipe / merzlin）
 *   结构：138 个网格 / 9 个蒙皮 / 16 段 10s 循环动画；根节点朝 +Z（与场景朝向约定一致），身高约 2.04，脚底 y≈-0.05
 *
 * 动画映射（state.mode）：
 *   idle → idle（每隔 12~24s 随机穿插 look / listen / pet / play / water / fish / paint / write / swing 小动作）
 *   walk → walk（原地循环；位移仍由本模块按 walkSpeed 推进，步频与模型 walk 循环一致）
 *   wave → contact（举手挥手 + 闭眼笑；时长由 wave(duration) 控制，结束回 idle）
 *   sleep / bench / bench-read 是躺姿/坐姿，不用于站立移动
 *
 * 对外接口与原程序化角色保持一致：
 *   root / inner / update / walkTo / wave / stop / reset / setLookPoint / mode / state
 * 另加：
 *   ready（Promise<boolean>，模型加载完成 / 失败时 resolve）、animations（可用动画名数组）、model（加载后的 THREE.Group）
 *
 * 加载状态写入 document.body.dataset.character：'loading' | 'ready' | 'error'（供 e2e 等待）
 */
import * as THREE from 'three';
import { GLTFLoader } from '../vendor/addons/loaders/GLTFLoader.js';

export const CHARACTER_MODEL_URL = new URL('../assets/character/dafeiyu.glb', import.meta.url).href;

const DEFAULT_CLIP = 'idle';
const WALK_CLIP = 'walk';
const WAVE_CLIP = 'contact';
/** 站立时可以从 idle 穿插的小动作（不含 sleep / bench / bench-read 这些躺坐姿势） */
const IDLE_FIDGETS = ['look', 'listen', 'pet', 'play', 'water', 'fish', 'paint', 'write', 'swing'];
const FIDGET_MIN_DUR = 2.6;
const FIDGET_MAX_DUR = 4.4;
const FIDGET_GAP_MIN = 12;
const FIDGET_GAP_MAX = 24;
const WALK_CADENCE = 4.2; // 与旧程序化角色一致：角速度(rad/s)，原项目 stride = t * 4.2

/** 模型原始尺寸（实测 bbox）：高 2.04、脚底 y ≈ -0.05。缩放到与旧角色（≈2.24）接近的比例 */
const ROOT_SCALE = 1.08;
const FOOT_LIFT = 0.05;
/** 点击拾取代理：不可见的胶囊体，避免对 474k 三角形逐帧做 raycast */
const HIT_PROXY_RADIUS = 0.62;
const HIT_PROXY_HEIGHT = 2.16;

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

export function createCharacter() {
  const root = new THREE.Group();
  root.name = 'dafeiyu';
  root.scale.setScalar(ROOT_SCALE);

  const inner = new THREE.Group();
  inner.name = 'dafeiyu-inner';
  root.add(inner);

  // 点击代理：visible=false 时 three 的 Raycaster 仍会命中（Mesh.raycast 不检查 visible）
  const hitProxy = new THREE.Mesh(
    new THREE.CapsuleGeometry(HIT_PROXY_RADIUS, HIT_PROXY_HEIGHT - HIT_PROXY_RADIUS * 2, 4, 8),
    new THREE.MeshBasicMaterial({ visible: false }),
  );
  hitProxy.name = 'dafeiyu-hit-proxy';
  hitProxy.position.y = HIT_PROXY_HEIGHT / 2;
  hitProxy.visible = false;
  hitProxy.userData.characterHit = true;
  root.add(hitProxy);

  /* ---------- 状态机 ---------- */

  const state = {
    mode: 'idle', // idle | walk | wave
    walkTarget: null,
    walkDone: null,
    walkSpeed: 2.6,
    waveT: 0,
    waveDur: 1.05,
    waveDone: null,
    fidget: null, // 当前 idle 小动作的动画名
    fidgetT: 0,
    fidgetDur: 0,
    idleT: 0, // 连续 idle 的累计时长（秒，切换场景 reset 归零）
    nextIdleAt: 8,
    lookPoint: null,
    phase: 0, // 走路累计相位（用于与 walk 动画步频保持一致）
    time: 0,
    clip: '', // 当前播放的动画名
  };

  /* ---------- 动画层 ---------- */

  let model = null;
  let mixer = null;
  const clips = new Map();
  const actions = new Map();
  let current = null;
  let pending = null; // 模型加载完成前记录的期望动画

  function ensureAction(name) {
    if (!mixer || !clips.has(name)) return null;
    let action = actions.get(name);
    if (!action) {
      action = mixer.clipAction(clips.get(name));
      action.setLoop(THREE.LoopRepeat, Infinity);
      action.clampWhenFinished = false;
      actions.set(name, action);
    }
    return action;
  }

  /**
   * 切换动画（带 crossfade）。同名动画不重启，只更新 speed。
   * @param {string} name 剪辑名
   * @param {{fade?: number, speed?: number, force?: boolean}} [opts]
   */
  function play(name, opts = {}) {
    const { fade = 0.25, speed = 1, force = false } = opts;
    const target = clips.has(name) ? name : DEFAULT_CLIP;
    if (!mixer) {
      pending = { name: target, speed };
      return;
    }
    if (target === state.clip && !force && current) {
      current.setEffectiveTimeScale(speed);
      return;
    }
    const next = ensureAction(target);
    if (!next) return;
    const prev = current;
    next.reset();
    next.enabled = true;
    next.setEffectiveTimeScale(speed);
    next.setEffectiveWeight(1);
    next.play();
    if (prev && prev !== next && fade > 0) {
      next.crossFadeFrom(prev, fade, false);
    } else if (prev && prev !== next) {
      prev.stop();
    }
    current = next;
    state.clip = target;
    pending = null;
  }

  function syncMoveAnimation(dt) {
    if (!model) return;
    // walk 循环 10s 约 6.7 个步周期，与 WALK_CADENCE=4.2 一致；按实际速度换算播放速率
    if (state.mode === 'walk') play(WALK_CLIP, { fade: 0.16, speed: state.walkSpeed / 2.6 });
    // 其他模式在状态切换处直接 play；这里只处理 idle 小动作计时
    if (state.mode === 'idle') {
      state.idleT += dt;
      if (state.fidget) {
        state.fidgetT += dt;
        if (state.fidgetT >= state.fidgetDur) endFidget();
      } else if (state.idleT > state.nextIdleAt) {
        startFidget();
      }
    }
  }

  function startFidget() {
    const pool = IDLE_FIDGETS.filter((n) => clips.has(n) && n !== state.fidget);
    if (!pool.length) {
      state.nextIdleAt = state.idleT + FIDGET_GAP_MIN;
      return;
    }
    const name = pool[Math.floor(Math.random() * pool.length)];
    state.fidget = name;
    state.fidgetT = 0;
    state.fidgetDur = FIDGET_MIN_DUR + Math.random() * (FIDGET_MAX_DUR - FIDGET_MIN_DUR);
    state.nextIdleAt = state.idleT + FIDGET_GAP_MIN + Math.random() * (FIDGET_GAP_MAX - FIDGET_GAP_MIN);
    play(name, { fade: 0.3 });
  }

  function endFidget() {
    state.fidget = null;
    state.fidgetT = 0;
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
    model = gltf.scene;
    model.name = 'dafeiyu-model';
    model.position.y = FOOT_LIFT;

    model.traverse((o) => {
      if (!o.isMesh) return;
      o.castShadow = true;
      o.receiveShadow = false; // 卡通材质自发光占比高（emissive 0.74），接收阴影反而容易发脏
      o.frustumCulled = !!o.isSkinnedMesh; // 蒙皮网格受骨骼变形影响，包围球不可靠 → 关闭裁剪；其余刚性网格正常裁剪
      o.raycast = () => {}; // 拾取交给 hitProxy，避免 474k 三角形 raycast
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (m?.map) m.map.anisotropy = 4;
      }
    });
    inner.add(model);

    mixer = new THREE.AnimationMixer(model);
    for (const clip of gltf.animations) clips.set(clip.name, clip);

    // 加载完成前已经发生的状态（切场景 reset、已点走路等）在这里对齐
    if (state.mode === 'walk') play(WALK_CLIP, { fade: 0, speed: state.walkSpeed / 2.6, force: true });
    else if (state.mode === 'wave') play(WAVE_CLIP, { fade: 0, force: true });
    else if (pending) play(pending.name, { fade: 0, speed: pending.speed, force: true });
    else play(DEFAULT_CLIP, { fade: 0, force: true });
  }

  /* ---------- 移动 / 状态切换 ---------- */

  function faceTowards(angle, dt) {
    let d = angle - root.rotation.y;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    root.rotation.y += d * Math.min(1, dt * 10);
  }

  function walkTo(target, onArrive) {
    state.mode = 'walk';
    state.walkTarget = new THREE.Vector3(target.x, 0, target.z);
    state.walkDone = onArrive ?? null;
    state.waveT = 0;
    state.waveDone = null;
    state.fidget = null;
    state.idleT = 0;
    document.body.dataset.walking = 'true';
    play(WALK_CLIP, { fade: 0.16, speed: state.walkSpeed / 2.6 });
  }

  function wave(duration, onDone) {
    state.mode = 'wave';
    state.walkTarget = null;
    state.walkDone = null;
    state.waveT = 0;
    state.waveDur = duration ?? 1.05;
    state.waveDone = onDone ?? null;
    state.fidget = null;
    state.idleT = 0;
    document.body.dataset.walking = 'false';
    play(WAVE_CLIP, { fade: 0.16, force: true });
  }

  function stop() {
    const needIdle = state.mode !== 'idle' || !!state.fidget;
    state.mode = 'idle';
    state.walkTarget = null;
    state.walkDone = null;
    state.waveDone = null;
    state.fidget = null;
    state.idleT = 0;
    document.body.dataset.walking = 'false';
    if (needIdle) play(DEFAULT_CLIP, { fade: 0.22 });
  }

  function reset() {
    stop();
    state.waveT = 0;
    state.fidget = null;
    state.fidgetT = 0;
    state.idleT = 0;
    state.nextIdleAt = 8;
    state.time = 0;
    state.phase = 0;
    inner.position.y = 0;
    // 切场景复位：丢弃残留的淡出动作，idle 从头播放
    if (mixer) {
      mixer.stopAllAction();
      for (const a of actions.values()) a.stop();
      current = null;
      state.clip = '';
      play(DEFAULT_CLIP, { fade: 0, force: true });
    } else {
      pending = { name: DEFAULT_CLIP, speed: 1 };
    }
  }

  function update(dt, time, bounds) {
    state.time = time;
    if (mixer) mixer.update(dt);

    /* ---- 移动 ---- */
    if (state.mode === 'walk' && state.walkTarget) {
      const pos = root.position;
      const dx = state.walkTarget.x - pos.x;
      const dz = state.walkTarget.z - pos.z;
      const dist = Math.hypot(dx, dz);
      if (dist < 0.06) {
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
        faceTowards(Math.atan2(dx, dz), dt);
        const step = Math.min(dist, state.walkSpeed * dt);
        pos.x += (dx / dist) * step;
        pos.z += (dz / dist) * step;
        if (bounds) {
          pos.x = clamp(pos.x, bounds.minX, bounds.maxX);
          pos.z = clamp(pos.z, bounds.minZ, bounds.maxZ);
        }
        state.phase += dt * state.walkSpeed * WALK_CADENCE;
      }
    }

    /* ---- idle 小动作穿插 ---- */
    syncMoveAnimation(dt);

    /* ---- 挥手 ---- */
    if (state.mode === 'wave') {
      state.waveT += dt;
      if (state.waveT >= state.waveDur) {
        state.mode = 'idle';
        state.waveT = 0;
        state.idleT = 0;
        state.nextIdleAt = 8 + Math.random() * 8;
        play(DEFAULT_CLIP, { fade: 0.22 });
        const cb = state.waveDone;
        state.waveDone = null;
        if (cb) cb();
      }
    }

    return { walking: state.mode === 'walk', waving: state.mode === 'wave' };
  }

  return {
    root,
    inner,
    update,
    walkTo,
    wave,
    stop,
    reset,
    setLookPoint(point) {
      // 骨骼动画由剪辑驱动，lookPoint 仅保留为语义状态（悬停标签等仍可读取）
      state.lookPoint = point ? new THREE.Vector3(point.x, point.y ?? 1.4, point.z) : null;
    },
    get mode() { return state.mode; },
    get model() { return model; },
    get animations() { return [...clips.keys()]; },
    ready,
    state,
  };
}