/**
 * 鲸屋 3D 原型入口。
 *
 * 验证的目标（对应 requirements-v2.md）：
 *   · 程序化低多边形场景（午后工坊 / 海滩）
 *   · OrbitControls：左键旋转、滚轮缩放、右键平移；默认跟随大肥鱼，可切自由环绕
 *   · 程序化 Q 版大肥鱼：呼吸、眨眼、走路、招手
 *   · 射线拾取：点家具 → 走过去 → 招手 → 开面板；点地面走路；点角色对话
 *   · 传送门切换场景（验证数据驱动 + 切换释放）
 *   · 3D 锚点投影成 DOM 名牌
 *
 * 运行：node prototype/serve.mjs，然后打开 http://127.0.0.1:5190/
 */

import * as THREE from 'three';
import { DOCK_NATIVE_ITEMS, DOCK_OWN_ITEMS } from './dock-items.js';
import { OrbitControls } from '../vendor/OrbitControls.js';
import { EffectComposer } from '../vendor/addons/postprocessing/EffectComposer.js';
import { RenderPass } from '../vendor/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from '../vendor/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from '../vendor/addons/postprocessing/OutputPass.js';
import { ShaderPass } from '../vendor/addons/postprocessing/ShaderPass.js';
import { SCENES } from './scenes.js';
import { buildScene } from './prefabs.js';
import { createCharacter } from './character.js';
import { ADAPTERS } from './adapters/index.js';
import { DOCK_ICONS, dockIconHtml } from './icons.js';
import { createThemeController } from './ui/theme.js';
import { createPanel } from './ui/panel.js';
import { createPanelContent } from './ui/panel-content.js';
import { buildChatView, buildFilePreviewView, FILE_SAMPLES } from './ui/native-views.js';
import { createHud } from './ui/hud.js';
import { createEmbedBridge } from './embed.js';
import { preloadIslandAssets } from './prefabs/island/assets.js';
import { POOL, poolDist, islandDist } from './prefabs/island/terrain.js';
import { TIME_PRESETS, TIME_PHASE_LABELS, resolveTimePhase, skyAt, timeSummary } from './time-of-day.js';

/** 最终调色 pass：轻微暖调 + 饱和/对比 + 暗角。 */
const GradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uVignette: { value: 0.12 },
    uSaturation: { value: 1.02 },
    uContrast: { value: 1.02 },
    uTint: { value: new THREE.Color(1.01, 1.0, 0.985) },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uVignette;
    uniform float uSaturation;
    uniform float uContrast;
    uniform vec3 uTint;
    varying vec2 vUv;
    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      // Resolve high-contrast subpixel geometry after bloom, in display space.
      vec2 px = 1.0 / vec2(textureSize(tDiffuse, 0));
      vec3 h = texture2D(tDiffuse, vUv + vec2(px.x, 0.)).rgb + texture2D(tDiffuse, vUv - vec2(px.x, 0.)).rgb;
      vec3 vpair = texture2D(tDiffuse, vUv + vec2(0., px.y)).rgb + texture2D(tDiffuse, vUv - vec2(0., px.y)).rgb;
      vec3 avg = (h + vpair) * .25;
      float edge = smoothstep(.06, .42, length(avg - c.rgb));
      vec3 col = mix(c.rgb, avg, .32 * edge) * uTint;
      col = (col - 0.5) * uContrast + 0.5;
      float l = dot(col, vec3(0.299, 0.587, 0.114));
      col = mix(vec3(l), col, uSaturation);
      float d = distance(vUv, vec2(0.5));
      float v = 1.0 - smoothstep(.24, .75, d);
      float mid = 4. * l * (1. - l);
      col += mid * mix(vec3(-.018, .006, .018), vec3(.025, .009, -.016), smoothstep(.23, .8, l));
      col = mix(col, vec3(.98), .22 * smoothstep(.88, 1.15, l));
      col *= mix(1.0 - uVignette, 1.0, v);
      gl_FragColor = vec4(col, c.a);
    }
  `,
};

/* ============================================================ DOM */

const canvas = document.getElementById('scene');
const labelLayer = document.getElementById('labels');
const fadeEl = document.getElementById('fade');
const modeBtn = document.getElementById('mode-btn');
const resetBtn = document.getElementById('reset-btn');
const sceneNameEl = document.getElementById('scene-name');
const toastEl = document.getElementById('toast');
const dockEl = document.getElementById('dock');
const dockItemsEl = document.getElementById('dock-items');
const dockToggle = document.getElementById('dock-toggle');
const officeBtn = document.getElementById('office-btn');
const dockDotEl = document.getElementById('dock-dot');
const dockStatusText = document.getElementById('dock-status-text');

// 嵌入桥：作为 DSH 背景 iframe（?embed=1）运行时激活，独立打开时保持旧 dev UI 不变
const embed = createEmbedBridge();

/* ============================================================ Three 基础 */

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.06;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
// v0.14：16:9 基准竖向 FOV 42°；窄屏（16:10 / 4:3 / 竖屏）自动加大竖向 FOV 以保住横向构图，月亮 / 银河不会跑出画面
const CAMERA_BASE_FOV = 42;
const CAMERA_BASE_ASPECT = 16 / 9;
const CAMERA_MAX_FOV = 72;
const camera = new THREE.PerspectiveCamera(CAMERA_BASE_FOV, 1, 0.1, 900);

// 后期：Bloom（只让太阳/传送门等亮部发光）→ 色调映射 → 调色/暗角
// The canvas antialias flag alone does not multisample composer targets.
const sceneTarget = new THREE.WebGLRenderTarget(1, 1, {
  type: THREE.HalfFloatType,
  samples: renderer.getPixelRatio() <= 1.25 && window.innerWidth * window.innerHeight <= 1000000
    ? Math.min(2, renderer.capabilities.maxSamples) : 0,
});
const composer = new EffectComposer(renderer, sceneTarget);
composer.addPass(new RenderPass(scene, camera));
const bloomPass = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.26, 0.55, 0.9);
composer.addPass(bloomPass);
composer.addPass(new OutputPass());
const gradePass = new ShaderPass(GradeShader);
composer.addPass(gradePass);

const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.rotateSpeed = 0.85;
controls.zoomSpeed = 0.9;
controls.panSpeed = 0.9;
controls.minDistance = 1.0; // v0.14：跟随 / 自由视角最近可贴到人物 1m
controls.maxDistance = 26;
controls.minPolarAngle = 0.32;
controls.maxPolarAngle = Math.PI * 0.46;

const character = createCharacter();
character.root.traverse((o) => {
  if (o.isMesh) {
    o.castShadow = !o.userData.outline;
    o.receiveShadow = !o.userData.outline;
  }
});
scene.add(character.root);
// Low, soft occlusion anchored to the ground while the skeleton jumps.
const contact = new THREE.Mesh(new THREE.PlaneGeometry(1.23, .82), new THREE.ShaderMaterial({
  transparent: true, depthWrite: false,
  uniforms: { opacity: { value: .26 } },
  vertexShader: `varying vec2 st;
    void main(){st=uv*2.-1.; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
  fragmentShader: `varying vec2 st; uniform float opacity;
    void main(){float r=dot(st,st); gl_FragColor=vec4(.065,.032,.023,opacity*pow(max(0.,1.-r),3.));}`,
}));
contact.rotation.x = -Math.PI / 2;
contact.raycast = () => {};
character.root.add(contact);

/* ============================================================ 生活动作 / 涉水 / 情绪气泡 */

/** 生活动作定义（键位、按钮、点击物件、DSH 消息桥共用） */
const CHARACTER_HEIGHT = 1.56;
const LIFE_ACTIONS = [
  { kind: 'jump', label: '跳跃', icon: '⤴', key: 'Space', line: ['happy', '嘿咻！跳一下～'] },
  { kind: 'eat', label: '吃饭', icon: '🍚', key: 'Digit1', line: ['happy', '开饭啦，白饭要趁热吃！'] },
  { kind: 'type', label: '打字', icon: '⌨️', key: 'Digit2', line: ['thought', '认真工作中…⌨️'] },
  { kind: 'sleep', label: '睡觉', icon: '💤', key: 'Digit3', line: ['sleepy', '好困呀…眯一会儿💤'] },
  { kind: 'talk', label: '说话', icon: '💬', key: 'Digit4', line: ['talk', '跟你说哦…今天海风好舒服～'] },
  { kind: 'think', label: '思考', icon: '🤔', key: 'Digit5', line: ['thought', '嗯…让我想想…🤔'] },
  { kind: 'wave', label: '挥手', icon: '👋', key: 'Digit6', line: ['happy', '嗨～看这边👋'] },
];
const ACTION_BY_KIND = Object.fromEntries(LIFE_ACTIONS.map((a) => [a.kind, a]));
/** 点击物件 → 就近锚点动作（打字=花架工位/全息屏，吃饭=厨房/篝火，睡觉=吊床/躺椅，思考=观星阁/漂流瓶） */
const ACTION_BY_PROP = {
  desk: 'type', hologram: 'type', memo: 'type', tide: 'type',
  'beach-kitchen': 'eat', campfire: 'eat',
  hammock: 'sleep', lounge: 'sleep',
  stargazer: 'think', bottle: 'think', toolbox: 'think', 'fishing-pier': 'think',
  fishtank: 'talk', cart: 'talk', lamp: 'wave',
};

/** 本地情绪文案库：想法 / 牢骚 / 抱怨 / 开心 / 伤心 / 犯困 / 涉水 */
const BUBBLE_LIBRARY = {
  happy: ['刚才那朵云，像不像我的尾巴？','你看，海鸥在跟船赛跑。','最喜欢一起把事做完的那一刻了。','嘿，今天配合得真好。'],
  thought: ['要不要把最费脑子的那件先做了？','刚才想到个点子……让我捋一下。','换个角度想想呢？','要是给海鸥起名字，叫它什么好？'],
  complain: ['等一下，脑袋里还有个小结没解开。','哎，刚坐下就想起还有件事。','再忙下去，我的茶都要凉了。','这一步绕得我尾巴都打结了。'],
  grumble: ['说好只看一眼的，怎么又忙上了。','谁把最后一块饼干吃了？','唔，又是一个「顺手改一下」。','风把我的便签吹跑了，第三次了！'],
  sad: ['有点没精神，陪我看会儿海吧。','今天好像有点不顺。慢慢来。','刚才那个点子……我还挺喜欢的。'],
  sleepy: ['哈……我就眯一小会儿。','浪声一下一下的，好催眠。','再靠一会儿，就一会儿。'],
  water: ['哇，水比我想的凉！','轻一点，别吓跑小鱼。','呀，裙摆又湿了一点。','我踩一下，你看水花！'],
  talk: ['我在听，你接着说。','这件事，你最想先解决哪一步？','海风这么好，边走边聊吧。','要我陪你一起想想吗？'],
  greet: ['你来啦，今天从哪儿开始？','嗯？我在这儿。','回来啦，接着刚才的事吗？'],
  work: ['我来理一理，先从最要紧的开始。','键盘借我一下。','这段有点长，我分开来写。'],
  rain: ['雨点打在屋顶上，像在敲键盘。','下雨了，往花架里挪一点吧。'],
  evening: ['灯塔亮了，今天过得真快。','夜里海边凉，记得披件衣服。','要不要先收个尾，明天再接着做？'],
};
const BUBBLE_MOOD = {
  work: '#b4edff', rain: '#ced9ff', evening: '#ffe0bd',
  happy: '#ffe9a8', thought: '#cfe8ff', complain: '#ffe0c2', grumble: '#f3d0ff', sad: '#c9d7ff',
  sleepy: '#d9d0ff', water: '#c2f2ff', talk: '#ffe6f2', greet: '#ffe9a8',
};

let bubbleSprite = null;
let bubbleState = { until: 0, fade: 0, mood: 'thought', text: '', lastShownAt: 0 };
let nextBubbleAt = 0;
const lastLines = new Map();

function drawBubbleTexture(text, mood) {
  const W = 640; const H = 320;
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, W, H);
  const pad = 26; const tail = 26;
  const bw = W - pad * 2; const bh = H - pad * 2 - tail;
  // 气泡主体
  ctx.save();
  ctx.shadowColor = 'rgba(20,40,70,0.28)';
  ctx.shadowBlur = 18; ctx.shadowOffsetY = 6;
  ctx.fillStyle = 'rgba(255,255,255,0.94)';
  const r = 46;
  ctx.beginPath();
  ctx.moveTo(pad + r, pad);
  ctx.arcTo(pad + bw, pad, pad + bw, pad + bh, r);
  ctx.arcTo(pad + bw, pad + bh, pad, pad + bh, r);
  ctx.arcTo(pad, pad + bh, pad, pad, r);
  ctx.arcTo(pad, pad, pad + bw, pad, r);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
  // 小尾巴（朝下）
  ctx.fillStyle = 'rgba(255,255,255,0.94)';
  ctx.beginPath();
  ctx.moveTo(W / 2 - 26, pad + bh - 2);
  ctx.lineTo(W / 2, pad + bh + tail);
  ctx.lineTo(W / 2 + 26, pad + bh - 2);
  ctx.closePath(); ctx.fill();
  // 描边 + 顶部情绪色条
  ctx.strokeStyle = 'rgba(90,130,170,0.35)'; ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(pad + r, pad);
  ctx.arcTo(pad + bw, pad, pad + bw, pad + bh, r);
  ctx.arcTo(pad + bw, pad + bh, pad, pad + bh, r);
  ctx.arcTo(pad, pad + bh, pad, pad, r);
  ctx.arcTo(pad, pad, pad + bw, pad, r);
  ctx.closePath(); ctx.stroke();
  ctx.fillStyle = BUBBLE_MOOD[mood] || '#cfe8ff';
  ctx.globalAlpha = 0.55;
  ctx.beginPath(); ctx.roundRect(pad + 10, pad + 8, bw - 20, 26, 13); ctx.fill();
  ctx.globalAlpha = 1;
  // 文本：先自动缩小字号尽量保证一行完整显示；仍然放不下时按宽度均分两行，避免标点孤零零掉到第二行
  const fontOf = (px) => `600 ${px}px "PingFang SC","Microsoft YaHei","Noto Sans SC",system-ui,sans-serif`;
  const maxW = bw - 64;
  let fontSize = 52;
  ctx.font = fontOf(fontSize);
  while (fontSize > 34 && ctx.measureText(text).width > maxW) {
    fontSize -= 3;
    ctx.font = fontOf(fontSize);
  }
  ctx.fillStyle = '#26384f';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  let shown;
  if (ctx.measureText(text).width <= maxW) {
    shown = [text];
  } else {
    const chars = [...text];
    const noLineStart = '…，。！？、～~）》」』”’';
    let bestSplit = Math.ceil(chars.length / 2);
    let bestScore = Infinity;
    for (let i = Math.floor(chars.length / 2) - 2; i <= Math.ceil(chars.length / 2) + 2; i++) {
      if (i <= 0 || i >= chars.length) continue;
      if (noLineStart.includes(chars[i])) continue;
      const a = chars.slice(0, i).join(''); const b = chars.slice(i).join('');
      const score = Math.max(ctx.measureText(a).width, ctx.measureText(b).width);
      if (score < bestScore) { bestScore = score; bestSplit = i; }
    }
    shown = [chars.slice(0, bestSplit).join(''), chars.slice(bestSplit).join('')];
  }
  const cy = pad + bh / 2 + 14;
  shown.forEach((ln, i) => ctx.fillText(ln, W / 2, cy + (i - (shown.length - 1) / 2) * (fontSize + 10)));
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** 头顶情绪气泡：同一时间只保留 1 条，自动替换旧气泡并做淡入/淡出 */
function sayBubble(category = 'thought', textOverride = null) {
  const cat = Object.hasOwn(BUBBLE_LIBRARY, category) ? category : 'thought';
  const pool = BUBBLE_LIBRARY[cat];
  const options = pool.filter(line => line !== lastLines.get(cat));
  const text = String(textOverride || options[Math.floor(Math.random()*options.length)] || pool[0]);
  if (!textOverride) lastLines.set(cat, text);
  character.rig?.face.speak?.(character.state.action?.kind === 'sleep' ? null : text, cat);
  if (bubbleSprite) {
    scene.remove(bubbleSprite);
    bubbleSprite.material.map?.dispose();
    bubbleSprite.material.dispose();
    bubbleSprite = null;
  }
  const tex = drawBubbleTexture(text, cat);
  // 压低整体亮度到 Bloom 阈值(0.9)以下，避免白色气泡在夜景里过曝成一团光
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, opacity: 0, color: new THREE.Color(0.72, 0.74, 0.78) });
  const spr = new THREE.Sprite(mat);
  spr.name = 'emotion-bubble';
  spr.scale.set(1.95, 0.975, 1);
  spr.renderOrder = 30;
  scene.add(spr);
  bubbleSprite = spr;
  bubbleState = { until: 0, fade: 0, mood: cat, text, lastShownAt: performance.now() };
  const duration = 3.6 + Math.min(1.4, text.length * 0.035);
  bubbleState.duration = duration;
  bubbleState.age = 0;
  embed.send('bubble', { category: cat, text });
  return text;
}
function hideBubble() {
  character.rig?.face.speak?.(null);
  if (bubbleSprite) {
    scene.remove(bubbleSprite);
    bubbleSprite.material.map?.dispose();
    bubbleSprite.material.dispose();
    bubbleSprite = null;
  }
  bubbleState = { ...bubbleState, age: -1, text: '' };
}

