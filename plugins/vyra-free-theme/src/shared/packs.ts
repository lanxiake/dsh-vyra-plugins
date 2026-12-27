/**
 * Official catalog (15 packs) — migrated from dsh-bloom-theme's OKLCH palette
 * (MIT, Copyright (c) webkubor), then re-tuned for v0.4 ("有颜色、有层次"):
 * tinted grounds (chroma ≈ 0.026–0.038), saturated accents (≤ 0.20) and
 * recommended wallpapers from the independent wallpaper catalog.
 *
 * v0.4.4 product decision: the UI only ships 4 curated themes (天青 / 青莲 /
 * 琥珀 / 朱砂) plus two special modes (官方原版 DSH native, 跟随壁纸 auto
 * palette). The remaining catalog entries stay here only so legacy market
 * indexes / old pack ids still validate; they are NOT bundled or listed.
 * Do not hand-tune tokens without re-running tests/packs.test.mjs (30 cases ≥ 4.5:1).
 */
import type { PackManifest, PackPalette } from './types.js'

/** Curated themes shown in the UI (each has its own button/menu interaction skin). */
export const CURATED_PACK_IDS: readonly string[] = [
  'official.ripple',
  'official.lavender',
  'official.amber',
  'official.cinnabar',
]

/** Default Vyra theme for fresh installs (天青 — calm, neutral, pairs with the video wallpaper). */
export const DEFAULT_PACK_ID = 'official.ripple'

/** Special pseudo-themes handled by the client, accepted by the host state store. */
export const NATIVE_PACK_ID = 'official.native'
export const AUTO_THEME_ID = 'auto.wallpaper'
export const SPECIAL_PACK_IDS: readonly string[] = [NATIVE_PACK_ID, AUTO_THEME_ID]

