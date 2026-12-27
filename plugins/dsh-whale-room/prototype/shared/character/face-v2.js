/**
 * V2 角色面部表情控制器（56 骨 V2 模型，Blender 端 P0-05 表情控制导出的形态键）。
 *
 * 形态键（与 Blender 骨架自定义属性同名，均为单键线性，可取负值）：
 * - head：Blink / LookX / LookY / SoftSmile / LipCurve / BrowLift / BrowTilt
 * - eye_L/R：Blink / LookX / LookY；brow_L/R、hair_main：Blink / BrowLift / BrowTilt；mouth：SoftSmile / LipCurve
 * - hair_main：HairLag、skirt：HemLag（只由动作驱动，本控制器不写）
 *
 * 与旧控制器的区别：V2 动作里已烘焙眨眼/视线/跟随曲线，所以每帧先在 mixer 之前把受控形态键复位到
 * 上次混合器的原始输出（beforeMix），mixer 写入动作值后，再把语义表情「叠加」到动作值上，而不是覆盖：
 *   Blink = 1-(1-动作)(1-表情)，LookX/Y = (动作+表情) × 睁眼程度，其余 = 动作 + (表情-中性)。
 * 语义表情键与旧控制器一致（EXPRESSION_KEYS），另支持 look_x / look_y，手动预设 MANUAL_PRESETS 可直接复用。
 */

/** 本控制器负责的形态键（HairLag/HemLag 只由动作驱动） */
const V2_FACE_KEYS = ['Blink', 'LookX', 'LookY', 'SoftSmile', 'LipCurve', 'BrowLift', 'BrowTilt'];

/** 中性脸（对应 Blender moods.PRESETS.neutral）：SoftSmile=1 为收口微笑，其余为 0 */
const NEUTRAL = { Blink: 0, LookX: 0, LookY: 0, SoftSmile: 1, LipCurve: 0, BrowLift: 0, BrowTilt: 0 };

/**
 * 语义表情 → V2 控制量增量（相对中性）。数值取自 Blender moods.PRESETS（开心/委屈/困倦）并按单项拆分。
 * smile_eyes 对应 V2「开心」的闭眼笑。
 */
const SEMANTIC_DELTAS = {
  smile_eyes: { Blink: 1, BrowLift: 0.4, SoftSmile: -0.72, BrowTilt: -0.15, LipCurve: 0.31 },
  brow_up: { BrowLift: 1, SoftSmile: -0.35 },
  brow_sad: { BrowTilt: 1, BrowLift: -0.4, LipCurve: -0.7 },
  brow_angry: { BrowTilt: -1, BrowLift: -0.5, LipCurve: -0.45 },
  mouth_close: {},
};

/**
 * V2 动作的表情时间轴：[[起始秒, 语义表情], ...]（未列出的动作为中性，仍保留动作烘焙的眨眼与视线）。
 */
export const V2_CLIP_EXPRESSIONS = {
  V2_Jump: [[0, { brow_up: 0.35 }], [0.45, { smile_eyes: 0.85 }], [1.25, {}]],
  Eat: [[0, {}], [0.8, { talk: 0.45, smile_eyes: 0.35 }], [2.4, { smile_eyes: 0.6 }]],
  Type: [[0, { look_y: -0.55, brow_sad: 0.12 }]],
  Sleep: [[0, { blink: 1, brow_sad: 0.3 }]],
  Talk: [[0, { talk: .85, brow_up: .25 }], [1.3, { talk: .3, look_x: .24 }],
    [1.68, { talk: 1 }], [2.8, { smile_eyes: .22, talk: .4 }], [3.5, { talk: .8 }]],
  Think: [[0, { look_x: 0.35, look_y: 0.55, brow_up: 0.2, brow_sad: 0.25 }]],
  Laugh: [[0, { smile_eyes: 1, talk: 0.5 }]],
  Nod: [[0, { smile_eyes: 0.45 }]],
  Bow: [[0, {}], [0.7, { smile_eyes: 1 }], [2.2, {}]],
  V2_Greet: [[0, { brow_up: .35 }], [.6, { smile_eyes: .2 }], [1.45, { smile_eyes: 1 }], [1.72, { brow_up: .2 }], [3, {}]],
};