function updateEmotionBubble(dt, time) {
  const active = !!bubbleSprite && state.sceneId === 'island' && !activeAdapter();
  if (bubbleSprite) bubbleSprite.visible = active;
  if (active) {
    bubbleState.age += dt;
    const a = bubbleState.age; const dur = bubbleState.duration || 4.2;
    let alpha = 0; let pop = 1;
    if (a < 0.22) { const k = a / 0.22; alpha = k; pop = 0.72 + 0.28 * (1 - Math.pow(1 - k, 3)); }
    else if (a < dur) { alpha = 1; pop = 1 + 0.02 * Math.sin((a - 0.22) * 2.2); }
    else if (a < dur + 0.35) { alpha = 1 - (a - dur) / 0.35; pop = 1 - 0.06 * ((a - dur) / 0.35); }
    else { hideBubble(); alpha = 0; }
    if (bubbleSprite) {
      bubbleSprite.material.opacity = Math.max(0, alpha);
      bubbleSprite.scale.set(1.95 * pop, 0.975 * pop, 1);
      const cp = character.root.position;
      if (napState.active || napState.blend > 0.5) {
        // 吊床卧姿时气泡悬在吊床正上方，不跟着脚端跑偏，也不挡住脸
        bubbleSprite.position.set(napState.hammockCenter.x, napState.hammockCenter.y + 1.18 + Math.sin(time * 1.7 + 0.6) * 0.02, napState.hammockCenter.z);
      } else {
        bubbleSprite.position.set(cp.x, cp.y + CHARACTER_HEIGHT + 0.42 + Math.sin(time * 1.7 + 0.6) * 0.025, cp.z);
      }
    }
    return;
  }
  if (state.sceneId !== 'island' || activeAdapter()) return;
  if (time >= nextBubbleAt && time - lastUserActionAt > 5 && !state.panelOpen && !napState.homePos && !character.state.action) {
    nextBubbleAt = time + 9 + Math.random() * 8; // 频控：每 9~17 秒最多一条
    const wadeInfo = wadingState.inWater;
    const pool = wadeInfo ? ['water','water','happy']
      : world.weather?.state?.rain > .35 ? ['rain','rain','thought']
      : state.status.busy ? ['work','thought','work','complain','grumble']
      : timeState.phase === 'night' ? ['evening','evening','sleepy','thought','talk']
      : ['happy','thought','talk','happy','thought','complain','grumble','sad'];
    const choices = pool.filter(mood => mood !== bubbleState.mood);
    const cat = choices[Math.floor(Math.random()*choices.length)];
    sayBubble(cat);
  }
}

/* ---------- 浅水涉水：池塘中/环岛浅水，水位到小腿，降低移速并在水面生成涟漪 ---------- */

const SEA_WATER_Y = -0.62;
const wadingState = { inWater: false, kind: '', depth: 0 };
let rippleGroup = null;
let rippleGeo = null;
const activeRipples = [];
let nextRippleAt = 0;
let lastMoveInfo = { walking: false };

function ensureRippleKit() {
  if (rippleGroup) return;
  rippleGroup = new THREE.Group();
  rippleGroup.name = 'wade-ripples';
  scene.add(rippleGroup);
  rippleGeo = new THREE.RingGeometry(0.66, 1.0, 40);
  rippleGeo.rotateX(-Math.PI / 2);
}
function spawnRipple(x, y, z, big = 1) {
  ensureRippleKit();
  if (activeRipples.length >= 18) {
    const old = activeRipples.shift();
    rippleGroup.remove(old.mesh);
    old.mesh.material.dispose();
  }
  const mat = new THREE.MeshBasicMaterial({
    color: 0xdff8ff, transparent: true, opacity: 0.55, depthWrite: false, side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(rippleGeo, mat);
  mesh.position.set(x, y + 0.012, z);
  mesh.scale.setScalar(0.08 * big);
  mesh.renderOrder = 4;
  rippleGroup.add(mesh);
  activeRipples.push({ mesh, age: 0, life: 1.05 * big, r0: 0.08 * big, r1: 0.44 * big });
}

function updateWading(dt, time) {
  const inIsland = state.sceneId === 'island' && !activeAdapter();
  if (rippleGroup) rippleGroup.visible = inIsland;
  if (!inIsland) {
    wadingState.inWater = false; wadingState.kind = ''; wadingState.depth = 0;
    character.setSpeedScale(1);
    return;
  }
  const cp = character.root.position;
  const pd = poolDist(cp.x, cp.z);
  const idist = islandDist(cp.x, cp.z);
  let kind = '';
  let waterY = 0;
  if (pd < 1.20) { kind = 'pool'; waterY = POOL.waterY; }
  else if (idist > 1.012 && idist <= 1.062) { kind = 'shore'; waterY = SEA_WATER_Y; }
  let depth = kind ? Math.max(0, waterY - (cp.y - 0.02)) : 0;
  const inWater = !!kind && depth > 0.02;
  wadingState.inWater = inWater;
  wadingState.kind = inWater ? kind : '';
  wadingState.depth = inWater ? Math.min(depth, 0.26) : 0;
  character.setSpeedScale(inWater ? 0.78 : 1);
  document.body.dataset.wading = inWater ? 'true' : 'false';
  document.body.dataset.waterKind = wadingState.kind || '';

  // 涟漪：涉水行走时每 0.26s 一圈，站着时每 1.3s 轻轻荡开一圈
  if (inWater) {
    const moving = lastMoveInfo.walking;
    if (time >= nextRippleAt) {
      nextRippleAt = time + (moving ? 0.26 : 1.3);
      const jitter = moving ? 0.05 : 0;
      spawnRipple(cp.x + (Math.random() - 0.5) * jitter, waterY, cp.z + (Math.random() - 0.5) * jitter, moving ? 1 : 0.8);
    }
  }
  for (let i = activeRipples.length - 1; i >= 0; i--) {
    const r = activeRipples[i];
    r.age += dt;
    const k = r.age / r.life;
    if (k >= 1) {
      rippleGroup.remove(r.mesh); r.mesh.material.dispose(); activeRipples.splice(i, 1);
    } else {
      const s = r.r0 + (r.r1 - r.r0) * (1 - Math.pow(1 - k, 2));
      r.mesh.scale.setScalar(s);
      r.mesh.material.opacity = 0.52 * (1 - k) * (1 - k);
    }
  }
}

/* ---------- 吊床卧姿小睡：靠近吊床时“睡觉”会躺到吊床布面上，闭眼摇睡；可被移动/其他动作立即打断 ---------- */

const napState = {
  active: false, // 是否正躺在吊床里
  blend: 0, // 0=站姿位置（home），1=完全躺到吊床目标位
  homePos: null, homeQuat: null, targetPos: null, targetQuat: null, hammockCenter: null,
};
const _napSmooth = (t) => t * t * (3 - 2 * t);

function hammockNapAvailable() {
  return !!(world && world.byId?.get('hammock'));
}
function characterNearHammock(maxDist = 2.8) {
  const def = world?.byId?.get('hammock')?.def;
  if (!def) return false;
  const p = def.position;
  const cp = character.root.position;
  return Math.hypot(cp.x - p[0], cp.z - p[2]) <= maxDist;
}
function clearNapInstant() {
  if (napState.homePos) {
    character.root.position.copy(napState.homePos);
    character.root.quaternion.copy(napState.homeQuat);
  }
  napState.active = false; napState.blend = 0;
  napState.homePos = null; napState.homeQuat = null; napState.targetPos = null; napState.targetQuat = null; napState.hammockCenter = null;
  delete document.body.dataset.sleeping;
}
function endHammockNap(instant = false) {
  if (!napState.active) return;
  napState.active = false;
  delete document.body.dataset.sleeping;
  if (instant) clearNapInstant();
}
/**
 * 躺到吊床里小睡：把角色 root 从当前站姿位置平滑旋转/平移到吊床布面中心。
 * 角色的局部 +Z（脸）转到世界上方，身体沿吊床长轴躺平；退出时平滑回站姿。
 */
function startHammockNap(opts = {}) {
  if (!hammockNapAvailable()) return false;
  const entry = world.byId.get('hammock');
  const def = entry.def;
  const theta = def.rotation ?? -0.96;
  const px = def.position[0]; const pz = def.position[2];
  // 吊床布面最低点约在组原点上方 0.76m；再抬 0.29m 容角色背部厚度
  const center = new THREE.Vector3(px, (def.position[1] ?? 0.03) + 0.76 + 0.29, pz);
  // 吊床长轴（局部 +X）的世界方向 A；角色头朝 -A 端（靠近站立点/左柱）
  const headDir = new THREE.Vector3(-Math.cos(theta), 0, Math.sin(theta)).normalize();
  const halfLen = 0.68; // 头到脚轴心偏移（角色身高 1.56 的一半略缩短，避免脚穿出布面）
  const targetPos = center.clone().addScaledVector(headDir, -halfLen);
  const targetQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, theta + Math.PI / 2, 0, 'YXZ'));
  if (!napState.homePos) {
    napState.homePos = character.root.position.clone();
    napState.homeQuat = character.root.quaternion.clone();
  }
  napState.active = true;
  napState.targetPos = targetPos;
  napState.targetQuat = targetQuat;
  napState.hammockCenter = center;
  napState.blend = Math.max(napState.blend, 0);
  document.body.dataset.sleeping = 'hammock';
  character.playAction('sleep', { duration: opts.duration ?? 10.5, say: false, onDone: () => endHammockNap(false) });
  lastUserActionAt = clock.elapsedTime;
  sayBubble('sleepy', opts.line || '吊床软软的…睡一会儿💤');
  embed.send('action', { action: 'sleep', hammock: true });
  return true;
}
/** 每帧在主循环地面吸附之后调用：把角色 root 在 站姿↔吊床卧姿 之间插值 */
function applyNapPose(dt, time) {
  if (!napState.homePos) return;
  if (napState.active) napState.blend = Math.min(1, napState.blend + dt / 0.7);
  else napState.blend = Math.max(0, napState.blend - dt / 0.5);
  const e = _napSmooth(napState.blend);
  const root = character.root;
  root.position.lerpVectors(napState.homePos, napState.targetPos, e);
  // 睡熟后极轻的呼吸起伏
  if (napState.active && napState.blend >= 1) root.position.y += Math.sin(time * 0.85) * 0.012;
  root.quaternion.copy(napState.homeQuat).slerp(napState.targetQuat, e);
  if (!napState.active && napState.blend <= 0) clearNapInstant();
}

/** 触发生活动作：返回是否成功；同时按动作配一条头顶情绪气泡 */
function triggerAction(kind, opts = {}) {
  if (!world || activeAdapter() || !character.rig) return false;
  const def = ACTION_BY_KIND[kind];
  if (napState.homePos && kind !== 'sleep') clearNapInstant();
  // 睡觉：点击吊床 / 站在吊床附近 / 宿主传入 hammock 时躺进吊床，否则原地打瞌睡
  if (kind === 'sleep' && hammockNapAvailable() && (opts.hammock || characterNearHammock())) {
    return startHammockNap(opts);
  }
  const ok = character.playAction(kind, opts);
  if (!ok) return false;
  lastUserActionAt = clock.elapsedTime;
  if (opts.say !== false) {
    const line = opts.line ? [opts.category || def?.line?.[0] || 'happy', opts.line] : def?.line;
    if (line) {
      const mood = kind === 'type' ? 'work' : kind === 'wave' ? 'greet' : line[0];
      const vary = ['type','think','wave','talk'].includes(kind);
      sayBubble(opts.category || mood, opts.line || (vary ? null : line[1]));
    }
  }
  embed.send('action', { action: kind });
  return true;
}

/** E 键上下文交互：靠近哪个生活锚点就做对应动作，否则说话 */
function nearestAnchor(maxDist = 4.2) {
  const cp = character.root.position;
  let best = null; let bestD = maxDist;
  for (const [, entry] of world?.byId ?? []) {
    const kind = ACTION_BY_PROP[entry.def.id];
    if (!kind || !entry.group.visible || (entry.def.group === 'office' && !state.officeOpen)) continue;
    const st = standFor(entry.def);
    const d = Math.hypot(cp.x - st.x, cp.z - st.z);
    if (d < bestD) { bestD = d; best = entry.def; }
  }
  return best;
}

function nearestAnchorAction(maxDist) {
  return ACTION_BY_PROP[nearestAnchor(maxDist)?.id] || 'talk';
}

function standFor(def) {
  return def.stand ?? { x: def.position[0], z: def.position[2] + 1.2 };
}

function useNearby() {
  if (state.switching || napState.homePos) return;
  const def = nearestAnchor();
  if (!def) return triggerAction('talk');
  const stand = standFor(def);
  const pos = character.root.position;
  if (Math.hypot(stand.x - pos.x, stand.z - pos.z) < .22) return interactAt(def);
  if (!navWalk(stand, () => interactAt(def))) sayBubble('thought', '这里绕不过去，换个位置试试吧。');
}

// 生活动作面板（独立打开时显示；嵌入 iframe 由宿主按钮 / DSH 消息桥驱动）
if (!embed.active) {
  const bar = document.createElement('div');
  bar.id = 'action-bar';
  bar.style.cssText = 'position:fixed;left:16px;bottom:86px;display:flex;flex-wrap:wrap;gap:6px;max-width:310px;z-index:40;';
  for (const a of LIFE_ACTIONS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.dataset.action = a.kind;
    btn.textContent = `${a.icon} ${a.label}`;
    btn.title = `${a.label}（${a.key === 'Space' ? '空格' : a.key.replace('Digit', '数字 ')}）`;
    btn.style.cssText = 'padding:6px 11px;border-radius:999px;border:1px solid rgba(255,255,255,0.32);background:rgba(14,36,58,0.62);color:#eef8ff;font-size:12px;cursor:pointer;backdrop-filter:blur(6px);';
    btn.addEventListener('click', (e) => { e.stopPropagation(); triggerAction(a.kind); });
    bar.appendChild(btn);
  }
  document.body.appendChild(bar);
}

window.addEventListener('keydown', (e) => {
  if (embed.active || !world || activeAdapter()) return;
  const t = e.target;
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
  if (e.ctrlKey || e.metaKey || e.altKey || state.panelOpen || layoutEdit.on) return;
  if (e.code === 'Space') { e.preventDefault(); triggerAction('jump'); return; }
  if (e.code === 'KeyE') { e.preventDefault(); if (!e.repeat) useNearby(); return; }
  const a = LIFE_ACTIONS.find((it) => it.key === e.code);
  if (a) { e.preventDefault(); triggerAction(a.kind); }
});

/* ============================================================ 状态 */

