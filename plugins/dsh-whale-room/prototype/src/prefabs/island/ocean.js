/**
 * 晴海无人小岛 · 海面（B″ 低多边形碎面海）
 *
 * 两层：
 *   1. 远海大平面（480×480，平滑顶点色）：负责地平线与远处青蓝渐变
 *   2. 近景碎面层（覆盖浅海 + 泻湖外海）：非索引三角面 + 逐面顶点色，
 *      薄荷 / 青绿 / 浅蓝 / 浪花色块交错，形成概念图那种低多边形海面
 * 另加：水面光带、阳光碎光、沿岸浪花圈。
 */

import * as THREE from 'three';
import { part, rnd, clamp } from '../kit.js';
import { ISLAND, POOL, islandDist, poolDist, heightAt } from './terrain.js';
import { islandWind } from './wind.js';

const SIZE = 480;
const SEG = 96;

/* 近景碎面层覆盖范围与网格步长（步长越小碎面越密） */
const NEAR = { minX: -28, maxX: 48, minZ: -32, maxZ: 50, step: 0.92 };

/** 沿岛体超椭圆轮廓的环形面片（r0、r1 为归一化距离；缩放后贴合岸线，含岛体 shear） */
function islandRingGeo(r0, r1, segs = 192) {
  const pos = [];
  const idx = [];
  const e = 2 / ISLAND.n;
  const k = (ISLAND.rx / ISLAND.rz) * (ISLAND.shear ?? 0);
  for (let i = 0; i <= segs; i++) {
    const th = (i / segs) * Math.PI * 2;
    const c = Math.cos(th);
    const s = Math.sin(th);
    const ux = Math.sign(c) * Math.pow(Math.abs(c), e);
    const uz = Math.sign(s) * Math.pow(Math.abs(s), e) + ux * k;
    pos.push(ux * r0, 0, uz * r0, ux * r1, 0, uz * r1);
    if (i < segs) {
      const a = i * 2;
      idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  return g;
}

const cShallow = new THREE.Color(0xcdf6ee);
const cMid = new THREE.Color(0x63c9c1);
const cDeep = new THREE.Color(0x329eb1);
const cFar = new THREE.Color(0x347c9c);

/** 远海平滑底色（两层共用，保证边界处颜色一致） */
function farColor(x, z, out) {
  const r = islandDist(x, z);
  if (r < 1.05) out.copy(cShallow);
  else if (r < 1.32) out.copy(cShallow).lerp(cMid, (r - 1.05) / 0.27);
  else if (r < 2.0) out.copy(cMid).lerp(cDeep, (r - 1.32) / 0.68);
  else if (r < 3.6) out.copy(cDeep).lerp(cFar, (r - 2.0) / 1.6);
  else out.copy(cFar);
  return out;
}

/** 碎面色板：由浅到深（离岸水深越大越靠后） */
const FACET_PALETTE = [0xf0fbf6, 0xbff2e4, 0x86e6db, 0x54d6d4, 0x35bfd0, 0x279fc6].map((h) => new THREE.Color(h));
const C_LAGOON = new THREE.Color(0x5bc4bb);
const C_LAGOON_LIGHT = new THREE.Color(0xcdf5ec);
const C_FOAM = new THREE.Color(0xf6fdfb);

function hash2(x, y) {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
}

/* ------------------------------------------------------------ 近景碎面层 */

function createNearLayer() {
  const { minX, maxX, minZ, maxZ, step } = NEAR;
  const nx = Math.round((maxX - minX) / step);
  const nz = Math.round((maxZ - minZ) / step);
  // 顶点网格：每个顶点带一点随机水平抖动，避免整整齐齐的棋盘感
  const vx = [];
  const vz = [];
  for (let j = 0; j <= nz; j++) {
    for (let i = 0; i <= nx; i++) {
      const jx = (hash2(i, j) - 0.5) * step * 0.62;
      const jz = (hash2(i + 53, j + 17) - 0.5) * step * 0.62;
      vx.push(minX + i * step + (i > 0 && i < nx ? jx : 0));
      vz.push(minZ + j * step + (j > 0 && j < nz ? jz : 0));
    }
  }
  const idx = (i, j) => j * (nx + 1) + i;

  const tris = [];
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const a = idx(i, j);
      const b = idx(i + 1, j);
      const c = idx(i, j + 1);
      const d = idx(i + 1, j + 1);
      // 每格随机挑一条对角线，碎面朝向更自然
      if (hash2(i * 3.1, j * 7.7) > 0.5) tris.push(a, b, d, a, d, c);
      else tris.push(a, b, c, b, d, c);
    }
  }

  const count = tris.length;
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const tmp = new THREE.Color();
  for (let t = 0; t < tris.length; t += 3) {
    const ia = tris[t];
    const ib = tris[t + 1];
    const ic = tris[t + 2];
    const cx = (vx[ia] + vx[ib] + vx[ic]) / 3;
    const cz = (vz[ia] + vz[ib] + vz[ic]) / 3;

    // 面片颜色
    const d = islandDist(cx, cz);
    const pd = poolDist(cx, cz);
    const r = hash2(cx * 1.7, cz * 2.3);
    if (d < 0.93) {
      // 岛体下方（被沙盖住）——随便给个浅色
      tmp.copy(cShallow);
    } else if (pd < 1.05 && d < 1.0) {
      // 泻湖内部：浅薄荷 + 浅色碎面
      tmp.copy(C_LAGOON).lerp(C_LAGOON_LIGHT, r > 0.55 ? 0.35 + (r - 0.55) * 0.9 : 0);
      if (pd > 0.8 && r > 0.5) tmp.lerp(C_FOAM, 0.6); // 泻湖岸边白沫
    } else {
      // 低多边形碎面配色：离岸距离给出由浅到深的底色，再叠加大尺度波纹 + 随机面片
      const df = clamp((d - 0.93) / 1.75, 0, 1);
      const wobble =
        0.5 +
        0.5 * Math.sin(cx * 0.31 + cz * 0.44 + Math.sin(cx * 0.17 + cz * 0.09) * 1.6) * Math.cos(cz * 0.39 - cx * 0.12);
      const idx = clamp(1.1 + df * 3.0 + (wobble - 0.5) * 2.0 + (r - 0.5) * 1.15, 0, 5);
      const i0 = Math.floor(idx);
      const i1 = Math.min(5, i0 + 1);
      tmp.copy(FACET_PALETTE[i0]).lerp(FACET_PALETTE[i1], idx - i0);
      // 近岸浅水更亮更白
      if (df < 0.14) tmp.copy(C_FOAM);
      else if (df < 0.26) tmp.lerp(FACET_PALETTE[0], (0.26 - df) / 0.12);
      // 白浪花 / 亮面 / 暗面点缀
      if (r > 0.93 && df > 0.1) tmp.lerp(C_FOAM, 0.8);
      else if (r > 0.84 && df > 0.22) tmp.lerp(FACET_PALETTE[1], 0.55);
      else if (r < 0.08 && df > 0.2) tmp.multiplyScalar(0.92);
    }
    // 逐面轻微明暗抖动
    const jit = 0.95 + hash2(cx * 5.1 + 3, cz * 4.3 + 7) * 0.1;
    colors[t * 3] = colors[t * 3 + 3] = colors[t * 3 + 6] = tmp.r * jit;
    colors[t * 3 + 1] = colors[t * 3 + 4] = colors[t * 3 + 7] = tmp.g * jit;
    colors[t * 3 + 2] = colors[t * 3 + 5] = colors[t * 3 + 8] = tmp.b * jit;

    // 顶点位置（y 交给动画逐帧算，这里先给 0）
    for (let k = 0; k < 3; k++) {
      const vi = tris[t + k];
      positions[(t + k) * 3] = vx[vi];
      positions[(t + k) * 3 + 2] = vz[vi];
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  return geo;
}

/* ------------------------------------------------------------ 主入口 */

export function createOcean(kit) {
  const g = new THREE.Group();
  const { cx, cz, rx, rz, waterY } = ISLAND;

  /* ---------- 远海大平面（平滑底色） ---------- */
  const geo = new THREE.PlaneGeometry(SIZE, SIZE, SEG, SEG);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  const base = Float32Array.from(pos.array);
  const colors = new Float32Array(pos.count * 3);
  const tmp = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const x = base[i * 3];
    const z = base[i * 3 + 2];
    farColor(x, z, tmp);
    const r = islandDist(x, z);
    const band = Math.sin(x * 0.42 + z * 0.24 + r * 2.4) * 0.5 + Math.sin(x * 0.17 - z * 0.3) * 0.5;
    tmp.multiplyScalar(1 + band * 0.04);
    colors[i * 3] = tmp.r;
    colors[i * 3 + 1] = tmp.g;
    colors[i * 3 + 2] = tmp.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const ocean = new THREE.Mesh(geo, kit.mat(0xffffff, { vertexColors: true, roughness: 0.22, metalness: 0.1 }));
  ocean.position.set(0, waterY, 0);
  ocean.userData.noCast = true;
  g.add(ocean);

  /* ---------- 天际线外延层：把海面推到相机远裁面，地平线落在真实无穷远处 ---------- */
  const skirt = new THREE.Mesh(
    new THREE.PlaneGeometry(2400, 2400).rotateX(-Math.PI / 2),
    kit.mat(cFar, { roughness: 0.22, metalness: 0.1, fog: true }),
  );
  skirt.position.set(0, waterY - 0.03, 0);
  skirt.userData.noCast = true;
  g.add(skirt);

  /* ---------- 近景碎面层（低多边形三角面） ---------- */
  const nearGeo = createNearLayer();
  const nearPos = nearGeo.attributes.position;
  const nearBase = Float32Array.from(nearPos.array);
  const nearMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.34,
    metalness: 0.04,
    flatShading: true,
  });
  const near = new THREE.Mesh(nearGeo, nearMat);
  near.position.set(0, waterY + 0.02, 0);
  near.userData.noCast = true;
  near.receiveShadow = false;
  g.add(near);

  /* ---------- 水面光带（宽而淡的斜向反光，两端渐隐） ---------- */
  const streakTex = (() => {
    const cv = document.createElement('canvas');
    cv.width = 128;
    cv.height = 16;
    const ctx = cv.getContext('2d');
    const hg = ctx.createLinearGradient(0, 0, 128, 0);
    hg.addColorStop(0, 'rgba(255,255,255,0)');
    hg.addColorStop(0.28, 'rgba(255,255,255,0.9)');
    hg.addColorStop(0.72, 'rgba(255,255,255,0.9)');
    hg.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = hg;
    ctx.fillRect(0, 0, 128, 16);
    const vg = ctx.createLinearGradient(0, 0, 0, 16);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(0.38, 'rgba(0,0,0,1)');
    vg.addColorStop(0.62, 'rgba(0,0,0,1)');
    vg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.globalCompositeOperation = 'destination-in';
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, 128, 16);
    return new THREE.CanvasTexture(cv);
  })();
  const streaks = [];
  const streakMat = new THREE.MeshBasicMaterial({
    map: streakTex,
    transparent: true,
    opacity: 0.16,
    depthWrite: false,
    fog: true,
  });
  const streakSpots = [
    [-4, -8, 16, 2.0], [22, -14, 20, 2.4], [10, -24, 16, 1.8], [-16, -20, 18, 2.2], [34, -32, 22, 2.6],
  ];
  for (let i = 0; i < streakSpots.length; i++) {
    const [x, z, w, h] = streakSpots[i];
    const gl = new THREE.PlaneGeometry(w, h);
    gl.rotateX(-Math.PI / 2);
    const m = part(g, gl, streakMat, [x, waterY + 0.075 + i * 0.002, z], [0, -0.5 + rnd() * 0.2, 0]);
    m.userData.phase = i * 1.3;
    m.userData.noCast = true;
    m.userData.noReceive = true;
    m.renderOrder = 3;
    streaks.push(m);
  }

  /* ---------- 阳光碎光 ---------- */
  const glints = [];
  const glintMat = kit.hdr(0xffffff, 1.7, { transparent: true, opacity: 0.8 });
  let guard = 0;
  while (glints.length < 26 && guard < 500) {
    guard++;
    const x = -30 + rnd() * 80;
    const z = -46 + rnd() * 42;
    if (islandDist(x, z) < 1.12) continue;
    const gl = part(g, new THREE.SphereGeometry(0.06, 5, 4), glintMat, [x, waterY + 0.085, z]);
    gl.userData.phase = glints.length * 1.37;
    gl.userData.noCast = true;
    gl.userData.noReceive = true;
    glints.push(gl);
  }

  /* ---------- 沿岸浪花圈（沿超椭圆岸线的环，收细、变淡） ---------- */
  const ringGeo = islandRingGeo(1.0, 1.02);
  const foams = [];
  for (let i = 0; i < 3; i++) {
    const mat = kit.flat(0xffffff, { transparent: true, opacity: 0.35, depthWrite: false });
    const ring = new THREE.Mesh(ringGeo, mat);
    ring.position.set(cx, waterY + 0.1 + i * 0.002, cz);
    ring.userData.offset = i / 3;
    ring.userData.noCast = true;
    ring.userData.noReceive = true;
    ring.renderOrder = 4;
    foams.push(ring);
    g.add(ring);
  }
  const shoreGeo = islandRingGeo(1.0, 1.034);
  const shoreFoam = new THREE.Mesh(
    shoreGeo,
    kit.flat(0xffffff, { transparent: true, opacity: 0.55, depthWrite: false }),
  );
  shoreFoam.position.set(cx, waterY + 0.105, cz);
  shoreFoam.scale.set(rx * 1.02, 1, rz * 1.02);
  shoreFoam.userData.noCast = true;
  shoreFoam.userData.noReceive = true;
  shoreFoam.renderOrder = 5;
  g.add(shoreFoam);

  /* ---------- 动画 ---------- */
  const arr = pos.array;
  const nearArr = nearPos.array;
  const waveY = (x, z, t) => {
    const rf = clamp((islandDist(x, z) - 1.0) / 0.4, 0, 1);
    const amp = 0.014 + rf * 0.03;
    return amp * (Math.sin(x * 0.42 + t * 0.8) + Math.sin(z * 0.36 + t * 0.62) + 0.5 * Math.sin((x + z) * 0.23 + t * 0.45));
  };
  // Both water meshes share world-space wave phase and the same horizon haze.
  const clock = { value: 0 }, sparkle = { value: 1 };
  for (const mesh of [near, ocean, skirt]) {
    mesh.material.onBeforeCompile = shader => {
      shader.uniforms.seaTime = clock;
      shader.uniforms.seaLight = sparkle;
      shader.vertexShader = 'varying vec3 seaPos;\n' + shader.vertexShader.replace(
        '#include <project_vertex>', '#include <project_vertex>\nseaPos = (modelMatrix * vec4(transformed, 1.)).xyz;');
      shader.fragmentShader = 'varying vec3 seaPos; uniform float seaTime, seaLight;\n' +
        shader.fragmentShader.replace('#include <opaque_fragment>', `
          vec3 eye = cameraPosition - seaPos;
          float rangeXZ = length(eye.xz);
          vec2 p = seaPos.xz;
          float wave = sin(dot(p,vec2(2.1,8.7)) + seaTime*1.13 + sin(p.x*1.4))
                     + sin(dot(p,vec2(-1.3,14.1)) - seaTime*1.62 + sin(p.y*3.));
          float fade = 1. - smoothstep(12.,48.,rangeXZ);
          float slope = 1. - clamp(normalize(eye).y,0.,1.);
          float ridge = smoothstep(1.63,2.,wave) * fade;
          outgoingLight *= 1. + .048 * wave * fade;
          outgoingLight += seaLight * (vec3(.13,.22,.25) * pow(slope,5.) +
                            vec3(1.,.94,.76) * ridge * (.16 + .95 * pow(slope,3.)));
          #include <opaque_fragment>`);
    };
  }
  const animate = (t) => {
    clock.value = t;
    // v0.12：涌浪有一阵一阵的强弱变化（像远处涌来的长浪），不是恒定振幅
    // v0.13：叠加共享风场与天气 waves —— 起风 / 暴雨时浪更高更碎，无风晴天更平缓
    const swell = 1 + Math.sin(t * 0.17) * 0.2 + Math.sin(t * 0.061 + 1.4) * 0.1;
    const w = islandWind.sample(t);
    const waveMul = clamp(0.55 + wx.waves * 0.32 + w.speed * 0.25, 0.5, 2.15);
    const chop = clamp((waveMul - 0.95) * 0.9, 0, 1.1);
    const ampAll = swell * waveMul;
    for (let i = 0; i < arr.length; i += 3) {
      const x = base[i];
      const z = base[i + 2];
      const r = islandDist(x, z);
      const k = clamp((r - 1.03) / 0.4, 0, 1);
      const amp = (0.012 + k * 0.085) * ampAll;
      arr[i + 1] =
        amp *
        (Math.sin(x * 0.33 + t * 0.8) +
          Math.sin(z * 0.27 + t * 0.6) +
          0.45 * Math.sin((x + z) * 0.17 + t * 0.42) +
          chop * 0.3 * Math.sin(x * 0.71 + z * 0.53 + t * 1.25));
    }
    pos.needsUpdate = true;

    // 近景碎面：三角面作为一个整体上下起伏，保持低多边形硬边
    for (let i = 0; i < nearArr.length; i += 3) {
      nearArr[i + 1] = waveY(nearBase[i], nearBase[i + 2], t) * ampAll * (1 + chop * 0.18 * Math.sin(nearBase[i] * 0.6 + nearBase[i + 2] * 0.5 + t * 1.3));
    }
    nearPos.needsUpdate = true;

    for (let i = 0; i < glints.length; i++) {
      const gl = glints[i];
      const s = (0.35 + Math.max(0, Math.sin(t * 1.9 + gl.userData.phase)) * 1.55) * (0.85 + waveMul * 0.15);
      gl.scale.setScalar(s);
    }
    const foamK = 1 + Math.max(0, wx.waves - 0.95) * 0.55;
    for (let i = 0; i < foams.length; i++) {
      const ring = foams[i];
      const q = (t * (0.1 + chop * 0.05) + ring.userData.offset) % 1;
      const s = 1.025 + q * (0.07 + chop * 0.03);
      ring.scale.set(rx * s, 1, rz * s);
      ring.material.opacity = Math.min(0.75, (1 - q) * 0.35 * foamK);
    }
    shoreFoam.material.opacity = Math.min(0.85, (0.42 + Math.sin(t * (1.1 + chop * 0.8)) * (0.12 + chop * 0.05)) * foamK);
    const sf = 1.02 + Math.sin(t * (1.1 + chop * 0.7)) * (0.003 + chop * 0.002);
    shoreFoam.scale.set(rx * sf, 1, rz * sf);
    for (let i = 0; i < streaks.length; i++) {
      streaks[i].position.x += Math.sin(t * 0.11 + streaks[i].userData.phase) * 0.003;
      streaks[i].position.z += Math.cos(t * 0.09 + streaks[i].userData.phase) * 0.002;
    }
    const flash = clamp(wx.flash ?? 0, 0, 1);
    streakMat.opacity = Math.max(0.04, (0.2 - night * 0.11) * (1 - clamp(wx.gray ?? 0, 0, 1) * 0.5) + Math.sin(t * 0.5) * 0.04 + flash * 0.25);
  };

  let night = 0;
  let wx = { waves: 0.98, wind: 0.56, gray: 0.04, rain: 0, dark: 0, flash: 0 };
  const applyTint = () => {
    const dark = clamp(wx.dark ?? 0, 0, 1);
    const gray = clamp(wx.gray ?? 0, 0, 1);
    sparkle.value = (1 - night * .94) * (1 - gray * .8);
    const flash = clamp(wx.flash ?? 0, 0, 1);
    const storm = 1 - dark * 0.3 + flash * 0.12;
    const k = (1 - night * 0.42) * storm;
    ocean.material.color.setRGB(k * (1 - gray * 0.1), k + night * 0.02, k + night * 0.12 + gray * 0.025);
    nearMat.color.setRGB(k * (1 - gray * 0.08), k + night * 0.04, k + night * 0.15 + gray * 0.025);
    glintMat.color.setRGB(1 + night * 0.3, 1 + night * 0.2, 1 + night * 0.05).multiplyScalar((1.5 + night * 0.45) * (1 - gray * 0.35 + flash * 0.5));
    streakMat.opacity = Math.max(0.04, (0.2 - night * 0.11) * (1 - gray * 0.5));
    // 夜里把水痕压暗成蓝灰月光色，避免亮白横条太扎眼
    streakMat.color.setRGB(1 - night * 0.5, 1 - night * 0.42, 1 - night * 0.25);
  };
  const setTime = (state = {}) => {
    night = clamp(state.night ?? 0, 0, 1);
    applyTint();
  };
  const setWeather = (next) => {
    if (!next) return;
    wx = next;
    applyTint();
  };

  return { group: g, animate, setTime, setWeather };
}