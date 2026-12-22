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
import { getIslandTexture, hasIslandModel, instantiateIslandModel } from './island/assets.js';
import { createTerrain } from './island/terrain.js';
import { createOcean } from './island/ocean.js';
import { createBeachProps } from './island/beach-props.js';
import { createCritters } from './island/critters.js';
import { createScenery } from './island/scenery.js';
import { createAtmosphere } from './island/atmosphere.js';
import { createBoardwalk } from './island/boardwalk.js';
import { createWeather } from './island/weather.js';
import { createWeatherFx } from './island/weather-fx.js';
import { islandWind } from './island/wind.js';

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
  palmNear.position.set(13.97, 0.0, 24.91);
  palmNear.rotation.set(0, 2.84, -0.06);
  palmNear.scale.setScalar(glbPalm ? 0.88 : 1.0);
  g.add(palmNear);

  const palmFar = palm({}, kit);
  palmFar.position.set(18.95, 0.0, 17.95);
  palmFar.rotation.set(0, 2.9, -0.12);
  palmFar.scale.setScalar(glbPalm ? 0.52 : 0.5);
  g.add(palmFar);

  /* ---------- 小生物（状态联动、昼夜生态）与远景 ---------- */
  const critters = createCritters(kit, status);
  g.add(critters.group);
  const scenery = createScenery(kit, status);
  g.add(scenery.group);

  /* ---------- v0.13：开船游戏天气模型 + 共享风场 + 雨幕/彩虹/海雾/落花/龙卷特效 ---------- */
  const weather = createWeather({ start: 'fair', auto: true });
  const weatherFx = createWeatherFx(kit, islandWind);
  g.add(weatherFx.group);

  const syncWeather = () => {
    const wx = weather.state;
    atmosphere.setWeather(wx);
    ocean.setWeather(wx);
    scenery.setWeather(wx);
    weatherFx.setWeather(wx);
  };
  syncWeather();

  g.userData.animate = (t, dt = 0) => {
    weather.update(dt, t);
    syncWeather();
    palmNear.userData.animate?.(t);
    palmFar.userData.animate?.(t);
    atmosphere.animate(t, dt);
    ocean.animate(t);
    critters.animate(t, dt);
    scenery.animate(t, dt);
    weatherFx.animate(t);
  };
  g.userData.time = (state = {}) => {
    weather.setNight?.(state.night ?? 0);
    atmosphere.setTime(state);
    ocean.setTime(state);
    critters.setTime(state);
    scenery.setTime(state);
    weatherFx.setTime(state);
  };

  g.userData.weather = weather;
  g.userData.sky = atmosphere;
  g.userData.weatherFx = weatherFx;
  g.userData.scenery = scenery;
  g.userData.ocean = ocean;

  return g;
}

/* ------------------------------------------------------------ 吊床（v6：左粗柱 + 右端系在大椰树干上，象牙白布面自然下垂） */
// 局部坐标：x 沿吊床跨度（左柱 -1.35 → 右柱 +1.35，右柱与大椰树树干重合），z 为布面宽度