const state = {
  sceneId: null,
  mode: 'follow', // follow | orbit
  panelOpen: false,
  hoverId: null,
  showLabels: false,
  switching: false,
  returnSceneId: null, // 进入适配器场景前的场景：「返回鲸屋」回到这里
  officeOpen: true, // 沙滩工位是否展开（Dock 的「收起工位 / 展开工位」）
  dockExpanded: false, // Dock 是否展开成多排
  // DSH 运行状态（原型用演示数据；真实接入时由宿主通过 __whale.setStatus 推送）
  status: {
    busy: true,
    agents: [
      { name: '小鲸', task: '写代码', state: 'running' },
      { name: '小泡', task: '查资料', state: 'running' },
      { name: '小尾', task: '跑测试', state: 'idle' },
    ],
    tasks: { doing: 1, todo: 2, done: 1 },
    // 今日待办清单（右上角浮窗 HUD / 待办弹窗联动；state: doing | todo | done）
    todos: [
      { text: '重构鲸屋 3D 场景', state: 'doing' },
      { text: '写 3D 原型需求', state: 'todo' },
      { text: '更新 0.2.0 发布说明', state: 'done' },
      { text: '整理插件市场索引', state: 'todo' },
    ],
  },
};

let world = null;
const labelEls = new Map();
const dockEls = new Map(); // id → Dock 按钮

/* ============================================================ 场景适配器 */

// 适配器场景（独立页面 / 外部引擎）的实例，key 与 SceneDef.adapter 对应
const adapters = {};
for (const [key, create] of Object.entries(ADAPTERS)) {
  adapters[key] = create({ exit: () => exitAdapterScene(), background: embed.active });
}

function activeAdapter() {
  const def = state.sceneId ? SCENES[state.sceneId] : null;
  return def?.adapter ? (adapters[def.adapter] ?? null) : null;
}

function exitAdapterScene() {
  if (state.switching) return;
  switchScene(state.returnSceneId ?? 'island');
}

const GREETING = {
  from: 'her',
  text: '有什么需要帮忙的吗？我在鲸屋里等你。',
  file: { id: 'scenes', name: 'scenes.js', meta: '场景定义 · 21 行 · JavaScript' },
};
const chatMessages = [GREETING];

/* ============================================================ 界面主题（DSH 原生 + 宿主 token 跟随） */

// 界面交互统一走 DSH 原生语言（不再提供「沉浸玻璃」切换），这里只负责把宿主主题 token 写进 CSS 变量；
// 记录宿主主题，自动昼夜始终跟随本地时钟。
const timeState = {
  dark: false,
  override: null,
  phase: 'day',
  current: null,
  target: null,
  lastClockCheck: -999,
};
let timeSystemReady = false;
const theme = createThemeController({
  onChange: (t) => {
    timeState.dark = !!t.dark;
    if (timeSystemReady) refreshTimePhase(false);
  },
});

/* ============================================================ 工具 */

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let toastTimer = null;
function showToast(text, ms = 1800) {
  toastEl.textContent = text;
  toastEl.classList.add('show');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastEl.classList.remove('show');
    toastTimer = null;
  }, ms);
}

/* ============================================================ 场景 */

function disposeWorld() {
  if (!world) return;
  scene.remove(world.group);
  world.group.traverse((obj) => {
    if (obj.geometry) obj.geometry.dispose();
    if (obj.isMesh || obj.isLine || obj.isPoints) {
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (m?.map) m.map.dispose();
        m?.dispose?.();
      }
    }
  });
  world.kit.dispose();
  world = null;
  state.hoverId = null;
  labelEls.clear();
  labelLayer.innerHTML = '';
}

/* ============================================================ 时间系统（本地时段 + DSH 深色主题） */

const TIME_NUM_FIELDS = ['sunX', 'sunHeight', 'moonX', 'moonHeight', 'night', 'fogDensity', 'hemiIntensity', 'dirIntensity', 'fillIntensity', 'exposure', 'bloomStrength', 'bloomThreshold', 'saturation', 'contrast', 'vignette'];
const TIME_COLOR_FIELDS = ['skyTint', 'bg', 'fog', 'hemiSky', 'hemiGround', 'dirColor', 'fillColor'];

function makeTimeRuntime(preset) {
  const rt = { tint: new THREE.Color(preset.tint[0], preset.tint[1], preset.tint[2]) };
  for (const f of TIME_NUM_FIELDS) rt[f] = preset[f] ?? 0;
  for (const f of TIME_COLOR_FIELDS) rt[f] = new THREE.Color(preset[f]);
  return rt;
}

function lerpTimeRuntime(cur, target, k) {
  for (const f of TIME_NUM_FIELDS) cur[f] += (target[f] - cur[f]) * k;
  for (const f of TIME_COLOR_FIELDS) cur[f].lerp(target[f], k);
  cur.tint.lerp(target.tint, k);
}

function refreshTimePhase(instant = false) {
  const date = new Date();
  const override = timeState.override;
  const sky = skyAt(date, override);
  timeState.phase = resolveTimePhase({ date, override });
  const target = makeTimeRuntime(TIME_PRESETS[sky.from]);
  lerpTimeRuntime(target, makeTimeRuntime(TIME_PRESETS[sky.to]), sky.mix);
  for (const key of ['sunX', 'sunHeight', 'moonX', 'moonHeight']) target[key] = sky[key];
  timeState.target = target;
  if (instant || !timeState.current) {
    timeState.current = { ...target, tint: target.tint.clone() };
    for (const key of TIME_COLOR_FIELDS) timeState.current[key] = target[key].clone();
    applyTimeRuntime();
  }
}

/* v0.13：天气模型对时间氛围的调制（阴云压暗、暴雨雾化、雷电闪亮、饱和度收敛） */
const WX_STORM_FOG = new THREE.Color(0x6a7884);
const WX_STORM_BG = new THREE.Color(0x596773);
const WX_STORM_HEMI = new THREE.Color(0x8d99a6);
const WX_STORM_DIR = new THREE.Color(0xb7c2cc);
const _wxTmpA = new THREE.Color();
const _wxTmpB = new THREE.Color();
const wxc = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** 将当前插值后的时间氛围应用到灯光 / 天空 / 雾 / 曝光 / Bloom / 调色 / prefab */
function applyTimeRuntime() {
  if (!world || !timeState.current) return;
  const rt = timeState.current;
  const targetPreset = TIME_PRESETS[timeState.phase] ?? TIME_PRESETS.day;
  // 天气因子：无天气模块时全部为 0 / 1，保持 v0.12 行为
  const wx = world.weather?.state;
  const wGray = wxc(wx?.gray ?? 0, 0, 1);
  const wDark = wxc(wx?.dark ?? 0, 0, 1);
  const wRain = wxc(wx?.rain ?? 0, 0, 1);
  const wFlash = wxc(wx?.flash ?? 0, 0, 1);
  const wFogMul = Math.max(0.4, wx?.fogMul ?? 1);
  const wStorm = wxc(wGray * 0.62 + wDark * 0.6, 0, 1);
  const wLum = 1 - wDark * 0.36 - wGray * 0.15 - wRain * 0.02 + wFlash * 0.5;

  // 背景：阴雨时向冷灰蓝收，夜里再压暗，保持深夜不泛紫
  _wxTmpA.copy(WX_STORM_BG).multiplyScalar(1 - rt.night * 0.58);
  _wxTmpB.copy(rt.bg).lerp(_wxTmpA, wStorm * 0.45);
  if (wFlash > 0.01) _wxTmpB.lerp(_wxTmpA.setRGB(0.82, 0.88, 0.96), wFlash * 0.28);
  if (scene.background?.isColor) scene.background.copy(_wxTmpB);
  else scene.background = _wxTmpB.clone();

  if (scene.fog?.isFogExp2) {
    _wxTmpA.copy(rt.fog).lerp(WX_STORM_FOG, wStorm * 0.55);
    scene.fog.color.copy(_wxTmpA);
    scene.fog.density = rt.fogDensity * (1 + wGray * 0.8 + Math.max(0, wFogMul - 1) * 0.5 + wDark * 0.35);
  }
  renderer.toneMappingExposure = Math.max(0.25, rt.exposure * wLum);
  bloomPass.strength = rt.bloomStrength * (1 + wFlash * 0.35);
  bloomPass.threshold = rt.bloomThreshold * Math.max(0.62, 1 - wFlash * 0.3);
  const gu = gradePass.uniforms;
  gu.uSaturation.value = rt.saturation * (1 - wGray * 0.32 - wDark * 0.1);
  gu.uContrast.value = rt.contrast * (1 + wGray * 0.06);
  gu.uVignette.value = Math.min(0.92, rt.vignette + wGray * 0.07);
  gu.uTint.value.copy(rt.tint);

  const l = world.lighting;
  if (l) {
    if (l.hemi) {
      _wxTmpA.copy(rt.hemiSky).lerp(WX_STORM_HEMI, wStorm * 0.42);
      l.hemi.color.copy(_wxTmpA);
      l.hemi.groundColor.copy(rt.hemiGround);
      l.hemi.intensity = rt.hemiIntensity * (1 - wGray * 0.3 - wDark * 0.16 + wFlash * 0.5);
    }
    // v0.12：日光随时间缓慢漂移（影子跟着滑动）+ 云影般的光强起伏；夜晚幅度收敛，只留很轻的月光呼吸
    const tLight = performance.now() / 1000;
    const dayAmp = 1 - rt.night * 0.6;
    if (l.dir) {
      _wxTmpA.copy(rt.dirColor).lerp(WX_STORM_DIR, wStorm * 0.48);
      l.dir.color.copy(_wxTmpA);
      l.dir.intensity =
        rt.dirIntensity *
        (0.955 + 0.045 * Math.sin(tLight * 0.11) + 0.022 * Math.sin(tLight * 0.37 + 1.3)) *
        (1 - wGray * 0.55 - wDark * 0.35 + wFlash * 0.65);
      // Compress the apparent arc into the framed sky, but keep a higher
      // lighting angle at noon so the pavilion casts a short shadow.
      const x = THREE.MathUtils.lerp(rt.sunX, rt.moonX, rt.night);
      const altitude = THREE.MathUtils.lerp(rt.sunHeight, rt.moonHeight, rt.night);
      l.dir.position.copy(l.dir.target.position);
      l.dir.position.x += x * 32;
      l.dir.position.y += 6 + 16 * Math.max(0, altitude);
      l.dir.position.z -= 12;
    }
    if (l.fill) {
      l.fill.color.copy(rt.fillColor);
      l.fill.intensity = rt.fillIntensity * (0.965 + 0.035 * Math.sin(tLight * 0.09 + 2.1)) * (1 - wGray * 0.28 - wDark * 0.15 + wFlash * 0.4);
      const fbp = l.fill.userData.basePos;
      if (fbp) {
        l.fill.position.set(
          fbp.x + Math.cos(tLight * 0.05 + 1.1) * 1.2 * dayAmp,
          fbp.y + Math.sin(tLight * 0.04) * 0.4 * dayAmp,
          fbp.z + Math.sin(tLight * 0.046 + 2.2) * 0.9 * dayAmp,
        );
      }
    }
    if (l.hemi) {
      l.hemi.color.copy(_wxTmpA.copy(rt.hemiSky).lerp(WX_STORM_HEMI, wStorm * 0.42));
      l.hemi.groundColor.copy(rt.hemiGround);
      l.hemi.intensity = rt.hemiIntensity * (0.98 + 0.02 * Math.sin(tLight * 0.08 + 0.7)) * (1 - wGray * 0.3 - wDark * 0.16 + wFlash * 0.5);
    }
  }
  const palette = { ...targetPreset, skyTint: rt.skyTint.getHex() };
  for (const fn of world.timeHandlers ?? []) fn({ sunX: rt.sunX, sunHeight: rt.sunHeight, moonX: rt.moonX, moonHeight: rt.moonHeight, night: rt.night, phase: timeState.phase, palette });
}

/** 切换场景后立即按当前主题 / 本地时间定格对应氛围 */
function initTimeForScene() {
  timeSystemReady = true;
  refreshTimePhase(true);
}

/** 逐帧插值并应用时间氛围；每秒检查一次本地时段变化（未手动覆盖时） */
function updateTime(dt, t) {
  if (!world) return;
  if (timeState.override == null && t - timeState.lastClockCheck > 1) {
    timeState.lastClockCheck = t;
    refreshTimePhase(false);
  }
  if (!timeState.current || !timeState.target) return;
  const k = 1 - Math.exp(-dt * 3.0);
  lerpTimeRuntime(timeState.current, timeState.target, k);
  applyTimeRuntime();
}

/** 手动指定时段（'dawn' | 'day' | 'golden' | 'night'）；传 null 取消覆盖 */
function setTimeOfDay(phase) {
  if (phase != null && !Object.prototype.hasOwnProperty.call(TIME_PRESETS, phase)) return timeState.phase;
  timeState.override = phase || null;
  refreshTimePhase(true);
  return timeState.phase;
}

/** 深色主题跟随状态（供测试与调试读取） */
function getTimeState() {
  return { ...timeSummary(timeState.phase), dark: timeState.dark, override: timeState.override, night: timeState.current?.night ?? 0 };
}

function buildLabels() {
  labelLayer.innerHTML = '';
  labelEls.clear();
  if (embed.active) return; // 背景模式不渲染原型自己的名牌
  for (const entry of world.objects) {
    const def = entry.def;
    if (!def.label) continue;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'label';
    btn.dataset.id = def.id;
    btn.textContent = def.label;
    btn.style.setProperty('--accent', def.accent ?? world.def.theme?.accent ?? '#5fe3ff');
    btn.addEventListener('pointerenter', () => setHover(def.id));
    btn.addEventListener('pointerleave', () => setHover(null));
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      handleObjectClick(def.id);
    });
    labelLayer.appendChild(btn);
    labelEls.set(def.id, btn);
  }
}

function setHover(id) {
  if (state.hoverId === id) {
    if (!id && character.state.lookPoint) character.setLookPoint(null);
    return;
  }
  state.hoverId = id;
  for (const [key, el] of labelEls) el.classList.toggle('active', key === id);
  for (const [key, el] of dockEls) el.classList.toggle('active', key === id);
  canvas.style.cursor = id ? 'pointer' : 'grab';
  const entry = id ? world?.byId.get(id) : null;
  character.setLookPoint(entry?.anchor ?? null);
}

/* ============================================================ 底部 Dock（8 个 DSH 原生项 +「更多」浮层 4 个鲸屋自有项） */

const capOf = (def) => def?.cap ?? def?.capability;

function dockIconOf(def) {
  const key = def.icon ?? capOf(def) ?? (def.action ? `scene:${def.action.scene}` : 'default');
  return DOCK_ICONS[key] ?? DOCK_ICONS.scene ?? DOCK_ICONS.default;
}

function makeDockButton(item, { kind = 'cap', extra = false } = {}) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = extra ? 'dock-item dock-own-item' : 'dock-item';
  btn.dataset.id = item.id;
  btn.dataset.kind = item.scene ? 'scene' : kind;
  btn.title = item.label;
  btn.style.setProperty('--accent', world?.def.theme?.accent ?? '#5fe3ff');
  const iconSvg = DOCK_ICONS[item.icon] ?? DOCK_ICONS.default;
  btn.innerHTML =
    `<span class="dock-ico">${iconSvg}</span>` +
    `<span class="dock-text"><span class="dock-name"></span></span>` +
    `<i class="dock-badge" hidden></i>`;
  btn.querySelector('.dock-name').textContent = item.label;
  btn.addEventListener('pointerenter', () => {
    if (item.propId && world?.byId.has(item.propId)) setHover(item.propId);
  });
  btn.addEventListener('pointerleave', () => {
    if (item.propId && state.hoverId === item.propId) setHover(null);
  });
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    handleDockItem(item);
  });
  dockEls.set(item.id, btn);
  return btn;
}

function handleDockItem(item) {
  lastUserActionAt = clock.elapsedTime;
  if (item.id === 'focus') {
    const next = !document.body.classList.contains('whale-scene-only');
    document.body.classList.toggle('whale-scene-only', next);
    showToast(next ? '已隐去原型界面 · 再点一次恢复' : '已恢复原型界面', 1400);
    setDockExpanded(false);
    return;
  }
  if (item.scene) {
    closePanel();
    switchScene(item.scene);
    setDockExpanded(false);
    return;
  }
  // 打开对应 DSH 能力弹窗；角色同时走向关联道具（纯氛围，不阻塞）
  const entry = item.propId ? world?.byId.get(item.propId) : null;
  if (entry?.def.group === 'office' && !state.officeOpen) setOffice(true);
  openPanel({ id: item.id, label: item.label, capability: item.capability, icon: item.icon });
  if (entry) {
    const def = entry.def;
    const stand = standFor(def);
    navWalk(stand, () => interactAt(def));
  }
  setDockExpanded(false);
}

