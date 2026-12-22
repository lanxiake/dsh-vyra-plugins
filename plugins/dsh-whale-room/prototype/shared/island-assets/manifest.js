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
  // v0.15：B 案 沙丘观星木阁（scripts/island_assets/blender52/props_stargazer.py 生成）
  stargazer: 'models/stargazer.glb',
};

/** v0.10 Blender 重制件：材质自带 PBR（金属度/粗糙度/透明/自发光），跳过旧的 flat 化 tuneMaterial */
export const ISLAND_PBR_MODELS = new Set([
  'pergola', 'lamp', 'bottle', 'memo-pad', 'fish-tank', 'toolbox',
  'hologram', 'tide-station', 'beach-kitchen', 'fishing-pier', 'lounge-set', 'campfire', 'hammock',
  'stargazer',
]);

export const ISLAND_TEXTURES = {
  sand: 'textures/sand_albedo.png',
  wood: 'textures/wood_light.png',
  fabric: 'textures/fabric_cream.png',
  sky: 'textures/sky_panorama.png',
  // v0.11：ComfyUI（Qwen-Image 2.1 Turbo）生成 + 无缝后处理的细节 / 花色贴图
  woodHoney: 'textures/wood_honey.png',
  wicker: 'textures/wicker_weave.png',
  fabricStripe: 'textures/fabric_stripe.png',
  fabricTropical: 'textures/fabric_tropical.png',
  tile: 'textures/tile_mediterranean.png',
  terrazzo: 'textures/terrazzo.png',
};

/** GLB 材质名 → 贴图键：加载时自动把 ComfyUI 生成贴图贴到对应材质上（旧程序化 GLB 用） */
export const ISLAND_MATERIAL_TEXTURES = {
  UmbrellaFabric: 'fabric',
  UmbrellaFabricAlt: 'fabric',
};

/**
 * v0.10 Blender GLB 材质名 → 贴图绑定（v0.11）。
 * GLB 顶点 UV 由 propkit 盒投影生成，1 UV 单位 = 1 米；repeat = 每米平铺次数（越大纹理越细）。
 * tint 会乘到贴图上（用来压暗深色木件、保留层次）。
 */
export const ISLAND_PBR_MATERIAL_TEXTURES = {
  // 浅色木（桦木纹）
  Pergola_WoodLight: { texture: 'wood', repeat: 1.2 },
  FishTank_WoodLight: { texture: 'wood', repeat: 1.4 },
  FishTank_Wood: { texture: 'wood', repeat: 1.3 },
  Kitchen_WoodLight: { texture: 'wood', repeat: 1.1 },
  Kitchen_Tray: { texture: 'wood', repeat: 1.8 },
  Pier_WoodLight: { texture: 'wood', repeat: 1.2 },
  Lounge_WoodLight: { texture: 'wood', repeat: 1.4 },
  Tide_WoodLight: { texture: 'wood', repeat: 1.4 },
  Hammock_Wood: { texture: 'wood', repeat: 1.6 },
  // 暖蜜色木（柚木纹）
  Pergola_WoodMid: { texture: 'woodHoney', repeat: 1.1, tint: 0xf6ebe0 },
  Pergola_WoodDark: { texture: 'woodHoney', repeat: 1.1, tint: 0xdcc8b6 },
  Pergola_WoodDeep: { texture: 'woodHoney', repeat: 1.1, tint: 0xc7ae9a },
  FishTank_WoodDark: { texture: 'woodHoney', repeat: 1.4, tint: 0xe6d2c0 },
  Kitchen_WoodMid: { texture: 'woodHoney', repeat: 1.1, tint: 0xf6ebe0 },
  Kitchen_WoodDark: { texture: 'woodHoney', repeat: 1.1, tint: 0xdcc8b6 },
  Kitchen_WoodDeep: { texture: 'woodHoney', repeat: 1.1, tint: 0xc7ae9a },
  Kitchen_Board: { texture: 'woodHoney', repeat: 2.0 },
  Pier_WoodMid: { texture: 'woodHoney', repeat: 1.1, tint: 0xf6ebe0 },
  Pier_WoodDark: { texture: 'woodHoney', repeat: 1.1, tint: 0xdcc8b6 },
  Pier_WoodDeep: { texture: 'woodHoney', repeat: 1.1, tint: 0xc7ae9a },
  Pier_Rod: { texture: 'woodHoney', repeat: 2.4, tint: 0xb89a80 },
  Lounge_WoodMid: { texture: 'woodHoney', repeat: 1.5, tint: 0xf6ebe0 },
  Lounge_WoodDark: { texture: 'woodHoney', repeat: 1.5, tint: 0xdcc8b6 },
  Lounge_GuitarWood: { texture: 'woodHoney', repeat: 2.2 },
  Lounge_GuitarDark: { texture: 'woodHoney', repeat: 2.2, tint: 0xbfa48e },
  Tide_WoodMid: { texture: 'woodHoney', repeat: 1.4, tint: 0xf6ebe0 },
  Tide_WoodDark: { texture: 'woodHoney', repeat: 1.4, tint: 0xdcc8b6 },
  Hammock_WoodDark: { texture: 'woodHoney', repeat: 1.8, tint: 0xe6d2c0 },
  // 藤编
  FishTank_Basket: { texture: 'wicker', repeat: 3.4 },
  FishTank_BasketLid: { texture: 'wicker', repeat: 3.4, tint: 0xe8d6c0 },
  Lounge_Basket: { texture: 'wicker', repeat: 3.4 },
  // 布艺：条纹 / 热带印花 / 帆布肌理
  Hammock_Cloth: { texture: 'fabricStripe', repeat: 1.5 },
  Hammock_Pillow: { texture: 'fabricTropical', repeat: 1.6 },
  Hammock_Cushion: { texture: 'fabricTropical', repeat: 1.6 },
  Lounge_Towel: { texture: 'fabricStripe', repeat: 1.9 },
  Lounge_Cream: { texture: 'fabric', repeat: 2.6 },
  Lounge_CreamDark: { texture: 'fabricTropical', repeat: 2.6 },
  Pergola_Cushion: { texture: 'fabricStripe', repeat: 1.8 },
  Pier_StoolPad: { texture: 'fabricStripe', repeat: 2.2 },
  // 水磨石台面 / 手绘花砖背板
  Kitchen_Stone: { texture: 'terrazzo', repeat: 1.3 },
  Kitchen_Lining: { texture: 'tile', repeat: 1.6 },
  // v0.15 沙丘观星木阁
  Stargazer_WoodLight: { texture: 'wood', repeat: 1.2 },
  Stargazer_WoodMid: { texture: 'woodHoney', repeat: 1.1, tint: 0xf6ebe0 },
  Stargazer_WoodDark: { texture: 'woodHoney', repeat: 1.1, tint: 0xdcc8b6 },
  Stargazer_WoodDeep: { texture: 'woodHoney', repeat: 1.1, tint: 0xc7ae9a },
  Stargazer_CushionStripe: { texture: 'fabricStripe', repeat: 1.8 },
  Stargazer_CushionTropical: { texture: 'fabricTropical', repeat: 1.6 },
  Stargazer_CushionCream: { texture: 'fabric', repeat: 2.4 },
  Stargazer_Basket: { texture: 'wicker', repeat: 3.4 },
};

/** 需要平铺的贴图；sky 是全景图不做 repeat */
export const ISLAND_TILEABLE_TEXTURES = new Set([
  'sand', 'wood', 'fabric', 'woodHoney', 'wicker', 'fabricStripe', 'fabricTropical', 'tile', 'terrazzo',
]);