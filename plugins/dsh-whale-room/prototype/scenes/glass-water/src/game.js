/* ============================================================================
   GLASS WATER — Captain Chonk  ·  a Material Study
   Everything below is procedural: geometry, shaders, textures, sound.
   ========================================================================== */
(function () {
'use strict';
const T = window.THREE;
if (!T) { document.getElementById('loading').textContent = 'Three.js 没能加载。'; return; }

// ------------------------------------------------------------------ helpers
const PI = Math.PI, TAU = Math.PI * 2;
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const damp = (a, b, l, dt) => b + (a - b) * Math.exp(-l * dt);
const easeOutCubic = t => 1 - Math.pow(1 - clamp(t, 0, 1), 3);
const easeOutBack = (t, s) => { t = clamp(t, 0, 1); const u = t - 1; return 1 + (s + 1) * u * u * u + s * u * u; };
const easeInOut = t => { t = clamp(t, 0, 1); return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; };
function hash2(x, y) { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123; return s - Math.floor(s); }
function rngFrom(seed) { let s = (seed >>> 0) || 1; return () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function noise2(x, y) { const ix = Math.floor(x), iy = Math.floor(y); let fx = x - ix, fy = y - iy; fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy); const a = hash2(ix, iy), b = hash2(ix + 1, iy), c = hash2(ix, iy + 1), d = hash2(ix + 1, iy + 1); return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy; }
function fbm2(x, y) { let v = 0, a = 0.5, f = 1; for (let i = 0; i < 4; i++) { v += a * noise2(x * f, y * f); f *= 2.03; a *= 0.5; } return v; }
const REDUCED = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const _c1 = new T.Color(), _c2 = new T.Color(), _c3 = new T.Color();
const _v1 = new T.Vector3(), _v2 = new T.Vector3(), _v3 = new T.Vector3();
const _q = new T.Quaternion(), _e = new T.Euler(), _p = new T.Vector3(), _s = new T.Vector3(), _m = new T.Matrix4();
const _white = new T.Color(0xffffff);

// ------------------------------------------------------------------ renderer
const canvas = document.getElementById('c');
let renderer;
try {
  renderer = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
} catch (err) {
  document.getElementById('loading').textContent = '这个浏览器打不开 WebGL——这片海展不开。';
  return;
}
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight, false);
renderer.outputEncoding = T.LinearEncoding;
renderer.toneMapping = T.NoToneMapping;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = T.PCFSoftShadowMap;

const scene = new T.Scene();
scene.fog = new T.FogExp2(0xd6ecec, 0.0013);
const camera = new T.PerspectiveCamera(42, window.innerWidth / window.innerHeight, 0.25, 6000);
camera.position.set(-12, 14, -24);

// lights
const hemi = new T.HemisphereLight(0xbcd9ff, 0xbfae94, 0.85);
scene.add(hemi);
const sun = new T.DirectionalLight(0xfff0d8, 1.15);
sun.castShadow = true;
sun.shadow.mapSize.set(REDUCED ? 2048 : 4096, REDUCED ? 2048 : 4096);
sun.shadow.camera.left = -54; sun.shadow.camera.right = 54;
sun.shadow.camera.top = 54; sun.shadow.camera.bottom = -54;
sun.shadow.camera.near = 20; sun.shadow.camera.far = 420;
sun.shadow.bias = -0.00035;
sun.shadow.normalBias = 0.04;
scene.add(sun); scene.add(sun.target);

// ------------------------------------------------------------------ global state
const DAY_LEN = 260;                 // seconds for a full day at 1x
const S = {
  phase: 'title',                    // title → play
  paused: false,
  now: 0, worldTime: 0,
  time: 0.34, timeFlow: 1, fastTime: false,
  day: 0, season: 0,
  introT: 0, started: false,
  night: 0, dayBright: 1,
  rainbow: 0, rainbowT: 0,
  hudOn: true,
  autoDrift: !REDUCED,
  timeLock: false,                   // hold the sun still at the chosen hour
  shipSpeed: 2.25,                   // player-set sail speed (units/s)
  fly: false, flyAmt: 0,             // flight mode: lift the ship above the waves
};
const SEASONS = ['春', '夏', '秋', '冬'];
const SEASON_TINTS = [0xd9f0b4, 0xffffff, 0xffbe7a, 0xd2e4ee];

// ------------------------------------------------------------------ waves (shared JS + GLSL)
const WAVES = [
  { dx: 0.92, dz: 0.38, amp: 0.34, len: 30.0, spd: 0.90 },
  { dx: 0.55, dz: -0.84, amp: 0.21, len: 17.0, spd: 1.05 },
  { dx: -0.42, dz: 0.91, amp: 0.12, len: 10.0, spd: 1.25 },
  { dx: 0.97, dz: 0.24, amp: 0.070, len: 6.0, spd: 1.55 },
  { dx: -0.70, dz: -0.70, amp: 0.045, len: 3.6, spd: 1.9 },
  { dx: 0.30, dz: 0.95, amp: 0.030, len: 2.3, spd: 2.2 },
];
WAVES.forEach((w, i) => {
  const d = Math.hypot(w.dx, w.dz); w.dx /= d; w.dz /= d;
  w.k = TAU / w.len;
  w.w = Math.sqrt(9.8 * w.k) * w.spd * 0.62 + 0.35;
  w.ph = i * 1.37 + 0.4;
});
function waveHeight(x, z, t) {
  let h = 0;
  for (let i = 0; i < WAVES.length; i++) { const w = WAVES[i]; h += w.amp * Math.sin((w.dx * x + w.dz * z) * w.k - t * w.w + w.ph); }
  return h;
}
const f4 = v => { let s = v.toFixed(5); if (s.indexOf('.') < 0) s += '.0'; return s; };
const WAVE_GLSL = WAVES.map(w =>
  `  { float ph = (dot(vec2(${f4(w.dx)},${f4(w.dz)}), p) * ${f4(w.k)} - t * ${f4(w.w)} + ${f4(w.ph)}); h += ${f4(w.amp)} * sin(ph); g += vec2(${f4(w.dx)},${f4(w.dz)}) * (${f4(w.amp * w.k)} * cos(ph)); }`
).join('\n');

// ------------------------------------------------------------------ sky
const skyU = {
  uSunDir: { value: new T.Vector3(0, 1, 0) }, uMoonDir: { value: new T.Vector3(0, 1, 0) },
  uZenith: { value: new T.Color(0x1a6adc) }, uHorizon: { value: new T.Color(0x9ad6ef) }, uBand: { value: new T.Color(0x5ea9ec) }, uGround: { value: new T.Color(0xbcd8d4) },
  uSunCol: { value: new T.Color(0xfff6e6) }, uCloudLit: { value: new T.Color(0xffffff) }, uCloudShade: { value: new T.Color(0xb3c8dc) },
  uTime: { value: 0 }, uCover: { value: 0.32 }, uStars: { value: 0 }, uFlash: { value: 0 }, uFlashDir: { value: new T.Vector3(1, 0.3, 0) },
  uMoonAmt: { value: 0 }, uSunGlow: { value: 1 }, uWind: { value: new T.Vector2(1, 0.3) }, uRainbow: { value: 0 },
};
const skyMat = new T.ShaderMaterial({
  uniforms: skyU, side: T.BackSide, depthWrite: false, depthTest: false, fog: false,
  vertexShader: `
    varying vec3 vDir;
    void main(){
      vDir = normalize(position);
      vec4 mv = viewMatrix * modelMatrix * vec4(position, 1.0);
      gl_Position = projectionMatrix * mv;
    }`,
  fragmentShader: `
    precision highp float;
    varying vec3 vDir;
    uniform vec3 uSunDir, uMoonDir, uZenith, uHorizon, uBand, uGround, uSunCol, uCloudLit, uCloudShade, uFlashDir;
    uniform float uTime, uCover, uStars, uFlash, uMoonAmt, uSunGlow, uRainbow;
    uniform vec2 uWind;
    float hash21(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p+45.32); return fract(p.x*p.y); }
    float vnoise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
      float a=hash21(i), b=hash21(i+vec2(1.0,0.0)), c=hash21(i+vec2(0.0,1.0)), d=hash21(i+vec2(1.0,1.0));
      return mix(mix(a,b,f.x), mix(c,d,f.x), f.y); }
    float fbm(vec2 p){ float v=0.0, a=0.5; for(int i=0;i<5;i++){ v+=a*vnoise(p); p=p*2.03+vec2(17.3,9.1); a*=0.5; } return v; }
    float fbm3(vec2 p){ float v=0.0, a=0.5; for(int i=0;i<3;i++){ v+=a*vnoise(p); p=p*2.03+vec2(17.3,9.1); a*=0.5; } return v * 1.107; }
    float fbm2o(vec2 p){ float v=0.0, a=0.5; for(int i=0;i<2;i++){ v+=a*vnoise(p); p=p*2.03+vec2(17.3,9.1); a*=0.5; } return v * 1.292; }
    void main(){
      vec3 d = normalize(vDir);
      float y = d.y;
      float hY = clamp(y, 0.0, 1.0);
      vec3 col = mix(uHorizon, uBand, smoothstep(0.0, 0.21, hY));
      col = mix(col, uZenith, smoothstep(0.05, 0.74, hY));
      vec2 sh = normalize(vec2(uSunDir.x, uSunDir.z) + vec2(1e-4));
      float az = dot(normalize(vec3(d.x, 0.0001, d.z)), vec3(sh.x, 0.0, sh.y));
      float sunSide = pow(clamp(az * 0.5 + 0.55, 0.0, 1.0), 2.6);
      float lowSun = 1.0 - smoothstep(0.10, 0.52, uSunDir.y);
      col += uSunCol * sunSide * (1.0 - smoothstep(0.0, 0.42, abs(y))) * 0.10 * uSunGlow;
      col = mix(col, uGround, smoothstep(0.0, -0.10, y));
      // stars
      if (uStars > 0.001 && y > 0.0) {
        vec2 sp = d.xz / (d.y + 0.32) * 84.0;
        vec2 cell = floor(sp); vec2 f = fract(sp) - 0.5;
        float r = hash21(cell);
        float star = step(0.982, r) * smoothstep(0.30, 0.02, length(f));
        float tw = 0.62 + 0.38 * sin(uTime * 2.6 + r * 100.0);
        col += vec3(0.88, 0.93, 1.0) * star * tw * uStars * smoothstep(0.02, 0.22, y) * 1.5;
      }
      // moon
      vec3 mn = normalize(uMoonDir);
      float md = dot(d, mn);
      float moon = smoothstep(0.99935, 0.99968, md);
      float halo = pow(clamp(md, 0.0, 1.0), 170.0) * 0.32 + pow(clamp(md, 0.0, 1.0), 14.0) * 0.09;
      col = mix(col, vec3(0.94, 0.96, 1.0), moon * uMoonAmt);
      col += vec3(0.55, 0.68, 1.0) * halo * uMoonAmt;
      // sun
      vec3 sn = normalize(uSunDir);
      float sd = dot(d, sn);
      float sun = smoothstep(0.99928, 0.99964, sd);
      float sc = clamp(sd, 0.0, 1.0);
      float sglow = pow(sc, 420.0) * 0.95 + pow(sc, 46.0) * 0.36 + pow(sc, 10.0) * 0.15 + pow(sc, 2.6) * 0.055;
      col += uSunCol * (sun * 3.1 + sglow) * uSunGlow;
      // low-sun horizon belt: a wide warm bloom hugging the horizon on the sun's side
      col += uSunCol * sunSide * pow(1.0 - clamp(abs(y) * 2.4, 0.0, 1.0), 3.0) * 0.26 * uSunGlow * lowSun;
      // clouds: sculpted cumulus — crisp billowed contours, bright sunlit crowns, shaded blue-grey bellies
      if (y > 0.0) {
        float tt = uTime * 0.012;
        vec2 wuv = uWind * 0.55;
        vec2 p = d.xz * (0.60 / (y * 0.50 + 0.26)) + vec2(0.74, -0.52) * y + wuv * tt * 1.8;
        // marine clouds spread horizontally: stretch the dome projection along one axis
        p = vec2(p.x * 0.82, p.y * 1.34);
        vec2 warp = (vec2(fbm2o(p * 0.48 + vec2(1.7, 9.2)), fbm2o(p * 0.48 + vec2(8.3, 2.8))) - 0.5) * 0.36;
        vec2 pw = p + warp;
        vec2 drift = wuv * tt * 2.2;
        // large cluster masses (5 octaves) + crisp small billows (5 octaves)
        float mass = fbm3(pw * 0.86 + vec2(3.1, 7.7)) * 0.72 + fbm2o(pw * 1.45 + vec2(11.3, 4.6)) * 0.28;
        float d1 = fbm3(pw * 3.0 + drift + vec2(5.9, 1.3));
        float d2 = fbm2o(pw * 6.6 - drift * 1.4 + vec2(2.4, 9.7));
        float puff = d1 * 0.64 + d2 * 0.36;
        float thr = 0.705 - uCover * 0.47;
        float e = mass - thr + (puff - 0.50) * 0.44;
        float ero = smoothstep(-0.008, 0.038, e);
        float core = smoothstep(0.0, 0.11, e);
        // cheap low-frequency probes: sun-side mass and the mass straight "above" this point on the dome
        float loHere = fbm3(pw * 0.86 + vec2(3.1, 7.7));
        vec2 sunStep = normalize(uSunDir.xz + vec2(1e-3)) * 0.17;
        float loSun = fbm3((pw + sunStep) * 0.86 + vec2(3.1, 7.7));
        float yUp = y + 0.11;
        vec2 pUp = d.xz * (0.60 / (yUp * 0.50 + 0.26)) + vec2(0.74, -0.52) * yUp + wuv * tt * 1.8;
        pUp = vec2(pUp.x * 0.82, pUp.y * 1.34);
        float loUp = fbm3((pUp + warp) * 0.86 + vec2(3.1, 7.7));
        float sunFace = clamp((loHere - loSun) * 11.0, -1.0, 1.0);
        float belly = clamp((loUp - loHere) * 12.0, 0.0, 1.0);
        // shading: crowns catch the sun, undersides fall into cool shadow, billows ripple the surface
        float lit = 0.58 + sunFace * 0.46 + (puff - 0.50) * 0.86 * (1.0 - belly * 0.55) - belly * (0.28 + 0.38 * core);
        lit = clamp(lit + core * (1.0 - belly) * 0.10, 0.0, 1.0);
        vec3 ccol = mix(uCloudShade, uCloudLit, lit);
        // warm silver lining on thin sun-facing fringes & between billows
        float rim = core * (1.0 - core) * 4.0;
        float edgeGlow = ((1.0 - core) * ero * 0.46 + rim * 0.22) * pow(clamp(sd, 0.0, 1.0), 2.5) * uSunGlow;
        ccol = mix(ccol, uSunCol, clamp(edgeGlow, 0.0, 0.55));
        // forward scatter: cloud banks between viewer and sun glow soft and warm
        ccol += uSunCol * pow(clamp(sd, 0.0, 1.0), 5.0) * (1.0 - core * 0.55) * 0.22 * uSunGlow;
        float mask = ero * smoothstep(0.0, 0.055, y) * (1.0 - (1.0 - smoothstep(0.03, 0.24, y)) * 0.30);
        // high cirrus streaks (drawn behind the cumulus)
        float cir = fbm(vec2(d.x * 3.4 + d.z * 1.5, d.z * 0.9 - d.x * 0.4) * (1.0 / (y + 0.38)) + wuv * tt * 3.0 + 21.0);
        float cirM = smoothstep(0.58, 0.86, cir) * smoothstep(0.05, 0.30, y) * (1.0 - uCover * 0.78) * 0.34;
        col = mix(col, uCloudLit, cirM);
        // marine stratocumulus: long, flat cloud streets hugging the horizon
        float streetN = fbm(vec2(p.x * 0.52, p.y * 2.15) + drift * 0.55 + vec2(40.0, 12.0));
        float lowBand = smoothstep(0.32, 0.10, y) * smoothstep(0.005, 0.05, y);
        float street = smoothstep(0.50 - uCover * 0.16, 0.76 - uCover * 0.16, streetN);
        vec3 streetCol = mix(uCloudShade, uCloudLit, 0.58 + 0.20 * streetN);
        col = mix(col, streetCol, street * lowBand * 0.46);
        // sea haze lifts and desaturates the lowest cloud bases into the horizon
        float seaHaze = 1.0 - smoothstep(0.03, 0.24, y);
        ccol = mix(ccol, mix(uHorizon, uCloudLit, 0.32), seaHaze * 0.55);
        float fd = pow(clamp(dot(d, normalize(uFlashDir)), 0.0, 1.0), 7.0);
        ccol += vec3(0.74, 0.82, 1.0) * uFlash * (0.30 + fd * 2.6) * (0.45 + puff);
        col = mix(col, ccol, mask * 0.985);
      }
      col += vec3(0.48, 0.58, 0.9) * uFlash * 0.10;
      // rainbow
      if (uRainbow > 0.001) {
        vec3 anti = normalize(vec3(-uSunDir.x, 0.28, -uSunDir.z));
        float ang = acos(clamp(dot(d, anti), -1.0, 1.0));
        float band = smoothstep(0.50, 0.57, ang) * (1.0 - smoothstep(0.66, 0.74, ang));
        float hue = clamp((ang - 0.54) / 0.16, 0.0, 1.0);
        vec3 rb = 0.55 + 0.45 * cos(6.2831 * (hue + vec3(0.0, 0.33, 0.67)));
        col += rb * band * uRainbow * smoothstep(0.02, 0.2, y) * 0.42;
      }
      gl_FragColor = vec4(col, 1.0);
    }`,
});
const skyMesh = new T.Mesh(new T.SphereGeometry(3800, 48, 24), skyMat);
skyMesh.frustumCulled = false; skyMesh.renderOrder = -10;
scene.add(skyMesh);

// ------------------------------------------------------------------ ocean
const oU = {
  uTime: { value: 0 }, uWaveAmp: { value: 0.85 },
  uDeep: { value: new T.Color(0x053b5e) }, uMid: { value: new T.Color(0x0a6a86) }, uShallow: { value: new T.Color(0x12aaa8) }, uScatter: { value: new T.Color(0x0aa486) },
  uFoamCol: { value: new T.Color(0xf8fdff) }, uFogColor: { value: new T.Color(0xd6ecec) }, uFogDensity: { value: 0.0013 }, uGray: { value: 0 },
  uZenith: { value: new T.Color(0x2f86d6) }, uHorizon: { value: new T.Color(0xd6f0f2) },
  uLightDir: { value: new T.Vector3(0, 1, 0) }, uLightCol: { value: new T.Color(0xfff4e0) },
  uFlash: { value: 0 }, uRain: { value: 0 }, uFoamAmt: { value: 0.4 },
  uIslands: { value: Array.from({ length: 14 }, () => new T.Vector4(0, 0, 1, 0)) },
  uShip: { value: new T.Vector4(0, 0, 0, 1) }, uShipScale: { value: 1 }, uShipSpeed: { value: 0 },
  uRipples: { value: Array.from({ length: 8 }, () => new T.Vector4(0, 0, -99, 0)) },
};
const oceanGeo = new T.PlaneGeometry(1500, 1500, 190, 190);
oceanGeo.rotateX(-PI / 2);
const oceanMat = new T.ShaderMaterial({
  uniforms: oU, transparent: true, depthWrite: true, fog: false,
  vertexShader: `
    uniform float uTime, uWaveAmp;
    uniform vec4 uRipples[8];
    varying vec3 vWorld; varying vec3 vNormal; varying float vCrest;
    void main(){
      vec4 wp = modelMatrix * vec4(position, 1.0);
      vec2 p = wp.xz;
      float t = uTime;
      float h = 0.0; vec2 g = vec2(0.0);
      ${WAVE_GLSL}
      h *= uWaveAmp; g *= uWaveAmp;
      for (int i = 0; i < 8; i++) {
        vec4 r = uRipples[i];
        float age = t - r.z;
        if (r.w > 0.0 && age > 0.0 && age < 5.0) {
          vec2 dv = p - r.xy;
          float d = length(dv) + 1e-4;
          float front = age * 9.5;
          float env = exp(-age * 1.05) * exp(-pow((d - front) / 2.8, 2.0)) * r.w;
          h += sin((d - front) * 2.1) * env * 0.95;
          g += (dv / d) * cos((d - front) * 2.1) * env * 1.6;
        }
      }
      float dist = distance(wp.xz, cameraPosition.xz);
      float fade = 1.0 - smoothstep(430.0, 700.0, dist);
      h *= fade; g *= fade;
      wp.y += h;
      vWorld = wp.xyz;
      vNormal = normalize(vec3(-g.x, 1.0, -g.y));
      vCrest = h / max(uWaveAmp * 0.62, 0.001);
      gl_Position = projectionMatrix * viewMatrix * wp;
    }`,
  fragmentShader: `
    precision highp float;
    uniform vec3 uDeep, uMid, uShallow, uScatter, uFoamCol, uFogColor, uZenith, uHorizon, uLightCol, uLightDir;
    uniform float uTime, uWaveAmp, uFogDensity, uRain, uFoamAmt, uFlash, uShipSpeed, uGray;
    uniform vec4 uIslands[14];
    uniform vec4 uShip;
    uniform float uShipScale;
    uniform vec4 uRipples[8];
    varying vec3 vWorld; varying vec3 vNormal; varying float vCrest;
    float hash21(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p+45.32); return fract(p.x*p.y); }
    float vnoise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
      float a=hash21(i), b=hash21(i+vec2(1.0,0.0)), c=hash21(i+vec2(0.0,1.0)), d=hash21(i+vec2(1.0,1.0));
      return mix(mix(a,b,f.x), mix(c,d,f.x), f.y); }
    float fbm3(vec2 p){ float v=0.0, a=0.5; for(int i=0;i<3;i++){ v+=a*vnoise(p); p=p*2.03+vec2(17.3,9.1); a*=0.5; } return v * 1.14; }
    float fbm(vec2 p){ float v=0.0, a=0.5; for(int i=0;i<4;i++){ v+=a*vnoise(p); p=p*2.03+vec2(17.3,9.1); a*=0.5; } return v; }
    float fbm5(vec2 p){ float v=0.0, a=0.5; for(int i=0;i<5;i++){ v+=a*vnoise(p); p=p*2.07+vec2(11.3,7.1); a*=0.5; } return v; }
    void main(){
      vec3 V = normalize(cameraPosition - vWorld);
      float dCam = distance(cameraPosition, vWorld);
      vec2 p = vWorld.xz;
      float t = uTime;
      vec3 LD = normalize(uLightDir);
      // ---- multi-scale procedural wave relief: rolling swell + wind chop + fine cat's-paws
      vec2 wd = normalize(LD.xz + vec2(1e-4));
      vec2 wp = vec2(-wd.y, wd.x);
      float farF = 1.0 - smoothstep(70.0, 560.0, dCam);
      vec2 q1 = vec2(dot(p, wd) * 0.42, dot(p, wp) * 0.78) + vec2(t * 0.16, t * 0.07);
      float e1 = 0.42;
      float a0 = fbm3(q1), ax = fbm3(q1 + vec2(e1, 0.0)), az = fbm3(q1 + vec2(0.0, e1));
      vec2 g1 = vec2(ax - a0, az - a0) / e1;
      vec2 q2 = mat2(0.82, 0.57, -0.57, 0.82) * p * 1.55 + vec2(-t * 0.36, t * 0.26);
      float e2 = 0.34;
      float b0 = fbm3(q2), bx = fbm3(q2 + vec2(e2, 0.0)), bz = fbm3(q2 + vec2(0.0, e2));
      vec2 g2 = vec2(bx - b0, bz - b0) / e2;
      vec2 q3 = p * 4.1 + vec2(t * 0.85, -t * 0.62);
      float e3 = 0.30;
      float c0 = vnoise(q3), cx = vnoise(q3 + vec2(e3, 0.0)), cz = vnoise(q3 + vec2(0.0, e3));
      vec2 g3 = vec2(cx - c0, cz - c0) / e3;
      vec2 slope = g1 * 0.105 + g2 * 0.085 * (0.30 + 0.70 * farF) + g3 * 0.045 * farF;
      vec3 N = normalize(vNormal + vec3(-slope.x, 0.0, -slope.y) * (0.80 + 0.55 * uWaveAmp));

      float ndv = clamp(dot(N, V), 0.0, 1.0);
      float fres = 0.032 + 0.93 * pow(1.0 - ndv, 4.3);
      vec3 R = reflect(-V, N); R.y = abs(R.y) + 0.015;
      vec3 skyRef = mix(uHorizon, uZenith, pow(clamp(R.y, 0.0, 1.0), 0.52));
      float sdot = max(dot(R, LD), 0.0);
      float specHalo = 0.10 * pow(sdot, 14.0) + 0.28 * pow(sdot, 90.0) + 1.15 * pow(sdot, 520.0);
      skyRef += uLightCol * specHalo * (1.0 + uFlash * 3.0);

      // shallow lagoon around islands
      float shallow = 0.0;
      for (int i = 0; i < 14; i++) {
        vec4 isl = uIslands[i];
        if (isl.w > 0.001) {
          float d = distance(p, isl.xy);
          shallow = max(shallow, 1.0 - smoothstep(isl.z * 0.74, isl.z * 1.22, d));
        }
      }
      shallow = clamp(shallow * 1.12, 0.0, 1.0);
      float blotch = fbm(p * 0.018 + vec2(t * 0.008, 3.0));
      vec3 body = mix(uDeep, uMid, smoothstep(0.34, 0.72, blotch) * 0.72);
      // light scattered through thin crests & steep faces (turquoise glow)
      float crest = clamp(vCrest, -1.0, 1.5);
      float top = smoothstep(0.02, 0.95, crest);
      float heightN = clamp(crest * 0.5 + 0.5, 0.0, 1.0);
      vec3 sDir = normalize(vec3(LD.x, 0.32, LD.z));
      float scatter = (0.14 + 0.86 * top) * (0.30 + 0.70 * heightN) * (0.38 + 0.62 * max(dot(N, sDir), 0.0));
      float facing = clamp(dot(N, normalize(vec3(-V.x, 0.0, -V.z))) * 0.5 + 0.5, 0.0, 1.0);
      body += uScatter * scatter * (0.70 + 0.35 * facing) * (0.65 + 0.5 * uWaveAmp);
      body = mix(body, uShallow, clamp(shallow * (0.72 + 0.55 * blotch), 0.0, 1.0) * 0.88);
      float ndl = clamp(dot(N, normalize(vec3(LD.x, 0.68, LD.z))), -1.0, 1.0);
      body *= 0.70 + 0.36 * clamp(ndl * 0.5 + 0.52, 0.0, 1.0);
      body += uLightCol * uFlash * 0.22;

      vec3 col = mix(body, skyRef, fres);
      // direct sun glitter: hot sparks on micro-facets
      vec3 H = normalize(LD + V);
      float nh = max(dot(N, H), 0.0);
      float sp = 0.10 * pow(nh, 80.0) + 0.55 * pow(nh, 620.0) + 2.2 * pow(nh, 3200.0);
      col += uLightCol * sp * (1.0 + uFlash * 2.0);
      // bad-weather desaturation & dimming
      float lum = dot(col, vec3(0.25, 0.6, 0.15));
      col = mix(col, vec3(lum) * vec3(0.86, 0.92, 1.02), uGray * 0.52) * (1.0 - uGray * 0.14);

      // ---------------- foam ----------------
      float fnoise = fbm(p * 0.30 + vec2(t * 0.11, -t * 0.08));
      float lace = fbm5(p * 1.05 + vec2(-t * 0.21, t * 0.15));
      float foam = 0.0;
      for (int i = 0; i < 14; i++) {
        vec4 isl = uIslands[i];
        if (isl.w > 0.001) {
          float d = distance(p, isl.xy) - isl.z * 0.965;
          float band = smoothstep(3.0, 0.25, abs(d - 0.7 - sin(t * 0.9 + float(i) * 1.7) * 0.55));
          float inner = smoothstep(0.0, -4.5, d);
          float f = band * smoothstep(0.34, 0.72, lace * 0.72 + fnoise * 0.46) * 0.92;
          f += inner * (0.42 + 0.42 * fnoise) * 0.82;
          foam = max(foam, f * isl.w);
        }
      }
      float laceMod = smoothstep(0.26, 0.66, lace * 0.62 + fnoise * 0.38);
      float crestFoam = smoothstep(0.36, 0.90, crest) * laceMod * uFoamAmt;
      float streakFoam = smoothstep(0.40, 0.92, top) * smoothstep(0.56, 0.76, fnoise) * 0.44 * uFoamAmt;
      float traceFoam = smoothstep(0.20, 0.72, crest) * smoothstep(0.52, 0.67, fnoise * 0.50 + lace * 0.50) * 0.38 * uFoamAmt;
      foam = max(foam, max(crestFoam, max(streakFoam, traceFoam)));
      // ship wake
      {
        vec2 dv = p - uShip.xy;
        vec2 fwd = uShip.zw;
        vec2 rgt = vec2(fwd.y, -fwd.x);
        float fw = dot(dv, fwd) / uShipScale; float lat = dot(dv, rgt) / uShipScale;
        float s = -fw;
        if (s > -3.0) {
          float ss = max(s, 0.0);
          float w1 = 1.15 + ss * 0.17;
          float trail = smoothstep(w1, w1 * 0.22, abs(lat)) * smoothstep(0.0, 2.6, ss) * exp(-ss * 0.043);
          float arms = smoothstep(1.25, 0.2, abs(abs(lat) - (0.85 + ss * 0.315))) * exp(-ss * 0.052) * smoothstep(1.5, 7.0, ss);
          float wk = (trail * 0.85 + arms * 0.95) * smoothstep(0.30, 0.72, lace * 0.68 + fnoise * 0.52);
          foam = max(foam, wk * uShipSpeed);
        }
      }
      // rain rings
      if (uRain > 0.01) {
        vec2 rp = p * 0.8 + vec2(floor(t * 6.0) * 0.37, floor(t * 6.0) * 0.21);
        vec2 cell = floor(rp); vec2 f = fract(rp) - 0.5;
        float rnd = hash21(cell);
        float ph = fract(t * 1.7 + rnd * 10.0);
        vec2 c = (vec2(hash21(cell + 1.3), hash21(cell + 4.1)) - 0.5) * 0.44;
        float ring = smoothstep(0.055, 0.0, abs(length(f - c) - ph * 0.36)) * (1.0 - ph);
        foam = max(foam, ring * uRain * 0.75 * smoothstep(90.0, 10.0, dCam));
      }
      // click ripples
      for (int i = 0; i < 8; i++) {
        vec4 r = uRipples[i];
        float age = t - r.z;
        if (r.w > 0.0 && age > 0.0 && age < 5.0) {
          float d = distance(p, r.xy);
          float front = age * 9.5;
          float ring = smoothstep(1.1, 0.0, abs(d - front)) * exp(-age * 1.15) * r.w;
          foam = max(foam, ring * smoothstep(0.28, 0.68, lace) * 0.95);
        }
      }
      foam = clamp(foam, 0.0, 1.0);
      vec3 foamCol = uFoamCol * (0.74 + 0.26 * clamp(dot(N, LD) * 0.5 + 0.58, 0.0, 1.0)) + uScatter * 0.07 * (1.0 - lace);
      col = mix(col, foamCol, foam * 0.94);

      float fogF = 1.0 - exp(-uFogDensity * uFogDensity * dCam * dCam);
      col = mix(col, uFogColor, clamp(fogF, 0.0, 1.0));

      float alpha = mix(0.72, 1.0, clamp(fres * 1.15, 0.0, 1.0));
      alpha = max(alpha, foam);
      alpha = max(alpha, smoothstep(0.35, 0.95, fogF));
      gl_FragColor = vec4(col, alpha);
    }`,
});
const ocean = new T.Mesh(oceanGeo, oceanMat);
ocean.frustumCulled = false; ocean.renderOrder = 1;
scene.add(ocean);

let rippleIdx = 0;
function addRipple(x, z, strength) {
  if (!isFinite(x) || !isFinite(z)) return;
  const r = oU.uRipples.value[rippleIdx++ % 8];
  r.set(x, z, S.worldTime, strength === undefined ? 1 : strength);
}

// ------------------------------------------------------------------ shared materials & builders
const flatMat = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.86, metalness: 0.02 });
const flatMatDS = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.86, metalness: 0.02, side: T.DoubleSide });
const windU = { uTime: { value: 0 }, uWindAmt: { value: 0.5 } };
function windMat(strength, opts) {
  const m = new T.MeshStandardMaterial(Object.assign({ vertexColors: true, roughness: 0.85, metalness: 0.0 }, opts || {}));
  const k = (strength || 1).toFixed(2);
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = windU.uTime; sh.uniforms.uWindAmt = windU.uWindAmt;
    sh.vertexShader = 'uniform float uTime; uniform float uWindAmt;\nattribute float aWind;\n' + sh.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      #ifdef USE_INSTANCING
        vec3 ipw = instanceMatrix[3].xyz;
        float wph = ipw.x * 0.37 + ipw.z * 0.29;
      #else
        float wph = 0.0;
      #endif
      float wsway = sin(uTime * 1.8 + wph) * 0.55 + sin(uTime * 3.6 + wph * 1.7 + transformed.y * 0.9) * 0.45;
      transformed.x += wsway * aWind * ${k} * (0.45 + uWindAmt);
      transformed.z += cos(uTime * 1.25 + wph) * 0.35 * aWind * ${k} * (0.45 + uWindAmt);
    `);
  };
  m.customProgramCacheKey = () => 'wind' + k;
  return m;
}

class MeshBuilder {
  constructor() { this.pos = []; this.nor = []; this.col = []; this.wind = []; }
  tri(a, b, c, color, wa, wb, wc) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    const col = color instanceof T.Color ? color : _c2.set(color);
    this.pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    this.nor.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
    this.col.push(col.r, col.g, col.b, col.r, col.g, col.b, col.r, col.g, col.b);
    this.wind.push(wa || 0, wb || 0, wc || 0);
  }
  quad(a, b, c, d, color, wa, wb, wc, wd) { this.tri(a, b, c, color, wa, wb, wc); this.tri(a, c, d, color, wa, wc, wd); }
  addGeo(geo, matrix, color, windFn) {
    const g = geo.index ? geo.toNonIndexed() : geo;
    const p = g.attributes.position, v = new T.Vector3(), tri = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    for (let i = 0; i < p.count; i += 3) {
      for (let k = 0; k < 3; k++) { v.fromBufferAttribute(p, i + k); if (matrix) v.applyMatrix4(matrix); tri[k][0] = v.x; tri[k][1] = v.y; tri[k][2] = v.z; }
      const w0 = windFn ? windFn(tri[0][0], tri[0][1], tri[0][2]) : 0;
      const w1 = windFn ? windFn(tri[1][0], tri[1][1], tri[1][2]) : 0;
      const w2 = windFn ? windFn(tri[2][0], tri[2][1], tri[2][2]) : 0;
      const c = typeof color === 'function' ? color(tri) : color;
      this.tri(tri[0], tri[1], tri[2], c, w0, w1, w2);
    }
    if (g !== geo) g.dispose();
  }
  build() {
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new T.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new T.Float32BufferAttribute(this.col, 3));
    g.setAttribute('aWind', new T.Float32BufferAttribute(this.wind, 1));
    g.computeBoundingSphere();
    return g;
  }
}
const M4 = () => new T.Matrix4();
const mat4 = (x, y, z, sx, sy, sz, rx, ry, rz) => new T.Matrix4().compose(new T.Vector3(x, y, z), new T.Quaternion().setFromEuler(new T.Euler(rx || 0, ry || 0, rz || 0)), new T.Vector3(sx === undefined ? 1 : sx, sy === undefined ? (sx === undefined ? 1 : sx) : sy, sz === undefined ? (sx === undefined ? 1 : sx) : sz));

// lathe along Z: profile = [[z, r], ...]
function addLathe(mb, profile, sides, colorFn, matrix) {
  const v = new T.Vector3();
  const trans = (p) => { v.set(p[0], p[1], p[2]); if (matrix) v.applyMatrix4(matrix); return [v.x, v.y, v.z]; };
  for (let i = 0; i < profile.length - 1; i++) {
    const z0 = profile[i][0], r0 = profile[i][1], z1 = profile[i + 1][0], r1 = profile[i + 1][1];
    for (let k = 0; k < sides; k++) {
      const a0 = k / sides * TAU, a1 = (k + 1) / sides * TAU;
      const A = trans([Math.cos(a0) * r0, Math.sin(a0) * r0, z0]);
      const B = trans([Math.cos(a0) * r1, Math.sin(a0) * r1, z1]);
      const C = trans([Math.cos(a1) * r1, Math.sin(a1) * r1, z1]);
      const D = trans([Math.cos(a1) * r0, Math.sin(a1) * r0, z0]);
      const yMid = (A[1] + B[1]) / 2;
      mb.quad(A, B, C, D, colorFn(yMid, (z0 + z1) / 2));
    }
  }
}

// ------------------------------------------------------------------ soft particle pools (Points shader)
const fxPools = [];
class Particles {
  constructor(max, additive, grow) {
    this.max = max; this.i = 0;
    this.pos = new Float32Array(max * 3); this.col = new Float32Array(max * 3);
    this.al = new Float32Array(max); this.a0 = new Float32Array(max); this.sz = new Float32Array(max);
    this.vel = new Float32Array(max * 3); this.life = new Float32Array(max); this.ml = new Float32Array(max);
    this.grav = new Float32Array(max); this.drag = new Float32Array(max); this.s0 = new Float32Array(max); this.grow = new Float32Array(max);
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.BufferAttribute(this.pos, 3).setUsage(T.DynamicDrawUsage));
    g.setAttribute('aColor', new T.BufferAttribute(this.col, 3).setUsage(T.DynamicDrawUsage));
    g.setAttribute('aAlpha', new T.BufferAttribute(this.al, 1).setUsage(T.DynamicDrawUsage));
    g.setAttribute('aSize', new T.BufferAttribute(this.sz, 1).setUsage(T.DynamicDrawUsage));
    g.boundingSphere = new T.Sphere(new T.Vector3(), 1e6);
    this.mat = new T.ShaderMaterial({
      transparent: true, depthWrite: false, blending: additive ? T.AdditiveBlending : T.NormalBlending,
      uniforms: { uPx: { value: 600 } },
      vertexShader: `attribute vec3 aColor; attribute float aAlpha; attribute float aSize; varying vec3 vC; varying float vA; uniform float uPx;
        void main(){ vC = aColor; vA = aAlpha; vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_PointSize = aSize * uPx / max(-mv.z, 0.1); gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `precision highp float; varying vec3 vC; varying float vA;
        void main(){ float d = length(gl_PointCoord - 0.5) * 2.0; float a = smoothstep(1.0, 0.0, d); a = a * a; if (vA * a < 0.003) discard; gl_FragColor = vec4(vC, vA * a); }`,
    });
    this.pts = new T.Points(g, this.mat); this.pts.frustumCulled = false; this.pts.renderOrder = 6;
    scene.add(this.pts);
    this.g = g; fxPools.push(this);
  }
  spawn(x, y, z, vx, vy, vz, life, size, color, grav, drag, alpha, grow) {
    const i = this.i; this.i = (this.i + 1) % this.max;
    this.pos[i * 3] = x; this.pos[i * 3 + 1] = y; this.pos[i * 3 + 2] = z;
    this.vel[i * 3] = vx; this.vel[i * 3 + 1] = vy; this.vel[i * 3 + 2] = vz;
    _c2.set(color);
    this.col[i * 3] = _c2.r; this.col[i * 3 + 1] = _c2.g; this.col[i * 3 + 2] = _c2.b;
    this.life[i] = life; this.ml[i] = life; this.s0[i] = size; this.sz[i] = size;
    this.grav[i] = grav === undefined ? 0 : grav; this.drag[i] = drag === undefined ? 0 : drag;
    this.a0[i] = alpha === undefined ? 1 : alpha; this.al[i] = 0; this.grow[i] = grow === undefined ? 0 : grow;
  }
  update(dt) {
    for (let i = 0; i < this.max; i++) {
      if (this.life[i] <= 0) { if (this.al[i] !== 0) this.al[i] = 0; continue; }
      this.life[i] -= dt;
      if (this.life[i] <= 0) { this.al[i] = 0; continue; }
      const k = i * 3, dr = Math.exp(-this.drag[i] * dt);
      this.vel[k] *= dr; this.vel[k + 1] = this.vel[k + 1] * dr - this.grav[i] * dt; this.vel[k + 2] *= dr;
      this.pos[k] += this.vel[k] * dt; this.pos[k + 1] += this.vel[k + 1] * dt; this.pos[k + 2] += this.vel[k + 2] * dt;
      const u = this.life[i] / this.ml[i];
      this.al[i] = this.a0[i] * Math.min(1, (1 - u) * 9) * Math.pow(u, 0.65);
      this.sz[i] = this.s0[i] * (1 + this.grow[i] * (1 - u));
    }
    this.g.attributes.position.needsUpdate = true; this.g.attributes.aColor.needsUpdate = true;
    this.g.attributes.aAlpha.needsUpdate = true; this.g.attributes.aSize.needsUpdate = true;
  }
}
const fxAdd = new Particles(700, true, 0);
const fxSoft = new Particles(700, false, 0);
function splashBurst(x, y, z, n, power, color) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * TAU, sp = (0.4 + Math.random()) * power;
    fxSoft.spawn(x + (Math.random() - 0.5) * 0.6, y + 0.1, z + (Math.random() - 0.5) * 0.6,
      Math.cos(a) * sp * 0.7, 2.2 + Math.random() * power * 2.2, Math.sin(a) * sp * 0.7,
      0.6 + Math.random() * 0.7, 0.42 + Math.random() * 0.5, color || 0xf4fbff, 9.5, 0.6, 0.9, 0.9);
  }
}
function sparkleBurst(x, y, z, n, color, power) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * TAU, e = Math.random() * 1.2;
    const sp = (0.5 + Math.random()) * (power || 2.2);
    fxAdd.spawn(x, y, z, Math.cos(a) * Math.cos(e) * sp, Math.sin(e) * sp + 0.6, Math.sin(a) * Math.cos(e) * sp,
      0.5 + Math.random() * 0.6, 0.3 + Math.random() * 0.28, color || 0xffd98a, 3.5, 1.4, 1, 0.3);
  }
}

// ------------------------------------------------------------------ ship
const ship = {
  x: 0, z: 0, y: 0, heading: 0.30, speed: 0, targetSpeed: 0, cruise: 2.25, steer: 0,
  pitch: 0, roll: 0, turning: 0, born: 0, kick: 0,
};
// helm state: auto cruise / manual (hold W boost, release → cruise) / brake (space)
const drive = {
  mode: 'auto', idle: 0, boostAmt: 0, brakeAmt: 0, autoSteer: 0,
  goal: null, goalT: 0, wasBoosting: false, announced: false,
  autoMsgAt: -99, boostMsgAt: -99, stopMsgAt: -99,
};
// leisure state: fishing / cast-net / shore camp / tea / grill
const play = {
  activity: null, phase: '', actT: 0, dur: 0, waitDur: 3, biteDur: 2.6, netDur: 3, grillDur: 5.2,
  fish: 0, cooked: 0, mood: 56,
  near: null, nearD: 99, ashore: null, camBack: null,
  bobLocal: [4.4, 3.8], netLocal: [-5, 1.4], netW: null, fishRef: 0,
  fishFly: null, shipTeaT: 0,
};
const FISH_NAMES = ['鲷鱼', '石斑鱼', '金鲳鱼', '青衣鱼', '海鲈鱼', '小丑鱼'];
const ISLAND_NAMES = ['青苔岛', '椰子岛', '白沙滩', '海风屿', '星光岛', '珊瑚屿', '翡翠屿'];
const shipRig = {};
// The world is tuned around a ~10 m hull. Scaling the visual hull alone would
// desync buoyancy/wake/camera, so every ship-space offset is multiplied by K.
const SHIP_SCALE = 2.35;
function buildShipExplorer() {
  const root = new T.Group();
  const tilt = new T.Group(); root.add(tilt);
  scene.add(root);

  // ---- selected concept: low wedge amphibious star-yacht
  const armor = new T.MeshStandardMaterial({ color: 0xeef1ec, roughness: 0.42, metalness: 0.16 });
  const armorWarm = new T.MeshStandardMaterial({ color: 0xf6ecd9, roughness: 0.50, metalness: 0.10 });
  const navy = new T.MeshStandardMaterial({ color: 0x18324a, roughness: 0.40, metalness: 0.34 });
  const navyD = new T.MeshStandardMaterial({ color: 0x0c1d2d, roughness: 0.54, metalness: 0.30 });
  const gold = new T.MeshStandardMaterial({ color: 0xc9a24f, roughness: 0.26, metalness: 0.72 });
  const cyan = new T.MeshBasicMaterial({ color: 0x43f3ff });
  const cyanSoft = new T.MeshBasicMaterial({ color: 0x35d9ef, transparent: true, opacity: 0.58, depthWrite: false });
  const darkM = new T.MeshStandardMaterial({ color: 0x1b2733, roughness: 0.48, metalness: 0.55 });
  const rubber = new T.MeshStandardMaterial({ color: 0x0b1118, roughness: 0.82, metalness: 0.08 });
  const glass = new T.MeshStandardMaterial({
    color: 0x12384a, emissive: 0x0a6676, emissiveIntensity: 0.34,
    roughness: 0.10, metalness: 0.34, transparent: true, opacity: 0.76, depthWrite: false,
  });
  const winMat = new T.MeshBasicMaterial({ color: 0xffd99a });
  const portM = new T.MeshBasicMaterial({ color: 0xffcf86 });
  const lanternM = new T.MeshBasicMaterial({ color: 0xffe0a2 });
  const redNav = new T.MeshBasicMaterial({ color: 0xff5148 });
  const greenNav = new T.MeshBasicMaterial({ color: 0x5dffb0 });

  const add = (geo, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, parent = tilt) => {
    const m = new T.Mesh(geo, mat);
    m.position.set(x, y, z); m.rotation.set(rx, ry, rz);
    m.castShadow = true; m.receiveShadow = true; parent.add(m); return m;
  };
  const box = (w, h, d, mat, x, y, z, rx = 0, ry = 0, rz = 0, parent = tilt) =>
    add(new T.BoxGeometry(w, h, d), mat, x, y, z, rx, ry, rz, parent);
  const cyl = (rt, rb, h, seg, mat, x, y, z, rx = 0, ry = 0, rz = 0, parent = tilt) =>
    add(new T.CylinderGeometry(rt, rb, h, seg), mat, x, y, z, rx, ry, rz, parent);
  const sphere = (r, mat, x, y, z, sx = 1, sy = 1, sz = 1, parent = tilt) => {
    const m = add(new T.SphereGeometry(r, 24, 14), mat, x, y, z, 0, 0, 0, parent);
    m.scale.set(sx, sy, sz); return m;
  };
  const tube = (pts, radius, mat, closed = false, seg = 80) => {
    const curve = new T.CatmullRomCurve3(pts, closed, 'catmullrom', 0.12);
    const m = new T.Mesh(new T.TubeGeometry(curve, seg, radius, 7, closed), mat);
    m.castShadow = true; tilt.add(m); return m;
  };

  // ============================================================ faceted wedge hull
  const Z0 = -5.15, LEN = 10.55;
  // s, half width, deck y, upper chine y, keel y
  const ST = [
    [0.00, 1.34, 0.78, 0.18, -0.42],
    [0.16, 1.94, 0.90, 0.12, -0.55],
    [0.42, 2.10, 0.86, 0.02, -0.62],
    [0.62, 1.72, 0.74, -0.02, -0.55],
    [0.80, 1.02, 0.58, -0.05, -0.42],
    [0.92, 0.42, 0.45, -0.08, -0.30],
    [1.00, 0.06, 0.36, -0.10, -0.20],
  ];
  const zAt = s => Z0 + LEN * s;
  const section = (st, side) => {
    const [s, w, top, chine, keel] = st, z = zAt(s);
    return [
      [side * w, top, z],
      [side * w * 1.015, top - 0.28, z],
      [side * w * 0.90, chine, z],
      [side * w * 0.52, keel + 0.10, z],
      [0, keel, z],
    ];
  };
  const hull = new MeshBuilder();
  for (let i = 0; i < ST.length - 1; i++) {
    const A = ST[i], B = ST[i + 1];
    for (const side of [-1, 1]) {
      const PA = section(A, side), PB = section(B, side);
      for (let j = 0; j < 4; j++) {
        const col = j === 0 ? 0xf2f1e8 : j === 1 ? 0xe4e9e6 : j === 2 ? 0x1b354d : 0x0d2032;
        if (side < 0) hull.quad(PB[j], PB[j + 1], PA[j + 1], PA[j], col);
        else hull.quad(PA[j], PA[j + 1], PB[j + 1], PB[j], col);
      }
    }
    // raised center deck
    const z0 = zAt(A[0]), z1 = zAt(B[0]);
    const c0 = [0, A[2] + 0.055, z0], c1 = [0, B[2] + 0.055, z1];
    hull.quad([-A[1], A[2], z0], [-B[1], B[2], z1], c1, c0, 0xd8dedb);
    hull.quad(c0, c1, [B[1], B[2], z1], [A[1], A[2], z0], 0xe6e9e3);
  }
  // transom + bow caps
  for (const [idx, bow] of [[0, false], [ST.length - 1, true]]) {
    const L = section(ST[idx], -1), R = section(ST[idx], 1);
    for (let j = 0; j < 4; j++) {
      const col = j < 2 ? 0xe9ede8 : 0x142b40;
      if (bow) hull.quad(L[j], L[j + 1], R[j + 1], R[j], col);
      else hull.quad(L[j], R[j], R[j + 1], L[j + 1], col);
    }
  }
  const hullMesh = new T.Mesh(hull.build(), flatMatDS);
  hullMesh.castShadow = true; hullMesh.receiveShadow = true; tilt.add(hullMesh);

  // gold chine trim + cyan side light lines, following the actual hull stations
  for (const side of [-1, 1]) {
    const goldPts = ST.map(st => new T.Vector3(side * st[1] * 1.018, st[2] - 0.27, zAt(st[0])));
    tube(goldPts, 0.026, gold, false, 90);
    const cyanPts = ST.map(st => new T.Vector3(side * st[1] * 1.006, st[2] - 0.47, zAt(st[0])));
    tube(cyanPts, 0.032, cyanSoft, false, 90);
    // angular upper armor inlays
    box(0.055, 0.18, 1.55, navyD, side * 2.03, 0.61, -1.55, 0, side * 0.035, 0);
    box(0.060, 0.055, 1.28, cyan, side * 2.065, 0.66, -1.48, 0, side * 0.035, 0);
    box(0.052, 0.15, 1.05, navyD, side * 1.92, 0.57, -3.18, 0, side * 0.02, 0);
  }

  // bow running lights
  for (const side of [-1, 1]) {
    box(0.34, 0.055, 0.075, cyan, side * 0.54, 0.43, 5.18, -0.08, side * 0.18, 0);
    sphere(0.075, side > 0 ? greenNav : redNav, side * 1.82, 0.88, 0.10);
  }

  // ============================================================ panoramic cockpit
  const canopyZ = 1.12, baseY = 1.00;
  sphere(1, navyD, 0, baseY - 0.05, canopyZ, 0.94, 0.23, 2.58);
  const canopy = sphere(1, glass, 0, baseY + 0.15, canopyZ + 0.03, 0.84, 0.38, 2.46);
  canopy.castShadow = false;
  const arc = (z, w, h, mat, r = 0.026) => {
    const pts = [];
    for (let i = 0; i <= 22; i++) {
      const a = PI * i / 22;
      pts.push(new T.Vector3(Math.cos(a) * w, baseY + 0.15 + Math.sin(a) * h, z));
    }
    tube(pts, r, mat, false, 34);
  };
  const frameZ = [-0.92, -0.10, 0.78, 1.66, 2.52, 3.12];
  const frameW = [0.38, 0.70, 0.82, 0.76, 0.52, 0.22];
  const frameH = [0.16, 0.29, 0.37, 0.34, 0.23, 0.10];
  for (let i = 0; i < frameZ.length; i++) arc(frameZ[i], frameW[i], frameH[i], i === 2 || i === 3 ? gold : navyD, 0.022);
  for (const side of [-1, 1]) {
    const rail = frameZ.map((z, i) => new T.Vector3(side * frameW[i] * 0.92, baseY + 0.17 + frameH[i] * 0.34, z));
    tube(rail, 0.023, gold, false, 70);
  }
  // rear cabin light band
  box(1.24, 0.25, 0.055, navyD, 0, 1.08, -1.55);
  for (let i = -1; i <= 1; i++) box(0.32, 0.15, 0.065, winMat, i * 0.39, 1.08, -1.59);

  // ============================================================ rear deck vents / fins
  for (const side of [-1, 1]) {
    box(0.42, 0.10, 0.92, navyD, side * 0.72, 0.98, -3.25, -0.08);
    for (let i = 0; i < 4; i++) box(0.34, 0.035, 0.055, darkM, side * 0.72, 1.05, -3.55 + i * 0.18, -0.08);
    box(0.10, 0.48, 0.72, navy, side * 1.28, 1.12, -4.35, -0.22, side * 0.08, side * 0.08);
    box(0.11, 0.07, 0.54, gold, side * 1.28, 1.36, -4.43, -0.22, side * 0.08, side * 0.08);
  }

  // ============================================================ vector thrusters
  shipRig.props = []; shipRig.propGlow = [];
  for (const side of [-1, 1]) {
    const tx = side * 1.78, ty = 0.25, tz = -4.28;
    cyl(0.43, 0.48, 1.28, 22, navy, tx, ty, tz, PI / 2);
    cyl(0.34, 0.34, 0.16, 22, gold, tx, ty, tz - 0.68, PI / 2);
    const ring = add(new T.TorusGeometry(0.34, 0.055, 8, 24), darkM, tx, ty, tz - 0.78);
    add(new T.TorusGeometry(0.25, 0.025, 7, 22), cyan, tx, ty, tz - 0.80);
    const fan = new T.Group(); fan.position.set(tx, ty, tz - 0.82); tilt.add(fan);
    for (let i = 0; i < 5; i++) {
      const h = new T.Group(); h.rotation.z = i / 5 * TAU; fan.add(h);
      box(0.075, 0.34, 0.035, darkM, 0, 0.17, 0, 0.22, 0, 0, h);
    }
    sphere(0.13, cyan, tx, ty, tz - 0.86, 1, 1, 0.55);
    shipRig.props.push(fan);

    const exhaustMat = new T.MeshBasicMaterial({
      color: 0x41eaff, transparent: true, opacity: 0, depthWrite: false,
      blending: T.AdditiveBlending, side: T.DoubleSide,
    });
    const exhaust = add(new T.ConeGeometry(0.31, 1.25, 20, 1, true), exhaustMat, tx, ty, tz - 1.35, -PI / 2);
    exhaust.castShadow = false;
    shipRig.propGlow.push(exhaust);

    // lower maneuvering pod
    cyl(0.20, 0.24, 0.72, 16, navyD, side * 1.55, -0.18, -2.85, PI / 2);
    sphere(0.10, cyanSoft, side * 1.55, -0.18, -3.24, 1, 1, 0.55);
  }

  // ============================================================ amphibious skids + wheels
  for (const side of [-1, 1]) {
    const fx = side * 1.43;
    const pod = add(new T.CapsuleGeometry(0.30, 2.75, 7, 16), navy, fx, -0.43, 0.42, PI / 2);
    pod.scale.set(0.82, 1, 0.62);
    box(0.46, 0.08, 2.42, armorWarm, fx, -0.20, 0.42, 0.04);
    box(0.055, 0.055, 1.72, cyan, fx + side * 0.255, -0.39, 0.42);
    cyl(0.045, 0.055, 0.58, 8, darkM, side * 1.16, -0.12, 1.18, 0, 0, side * 0.34);
    cyl(0.045, 0.055, 0.54, 8, darkM, side * 1.16, -0.12, -0.55, 0, 0, side * 0.30);

    for (const wz of [2.05, -1.55]) {
      cyl(0.285, 0.285, 0.20, 18, rubber, side * 1.02, -0.58, wz, 0, 0, PI / 2);
      cyl(0.125, 0.125, 0.225, 14, gold, side * 1.02, -0.58, wz, 0, 0, PI / 2);
      cyl(0.04, 0.05, 0.46, 8, darkM, side * 1.02, -0.34, wz, 0.18);
    }
  }
  // nose gear
  cyl(0.245, 0.245, 0.17, 16, rubber, 0, -0.55, 3.55, 0, 0, PI / 2);
  cyl(0.105, 0.105, 0.19, 12, gold, 0, -0.55, 3.55, 0, 0, PI / 2);
  cyl(0.04, 0.05, 0.42, 8, darkM, 0, -0.32, 3.55, -0.16);

  // boarding lamps
  const lanternLight = new T.PointLight(0xffc978, 0, 20, 1.8);
  lanternLight.position.set(0, 1.15, 0.4); tilt.add(lanternLight);
  for (const side of [-1, 1]) sphere(0.09, lanternM, side * 1.18, 0.83, -2.15);

  // invisible wind/flag compatibility pivot
  const flagPivot = new T.Group(); tilt.add(flagPivot);
  const flagU = { uTime: { value: 0 }, uBillow: { value: 0.4 }, uNight: { value: 0 } };

  shipRig.seam = null;
  shipRig.lanternLight = lanternLight;
  shipRig.lanternM = lanternM;
  shipRig.winMat = winMat;
  shipRig.portM = portM;
  shipRig.flagPivot = flagPivot;
  shipRig.flagU = flagU;
  shipRig.sails = [];
  shipRig.sailShared = {
    uTime: { value: 0 }, uGlow: { value: 0 }, uNight: { value: 0 },
    uLightDir: { value: new T.Vector3() }, uLightCol: { value: new T.Color() }, uAmbient: { value: new T.Color() },
  };

  const roofY = 0.98;
  root.userData.onClick = (p) => hornAndWave(p);
  root.scale.setScalar(SHIP_SCALE);
  shipRig.root = root; shipRig.tilt = tilt; shipRig.roofY = roofY;
}



// ============================================================ assault variant
// ============================================================ assault variant (concept 2)
// ============================================================ assault variant (concept 2)
function buildShipAssault() {
  const root = new T.Group();
  const tilt = new T.Group(); root.add(tilt);
  scene.add(root);

  // ---- selected concept: white/gunmetal twin-ion heavy dropship
  const whiteM  = new T.MeshStandardMaterial({ color: 0xedf0f2, roughness: 0.38, metalness: 0.26, flatShading: true });
  const whiteM2 = new T.MeshStandardMaterial({ color: 0xd8dfe5, roughness: 0.42, metalness: 0.28, flatShading: true });
  const greyM   = new T.MeshStandardMaterial({ color: 0x8e9aa5, roughness: 0.40, metalness: 0.42, flatShading: true });
  const slateM  = new T.MeshStandardMaterial({ color: 0x3a4854, roughness: 0.46, metalness: 0.40, flatShading: true });
  const charcoal = new T.MeshStandardMaterial({ color: 0x121a22, roughness: 0.55, metalness: 0.35, flatShading: true });
  const steelM  = new T.MeshStandardMaterial({ color: 0xc8d1d8, roughness: 0.30, metalness: 0.35, flatShading: true });
  const rubber  = new T.MeshStandardMaterial({ color: 0x0a0f14, roughness: 0.88, metalness: 0.05 });
  const orange  = new T.MeshBasicMaterial({ color: 0xff7c30 });
  const ion     = new T.MeshBasicMaterial({ color: 0x47e2ff });
  const ionHi   = new T.MeshBasicMaterial({ color: 0xc4f8ff });
  const ionSoft = new T.MeshBasicMaterial({ color: 0x2fc6ff, transparent: true, opacity: 0.55, depthWrite: false });
  const glass   = new T.MeshStandardMaterial({
    color: 0x0e2a38, emissive: 0x0a5d78, emissiveIntensity: 0.36,
    roughness: 0.06, metalness: 0.60, transparent: true, opacity: 0.66, depthWrite: false,
    flatShading: true, side: T.DoubleSide,
  });
  const winMat  = new T.MeshBasicMaterial({ color: 0xffc875 });
  const portM   = new T.MeshBasicMaterial({ color: 0xffb968 });
  const lanternM = new T.MeshBasicMaterial({ color: 0xffd18a });
  const redNav  = new T.MeshBasicMaterial({ color: 0xff4e42 });
  const greenNav = new T.MeshBasicMaterial({ color: 0x55ffb0 });

  const add = (geo, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, parent = tilt) => {
    const m = new T.Mesh(geo, mat);
    m.position.set(x, y, z); m.rotation.set(rx, ry, rz);
    m.castShadow = true; m.receiveShadow = true; parent.add(m); return m;
  };
  const box = (w, h, d, mat, x, y, z, rx = 0, ry = 0, rz = 0, parent = tilt) =>
    add(new T.BoxGeometry(w, h, d), mat, x, y, z, rx, ry, rz, parent);
  const cyl = (rt, rb, h, seg, mat, x, y, z, rx = 0, ry = 0, rz = 0, parent = tilt) =>
    add(new T.CylinderGeometry(rt, rb, h, seg), mat, x, y, z, rx, ry, rz, parent);
  // cylinder along ship Z: front radius rt, rear radius rb
  const zcy = (rt, rb, len, seg, twist, mat, x, y, z, parent = tilt) => {
    const g = new T.CylinderGeometry(rt, rb, len, seg, 1, false);
    if (twist) g.rotateY(twist);
    g.rotateX(PI / 2);
    return add(g, mat, x, y, z, 0, 0, 0, parent);
  };
  const torus = (r, tube, rseg, tseg, mat, x, y, z, rx = 0, ry = 0, rz = 0, parent = tilt) =>
    add(new T.TorusGeometry(r, tube, rseg, tseg), mat, x, y, z, rx, ry, rz, parent);
  const sphere = (r, mat, x, y, z, sx = 1, sy = 1, sz = 1, parent = tilt) => {
    const m = add(new T.SphereGeometry(r, 22, 14), mat, x, y, z, 0, 0, 0, parent);
    m.scale.set(sx, sy, sz); return m;
  };
  const tube = (pts, radius, mat, seg = 80, rseg = 7) => {
    const curve = new T.CatmullRomCurve3(pts, false, 'catmullrom', 0.10);
    const m = new T.Mesh(new T.TubeGeometry(curve, seg, radius, rseg, false), mat);
    m.castShadow = true; tilt.add(m); return m;
  };

  // ============================================================ faceted stealth hull (wide arrowhead wedge)
  // [z, half-beam, deck-top y, deck-edge y, shoulder-chine y, lower-chine y, keel y]
  const ST = [
    [ 5.25, 0.14, 0.34, 0.30, 0.22, 0.08,  0.00],
    [ 4.90, 0.62, 0.46, 0.40, 0.30, 0.08, -0.10],
    [ 4.35, 1.22, 0.62, 0.52, 0.36, 0.04, -0.24],
    [ 3.55, 1.82, 0.78, 0.64, 0.38, 0.00, -0.40],
    [ 2.55, 2.22, 0.86, 0.70, 0.36, -0.04, -0.52],
    [ 1.25, 2.45, 0.92, 0.76, 0.34, -0.08, -0.62],
    [-0.30, 2.50, 0.94, 0.78, 0.32, -0.10, -0.66],
    [-1.80, 2.42, 0.90, 0.74, 0.30, -0.10, -0.64],
    [-2.95, 2.22, 0.82, 0.64, 0.28, -0.10, -0.58],
    [-3.95, 1.80, 0.70, 0.50, 0.24, -0.12, -0.48],
  ];
  const stAt = z => {
    if (z >= ST[0][0]) return ST[0];
    for (let i = 0; i < ST.length - 1; i++) {
      const a = ST[i], b = ST[i + 1];
      if (z <= a[0] && z >= b[0]) { const t = (a[0] - z) / (a[0] - b[0]); return a.map((v, k) => v + (b[k] - v) * t); }
    }
    return ST[ST.length - 1];
  };
  const hp = (z, side, k) => {
    const s = stAt(z), w = s[1], top = s[2], edge = s[3], ch = s[4], lo = s[5], keel = s[6];
    switch (k) {
      case 0: return [0, top, z];
      case 1: return [side * w * 0.56, top - 0.04, z];
      case 2: return [side * w, edge, z];
      case 3: return [side * w * 1.04, ch, z];
      case 4: return [side * w * 0.88, lo, z];
      case 5: return [side * w * 0.42, keel + 0.06, z];
      default: return [0, keel, z];
    }
  };

  const core = new MeshBuilder();
  const CORE_COL = [0x36434f, 0x2b3742, 0xd9e0e5, 0x2d3a46, 0x1a242e, 0x0d141b];
  for (let i = 0; i < ST.length - 1; i++) {
    const zA = ST[i][0], zB = ST[i + 1][0];
    for (const side of [-1, 1]) for (let k = 0; k < 6; k++) {
      core.quad(hp(zA, side, k), hp(zA, side, k + 1), hp(zB, side, k + 1), hp(zB, side, k), CORE_COL[k]);
    }
  }
  for (const [z, bow] of [[ST[0][0], true], [ST[ST.length - 1][0], false]]) {
    const L = [1, 2, 3, 4, 5, 6].map(k => hp(z, -1, k)), R = [1, 2, 3, 4, 5, 6].map(k => hp(z, 1, k));
    for (let k = 0; k < 5; k++) {
      const col = k === 0 ? 0x27333e : k === 1 ? 0xb9c3cb : k === 2 ? 0x1e2a34 : 0x0e151c;
      if (bow) core.quad(L[k], L[k + 1], R[k + 1], R[k], col); else core.quad(R[k], R[k + 1], L[k + 1], L[k], col);
    }
  }
  const coreMesh = new T.Mesh(core.build(), new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.48, metalness: 0.34, side: T.DoubleSide }));
  coreMesh.castShadow = true; coreMesh.receiveShadow = false; tilt.add(coreMesh);

  // ---- layered white armor plates with swept/chevron seams
  const armor = new MeshBuilder();
  const slabQ = (a, b, c, d, colTop, colSide, lift) => {
    const up = p => [p[0], p[1] + lift, p[2]];
    const A = up(a), B = up(b), C = up(c), D = up(d);
    armor.quad(A, B, C, D, colTop);
    armor.quad(a, b, B, A, colSide); armor.quad(b, c, C, B, colSide);
    armor.quad(c, d, D, C, colSide); armor.quad(d, a, A, D, colSide);
  };
  // front boundary: inner zi0 / outer zo0 ; rear boundary: inner zi1 / outer zo1
  const plateSkew = (zi0, zo0, zi1, zo1, k0, k1, side, colTop, lift) => {
    const s = side || 1;
    slabQ(hp(zi0, s, k0), hp(zo0, s, k1), hp(zo1, s, k1), hp(zi1, s, k0), colTop, 0x7e8b96, lift);
  };
  // outer shoulder ring (k 1→2): [zi0, zo0, zi1, zo1, col, lift]
  const OUTER = [
    [5.26, 5.26, 4.25, 3.78, 0xf2f4f5, 0.045],
    [4.20, 3.73, 2.45, 1.72, 0xeaedf0, 0.052],
    [2.40, 1.67, 0.62, -0.12, 0xf1f3f4, 0.044],
    [0.57, -0.17, -1.22, -1.92, 0xe5ebef, 0.050],
    [-1.27, -1.97, -2.75, -3.25, 0xeef1f3, 0.044],
    [-2.80, -3.28, -3.95, -3.90, 0xcfd8df, 0.040],
  ];
  // inner deck ring (k 0→1)
  const INNER = [
    [5.26, 5.26, 4.42, 4.20, 0xeef1f3, 0.058],
    [4.37, 4.15, 2.88, 2.62, 0xe6ebee, 0.068],
    [2.83, 2.57, 0.95, 0.72, 0xf1f3f4, 0.060],
    [0.90, 0.67, -0.95, -1.15, 0xe9eef0, 0.066],
    [-1.00, -1.20, -2.55, -2.75, 0xeef1f3, 0.060],
    [-2.60, -2.80, -3.95, -3.90, 0xd5dee4, 0.056],
  ];
  for (const side of [-1, 1]) {
    for (const [a, b, c, d, col, lift] of INNER) plateSkew(a, b, c, d, 0, 1, side, col, lift);
    for (const [a, b, c, d, col, lift] of OUTER) plateSkew(a, b, c, d, 1, 2, side, col, lift);
  }

  // stub wings (lower rear, port & starboard) — white top, gunmetal belly
  const wingPrism = (p0, p1, p2, p3, cTop, cBot, cEdge, th) => {
    const q = p => [p[0], p[1] - th, p[2]];
    armor.quad(p0, p1, p2, p3, cTop);
    armor.quad(q(p3), q(p2), q(p1), q(p0), cBot);
    armor.quad(p0, p1, q(p1), q(p0), cEdge); armor.quad(p1, p2, q(p2), q(p1), cEdge);
    armor.quad(p2, p3, q(p3), q(p2), cEdge); armor.quad(p3, p0, q(p0), q(p3), cEdge);
  };
  for (const side of [-1, 1]) {
    wingPrism(
      [side * 2.24, 0.12, -1.95], [side * 3.38, 0.22, -2.95], [side * 3.38, 0.22, -3.82], [side * 2.24, 0.12, -4.08],
      0xedf0f2, 0x67747f, 0xb7c2ca, 0.085
    );
  }

  // ---- raised dorsal spine (behind cockpit)
  const spineMB = new MeshBuilder();
  const prismZ = (zA, zB, wA, wB, yA, yB, yBase, cTop, cSide) => {
    const A1 = [-wA, yA, zA], A2 = [wA, yA, zA], B1 = [-wB, yB, zB], B2 = [wB, yB, zB];
    const a1 = [-wA, yBase, zA], a2 = [wA, yBase, zA], b1 = [-wB, yBase, zB], b2 = [wB, yBase, zB];
    spineMB.quad(A1, A2, B2, B1, cTop);
    spineMB.quad(A1, B1, b1, a1, cSide); spineMB.quad(A2, a2, b2, B2, cSide);
    spineMB.quad(B1, B2, b2, b1, cSide); spineMB.quad(A1, a1, a2, A2, cSide);
  };
  prismZ(-0.72, -1.72, 0.46, 0.62, 1.045, 1.075, 0.86, 0xeef1f3, 0x8b97a2);
  prismZ(-1.79, -2.78, 0.56, 0.50, 1.075, 1.035, 0.86, 0xdce3e8, 0x8b97a2);
  prismZ(-2.85, -3.58, 0.48, 0.26, 1.03, 0.94, 0.68, 0xe8edef, 0x7e8b96);
  const spineMesh = new T.Mesh(spineMB.build(), new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.38, metalness: 0.26, side: T.DoubleSide }));
  spineMesh.castShadow = true; spineMesh.receiveShadow = false; tilt.add(spineMesh);

  const armorMesh = new T.Mesh(armor.build(), new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.36, metalness: 0.26, side: T.DoubleSide }));
  armorMesh.castShadow = true; armorMesh.receiveShadow = false; tilt.add(armorMesh);

  // ============================================================ cockpit: wide faceted glass canopy
  const CAN = { cx: 0, cy: 0.94, cz: 1.15, rx: 0.98, ry: 0.70, rz: 1.85 };
  {
    const dome = add(new T.SphereGeometry(1, 12, 6), glass, CAN.cx, CAN.cy, CAN.cz);
    dome.scale.set(CAN.rx, CAN.ry, CAN.rz); dome.castShadow = false; dome.renderOrder = 2;
    const shell = (pts, thick, seg) => {
      const curve = new T.CatmullRomCurve3(pts, false, 'catmullrom', 0.1);
      const m = new T.Mesh(new T.TubeGeometry(curve, seg, thick, 5, false), charcoal);
      m.castShadow = true; tilt.add(m);
    };
    const eAt = z => Math.sqrt(Math.max(0.0001, 1 - ((z - CAN.cz) / CAN.rz) ** 2));
    for (const [z, th] of [[2.90, 0.032], [2.05, 0.024], [1.10, 0.032], [0.14, 0.026], [-0.42, 0.034]]) {
      const e = eAt(z), pts = [];
      for (let i = 0; i <= 22; i++) { const a = PI * i / 22; pts.push(new T.Vector3(CAN.cx + Math.cos(a) * CAN.rx * e, CAN.cy + Math.sin(a) * CAN.ry * e, z)); }
      shell(pts, th, 36);
    }
    for (const side of [-1, 1]) for (const a0 of [0.22 * PI, 0.46 * PI]) {
      const pts = [];
      for (let i = 0; i <= 16; i++) {
        const z = -0.58 + 3.44 * i / 16, e = eAt(z);
        pts.push(new T.Vector3(CAN.cx + side * Math.cos(a0) * CAN.rx * e, CAN.cy + Math.sin(a0) * CAN.ry * e, z));
      }
      shell(pts, 0.022, 44);
    }
    // cockpit sill rails + interior (seat, dash)
    for (const side of [-1, 1]) box(0.07, 0.10, 2.45, charcoal, side * 1.015, 0.92, 1.10);
    box(0.50, 0.44, 0.10, charcoal, 0, 1.22, 0.02);
    box(0.26, 0.16, 0.10, charcoal, 0, 1.46, -0.01);
    box(1.10, 0.14, 0.20, charcoal, 0, 1.03, 1.95, -0.30);
    box(0.74, 0.035, 0.03, ionSoft, 0, 1.088, 1.85, -0.30);
    for (const side of [-1, 1]) {
      box(0.26, 0.14, 0.36, charcoal, side * 0.64, 1.03, 1.32);
      box(0.035, 0.028, 0.20, winMat, side * 0.46, 1.098, 1.20);
    }
  }

  // ============================================================ shoulder louvers, side vents, markings
  const louverTop = (z, ax, len, wid, n) => {
    const s = stAt(z), w = s[1], side = Math.sign(ax);
    const t = clamp((Math.abs(ax) - w * 0.56) / (w * 0.44), 0, 1);
    const y = (s[2] - 0.04) + t * (s[3] - (s[2] - 0.04)) + 0.050;
    const rz = side * Math.atan((s[3] - (s[2] - 0.04)) / (w * 0.44));
    box(wid + 0.08, 0.035, len + 0.08, charcoal, ax, y, z, 0, 0, rz);
    for (let i = 0; i < n; i++) box(wid, 0.030, (len / n) * 0.42, greyM, ax, y + 0.026, z - len / 2 + (i + 0.5) * (len / n), 0, 0, rz);
  };
  const ventSide = (side, z, frac, len, n) => {
    const s = stAt(z), w = s[1];
    const E = [w, s[3]], C = [w * 1.04, s[4]];
    const px = side * (E[0] + (C[0] - E[0]) * frac) * 1.012, py = E[1] + (C[1] - E[1]) * frac;
    const ang = Math.atan2(E[1] - C[1], C[0] - E[0]);
    const grp = new T.Group(); grp.position.set(px, py, z); grp.rotation.z = -side * ang; tilt.add(grp);
    box(0.34, 0.04, len + 0.06, charcoal, 0, 0, 0, 0, 0, 0, grp);
    for (let i = 0; i < n; i++) box(0.032, 0.045, len * 0.88, greyM, -0.11 + i * 0.055, 0.022, 0, 0, 0, 0, grp);
  };
  for (const side of [-1, 1]) {
    louverTop(2.22, side * 1.62, 0.86, 0.42, 6);
    louverTop(-0.78, side * 1.70, 0.90, 0.42, 6);
    ventSide(side, 1.42, 0.50, 0.64, 5);
    ventSide(side, -1.05, 0.50, 0.64, 5);
    // orange chine markers
    for (const z of [0.42, -1.35, -2.95]) {
      const s = stAt(z);
      box(0.06, 0.045, 0.48, orange, side * (s[1] * 1.04 + 0.012), s[4] + 0.02, z);
    }
    // navigation lights
    const ns = stAt(1.95);
    sphere(0.075, side > 0 ? greenNav : redNav, side * (ns[1] * 1.04 + 0.03), ns[4] + 0.06, 1.95);
    // boarding lamp on the shoulder edge
    const bp = hp(2.25, side, 2);
    sphere(0.07, lanternM, bp[0] * 0.96, bp[1] + 0.075, bp[2] + 0.18);
  }
  // wing louver + tip markers
  for (const side of [-1, 1]) {
    const wg = new T.Group(); wg.position.set(side * 2.86, 0.19, -3.34); wg.rotation.y = -side * 0.50; wg.rotation.z = side * 0.045; tilt.add(wg);
    box(0.46, 0.028, 0.50, charcoal, 0, 0, 0, 0, 0, 0, wg);
    for (let i = 0; i < 5; i++) box(0.045, 0.026, 0.44, greyM, -0.16 + i * 0.08, 0.02, 0, 0, 0, 0, wg);
    box(0.06, 0.05, 0.36, orange, side * 3.40, 0.245, -3.20);
    box(0.05, 0.045, 0.42, orange, side * 2.28, 0.185, -2.55);
  }

  // bow: dark prow slot, headlights, orange corners
  box(0.56, 0.12, 0.36, charcoal, 0, 0.365, 4.80, -0.05);
  for (const side of [-1, 1]) {
    box(0.22, 0.05, 0.07, ionHi, side * 0.30, 0.50, 4.93, -0.05, side * 0.22, 0);
    box(0.26, 0.05, 0.07, orange, side * 0.86, 0.555, 4.40, -0.02, side * -0.24, side * 0.12);
  }

  // ============================================================ dorsal fins, mast, antenna, spoiler
  for (const side of [-1, 1]) {
    box(0.065, 0.34, 0.74, slateM, side * 0.82, 1.26, -3.02, -0.48, 0, side * -0.26);
    box(0.08, 0.055, 0.48, whiteM, side * 0.865, 1.40, -3.14, -0.48, 0, side * -0.26);
    box(0.075, 0.05, 0.14, orange, side * 0.85, 1.35, -2.84, -0.48, 0, side * -0.26);
  }
  box(1.42, 0.05, 0.42, whiteM2, 0, 1.10, -3.62, -0.24);
  cyl(0.018, 0.026, 0.82, 6, steelM, 0.30, 1.46, -2.05);
  box(0.14, 0.08, 0.20, slateM, 0.30, 1.05, -2.05);
  box(0.04, 0.24, 0.22, slateM, -0.32, 1.16, -1.45, -0.18);

  // ============================================================ twin heavy ion turbines (dominate the stern)
  shipRig.props = []; shipRig.propGlow = [];
  for (const side of [-1, 1]) {
    const tx = side * 1.50, ty = 0.34, tz = -4.77;

    // faceted white cowl + dark rear collar + slate armor bands
    zcy(0.99, 0.91, 2.45, 12, PI / 12, whiteM, tx, ty, tz);
    zcy(0.91, 0.87, 0.36, 12, PI / 12, charcoal, tx, ty, tz - 1.34);
    zcy(1.005, 0.985, 0.26, 12, PI / 12, slateM, tx, ty, tz + 0.58);
    zcy(0.935, 0.92, 0.12, 12, PI / 12, slateM, tx, ty, tz - 1.02);
    // cowl side intake vent
    box(0.06, 0.30, 0.78, charcoal, tx + side * 0.945, ty + 0.22, tz - 0.08, 0, 0, side * -0.05);
    for (let i = 0; i < 4; i++) box(0.062, 0.036, 0.66, greyM, tx + side * 0.955, ty + 0.09 + i * 0.08, tz - 0.08, 0, 0, side * -0.05);
    // dorsal shroud over the cowl + fairing blending into the hull shoulder
    box(0.72, 0.12, 1.75, whiteM2, tx, ty + 0.93, tz + 0.22, -0.02);
    box(0.34, 0.11, 0.80, slateM, tx, ty + 0.985, tz - 0.42, -0.08);
    box(1.20, 0.13, 1.35, whiteM, tx - side * 0.44, 1.07, tz + 0.82, -0.08, side * 0.26, side * 0.20);
    box(0.50, 0.30, 1.00, charcoal, tx - side * 0.38, 0.84, tz + 0.78, 0, side * 0.15, 0);
    // cowl outer orange rear slit
    box(0.05, 0.05, 0.55, orange, tx + side * 0.75, ty - 0.585, tz - 0.55);

    // dark belly tray under the cowl (two-tone engine pod like the concept)
    box(0.82, 0.20, 2.15, slateM, tx, ty - 0.86, tz - 0.02);
    box(0.52, 0.16, 1.75, charcoal, tx, ty - 0.99, tz - 0.02);

    // steel nozzle lip + dark inner collar
    torus(0.86, 0.11, 6, 30, steelM, tx, ty, tz - 1.49);
    torus(0.735, 0.055, 6, 26, charcoal, tx, ty, tz - 1.535);

    // recessed dark barrel with glowing core
    const barrelMat = new T.MeshStandardMaterial({ color: 0x070d13, roughness: 0.6, metalness: 0.3, side: T.DoubleSide });
    const bg = new T.CylinderGeometry(0.73, 0.70, 1.0, 20, 1, true); bg.rotateX(PI / 2);
    add(bg, barrelMat, tx, ty, tz - 1.10);
    add(new T.CircleGeometry(0.705, 26), new T.MeshBasicMaterial({ color: 0x0a3a66 }), tx, ty, tz - 0.62, 0, PI, 0);
    // ion rings just inside the nozzle
    torus(0.63, 0.046, 8, 32, ion, tx, ty, tz - 1.47);
    torus(0.42, 0.026, 6, 28, ionHi, tx, ty, tz - 1.48);
    // soft additive back halo behind the fan
    const haloM = new T.MeshBasicMaterial({ color: 0x1668c8, transparent: true, opacity: 0.62, depthWrite: false, blending: T.AdditiveBlending, side: T.DoubleSide });
    add(new T.CircleGeometry(0.68, 26), haloM, tx, ty, tz - 1.02, 0, PI, 0);

    // spinning turbine fan
    const fan = new T.Group(); fan.position.set(tx, ty, tz - 1.26); tilt.add(fan);
    for (let i = 0; i < 12; i++) {
      const h = new T.Group(); h.rotation.z = i / 12 * TAU; fan.add(h);
      box(0.10, 0.54, 0.040, i % 3 === 0 ? ionHi : ion, 0, 0.33, 0, 0.44, 0, 0, h);
    }
    // intense core: additive double glow + white-hot hub
    const coreGlowM = new T.MeshBasicMaterial({ color: 0x38c8ff, transparent: true, opacity: 0.75, depthWrite: false, blending: T.AdditiveBlending, side: T.DoubleSide });
    add(new T.CircleGeometry(0.30, 20), coreGlowM, tx, ty, tz - 1.34, 0, PI, 0);
    sphere(0.20, ionHi, 0, 0, -0.07, 1, 1, 0.8, fan);
    add(new T.ConeGeometry(0.15, 0.30, 10), steelM, 0, 0, -0.20, -PI / 2, 0, 0, fan);
    shipRig.props.push(fan);
    // cold blue spill light on the nozzle lip
    const thrLight = new T.PointLight(0x45d6ff, 1.5, 7.5, 2.0);
    thrLight.position.set(tx, ty, tz - 1.95); tilt.add(thrLight);

    // constant idle glow cone (short) + dynamic exhaust plume
    const idleMat = new T.MeshBasicMaterial({ color: 0x4fdcff, transparent: true, opacity: 0.22, depthWrite: false, blending: T.AdditiveBlending, side: T.DoubleSide });
    const idleCone = add(new T.ConeGeometry(0.46, 1.05, 18, 1, true), idleMat, tx, ty, tz - 1.51 - 0.52, -PI / 2);
    idleCone.castShadow = false;
    const exhaustMat = new T.MeshBasicMaterial({ color: 0x35d8ff, transparent: true, opacity: 0, depthWrite: false, blending: T.AdditiveBlending, side: T.DoubleSide });
    const exhaust = add(new T.ConeGeometry(0.62, 2.3, 22, 1, true), exhaustMat, tx, ty, tz - 1.51 - 1.15, -PI / 2);
    exhaust.castShadow = false; shipRig.propGlow.push(exhaust);
  }

  // rear machinery block between the nacelles with twin auxiliary nozzles
  box(0.96, 0.62, 1.35, charcoal, 0, 0.18, -4.72);
  box(0.70, 0.10, 0.96, greyM, 0, 0.545, -4.72);
  box(0.34, 0.045, 0.10, orange, 0, 0.40, -5.28);
  for (const side of [-1, 1]) {
    zcy(0.18, 0.18, 0.34, 12, 0, charcoal, side * 0.27, 0.16, -5.48);
    torus(0.17, 0.036, 6, 18, steelM, side * 0.27, 0.16, -5.66);
    add(new T.CircleGeometry(0.13, 14), new T.MeshBasicMaterial({ color: 0x0b3552 }), side * 0.27, 0.16, -5.665, 0, PI, 0);
  }

  // ============================================================ black inflatable pontoons (amphibious collar)
  for (const side of [-1, 1]) {
    const pts = [
      new T.Vector3(side * 1.66, -0.06, 3.75),
      new T.Vector3(side * 2.26, -0.14, 2.30),
      new T.Vector3(side * 2.50, -0.19, 0.70),
      new T.Vector3(side * 2.52, -0.21, -0.90),
      new T.Vector3(side * 2.30, -0.21, -2.55),
    ];
    tube(pts, 0.27, rubber, 44, 9);
    sphere(0.275, rubber, side * 1.66, -0.06, 3.75);
    sphere(0.275, rubber, side * 2.30, -0.21, -2.55);
  }

  // ============================================================ landing gear (twin-wheel main + nose)
  cyl(0.055, 0.062, 0.88, 10, steelM, 0, -0.78, 0.98, 0.72);
  cyl(0.040, 0.040, 0.62, 8, slateM, 0, -0.66, 0.38, -0.62);
  box(0.38, 0.075, 0.12, charcoal, 0, -1.02, 1.30);
  for (const s of [-1, 1]) {
    cyl(0.25, 0.25, 0.16, 18, rubber, s * 0.11, -1.02, 1.30, 0, 0, PI / 2);
    cyl(0.115, 0.115, 0.175, 12, steelM, s * 0.11, -1.02, 1.30, 0, 0, PI / 2);
  }
  cyl(0.045, 0.05, 0.62, 8, steelM, 0, -0.55, 3.40, 0.25);
  cyl(0.22, 0.22, 0.14, 16, rubber, 0, -0.82, 3.47, 0, 0, PI / 2);
  cyl(0.10, 0.10, 0.155, 12, steelM, 0, -0.82, 3.47, 0, 0, PI / 2);

  // boarding lamp
  const lanternLight = new T.PointLight(0xffbd6a, 0, 20, 1.8);
  lanternLight.position.set(0, 1.10, 0.35); tilt.add(lanternLight);

  const flagPivot = new T.Group(); tilt.add(flagPivot);
  const flagU = { uTime: { value: 0 }, uBillow: { value: 0.4 }, uNight: { value: 0 } };

  shipRig.seam = null;
  shipRig.lanternLight = lanternLight;
  shipRig.lanternM = lanternM;
  shipRig.winMat = winMat;
  shipRig.portM = portM;
  shipRig.flagPivot = flagPivot;
  shipRig.flagU = flagU;
  shipRig.sails = [];
  shipRig.sailShared = {
    uTime: { value: 0 }, uGlow: { value: 0 }, uNight: { value: 0 },
    uLightDir: { value: new T.Vector3() }, uLightCol: { value: new T.Color() }, uAmbient: { value: new T.Color() },
  };

  const roofY = 0.94;
  root.userData.onClick = (p) => hornAndWave(p);
  root.scale.setScalar(SHIP_SCALE);
  shipRig.root = root; shipRig.tilt = tilt; shipRig.roofY = roofY;
}

const SHIP_VARIANT = (() => {
  try {
    const q = new URLSearchParams(location.search).get('ship');
    if (q === '2' || q === 'assault') return 'assault';
    if (q === '1' || q === 'explorer') return 'explorer';
    return localStorage.getItem('glassSeaShipVariant') === 'assault' ? 'assault' : 'explorer';
  } catch { return 'explorer'; }
})();
function buildShip() {
  if (SHIP_VARIANT === 'assault') buildShipAssault();
  else buildShipExplorer();
}

// ------------------------------------------------------------------ captain
const capRig = {};
function buildCaptain() {
  const g = new T.Group();
  g.position.set(0, shipRig.roofY + 0.07, 0.35);
  shipRig.tilt.add(g);
  capRig.root = g;
  const pivot = new T.Group(); pivot.position.y = 0; g.add(pivot); capRig.pivot = pivot;

  // body with apricot → cream gradient and soft rim glow
  const bodyGeo = new T.SphereGeometry(0.5, 24, 18);
  {
    const p = bodyGeo.attributes.position, col = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i) / 0.5, z = p.getZ(i) / 0.5;
      const t = smooth(-0.55, 0.65, y);
      _c1.set(0xffe1b0).lerp(_c2.set(0xff8e4c), t);
      const belly = smooth(0.1, 0.9, z) * smooth(0.2, -0.7, y) * 0.55;
      _c1.lerp(_c2.set(0xfff1d6), belly);
      col[i * 3] = _c1.r; col[i * 3 + 1] = _c1.g; col[i * 3 + 2] = _c1.b;
    }
    bodyGeo.setAttribute('color', new T.BufferAttribute(col, 3));
  }
  const bodyMat = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.58, metalness: 0.0 });
  bodyMat.onBeforeCompile = (sh) => {
    sh.uniforms.uRim = { value: 0.55 };
    sh.fragmentShader = 'uniform float uRim;\n' + sh.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      float rimGlow = pow(1.0 - clamp(abs(dot(normalize(vNormal), normalize(vViewPosition))), 0.0, 1.0), 2.3);
      totalEmissiveRadiance += vec3(1.0, 0.60, 0.34) * rimGlow * uRim;`);
  };
  bodyMat.customProgramCacheKey = () => 'capbody';
  const body = new T.Mesh(bodyGeo, bodyMat); body.scale.set(1.0, 1.16, 0.94); body.position.y = 0.62; body.castShadow = true;
  pivot.add(body); capRig.body = body;

  // eyes
  const whiteM = new T.MeshStandardMaterial({ color: 0xffffff, roughness: 0.25 });
  const blackM = new T.MeshStandardMaterial({ color: 0x161b22, roughness: 0.3 });
  capRig.eyes = []; capRig.pupils = [];
  for (const s of [-1, 1]) {
    const e = new T.Mesh(new T.SphereGeometry(0.135, 14, 12), whiteM); e.position.set(s * 0.2, 0.94, 0.355); pivot.add(e);
    const pu = new T.Mesh(new T.SphereGeometry(0.066, 10, 10), blackM); pu.position.set(s * 0.2, 0.95, 0.46); pivot.add(pu);
    const hl = new T.Mesh(new T.SphereGeometry(0.022, 6, 6), whiteM); hl.position.set(s * 0.2 + 0.03, 0.985, 0.51); pivot.add(hl);
    capRig.eyes.push(e); capRig.pupils.push(pu);
  }
  // cheeks & mouth
  const cheekM = new T.MeshStandardMaterial({ color: 0xffa88a, roughness: 0.7 });
  for (const s of [-1, 1]) { const c = new T.Mesh(new T.SphereGeometry(0.085, 10, 8), cheekM); c.scale.set(1, 0.7, 0.35); c.position.set(s * 0.36, 0.72, 0.34); pivot.add(c); }
  const lipM = new T.MeshStandardMaterial({ color: 0xd9583f, roughness: 0.5 });
  const mouth = new T.Mesh(new T.SphereGeometry(0.1, 12, 10), lipM); mouth.scale.set(1.9, 0.42, 0.55); mouth.position.set(0, 0.66, 0.455); pivot.add(mouth); capRig.mouth = mouth;

  // fins
  const finM = new T.MeshStandardMaterial({ color: 0xff9a58, roughness: 0.6 });
  capRig.fins = [];
  for (const s of [-1, 1]) {
    const fp = new T.Group(); fp.position.set(s * 0.48, 0.62, 0.08); pivot.add(fp);
    const f = new T.Mesh(new T.SphereGeometry(0.17, 12, 10), finM); f.scale.set(0.32, 1.05, 0.7); f.position.set(s * 0.1, -0.1, 0); fp.add(f);
    fp.userData.side = s; capRig.fins.push(fp);
  }
  // tail
  const tail = new T.Group(); tail.position.set(0, 0.5, -0.42); pivot.add(tail);
  for (const s of [-1, 1]) { const l = new T.Mesh(new T.SphereGeometry(0.2, 12, 10), finM); l.scale.set(0.34, 0.95, 0.7); l.position.set(s * 0.14, 0.08, -0.16); l.rotation.z = s * 0.5; tail.add(l); }
  capRig.tail = tail;
  // dorsal tuft
  const dorsal = new T.Mesh(new T.ConeGeometry(0.14, 0.34, 8), finM); dorsal.position.set(0, 1.14, -0.2); dorsal.rotation.x = -0.5; pivot.add(dorsal);

  // hat
  const hat = new T.Group(); hat.position.set(0, 1.27, 0.02); hat.rotation.z = -0.08; hat.rotation.x = -0.06; pivot.add(hat);
  const hatNavy = new T.MeshStandardMaterial({ color: 0x22344d, roughness: 0.6 });
  const hatAmber = new T.MeshStandardMaterial({ color: 0xe6a23c, roughness: 0.5 });
  const brim = new T.Mesh(new T.CylinderGeometry(0.5, 0.56, 0.075, 22), hatNavy); hat.add(brim);
  const crown = new T.Mesh(new T.CylinderGeometry(0.3, 0.37, 0.3, 22), hatNavy); crown.position.y = 0.18; crown.castShadow = true; hat.add(crown);
  const band = new T.Mesh(new T.CylinderGeometry(0.372, 0.378, 0.085, 22), hatAmber); band.position.y = 0.065; hat.add(band);
  const badge = new T.Mesh(new T.CircleGeometry(0.075, 12), new T.MeshStandardMaterial({ color: 0xffd36b, roughness: 0.35, metalness: 0.3 })); badge.position.set(0, 0.19, 0.325); badge.rotation.x = -0.16; hat.add(badge);
  // goggles on the hat
  const gogM = new T.MeshStandardMaterial({ color: 0xe6a23c, roughness: 0.5 });
  const lensM = new T.MeshBasicMaterial({ color: 0x8df4ff });
  for (const s of [-1, 1]) {
    const tg = new T.Mesh(new T.TorusGeometry(0.085, 0.03, 8, 16), gogM); tg.position.set(s * 0.13, 0.2, 0.3); tg.rotation.x = -0.16; hat.add(tg);
    const ln = new T.Mesh(new T.CircleGeometry(0.075, 14), lensM); ln.position.set(s * 0.13, 0.2, 0.295); ln.rotation.x = -0.16; hat.add(ln);
  }
  capRig.hat = hat;
  // scarf
  const scarf = new T.Mesh(new T.TorusGeometry(0.36, 0.075, 8, 24), new T.MeshStandardMaterial({ color: 0xe8633a, roughness: 0.6 }));
  scarf.rotation.x = PI / 2; scarf.position.y = 0.42; pivot.add(scarf);

  // props
  const props = {};
  {
    const rod = new T.Group();
    const stick = new T.Mesh(new T.CylinderGeometry(0.018, 0.025, 1.7, 6), new T.MeshStandardMaterial({ color: 0x6b4a2e, roughness: 0.7 }));
    stick.position.y = 0.85; rod.add(stick);
    const bob = new T.Mesh(new T.SphereGeometry(0.07, 8, 8), new T.MeshStandardMaterial({ color: 0xff6a44 })); bob.position.y = 1.72; rod.add(bob);
    rod.position.set(0.62, 0.5, 0.3); rod.rotation.z = -0.9; rod.rotation.x = 0.35; pivot.add(rod); rod.visible = false; props.rod = rod;
    const book = new T.Mesh(new T.BoxGeometry(0.34, 0.07, 0.26), new T.MeshStandardMaterial({ color: 0xb8763a, roughness: 0.7 })); book.position.set(0, 0.5, 0.52); book.rotation.x = 0.5; pivot.add(book); book.visible = false; props.book = book;
    const sand = new T.Group();
    const b1 = new T.Mesh(new T.BoxGeometry(0.24, 0.05, 0.2), new T.MeshStandardMaterial({ color: 0xe9c98c })); sand.add(b1);
    const b2 = new T.Mesh(new T.BoxGeometry(0.25, 0.035, 0.21), new T.MeshStandardMaterial({ color: 0x7db35a })); b2.position.y = 0.04; sand.add(b2);
    const b3 = new T.Mesh(new T.BoxGeometry(0.24, 0.05, 0.2), new T.MeshStandardMaterial({ color: 0xe9c98c })); b3.position.y = 0.08; sand.add(b3);
    sand.position.set(0.5, 0.62, 0.35); sand.rotation.set(0.3, 0.2, -0.5); pivot.add(sand); sand.visible = false; props.sandwich = sand;
    const mug = new T.Mesh(new T.CylinderGeometry(0.08, 0.07, 0.14, 10), new T.MeshStandardMaterial({ color: 0xf1e6cf, roughness: 0.5 })); mug.position.set(-0.5, 0.62, 0.35); pivot.add(mug); mug.visible = false; props.mug = mug;
  }
  capRig.props = props;
  pivot.userData.onClick = (p) => hornAndWave(p);
}

// ------------------------------------------------------------------ islands: definitions, geometry, pools
const CELL = 170, RANGE = 4;
const POOLS = {};
let islandMat = null;

const HERO_DEF = { key: '0,1', x: 16, z: 104, r: 31, seed: 4242, palms: 9, rocks: 5, bushes: 9, grass: 26, landmark: 'skull', chest: true, fixed: true, hero: true, sign: true };
const FIXED_DEFS = {
  '1,1': { key: '1,1', x: 108, z: 148, r: 25, seed: 911, palms: 4, rocks: 4, bushes: 6, grass: 16, landmark: 'lighthouse', chest: false, fixed: true },
  '-1,1': { key: '-1,1', x: -92, z: 92, r: 21, seed: 1337, palms: 3, rocks: 4, bushes: 5, grass: 14, landmark: 'spire', chest: true, fixed: true },
  '0,1': HERO_DEF,
  '0,0': null, '1,0': null, '-1,0': null, '0,-1': null, '1,-1': null, '-1,-1': null,
};
function cellDef(i, j) {
  const key = i + ',' + j;
  if (key in FIXED_DEFS) return FIXED_DEFS[key];
  const r = rngFrom((i * 92837111) ^ (j * 689287499) ^ 0x51ed27);
  if (r() > 0.22) return null;
  const x = i * CELL + (r() - 0.5) * CELL * 0.46;
  const z = j * CELL + (r() - 0.5) * CELL * 0.46;
  if (Math.hypot(x, z) < 118) return null;
  const radius = 15 + r() * 11;
  const seed = Math.floor(r() * 99999);
  const lmR = r();
  let landmark = 'none';
  if (lmR < 0.07) landmark = 'lighthouse'; else if (lmR < 0.15) landmark = 'skull'; else if (lmR < 0.42) landmark = 'spire';
  return { key, x, z, r: radius, seed, palms: 3 + Math.floor(r() * 4), rocks: 3 + Math.floor(r() * 3), bushes: 5 + Math.floor(r() * 5), grass: 14 + Math.floor(r() * 10), landmark, chest: r() < 0.34, sign: r() < 0.2 };
}

function islandShape(def, a) {
  const sd = def.seed;
  return 1.0 + 0.15 * Math.sin(a * 3 + sd * 0.011) + 0.09 * Math.sin(a * 5 + sd * 0.027) + 0.05 * Math.sin(a * 8 + sd * 0.07);
}
function islandH(def) { return def.r * 0.24 + 1.8; }
// point on island: rn 0..1 (land) → {x, z, h}
function islandPoint(def, rn, a) {
  const wob = islandShape(def, a), R = def.r * 0.8 * wob, rr = rn * R;
  const H = islandH(def);
  const ca = Math.cos(a), sa = Math.sin(a);
  // fluted volcanic ribs radiating from the crown
  const rf = fbm2(ca * 2.6 + def.seed * 0.013, sa * 2.6 + 3.1);
  const ridge = 1 - Math.abs(rf * 2 - 1);
  let h = H * Math.pow(Math.max(Math.cos(rn * PI / 2), 0), 1.6);
  h *= 0.70 + 0.46 * ridge + 0.14 * ridge * ridge;
  // offset shoulder peak so the silhouette is asymmetric
  const pa = def.seed * 0.71, px = Math.cos(pa) * R * 0.36, pz = Math.sin(pa) * R * 0.36;
  const d2 = Math.hypot(ca * rr - px, sa * rr - pz) / Math.max(R, 0.001);
  h += H * 0.34 * Math.pow(Math.max(1 - d2 * 2.3, 0), 1.8);
  h += (fbm2(rr * 0.085 + def.seed * 0.007, rr * 0.07) - 0.5) * 1.8 * (1 - rn * 0.8);
  h -= rn * rn * 0.9;
  return { x: ca * rr, z: sa * rr, h };
}
function buildIslandGeo(def) {
  const mb = new MeshBuilder();
  const S = 36, LAND = 11, RINGS = LAND + 2, R = def.r, H = islandH(def);
  const grid = [];
  for (let ri = 0; ri <= RINGS; ri++) {
    const row = [];
    for (let si = 0; si < S; si++) {
      const a = si / S * TAU;
      const wob = islandShape(def, a);
      if (ri <= LAND) {
        const rn = (ri / LAND) * 0.80;
        const p = islandPoint(def, rn, a);
        row.push([p.x, p.h, p.z]);
      } else {
        const u = (ri - LAND) / 2; // 1 → 2
        const rr = R * wob * (0.80 + 0.12 * u) * 0.96 + u * 2.0;
        row.push([Math.cos(a) * rr, -0.9 - u * 1.9, Math.sin(a) * rr]);
      }
    }
    grid.push(row);
  }
  const cSand = 0xf2e2b8, cWet = 0xd6bd8c, cGrass = 0x8fc262, cJungle = 0x4c8a48, cMoss = 0x6aa653;
  const cRock = 0x978b7c, cRockD = 0x6c6662, cRockW = 0xb09a80, cBed = 0xe6d6ad, cBedDeep = 0xcbbd98;
  for (let ri = 0; ri < RINGS; ri++) {
    for (let si = 0; si < S; si++) {
      const s2 = (si + 1) % S;
      const A = grid[ri][si], B = grid[ri][s2], C = grid[ri + 1][s2], D = grid[ri + 1][si];
      const tris = (ri === 0) ? [[A, C, D]] : [[A, C, D], [A, B, C]];
      for (const tr of tris) {
        const ym = (tr[0][1] + tr[1][1] + tr[2][1]) / 3, xm = (tr[0][0] + tr[1][0] + tr[2][0]) / 3, zm = (tr[0][2] + tr[1][2] + tr[2][2]) / 3;
        // face normal: tells cliffs apart from meadows
        const ux = tr[1][0] - tr[0][0], uy = tr[1][1] - tr[0][1], uz = tr[1][2] - tr[0][2];
        const vx = tr[2][0] - tr[0][0], vy = tr[2][1] - tr[0][1], vz = tr[2][2] - tr[0][2];
        const fnx = uy * vz - uz * vy, fny = uz * vx - ux * vz, fnz = ux * vy - uy * vx;
        const ny = Math.abs(fny) / (Math.hypot(fnx, fny, fnz) || 1);
        const steep = 1 - smooth(0.50, 0.88, ny);
        const n = fbm2(xm * 0.09 + def.seed, zm * 0.09 + 5.0);
        const nA = fbm2(xm * 0.23 + 7.7, zm * 0.23 + 1.9) - 0.5;
        const nB = fbm2(xm * 0.61 + 3.1, zm * 0.61 + 8.4) - 0.5;
        const nC = hash2(xm * 1.31 + 0.7, zm * 1.31 + 2.3) - 0.5;
        const hN = clamp(ym / Math.max(H, 0.01), 0, 1);
        let col, shade = 1 + nA * 0.32 + nB * 0.15 + nC * 0.07;
        if (ym < -1.35) col = cBedDeep;
        else if (ym < 0.0) col = cBed;
        else if (ym < 0.22) col = cWet;
        else if ((steep > 0.34 || hN > 0.70) && ym > 0.9) {
          // volcanic cliff & rocky crown: banded strata with mossy ledges
          const strata = 0.5 + 0.5 * Math.sin(ym * 2.7 + nA * 7.0 + n * 3.0);
          col = _c2.set(cRockD).lerp(_c1.set(cRockW), strata * 0.72 + nB * 0.36).getHex();
          if (ny > 0.62 && n > 0.46) col = cMoss;
        }
        else if (ym < 1.35 + n * 0.9 && ym < H * 0.46) col = cSand;
        else {
          col = _c2.set(cGrass).lerp(_c1.set(cJungle), smooth(0.35, 0.8, hN) * 0.8 + smooth(0.48, 0.68, n) * 0.3).getHex();
        }
        // baked tonal variation + soft ambient occlusion: gullies and lower slopes sit in shade,
        // crests and sun-facing shoulders lift — breaks up the flat single-colour facets
        if (ym > 0.22) {
          // base of the hill sits in the shade of the canopy, ridge tops catch light
          shade *= 0.68 + 0.30 * smooth(0.05, 0.58, hN) + Math.max(0, hN - 0.72) * 0.50;
          // radial gullies: sample the height field around the facet to see if it is a fold or a shoulder
          const d2 = Math.hypot(xm, zm) || 1;
          const hOut = islandPoint(def, clamp((d2 + 2.0) / Math.max(R * 0.8, 1), 0, 1), Math.atan2(zm, xm)).h;
          shade *= clamp(0.90 + (ym - hOut) * 0.11, 0.76, 1.10);
          shade *= 1 + steep * 0.09 * clamp((ym - hOut) * 0.6, -0.5, 0.8);
        } else {
          // wet-sand band gradient toward the waterline
          shade *= 0.86 + 0.14 * smooth(0.0, 0.9, ym);
        }
        mb.tri(tr[0], tr[1], tr[2], _c2.set(col).multiplyScalar(clamp(shade, 0.52, 1.32)));
      }
    }
  }
  return mb.build();
}

// ---- foliage geometry
function buildPalmGeo(rand) {
  const mb = new MeshBuilder();
  const H = 4.1 + rand() * 0.9, bendX = 0.3 + rand() * 0.55, bendZ = (rand() - 0.5) * 0.5;
  const segs = 7, sides = 6;
  const cx = t => bendX * t * t, cz = t => bendZ * t * t;
  for (let s = 0; s < segs; s++) {
    const t0 = s / segs, t1 = (s + 1) / segs, y0 = H * t0, y1 = H * t1, r0 = lerp(0.33, 0.18, t0), r1 = lerp(0.33, 0.18, t1);
    const col = s % 2 ? 0xd49c5e : 0xb47a41, w0 = 0.05 * t0, w1 = 0.05 * t1;
    for (let k = 0; k < sides; k++) {
      const a0 = k / sides * TAU, a1 = (k + 1) / sides * TAU;
      const P = (t, y, r, a) => [cx(t) + Math.cos(a) * r, y, cz(t) + Math.sin(a) * r];
      mb.quad(P(t0, y0, r0, a0), P(t1, y1, r1, a0), P(t1, y1, r1, a1), P(t0, y0, r0, a1), col, w0, w1, w1, w0);
    }
  }
  const topX = cx(1), topY = H, topZ = cz(1);
  const leaves = 7;
  for (let i = 0; i < leaves; i++) {
    const ang = i / leaves * TAU + rand() * 0.5, len = 2.0 + rand() * 0.6, lift = 0.28 + rand() * 0.34, droop = 0.72 + rand() * 0.25;
    const dx = Math.cos(ang), dz = Math.sin(ang), px = -dz, pz = dx, steps = 4;
    let prevL = null, prevR = null, prevM = null, prevU = 0;
    for (let s = 0; s <= steps; s++) {
      const u = s / steps, d = len * u;
      const yy = topY + Math.sin(lift) * d * 0.62 - droop * d * d * 0.33;
      const w = 0.44 * (1 - u * 0.9) + 0.03;
      const x = topX + dx * d, z = topZ + dz * d;
      const Lp = [x + px * w, yy - 0.06, z + pz * w], Rp = [x - px * w, yy - 0.06, z - pz * w], Mp = [x, yy + 0.07 * Math.sin(u * PI), z];
      if (s > 0) {
        const col = u < 0.55 ? 0x3e9153 : 0x7ec566, wa = prevU * 1.15, wb = u * 1.15;
        mb.quad(prevL, Lp, Mp, prevM, col, wa, wb, wb, wa);
        mb.quad(prevM, Mp, Rp, prevR, col, wa, wb, wb, wa);
      }
      prevL = Lp; prevR = Rp; prevM = Mp; prevU = u;
    }
  }
  return mb.build();
}
function buildRockGeo(rand) {
  const mb = new MeshBuilder();
  const ico = new T.IcosahedronGeometry(1, 1);
  const p = ico.attributes.position, v = new T.Vector3();
  const seed = rand() * 100;
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const k = hash2(Math.round(v.x * 9.7) + seed, Math.round(v.y * 11.3) + Math.round(v.z * 8.1));
    const s = 0.78 + k * 0.42;
    p.setXYZ(i, v.x * s, v.y * s * 0.82, v.z * s);
  }
  mb.addGeo(ico, null, (tri) => {
    const ym = (tri[0][1] + tri[1][1] + tri[2][1]) / 3;
    const n = hash2(tri[0][0] * 3.1 + seed, tri[0][2] * 2.7);
    if (ym > 0.26 + n * 0.18) return n > 0.5 ? 0x6f9d59 : 0x5f8f52;
    return n > 0.5 ? 0x99948a : 0x8a867d;
  });
  return mb.build();
}
function buildBushGeo(rand) {
  const mb = new MeshBuilder();
  const blobs = 3 + Math.floor(rand() * 2);
  for (let i = 0; i < blobs; i++) {
    const a = rand() * TAU, d = i === 0 ? 0 : 0.42 + rand() * 0.3, s = i === 0 ? 0.62 : 0.4 + rand() * 0.22;
    const g = new T.IcosahedronGeometry(1, 1);
    mb.addGeo(g, mat4(Math.cos(a) * d, s * 0.62, Math.sin(a) * d, s, s * 0.82, s, rand(), rand(), 0), i % 2 ? 0x4c8c4d : 0x5c9c54);
  }
  const fl = 3 + Math.floor(rand() * 3);
  const fcols = [0xff7d5c, 0xffd166, 0xfff1e0, 0xff9ab0];
  for (let i = 0; i < fl; i++) {
    const a = rand() * TAU, d = rand() * 0.7;
    mb.addGeo(new T.OctahedronGeometry(0.11, 0), mat4(Math.cos(a) * d, 0.72 + rand() * 0.3, Math.sin(a) * d, 1.15), fcols[Math.floor(rand() * fcols.length)]);
  }
  return mb.build();
}
// ---- Ghibli-style round broadleaf tree: leaning trunk + layered puffy crown with baked soft shading
function buildPuffTreeGeo(rand) {
  const mb = new MeshBuilder();
  const H = 1.9 + rand() * 0.5, bend = (rand() - 0.5) * 0.6;
  const cx = t => bend * t * t;
  for (let s = 0; s < 4; s++) {
    const t0 = s / 4, t1 = (s + 1) / 4, y0 = H * t0, y1 = H * t1, r0 = lerp(0.30, 0.17, t0), r1 = lerp(0.30, 0.17, t1);
    const col = s % 2 ? 0x9a7550 : 0x86633f, sides = 6;
    for (let k = 0; k < sides; k++) {
      const a0 = k / sides * TAU, a1 = (k + 1) / sides * TAU;
      const P = (t, y, r, a) => [cx(t) + Math.cos(a) * r, y, Math.sin(a) * r];
      mb.quad(P(t0, y0, r0, a0), P(t1, y1, r1, a0), P(t1, y1, r1, a1), P(t0, y0, r0, a1), col, t0 * 0.1, t1 * 0.1, t1 * 0.1, t0 * 0.1);
    }
  }
  const topX = cx(1), blobs = [{ x: topX, y: H + 1.05, z: 0, r: 1.62 }];
  const ring = 5 + Math.floor(rand() * 2);
  for (let i = 0; i < ring; i++) {
    const a = i / ring * TAU + rand() * 0.5, d = 0.95 + rand() * 0.45, r = 0.85 + rand() * 0.38;
    blobs.push({ x: topX + Math.cos(a) * d, y: H + 0.78 + (rand() - 0.3) * 0.8, z: Math.sin(a) * d, r });
  }
  for (let i = 0; i < 2; i++) blobs.push({ x: topX + (rand() - 0.5) * 0.9, y: H + 1.85 + rand() * 0.35, z: (rand() - 0.5) * 0.9, r: 0.85 + rand() * 0.3 });
  const cy = H + 1.0;
  for (const b of blobs) {
    mb.addGeo(new T.IcosahedronGeometry(1, 1), mat4(b.x, b.y, b.z, b.r, b.r * 0.86, b.r, rand() * 0.4, rand() * 3, 0), (tri) => {
      const my = (tri[0][1] + tri[1][1] + tri[2][1]) / 3 - cy, mz = (tri[0][2] + tri[1][2] + tri[2][2]) / 3;
      const k = clamp(0.5 + my * 0.42 + mz * 0.06, 0, 1);
      if (k > 0.68) return 0x9ad86c;
      if (k > 0.36) return 0x6cb65e;
      return 0x41885a;
    }, (x, y) => clamp((y - H) / 2.6, 0, 1) * 0.55);
  }
  return mb.build();
}
// ---- wildflower tufts: leaning stems with a faceted blossom head
function buildFlowersGeo(rand) {
  const mb = new MeshBuilder();
  const cols = [0xffd95e, 0xfff6ea, 0xff8fa8, 0xff9e58, 0xb9a2f2];
  const n = 4 + Math.floor(rand() * 3);
  for (let i = 0; i < n; i++) {
    const a = rand() * TAU, d = rand() * 0.55, x = Math.cos(a) * d, z = Math.sin(a) * d, h = 0.34 + rand() * 0.34;
    const lx = (rand() - 0.5) * 0.22, lz = (rand() - 0.5) * 0.22, w = 0.035;
    mb.tri([x - w, 0, z], [x + w, 0, z], [x + lx, h, z + lz], 0x5f9f55, 0, 0, 0.7);
    const col = cols[Math.floor(rand() * cols.length)];
    mb.addGeo(new T.OctahedronGeometry(0.105, 0), mat4(x + lx, h + 0.03, z + lz, 1.2, 0.55, 1.2, rand(), rand() * 3, 0), col, (px, py) => clamp(py / 0.8, 0, 1) * 0.8);
    mb.addGeo(new T.OctahedronGeometry(0.045, 0), mat4(x + lx, h + 0.085, z + lz, 1, 0.8, 1), 0xffc94a);
  }
  return mb.build();
}
function buildGrassGeo(rand) {
  const mb = new MeshBuilder();
  for (let i = 0; i < 6; i++) {
    const a = rand() * TAU, x = Math.cos(a) * 0.14, z = Math.sin(a) * 0.14, h = 0.6 + rand() * 0.55, lean = 0.25 + rand() * 0.3;
    const dx = Math.cos(a + 1.3), dz = Math.sin(a + 1.3), w = 0.05;
    const tip = [x + Math.cos(a) * lean * h, h, z + Math.sin(a) * lean * h];
    const col = i % 2 ? 0x9bd06c : 0x7fbd62;
    mb.tri([x - dx * w, 0, z - dz * w], [x + dx * w, 0, z + dz * w], tip, col, 0, 0, 1.0);
  }
  return mb.build();
}
function buildJunkGeos(rand) {
  // bottle
  const bot = new MeshBuilder();
  bot.addGeo(new T.CylinderGeometry(0.11, 0.13, 0.46, 7), mat4(0, 0.23, 0), 0xd6eef0);
  bot.addGeo(new T.CylinderGeometry(0.045, 0.07, 0.16, 6), mat4(0, 0.54, 0), 0xd6eef0);
  bot.addGeo(new T.CylinderGeometry(0.05, 0.05, 0.05, 6), mat4(0, 0.64, 0), 0xf06a3c);
  // drum
  const dr = new MeshBuilder();
  dr.addGeo(new T.CylinderGeometry(0.3, 0.3, 0.8, 9), mat4(0, 0.3, 0), 0xc8553a);
  dr.addGeo(new T.CylinderGeometry(0.315, 0.315, 0.09, 9), mat4(0, 0.42, 0), 0xeadfc8);
  dr.addGeo(new T.CylinderGeometry(0.315, 0.315, 0.09, 9), mat4(0, 0.12, 0), 0xeadfc8);
  // crate
  const cr = new MeshBuilder();
  cr.addGeo(new T.BoxGeometry(0.62, 0.56, 0.62), mat4(0, 0.22, 0, 1, 1, 1, 0.1, 0.4, 0.08), 0xb98a55);
  cr.addGeo(new T.BoxGeometry(0.66, 0.1, 0.66), mat4(0, 0.2, 0, 1, 1, 1, 0.1, 0.4, 0.08), 0x8f673e);
  return { bottle: bot.build(), drum: dr.build(), crate: cr.build() };
}

// ---- instanced pool helper
function makePool(name, geo, mat, cap, opts) {
  opts = opts || {};
  const mesh = new T.InstancedMesh(geo, mat, cap);
  mesh.frustumCulled = false;
  mesh.castShadow = !!opts.cast; mesh.receiveShadow = !!opts.receive;
  mesh.renderOrder = opts.order || 0;
  const zero = new T.Matrix4().makeScale(0.0001, 0.0001, 0.0001);
  for (let i = 0; i < cap; i++) { mesh.setMatrixAt(i, zero); mesh.setColorAt(i, _white); }
  mesh.instanceMatrix.needsUpdate = true; if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  scene.add(mesh);
  const pool = {
    name, mesh, cap, next: 0, free: [], data: new Array(cap).fill(null),
    alloc() { return this.free.length ? this.free.pop() : (this.next < cap ? this.next++ : -1); },
    release(i) { if (i < 0) return; mesh.setMatrixAt(i, zero); mesh.instanceMatrix.needsUpdate = true; this.free.push(i); this.data[i] = null; },
    set(i, d) { // d: {x,y,z,ry,s,tx,tz, g, ox,oz, tint}
      this.data[i] = d;
      composeSlot(this.mesh, i, d, d.g === undefined ? 1 : d.g);
    },
    dirty() { mesh.instanceMatrix.needsUpdate = true; if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true; },
  };
  POOLS[name] = pool;
  return pool;
}
function composeSlot(mesh, i, d, g) {
  if (g <= 0.001) { _m.makeScale(0.0001, 0.0001, 0.0001); mesh.setMatrixAt(i, _m); return; }
  _e.set(d.tx || 0, d.ry || 0, d.tz || 0); _q.setFromEuler(_e);
  _p.set((d.ox || 0) + d.x * g, d.y * g, (d.oz || 0) + d.z * g);
  const s = d.s * g; _s.set(s, s, s);
  _m.compose(_p, _q, _s); mesh.setMatrixAt(i, _m);
}

// ------------------------------------------------------------------ landmarks
function buildSkullGeo() {
  const mb = new MeshBuilder();
  const rockA = 0xa39d91, rockB = 0x948e83, rockC = 0x8b867c;
  const ico = new T.IcosahedronGeometry(1, 1);
  const deform = (geo, s) => { const p = geo.attributes.position, v = new T.Vector3(); for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); const k = 0.88 + 0.24 * hash2(Math.round(v.x * 8 + s) , Math.round(v.y * 8 + v.z * 5)); p.setXYZ(i, v.x * k, v.y * k, v.z * k); } return geo; };
  mb.addGeo(deform(ico.clone(), 1), mat4(0, 0.15, 0, 1.0, 1.02, 0.96), rockA);
  mb.addGeo(deform(ico.clone(), 2), mat4(-0.52, -0.42, 0.42, 0.46, 0.44, 0.44), rockB);
  mb.addGeo(deform(ico.clone(), 3), mat4(0.52, -0.42, 0.42, 0.46, 0.44, 0.44), rockB);
  mb.addGeo(new T.BoxGeometry(0.92, 0.5, 0.72), mat4(0, -0.95, 0.22, 1, 1, 1, 0.12), rockC);
  // brow ridge
  mb.addGeo(new T.BoxGeometry(1.25, 0.2, 0.4), mat4(0, 0.5, 0.68, 1, 1, 1, 0.25), rockB);
  // nose (heart-ish)
  mb.addGeo(new T.ConeGeometry(0.14, 0.26, 3), mat4(0, -0.18, 0.9, 1, 1, 0.5, PI + 0.2, 0, PI), 0x1b2026);
  // teeth
  for (let i = 0; i < 5; i++) mb.addGeo(new T.BoxGeometry(0.13, 0.17, 0.08), mat4(-0.3 + i * 0.15, -0.72, 0.62, 1, 1, 1, 0.1), 0xefe6cf);
  // moss cap
  mb.addGeo(deform(ico.clone(), 5), mat4(0.05, 0.86, -0.08, 0.95, 0.3, 0.85), 0x6d9c58);
  return mb.build();
}
function buildLighthouseGeo() {
  const mb = new MeshBuilder();
  const H = 11, segs = 8;
  for (let s = 0; s < segs; s++) {
    const t0 = s / segs, t1 = (s + 1) / segs, r0 = lerp(2.0, 1.3, t0), r1 = lerp(2.0, 1.3, t1);
    const col = s % 2 ? 0xf4ede0 : 0xe8633a;
    for (let k = 0; k < 10; k++) {
      const a0 = k / 10 * TAU, a1 = (k + 1) / 10 * TAU;
      mb.quad([Math.cos(a0) * r0, H * t0, Math.sin(a0) * r0], [Math.cos(a0) * r1, H * t1, Math.sin(a0) * r1], [Math.cos(a1) * r1, H * t1, Math.sin(a1) * r1], [Math.cos(a1) * r0, H * t0, Math.sin(a1) * r0], col);
    }
  }
  mb.addGeo(new T.CylinderGeometry(1.9, 1.9, 0.3, 12), mat4(0, H + 0.15, 0), 0x2a3947);
  mb.addGeo(new T.ConeGeometry(1.6, 1.7, 12), mat4(0, H + 2.75, 0), 0xe8633a);
  mb.addGeo(new T.CylinderGeometry(0.9, 0.9, 0.35, 12), mat4(0, H + 1.85, 0), 0x2a3947);
  // door + frame
  mb.addGeo(new T.BoxGeometry(0.78, 1.34, 0.10), mat4(0, 0.67, 1.97), 0xf4ede0);
  mb.addGeo(new T.BoxGeometry(0.60, 1.18, 0.12), mat4(0, 0.59, 2.02), 0x3a2a1e);
  // spiral windows alternating around the shaft
  const winAt = (t, ang) => {
    const r = lerp(2.0, 1.3, t) + 0.03, y = H * t;
    mb.addGeo(new T.BoxGeometry(0.46, 0.62, 0.08), mat4(Math.cos(ang) * r, y, Math.sin(ang) * r, 1, 1, 1, 0, -ang + PI / 2, 0), 0xf4ede0);
    mb.addGeo(new T.BoxGeometry(0.32, 0.48, 0.10), mat4(Math.cos(ang) * (r + 0.03), y, Math.sin(ang) * (r + 0.03), 1, 1, 1, 0, -ang + PI / 2, 0), 0x27353f);
  };
  winAt(0.30, 0.0); winAt(0.52, 2.3); winAt(0.74, -2.1);
  return mb.build();
}
function buildSpireGeo(rand) {
  const mb = new MeshBuilder();
  const ico = new T.IcosahedronGeometry(1, 1);
  const layers = 3;
  for (let i = 0; i < layers; i++) {
    const s = 1 - i * 0.27, y = i * 3.3 * s, g = ico.clone(), p = g.attributes.position, v = new T.Vector3();
    for (let k = 0; k < p.count; k++) { v.fromBufferAttribute(p, k); const j = 0.8 + 0.45 * hash2(Math.round(v.x * 7 + i * 3), Math.round(v.y * 6 + v.z * 7)); p.setXYZ(k, v.x * j, v.y * j * 1.25, v.z * j); }
    mb.addGeo(g, mat4((rand() - 0.5) * 1.2 * i, 2.2 + y, (rand() - 0.5) * 1.2 * i, 2.2 * s, 2.8 * s, 2.2 * s, 0, rand() * 3, 0), (tri) => {
      const ym = (tri[0][1] + tri[1][1] + tri[2][1]) / 3;
      return ym > 5 + i * 1.2 ? 0x6f9d59 : 0x9b968c;
    });
  }
  return mb.build();
}
function buildChest() {
  const g = new T.Group();
  const wood = new T.MeshStandardMaterial({ color: 0x9c6b3e, roughness: 0.72 });
  const woodD = new T.MeshStandardMaterial({ color: 0x7c5330, roughness: 0.75 });
  const gold = new T.MeshStandardMaterial({ color: 0xe9b13c, roughness: 0.35, metalness: 0.55, emissive: 0x4a2c00, emissiveIntensity: 0.5 });
  const base = new T.Mesh(new T.BoxGeometry(0.95, 0.5, 0.62), wood); base.position.y = 0.25; base.castShadow = true; g.add(base);
  for (const x of [-0.33, 0.33]) { const band = new T.Mesh(new T.BoxGeometry(0.08, 0.54, 0.66), gold); band.position.set(x, 0.25, 0); g.add(band); }
  // gold heap inside
  const heap = new T.Mesh(new T.SphereGeometry(0.36, 10, 8), new T.MeshStandardMaterial({ color: 0xffcf4f, roughness: 0.3, metalness: 0.5, emissive: 0x8a5a00, emissiveIntensity: 0.55 }));
  heap.scale.set(1.15, 0.5, 0.72); heap.position.y = 0.46; g.add(heap); g.userData.heap = heap;
  const lid = new T.Group(); lid.position.set(0, 0.5, -0.31); g.add(lid);
  const lidTop = new T.Mesh(new T.CylinderGeometry(0.31, 0.31, 0.95, 12, 1, false, 0, PI), woodD);
  lidTop.rotation.z = PI / 2; lidTop.rotation.y = PI / 2; lidTop.position.set(0, 0, 0.31); lidTop.castShadow = true; lid.add(lidTop);
  for (const x of [-0.33, 0.33]) { const band = new T.Mesh(new T.TorusGeometry(0.315, 0.035, 6, 12, PI), gold); band.rotation.y = PI / 2; band.position.set(x, 0, 0.31); lid.add(band); }
  const lock = new T.Mesh(new T.BoxGeometry(0.14, 0.16, 0.06), gold); lock.position.set(0, 0.47, 0.34); g.add(lock);
  g.userData.lid = lid; g.userData.open = 0; g.userData.vel = 0; g.userData.target = 0; g.userData.glowT = 0;
  g.userData.onClick = () => openChest(g);
  return g;
}

// ------------------------------------------------------------------ ads (canvas textures)
function makeAdTexture(kind) {
  const c = document.createElement('canvas'); c.width = 512; c.height = 288; const g = c.getContext('2d');
  const F = (w, s) => `${w} ${s}px "Arial Black", "Helvetica Neue", Arial, sans-serif`;
  if (kind === 0) {
    g.fillStyle = '#1c9aa8'; g.fillRect(0, 0, 512, 288);
    g.fillStyle = '#2fb8c4'; for (let i = 0; i < 14; i++) { g.beginPath(); g.moveTo(256, 150); g.arc(256, 150, 340, i / 14 * TAU, (i + 0.5) / 14 * TAU); g.closePath(); g.fill(); }
    g.fillStyle = '#f8f1df'; g.textAlign = 'center'; g.font = F(900, 92); g.fillText('OCEAN\u2122', 256, 132);
    g.font = F(700, 34); g.fillText('F R E S H', 256, 180);
    g.fillStyle = '#e8633a'; g.beginPath(); g.arc(432, 64, 46, 0, TAU); g.fill();
    g.fillStyle = '#f8f1df'; g.font = F(700, 22); g.fillText('NEW', 432, 72);
    g.font = F(700, 20); g.fillStyle = '#f8f1df'; g.fillText('bottled sea · since 1998 · drink the horizon', 256, 248);
  } else if (kind === 1) {
    g.fillStyle = '#e8633a'; g.fillRect(0, 0, 512, 288);
    g.fillStyle = '#f6e9d2'; g.fillRect(18, 18, 476, 252);
    g.fillStyle = '#e8633a'; g.textAlign = 'center'; g.font = F(900, 104); g.fillText('BUY MORE', 256, 130);
    g.fillStyle = '#22344d'; g.font = F(900, 70); g.fillText('AND MORE', 256, 196);
    g.fillStyle = '#1c9aa8'; g.font = F(700, 24); g.fillText('SALE 50% OFF  ·  NOBODY NEEDS IT  ·  BUY MORE', 256, 244);
  } else {
    g.fillStyle = '#f4ecd8'; g.fillRect(0, 0, 512, 288);
    g.fillStyle = '#22344d'; g.textAlign = 'center'; g.font = F(900, 110); g.fillText('SALE!', 256, 124);
    g.fillStyle = '#1c9aa8'; g.fillRect(0, 160, 512, 58);
    g.fillStyle = '#f4ecd8'; g.font = F(900, 40); g.fillText('2 FOR 1  ·  NEVER ENDS', 256, 200);
    g.fillStyle = '#e8633a'; g.font = F(700, 22); g.fillText('the ocean has a sale and everything must go', 256, 256);
  }
  // tatter the edges
  g.globalCompositeOperation = 'destination-out';
  const rr = rngFrom(77 + kind * 13);
  for (let i = 0; i < 46; i++) {
    const edge = Math.floor(rr() * 4), t = rr(), d = 6 + rr() * 26;
    let x = edge === 0 ? t * 512 : edge === 1 ? t * 512 : edge === 2 ? 0 : 512;
    let y = edge === 0 ? 0 : edge === 1 ? 288 : t * 288;
    g.beginPath(); g.moveTo(x - 18, y - 18); g.lineTo(x + 18 + rr() * 10, y - 10); g.lineTo(x + (rr() - 0.5) * 30, y + d); g.closePath(); g.fill();
  }
  for (let i = 0; i < 16; i++) { g.beginPath(); g.arc(rr() * 512, rr() * 288, 2 + rr() * 7, 0, TAU); g.fill(); }
  const tex = new T.CanvasTexture(c);
  tex.anisotropy = 4; tex.needsUpdate = true;
  return tex;
}
let adTextures = null, adBackMat = null;
function makeSign(kind) {
  const g = new T.Group();
  const mat = new T.MeshStandardMaterial({ map: adTextures[kind % 3], transparent: true, alphaTest: 0.45, side: T.DoubleSide, roughness: 0.9 });
  const plane = new T.Mesh(new T.PlaneGeometry(3.4, 1.9), mat); plane.position.y = 1.0; g.add(plane);
  const back = new T.Mesh(new T.BoxGeometry(3.0, 1.6, 0.08), adBackMat); back.position.set(0, 1.0, -0.06); g.add(back);
  const post = new T.Mesh(new T.BoxGeometry(0.14, 1.6, 0.14), adBackMat); post.position.set(0.7, -0.4, -0.08); g.add(post);
  g.userData.onClick = () => smashSign(g);
  return g;
}

// ------------------------------------------------------------------ island records & streaming
const islands = new Map();
let islandSpawnCount = 0;
const _islU = () => Array.from({ length: 14 }, () => new T.Vector4(0, 0, 1, 0));

function spawnIsland(def, delay) {
  const rec = {
    def, key: def.key, x: def.x, z: def.z, r: def.r, group: new T.Group(), grow: 0, gFrom: 0, gTo: 1, t0: S.now + (delay || 0), dur: 1.05,
    slots: [], chest: null, skull: null, lidGlow: null, sign: null, beam: null, coins: [], slotsDirty: true, landed: false, lmAvoid: [],
  };
  rec.group.position.set(def.x, 0, def.z);
  const mesh = new T.Mesh(buildIslandGeo(def), islandMat);
  mesh.castShadow = true; mesh.receiveShadow = true; rec.group.add(mesh); rec.mesh = mesh;
  scene.add(rec.group);

  const rand = rngFrom(def.seed * 7 + 11);
  // --- foliage & rocks
  const used = [];
  const addSlot = (poolName, x, y, z, ry, s, tx, tz, tint) => {
    const pool = POOLS[poolName]; const idx = pool.alloc(); if (idx < 0) return -1;
    const d = { x, y, z, ry, s, tx, tz, ox: def.x, oz: def.z, g: 0, tint };
    pool.set(idx, d); if (tint) { pool.mesh.setColorAt(idx, _c1.set(tint)); pool.dirty(); }
    rec.slots.push({ pool, idx, d });
    return idx;
  };
  // palms
  let tries = 0;
  while (rec.slots.filter(s => s.pool === POOLS.palms).length < def.palms && tries++ < 80) {
    const rn = 0.14 + rand() * 0.5, a = rand() * TAU;
    const p = islandPoint(def, rn, a);
    if (p.h < 0.7) continue;
    if (used.some(u => Math.hypot(u[0] - p.x, u[1] - p.z) < 2.0)) continue;
    used.push([p.x, p.z]);
    addSlot('palms', p.x, p.h - 0.22, p.z, rand() * TAU, 0.8 + rand() * 0.55, (rand() - 0.5) * 0.16, (rand() - 0.5) * 0.16);
  }
  // bushes
  for (let i = 0; i < def.bushes; i++) {
    const rn = 0.28 + rand() * 0.55, a = rand() * TAU, p = islandPoint(def, rn, a);
    if (p.h < 0.35) continue;
    addSlot('bushes', p.x, p.h - 0.1, p.z, rand() * TAU, 0.7 + rand() * 0.75);
  }
  // puffy round broadleaf trees (Ghibli signature) on the higher meadows
  {
    const puffsN = def.hero ? 5 : (rand() < 0.8 ? 1 + Math.floor(rand() * 3) : 0);
    let placed = 0, ptries = 0;
    while (placed < puffsN && ptries++ < 40) {
      const rn = 0.16 + rand() * 0.42, a = rand() * TAU, p = islandPoint(def, rn, a);
      if (p.h < 0.9) continue;
      if (used.some(u => Math.hypot(u[0] - p.x, u[1] - p.z) < 2.3)) continue;
      used.push([p.x, p.z]); placed++;
      addSlot('puffs', p.x, p.h - 0.22, p.z, rand() * TAU, 0.78 + rand() * 0.62, (rand() - 0.5) * 0.08, (rand() - 0.5) * 0.08);
    }
  }
  // wildflower drifts across the grass
  {
    const flN = 12 + Math.floor(rand() * 8) + (def.hero ? 16 : 0);
    for (let i = 0; i < flN; i++) {
      const rn = 0.30 + rand() * 0.60, a = rand() * TAU, p = islandPoint(def, rn, a);
      if (p.h < Math.max(1.3, islandH(def) * 0.34) || p.h > 3.4) continue;
      addSlot('flowers', p.x, p.h - 0.03, p.z, rand() * TAU, 0.7 + rand() * 0.85);
    }
  }
  // grass
  for (let i = 0; i < def.grass; i++) {
    const rn = 0.55 + rand() * 0.27, a = rand() * TAU, p = islandPoint(def, rn, a);
    if (p.h < 0.15 || p.h > 2.6) continue;
    addSlot('grass', p.x, p.h - 0.03, p.z, rand() * TAU, 0.85 + rand() * 0.7);
  }
  // rocks (shore ring + a few inland)
  for (let i = 0; i < def.rocks; i++) {
    const a = rand() * TAU, shore = i < def.rocks - 2;
    const rn = shore ? 0.92 + rand() * 0.16 : 0.3 + rand() * 0.4;
    const p = islandPoint(def, Math.min(rn, 0.99), a);
    const s = shore ? 0.6 + rand() * 1.25 : 0.4 + rand() * 0.7;
    addSlot('rocks', p.x, p.h - 0.25 * s, p.z, rand() * TAU, s, (rand() - 0.5) * 0.4, (rand() - 0.5) * 0.4);
  }

  // --- junk & signs
  const junkCount = (def.hero || def.sign) ? 7 : (rand() < 0.45 ? 3 + Math.floor(rand() * 4) : 0);
  for (let i = 0; i < junkCount; i++) {
    const a = rand() * TAU, rn = 1.02 + rand() * 0.22, p = islandPoint(def, 1.0, a);
    const rr = def.r * 0.8 * islandShape(def, a) * (0.98 + rand() * 0.3);
    const x = Math.cos(a) * rr, z = Math.sin(a) * rr;
    const kind = rand(); const poolName = kind < 0.5 ? 'bottles' : kind < 0.75 ? 'drums' : 'crates';
    const pool = POOLS[poolName]; const idx = pool.alloc(); if (idx < 0) continue;
    const d = { x, y: -0.12, z, ry: rand() * TAU, s: 0.9 + rand() * 0.5, tx: (rand() - 0.5) * 0.7, tz: (rand() - 0.5) * 0.7, ox: def.x, oz: def.z, g: 0 };
    pool.set(idx, d); rec.slots.push({ pool, idx, d });
  }
  if (def.hero || def.sign) {
    const kind = def.hero ? 0 : (def.seed % 3 === 0 ? 1 : 2);
    const sign = makeSign(kind);
    const ang = def.hero ? -1.15 : rand() * TAU;
    const rr = def.r * 0.8 * islandShape(def, ang) * 1.28 + 9;
    sign.position.set(Math.cos(ang) * rr, -0.15, Math.sin(ang) * rr);
    sign.rotation.set(0.08, def.hero ? -0.5 : rand() * 2, 0.14);
    rec.group.add(sign); rec.sign = sign;
  }

  // --- landmarks
  const makeSkull = () => {
    const ang = def.hero ? Math.atan2(-104, -16) : rand() * TAU;
    const rr = def.r * 0.8 * islandShape(def, ang) * 0.93;
    const sk = new T.Group(); sk.position.set(Math.cos(ang) * rr, 0.55, Math.sin(ang) * rr);
    const sc = def.hero ? 2.65 : 2.0 + rand() * 0.7; sk.scale.setScalar(sc);
    sk.rotation.y = Math.atan2(-Math.cos(ang), -Math.sin(ang)) + PI;
    const rockM = new T.Mesh(buildSkullGeo(), flatMat); rockM.castShadow = true; rockM.receiveShadow = true; sk.add(rockM);
    const eyeM = new T.MeshStandardMaterial({ color: 0x141a20, roughness: 0.85, emissive: 0xffa63a, emissiveIntensity: 0 });
    for (const s of [-1, 1]) { const e = new T.Mesh(new T.SphereGeometry(0.3, 12, 10), eyeM); e.scale.set(1.05, 1.2, 0.5); e.position.set(s * 0.4, 0.12, 0.82); sk.add(e); }
    sk.userData.eyeM = eyeM; sk.userData.glow = 0; sk.userData.target = 0; sk.userData.auto = def.hero;
    sk.userData.onClick = () => { sk.userData.target = sk.userData.target > 0.5 ? 0 : 1; Sound.chime(0.6, 220); whisper('老石头睁开了眼睛。'); };
    rec.group.add(sk); rec.skull = sk;
    rec.lmAvoid.push({ x: sk.position.x, z: sk.position.z, r: def.hero ? 9.0 : 6.2 });
  };
  const makeLighthouse = () => {
    const p = islandPoint(def, 0.12, rand() * TAU), lh = new T.Group();
    lh.position.set(p.x, Math.max(p.h, 1) - 0.4, p.z);
    const body = new T.Mesh(buildLighthouseGeo(), flatMat); body.castShadow = true; body.receiveShadow = true; lh.add(body);
    const lampM = new T.MeshBasicMaterial({ color: 0xbfe8f0 });
    const lamp = new T.Mesh(new T.CylinderGeometry(0.95, 0.95, 1.25, 12), lampM); lamp.position.y = 12.0 - 0.15; lh.add(lamp);
    // volumetric-looking light shaft: bright at the lamp, soft grazed edges, fading with distance
    const beamM = new T.ShaderMaterial({
      transparent: true, depthWrite: false, blending: T.AdditiveBlending, side: T.DoubleSide,
      uniforms: { uOpacity: { value: 0 } },
      vertexShader: `varying float vAlong; varying float vFres;
        void main(){ vAlong = clamp(length(position.xyz) / 46.0, 0.0, 1.0); vec4 mv = modelViewMatrix * vec4(position, 1.0); vec3 n = normalize(normalMatrix * normal); vec3 v = normalize(-mv.xyz); vFres = abs(dot(n, v)); gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `precision highp float; varying float vAlong; varying float vFres; uniform float uOpacity;
        void main(){ float fall = pow(1.0 - vAlong, 1.8) * smoothstep(0.0, 0.06, 1.0 - vAlong); float shaft = pow(vFres, 1.6);
          gl_FragColor = vec4(vec3(1.0, 0.92, 0.72) * fall * shaft * uOpacity, 1.0); }`,
    });
    const beamG = new T.ConeGeometry(3.0, 46, 14, 6, true); beamG.translate(0, -23, 0); beamG.rotateZ(PI / 2);
    const pivot = new T.Group(); pivot.position.y = 12.0;
    const b1 = new T.Mesh(beamG, beamM); pivot.add(b1);
    const b2 = new T.Mesh(beamG, beamM); b2.rotation.y = PI; pivot.add(b2);
    lh.add(pivot); rec.beam = { pivot, mat: beamM, lampM };
    rec.group.add(lh);
    rec.lmAvoid.push({ x: lh.position.x, z: lh.position.z, r: 5.0 });
  };
  if (def.landmark === 'skull') makeSkull();
  else if (def.landmark === 'lighthouse') makeLighthouse();
  else if (def.landmark === 'spire') {
    const p = islandPoint(def, 0.08, rand() * TAU), sp = new T.Mesh(buildSpireGeo(rand), flatMat);
    sp.position.set(p.x, Math.max(p.h, 0.5) - 1.2, p.z); sp.scale.setScalar(1.1 + rand() * 0.7); sp.castShadow = true; rec.group.add(sp);
    rec.lmAvoid.push({ x: sp.position.x, z: sp.position.z, r: 5.0 });
  }
  // --- chest
  if (def.chest || def.hero) {
    let cx, cz, ch;
    if (def.hero) { const p = islandPoint(def, 0.5, 1.05); cx = p.x; cz = p.z; ch = p.h; }
    else { const p = islandPoint(def, 0.3 + rand() * 0.25, rand() * TAU); cx = p.x; cz = p.z; ch = p.h; }
    const chest = buildChest(); chest.position.set(cx, ch - 0.05, cz); chest.rotation.y = def.hero ? 2.4 : rand() * TAU; chest.scale.setScalar(1.1);
    rec.group.add(chest); rec.chest = chest;
    rec.lmAvoid.push({ x: cx, z: cz, r: 2.4 });
  }
  // --- collectible coins floating around the shore
  const nCoins = 2 + Math.floor(rand() * 3) + (def.hero ? 4 : 0);
  for (let i = 0; i < nCoins; i++) {
    const a = rand() * TAU, rr = def.r * 0.8 * islandShape(def, a) * (0.98 + rand() * 0.34);
    const c = allocCoin(def.x + Math.cos(a) * rr, def.z + Math.sin(a) * rr);
    if (c) { c.ox = def.x; c.oz = def.z; c.lx = Math.cos(a) * rr; c.lz = Math.sin(a) * rr; c.grow = 0; rec.coins.push(c); }
  }
  rec.heroCoins = (def.hero ? [[-2.5, -14.5], [-4.5, -13.0], [1.5, -15.5], [4.0, -13.5]] : []);
  for (const hc of rec.heroCoins) {
    const c = allocCoin(def.x + hc[0], def.z + hc[1]);
    if (c) { c.ox = def.x; c.oz = def.z; c.lx = hc[0]; c.lz = hc[1]; c.grow = 0; rec.coins.push(c); }
  }

  islands.set(rec.key, rec);
  islandSpawnCount++;
  return rec;
}
function removeIsland(rec) {
  for (const sl of rec.slots) sl.pool.release(sl.idx);
  for (const c of rec.coins) freeCoin(c);
  rec.coins.length = 0;
  scene.remove(rec.group);
  rec.group.traverse(o => { if (o.isMesh && o.geometry && o.geometry.dispose && !o.geometry.userData.shared) { /* geometries are per-island — dispose */ o.geometry.dispose(); } });
  islands.delete(rec.key);
}
function updateIslandGrow(rec) {
  const t = S.now - rec.t0;
  if (t < 0) { rec.grow = 0; }
  else if (t < rec.dur) { rec.grow = easeOutBack(t / rec.dur, 1.25); }
  else { rec.grow = 1; }
  if (rec.grow !== rec.lastGrow) {
    rec.lastGrow = rec.grow;
    const g = rec.grow;
    rec.group.scale.setScalar(Math.max(g, 0.0001));
    for (const sl of rec.slots) composeSlot(sl.pool.mesh, sl.idx, sl.d, g);
    for (const c of rec.coins) c.grow = Math.max(0, g);
    for (const pn of ['palms', 'rocks', 'bushes', 'grass', 'bottles', 'drums', 'crates', 'puffs', 'flowers']) POOLS[pn].dirty();
    if (g >= 1) rec.landed = true;
  }
}
function streamIslands(force) {
  const ci = Math.round(ship.x / CELL), cj = Math.round(ship.z / CELL);
  const want = new Set();
  for (let i = -RANGE; i <= RANGE; i++) for (let j = -RANGE; j <= RANGE; j++) {
    const def = cellDef(ci + i, cj + j); if (!def) continue;
    want.add(def.key);
    if (!islands.has(def.key)) {
      const dist = Math.hypot(def.x - ship.x, def.z - ship.z);
      spawnIsland(def, force ? Math.min(0.7, dist * 0.0028) : 0);
    }
  }
  for (const [key, rec] of islands) {
    const dist = Math.hypot(rec.x - ship.x, rec.z - ship.z);
    if (dist > (RANGE + 1.2) * CELL) removeIsland(rec);
  }
}

// gold coins pool (instanced, world space, collected by click)
const coinRig = { list: [], pool: null, free: [] };
function allocCoin(x, z) {
  const idx = coinRig.pool.alloc(); if (idx < 0) return null;
  const c = { idx, x, z, phase: Math.random() * 6, taken: false, fly: 0, fx: 0, fy: 0, fz: 0, grow: 0, active: true, land: null };
  coinRig.list.push(c); return c;
}
function freeCoin(c) { c.active = false; if (c.idx >= 0) { coinRig.pool.release(c.idx); c.idx = -1; } }

// ------------------------------------------------------------------ creatures
const fishRig = { mesh: null, schools: [], N: 0 };
const creatureRig = { dolphins: [], whale: null, shark: null, jellies: null, birds: null, jellyMat: null };

function buildCreatures() {
  // ---------- fish (instanced)
  const fb = new MeshBuilder();
  {
    // slimmer, more fish-like silhouette: tapered body, small dorsal fin, forked tail
    const nose = [0, 0, 0.44], top = [0, 0.105, 0.08], bot = [0, -0.105, 0.08], lf = [-0.05, 0, 0.08], rt = [0.05, 0, 0.08], tail = [0, 0, -0.2], tt = [0, 0.15, -0.46], tb = [0, -0.15, -0.46], dtip = [0, 0.2, -0.02], db0 = [0, 0.095, 0.14], db1 = [0, 0.095, -0.12];
    const dark = 0xe6f0f3, light = 0xc2dae2;
    fb.tri(nose, top, rt, dark); fb.tri(nose, rt, bot, light); fb.tri(nose, bot, lf, light); fb.tri(nose, lf, top, dark);
    fb.tri(tail, rt, top, dark); fb.tri(tail, bot, rt, light); fb.tri(tail, lf, bot, light); fb.tri(tail, top, lf, dark);
    fb.tri(tail, tt, tb, dark); fb.tri(tail, tb, tt, dark);
    fb.tri(db0, dtip, db1, 0xd2e4ea);
    // eyes baked into the merged body (dark verts, same vertex-color material)
    fb.addGeo(new T.SphereGeometry(0.034, 6, 5), mat4(0.052, 0.038, 0.30), 0x16242e);
    fb.addGeo(new T.SphereGeometry(0.034, 6, 5), mat4(-0.052, 0.038, 0.30), 0x16242e);
    // tiny pelvic fins
    fb.tri([0.02, -0.08, 0.02], [0.16, -0.16, -0.10], [0.03, -0.10, -0.12], 0xb9d2da);
    fb.tri([-0.02, -0.08, 0.02], [-0.16, -0.16, -0.10], [-0.03, -0.10, -0.12], 0xb9d2da);
  }
  const fishGeo = fb.build();
  const fishMat = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.2, transparent: true, opacity: 0.86 });
  const FISH_N = 88;
  const fishPool = new T.InstancedMesh(fishGeo, fishMat, FISH_N);
  fishPool.frustumCulled = false; fishPool.castShadow = false;
  scene.add(fishPool);
  fishRig.mesh = fishPool; fishRig.N = FISH_N;
  const fishCols = [0xb9dce8, 0xe9c79a, 0xe8d39a, 0x9fd3cb, 0xe2b39a, 0xb9c4e0];
  const fishData = [];
  const rand = rngFrom(555);
  for (let i = 0; i < FISH_N; i++) {
    fishPool.setColorAt(i, _c1.set(fishCols[Math.floor(rand() * fishCols.length)]));
    fishData.push({ r: 1.2 + rand() * 3.0, w: (0.5 + rand() * 0.9) * (rand() < 0.5 ? 1 : -1), ph: rand() * TAU, yo: (rand() - 0.5) * 1.0, s: 0.55 + rand() * 0.5 });
  }
  if (fishPool.instanceColor) fishPool.instanceColor.needsUpdate = true;
  fishRig.data = fishData;
  // schools: 4 loose clusters that roam around the ship; school 0 is the "hero" one ahead of start
  const schoolDefs = [
    { ox: 11, oz: 24, rad: 5.5 }, { ox: -24, oz: 44, rad: 4.8 }, { ox: 38, oz: -12, rad: 5 }, { ox: 60, oz: 66, rad: 6 },
  ];
  const per = Math.floor(FISH_N / schoolDefs.length);
  fishRig.schools = schoolDefs.map((d, i) => ({ fx: d.ox, fz: d.oz, tx: d.ox, tz: d.oz, rad: d.rad, ang: i * 1.3, scare: 0, n: i === schoolDefs.length - 1 ? FISH_N - per * (schoolDefs.length - 1) : per, off: i * per, seed: 100 + i }));
  fishRig.scareT = 0;

  // ---------- dolphins
  const db = new MeshBuilder();
  addLathe(db, [[0.95, 0.02], [0.78, 0.11], [0.48, 0.23], [0.12, 0.3], [-0.25, 0.26], [-0.58, 0.16], [-0.82, 0.08], [-0.96, 0.02]], 8, (y) => y > 0.02 ? 0x5f89ab : 0xd8e4e2);
  db.addGeo(new T.ConeGeometry(0.16, 0.42, 4), mat4(0, 0.36, -0.05, 1, 1, 0.35, -0.5, 0, 0), 0x557d9e);
  db.addGeo(new T.ConeGeometry(0.13, 0.62, 5), mat4(-0.34, -0.13, 0.20, 1, 1, 0.30, 0.25, 0, 1.18), 0x557d9e);
  db.addGeo(new T.ConeGeometry(0.13, 0.62, 5), mat4(0.34, -0.13, 0.20, 1, 1, 0.30, 0.25, 0, -1.18), 0x557d9e);
  db.addGeo(new T.ConeGeometry(0.13, 0.52, 5), mat4(-0.20, 0.0, -0.98, 1, 1, 0.28, 0, 0, 1.42), 0x4d7392);
  db.addGeo(new T.ConeGeometry(0.13, 0.52, 5), mat4(0.20, 0.0, -0.98, 1, 1, 0.28, 0, 0, -1.42), 0x4d7392);
  db.addGeo(new T.SphereGeometry(0.038, 7, 6), mat4(0.165, 0.075, 0.52), 0x101c26);
  db.addGeo(new T.SphereGeometry(0.038, 7, 6), mat4(-0.165, 0.075, 0.52), 0x101c26);
  db.addGeo(new T.SphereGeometry(0.045, 7, 6), mat4(0, -0.015, 0.90), 0x4d7392);
  const dolGeo = db.build();
  for (let i = 0; i < 2; i++) {
    const m = new T.Mesh(dolGeo, flatMat); m.castShadow = true; m.visible = false; scene.add(m);
    creatureRig.dolphins.push({ mesh: m, t: -i * 3.3, dur: 8.5, active: false, off: [Math.sin(i * 2.1) * 2.6, Math.cos(i * 1.4) * 1.2], jump: 0, splashed: false, dir: 1 });
  }
  // ---------- whale
  {
    const wb = new MeshBuilder();
    addLathe(wb, [[5.0, 0.05], [4.4, 0.5], [3.5, 1.05], [2.2, 1.5], [0.8, 1.78], [-0.7, 1.72], [-2.2, 1.36], [-3.6, 0.86], [-4.7, 0.4], [-5.3, 0.12]], 12, (y) => y > 0.25 ? 0x40607c : 0xd3dcd6);
    // broad horizontal tail flukes (two swept lobes)
    wb.addGeo(new T.ConeGeometry(0.42, 2.1, 6), mat4(-0.85, -0.02, -5.35, 1.5, 1, 0.22, 0, 0.15, 1.35), 0x3c5b76);
    wb.addGeo(new T.ConeGeometry(0.42, 2.1, 6), mat4(0.85, -0.02, -5.35, 1.5, 1, 0.22, 0, -0.15, -1.35), 0x3c5b76);
    // long swept pectoral fins
    wb.addGeo(new T.ConeGeometry(0.42, 2.9, 6), mat4(-1.75, -0.55, 1.35, 1.25, 1, 0.20, 0.15, 0.55, 0.55), 0x3c5b76);
    wb.addGeo(new T.ConeGeometry(0.42, 2.9, 6), mat4(1.75, -0.55, 1.35, 1.25, 1, 0.20, 0.15, -0.55, -0.55), 0x3c5b76);
    // eyes + throat pleat hints
    wb.addGeo(new T.SphereGeometry(0.10, 8, 7), mat4(0.95, 0.34, 3.5), 0x13202b);
    wb.addGeo(new T.SphereGeometry(0.10, 8, 7), mat4(-0.95, 0.34, 3.5), 0x13202b);
    for (let i = -2; i <= 2; i++) wb.addGeo(new T.BoxGeometry(0.035, 0.03, 1.7), mat4(i * 0.22, -1.28 + Math.abs(i) * 0.05, 2.55, 1, 1, 1, 0.18, 0, 0), 0x9fb6b4);
    const wg = wb.build();
    const m = new T.Mesh(wg, flatMat); m.castShadow = true; m.visible = false; scene.add(m);
    creatureRig.whale = { mesh: m, ang: 2.2, dir: 1, rad: 34, cx: 0, cz: 0, t: 0, cycle: 30, spouted: false, baseY: -4.0 };
  }
  // ---------- shark
  {
    const sb = new MeshBuilder();
    addLathe(sb, [[1.6, 0.02], [1.2, 0.16], [0.4, 0.3], [-0.6, 0.26], [-1.4, 0.1], [-1.9, 0.03]], 8, () => 0x3c4b58);
    sb.addGeo(new T.ConeGeometry(0.3, 1.15, 4), mat4(0, 0.62, 0.1, 1, 1, 0.22, -0.25, 0, 0), 0x33414d);
    // swept pectoral fins
    sb.addGeo(new T.ConeGeometry(0.16, 0.85, 5), mat4(-0.42, -0.10, 0.18, 1, 1, 0.22, 0.2, 0, 1.25), 0x33414d);
    sb.addGeo(new T.ConeGeometry(0.16, 0.85, 5), mat4(0.42, -0.10, 0.18, 1, 1, 0.22, 0.2, 0, -1.25), 0x33414d);
    // crescent tail: upper + lower lobes
    sb.addGeo(new T.ConeGeometry(0.16, 0.95, 5), mat4(0, 0.30, -1.95, 0.32, 1, 0.5, -0.5, 0, 0), 0x33414d);
    sb.addGeo(new T.ConeGeometry(0.13, 0.55, 5), mat4(0, -0.18, -1.92, 0.32, 1, 0.5, 0.45, 0, 0), 0x33414d);
    sb.addGeo(new T.SphereGeometry(0.04, 7, 6), mat4(0.15, 0.07, 1.18), 0x0e161d);
    sb.addGeo(new T.SphereGeometry(0.04, 7, 6), mat4(-0.15, 0.07, 1.18), 0x0e161d);
    const sg = sb.build();
    const m = new T.Mesh(sg, flatMat); m.castShadow = true; m.visible = false; scene.add(m);
    creatureRig.shark = { mesh: m, active: false, ang: 0, rad: 17, t: 0, timer: 26 };
  }
  // ---------- jellyfish (instanced, additive glow)
  {
    const jg = new T.Group();
    const jb = new MeshBuilder();
    addLathe(jb, [[0.0, 0.0], [0.22, 0.36], [0.36, 0.44], [0.5, 0.3], [0.58, 0.04], [0.5, -0.02]], 12, () => 0xffffff);
    // inner glowing core
    jb.addGeo(new T.SphereGeometry(0.24, 10, 8), mat4(0, 0.20, 0, 1, 0.72, 1), 0xffffff);
    // fine marginal tentacles
    for (let i = 0; i < 8; i++) {
      const a = i / 8 * TAU, len = 0.78 + (i % 3) * 0.14;
      jb.addGeo(new T.ConeGeometry(0.028, len, 4), mat4(Math.cos(a) * 0.30, -len * 0.42, Math.sin(a) * 0.30, 1, 1, 1, PI + Math.cos(a) * 0.22, 0, Math.sin(a) * 0.22), 0xffffff);
    }
    // four thicker oral arms near the centre
    for (let i = 0; i < 4; i++) {
      const a = i / 4 * TAU + 0.4;
      jb.addGeo(new T.ConeGeometry(0.075, 0.62, 5), mat4(Math.cos(a) * 0.10, -0.34, Math.sin(a) * 0.10, 1, 1, 1, PI + Math.cos(a) * 0.14, 0, Math.sin(a) * 0.14), 0xffffff);
    }
    const jgeo = jb.build();
    const jm = new T.MeshBasicMaterial({ color: 0x6fe6ff, transparent: true, opacity: 0.3, blending: T.AdditiveBlending, depthWrite: false, side: T.DoubleSide });
    const jellies = new T.InstancedMesh(jgeo, jm, 10); jellies.frustumCulled = false; jellies.renderOrder = 7;
    for (let i = 0; i < 10; i++) jellies.setColorAt(i, _c1.set(i % 3 === 0 ? 0xff9ad6 : i % 3 === 1 ? 0x7fe8ff : 0xa8ffd8));
    if (jellies.instanceColor) jellies.instanceColor.needsUpdate = true;
    scene.add(jellies);
    creatureRig.jellies = jellies; creatureRig.jellyMat = jm; creatureRig.jellyData = [];
    const r = rngFrom(8181);
    for (let i = 0; i < 10; i++) creatureRig.jellyData.push({ a: r() * TAU, rad: 20 + r() * 42, y: -1.35 - r() * 1.2, ph: r() * TAU, s: 0.34 + r() * 0.36, spd: 0.04 + r() * 0.07 });
  }
  // ---------- birds (instanced, shader flap)
  {
    const bb = new MeshBuilder();
    const w = 0.95;
    // left wing (warm inner coverts, grey trailing edge, dark primary tips)
    bb.tri([0, 0, 0.12], [-w * 0.62, 0.10, -0.06], [-w * 0.45, 0.05, 0.1], 0xfbf7ee);
    bb.tri([-w * 0.45, 0.05, 0.1], [-w * 0.62, 0.10, -0.06], [-w * 0.5, 0.0, -0.28], 0xe6e1d4);
    bb.tri([-w * 0.62, 0.10, -0.06], [-w, 0.12, -0.12], [-w * 0.5, 0.0, -0.28], 0xc3ccd2);
    bb.tri([-w * 0.82, 0.115, -0.10], [-w * 1.12, 0.10, -0.20], [-w * 0.92, 0.02, -0.26], 0x8d9aa4);
    // right wing
    bb.tri([0, 0, 0.12], [w * 0.45, 0.05, 0.1], [w * 0.62, 0.10, -0.06], 0xfbf7ee);
    bb.tri([w * 0.45, 0.05, 0.1], [w * 0.5, 0.0, -0.28], [w * 0.62, 0.10, -0.06], 0xe6e1d4);
    bb.tri([w * 0.62, 0.10, -0.06], [w * 0.5, 0.0, -0.28], [w, 0.12, -0.12], 0xc3ccd2);
    bb.tri([w * 0.82, 0.115, -0.10], [w * 0.92, 0.02, -0.26], [w * 1.12, 0.10, -0.20], 0x8d9aa4);
    // body
    bb.tri([0, 0.02, 0.34], [0.08, 0, -0.3], [-0.08, 0, -0.3], 0xf4f0e6);
    // forked tail
    bb.tri([0, 0.0, -0.26], [-0.05, -0.01, -0.30], [-0.17, -0.02, -0.54], 0xe3ded1);
    bb.tri([0, 0.0, -0.26], [-0.17, -0.02, -0.54], [0, -0.02, -0.44], 0xd6d1c4);
    bb.tri([0, 0.0, -0.26], [0.17, -0.02, -0.54], [0.05, -0.01, -0.30], 0xe3ded1);
    bb.tri([0, 0.0, -0.26], [0, -0.02, -0.44], [0.17, -0.02, -0.54], 0xd6d1c4);
    // eyes + beak
    bb.addGeo(new T.SphereGeometry(0.022, 6, 5), mat4(0.045, 0.045, 0.27), 0x1a232b);
    bb.addGeo(new T.SphereGeometry(0.022, 6, 5), mat4(-0.045, 0.045, 0.27), 0x1a232b);
    bb.addGeo(new T.ConeGeometry(0.025, 0.09, 4), mat4(0, 0.02, 0.37, 1, 1, 1, Math.PI / 2, 0, 0), 0xe0a23c);
    const bg = bb.build();
    // aFlap: distance from centre along x
    const pa = bg.attributes.position, af = new Float32Array(pa.count);
    for (let i = 0; i < pa.count; i++) af[i] = Math.min(1, Math.abs(pa.getX(i)) / w);
    bg.setAttribute('aFlap', new T.BufferAttribute(af, 1));
    const bm = new T.MeshBasicMaterial({ vertexColors: true, side: T.DoubleSide });
    bm.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = windU.uTime;
      sh.vertexShader = 'uniform float uTime;\nattribute float aFlap;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
        #ifdef USE_INSTANCING
          float bph = instanceMatrix[3].x * 0.71 + instanceMatrix[3].z * 0.53;
          transformed.y += sin(uTime * 6.5 + bph) * aFlap * 0.55;
        #endif`);
    };
    bm.customProgramCacheKey = () => 'birdflap';
    const birds = new T.InstancedMesh(bg, bm, 9); birds.frustumCulled = false; scene.add(birds);
    creatureRig.birds = birds; creatureRig.birdData = [];
    const r = rngFrom(3131);
    for (let i = 0; i < 9; i++) creatureRig.birdData.push({ cx: 0, cz: 0, rad: 20 + r() * 36, h: 13 + r() * 17, spd: (0.09 + r() * 0.12) * (r() < 0.5 ? 1 : -1), ph: r() * TAU, s: 0.55 + r() * 0.45, drift: r() * TAU });
  }
}

// ------------------------------------------------------------------ weather / time systems
const WX_DEFS = {
  clear: { cover: 0.16, wind: 0.42, waves: 0.70, rain: 0, gray: 0.0, fogMul: 0.9, lightning: 0, dark: 0.0, label: '万里无云' },
  fair: { cover: 0.44, wind: 0.56, waves: 0.98, rain: 0, gray: 0.04, fogMul: 1.0, lightning: 0, dark: 0.0, label: '微风和煦' },
  overcast: { cover: 0.84, wind: 0.68, waves: 1.14, rain: 0, gray: 0.55, fogMul: 1.3, lightning: 0, dark: 0.12, label: '阴云密布' },
  rain: { cover: 0.95, wind: 0.78, waves: 1.24, rain: 0.6, gray: 0.72, fogMul: 1.5, lightning: 0, dark: 0.22, label: '细雨绵绵' },
  storm: { cover: 1.0, wind: 0.94, waves: 1.62, rain: 1.0, gray: 0.86, fogMul: 1.9, lightning: 1, dark: 0.36, label: '雷雨交加' },
  fog: { cover: 0.45, wind: 0.28, waves: 0.62, rain: 0, gray: 0.8, fogMul: 4.6, lightning: 0, dark: 0.10, label: '海雾弥漫' },
  hurricane: { cover: 1.0, wind: 1.0, waves: 2.12, rain: 1.0, gray: 0.9, fogMul: 1.8, lightning: 0.35, dark: 0.42, label: '狂风飓风' },
  tornado: { cover: 1.0, wind: 1.0, waves: 1.92, rain: 0.7, gray: 0.88, fogMul: 1.7, lightning: 0.8, dark: 0.40, label: '海上龙卷' },
};
const WX_NEXT = {
  clear: ['fair', 'fair', 'fog'], fair: ['clear', 'fair', 'overcast', 'rain', 'fog'], overcast: ['fair', 'rain', 'rain', 'storm', 'clear'],
  rain: ['overcast', 'fair', 'storm'], storm: ['rain', 'overcast', 'hurricane', 'rain'], fog: ['fair', 'clear', 'overcast'],
  hurricane: ['rain', 'fair', 'tornado'], tornado: ['rain', 'overcast'],
};
const WX_KEYS = ['cover', 'wind', 'waves', 'rain', 'gray', 'fogMul', 'lightning', 'dark'];
const wx = { name: 'fair', cover: 0.44, wind: 0.56, waves: 0.98, rain: 0, gray: 0.04, fogMul: 1.0, lightning: 0, dark: 0.0, snow: 0, label: '微风和煦' };
// scripting state for slow, visible sky changes: from → to blended by `t` over `dur` seconds (at 1× speed)
wx.from = {}; wx.to = WX_DEFS.fair; wx.t = 1; wx.dur = 20; wx.prevLabel = '微风和煦'; wx.prevName = 'fair';
wx.auto = true; wx.speed = 1; wx.pendingTornado = false; wx.pendingRainbow = false;
const WET_WX = { rain: 1, storm: 1, hurricane: 1, tornado: 1 };
let wxTimer = 24;
const windState = { ang: 0.9, x: 0.7, z: 0.7, str: 0.56, gust: 1 };
const flash = { t: -99, dir: new T.Vector3(1, 0.3, 0), intensity: 0 };
let nextLightningT = 4;
let pendingThunder = 0;
const tornadoRig = { group: null, mat: null, active: false, t: 0, x: 0, z: 0, vx: 0, vz: 0, dur: 26, fade: 0 };

function setWeather(name, snap) {
  const def = WX_DEFS[name]; if (!def) return;
  const prevName = wx.name, prevLabel = wx.label;
  if (name === wx.name && !snap && wx.t >= 1) { wxTimer = 26 + Math.random() * 14; return; }
  for (const k of WX_KEYS) wx.from[k] = wx[k];
  wx.prevName = prevName; wx.prevLabel = prevLabel;
  wx.name = name; wx.to = def;
  // weather changes take their time: storms roll in slower than a clearing sky
  wx.dur = (name === 'storm' || name === 'hurricane' || name === 'tornado') ? 26 : (name === 'fog' ? 24 : 19);
  wx.t = snap ? 1 : 0;
  wxTimer = name === 'storm' || name === 'tornado' || name === 'hurricane' ? 24 + Math.random() * 10 : 26 + Math.random() * 18;
  wx.pendingTornado = name === 'tornado' && !tornadoRig.active;
  wx.pendingRainbow = (name === 'fair' || name === 'clear') && !!WET_WX[prevName];
  if (snap) {
    for (const k of WX_KEYS) wx[k] = def[k];
    wx.label = def.label;
    if (wx.pendingTornado) { wx.pendingTornado = false; startTornado(); }
  }
}
function nextWeather() {
  const opts = WX_NEXT[wx.name] || ['fair'];
  let n = opts[Math.floor(Math.random() * opts.length)];
  if (n === 'tornado' && Math.random() < 0.5) n = 'rain';
  setWeather(n);
}
function updateWeather(dt) {
  const spd = (S.fastTime ? 4 : 1) * (wx.speed || 1);
  if (wx.auto) { wxTimer -= dt * spd; if (wxTimer <= 0) nextWeather(); }
  const tg = wx.to || WX_DEFS[wx.name];
  if (wx.t < 1) wx.t = Math.min(1, wx.t + dt * spd / Math.max(wx.dur, 1));
  const e = wx.t * wx.t * (3 - 2 * wx.t);              // smoothstep ease so each change reads as a passage, not a switch
  for (const k of WX_KEYS) wx[k] = wx.t >= 1 ? tg[k] : lerp(wx.from[k], tg[k], e);
  wx.label = wx.t > 0.62 ? tg.label : wx.prevLabel;
  if (wx.pendingTornado && wx.t > 0.72) { wx.pendingTornado = false; if (!tornadoRig.active) startTornado(); }
  if (wx.pendingRainbow && wx.t >= 1) {
    wx.pendingRainbow = false;
    if (sunDir.y > 0.18) { S.rainbow = 0.0001; S.rainbowT = 22; }
  }
  // snow arrives and leaves with the season instead of snapping on
  wx.snow = damp(wx.snow, S.season === 3 ? 1 : 0, 0.3, dt);
  // wind direction slowly turning
  windState.ang += (Math.sin(S.worldTime * 0.045) * 0.6 + 0.35) * dt * 0.10;
  windState.str = wx.wind;
  windState.gust = 0.86 + 0.14 * Math.sin(S.worldTime * 0.73) * Math.sin(S.worldTime * 0.31 + 1.0);
  windState.x = Math.sin(windState.ang) * windState.str;
  windState.z = Math.cos(windState.ang) * windState.str;
  // lightning
  if (wx.lightning > 0.4 && S.worldTime > nextLightningT) {
    nextLightningT = S.worldTime + 2.2 + Math.random() * 5.0;
    const az = Math.atan2(Math.cos(ship.heading), -Math.sin(ship.heading)) + (Math.random() - 0.5) * 2.8;
    flash.t = S.worldTime;
    flash.dir.set(Math.cos(az) * 0.8, 0.28 + Math.random() * 0.2, Math.sin(az) * 0.8).normalize();
    flash.side = az;
    pendingThunder = 0.35 + Math.random() * 1.8;
  }
  const age = S.worldTime - flash.t;
  flash.intensity = age >= 0 && age < 0.55 ? Math.max(Math.exp(-age * 13) * 0.95, Math.exp(-Math.abs(age - 0.16) * 34) * 0.75) * wx.lightning : 0;
  if (pendingThunder > 0) { pendingThunder -= dt; if (pendingThunder <= 0) { Sound.thunder(); pendingThunder = 0; } }
  // tornado lifecycle
  if (tornadoRig.active) updateTornado(dt);
  // rainbow
  if (S.rainbow > 0 && S.rainbow < 1) S.rainbow = Math.min(1, S.rainbow + dt * 0.4);
  if (S.rainbowT > 0) { S.rainbowT -= dt; if (S.rainbowT <= 0) S.rainbow = Math.max(0, S.rainbow - dt * 0.25); }
  else if (S.rainbow > 0) S.rainbow = Math.max(0, S.rainbow - dt * 0.15);
}

// ------------------------------------------------------------------ tornado
function buildTornado() {
  const g = new T.Group();
  const geo = new T.CylinderGeometry(12.5, 0.7, 36, 30, 16, true);
  geo.translate(0, 18, 0);
  const mat = new T.ShaderMaterial({
    transparent: true, depthWrite: false, side: T.DoubleSide, uniforms: { uTime: { value: 0 }, uFade: { value: 0 }, uLight: { value: 1 } },
    vertexShader: `uniform float uTime; varying vec2 vUv; varying float vH;
      void main(){ vUv = uv; vH = position.y / 36.0; vec3 p = position;
        p.x += sin(position.y * 0.16 + uTime * 0.6) * (1.0 + position.y * 0.06);
        p.z += cos(position.y * 0.13 + uTime * 0.5) * (0.8 + position.y * 0.05);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0); }`,
    fragmentShader: `precision highp float; varying vec2 vUv; varying float vH; uniform float uTime, uFade, uLight;
      float h21(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p+45.32); return fract(p.x*p.y); }
      float vn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(h21(i),h21(i+vec2(1,0)),f.x), mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x), f.y); }
      float fb(vec2 p){ float v=0.0,a=0.5; for(int i=0;i<4;i++){ v+=a*vn(p); p=p*2.03+vec2(7.1,3.3); a*=0.5; } return v; }
      void main(){
        float u = vUv.x; float v = vUv.y;
        float n = fb(vec2(u * 5.0 + v * 2.2 - uTime * 2.6, v * 7.0 - uTime * 1.4));
        float n2 = fb(vec2(u * 11.0 - v * 3.0 - uTime * 4.0, v * 12.0 - uTime * 2.0));
        float a = smoothstep(0.30, 0.70, n * 0.72 + n2 * 0.34) * (0.62 + 0.38 * v) * uFade;
        a *= smoothstep(0.0, 0.05, v) * smoothstep(1.0, 0.86, v);
        vec3 col = mix(vec3(0.30, 0.35, 0.43), vec3(0.66, 0.72, 0.80), clamp(n * (0.5 + v), 0.0, 1.0)) * uLight;
        gl_FragColor = vec4(col, a * 0.95);
      }`,
  });
  const cone = new T.Mesh(geo, mat); cone.renderOrder = 4; cone.frustumCulled = false; g.add(cone);
  const dbM = new T.MeshStandardMaterial({ color: 0x9aa4ae, roughness: 0.9 });
  const debris = new T.InstancedMesh(new T.BoxGeometry(0.45, 0.32, 0.55), dbM, 70); debris.frustumCulled = false; g.add(debris);
  scene.add(g); g.visible = false;
  tornadoRig.group = g; tornadoRig.mat = mat; tornadoRig.cone = cone; tornadoRig.debris = debris;
  tornadoRig.data = []; const r = rngFrom(444);
  for (let i = 0; i < 70; i++) tornadoRig.data.push({ a: r() * TAU, y: r() * 30, spd: 1.6 + r() * 2.4, s: 0.5 + r() * 1.1, ph: r() * 9 });
}
function startTornado() {
  tornadoRig.active = true; tornadoRig.t = 0; tornadoRig.fade = 0; tornadoRig.dur = 28;
  const a = ship.heading + (Math.random() - 0.5) * 0.55;
  tornadoRig.x = ship.x + Math.sin(a) * 48; tornadoRig.z = ship.z + Math.cos(a) * 48;
  tornadoRig.vx = 0; tornadoRig.vz = 0;
  tornadoRig.group.visible = true; tornadoRig.group.position.set(tornadoRig.x, -1.5, tornadoRig.z);
  whisper('左舷外的海面上，起了龙卷风。');
}
function updateTornado(dt) {
  tornadoRig.t += dt;
  const k = tornadoRig.t / tornadoRig.dur;
  tornadoRig.fade = k < 0.12 ? k / 0.12 : k > 0.85 ? (1 - k) / 0.15 : 1;
  // wander & drift with wind, gently keeping near ship
  const dx = ship.x - tornadoRig.x, dz = ship.z - tornadoRig.z, d = Math.hypot(dx, dz) || 1;
  const pull = d > 70 ? 0.32 : d < 30 ? -0.3 : 0.05;
  tornadoRig.vx = damp(tornadoRig.vx, windState.x * 2.4 + dx / d * pull * 2.4, 1.2, dt);
  tornadoRig.vz = damp(tornadoRig.vz, windState.z * 2.4 + dz / d * pull * 2.4, 1.2, dt);
  tornadoRig.x += tornadoRig.vx * dt; tornadoRig.z += tornadoRig.vz * dt;
  tornadoRig.group.position.set(tornadoRig.x, -1.5, tornadoRig.z);
  tornadoRig.mat.uniforms.uTime.value = S.worldTime; tornadoRig.mat.uniforms.uFade.value = tornadoRig.fade * 0.95;
  tornadoRig.mat.uniforms.uLight.value = 0.35 + 0.65 * S.dayBright;
  tornadoRig.cone.rotation.y += dt * 2.2;
  const dm = tornadoRig.debris, arr = tornadoRig.data;
  for (let i = 0; i < arr.length; i++) {
    const p = arr[i]; p.y += p.spd * 2.2 * dt; if (p.y > 30) p.y -= 30;
    const rad = 0.7 + p.y * 0.33, a = p.a + S.worldTime * p.spd;
    const bend = Math.sin(p.y * 0.16 + S.worldTime * 0.6) * (1 + p.y * 0.06);
    _e.set(S.worldTime * p.spd * 1.7 + p.ph, a, p.ph); _q.setFromEuler(_e);
    _p.set(Math.cos(a) * rad + bend, p.y * 1.12, Math.sin(a) * rad); _s.setScalar(p.s * (0.4 + tornadoRig.fade));
    _m.compose(_p, _q, _s); dm.setMatrixAt(i, _m);
  }
  dm.instanceMatrix.needsUpdate = true;
  // pull the ship when close
  if (d < 34) { ship.x += dx / d * (34 - d) * 0.25 * dt; ship.z += dz / d * (34 - d) * 0.25 * dt; }
  if (tornadoRig.t > tornadoRig.dur) { tornadoRig.active = false; tornadoRig.group.visible = false; }
}

// ------------------------------------------------------------------ rain & snow particles
const weatherFx = {};
function buildWeatherFx() {
  // rain: streaks live in world space inside a 110 m tile that wraps around the camera — it rains everywhere you can see
  const N = REDUCED ? 3600 : 14000;
  const seeds = new Float32Array(N * 2 * 3), ends = new Float32Array(N * 2), rnd = new Float32Array(N * 2);
  const r = rngFrom(2024);
  for (let i = 0; i < N; i++) {
    const x = r(), y = r(), z = r(), sp = 0.75 + r() * 0.5;
    for (let k = 0; k < 2; k++) { seeds[(i * 2 + k) * 3] = x; seeds[(i * 2 + k) * 3 + 1] = y; seeds[(i * 2 + k) * 3 + 2] = z; ends[i * 2 + k] = k; rnd[i * 2 + k] = sp; }
  }
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.BufferAttribute(seeds, 3));
  g.setAttribute('aEnd', new T.BufferAttribute(ends, 1));
  g.setAttribute('aRnd', new T.BufferAttribute(rnd, 1));
  g.boundingSphere = new T.Sphere(new T.Vector3(), 1e6);
  const uniforms = { uTime: { value: 0 }, uAmt: { value: 0 }, uWind: { value: new T.Vector2() }, uLen: { value: 0.6 }, uSpeed: { value: 24 }, uCol: { value: new T.Color(0xcfe2f2) }, uOpacity: { value: 0.55 }, uSnow: { value: 0 }, uCam: { value: new T.Vector2() } };
  const mat = new T.ShaderMaterial({
    uniforms, transparent: true, depthWrite: false,
    vertexShader: `
      attribute float aEnd; attribute float aRnd;
      uniform float uTime, uLen, uSpeed, uSnow; uniform vec2 uWind, uCam;
      varying float vA;
      void main(){
        vec3 p = position;
        float fall = fract(p.y - uTime * uSpeed * aRnd / 46.0);
        // world-anchored tile of 150 m that wraps around the camera: particles stay put in the world while the window follows you
        vec2 w = mod(vec2(p.x, p.z) * 150.0 - uCam + 75.0, 150.0) - 75.0 + uCam;
        vec3 c = vec3(w.x, fall * 46.0, w.y);
        float sway = uSnow * sin(uTime * 1.3 + p.x * 60.0 + p.z * 40.0) * 0.8;
        c.x += sway; c.z += sway * 0.6;
        c.x += uWind.x * (1.0 - fall) * 18.0; c.z += uWind.y * (1.0 - fall) * 18.0;
        vec3 vel = normalize(vec3(uWind.x * 0.5 + 0.001, -1.0, uWind.y * 0.5));
        c -= vel * uLen * aEnd * (0.6 + aRnd * 0.7) * (1.0 - uSnow * 0.85);
        vec4 mv = viewMatrix * modelMatrix * vec4(c, 1.0);
        gl_Position = projectionMatrix * mv;
        vA = (1.0 - smoothstep(50.0, 73.0, length(c.xz - uCam))) * smoothstep(1.4, 4.5, length(mv.xyz)) * (0.40 + 0.60 * aRnd);
        if (c.y < 0.03) vA = 0.0;
      }`,
    fragmentShader: `precision highp float; uniform vec3 uCol; uniform float uOpacity; varying float vA; void main(){ if (vA < 0.004) discard; gl_FragColor = vec4(uCol, vA * uOpacity); }`,
  });
  const rain = new T.LineSegments(g, mat); rain.frustumCulled = false; rain.renderOrder = 8; rain.visible = false;
  scene.add(rain);
  weatherFx.rain = rain; weatherFx.rainU = uniforms;

  // snow: points, also world-wrapped around the camera
  const SN = REDUCED ? 500 : 1600, sp = new Float32Array(SN * 3); const rr = rngFrom(909);
  for (let i = 0; i < SN; i++) { sp[i * 3] = rr(); sp[i * 3 + 1] = rr(); sp[i * 3 + 2] = rr(); }
  const sg = new T.BufferGeometry(); sg.setAttribute('position', new T.BufferAttribute(sp, 3)); sg.boundingSphere = new T.Sphere(new T.Vector3(), 1e6);
  const su = { uTime: { value: 0 }, uAmt: { value: 0 }, uPx: { value: 600 }, uCam: { value: new T.Vector2() } };
  const sMat = new T.ShaderMaterial({
    uniforms: su, transparent: true, depthWrite: false,
    vertexShader: `uniform float uTime, uPx; uniform vec2 uCam; varying float vF;
      void main(){ vec3 p = position; float fall = fract(p.y - uTime * 0.035 * (0.6 + p.x));
        vec2 w = mod(vec2(p.x, p.z) * 84.0 - uCam + 42.0, 84.0) - 42.0 + uCam;
        vec3 c = vec3(w.x + sin(uTime*0.6 + p.z*30.0)*1.6, fall*34.0, w.y + cos(uTime*0.5 + p.x*20.0)*1.2);
        vec4 mv = viewMatrix * modelMatrix * vec4(c, 1.0); gl_PointSize = uPx * 0.035 / max(-mv.z, 1.0) * 6.0;
        vF = (1.0 - smoothstep(28.0, 41.0, length(c.xz - uCam))) * smoothstep(1.0, 4.0, length(mv.xyz));
        gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `precision highp float; uniform float uAmt; varying float vF; void main(){ float d = length(gl_PointCoord-0.5)*2.0; float a = smoothstep(1.0, 0.1, d); gl_FragColor = vec4(0.96, 0.98, 1.0, a * uAmt * 0.85 * vF); }`,
  });
  const snow = new T.Points(sg, sMat); snow.frustumCulled = false; snow.renderOrder = 8; snow.visible = false; scene.add(snow);
  weatherFx.snow = snow; weatherFx.snowU = su;
}

// ------------------------------------------------------------------ sky palette
// [t, zenith, horizon, ground, sunCol, hemiSky, hemiGround, sunInt, hemiInt, stars, cloudLit, cloudShade]
// [t, zenith, horizon, band(mid sky), ground, sunCol, hemiSky, hemiGround, sunInt, hemiInt, stars, cloudLit, cloudShade]
const SKY_KEYS = [
  [0.00, 0x060f24, 0x0f2542, 0x0a1a36, 0x081422, 0x8fa8ff, 0x1c365e, 0x0c1626, 0.00, 0.44, 1.00, 0x2a4068, 0x0c162c],
  [0.18, 0x0b1836, 0x1c3458, 0x14294c, 0x101c30, 0xff9c7a, 0x2c4470, 0x18202f, 0.00, 0.47, 0.85, 0x3c4a78, 0x141d38],
  [0.225, 0x1c3268, 0x6a5a8c, 0x4a4a80, 0x3a3a58, 0xff8f68, 0x585c94, 0x3a3448, 0.16, 0.54, 0.45, 0xd08a8e, 0x3a355e],
  [0.258, 0x31569e, 0xff9a62, 0xd87a86, 0xc88a70, 0xffa25a, 0x9aa8dc, 0x93766a, 0.82, 0.68, 0.12, 0xffc59a, 0x7a6696],
  [0.288, 0x2f72c2, 0xffc48e, 0xf0b08e, 0xd2b596, 0xffcc88, 0xb7cdf2, 0xb39c80, 1.12, 0.82, 0.00, 0xfff0d6, 0xa8b0d6],
  [0.312, 0x2074d6, 0xa6dcf2, 0x6cb4f0, 0xbfd6ca, 0xfff1d8, 0xc2ddff, 0xbfb08f, 1.26, 0.90, 0.00, 0xffffff, 0xa6c0e2],
  [0.50, 0x1a6adc, 0x9ad6ef, 0x5ea9ec, 0xb8dad2, 0xfff8ea, 0xcfe6ff, 0xcbbd9c, 1.40, 0.94, 0.00, 0xffffff, 0x9cbae0],
  [0.62, 0x1f72d8, 0xaee0ec, 0x70b4e8, 0xc6ccb0, 0xfff0d0, 0xc9dfff, 0xc6b58f, 1.28, 0.90, 0.00, 0xfffaf0, 0xa6badc],
  [0.675, 0x2f6ec6, 0xffc486, 0xf2bc92, 0xd8b48a, 0xffbe68, 0xd0c8de, 0xb69674, 1.10, 0.80, 0.00, 0xffe6bc, 0x9c8cb0],
  [0.715, 0x3a5ea8, 0xff9350, 0xec8a70, 0xcc8a62, 0xff9c48, 0xb69cc0, 0x8f6d60, 0.86, 0.70, 0.02, 0xffc488, 0x7c608e],
  [0.75, 0x3c4a94, 0xff6c42, 0xc85c7e, 0xb86a5c, 0xff7438, 0xa884b4, 0x7c525a, 0.56, 0.62, 0.10, 0xff9c70, 0x664a84],
  [0.785, 0x2e3674, 0xe86058, 0x88508a, 0x8c505e, 0xff6e54, 0x86669c, 0x4e3648, 0.24, 0.55, 0.30, 0xe2787c, 0x3e3062],
  [0.825, 0x182452, 0x5c4c8e, 0x3e3e78, 0x34405e, 0xdfa898, 0x4a5c90, 0x262e48, 0.08, 0.50, 0.62, 0x6a6c9c, 0x1e2848],
  [0.87, 0x0d1a3a, 0x283c6a, 0x182a54, 0x16223a, 0xb8c4ff, 0x2c4472, 0x121c30, 0.00, 0.47, 0.85, 0x3c4c7c, 0x121c38],
  [0.93, 0x08132a, 0x13294a, 0x0d1e3c, 0x0a1828, 0x93abff, 0x1e3860, 0x0e1828, 0.00, 0.45, 0.97, 0x2c426c, 0x0d182e],
  [1.00, 0x060f24, 0x0f2542, 0x0a1a36, 0x081422, 0x8fa8ff, 0x1c365e, 0x0c1626, 0.00, 0.44, 1.00, 0x2a4068, 0x0c162c],
].map(k => ({ t: k[0], zen: new T.Color(k[1]), hor: new T.Color(k[2]), band: new T.Color(k[3]), gnd: new T.Color(k[4]), sun: new T.Color(k[5]), hs: new T.Color(k[6]), hg: new T.Color(k[7]), sunInt: k[8], hemiInt: k[9], stars: k[10], cl: new T.Color(k[11]), cs: new T.Color(k[12]) }));
const skyNow = { zen: new T.Color(), hor: new T.Color(), band: new T.Color(), gnd: new T.Color(), sun: new T.Color(), hs: new T.Color(), hg: new T.Color(), cl: new T.Color(), cs: new T.Color(), sunInt: 1, hemiInt: 1, stars: 0, fog: new T.Color() };
const sunDir = new T.Vector3(0, 1, 0), moonDir = new T.Vector3(0, 1, 0), keyDir = new T.Vector3(0, 1, 0);
const _gray = new T.Color();
function grayOf(c, out, lift) { const l = c.r * 0.30 + c.g * 0.59 + c.b * 0.11; return out.setRGB(l * 0.96 + (lift || 0), l * 0.99 + (lift || 0), l * 1.05 + (lift || 0)); }

function computeSky() {
  const t = S.time;
  let i = 0; while (i < SKY_KEYS.length - 2 && t >= SKY_KEYS[i + 1].t) i++;
  const A = SKY_KEYS[i], B = SKY_KEYS[i + 1], f = clamp((t - A.t) / (B.t - A.t), 0, 1);
  skyNow.zen.copy(A.zen).lerp(B.zen, f); skyNow.hor.copy(A.hor).lerp(B.hor, f); skyNow.band.copy(A.band).lerp(B.band, f); skyNow.gnd.copy(A.gnd).lerp(B.gnd, f);
  skyNow.sun.copy(A.sun).lerp(B.sun, f); skyNow.hs.copy(A.hs).lerp(B.hs, f); skyNow.hg.copy(A.hg).lerp(B.hg, f);
  skyNow.cl.copy(A.cl).lerp(B.cl, f); skyNow.cs.copy(A.cs).lerp(B.cs, f);
  skyNow.sunInt = lerp(A.sunInt, B.sunInt, f); skyNow.hemiInt = lerp(A.hemiInt, B.hemiInt, f); skyNow.stars = lerp(A.stars, B.stars, f);

  // sun & moon
  const a = (t - 0.25) * TAU;
  sunDir.set(Math.cos(a) * 0.72, Math.sin(a) * 1.0, 0.42 + 0.10 * Math.cos(a)).normalize();
  moonDir.set(-sunDir.x * 0.8, -sunDir.y * 0.9 + 0.28, -sunDir.z * 0.5 + 0.42).normalize();
  S.night = smooth(0.07, -0.10, sunDir.y);
  S.dayBright = smooth(-0.10, 0.22, sunDir.y);

  // weather grading
  const g = wx.gray, dk = wx.dark, bright = 0.30 + 0.70 * S.dayBright;
  grayOf(skyNow.zen, _gray, 0.02); skyNow.zen.lerp(_gray, g * 0.72).multiplyScalar(1 - dk * 0.42);
  grayOf(skyNow.hor, _gray, 0.04); skyNow.hor.lerp(_gray, g * 0.82).multiplyScalar(1 - dk * 0.30);
  grayOf(skyNow.band, _gray, 0.03); skyNow.band.lerp(_gray, g * 0.78).multiplyScalar(1 - dk * 0.36);
  grayOf(skyNow.gnd, _gray, 0.0); skyNow.gnd.lerp(_gray, g * 0.7);
  const clLit = _c1.copy(skyNow.cl).lerp(_c2.setRGB(0.62 * bright, 0.67 * bright, 0.74 * bright), g).multiplyScalar(1 - dk * 0.38);
  const clShade = _c3.copy(skyNow.cs).lerp(_c2.setRGB(0.27 * bright, 0.31 * bright, 0.38 * bright), g).multiplyScalar(1 - dk * 0.25);
  skyNow.cl.copy(clLit); skyNow.cs.copy(clShade);
  skyNow.fog.copy(skyNow.hor).lerp(skyNow.band, 0.32).lerp(skyNow.zen, 0.06);
  // sun colour warmed by weather
  skyNow.sun.lerp(_gray.copy(skyNow.sun).multiplyScalar(0.8), g * 0.5);
  if (S.night > 0.5) skyNow.sun.lerp(_c1.set(0x9db4ff), (S.night - 0.5) * 1.2);

  // key light
  const day = sunDir.y > -0.035;
  if (day) { keyDir.copy(sunDir); } else { keyDir.copy(moonDir); }
  S.isDay = day;
}

function applySky(dt) {
  const night = S.night;
  skyU.uSunDir.value.copy(sunDir); skyU.uMoonDir.value.copy(moonDir);
  skyU.uZenith.value.copy(skyNow.zen); skyU.uHorizon.value.copy(skyNow.hor); skyU.uBand.value.copy(skyNow.band); skyU.uGround.value.copy(skyNow.gnd);
  skyU.uSunCol.value.copy(skyNow.sun); skyU.uCloudLit.value.copy(skyNow.cl); skyU.uCloudShade.value.copy(skyNow.cs);
  skyU.uTime.value = S.worldTime; skyU.uCover.value = wx.cover; skyU.uStars.value = skyNow.stars * (1 - wx.cover * 0.7) * (1 - wx.gray * 0.8);
  skyU.uFlash.value = flash.intensity; skyU.uFlashDir.value.copy(flash.dir);
  skyU.uMoonAmt.value = night; skyU.uSunGlow.value = (1 - wx.gray * 0.75) * smooth(-0.20, 0.03, sunDir.y); skyU.uRainbow.value = S.rainbow;
  skyU.uWind.value.set(windState.x * 1.4 + 0.2, windState.z * 1.4);
  skyMesh.position.copy(camera.position);

  // fog
  scene.fog.color.copy(skyNow.fog); scene.fog.density = 0.00125 * wx.fogMul;
  oU.uFogColor.value.copy(skyNow.fog); oU.uFogDensity.value = scene.fog.density;

  // lights
  const dayAmt = S.isDay ? 1 : 0;
  const keyInt = S.isDay ? skyNow.sunInt * smooth(-0.03, 0.16, sunDir.y) : 0.42 * night;
  sun.intensity = (keyInt + flash.intensity * 1.4) * (1 - wx.dark * 0.3);
  sun.color.copy(S.isDay ? skyNow.sun : _c1.set(0xa9c0ff));
  if (flash.intensity > 0.02) sun.color.lerp(_c1.set(0xcfe0ff), clamp(flash.intensity, 0, 1) * 0.7);
  sun.position.set(ship.x + keyDir.x * 170, Math.max(20, keyDir.y * 170), ship.z + keyDir.z * 170);
  sun.target.position.set(ship.x, 0, ship.z);
  const hemiInt = (skyNow.hemiInt * (1 - night * 0.25)) * (1 - wx.dark * 0.25) + flash.intensity * 0.5;
  hemi.intensity = hemiInt; hemi.color.copy(skyNow.hs); hemi.groundColor.copy(skyNow.hg);

  // sails & materials
  const ss = shipRig.sailShared;
  ss.uTime.value = S.worldTime; ss.uGlow.value = 0.35 + 0.65 * night; ss.uNight.value = night;
  ss.uLightDir.value.copy(keyDir); ss.uLightCol.value.copy(sun.color).multiplyScalar(clamp(sun.intensity * 0.56, 0.18, 0.86));
  ss.uAmbient.value.copy(skyNow.hs).lerp(_c3.set(0xffffff), 0.42).multiplyScalar(0.50 + 0.15 * dayAmt);
  shipRig.flagU.uTime.value = S.worldTime; shipRig.flagU.uNight.value = night;

  // windows / lanterns
  const winCol = _c1.set(0xd9b273).lerp(_c2.set(0xffe0a2), night);
  shipRig.winMat.color.copy(winCol); shipRig.lanternM.color.copy(_c1.set(0xd9b273).lerp(_c2.set(0xffd58a), night));
  shipRig.portM.color.copy(_c1.set(0xcaa46a).lerp(_c2.set(0xffd58a), night));
  shipRig.lanternLight.intensity = night * 2.2 * (0.9 + 0.1 * Math.sin(S.now * 9));
  windU.uWindAmt.value = windState.str * windState.gust;
  windU.uTime.value = S.worldTime;
  for (const pn of ['palms', 'grass', 'puffs']) POOLS[pn].mesh.material.color.copy(_c1.set(SEASON_TINTS[S.season]));

  // ocean uniforms
  oU.uTime.value = S.worldTime; oU.uWaveAmp.value = wx.waves;
  oU.uLightDir.value.copy(keyDir); oU.uLightCol.value.copy(sun.color).multiplyScalar(clamp(sun.intensity * 0.82, 0.22, 1.3));
  oU.uZenith.value.copy(skyNow.zen); oU.uHorizon.value.copy(skyNow.hor);
  oU.uFlash.value = flash.intensity;
  const grayd = wx.gray * 0.9, gdk = (0.42 + 0.58 * S.dayBright) * (1 - wx.dark * 0.42);
  // sea body: deep ink-teal by day → indigo night; lagoon shallows stay bright turquoise; sunset warms the deep
  const twi = clamp(1 - Math.abs(sunDir.y) * 3.2, 0, 1) * (1 - night * 0.85);
  oU.uDeep.value.set(0x043a5e).lerp(_c1.set(0x031a30), night);
  oU.uMid.value.set(0x0a6a86).lerp(_c1.set(0x062b44), night);
  oU.uShallow.value.set(0x12aaa8).lerp(_c1.set(0x0c4658), night);
  oU.uScatter.value.set(0x0fb090).lerp(_c1.set(0x0a3e48), night);
  if (twi > 0.01) {
    const warmTint = _c2.copy(skyNow.sun).lerp(_c1.set(0xff8a50), 0.45);
    oU.uDeep.value.lerp(warmTint, twi * 0.16); oU.uMid.value.lerp(warmTint, twi * 0.24); oU.uShallow.value.lerp(warmTint, twi * 0.26); oU.uScatter.value.lerp(warmTint, twi * 0.20);
  }
  oU.uDeep.value.lerp(_c1.set(0x1c3c4a).multiplyScalar(gdk), grayd * 0.72);
  oU.uMid.value.lerp(_c1.set(0x2c5662).multiplyScalar(gdk), grayd * 0.72);
  oU.uShallow.value.lerp(_c1.set(0x5d8a90).multiplyScalar(gdk), grayd * 0.72);
  oU.uScatter.value.lerp(_c1.set(0x396a72).multiplyScalar(gdk), grayd * 0.72);
  oU.uFoamCol.value.copy(_c1.set(0xfffdf4).lerp(_c2.set(0x93b4c8), night * 0.78)).multiplyScalar(1 - wx.dark * 0.22);
  oU.uRain.value = wx.rain * (1 - wx.snow);
  oU.uGray.value = wx.gray * (0.55 + 0.45 * S.dayBright);
  oU.uFoamAmt.value = 0.30 + wx.waves * 0.36;
}

// ------------------------------------------------------------------ particles helpers for ambient fx
const ambient = { wakeAcc: 0, spoutAcc: 0, fireflyAcc: 0, glintAcc: 0 };
const fireflies = [];
function buildFireflies() {
  for (let i = 0; i < 14; i++) fireflies.push({ a: Math.random() * TAU, r: 4 + Math.random() * 18, y: 1 + Math.random() * 4, ph: Math.random() * 9, sp: 0.2 + Math.random() * 0.3 });
}

// ------------------------------------------------------------------ audio (all synthesized)
const Sound = {
  ctx: null, master: null, oceanG: null, windG: null, windF: null, rainG: null, ready: false,
  init() {
    if (this.ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
    try {
      const ctx = this.ctx = new AC();
      this.master = ctx.createGain(); this.master.gain.value = 0.0; this.master.connect(ctx.destination);
      const len = ctx.sampleRate * 2, buf = ctx.createBuffer(1, len, ctx.sampleRate), d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      this.noiseBuf = buf;
      const mkNoise = (type, freq, q, gain) => { const s = ctx.createBufferSource(); s.buffer = buf; s.loop = true; const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q; const g = ctx.createGain(); g.gain.value = gain; s.connect(f); f.connect(g); g.connect(this.master); s.start(); return { g, f }; };
      const oc = mkNoise('lowpass', 380, 0.6, 0.13); this.oceanG = oc.g; this.oceanF = oc.f;
      const lfo = ctx.createOscillator(); lfo.frequency.value = 0.11; const lg = ctx.createGain(); lg.gain.value = 0.05; lfo.connect(lg); lg.connect(this.oceanG.gain); lfo.start();
      const wd = mkNoise('bandpass', 640, 1.1, 0.0); this.windG = wd.g; this.windF = wd.f;
      const rn = mkNoise('highpass', 2400, 0.5, 0.0); this.rainG = rn.g;
      // engine hum + boost hiss layers
      const eo = ctx.createOscillator(); eo.type = 'sawtooth'; eo.frequency.value = 46;
      const ef = ctx.createBiquadFilter(); ef.type = 'lowpass'; ef.frequency.value = 160; ef.Q.value = 0.8;
      const eg = ctx.createGain(); eg.gain.value = 0.0; eo.connect(ef); ef.connect(eg); eg.connect(this.master); eo.start();
      this.engO = eo; this.engG = eg; this.engF = ef;
      const bh = mkNoise('bandpass', 1700, 0.75, 0.0); this.boostG = bh.g; this.boostF = bh.f;
      this.master.gain.setTargetAtTime(0.9, ctx.currentTime, 1.5);
      this.ready = true;
    } catch (e) { /* audio unavailable */ }
  },
  tick() {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    this.windG.gain.setTargetAtTime(0.03 + windState.str * windState.gust * 0.11 + ship.speed * 0.006, t, 0.4);
    this.windF.frequency.setTargetAtTime(520 + windState.str * 380 + ship.speed * 20, t, 0.5);
    this.rainG.gain.setTargetAtTime(wx.rain * 0.075 * (1 - wx.snow * 0.6), t, 0.6);
    if (this.engO) {
      const engOn = S.phase === 'play' && !play.ashore;
      const bA = engOn ? drive.boostAmt : 0, kA = engOn ? drive.brakeAmt : 0;
      const sp = clamp(ship.speed / 6, 0, 1);
      this.engG.gain.setTargetAtTime(engOn ? (0.010 + sp * 0.026 + bA * 0.030) * (1 - kA * 0.6) : 0, t, 0.14);
      this.engO.frequency.setTargetAtTime(40 + ship.speed * 11 + bA * 30, t, 0.12);
      this.engF.frequency.setTargetAtTime(140 + ship.speed * 32 + bA * 190, t, 0.12);
      this.boostG.gain.setTargetAtTime(bA * 0.06, t, 0.18);
      this.boostF.frequency.setTargetAtTime(1400 + ship.speed * 130, t, 0.2);
    }
  },
  whoosh() {
    if (!this.ready) return; const ctx = this.ctx, t = ctx.currentTime;
    const s = ctx.createBufferSource(); s.buffer = this.noiseBuf; s.loop = true;
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 0.9; f.frequency.setValueAtTime(380, t); f.frequency.exponentialRampToValueAtTime(1900, t + 0.55);
    const g = ctx.createGain(); s.connect(f); f.connect(g); g.connect(this.master); s.start(t, Math.random()); s.stop(t + 1.0);
    this.env(g, t, 0.10, 0.17, 0.75);
  },
  brake() {
    if (!this.ready) return; const ctx = this.ctx, t = ctx.currentTime;
    const s = ctx.createBufferSource(); s.buffer = this.noiseBuf; s.loop = true;
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.setValueAtTime(1200, t); f.frequency.exponentialRampToValueAtTime(220, t + 0.75);
    const g = ctx.createGain(); s.connect(f); f.connect(g); g.connect(this.master); s.start(t, Math.random()); s.stop(t + 0.95);
    this.env(g, t, 0.03, 0.16, 0.8);
    const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.setValueAtTime(120, t); o.frequency.exponentialRampToValueAtTime(52, t + 0.35);
    const og = ctx.createGain(); o.connect(og); og.connect(this.master); this.env(og, t, 0.02, 0.09, 0.4); o.start(t); o.stop(t + 0.5);
  },
  pour() {
    if (!this.ready) return; const ctx = this.ctx, t = ctx.currentTime;
    const s = ctx.createBufferSource(); s.buffer = this.noiseBuf; s.loop = true;
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 1050; f.Q.value = 1.6;
    const g = ctx.createGain(); s.connect(f); f.connect(g); g.connect(this.master); s.start(t, Math.random()); s.stop(t + 2.2);
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.045, t + 0.3); g.gain.linearRampToValueAtTime(0.03, t + 1.4); g.gain.exponentialRampToValueAtTime(0.0001, t + 2.1);
  },
  sizzle() {
    if (!this.ready) return; const ctx = this.ctx, t = ctx.currentTime;
    const s = ctx.createBufferSource(); s.buffer = this.noiseBuf; s.loop = true;
    const f = ctx.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 3600;
    const g = ctx.createGain(); s.connect(f); f.connect(g); g.connect(this.master); s.start(t, Math.random()); s.stop(t + 4.6);
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.05, t + 0.25); g.gain.linearRampToValueAtTime(0.035, t + 3.2); g.gain.exponentialRampToValueAtTime(0.0001, t + 4.5);
  },
  env(node, t0, a, peak, d) { node.gain.cancelScheduledValues(t0); node.gain.setValueAtTime(0.0001, t0); node.gain.linearRampToValueAtTime(peak, t0 + a); node.gain.exponentialRampToValueAtTime(0.0001, t0 + a + d); },
  horn() {
    if (!this.ready) return; const ctx = this.ctx, t = ctx.currentTime;
    const g = ctx.createGain(); g.gain.value = 0; const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 520; f.connect(g); g.connect(this.master);
    [98, 98.9, 147].forEach((fr, i) => { const o = ctx.createOscillator(); o.type = i < 2 ? 'sawtooth' : 'triangle'; o.frequency.setValueAtTime(fr * 0.94, t); o.frequency.linearRampToValueAtTime(fr, t + 0.12); o.connect(f); o.start(t); o.stop(t + 1.9); });
    this.env(g, t, 0.08, 0.20, 1.4);
  },
  thunder() {
    if (!this.ready) return; const ctx = this.ctx, t = ctx.currentTime;
    const s = ctx.createBufferSource(); s.buffer = this.noiseBuf; s.loop = true; const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.setValueAtTime(260, t); f.frequency.exponentialRampToValueAtTime(70, t + 2.6);
    const g = ctx.createGain(); s.connect(f); f.connect(g); g.connect(this.master); s.start(t, Math.random()); s.stop(t + 3.4);
    this.env(g, t, 0.04, 0.55, 3.0);
  },
  gull() {
    if (!this.ready) return; const ctx = this.ctx, t = ctx.currentTime;
    const n = 2 + Math.floor(Math.random() * 2);
    for (let i = 0; i < n; i++) {
      const o = ctx.createOscillator(); o.type = 'sine'; const g = ctx.createGain(); o.connect(g); g.connect(this.master);
      const t0 = t + i * 0.24, base = 1250 + Math.random() * 250;
      o.frequency.setValueAtTime(base, t0); o.frequency.exponentialRampToValueAtTime(base * 1.5, t0 + 0.07); o.frequency.exponentialRampToValueAtTime(base * 0.78, t0 + 0.22);
      this.env(g, t0, 0.02, 0.035, 0.24); o.start(t0); o.stop(t0 + 0.32);
    }
  },
  chime(soft, base) {
    if (!this.ready) return; const ctx = this.ctx, t = ctx.currentTime; const b = base || 880;
    [1, 1.5, 2.0, 3.0].forEach((m, i) => { const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = b * m; const g = ctx.createGain(); o.connect(g); g.connect(this.master); this.env(g, t + i * 0.045, 0.01, (soft ? 0.035 : 0.06) / (1 + i * 0.4), 1.1); o.start(t + i * 0.045); o.stop(t + i * 0.045 + 1.4); });
  },
  splash(big) {
    if (!this.ready) return; const ctx = this.ctx, t = ctx.currentTime;
    const s = ctx.createBufferSource(); s.buffer = this.noiseBuf; const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.setValueAtTime(1500, t); f.frequency.exponentialRampToValueAtTime(500, t + 0.4); f.Q.value = 0.7;
    const g = ctx.createGain(); s.connect(f); f.connect(g); g.connect(this.master); s.start(t, Math.random()); s.stop(t + 0.8);
    this.env(g, t, 0.01, big ? 0.28 : 0.10, big ? 0.6 : 0.3);
  },
  creak() {
    if (!this.ready) return; const ctx = this.ctx, t = ctx.currentTime;
    const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.setValueAtTime(62 + Math.random() * 20, t); o.frequency.linearRampToValueAtTime(48, t + 0.7);
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 240; const g = ctx.createGain(); o.connect(f); f.connect(g); g.connect(this.master);
    this.env(g, t, 0.15, 0.03, 0.6); o.start(t); o.stop(t + 0.9);
  },
};

// ------------------------------------------------------------------ UI helpers
const elMood = document.getElementById('mood'), elWhisper = document.getElementById('whisper'), elWText = document.getElementById('whisperText');
const elNeedle = document.getElementById('needle'), elOrb = document.getElementById('orb'), elHud = document.getElementById('hud'), elTitle = document.getElementById('title'), elLoading = document.getElementById('loading');
const elSkyBtns = Array.from(document.querySelectorAll('#skyRow button')), elSpd = document.getElementById('spd'), elSpdVal = document.getElementById('spdVal');
let lastWxUiKey = '';
function syncSkyUI() {
  const key = (wx.auto ? 'auto' : wx.name);
  if (key === lastWxUiKey) return; lastWxUiKey = key;
  for (const b of elSkyBtns) b.classList.toggle('on', b.dataset.wx === key);
}
function fmtSpeed(v) { return (v % 1 === 0 ? v.toFixed(0) : v.toFixed(2).replace(/0+$/, '').replace(/\.$/, '')) + '×'; }
if (elSpd) {
  elSpd.addEventListener('input', () => { const v = parseFloat(elSpd.value) || 1; wx.speed = v; elSpdVal.textContent = fmtSpeed(v); });
  elSpd.addEventListener('change', () => { elSpd.blur(); });
}
// ---- sky console: time-of-day lock, sail speed, flight mode
const elTodAuto = document.getElementById('todAuto'), elTod = document.getElementById('tod'), elTodVal = document.getElementById('todVal');
const elShipSpd = document.getElementById('spdShip'), elShipVal = document.getElementById('shipVal'), elFlyBtn = document.getElementById('flyBtn'), elShipBtn = document.getElementById('shipBtn');
let lastTodUi = '';
function syncTodUI() {
  const k = S.timeLock ? 'lock' : 'auto';
  if (k !== lastTodUi) {
    lastTodUi = k;
    if (elTodAuto) { elTodAuto.textContent = S.timeLock ? '锁定' : '自动'; elTodAuto.classList.toggle('on', S.timeLock); elTodAuto.title = S.timeLock ? '点击让时间重新流动' : '点击定格此刻的太阳'; }
  }
  if (elTodVal) elTodVal.textContent = timeName(S.time);
  if (elTod && document.activeElement !== elTod) { const tv = parseFloat(elTod.value); if (Math.abs(tv - S.time) > 0.004) elTod.value = S.time.toFixed(3); }
}
if (elTodAuto) elTodAuto.addEventListener('click', (e) => {
  e.stopPropagation(); S.timeLock = !S.timeLock; lastTodUi = ''; syncTodUI();
  whisper(S.timeLock ? `时间定格在了${timeName(S.time)}。` : '时间继续流动。'); elTodAuto.blur();
});
if (elTod) {
  elTod.addEventListener('input', () => { S.timeLock = true; S.time = clamp(parseFloat(elTod.value) || 0.4, 0, 0.9999); lastTodUi = ''; syncTodUI(); S.autoDrift = false; });
  elTod.addEventListener('change', () => elTod.blur());
}
function fmtShipSpeed(v) { return v < 0.05 ? '0' : (v % 1 === 0 ? v.toFixed(0) : v.toFixed(2).replace(/0+$/, '').replace(/\.$/, '')); }
function syncShipUI() {
  if (elShipSpd) elShipSpd.value = clamp(S.shipSpeed, 0, 6);
  if (elShipVal) elShipVal.textContent = fmtShipSpeed(S.shipSpeed) + (S.fly ? ' ✈' : '');
  if (elFlyBtn) elFlyBtn.classList.toggle('on', !!S.fly);
}
function toggleFly() {
  if (play.activity || play.ashore) { whisper('先把眼前的事收个尾。'); return; }
  S.fly = !S.fly; syncShipUI();
  whisper(S.fly ? '引擎抬头——飞船离开海面，飞起来了。' : '船身缓缓落回海面。');
}
if (elShipSpd) {
  elShipSpd.addEventListener('input', () => { S.shipSpeed = clamp(parseFloat(elShipSpd.value) || 0, 0, 6); if (S.phase === 'play') ship.targetSpeed = S.shipSpeed; syncShipUI(); });
  elShipSpd.addEventListener('change', () => elShipSpd.blur());
}
if (elFlyBtn) elFlyBtn.addEventListener('click', (e) => { e.stopPropagation(); toggleFly(); elFlyBtn.blur(); });
if (elShipBtn) {
  elShipBtn.textContent = SHIP_VARIANT === 'assault' ? '换探索型' : '换突击型';
  elShipBtn.title = '切换飞船造型并重新载入';
  elShipBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    try {
      localStorage.setItem('glassSeaShipVariant', SHIP_VARIANT === 'assault' ? 'explorer' : 'assault');
      const u = new URL(location.href); u.searchParams.delete('ship'); history.replaceState(null, '', u.pathname + u.search + u.hash);
    } catch {}
    location.reload();
  });
}
syncShipUI();
for (const b of elSkyBtns) b.addEventListener('click', (e) => {
  e.stopPropagation();
  const n = b.dataset.wx;
  if (n === 'auto') {
    wx.auto = true; wxTimer = 6;
    whisper('天空自己拿主意了。');
  } else if (WX_DEFS[n]) {
    wx.auto = false; setWeather(n);
    const lines = { clear: '云层散开了。', fair: '又是好风。', overcast: '乌云从西边压过来了。', rain: '雨脚从海平线那边扫过来。', storm: '天色暗了，雷暴要来了。', fog: '海面蒙上了一层雾。', hurricane: '飓风逼近，扶稳帽子。', tornado: '那边有什么在打转。' };
    whisper(lines[n] || '天色变了。');
  }
  syncSkyUI(); b.blur();
});

let whisperTimer = 0, lastMood = '';
function whisper(text, dur) {
  elWText.textContent = text; elWhisper.classList.add('show'); whisperTimer = dur || 4.6;
}
function timeName(t) {
  if (t < 0.22) return '午夜'; if (t < 0.30) return '破晓'; if (t < 0.45) return '清晨'; if (t < 0.56) return '正午';
  if (t < 0.68) return '午后'; if (t < 0.75) return '黄金时刻'; if (t < 0.82) return '日落'; if (t < 0.89) return '黄昏'; return '夜晚';
}
function updateHud(dt) {
  if (whisperTimer > 0) { whisperTimer -= dt; if (whisperTimer <= 0) elWhisper.classList.remove('show'); }
  const m = `${SEASONS[S.season]} · ${timeName(S.time)} · ${wx.label}`;
  if (m !== lastMood) { lastMood = m; elMood.textContent = m; }
  syncSkyUI();
  syncTodUI(); elNeedle.setAttribute('transform', `rotate(${((ship.heading - PI) * 180 / PI).toFixed(1)} 50 50)`);
  const a = S.time * TAU - PI / 2;
  elOrb.setAttribute('cx', (50 + Math.cos(a) * 43).toFixed(1)); elOrb.setAttribute('cy', (50 + Math.sin(a) * 43).toFixed(1));
  elOrb.setAttribute('fill', S.time > 0.22 && S.time < 0.80 ? '#ffd77a' : '#cfe0ff');
  elMood.style.color = S.night > 0.55 ? '#dfe8ff' : '#ffffff';
}

// ------------------------------------------------------------------ interactions
const CAPTAIN_LINES = [
  '一整片玻璃海，一眼望到底。小心边缘。',
  '你来掌一会儿舵，我眯一下。',
  '鲸鱼！快看——像山一样大，还比山安静。',
  '又有人往海里扔牌子了。',
  '金币！我就知道这片海挺喜欢你。',
  '天色要变，我们就跟着变。',
  '午饭落在船舱里了，大概这样也好。',
  '那座岛是新的，我敢发誓。',
  '感觉到了吗？整片海在跟我们一块儿呼吸。',
  '星星是留给熬夜的水手的。',
];
let lineIdx = 0;
function hornAndWave(power) {
  const pw = clamp(power === undefined ? 0.6 : power, 0.3, 2.0);
  Sound.horn();
  const line = CAPTAIN_LINES[lineIdx++ % CAPTAIN_LINES.length];
  whisper(line);
  capRig.wantWave = 3.2;
  if (S.phase === 'play') sparkleBurst(ship.x, 1.6, ship.z, 4, 0x9ff4ff, 0.9);
  else whisper(line);
}
function openChest(g) {
  g.userData.target = g.userData.target > 0.5 ? 0 : 1;
  if (g.userData.target > 0.5) {
    Sound.chime(false, 784); whisper('宝箱开了，先到先得。');
    g.updateWorldMatrix(true, false);
    _v1.set(0, 0.7, 0).applyMatrix4(g.matrixWorld);
    for (let i = 0; i < 16; i++) {
      const a = Math.random() * TAU, sp = 0.8 + Math.random() * 1.9;
      fxAdd.spawn(_v1.x, _v1.y, _v1.z, Math.cos(a) * sp, 2.6 + Math.random() * 2.8, Math.sin(a) * sp, 1.0 + Math.random() * 0.7, 0.32 + Math.random() * 0.28, i % 3 ? 0xffd36b : 0xfff2b0, 8.5, 0.7, 1, 0.2);
    }
    addRipple(g.position.x, g.position.z, 0.35);
  }
}
function smashSign(g) {
  if (!g.visible) return;
  g.visible = false;
  g.getWorldPosition(_v1);
  addRipple(_v1.x, _v1.z, 0.45); splashBurst(_v1.x, 0.1, _v1.z, 9, 1.5);
  for (let i = 0; i < 10; i++) fxSoft.spawn(_v1.x + (Math.random() - 0.5) * 2, 0.8 + Math.random(), _v1.z + (Math.random() - 0.5) * 2, (Math.random() - 0.5) * 3, 1.5 + Math.random() * 2.5, (Math.random() - 0.5) * 3, 0.9 + Math.random() * 0.8, 0.32 + Math.random() * 0.3, i % 2 ? 0xf4ecd8 : 0xe8633a, 6, 0.8, 0.95, 0.2);
  Sound.splash(true); Sound.chime(false, 440); whisper('清爽多了。');
}

const raycaster = new T.Raycaster();
const pointerNdc = new T.Vector2();
const seaPlane = new T.Plane(new T.Vector3(0, 1, 0), 0);
function handleClick(cx, cy, power) {
  if (S.phase !== 'play') return;
  // tapping the water while a fish is biting reels it in
  if (play.activity === 'fishing' && play.phase === 'bite') { reelFish(); return; }
  if (play.ashore) return;
  pointerNdc.x = (cx / window.innerWidth) * 2 - 1; pointerNdc.y = -(cy / window.innerHeight) * 2 + 1;
  raycaster.setFromCamera(pointerNdc, camera);
  const ray = raycaster.ray;
  // 1. clickable objects
  const roots = [];
  for (const rec of islands.values()) {
    if (rec.grow < 0.5) continue;
    if (rec.chest) roots.push(rec.chest); if (rec.skull) roots.push(rec.skull); if (rec.sign && rec.sign.visible) roots.push(rec.sign);
  }
  roots.push(shipRig.root);
  const hits = raycaster.intersectObjects(roots, true);
  if (hits.length) {
    let o = hits[0].object, fn = null;
    while (o) { if (o.userData && o.userData.onClick) { fn = o.userData.onClick; break; } o = o.parent; }
    if (fn) { fn(power); return; }
  }
  // 2. coins
  let best = null, bestD = 1e9;
  for (const c of coinRig.list) {
    if (!c.active || c.taken || c.grow < 0.8) continue;
    _v1.set(c.x, 0.25, c.z); _v2.copy(_v1).sub(ray.origin); const t = _v2.dot(ray.direction); if (t < 0) continue;
    const d = _v3.copy(ray.origin).addScaledVector(ray.direction, t).distanceTo(_v1);
    if (d < 2.0 && t < bestD) { bestD = t; best = c; }
  }
  if (best) { collectCoin(best); return; }
  // 3. the sea — softer taps make small rings, hard press-and-hold throws a real plop
  if (ray.intersectPlane(seaPlane, _v1)) {
    const pw = clamp(power === undefined ? 0.6 : power, 0.25, 2.2);
    addRipple(_v1.x, _v1.z, 0.26 + pw * 0.26);
    splashBurst(_v1.x, 0.05, _v1.z, Math.round(2 + pw * 3), 0.5 + pw * 0.45);
    Sound.splash(pw > 1.6);
    // startle nearby fish
    fishRig.scareT = 2.2; fishRig.scareX = _v1.x; fishRig.scareZ = _v1.z;
  }
}
// held-down press on open water: keeps pulsing rings while the finger rests, stronger the longer / harder it is
function handlePress(cx, cy, power) {
  if (S.phase !== 'play') return;
  pointerNdc.x = (cx / window.innerWidth) * 2 - 1; pointerNdc.y = -(cy / window.innerHeight) * 2 + 1;
  raycaster.setFromCamera(pointerNdc, camera);
  if (raycaster.ray.intersectPlane(seaPlane, _v1)) {
    const pw = clamp(power, 0.3, 1.7);
    addRipple(_v1.x, _v1.z, 0.30 + pw * 0.26);
    splashBurst(_v1.x, 0.05, _v1.z, Math.round(2 + pw * 2), 0.55 + pw * 0.4);
    Sound.splash(pw > 1.45);
    fishRig.scareT = 2.0; fishRig.scareX = _v1.x; fishRig.scareZ = _v1.z;
  }
}
function collectCoin(c) {
  c.taken = true; c.fly = 0.001; c.fx = c.x; c.fy = 0.3; c.fz = c.z;
  Sound.chime(false, 990); sparkleBurst(c.x, 0.4, c.z, 10, 0xffe08a, 2.4); addRipple(c.x, c.z, 0.45);
  whisper('金币落进罐子里了。');
}

// ------------------------------------------------------------------ helm: autopilot, boost, brake
function angDiff(a, b) { let d = (a - b + PI) % TAU; if (d < 0) d += TAU; return d - PI; }
function islandName(rec) {
  if (!rec || !rec.def) return '小岛';
  const lm = rec.def.landmark;
  if (lm === 'skull') return '骷髅岛';
  if (lm === 'lighthouse') return '灯塔岛';
  if (lm === 'spire') return '尖峰岛';
  return ISLAND_NAMES[rec.def.seed % ISLAND_NAMES.length];
}
function shoreRadius(rec, ang) { return rec.r * 0.8 * islandShape(rec.def, ang); }
function colRadius(rec) { return rec.r * 0.9 + 4.5 * SHIP_SCALE; }

// choose the next waypoint: orbit a fresh island (so the player can press E to land), else wander open sea
function pickAutoGoal() {
  const g = drive.goal;
  if (g && g.kind === 'circle' && g.rec && islands.has(g.rec.key)) {
    g.cyc = (g.cyc || 0) + 1;
    if (g.cyc <= 5) {
      const rec = g.rec;
      const cur = Math.atan2(g.x - rec.x, g.z - rec.z);
      const ang = cur + (g.dir || 1) * 0.85;
      const R = shoreRadius(rec, ang) + 17;
      g.x = rec.x + Math.sin(ang) * R; g.z = rec.z + Math.cos(ang) * R;
      drive.goalT = 0;
      return;
    }
  }
  let best = null, bestS = 1e9;
  for (const rec of islands.values()) {
    if (rec.grow < 0.85 || !rec.landed) continue;
    if (g && g.rec === rec) continue;
    const d = Math.hypot(rec.x - ship.x, rec.z - ship.z);
    if (d < 26 || d > 280) continue;
    let s = d;
    if (rec.def && rec.def.hero) s -= 60;
    else if (rec.chest) s -= 18;
    if (s < bestS) { bestS = s; best = rec; }
  }
  if (best) {
    const ang = Math.atan2(ship.x - best.x, ship.z - best.z);
    const R = shoreRadius(best, ang) + 17;
    drive.goal = { x: best.x + Math.sin(ang) * R, z: best.z + Math.cos(ang) * R, rec: best, kind: 'circle', cyc: 0, dir: Math.random() < 0.5 ? 1 : -1 };
    drive.goalT = 0;
    return;
  }
  const h = ship.heading + (Math.random() - 0.5) * 1.1;
  const R = 110 + Math.random() * 50;
  drive.goal = { x: ship.x + Math.sin(h) * R, z: ship.z + Math.cos(h) * R, rec: null, kind: 'cruise' };
  drive.goalT = 0;
}
function autoSteerTo(dt) {
  drive.goalT += dt;
  if (!drive.goal) pickAutoGoal();
  let g = drive.goal;
  let dx = g.x - ship.x, dz = g.z - ship.z, gd = Math.hypot(dx, dz);
  if (gd < 11 || drive.goalT > 50) {
    pickAutoGoal(); g = drive.goal;
    dx = g.x - ship.x; dz = g.z - ship.z; gd = Math.hypot(dx, dz) || 1;
  }
  let tx = dx / (gd || 1), tz = dz / (gd || 1);
  const fwdX = Math.sin(ship.heading), fwdZ = Math.cos(ship.heading);
  // steer around islands in the way (tangential glide + gentle outward push)
  const look = 30 + ship.speed * 7;
  for (const rec of islands.values()) {
    if (rec.grow < 0.8) continue;
    const rx = ship.x - rec.x, rz = ship.z - rec.z, rd = Math.hypot(rx, rz) || 1;
    const colR = colRadius(rec);
    const clearance = rd - colR;
    const ahead = (rec.x - ship.x) * fwdX + (rec.z - ship.z) * fwdZ;
    if (ahead < -12 || ahead > look + colR * 0.6 || clearance > 24) continue;
    const nx = rx / rd, nz = rz / rd;
    const t1x = -nz, t1z = nx;
    const side = (t1x * fwdX + t1z * fwdZ) >= 0 ? 1 : -1;
    const w = clamp(1 - clearance / 24, 0, 1) * 0.95;
    tx += (t1x * side * 1.25 + nx * 0.55) * w; tz += (t1z * side * 1.25 + nz * 0.55) * w;
  }
  const want = Math.atan2(tx, tz);
  return clamp(angDiff(want, ship.heading) * 2.1, -1.35, 1.35);
}
function brakeShip() {
  if (S.phase !== 'play') return;
  if (play.ashore) { whisper('已经在岛上啦。'); return; }
  if (play.activity) { whisper('先把手里的事忙完。'); return; }
  if (drive.mode === 'brake' && ship.speed < 0.08) return;
  drive.mode = 'brake'; drive.idle = 0;
  ship.targetSpeed = 0;
  Sound.brake();
  addRipple(ship.x + Math.sin(ship.heading) * 8 * SHIP_SCALE, ship.z + Math.cos(ship.heading) * 8 * SHIP_SCALE, 0.55);
}
function stopShipForActivity() {
  drive.mode = 'brake'; drive.idle = 0; ship.targetSpeed = 0;
}

// ------------------------------------------------------------------ leisure rigs (fishing line, net, shore camp, deck gear)
const _l1 = new T.Vector3(), _l2 = new T.Vector3(), _l3 = new T.Vector3();
const leisure = {
  rodLine: null, rodGeo: null, bobber: null, bobWorld: new T.Vector3(), caughtFish: null,
  net: null, camp: null, campCanopy: null, gear: null, shipTea: null, shipGrill: null, shipSkewers: null,
  shipTeaAnchor: null, shipFireAnchor: null, shipFlame: null,
  fishGeo: null, fishMat: null,
  smokeAcc: 0, steamAcc: 0, bubbleAcc: 0, emberAcc: 0, grillSmokeAcc: 0,
};
function buildLeisureRigs() {
  const L = leisure;
  // ---- fishing line (sagging 16-point curve) + bobber
  const LN = 16;
  L.rodGeo = new T.BufferGeometry();
  L.rodGeo.setAttribute('position', new T.BufferAttribute(new Float32Array(LN * 3), 3));
  L.rodLine = new T.Line(L.rodGeo, new T.LineBasicMaterial({ color: 0xf8fcff, transparent: true, opacity: 0.9 }));
  L.rodLine.frustumCulled = false; L.rodLine.visible = false; scene.add(L.rodLine);
  const bb = new T.Group();
  bb.add(new T.Mesh(new T.SphereGeometry(0.34, 10, 8), new T.MeshStandardMaterial({ color: 0xff5a3c, roughness: 0.4 })));
  const bw = new T.Mesh(new T.SphereGeometry(0.25, 10, 8), new T.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4 })); bw.position.y = 0.26; bb.add(bw);
  const bs = new T.Mesh(new T.CylinderGeometry(0.04, 0.04, 0.7, 5), new T.MeshStandardMaterial({ color: 0xffd36b, roughness: 0.5 })); bs.position.y = 0.62; bb.add(bs);
  bb.visible = false; scene.add(bb); L.bobber = bb;
  // caught fish prop (re-uses the instanced fish silhouette with a full-opacity material)
  L.fishGeo = fishRig.mesh.geometry;
  L.fishMat = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.38, metalness: 0.12 });
  L.caughtFish = new T.Mesh(L.fishGeo, L.fishMat); L.caughtFish.visible = false; L.caughtFish.castShadow = true; scene.add(L.caughtFish);

  // ---- cast net
  const net = new T.Group();
  const ringM = new T.MeshStandardMaterial({ color: 0xd9773f, roughness: 0.65 });
  const r1 = new T.Mesh(new T.TorusGeometry(2.3, 0.085, 6, 30), ringM); r1.rotation.x = PI / 2; net.add(r1);
  const r2 = new T.Mesh(new T.TorusGeometry(1.2, 0.06, 6, 22), ringM); r2.rotation.x = PI / 2; net.add(r2);
  for (let i = 0; i < 4; i++) { const sp = new T.Mesh(new T.BoxGeometry(4.56, 0.045, 0.05), ringM); sp.rotation.y = i * PI / 4; net.add(sp); }
  const web = new T.Mesh(new T.CircleGeometry(2.3, 26), new T.MeshBasicMaterial({ color: 0xdff4f8, transparent: true, opacity: 0.34, side: T.DoubleSide, depthWrite: false }));
  web.rotation.x = -PI / 2; web.position.y = 0.02; net.add(web);
  for (let i = 0; i < 6; i++) { const a = i / 6 * TAU; const f = new T.Mesh(new T.SphereGeometry(0.16, 7, 6), new T.MeshStandardMaterial({ color: 0xff8a4c, roughness: 0.5 })); f.position.set(Math.cos(a) * 2.3, 0.06, Math.sin(a) * 2.3); net.add(f); }
  net.visible = false; scene.add(net); L.net = net;

  // ---- shore camp (level timber deck + mat + parasol + tea table + campfire & grill)
  const g = new T.Group(); g.visible = false; scene.add(g); L.camp = g;
  const mb = new MeshBuilder();
  mb.addGeo(new T.CylinderGeometry(3.05, 3.25, 2.6, 22), mat4(0, -1.3, 0), 0xb0895c);
  mb.addGeo(new T.CylinderGeometry(3.05, 3.05, 0.10, 22), mat4(0, 0, 0), 0xdbc49b);
  mb.addGeo(new T.TorusGeometry(3.07, 0.075, 6, 28), mat4(0, 0.03, 0, 1, 1, 1, PI / 2, 0, 0), 0x8a6642);
  for (let i = 0; i < 10; i++) { const a = i / 10 * TAU; mb.addGeo(new T.BoxGeometry(0.06, 0.035, 5.6), mat4(0, 0.055, 0, 1, 1, 1, 0, a, 0), 0xc9ad7e); }
  // woven mat
  mb.addGeo(new T.CylinderGeometry(1.98, 1.98, 0.055, 22), mat4(0.05, 0.085, 0.35), 0xf0e2c4);
  mb.addGeo(new T.TorusGeometry(1.52, 0.06, 5, 26), mat4(0.05, 0.115, 0.35, 1, 1, 1, PI / 2, 0, 0), 0xe8633a);
  mb.addGeo(new T.TorusGeometry(0.86, 0.05, 5, 20), mat4(0.05, 0.12, 0.35, 1, 1, 1, PI / 2, 0, 0), 0x1a8d9e);
  // parasol pole (canopy built separately with double-sided material)
  const pa = mat4(-1.55, 0, -0.85, 1, 1, 1, -0.10, 0, 0.12);
  mb.addGeo(new T.CylinderGeometry(0.055, 0.075, 3.2, 7), new T.Matrix4().multiplyMatrices(pa, mat4(0, 1.6, 0)), 0x8a6a48);
  mb.addGeo(new T.SphereGeometry(0.13, 8, 6), new T.Matrix4().multiplyMatrices(pa, mat4(0, 3.62, 0)), 0xffd36b);
  // low round table
  mb.addGeo(new T.CylinderGeometry(0.72, 0.72, 0.09, 16), mat4(0.12, 0.67, 0.05), 0x8f673e);
  mb.addGeo(new T.CylinderGeometry(0.42, 0.5, 0.07, 12), mat4(0.12, 0.14, 0.05), 0x6d4c2c);
  mb.addGeo(new T.CylinderGeometry(0.1, 0.14, 0.5, 8), mat4(0.12, 0.39, 0.05), 0x6d4c2c);
  // teapot + cups
  mb.addGeo(new T.SphereGeometry(0.23, 12, 10), mat4(0, 0.87, 0.02, 1, 0.86, 1), 0xc4613a);
  mb.addGeo(new T.CylinderGeometry(0.09, 0.14, 0.075, 10), mat4(0, 1.075, 0.02), 0xa64e2c);
  mb.addGeo(new T.SphereGeometry(0.055, 7, 6), mat4(0, 1.13, 0.02), 0xffd36b);
  mb.addGeo(new T.CylinderGeometry(0.035, 0.06, 0.24, 6), mat4(0.27, 0.93, 0.02, 1, 1, 1, 0, 0, -1.0), 0xc4613a);
  mb.addGeo(new T.TorusGeometry(0.14, 0.032, 6, 12, PI * 1.2), mat4(-0.26, 0.88, 0.02, 1, 1, 1, 0, 0, 0.9), 0xa64e2c);
  for (const [cx, cz] of [[0.44, 0.3], [0.4, -0.2], [-0.26, 0.36]]) {
    mb.addGeo(new T.CylinderGeometry(0.08, 0.058, 0.105, 10), mat4(cx, 0.78, cz), 0xf4efe2);
    mb.addGeo(new T.CylinderGeometry(0.064, 0.064, 0.014, 10), mat4(cx, 0.83, cz), 0xb5793d);
  }
  // campfire: stone ring, crossed logs, grill rack
  const FX = 1.5, FZ = 0.55;
  for (let i = 0; i < 8; i++) {
    const a = i / 8 * TAU + 0.3;
    mb.addGeo(new T.IcosahedronGeometry(0.17, 0), mat4(FX + Math.cos(a) * 0.64, 0.19, FZ + Math.sin(a) * 0.64, 1.2, 0.85, 1.1, a, a * 0.7, 0), i % 2 ? 0x8f8a82 : 0x7a756d);
  }
  mb.addGeo(new T.CylinderGeometry(0.075, 0.09, 0.98, 7), mat4(FX, 0.28, FZ, 1, 1, 1, PI / 2, 0.5, 0), 0x6d4c2c);
  mb.addGeo(new T.CylinderGeometry(0.075, 0.09, 0.98, 7), mat4(FX, 0.3, FZ, 1, 1, 1, PI / 2, -0.7, 0), 0x5a3d22);
  for (const s of [-1, 1]) mb.addGeo(new T.BoxGeometry(0.06, 0.74, 0.06), mat4(FX + s * 0.6, 0.5, FZ), 0x3a4048);
  for (let i = 0; i < 4; i++) mb.addGeo(new T.BoxGeometry(1.28, 0.04, 0.045), mat4(FX, 0.87, FZ - 0.24 + i * 0.16), 0x4b535c);
  // wooden stool
  mb.addGeo(new T.CylinderGeometry(0.32, 0.32, 0.085, 12), mat4(0.62, 0.56, 1.16), 0x9a7048);
  for (const [ox, oz] of [[-0.21, 0.17], [0.21, 0.17], [-0.21, -0.17], [0.21, -0.17]]) mb.addGeo(new T.CylinderGeometry(0.04, 0.052, 0.52, 6), mat4(0.62 + ox, 0.3, 1.16 + oz), 0x6d4c2c);
  // cooler + basket
  mb.addGeo(new T.BoxGeometry(0.56, 0.38, 0.38), mat4(-1.85, 0.3, 1.3, 1, 1, 1, 0, 0.55, 0), 0x1a8d9e);
  mb.addGeo(new T.BoxGeometry(0.6, 0.1, 0.42), mat4(-1.85, 0.53, 1.3, 1, 1, 1, 0, 0.55, 0), 0xf1ece1);
  mb.addGeo(new T.CylinderGeometry(0.3, 0.24, 0.34, 10), mat4(-1.3, 0.24, 1.78), 0xc9a05e);
  const campMesh = new T.Mesh(mb.build(), flatMat); campMesh.castShadow = true; campMesh.receiveShadow = true; g.add(campMesh);
  // striped parasol canopy (double sided so it reads from underneath)
  {
    const cb = new MeshBuilder();
    cb.addGeo(new T.ConeGeometry(2.25, 0.8, 12, 1, true), new T.Matrix4().multiplyMatrices(pa, mat4(0, 3.12, 0)), (tri) => {
      const cx = (tri[0][0] + tri[1][0] + tri[2][0]) / 3, cz = (tri[0][2] + tri[1][2] + tri[2][2]) / 3;
      const k = Math.floor((Math.atan2(cz, cx) + PI) / TAU * 12);
      return k % 2 ? 0xf7eedb : 0xe8633a;
    });
    const canopy = new T.Mesh(cb.build(), flatMatDS); canopy.castShadow = true; g.add(canopy); L.campCanopy = canopy;
  }
  // fire flames + skewers + light + anchors
  const flames = [];
  const fcols = [0xff6a24, 0xffab35, 0xffe27a];
  for (let i = 0; i < 3; i++) {
    const f = new T.Mesh(new T.ConeGeometry(0.3 - i * 0.07, 0.92 - i * 0.19, 7), new T.MeshBasicMaterial({ color: fcols[i], transparent: true, opacity: 0.92, depthWrite: false }));
    f.position.set(FX + (i - 1) * 0.1, 0.52 + i * 0.03, FZ + (i % 2 ? 0.05 : -0.05)); g.add(f); flames.push(f);
  }
  const skewers = new T.Group(); skewers.visible = false; skewers.position.set(FX, 0.96, FZ); g.add(skewers);
  const skWood = new T.MeshStandardMaterial({ color: 0x8b6a42, roughness: 0.7 });
  const skFish = new T.MeshStandardMaterial({ color: 0xdba05a, roughness: 0.55 });
  for (let i = 0; i < 2; i++) {
    const bar = new T.Mesh(new T.CylinderGeometry(0.02, 0.02, 1.24, 5), skWood); bar.rotation.z = PI / 2; bar.position.set(0, 0, -0.12 + i * 0.24); skewers.add(bar);
    for (const s of [-1, 1]) { const fish = new T.Mesh(new T.SphereGeometry(0.12, 8, 6), skFish); fish.scale.set(1.55, 0.55, 0.7); fish.position.set(s * 0.3, 0.03, -0.12 + i * 0.24); skewers.add(fish); }
  }
  const fireLight = new T.PointLight(0xff9a3c, 1.6, 16, 2); fireLight.position.set(FX, 1.25, FZ); g.add(fireLight);
  const teaAnchor = new T.Object3D(); teaAnchor.position.set(0.05, 1.16, 0.05); g.add(teaAnchor);
  const fireAnchor = new T.Object3D(); fireAnchor.position.set(FX, 1.2, FZ); g.add(fireAnchor);
  g.userData = { flames, skewers, fireLight, teaAnchor, fireAnchor, FX, FZ };

  // ---- deck gear that rides behind the captain on the cabin roof
  const roofY = shipRig.roofY || 0.95;
  const gear = new T.Group(); gear.position.set(0, roofY + 0.03, -1.72); shipRig.tilt.add(gear); L.gear = gear;
  // tea tray
  const tb = new MeshBuilder();
  tb.addGeo(new T.BoxGeometry(0.88, 0.055, 0.62), mat4(0, 0.03, 0), 0x8f673e);
  tb.addGeo(new T.BoxGeometry(0.94, 0.03, 0.68), mat4(0, 0.065, 0), 0xb08354);
  tb.addGeo(new T.SphereGeometry(0.155, 10, 8), mat4(-0.14, 0.23, 0, 1, 0.86, 1), 0xc4613a);
  tb.addGeo(new T.CylinderGeometry(0.065, 0.09, 0.05, 8), mat4(-0.14, 0.365, 0), 0xa64e2c);
  tb.addGeo(new T.SphereGeometry(0.036, 6, 5), mat4(-0.14, 0.405, 0), 0xffd36b);
  tb.addGeo(new T.CylinderGeometry(0.028, 0.042, 0.17, 6), mat4(0.05, 0.27, 0, 1, 1, 1, 0, 0, -1.0), 0xc4613a);
  tb.addGeo(new T.CylinderGeometry(0.058, 0.044, 0.08, 8), mat4(0.22, 0.15, 0.14), 0xf4efe2);
  tb.addGeo(new T.CylinderGeometry(0.058, 0.044, 0.08, 8), mat4(0.22, 0.15, -0.14), 0xf4efe2);
  const teaMesh = new T.Mesh(tb.build(), flatMat); teaMesh.castShadow = true;
  const shipTea = new T.Group(); shipTea.add(teaMesh); shipTea.position.x = -0.6; gear.add(shipTea); shipTea.visible = false; L.shipTea = shipTea;
  L.shipTeaAnchor = new T.Object3D(); L.shipTeaAnchor.position.set(-0.14, 0.44, 0); shipTea.add(L.shipTeaAnchor);
  // portable grill
  const gb = new MeshBuilder();
  gb.addGeo(new T.BoxGeometry(0.64, 0.16, 0.48), mat4(0, 0.09, 0), 0x2f3740);
  gb.addGeo(new T.BoxGeometry(0.68, 0.05, 0.52), mat4(0, 0.19, 0), 0x4b535c);
  gb.addGeo(new T.BoxGeometry(0.48, 0.035, 0.34), mat4(0, 0.22, 0), 0xff7a2f);
  for (const s of [-1, 1]) gb.addGeo(new T.BoxGeometry(0.04, 0.26, 0.04), mat4(s * 0.29, 0.33, 0), 0x3a4048);
  for (const s of [-1, 1]) gb.addGeo(new T.BoxGeometry(0.64, 0.032, 0.032), mat4(0, 0.45, s * 0.13), 0x4b535c);
  const grillMesh = new T.Mesh(gb.build(), flatMat); grillMesh.castShadow = true;
  const shipGrill = new T.Group(); shipGrill.add(grillMesh); shipGrill.position.x = 0.62; gear.add(shipGrill); shipGrill.visible = false; L.shipGrill = shipGrill;
  const shipSk = new T.Group(); shipSk.position.set(0, 0.47, 0); shipGrill.add(shipSk); shipSk.visible = false; L.shipSkewers = shipSk;
  for (let i = 0; i < 2; i++) {
    const bar = new T.Mesh(new T.CylinderGeometry(0.016, 0.016, 0.62, 5), skWood); bar.rotation.z = PI / 2; bar.position.set(0, 0, -0.08 + i * 0.16); shipSk.add(bar);
    for (const s of [-1, 1]) { const fish = new T.Mesh(new T.SphereGeometry(0.07, 7, 5), skFish); fish.scale.set(1.5, 0.55, 0.7); fish.position.set(s * 0.15, 0.02, -0.08 + i * 0.16); shipSk.add(fish); }
  }
  L.shipFlame = new T.Mesh(new T.ConeGeometry(0.11, 0.3, 6), new T.MeshBasicMaterial({ color: 0xffa23c, transparent: true, opacity: 0.85, depthWrite: false }));
  L.shipFlame.position.set(0, 0.38, 0); shipGrill.add(L.shipFlame);
  L.shipFireAnchor = new T.Object3D(); L.shipFireAnchor.position.set(0, 0.46, 0); shipGrill.add(L.shipFireAnchor);
}

// ------------------------------------------------------------------ leisure actions
function shipLocalToWorld(lx, ly, lz, out) {
  shipRig.root.updateWorldMatrix(true, false);
  return out.set(lx, ly, lz).applyMatrix4(shipRig.root.matrixWorld);
}
function flashDock(id) {
  const el = document.getElementById(id);
  if (el && el.animate) el.animate([{ transform: 'translateX(0)' }, { transform: 'translateX(-4px)' }, { transform: 'translateX(4px)' }, { transform: 'translateX(0)' }], { duration: 240 });
}
function startFishing() {
  if (S.phase !== 'play') return;
  if (play.ashore) { whisper('岛边水浅，回船上再钓吧。'); return; }
  if (play.activity === 'fishing') {
    if (play.phase === 'bite') { reelFish(); }
    else if (play.phase === 'wait' || play.phase === 'cast') { Sound.splash(false); endActivity('收竿了。'); }
    return;
  }
  if (play.activity) { whisper('手头还忙着呢。'); return; }
  if (S.flyAmt > 0.25) { whisper('先落回海面再抛竿。'); flashDock('btnFish'); return; }
  if (ship.speed > 0.45) { whisper('船太快，鱼线会绷断。先按空格刹车停稳。', 4.0); flashDock('btnFish'); return; }
  stopShipForActivity();
  play.activity = 'fishing'; play.phase = 'cast'; play.actT = 0; play.fishRef = 0;
  setCapState('fish', true);
  play.bobLocal = [4.4, 3.4 + Math.random() * 1.8];
  play.waitDur = 2.0 + Math.random() * 3.0;
  leisure.rodLine.visible = true; leisure.bobber.visible = true;
  Sound.splash(false);
  whisper('甩竿——嘘，别惊着鱼。', 3.2);
  syncDockUI(true);
}
function reelFish() {
  if (play.activity !== 'fishing') return;
  if (play.phase === 'bite') {
    const name = FISH_NAMES[Math.floor(Math.random() * FISH_NAMES.length)];
    play.fish += 1; play.mood = clamp(play.mood + 8, 0, 100);
    Sound.chime(false, 880); Sound.splash(true);
    addRipple(leisure.bobWorld.x, leisure.bobWorld.z, 0.85);
    splashBurst(leisure.bobWorld.x, 0.25, leisure.bobWorld.z, 9, 1.7);
    const f = leisure.caughtFish; f.visible = true; f.scale.setScalar(2.0);
    capRig.body.getWorldPosition(_l2); _l2.y += 2.2;
    play.fishFly = { from: leisure.bobWorld.clone(), to: _l2.clone(), t: 0, dur: 0.85 };
    endActivity(null);
    whisper(`上钩了！一条${name}。鲜鱼 +1`, 3.8);
  } else if (play.phase === 'wait' || play.phase === 'cast') {
    Sound.splash(false); endActivity('收竿了。');
  }
}
function startNet() {
  if (S.phase !== 'play') return;
  if (play.ashore) { whisper('回船上再撒网吧。'); return; }
  if (play.activity === 'net') { if (play.phase === 'wait') haulNet(); return; }
  if (play.activity) { whisper('手头还忙着呢。'); return; }
  if (S.flyAmt > 0.25) { whisper('先落回海面。'); flashDock('btnNet'); return; }
  if (ship.speed > 0.45) { whisper('船还在走，先用空格把船停稳。', 4.0); flashDock('btnNet'); return; }
  stopShipForActivity();
  play.activity = 'net'; play.phase = 'cast'; play.actT = 0;
  setCapState('drive', true);
  const side = Math.random() < 0.5 ? -1 : 1;
  play.netLocal = [-4.9 * side, 0.8 + Math.random() * 2.0];
  leisure.net.visible = true;
  Sound.splash(false);
  whisper('撒网——', 2.4);
  syncDockUI(true);
}
function haulNet() {
  if (play.activity !== 'net' || play.phase !== 'wait') return;
  play.phase = 'haul'; play.actT = 0; Sound.splash(true);
}
function startTea() {
  if (S.phase !== 'play') return;
  if (play.activity) { whisper('手头还忙着呢。'); return; }
  if (!play.ashore) {
    if (S.flyAmt > 0.25) { whisper('先落回海面再泡茶。'); flashDock('btnTea'); return; }
    if (ship.speed > 0.45) { whisper('船还在走，先用空格把船停稳。', 4.0); flashDock('btnTea'); return; }
    stopShipForActivity();
    leisure.shipTea.visible = true;
  }
  play.activity = 'tea'; play.phase = 'pour'; play.actT = 0;
  setCapState('tea', true);
  Sound.pour();
  whisper('水开了，先泡一壶。', 3.0);
  syncDockUI(true);
}
function startGrill() {
  if (S.phase !== 'play') return;
  if (play.activity) { whisper('手头还忙着呢。'); return; }
  if (play.fish < 1) { whisper('鱼篓还空着。先按 Q 钓鱼，或按 Z 撒网。', 4.0); flashDock('btnGrill'); return; }
  if (!play.ashore) {
    if (S.flyAmt > 0.25) { whisper('先落回海面再生火。'); flashDock('btnGrill'); return; }
    if (ship.speed > 0.45) { whisper('船还在走，先用空格把船停稳。', 4.0); flashDock('btnGrill'); return; }
    stopShipForActivity();
    leisure.shipGrill.visible = true; leisure.shipSkewers.visible = true;
  } else {
    leisure.camp.userData.skewers.visible = true;
  }
  play.fish -= 1;
  play.activity = 'grill'; play.phase = 'cook'; play.actT = 0;
  setCapState('grill', true);
  Sound.sizzle();
  whisper('火候到了，慢慢烤。', 3.0);
  syncDockUI(true);
}
function endActivity(msg) {
  play.activity = null; play.phase = '';
  leisure.rodLine.visible = false; leisure.bobber.visible = false;
  leisure.net.visible = false;
  if (leisure.camp) leisure.camp.userData.skewers.visible = false;
  if (leisure.shipSkewers) leisure.shipSkewers.visible = false;
  setCapState('lookout');
  drive.idle = 0;
  if (msg) whisper(msg, 3.0);
  syncDockUI(true);
}
function toggleLand() {
  if (S.phase !== 'play') return;
  if (play.ashore) { leaveShore(); return; }
  if (play.activity) { whisper('先把手里的事忙完。'); return; }
  if (S.flyAmt > 0.3) { whisper('先降回海面再靠岸。'); flashDock('btnLand'); return; }
  const rec = play.near;
  if (!rec || play.nearD > 11) { whisper('离岛还远着呢，靠近浅滩再按 E 登岛。', 3.6); flashDock('btnLand'); return; }
  goAshore(rec);
}
function goAshore(rec) {
  stopShipForActivity();
  ship.speed = 0; ship.targetSpeed = 0;
  // pick the clearest stretch of beach near the ship's approach for the camp
  // (keeps the timber deck off skulls, towers, boulders, trunks and bushes)
  const propR = (sl) => {
    const p = sl.pool;
    if (p === POOLS.rocks) return 1.7 * sl.d.s + 0.9;
    if (p === POOLS.puffs) return 2.3;
    if (p === POOLS.palms) return 1.3;
    if (p === POOLS.bushes) return 1.6;
    if (p === POOLS.flowers || p === POOLS.grass) return 0;
    return 0.9;
  };
  const campClear = (q) => {
    let minC = 12;
    for (const lm of rec.lmAvoid) { const d = Math.hypot(q.x - lm.x, q.z - lm.z) - lm.r; if (d < minC) minC = d; }
    for (const sl of rec.slots) { const r = propR(sl); if (r <= 0) continue; const d = Math.hypot(q.x - sl.d.x, q.z - sl.d.z) - r; if (d < minC) minC = d; }
    return minC;
  };
  let ang = Math.atan2(ship.z - rec.z, ship.x - rec.x);   // islandPoint angle convention (x = cos·r, z = sin·r)
  let bestScore = -1e9;
  for (let i = 0; i <= 14; i++) {
    const off = i === 0 ? 0 : (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 0.085;
    const a = ang + off;
    const q = islandPoint(rec.def, 0.80, a);
    const score = Math.min(campClear(q), 6.5) - Math.abs(off) * 2.2;
    if (score > bestScore) { bestScore = score; ang = a; }
  }
  const p = islandPoint(rec.def, 0.80, ang);
  const cx = rec.x + p.x, cz = rec.z + p.z, cy = p.h + 0.04;
  const yaw = Math.PI / 2 - ang;                     // camp local +z faces the sea (and the camera)
  const camp = leisure.camp;
  camp.visible = true; camp.position.set(cx, cy, cz); camp.rotation.y = yaw;
  if (leisure.shipTea) leisure.shipTea.visible = false;
  if (leisure.shipGrill) { leisure.shipGrill.visible = false; leisure.shipSkewers.visible = false; }
  // carry the captain ashore: re-parent to the scene, stand him on the mat
  if (capRig.root.parent !== scene) scene.attach(capRig.root);
  const lx = 0.92, lz = 0.92;
  capRig.root.position.set(cx + Math.cos(yaw) * lx + Math.sin(yaw) * lz, cy + 0.11, cz - Math.sin(yaw) * lx + Math.cos(yaw) * lz);
  capRig.root.rotation.set(0, 0, 0);
  capRig.root.scale.setScalar(0.62 * SHIP_SCALE);
  capRig.root.visible = true;
  capState.faceYaw = 0.18; capState.lock = false;
  setCapState('lookout');
  play.camBack = { yawOff: camGoal.yawOff, pitch: camGoal.pitch, dist: camGoal.dist };
  play.ashore = { rec, cx, cy, cz, ang, yaw };
  camGoal.yawOff = 0.36; camGoal.pitch = 0.20; camGoal.dist = 16.5;
  play.mood = clamp(play.mood + 5, 0, 100);
  Sound.chime(false, 784);
  whisper(`登上了${islandName(rec)}。营地支好了——按 X 喝茶，V 烤鱼，E 回船。`, 5.2);
  syncDockUI(true);
}
function leaveShore() {
  if (play.activity) endActivity(null);
  play.ashore = null;
  if (leisure.camp) { leisure.camp.visible = false; leisure.camp.userData.skewers.visible = false; }
  if (capRig.root.parent !== shipRig.tilt) shipRig.tilt.add(capRig.root);
  capRig.root.position.set(0, shipRig.roofY + 0.07, 0.35); capRig.root.rotation.set(0, 0, 0); capRig.root.scale.setScalar(0.62);
  capState.faceYaw = null; capState.lock = false;
  const cb = play.camBack || { yawOff: 0.52, pitch: 0.245, dist: CAM_BASE };
  camGoal.yawOff = cb.yawOff; camGoal.pitch = cb.pitch; camGoal.dist = cb.dist;
  drive.mode = 'brake'; drive.idle = 0; ship.speed = 0; ship.targetSpeed = 0;
  whisper('回到船上，准备启航。', 3.0);
  syncDockUI(true);
}

// ------------------------------------------------------------------ leisure per-frame updates
function updateFishing(dt) {
  const L = leisure, rod = capRig.props.rod;
  play.actT += dt;
  shipLocalToWorld(play.bobLocal[0], 0, play.bobLocal[1], L.bobWorld);
  const wh = waveHeight(L.bobWorld.x, L.bobWorld.z, S.worldTime) * wx.waves;
  rod.getWorldPosition(_l3);
  const tip = _l3.set(0, 1.72, 0).applyMatrix4(rod.matrixWorld).clone();
  const bob = L.bobber;
  if (play.phase === 'cast') {
    const k = clamp(play.actT / 0.75, 0, 1);
    bob.position.set(lerp(tip.x, L.bobWorld.x, k), lerp(tip.y, wh + 0.16, k * k) + Math.sin(k * PI) * 2.8, lerp(tip.z, L.bobWorld.z, k));
    if (k >= 1) {
      play.phase = 'wait'; play.actT = 0;
      addRipple(L.bobWorld.x, L.bobWorld.z, 0.6); splashBurst(L.bobWorld.x, wh + 0.05, L.bobWorld.z, 6, 1.0); Sound.splash(false);
      syncDockUI(true);
    }
  } else if (play.phase === 'wait') {
    bob.position.set(L.bobWorld.x, wh + 0.16 + Math.sin(S.worldTime * 2.4) * 0.05, L.bobWorld.z);
    if (play.actT > play.waitDur) {
      play.phase = 'bite'; play.actT = 0;
      Sound.chime(false, 1180); Sound.splash(false);
      addRipple(L.bobWorld.x, L.bobWorld.z, 0.8);
      whisper('咬钩了！按 Q 或点一下水面收杆！', 3.2);
      syncDockUI(true);
    }
  } else if (play.phase === 'bite') {
    const jt = S.worldTime * 15;
    bob.position.set(L.bobWorld.x + Math.sin(jt) * 0.13, wh + 0.02 + Math.abs(Math.sin(jt * 1.3)) * 0.12, L.bobWorld.z + Math.cos(jt) * 0.11);
    L.bubbleAcc += dt;
    if (L.bubbleAcc > 0.24) {
      L.bubbleAcc = 0;
      addRipple(L.bobWorld.x + (Math.random() - 0.5) * 1.8, L.bobWorld.z + (Math.random() - 0.5) * 1.8, 0.48);
      splashBurst(L.bobWorld.x, wh + 0.05, L.bobWorld.z, 2, 0.75);
    }
    if (play.actT > play.biteDur) {
      Sound.splash(false);
      endActivity('哎呀，鱼溜走了……再抛一竿试试。');
      return;
    }
  }
  bob.rotation.z = Math.sin(S.worldTime * 3.2) * 0.16;
  // line: quadratic bezier with sag
  const pos = L.rodGeo.attributes.position, b = bob.position;
  const sag = play.phase === 'bite' ? 0.2 : 0.85;
  const mx = (tip.x + b.x) / 2, my = Math.min(tip.y, b.y) - sag, mz = (tip.z + b.z) / 2;
  for (let i = 0; i < pos.count; i++) {
    const u = i / (pos.count - 1), v = 1 - u;
    pos.setXYZ(i, v * v * tip.x + 2 * v * u * mx + u * u * b.x, v * v * tip.y + 2 * v * u * my + u * u * b.y, v * v * tip.z + 2 * v * u * mz + u * u * b.z);
  }
  pos.needsUpdate = true;
}
function updateNet(dt) {
  const net = leisure.net; play.actT += dt;
  shipLocalToWorld(play.netLocal[0], 0, play.netLocal[1], _l1);
  const wh = waveHeight(_l1.x, _l1.z, S.worldTime) * wx.waves;
  if (!play.netW) play.netW = new T.Vector3();
  play.netW.set(_l1.x, wh, _l1.z);
  if (play.phase === 'cast') {
    const k = clamp(play.actT / 0.8, 0, 1);
    const sx = ship.x + Math.cos(ship.heading) * 2.0 * SHIP_SCALE, sz = ship.z - Math.sin(ship.heading) * 2.0 * SHIP_SCALE;
    net.position.set(lerp(sx, _l1.x, k), lerp(ship.y + 7.2, wh + 0.14, k * k) + Math.sin(k * PI) * 2.4, lerp(sz, _l1.z, k));
    net.rotation.set(Math.sin(k * PI) * 0.9, play.actT * 4.5, 0);
    net.scale.setScalar(lerp(0.32, 1, k));
    if (k >= 1) {
      play.phase = 'wait'; play.actT = 0; play.netDur = 2.6 + Math.random() * 1.2;
      addRipple(_l1.x, _l1.z, 1.0); splashBurst(_l1.x, wh + 0.05, _l1.z, 11, 1.7); Sound.splash(true);
      syncDockUI(true);
    }
  } else if (play.phase === 'wait') {
    net.position.set(_l1.x, wh + 0.14 + Math.sin(S.worldTime * 2.1) * 0.05, _l1.z);
    net.rotation.set(0, play.actT * 0.25, 0); net.scale.setScalar(1);
    leisure.bubbleAcc += dt;
    if (leisure.bubbleAcc > 0.5) { leisure.bubbleAcc = 0; addRipple(_l1.x + (Math.random() - 0.5) * 2.2, _l1.z + (Math.random() - 0.5) * 2.2, 0.42); }
    if (play.actT > play.netDur) { play.phase = 'haul'; play.actT = 0; Sound.splash(true); syncDockUI(true); }
  } else if (play.phase === 'haul') {
    const k = clamp(play.actT / 0.75, 0, 1);
    net.position.set(_l1.x, wh + 0.14 + k * k * 3.2, _l1.z);
    net.scale.setScalar(lerp(1, 0.25, k)); net.rotation.x = k * 0.9;
    if (k >= 1) {
      let n = 1 + (Math.random() < 0.55 ? 1 : 0) + (Math.random() < 0.22 ? 1 : 0);
      const nearSchool = fishRig.schools.some(sc => Math.hypot(sc.fx - _l1.x, sc.fz - _l1.z) < 13);
      if (nearSchool) n += 1;
      play.fish += n; play.mood = clamp(play.mood + 4 * n, 0, 100);
      splashBurst(_l1.x, wh + 0.3, _l1.z, 12, 1.9); sparkleBurst(_l1.x, wh + 1.4, _l1.z, 12, 0x9fe8ff, 2.0);
      capRig.wantWave = 2.4;
      endActivity(null);
      whisper(nearSchool ? `收网！正好一网扣在鱼群上，捞到 ${n} 条。鲜鱼 +${n}` : `收网！捞到 ${n} 条鱼。鲜鱼 +${n}`, 4.0);
    }
  }
}
function updateTea(dt) {
  play.actT += dt;
  const anchor = play.ashore ? leisure.camp.userData.teaAnchor : leisure.shipTeaAnchor;
  anchor.getWorldPosition(_l1);
  leisure.steamAcc += dt * 11;
  while (leisure.steamAcc > 1) {
    leisure.steamAcc -= 1;
    fxSoft.spawn(_l1.x + (Math.random() - 0.5) * 0.35, _l1.y, _l1.z + (Math.random() - 0.5) * 0.35, (Math.random() - 0.5) * 0.14, 0.55 + Math.random() * 0.35, (Math.random() - 0.5) * 0.14, 0.55 + Math.random() * 0.45, 0.24 + Math.random() * 0.2, 0xffffff, -0.05, 0.4, 0.42, 0.15);
  }
  if (play.phase === 'pour' && play.actT > 2.0) {
    play.phase = 'sip'; Sound.chime(true, 990);
    play.mood = clamp(play.mood + 14, 0, 100);
    capRig.body.getWorldPosition(_l2); sparkleBurst(_l2.x, _l2.y + 2.4, _l2.z, 8, 0xffd98a, 1.2);
    whisper('呼——一口热茶，海风都变甜了。', 3.8);
    syncDockUI(true);
  }
  if (play.actT > 4.6) {
    if (!play.ashore) play.shipTeaT = 6;
    endActivity(null);
  }
}
function updateGrill(dt) {
  play.actT += dt;
  const anchor = play.ashore ? leisure.camp.userData.fireAnchor : leisure.shipFireAnchor;
  anchor.getWorldPosition(_l1);
  leisure.grillSmokeAcc += dt * 9;
  while (leisure.grillSmokeAcc > 1) {
    leisure.grillSmokeAcc -= 1;
    fxSoft.spawn(_l1.x + (Math.random() - 0.5) * 0.3, _l1.y, _l1.z + (Math.random() - 0.5) * 0.3, (Math.random() - 0.5) * 0.28, 0.8 + Math.random() * 0.5, (Math.random() - 0.5) * 0.28, 0.8 + Math.random() * 0.7, 0.42 + Math.random() * 0.32, 0xe6e3dc, -0.1, 0.45, 0.26, 0.2);
    if (Math.random() < 0.5) fxAdd.spawn(_l1.x + (Math.random() - 0.5) * 0.4, _l1.y - 0.1, _l1.z + (Math.random() - 0.5) * 0.4, (Math.random() - 0.5) * 0.4, 1.0 + Math.random() * 0.8, (Math.random() - 0.5) * 0.4, 0.5, 0.18 + Math.random() * 0.14, 0xffb04a, -0.4, 0.3, 0.9, 0.15);
  }
  if (play.phase === 'cook' && play.actT > 2.4) {
    play.phase = 'rest'; Sound.sizzle();
    whisper('滋滋——香味出来了。', 2.8);
    syncDockUI(true);
  }
  if (play.actT > play.grillDur) {
    play.cooked += 1; play.mood = clamp(play.mood + 20, 0, 100);
    sparkleBurst(_l1.x, _l1.y + 0.4, _l1.z, 14, 0xffc46a, 1.8);
    capRig.wantWave = 2.2;
    endActivity(null);
    whisper('外焦里嫩！烤鱼 +1，先吃为敬。', 4.0);
    Sound.chime(false, 1040);
  }
}
function updateLeisure(dt) {
  if (S.phase !== 'play') return;
  // nearest island the ship can land at
  let near = null, nearD = 99;
  if (!play.ashore && S.flyAmt < 0.3) {
    for (const rec of islands.values()) {
      if (rec.grow < 0.9) continue;
      const d = Math.hypot(ship.x - rec.x, ship.z - rec.z) - colRadius(rec);
      if (d < nearD) { nearD = d; near = rec; }
    }
  }
  play.near = near; play.nearD = nearD;

  if (play.activity === 'fishing') updateFishing(dt);
  else if (play.activity === 'net') updateNet(dt);
  else if (play.activity === 'tea') updateTea(dt);
  else if (play.activity === 'grill') updateGrill(dt);

  // caught fish flying to the captain
  if (play.fishFly) {
    const ff = play.fishFly; ff.t += dt;
    const k = clamp(ff.t / ff.dur, 0, 1), f = leisure.caughtFish;
    f.position.set(lerp(ff.from.x, ff.to.x, k), lerp(ff.from.y, ff.to.y, k) + Math.sin(k * PI) * 3.4, lerp(ff.from.z, ff.to.z, k));
    f.rotation.set(Math.sin(k * PI) * 0.9, k * 11, 0);
    if (k >= 1) {
      f.visible = false; play.fishFly = null;
      sparkleBurst(ff.to.x, ff.to.y, ff.to.z, 10, 0xffd98a, 1.5);
      capRig.wantWave = 2.4; Sound.chime(false, 1100);
    }
  }
  // trailing props linger on deck for a few seconds
  if (play.shipTeaT > 0) { play.shipTeaT -= dt; if (play.shipTeaT <= 0 && play.activity !== 'tea') leisure.shipTea.visible = false; }

  // campfire flicker, smoke & embers
  if (play.ashore) {
    const u = leisure.camp.userData, t = S.worldTime;
    u.flames.forEach((f, i) => { f.scale.set(1 + Math.sin(t * (9 + i * 2.3)) * 0.14, 0.88 + Math.sin(t * (11 + i * 1.7) + i) * 0.24, 1 + Math.cos(t * 8 + i) * 0.14); });
    u.fireLight.intensity = 1.5 + Math.sin(t * 9.5) * 0.35 + Math.sin(t * 23) * 0.18;
    leisure.smokeAcc += dt * 6;
    while (leisure.smokeAcc > 1) {
      leisure.smokeAcc -= 1;
      u.fireAnchor.getWorldPosition(_l1);
      fxSoft.spawn(_l1.x + (Math.random() - 0.5) * 0.3, _l1.y, _l1.z + (Math.random() - 0.5) * 0.3, (Math.random() - 0.5) * 0.35, 0.9 + Math.random() * 0.6, (Math.random() - 0.5) * 0.35, 0.9 + Math.random() * 0.7, 0.6 + Math.random() * 0.45, 0xdfe6ea, -0.12, 0.5, 0.2, 0.25);
    }
    leisure.emberAcc += dt * 8;
    while (leisure.emberAcc > 1) {
      leisure.emberAcc -= 1;
      u.fireAnchor.getWorldPosition(_l1);
      fxAdd.spawn(_l1.x + (Math.random() - 0.5) * 0.4, _l1.y - 0.3, _l1.z + (Math.random() - 0.5) * 0.4, (Math.random() - 0.5) * 0.7, 1.1 + Math.random() * 1.1, (Math.random() - 0.5) * 0.7, 0.5, 0.16 + Math.random() * 0.14, 0xffa640, -0.25, 0.35, 0.95, 0.15);
    }
  } else if (leisure.shipGrill && leisure.shipGrill.visible && leisure.shipFlame) {
    const t = S.worldTime;
    leisure.shipFlame.scale.set(1 + Math.sin(t * 13) * 0.16, 0.86 + Math.sin(t * 17) * 0.24, 1 + Math.cos(t * 11) * 0.16);
  }
  syncDockUI(false);
}

// ------------------------------------------------------------------ dock UI wiring
const elDriveChip = document.getElementById('driveChip'), elChipFish = document.getElementById('chipFish'), elChipCooked = document.getElementById('chipCooked'), elChipMood = document.getElementById('chipMood');
const elDockHint = document.getElementById('dockHint');
const elBtnFish = document.getElementById('btnFish'), elBtnNet = document.getElementById('btnNet'), elBtnLand = document.getElementById('btnLand'), elBtnTea = document.getElementById('btnTea'), elBtnGrill = document.getElementById('btnGrill'), elBtnHorn = document.getElementById('btnHorn');
let dockKey = '';
function setBtn(el, on, dim, hot, ready) {
  if (!el) return;
  el.classList.toggle('on', !!on); el.classList.toggle('dim', !!dim && !on);
  el.classList.toggle('hot', !!hot); el.classList.toggle('ready', !!ready && !on && !hot);
}
function syncDockUI(force) {
  if (!elDriveChip) return;
  const a = play.activity, ph = play.phase;
  const stopped = ship.speed < 0.45 && S.flyAmt < 0.3;
  const nearOk = !play.ashore && play.near && play.nearD <= 11;
  let mode = 'auto', label = '自动驾驶';
  if (play.ashore) { mode = 'shore'; label = '岛上营地'; }
  else if (a === 'fishing') { mode = 'act'; label = ph === 'bite' ? '鱼儿咬钩！' : '垂钓中'; }
  else if (a === 'net') { mode = 'act'; label = ph === 'haul' ? '收网中' : '撒网捕鱼'; }
  else if (a === 'tea') { mode = 'act'; label = '喝茶中'; }
  else if (a === 'grill') { mode = 'act'; label = '烤鱼中'; }
  else if (drive.mode === 'brake') { mode = ship.speed > 0.1 ? 'brake' : 'stop'; label = ship.speed > 0.1 ? '刹车中' : '已停稳'; }
  else if (drive.boostAmt > 0.25) { mode = 'boost'; label = '引擎加速！'; }
  else if (drive.mode === 'manual') { mode = 'manual'; label = '手动驾驶'; }
  // hint line
  let hint;
  if (a === 'fishing') hint = ph === 'bite' ? '咬钩了！按 Q 或点一下水面收杆' : ph === 'wait' ? '静候鱼儿上钩……再按 Q 可收竿' : '甩竿中……';
  else if (a === 'net') hint = ph === 'haul' ? '收网中……' : ph === 'wait' ? '等鱼入网……再按 Z 可提前收网' : '撒网中……';
  else if (a === 'tea') hint = '热气腾腾，慢慢喝……';
  else if (a === 'grill') hint = '滋滋作响，马上就好……';
  else if (play.ashore) hint = 'X 喝茶 · V 烤鱼 · E 返船 · 拖拽屏幕环顾营地';
  else if (nearOk && ship.speed < 1.2) hint = `已靠近${islandName(play.near)}——按 E 登岛`;
  else hint = '按住 W 加速 · 松开回巡航 · 空格刹车/停船 · A/D 转向 · 不操作自动巡航';
  const key = [mode, label, play.fish, play.cooked, Math.round(play.mood), a, ph, nearOk, stopped, play.ashore ? 1 : 0, drive.mode, ship.speed > 0.1].join('|');
  if (!force && key === dockKey) return;
  dockKey = key;
  elDriveChip.textContent = label; elDriveChip.className = 'chip ' + mode;
  elChipFish.textContent = `鲜鱼 ${play.fish}`; elChipCooked.textContent = `烤鱼 ${play.cooked}`; elChipMood.textContent = `惬意 ${Math.round(play.mood)}`;
  if (elDockHint) elDockHint.textContent = hint;
  const busy = !!a;
  setBtn(elBtnFish, a === 'fishing', !busy && (play.ashore || !stopped), a === 'fishing' && ph === 'bite');
  elBtnFish.lastElementChild.textContent = a === 'fishing' ? (ph === 'bite' ? '收杆！' : '收竿') : '钓鱼';
  setBtn(elBtnNet, a === 'net', !busy && (play.ashore || !stopped));
  elBtnNet.lastElementChild.textContent = a === 'net' && ph === 'wait' ? '收网' : '撒网';
  setBtn(elBtnLand, !!play.ashore, false, false, nearOk);
  elBtnLand.lastElementChild.textContent = play.ashore ? '返船' : '登岛';
  setBtn(elBtnTea, a === 'tea', !busy && !play.ashore && !stopped);
  setBtn(elBtnGrill, a === 'grill', !busy && (play.fish < 1 || (!play.ashore && !stopped)));
  elBtnGrill.lastElementChild.textContent = play.fish > 0 ? `烤鱼 ${play.fish}` : '烤鱼';
}
function wireDock() {
  const bind = (el, fn) => { if (!el) return; el.addEventListener('click', (e) => { e.stopPropagation(); fn(); el.blur(); }); };
  bind(elBtnFish, startFishing); bind(elBtnNet, startNet); bind(elBtnLand, toggleLand);
  bind(elBtnTea, startTea); bind(elBtnGrill, startGrill); bind(elBtnHorn, () => hornAndWave());
}

// ------------------------------------------------------------------ input
const CAM_DIST_MUL = 1.5;
const CAM_BASE = 20.5 * CAM_DIST_MUL;
const cam = { yawOff: 0.52, pitch: 0.245, dist: CAM_BASE, yaw: 0, tx: 0, ty: 0, tz: 0, shake: 0, introT: 0 };
const camGoal = { yawOff: 0.52, pitch: 0.245, dist: CAM_BASE };
const keys = {};
let dragging = false, dragMoved = 0, lastX = 0, lastY = 0, downT = 0, lastInteract = -99;
const touches = new Map();
let pinchStart = 0, pinchDist0 = 0;

function startSail() {
  if (S.started) return;
  S.started = true; S.phase = 'play';
  elTitle.classList.add('hide'); elHud.classList.remove('off');
  Sound.init();
  ship.cruise = S.shipSpeed; ship.targetSpeed = S.shipSpeed;
  drive.mode = 'auto'; drive.idle = 0; drive.goal = null; drive.announced = false;
  pickAutoGoal();
  whisper('自动驾驶已接管——按住 W 加速，松开回巡航，空格刹车。', 5.2);
  S.autoDrift = false;
  cam.yawOff = 0.52;
  camGoal.yawOff = 0.52; camGoal.pitch = 0.245; camGoal.dist = CAM_BASE;
}
document.getElementById('start').addEventListener('click', (e) => { e.stopPropagation(); startSail(); });
elTitle.addEventListener('click', () => startSail());

const orbit = { vy: 0, vp: 0 };          // camera fling inertia (rad/s)
const zoomS = { v: 0 };                  // zoom spring velocity
const press = { active: false, x: 0, y: 0, t0: 0, power: 0.5, acc: 0, longFired: false };
let lastMoveT = 0;
// normalised press strength: pen pressure / touch force when the device reports it, 0.5 for an ordinary mouse click
function pointerPower(e) {
  let pr = (typeof e.pressure === 'number' && e.pressure > 0) ? e.pressure : 0;
  if (typeof e.force === 'number' && e.force > 0) pr = Math.max(pr, e.force);
  if (pr < 0.02 || Math.abs(pr - 0.5) < 0.02) pr = e.pointerType === 'touch' ? 0.66 : 0.5;
  return clamp(pr, 0.1, 1);
}

window.addEventListener('pointerdown', (e) => {
  if (S.phase === 'title') return;
  if (e.target && e.target.closest && e.target.closest('#sky, #dock')) return;   // let the HUD consoles handle their own input
  touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (touches.size === 1) {
    dragging = true; dragMoved = 0; lastX = e.clientX; lastY = e.clientY; downT = performance.now();
    orbit.vy = 0; orbit.vp = 0; lastMoveT = downT;
    press.active = true; press.x = e.clientX; press.y = e.clientY; press.t0 = S.now; press.power = pointerPower(e); press.acc = 0; press.longFired = false;
    canvas.classList.add('dragging');
  } else if (touches.size === 2) {
    dragging = false; press.active = false; const ts = [...touches.values()]; pinchDist0 = Math.hypot(ts[0].x - ts[1].x, ts[0].y - ts[1].y); pinchStart = camGoal.dist;
  }
});
window.addEventListener('pointermove', (e) => {
  if (!touches.has(e.pointerId)) return;
  touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (touches.size === 2) {
    const ts = [...touches.values()]; const d = Math.hypot(ts[0].x - ts[1].x, ts[0].y - ts[1].y);
    if (pinchDist0 > 0) { camGoal.dist = clamp(pinchStart * pinchDist0 / Math.max(d, 1), 13.5, 78); lastInteract = S.now; }
    return;
  }
  if (!dragging) return;
  const nowMs = performance.now();
  const dx = e.clientX - lastX, dy = e.clientY - lastY; lastX = e.clientX; lastY = e.clientY;
  dragMoved += Math.abs(dx) + Math.abs(dy);
  if (e.pointerType === 'pen' && e.pressure > 0) press.power = pointerPower(e);   // live pen pressure
  if (dragMoved > 8) {
    const dtm = Math.max((nowMs - lastMoveT) / 1000, 0.008); lastMoveT = nowMs;
    const k = 0.85 + press.power * 0.35;            // harder press → slightly longer throw
    const yawD = -dx * 0.0056 * k, pitD = dy * 0.0042 * k;
    camGoal.yawOff += yawD; camGoal.pitch = clamp(camGoal.pitch + pitD, 0.07, 1.2);
    orbit.vy = clamp(orbit.vy * 0.45 + (yawD / dtm) * 0.55, -7, 7);
    orbit.vp = clamp(orbit.vp * 0.45 + (pitD / dtm) * 0.55, -5, 5);
    lastInteract = S.now; S.autoDrift = false;
  }
});
function endPointer(e) {
  if (!touches.has(e.pointerId)) return;
  const wasSingle = touches.size === 1;
  touches.delete(e.pointerId);
  if (wasSingle && dragging) {
    dragging = false; press.active = false; canvas.classList.remove('dragging');
    const held = (performance.now() - downT) / 1000;
    if (dragMoved < 8 && held < 0.5 && !press.longFired) {
      const pw = press.power * (0.75 + Math.min(held, 0.5) * 0.7);   // a beat of dwell adds weight
      handleClick(e.clientX, e.clientY, pw);
    }
  }
  if (touches.size === 0) { dragging = false; press.active = false; canvas.classList.remove('dragging'); }
}
window.addEventListener('pointerup', endPointer);
window.addEventListener('pointercancel', endPointer);
canvas.addEventListener('contextmenu', e => e.preventDefault());
canvas.addEventListener('wheel', (e) => {
  if (S.phase === 'title') return; e.preventDefault();
  camGoal.dist = clamp(camGoal.dist * Math.exp(e.deltaY * 0.0011), 13.5, 78); lastInteract = S.now; S.autoDrift = false;
}, { passive: false });

window.addEventListener('keydown', (e) => {
  if (e.repeat) return;
  if (e.code === 'Space' && e.target && e.target.closest && e.target.closest('#sky')) return;
  keys[e.code] = true;
  if (S.phase === 'title' && (e.code === 'Space' || e.code === 'Enter')) { startSail(); return; }
  if (e.code === 'Space') { e.preventDefault(); brakeShip(); }
  else if (e.code === 'KeyQ') startFishing();
  else if (e.code === 'KeyZ') startNet();
  else if (e.code === 'KeyE') toggleLand();
  else if (e.code === 'KeyX') startTea();
  else if (e.code === 'KeyV') startGrill();
  else if (e.code === 'KeyG') hornAndWave();
  else if (e.code === 'KeyC') { camGoal.yawOff = camGoal.yawOff > 1.6 || camGoal.yawOff < -1.6 ? 0.52 : camGoal.yawOff > 0.9 || camGoal.yawOff < 0.1 ? Math.PI * 0.55 : 0.0; camGoal.dist = clamp(camGoal.dist, 21, 42); }
  else if (e.code === 'KeyT') { S.fastTime = !S.fastTime; whisper(S.fastTime ? '时间快进。' : '时间慢下来。'); }
  else if (e.code === 'KeyP') { S.paused = !S.paused; whisper(S.paused ? '已暂停。' : '继续前行。'); }
  else if (e.code === 'KeyR') { camGoal.yawOff = 0.52; camGoal.pitch = 0.245; camGoal.dist = CAM_BASE; }
  else if (e.code === 'KeyH') { S.hudOn = !S.hudOn; elHud.classList.toggle('off', !S.hudOn); }
  else if (e.code === 'KeyF') { toggleFly(); }
});
window.addEventListener('keyup', (e) => { keys[e.code] = false; });
window.addEventListener('blur', () => { for (const k in keys) keys[k] = false; });

// ------------------------------------------------------------------ captain AI
const capState = { name: 'lookout', t: 0, dur: 7, mouth: 0, lock: false, faceYaw: null };
const CAP_STATES = ['lookout', 'lookout', 'drive', 'fish', 'nap', 'eat', 'drive', 'lookout'];
function setCapState(name, lock) {
  capState.name = name; capState.t = 0; capState.dur = name === 'wave' ? 3.4 : 6 + Math.random() * 6;
  capState.lock = !!lock;
  const p = capRig.props;
  p.rod.visible = name === 'fish'; p.book.visible = name === 'nap'; p.sandwich.visible = name === 'eat'; p.mug.visible = name === 'eat' || name === 'lookout' || name === 'tea';
  if (p.mug) p.mug.position.set(-0.5, 0.62, 0.35);
  if (lock) return;
  if (name === 'eat') whisper('船长：第二顿午饭。海风最耗体力。');
  if (name === 'fish') whisper('船长：嘘——鱼都好奇着呢。');
  if (name === 'nap') whisper('船长：就闭一会儿眼。');
}
function updateCaptain(dt) {
  capState.t += dt;
  if (!capState.lock) {
    if (capRig.wantWave > 0) { capRig.wantWave -= dt; if (capState.name !== 'wave') setCapState('wave'); }
    // hands on the wheel while the player is actively helming: no naps, snacks or daydreaming
    const helmAct = S.phase === 'play' && !play.ashore && (drive.mode === 'manual' || drive.boostAmt > 0.2 || drive.brakeAmt > 0.2);
    if (helmAct) {
      if (capState.name !== 'drive' && capState.name !== 'wave') setCapState('drive');
      capState.t = Math.min(capState.t, capState.dur - 0.6);
    } else if (capState.t > capState.dur) {
      if (S.night > 0.6 && Math.random() < 0.45) setCapState('stargaze');
      else setCapState(CAP_STATES[Math.floor(Math.random() * CAP_STATES.length)]);
    }
  }
  const t = S.worldTime, st = capState.name, pv = capRig.pivot;
  // facing: toward camera when waving, else forward (or a fixed camp heading when ashore)
  let targetYaw = capState.faceYaw !== null && capState.faceYaw !== undefined ? capState.faceYaw : 0;
  if (st === 'wave') {
    capRig.root.getWorldPosition(_v1);
    const camAng = Math.atan2(camera.position.x - _v1.x, camera.position.z - _v1.z);
    const rootYaw = capRig.root.parent === shipRig.tilt ? ship.heading : (capRig.root.rotation.y || 0);
    targetYaw = camAng - rootYaw;
    targetYaw = ((targetYaw + PI) % TAU + TAU) % TAU - PI;
  }
  pv.rotation.y = damp(pv.rotation.y, targetYaw, 5, dt);
  // body bob & lean
  const bob = st === 'nap' ? 0.015 : 0.035;
  capRig.body.position.y = 0.62 + Math.sin(t * 2.1) * bob + (st === 'drive' ? 0.03 : 0);
  capRig.body.rotation.z = Math.sin(t * 1.7) * 0.04 + (st === 'drive' ? ship.turning * 0.18 : 0);
  capRig.body.rotation.x = st === 'nap' ? 0.12 : st === 'stargaze' ? -0.3 : (st === 'wave' ? -0.05 : 0.02 + Math.sin(t * 1.3) * 0.02);
  capRig.hat.position.y = 1.27 + Math.max(0, Math.sin(t * 2.1 + 0.6)) * 0.025;
  capRig.hat.rotation.z = -0.08 + Math.sin(t * 1.9) * 0.03;
  capRig.tail.rotation.y = Math.sin(t * (st === 'nap' ? 1.2 : 3.2)) * (st === 'drive' ? 0.42 : 0.24);
  // fins
  const fL = capRig.fins[0], fR = capRig.fins[1];
  let lz = 0.35 + Math.sin(t * 3.1) * 0.14, rz = -0.35 - Math.sin(t * 3.1 + 0.6) * 0.14;
  if (st === 'wave') { rz = -2.1 + Math.sin(t * 11) * 0.5; lz = 0.55; }
  if (st === 'fish') { rz = -1.2 + Math.sin(t * 2) * 0.12; lz = 0.5; }
  if (st === 'eat') { lz = 0.25; rz = -1.05 + Math.sin(t * 6) * 0.25; }
  if (st === 'tea') { lz = 0.42; rz = -1.32 + Math.sin(t * 1.8) * 0.08; }
  if (st === 'grill') { lz = 0.74 + Math.sin(t * 2.4) * 0.12; rz = -0.78 - Math.sin(t * 2.4 + 0.8) * 0.12; }
  if (st === 'nap') { lz = 0.8; rz = -0.8; }
  if (st === 'drive') { lz = 0.55 + Math.sin(t * 5) * 0.2; rz = -0.55 - Math.sin(t * 5 + 1) * 0.2; }
  fL.rotation.z = damp(fL.rotation.z, lz, 8, dt); fR.rotation.z = damp(fR.rotation.z, rz, 8, dt);
  // eyes blink / sleep
  const blink = (Math.sin(t * 1.1 + 0.3) > 0.985) ? 0.12 : 1;
  const eyeS = st === 'nap' ? 0.14 : st === 'tea' ? 0.55 : blink;
  capRig.eyes.forEach(e => { e.scale.y = damp(e.scale.y, eyeS, 18, dt); });
  capRig.pupils.forEach(e => { e.scale.y = damp(e.scale.y, eyeS, 18, dt); });
  // mouth
  const open = st === 'eat' ? (0.6 + Math.sin(t * 7) * 0.5) * 0.9 : st === 'wave' ? 0.7 + Math.sin(t * 6) * 0.3 : st === 'tea' ? (play.activity === 'tea' && play.phase === 'sip' ? 0.55 + Math.sin(t * 5) * 0.25 : 0.16) : st === 'nap' ? 0.15 : st === 'grill' ? 0.3 : 0.35;
  capRig.mouth.scale.y = damp(capRig.mouth.scale.y, 0.42 + open * 0.8, 10, dt);
  // props follow
  if (st === 'fish') { capRig.props.rod.rotation.x = 0.3 + Math.sin(t * 1.6) * 0.12 + (play.activity === 'fishing' && play.phase === 'bite' ? 0.2 + Math.sin(t * 14) * 0.05 : 0); }
  if (st === 'eat') { capRig.props.sandwich.position.set(0.5, 0.66 + Math.sin(t * 6.5) * 0.03, 0.36); }
  if (st === 'tea') { capRig.props.mug.position.set(-0.46, 0.84 + Math.sin(t * 2.2) * 0.02, 0.42); }
  if (st === 'stargaze') { pv.rotation.x = damp(pv.rotation.x, -0.35, 3, dt); } else { pv.rotation.x = damp(pv.rotation.x, 0, 3, dt); }
}

// ------------------------------------------------------------------ ship update
function updateShip(dt) {
  const playing = S.phase === 'play';
  const ashore = !!play.ashore;
  const locked = !!play.activity;
  const canHelm = playing && !ashore && !locked;
  const cruise = clamp(S.shipSpeed, 0, 6);
  const boostT = clamp(cruise * 1.7 + 1.1, 3.6, 6.4);
  const brakeT = clamp(cruise * 0.42, 0.7, 2.0);
  // input
  let steerIn = 0, wDown = false, sDown = false, steered = false;
  if (canHelm) {
    wDown = !!(keys['KeyW'] || keys['ArrowUp']);
    sDown = !!(keys['KeyS'] || keys['ArrowDown']);
    if (keys['KeyA'] || keys['ArrowLeft']) { steerIn += 1; steered = true; }
    if (keys['KeyD'] || keys['ArrowRight']) { steerIn -= 1; steered = true; }
    if (wDown || sDown || steered) {
      if (drive.mode !== 'manual') {
        if (drive.mode === 'auto' && !drive.announced) { drive.announced = true; whisper('你来掌舵——按住 W 加速，松开回巡航。', 3.6); }
        drive.mode = 'manual';
      }
      drive.idle = 0;
    }
  }
  // helm modes: auto cruise → manual (hold W boost / S slow / release → cruise) → brake (space: stop, then idle back to auto)
  if (!playing) {
    ship.targetSpeed = 0; drive.mode = 'auto'; drive.idle = 0;
  } else if (ashore || locked) {
    ship.targetSpeed = 0; drive.idle = 0;
  } else if (drive.mode === 'auto') {
    ship.targetSpeed = cruise;
    steerIn = autoSteerTo(dt);
    drive.autoSteer = damp(drive.autoSteer, steerIn, 4, dt);
    drive.idle = 0;
  } else if (drive.mode === 'brake') {
    ship.targetSpeed = 0;
    drive.idle += dt;
    if (drive.idle > 6.0 && ship.speed < 0.06) {
      drive.mode = 'auto'; drive.idle = 0;
      if (S.now - drive.autoMsgAt > 24) { drive.autoMsgAt = S.now; whisper('歇够了，自动驾驶接着巡航。', 3.4); }
    }
  } else { // manual
    ship.targetSpeed = wDown ? boostT : sDown ? brakeT : cruise;
    if (!wDown && !sDown && !steered) {
      drive.idle += dt;
      if (drive.idle > 3.0) {
        drive.mode = 'auto'; drive.idle = 0;
        if (S.now - drive.autoMsgAt > 24) { drive.autoMsgAt = S.now; whisper('松开操纵，自动驾驶接手航向。', 3.4); }
      }
    }
  }
  // boost / brake feedback envelopes
  const boosting = canHelm && drive.mode === 'manual' && wDown && ship.speed > 0.5 && ship.targetSpeed > cruise + 0.35;
  if (boosting && !drive.wasBoosting) {
    Sound.whoosh();
    ship.kick = Math.max(ship.kick || 0, 0.03);
    if (S.now - drive.boostMsgAt > 14) { drive.boostMsgAt = S.now; whisper('引擎全开——抓紧了！', 2.6); }
  }
  drive.wasBoosting = boosting;
  drive.boostAmt = damp(drive.boostAmt, boosting ? 1 : 0, boosting ? 4.5 : 2.4, dt);
  drive.brakeAmt = damp(drive.brakeAmt, (drive.mode === 'brake' && !ashore && ship.speed > 0.25) ? clamp(ship.speed / 3.2, 0.25, 1) : 0, 5, dt);
  // speed integration
  if (!playing || ashore || locked) {
    ship.speed = damp(ship.speed, 0, locked ? 4.0 : 3.0, dt);
    if (ship.speed < 0.03) ship.speed = 0;
  } else {
    const acc = ship.targetSpeed > ship.speed ? (wDown ? 2.0 : 1.1) : (drive.mode === 'brake' ? 2.7 : 0.95);
    ship.speed = damp(ship.speed, ship.targetSpeed, acc, dt);
    if (drive.mode === 'brake' && ship.speed < 0.06) ship.speed = 0;
    if (Math.abs(ship.speed - ship.targetSpeed) < 0.02) ship.speed = ship.targetSpeed;
  }
  S.flyAmt = damp(S.flyAmt || 0, (S.fly && playing && !locked && !ashore) ? 1 : 0, 1.0, dt);
  const fly = S.flyAmt;
  ship.cruise = cruise;
  ship.steer = damp(ship.steer, steerIn, 5, dt);
  const turnRate = 0.42 * (0.35 + 0.65 * clamp(ship.speed / 4, 0, 1));
  ship.turning = damp(ship.turning, ship.steer * clamp(ship.speed / 4, 0, 1), 4, dt);
  ship.heading += ship.steer * turnRate * dt;
  if (shipRig.wheelSpin) shipRig.wheelSpin.rotation.z -= (ship.steer * 1.8 + ship.turning * 1.2) * dt;
  const fwd = _v1.set(Math.sin(ship.heading), 0, Math.cos(ship.heading));
  ship.x += fwd.x * ship.speed * dt; ship.z += fwd.z * ship.speed * dt;

  // island collision: push out softly (skipped while flying above the island tops)
  if (fly < 0.35) for (const rec of islands.values()) {
    const dx = ship.x - rec.x, dz = ship.z - rec.z, d = Math.hypot(dx, dz), minD = rec.r * 0.9 + 4.5 * SHIP_SCALE;
    if (d < minD && d > 0.01) {
      ship.x = rec.x + dx / d * minD; ship.z = rec.z + dz / d * minD;
      ship.speed *= 0.985;
      if (ship.speed > 2) { splashBurst(ship.x - fwd.x * 3 * SHIP_SCALE, 0.2, ship.z - fwd.z * 3 * SHIP_SCALE, 5, 1.6); }
    }
  }

  // buoyancy from 5 samples
  const t = S.worldTime, amp = wx.waves;
  const rgt = _v2.set(fwd.z, 0, -fwd.x);
  const K = SHIP_SCALE;
  const hB = waveHeight(ship.x + fwd.x * 3.9 * K, ship.z + fwd.z * 3.9 * K, t) * amp;
  const hS = waveHeight(ship.x - fwd.x * 3.6 * K, ship.z - fwd.z * 3.6 * K, t) * amp;
  const hR = waveHeight(ship.x + rgt.x * 1.6 * K, ship.z + rgt.z * 1.6 * K, t) * amp;
  const hL = waveHeight(ship.x - rgt.x * 1.6 * K, ship.z - rgt.z * 1.6 * K, t) * amp;
  const hC = waveHeight(ship.x, ship.z, t) * amp;
  const seaY = (hB + hS + hR + hL + hC * 2) / 6 + 0.10 * K;
  const flightY = 13 + 5.2 * K + Math.sin(t * 0.7) * 0.35;
  const targetY = seaY * (1 - fly) + flightY * fly;
  ship.y = damp(ship.y, targetY, fly > 0.02 ? 2.2 : 5, dt);
  // on the water the hull follows the swell; in flight it settles into a slow, level hover
  const pitchSea = -(hB - hS) / (7.5 * K) * 0.85 + Math.sin(t * 1.1) * 0.012;
  const rollSea = (hR - hL) / (3.2 * K) * 0.8 - ship.turning * 0.16 + Math.sin(t * 0.9) * 0.02;
  const pitchAir = Math.sin(t * 0.55) * 0.022 - clamp((ship.speed - cruise) / 4, -0.5, 1) * 0.035;
  const rollAir = Math.sin(t * 0.47 + 1.1) * 0.028 - ship.turning * 0.06;
  const pitchExtra = -drive.boostAmt * 0.035 + drive.brakeAmt * 0.045;
  ship.pitch = damp(ship.pitch, pitchSea * (1 - fly) + pitchAir * fly + pitchExtra, 4 - fly * 1.5, dt);
  ship.roll = damp(ship.roll, rollSea * (1 - fly) + rollAir * fly - ship.turning * drive.boostAmt * 0.10, 4 - fly * 1.5, dt);
  // elastic recoil: a hard poke or the horn makes the hull dip and rock back on its own buoyancy
  if (ship.kick > 0.0004) {
    ship.kick *= Math.exp(-2.6 * dt);
    const kt = S.worldTime * 7.2;
    ship.roll += Math.sin(kt) * ship.kick;
    ship.pitch += Math.sin(kt + 1.2) * ship.kick * 0.55;
    ship.y += Math.sin(kt - 0.7) * ship.kick * 0.9;
  } else ship.kick = 0;

  // intro rise
  let introY = 0, introS = 1;
  if (S.now < shipRig.born + 1.6) {
    const k = easeOutBack((S.now - shipRig.born) / 1.5, 1.2);
    introY = (k - 1) * 3.2 * K; introS = 0.86 + 0.14 * k;
  }
  shipRig.root.position.set(ship.x, ship.y + introY, ship.z);
  shipRig.root.rotation.y = ship.heading;
  shipRig.root.scale.setScalar(K * introS);
  shipRig.tilt.rotation.x = ship.pitch; shipRig.tilt.rotation.z = ship.roll;

  // flag direction & sail billow
  shipRig.flagPivot.rotation.y = windState.ang - PI / 2 - ship.heading;
  const head = Math.max(0, -Math.cos(windState.ang - ship.heading)); // following wind fills sails
  const billowTarget = S.phase === 'title' ? 0.42 : clamp(0.22 + windState.str * windState.gust * (0.35 + 0.4 * head) + ship.speed * 0.045, 0.18, 1.05);
  shipRig.billow = damp(shipRig.billow === undefined ? 0.4 : shipRig.billow, billowTarget, 1.6, dt);
  for (const s of shipRig.sails) s.material.uniforms.uBillow.value = shipRig.billow;
  shipRig.flagU.uBillow.value = shipRig.billow;

  // propellers spin with commanded speed; in flight their hubs glow faintly, and boost pushes them hotter
  const propRate = 2.2 + ship.speed * 7.5 + fly * 5.0 + drive.boostAmt * 7.0;
  for (let i = 0; i < (shipRig.props || []).length; i++) {
    shipRig.props[i].rotation.z += dt * propRate;
    const gm = shipRig.propGlow[i].material;
    const thrustAmt = (fly * 0.92 + clamp(Math.abs(ship.speed) / 6.0, 0, 1) * 0.30 + drive.boostAmt * 0.42) * (1 - drive.brakeAmt * 0.55);
    gm.opacity = damp(gm.opacity, clamp(thrustAmt, 0, 1.25) * (0.42 + 0.16 * Math.sin(S.worldTime * 18 + i)), 4, dt);
  }
  oU.uShip.value.set(ship.x, ship.z, fwd.x, fwd.z); oU.uShipScale.value = K; oU.uShipSpeed.value = clamp(ship.speed / 6.5, 0, 1) * (1 - fly);
}

// ------------------------------------------------------------------ wake & ambient particles
function updateAmbientFx(dt) {
  const fwd = _v1.set(Math.sin(ship.heading), 0, Math.cos(ship.heading));
  const rgt = _v2.set(fwd.z, 0, -fwd.x);
  const sp = clamp(ship.speed / 8, 0, 1);
  // wake foam at stern
  if (sp > 0.05 && S.phase === 'play' && (S.flyAmt || 0) < 0.5) {
    ambient.wakeAcc += dt * (14 + sp * 46) * (0.7 + SHIP_SCALE * 0.35);
    while (ambient.wakeAcc > 1) {
      ambient.wakeAcc -= 1;
      const lat = (Math.random() - 0.5) * 2.4 * SHIP_SCALE, back = (4.4 + Math.random() * 1.5) * SHIP_SCALE;
      const x = ship.x - fwd.x * back + rgt.x * lat, z = ship.z - fwd.z * back + rgt.z * lat;
      const side = Math.sign(lat) || 1;
      fxSoft.spawn(x, 0.12, z, -fwd.x * 0.6 + rgt.x * side * (0.35 + Math.random() * 0.5), 0.2 + Math.random() * 0.25, -fwd.z * 0.6 + rgt.z * side * (0.35 + Math.random() * 0.5),
        1.0 + Math.random() * 0.7, (0.28 + Math.random() * 0.3) * (0.8 + SHIP_SCALE * 0.35), 0xd8f2fb, 0, 0.3, 0.24, 1.6);
    }
  }
  // boost rooster-tail & brake bow spray
  if (S.phase === 'play' && (S.flyAmt || 0) < 0.5 && (drive.boostAmt > 0.12 || drive.brakeAmt > 0.12)) {
    const K = SHIP_SCALE, bA = drive.boostAmt, kA = drive.brakeAmt;
    if (bA > 0.12) {
      ambient.boostAcc = (ambient.boostAcc || 0) + dt * 96 * bA;
      while (ambient.boostAcc > 1) {
        ambient.boostAcc -= 1;
        const side = Math.random() < 0.5 ? 1 : -1;
        const bx = ship.x + fwd.x * 4.5 * K + rgt.x * side * 2.15 * K, bz = ship.z + fwd.z * 4.5 * K + rgt.z * side * 2.15 * K;
        const back = -3.4 - Math.random() * 2.6;
        fxSoft.spawn(bx, 0.28, bz, fwd.x * back + rgt.x * side * (2.2 + Math.random() * 1.7), 1.9 + Math.random() * 2.3, fwd.z * back + rgt.z * side * (2.2 + Math.random() * 1.7),
          0.9 + Math.random() * 0.8, 0.42 + Math.random() * 0.38, 0xf2fbff, 9, 0.5, 0.85, 0.35);
        if (Math.random() < 0.2) fxAdd.spawn(bx, 0.45, bz, -fwd.x * 2.2, 1.2 + Math.random(), -fwd.z * 2.2, 0.6, 0.22, 0x7fe9ff, 2, 0.5, 1, 0.2);
      }
    }
    if (kA > 0.12) {
      ambient.brakeAcc = (ambient.brakeAcc || 0) + dt * 74 * kA;
      while (ambient.brakeAcc > 1) {
        ambient.brakeAcc -= 1;
        const side = Math.random() < 0.5 ? 1 : -1;
        const bx = ship.x + fwd.x * 4.3 * K + rgt.x * side * 1.9 * K, bz = ship.z + fwd.z * 4.3 * K + rgt.z * side * 1.9 * K;
        fxSoft.spawn(bx, 0.2, bz, fwd.x * (2.2 + Math.random() * 1.7) + rgt.x * side * (1.0 + Math.random() * 1.5), 1.2 + Math.random() * 1.5, fwd.z * (2.2 + Math.random() * 1.7) + rgt.z * side * (1.0 + Math.random() * 1.5),
          1.0 + Math.random() * 0.8, 0.35 + Math.random() * 0.3, 0xeaf8ff, 8, 0.45, 0.8, 0.3);
      }
    }
  }
  // fireflies at night & fair weather
  if (S.night > 0.5 && wx.rain < 0.2 && wx.waves < 1.2) {
    ambient.fireflyAcc += dt * 16 * S.night;
    while (ambient.fireflyAcc > 1) {
      ambient.fireflyAcc -= 1;
      const a = Math.random() * TAU, r = 5 + Math.random() * 22;
      const x = ship.x + Math.cos(a) * r, z = ship.z + Math.sin(a) * r;
      fxAdd.spawn(x, 0.8 + Math.random() * 3.5, z, (Math.random() - 0.5) * 0.5, 0.15 + Math.random() * 0.3, (Math.random() - 0.5) * 0.5,
        2.4 + Math.random() * 2.5, 0.16 + Math.random() * 0.12, 0xd8ff9a, -0.05, 0.2, 0.95, 0.4);
    }
  }
  // chest glow
  for (const rec of islands.values()) {
    if (!rec.chest || !rec.chest.visible) continue;
    const c = rec.chest, d = Math.hypot(c.position.x + rec.x - camera.position.x, c.position.z + rec.z - camera.position.z);
    if (d > 90) continue;
    c.userData.glowT -= dt;
    if (c.userData.glowT <= 0) {
      c.userData.glowT = 0.14;
      c.getWorldPosition(_v3);
      fxAdd.spawn(_v3.x + (Math.random() - 0.5) * 1.1, _v3.y + 0.6 + Math.random() * 0.5, _v3.z + (Math.random() - 0.5) * 1.1, (Math.random() - 0.5) * 0.3, 0.5 + Math.random() * 0.5, (Math.random() - 0.5) * 0.3,
        1.3, 0.2 + Math.random() * 0.22, 0xffd36b, -0.1, 0.2, 0.9, 0.2);
    }
  }
}

// ------------------------------------------------------------------ creatures update
function updateCreatures(dt) {
  const t = S.worldTime;
  // ---- fish schools
  const fm = fishRig.mesh, fd = fishRig.data;
  if (fishRig.scareT > 0) fishRig.scareT -= dt;
  for (let s = 0; s < fishRig.schools.length; s++) {
    const sc = fishRig.schools[s];
    // pick a roaming target near ship every few seconds
    sc.seed -= dt;
    if (sc.seed <= 0) {
      sc.seed = 5 + Math.random() * 7;
      const a = Math.random() * TAU, r = 14 + Math.random() * 34;
      sc.tx = ship.x + Math.cos(a) * r; sc.tz = ship.z + Math.sin(a) * r;
    }
    sc.fx = damp(sc.fx, sc.tx, 0.25, dt); sc.fz = damp(sc.fz, sc.tz, 0.25, dt);
    sc.ang += dt * 0.35;
    const cx = sc.fx + Math.cos(sc.ang) * 2.5, cz = sc.fz + Math.sin(sc.ang * 0.7) * 2.5;
    const scared = fishRig.scareT > 0 && Math.hypot(fishRig.scareX - cx, fishRig.scareZ - cz) < 26;
    sc.scare = damp(sc.scare, scared ? 1 : 0, 3, dt);
    for (let k = 0; k < sc.n; k++) {
      const i = sc.off + k, f = fd[i];
      const a = f.ph + t * f.w * (0.75 + sc.scare * 1.4);
      const rr = f.r * (1 + sc.scare * 1.3);
      const x = cx + Math.cos(a) * rr * 1.25, z = cz + Math.sin(a) * rr;
      const y = -0.55 + f.yo * 0.5 + Math.sin(t * 1.3 + f.ph) * 0.12;
      _e.set(0, a + (f.w > 0 ? -PI / 2 : PI / 2), 0); _q.setFromEuler(_e);
      _p.set(x, y, z); _s.setScalar(f.s * 1.1); _m.compose(_p, _q, _s); fm.setMatrixAt(i, _m);
    }
  }
  fm.instanceMatrix.needsUpdate = true;

  // ---- dolphins escorting the ship in fair weather
  const dolOk = wx.waves < 1.3 && wx.rain < 0.5;
  for (const d of creatureRig.dolphins) {
    d.t += dt;
    if (d.t > d.dur) {
      d.t = 0; d.dur = 7 + Math.random() * 5; d.active = dolOk && Math.random() < 0.9; d.splashed = false;
      d.side = Math.random() < 0.5 ? -1 : 1; d.ahead = 7 + Math.random() * 10; d.lat = 3.5 + Math.random() * 6;
    }
    if (!d.active) { d.mesh.visible = false; continue; }
    const ph = d.t / d.dur; // 0..1 => one jump arc
    if (ph > 0.72) { d.mesh.visible = false; continue; }
    const u = ph / 0.72;
    const fwd = _v1.set(Math.sin(ship.heading), 0, Math.cos(ship.heading)), rgt = _v2.set(fwd.z, 0, -fwd.x);
    const along = d.ahead - u * 12 + ship.speed * 0.2, lat = (d.side || 1) * (d.lat + d.off[0]) + (u - 0.5) * 1.5;
    const x = ship.x + fwd.x * along + rgt.x * lat, z = ship.z + fwd.z * along + rgt.z * lat;
    const y = -0.9 + Math.sin(u * PI) * (2.1 + d.off[1]);
    d.mesh.visible = true;
    d.mesh.position.set(x, y, z);
    const pitch = -Math.cos(u * PI) * 1.05; // nose up then down (forward = +Z local; rot.x negative raises nose)
    d.mesh.rotation.set(pitch, ship.heading + (d.side || 1) * 0.08, 0);
    if (u < 0.08 && !d.splashed) { d.splashed = true; splashBurst(x, 0.1, z, 7, 1.6); Sound.splash(false); }
    if (u > 0.62 && d.splashed === true) { d.splashed = 'in'; }
    if (u > 0.70 && d.splashed === 'in') { d.splashed = 'done'; splashBurst(x, 0.1, z, 12, 2.2); addRipple(x, z, 0.5); }
  }

  // ---- whale
  {
    const w = creatureRig.whale; w.t += dt;
    if (w.t > w.cycle) {
      w.t = 0; w.cycle = 24 + Math.random() * 10; w.spouted = false;
      // new orbit offset ahead of the ship
      const a = ship.heading + (Math.random() < 0.5 ? -1 : 1) * (0.5 + Math.random() * 0.5);
      w.cx = ship.x + Math.sin(a) * (55 + Math.random() * 22); w.cz = ship.z + Math.cos(a) * (55 + Math.random() * 22);
      w.rad = 16 + Math.random() * 12; w.ang = Math.random() * TAU; w.dir = Math.random() < 0.5 ? 1 : -1;
    }
    const k = w.t / w.cycle; // 0 dive → surface in middle → dive
    const surf = Math.pow(Math.max(0, Math.sin(clamp(k * 1.25 - 0.1, 0, 1) * PI)), 1.6);
    w.ang += dt * 0.11 * w.dir;
    const x = w.cx + Math.cos(w.ang) * w.rad, z = w.cz + Math.sin(w.ang) * w.rad;
    const y = w.baseY + surf * 4.6;
    const m = w.mesh; m.visible = surf > 0.04;
    m.position.set(x, y, z);
    m.rotation.y = Math.atan2(-Math.sin(w.ang) * w.dir, Math.cos(w.ang) * w.dir);
    m.rotation.z = Math.sin(t * 0.6) * 0.05 + surf * 0.1 * w.dir;
    if (surf > 0.75 && !w.spouted) {
      w.spouted = true;
      _v3.set(0, 1.3, 1.6).applyEuler(m.rotation).add(m.position);
      for (let i = 0; i < 26; i++) fxSoft.spawn(_v3.x, _v3.y, _v3.z, (Math.random() - 0.5) * 1.4, 4 + Math.random() * 4.5, (Math.random() - 0.5) * 1.4, 1.2 + Math.random() * 0.8, 0.55 + Math.random() * 0.5, 0xf2fbff, 8, 0.5, 0.75, 1.8);
      addRipple(x, z, 1.3); Sound.splash(true);
    }
    if (!w.near) w.near = false;
    const dToShip = Math.hypot(x - ship.x, z - ship.z);
    if (dToShip < 30 && !w.near) { w.near = true; if (S.phase === 'play') whisper('船长：船头有鲸鱼，给它让让路。'); }
    if (dToShip > 60) w.near = false;
  }

  // ---- shark fin circling now and then
  {
    const s = creatureRig.shark; s.timer -= dt;
    if (!s.active && s.timer <= 0) { s.active = true; s.t = 0; s.dur = 16 + Math.random() * 8; s.timer = 55 + Math.random() * 40; s.rad = 13 + Math.random() * 6; s.ang = Math.random() * TAU; }
    if (s.active) {
      s.t += dt; s.ang += dt * 0.42;
      const x = ship.x + Math.cos(s.ang) * s.rad, z = ship.z + Math.sin(s.ang) * s.rad;
      const y = waveHeight(x, z, t) * wx.waves * 0.6 - 0.42 + Math.sin(t * 2) * 0.05;
      s.mesh.visible = true; s.mesh.position.set(x, y, z); s.mesh.rotation.y = s.ang - PI / 2 * 1; s.mesh.rotation.y = -s.ang + 0;
      // fin should face direction of travel (tangent): tangent angle = ang + PI/2 in atan2(x,z) terms
      s.mesh.rotation.y = Math.atan2(-Math.sin(s.ang), Math.cos(s.ang));
      if (s.t > s.dur) { s.active = false; s.mesh.visible = false; }
    }
  }

  // ---- jellyfish
  {
    const j = creatureRig.jellies, jd = creatureRig.jellyData, jm = creatureRig.jellyMat;
    const glow = 0.032 + S.night * 0.62;
    jm.opacity = glow * (1 - wx.gray * 0.4);
    jm.color.setHex(0x7fe8ff).lerp(_c1.set(0x62d8ff), 0.5);
    for (let i = 0; i < jd.length; i++) {
      const d = jd[i];
      const x = ship.x + Math.cos(d.a + t * d.spd * 0.2) * d.rad, z = ship.z + Math.sin(d.a + t * d.spd * 0.2) * d.rad;
      const y = d.y + Math.sin(t * 0.8 + d.ph) * 0.25 + Math.max(0, Math.sin(t * 1.6 + d.ph)) * 0.12;
      const pulse = 1 + Math.sin(t * 1.9 + d.ph) * 0.12;
      _p.set(x, y, z); _s.set(d.s * pulse, d.s * (2 - pulse) * 0.9, d.s * pulse); _q.identity(); _m.compose(_p, _q, _s); j.setMatrixAt(i, _m);
    }
    j.instanceMatrix.needsUpdate = true;
  }

  // ---- birds
  {
    const b = creatureRig.birds, bd = creatureRig.birdData;
    for (let i = 0; i < bd.length; i++) {
      const d = bd[i];
      // birds loosely circle the ship
      d.ph += d.spd * dt;
      const wob = Math.sin(t * 0.2 + d.drift) * 8;
      const x = ship.x + Math.cos(d.ph) * (d.rad + wob), z = ship.z + Math.sin(d.ph) * (d.rad + wob) * 0.8 + 10;
      const y = d.h + Math.sin(t * 0.7 + d.drift) * 1.4;
      const headingA = Math.atan2(-Math.sin(d.ph) * (d.rad), Math.cos(d.ph) * (d.rad) * 0.8) * (d.spd > 0 ? 1 : -1);
      _e.set(0, headingA, Math.sin(t * 0.5 + d.ph) * 0.2); _q.setFromEuler(_e);
      _p.set(x, y, z); _s.setScalar(d.s * 0.8); _m.compose(_p, _q, _s); b.setMatrixAt(i, _m);
    }
    b.instanceMatrix.needsUpdate = true;
  }
}

// ------------------------------------------------------------------ coins update
function updateCoins(dt) {
  const coinM = coinRig.pool.mesh, list = coinRig.list, t = S.worldTime;
  const capPos = _v1;
  for (let i = list.length - 1; i >= 0; i--) {
    const c = list[i];
    if (!c.active) { list.splice(i, 1); continue; }
    if (c.idx < 0) continue;
    if (c.taken) {
      c.fly += dt;
      const u = clamp(c.fly / 0.75, 0, 1);
      capRig.root.getWorldPosition(capPos);
      const x = lerp(c.fx, capPos.x, u), z = lerp(c.fz, capPos.z, u), y = lerp(c.fy, capPos.y + 1.6, u) + Math.sin(u * PI) * 3.0;
      const s = (1 - u * 0.7) * 0.9;
      _e.set(u * 9, u * 12, 0); _q.setFromEuler(_e); _p.set(x, y, z); _s.setScalar(s); _m.compose(_p, _q, _s); coinM.setMatrixAt(c.idx, _m);
      if (u >= 1) { freeCoin(c); }
      continue;
    }
    const g = c.grow !== undefined ? Math.min(1, c.grow) : 1;
    const y = waveHeight(c.x, c.z, t) * wx.waves * 0.55 + 0.24 + Math.sin(t * 1.7 + c.phase) * 0.05;
    _e.set(0.28 + Math.sin(t * 1.3 + c.phase) * 0.14, t * 2.0 + c.phase, Math.sin(t + c.phase) * 0.2); _q.setFromEuler(_e);
    _p.set(c.x, y, c.z); _s.setScalar(0.95 * Math.max(g, 0.0001)); _m.compose(_p, _q, _s); coinM.setMatrixAt(c.idx, _m);
  }
  coinM.instanceMatrix.needsUpdate = true;
}

// ------------------------------------------------------------------ camera update
let titleDriftT = 0;
function updateCamera(dt) {
  titleDriftT += dt;
  S.introT += dt;
  const reduced = REDUCED;
  if (S.phase === 'title') {
    // gentle establishing dolly while the world grows
    const k = reduced ? 1 : easeInOut(clamp(S.introT / 4.2, 0, 1));
    const drift = reduced ? 0 : Math.sin(titleDriftT * 0.11) * 0.16;
    camGoal.yawOff = lerp(-0.62, 0.50, k) + drift;
    camGoal.pitch = lerp(0.62, 0.30, k);
    camGoal.dist = lerp(60, 35.25, k) + (reduced ? 0 : Math.sin(titleDriftT * 0.09) * 1.8);
  } else if (S.autoDrift && S.now - lastInteract > 5 && !play.ashore) {
    camGoal.yawOff = 0.52 + Math.sin(S.now * 0.07) * 0.42;
  }
  // release inertia: the orbit keeps gliding after a fling and rubber-bands off the pitch limits
  if (dragging) { orbit.vy *= Math.exp(-9 * dt); orbit.vp *= Math.exp(-9 * dt); }
  else if (S.phase === 'play') {
    camGoal.yawOff += orbit.vy * dt; camGoal.pitch += orbit.vp * dt;
    if (camGoal.pitch <= 0.07) { camGoal.pitch = 0.07; if (orbit.vp < 0) orbit.vp = -orbit.vp * 0.35; }
    if (camGoal.pitch >= 1.2) { camGoal.pitch = 1.2; if (orbit.vp > 0) orbit.vp = -orbit.vp * 0.35; }
    orbit.vy *= Math.exp(-3.0 * dt); orbit.vp *= Math.exp(-3.6 * dt);
  }
  // smooth params
  cam.yawOff = damp(cam.yawOff, camGoal.yawOff, 3.2, dt);
  cam.pitch = damp(cam.pitch, camGoal.pitch, 3.2, dt);
  // zoom runs on an under-damped spring: pinch / wheel glide in and settle with a small elastic overshoot
  zoomS.v += (camGoal.dist - cam.dist) * 60 * dt;
  zoomS.v *= Math.exp(-7.6 * dt);
  cam.dist += zoomS.v * dt;
  if (cam.dist < 11.4) { cam.dist = 11.4; if (zoomS.v < 0) zoomS.v = -zoomS.v * 0.3; }
  if (cam.dist > 78) { cam.dist = 78; if (zoomS.v > 0) zoomS.v = -zoomS.v * 0.3; }
  // follow (ship at sea, or the shore camp when landed)
  const shore = play.ashore;
  const tgtX = shore ? shore.cx : ship.x, tgtZ = shore ? shore.cz : ship.z, tgtY = shore ? shore.cy + 1.5 : ship.y + 2.9 * SHIP_SCALE;
  const followL = S.phase === 'title' ? 1.2 : 4.5;
  cam.tx = damp(cam.tx, tgtX, followL, dt); cam.ty = damp(cam.ty, tgtY, followL, dt); cam.tz = damp(cam.tz, tgtZ, followL, dt);
  if (S.phase === 'title') { cam.tx = ship.x; cam.tz = ship.z; cam.ty = 3.4; cam.yaw = damp(cam.yaw, 0, 1, dt); }
  const targetYaw = shore ? shore.yaw + cam.yawOff : ship.heading + PI + cam.yawOff;
  // shortest-angle damp
  let dyaw = targetYaw - cam.yaw; dyaw = ((dyaw + PI) % TAU + TAU) % TAU - PI;
  cam.yaw += dyaw * (1 - Math.exp(-(S.phase === 'title' ? 6 : 2.6) * dt));
  const cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch);
  // on tall / portrait screens pull the camera back so the whole ship still fits; boost adds a touch of dolly-back
  const boostPull = shore ? 0 : drive.boostAmt * 1.5;
  const playPull = (S.phase === 'play' && !shore) ? 2.8 : 0;   // a hair further back so the hull clears the bottom dock bar
  const camDist = cam.dist * clamp(1.2 / Math.max(camera.aspect || 1.6, 0.3), 1, 1.9) + boostPull + playPull;
  let px = cam.tx + Math.sin(cam.yaw) * cp * camDist, py = cam.ty + sp * camDist, pz = cam.tz + Math.cos(cam.yaw) * cp * camDist;
  // keep camera above water
  const minY = 1.1 + waveHeight(px, pz, S.worldTime) * wx.waves * 0.6;
  if (py < minY) py = minY;
  // tornado / storm shake + a subtle rumble while braking
  let shx = 0, shy = 0;
  if (!reduced) {
    const stormShake = wx.waves > 1.6 ? 0.03 : 0;
    const tor = tornadoRig.active ? clamp(1 - Math.hypot(tornadoRig.x - ship.x, tornadoRig.z - ship.z) / 50, 0, 1) * 0.12 : 0;
    const brk = shore ? 0 : drive.brakeAmt * 0.045;
    const sh = stormShake + tor + brk;
    if (sh > 0) { shx = Math.sin(S.now * 31) * sh; shy = Math.cos(S.now * 27) * sh; }
  }
  camera.position.set(px + shx, py + shy, pz);
  // speed-sense FOV kick while boosting
  const fovGoal = 42 + (shore || S.phase === 'title' ? 0 : drive.boostAmt * 5.5);
  if (Math.abs(camera.fov - fovGoal) > 0.01) { camera.fov = damp(camera.fov, fovGoal, 3.6, dt); camera.updateProjectionMatrix(); }
  // aim a little above the mast so the horizon sits low in frame and the sky has room to breathe;
  // at sea the aim eases down a touch so the hull rides above the bottom dock bar
  const lift = (S.phase === 'play' && !shore) ? 2.25 : 0;
  camera.lookAt(cam.tx, cam.ty + (shore ? 0.45 : 2.05 - lift), cam.tz);
}

// ------------------------------------------------------------------ world boot
function initWorld() {
  islandMat = flatMat;
  // pools
  const rand = rngFrom(424242);
  makePool('palms', buildPalmGeo(rand), windMat(1.0, { roughness: 0.86 }), 300, { cast: true, receive: true });
  makePool('rocks', buildRockGeo(rand), flatMat, 260, { cast: true, receive: true });
  makePool('bushes', buildBushGeo(rand), flatMat, 360, { cast: true, receive: true });
  makePool('grass', buildGrassGeo(rand), windMat(1.25, { roughness: 0.9, side: T.DoubleSide }), 1000, {});
  makePool('puffs', buildPuffTreeGeo(rand), windMat(0.55, { roughness: 0.82 }), 200, { cast: true, receive: true });
  makePool('flowers', buildFlowersGeo(rand), windMat(1.1, { roughness: 0.8 }), 1800, {});
  const junk = buildJunkGeos(rand);
  // junk pools bob with a light shader
  const bobMat = (color) => {
    const m = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.75 });
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = windU.uTime;
      sh.vertexShader = 'uniform float uTime;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
        #ifdef USE_INSTANCING
          vec3 jp = instanceMatrix[3].xyz;
          transformed.y += sin(uTime * 1.35 + jp.x * 0.35 + jp.z * 0.27) * 0.10;
          transformed.x += sin(uTime * 0.8 + jp.z * 0.4) * 0.05;
          transformed.z += cos(uTime * 0.9 + jp.x * 0.3) * 0.05;
        #endif`);
    };
    m.customProgramCacheKey = () => 'junkbob';
    return m;
  };
  makePool('bottles', junk.bottle, bobMat(), 90, {});
  makePool('drums', junk.drum, bobMat(), 32, { cast: true });
  makePool('crates', junk.crate, bobMat(), 48, { cast: true });
  // coins
  const coinGeo = new T.CylinderGeometry(0.17, 0.17, 0.045, 12); coinGeo.rotateX(PI / 2);
  const coinMat = new T.MeshStandardMaterial({ color: 0xffc94a, roughness: 0.32, metalness: 0.45, emissive: 0x7a4a00, emissiveIntensity: 0.55 });
  makePool('coins', coinGeo, coinMat, 70, {});
  coinRig.pool = POOLS.coins;

  adTextures = [makeAdTexture(0), makeAdTexture(1), makeAdTexture(2)];
  adBackMat = new T.MeshStandardMaterial({ color: 0x8a6a48, roughness: 0.9 });

  buildShip(); buildCaptain(); capRig.root.scale.setScalar(0.62); buildCreatures(); buildLeisureRigs(); wireDock(); buildWeatherFx(); buildTornado(); buildFireflies();
}

// ------------------------------------------------------------------ post-processing
// A small hand-rolled pipeline (no external libs):
//   scene → RT (colour + depth) → bright-pass → half-res separable blur ×2
//   → composite (depth of field + depth-only contact AO + bloom) → FXAA + gentle grade
const POST_VS = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const post = { ok: false, rt: null, rtLDR: null, rtB1: null, rtB2: null, scene: null, cam: null, quad: null, mats: {}, glowBuf: null };
function initPost() {
  try {
    const gl2 = renderer.capabilities.isWebGL2;
    const rtOpt = (w, h, depth) => {
      const rt = new T.WebGLRenderTarget(w, h, { minFilter: T.LinearFilter, magFilter: T.LinearFilter, format: T.RGBAFormat, depthBuffer: !!depth, stencilBuffer: false });
      if (depth) { const dt = new T.DepthTexture(w, h); dt.minFilter = T.NearestFilter; dt.magFilter = T.NearestFilter; rt.depthTexture = dt; }
      return rt;
    };
    post.rt = rtOpt(4, 4, true);
    post.rtLDR = rtOpt(4, 4, false);
    post.rtB1 = rtOpt(2, 2, false); post.rtB2 = rtOpt(2, 2, false);
    post.scene = new T.Scene(); post.cam = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const mk = (frag, uniforms, extra) => new T.ShaderMaterial(Object.assign({ uniforms, vertexShader: POST_VS, fragmentShader: frag, depthTest: false, depthWrite: false }, extra || {}));
    post.mats.bright = mk(`precision highp float; varying vec2 vUv; uniform sampler2D tScene; uniform vec2 uTexel; uniform float uThresh, uKnee;
      void main(){
        vec3 c = texture2D(tScene, vUv + uTexel * vec2(-0.5, -0.5)).rgb + texture2D(tScene, vUv + uTexel * vec2(0.5, -0.5)).rgb
               + texture2D(tScene, vUv + uTexel * vec2(-0.5, 0.5)).rgb + texture2D(tScene, vUv + uTexel * vec2(0.5, 0.5)).rgb;
        c *= 0.25;
        float br = max(c.r, max(c.g, c.b));
        float k = smoothstep(uThresh, uThresh + uKnee, br);
        gl_FragColor = vec4(min(c, vec3(4.0)) * k, 1.0);
      }`, { tScene: { value: null }, uTexel: { value: new T.Vector2() }, uThresh: { value: 0.78 }, uKnee: { value: 0.26 } });
    post.mats.blur = mk(`precision highp float; varying vec2 vUv; uniform sampler2D tSrc; uniform vec2 uDir;
      void main(){
        vec3 c = texture2D(tSrc, vUv).rgb * 0.227027;
        c += (texture2D(tSrc, vUv + uDir * 1.3846).rgb + texture2D(tSrc, vUv - uDir * 1.3846).rgb) * 0.316216;
        c += (texture2D(tSrc, vUv + uDir * 3.2308).rgb + texture2D(tSrc, vUv - uDir * 3.2308).rgb) * 0.070270;
        gl_FragColor = vec4(c, 1.0);
      }`, { tSrc: { value: null }, uDir: { value: new T.Vector2() } });
    post.mats.comp = mk(`precision highp float; varying vec2 vUv;
      uniform sampler2D tScene, tDepth, tBloom; uniform vec2 uRes;
      uniform float uNear, uFar, uFocus, uMaxBlur, uBloom, uAo;
      float linAt(vec2 uv){ float z = texture2D(tDepth, uv).x; return (uNear * uFar) / (uFar - (uFar - uNear) * z); }
      float cocAt(vec2 uv){ float l = linAt(uv); float c = clamp((l - uFocus - 11.0) / 58.0, 0.0, 1.0); return c * c; }
      void main(){
        vec2 px = 1.0 / uRes;
        vec3 col = texture2D(tScene, vUv).rgb;
        float lc = linAt(vUv);
        float coc = cocAt(vUv);
        if (coc > 0.012) {
          float r = uMaxBlur * coc;
          vec3 acc = col; float ws = 1.0;
          for (int i = 0; i < 12; i++) {
            float fi = float(i);
            float a = fi * 2.3999632; float rr = sqrt((fi + 0.5) / 12.0);
            vec2 o = vec2(cos(a), sin(a)) * rr * r * px;
            vec3 s = texture2D(tScene, vUv + o).rgb;
            float cs = cocAt(vUv + o);
            float w = cs > coc * 0.5 ? 1.0 : 0.12;
            acc += s * w; ws += w;
          }
          col = acc / ws;
        }
        float ao = 1.0;
        if (uAo > 0.001 && lc < 130.0) {
          float rad = clamp(9.0 / max(lc, 2.0), 0.0012, 0.010);
          float occ = 0.0;
          for (int i = 0; i < 8; i++) {
            float a = float(i) * 0.785398 + 0.55; float m = (mod(float(i), 2.0) < 0.5) ? 1.0 : 0.55;
            float l = linAt(vUv + vec2(cos(a), sin(a)) * rad * m);
            float d = lc - l;
            occ += clamp(d * 0.55 - 0.15, 0.0, 1.0) * smoothstep(9.0, 2.0, d);
          }
          ao = 1.0 - clamp(occ * 0.125, 0.0, 1.0) * uAo;
        }
        col *= ao;
        col += texture2D(tBloom, vUv).rgb * uBloom;
        gl_FragColor = vec4(col, 1.0);
      }`, { tScene: { value: null }, tDepth: { value: null }, tBloom: { value: null }, uRes: { value: new T.Vector2(4, 4) },
            uNear: { value: 0.25 }, uFar: { value: 6000 }, uFocus: { value: 20 }, uMaxBlur: { value: 2.2 }, uBloom: { value: 0.5 }, uAo: { value: 0.42 } });
    post.mats.fxaa = mk(`precision highp float; varying vec2 vUv; uniform sampler2D tSrc; uniform vec2 uRes;
      float luma(vec3 c){ return dot(c, vec3(0.299, 0.587, 0.114)); }
      vec3 fxaa(sampler2D tex, vec2 uv, vec2 rcp){
        vec3 cM = texture2D(tex, uv).rgb; float lM = luma(cM);
        float lNW = luma(texture2D(tex, uv + vec2(-1.0, -1.0) * rcp).rgb);
        float lNE = luma(texture2D(tex, uv + vec2( 1.0, -1.0) * rcp).rgb);
        float lSW = luma(texture2D(tex, uv + vec2(-1.0,  1.0) * rcp).rgb);
        float lSE = luma(texture2D(tex, uv + vec2( 1.0,  1.0) * rcp).rgb);
        float lMin = min(lM, min(min(lNW, lNE), min(lSW, lSE)));
        float lMax = max(lM, max(max(lNW, lNE), max(lSW, lSE)));
        vec2 dir = vec2(-((lNW + lNE) - (lSW + lSE)), ((lNW + lSW) - (lNE + lSE)));
        float dirReduce = max((lNW + lNE + lSW + lSE) * 0.03125, 0.0078125);
        float rcpDirMin = 1.0 / (min(abs(dir.x), abs(dir.y)) + dirReduce);
        dir = clamp(dir * rcpDirMin, vec2(-8.0), vec2(8.0)) * rcp;
        vec3 rA = 0.5 * (texture2D(tex, uv + dir * (1.0 / 3.0 - 0.5)).rgb + texture2D(tex, uv + dir * (2.0 / 3.0 - 0.5)).rgb);
        vec3 rB = rA * 0.5 + 0.25 * (texture2D(tex, uv + dir * -0.5).rgb + texture2D(tex, uv + dir * 0.5).rgb);
        float lB = luma(rB);
        return (lB < lMin || lB > lMax) ? rA : rB;
      }
      void main(){
        vec2 rcp = 1.0 / uRes;
        vec3 col = fxaa(tSrc, vUv, rcp);
        float l = luma(col);
        // Ghibli-leaning grade: lifted, sunlit warm highlights over clear, gently cool shadows
        col *= mix(vec3(0.975, 1.0, 1.045), vec3(1.055, 1.012, 0.935), smoothstep(0.16, 0.80, clamp(l, 0.0, 1.0)));
        l = luma(col);
        col = mix(vec3(l), col, 1.14);
        vec3 cc = clamp(col, 0.0, 1.0);
        col = mix(col, cc * cc * (3.0 - 2.0 * cc), 0.13);
        vec2 q = vUv - 0.5;
        float vig = smoothstep(0.98, 0.32, length(q * vec2(1.08, 1.18)));
        col *= mix(0.93, 1.0, vig);
        gl_FragColor = vec4(col, 1.0);
      }`, { tSrc: { value: null }, uRes: { value: new T.Vector2(4, 4) } });
    post.quad = new T.Mesh(new T.PlaneGeometry(2, 2), post.mats.bright);
    post.quad.frustumCulled = false; post.scene.add(post.quad);
    post.ok = true;
    post.gl2 = gl2;
    post.resize();
  } catch (err) { post.ok = false; }
}
post.resize = function () {
  if (!post.ok) return;
  const v = new T.Vector2(); renderer.getDrawingBufferSize(v);
  const w = Math.max(4, Math.floor(v.x)), h = Math.max(4, Math.floor(v.y));
  post.W = w; post.H = h;
  post.rt.setSize(w, h); post.rtLDR.setSize(w, h);
  const bw = Math.max(2, Math.floor(w / 2)), bh = Math.max(2, Math.floor(h / 2));
  post.BW = bw; post.BH = bh;
  post.rtB1.setSize(bw, bh); post.rtB2.setSize(bw, bh);
  post.mats.comp.uniforms.uRes.value.set(w, h);
  post.mats.fxaa.uniforms.uRes.value.set(w, h);
  post.mats.comp.uniforms.uMaxBlur.value = 1.9 * (h / 900);
  post.mats.bright.uniforms.uTexel.value.set(1 / w, 1 / h);
};
function pass(mat, target) { post.quad.material = mat; renderer.setRenderTarget(target); renderer.render(post.scene, post.cam); }
function renderPost() {
  if (!post.ok) { renderer.render(scene, camera); return; }
  // 1 — scene into HDR-ish target with depth
  renderer.setRenderTarget(post.rt);
  renderer.render(scene, camera);
  // 2 — bright pass to half-res
  const bm = post.mats.bright; bm.uniforms.tScene.value = post.rt.texture;
  bm.uniforms.uThresh.value = 0.88 - S.night * 0.16; bm.uniforms.uKnee.value = 0.22;
  pass(bm, post.rtB1);
  // 3 — separable blur, two widening iterations
  const bl = post.mats.blur; const bw = post.BW, bh = post.BH;
  bl.uniforms.tSrc.value = post.rtB1.texture; bl.uniforms.uDir.value.set(1 / bw, 0); pass(bl, post.rtB2);
  bl.uniforms.tSrc.value = post.rtB2.texture; bl.uniforms.uDir.value.set(0, 1 / bh); pass(bl, post.rtB1);
  bl.uniforms.tSrc.value = post.rtB1.texture; bl.uniforms.uDir.value.set(2.2 / bw, 0); pass(bl, post.rtB2);
  bl.uniforms.tSrc.value = post.rtB2.texture; bl.uniforms.uDir.value.set(0, 2.2 / bh); pass(bl, post.rtB1);
  // 4 — composite: DOF + contact AO + bloom
  const cm = post.mats.comp;
  cm.uniforms.tScene.value = post.rt.texture; cm.uniforms.tDepth.value = post.rt.depthTexture; cm.uniforms.tBloom.value = post.rtB1.texture;
  cm.uniforms.uNear.value = camera.near; cm.uniforms.uFar.value = camera.far;
  cm.uniforms.uFocus.value = Math.hypot(camera.position.x - cam.tx, camera.position.y - cam.ty, camera.position.z - cam.tz);
  cm.uniforms.uBloom.value = 0.24 + S.night * 0.38 + wx.dark * 0.06;
  cm.uniforms.uAo.value = 0.42;
  pass(cm, post.rtLDR);
  // 5 — FXAA + grade to the screen
  const fm = post.mats.fxaa; fm.uniforms.tSrc.value = post.rtLDR.texture;
  pass(fm, null);
}

// ------------------------------------------------------------------ resize
function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h; camera.updateProjectionMatrix();
  const px = renderer.getPixelRatio() * h * 0.5 / Math.tan(camera.fov * 0.5 * PI / 180);
  for (const p of fxPools) p.mat.uniforms.uPx.value = px;
  if (weatherFx.snowU) weatherFx.snowU.uPx.value = px;
  if (post.ok) post.resize();
}
window.addEventListener('resize', resize);

// ------------------------------------------------------------------ main loop
let lastT = performance.now();
let streamAcc = 0, gullT = 5, creakT = 8, soundAcc = 0;
let frameCount = 0, fpsT = 0;

function frame(now) {
  requestAnimationFrame(frame);
  let dt = Math.min((now - lastT) / 1000, 0.05); lastT = now;
  if (S.paused) dt = 0;
  S.now += dt;
  S._dt = dt;
  const timeFlow = (S.fastTime ? 14 : 1) * (wx.speed || 1);   // T key & the Sky-speed slider both drive day, season and weather pacing
  const wdt = dt * timeFlow;      // world time step (fast-forward aware)
  S.worldTime += dt;
  if (!S.timeLock) S.time = (S.time + wdt / DAY_LEN) % 1;
  S.day += wdt / DAY_LEN;
  const season = Math.floor(S.day / 2) % 4;
  if (season !== S.season) { S.season = season; whisper(`季节流转，已是${SEASONS[season]}。`); }

  updateWeather(dt);
  computeSky();
  updateShip(dt);
  updateCaptain(dt);
  updateLeisure(dt);
  applySky(dt);
  updateCamera(dt);

  // stream islands (throttled unless forced)
  streamAcc -= dt;
  if (S.now < 0.5 || streamAcc <= 0) { streamAcc = 0.5; streamIslands(S.now < 0.5); }
  for (const rec of islands.values()) {
    updateIslandGrow(rec);
    // chest lid spring
    if (rec.chest) {
      const u = rec.chest.userData;
      u.vel += (u.target * 1.85 - u.open) * 90 * dt; u.vel *= Math.exp(-6.5 * dt); u.open += u.vel * dt;
      u.lid.rotation.x = -clamp(u.open, -0.15, 2.3);
      u.heap.visible = u.open > 0.3;
    }
    if (rec.skull) {
      const u = rec.skull.userData;
      const auto = (S.night > 0.55) ? 0.85 : 0.0;
      u.glow = damp(u.glow, Math.max(u.target, u.auto ? auto * 0.75 : 0, u.target), 3, dt);
      u.eyeM.emissiveIntensity = u.glow * (2.0 + Math.sin(S.worldTime * 5) * 0.4);
      u.eyeM.color.setHex(u.glow > 0.05 ? 0xffb347 : 0x141a20);
    }
    if (rec.beam) {
      const n = S.night;
      rec.beam.pivot.rotation.y += dt * 0.8;
      rec.beam.mat.uniforms.uOpacity.value = n * 0.85; rec.beam.lampM.color.setHex(0xbfe8f0).lerp(_c1.set(0xfff0b0), n);
    }
    if (rec.sign) { rec.sign.position.y = -0.15 + Math.sin(S.worldTime * 1.1 + rec.x) * 0.08; rec.sign.rotation.z = 0.14 + Math.sin(S.worldTime * 0.9 + rec.z) * 0.05; }
  }

  // ocean mesh follows ship (snapped to grid so waves stay put in world space)
  const snap = 1500 / 190;
  ocean.position.set(Math.round(ship.x / snap) * snap, 0, Math.round(ship.z / snap) * snap);
  // island uniforms for shallow water
  {
    const arr = oU.uIslands.value; const near = [];
    for (const rec of islands.values()) { const d = Math.hypot(rec.x - ship.x, rec.z - ship.z); if (d < 520) near.push({ d, rec }); }
    near.sort((a, b) => a.d - b.d);
    for (let i = 0; i < 14; i++) {
      if (i < near.length) { const r = near[i].rec; arr[i].set(r.x, r.z, r.r, clamp(r.grow, 0, 1)); }
      else arr[i].set(0, 0, 1, 0);
    }
  }

  // weather fx
  {
    const ru = weatherFx.rainU; const rainAmt = wx.rain * (1 - wx.snow);
    const camX = camera.position.x, camZ = camera.position.z;
    weatherFx.rain.visible = rainAmt > 0.02;
    if (weatherFx.rain.visible) {
      ru.uTime.value = S.worldTime; ru.uAmt.value = rainAmt; ru.uOpacity.value = 0.60 + 0.38 * rainAmt;
      ru.uWind.value.set(windState.x, windState.z); ru.uLen.value = 0.95 + wx.wind * 0.75; ru.uSpeed.value = 26 + wx.wind * 10;
      ru.uCol.value.copy(_c1.set(0xdbe9f6).lerp(_c2.set(0x8fa3bf), S.night));
      ru.uCam.value.set(camX, camZ);
    }
    const snowAmt = wx.rain * wx.snow;
    weatherFx.snow.visible = snowAmt > 0.02;
    if (weatherFx.snow.visible) { weatherFx.snowU.uTime.value = S.worldTime; weatherFx.snowU.uAmt.value = snowAmt; weatherFx.snowU.uCam.value.set(camX, camZ); }
  }

  updateCreatures(dt);
  updateAmbientFx(dt);
  updateCoins(dt);
  for (const p of fxPools) p.update(dt);

  // emissive glint on coins & jellies at night
  POOLS.coins.mesh.material.emissiveIntensity = 0.4 + S.night * 0.5;

  // sound scheduling
  gullT -= dt; if (gullT <= 0) { gullT = 5 + Math.random() * 9; if (S.phase === 'play' && wx.rain < 0.6 && S.isDay) Sound.gull(); }
  creakT -= dt; if (creakT <= 0) { creakT = 6 + Math.random() * 8; if (S.phase === 'play' && ship.speed > 1) Sound.creak(); }
  soundAcc -= dt; if (soundAcc <= 0) { soundAcc = 0.25; Sound.tick(); }

  // held press: dwell on open water keeps pulsing rings, heavier with pressure and time
  if (press.active && dragging && dragMoved < 8 && S.phase === 'play') {
    const held = S.now - press.t0;
    if (held > 0.26) {
      press.acc += dt;
      if (press.acc > 0.2) { press.acc = 0; press.longFired = true; handlePress(press.x, press.y, press.power * (0.8 + Math.min(held, 1.2) * 0.7)); }
    }
  }
  updateHud(dt);
  renderPost();
  frameCount++; fpsT += dt;
  if (fpsT > 1) { S.fps = frameCount / fpsT; frameCount = 0; fpsT = 0; }
}

// ------------------------------------------------------------------ boot
function boot() {
  initPost();
  resize();
  initWorld();
  // initial state
  shipRig.born = S.now;
  ship.targetSpeed = 0; ship.speed = 0;
  computeSky(); applySky(1);
  streamIslands(true);
  // place camera roughly for a first frame
  cam.tx = ship.x; cam.ty = 3.4; cam.tz = ship.z; cam.dist = 40; cam.pitch = 0.62; cam.yawOff = -0.62; cam.yaw = ship.heading + PI - 0.62;
  setCapState('lookout');
  elHud.classList.add('off');
  requestAnimationFrame((t) => { lastT = t; frame(t); });
  setTimeout(() => elLoading.classList.add('gone'), 250);
  setTimeout(() => { elLoading.style.display = 'none'; }, 1200);
  if (REDUCED) { camGoal.yawOff = 0.45; camGoal.pitch = 0.27; camGoal.dist = 33; }
}

// debug hooks (used for testing; harmless in production)
window.__gw = {
  S, wx, ship, cam, camGoal, islands, oU, ocean, skyU, camRig: cam, pointU: skyU, post, camera, renderer, creatureRig, fishRig,
  drive, play, leisure, capRig, capState, shipRig,
  setTime: (t) => { S.time = t; },
  setWeather: (n) => setWeather(n, true),
  setWeatherSmooth: (n) => { wx.auto = false; setWeather(n); syncSkyUI(); },
  setSpeed: (v) => { wx.speed = v; if (elSpd) { elSpd.value = v; elSpdVal.textContent = fmtSpeed(v); } },
  setShipSpeed: (v) => { S.shipSpeed = clamp(v, 0, 6); ship.targetSpeed = S.shipSpeed; syncShipUI(); },
  setFly: (on) => { S.fly = !!on; syncShipUI(); },
  setTimeLock: (on) => { S.timeLock = !!on; lastTodUi = ''; syncTodUI(); },
  skyNow, start: () => startSail(), horn: () => hornAndWave(), keys, Sound,
  helm: { brake: brakeShip, fish: startFishing, net: startNet, haul: haulNet, reel: reelFish, land: toggleLand, leave: leaveShore, tea: startTea, grill: startGrill },
  teleport: (x, z, heading) => { ship.x = x; ship.z = z; if (heading !== undefined) ship.heading = heading; cam.tx = x; cam.tz = z; },
};

boot();
})();