function buildDock() {
  dockItemsEl.innerHTML = '';
  dockEls.clear();
  if (embed.active) return; // 背景模式用宿主层 Dock，原型自己的 Dock 不渲染（CSS 也隐藏）
  if (!world) return;

  for (const item of DOCK_NATIVE_ITEMS) {
    dockItemsEl.appendChild(makeDockButton(item));
  }

  // 「更多」按钮 + 向上浮出的鲸屋自有托盘（不改变底栏尺寸）
  const wrap = document.createElement('div');
  wrap.className = 'dock-more-wrap';
  const more = document.createElement('button');
  more.type = 'button';
  more.className = 'dock-item whale-dock-more';
  more.id = 'dock-more';
  more.dataset.id = 'more';
  more.title = '更多 · 鲸屋自有功能';
  more.setAttribute('aria-expanded', 'false');
  more.innerHTML = `<span class="dock-ico">${DOCK_ICONS.more ?? DOCK_ICONS.default}</span><span class="dock-text"><span class="dock-name">更多</span></span>`;
  more.addEventListener('click', (e) => {
    e.stopPropagation();
    setDockExpanded(!state.dockExpanded);
  });
  const extra = document.createElement('div');
  extra.className = 'whale-dock-extra';
  extra.id = 'whale-dock-extra';
  extra.setAttribute('role', 'menu');
  for (const item of DOCK_OWN_ITEMS) {
    extra.appendChild(makeDockButton(item, { kind: 'own', extra: true }));
  }
  extra.addEventListener('click', (e) => e.stopPropagation());
  extra.addEventListener('pointerenter', () => { if (state.dockExpanded) clearTimeout(dockExtraHideTimer); });
  extra.addEventListener('pointerleave', () => { if (state.dockExpanded) scheduleDockExtraHide(); });
  wrap.append(extra, more);
  dockItemsEl.appendChild(wrap);
  setDockExpanded(false);
}

let dockExtraHideTimer = 0;
function scheduleDockExtraHide() {
  clearTimeout(dockExtraHideTimer);
  dockExtraHideTimer = setTimeout(() => {
    if (state.dockExpanded) setDockExpanded(false);
  }, 380);
}

function handleDockClick(id) {
  const native = DOCK_NATIVE_ITEMS.find((it) => it.id === id);
  const own = DOCK_OWN_ITEMS.find((it) => it.id === id);
  if (native || own) {
    handleDockItem(native ?? own);
    return;
  }
  const entry = world?.byId.get(id);
  if (!entry) return;
  // 工位收起了？先把工位展开，再走过去
  if (entry.def.group === 'office' && !state.officeOpen) setOffice(true);
  handleObjectClick(id, { instant: true });
}

function setBadge(id, value) {
  const badge = dockEls.get(id)?.querySelector('.dock-badge');
  if (!badge) return;
  if (value) {
    badge.textContent = String(value);
    badge.hidden = false;
  } else {
    badge.hidden = true;
  }
}

function updateDockStatus() {
  const s = state.status;
  const agents = s.agents ?? [];
  const running = agents.filter((a) => a.state === 'running').length;
  const doing = s.tasks?.doing ?? 0;
  setBadge('fishtank', running);
  setBadge('memo', doing);
  dockDotEl.classList.toggle('idle', !s.busy);
  dockStatusText.textContent = `${s.busy ? '运行中' : '空闲'} · Agent ${running} · 任务 ${doing}`;
}

/** 更新 DSH 运行状态（浅合并），并联动画面里的道具：小鱼 / 台灯 / 屏幕 / 鲸鱼 / Dock 徽标 */
function setStatus(patch = {}) {
  if (Array.isArray(patch.agents)) state.status.agents = patch.agents.map((a) => ({ ...a }));
  if (patch.tasks) state.status.tasks = { ...state.status.tasks, ...patch.tasks };
  if (Array.isArray(patch.todos)) state.status.todos = patch.todos.map((t) => ({ ...t }));
  const running = state.status.agents.filter((a) => a.state === 'running').length;
  state.status.busy = typeof patch.busy === 'boolean' ? patch.busy : running > 0;
  statusChanged();
  return state.status;
}

/** 状态有变化：刷新 Dock 状态/徽标，并通知打开的弹窗（如对话窗右上角的运行胶囊） */
function statusChanged() {
  updateDockStatus();
  window.dispatchEvent(new CustomEvent('whale:status'));
}

function setDockExpanded(expanded) {
  state.dockExpanded = !!expanded;
  dockEl.dataset.expanded = state.dockExpanded ? 'true' : 'false';
  const more = document.getElementById('dock-more');
  if (more) {
    more.setAttribute('aria-expanded', String(state.dockExpanded));
    more.classList.toggle('active', state.dockExpanded);
  }
  if (dockToggle) {
    dockToggle.textContent = state.dockExpanded ? '收起 ▾' : '展开 ▴';
    dockToggle.setAttribute('aria-expanded', String(state.dockExpanded));
  }
}
document.addEventListener('click', (e) => {
  if (!state.dockExpanded) return;
  if (e.target?.closest?.('.dock-more-wrap')) return;
  setDockExpanded(false);
});

/* ---------- 沙滩工位：整体折叠 ---------- */

function applyFold(entry) {
  const f = clamp(entry.fold, 0, 1);
  if (f <= 0.001) {
    entry.group.visible = false;
    return;
  }
  entry.group.visible = true;
  const e = f * f * (3 - 2 * f);
  const k = e * (1 + 0.06 * Math.sin(f * Math.PI)); // 收放时轻微回弹
  entry.group.scale.setScalar(Math.max(0.0001, (entry.baseScale ?? 1) * k));
}

function updateFolds(dt) {
  if (!world) return;
  const target = state.officeOpen ? 1 : 0;
  const speed = 3.4;
  for (const entry of world.objects) {
    if (entry.def.group !== 'office' || entry.fold === target) continue;
    if (entry.fold < target) entry.fold = Math.min(target, entry.fold + dt * speed);
    else entry.fold = Math.max(target, entry.fold - dt * speed);
    applyFold(entry);
  }
}

function setOffice(open) {
  if (state.officeOpen === open) return;
  state.officeOpen = open;
  document.body.dataset.office = open ? 'open' : 'folded';
  officeBtn.textContent = open ? '收起工位' : '展开工位';
  if (!open && state.hoverId && world?.byId.get(state.hoverId)?.def.group === 'office') setHover(null);
  showToast(open ? '沙滩工位：展开' : '沙滩工位：收起 · 海风还在', 1500);
}

officeBtn.addEventListener('click', () => setOffice(!state.officeOpen));
dockToggle.addEventListener('click', () => setDockExpanded(!state.dockExpanded));
setDockExpanded(false);
document.body.dataset.office = state.officeOpen ? 'open' : 'folded';

async function mountScene(id) {
  hideBubble();
  const def = SCENES[id];
  if (!def) return;
  state.sceneId = id;

  document.documentElement.style.setProperty('--accent', def.theme.accent ?? '#5fe3ff');
  document.body.dataset.scene = id;
  document.body.dataset.walking = 'false';
  sceneNameEl.textContent = def.title;

  // 适配器场景：外部页面自理渲染与交互，不建 3D 世界
  const adapter = def.adapter ? adapters[def.adapter] : null;
  if (adapter) {
    world = null;
    embedOrbitBase = null;
    embedOrbit = null;
    embedFollowOrbit = null;
    clearEmbedViewReport();
    state.hoverId = null;
    labelEls.clear();
    labelLayer.innerHTML = '';
    document.body.dataset.adapter = def.adapter;
    await adapter.enter();
    return;
  }

  // 贴图与 GLB 模型先就绪，场景构建保持同步；失败时各 prefab 自动走旧程序化兜底
  await preloadIslandAssets();

  scene.background = new THREE.Color(def.theme.background);
  scene.fog = new THREE.FogExp2(def.theme.fogColor ?? def.theme.background, def.theme.fogDensity ?? 0.015);

  world = buildScene(def, { status: state.status });
  scene.add(world.group);
  initLayoutForScene(); // 套用手动摆放（localStorage）并记录原始位置，供复位/导出
  timeState.lastClockCheck = 0;
  initTimeForScene();

  // 工位折叠：按当前设置初始化（切换场景后重建也保持一致）
  for (const entry of world.objects) {
    if (entry.def.group !== 'office') continue;
    entry.fold = state.officeOpen ? 1 : 0;
    applyFold(entry);
  }
  officeBtn.hidden = !world.objects.some((e) => e.def.group === 'office');
  officeBtn.textContent = state.officeOpen ? '收起工位' : '展开工位';

  character.root.position.set(def.spawn.x, 0, def.spawn.z);
  character.root.rotation.y = def.spawn.rotation ?? 0;
  character.reset();

  camera.position.set(...def.camera.position);
  controls.target.set(...def.camera.target);
  embedOrbitBase = null;
  embedOrbit = null;
  embedFollowOrbit = null;
  clearEmbedViewReport();
  if (embed.active) {
    // 嵌入模式默认固定机位：相机钉在场景默认构图，不随人物走路晃动
    if (embedCameraMode === 'follow') {
      const dx = camera.position.x - controls.target.x;
      const dy = camera.position.y - controls.target.y;
      const dz = camera.position.z - controls.target.z;
      controls.target.set(character.root.position.x, .93, character.root.position.z);
      camera.position.set(controls.target.x + dx, controls.target.y + dy, controls.target.z + dz);
    }
    state.mode = embedCameraMode === 'follow' ? 'follow' : 'orbit';
    controls.enablePan = false;
    cameraTween = null;
    if (embedCameraMode === 'fixed') ensureEmbedOrbitBase(true);
    else ensureFollowOrbit();
    document.body.dataset.camera = embedCameraMode;
  } else {
    controls.enablePan = state.mode === 'orbit';
  }

  buildLabels();
  buildDock();
  updateDockStatus();
  updateLabels();
}

function leaveScene() {
  const prev = state.sceneId ? SCENES[state.sceneId] : null;
  if (prev?.adapter) adapters[prev.adapter]?.leave();
  disposeWorld();
  document.body.dataset.adapter = '';
}

async function switchScene(id) {
  if (state.switching || !SCENES[id] || id === state.sceneId) return;
  const def = SCENES[id];
  state.switching = true;
  clearMoveKeys();
  if (def.adapter) state.returnSceneId = state.sceneId; // 记住来处，适配器的「返回」回到这里
  closePanel();
  fadeEl.classList.add('on');
  await wait(280);
  leaveScene();
  await mountScene(id);
  await wait(100);
  fadeEl.classList.remove('on');
  state.switching = false;
  if (embed.active) embed.send('scene', { scene: id });
}

/* ============================================================ 名牌投影 */

const _v = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const _to = new THREE.Vector3();

function updateLabels() {
  if (!world) return;
  camera.getWorldDirection(_fwd);
  for (const entry of world.objects) {
    const el = labelEls.get(entry.def.id);
    if (!el) continue;
    _v.copy(entry.anchor);
    _to.copy(_v).sub(camera.position);
    const inFront = _to.dot(_fwd) > 0;
    _v.project(camera);
    const visible =
      inFront &&
      _v.z <= 1 &&
      entry.group.visible !== false &&
      document.body.dataset.panel !== 'open' &&
      (state.showLabels || state.hoverId === entry.def.id);
    if (!visible) {
      el.style.display = 'none';
      continue;
    }
    const x = (_v.x * 0.5 + 0.5) * window.innerWidth;
    const y = (-_v.y * 0.5 + 0.5) * window.innerHeight;
    el.style.display = '';
    const hw = (el.offsetWidth || 90) / 2 + 8;
    const hh = (el.offsetHeight || 24) / 2 + 8;
    el.style.left = `${clamp(x, hw, window.innerWidth - hw)}px`;
    el.style.top = `${clamp(y, hh, window.innerHeight - hh)}px`;
  }
}

/* ============================================================ 拾取 */

const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

function updatePointer(e) {
  const rect = canvas.getBoundingClientRect();
  pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
}

function pickInteractable() {
  if (!world) return null;
  raycaster.setFromCamera(pointer, camera);
  const roots = world.objects
    .filter((o) => o.group.visible !== false && (o.def.label || capOf(o.def) || o.def.action))
    .map((o) => o.group);
  const hits = raycaster.intersectObjects(roots, true);
  for (const hit of hits) {
    const id = hit.object.userData.interactId;
    if (id) return { id, point: hit.point };
  }
  return null;
}

function pickCharacter() {
  raycaster.setFromCamera(pointer, camera);
  return raycaster.intersectObject(character.hitProxy, false).length > 0;
}

function greetUser() {
  // 锁定点击瞬间的相机方向，避免跟随镜头移动时追着镜头转圈。
  const facePoint = camera.position.clone();
  const pos = character.root.position;
  const delta = Math.atan2(facePoint.x-pos.x, facePoint.z-pos.z) - character.root.rotation.y;
  const duration = .95 + .5 * Math.max(0, -Math.cos(delta));
  triggerAction('wave', { duration, facePoint, say: true });
}

function pickGround() {
  raycaster.setFromCamera(pointer, camera);
  return raycaster.ray.intersectPlane(groundPlane, new THREE.Vector3());
}

/* ============================================================ 交互 */

/**
 * 人物寻路：直线被泻湖拦住时沿水线外侧 / 桥头绕行（途经点依次走）；走不到就不动。
 * 场景没有提供 bounds.route 时退化为直线行走。
 */
function navWalk(target, done) {
  if (!target) return false;
  const bounds = world?.bounds ?? world?.def?.bounds;
  const pos = character.root.position;
  let legs;
  if (world?.collision?.route) {
    // 障碍感知寻路：泻湖水线 + 栈桥 + 物件碰撞体一起绕（终点落在物件/水里时先吸附到最近空位）
    legs = world.collision.route({ x: pos.x, z: pos.z }, target, bounds);
    if (!legs || !legs.length) return false;
  } else {
    const route = bounds?.route ? bounds.route({ x: pos.x, z: pos.z }, target) : [];
    if (route === null) return false;
    legs = [...route, target];
  }
  const next = (i) => {
    if (i >= legs.length) return;
    if (i === legs.length - 1) character.walkTo(legs[i], done);
    else character.walkTo(legs[i], () => next(i + 1));
  };
  next(0);
  return true;
}

function interactAt(def) {
  const kind = ACTION_BY_PROP[def.id] || 'wave';
  const facePoint = kind === 'wave' || def.id === 'hammock' ? null : { x: def.position[0], z: def.position[2] };
  triggerAction(kind, { say: false, facePoint, hammock: def.id === 'hammock' });
}

/**
 * 点击物件 / Dock 菜单项。
 * 立即响应（默认）：先打开面板（或切换场景），人物再走过去互动，不让用户等。
 * options.instant === false 时退化为旧行为（先走到再打开）。
 */
function handleObjectClick(id, options = {}) {
  const entry = world?.byId.get(id);
  if (!entry) return;
  lastUserActionAt = clock.elapsedTime;
  const def = entry.def;
  const stand = standFor(def);
  if (options.instant === false) {
    closePanel();
    navWalk(stand, () => {
      character.wave(1.0, () => {
        if (def.action?.type === 'switchScene') {
          switchScene(def.action.scene);
        } else {
          openPanel(def);
        }
      });
    });
    return;
  }
  // 立即响应：不等待人物走过去
  if (def.action?.type === 'switchScene') {
    closePanel();
    switchScene(def.action.scene);
    return;
  }
  openPanel(def);
  // 面板已经开了，人物同时走到物件锚点做对应生活动作（打字/吃饭/睡觉/思考…），纯氛围、不阻塞交互
  navWalk(stand, () => interactAt(def));
}

