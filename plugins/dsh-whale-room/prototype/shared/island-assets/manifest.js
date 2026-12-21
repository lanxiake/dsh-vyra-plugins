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
};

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