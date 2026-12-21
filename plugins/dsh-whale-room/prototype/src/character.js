/**
 * 大肥鱼（鲸鱼女仆）· 真实 3D 角色（Chibi 骨骼动画版）
 *
 * 模型：prototype/assets/character/whale_chibi_anim.glb（10.8MB，详见同目录 NOTICE.md）
 *   来源：本仓库 scripts/ 的 Blender 管线（game_face_rig.py / chibi_anim.py）从 Q 版大肥鱼建模工程烘焙导出
 *   结构：23 个网格 / 92 根骨骼 / 11 段 Chibi·Video 动作 / 8 个表情形态键目标；正面朝 +Z
 *   依赖：GLTFLoader + AnimationMixer；模型装配（卡通材质/量高贴地/弹簧骨/表情）见 character/chibi-rig.js
 *
 * 动画映射（state.mode）：
 *   idle → Chibi_Idle（每隔 10~20s 随机穿插 Chibi_Shy / Chibi_Clap / Chibi_Happy_Bounce / Chibi_Twirl / Chibi_Bow 小动作）
 *   walk → Chibi_Walk（原地小碎步循环；位移由本模块按 walkSpeed 推进，播放倍率与移动速度成正比）
 *   wave → Chibi_Wave（举手挥手循环；时长由 wave(duration) 控制，结束回 idle）
 *   sleep / bench / bench-read 是躺姿/坐姿，不用于站立移动
 *
 * 对外接口与原程序化角色保持一致：
 *   createCharacter() -> { root, inner, update, walkTo, wave, stop, reset, setLookPoint, mode, state, ready, animations, model }
 *
 * 加载状态写入 document.body.dataset.character：'loading' | 'ready' | 'error'（供 e2e 等待）
 */
import * as THREE from 'three';
import { GLTFLoader } from '../vendor/addons/loaders/GLTFLoader.js';
import { createChibiRig, CLIP, CHARACTER_HEIGHT } from './character/chibi-rig.js';

export const CHARACTER_MODEL_URL = new URL('../assets/character/whale_chibi_anim.glb', import.meta.url).href;
export { CHARACTER_HEIGHT };

const DEFAULT_CLIP = CLIP.IDLE;
const WALK_CLIP = CLIP.WALK;
const WAVE_CLIP = CLIP.WAVE;

/**
 * idle 时随机穿插的小动作。
 * - 循环动作（无 once）：按 dur 区间随机截取一段；
 * - 一次性动作（once: true）：LoopOnce 播完，由 mixer finished 事件收尾。
 */
const IDLE_FIDGETS = [
  { clip: 'Chibi_Shy', dur: [2.6, 3.2] },
  { clip: 'Chibi_Clap', dur: [1.8, 2.6] },
  { clip: 'Chibi_Happy_Bounce', dur: [2.2, 3.2] },
  { clip: 'Chibi_Twirl', once: true },
  { clip: 'Chibi_Bow', once: true },
];
const FIDGET_GAP_MIN = 10;
const FIDGET_GAP_MAX = 20;

/**
 * 行走调参：
 * - WALK_BASE_SPEED：基准位移速度（场景单位/秒），state.walkSpeed 可再单独调；
 * - WALK_CLIP_TIME_SCALE：基准速度对应的小碎步播放倍率。Chibi_Walk 原始 0.87s/周期且步幅很小，
 *   2.6 倍速 ≈ 0.33s/周期（约 3 步/秒），读起来像轻快小跑，和 2.2 单位/秒 的位移速度观感匹配。
 */
const WALK_BASE_SPEED = 2.2;
const WALK_CLIP_TIME_SCALE = 2.6;

/** 点击拾取代理：不可见的胶囊体，避免对 16 万三角形逐帧做 raycast */
const HIT_PROXY_RADIUS = 0.7;
const HIT_PROXY_HEIGHT = CHARACTER_HEIGHT;

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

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
    phase: 0, // 走路累计相位（保留字段，兼容旧接口）
    time: 0,
    clip: '', // 当前动作名（与 model 层当前动作一致）
  };

  /* ---------- 模型层（装配 + 驱动） ---------- */

  let rig = null;
  let pending = null; // 模型加载完成前记录的期望动作 { name, fade, speed, force }

  function walkClipSpeed() {
    return WALK_CLIP_TIME_SCALE * (state.walkSpeed / WALK_BASE_SPEED);
  }

  /**
   * 切换动作（委托给模型层）。模型未就绪时只记录最后期望，加载完成后对齐。
   * @param {string} name 动作名
   * @param {{ fade?: number, speed?: number, force?: boolean }} [opts]
   */
  function play(name, opts = {}) {
    const target = rig?.animations.includes(name) ? name : DEFAULT_CLIP;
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
    if (state.mode === 'walk') play(WALK_CLIP, { fade: 0.16, speed: walkClipSpeed() });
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
    rig.setFinishedHandler((name) => {
      if (state.mode === 'idle' && state.fidget === name) endFidget();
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
    state.fidgetDur = 0;
    state.idleT = 0;
    document.body.dataset.walking = 'true';
    play(WALK_CLIP, { fade: 0.16, speed: walkClipSpeed() });
  }

  function wave(duration, onDone) {
    state.mode = 'wave';
    state.walkTarget = null;
    state.walkDone = null;
    state.waveT = 0;
    state.waveDur = duration ?? 1.05;
    state.waveDone = onDone ?? null;
    state.fidget = null;
    state.fidgetDur = 0;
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
    state.fidgetDur = 0;
    state.idleT = 0;
    document.body.dataset.walking = 'false';
    if (needIdle) play(DEFAULT_CLIP, { fade: 0.22 });
  }

  function reset() {
    stop();
    state.waveT = 0;
    state.fidgetT = 0;
    state.idleT = 0;
    state.nextIdleAt = 8;
    state.time = 0;
    state.phase = 0;
    inner.position.y = 0;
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
        state.phase += dt * state.walkSpeed;
      }
    }

    /* ---- idle 小动作穿插（含 walk 动作倍率同步） ---- */
    syncMoveAnimation(dt);

    /* ---- 模型层驱动：动画 → 弹簧骨 → 表情 ---- */
    if (rig) {
      root.updateMatrixWorld(true); // 先应用本帧位移/转向，弹簧骨惯性才能跟随
      rig.update(dt);
    }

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
      // 骨骼动画由动作驱动，lookPoint 仅保留为语义状态（悬停标签等仍可读取）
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