export function hammock(_def, kit) {
  const g = new THREE.Group();
  // v0.10：立柱 + 吊床布面来自 hammock.glb（Hammock_Body / Hammock_Cloth），布面节点绕原点轻摆
  const hammockModel = instantiateIslandModel('hammock');
  if (hammockModel) {
    g.add(hammockModel);
    const cloth = hammockModel.getObjectByName('Hammock_Cloth') ?? hammockModel;
    g.userData.animate = (t) => {
      cloth.rotation.z = Math.sin(t * 0.9) * 0.035;
      cloth.position.y = Math.sin(t * 1.1) * 0.025;
    };
    return g;
  }
  const wood = kit.mat(0xe4c99e, { roughness: 0.86 });
  const woodDark = kit.mat(0xc49c68, { roughness: 0.88 });
  const rope = kit.mat(0xd9c39c, { roughness: 0.95 });

  // 左柱（粗，顶球 + 绑绳 + 横销）与右柱（细，藏在大椰树树干里）
  part(g, new THREE.CylinderGeometry(0.115, 0.16, 1.84, 8), wood, [-1.35, 0.92, 0]);
  part(g, new THREE.SphereGeometry(0.16, 8, 6), woodDark, [-1.35, 1.89, 0]);
  part(g, new THREE.CylinderGeometry(0.175, 0.175, 0.055, 8), woodDark, [-1.35, 1.62, 0]);
  part(g, new THREE.CylinderGeometry(0.17, 0.17, 0.045, 8), woodDark, [-1.35, 0.22, 0]);
  // 横销（斜插在左柱上，v6 画面里伸出的一小截木棍）
  const peg = part(g, new THREE.CylinderGeometry(0.035, 0.035, 0.6, 6), woodDark, [-1.2, 1.66, 0.02], [0, 0, Math.PI / 2 - 0.18]);
  peg.rotation.y = -0.3;
  part(g, new THREE.CylinderGeometry(0.085, 0.11, 1.72, 7), wood, [1.35, 0.86, 0]);
  part(g, new THREE.CylinderGeometry(0.105, 0.105, 0.05, 7), woodDark, [1.35, 1.62, 0]);

  // 吊床布：一张连续的下垂曲面（象牙白，自然垂坠）
  const cloth = new THREE.Group();
  const HALF = 1.3;
  const CLOTH_W = 0.74;
  const END_Y = 1.5;
  const SAG = 0.86;
  const sagY = (x) => END_Y - SAG * (1 - (x / HALF) ** 2);
  const clothMat = new THREE.MeshStandardMaterial({
    color: 0xf7efdf,
    roughness: 0.94,
    metalness: 0,
    side: THREE.DoubleSide,
    flatShading: true,
  });
  const geo = new THREE.PlaneGeometry(HALF * 2, CLOTH_W, 24, 6);
  geo.rotateX(-Math.PI / 2);
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const z = p.getZ(i);
    // 布边微微翘起，中间最深
    const edge = Math.pow(Math.abs(z) / (CLOTH_W / 2), 1.7) * 0.11;
    p.setY(i, sagY(x) + edge);
  }
  geo.computeVertexNormals();
  const clothMesh = new THREE.Mesh(geo, clothMat);
  clothMesh.castShadow = true;
  clothMesh.receiveShadow = true;
  cloth.add(clothMesh);
  // 两端木撑杆（沿 z 方向的木棍）+ 吊绳
  for (const x of [-HALF, HALF]) {
    part(cloth, new THREE.CylinderGeometry(0.036, 0.036, CLOTH_W + 0.14, 6), woodDark, [x, END_Y, 0], [Math.PI / 2, 0, 0]);
  }
  for (const [px, s] of [[-1.35, -1], [1.35, 1]]) {
    const a = new THREE.Vector3(px, 1.68, 0.02);
    for (const z of [-0.3, 0.3]) {
      const b = new THREE.Vector3(s * HALF, END_Y + 0.02, z);
      const dir = b.clone().sub(a);
      const len = dir.length();
      const r = part(cloth, new THREE.CylinderGeometry(0.02, 0.02, len, 4), rope, [0, 0, 0]);
      r.position.copy(a).addScaledVector(dir, 0.5);
      r.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
    }
  }
  // 白枕头（靠左中）+ 鹅黄靠垫（右端）
  const pillow = part(cloth, new THREE.SphereGeometry(0.21, 9, 6), kit.mat(0xffffff, { roughness: 0.9 }), [-0.22, sagY(-0.22) + 0.11, 0.04], [0, 0.1, 0.42], [1.1, 0.5, 1.35]);
  pillow.rotation.z = 0.42;
  const cushion = part(cloth, new THREE.SphereGeometry(0.21, 9, 6), kit.mat(0xffe08a, { roughness: 0.9 }), [0.72, sagY(0.72) + 0.13, -0.02], [0, -0.15, -0.35], [1.25, 0.45, 1.25]);
  cushion.rotation.z = -0.3;
  g.add(cloth);

  g.userData.animate = (t) => {
    cloth.rotation.z = Math.sin(t * 0.9) * 0.035;
    cloth.position.y = Math.sin(t * 1.1) * 0.025;
  };
  return g;
}

/* ------------------------------------------------------------ 漂流瓶 */

export function bottle(_def, kit) {
  const g = new THREE.Group();
  const bottleModel = instantiateIslandModel('bottle');
  if (bottleModel) {
    g.add(bottleModel);
    g.rotation.y = 0.3;
    return g;
  }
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