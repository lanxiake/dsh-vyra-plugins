/**
 * 鲸鱼女仆面部表情控制器（配合 game_face_rig.py 生成的形态键；移植自插件内 viewer/face_expression.js）
 *
 * 形态键约定：
 * - eyelid_L/R：Basis=完全闭眼；eye_open（默认 1）收起眼皮，blink_half 半闭，smile_eyes 为 ^ 笑眼；
 * - mouth_patch：Basis=闭嘴微笑；mouth_open（默认 1）收起补片，露出原张嘴贴图；
 * - brow_L/R：brow_up / brow_sad / brow_angry。
 * 语义表情 { blink, smile_eyes, mouth_close, brow_up, brow_sad, brow_angry }（0..1）
 * 由 expressionWeights() 转成形态键权重（与 Python 端 expression_weights 保持一致）。
 */

export const EXPRESSION_KEYS = ['blink', 'smile_eyes', 'mouth_close', 'brow_up', 'brow_sad', 'brow_angry'];

/**
 * 语义表情 -> 形态键权重。眨眼走“睁 -> 半闭 -> 闭”三段折线，减少眼皮在曲面上线性插值的穿插。
 * @param {Record<string, number>} e 语义表情
 * @returns {Record<string, number>} 形态键名 -> 权重
 */
export function expressionWeights(e) {
  const blink = clamp01(e.blink ?? 0);
  const smile = clamp01(e.smile_eyes ?? 0);
  const openW = blink <= 0.5 ? 1 - 2 * blink : 0;
  const halfW = blink <= 0.5 ? 2 * blink : 2 - 2 * blink;
  const keep = 1 - smile;
  return {
    eye_open: openW * keep,
    blink_half: halfW * keep,
    smile_eyes: smile,
    mouth_open: 1 - clamp01(e.mouth_close ?? 0),
    brow_up: clamp01(e.brow_up ?? 0),
    brow_sad: clamp01(e.brow_sad ?? 0),
    brow_angry: clamp01(e.brow_angry ?? 0),
  };
}

/**
 * 每条动作的表情时间轴：[[起始秒, 表情], ...]，按动作当前时间取最后一个已到达的段。
 * 未列出的动作用 neutral（原始张嘴笑脸 + 自动眨眼）。
 */
export const CLIP_EXPRESSIONS = {
  Chibi_Idle: [[0, { mouth_close: 1 }], [1.6, {}], [3.0, { mouth_close: 1 }]],
  Chibi_Happy_Bounce: [[0, { smile_eyes: 1 }]],
  Chibi_Wave: [[0, {}]],
  Chibi_Bow: [[0, { mouth_close: 1 }], [0.7, { smile_eyes: 1, mouth_close: 1 }], [2.1, { mouth_close: 1 }]],
  Chibi_Shy: [[0, { brow_sad: 0.8, mouth_close: 1, blink: 0.2 }]],
  Chibi_Twirl: [[0, { smile_eyes: 1 }], [1.7, {}]],
  Chibi_Walk: [[0, { mouth_close: 1 }]],
  Chibi_Clap: [[0, { smile_eyes: 1 }]],
  // 视频提取动作：表情节奏对照原视频（开场睁眼，随后眯眼笑）
  Video_Wave: [[0, {}], [0.4, { smile_eyes: 1 }]],
  Video_Happy_Bounce: [[0, {}], [0.6, { smile_eyes: 1 }]],
  Video_Bow: [[0, {}], [0.8, { smile_eyes: 1, mouth_close: 1 }], [2.9, { smile_eyes: 1 }]],
};

/** 手动表情预设（覆盖动作表情，null 表示跟随动作）。 */
export const MANUAL_PRESETS = {
  auto: null,
  smile: { smile_eyes: 1 },
  calm: { mouth_close: 1 },
  shy: { brow_sad: 0.8, mouth_close: 1, blink: 0.2 },
  surprised: { brow_up: 1 },
  angry: { brow_angry: 1, mouth_close: 1 },
  sleepy: { blink: 0.7, mouth_close: 1, brow_sad: 0.3 },
};