function handleClickAt() {
  if (!world || state.switching) return;
  lastUserActionAt = clock.elapsedTime;
  if (pickCharacter()) {
    // 点大肥鱼：面板立即打开，不等挥手动作播完
    openPanel({ id: 'character', label: '大肥鱼 · 对话', capability: 'chat', accent: world.def.theme.accent });
    greetUser();
    return;
  }
  const hit = pickInteractable();
  if (hit) {
    handleObjectClick(hit.id);
    return;
  }
  const ground = pickGround();
  if (!ground) return;
  const b = world.bounds ?? world.def.bounds;
  if (ground.x < b.minX || ground.x > b.maxX || ground.z < b.minZ || ground.z > b.maxZ) return;
  // 点到物件脚下 / 水边：吸附到最近空位再走；没有空位就不动
  const free = world.collision ? world.collision.nearestFree(ground.x, ground.z, { bounds: b }) : (b.constrain && !b.constrain(ground.x, ground.z) ? null : ground);
  if (!free) return;
  closePanel();
  navWalk(free);
}

/* ============================================================ 嵌入模式（宿主通过 postMessage 驱动） */

const embedMoveKeys = new Set();
let embedPaused = false;
let pausedNeedRender = false; // v0.13：暂停动画时只在相机变化 / 尺寸变化时重绘
let pausedResumeGuard = false; // 下一帧恢复渲染时把动画时钟接回原帧，避免暂停时长造成跳帧
const _pausedCamPos = new THREE.Vector3();
const _pausedCamQuat = new THREE.Quaternion();
let embedRestUntil = 0;

/* ---------- 嵌入模式镜头：默认固定机位；用户操作人物后自动跟随并持续，直到宿主手动切回 ---------- */

let embedCameraMode = 'fixed'; // fixed | follow（宿主下发的生效镜头）
let cameraTween = null; // 切回固定机位 / 重置视角时的平滑回位
// 固定机位自定义视角：以场景默认构图为基准的球坐标（围绕 controls.target）
const EMBED_VIEW_LIMITS = Object.freeze({
  minZoom: 0.55, // 相对默认机位距离：最多拉近到 55%
  maxZoom: 1.55, // 最多拉远到 155%
  orbitSpeed: 0.0055, // 水平拖动灵敏度（弧度 / px）
  tiltSpeed: 0.0045, // 俯仰拖动灵敏度
  zoomSpeed: 0.0011, // 滚轮缩放灵敏度（指数）
  maxWheelStep: 240, // 单次滚轮 delta 上限，避免高精度滚轮一次跳太远
})
let embedOrbitBase = null; // { sceneId, theta, phi, radius, minRadius, maxRadius }（默认构图）
let embedOrbit = null; // 期望的绝对球坐标 { theta, phi, radius }
// v0.14：跟随人物状态下的球坐标（相对 controls.target，即人物胸口）。支持拖动旋转 / 滚轮缩放，最近 1m
let embedFollowOrbit = null;
const EMBED_FOLLOW_MIN_RADIUS = 1.0;
const EMBED_FOLLOW_ZOOM_SPEED = 0.0022;
let embedViewReportTimer = 0;
const _embedOrbitOffset = new THREE.Vector3();
const _embedOrbitSpherical = new THREE.Spherical();
const _embedOrbitTarget = new THREE.Vector3();

function ensureEmbedOrbitBase(force = false) {
  if (!embed.active) return null;
  const def = SCENES[state.sceneId];
  if (!def?.camera || !world || activeAdapter()) {
    embedOrbitBase = null;
    embedOrbit = null;
    return null;
  }
  if (force || !embedOrbitBase || embedOrbitBase.sceneId !== state.sceneId) {
    _embedOrbitTarget.set(...def.camera.target);
    _embedOrbitOffset.set(...def.camera.position).sub(_embedOrbitTarget);
    _embedOrbitSpherical.setFromVector3(_embedOrbitOffset);
    const radius = _embedOrbitSpherical.radius;
    embedOrbitBase = {
      sceneId: state.sceneId,
      theta: _embedOrbitSpherical.theta,
      phi: _embedOrbitSpherical.phi,
      radius,
      minRadius: Math.max(controls.minDistance, radius * EMBED_VIEW_LIMITS.minZoom),
      maxRadius: Math.min(controls.maxDistance, radius * EMBED_VIEW_LIMITS.maxZoom),
    };
    embedOrbit = { theta: embedOrbitBase.theta, phi: embedOrbitBase.phi, radius };
  }
  return embedOrbitBase;
}

function clampEmbedPhi(phi) {
  return Math.min(controls.maxPolarAngle, Math.max(controls.minPolarAngle, phi));
}

function clearEmbedViewReport() {
  if (embedViewReportTimer) {
    clearTimeout(embedViewReportTimer);
    embedViewReportTimer = 0;
  }
}

/** 宿主/原型约定的相对视角：yaw/pitch 为相对默认构图的弧度偏移，zoom 为默认距离倍率。 */
function normalizeEmbedView(view) {
  if (!view || typeof view !== 'object') return null;
  const yaw = Number(view.yaw);
  const pitch = Number(view.pitch);
  const zoom = Number(view.zoom);
  if (!Number.isFinite(yaw) || !Number.isFinite(pitch) || !Number.isFinite(zoom)) return null;
  return {
    yaw: Math.max(-Math.PI, Math.min(Math.PI, yaw)),
    pitch: Math.max(-Math.PI / 2, Math.min(Math.PI / 2, pitch)),
    zoom: Math.max(EMBED_VIEW_LIMITS.minZoom, Math.min(EMBED_VIEW_LIMITS.maxZoom, zoom)),
  };
}

function orbitFromEmbedView(base, view) {
  if (!view) return { theta: base.theta, phi: base.phi, radius: base.radius };
  return {
    theta: base.theta + view.yaw,
    phi: clampEmbedPhi(base.phi + view.pitch),
    radius: Math.max(base.minRadius, Math.min(base.maxRadius, base.radius * view.zoom)),
  };
}

const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const round4 = (n) => Math.round(n * 10000) / 10000;

function currentEmbedView() {
  const base = embedOrbitBase;
  if (!base || !embedOrbit) return null;
  return {
    yaw: round4(wrapAngle(embedOrbit.theta - base.theta)),
    pitch: round4(embedOrbit.phi - base.phi),
    zoom: round4(embedOrbit.radius / base.radius),
  };
}

function scheduleEmbedViewReport() {
  if (!embed.active || embedViewReportTimer) return;
  embedViewReportTimer = setTimeout(() => {
    embedViewReportTimer = 0;
    if (!embed.active || embedCameraMode !== 'fixed' || !embedOrbit || !embedOrbitBase) return;
    if (state.sceneId !== embedOrbitBase.sceneId) return;
    embed.send('camera-view', { scene: state.sceneId, view: currentEmbedView() });
  }, 140);
}

function applyEmbedOrbitNow(orbit) {
  const def = SCENES[state.sceneId];
  if (!def?.camera) return;
  _embedOrbitTarget.set(...def.camera.target);
  controls.target.copy(_embedOrbitTarget);
  _embedOrbitSpherical.set(orbit.radius, orbit.phi, orbit.theta);
  camera.position.setFromSpherical(_embedOrbitSpherical).add(_embedOrbitTarget);
  camera.lookAt(_embedOrbitTarget);
}

function startEmbedOrbitTween(orbit, dur = 0.55) {
  const def = SCENES[state.sceneId];
  if (!def?.camera) return;
  _embedOrbitTarget.set(...def.camera.target);
  _embedOrbitSpherical.set(orbit.radius, orbit.phi, orbit.theta);
  const toPos = new THREE.Vector3().setFromSpherical(_embedOrbitSpherical).add(_embedOrbitTarget);
  cameraTween = {
    t: 0,
    dur,
    fromPos: camera.position.clone(),
    toPos,
    fromTarget: controls.target.clone(),
    toTarget: _embedOrbitTarget.clone(),
  };
}

/** 宿主下发某场景固定机位自定义视角（null = 默认构图）；仅在固定机位状态下应用。 */
function setEmbedFixedView(msg) {
  if (!embed.active || !msg || msg.scene !== state.sceneId) return;
  if (!world || activeAdapter() || embedCameraMode !== 'fixed') return;
  const base = ensureEmbedOrbitBase();
  if (!base) return;
  const desired = orbitFromEmbedView(base, normalizeEmbedView(msg.view));
  embedOrbit = desired;
  if (msg.animate) {
    startEmbedOrbitTween(desired, 0.6);
  } else {
    cameraTween = null;
    applyEmbedOrbitNow(desired);
  }
}

function ensureFollowOrbit() {
  if (!embedFollowOrbit) {
    _embedOrbitOffset.copy(camera.position).sub(controls.target);
    _embedOrbitSpherical.setFromVector3(_embedOrbitOffset);
    embedFollowOrbit = {
      theta: _embedOrbitSpherical.theta,
      phi: clampEmbedPhi(_embedOrbitSpherical.phi),
      radius: Math.max(EMBED_FOLLOW_MIN_RADIUS, Math.min(controls.maxDistance, _embedOrbitSpherical.radius)),
    };
  }
  return embedFollowOrbit;
}

/** 固定机位拖动旋转（dx/dy 为指针位移增量 px）；follow 模式下改为围绕人物旋转视角。 */
function embedOrbitCamera(dx, dy) {
  if (!embed.active || !world || activeAdapter() || state.switching) return;
  if (embedCameraMode !== 'fixed' && embedCameraMode !== 'follow') return;
  const ddx = Number(dx);
  const ddy = Number(dy);
  if (!Number.isFinite(ddx) || !Number.isFinite(ddy) || (ddx === 0 && ddy === 0)) return;
  if (embedCameraMode === 'follow') {
    const fo = ensureFollowOrbit();
    fo.theta -= ddx * EMBED_VIEW_LIMITS.orbitSpeed;
    fo.phi = clampEmbedPhi(fo.phi - ddy * EMBED_VIEW_LIMITS.tiltSpeed);
    return;
  }
  if (!ensureEmbedOrbitBase()) return;
  embedOrbit.theta -= ddx * EMBED_VIEW_LIMITS.orbitSpeed;
  embedOrbit.phi = clampEmbedPhi(embedOrbit.phi - ddy * EMBED_VIEW_LIMITS.tiltSpeed);
  cameraTween = null;
  scheduleEmbedViewReport();
}

/** 滚轮缩放：fixed 围绕默认构图、follow 围绕人物；follow 最近 1m。deltaY < 0 拉近，> 0 拉远。 */
function embedOrbitZoom(deltaY) {
  if (!embed.active || !world || activeAdapter() || state.switching) return;
  if (embedCameraMode !== 'fixed' && embedCameraMode !== 'follow') return;
  const raw = Number(deltaY);
  if (!Number.isFinite(raw) || raw === 0) return;
  if (embedCameraMode === 'follow') {
    const fo = ensureFollowOrbit();
    const step = Math.max(-EMBED_VIEW_LIMITS.maxWheelStep, Math.min(EMBED_VIEW_LIMITS.maxWheelStep, raw));
    const factor = Math.exp(step * EMBED_FOLLOW_ZOOM_SPEED);
    fo.radius = Math.max(EMBED_FOLLOW_MIN_RADIUS, Math.min(controls.maxDistance, fo.radius * factor));
    return;
  }
  const base = ensureEmbedOrbitBase();
  if (!base) return;
  const step = Math.max(-EMBED_VIEW_LIMITS.maxWheelStep, Math.min(EMBED_VIEW_LIMITS.maxWheelStep, raw));
  const factor = Math.exp(step * EMBED_VIEW_LIMITS.zoomSpeed);
  embedOrbit.radius = Math.max(base.minRadius, Math.min(base.maxRadius, embedOrbit.radius * factor));
  cameraTween = null;
  scheduleEmbedViewReport();
}

function startFixedCameraTween() {
  if (!world) return;
  const def = SCENES[state.sceneId];
  if (!def?.camera) return;
  const base = ensureEmbedOrbitBase(true);
  if (base) embedOrbit = { theta: base.theta, phi: base.phi, radius: base.radius };
  cameraTween = {
    t: 0,
    dur: 0.85,
    fromPos: camera.position.clone(),
    toPos: new THREE.Vector3(...def.camera.position),
    fromTarget: controls.target.clone(),
    toTarget: new THREE.Vector3(...def.camera.target),
  };
}

/** 宿主下发镜头（手动切换 / 首次同步）：fixed 平滑回到场景固定机位，follow 持续跟随人物 */
function setEmbedCamera(mode) {
  if (mode !== 'fixed' && mode !== 'follow') return;
  if (!embed.active) return;
  const prev = embedCameraMode;
  embedCameraMode = mode;
  document.body.dataset.camera = mode;
  cameraTween = null;
  controls.enablePan = false;
  if (mode === 'follow') {
    state.mode = 'follow';
    if (prev !== 'follow') {
      embedFollowOrbit = null;
      ensureFollowOrbit();
    }
  } else {
    state.mode = 'orbit';
    embedFollowOrbit = null;
    if (prev === 'follow') startFixedCameraTween();
    else ensureEmbedOrbitBase();
  }
}

/** 用户在场景里操作人物（WASD / 点击场景 / 点角色 / 休息角）→ 自动切跟随并回报宿主（瞬态，不落盘） */
function embedUserInteract() {
  if (!embed.active || embedCameraMode === 'follow') return;
  embedCameraMode = 'follow';
  document.body.dataset.camera = 'follow';
  state.mode = 'follow';
  controls.enablePan = false;
  cameraTween = null;
  embedFollowOrbit = null;
  ensureFollowOrbit();
  embed.send('camera', { mode: 'follow', auto: true });
}

/** 角色走向道具并执行对应动作（不开原型面板；真实功能由宿主 Dock 调用 DSH 原生界面） */
function embedFocusProp(id, options = {}) {
  const entry = world?.byId.get(id);
  if (!entry) return;
  lastUserActionAt = clock.elapsedTime;
  const def = entry.def;
  if (def.action?.type === 'switchScene') {
    if (options.allowScene) switchScene(def.action.scene);
    return;
  }
  const stand = standFor(def);
  navWalk(stand, () => interactAt(def));
}

/** 宿主转发来的点击（背景 iframe 不接收指针）：坐标为 iframe 视口 CSS 像素 */
function embedClick(x, y) {
  if (!world || state.switching) return;
  const nx = Number(x);
  const ny = Number(y);
  if (!Number.isFinite(nx) || !Number.isFinite(ny)) return;
  lastUserActionAt = clock.elapsedTime;
  embedUserInteract();
  const w = window.innerWidth || 1;
  const h = window.innerHeight || 1;
  pointer.x = (nx / w) * 2 - 1;
  pointer.y = -(ny / h) * 2 + 1;
  if (pickCharacter()) {
    greetUser();
    return;
  }
  const hit = pickInteractable();
  if (hit) {
    embedFocusProp(hit.id);
    return;
  }
  const ground = pickGround();
  if (!ground) return;
  const b = world.bounds ?? world.def.bounds;
  if (ground.x < b.minX || ground.x > b.maxX || ground.z < b.minZ || ground.z > b.maxZ) return;
  const free = world.collision ? world.collision.nearestFree(ground.x, ground.z, { bounds: b }) : (b.constrain && !b.constrain(ground.x, ground.z) ? null : ground);
  if (!free) return;
  navWalk(free);
}

function embedKey(code, down) {
  if (!MOVE_CODES.has(code)) return;
  if (down) {
    if (world && !activeAdapter() && !embedPaused) {
      embedUserInteract();
      embedMoveKeys.add(code);
      lastUserActionAt = clock.elapsedTime;
    }
  } else {
    embedMoveKeys.delete(code);
  }
}

/** 休息：走向吊床并待一阵子（抑制空闲自动散步） */
function embedRest() {
  lastUserActionAt = clock.elapsedTime;
  embedRestUntil = clock.elapsedTime + 28;
  embedUserInteract();
  const entry = world?.byId.get('hammock');
  if (!entry) {
    character.stop();
    return;
  }
  const def = entry.def;
  const stand = standFor(def);
  navWalk(stand, () => interactAt(def));
}

