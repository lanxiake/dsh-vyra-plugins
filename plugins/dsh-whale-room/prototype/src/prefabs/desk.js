/**
 * 工作台区域 prefab：桌子、笔记本、台灯、小木盒。
 *
 * 调色：def.palette === 'beach' 时用浅色白桦木（晴海小岛用），默认暖棕木色。
 * 状态具现化：
 *   · 笔记本屏幕是一块 canvas 贴图：运行中滚动彩色代码行 + 自发光呼吸；空闲时变暗停住
 *   · 桌上小风扇：运行中转动，空闲停转
 *   · 台灯：运行中全亮（带暖光光晕），全空闲时暗下来
 */

import * as THREE from 'three';
import { part } from './kit.js';
import { instantiateIslandModel } from './island/assets.js';

/* ------------------------------------------------------------ 木色主题 */

const WOOD = {
  default: { top: 0xc68d5c, apron: 0xa9774f, leg: 0x9c6b43, drawer: 0xd2a273, knob: 0xd9a441 },
  beach: { top: 0xe9d4b0, apron: 0xd9c09a, leg: 0xcdb38c, drawer: 0xefe0c4, knob: 0xd9b46a },
};

/* ------------------------------------------------------------ 笔记本屏幕（canvas 滚动代码） */

const CODE_LINES = 40;

