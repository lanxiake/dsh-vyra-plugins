/**
 * 晴海小岛 · 天气画面特效（v0.13）
 *
 * 天气模型的「看得见」部分（数值状态在 weather.js）：
 *   · rain     世界坐标雨幕 LineSegments（按风倾斜，铺满岛周海面与沙滩，不跟着相机走）
 *   · splashes 雨滴落在海面 / 泻湖 / 沙滩上的小涟漪圈
 *   · rainbow  雨后 / 手动触发的半透明彩虹拱（着色器逐段着色，红在外紫在内）
 *   · mist     海雾天气的低空雾团
 *   · petals   风大时随风飘过小岛的落花 / 叶片
 *   · tornado  海上龙卷（水龙卷漏斗 + 旋转碎屑 + 底部浪沫）
 * 天空阴云 / 闪电曝光 / 海面浪高由 atmosphere、main、ocean 分别处理。
 */

import * as THREE from 'three';
import { ISLAND, POOL, heightAt, islandDist, poolDist } from './terrain.js';
import { islandWind } from './wind.js';

const TAU = Math.PI * 2;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const clamp01 = (v) => clamp(v, 0, 1);
const smoothstep = (a, b, v) => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const fract = (v) => v - Math.floor(v);

function makeRand(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/* ------------------------------------------------------------ 贴图 */

function makeSoftPuffTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d');
  const r = makeRand(771);
  // 多个柔边径向团叠成一条横向雾团
  for (let i = 0; i < 18; i++) {
    const x = 20 + r() * 88;
    const y = 64 + (r() - 0.5) * 34;
    const rad = 22 + r() * 30;
    const g = ctx.createRadialGradient(x, y, rad * 0.05, x, y, rad);
    g.addColorStop(0, `rgba(255,255,255,${0.1 + r() * 0.1})`);
    g.addColorStop(0.5, `rgba(255,255,255,${0.04 + r() * 0.05})`);
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, rad, 0, TAU);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makePetalTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(16, 16, 1, 16, 16, 15);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.55, 'rgba(255,255,255,0.9)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.save();
  ctx.translate(16, 16);
  ctx.rotate(-0.6);
  ctx.scale(1, 0.52);
  ctx.beginPath();
  ctx.arc(0, 0, 11, 0, TAU);
  ctx.fill();
  ctx.restore();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/* ------------------------------------------------------------ 雨幕 */

function makeRain() {
  const COUNT = 1800;
  const positions = new Float32Array(COUNT * 2 * 3);
  const ends = new Float32Array(COUNT * 2);
  const rnds = new Float32Array(COUNT * 2);
  const r = makeRand(2024);
  for (let i = 0; i < COUNT; i++) {
    const x = r();
    const y = r();
    const z = r();
    const sp = 0.72 + r() * 0.56;
    for (let k = 0; k < 2; k++) {
      positions[(i * 2 + k) * 3] = x;
      positions[(i * 2 + k) * 3 + 1] = y;
      positions[(i * 2 + k) * 3 + 2] = z;
      ends[i * 2 + k] = k;
      rnds[i * 2 + k] = sp;
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('aEnd', new THREE.BufferAttribute(ends, 1));
  geo.setAttribute('aRnd', new THREE.BufferAttribute(rnds, 1));
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(9, 8, 8), 120);
  const uniforms = {
    uTime: { value: 0 },
    uOpacity: { value: 0 },
    uLen: { value: 0.7 },
    uSpeed: { value: 24 },
    uWind: { value: new THREE.Vector2() },
    uNight: { value: 0 },
    uFlash: { value: 0 },
    uColDay: { value: new THREE.Color(0xd2e4f4) },
    uColNight: { value: new THREE.Color(0x8ea7cf) },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    fog: false,
    toneMapped: false,
    vertexShader: /* glsl */ `
      attribute float aEnd;
      attribute float aRnd;
      uniform float uTime, uLen, uSpeed;
      uniform vec2 uWind;
      varying float vA;
      void main() {
        vec3 p = position;
        // 世界坐标雨幕：固定铺在岛周 70×88m 的盒子里，不随相机移动
        vec3 c;
        c.x = -26.0 + p.x * 70.0;
        c.z = -36.0 + p.z * 88.0;
        float y01 = fract(p.y - uTime * uSpeed * aRnd / 24.0);
        c.y = -0.4 + y01 * 24.0;
        // 风把雨丝吹斜（越高越偏向上风处，落下时扫过）
        c.x += uWind.x * (1.0 - y01) * 2.8;
        c.z += uWind.y * (1.0 - y01) * 2.8;
        vec3 vel = normalize(vec3(uWind.x * 0.55 + 0.001, -1.0, uWind.y * 0.55));
        c -= vel * uLen * aEnd * (0.55 + aRnd * 0.8);
        vec4 mv = viewMatrix * modelMatrix * vec4(c, 1.0);
        gl_Position = projectionMatrix * mv;
        float dist = length(mv.xyz);
        vA = smoothstep(0.6, 2.4, dist) * (1.0 - smoothstep(52.0, 86.0, dist)) * (0.42 + 0.58 * aRnd);
        vA *= smoothstep(0.0, 0.045, y01) * smoothstep(1.0, 0.93, y01);
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform vec3 uColDay, uColNight;
      uniform float uOpacity, uNight, uFlash;
      varying float vA;
      void main() {
        if (vA < 0.004) discard;
        vec3 col = mix(uColDay, uColNight, uNight);
        col = mix(col, vec3(0.86, 0.92, 1.0), clamp(uFlash, 0.0, 1.0) * 0.7);
        gl_FragColor = vec4(col, vA * uOpacity);
      }
    `,
  });
  const rain = new THREE.LineSegments(geo, mat);
  rain.frustumCulled = false;
  rain.renderOrder = 8;
  rain.visible = false;
  rain.userData.noCast = true;
  rain.userData.noReceive = true;
  return { rain, uniforms };
}

/* ------------------------------------------------------------ 雨滴涟漪 */

function makeSplashes() {
  const group = new THREE.Group();
  const geo = new THREE.RingGeometry(0.42, 0.58, 12);
  geo.rotateX(-Math.PI / 2);
  const r = makeRand(8841);
  const items = [];
  const pushSpot = (x, z, y) => {
    const mat = new THREE.MeshBasicMaterial({
      color: 0xe6f5ff,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    mesh.scale.setScalar(0.3);
    mesh.visible = false;
    mesh.userData.noCast = true;
    mesh.userData.noReceive = true;
    mesh.renderOrder = 3;
    group.add(mesh);
    items.push({ mesh, period: 0.72 + r() * 0.75, phase: r() * 9 });
  };
  // 远海 / 近岸海面
  let tries = 0;
  let nSea = 0;
  while (nSea < 16 && tries++ < 200) {
    const x = ISLAND.cx + (r() * 2 - 1) * 36;
    const z = ISLAND.cz + (r() * 2 - 1) * 38;
    if (islandDist(x, z) < 1.1) continue;
    pushSpot(x, z, ISLAND.waterY + 0.035);
    nSea++;
  }
  // 泻湖水面
  for (let i = 0; i < 7; i++) {
    const a = r() * TAU;
    const rad = 0.55 + r() * 0.55;
    const x = POOL.x + Math.cos(a) * POOL.rx * rad;
    const z = POOL.z + Math.sin(a) * POOL.rz * rad;
    pushSpot(x, z, POOL.waterY + 0.03);
  }
  // 沙滩 / 岛上地面
  tries = 0;
  let nLand = 0;
  while (nLand < 10 && tries++ < 200) {
    const x = 0 + r() * 27;
    const z = 7 + r() * 31;
    if (islandDist(x, z) > 0.96) continue;
    if (poolDist(x, z) < 1.05) continue;
    const h = heightAt(x, z);
    if (h < 0.12) continue;
    pushSpot(x, z, h + 0.035);
    nLand++;
  }
  group.visible = false;
  return { group, items };
}

/* ------------------------------------------------------------ 彩虹 */

function makeRainbow() {
  const R0 = 37.5;
  const R1 = 41.2;
  const geo = new THREE.RingGeometry(R0, R1, 96, 1, 0, Math.PI);
  const pos = geo.attributes.position;
  const aT = new Float32Array(pos.count);
  for (let i = 0; i < pos.count; i++) {
    const rad = Math.hypot(pos.getX(i), pos.getY(i));
    aT[i] = clamp01((rad - R0) / (R1 - R0));
  }
  geo.setAttribute('aT', new THREE.BufferAttribute(aT, 1));
  const mat = new THREE.ShaderMaterial({
    uniforms: { uOpacity: { value: 0 } },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
    toneMapped: false,
    vertexShader: /* glsl */ `
      attribute float aT;
      varying float vT;
      void main() {
        vT = aT;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform float uOpacity;
      varying float vT;
      vec3 band(float t, float p, vec3 a, vec3 b) { return mix(a, b, smoothstep(p - 0.085, p + 0.085, t)); }
      void main() {
        // aT: 0 内圈（紫）→ 1 外圈（红）
        vec3 col = vec3(0.46, 0.34, 0.88);
        col = band(vT, 0.14, col, vec3(0.28, 0.48, 0.96));
        col = band(vT, 0.30, col, vec3(0.25, 0.80, 0.88));
        col = band(vT, 0.48, col, vec3(0.44, 0.86, 0.52));
        col = band(vT, 0.65, col, vec3(0.98, 0.91, 0.38));
        col = band(vT, 0.80, col, vec3(0.98, 0.62, 0.27));
        col = band(vT, 0.93, col, vec3(0.94, 0.32, 0.34));
        float edge = smoothstep(0.0, 0.12, vT) * smoothstep(1.0, 0.86, vT);
        float a = edge * (0.66 + 0.2 * sin(vT * 9.0)) * uOpacity;
        gl_FragColor = vec4(col, a);
      }
    `,
  });
  const mesh = new THREE.Mesh(geo, mat);
  // 拱顶略高于远处海平线：相机默认机位下从岛后海面升起
  mesh.position.set(5, -23.5, -88);
  mesh.renderOrder = -6;
  mesh.visible = false;
  mesh.frustumCulled = false;
  mesh.userData.noCast = true;
  mesh.userData.noReceive = true;
  return { mesh, mat };
}

/* ------------------------------------------------------------ 海雾 */

function makeMist() {
  const group = new THREE.Group();
  const tex = makeSoftPuffTexture();
  const defs = [
    { x: -26, y: 4.6, z: -30, sx: 68, sy: 16, speed: 0.4, base: 0.44 },
    { x: 4, y: 3.4, z: -22, sx: 76, sy: 15, speed: 0.3, base: 0.4 },
    { x: 34, y: 5.2, z: -34, sx: 70, sy: 18, speed: 0.36, base: 0.42 },
    { x: -12, y: 2.8, z: -8, sx: 52, sy: 10, speed: 0.46, base: 0.32 },
    { x: 24, y: 2.6, z: -6, sx: 48, sy: 9, speed: 0.42, base: 0.3 },
  ];
  const sprites = [];
  for (let i = 0; i < defs.length; i++) {
    const d = defs[i];
    const mat = new THREE.SpriteMaterial({
      map: tex,
      color: 0xeaf3f7,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      fog: false,
      toneMapped: false,
    });
    const sp = new THREE.Sprite(mat);
    sp.position.set(d.x, d.y, d.z);
    sp.scale.set(d.sx, d.sy, 1);
    sp.renderOrder = 3;
    sp.visible = false;
    sp.userData = { ...d, phase: i * 1.7 };
    group.add(sp);
    sprites.push(sp);
  }
  return { group, sprites };
}

/* ------------------------------------------------------------ 落花 / 叶片 */

function makePetals() {
  const COUNT = 34;
  const pos = new Float32Array(COUNT * 3);
  const col = new Float32Array(COUNT * 3);
  const palette = [0xffd9e2, 0xfff1c9, 0xbfe3a8, 0xf6c7b4, 0xd9e8ff];
  const r = makeRand(6031);
  for (let i = 0; i < COUNT; i++) {
    const c = new THREE.Color(palette[Math.floor(r() * palette.length)]);
    col[i * 3] = c.r;
    col[i * 3 + 1] = c.g;
    col[i * 3 + 2] = c.b;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(8, 4, 12), 60);
  const mat = new THREE.PointsMaterial({
    map: makePetalTexture(),
    size: 0.34,
    vertexColors: true,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    alphaTest: 0.02,
    sizeAttenuation: true,
    fog: true,
    toneMapped: true,
  });
  const pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false;
  pts.visible = false;
  pts.userData.noCast = true;
  pts.userData.noReceive = true;
  const seeds = [];
  for (let i = 0; i < COUNT; i++) {
    seeds.push({ phase: r(), z: r(), h: r(), sway: 0.6 + r() * 1.1, spd: 0.75 + r() * 0.5 });
  }
  return { points: pts, geo, mat, seeds };
}

/* ------------------------------------------------------------ 海上龙卷 */

function makeTornado() {
  const group = new THREE.Group();
  const H = 24;
  const geo = new THREE.CylinderGeometry(6.2, 0.55, H, 30, 14, true);
  geo.translate(0, H / 2, 0);
  const uniforms = { uTime: { value: 0 }, uFade: { value: 0 }, uLight: { value: 1 } };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
    toneMapped: false,
    vertexShader: /* glsl */ `
      uniform float uTime;
      varying vec2 vUv;
      varying float vH;
      void main() {
        vUv = uv;
        vH = position.y / ${H.toFixed(1)};
        vec3 p = position;
        p.x += sin(position.y * 0.17 + uTime * 0.62) * (0.55 + position.y * 0.055);
        p.z += cos(position.y * 0.14 + uTime * 0.52) * (0.45 + position.y * 0.05);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      varying vec2 vUv;
      varying float vH;
      uniform float uTime, uFade, uLight;
      float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
      float vn(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x), mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), f.x), f.y);
      }
      float fb(vec2 p) {
        float v = 0.0, a = 0.5;
        for (int i = 0; i < 4; i++) { v += a * vn(p); p = p * 2.03 + vec2(7.1, 3.3); a *= 0.5; }
        return v;
      }
      void main() {
        float u = vUv.x, v = vUv.y;
        float n = fb(vec2(u * 5.0 + v * 2.4 - uTime * 2.6, v * 7.0 - uTime * 1.4));
        float n2 = fb(vec2(u * 11.0 - v * 3.0 - uTime * 4.0, v * 12.0 - uTime * 2.0));
        float a = smoothstep(0.32, 0.72, n * 0.72 + n2 * 0.34) * (0.62 + 0.38 * v) * uFade;
        a *= smoothstep(0.0, 0.05, v) * smoothstep(1.0, 0.86, v);
        vec3 col = mix(vec3(0.30, 0.35, 0.43), vec3(0.66, 0.72, 0.80), clamp(n * (0.5 + v), 0.0, 1.0)) * uLight;
        gl_FragColor = vec4(col, a * 0.92);
      }
    `,
  });
  const cone = new THREE.Mesh(geo, mat);
  cone.renderOrder = 4;
  cone.frustumCulled = false;
  group.add(cone);

  // 旋转碎屑（被卷起的树叶 / 水沫）
  const D = 24;
  const dGeo = new THREE.BoxGeometry(0.22, 0.16, 0.26);
  const dMat = new THREE.MeshBasicMaterial({ color: 0x5f6d78, transparent: true, opacity: 0.85, fog: false, toneMapped: false });
  const debris = new THREE.InstancedMesh(dGeo, dMat, D);
  debris.frustumCulled = false;
  group.add(debris);
  const dSeeds = [];
  const r = makeRand(441);
  for (let i = 0; i < D; i++) dSeeds.push({ a: r() * TAU, y: r() * 20, spd: 1.6 + r() * 2.2, s: 0.6 + r() * 1.1, ph: r() * 9 });

  // 底部浪沫
  const sprayMat = new THREE.SpriteMaterial({
    map: makeSoftPuffTexture(),
    color: 0xdfeef5,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    fog: false,
    toneMapped: false,
  });
  const spray = new THREE.Sprite(sprayMat);
  spray.position.set(0, 0.5, 0);
  spray.scale.set(15, 4.2, 1);
  group.add(spray);

  group.position.set(-16, ISLAND.waterY, -33);
  group.visible = false;
  group.userData.noCast = true;
  group.userData.noReceive = true;

  const _p = new THREE.Vector3();
  const _q = new THREE.Quaternion();
  const _e = new THREE.Euler();
  const _s = new THREE.Vector3();
  const _m = new THREE.Matrix4();

  return { group, cone, debris, debrisMat: dMat, debrisSeeds: dSeeds, spray, sprayMat, uniforms, _p, _q, _e, _s, _m, H };
}

/* ------------------------------------------------------------ 主入口 */

export function createWeatherFx(kit, wind = islandWind) {
  const group = new THREE.Group();
  const rainFx = makeRain();
  group.add(rainFx.rain);
  const splashes = makeSplashes();
  group.add(splashes.group);
  const rainbow = makeRainbow();
  group.add(rainbow.mesh);
  const mist = makeMist();
  group.add(mist.group);
  const petals = makePetals();
  group.add(petals.points);
  const tornado = makeTornado();
  group.add(tornado.group);

  let night = 0;
  let phase = 'day';
  let wx = {
    cover: 0.44, wind: 0.56, waves: 0.98, rain: 0, gray: 0.04, fogMul: 1, lightning: 0, dark: 0,
    flash: 0, rainbow: 0, tornado: 0,
  };
  const tmpCol = new THREE.Color();
  const mistDay = new THREE.Color(0xedf4f7);
  const mistNight = new THREE.Color(0x7389a8);
  const mistStorm = new THREE.Color(0x9aa6b0);

  const setTime = (state = {}) => {
    if (typeof state.night === 'number') night = clamp01(state.night);
    if (typeof state.phase === 'string') phase = state.phase;
  };

  const setWeather = (next) => {
    if (!next) return;
    wx = next;
  };

  const animate = (t) => {
    const w = wind.sample(t);
    const n = clamp01(night);
    const rainAmt = clamp01(wx.rain || 0);
    const flash = clamp01(wx.flash || 0);
    const fogMul = wx.fogMul || 1;
    const gray = clamp01(wx.gray || 0);

    /* 雨幕 */
    const rainOn = rainAmt > 0.03;
    rainFx.rain.visible = rainOn;
    if (rainOn) {
      const u = rainFx.uniforms;
      u.uTime.value = t;
      u.uOpacity.value = (0.26 + rainAmt * 0.4) * (1 - n * 0.22);
      u.uLen.value = 0.62 + w.speed * 0.95;
      u.uSpeed.value = 21 + w.speed * 9;
      u.uWind.value.set(w.x * 2.6, w.z * 2.6);
      u.uNight.value = n;
      u.uFlash.value = flash;
    }

    /* 雨滴涟漪 */
    const splashOn = rainAmt > 0.05;
    splashes.group.visible = splashOn;
    if (splashOn) {
      for (const it of splashes.items) {
        const ph = fract(t / it.period + it.phase);
        it.mesh.visible = true;
        const s = 0.35 + ph * 1.9;
        it.mesh.scale.setScalar(s);
        it.mesh.material.opacity = Math.sin(ph * Math.PI) * rainAmt * 0.55 * (1 - n * 0.45);
      }
    }

    /* 彩虹 */
    const rainbowAmt = clamp01(wx.rainbow || 0);
    // 夜里彻底隐去（月光下肉眼几乎看不见彩虹），只在白天/黄昏出现
    const rbVis = rainbowAmt * Math.max(0, 1 - n * 1.06) * (1 - rainAmt * 0.55);
    rainbow.mesh.visible = rbVis > 0.015;
    if (rainbow.mesh.visible) {
      rainbow.mat.uniforms.uOpacity.value = rbVis * (0.82 + 0.08 * Math.sin(t * 0.6));
      // 微微呼吸缩放，看起来像水汽在流动
      const s = 1 + Math.sin(t * 0.22) * 0.006;
      rainbow.mesh.scale.set(s, s, 1);
    }

    /* 海雾 */
    const fogAmt = smoothstep(1.9, 4.1, fogMul);
    mist.group.visible = fogAmt > 0.02;
    if (mist.group.visible) {
      const col = tmpCol.copy(mistDay).lerp(mistNight, n).lerp(mistStorm, gray * 0.5);
      for (const sp of mist.sprites) {
        const u = sp.userData;
        sp.material.color.copy(col);
        sp.material.opacity = fogAmt * u.base * (0.86 + 0.14 * Math.sin(t * 0.17 + u.phase));
        const span = 140;
        let x = u.x + t * u.speed * (0.5 + w.speed);
        x = ((((x + 70) % span) + span) % span) - 70;
        sp.position.x = x;
        sp.position.y = u.y + Math.sin(t * 0.21 + u.phase) * 0.35;
      }
    }

    /* 落花 / 叶片：风大才有，夜里 / 雨里隐去；v0.13 调高风速门槛，微风天只偶尔飘几片 */
    const petalVis = clamp01((w.speed - 0.5) / 0.42) * (1 - n * 0.9) * (1 - rainAmt * 0.75) * (1 - gray * 0.45);
    petals.points.visible = petalVis > 0.04;
    if (petals.points.visible) {
      const arr = petals.geo.attributes.position.array;
      const rate = 0.04 + 0.115 * Math.min(1.2, w.speed);
      for (let i = 0; i < petals.seeds.length; i++) {
        const s = petals.seeds[i];
        const u = fract(s.phase + t * rate * s.spd);
        const sway = Math.sin(t * (1.7 + s.sway) + s.phase * 11) * s.sway;
        arr[i * 3] = -24 + u * 60 + sway * 1.1;
        arr[i * 3 + 1] = 1.0 + s.h * 4.6 + Math.sin(t * 2.3 + s.phase * 7) * 0.55 + Math.sin(u * Math.PI) * 0.9;
        arr[i * 3 + 2] = 2 + s.z * 30 + Math.cos(t * 1.4 + s.phase * 5) * 1.2;
      }
      petals.geo.attributes.position.needsUpdate = true;
      petals.mat.opacity = petalVis * 0.78;
    }

    /* 海上龙卷 */
    const torAmt = clamp01(wx.tornado || 0);
    tornado.group.visible = torAmt > 0.02;
    if (tornado.group.visible) {
      const g = tornado.group;
      g.position.x = -16 + Math.sin(t * 0.17) * 2.6;
      g.position.z = -33 + Math.cos(t * 0.13) * 2.2;
      const k = 0.45 + torAmt * 0.65;
      g.scale.set(0.55 + torAmt * 0.55, 0.35 + torAmt * 0.72, 0.55 + torAmt * 0.55);
      tornado.uniforms.uTime.value = t;
      tornado.uniforms.uFade.value = torAmt;
      tornado.uniforms.uLight.value = 0.66 - n * 0.34 + flash * 0.9 + gray * 0.08;
      tornado.sprayMat.opacity = torAmt * 0.55;
      tornado.spray.scale.set(15 + Math.sin(t * 2.1) * 1.4, 4.2, 1);
      const dm = tornado.debris;
      for (let i = 0; i < tornado.debrisSeeds.length; i++) {
        const p = tornado.debrisSeeds[i];
        const y = fract(p.y / 20 + t * p.spd * 0.028) * 20;
        const rad = 0.55 + y * 0.27;
        const a = p.a + t * p.spd * 1.4;
        tornado._e.set(t * p.spd * 1.7 + p.ph, a, p.ph);
        tornado._q.setFromEuler(tornado._e);
        tornado._p.set(Math.cos(a) * rad, y, Math.sin(a) * rad);
        tornado._s.setScalar(p.s * (0.35 + torAmt * 0.75));
        tornado._m.compose(tornado._p, tornado._q, tornado._s);
        dm.setMatrixAt(i, tornado._m);
      }
      dm.instanceMatrix.needsUpdate = true;
    }
  };

  return {
    group,
    animate,
    setTime,
    setWeather,
    parts: { rain: rainFx.rain, splashes, rainbow, mist, petals, tornado },
  };
}