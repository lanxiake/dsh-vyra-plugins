/**
 * 晴海无人小岛 · 场景外壳（B″ 海滩工位）
 *
 * 这里只做「组装 + 动画调度」；地貌、海面、散件、小生物、远景、沙滩办公小道具分别放在 ./island/ 下的子模块：
 *   terrain.js     沙滩高度场（椭圆岛 + 右侧泻湖洼地）
 *   ocean.js       远海大平面 + 近景低多边形碎面海 + 碎光 + 浪花圈
 *   beach-props.js 贝壳 / 海星 / 鹅卵石 / 礁石 / 多肉沙草 / 小木箱
 *   critters.js    泻湖水面 + 小鱼（= 子 Agent 状态）+ 小虾
 *   scenery.js     远山 / 云 / 海鸥 / 帆船 / 鲸鱼喷水 / 跃鱼
 *   extras.js      A 字状态告示牌（动态文字）+ 四轮木推车
 *
 * 另导出两个交互物件 prefab：hammock（吊床）、bottle（漂流瓶）。
 */

import * as THREE from 'three';
import { part } from './kit.js';
import { palm } from './furniture.js';
import { makeSky, makeSkyPanorama } from './room.js';
import { getIslandTexture, hasIslandModel } from './island/assets.js';
import { createTerrain } from './island/terrain.js';
import { createOcean } from './island/ocean.js';
import { createBeachProps } from './island/beach-props.js';
import { createCritters } from './island/critters.js';
import { createScenery } from './island/scenery.js';
import { createStatusSign } from './island/extras.js';

/* ------------------------------------------------------------ 太阳光晕贴图 */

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

/* ------------------------------------------------------------ 场景外壳 */

export function islandShell(_def, kit, ctx = {}) {
  const g = new THREE.Group();
  const status = ctx.status ?? {};

  /* ---------- 天空：优先 ComfyUI 生成的全景天空（柔和云层 + 暖色天际线），失败回退渐变天穹 ---------- */
  const skyTexture = getIslandTexture('sky');
  if (skyTexture) {
    g.add(makeSkyPanorama(skyTexture));
  } else {
    g.add(
      makeSky([
        [0, '#3c8ad6'],
        [0.34, '#5da7e3'],
        [0.42, '#8ec9ee'],
        [0.455, '#aedbf3'],
        [0.475, '#d0e9f7'],
        [0.487, '#f0f7f4'],
        [0.494, '#fdf6e4'],
        [0.50, '#fbf1dc'],
        [0.56, '#f8eed8'],
        [1, '#efe3cd'],
      ]),
    );
  }

  /* ---------- 太阳光晕（不画太阳圆盘，只留左上角一层柔光） ---------- */
  const halo = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: makeGlowTexture(),
      transparent: true,
      opacity: skyTexture ? 0.16 : 0.34,
      depthWrite: false,
      fog: false,
      blending: THREE.AdditiveBlending,
    }),
  );
  halo.position.set(-72, 30, -84);
  halo.scale.set(48, 48, 1);
  g.add(halo);

  /* ---------- 地形 / 海面 / 沙滩散件 ---------- */
  g.add(createTerrain(kit));
  const ocean = createOcean(kit);
  g.add(ocean.group);
  g.add(createBeachProps(kit));

  /* ---------- 右侧两棵椰树（近景大椰树斜倚向左 + 中景椰树）；GLB 模型按新尺寸缩放 ---------- */
  const glbPalm = hasIslandModel('palm');
  const palmNear = palm({}, kit);
  palmNear.position.set(16.25, 0.02, 16.7);
  palmNear.rotation.set(0, -2.62, -0.27);
  palmNear.scale.setScalar(glbPalm ? 0.88 : 1.38);
  g.add(palmNear);

  const palmFar = palm({}, kit);
  palmFar.position.set(16.3, 0.02, 12.2);
  palmFar.rotation.set(0, -2.2, -0.14);
  palmFar.scale.setScalar(glbPalm ? 0.62 : 0.8);
  g.add(palmFar);

  /* ---------- 沙滩办公区装饰：A 字状态牌 + 四轮木推车 ---------- */
  const sign = createStatusSign(kit, status);
  sign.position.set(8.35, 0.02, 21.78);
  sign.rotation.y = 0.85;
  sign.scale.setScalar(0.76);
  g.add(sign);

  /* ---------- 小生物（状态联动）与远景 ---------- */
  const critters = createCritters(kit, status);
  g.add(critters.group);
  const scenery = createScenery(kit, status);
  g.add(scenery.group);

  g.userData.animate = (t) => {
    ocean.animate(t);
    critters.animate(t);
    scenery.animate(t);
    sign.userData.animate?.(t);
  };

  return g;
}