function makeCodeTexture() {
  const cv = document.createElement('canvas');
  cv.width = 128;
  cv.height = 80;
  const ctx = cv.getContext('2d');
  // 预生成每一行的缩进 / 长度 / 颜色
  const lines = [];
  const palette = ['#7fdcff', '#a7f3c9', '#ffd98a', '#ff9fb2', '#c5b3ff', '#e8f4ff'];
  for (let i = 0; i < CODE_LINES; i++) {
    lines.push({
      indent: Math.floor(Math.abs(Math.sin(i * 2.3)) * 3),
      len: 0.28 + Math.abs(Math.sin(i * 1.7 + 0.6)) * 0.55,
      color: palette[i % palette.length],
      bullet: i % 7 === 0,
    });
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;

  const draw = (scroll, busy) => {
    // 深色 IDE 背景
    ctx.fillStyle = '#132132';
    ctx.fillRect(0, 0, 128, 80);
    // 顶部标题栏
    ctx.fillStyle = '#1d3147';
    ctx.fillRect(0, 0, 128, 11);
    for (let i = 0; i < 3; i++) {
      ctx.fillStyle = ['#ff6b6b', '#ffd166', '#56d364'][i];
      ctx.beginPath();
      ctx.arc(7 + i * 7, 5.5, 2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = '#8fb6d6';
    ctx.font = '6px monospace';
    ctx.fillText(busy ? 'dsh-agent.js — running' : 'dsh-agent.js — idle', 30, 7.6);
    // 代码行：从 scroll 开始往上滚
    const lineH = 7.4;
    const first = Math.floor(scroll);
    const frac = scroll - first;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 11, 128, 69);
    ctx.clip();
    for (let k = 0; k < 11; k++) {
      const ln = lines[(first + k) % CODE_LINES];
      const y = 11 + (k - frac) * lineH + 6.5;
      const x0 = 6 + ln.indent * 8;
      // 行号
      ctx.fillStyle = 'rgba(140,170,200,0.45)';
      ctx.font = '4.5px monospace';
      ctx.fillText(String(((first + k) % CODE_LINES) + 1).padStart(2, '0'), 1.2, y);
      // 代码条
      ctx.fillStyle = ln.color;
      ctx.globalAlpha = busy ? 0.95 : 0.5;
      ctx.fillRect(x0, y - 3.4, ln.len * 96, 3.2);
      if (ln.bullet) {
        ctx.fillStyle = '#ffd166';
        ctx.fillRect(x0 - 4, y - 2.8, 2.2, 2.2);
      }
      ctx.globalAlpha = 1;
    }
    ctx.restore();
    // 运行中：底部状态条 + 光标闪烁
    if (busy) {
      const blink = Math.sin(scroll * 9) > 0;
      ctx.fillStyle = '#9ef0c0';
      ctx.fillRect(6, 70, 26, 3);
      ctx.fillStyle = '#ffd166';
      ctx.fillRect(36, 70, 14, 3);
      if (blink) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(54, 69, 3, 5);
      }
    }
    tex.needsUpdate = true;
  };
  draw(0, true);
  return { tex, draw };
}

/* ------------------------------------------------------------ 桌子 */

export function desk(def, kit, ctx = {}) {
  const g = new THREE.Group();
  const status = ctx.status ?? {};
  const P = def?.palette === 'beach' ? WOOD.beach : WOOD.default;
  const top = kit.mat(P.top);
  const leg = kit.mat(P.leg);

  part(g, new THREE.BoxGeometry(3.4, 0.16, 1.5), top, [0, 0.78, 0]);
  part(g, new THREE.BoxGeometry(3.0, 0.12, 1.2), kit.mat(P.apron), [0, 0.66, 0]);
  for (const x of [-1.52, 1.52]) {
    for (const z of [-0.58, 0.58]) part(g, new THREE.BoxGeometry(0.15, 0.7, 0.15), leg, [x, 0.35, z]);
  }

  // 抽屉 + 把手
  part(g, new THREE.BoxGeometry(0.95, 0.32, 0.08), kit.mat(P.drawer), [-0.8, 0.5, 0.42]);
  part(g, new THREE.SphereGeometry(0.055, 8, 6), kit.mat(P.knob), [-0.8, 0.5, 0.48]);

  // 笔记本电脑
  const shell = kit.mat(def?.palette === 'beach' ? 0xe9e6df : 0xd9d2c6);
  part(g, new THREE.BoxGeometry(0.95, 0.05, 0.62), shell, [-0.55, 0.885, 0.12]);
  part(g, new THREE.BoxGeometry(0.82, 0.012, 0.34), kit.mat(0x9b9387), [-0.55, 0.915, 0.17]);
  const lid = new THREE.Group();
  lid.position.set(-0.55, 0.9, -0.17);
  lid.rotation.x = -0.24;
  part(lid, new THREE.BoxGeometry(0.95, 0.62, 0.05), shell, [0, 0.31, 0]);
  // 屏幕：canvas 滚动代码贴图 + 自发光亮度跟随「运行中」状态（status.busy）
  const code = makeCodeTexture();
  const screenMat = new THREE.MeshStandardMaterial({
    map: code.tex,
    emissiveMap: code.tex,
    emissive: 0xffffff,
    emissiveIntensity: 0.9,
    roughness: 0.35,
    metalness: 0,
  });
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.86, 0.53), screenMat);
  screen.position.set(0, 0.31, 0.032);
  lid.add(screen);
  g.add(lid);

  // 茶杯 + 蒸汽
  part(g, new THREE.CylinderGeometry(0.1, 0.085, 0.22, 10), kit.mat(0xf7efe0), [1.15, 0.97, 0.28]);
  part(g, new THREE.TorusGeometry(0.07, 0.02, 6, 12), kit.mat(0xf7efe0), [1.25, 0.98, 0.28], [0, 0, Math.PI / 2]);
  const steam = [];
  for (let i = 0; i < 3; i++) {
    const s = part(g, new THREE.SphereGeometry(0.04, 6, 5), kit.flat(0xffffff, { transparent: true, opacity: 0.32 }), [1.15, 1.16, 0.28]);
    s.userData.phase = i / 3;
    steam.push(s);
  }

  // 笔筒 + 笔
  part(g, new THREE.CylinderGeometry(0.1, 0.09, 0.22, 8), kit.mat(0xd97a5a), [0.55, 0.97, -0.42]);
  for (const [dx, dz, c] of [[-0.03, 0.02, 0xf2b441], [0.04, -0.02, 0x8fae7e], [0, 0.04, 0x6e93b8]]) {
    part(g, new THREE.BoxGeometry(0.03, 0.24, 0.03), kit.mat(c), [0.55 + dx, 1.15, -0.42 + dz], [0.12, 0, dx * 4]);
  }

  // 桌面小盆栽
  const plant = new THREE.Group();
  plant.position.set(1.5, 0.86, -0.42);
  part(plant, new THREE.CylinderGeometry(0.11, 0.08, 0.16, 8), kit.mat(0xd97a5a), [0, 0.08, 0]);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + 0.4;
    part(plant, new THREE.ConeGeometry(0.07, 0.28, 5), kit.mat(0x8fae7e), [Math.cos(a) * 0.07, 0.26, Math.sin(a) * 0.07], [Math.sin(a) * 0.5, 0, -Math.cos(a) * 0.5]);
  }
  part(plant, new THREE.SphereGeometry(0.08, 6, 5), kit.mat(0x7c9e6c), [0, 0.25, 0]);
  g.add(plant);

  // 桌面小风扇：运行中转动，空闲停转
  const fan = new THREE.Group();
  fan.position.set(1.05, 0.86, -0.32);
  const fanBody = kit.mat(0xf3efe6);
  const fanBlue = kit.mat(0x7fc8e8);
  part(fan, new THREE.CylinderGeometry(0.13, 0.15, 0.05, 10), fanBody, [0, 0.025, 0]);
  part(fan, new THREE.CylinderGeometry(0.03, 0.035, 0.22, 6), fanBody, [0, 0.15, 0]);
  const fanHead = new THREE.Group();
  fanHead.position.set(0, 0.33, 0.02);
  part(fanHead, new THREE.TorusGeometry(0.15, 0.022, 6, 16), fanBlue, [0, 0, 0]);
  part(fanHead, new THREE.CylinderGeometry(0.05, 0.05, 0.05, 8), fanBody, [0, 0, -0.03], [Math.PI / 2, 0, 0]);
  const blades = new THREE.Group();
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    part(blades, new THREE.BoxGeometry(0.055, 0.12, 0.012), fanBlue, [Math.sin(a) * 0.075, Math.cos(a) * 0.075, 0], [0.3, 0, -a]);
  }
  fanHead.add(blades);
  fan.add(fanHead);
  g.add(fan);

  let screenGlow = 0.9;
  let fanSpin = 0;
  let codeScroll = 0;
  let codeTimer = 0;
  let prevT = 0;
  g.userData.animate = (t) => {
    const dt = Math.min(0.05, Math.max(0, t - prevT));
    prevT = t;
    for (const s of steam) {
      const p = ((t * 0.22 + s.userData.phase) % 1);
      s.position.y = 1.12 + p * 0.5;
      s.position.x = 1.15 + Math.sin(t * 1.6 + s.userData.phase * 9) * 0.035;
      const sc = 0.6 + p * 1.1;
      s.scale.setScalar(sc);
    }
    plant.rotation.z = Math.sin(t * 0.8) * 0.03;
    // 运行中：屏幕亮着微微呼吸、代码滚动、风扇转；空闲：屏幕暗下来、停住
    const idle = status.busy === false;
    const target = idle ? 0.18 : 0.62;
    screenGlow += (target - screenGlow) * 0.06;
    screenMat.emissiveIntensity = screenGlow + Math.sin(t * 2.6) * (idle ? 0.01 : 0.05);
    g.userData.screenGlow = screenGlow; // 供调试 / 测试读取

    if (!idle) codeScroll = (codeScroll + dt * 1.6) % CODE_LINES;
    codeTimer += dt;
    if (codeTimer > 0.09) {
      codeTimer = 0;
      code.draw(codeScroll, !idle);
    }
    const fanTarget = idle ? 0 : 14;
    fanSpin += (fanTarget - fanSpin) * Math.min(1, dt * 3);
    blades.rotation.z += fanSpin * dt;
    g.userData.fanSpin = fanSpin;
  };

  return g;
}

