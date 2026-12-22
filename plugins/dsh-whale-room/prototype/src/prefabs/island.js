/**
 * 晴海小岛 · 场景外壳（v0.7 海岛慢生活）
 *
 * 这里只做「组装 + 动画调度」；地貌、海面、散件、小生物、远景、工位与生活道具分别放在 ./island/ 下的子模块：
 *   terrain.js     沙滩高度场（椭圆岛 + 右侧泻湖洼地）
 *   ocean.js       远海大平面 + 近景低多边形碎面海 + 碎光 + 浪花圈
 *   atmosphere.js  白昼天空全景 / 太阳光晕 + 夜晚银河星座 / 月亮 / 萤火
 *   boardwalk.js   连接工位 / 厨房 / 栈桥 / 休闲区的木栈道
 *   workstation.js 镂空花架工位 / 鱼缸 / 全息投影屏 / 潮汐风车信息塔
 *   leisure.js     海边厨房 / 钓鱼栈桥 / 吊床·躺椅 / 篝火角
 *   beach-props.js 贝壳 / 海星 / 鹅卵石 / 礁石 / 多肉沙草 / 小木箱
 *   critters.js    泻湖水面 + 小鱼（= 子 Agent 状态）+ 小虾
 *   scenery.js     远山 / 云 / 海鸥 / 帆船 / 鲸鱼喷水 / 跃鱼
 *
 * 另导出两个交互物件 prefab：hammock（吊床）、bottle（漂流瓶）。
 */

import * as THREE from 'three';
import { part } from './kit.js';
import { palm } from './furniture.js';
import { getIslandTexture, hasIslandModel } from './island/assets.js';
import { createTerrain } from './island/terrain.js';
import { createOcean } from './island/ocean.js';
import { createBeachProps } from './island/beach-props.js';
import { createCritters } from './island/critters.js';
import { createScenery } from './island/scenery.js';
import { createAtmosphere } from './island/atmosphere.js';
import { createBoardwalk } from './island/boardwalk.js';

/* ------------------------------------------------------------ 场景外壳 */

export function islandShell(_def, kit, ctx = {}) {
  const g = new THREE.Group();
  const status = ctx.status ?? {};

  /* ---------- 天空：白昼全景 / 夜晚银河星座 + 月光 + 萤火，由时间系统切换 ---------- */
  const skyTexture = getIslandTexture('sky');
  const atmosphere = createAtmosphere(kit, { skyTexture });
  g.add(atmosphere.group);

  /* ---------- 地形 / 海面 / 沙滩点缀 / 木栈道 ---------- */
  g.add(createTerrain(kit));
  const ocean = createOcean(kit);
  g.add(ocean.group);
  g.add(createBeachProps(kit));
  g.add(createBoardwalk(kit));

  /* ---------- 右侧两棵椰树（近景大椰树斜倚向左 + 泻湖右岸的小椰树）；GLB 模型按 v6 画面尺寸缩放 ---------- */
  const glbPalm = hasIslandModel('palm');
  const palmNear = palm({}, kit);
  palmNear.position.set(14.69, 0.02, 24.23);
  palmNear.rotation.set(0, 2.84, -0.27);
  palmNear.scale.setScalar(glbPalm ? 0.84 : 1.0);
  g.add(palmNear);

  const palmFar = palm({}, kit);
  palmFar.position.set(17.93, 0.02, 18.92);
  palmFar.rotation.set(0, 2.9, -0.12);
  palmFar.scale.setScalar(glbPalm ? 0.52 : 0.5);
  g.add(palmFar);

  /* ---------- 小生物（状态联动、昼夜生态）与远景 ---------- */
  const critters = createCritters(kit, status);
  g.add(critters.group);
  const scenery = createScenery(kit, status);
  g.add(scenery.group);

  g.userData.animate = (t) => {
    atmosphere.animate(t);
    ocean.animate(t);
    critters.animate(t);
    scenery.animate(t);
  };
  g.userData.time = (state = {}) => {
    atmosphere.setTime(state);
    ocean.setTime(state);
    critters.setTime(state);
    scenery.setTime(state);
  };

  return g;
}

/* ------------------------------------------------------------ 吊床（象牙白布面） */

export function hammock(_def, kit) {
  const g = new THREE.Group();
  const wood = kit.mat(0xe2c8a0);
  const woodDark = kit.mat(0xc4a67c);
  // 两根浅色木柱（带顶球和绑绳）
  for (const x of [-1.45, 1.45]) {
    part(g, new THREE.CylinderGeometry(0.11, 0.15, 2.4, 7), wood, [x, 1.2, 0], [0, 0, x * 0.03]);
    part(g, new THREE.SphereGeometry(0.16, 7, 5), woodDark, [x * 1.042, 2.42, 0]);
    part(g, new THREE.CylinderGeometry(0.145, 0.145, 0.05, 7), woodDark, [x, 1.72, 0]);
  }
  // 吊床布：一张连续的下垂曲面（象牙白，无条纹）
  const cloth = new THREE.Group();
  const CLOTH_L = 2.42;
  const CLOTH_W = 1.08;
  const sagY = (x) => 1.86 - 0.75 * (1 - (x / 1.21) ** 2);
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
  for (const x of [-1.2, 1.2]) {
    part(cloth, new THREE.CylinderGeometry(0.038, 0.038, CLOTH_W + 0.16, 6), woodDark, [x, sagY(x), 0], [Math.PI / 2, 0, 0]);
  }
  part(cloth, new THREE.CylinderGeometry(0.022, 0.022, 0.42, 4), wood, [-1.32, 1.93, 0], [0, 0, -0.95]);
  part(cloth, new THREE.CylinderGeometry(0.022, 0.022, 0.42, 4), wood, [1.32, 1.93, 0], [0, 0, 0.95]);
  // 枕头（奶油黄 + 纯白）
  part(cloth, new THREE.SphereGeometry(0.22, 8, 6), kit.mat(0xffe6a8), [0.62, 1.38, 0.05], [0, 0, 0], [1.1, 0.52, 1.2]);
  part(cloth, new THREE.SphereGeometry(0.18, 8, 6), kit.mat(0xffffff), [-0.45, 1.27, -0.05], [0, 0, 0], [1.05, 0.48, 1.1]);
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