/**
 * 创建表情控制器：收集带形态键的网格，平滑过渡到目标表情，并叠加自动眨眼。
 * @param {import('three').Object3D} model GLTF 场景根
 * @param {{ transition?: number, blinkMin?: number, blinkMax?: number }} [opts]
 */
export function createFaceController(model, opts = {}) {
  const transition = opts.transition ?? 0.12;
  const blinkMin = opts.blinkMin ?? 2.2;
  const blinkMax = opts.blinkMax ?? 5.5;
  const targets = collectMorphTargets(model);
  const current = Object.fromEntries(EXPRESSION_KEYS.map((k) => [k, 0]));
  let goal = { ...current };
  let autoBlink = true;
  let blinkTimer = randRange(blinkMin, blinkMax);
  let blinkPhase = -1;
  let pendingDouble = false;

  /**
   * 设定目标表情（缺省键视为 0）。
   * @param {Record<string, number>} expr
   */
  function setExpression(expr) {
    goal = Object.fromEntries(EXPRESSION_KEYS.map((k) => [k, clamp01(expr?.[k] ?? 0)]));
  }

  /**
   * 眨眼曲线：0.06s 闭合、0.04s 保持、0.1s 睁开；返回叠加的 blink 量，-1 表示不在眨眼。
   * @param {number} dt
   */
  function stepBlink(dt) {
    if (blinkPhase < 0) {
      blinkTimer -= dt;
      if (blinkTimer > 0 || !autoBlink || current.smile_eyes > 0.5) return 0;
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
      if (!pendingDouble && Math.random() < 0.2) {
        pendingDouble = true;
        blinkTimer = 0.12;
      } else {
        pendingDouble = false;
        blinkTimer = randRange(blinkMin, blinkMax);
      }
    }
    return v;
  }

  /**
   * 每帧更新：指数平滑逼近目标表情，叠加眨眼后写入所有形态键。
   * @param {number} dt 秒
   */
  function update(dt) {
    const k = 1 - Math.exp(-dt / transition);
    for (const key of EXPRESSION_KEYS) current[key] += (goal[key] - current[key]) * k;
    const blinkAdd = stepBlink(dt);
    const expr = { ...current, blink: Math.max(current.blink, blinkAdd) };
    applyWeights(targets, expressionWeights(expr));
  }

  return {
    setExpression,
    update,
    /** @param {boolean} on 是否自动眨眼 */
    setAutoBlink: (on) => { autoBlink = on; },
    /** 立即眨一次眼。 */
    blinkNow: () => { blinkTimer = 0; },
    /** 当前（平滑后）语义表情的副本。 */
    get state() { return { ...current }; },
    /** 找到的形态键网格数量（0 表示模型没有表情形态键）。 */
    count: targets.length,
  };
}

/**
 * 按动作时间轴取表情。
 * @param {string} clipName
 * @param {number} time 动作当前时间（秒）
 */
export function clipExpressionAt(clipName, time) {
  const track = CLIP_EXPRESSIONS[clipName];
  if (!track) return {};
  let expr = track[0][1];
  for (const [start, e] of track) if (time >= start) expr = e;
  return expr;
}

/**
 * 收集所有含 morphTargetDictionary 的网格及其形态键索引。
 * @param {import('three').Object3D} model
 */
function collectMorphTargets(model) {
  const out = [];
  model.traverse((o) => {
    if (o.isMesh && o.morphTargetDictionary && o.morphTargetInfluences) {
      out.push({ mesh: o, dict: o.morphTargetDictionary });
    }
  });
  return out;
}

/**
 * 把形态键权重写入网格（同名键在多个网格上同时生效，例如左右眼皮）。
 * @param {{mesh: any, dict: Record<string, number>}[]} targets
 * @param {Record<string, number>} weights
 */
function applyWeights(targets, weights) {
  for (const { mesh, dict } of targets) {
    for (const [name, w] of Object.entries(weights)) {
      const idx = dict[name];
      if (idx !== undefined) mesh.morphTargetInfluences[idx] = w;
    }
  }
}

/** @param {number} v */
function clamp01(v) {
  return Math.min(1, Math.max(0, v));
}

/** @param {number} a @param {number} b */
function randRange(a, b) {
  return a + Math.random() * (b - a);
}