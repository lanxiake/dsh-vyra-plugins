/**
 * 鲸鱼女仆角色 · 单一来源清单（manifest）
 *
 * 「以后换模型只需改这一处」：模型文件、动作映射、待机小动作、行走调参都集中在这里。
 * 主原型（src/character.js）与玻璃海（scenes/glass-water）都从 prototype/shared/character/ 读取同一份配置。
 *
 *   modelPath  相对 prototype 根目录的 GLB 路径；用 resolveCharacterModelUrl(baseUrl) 解析
 *   height     主原型里的目标身高（世界单位，与场景家具/镜头标定一致）；
 *              其它场景可调用 createChibiRig(gltf, { height }) 自行指定
 *   clips      语义动作名 → 模型里的 AnimationClip 名
 *   clipSpecs  loop=false 为一次性动作（LoopOnce + clampWhenFinished，播完触发 finished 回调）
 *   walk/baseSpeed/clipTimeScale  行走位移速度与动作播放倍率基准
 */
export const CHARACTER_MANIFEST = {
  modelPath: 'assets/character/whale_chibi_anim.glb',
  height: 1.56,
  clips: {
    IDLE: 'Chibi_Idle',
    WALK: 'Chibi_Walk3',
    WAVE: 'Chibi_Wave',
    JUMP: 'Chibi_Jump',
    EAT: 'Chibi_Eat',
    TYPE: 'Chibi_Type',
    SLEEP: 'Chibi_Sleep',
    TALK: 'Chibi_Talk',
    THINK: 'Chibi_Think2',
  },
  clipSpecs: {
    Chibi_Idle: { loop: true },
    Chibi_Happy_Bounce: { loop: true },
    Chibi_Wave: { loop: true },
    Chibi_Bow: { loop: false },
    Chibi_Shy: { loop: true },
    Chibi_Twirl: { loop: false },
    Chibi_Walk: { loop: true },
    Chibi_Walk2: { loop: true },
    Chibi_Walk3: { loop: true },
    Chibi_Clap: { loop: true },
    Chibi_Jump: { loop: false },
    Chibi_Eat: { loop: true },
    Chibi_Type: { loop: true },
    Chibi_Sleep: { loop: true },
    Chibi_Talk: { loop: true },
    Chibi_Think: { loop: true },
    Chibi_Think2: { loop: true },
    Video_Wave: { loop: true },
    Video_Happy_Bounce: { loop: true },
    Video_Bow: { loop: false },
  },
  /** idle 时随机穿插的小动作（once=true 的一次性动作由 mixer finished 事件收尾） */
  idleFidgets: [
    { clip: 'Chibi_Shy', dur: [2.6, 3.2] },
    { clip: 'Chibi_Clap', dur: [1.8, 2.6] },
    { clip: 'Chibi_Happy_Bounce', dur: [2.2, 3.2] },
    { clip: 'Chibi_Twirl', once: true },
    { clip: 'Chibi_Bow', once: true },
  ],
  /** 两次待机小动作之间的间隔（秒） */
  fidgetGap: [10, 20],
  /** 行走：位移速度（场景单位/秒）与对应的小碎步动作倍率 */
  walk: { baseSpeed: 0.88, clipTimeScale: 1.35 },
};

/**
 * V2 离线重构角色清单（56 骨 + 9 形态键 + V2 动作组，Blender 工程 v2-p1-10d → v2-export-05 导出）。
 * 在页面 URL 附加 ?character=v2 即可在主海岛场景中无损切换验证，默认仍保留旧模型以便回退。
 *
 *   rig.materials  'v2'：按 V2 网格名做材质特判（无旧眼皮贴面）
 *   rig.face       'v2'：V2 形态键表情控制器（叠加在动作烘焙的眨眼/视线之上）
 *   rig.spring     false：V2 头发/裙摆/尾巴跟随已烘焙进动作（HairLag/HemLag/Tail），不再叠加旧弹簧骨
 *   rig.idleLife   false：V2_Observe 已含呼吸、注视与头部注意力层，不再叠加旧待机微动
 *   walk.strideSpeed  V2_Walk 原地步幅在模型单位下的等效速度（Blender STRIDE .208 / 24 帧 × 24 fps），
 *                     播放倍率 = 实际移动速度 / (strideSpeed × 模型缩放)，脚底不打滑
 */
export const CHARACTER_MANIFEST_V2 = {
  modelPath: 'assets/character/whale_v2.glb',
  height: 1.56,
  clips: {
    IDLE: 'V2_Observe',
    WALK: 'V2_Walk',
    WAVE: 'V2_Greet',
    JUMP: 'V2_Jump',
    EAT: 'Eat',
    TYPE: 'Type',
    SLEEP: 'Sleep',
    TALK: 'Talk',
    THINK: 'Think',
  },
  clipSpecs: {
    V2_Breathe: { loop: true },
    V2_Walk: { loop: true },
    V2_Observe: { loop: true },
    V2_Greet: { loop: true },
    V2_Start: { loop: false },
    V2_StopL: { loop: false },
    V2_StopR: { loop: false },
    V2_Jump: { loop: false },
    Bow: { loop: false },
    Nod: { loop: false },
    Laugh: { loop: false },
    Eat: { loop: true },
    Type: { loop: true },
    Sleep: { loop: true },
    Talk: { loop: true },
    Think: { loop: true },
  },
  idleFidgets: [
    { clip: 'V2_Breathe', dur: [4, 6] },
    { clip: 'Nod', once: true },
    { clip: 'Laugh', once: true },
    { clip: 'Bow', once: true },
  ],
  fidgetGap: [10, 18],
  walk: { baseSpeed: 0.6, clipTimeScale: 1, strideSpeed: 0.208 },
  /** 生活动作播放倍率与最短时长（秒）：V2_Greet 前 3 秒是抬手+挥动，调用方只给 ~1 秒时仍要挥完 */
  actions: {
    wave: { speed: 1.6, minDuration: 1.9 },
    eat: { minDuration: 3.6 },
    talk: { minDuration: 3.2 },
  },
  rig: { materials: 'v2', face: 'v2', spring: false, idleLife: false },
};

/** 判断当前页面是否启用 V2 角色预览（?character=v2）。 */
export function isV2CharacterEnabled() {
  try {
    return typeof location !== 'undefined' && new URLSearchParams(location.search).get('character') === 'v2';
  } catch {
    return false;
  }
}

/** 返回当前生效的角色清单。 */
export function getActiveCharacterManifest() {
  return isV2CharacterEnabled() ? CHARACTER_MANIFEST_V2 : CHARACTER_MANIFEST;
}

/**
 * 解析模型 URL：baseUrl 应指向 prototype 根目录。
 *   ？主原型：new URL('../', import.meta.url)
 *   ？玻璃海（页面在 scenes/glass-water/）：new URL('../../', location.href)
 */
export function resolveCharacterModelUrl(baseUrl) {
  return new URL(getActiveCharacterManifest().modelPath, baseUrl).href;
}
