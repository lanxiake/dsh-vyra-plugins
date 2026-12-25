/**
 * 鲸鱼女仆面部表情控制器（原模几何形态键版，配合 original_face_morphs.py 产出的 GLB）。
 *
 * 形态键约定（模型内网格/形态键名）：
 * - head：blink_L/R、half_L/R（默认不动，闭眼走连续眼皮贴面）；mouth_close / small / open / round / smile / frown
 * - eye_L/R：blink（末段收拢眼球）、look_left/right/up/down
 * - brow_L/R：browUp / browDown / browAngry / browSad / blink（闭眼时眉毛跟随下移）
 * - mouth：close / small / open / round / smile / frown
 * - eyelid_overlay：blink_L/R（固定为 1，闭眼贴面由片元着色器 uLead 从眼上缘滑到闭眼线）
 * - eyelid_lower_cover：闭眼末段淡入补下眼睑；mouth_overlay：闭嘴 >0.8 时显示
 * - eyelid_half / eyelashes：连续下拉眼皮方案下隐藏
 * 语义表情 { blink, smile_eyes, mouth_close, brow_up, brow_sad, brow_angry }（0..1）
 * 说明：smile_eyes 映射到 mouth_smile（并轻微挑眉），因为原模几何表情没有独立笑眼形态键。
 */

export const EXPRESSION_KEYS = ['blink', 'smile_eyes', 'mouth_close', 'brow_up', 'brow_sad', 'brow_angry', 'talk'];

/**
 * 语义表情 → 汇总形态键/贴面参数（供外部检查或 Python 端保持一致）。
 * 实际写权重由 createFaceController 的 applyFace 完成（含贴面 uLead / opacity / visible）。
 * @param {Record<string, number>} e 语义表情
 * @returns {Record<string, number>}
 */
export function expressionWeights(e) {
  const blink = clamp01(e.blink ?? 0);
  const smile = clamp01(e.smile_eyes ?? 0);
  const close = clamp01(e.mouth_close ?? 0);
  const pl = smooth((blink - 0.10) / 0.80);
  return {
    blink: blinkEnd(blink),
    blink_L: 1,
    blink_R: 1,
    half_L: 0,
    half_R: 0,
    mouth_close: close,
    mouth_smile: smile,
    browUp: clamp01((e.brow_up ?? 0) + smile * 0.35),
    browAngry: clamp01(e.brow_angry ?? 0),
    browSad: clamp01(e.brow_sad ?? 0),
    lidLead: 0.52 + (0.94 - 0.52) * pl,
  };
}

/**
 * 每条动作的表情时间轴：[[起始秒, 表情], ...]，按动作当前时间取最后一个已到达的段。
 * 未列出的动作用 neutral（原始张嘴笑脸 + 自动眨眼）。
 */
