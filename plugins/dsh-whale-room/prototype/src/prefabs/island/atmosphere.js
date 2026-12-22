/**
 * 晴海小岛大气层：白天全景天穹 / 夜晚银河星空 / 月亮与海面月光 / 萤火虫 / 太阳柔光。
 *
 * 与主渲染器的时间系统解耦：只接收 `{ night, palette }`，在 0..1 之间平滑切换。
 */

import * as THREE from 'three';
import { clamp } from '../kit.js';
import { makeSky, makeSkyPanorama } from '../room.js';
import { ISLAND } from './terrain.js';

/* ------------------------------------------------------------ 确定性随机（不干扰全局场景随机序列） */

function makeRand(seed = 20261221) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/* ------------------------------------------------------------ 贴图 */

function makeStarTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.25, 'rgba(235,245,255,0.85)');
  g.addColorStop(0.6, 'rgba(180,210,255,0.25)');
  g.addColorStop(1, 'rgba(120,160,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeGlowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d');
  const grad = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, 'rgba(255,250,232,1)');
  grad.addColorStop(0.25, 'rgba(255,246,215,0.6)');
  grad.addColorStop(0.6, 'rgba(255,240,200,0.2)');
  grad.addColorStop(1, 'rgba(255,236,190,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeMoonTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const ctx = c.getContext('2d');
  // 外圈柔光
  const halo = ctx.createRadialGradient(128, 128, 20, 128, 128, 126);
  halo.addColorStop(0, 'rgba(235,244,255,0.62)');
  halo.addColorStop(0.35, 'rgba(180,208,255,0.26)');
  halo.addColorStop(1, 'rgba(120,160,255,0)');
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, 256, 256);
  // 月盘
  const disc = ctx.createRadialGradient(112, 110, 6, 128, 128, 54);
  disc.addColorStop(0, '#fffdf3');
  disc.addColorStop(0.7, '#f6efd9');
  disc.addColorStop(1, '#dfe4ee');
  ctx.beginPath();
  ctx.arc(128, 128, 50, 0, Math.PI * 2);
  ctx.fillStyle = disc;
  ctx.fill();
  // 月海淡淡纹理
  ctx.globalCompositeOperation = 'source-atop';
  ctx.fillStyle = 'rgba(170,185,205,0.2)';
  for (const [x, y, r] of [[112, 112, 13], [141, 118, 10], [124, 146, 15], [148, 143, 8], [105, 134, 7]]) {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeMoonlightTexture() {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 512;
  const ctx = c.getContext('2d');
  // 纵向长条月光倒影：靠近远处亮而窄，靠近镜头渐宽渐淡
  for (let i = 0; i < 26; i++) {
    const y = (i / 26) * 512;
    const taper = 0.32 + Math.sin((i / 26) * Math.PI) * 0.55;
    const alpha = (0.05 + 0.16 * (1 - i / 26)) * (0.6 + 0.4 * Math.sin(i * 1.7));
    const w = 128 * taper * 0.8;
    const grad = ctx.createLinearGradient(64 - w / 2, 0, 64 + w / 2, 0);
    grad.addColorStop(0, 'rgba(200,222,255,0)');
    grad.addColorStop(0.5, `rgba(216,233,255,${alpha})`);
    grad.addColorStop(1, 'rgba(200,222,255,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(64 - w / 2, y, w, 22 + (i % 3) * 6);
  }
  const vg = ctx.createLinearGradient(0, 0, 0, 512);
  vg.addColorStop(0, 'rgba(0,0,0,0)');
  vg.addColorStop(0.32, 'rgba(0,0,0,1)');
  vg.addColorStop(0.8, 'rgba(0,0,0,0.8)');
  vg.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.globalCompositeOperation = 'destination-in';
  ctx.fillStyle = vg;
  ctx.fillRect(0, 0, 128, 512);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/* ------------------------------------------------------------ 夜晚天空全景（银河 + 星座 + 星星） */

function makeNightSkyTexture() {
  const W = 2048;
  const H = 1024;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d');
  const r = makeRand(986317);

  // 夜空渐变：底部地平线偏蓝紫微暖，高处深靛蓝
  const grad = ctx.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, '#020514');
  grad.addColorStop(0.3, '#06102b');
  grad.addColorStop(0.58, '#0c1d45');
  grad.addColorStop(0.82, '#19325f');
  grad.addColorStop(0.94, '#2c456f');
  grad.addColorStop(1, '#3a4e6e');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  // 银河：斜跨天空的宽星带（柔和云雾 + 密集星点）
  ctx.save();
  ctx.translate(W * 0.5, H * 0.44);
  ctx.rotate(-0.32);
  for (let i = 0; i < 70; i++) {
    const x = (r() - 0.5) * W * 1.2;
    const y = Math.sin(i * 0.35) * 42 + (r() - 0.5) * 100;
    const rad = 80 + r() * 190;
    const g = ctx.createRadialGradient(x, y, 0, x, y, rad);
    const alpha = 0.035 + r() * 0.075;
    g.addColorStop(0, `rgba(170,196,255,${alpha})`);
    g.addColorStop(0.45, `rgba(120,150,235,${alpha * 0.55})`);
    g.addColorStop(1, 'rgba(60,90,180,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, rad, 0, Math.PI * 2);
    ctx.fill();
  }
  // 银河核心的暖色尘埃带
  for (let i = 0; i < 26; i++) {
    const x = (r() - 0.5) * W * 1.05;
    const y = Math.sin(i * 0.5) * 46 + (r() - 0.5) * 34;
    const rad = 40 + r() * 90;
    const g = ctx.createRadialGradient(x, y, 0, x, y, rad);
    g.addColorStop(0, `rgba(255,226,196,${0.025 + r() * 0.04})`);
    g.addColorStop(1, 'rgba(255,200,170,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, rad, 0, Math.PI * 2);
    ctx.fill();
  }
  // 银河暗尘裂缝
  ctx.globalCompositeOperation = 'source-over';
  for (let i = 0; i < 16; i++) {
    const x = (r() - 0.5) * W;
    const y = (r() - 0.5) * 80;
    const rad = 30 + r() * 70;
    const g = ctx.createRadialGradient(x, y, 0, x, y, rad);
    g.addColorStop(0, 'rgba(5,10,30,0.26)');
    g.addColorStop(1, 'rgba(5,10,30,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, rad, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  // 满天星星
  for (let i = 0; i < 1300; i++) {
    const x = r() * W;
    const y = Math.pow(r(), 0.82) * H * 0.96;
    const s = r();
    const rad = s > 0.985 ? 2.6 + r() * 1.7 : s > 0.9 ? 1.5 + r() * 0.9 : 0.55 + r() * 0.8;
    const tint = s > 0.92 ? ['#fff5e6', '#e8f1ff', '#cfe0ff'][Math.floor(r() * 3)] : '#ffffff';
    ctx.globalAlpha = 0.35 + r() * 0.65;
    ctx.fillStyle = tint;
    ctx.beginPath();
    ctx.arc(x, y, rad, 0, Math.PI * 2);
    ctx.fill();
  }
  // 银河带里的细碎星尘
  ctx.save();
  ctx.translate(W * 0.5, H * 0.44);
  ctx.rotate(-0.32);
  for (let i = 0; i < 900; i++) {
    const x = (r() - 0.5) * W * 1.15;
    const y = Math.sin(r() * 20) * 55 + (r() - 0.5) * 150;
    ctx.globalAlpha = 0.25 + r() * 0.55;
    ctx.fillStyle = r() > 0.75 ? '#dbe8ff' : '#ffffff';
    ctx.beginPath();
    ctx.arc(x, y, 0.5 + r() * 0.9, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
  ctx.globalAlpha = 1;

  // 星座：北斗七星 / 仙后座 / 猎户座（淡淡连线，节点更亮）
  const drawConstellation = (pts, lines, alpha = 0.52) => {
    ctx.save();
    ctx.strokeStyle = `rgba(180,208,255,${alpha})`;
    ctx.lineWidth = 1.5;
    for (const [a, b] of lines) {
      ctx.beginPath();
      ctx.moveTo(pts[a][0], pts[a][1]);
      ctx.lineTo(pts[b][0], pts[b][1]);
      ctx.stroke();
    }
    for (const [x, y] of pts) {
      const g = ctx.createRadialGradient(x, y, 0, x, y, 9);
      g.addColorStop(0, 'rgba(255,255,255,1)');
      g.addColorStop(0.35, 'rgba(200,225,255,0.7)');
      g.addColorStop(1, 'rgba(150,190,255,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(x, y, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  };
  // 北斗七星（左侧偏中）
  drawConstellation(
    [[260, 650], [350, 690], [450, 650], [540, 670], [650, 620], [700, 520], [800, 500]],
    [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 6]],
  );
  // 仙后座（中右上方）
  drawConstellation(
    [[1320, 300], [1400, 380], [1470, 290], [1560, 370], [1640, 280]],
    [[0, 1], [1, 2], [2, 3], [3, 4]],
    0.46,
  );
  // 猎户座（右侧偏中下，腰带三颗亮星）
  drawConstellation(
    [[1760, 600], [1780, 690], [1790, 755], [1850, 770], [1920, 755], [1810, 860], [1890, 880]],
    [[0, 1], [1, 2], [2, 3], [3, 4], [1, 5], [4, 6], [5, 6]],
    0.46,
  );
  // 小星座：海豚座风格的小菱形
  drawConstellation(
    [[1020, 520], [1080, 480], [1140, 520], [1080, 560]],
    [[0, 1], [1, 2], [2, 3], [3, 0]],
    0.34,
  );

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  return tex;
}

function makeNightSkyMesh(texture, radius = 86, band = 0.24, base = 0.48) {
  const geo = new THREE.SphereGeometry(radius, 48, 24);
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    uv.setY(i, Math.min(1, Math.max(0, (uv.getY(i) - base) / band)));
  }
  uv.needsUpdate = true;
  const mat = new THREE.MeshBasicMaterial({
    map: texture,
    side: THREE.BackSide,
    fog: false,
    depthWrite: false,
    transparent: true,
    opacity: 0,
    toneMapped: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = -9;
  mesh.userData.noCast = true;
  mesh.userData.noReceive = true;
  return mesh;
}

/* ------------------------------------------------------------ 萤火虫 */

function makeFireflies(kit) {
  const group = new THREE.Group();
  const r = makeRand(44119);
  const spots = [
    [6.0, 19.6, 2.6, 2.4, 14],
    [8.8, 21.2, 2.2, 2.0, 8],
    [13.6, 19.9, 2.4, 2.2, 12],
    [14.6, 18.4, 2.0, 1.8, 8],
  ];
  const spriteTex = makeStarTexture();
  const clusters = [];
  for (const [cx, , cz, spread, count] of spots) {
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      positions[i * 3] = cx + (r() - 0.5) * spread * 2;
      positions[i * 3 + 2] = cz + (r() - 0.5) * spread * 2;
      positions[i * 3 + 1] = 0.35 + r() * 2.1;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.PointsMaterial({
      color: 0xd6ff8e,
      size: 0.22,
      map: spriteTex,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      sizeAttenuation: true,
      toneMapped: false,
      fog: false,
    });
    const pts = new THREE.Points(geo, mat);
    pts.userData.phase = r() * 6;
    pts.userData.baseX = cx;
    pts.userData.baseZ = cz;
    pts.visible = false;
    group.add(pts);
    clusters.push(pts);
  }
  return { group, clusters };
}

/* ------------------------------------------------------------ 主入口 */

export function createAtmosphere(kit, { skyTexture = null } = {}) {
  const g = new THREE.Group();

  /* ---------- 白天：全景天空（失败回退渐变天穹） ---------- */
  let daySky;
  if (skyTexture) {
    // 半径取 760：天空球必须大于海面可见范围，否则它会挡住远处海面，地平线被压低到 249px（v6 为 212px）。
    // band/base 按「相机偏离球心 12.5」把旧半径 88 的观感换算回来，天空云层观感保持不变。
    daySky = makeSkyPanorama(skyTexture, 760, 0.15, 0.4895);
    daySky.material.transparent = true;
    daySky.material.opacity = 1;
  } else {
    daySky = makeSky([
      [0, '#3c8ad6'], [0.34, '#5da7e3'], [0.42, '#8ec9ee'], [0.455, '#aedbf3'], [0.475, '#d0e9f7'],
      [0.487, '#f0f7f4'], [0.494, '#fdf6e4'], [0.50, '#fbf1dc'], [0.56, '#f8eed8'], [1, '#efe3cd'],
    ]);
    daySky.material.transparent = true;
    daySky.material.opacity = 1;
  }
  g.add(daySky);

  /* ---------- 太阳柔光 ---------- */
  const sunHalo = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: makeGlowTexture(),
      transparent: true,
      opacity: skyTexture ? 0.16 : 0.34,
      depthWrite: false,
      fog: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    }),
  );
  sunHalo.position.set(-72, 30, -84);
  sunHalo.scale.set(48, 48, 1);
  g.add(sunHalo);

  /* ---------- 夜晚：银河星空 / 月亮 / 海面月光 ---------- */
  const nightSky = makeNightSkyMesh(makeNightSkyTexture(), 750, 0.172, 0.4717);
  g.add(nightSky);

  const starTex = makeStarTexture();
  const starCount = 180;
  const starPos = new Float32Array(starCount * 3);
  const starRand = makeRand(77123);
  for (let i = 0; i < starCount; i++) {
    const az = starRand() * Math.PI * 2;
    const el = 0.12 + starRand() * 1.05;
    const rad = 80;
    starPos[i * 3] = Math.cos(az) * Math.cos(el) * rad;
    starPos[i * 3 + 1] = Math.sin(el) * rad;
    starPos[i * 3 + 2] = Math.sin(az) * Math.cos(el) * rad;
  }
  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
  const starMat = new THREE.PointsMaterial({
    color: 0xeaf3ff,
    size: 0.9,
    map: starTex,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    sizeAttenuation: true,
    toneMapped: false,
    fog: false,
  });
  const twinkleStars = new THREE.Points(starGeo, starMat);
  twinkleStars.visible = false;
  g.add(twinkleStars);

  const moon = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: makeMoonTexture(),
      transparent: true,
      opacity: 0,
      depthWrite: false,
      fog: false,
      toneMapped: false,
    }),
  );
  moon.position.set(-22, 17, -53);
  moon.scale.set(19, 19, 1);
  moon.visible = false;
  g.add(moon);

  const moonReflectionMat = new THREE.MeshBasicMaterial({
    map: makeMoonlightTexture(),
    transparent: true,
    opacity: 0,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: false,
    toneMapped: false,
  });
  const moonReflectionGeo = new THREE.PlaneGeometry(8, 34);
  moonReflectionGeo.rotateX(-Math.PI / 2);
  const moonReflection = new THREE.Mesh(moonReflectionGeo, moonReflectionMat);
  moonReflection.position.set(-11, ISLAND.waterY + 0.11, -24);
  moonReflection.rotation.y = 0.5;
  moonReflection.visible = false;
  moonReflection.renderOrder = 5;
  moonReflection.userData.noCast = true;
  moonReflection.userData.noReceive = true;
  g.add(moonReflection);

  /* ---------- 萤火虫 ---------- */
  const fireflies = makeFireflies(kit);
  g.add(fireflies.group);

  /* ---------- 状态 ---------- */
  let night = 0;
  let skyTint = new THREE.Color(0xffffff);

  const apply = () => {
    const n = clamp(night, 0, 1);
    daySky.visible = n < 0.985;
    daySky.material.opacity = 1 - n * 0.96;
    daySky.material.color.copy(skyTint);
    sunHalo.material.opacity = (1 - n) * (skyTexture ? 0.16 : 0.34) * 1.2;
    sunHalo.material.color.copy(skyTint);
    sunHalo.visible = n < 0.95;

    nightSky.visible = n > 0.01;
    nightSky.material.opacity = n;
    twinkleStars.visible = n > 0.02;
    starMat.opacity = n * 0.92;
    moon.visible = n > 0.02;
    moon.material.opacity = n;
    moonReflection.visible = n > 0.02;
    moonReflectionMat.opacity = n * 0.42;
    fireflies.group.visible = n > 0.03;
    for (const c of fireflies.clusters) {
      c.visible = n > 0.03;
      c.material.opacity = n * 0.85;
    }
  };

  const setTime = (state = {}) => {
    if (typeof state.night === 'number') night = state.night;
    const tint = state.palette?.skyTint;
    if (tint !== undefined) skyTint.set(tint);
    apply();
  };

  const animate = (t) => {
    if (night > 0.02) {
      starMat.opacity = night * (0.78 + Math.sin(t * 1.1) * 0.12);
      twinkleStars.rotation.y = Math.sin(t * 0.012) * 0.06;
      moon.material.opacity = night * (0.96 + Math.sin(t * 0.7) * 0.04);
      moonReflectionMat.opacity = night * (0.36 + Math.sin(t * 1.3) * 0.07);
      // 月光倒影轻微左右摆动
      moonReflection.rotation.y = 0.5 + Math.sin(t * 0.35) * 0.05;
      for (const c of fireflies.clusters) {
        const u = c.userData;
        c.position.x = Math.sin(t * 0.35 + u.phase) * 0.42;
        c.position.z = Math.cos(t * 0.28 + u.phase * 1.3) * 0.34;
        c.position.y = Math.sin(t * 0.6 + u.phase) * 0.14;
        c.material.opacity = night * (0.58 + Math.sin(t * 1.9 + u.phase) * 0.26);
      }
    }
  };

  setTime({ night: 0 });

  return {
    group: g,
    setTime,
    animate,
    get night() {
      return night;
    },
    parts: { daySky, nightSky, moon, moonReflection, twinkleStars, fireflies },
  };
}