/**
 * 按动作时间轴取 V2 语义表情。
 * @param {string} clipName
 * @param {number} t 动作当前时间（秒）
 */
export function v2ClipExpressionAt(clipName, t) {
  const track = V2_CLIP_EXPRESSIONS[clipName];
  if (!track) return {};
  let expr = track[0][1];
  for (const [start, e] of track) if (t >= start) expr = e;
  return expr;
}

/**
 * 语义表情（含 look_x/look_y、talk 节律）→ V2 控制量绝对值。
 * @param {Record<string, number>} e
 * @param {number} talkWave 0..1 的说话开合节律
 * @returns {Record<string, number>}
 */
export function v2ControlsFromExpression(e, talkWave = 0) {
  const out = { ...NEUTRAL };
  for (const [key, deltas] of Object.entries(SEMANTIC_DELTAS)) {
    const w = v2Clamp01(e[key] ?? 0);
    if (!w) continue;
    for (const [ctrl, d] of Object.entries(deltas)) out[ctrl] += d * w;
  }
  out.Blink = Math.max(v2Clamp01(e.blink ?? 0), v2Clamp01(out.Blink));
  out.LookX = v2ClampSigned(e.look_x ?? 0);
  out.LookY = v2ClampSigned(e.look_y ?? 0);
  // SoftSmile=1 为收口；说话时向 0（原模张嘴笑）开合
  const talk = v2Clamp01(e.talk ?? 0);
  out.SoftSmile -= talk * (0.25 + 0.6 * talkWave);
  for (const k of ['SoftSmile', 'LipCurve', 'BrowLift', 'BrowTilt']) out[k] = v2ClampSigned(out[k]);
  return out;
}

/**
 * 分析一条动作是否已烘焙眨眼/视线（有则关闭对应的自动眨眼/自动扫视，避免双重眨眼）。
 * @param {import('three').AnimationClip} clip
 * @param {import('three').Object3D} model
 * @returns {{ blink: boolean, look: boolean }}
 */
export function analyzeBakedFace(clip, model) {
  const head = model.getObjectByName('head');
  const dict = head?.morphTargetDictionary;
  const result = { blink: false, look: false };
  if (!clip || !dict) return result;
  const count = Object.keys(dict).length;
  const track = clip.tracks.find((t) => t.name === 'head.morphTargetInfluences');
  if (!track || !count) return result;
  const column = (key) => {
    const idx = dict[key];
    if (idx === undefined) return [0];
    const out = [];
    for (let i = idx; i < track.values.length; i += count) out.push(track.values[i]);
    return out;
  };
  result.blink = Math.max(...column('Blink')) > 0.5;
  result.look = Math.max(...column('LookX').map(Math.abs), ...column('LookY').map(Math.abs)) > 0.1;
  return result;
}

/**
 * 创建 V2 表情控制器（接口与旧 createFaceController 一致，另有 beforeMix / setClipBaked）。
 * @param {import('three').Object3D} model GLTF 场景根
 * @param {{ transition?: number, blinkMin?: number, blinkMax?: number }} [opts]
 */