function setupEmbedBridge() {
  if (!embed.active) return;
  embed.on('scene', (msg) => {
    if (typeof msg.scene === 'string' && msg.scene !== state.sceneId) void switchScene(msg.scene);
  });
  embed.on('status', (msg) => {
    if (msg.status && typeof msg.status === 'object') setStatus(msg.status);
  });
  embed.on('pause', (msg) => {
    embedPaused = !!msg.paused;
    if (embedPaused) pausedNeedRender = true;
  });
  // 宿主选择场景时段光景：'auto' / null 跟随本地时间，其余固定为 dawn/day/golden/night
  embed.on('time', (msg) => {
    const phase = msg && typeof msg.phase === 'string' && msg.phase !== 'auto' ? msg.phase : null;
    if (phase === null || Object.prototype.hasOwnProperty.call(TIME_PRESETS, phase)) setTimeOfDay(phase);
  });
  embed.on('office', (msg) => setOffice(msg.open !== false));
  embed.on('click', (msg) => embedClick(msg.x, msg.y));
  embed.on('key', (msg) => embedKey(msg.code, msg.down));
  embed.on('keys-clear', () => embedMoveKeys.clear());
  embed.on('prop', (msg) => embedFocusProp(msg.id));
  embed.on('action', (msg) => triggerAction(msg.action || msg.kind || 'wave'));
  embed.on('bubble', (msg) => sayBubble(msg.category || 'thought', msg.text || null));
  embed.on('wade', (msg) => {
    // 宿主可选：让角色直接去池塘/浅水区涉水（传 x,z 则去指定点，否则去池塘中心附近浅水）
    const target = msg && Number.isFinite(msg.x) && Number.isFinite(msg.z)
      ? { x: msg.x, z: msg.z }
      : { x: POOL.cx ?? POOL.x ?? 2.9, z: POOL.cz ?? POOL.z ?? -3.5 };
    navWalk(target);
  });
  embed.on('rest', () => embedRest());
  embed.on('reset-camera', () => resetCamera());
  embed.on('camera', (msg) => setEmbedCamera(msg.mode));
  embed.on('camera-view', (msg) => setEmbedFixedView(msg));
  embed.on('camera-orbit', (msg) => embedOrbitCamera(msg.dx, msg.dy));
  embed.on('camera-zoom', (msg) => embedOrbitZoom(msg.deltaY));
}

/* ============================================================ 手动摆放编辑（v0.9） */
// 进入：顶栏「摆放编辑」按钮 / 按 G（仅独立原型可用；嵌入 iframe 不允许编辑）。
// 操作：点击选中物件 → 拖动摆放；Q/E 旋转 5°；[ / ] 缩放 4%；方向键微调 0.05（Shift 0.25）；Alt 拖动吸附 0.1；
//       工具条可 ±15° 旋转、缩放、复位单个 / 全部、导出 JSON。
// 持久化：localStorage `whale.room.layout.v1` = { [sceneId]: { [objId]: { x, z, r, s } } }，嵌入的 DSH 背景同样生效。
// 导出 JSON 给出所有改动过的物件（position / rotation / scale / stand / activity），可贴回 scenes.js 固化为新默认。

const editBtn = document.getElementById('edit-btn');
const placeBar = document.getElementById('place-bar');
const placeNameEl = document.getElementById('place-name');
const placeExportEl = document.getElementById('place-export-box');
const placeExportText = document.getElementById('place-export-text');

const LAYOUT_KEY = 'whale.room.layout.v1';
const layoutEdit = {
  on: false,
  selected: null,
  drag: null,
  box: null,
  saved: {},
  conflict: null, // 拖动中与其它物件碰撞冲突的物件 id（选框变红、拒绝落位）
};

function loadLayoutAll() {
  try {
    const raw = localStorage.getItem(LAYOUT_KEY);
    const all = raw ? JSON.parse(raw) : {};
    return all && typeof all === 'object' ? all : {};
  } catch {
    return {};
  }
}

function saveLayoutAll(all) {
  try {
    if (!all || !Object.keys(all).length) localStorage.removeItem(LAYOUT_KEY);
    else localStorage.setItem(LAYOUT_KEY, JSON.stringify(all));
  } catch {
    /* 隐私模式 / 配额满时忽略 */
  }
}

function loadLayout(sceneId) {
  const all = loadLayoutAll();
  return all[sceneId] && typeof all[sceneId] === 'object' ? all[sceneId] : {};
}

function persistEntry(sceneId, id, data) {
  const all = loadLayoutAll();
  const sceneMap = all[sceneId] && typeof all[sceneId] === 'object' ? all[sceneId] : {};
  if (data) sceneMap[id] = data;
  else delete sceneMap[id];
  if (Object.keys(sceneMap).length) all[sceneId] = sceneMap;
  else delete all[sceneId];
  saveLayoutAll(all);
  layoutEdit.saved = all[sceneId] ? { ...all[sceneId] } : {};
}

function ensureEditBox() {
  if (layoutEdit.box) return layoutEdit.box;
  const box = new THREE.BoxHelper(new THREE.Object3D(), 0x4aa8ff);
  box.material.depthTest = false;
  box.material.transparent = true;
  box.material.opacity = 0.95;
  box.renderOrder = 20;
  box.visible = false;
  scene.add(box);
  layoutEdit.box = box;
  return box;
}

function refreshEditBox() {
  const entry = layoutEdit.selected;
  const box = ensureEditBox();
  if (!entry || !layoutEdit.on || entry.group.visible === false) {
    box.visible = false;
    return;
  }
  box.setFromObject(entry.group);
  // 拖到别的物件碰撞体上：选框变红提示（不落位，避免物件互相穿模）
  box.material.color.setHex(layoutEdit.conflict ? 0xff5d5d : 0x4aa8ff);
  box.visible = true;
}

/** 把一条布局覆盖写到物件上（data 为空 = 还原为 scenes.js 原始值）；stand / activity 跟着物件平移 */
function applyLayoutEntry(entry, data) {
  const def = entry.def;
  const o = entry.orig;
  if (!def || !o) return;
  const nx = Number.isFinite(data?.x) ? data.x : o.pos[0];
  const nz = Number.isFinite(data?.z) ? data.z : o.pos[2];
  const rot = Number.isFinite(data?.r) ? data.r : o.rot;
  const sc = Number.isFinite(data?.s) ? Math.max(0.2, Math.min(3, data.s)) : o.scale;
  const dx = nx - o.pos[0];
  const dz = nz - o.pos[2];
  def.position[0] = nx;
  def.position[2] = nz;
  entry.group.position.set(def.position[0], def.position[1], def.position[2]);
  def.rotation = rot;
  entry.group.rotation.y = rot;
  def.scale = sc;
  entry.baseScale = sc;
  if (def.group === 'office' && entry.fold < 1) applyFold(entry);
  else entry.group.scale.setScalar(sc);
  if (o.stand) def.stand = { x: o.stand.x + dx, z: o.stand.z + dz };
  if (o.activity) def.activity = { ...o.activity, x: o.activity.x + dx, z: o.activity.z + dz };
  const off = def.labelOffset ?? [0, 2.2, 0];
  entry.anchor.set(def.position[0] + off[0], def.position[1] + off[1], def.position[2] + off[2]);
}

/** 场景挂载后：记录每个物件的原始值，并套用本地保存的手动摆放 */
function initLayoutForScene() {
  layoutEdit.selected = null;
  layoutEdit.conflict = null;
  if (layoutEdit.box) layoutEdit.box.visible = false;
  if (layoutEdit.drag) layoutEdit.drag = null;
  if (!world?.objects?.length) {
    layoutEdit.saved = {};
    layoutEdit.on = false;
    document.body.dataset.editing = 'false';
    if (placeBar) placeBar.hidden = true;
    return;
  }
  const saved = loadLayout(state.sceneId);
  layoutEdit.saved = { ...saved };
  for (const entry of world.objects) {
    const d = entry.def;
    entry.orig = {
      pos: [...d.position],
      rot: d.rotation ?? 0,
      scale: d.scale ?? 1,
      stand: d.stand ? { ...d.stand } : null,
      activity: d.activity ? { ...d.activity } : null,
    };
    const s = saved[d.id];
    if (s) applyLayoutEntry(entry, s);
  }
}

function layoutDataOf(entry) {
  const def = entry.def;
  return {
    x: +def.position[0].toFixed(3),
    z: +def.position[2].toFixed(3),
    r: +(def.rotation ?? 0).toFixed(4),
    s: +(def.scale ?? 1).toFixed(3),
  };
}

function commitEntry(entry) {
  if (!entry?.orig) return;
  const o = entry.orig;
  const d = layoutDataOf(entry);
  const changed =
    Math.abs(d.x - o.pos[0]) > 1e-3 ||
    Math.abs(d.z - o.pos[2]) > 1e-3 ||
    Math.abs(d.r - o.rot) > 1e-4 ||
    Math.abs(d.s - o.scale) > 1e-3;
  persistEntry(state.sceneId, entry.def.id, changed ? d : null);
  updatePlaceBar();
}

function pickEditableEntry() {
  if (!world) return null;
  raycaster.setFromCamera(pointer, camera);
  const roots = world.objects.filter((o) => o.group.visible !== false).map((o) => o.group);
  const hits = raycaster.intersectObjects(roots, true);
  for (const hit of hits) {
    const id = hit.object.userData.interactId;
    if (id && world.byId.has(id)) return world.byId.get(id);
  }
  return null;
}

function selectEntry(entry) {
  layoutEdit.selected = entry ?? null;
  refreshEditBox();
  updatePlaceBar();
}

function updatePlaceBar() {
  if (!placeBar) return;
  const on = layoutEdit.on;
  placeBar.hidden = !on;
  if (editBtn) {
    editBtn.classList.toggle('active', on);
    editBtn.textContent = on ? '完成摆放' : '摆放编辑';
    editBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
  if (!on) return;
  const entry = layoutEdit.selected;
  const has = !!entry;
  for (const id of ['place-rot-l', 'place-rot-r', 'place-shrink', 'place-grow', 'place-reset-one']) {
    const b = document.getElementById(id);
    if (b) b.disabled = !has;
  }
  const resetAll = document.getElementById('place-reset-all');
  if (resetAll) resetAll.disabled = !Object.keys(layoutEdit.saved).length;
  const exp = document.getElementById('place-export');
  if (exp) exp.disabled = !Object.keys(layoutEdit.saved).length;
  if (!placeNameEl) return;
  if (!has) {
    placeNameEl.textContent = '点击画面中的物件选中，按住拖动即可摆放';
    return;
  }
  const d = layoutDataOf(entry);
  const deg = Math.round((d.r * 180) / Math.PI);
  placeNameEl.textContent = `${entry.def.label ?? entry.def.id} · x ${d.x.toFixed(2)} · z ${d.z.toFixed(2)} · 旋转 ${deg}° · 缩放 ${d.s.toFixed(2)}`;
}

function setLayoutEdit(on) {
  if (embed.active) return;
  const next = !!on;
  if (next && (activeAdapter() || !world?.objects?.length)) {
    showToast('这个场景不支持摆放编辑', 1600);
    return;
  }
  layoutEdit.on = next;
  layoutEdit.conflict = null;
  document.body.dataset.editing = next ? 'true' : 'false';
  selectEntry(null);
  if (next) {
    closePanel();
    clearMoveKeys();
    showToast('摆放编辑：点击物件选中 → 拖动摆放 · 空白处拖动旋转视角 · G / Esc 退出', 2800);
  } else {
    hidePlaceExport();
    showToast(Object.keys(layoutEdit.saved).length ? '摆放已保存（可再次进入并「导出 JSON」写回默认布局）' : '已退出摆放编辑', 1800);
  }
  updatePlaceBar();
}

function hidePlaceExport() {
  if (placeExportEl) placeExportEl.hidden = true;
}

/** 移动物件到 (x,z)：同步 group / anchor / stand / activity / 选框 */
function moveEntryTo(entry, x, z) {
  if (!entry?.orig) return;
  const def = entry.def;
  const o = entry.orig;
  def.position[0] = x;
  def.position[2] = z;
  entry.group.position.set(def.position[0], def.position[1], def.position[2]);
  const dx = x - o.pos[0];
  const dz = z - o.pos[2];
  if (o.stand) def.stand = { x: o.stand.x + dx, z: o.stand.z + dz };
  if (o.activity) def.activity = { ...o.activity, x: o.activity.x + dx, z: o.activity.z + dz };
  const off = def.labelOffset ?? [0, 2.2, 0];
  entry.anchor.set(def.position[0] + off[0], def.position[1] + off[1], def.position[2] + off[2]);
  refreshEditBox();
  updatePlaceBar();
}

function rotateEntry(entry, deltaRad) {
  if (!entry?.def) return;
  entry.def.rotation = (entry.def.rotation ?? 0) + deltaRad;
  entry.group.rotation.y = entry.def.rotation;
  refreshEditBox();
  commitEntry(entry);
}

function scaleEntry(entry, factor) {
  if (!entry?.def) return;
  const s = Math.max(0.2, Math.min(3, (entry.def.scale ?? 1) * factor));
  entry.def.scale = s;
  entry.baseScale = s;
  if (entry.def.group === 'office' && entry.fold < 1) applyFold(entry);
  else entry.group.scale.setScalar(s);
  refreshEditBox();
  commitEntry(entry);
}

function nudgeEntry(entry, dx, dz) {
  if (!entry?.def) return;
  moveEntryTo(entry, +(entry.def.position[0] + dx).toFixed(3), +(entry.def.position[2] + dz).toFixed(3));
  commitEntry(entry);
}

function resetEntryLayout(entry) {
  if (!entry?.orig) return;
  persistEntry(state.sceneId, entry.def.id, null);
  applyLayoutEntry(entry, null);
  refreshEditBox();
  updatePlaceBar();
}

function resetAllLayout() {
  if (!world?.objects) return;
  const all = loadLayoutAll();
  delete all[state.sceneId];
  saveLayoutAll(all);
  layoutEdit.saved = {};
  for (const entry of world.objects) {
    if (entry.orig) applyLayoutEntry(entry, null);
  }
  refreshEditBox();
  updatePlaceBar();
  showToast('已恢复 scenes.js 默认布局', 1600);
}

function buildLayoutExport() {
  const objects = [];
  for (const entry of world?.objects ?? []) {
    if (!entry.orig || !layoutEdit.saved[entry.def.id]) continue;
    const d = entry.def;
    const item = {
      id: d.id,
      position: d.position.map((v) => +v.toFixed(3)),
      rotation: +(d.rotation ?? 0).toFixed(4),
      scale: +(d.scale ?? 1).toFixed(3),
    };
    if (d.stand) item.stand = { x: +d.stand.x.toFixed(3), z: +d.stand.z.toFixed(3) };
    if (d.activity) item.activity = { ...d.activity, x: +d.activity.x.toFixed(3), z: +d.activity.z.toFixed(3) };
    objects.push(item);
  }
  return JSON.stringify({ scene: state.sceneId, objects }, null, 2);
}

function showPlaceExport() {
  if (!placeExportEl || !placeExportText) return;
  placeExportText.value = buildLayoutExport();
  placeExportEl.hidden = false;
  placeExportText.focus();
  placeExportText.select();
}

function pickPlanePoint(plane) {
  raycaster.setFromCamera(pointer, camera);
  return raycaster.ray.intersectPlane(plane, new THREE.Vector3());
}

if (editBtn) editBtn.addEventListener('click', () => setLayoutEdit(!layoutEdit.on));
document.getElementById('place-done')?.addEventListener('click', () => setLayoutEdit(false));
document.getElementById('place-rot-l')?.addEventListener('click', () => layoutEdit.selected && rotateEntry(layoutEdit.selected, Math.PI / 12));
document.getElementById('place-rot-r')?.addEventListener('click', () => layoutEdit.selected && rotateEntry(layoutEdit.selected, -Math.PI / 12));
document.getElementById('place-shrink')?.addEventListener('click', () => layoutEdit.selected && scaleEntry(layoutEdit.selected, 0.95));
document.getElementById('place-grow')?.addEventListener('click', () => layoutEdit.selected && scaleEntry(layoutEdit.selected, 1.05));
document.getElementById('place-reset-one')?.addEventListener('click', () => layoutEdit.selected && resetEntryLayout(layoutEdit.selected));
document.getElementById('place-reset-all')?.addEventListener('click', resetAllLayout);
document.getElementById('place-export')?.addEventListener('click', showPlaceExport);
document.getElementById('place-export-close')?.addEventListener('click', hidePlaceExport);
document.getElementById('place-export-copy')?.addEventListener('click', async () => {
  if (!placeExportText) return;
  try {
    await navigator.clipboard.writeText(placeExportText.value);
    showToast('已复制布局 JSON 到剪贴板', 1500);
  } catch {
    placeExportText.focus();
    placeExportText.select();
    showToast('已全选，请按 Ctrl+C 复制', 1600);
  }
});
if (placeExportEl) {
  placeExportEl.addEventListener('pointerdown', (e) => {
    if (e.target === placeExportEl) hidePlaceExport();
  });
}

let drag = null;

canvas.addEventListener('pointerdown', (e) => {
  if (layoutEdit.on && world) {
    updatePointer(e);
    const entry = pickEditableEntry();
    if (entry) {
      selectEntry(entry);
      const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -entry.group.position.y);
      const p0 = pickPlanePoint(plane);
      layoutEdit.drag = {
        entry,
        plane,
        grabX: p0 ? p0.x - entry.group.position.x : 0,
        grabZ: p0 ? p0.z - entry.group.position.z : 0,
      };
      controls.enabled = false;
      canvas.style.cursor = 'grabbing';
      e.preventDefault();
      return;
    }
    if (layoutEdit.selected) selectEntry(null);
  }
  drag = { x: e.clientX, y: e.clientY, t: performance.now(), moved: false };
  canvas.style.cursor = 'grabbing';
});