/* ------------------------------------------------------------ 笔记本（摊开的纸本） */

export function notebook(_def, kit) {
  const g = new THREE.Group();
  g.rotation.y = 0.14;
  // 封面
  part(g, new THREE.BoxGeometry(0.68, 0.025, 0.46), kit.mat(0xd97a5a), [0, 0.013, 0]);
  // 摊开的纸页
  part(g, new THREE.BoxGeometry(0.3, 0.03, 0.4), kit.mat(0xfffaf0), [-0.165, 0.032, 0]);
  part(g, new THREE.BoxGeometry(0.3, 0.03, 0.4), kit.mat(0xfffaf0), [0.165, 0.032, 0]);
  // 纸上的横线
  for (let i = 0; i < 4; i++) {
    part(g, new THREE.BoxGeometry(0.2, 0.006, 0.012), kit.mat(0xc9b79c), [0.165, 0.05, -0.12 + i * 0.075]);
  }
  // 铅笔
  part(g, new THREE.CylinderGeometry(0.022, 0.022, 0.42, 6), kit.mat(0xf2b441), [0.22, 0.075, 0.18], [0, 0.5, Math.PI / 2]);
  part(g, new THREE.ConeGeometry(0.024, 0.07, 6), kit.mat(0xe8d3b0), [0.45, 0.075, 0.07], [0, 0.5, -Math.PI / 2]);
  return g;
}

/* ------------------------------------------------------------ 台灯 */

function makeLightGlowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d');
  const grad = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,228,168,0.95)');
  grad.addColorStop(0.4, 'rgba(255,206,128,0.45)');
  grad.addColorStop(1, 'rgba(255,196,110,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function lamp(_def, kit, ctx = {}) {
  const g = new THREE.Group();
  const status = ctx.status ?? {};
  // v0.10：灯体来自 lamp.glb（Lamp_Body），这里叠加灯泡呼吸 / 暖光光晕 / 点光
  const lampModel = instantiateIslandModel('lamp');
  if (lampModel) {
    g.add(lampModel);
    let bulbMat = null;
    lampModel.traverse((c) => {
      if (!c.isMesh) return;
      const ms = Array.isArray(c.material) ? c.material : [c.material];
      for (const m of ms) if (m && m.name === 'Lamp_Bulb') bulbMat = m;
    });
    // 暖光光晕（Sprite，随亮度缩放）
    const glow = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: makeLightGlowTexture(),
        transparent: true,
        opacity: 0.6,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    glow.position.set(0.2, 0.5, 0.05);
    glow.scale.set(1.5, 1.5, 1);
    g.add(glow);
    const light = new THREE.PointLight(0xffb35c, 7, 9, 2);
    light.position.set(0.2, 0.45, 0);
    g.add(light);

    let boost = 1;
    g.userData.animate = (t) => {
      const k = 1 + Math.sin(t * 2.2) * 0.03;
      // 有 Agent 在跑：台灯全亮；全空闲：暗下来
      const target = status.busy === false ? 0.28 : 1;
      boost += (target - boost) * 0.06;
      light.intensity = 4.5 * k * boost;
      if (bulbMat) bulbMat.emissiveIntensity = (0.75 + boost * 1.0) * (0.96 + Math.sin(t * 2.2) * 0.04);
      glow.material.opacity = 0.14 + boost * 0.3;
      glow.scale.setScalar((0.5 + boost * 0.42) * (0.97 + Math.sin(t * 2.2) * 0.03));
      g.userData.lampBoost = boost; // 供调试 / 测试读取
    };
    return g;
  }
  const brass = kit.mat(0xc9933f);
  part(g, new THREE.CylinderGeometry(0.17, 0.19, 0.06, 12), brass, [0, 0.03, 0]);
  part(g, new THREE.CylinderGeometry(0.035, 0.04, 0.56, 6), brass, [0.06, 0.33, 0], [0, 0, -0.22]);
  part(g, new THREE.CylinderGeometry(0.05, 0.05, 0.1, 6), brass, [0.12, 0.6, 0], [0, 0, Math.PI / 2]);
  // 灯罩
  part(g, new THREE.CylinderGeometry(0.15, 0.3, 0.28, 8), kit.mat(0xf2b441), [0.2, 0.6, 0]);
  part(g, new THREE.CylinderGeometry(0.12, 0.26, 0.04, 8), kit.mat(0xfff0c8), [0.2, 0.455, 0]);
  // 灯泡
  const bulb = part(g, new THREE.SphereGeometry(0.09, 10, 8), kit.glow(0xffd28a, 1.7), [0.2, 0.5, 0]);
  // 暖光光晕（Sprite，随亮度缩放）
  const glow = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: makeLightGlowTexture(),
      transparent: true,
      opacity: 0.6,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  );
  glow.position.set(0.2, 0.5, 0.05);
  glow.scale.set(1.5, 1.5, 1);
  g.add(glow);
  // 点光
  const light = new THREE.PointLight(0xffb35c, 7, 9, 2);
  light.position.set(0.2, 0.45, 0);
  g.add(light);

  let boost = 1;
  g.userData.animate = (t) => {
    const k = 1 + Math.sin(t * 2.2) * 0.03;
    // 有 Agent 在跑：台灯全亮；全空闲：暗下来
    const target = status.busy === false ? 0.28 : 1;
    boost += (target - boost) * 0.06;
    light.intensity = 4.5 * k * boost;
    bulb.scale.setScalar((0.96 + Math.sin(t * 2.2) * 0.04) * (0.8 + boost * 0.2));
    glow.material.opacity = 0.14 + boost * 0.3;
    glow.scale.setScalar((0.5 + boost * 0.42) * (0.97 + Math.sin(t * 2.2) * 0.03));
    g.userData.lampBoost = boost; // 供调试 / 测试读取
  };
  return g;
}

/* ------------------------------------------------------------ 工具箱（红色金属工具箱，v6） */

export function toolbox(_def, kit) {
  const g = new THREE.Group();
  const toolboxModel = instantiateIslandModel('toolbox');
  if (toolboxModel) {
    g.add(toolboxModel);
    return g;
  }
  const red = kit.mat(0xd9483b, { roughness: 0.45, metalness: 0.25 });
  const redDark = kit.mat(0xb93a30, { roughness: 0.5, metalness: 0.25 });
  const dark = kit.mat(0x3a3f47, { roughness: 0.6, metalness: 0.3 });
  const metal = kit.mat(0xc9d1d9, { roughness: 0.35, metalness: 0.6 });
  // 箱体 + 箱盖
  part(g, new THREE.BoxGeometry(0.66, 0.24, 0.32), red, [0, 0.12, 0]);
  part(g, new THREE.BoxGeometry(0.68, 0.1, 0.34), redDark, [0, 0.29, 0]);
  // 提手
  part(g, new THREE.BoxGeometry(0.3, 0.035, 0.05), dark, [0, 0.4, 0]);
  for (const x of [-0.13, 0.13]) part(g, new THREE.BoxGeometry(0.035, 0.07, 0.05), dark, [x, 0.365, 0]);
  // 锁扣
  for (const x of [-0.2, 0.2]) part(g, new THREE.BoxGeometry(0.07, 0.1, 0.02), metal, [x, 0.235, 0.172]);
  return g;
}