export function createV2FaceController(model, opts = {}) {
  const transition = opts.transition ?? 0.14;
  const blinkMin = opts.blinkMin ?? 2.4;
  const blinkMax = opts.blinkMax ?? 5.5;
  /** 每个带受控形态键的网格：{ mesh, slots: [{ key, index, base }] } */
  const targets = [];
  model.traverse((o) => {
    if (!o.isMesh || !o.morphTargetDictionary || !o.morphTargetInfluences) return;
    const slots = V2_FACE_KEYS
      .filter((key) => o.morphTargetDictionary[key] !== undefined)
      .map((key) => {
        const index = o.morphTargetDictionary[key];
        return { key, index, base: o.morphTargetInfluences[index] ?? 0 };
      });
    if (slots.length) targets.push({ mesh: o, slots });
  });

  const SEMANTIC = ['blink', 'smile_eyes', 'mouth_close', 'brow_up', 'brow_sad', 'brow_angry', 'talk', 'look_x', 'look_y'];
  const current = Object.fromEntries(SEMANTIC.map((k) => [k, 0]));
  let goal = { ...current };
  let autoBlink = true;
  let autoLook = true;
  let baked = { blink: false, look: false };
  let blinkTimer = v2RandRange(blinkMin, blinkMax);
  let blinkPhase = -1;
  let pendingDouble = false;
  const lookTarget = { x: 0, y: 0 };
  const lookNow = { x: 0, y: 0 };
  let lookHold = v2RandRange(0.8, 1.8);
  let talkPhase = 0;
  let speech = null, mouth = 0, speaking = 0;
  // 一个可发音字符一个包络，标点只占时间。停顿结束再起音。
  function speak(text, mood) {
    if (!text) { speech = null; return; }
    const beats = [];
    let end = .08;
    for (const ch of [...text].slice(0,64)) {
      const voiced = /[\p{L}\p{N}]/u.test(ch);
      const code = ch.codePointAt(0);
      const length = voiced ? .16 + (code%7)*.012 : /[，、, ]/.test(ch) ? .16 : .32;
      if (voiced) beats.push({start:end, length, strength:.57+(code%6)*.074});
      end += length;
    }
    const scale = Math.min(1, 4.45/end);
    speech = {beats, scale, end, age:0, mood};
  }
  function articulation(dt) {
    let target = 0;
    if (speech) {
      speech.age += dt / speech.scale;
      const {age,beats,end} = speech;
      const beat = beats.find(b => age>=b.start && age<b.start+b.length);
      if (beat) target = beat.strength * Math.sin(Math.PI*(age-beat.start)/beat.length);
      if (age>end+.12) speech = null;
    }
    mouth += (target-mouth)*(1-Math.exp(-dt/.031));
    speaking += ((speech ? 1 : 0)-speaking)*(1-Math.exp(-dt/.065));
  }

  /** mixer.update 之前调用：受控形态键还原到过程表情叠加前的值，未被动作覆盖的键不会残留上一帧的叠加结果。 */
  function beforeMix() {
    for (const { mesh, slots } of targets) {
      for (const s of slots) mesh.morphTargetInfluences[s.index] = s.base;
    }
  }

  /** @param {Record<string, number>} expr 语义表情（缺省键为 0） */
  function setExpression(expr) {
    goal = Object.fromEntries(SEMANTIC.map((k) => [k, k.startsWith('look_') ? v2ClampSigned(expr?.[k] ?? 0) : v2Clamp01(expr?.[k] ?? 0)]));
  }

  /** 眨眼曲线：0.06s 闭合、0.04s 保持、0.1s 睁开；返回叠加的眨眼量。 */
  function stepBlink(dt) {
    if (blinkPhase < 0) {
      blinkTimer -= dt;
      if (blinkTimer > 0 || !autoBlink || baked.blink || current.smile_eyes > 0.5 || current.blink > 0.6) return 0;
      blinkPhase = 0;
    }
    blinkPhase += dt;
    const [close, hold, open] = [0.06, 0.04, 0.1];
    let v;
    if (blinkPhase < close) v = blinkPhase / close;
    else if (blinkPhase < close + hold) v = 1;
    else if (blinkPhase < close + hold + open) v = 1 - (blinkPhase - close - hold) / open;
    else {
      v = 0;
      blinkPhase = -1;
      pendingDouble = !pendingDouble && Math.random() < 0.2;
      blinkTimer = pendingDouble ? 0.12 : v2RandRange(blinkMin, blinkMax);
    }
    return v;
  }

  /** 待机眼神扫视：每 1.1~3 秒换一个轻微注视方向（动作已烘焙视线时不叠加）。 */
  function stepLook(dt) {
    if (!autoLook || baked.look) {
      lookTarget.x = 0;
      lookTarget.y = 0;
    } else {
      lookHold -= dt;
      if (lookHold <= 0) {
        const rest = Math.random() < 0.35;
        lookTarget.x = rest ? 0 : (Math.random() * 2 - 1) * 0.45;
        lookTarget.y = rest ? 0 : (Math.random() * 2 - 1) * 0.2;
        lookHold = v2RandRange(1.1, 3.0);
      }
    }
    const lk = 1 - Math.exp(-dt / 0.09);
    lookNow.x += (lookTarget.x - lookNow.x) * lk;
    lookNow.y += (lookTarget.y - lookNow.y) * lk;
  }

  /**
   * mixer 写入动作值之后调用：平滑逼近目标表情，叠加自动眨眼/扫视，再与动作值合成写回。
   * @param {number} dt 秒
   */
  function update(dt) {
    const k = 1 - Math.exp(-dt / transition);
    for (const key of SEMANTIC) current[key] += (goal[key] - current[key]) * k;
    stepLook(dt);
    talkPhase += dt;
    const blink = Math.max(current.blink, stepBlink(dt));
    const expr = { ...current, blink, look_x: current.look_x + lookNow.x, look_y: current.look_y + lookNow.y };
    const talkWave = 0.5 + 0.5 * Math.sin(talkPhase * 11.5) * Math.sin(talkPhase * 3.1 + 0.6);
    articulation(dt);
    const ctrl = v2ControlsFromExpression(expr, talkWave);
    const lid = targets.find(t => t.mesh.name === 'head')?.mesh;
    const closure = lid ? lid.morphTargetInfluences[lid.morphTargetDictionary.Blink] ?? 0 : 0;
    const open = (1 - v2Clamp01(closure)) * (1 - ctrl.Blink);
    for (const { mesh, slots } of targets) {
      const inf = mesh.morphTargetInfluences;
      for (const s of slots) {
        const clipValue = inf[s.index];
        s.base = clipValue;
        if (s.key === 'SoftSmile' && speaking > .001) {
          const base = v2Clamp01(clipValue + ctrl.SoftSmile - NEUTRAL.SoftSmile);
          inf[s.index] = base + (1 - mouth - base)*speaking;
        } else if (s.key === 'Blink') inf[s.index] = 1 - (1 - v2Clamp01(clipValue)) * (1 - ctrl.Blink);
        else if (s.key === 'LookX' || s.key === 'LookY') inf[s.index] = open * v2ClampSigned(clipValue + ctrl[s.key]);
        else {
          const value = clipValue + ctrl[s.key] - NEUTRAL[s.key];
          inf[s.index] = s.key === 'SoftSmile' ? v2Clamp01(value) : v2ClampSigned(value);
        }
      }
    }
  }

  return {
    beforeMix,
    speak,
    bite(closed, weight) {
      for (const {mesh} of targets) {
        const index = mesh.morphTargetDictionary.SoftSmile;
        if (index === undefined) continue;
        const inf = mesh.morphTargetInfluences;
        inf[index] += (closed-inf[index])*weight;
      }
    },
    get speech() { return speech; },
    get mouthOpen() { return mouth; },
    setExpression,
    update,
    /** 当前动作是否已烘焙眨眼/视线（由装配层在切动作时按 analyzeBakedFace 结果设置） */
    setClipBaked(info) { baked = { blink: !!info?.blink, look: !!info?.look }; },
    setAutoBlink: (on) => { autoBlink = on; },
    setAutoLook: (on) => { autoLook = on; },
    blinkNow: () => { blinkTimer = 0; },
    get state() { return { ...current }; },
    count: targets.length,
  };
}

/** @param {number} v */
function v2Clamp01(v) {
  return Math.min(1, Math.max(0, v));
}

/** @param {number} v 限制在 [-1, 1] */
function v2ClampSigned(v) {
  return Math.min(1, Math.max(-1, v));
}

/** @param {number} a @param {number} b */
function v2RandRange(a, b) {
  return a + Math.random() * (b - a);
}