export const CLIP_EXPRESSIONS = {
  // 待机保持原模张嘴初始状态（mouth_close=0），自然度由眼神扫视、眨眼与呼吸/头身微动负责
  Chibi_Idle: [[0, {}]],
  Chibi_Happy_Bounce: [[0, { smile_eyes: 1 }]],
  Chibi_Wave: [[0, {}]],
  Chibi_Bow: [[0, { mouth_close: 1 }], [0.7, { smile_eyes: 1, mouth_close: 1 }], [2.1, { mouth_close: 1 }]],
  Chibi_Shy: [[0, { brow_sad: 0.8, mouth_close: 1, blink: 0.2 }]],
  Chibi_Twirl: [[0, { smile_eyes: 1 }], [1.7, {}]],
  Chibi_Walk: [[0, {}]],
  Chibi_Walk2: [[0, {}]],
  Chibi_Walk3: [[0, {}]],
  Chibi_Clap: [[0, { smile_eyes: 1 }]],
  // 新增生活动作的表情节奏
  Chibi_Jump: [[0, { brow_up: 0.35 }], [0.42, { smile_eyes: 0.8, brow_up: 0.55 }], [1.2, {}]],
  Chibi_Type: [[0, { mouth_close: 0.82, brow_sad: 0.18 }]],
  Chibi_Eat: [[0, { mouth_close: 0.25 }], [0.38, { mouth_close: 0.12, smile_eyes: 0.5 }], [0.55, { mouth_close: 0.85 }], [0.74, { mouth_close: 0.12, smile_eyes: 0.55 }], [1.1, { mouth_close: 0.25 }]],
  Chibi_Sleep: [[0, { blink: 1, brow_sad: 0.35, mouth_close: 0.1 }]],
  Chibi_Think: [[0, { brow_up: 0.22, mouth_close: 0.58, blink: 0.08 }]],
  Chibi_Think2: [[0, { brow_up: 0.24, mouth_close: 0.55, blink: 0.08 }]],
  Chibi_Talk: [[0, { talk: 1 }]],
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
 * 创建表情控制器：收集形态键网格/贴面网格，平滑过渡到目标表情，并叠加自动眨眼。
 * @param {import('three').Object3D} model GLTF 场景根
 * @param {{ transition?: number, blinkMin?: number, blinkMax?: number }} [opts]
 */
export function createFaceController(model, opts = {}) {
  const transition = opts.transition ?? 0.12;
  const blinkMin = opts.blinkMin ?? 2.2;
  const blinkMax = opts.blinkMax ?? 5.5;
  const meshes = {};
  model.traverse((o) => { if (o.isMesh) meshes[o.name] = o; });
  const targets = collectMorphTargets(model);
  const current = Object.fromEntries(EXPRESSION_KEYS.map((k) => [k, 0]));
  let goal = { ...current };
  let autoBlink = true;
  let blinkTimer = randRange(blinkMin, blinkMax);
  let blinkPhase = -1;
  let pendingDouble = false;
  // 待机眼神：每隔 1~3 秒换一个轻微注视方向，短指数平滑过渡（模拟扫视而不是机械摆动）
  let autoLook = true;
  const lookTarget = { x: 0, y: 0 };
  const lookNow = { x: 0, y: 0 };
  let lookHold = randRange(0.8, 1.8);
  let talkPhase = 0;

  /** 写某个网格的某个形态键权重（不存在时静默忽略）。 */
  function setMorph(meshName, key, value) {
    const m = meshes[meshName];
    if (!m || !m.morphTargetDictionary) return;
    const idx = m.morphTargetDictionary[key];
    if (idx !== undefined) m.morphTargetInfluences[idx] = value;
  }

  /**
   * 把语义表情权重一次性写入网格形态键 + 贴面状态（移植自 viewer/geo_face.html applyAll v108）。
   * @param {Record<string, number>} v 语义表情（已含自动眨眼叠加）
   */
  function applyFace(v) {
    const eye = clamp01(v.blink ?? 0);
    // 1) 连续下拉眼皮：head 保持 rest；贴图贴面从睁眼上睑缘滑到闭眼缝线
    setMorph('head', 'blink_L', 0);
    setMorph('head', 'blink_R', 0);
    setMorph('head', 'half_L', 0);
    setMorph('head', 'half_R', 0);
    // 眼球只在最后 14% 收拢，半闭过程保持圆瞳不被压扁
    const eyeBallEnd = blinkEnd(eye);
    setMorph('eye_L', 'blink', eyeBallEnd);
    setMorph('eye_R', 'blink', eyeBallEnd);
    const lx = clampSigned(v.look_x ?? 0);
    const ly = clampSigned(v.look_y ?? 0);
    for (const eye of ['eye_L', 'eye_R']) {
      setMorph(eye, 'look_left', Math.max(0, -lx));
      setMorph(eye, 'look_right', Math.max(0, lx));
      setMorph(eye, 'look_up', Math.max(0, ly));
      setMorph(eye, 'look_down', Math.max(0, -ly));
    }
    // eye>=0.90 时贴面已完全落到位并盖住整个眼洞，隐藏已无意义的眼球
    const eyeShow = eye < 0.90;
    if (meshes.eye_L) meshes.eye_L.visible = eyeShow;
    if (meshes.eye_R) meshes.eye_R.visible = eyeShow;
    const lidVisible = eye > 0.004;
    const lidFade = smooth(eye / 0.08);
    if (meshes.eyelid_overlay) {
      meshes.eyelid_overlay.visible = lidVisible;
      meshes.eyelid_overlay.material.opacity = lidFade;
      const wipeU = meshes.eyelid_overlay.material.userData?.uWipe;
      if (wipeU) {
        const pl = smooth((eye - 0.10) / 0.80);
        wipeU.uLead.value = 0.52 + (0.94 - 0.52) * pl;
      }
    }
    setMorph('eyelid_overlay', 'blink_L', 1.0);
    setMorph('eyelid_overlay', 'blink_R', 1.0);
    // 下眼睑补皮在末段（0.84→0.92）淡入，盖住闭眼缝线到 rest 下眼洞沿的空洞
    if (meshes.eyelid_lower_cover) {
      const lowW = smooth((eye - 0.84) / 0.08);
      meshes.eyelid_lower_cover.visible = lowW > 0.002;
      meshes.eyelid_lower_cover.material.opacity = lowW;
    }
    // 半闭眼 / 闭眼睫毛独立贴面退出（连续下拉眼皮已覆盖）
    setMorph('eyelid_half', 'half_L', 0);
    setMorph('eyelid_half', 'half_R', 0);
    if (meshes.eyelid_half) meshes.eyelid_half.visible = false;
    setMorph('eyelashes', 'blink_L', 0);
    setMorph('eyelashes', 'blink_R', 0);
    if (meshes.eyelashes) meshes.eyelashes.visible = false;

    // 2) 原眉毛绑定：挑眉 / 生气 / 八字；闭眼时眉毛跟随下移（blink 形态键）
    const smileW = clamp01(v.smile_eyes ?? 0);
    const browUp = clamp01((v.brow_up ?? 0) + smileW * 0.35);
    for (const side of ['L', 'R']) {
      setMorph(`brow_${side}`, 'blink', eye);
      setMorph(`brow_${side}`, 'browUp', browUp);
      setMorph(`brow_${side}`, 'browDown', 0);
      setMorph(`brow_${side}`, 'browAngry', clamp01(v.brow_angry ?? 0));
      setMorph(`brow_${side}`, 'browSad', clamp01(v.brow_sad ?? 0));
    }

    // 3) 嘴部：rest 为原模张嘴笑脸；mouth_close 闭嘴 + 贴面，smile_eyes 映射微笑形态键
    const closeW = clamp01(v.mouth_close ?? 0);
    const frownW = 0;
    const talk = 1 - Math.min(1, closeW + smileW + frownW);
    setMorph('mouth', 'close', closeW);
    setMorph('mouth', 'smile', smileW);
    setMorph('mouth', 'frown', frownW);
    // 说话：在保留原模张嘴的基础上叠加更明显的开合/收圆节律（供 Talk 动作使用）
    const talkW = clamp01(v.talk ?? 0);
    const talkOpen = talkW * (0.28 + 0.30 * (0.5 + 0.5 * Math.sin(talkPhase * 13.0)));
    const talkRound = talkW * 0.18 * (0.5 + 0.5 * Math.sin(talkPhase * 9.0 + 0.8));
    setMorph('mouth', 'small', 0);
    setMorph('mouth', 'open', talkOpen);
    setMorph('mouth', 'round', talkRound);
    setMorph('head', 'mouth_close', closeW);
    setMorph('head', 'mouth_smile', smileW);
    setMorph('head', 'mouth_frown', frownW);
    setMorph('head', 'mouth_small', 0);
    setMorph('head', 'mouth_open', talkOpen);
    setMorph('head', 'mouth_round', talkRound);
    // 闭嘴专用唇部贴面：closeW 接近 1 时展开，盖住闭嘴缝合线与折痕
    const mouthOvVis = closeW > 0.80;
    setMorph('mouth_overlay', 'close', mouthOvVis ? 1 : 0);
    if (meshes.mouth_overlay) meshes.mouth_overlay.visible = mouthOvVis;
    void talk;
  }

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
   * 每帧更新：指数平滑逼近目标表情，叠加眨眼后写入所有形态键与贴面。
   * @param {number} dt 秒
   */
  function update(dt) {
    if (!autoLook) {
      lookTarget.x = 0; lookTarget.y = 0;
    } else {
      lookHold -= dt;
      if (lookHold <= 0) {
        if (Math.random() < 0.32) { lookTarget.x = 0; lookTarget.y = 0; }
        else {
          lookTarget.x = (Math.random() * 2 - 1) * 0.55;
          lookTarget.y = (Math.random() * 2 - 1) * 0.26;
        }
        lookHold = randRange(1.1, 3.0);
      }
    }
    if (goal.blink > 0.5) { lookTarget.x = 0; lookTarget.y = 0; }
    talkPhase += dt * (0.8 + current.talk * 0.6);
    const lk = 1 - Math.exp(-dt / 0.09);
    lookNow.x += (lookTarget.x - lookNow.x) * lk;
    lookNow.y += (lookTarget.y - lookNow.y) * lk;
    const k = 1 - Math.exp(-dt / transition);
    for (const key of EXPRESSION_KEYS) current[key] += (goal[key] - current[key]) * k;
    const blinkAdd = stepBlink(dt);
    const expr = { ...current, blink: Math.max(current.blink, blinkAdd), look_x: lookNow.x, look_y: lookNow.y };
    applyFace(expr);
  }

  return {
    setExpression,
    update,
    /** @param {boolean} on 是否自动眨眼 */
    setAutoBlink: (on) => { autoBlink = on; },
    /** @param {boolean} on 是否自动眼神扫视（待机自然化） */
    setAutoLook: (on) => { autoLook = on; },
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
 * @param {number} t 动作当前时间（秒）
 */
export function clipExpressionAt(clipName, t) {
  const track = CLIP_EXPRESSIONS[clipName];
  if (!track) return {};
  let expr = track[0][1];
  for (const [start, e] of track) if (t >= start) expr = e;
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

/** 眼球末段收拢权重：eye 0.86→1.0 平滑收拢，避免半闭过程瞳孔被压扁。 */
function blinkEnd(eye) {
  return smooth((eye - 0.86) / 0.14);
}

/** smoothstep 0..1。 */
function smooth(t) {
  const x = clamp01(t);
  return x * x * (3 - 2 * x);
}

/** @param {number} v */
function clamp01(v) {
  return Math.min(1, Math.max(0, v));
}

/** @param {number} v 限制在 [-1, 1] */
function clampSigned(v) {
  return Math.min(1, Math.max(-1, v));
}

/** @param {number} a @param {number} b */
function randRange(a, b) {
  return a + Math.random() * (b - a);
}