export const OFFICIAL_PACKS: PackManifest[] = [
  {
    "schemaVersion": 1,
    "id": "official.mist",
    "name": "黛蓝",
    "nameEn": "Mist",
    "glyph": "黛",
    "poem": "山色有无中",
    "version": "1.1.0",
    "kind": "theme",
    "license": "MIT",
    "author": {
      "name": "Vyra",
      "url": "https://github.com/lanxiake/dsh-vyra-plugins"
    },
    "minApp": "0.3.0",
    "description": "晨雾里的远山蓝灰，安静耐看，适合整日长时间书写。",
    "defaultWallpaper": "wp.rain-window",
    "tags": {
      "mood": [
        "calm",
        "focus"
      ],
      "time": [
        "morning",
        "night"
      ],
      "season": [
        "winter"
      ]
    },
    "tokens": {
      "accentL": "oklch(50% 0.130 240)",
      "accentD": "oklch(72% 0.170 240)",
      "morandi": "146, 168, 179",
      "bgL": "oklch(94.80% 0.026 240)",
      "bgD": "oklch(25% 0.032 240)",
      "txL": "oklch(25% 0.024 240)",
      "txD": "oklch(96% 0.014 240)",
      "sfL": "oklch(96.70% 0.022 240)",
      "sfD": "oklch(30.60% 0.027 240)",
      "sf2L": "oklch(92.40% 0.030 240)",
      "sf2D": "oklch(35% 0.037 240)",
      "motionL": [
        "oklch(50% 0.120 240)",
        "oklch(50% 0.140 210)",
        "oklch(50% 0.130 275)"
      ],
      "motionD": [
        "oklch(72% 0.160 240)",
        "oklch(74% 0.170 210)",
        "oklch(74% 0.150 275)"
      ]
    },
    "changelog": "v1.1.0：v0.4 配色重塑，提高底色与强调色的彩度，壁纸改为独立壁纸库。"
  },
  {
    "schemaVersion": 1,
    "id": "official.cinnabar",
    "name": "朱砂",
    "nameEn": "Cinnabar",
    "glyph": "朱",
    "poem": "日出江花红胜火",
    "version": "1.1.0",
    "kind": "theme",
    "license": "MIT",
    "author": {
      "name": "Vyra",
      "url": "https://github.com/lanxiake/dsh-vyra-plugins"
    },
    "minApp": "0.3.0",
    "description": "朱砂红，醒目而不刺眼，适合清晨与节庆气氛。",
    "defaultWallpaper": "wp.seaside-train",
    "tags": {
      "mood": [
        "energetic",
        "festive"
      ],
      "time": [
        "morning",
        "dusk"
      ],
      "season": [
        "winter",
        "spring"
      ]
    },
    "tokens": {
      "accentL": "oklch(55% 0.200 25)",
      "accentD": "oklch(72% 0.170 25)",
      "morandi": "215, 75, 75",
      "bgL": "oklch(95.80% 0.026 25)",
      "bgD": "oklch(25% 0.032 25)",
      "txL": "oklch(25% 0.024 25)",
      "txD": "oklch(96% 0.014 25)",
      "sfL": "oklch(97.50% 0.022 25)",
      "sfD": "oklch(30.60% 0.027 25)",
      "sf2L": "oklch(93.40% 0.030 25)",
      "sf2D": "oklch(35% 0.037 25)",
      "motionL": [
        "oklch(55% 0.200 25)",
        "oklch(55% 0.200 65)",
        "oklch(55% 0.190 350)"
      ],
      "motionD": [
        "oklch(72% 0.160 25)",
        "oklch(74% 0.180 65)",
        "oklch(73% 0.170 350)"
      ]
    },
    "changelog": "v1.1.0：v0.4 配色重塑，提高底色与强调色的彩度，壁纸改为独立壁纸库。"
  },
  {
    "schemaVersion": 1,
    "id": "official.petal",
    "name": "桃夭",
    "nameEn": "Petal",
    "glyph": "桃",
    "poem": "灼灼其华",
    "version": "1.1.0",
    "kind": "theme",
    "license": "MIT",
    "author": {
      "name": "Vyra",
      "url": "https://github.com/lanxiake/dsh-vyra-plugins"
    },
    "minApp": "0.3.0",
    "description": "春日桃粉，柔和温暖，适合明亮的早晨。",
    "tags": {
      "mood": [
        "warm",
        "energetic"
      ],
      "time": [
        "morning"
      ],
      "season": [
        "spring"
      ]
    },
    "tokens": {
      "accentL": "oklch(55% 0.200 350)",
      "accentD": "oklch(75% 0.190 350)",
      "morandi": "232, 133, 155",
      "bgL": "oklch(96% 0.026 350)",
      "bgD": "oklch(25% 0.032 350)",
      "txL": "oklch(25% 0.024 350)",
      "txD": "oklch(98% 0.014 350)",
      "sfL": "oklch(97.50% 0.022 350)",
      "sfD": "oklch(30.60% 0.027 350)",
      "sf2L": "oklch(93.60% 0.030 350)",
      "sf2D": "oklch(35% 0.037 350)",
      "motionL": [
        "oklch(56.70% 0.200 350)",
        "oklch(56.70% 0.200 310)",
        "oklch(56.70% 0.200 20)"
      ],
      "motionD": [
        "oklch(75% 0.200 350)",
        "oklch(75% 0.180 310)",
        "oklch(76% 0.180 20)"
      ]
    },
    "changelog": "v1.1.0：v0.4 配色重塑，提高底色与强调色的彩度，壁纸改为独立壁纸库。"
  },
  {
    "schemaVersion": 1,
    "id": "official.ripple",
    "name": "天青",
    "nameEn": "Ripple",
    "glyph": "天",
    "poem": "雨过天青云破处",
    "version": "1.1.0",
    "kind": "theme",
    "license": "MIT",
    "author": {
      "name": "Vyra",
      "url": "https://github.com/lanxiake/dsh-vyra-plugins"
    },
    "minApp": "0.3.0",
    "description": "雨过天青的汝窑色，清透专注，适合白天工作。",
    "defaultWallpaper": "wp.deepsea-library",
    "tags": {
      "mood": [
        "calm",
        "focus"
      ],
      "time": [
        "morning",
        "day"
      ],
      "season": [
        "spring",
        "summer"
      ]
    },
    "tokens": {
      "accentL": "oklch(48% 0.170 195)",
      "accentD": "oklch(75% 0.170 195)",
      "morandi": "95, 168, 178",
      "bgL": "oklch(94.80% 0.026 195)",
      "bgD": "oklch(19% 0.032 195)",
      "txL": "oklch(25% 0.024 195)",
      "txD": "oklch(96% 0.014 195)",
      "sfL": "oklch(96.70% 0.022 195)",
      "sfD": "oklch(24.60% 0.027 195)",
      "sf2L": "oklch(92.40% 0.030 195)",
      "sf2D": "oklch(29% 0.037 195)",
      "motionL": [
        "oklch(51% 0.160 195)",
        "oklch(51% 0.170 225)",
        "oklch(51% 0.150 165)"
      ],
      "motionD": [
        "oklch(75% 0.160 195)",
        "oklch(76% 0.180 225)",
        "oklch(77% 0.160 165)"
      ]
    },
    "changelog": "v1.1.0：v0.4 配色重塑，提高底色与强调色的彩度，壁纸改为独立壁纸库。"
  },
  {
    "schemaVersion": 1,
    "id": "official.sage",
    "name": "竹青",
    "nameEn": "Sage",
    "glyph": "竹",
    "poem": "绿竹猗猗",
    "version": "1.1.0",
    "kind": "theme",
    "license": "MIT",
    "author": {
      "name": "Vyra",
      "url": "https://github.com/lanxiake/dsh-vyra-plugins"
    },
    "minApp": "0.3.0",
    "description": "竹青灰绿，克制护眼，是长时间专注的默认之选。",
    "defaultWallpaper": "wp.ink-bamboo",
    "tags": {
      "mood": [
        "focus",
        "calm"
      ],
      "time": [
        "day"
      ],
      "season": [
        "spring",
        "summer"
      ]
    },
    "tokens": {
      "accentL": "oklch(52.10% 0.161 115)",
      "accentD": "oklch(71.90% 0.170 115)",
      "morandi": "138, 154, 91",
      "bgL": "oklch(95.80% 0.026 112)",
      "bgD": "oklch(19% 0.030 112)",
      "txL": "oklch(25% 0.024 112)",
      "txD": "oklch(96% 0.014 112)",
      "sfL": "oklch(97.50% 0.022 112)",
      "sfD": "oklch(24.60% 0.026 112)",
      "sf2L": "oklch(93.40% 0.030 112)",
      "sf2D": "oklch(29% 0.035 112)",
      "motionL": [
        "oklch(54.10% 0.151 115)",
        "oklch(54.10% 0.160 83)",
        "oklch(53.10% 0.140 152)"
      ],
      "motionD": [
        "oklch(71.90% 0.160 115)",
        "oklch(71.90% 0.170 83)",
        "oklch(71.90% 0.150 152)"
      ]
    },
    "changelog": "v1.1.0：v0.4 配色重塑，提高底色与强调色的彩度，壁纸改为独立壁纸库。"
  },
  {
    "schemaVersion": 1,
    "id": "official.stone",
    "name": "赭石",
    "nameEn": "Stone",
    "glyph": "赭",
    "poem": "秋山敛余照",
    "version": "1.1.0",
    "kind": "theme",
    "license": "MIT",
    "author": {
      "name": "Vyra",
      "url": "https://github.com/lanxiake/dsh-vyra-plugins"
    },
    "minApp": "0.3.0",
    "description": "赭石暖灰，带一点秋日余晖的沉静。",
    "tags": {
      "mood": [
        "melancholy",
        "warm"
      ],
      "time": [
        "dusk",
        "day"
      ],
      "season": [
        "autumn"
      ]
    },
    "tokens": {
      "accentL": "oklch(49.90% 0.110 29)",
      "accentD": "oklch(75% 0.170 30)",
      "morandi": "180, 160, 155",
      "bgL": "oklch(94.70% 0.026 25)",
      "bgD": "oklch(19.10% 0.030 25)",
      "txL": "oklch(25% 0.024 25)",
      "txD": "oklch(95.90% 0.014 25)",
      "sfL": "oklch(96.60% 0.022 25)",
      "sfD": "oklch(24.70% 0.026 25)",
      "sf2L": "oklch(92.30% 0.030 25)",
      "sf2D": "oklch(29.10% 0.035 25)",
      "motionL": [
        "oklch(49.90% 0.100 29)",
        "oklch(49.90% 0.115 0)",
        "oklch(49.90% 0.110 60)"
      ],
      "motionD": [
        "oklch(75% 0.160 30)",
        "oklch(75% 0.170 0)",
        "oklch(75% 0.150 62)"
      ]
    },
    "changelog": "v1.1.0：v0.4 配色重塑，提高底色与强调色的彩度，壁纸改为独立壁纸库。"
  },
  {
    "schemaVersion": 1,
    "id": "official.lapis",
    "name": "青金",
    "nameEn": "Lapis",
    "glyph": "金",
    "poem": "碧海青天夜夜心",
    "version": "1.1.0",
    "kind": "theme",
    "license": "MIT",
    "author": {
      "name": "Vyra",
      "url": "https://github.com/lanxiake/dsh-vyra-plugins"
    },
    "minApp": "0.3.0",
    "description": "青金石蓝，夜色里最稳的一块深蓝。",
    "tags": {
      "mood": [
        "calm",
        "melancholy"
      ],
      "time": [
        "night"
      ],
      "season": [
        "winter"
      ]
    },
    "tokens": {
      "accentL": "oklch(50% 0.180 258)",
      "accentD": "oklch(74% 0.150 255)",
      "morandi": "47, 98, 172",
      "bgL": "oklch(96% 0.026 240)",
      "bgD": "oklch(22.10% 0.030 240)",
      "txL": "oklch(23% 0.024 240)",
      "txD": "oklch(96.10% 0.014 240)",
      "sfL": "oklch(97.50% 0.022 240)",
      "sfD": "oklch(27.70% 0.026 240)",
      "sf2L": "oklch(93.60% 0.030 240)",
      "sf2D": "oklch(32.10% 0.035 240)",
      "motionL": [
        "oklch(50% 0.170 258)",
        "oklch(50% 0.160 226)",
        "oklch(50% 0.150 295)"
      ],
      "motionD": [
        "oklch(74% 0.140 255)",
        "oklch(74% 0.150 225)",
        "oklch(74% 0.140 292)"
      ]
    },
    "changelog": "v1.1.0：v0.4 配色重塑，提高底色与强调色的彩度，壁纸改为独立壁纸库。"
  },
  {
    "schemaVersion": 1,
    "id": "official.amber",
    "name": "琥珀",
    "nameEn": "Amber",
    "glyph": "琥",
    "poem": "玉碗盛来琥珀光",
    "version": "1.1.0",
    "kind": "theme",
    "license": "MIT",
    "author": {
      "name": "Vyra",
      "url": "https://github.com/lanxiake/dsh-vyra-plugins"
    },
    "minApp": "0.3.0",
    "description": "琥珀暖金，黄昏到夜晚的暖调陪伴。",
    "defaultWallpaper": "wp.autumn-glasshouse",
    "tags": {
      "mood": [
        "warm",
        "calm"
      ],
      "time": [
        "dusk",
        "night"
      ],
      "season": [
        "autumn",
        "winter"
      ]
    },
    "tokens": {
      "accentL": "oklch(53.50% 0.170 70)",
      "accentD": "oklch(78% 0.160 70)",
      "morandi": "159, 100, 1",
      "bgL": "oklch(96% 0.026 74)",
      "bgD": "oklch(25% 0.029 74)",
      "txL": "oklch(24% 0.024 74)",
      "txD": "oklch(95% 0.014 74)",
      "sfL": "oklch(97.50% 0.022 74)",
      "sfD": "oklch(30.60% 0.024 74)",
      "sf2L": "oklch(93.60% 0.030 74)",
      "sf2D": "oklch(35% 0.033 74)",
      "motionL": [
        "oklch(55.50% 0.160 70)",
        "oklch(55.50% 0.150 38)",
        "oklch(54.10% 0.160 100)"
      ],
      "motionD": [
        "oklch(78% 0.150 70)",
        "oklch(78% 0.160 38)",
        "oklch(78% 0.150 100)"
      ]
    },
    "changelog": "v1.1.0：v0.4 配色重塑，提高底色与强调色的彩度，壁纸改为独立壁纸库。"
  },
  {
    "schemaVersion": 1,
    "id": "official.aurora",
    "name": "落霞",
    "nameEn": "Afterglow",
    "glyph": "霞",
    "poem": "落霞与孤鹜齐飞",
    "version": "1.1.0",
    "kind": "theme",
    "license": "MIT",
    "author": {
      "name": "Vyra",
      "url": "https://github.com/lanxiake/dsh-vyra-plugins"
    },
    "minApp": "0.3.0",
    "description": "落霞金橙，晚霞停留在屏幕上的颜色。",
    "defaultWallpaper": "wp.aurora-cabin",
    "tags": {
      "mood": [
        "warm",
        "energetic"
      ],
      "time": [
        "dusk"
      ],
      "season": [
        "summer",
        "autumn"
      ]
    },
    "tokens": {
      "accentL": "oklch(54% 0.195 72)",
      "accentD": "oklch(80% 0.180 72)",
      "morandi": "218, 158, 72",
      "bgL": "oklch(96% 0.026 72)",
      "bgD": "oklch(23.50% 0.024 72)",
      "txL": "oklch(24% 0.024 72)",
      "txD": "oklch(95% 0.014 72)",
      "sfL": "oklch(97.50% 0.022 72)",
      "sfD": "oklch(29.10% 0.020 72)",
      "sf2L": "oklch(93.60% 0.030 72)",
      "sf2D": "oklch(33.50% 0.028 72)",
      "motionL": [
        "oklch(55% 0.185 72)",
        "oklch(56% 0.190 50)",
        "oklch(56% 0.170 32)"
      ],
      "motionD": [
        "oklch(80% 0.170 72)",
        "oklch(80% 0.180 50)",
        "oklch(80% 0.160 32)"
      ]
    },
    "changelog": "v1.1.0：v0.4 配色重塑，提高底色与强调色的彩度，壁纸改为独立壁纸库。"
  },
  {
    "schemaVersion": 1,
    "id": "official.lavender",
    "name": "青莲",
    "nameEn": "Lavender",
    "glyph": "莲",
    "poem": "清水出芙蓉",
    "version": "1.1.0",
    "kind": "theme",
    "license": "MIT",
    "author": {
      "name": "Vyra",
      "url": "https://github.com/lanxiake/dsh-vyra-plugins"
    },
    "minApp": "0.3.0",
    "description": "青莲灰紫，安静、带一点创作欲。",
    "defaultWallpaper": "wp.moonlit-rooftop",
    "tags": {
      "mood": [
        "calm",
        "melancholy"
      ],
      "time": [
        "night"
      ],
      "season": [
        "summer",
        "autumn"
      ]
    },
    "tokens": {
      "accentL": "oklch(52% 0.160 295)",
      "accentD": "oklch(75% 0.160 295)",
      "morandi": "164, 148, 190",
      "bgL": "oklch(95.80% 0.029 295)",
      "bgD": "oklch(25% 0.032 295)",
      "txL": "oklch(25% 0.024 295)",
      "txD": "oklch(96% 0.014 295)",
      "sfL": "oklch(97.50% 0.024 295)",
      "sfD": "oklch(30.60% 0.027 295)",
      "sf2L": "oklch(93.40% 0.033 295)",
      "sf2D": "oklch(35% 0.037 295)",
      "motionL": [
        "oklch(52% 0.150 295)",
        "oklch(52% 0.140 265)",
        "oklch(53% 0.160 325)"
      ],
      "motionD": [
        "oklch(75% 0.150 295)",
        "oklch(75% 0.150 265)",
        "oklch(76% 0.160 325)"
      ]
    },
    "changelog": "v1.1.0：v0.4 配色重塑，提高底色与强调色的彩度，壁纸改为独立壁纸库。"
  },
  {
    "schemaVersion": 1,
    "id": "official.mint",
    "name": "草色",
    "nameEn": "Mint",
    "glyph": "草",
    "poem": "草色遥看近却无",
    "version": "1.1.0",
    "kind": "theme",
    "license": "MIT",
    "author": {
      "name": "Vyra",
      "url": "https://github.com/lanxiake/dsh-vyra-plugins"
    },
    "minApp": "0.3.0",
    "description": "草色嫩绿，清晨提神、春夏皆宜。",
    "defaultWallpaper": "wp.sakura-stream",
    "tags": {
      "mood": [
        "focus",
        "energetic"
      ],
      "time": [
        "morning"
      ],
      "season": [
        "spring",
        "summer"
      ]
    },
    "tokens": {
      "accentL": "oklch(51% 0.150 160)",
      "accentD": "oklch(82% 0.170 160)",
      "morandi": "128, 196, 166",
      "bgL": "oklch(96% 0.026 160)",
      "bgD": "oklch(23% 0.024 160)",
      "txL": "oklch(24% 0.024 160)",
      "txD": "oklch(96% 0.014 160)",
      "sfL": "oklch(97.50% 0.022 160)",
      "sfD": "oklch(28.60% 0.020 160)",
      "sf2L": "oklch(93.60% 0.030 160)",
      "sf2D": "oklch(33% 0.028 160)",
      "motionL": [
        "oklch(51% 0.140 160)",
        "oklch(52% 0.140 135)",
        "oklch(51% 0.130 185)"
      ],
      "motionD": [
        "oklch(82% 0.160 160)",
        "oklch(84% 0.160 135)",
        "oklch(80% 0.140 185)"
      ]
    },
    "changelog": "v1.1.0：v0.4 配色重塑，提高底色与强调色的彩度，壁纸改为独立壁纸库。"
  },
  {
    "schemaVersion": 1,
    "id": "official.tangerine",
    "name": "橙黄",
    "nameEn": "Tangerine",
    "glyph": "橙",
    "poem": "最是橙黄橘绿时",
    "version": "1.1.0",
    "kind": "theme",
    "license": "MIT",
    "author": {
      "name": "Vyra",
      "url": "https://github.com/lanxiake/dsh-vyra-plugins"
    },
    "minApp": "0.3.0",
    "description": "橙黄正橙，明快有活力，适合白天的好心情。",
    "tags": {
      "mood": [
        "energetic",
        "warm"
      ],
      "time": [
        "day"
      ],
      "season": [
        "autumn"
      ]
    },
    "tokens": {
      "accentL": "oklch(55% 0.200 47)",
      "accentD": "oklch(73% 0.190 50)",
      "morandi": "226, 128, 64",
      "bgL": "oklch(96% 0.026 60)",
      "bgD": "oklch(23% 0.024 60)",
      "txL": "oklch(24% 0.024 60)",
      "txD": "oklch(96% 0.014 60)",
      "sfL": "oklch(97.50% 0.022 60)",
      "sfD": "oklch(28.60% 0.020 60)",
      "sf2L": "oklch(93.60% 0.030 60)",
      "sf2D": "oklch(33% 0.028 60)",
      "motionL": [
        "oklch(55% 0.200 47)",
        "oklch(56% 0.190 30)",
        "oklch(57% 0.170 65)"
      ],
      "motionD": [
        "oklch(73% 0.200 50)",
        "oklch(74% 0.200 32)",
        "oklch(78% 0.180 66)"
      ]
    },
    "changelog": "v1.1.0：v0.4 配色重塑，提高底色与强调色的彩度，壁纸改为独立壁纸库。"
  },
  {
    "schemaVersion": 1,
    "id": "official.silverrose",
    "name": "银红",
    "nameEn": "Silver Rose",
    "glyph": "银",
    "poem": "银烛秋光冷画屏",
    "version": "1.1.0",
    "kind": "theme",
    "license": "MIT",
    "author": {
      "name": "Vyra",
      "url": "https://github.com/lanxiake/dsh-vyra-plugins"
    },
    "minApp": "0.3.0",
    "description": "银红玫粉，冬日夜里的一点节日感。",
    "tags": {
      "mood": [
        "melancholy",
        "festive"
      ],
      "time": [
        "night"
      ],
      "season": [
        "winter"
      ]
    },
    "tokens": {
      "accentL": "oklch(50% 0.150 320)",
      "accentD": "oklch(78% 0.150 320)",
      "morandi": "168, 145, 170",
      "bgL": "oklch(96% 0.026 320)",
      "bgD": "oklch(22% 0.024 320)",
      "txL": "oklch(24% 0.024 320)",
      "txD": "oklch(96% 0.014 320)",
      "sfL": "oklch(97.50% 0.022 320)",
      "sfD": "oklch(27.60% 0.020 320)",
      "sf2L": "oklch(93.60% 0.030 320)",
      "sf2D": "oklch(32% 0.028 320)",
      "motionL": [
        "oklch(50% 0.140 320)",
        "oklch(51% 0.110 340)",
        "oklch(50% 0.110 24)"
      ],
      "motionD": [
        "oklch(78% 0.140 320)",
        "oklch(79% 0.120 340)",
        "oklch(78% 0.120 24)"
      ]
    },
    "changelog": "v1.1.0：v0.4 配色重塑，提高底色与强调色的彩度，壁纸改为独立壁纸库。"
  },
  {
    "schemaVersion": 1,
    "id": "official.dawn",
    "name": "粉霞",
    "nameEn": "Dawn",
    "glyph": "晓",
    "poem": "晓看红湿处",
    "version": "1.1.0",
    "kind": "theme",
    "license": "MIT",
    "author": {
      "name": "Vyra",
      "url": "https://github.com/lanxiake/dsh-vyra-plugins"
    },
    "minApp": "0.3.0",
    "description": "粉霞珊瑚，像清晨第一缕光。",
    "tags": {
      "mood": [
        "warm",
        "energetic"
      ],
      "time": [
        "morning"
      ],
      "season": [
        "spring"
      ]
    },
    "tokens": {
      "accentL": "oklch(51% 0.200 8)",
      "accentD": "oklch(78% 0.180 8)",
      "morandi": "219, 147, 151",
      "bgL": "oklch(96% 0.026 8)",
      "bgD": "oklch(23% 0.024 8)",
      "txL": "oklch(24% 0.024 8)",
      "txD": "oklch(96% 0.014 8)",
      "sfL": "oklch(97.50% 0.022 8)",
      "sfD": "oklch(28.60% 0.020 8)",
      "sf2L": "oklch(93.60% 0.030 8)",
      "sf2D": "oklch(33% 0.028 8)",
      "motionL": [
        "oklch(51% 0.190 8)",
        "oklch(52% 0.160 8)",
        "oklch(52% 0.150 50)"
      ],
      "motionD": [
        "oklch(78% 0.170 8)",
        "oklch(79% 0.160 8)",
        "oklch(79% 0.150 50)"
      ]
    },
    "changelog": "v1.1.0：v0.4 配色重塑，提高底色与强调色的彩度，壁纸改为独立壁纸库。"
  },
  {
    "schemaVersion": 1,
    "id": "official.osmanthus",
    "name": "轻黄",
    "nameEn": "Osmanthus",
    "glyph": "桂",
    "poem": "暗淡轻黄体性柔",
    "version": "1.1.0",
    "kind": "theme",
    "license": "MIT",
    "author": {
      "name": "Vyra",
      "url": "https://github.com/lanxiake/dsh-vyra-plugins"
    },
    "minApp": "0.3.0",
    "description": "轻黄桂色，秋日午后的暖意。",
    "tags": {
      "mood": [
        "warm",
        "calm"
      ],
      "time": [
        "day",
        "dusk"
      ],
      "season": [
        "autumn"
      ]
    },
    "tokens": {
      "accentL": "oklch(50% 0.170 98)",
      "accentD": "oklch(86% 0.190 98)",
      "morandi": "214, 186, 92",
      "bgL": "oklch(96% 0.026 95)",
      "bgD": "oklch(23% 0.024 95)",
      "txL": "oklch(24% 0.024 95)",
      "txD": "oklch(96% 0.014 95)",
      "sfL": "oklch(97.50% 0.022 95)",
      "sfD": "oklch(28.60% 0.020 95)",
      "sf2L": "oklch(93.60% 0.030 95)",
      "sf2D": "oklch(33% 0.028 95)",
      "motionL": [
        "oklch(50% 0.160 98)",
        "oklch(52% 0.150 80)",
        "oklch(51% 0.140 120)"
      ],
      "motionD": [
        "oklch(86% 0.180 98)",
        "oklch(84% 0.170 80)",
        "oklch(84% 0.160 120)"
      ]
    },
    "changelog": "v1.1.0：v0.4 配色重塑，提高底色与强调色的彩度，壁纸改为独立壁纸库。"
  }
] as PackManifest[]