window.addEventListener('pointermove', (e) => {
  if (layoutEdit.drag) {
    updatePointer(e);
    const g = layoutEdit.drag;
    const p = pickPlanePoint(g.plane);
    if (p) {
      let nx = p.x - g.grabX;
      let nz = p.z - g.grabZ;
      if (e.altKey) {
        nx = Math.round(nx / 0.1) * 0.1;
        nz = Math.round(nz / 0.1) * 0.1;
      } else {
        nx = Math.round(nx * 100) / 100;
        nz = Math.round(nz * 100) / 100;
      }
      // 物件碰撞：拖到别的物件碰撞体上时拒绝落位（选框变红 + 提示），松手前一直停在最后合法位置
      const conflict = world.collision?.overlapsAt(g.entry, nx, nz) ?? null;
      if (conflict) {
        layoutEdit.conflict = conflict;
        refreshEditBox();
        if (placeNameEl) {
          const otherName = String(world.byId.get(conflict)?.def.label ?? conflict).split(' · ')[0];
          placeNameEl.textContent = `会和「${otherName}」重叠，换个位置`;
        }
        return;
      }
      layoutEdit.conflict = null;
      moveEntryTo(g.entry, nx, nz);
    }
    return;
  }
  if (layoutEdit.on && !drag) {
    if (e.target === canvas) {
      updatePointer(e);
      const hit = pickEditableEntry();
      setHover(null); // 先清悬停（setHover 会改 cursor），再给编辑态专属光标
      canvas.style.cursor = hit ? 'move' : 'grab';
      return;
    }
    setHover(null);
  }
  if (drag) {
    if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 5) drag.moved = true;
  }
  if (drag?.moved) {
    setHover(null);
    return;
  }
  if (e.target !== canvas) {
    if (e.target?.closest?.('.label')) return; // 鼠标移到名牌上时保持悬停
    setHover(null);
    return;
  }
  updatePointer(e);
  const companion = pickCharacter();
  const hit = companion ? null : pickInteractable();
  setHover(hit?.id ?? null);
  if (companion) character.setLookPoint(camera.position);
  if (!drag) canvas.style.cursor = (hit || companion) ? 'pointer' : 'grab';
});

window.addEventListener('pointerup', (e) => {
  if (layoutEdit.drag) {
    const entry = layoutEdit.drag.entry;
    layoutEdit.drag = null;
    layoutEdit.conflict = null;
    controls.enabled = true;
    canvas.style.cursor = 'move';
    commitEntry(entry);
    refreshEditBox();
    return;
  }
  if (!drag) return;
  const moved = drag.moved || Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 5;
  const elapsed = performance.now() - drag.t;
  drag = null;
  canvas.style.cursor = layoutEdit.on ? 'grab' : 'grab';
  if (layoutEdit.on) return; // 摆放编辑：单击不再触发人物走动 / 打开面板
  if (moved || elapsed > 500 || e.target !== canvas) return;
  updatePointer(e);
  handleClickAt();
});

/* ============================================================ 模式 */

function setMode(mode) {
  state.mode = mode;
  document.body.dataset.mode = mode;
  modeBtn.textContent = mode === 'follow' ? '模式：跟随大肥鱼' : '模式：自由环绕';
  controls.enablePan = mode === 'orbit';
  if (mode === 'follow') {
    showToast('镜头跟随大肥鱼 · 左键旋转 · 滚轮缩放');
  } else {
    showToast('自由视角 · 左键旋转 · 右键平移 · 滚轮缩放');
  }
}

modeBtn.addEventListener('click', () => setMode(state.mode === 'follow' ? 'orbit' : 'follow'));

const labelsBtn = document.getElementById('labels-btn');
function setShowLabels(show) {
  state.showLabels = show;
  document.body.dataset.labels = show ? 'on' : 'off';
  if (labelsBtn) labelsBtn.textContent = show ? '名牌：开' : '名牌：关';
}
if (labelsBtn) {
  labelsBtn.addEventListener('click', () => setShowLabels(!state.showLabels));
}
setShowLabels(false);

function resetCamera() {
  cameraTween = null;
  const def = SCENES[state.sceneId];
  if (!def || !def.camera) return;
  camera.position.set(...def.camera.position);
  controls.target.set(...def.camera.target);
  if (embed.active) {
    const base = ensureEmbedOrbitBase(true);
    if (base) embedOrbit = { theta: base.theta, phi: base.phi, radius: base.radius };
    clearEmbedViewReport();
  }
  if (state.mode === 'follow') {
    controls.target.set(character.root.position.x, .93, character.root.position.z);
  }
}

resetBtn.addEventListener('click', resetCamera);

/* ---------- WASD 人物移动（相机相对方向） ---------- */

const moveKeys = new Set();
const MOVE_CODES = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD']);

function clearMoveKeys() {
  moveKeys.clear();
  embedMoveKeys.clear();
  character.setMoveInput(0, 0);
}

function isTypingTarget(t) {
  return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
}

window.addEventListener('keydown', (e) => {
  // 正在输入框 / 文本域里打字时不触发全局快捷键
  const typing = isTypingTarget(e.target);
  // 摆放编辑模式：G 进入/退出；选中物件后用方向键 / Q E / [ ] 微调
  if (!typing && !embed.active && (e.key === 'g' || e.key === 'G') && !e.ctrlKey && !e.metaKey && !e.altKey) {
    if (state.sceneId === 'island' && !activeAdapter()) {
      setLayoutEdit(!layoutEdit.on);
      return;
    }
  }
  if (layoutEdit.on && !typing && !e.ctrlKey && !e.metaKey) {
    if (e.key === 'Escape') {
      if (layoutEdit.drag) return;
      if (layoutEdit.selected) selectEntry(null);
      else setLayoutEdit(false);
      return;
    }
    const entry = layoutEdit.selected;
    if (entry) {
      const step = e.shiftKey ? 0.25 : 0.05;
      if (e.key === 'ArrowLeft') { nudgeEntry(entry, -step, 0); e.preventDefault(); return; }
      if (e.key === 'ArrowRight') { nudgeEntry(entry, step, 0); e.preventDefault(); return; }
      if (e.key === 'ArrowUp') { nudgeEntry(entry, 0, -step); e.preventDefault(); return; }
      if (e.key === 'ArrowDown') { nudgeEntry(entry, 0, step); e.preventDefault(); return; }
      if (e.key === 'q' || e.key === 'Q') { rotateEntry(entry, Math.PI / 36); return; }
      if (e.key === 'e' || e.key === 'E') { rotateEntry(entry, -Math.PI / 36); return; }
      if (e.key === '[') { scaleEntry(entry, 0.96); return; }
      if (e.key === ']') { scaleEntry(entry, 1.04); return; }
    }
    if (MOVE_CODES.has(e.code)) return; // 摆放时不驱动人物移动
  }
  if (e.key === 'Escape') {
    if (state.panelOpen) closePanel();
    else if (state.dockExpanded) setDockExpanded(false);
    else if (!typing) setMode(state.mode === 'follow' ? 'orbit' : 'follow');
    return;
  }
  if (!typing && (e.key === 'f' || e.key === 'F')) setMode(state.mode === 'follow' ? 'orbit' : 'follow');
  if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
  if (MOVE_CODES.has(e.code) && !state.panelOpen && !layoutEdit.on && world && !activeAdapter()) {
    moveKeys.add(e.code);
    lastUserActionAt = clock.elapsedTime;
  }
});

window.addEventListener('keyup', (e) => {
  if (MOVE_CODES.has(e.code)) moveKeys.delete(e.code);
});
window.addEventListener('blur', clearMoveKeys);

const _kf = new THREE.Vector3();
const _kr = new THREE.Vector3();
const _kd = new THREE.Vector3();

/** 每帧把按住的 WASD 换算成世界 XZ 方向（W = 屏幕上方 / 远离相机，D = 屏幕右侧），交给角色驱动 */
function updateKeyboardMove() {
  if (!world || state.panelOpen || activeAdapter() || (embed.active && embedPaused)) {
    character.setMoveInput(0, 0);
    return;
  }
  const keys = embed.active ? embedMoveKeys : moveKeys;
  const fwd = (keys.has('KeyW') ? 1 : 0) - (keys.has('KeyS') ? 1 : 0);
  const strafe = (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0);
  if (!fwd && !strafe) {
    character.setMoveInput(0, 0);
    return;
  }
  camera.getWorldDirection(_kf);
  _kf.y = 0;
  if (_kf.lengthSq() < 1e-6) return;
  _kf.normalize();
  _kr.crossVectors(_kf, camera.up).normalize(); // forward × up = 屏幕右侧
  _kd.set(0, 0, 0).addScaledVector(_kf, fwd).addScaledVector(_kr, strafe);
  if (_kd.lengthSq() < 1e-6) return;
  _kd.normalize();
  character.setMoveInput(_kd.x, _kd.z);
  lastUserActionAt = clock.elapsedTime;
}

/* ============================================================ 面板（居中弹窗） */

let panel = null;

function normalizePanelResult(result) {
  if (!result) return { nodes: [], cleanup: null };
  if (Array.isArray(result)) return { nodes: result, cleanup: null };
  if (result instanceof Node) return { nodes: [result], cleanup: null };
  return { nodes: result.nodes ?? [], cleanup: result.cleanup ?? null };
}

const panelActions = {
  showToast,
  characterStop: () => character.stop(),
  statusChanged,
  openCapability: (capability, title) => openPanel({ id: capability, label: title ?? capability, capability }),
  openFile: (fileId) => {
    const file = FILE_SAMPLES.find((f) => f.id === fileId);
    openPanel({
      id: 'files',
      label: file ? `文件预览 · ${file.name}` : '文件预览',
      capability: 'file.preview',
      fileId: file?.id,
      icon: 'file.preview',
    });
  },
  newChat: () => {
    chatMessages.length = 0;
    chatMessages.push(GREETING);
    openPanel({ id: 'character', label: '大肥鱼 · 对话', capability: 'chat' });
    showToast('已开始新对话（原型）', 1400);
  },
  // 发消息后让角色挥挥手，再回一句（不阻塞输入）
  sendChat: (_text, onReply) => {
    character.wave(0.7, () => onReply?.());
  },
};

const panelContent = createPanelContent({ state, actions: panelActions, chatMessages });

panel = createPanel({
  onOpen: () => { state.panelOpen = true; },
  onClose: () => { state.panelOpen = false; },
});

// 右上角透明浮窗：时间 + 今日待办 + 日历 / 时钟 / 待办面板入口（与 state.status 实时联动）
const hud = createHud({ state, actions: panelActions });

/**
 * 打开物件对应的居中弹窗（立即打开，不等角色走过去）。
 *   · chat            → DSH 原生对话窗（侧栏会话 + 消息流 + 输入框）
 *   · file.preview    → DSH 原生文件预览（文件列表 + 文档预览页）
 *   · 其余 capability → panelContent 里的功能卡片
 */
function openPanel(def) {
  lastUserActionAt = clock.elapsedTime;
  const capability = capOf(def);

  if (capability === 'chat') {
    const view = buildChatView({ state, messages: chatMessages, actions: panelActions });
    panel.show({ title: def.label ?? '大肥鱼 · 对话', kind: 'chat', nodes: view.nodes, cleanup: view.cleanup });
    return;
  }
  if (capability === 'file.preview') {
    const view = buildFilePreviewView({
      fileId: def.fileId,
      actions: { ...panelActions, onFileChange: (id) => { panel.el.dataset.file = id; } },
    });
    panel.show({ title: def.label ?? '文件预览', kind: 'file.preview', nodes: view.nodes, cleanup: view.cleanup });
    return;
  }

  const builder = panelContent[capability];
  let result;
  if (builder) {
    result = builder(def);
  } else {
    const p = document.createElement('p');
    p.className = 'panel-note';
    p.textContent = capability
      ? `能力「${capability}」还没接上（原型只内置了演示内容）。`
      : '这个物件还没绑定能力。';
    result = [p];
  }
  const { nodes, cleanup } = normalizePanelResult(result);
  panel.show({
    title: def.label ?? '面板',
    iconHtml: dockIconHtml(def.icon ?? capability ?? 'default'),
    kind: 'panel',
    nodes,
    cleanup,
  });
}

function closePanel() {
  panel?.close();
}


/* ============================================================ 渲染循环 */

const clock = new THREE.Clock();
const _prevTarget = new THREE.Vector3();
const _desired = new THREE.Vector3();
const _delta = new THREE.Vector3();
let nextLifeAt = 12;
let lifeGraceDone = false; // 模型加载可能超过 12s：就绪后先给一段安静待机时间，再开始自主生活
let lastUserActionAt = 0;

// 当前时段、当前场景可到达的活动锚点（工位/厨房/潮汐塔/篝火/吊床…，都在活动边界内）
function eligibleActivities() {
  if (!world) return [];
  const b = world.bounds ?? world.def.bounds;
  if (!b) return [];
  const phase = timeSystemReady ? timeState.phase : null;
  const list = [];
  for (const entry of world.objects) {
    const a = entry.def.activity;
    if (!entry.group.visible || (entry.def.group === 'office' && !state.officeOpen)) continue;
    if (!a || typeof a.x !== 'number' || typeof a.z !== 'number') continue;
    if (a.x < b.minX || a.x > b.maxX || a.z < b.minZ || a.z > b.maxZ) continue;
    if (b.constrain && !b.constrain(a.x, a.z)) continue;
    if (phase && a.hours && !a.hours.includes(phase)) continue;
    list.push({ objectId: entry.def.id, ...a });
  }
  return list;
}

const ACTIVITY_ACTIONS = {
  work: 'type', cook: 'eat', fire: 'eat', rest: 'sleep', stargaze: 'think',
  read: 'think', fishing: 'think', browse: 'think', watch: 'think', touch: 'wave',
};
function setActivity(a) {
  state.activity = a ? { objectId: a.objectId, kind: a.kind } : null;
  if (a) {
    window.dispatchEvent(new CustomEvent('whale:activity', { detail: { ...state.activity } }));
    const kind = ACTIVITY_ACTIONS[a.kind];
    if (kind && state.sceneId === 'island') {
      const pos = world.byId.get(a.objectId)?.def.position;
      triggerAction(kind, {
        facePoint: pos && kind !== 'sleep' ? { x: pos[0], z: pos[2] } : null,
        duration: a.objectId === 'hammock' ? 10.5 : 4.2,
        say: Math.random() < 0.7,
        hammock: a.objectId === 'hammock' && kind === 'sleep',
      });
    }
  }
}

