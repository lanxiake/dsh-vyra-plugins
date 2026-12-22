/**
 * 晴海小岛 3D 资产清单（单一来源）。
 *
 * 路径相对 prototype/ 根目录；重新生成模型/贴图后只需改这里。
 * 模型来源与许可见 prototype/assets/island/NOTICE.md。
 */
export const ISLAND_ASSET_ROOT = 'assets/island/';

export const ISLAND_MODELS = {
  palm: 'models/palm_tree.glb',
  umbrella: 'models/beach_umbrella.glb',
  scallop: 'models/shell_scallop.glb',
  starfish: 'models/starfish.glb',
  conch: 'models/shell_conch.glb',
  rockLarge: 'models/rock_beach_large.glb',
  rockSmall: 'models/rock_beach_small.glb',
  succulent: 'models/beach_succulent.glb',
  planter: 'models/planter_box.glb',
  crate: 'models/beach_crate.glb',
  basket: 'models/beach_basket.glb',
  stool: 'models/beach_stool.glb',
  cart: 'models/beach_cart.glb',
  // v0.10：Blender 5.2 重制的主角物件（scripts/island_assets/blender52/build_v10_props.py 生成）
  // P0 工位集群
  pergola: 'models/pergola.glb',
  lamp: 'models/lamp.glb',
  bottle: 'models/bottle.glb',
  'memo-pad': 'models/memo-pad.glb',
  'fish-tank': 'models/fish-tank.glb',
  toolbox: 'models/toolbox.glb',
  // P1 工位区 + 生活区
  hologram: 'models/hologram.glb',
  'tide-station': 'models/tide-station.glb',
  'beach-kitchen': 'models/beach-kitchen.glb',
  'fishing-pier': 'models/fishing-pier.glb',
  'lounge-set': 'models/lounge-set.glb',
  campfire: 'models/campfire.glb',
  hammock: 'models/hammock.glb',
};

/** v0.10 Blender 重制件：材质自带 PBR（金属度/粗糙度/透明/自发光），跳过旧的 flat 化 tuneMaterial */
export const ISLAND_PBR_MODELS = new Set([
  'pergola', 'lamp', 'bottle', 'memo-pad', 'fish-tank', 'toolbox',
  'hologram', 'tide-station', 'beach-kitchen', 'fishing-pier', 'lounge-set', 'campfire', 'hammock',
]);

export const ISLAND_TEXTURES = {
  sand: 'textures/sand_albedo.png',
  wood: 'textures/wood_light.png',
  fabric: 'textures/fabric_cream.png',
  sky: 'textures/sky_panorama.png',
};

/** GLB 材质名 → 贴图键：加载时自动把 ComfyUI 生成贴图贴到对应材质上 */
export const ISLAND_MATERIAL_TEXTURES = {
  UmbrellaFabric: 'fabric',
  UmbrellaFabricAlt: 'fabric',
};

/** 需要平铺的贴图；sky 是全景图不做 repeat */
export const ISLAND_TILEABLE_TEXTURES = new Set(['sand', 'wood', 'fabric']);