export const OFFICIAL_BY_ID: ReadonlyMap<string, PackManifest> = new Map(OFFICIAL_PACKS.map(p => [p.id, p]))

const BASE_TOKENS: PackPalette = JSON.parse(JSON.stringify(OFFICIAL_BY_ID.get('official.ripple')!.tokens)) as PackPalette

/** Virtual manifest for "官方原版" (DSH native look): client skips token overrides & wallpaper. */
export const NATIVE_PACK: PackManifest = {
  schemaVersion: 1,
  id: NATIVE_PACK_ID,
  name: '官方原版',
  nameEn: 'DSH Native',
  glyph: '原',
  poem: '回到 DSH 最初的样子',
  version: '1.0.0',
  kind: 'theme',
  license: 'MIT',
  author: { name: 'DSH' },
  description: 'DSH 原生配色与界面，不叠加主题染色和壁纸，随时一键切回。',
  tags: { mood: [], time: [], season: [] },
  tokens: BASE_TOKENS,
  changelog: 'v0.4.4：新增官方原版主题，透传 DSH 宿主自身外观。',
}

/** Placeholder manifest for "跟随壁纸" until the client derives the palette from the current wallpaper. */
export const AUTO_PACK_PLACEHOLDER: PackManifest = {
  schemaVersion: 1,
  id: AUTO_THEME_ID,
  name: '跟随壁纸',
  nameEn: 'Wallpaper Synced',
  glyph: '随',
  poem: '取壁纸一隅，染满窗颜色',
  version: '1.0.0',
  kind: 'theme',
  license: 'MIT',
  author: { name: 'Vyra', url: 'https://github.com/lanxiake/dsh-vyra-plugins' },
  description: '实时读取当前壁纸的主色，自动生成协调的浅色 / 深色主题配色，换壁纸即换主题。',
  tags: { mood: ['calm'], time: ['day'], season: ['spring'] },
  tokens: BASE_TOKENS,
  changelog: 'v0.4.4：新增跟随壁纸，按当前壁纸主色动态生成主题配色。',
}

export const SPECIAL_PACKS: PackManifest[] = [NATIVE_PACK, AUTO_PACK_PLACEHOLDER]

/**
 * The 4 curated packs bundled inside the client bundle: first paint never waits
 * on the network or the host. Each ships a distinct interaction skin.
 */
export const BUILTIN_PACK_IDS: readonly string[] = [...CURATED_PACK_IDS]

export const BUILTIN_PACKS: PackManifest[] = BUILTIN_PACK_IDS
  .map(id => OFFICIAL_BY_ID.get(id))
  .filter((p): p is PackManifest => p !== undefined)

export const BUILTIN_BY_ID: ReadonlyMap<string, PackManifest> = new Map(BUILTIN_PACKS.map(p => [p.id, p]))

/** Packs the auto rules / mood picker may choose from (never special modes). */
export const SELECTABLE_PACKS: PackManifest[] = BUILTIN_PACKS
