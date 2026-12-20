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
import { DOCK_ICONS } from './icons.js';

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
      vec3 col = c.rgb * uTint;
      col = (col - 0.5) * uContrast + 0.5;
      float l = dot(col, vec3(0.299, 0.587, 0.114));
      col = mix(vec3(l), col, uSaturation);
      float d = distance(vUv, vec2(0.5));
      float v = smoothstep(0.82, 0.32, d);
      col *= mix(1.0 - uVignette, 1.0, v);
      gl_FragColor = vec4(col, c.a);
    }
  `,
};

/* ============================================================ DOM */

const canvas = document.getElementById('scene');
const labelLayer = document.getElementById('labels');
const fadeEl = document.getElementById('fade');
const panelEl = document.getElementById('panel');
const panelTitle = document.getElementById('panel-title');
const panelBody = document.getElementById('panel-body');
const panelClose = document.getElementById('panel-close');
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

/* ============================================================ Three 基础 */

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.06;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 900);

// 后期：Bloom（只让太阳/传送门等亮部发光）→ 色调映射 → 调色/暗角
const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloomPass = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.26, 0.55, 0.9);
composer.addPass(bloomPass);
composer.addPass(new OutputPass());
composer.addPass(new ShaderPass(GradeShader));

const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.rotateSpeed = 0.85;
controls.zoomSpeed = 0.9;
controls.panSpeed = 0.9;
controls.minDistance = 3.4;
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
  },
};

let world = null;
const labelEls = new Map();
const dockEls = new Map(); // id → Dock 按钮

/* ============================================================ 场景适配器 */

// 适配器场景（独立页面 / 外部引擎）的实例，key 与 SceneDef.adapter 对应
const adapters = {};
for (const [key, create] of Object.entries(ADAPTERS)) {
  adapters[key] = create({ exit: () => exitAdapterScene() });
}

function activeAdapter() {
  const def = state.sceneId ? SCENES[state.sceneId] : null;
  return def?.adapter ? (adapters[def.adapter] ?? null) : null;
}

function exitAdapterScene() {
  if (state.switching) return;
  switchScene(state.returnSceneId ?? 'island');
}

const chatMessages = [
  { from: 'her', text: '你找我呀？' },
];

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

function buildLabels() {
  labelLayer.innerHTML = '';
  labelEls.clear();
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
  if (state.hoverId === id) return;
  state.hoverId = id;
  for (const [key, el] of labelEls) el.classList.toggle('active', key === id);
  for (const [key, el] of dockEls) el.classList.toggle('active', key === id);
  canvas.style.cursor = id ? 'pointer' : 'grab';
  const entry = id ? world?.byId.get(id) : null;
  character.setLookPoint(entry?.anchor ?? null);
}

/* ============================================================ 底部 Dock */

/** 把「物件 · 功能」拆成 Dock 里的短名（功能）+ 副标题（完整 label） */
function dockLabelParts(def) {
  const parts = (def.label ?? '').split('·').map((s) => s.trim()).filter(Boolean);
  if (def.dockName) return { name: def.dockName, sub: def.label };
  if (parts.length >= 2) return { name: parts.slice(1).join(' · '), sub: def.label };
  return { name: parts[0] ?? def.id, sub: def.label ?? '' };
}

function dockIconOf(def) {
  // 图标 key：显式 def.icon > capability > 场景传送门（'scene:sky' / 'scene:glass-water'）> 默认
  const key = def.icon ?? def.capability ?? (def.action ? `scene:${def.action.scene}` : 'default');
  return DOCK_ICONS[key] ?? DOCK_ICONS.scene ?? DOCK_ICONS.default;
}

function buildDock() {
  dockItemsEl.innerHTML = '';
  dockEls.clear();
  if (!world) return;
  let lastKind = null;
  for (const entry of world.objects) {
    const def = entry.def;
    if (!def.label) continue;
    const kind = def.capability ? 'cap' : def.action ? 'scene' : 'other';
    if (lastKind && kind !== lastKind) {
      const sep = document.createElement('span');
      sep.className = 'dock-sep';
      dockItemsEl.appendChild(sep);
    }
    lastKind = kind;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'dock-item';
    btn.dataset.id = def.id;
    btn.dataset.kind = kind;
    btn.title = def.label;
    btn.style.setProperty('--accent', def.accent ?? world.def.theme?.accent ?? '#5fe3ff');
    const { name, sub } = dockLabelParts(def);
    btn.innerHTML =
      `<span class="dock-ico">${dockIconOf(def)}</span>` +
      `<span class="dock-text"><span class="dock-name"></span><span class="dock-sub"></span></span>` +
      `<i class="dock-badge" hidden></i>`;
    btn.querySelector('.dock-name').textContent = name;
    btn.querySelector('.dock-sub').textContent = sub;
    btn.addEventListener('pointerenter', () => setHover(def.id));
    btn.addEventListener('pointerleave', () => {
      if (state.hoverId === def.id) setHover(null);
    });
    btn.addEventListener('click', () => handleDockClick(def.id));
    dockItemsEl.appendChild(btn);
    dockEls.set(def.id, btn);
  }
}

function handleDockClick(id) {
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
  const running = state.status.agents.filter((a) => a.state === 'running').length;
  state.status.busy = typeof patch.busy === 'boolean' ? patch.busy : running > 0;
  updateDockStatus();
  return state.status;
}

function setDockExpanded(expanded) {
  state.dockExpanded = !!expanded;
  dockEl.dataset.expanded = state.dockExpanded ? 'true' : 'false';
  dockToggle.textContent = state.dockExpanded ? '收起 ▾' : '展开 ▴';
  dockToggle.setAttribute('aria-expanded', String(state.dockExpanded));
  dockToggle.title = state.dockExpanded ? '把菜单收起成一排' : '把菜单展开成多排';
}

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
    state.hoverId = null;
    labelEls.clear();
    labelLayer.innerHTML = '';
    document.body.dataset.adapter = def.adapter;
    await adapter.enter();
    return;
  }

  scene.background = new THREE.Color(def.theme.background);
  scene.fog = new THREE.FogExp2(def.theme.fogColor ?? def.theme.background, def.theme.fogDensity ?? 0.015);

  world = buildScene(def, { status: state.status });
  scene.add(world.group);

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
  controls.enablePan = state.mode === 'orbit';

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
  if (def.adapter) state.returnSceneId = state.sceneId; // 记住来处，适配器的「返回」回到这里
  closePanel();
  fadeEl.classList.add('on');
  await wait(280);
  leaveScene();
  await mountScene(id);
  await wait(100);
  fadeEl.classList.remove('on');
  state.switching = false;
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
    .filter((o) => o.group.visible !== false && (o.def.label || o.def.capability || o.def.action))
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
  return raycaster.intersectObject(character.root, true).length > 0;
}

function pickGround() {
  raycaster.setFromCamera(pointer, camera);
  return raycaster.ray.intersectPlane(groundPlane, new THREE.Vector3());
}

/* ============================================================ 交互 */

/**
 * 点击物件 / Dock 菜单项。
 * 立即响应（默认）：先打开面板（或切换场景），人物再走过去挥手，不让用户等。
 * options.instant === false 时退化为旧行为（先走到再打开）。
 */
function handleObjectClick(id, options = {}) {
  const entry = world?.byId.get(id);
  if (!entry) return;
  lastUserActionAt = clock.elapsedTime;
  const def = entry.def;
  const stand = def.stand ?? { x: def.position[0], z: def.position[2] + 1.2 };
  if (options.instant === false) {
    closePanel();
    character.walkTo(stand, () => {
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
  // 面板已经开了，人物同时走过去挥个手（纯氛围，不阻塞交互）
  character.walkTo(stand, () => character.wave(0.9));
}

function handleClickAt() {
  if (!world || state.switching) return;
  lastUserActionAt = clock.elapsedTime;
  if (pickCharacter()) {
    // 点大肥鱼：面板立即打开，不等挥手动作播完
    openPanel({ id: 'character', label: '大肥鱼 · 对话', capability: 'chat', accent: world.def.theme.accent });
    character.wave(0.95);
    return;
  }
  const hit = pickInteractable();
  if (hit) {
    handleObjectClick(hit.id);
    return;
  }
  const ground = pickGround();
  if (!ground) return;
  const b = world.def.bounds;
  if (ground.x < b.minX || ground.x > b.maxX || ground.z < b.minZ || ground.z > b.maxZ) return;
  closePanel();
  character.walkTo({ x: ground.x, z: ground.z });
}

let drag = null;

canvas.addEventListener('pointerdown', (e) => {
  drag = { x: e.clientX, y: e.clientY, t: performance.now(), moved: false };
  canvas.style.cursor = 'grabbing';
});

window.addEventListener('pointermove', (e) => {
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
  const hit = pickInteractable();
  setHover(hit?.id ?? (pickCharacter() ? null : null));
  if (hit) character.setLookPoint(world?.byId.get(hit.id)?.anchor ?? null);
  else character.setLookPoint(null);
  if (!drag) canvas.style.cursor = (hit || pickCharacter()) ? 'pointer' : 'grab';
});

window.addEventListener('pointerup', (e) => {
  if (!drag) return;
  const moved = drag.moved || Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 5;
  const elapsed = performance.now() - drag.t;
  drag = null;
  canvas.style.cursor = 'grab';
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

resetBtn.addEventListener('click', () => {
  const def = SCENES[state.sceneId];
  if (!def) return;
  camera.position.set(...def.camera.position);
  controls.target.set(...def.camera.target);
  if (state.mode === 'follow') {
    controls.target.set(character.root.position.x, 1.15, character.root.position.z);
  }
});

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (state.panelOpen) closePanel();
    else setMode(state.mode === 'follow' ? 'orbit' : 'follow');
  }
  if (e.key === 'f' || e.key === 'F') setMode(state.mode === 'follow' ? 'orbit' : 'follow');
});

/* ============================================================ 面板 */

const CAPABILITY_CONTENT = {
  'room.settings': () => {
    const rows = [
      ['跟随大肥鱼', '镜头默认跟着她走'],
      ['低多边形风格', '平面着色 + 描边感'],
      ['自由视角', '按 F 或点右上角切换'],
    ];
    return rows.map(([title, sub]) => {
      const row = document.createElement('div');
      row.className = 'panel-row';
      row.innerHTML = `<div><div class="row-title"></div><div class="row-sub"></div></div>`;
      row.querySelector('.row-title').textContent = title;
      row.querySelector('.row-sub').textContent = sub;
      const sw = document.createElement('span');
      sw.className = 'switch on';
      row.appendChild(sw);
      row.onclick = () => {
        sw.classList.toggle('on');
        showToast(`${title}：${sw.classList.contains('on') ? '开' : '关'}（原型）`);
      };
      return row;
    });
  },
  'sessions.list': () => {
    const items = [
      ['重构鲸屋 3D 场景', '2 分钟前'],
      ['OrbitControls 跟随后端', '18 分钟前'],
      ['低多边形角色建模讨论', '昨天'],
      ['SDK 接入笔记', '昨天'],
      ['周报草稿', '3 天前'],
    ];
    return items.map(([title, time]) => {
      const row = document.createElement('button');
      row.className = 'panel-row clickable';
      row.innerHTML = `<div><div class="row-title"></div><div class="row-sub"></div></div>`;
      row.querySelector('.row-title').textContent = title;
      row.querySelector('.row-sub').textContent = time;
      row.onclick = () => showToast(`打开会话：${title}（原型）`);
      return row;
    });
  },
  'sessions.new': () => {
    const wrap = document.createElement('div');
    wrap.className = 'panel-form';
    const ta = document.createElement('textarea');
    ta.placeholder = '输入第一句话…';
    const btn = document.createElement('button');
    btn.className = 'primary';
    btn.textContent = '开始新会话';
    btn.onclick = () => {
      showToast('已创建新会话（原型）');
      ta.value = '';
    };
    wrap.append(ta, btn);
    return [wrap];
  },
  'plugins.list': () => {
    const items = [
      ['dsh-whale-room', '鲸屋 3D 主题 · 0.2.0'],
      ['vyra-plugin-market', '插件市场 · 0.7.7'],
      ['dsh-im', 'IM 渠道 · 6.0.1'],
      ['dsh-remotion', '视频渲染 · 0.13.3'],
    ];
    return items.map(([name, sub]) => {
      const row = document.createElement('div');
      row.className = 'panel-row';
      row.innerHTML = `<div><div class="row-title"></div><div class="row-sub"></div></div>`;
      row.querySelector('.row-title').textContent = name;
      row.querySelector('.row-sub').textContent = sub;
      return row;
    });
  },
  'plugins.market': () => {
    const wrap = document.createElement('div');
    wrap.className = 'panel-form';
    const input = document.createElement('input');
    input.placeholder = '搜索插件…';
    const list = document.createElement('div');
    list.className = 'panel-list';
    for (const [name, sub] of [['dsh-agent-teams', '多智能体协作'], ['vyra-media-desk', '媒体工作台'], ['dsh-sync', '多端同步']]) {
      const row = document.createElement('button');
      row.className = 'panel-row clickable';
      row.innerHTML = `<div><div class="row-title"></div><div class="row-sub"></div></div>`;
      row.querySelector('.row-title').textContent = name;
      row.querySelector('.row-sub').textContent = sub;
      row.onclick = () => showToast(`查看插件：${name}（原型）`);
      list.appendChild(row);
    }
    wrap.append(input, list);
    return [wrap];
  },
  'room.rest': () => {
    const wrap = document.createElement('div');
    wrap.className = 'panel-form';
    const p = document.createElement('p');
    p.className = 'panel-note';
    p.textContent = '风轻轻吹着，吊床晃晃悠悠，海浪一下一下拍着岸边。';
    const btn = document.createElement('button');
    btn.className = 'primary';
    btn.textContent = '让她休息一会儿';
    btn.onclick = () => {
      character.stop();
      showToast('她靠进吊床里晃呀晃（原型）');
    };
    wrap.append(p, btn);
    return [wrap];
  },
  'settings.open': () => {
    const items = [
      ['通用设置', '主题、语言、快捷操作'],
      ['模型与 API', '已配置 2 个提供商'],
      ['权限与安全', '沙箱：工作区可写'],
      ['开发者工具', '实验特性、日志'],
    ];
    return items.map(([title, sub]) => {
      const row = document.createElement('button');
      row.className = 'panel-row clickable';
      row.innerHTML = `<div><div class="row-title"></div><div class="row-sub"></div></div>`;
      row.querySelector('.row-title').textContent = title;
      row.querySelector('.row-sub').textContent = sub;
      row.onclick = () => showToast(`打开设置：${title}（原型）`);
      return row;
    });
  },
  'tasks.list': () => {
    const note = document.createElement('p');
    note.className = 'panel-note';
    note.textContent = '软木板上的便签——正在进行的任务与待办。';
    const items = [
      ['🔴 重构鲸屋场景', '进行中 · 子任务 2/4'],
      ['🟡 写 3D 原型需求', '待办'],
      ['🟢 更新 0.2.0 发布说明', '已完成'],
      ['🔵 整理插件市场索引', '待办'],
    ];
    const rows = items.map(([title, sub]) => {
      const row = document.createElement('button');
      row.className = 'panel-row clickable';
      row.innerHTML = `<div><div class="row-title"></div><div class="row-sub"></div></div>`;
      row.querySelector('.row-title').textContent = title;
      row.querySelector('.row-sub').textContent = sub;
      row.onclick = () => showToast(`查看任务：${title}（原型）`);
      return row;
    });
    return [note, ...rows];
  },
  'agents.list': () => {
    const note = document.createElement('p');
    note.className = 'panel-note';
    note.textContent = '潮池里的小鱼——每条对应一个子 Agent：运行中的在池里巡游，空闲的靠在池边。';
    const items = (state.status.agents ?? []).map((a) => [
      a.task ? `${a.name} · ${a.task}` : a.name,
      a.state === 'running' ? '运行中' : '空闲',
    ]);
    const rows = items.map(([title, sub]) => {
      const row = document.createElement('div');
      row.className = 'panel-row';
      row.innerHTML = `<div><div class="row-title"></div><div class="row-sub"></div></div>`;
      row.querySelector('.row-title').textContent = title;
      row.querySelector('.row-sub').textContent = sub;
      return row;
    });
    return [note, ...rows];
  },
  chat: () => {
    if (chatMessages.length === 1 && chatMessages[0].from === 'her') {
      chatMessages[0].text = '有什么需要帮忙的吗？';
    }
    const wrap = document.createElement('div');
    wrap.className = 'chat';
    const list = document.createElement('div');
    list.className = 'chat-list';
    const render = () => {
      list.innerHTML = '';
      for (const m of chatMessages) {
        const bubble = document.createElement('div');
        bubble.className = `bubble ${m.from}`;
        bubble.textContent = m.text;
        list.appendChild(bubble);
      }
      list.scrollTop = list.scrollHeight;
    };
    const form = document.createElement('form');
    form.className = 'chat-form';
    const input = document.createElement('input');
    input.placeholder = '和大肥鱼说点什么…';
    const btn = document.createElement('button');
    btn.type = 'submit';
    btn.textContent = '发送';
    form.append(input, btn);
    form.onsubmit = (e) => {
      e.preventDefault();
      const text = input.value.trim();
      if (!text) return;
      chatMessages.push({ from: 'me', text });
      input.value = '';
      render();
      character.wave(0.7, () => {
        chatMessages.push({ from: 'her', text: '好呀，交给我吧～（原型回复）' });
        render();
      });
    };
    wrap.append(list, form);
    render();
    return [wrap];
  },
};

function openPanel(def) {
  state.panelOpen = true;
  document.body.dataset.panel = 'open';
  panelTitle.textContent = def.label ?? '面板';
  panelBody.innerHTML = '';
  const builder = CAPABILITY_CONTENT[def.capability];
  const nodes = builder ? builder(def) : (() => {
    const p = document.createElement('p');
    p.className = 'panel-note';
    p.textContent = def.capability
      ? `能力「${def.capability}」还没接上（原型只内置了演示内容）。`
      : '这个物件还没绑定能力。';
    return [p];
  })();
  for (const n of nodes) panelBody.appendChild(n);
  panelEl.hidden = false;
  requestAnimationFrame(() => panelEl.classList.add('open'));
}

function closePanel() {
  if (!state.panelOpen && panelEl.hidden) return;
  state.panelOpen = false;
  document.body.dataset.panel = 'closed';
  panelEl.classList.remove('open');
  panelEl.hidden = true;
}

panelClose.addEventListener('click', closePanel);

/* ============================================================ 渲染循环 */

const clock = new THREE.Clock();
const _prevTarget = new THREE.Vector3();
const _desired = new THREE.Vector3();
const _delta = new THREE.Vector3();
let nextLifeAt = 12;
let lastUserActionAt = 0;

// 空闲时随机挑一个生活点散步
function tryIdleLife() {
  if (!world || state.panelOpen || state.switching || character.mode !== 'idle') return false;
  const spots = world.def.lifeSpots;
  if (!spots?.length) return false;
  const cur = character.root.position;
  const options = spots.filter((s) => Math.hypot(s.x - cur.x, s.z - cur.z) > 1.5);
  if (!options.length) return false;
  character.walkTo(options[Math.floor(Math.random() * options.length)]);
  return true;
}

function clampTarget() {
  if (!world) return;
  const b = world.def.bounds;
  _prevTarget.copy(controls.target);
  controls.target.x = clamp(controls.target.x, b.minX, b.maxX);
  controls.target.y = clamp(controls.target.y, 0.3, 3.4);
  controls.target.z = clamp(controls.target.z, b.minZ, b.maxZ);
  _delta.copy(controls.target).sub(_prevTarget);
  camera.position.add(_delta);
}

function resize() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  renderer.setSize(w, h, false);
  composer.setPixelRatio(renderer.getPixelRatio());
  composer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);

function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(0.05, clock.getDelta());
  const time = clock.elapsedTime;

  // 适配器场景（如玻璃海 iframe）自己驱动渲染，鲸屋引擎让位
  if (activeAdapter()) return;

  if (world) {
    updateFolds(dt);
    for (const fn of world.animatables) fn(time);
    character.update(dt, time, world.def.bounds);

    // 空闲时自己散步到生活点（不控制时自由活动）
    if (time > nextLifeAt) {
      nextLifeAt = time + 14 + Math.random() * 10;
      if (time - lastUserActionAt > 6) tryIdleLife();
    }

    if (state.mode === 'follow') {
      _prevTarget.copy(controls.target);
      _desired.set(character.root.position.x, 1.15, character.root.position.z);
      const k = 1 - Math.exp(-dt * 4.5);
      controls.target.lerp(_desired, k);
      _delta.copy(controls.target).sub(_prevTarget);
      camera.position.add(_delta);
    }
    clampTarget();
  }

  controls.update();
  updateLabels();
  composer.render();
}

/* ============================================================ 启动 */

resize();
setMode('follow');
mountScene('island');
document.body.dataset.ready = 'true';
animate();

// 给测试/调试用
window.__whale = {
  THREE,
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
  switchScene,
  tryIdleLife,
  SCENES,
};