// 空闲时像岛民一样自己找事做：一半去活动锚点（到达后记录当前活动），一半随机散步
function tryIdleLife() {
  if (!world || state.panelOpen || state.switching || character.mode !== 'idle') return false;
  if (embed.active && clock.elapsedTime < embedRestUntil) return false;
  const cur = character.root.position;
  const activities = eligibleActivities().filter((a) => Math.hypot(a.x - cur.x, a.z - cur.z) > 1.2);
  if (activities.length && Math.random() < 0.55) {
    const a = activities[Math.floor(Math.random() * activities.length)];
    const started = navWalk({ x: a.x, z: a.z }, () => {
      if (!state.panelOpen && !state.switching && character.mode === 'idle') setActivity(a);
    });
    if (started) return true;
  }
  const spots = world.def.lifeSpots;
  if (!spots?.length) return false;
  const options = spots.filter((s) => Math.hypot(s.x - cur.x, s.z - cur.z) > 1.5);
  if (!options.length) return false;
  return navWalk(options[Math.floor(Math.random() * options.length)]);
}

function clampTarget() {
  if (!world) return;
  // 固定机位：目标点由场景默认构图 / 自定义视角决定，不能被人物活动边界裁掉
  if (embed.active && embedCameraMode === 'fixed') return;
  const b = world.bounds ?? world.def.bounds;
  // 自由环绕时放宽目标范围（场景默认构图的目标点可在活动边界之外，如小岛构图中心在海面侧）
  const padX = state.mode === 'follow' ? 0 : 6;
  const padZ = state.mode === 'follow' ? 0 : 8;
  _prevTarget.copy(controls.target);
  controls.target.x = clamp(controls.target.x, b.minX - padX, b.maxX + padX);
  controls.target.y = clamp(controls.target.y, -2, 4.6);
  controls.target.z = clamp(controls.target.z, b.minZ - padZ, b.maxZ + padZ);
  _delta.copy(controls.target).sub(_prevTarget);
  camera.position.add(_delta);
}

function resize() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  renderer.setSize(w, h, false);
  composer.setPixelRatio(renderer.getPixelRatio());
  composer.setSize(w, h);
  const aspect = w / Math.max(1, h);
  camera.aspect = aspect;
  // v0.14：宽高比自适应 —— 基准按 16:9 竖向 42°；更窄/竖屏时按「横向 FOV 不缩水」反推竖向 FOV（上限 72°）
  let fov = CAMERA_BASE_FOV;
  if (aspect < CAMERA_BASE_ASPECT) {
    const halfHTan = Math.tan(THREE.MathUtils.degToRad(CAMERA_BASE_FOV / 2)) * CAMERA_BASE_ASPECT;
    fov = THREE.MathUtils.radToDeg(2 * Math.atan(halfHTan / Math.max(aspect, 0.42)));
    fov = Math.min(CAMERA_MAX_FOV, Math.max(CAMERA_BASE_FOV, fov));
  }
  camera.fov = fov;
  camera.updateProjectionMatrix();
  pausedNeedRender = true;
}
window.addEventListener('resize', resize);

/** 相机更新：机位切换 tween / 固定机位拖拽平滑 / 跟随人物。暂停动画时也调用，保证可移动相机。 */
function stepEmbedCamera(dt) {
  if (!world) return;
  if (cameraTween) {
    cameraTween.t = Math.min(1, cameraTween.t + dt / cameraTween.dur);
    const e = cameraTween.t * cameraTween.t * (3 - 2 * cameraTween.t);
    camera.position.lerpVectors(cameraTween.fromPos, cameraTween.toPos, e);
    controls.target.lerpVectors(cameraTween.fromTarget, cameraTween.toTarget, e);
    if (cameraTween.t >= 1) cameraTween = null;
  } else if (embed.active && embedCameraMode === 'fixed' && embedOrbit) {
    // 固定机位自定义视角：平滑跟随用户拖动 / 滚轮后的期望球坐标
    _embedOrbitOffset.copy(camera.position).sub(controls.target);
    _embedOrbitSpherical.setFromVector3(_embedOrbitOffset);
    const k = 1 - Math.exp(-dt * 12);
    const dTheta = wrapAngle(embedOrbit.theta - _embedOrbitSpherical.theta);
    _embedOrbitSpherical.theta += dTheta * k;
    _embedOrbitSpherical.phi += (embedOrbit.phi - _embedOrbitSpherical.phi) * k;
    _embedOrbitSpherical.radius += (embedOrbit.radius - _embedOrbitSpherical.radius) * k;
    _embedOrbitSpherical.makeSafe();
    camera.position.setFromSpherical(_embedOrbitSpherical).add(controls.target);
    camera.lookAt(controls.target);
  } else if (state.mode === 'follow') {
    _prevTarget.copy(controls.target);
    _desired.set(character.root.position.x, .93, character.root.position.z);
    const k = 1 - Math.exp(-dt * 4.5);
    controls.target.lerp(_desired, k);
    if (embed.active && embedCameraMode === 'follow') {
      // v0.14：跟随人物时仍可拖动旋转 / 滚轮缩放（最近 1m）；相机始终围绕人物球坐标
      const fo = ensureFollowOrbit();
      _embedOrbitSpherical.set(fo.radius, fo.phi, fo.theta);
      _embedOrbitSpherical.makeSafe();
      camera.position.setFromSpherical(_embedOrbitSpherical).add(controls.target);
      camera.lookAt(controls.target);
    } else {
      _delta.copy(controls.target).sub(_prevTarget);
      camera.position.add(_delta);
    }
  }
  clampTarget();
}

/** 宿主「暂停动画」：不推进时间 / 动效 / 角色，但相机仍可拖动、缩放、切机位；相机静止时不重绘省资源 */
function renderPausedFrame(dt) {
  if (!world || activeAdapter()) return;
  stepEmbedCamera(dt);
  controls.update();
  const moved =
    camera.position.distanceToSquared(_pausedCamPos) > 1e-8 ||
    camera.quaternion.angleTo(_pausedCamQuat) > 1e-4;
  if (!moved && !pausedNeedRender) return;
  updateLabels();
  if (layoutEdit.on && layoutEdit.selected) refreshEditBox();
  composer.render();
  _pausedCamPos.copy(camera.position);
  _pausedCamQuat.copy(camera.quaternion);
  pausedNeedRender = false;
}

let lastFrameWall = performance.now();
let atlasOpen = false;
function animate() {
  requestAnimationFrame(animate);
  if (atlasOpen) { pausedResumeGuard = true; return; }
  const nowWall = performance.now();
  const wallDt = Math.min(0.05, Math.max(0, (nowWall - lastFrameWall) / 1000));
  lastFrameWall = nowWall;
  if (embed.active && embedPaused) {
    // v0.13：暂停只冻结动画画面，相机仍可移动 / 旋转 / 缩放（见 renderPausedFrame）
    pausedResumeGuard = true;
    renderPausedFrame(wallDt);
    return;
  }
  if (pausedResumeGuard) {
    // 冻结期间不让 clock.elapsedTime 前进：恢复时从暂停那一帧继续播，不跳帧
    pausedResumeGuard = false;
    clock.oldTime = performance.now();
  }
  const frameDelta = clock.getDelta();
  const dt = Math.min(0.05, frameDelta);
  const time = clock.elapsedTime;

  // 适配器场景（如玻璃海 iframe）自己驱动渲染，鲸屋引擎让位
  if (activeAdapter()) return;

  if (world) {
    updateTime(dt, time);
    // UI transitions track elapsed time even when the simulation caps its step.
    updateFolds(Math.min(.3, frameDelta));
    for (const fn of world.animatables) fn(time, dt);
    updateKeyboardMove();
    // 吊床小睡打断：开始走动 / 被挥手或其它动作替换 / 人物不在睡觉动作里，立即回站姿
    if (napState.homePos) {
      const a = character.state.action;
      const mi = character.state.moveInput;
      const hasMove = (mi && (mi.x !== 0 || mi.z !== 0)) || character.state.mode === 'walk';
      if (hasMove || (napState.active && !a) || (a && a.kind !== 'sleep')) clearNapInstant();
    }
    const liveBounds = world.bounds ?? world.def.bounds;
    const wasActing = character.mode === 'action';
    lastMoveInfo = character.update(dt, time, liveBounds);
    // 低帧率下生活动作按仿真步长播放，空闲计时从动作真正结束后开始。
    if (wasActing && character.mode === 'idle') lastUserActionAt = time;
    // 人物卡在物件碰撞体里（工位展开 / 摆放编辑把物件拖到脚边）→ 自动挪到最近的空位
    if (!napState.homePos && world.collision) {
      const cp = character.root.position;
      if (world.collision.blockedAt(cp.x, cp.z)) {
        const free = world.collision.nearestFree(cp.x, cp.z, { bounds: liveBounds });
        if (free) {
          cp.x = free.x;
          cp.z = free.z;
        }
      }
    }
    // 人物贴地：沙面 / 花架平台 / 栈桥桥面之间平滑过渡
    {
      const gb = liveBounds;
      const cp = character.root.position;
      if (gb?.ground) {
        const gy = gb.ground(cp.x, cp.z) + 0.02;
        cp.y = Math.max(gy - .012, cp.y + (gy - cp.y) * (1 - Math.exp(-dt * 14)));
      }
    }

    if (state.sceneId !== 'island' && napState.homePos) clearNapInstant();
    applyNapPose(dt, time);
    contact.visible = !!character.rig && !napState.homePos;
    const jump = character.state.action;
    contact.material.uniforms.opacity.value = jump?.kind === 'jump'
      ? .28 - .20 * Math.sin(Math.PI * Math.min(1, jump.t / jump.dur)) : .28;

    // 浅水涉水（速度倍率 + 涟漪）与头顶情绪气泡
    updateWading(dt, time);
    updateEmotionBubble(dt, time);

    // 空闲时自己散步到生活点（不控制时自由活动）
    if (!lifeGraceDone && document.body.dataset.character === 'ready') {
      lifeGraceDone = true;
      lastUserActionAt = time;
      nextLifeAt = time + 12;
    }
    if (lifeGraceDone && time > nextLifeAt) {
      nextLifeAt = time + 14 + Math.random() * 10;
      if (time - lastUserActionAt > 6) tryIdleLife();
    }

    stepEmbedCamera(dt);
  }

  controls.update();
  updateLabels();
  if (layoutEdit.on && layoutEdit.selected) refreshEditBox();
  composer.render();
}

/* ============================================================ 启动 */

resize();
if (embed.active) {
  controls.enabled = false; // 背景 iframe 不接收指针，相机完全由镜头状态机驱动
  state.mode = 'orbit';
  document.body.dataset.camera = embedCameraMode;
} else {
  setMode('follow');
}
setupEmbedBridge();
const initialSceneId = embed.active ? embed.initialScene : 'island';
mountScene(initialSceneId).then(() => {
  // 独立打开时支持 ?time=dawn|day|golden|night 预览不同时段
  try {
    const tp = new URLSearchParams(window.location.search).get('time');
    if (tp && Object.prototype.hasOwnProperty.call(TIME_PRESETS, tp)) setTimeOfDay(tp);
  } catch { /* ignore */ }
  document.body.dataset.ready = 'true';
  if (embed.active) {
    embed.send('scene', { scene: state.sceneId });
    embed.send('ready');
  }
});
animate();

// 给测试/调试用
window.__whale = {
  THREE,
  scene,
  renderer,
  state,
  camera,
  controls,
  character,
  adapters,
  activeAdapter,
  get world() { return world; },
  setMode,
  setStatus,
  setOffice,
  setDockExpanded,
  // 时间系统：本地时段 / DSH 深色主题 / 手动覆盖
  setTimeOfDay,
  getTimeState,
  timePhases: TIME_PRESETS,
  TIME_PHASE_LABELS,
  // v0.13：天气模型 / 流星 / 星空调试接口
  setWeather: (name, opts = {}) => {
    const ok = world?.weather?.setWeather(name, opts) ?? false;
    if (ok) applyTimeRuntime();
    return ok;
  },
  getWeatherState: () => world?.weather?.getInfo?.() ?? null,
  setWeatherAuto: (v) => world?.weather?.setAuto?.(v) ?? false,
  nextWeather: () => world?.weather?.nextWeather?.() ?? null,
  triggerRainbow: (seconds = 24) => {
    world?.weather?.triggerRainbow?.(seconds);
    return true;
  },
  triggerLightning: () => {
    world?.weather?.triggerLightning?.();
    return true;
  },
  weatherPresets: () => (world?.weather ? Object.fromEntries(Object.entries(world.weather.presets).map(([k, v]) => [k, v.label])) : {}),
  triggerMeteorShower: (duration = 12, count = 24, opts) => !!world?.sky?.triggerMeteorShower?.(duration, count, opts),
  triggerMeteor: (opts) => !!world?.sky?.triggerMeteor?.(opts),
  getMeteorState: () => world?.sky?.getMeteorState?.() ?? null,
  switchScene,
  tryIdleLife,
  navWalk,
  // 群岛独立评审页和原型 Dock 共享入口，宿主始终走 runtime 的原生动作。
  setAtlasOpen(open) { atlasOpen = open; clearMoveKeys(); },
  handleDockClick,
  // 生活动作 / 情绪气泡 / 浅水涉水（独立 UI、键盘、宿主消息桥与自动化测试共用）
  playAction: triggerAction,
  say: sayBubble,
  hideBubble,
  getBubbleState: () => ({
    visible: !!bubbleSprite, text: bubbleState.text, mood: bubbleState.mood, age: bubbleState.age ?? -1,
  }),
  getWadingState: () => ({ ...wadingState, ripples: activeRipples.length }),
  getNapState: () => ({
    active: napState.active, blend: +napState.blend.toFixed(3),
    root: character.root.position.toArray().map((v) => +v.toFixed(3)),
    quat: character.root.quaternion.toArray().map((v) => +v.toFixed(3)),
    hammock: napState.hammockCenter ? napState.hammockCenter.toArray().map((v) => +v.toFixed(3)) : null,
  }),
  startHammockNap,
  endHammockNap,
  nearestAnchorAction,
  // 摆放编辑碰撞：把物件挪到 (x,z) 是否与其它物件重叠（返回冲突物件 id 或 null）
  placeConflict: (id, x, z) => {
    const entry = world?.byId.get(id);
    return entry ? (world.collision?.overlapsAt(entry, x, z) ?? null) : null;
  },
  SCENES,
  // 界面 / 弹窗 / 浮窗控制（测试 & 宿主联调用）
  theme,
  panel,
  hud,
  openPanel,
  closePanel,
  openCapability: panelActions.openCapability,
  openFile: panelActions.openFile,
  setNativeTheme: (t) => theme.setHostTheme(t),
  setPanelAlpha: (v, opts) => panel.setAlpha(v, opts),
  // 嵌入模式（宿主背景 iframe）调试
  embedActive: embed.active,
  embedBridge: embed,
  embedState: () => ({
    paused: embedPaused,
    keys: [...embedMoveKeys],
    restUntil: embedRestUntil,
    camera: embedCameraMode,
    view: currentEmbedView(),
    followDistance: embedFollowOrbit ? round4(embedFollowOrbit.radius) : null,
  }),
  setEmbedCamera,
  getEmbedCameraMode: () => embedCameraMode,
  getEmbedView: () => currentEmbedView(),
  embedOrbitCamera,
  embedOrbitZoom,
  setEmbedFixedView,
  // 摆放编辑（v0.9）
  layoutEdit,
  setLayoutEdit,
  selectPlaceObject: (id) => {
    const entry = id ? world?.byId.get(id) : null;
    if (!entry) return false;
    selectEntry(entry);
    return true;
  },
  movePlaceObject: (id, x, z) => {
    const entry = world?.byId.get(id);
    if (!entry) return false;
    moveEntryTo(entry, x, z);
    commitEntry(entry);
    return true;
  },
  rotatePlaceObject: (id, rad) => {
    const entry = world?.byId.get(id);
    if (!entry) return false;
    rotateEntry(entry, rad);
    return true;
  },
  scalePlaceObject: (id, factor) => {
    const entry = world?.byId.get(id);
    if (!entry) return false;
    scaleEntry(entry, factor);
    return true;
  },
  resetPlaceObject: (id) => {
    const entry = world?.byId.get(id);
    if (!entry) return false;
    resetEntryLayout(entry);
    return true;
  },
  resetAllPlace: resetAllLayout,
  exportPlaceJson: buildLayoutExport,
  getSavedLayout: () => ({ ...layoutEdit.saved }),
};
