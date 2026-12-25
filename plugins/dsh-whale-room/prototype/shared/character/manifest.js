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
 * 解析模型 URL：baseUrl 应指向 prototype 根目录。
 *   ？主原型：new URL('../', import.meta.url)
 *   ？玻璃海（页面在 scenes/glass-water/）：new URL('../../', location.href)
 */
export function resolveCharacterModelUrl(baseUrl) {
  return new URL(CHARACTER_MANIFEST.modelPath, baseUrl).href;
}