/* ------------------------------------------------------------ 吊床（象牙白布面） */

export function hammock(_def, kit) {
  const g = new THREE.Group();
  const wood = kit.mat(0xe2c8a0);
  const woodDark = kit.mat(0xc4a67c);
  // 两根浅色木柱（带顶球和绑绳）
  for (const x of [-1.7, 1.7]) {
    part(g, new THREE.CylinderGeometry(0.11, 0.15, 2.4, 7), wood, [x, 1.2, 0], [0, 0, x * 0.03]);
    part(g, new THREE.SphereGeometry(0.16, 7, 5), woodDark, [x * 1.036, 2.42, 0]);
    part(g, new THREE.CylinderGeometry(0.145, 0.145, 0.05, 7), woodDark, [x, 1.72, 0]);
  }
  // 吊床布：一张连续的下垂曲面（象牙白，无条纹）
  const cloth = new THREE.Group();
  const CLOTH_L = 2.82;
  const CLOTH_W = 1.08;
  const sagY = (x) => 1.86 - 0.75 * (1 - (x / 1.45) ** 2);
  const clothMat = new THREE.MeshStandardMaterial({
    color: 0xfff9ee,
    roughness: 0.92,
    metalness: 0,
    side: THREE.DoubleSide,
    flatShading: true,
  });
  const geo = new THREE.PlaneGeometry(CLOTH_L, CLOTH_W, 18, 1);
  geo.rotateX(-Math.PI / 2);
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) p.setY(i, sagY(p.getX(i)));
  geo.computeVertexNormals();
  const clothMesh = new THREE.Mesh(geo, clothMat);
  clothMesh.castShadow = true;
  clothMesh.receiveShadow = true;
  cloth.add(clothMesh);
  // 两端木撑杆（沿 z 方向的木棍）+ 吊绳
  for (const x of [-1.42, 1.42]) {
    part(cloth, new THREE.CylinderGeometry(0.038, 0.038, CLOTH_W + 0.16, 6), woodDark, [x, sagY(x), 0], [Math.PI / 2, 0, 0]);
  }
  part(cloth, new THREE.CylinderGeometry(0.022, 0.022, 0.42, 4), wood, [-1.55, 1.93, 0], [0, 0, -0.95]);
  part(cloth, new THREE.CylinderGeometry(0.022, 0.022, 0.42, 4), wood, [1.55, 1.93, 0], [0, 0, 0.95]);
  // 枕头（奶油黄 + 纯白）
  part(cloth, new THREE.SphereGeometry(0.22, 8, 6), kit.mat(0xffe6a8), [0.78, 1.38, 0.05], [0, 0, 0], [1.1, 0.52, 1.2]);
  part(cloth, new THREE.SphereGeometry(0.18, 8, 6), kit.mat(0xffffff), [-0.55, 1.27, -0.05], [0, 0, 0], [1.05, 0.48, 1.1]);
  g.add(cloth);

  g.userData.animate = (t) => {
    cloth.rotation.z = Math.sin(t * 0.9) * 0.045;
    cloth.position.y = Math.sin(t * 1.1) * 0.03;
  };
  return g;
}

/* ------------------------------------------------------------ 漂流瓶 */

export function bottle(_def, kit) {
  const g = new THREE.Group();
  const glass = kit.mat(0xa8e0d4, { transparent: true, opacity: 0.55, roughness: 0.14, metalness: 0.06 });
  part(g, new THREE.CylinderGeometry(0.09, 0.1, 0.26, 10), glass, [0, 0.14, 0]);
  part(g, new THREE.SphereGeometry(0.09, 10, 8), glass, [0, 0.27, 0], [0, 0, 0], [1, 0.55, 1]);
  part(g, new THREE.CylinderGeometry(0.035, 0.045, 0.11, 8), glass, [0, 0.37, 0]);
  part(g, new THREE.CylinderGeometry(0.036, 0.04, 0.055, 6), kit.mat(0xc99162), [0, 0.445, 0]);
  part(g, new THREE.CylinderGeometry(0.032, 0.032, 0.22, 6), kit.mat(0xfff6e0), [0.02, 0.15, 0.01], [0.2, 0, 0.25]);
  part(g, new THREE.BoxGeometry(0.1, 0.08, 0.012), kit.mat(0xfff1d8), [0, 0.15, 0.1]);
  part(g, new THREE.BoxGeometry(0.105, 0.02, 0.014), kit.mat(0xd97a5a), [0, 0.15, 0.102]);
  g.rotation.y = 0.3;
  return g;
}