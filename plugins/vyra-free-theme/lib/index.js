// src/index.ts
import { existsSync as existsSync4, mkdirSync as mkdirSync3, readdirSync as readdirSync2, readFileSync as readFileSync3, writeFileSync as writeFileSync3 } from "node:fs";
import { dirname as dirname2, join as join3 } from "node:path";
import { fileURLToPath } from "node:url";

// src/meta.ts
var PLUGIN_ID = "dsh-vyra-free-theme";
var PLUGIN_VERSION = "0.4.12";
var API_PREFIX = "/api/vyra-theme";
var ROUTES = {
  state: `${API_PREFIX}/state`,
  apply: `${API_PREFIX}/apply`,
  tick: `${API_PREFIX}/tick`,
  install: `${API_PREFIX}/install`,
  uninstall: `${API_PREFIX}/uninstall`,
  market: `${API_PREFIX}/market`,
  asset: `${API_PREFIX}/asset`,
  upload: `${API_PREFIX}/upload`,
  wpInstall: `${API_PREFIX}/wp-install`,
  wpRemove: `${API_PREFIX}/wp-remove`,
  wpTags: `${API_PREFIX}/wp-tags`
};

// src/shared/packs.ts
var CURATED_PACK_IDS = [
  "official.ripple",
  "official.lavender",
  "official.amber",
  "official.cinnabar"
];
var DEFAULT_PACK_ID = "official.ripple";
var NATIVE_PACK_ID = "official.native";
var AUTO_THEME_ID = "auto.wallpaper";
var SPECIAL_PACK_IDS = [NATIVE_PACK_ID, AUTO_THEME_ID];
var OFFICIAL_PACKS = [
  {
    "schemaVersion": 1,
    "id": "official.mist",
    "name": "\u9EDB\u84DD",
    "nameEn": "Mist",
    "glyph": "\u9EDB",
    "poem": "\u5C71\u8272\u6709\u65E0\u4E2D",
    "version": "1.1.0",
    "kind": "theme",
    "license": "MIT",
    "author": {
      "name": "Vyra",
      "url": "https://github.com/lanxiake/dsh-vyra-plugins"
    },
    "minApp": "0.3.0",
    "description": "\u6668\u96FE\u91CC\u7684\u8FDC\u5C71\u84DD\u7070\uFF0C\u5B89\u9759\u8010\u770B\uFF0C\u9002\u5408\u6574\u65E5\u957F\u65F6\u95F4\u4E66\u5199\u3002",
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
    "changelog": "v1.1.0\uFF1Av0.4 \u914D\u8272\u91CD\u5851\uFF0C\u63D0\u9AD8\u5E95\u8272\u4E0E\u5F3A\u8C03\u8272\u7684\u5F69\u5EA6\uFF0C\u58C1\u7EB8\u6539\u4E3A\u72EC\u7ACB\u58C1\u7EB8\u5E93\u3002"
  },
  {
    "schemaVersion": 1,
    "id": "official.cinnabar",
    "name": "\u6731\u7802",
    "nameEn": "Cinnabar",
    "glyph": "\u6731",
    "poem": "\u65E5\u51FA\u6C5F\u82B1\u7EA2\u80DC\u706B",
    "version": "1.1.0",
    "kind": "theme",
    "license": "MIT",
    "author": {
      "name": "Vyra",
      "url": "https://github.com/lanxiake/dsh-vyra-plugins"
    },
    "minApp": "0.3.0",
    "description": "\u6731\u7802\u7EA2\uFF0C\u9192\u76EE\u800C\u4E0D\u523A\u773C\uFF0C\u9002\u5408\u6E05\u6668\u4E0E\u8282\u5E86\u6C14\u6C1B\u3002",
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
    "changelog": "v1.1.0\uFF1Av0.4 \u914D\u8272\u91CD\u5851\uFF0C\u63D0\u9AD8\u5E95\u8272\u4E0E\u5F3A\u8C03\u8272\u7684\u5F69\u5EA6\uFF0C\u58C1\u7EB8\u6539\u4E3A\u72EC\u7ACB\u58C1\u7EB8\u5E93\u3002"
  },
  {
    "schemaVersion": 1,
    "id": "official.petal",
    "name": "\u6843\u592D",
    "nameEn": "Petal",
    "glyph": "\u6843",
    "poem": "\u707C\u707C\u5176\u534E",
    "version": "1.1.0",
    "kind": "theme",
    "license": "MIT",
    "author": {
      "name": "Vyra",
      "url": "https://github.com/lanxiake/dsh-vyra-plugins"
    },
    "minApp": "0.3.0",
    "description": "\u6625\u65E5\u6843\u7C89\uFF0C\u67D4\u548C\u6E29\u6696\uFF0C\u9002\u5408\u660E\u4EAE\u7684\u65E9\u6668\u3002",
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
    "changelog": "v1.1.0\uFF1Av0.4 \u914D\u8272\u91CD\u5851\uFF0C\u63D0\u9AD8\u5E95\u8272\u4E0E\u5F3A\u8C03\u8272\u7684\u5F69\u5EA6\uFF0C\u58C1\u7EB8\u6539\u4E3A\u72EC\u7ACB\u58C1\u7EB8\u5E93\u3002"
  },
  {
    "schemaVersion": 1,
    "id": "official.ripple",
    "name": "\u5929\u9752",
    "nameEn": "Ripple",
    "glyph": "\u5929",
    "poem": "\u96E8\u8FC7\u5929\u9752\u4E91\u7834\u5904",
    "version": "1.1.0",
    "kind": "theme",
    "license": "MIT",
    "author": {
      "name": "Vyra",
      "url": "https://github.com/lanxiake/dsh-vyra-plugins"
    },
    "minApp": "0.3.0",
    "description": "\u96E8\u8FC7\u5929\u9752\u7684\u6C5D\u7A91\u8272\uFF0C\u6E05\u900F\u4E13\u6CE8\uFF0C\u9002\u5408\u767D\u5929\u5DE5\u4F5C\u3002",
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
    "changelog": "v1.1.0\uFF1Av0.4 \u914D\u8272\u91CD\u5851\uFF0C\u63D0\u9AD8\u5E95\u8272\u4E0E\u5F3A\u8C03\u8272\u7684\u5F69\u5EA6\uFF0C\u58C1\u7EB8\u6539\u4E3A\u72EC\u7ACB\u58C1\u7EB8\u5E93\u3002"
  },
  {
    "schemaVersion": 1,
    "id": "official.sage",
    "name": "\u7AF9\u9752",
    "nameEn": "Sage",
    "glyph": "\u7AF9",
    "poem": "\u7EFF\u7AF9\u7317\u7317",
    "version": "1.1.0",
    "kind": "theme",
    "license": "MIT",
    "author": {
      "name": "Vyra",
      "url": "https://github.com/lanxiake/dsh-vyra-plugins"
    },
    "minApp": "0.3.0",
    "description": "\u7AF9\u9752\u7070\u7EFF\uFF0C\u514B\u5236\u62A4\u773C\uFF0C\u662F\u957F\u65F6\u95F4\u4E13\u6CE8\u7684\u9ED8\u8BA4\u4E4B\u9009\u3002",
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
    "changelog": "v1.1.0\uFF1Av0.4 \u914D\u8272\u91CD\u5851\uFF0C\u63D0\u9AD8\u5E95\u8272\u4E0E\u5F3A\u8C03\u8272\u7684\u5F69\u5EA6\uFF0C\u58C1\u7EB8\u6539\u4E3A\u72EC\u7ACB\u58C1\u7EB8\u5E93\u3002"
  },
  {
    "schemaVersion": 1,
    "id": "official.stone",
    "name": "\u8D6D\u77F3",
    "nameEn": "Stone",
    "glyph": "\u8D6D",
    "poem": "\u79CB\u5C71\u655B\u4F59\u7167",
    "version": "1.1.0",
    "kind": "theme",
    "license": "MIT",
    "author": {
      "name": "Vyra",
      "url": "https://github.com/lanxiake/dsh-vyra-plugins"
    },
    "minApp": "0.3.0",
    "description": "\u8D6D\u77F3\u6696\u7070\uFF0C\u5E26\u4E00\u70B9\u79CB\u65E5\u4F59\u6656\u7684\u6C89\u9759\u3002",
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
    "changelog": "v1.1.0\uFF1Av0.4 \u914D\u8272\u91CD\u5851\uFF0C\u63D0\u9AD8\u5E95\u8272\u4E0E\u5F3A\u8C03\u8272\u7684\u5F69\u5EA6\uFF0C\u58C1\u7EB8\u6539\u4E3A\u72EC\u7ACB\u58C1\u7EB8\u5E93\u3002"
  },
  {
    "schemaVersion": 1,
    "id": "official.lapis",
    "name": "\u9752\u91D1",
    "nameEn": "Lapis",
    "glyph": "\u91D1",
    "poem": "\u78A7\u6D77\u9752\u5929\u591C\u591C\u5FC3",
    "version": "1.1.0",
    "kind": "theme",
    "license": "MIT",
    "author": {
      "name": "Vyra",
      "url": "https://github.com/lanxiake/dsh-vyra-plugins"
    },
    "minApp": "0.3.0",
    "description": "\u9752\u91D1\u77F3\u84DD\uFF0C\u591C\u8272\u91CC\u6700\u7A33\u7684\u4E00\u5757\u6DF1\u84DD\u3002",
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
    "changelog": "v1.1.0\uFF1Av0.4 \u914D\u8272\u91CD\u5851\uFF0C\u63D0\u9AD8\u5E95\u8272\u4E0E\u5F3A\u8C03\u8272\u7684\u5F69\u5EA6\uFF0C\u58C1\u7EB8\u6539\u4E3A\u72EC\u7ACB\u58C1\u7EB8\u5E93\u3002"
  },
  {
    "schemaVersion": 1,
    "id": "official.amber",
    "name": "\u7425\u73C0",
    "nameEn": "Amber",
    "glyph": "\u7425",
    "poem": "\u7389\u7897\u76DB\u6765\u7425\u73C0\u5149",
    "version": "1.1.0",
    "kind": "theme",
    "license": "MIT",
    "author": {
      "name": "Vyra",
      "url": "https://github.com/lanxiake/dsh-vyra-plugins"
    },
    "minApp": "0.3.0",
    "description": "\u7425\u73C0\u6696\u91D1\uFF0C\u9EC4\u660F\u5230\u591C\u665A\u7684\u6696\u8C03\u966A\u4F34\u3002",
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
    "changelog": "v1.1.0\uFF1Av0.4 \u914D\u8272\u91CD\u5851\uFF0C\u63D0\u9AD8\u5E95\u8272\u4E0E\u5F3A\u8C03\u8272\u7684\u5F69\u5EA6\uFF0C\u58C1\u7EB8\u6539\u4E3A\u72EC\u7ACB\u58C1\u7EB8\u5E93\u3002"
  },
  {
    "schemaVersion": 1,
    "id": "official.aurora",
    "name": "\u843D\u971E",
    "nameEn": "Afterglow",
    "glyph": "\u971E",
    "poem": "\u843D\u971E\u4E0E\u5B64\u9E5C\u9F50\u98DE",
    "version": "1.1.0",
    "kind": "theme",
    "license": "MIT",
    "author": {
      "name": "Vyra",
      "url": "https://github.com/lanxiake/dsh-vyra-plugins"
    },
    "minApp": "0.3.0",
    "description": "\u843D\u971E\u91D1\u6A59\uFF0C\u665A\u971E\u505C\u7559\u5728\u5C4F\u5E55\u4E0A\u7684\u989C\u8272\u3002",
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
    "changelog": "v1.1.0\uFF1Av0.4 \u914D\u8272\u91CD\u5851\uFF0C\u63D0\u9AD8\u5E95\u8272\u4E0E\u5F3A\u8C03\u8272\u7684\u5F69\u5EA6\uFF0C\u58C1\u7EB8\u6539\u4E3A\u72EC\u7ACB\u58C1\u7EB8\u5E93\u3002"
  },
  {
    "schemaVersion": 1,
    "id": "official.lavender",
    "name": "\u9752\u83B2",
    "nameEn": "Lavender",
    "glyph": "\u83B2",
    "poem": "\u6E05\u6C34\u51FA\u8299\u84C9",
    "version": "1.1.0",
    "kind": "theme",
    "license": "MIT",
    "author": {
      "name": "Vyra",
      "url": "https://github.com/lanxiake/dsh-vyra-plugins"
    },
    "minApp": "0.3.0",
    "description": "\u9752\u83B2\u7070\u7D2B\uFF0C\u5B89\u9759\u3001\u5E26\u4E00\u70B9\u521B\u4F5C\u6B32\u3002",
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
    "changelog": "v1.1.0\uFF1Av0.4 \u914D\u8272\u91CD\u5851\uFF0C\u63D0\u9AD8\u5E95\u8272\u4E0E\u5F3A\u8C03\u8272\u7684\u5F69\u5EA6\uFF0C\u58C1\u7EB8\u6539\u4E3A\u72EC\u7ACB\u58C1\u7EB8\u5E93\u3002"
  },
  {
    "schemaVersion": 1,
    "id": "official.mint",
    "name": "\u8349\u8272",
    "nameEn": "Mint",
    "glyph": "\u8349",
    "poem": "\u8349\u8272\u9065\u770B\u8FD1\u5374\u65E0",
    "version": "1.1.0",
    "kind": "theme",
    "license": "MIT",
    "author": {
      "name": "Vyra",
      "url": "https://github.com/lanxiake/dsh-vyra-plugins"
    },
    "minApp": "0.3.0",
    "description": "\u8349\u8272\u5AE9\u7EFF\uFF0C\u6E05\u6668\u63D0\u795E\u3001\u6625\u590F\u7686\u5B9C\u3002",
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
    "changelog": "v1.1.0\uFF1Av0.4 \u914D\u8272\u91CD\u5851\uFF0C\u63D0\u9AD8\u5E95\u8272\u4E0E\u5F3A\u8C03\u8272\u7684\u5F69\u5EA6\uFF0C\u58C1\u7EB8\u6539\u4E3A\u72EC\u7ACB\u58C1\u7EB8\u5E93\u3002"
  },
  {
    "schemaVersion": 1,
    "id": "official.tangerine",
    "name": "\u6A59\u9EC4",
    "nameEn": "Tangerine",
    "glyph": "\u6A59",
    "poem": "\u6700\u662F\u6A59\u9EC4\u6A58\u7EFF\u65F6",
    "version": "1.1.0",
    "kind": "theme",
    "license": "MIT",
    "author": {
      "name": "Vyra",
      "url": "https://github.com/lanxiake/dsh-vyra-plugins"
    },
    "minApp": "0.3.0",
    "description": "\u6A59\u9EC4\u6B63\u6A59\uFF0C\u660E\u5FEB\u6709\u6D3B\u529B\uFF0C\u9002\u5408\u767D\u5929\u7684\u597D\u5FC3\u60C5\u3002",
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
    "changelog": "v1.1.0\uFF1Av0.4 \u914D\u8272\u91CD\u5851\uFF0C\u63D0\u9AD8\u5E95\u8272\u4E0E\u5F3A\u8C03\u8272\u7684\u5F69\u5EA6\uFF0C\u58C1\u7EB8\u6539\u4E3A\u72EC\u7ACB\u58C1\u7EB8\u5E93\u3002"
  },
  {
    "schemaVersion": 1,
    "id": "official.silverrose",
    "name": "\u94F6\u7EA2",
    "nameEn": "Silver Rose",
    "glyph": "\u94F6",
    "poem": "\u94F6\u70DB\u79CB\u5149\u51B7\u753B\u5C4F",
    "version": "1.1.0",
    "kind": "theme",
    "license": "MIT",
    "author": {
      "name": "Vyra",
      "url": "https://github.com/lanxiake/dsh-vyra-plugins"
    },
    "minApp": "0.3.0",
    "description": "\u94F6\u7EA2\u73AB\u7C89\uFF0C\u51AC\u65E5\u591C\u91CC\u7684\u4E00\u70B9\u8282\u65E5\u611F\u3002",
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
    "changelog": "v1.1.0\uFF1Av0.4 \u914D\u8272\u91CD\u5851\uFF0C\u63D0\u9AD8\u5E95\u8272\u4E0E\u5F3A\u8C03\u8272\u7684\u5F69\u5EA6\uFF0C\u58C1\u7EB8\u6539\u4E3A\u72EC\u7ACB\u58C1\u7EB8\u5E93\u3002"
  },
  {
    "schemaVersion": 1,
    "id": "official.dawn",
    "name": "\u7C89\u971E",
    "nameEn": "Dawn",
    "glyph": "\u6653",
    "poem": "\u6653\u770B\u7EA2\u6E7F\u5904",
    "version": "1.1.0",
    "kind": "theme",
    "license": "MIT",
    "author": {
      "name": "Vyra",
      "url": "https://github.com/lanxiake/dsh-vyra-plugins"
    },
    "minApp": "0.3.0",
    "description": "\u7C89\u971E\u73CA\u745A\uFF0C\u50CF\u6E05\u6668\u7B2C\u4E00\u7F15\u5149\u3002",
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
    "changelog": "v1.1.0\uFF1Av0.4 \u914D\u8272\u91CD\u5851\uFF0C\u63D0\u9AD8\u5E95\u8272\u4E0E\u5F3A\u8C03\u8272\u7684\u5F69\u5EA6\uFF0C\u58C1\u7EB8\u6539\u4E3A\u72EC\u7ACB\u58C1\u7EB8\u5E93\u3002"
  },
  {
    "schemaVersion": 1,
    "id": "official.osmanthus",
    "name": "\u8F7B\u9EC4",
    "nameEn": "Osmanthus",
    "glyph": "\u6842",
    "poem": "\u6697\u6DE1\u8F7B\u9EC4\u4F53\u6027\u67D4",
    "version": "1.1.0",
    "kind": "theme",
    "license": "MIT",
    "author": {
      "name": "Vyra",
      "url": "https://github.com/lanxiake/dsh-vyra-plugins"
    },
    "minApp": "0.3.0",
    "description": "\u8F7B\u9EC4\u6842\u8272\uFF0C\u79CB\u65E5\u5348\u540E\u7684\u6696\u610F\u3002",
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
    "changelog": "v1.1.0\uFF1Av0.4 \u914D\u8272\u91CD\u5851\uFF0C\u63D0\u9AD8\u5E95\u8272\u4E0E\u5F3A\u8C03\u8272\u7684\u5F69\u5EA6\uFF0C\u58C1\u7EB8\u6539\u4E3A\u72EC\u7ACB\u58C1\u7EB8\u5E93\u3002"
  }
];
var OFFICIAL_BY_ID = new Map(OFFICIAL_PACKS.map((p) => [p.id, p]));
var BASE_TOKENS = JSON.parse(JSON.stringify(OFFICIAL_BY_ID.get("official.ripple").tokens));
var NATIVE_PACK = {
  schemaVersion: 1,
  id: NATIVE_PACK_ID,
  name: "\u5B98\u65B9\u539F\u7248",
  nameEn: "DSH Native",
  glyph: "\u539F",
  poem: "\u56DE\u5230 DSH \u6700\u521D\u7684\u6837\u5B50",
  version: "1.0.0",
  kind: "theme",
  license: "MIT",
  author: { name: "DSH" },
  description: "DSH \u539F\u751F\u914D\u8272\u4E0E\u754C\u9762\uFF0C\u4E0D\u53E0\u52A0\u4E3B\u9898\u67D3\u8272\u548C\u58C1\u7EB8\uFF0C\u968F\u65F6\u4E00\u952E\u5207\u56DE\u3002",
  tags: { mood: [], time: [], season: [] },
  tokens: BASE_TOKENS,
  changelog: "v0.4.4\uFF1A\u65B0\u589E\u5B98\u65B9\u539F\u7248\u4E3B\u9898\uFF0C\u900F\u4F20 DSH \u5BBF\u4E3B\u81EA\u8EAB\u5916\u89C2\u3002"
};
var AUTO_PACK_PLACEHOLDER = {
  schemaVersion: 1,
  id: AUTO_THEME_ID,
  name: "\u8DDF\u968F\u58C1\u7EB8",
  nameEn: "Wallpaper Synced",
  glyph: "\u968F",
  poem: "\u53D6\u58C1\u7EB8\u4E00\u9685\uFF0C\u67D3\u6EE1\u7A97\u989C\u8272",
  version: "1.0.0",
  kind: "theme",
  license: "MIT",
  author: { name: "Vyra", url: "https://github.com/lanxiake/dsh-vyra-plugins" },
  description: "\u5B9E\u65F6\u8BFB\u53D6\u5F53\u524D\u58C1\u7EB8\u7684\u4E3B\u8272\uFF0C\u81EA\u52A8\u751F\u6210\u534F\u8C03\u7684\u6D45\u8272 / \u6DF1\u8272\u4E3B\u9898\u914D\u8272\uFF0C\u6362\u58C1\u7EB8\u5373\u6362\u4E3B\u9898\u3002",
  tags: { mood: ["calm"], time: ["day"], season: ["spring"] },
  tokens: BASE_TOKENS,
  changelog: "v0.4.4\uFF1A\u65B0\u589E\u8DDF\u968F\u58C1\u7EB8\uFF0C\u6309\u5F53\u524D\u58C1\u7EB8\u4E3B\u8272\u52A8\u6001\u751F\u6210\u4E3B\u9898\u914D\u8272\u3002"
};
var SPECIAL_PACKS = [NATIVE_PACK, AUTO_PACK_PLACEHOLDER];
var BUILTIN_PACK_IDS = [...CURATED_PACK_IDS];
var BUILTIN_PACKS = BUILTIN_PACK_IDS.map((id) => OFFICIAL_BY_ID.get(id)).filter((p) => p !== void 0);
var BUILTIN_BY_ID = new Map(BUILTIN_PACKS.map((p) => [p.id, p]));

// src/shared/types.ts
var MOODS = ["calm", "focus", "energetic", "warm", "melancholy", "festive"];
var TIMES = ["morning", "day", "dusk", "night"];
var SEASONS = ["spring", "summer", "autumn", "winter"];
var AUTO_TRIGGERS = ["mood", "time", "season", "interval"];
var INTERVAL_MINUTES = [5, 15, 30, 60, 120];

// src/shared/schema.ts
var LIMITS = {
  manifestBytes: 64 * 1024,
  nameLength: 40,
  idLength: 64,
  versionLength: 24,
  gradientLength: 2e3,
  fileLength: 120,
  packsPerIndex: 2e3,
  wallpapersPerIndex: 500,
  wallpaperBytes: 80 * 1024 * 1024
};
var ID_RE = /^[a-z][a-z0-9-]*(\.[a-z0-9][a-z0-9-]*)+$/;
var VERSION_RE = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;
var SHA256_RE = /^[a-f0-9]{64}$/;
var FILE_RE = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;
var isRecord = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
var isStr = (v, max = 200) => typeof v === "string" && v.length > 0 && v.length <= max;
var isEnumArray = (v, allowed) => Array.isArray(v) && v.length <= allowed.length && v.every((x) => typeof x === "string" && allowed.includes(x));
function isSafePackPath(path) {
  if (typeof path !== "string" || path.length === 0 || path.length > LIMITS.fileLength) return false;
  if (!FILE_RE.test(path)) return false;
  if (path.includes("..") || path.includes("//") || path.startsWith("/")) return false;
  return true;
}
function checkTokens(raw, errors) {
  if (!isRecord(raw)) {
    errors.push("tokens: must be an object");
    return false;
  }
  const stringFields = ["accentL", "accentD", "morandi", "bgL", "bgD", "txL", "txD", "sfL", "sfD", "sf2L", "sf2D"];
  let ok = true;
  for (const f of stringFields) {
    if (!isStr(raw[f], 80)) {
      errors.push(`tokens.${f}: missing or too long`);
      ok = false;
    }
  }
  for (const f of ["motionL", "motionD"]) {
    const arr = raw[f];
    if (!Array.isArray(arr) || arr.length !== 3 || !arr.every((x) => isStr(x, 80))) {
      errors.push(`tokens.${f}: must be an array of 3 strings`);
      ok = false;
    }
  }
  const all = [...stringFields.map((f) => raw[f]), ...Array.isArray(raw.motionL) ? raw.motionL : [], ...Array.isArray(raw.motionD) ? raw.motionD : []];
  if (all.some((v) => typeof v === "string" && /[;{}<>]/.test(v))) {
    errors.push("tokens: value contains forbidden characters");
    ok = false;
  }
  return ok;
}
function checkWallpaper(raw, label, errors) {
  if (!isRecord(raw)) {
    errors.push(`${label}: must be an object`);
    return false;
  }
  const type = raw.type;
  if (type === "gradient") {
    if (!isStr(raw.value, LIMITS.gradientLength) || /[;{}<>]/.test(raw.value)) {
      errors.push(`${label}.value: invalid gradient`);
      return false;
    }
    return true;
  }
  if (type === "image" || type === "video") {
    if (!isSafePackPath(raw.file)) {
      errors.push(`${label}.file: unsafe or missing file path`);
      return false;
    }
    return true;
  }
  errors.push(`${label}.type: must be gradient | image | video`);
  return false;
}
function validatePackManifest(raw) {
  const errors = [];
  if (!isRecord(raw)) return { ok: false, errors: ["manifest: must be a JSON object"] };
  if (raw.schemaVersion !== 1) errors.push("schemaVersion: must be 1");
  const id = raw.id;
  if (!isStr(id, LIMITS.idLength) || !ID_RE.test(id)) errors.push("id: invalid (expected namespace.name, lowercase)");
  if (!isStr(raw.name, LIMITS.nameLength)) errors.push("name: missing or too long");
  if (raw.nameEn !== void 0 && !isStr(raw.nameEn, LIMITS.nameLength)) errors.push("nameEn: invalid");
  if (raw.glyph !== void 0 && !isStr(raw.glyph, 4)) errors.push("glyph: invalid");
  if (raw.poem !== void 0 && !isStr(raw.poem, 60)) errors.push("poem: invalid");
  if (raw.description !== void 0 && !isStr(raw.description, 300)) errors.push("description: invalid");
  if (!isStr(raw.version, LIMITS.versionLength) || !VERSION_RE.test(raw.version)) errors.push("version: invalid semver");
  if (raw.kind !== "theme") errors.push('kind: must be "theme"');
  if (!isStr(raw.license, 60)) errors.push("license: missing");
  if (!isRecord(raw.author) || !isStr(raw.author.name, 60)) errors.push("author.name: missing");
  if (raw.minApp !== void 0 && (!isStr(raw.minApp, LIMITS.versionLength) || !VERSION_RE.test(raw.minApp))) errors.push("minApp: invalid semver");
  if (raw.defaultWallpaper !== void 0 && (!isStr(raw.defaultWallpaper, LIMITS.idLength) || !ID_RE.test(raw.defaultWallpaper))) errors.push("defaultWallpaper: invalid");
  const tags = raw.tags;
  if (!isRecord(tags)) {
    errors.push("tags: must be an object");
  } else {
    if (!isEnumArray(tags.mood, MOODS)) errors.push(`tags.mood: subset of ${MOODS.join("|")}`);
    if (!isEnumArray(tags.time, TIMES)) errors.push(`tags.time: subset of ${TIMES.join("|")}`);
    if (!isEnumArray(tags.season, SEASONS)) errors.push(`tags.season: subset of ${SEASONS.join("|")}`);
  }
  checkTokens(raw.tokens, errors);
  if (raw.wallpaper !== void 0) {
    if (!isRecord(raw.wallpaper)) {
      errors.push("wallpaper: must be an object");
    } else {
      for (const mode of ["light", "dark"]) {
        const ref = raw.wallpaper[mode];
        if (ref === void 0) continue;
        if (checkWallpaper(ref, `wallpaper.${mode}`, errors)) {
          if (ref.credit !== void 0 && !isStr(ref.credit, 160)) errors.push(`wallpaper.${mode}.credit: invalid`);
          if (ref.license !== void 0 && !isStr(ref.license, 60)) errors.push(`wallpaper.${mode}.license: invalid`);
        }
      }
    }
  }
  if (raw.changelog !== void 0 && !isStr(raw.changelog, 400)) errors.push("changelog: invalid");
  return errors.length === 0 ? { ok: true, value: raw, errors } : { ok: false, errors };
}
function validateMarketEntry(raw) {
  const errors = [];
  if (!isRecord(raw)) return { ok: false, errors: ["entry: must be an object"] };
  if (!isStr(raw.id, LIMITS.idLength) || !ID_RE.test(raw.id)) errors.push("id: invalid");
  if (!isStr(raw.name, LIMITS.nameLength)) errors.push("name: missing");
  if (!isStr(raw.version, LIMITS.versionLength) || !VERSION_RE.test(raw.version)) errors.push("version: invalid");
  if (raw.kind !== "theme") errors.push('kind: must be "theme"');
  if (typeof raw.size !== "number" || !Number.isFinite(raw.size) || raw.size <= 0 || raw.size > 40 * 1024 * 1024) errors.push("size: invalid");
  if (typeof raw.sha256 !== "string" || !SHA256_RE.test(raw.sha256)) errors.push("sha256: invalid");
  if (!isStr(raw.url, 300) || /[<>"']/.test(raw.url) || raw.url.includes("..")) errors.push("url: invalid");
  if (raw.tags !== void 0) {
    if (!isRecord(raw.tags) || !isEnumArray(raw.tags.mood, MOODS) || !isEnumArray(raw.tags.time, TIMES) || !isEnumArray(raw.tags.season, SEASONS)) {
      errors.push("tags: invalid");
    }
  }
  return errors.length === 0 ? { ok: true, value: raw, errors } : { ok: false, errors };
}
function checkWallpaperTags(raw, errors, label) {
  if (!isRecord(raw)) {
    errors.push(`${label}: must be an object`);
    return false;
  }
  if (!isEnumArray(raw.mood, MOODS)) errors.push(`${label}.mood: subset of ${MOODS.join("|")}`);
  if (!isEnumArray(raw.time, TIMES)) errors.push(`${label}.time: subset of ${TIMES.join("|")}`);
  if (!isEnumArray(raw.season, SEASONS)) errors.push(`${label}.season: subset of ${SEASONS.join("|")}`);
  return true;
}
function checkPreview(raw, errors, label) {
  if (raw === void 0) return true;
  if (!isRecord(raw) || !isStr(raw.top, 80) || !isStr(raw.bottom, 80) || /[;{}<>]/.test(raw.top + raw.bottom)) {
    errors.push(`${label}: must be { top, bottom } CSS colours`);
    return false;
  }
  return true;
}
var WALLPAPER_KINDS = ["image", "video"];
function validateWallpaperMeta(raw) {
  const errors = [];
  if (!isRecord(raw)) return { ok: false, errors: ["wallpaper: must be an object"] };
  if (!isStr(raw.id, LIMITS.idLength) || !ID_RE.test(raw.id)) errors.push("id: invalid");
  if (!isStr(raw.name, LIMITS.nameLength)) errors.push("name: missing");
  if (raw.poem !== void 0 && !isStr(raw.poem, 60)) errors.push("poem: invalid");
  if (!WALLPAPER_KINDS.includes(raw.kind)) errors.push("kind: must be image | video");
  if (!["builtin", "market", "user"].includes(raw.source)) errors.push("source: invalid");
  if (!isStr(raw.version, LIMITS.versionLength) || !VERSION_RE.test(raw.version)) errors.push("version: invalid semver");
  if (!isSafePackPath(raw.file)) errors.push("file: unsafe or missing path");
  if (raw.thumb !== void 0 && !isSafePackPath(raw.thumb)) errors.push("thumb: unsafe path");
  checkWallpaperTags(raw.tags, errors, "tags");
  if (raw.theme !== void 0 && (!isStr(raw.theme, LIMITS.idLength) || !ID_RE.test(raw.theme))) errors.push("theme: invalid");
  if (raw.official !== void 0 && typeof raw.official !== "boolean") errors.push("official: must be boolean");
  if (raw.credit !== void 0 && !isStr(raw.credit, 160)) errors.push("credit: invalid");
  if (raw.license !== void 0 && !isStr(raw.license, 60)) errors.push("license: invalid");
  checkPreview(raw.preview, errors, "preview");
  return errors.length === 0 ? { ok: true, value: raw, errors } : { ok: false, errors };
}
function validateMarketWallpaperEntry(raw) {
  const errors = [];
  if (!isRecord(raw)) return { ok: false, errors: ["entry: must be an object"] };
  if (!isStr(raw.id, LIMITS.idLength) || !ID_RE.test(raw.id) || !raw.id.startsWith("market.")) errors.push("id: invalid (market.<name>)");
  if (!isStr(raw.name, LIMITS.nameLength)) errors.push("name: missing");
  if (raw.poem !== void 0 && !isStr(raw.poem, 60)) errors.push("poem: invalid");
  if (!WALLPAPER_KINDS.includes(raw.kind)) errors.push("kind: must be image | video");
  if (!isStr(raw.version, LIMITS.versionLength) || !VERSION_RE.test(raw.version)) errors.push("version: invalid");
  if (typeof raw.size !== "number" || !Number.isFinite(raw.size) || raw.size <= 0 || raw.size > LIMITS.wallpaperBytes) errors.push("size: invalid");
  if (typeof raw.sha256 !== "string" || !SHA256_RE.test(raw.sha256)) errors.push("sha256: invalid");
  if (!isStr(raw.url, 300) || /[<>"']/.test(raw.url) || raw.url.includes("..")) errors.push("url: invalid");
  if (raw.thumb !== void 0 && (!isStr(raw.thumb, 300) || /[<>"']/.test(raw.thumb) || raw.thumb.includes(".."))) errors.push("thumb: invalid");
  if (raw.thumbSha256 !== void 0 && (typeof raw.thumbSha256 !== "string" || !SHA256_RE.test(raw.thumbSha256))) errors.push("thumbSha256: invalid");
  checkWallpaperTags(raw.tags, errors, "tags");
  if (raw.theme !== void 0 && (!isStr(raw.theme, LIMITS.idLength) || !ID_RE.test(raw.theme))) errors.push("theme: invalid");
  if (raw.official !== void 0 && typeof raw.official !== "boolean") errors.push("official: must be boolean");
  if (raw.credit !== void 0 && !isStr(raw.credit, 160)) errors.push("credit: invalid");
  if (raw.license !== void 0 && !isStr(raw.license, 60)) errors.push("license: invalid");
  if (raw.duration !== void 0 && (typeof raw.duration !== "number" || !Number.isFinite(raw.duration) || raw.duration <= 0 || raw.duration > 3600)) errors.push("duration: invalid");
  checkPreview(raw.preview, errors, "preview");
  return errors.length === 0 ? { ok: true, value: raw, errors } : { ok: false, errors };
}
function validateMarketIndex(raw) {
  const errors = [];
  if (!isRecord(raw)) return { ok: false, errors: ["index: must be a JSON object"] };
  if (raw.schemaVersion !== 1 && raw.schemaVersion !== 2) errors.push("schemaVersion: must be 1 or 2");
  if (!isStr(raw.generatedAt, 40)) errors.push("generatedAt: missing");
  if (raw.baseUrl !== void 0 && !isStr(raw.baseUrl, 300)) errors.push("baseUrl: invalid");
  if (raw.revoked !== void 0 && !(Array.isArray(raw.revoked) && raw.revoked.every((x) => typeof x === "string" && x.length <= 120))) errors.push("revoked: invalid");
  if (!Array.isArray(raw.packs)) {
    errors.push("packs: must be an array");
  } else if (raw.packs.length > LIMITS.packsPerIndex) {
    errors.push("packs: too many entries");
  } else {
    raw.packs.forEach((p, i) => {
      const r = validateMarketEntry(p);
      if (!r.ok) errors.push(`packs[${i}]: ${r.errors.join("; ")}`);
    });
  }
  if (raw.wallpapers !== void 0) {
    if (raw.schemaVersion !== 2) errors.push("wallpapers: requires schemaVersion 2");
    if (!Array.isArray(raw.wallpapers)) errors.push("wallpapers: must be an array");
    else if (raw.wallpapers.length > LIMITS.wallpapersPerIndex) errors.push("wallpapers: too many entries");
    else {
      const seen = /* @__PURE__ */ new Set();
      raw.wallpapers.forEach((w, i) => {
        const r = validateMarketWallpaperEntry(w);
        if (!r.ok) errors.push(`wallpapers[${i}]: ${r.errors.join("; ")}`);
        else if (seen.has(r.value.id)) errors.push(`wallpapers[${i}]: duplicate id ${r.value.id}`);
        else seen.add(r.value.id);
      });
    }
  }
  return errors.length === 0 ? { ok: true, value: raw, errors } : { ok: false, errors };
}
function isAutoTrigger(v) {
  return typeof v === "string" && AUTO_TRIGGERS.includes(v);
}

// src/shared/rules.ts
function periodOf(date) {
  const h = date.getHours();
  if (h >= 6 && h < 11) return "morning";
  if (h >= 11 && h < 17) return "day";
  if (h >= 17 && h < 20) return "dusk";
  return "night";
}
function seasonOf(date) {
  const m = date.getMonth();
  if (m >= 2 && m <= 4) return "spring";
  if (m >= 5 && m <= 7) return "summer";
  if (m >= 8 && m <= 10) return "autumn";
  return "winter";
}
function intervalSlot(now, minutes) {
  const span = Math.max(1, Math.min(24 * 60, Math.round(minutes))) * 6e4;
  return Math.floor(now / span);
}
function hashSeed(input) {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = a + 1831565813 >>> 0;
    let t = a;
    t = Math.imul(t ^ t >>> 15, t | 1);
    t ^= t + Math.imul(t ^ t >>> 7, t | 61);
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
function currentSlotKey(state, now) {
  const date = typeof now === "number" ? new Date(now) : now;
  const t = state.auto.triggers;
  const parts = [];
  if (t.includes("mood")) parts.push(`m${state.auto.mood ?? "-"}`);
  if (t.includes("time")) parts.push(`t${periodOf(date)}`);
  if (t.includes("season")) parts.push(`s${seasonOf(date)}`);
  if (t.includes("interval")) parts.push(`i${intervalSlot(date.getTime(), state.auto.intervalMinutes)}`);
  return parts.join("|") || "none";
}
function seededPick(items, key) {
  const rand = mulberry32(hashSeed(key))();
  const index = Math.min(items.length - 1, Math.floor(rand * items.length));
  return items[index];
}
function pickByMood(candidates, mood, salt = "", exclude = []) {
  if (!candidates.length) return null;
  let pool = candidates.filter((c) => c.tags.mood.includes(mood));
  if (pool.length === 0) pool = candidates;
  if (exclude.length > 0 && pool.length > exclude.length) {
    const excluded = new Set(exclude);
    pool = pool.filter((c) => !excluded.has(c.id));
  }
  return seededPick(pool, `mood|${mood}|${salt}|${pool.map((c) => c.id).join(",")}`);
}

// src/shared/wallpapers.ts
var CREDIT = "Vyra \u753B\u5BA4 \xB7 \u539F\u521B AI \u7ED8\u4F5C";
var LICENSE = "CC0-1.0";
var DEFAULT_WALLPAPER_ID = "wp.rain-window-video";
var SEEDS = [
  // ── 背景壁纸（10 组静态图；动态版按需从官方市场下载） ──
  {
    id: "wp.rain-window",
    key: "rain-window",
    name: "\u96E8\u591C\u7A97\u53F0",
    poem: "\u96E8\u843D\u7A97\u6CBF\uFF0C\u706F\u706B\u672A\u7720",
    size: 207768,
    tags: { mood: ["calm", "melancholy"], time: ["night"], season: ["summer", "autumn"] },
    preview: { top: "#495dad", bottom: "#ad4997" }
  },
  {
    id: "wp.rain-window-video",
    key: "rain-window-video",
    name: "\u96E8\u591C\u7A97\u53F0 \xB7 \u52A8\u6001",
    poem: "\u96E8\u58F0\u672A\u6B47\uFF0C\u706F\u8FD8\u4EAE\u7740",
    kind: "video",
    duration: 5.1,
    size: 3267906,
    tags: { mood: ["calm", "melancholy"], time: ["night"], season: ["summer", "autumn"] },
    preview: { top: "#495dad", bottom: "#ad4997" }
  },
  {
    id: "wp.star-whale",
    key: "star-whale",
    name: "\u661F\u6CB3\u9CB8\u68A6",
    poem: "\u4E91\u6D77\u6709\u9CB8\uFF0C\u8F7D\u661F\u800C\u884C",
    size: 172312,
    tags: { mood: ["calm", "warm"], time: ["night", "morning"], season: ["summer"] },
    preview: { top: "#64b3ef", bottom: "#5b89d9" }
  },
  {
    id: "wp.aurora-cabin",
    key: "aurora-cabin",
    name: "\u6781\u5149\u6728\u5C4B",
    poem: "\u6781\u5149\u4E3A\u5E55\uFF0C\u96EA\u591C\u6709\u706F",
    size: 243787,
    tags: { mood: ["calm", "warm"], time: ["night"], season: ["winter"] },
    preview: { top: "#0947ad", bottom: "#376ead" }
  },
  {
    id: "wp.seaside-train",
    key: "seaside-train",
    name: "\u6D77\u8FB9\u5217\u8F66",
    poem: "\u665A\u98CE\u4E0E\u6D77\uFF0C\u8F7D\u4E00\u7A0B\u971E\u5149",
    theme: "official.cinnabar",
    size: 276544,
    tags: { mood: ["warm", "energetic"], time: ["dusk"], season: ["summer", "autumn"] },
    preview: { top: "#fe8b6b", bottom: "#4c7cb5" }
  },
  {
    id: "wp.sakura-stream",
    key: "sakura-stream",
    name: "\u6A31\u6EAA\u6625\u6653",
    poem: "\u4E00\u6EAA\u6625\u6C34\uFF0C\u4E24\u5CB8\u6A31\u96EA",
    size: 216644,
    tags: { mood: ["warm", "calm"], time: ["morning", "day"], season: ["spring"] },
    preview: { top: "#6bfe6b", bottom: "#6bfe73" }
  },
  {
    id: "wp.moonlit-rooftop",
    key: "moonlit-rooftop",
    name: "\u6708\u591C\u5929\u53F0",
    poem: "\u4EBA\u95F4\u706F\u706B\uFF0C\u5934\u9876\u660E\u6708",
    theme: "official.lavender",
    size: 155466,
    tags: { mood: ["calm", "melancholy"], time: ["night"], season: ["summer", "autumn"] },
    preview: { top: "#1626ad", bottom: "#1229ad" }
  },
  {
    id: "wp.ink-bamboo",
    key: "ink-bamboo",
    name: "\u58A8\u7AF9\u4E91\u95E8",
    poem: "\u7AF9\u5F71\u626B\u9636\uFF0C\u4E91\u6DF1\u4E0D\u77E5\u5904",
    size: 228881,
    tags: { mood: ["focus", "calm"], time: ["morning", "day"], season: ["spring", "summer"] },
    preview: { top: "#49ad6e", bottom: "#61c051" }
  },
  {
    id: "wp.deepsea-library",
    key: "deepsea-library",
    name: "\u6DF1\u6D77\u4E66\u623F",
    poem: "\u6DF1\u84DD\u4E4B\u4E0B\uFF0C\u4E00\u706F\u5982\u8C46",
    theme: "official.ripple",
    size: 266025,
    tags: { mood: ["focus", "calm"], time: ["day", "night"], season: ["summer"] },
    preview: { top: "#0172b7", bottom: "#015ead" }
  },
  {
    id: "wp.autumn-glasshouse",
    key: "autumn-glasshouse",
    name: "\u79CB\u65E5\u6696\u623F",
    poem: "\u971C\u53F6\u6EE1\u7A97\uFF0C\u6696\u706F\u4E00\u76CF",
    theme: "official.amber",
    size: 280477,
    tags: { mood: ["warm", "calm"], time: ["day", "dusk"], season: ["autumn"] },
    preview: { top: "#be834d", bottom: "#ad632c" }
  },
  {
    id: "wp.cyber-rain-cafe",
    key: "cyber-rain-cafe",
    name: "\u96E8\u591C\u5496\u5561\u5C4B",
    poem: "\u96E8\u58F0\u4F5C\u4F34\uFF0C\u706F\u706B\u53EF\u4EB2",
    size: 351630,
    tags: { mood: ["warm", "calm"], time: ["night"], season: ["autumn", "winter"] },
    preview: { top: "#1b6dad", bottom: "#2c6fad" }
  },
  // ── 霓虹开机系列（10 组纯黑底线稿点亮上色终帧；动态版按需从官方市场下载） ──
  {
    id: "wp.whale-girl",
    key: "whale-girl",
    name: "\u9CB8\u5C3E\u5C11\u5973",
    poem: "\u9713\u8679\u521D\u9192\uFF0C\u9CB8\u5C3E\u6447\u66F3",
    size: 251840,
    tags: { mood: ["energetic", "calm"], time: ["night"], season: ["winter"] },
    preview: { top: "#5a79d6", bottom: "#0e30ad" }
  },
  {
    id: "wp.star-whale-neon",
    key: "star-whale-neon",
    name: "\u661F\u6CB3\u5DE8\u9CB8",
    poem: "\u661F\u6CB3\u4E4B\u4E0A\uFF0C\u5DE8\u9CB8\u7741\u773C",
    size: 224179,
    tags: { mood: ["energetic", "calm"], time: ["night"], season: ["winter"] },
    preview: { top: "#5b8ee8", bottom: "#1f46ad" }
  },
  {
    id: "wp.mecha-koi",
    key: "mecha-koi",
    name: "\u673A\u68B0\u9526\u9CA4",
    poem: "\u9CDE\u5149\u7535\u8DEF\uFF0C\u597D\u8FD0\u5F00\u573A",
    size: 267309,
    tags: { mood: ["energetic", "festive"], time: ["night"], season: ["spring"] },
    preview: { top: "#77ad49", bottom: "#49ad49" }
  },
  {
    id: "wp.cyber-swordgirl",
    key: "cyber-swordgirl",
    name: "\u8D5B\u535A\u5251\u5BA2",
    poem: "\u5251\u6C14\u9752\u84DD\uFF0C\u591C\u96E8\u65E0\u58F0",
    size: 190118,
    tags: { mood: ["energetic", "focus"], time: ["night"], season: ["winter"] },
    preview: { top: "#4981ad", bottom: "#3a8dad" }
  },
  {
    id: "wp.astral-phoenix",
    key: "astral-phoenix",
    name: "\u661F\u706B\u51E4\u51F0",
    poem: "\u661F\u706B\u71C3\u7FFC\uFF0C\u6D85\u69C3\u800C\u751F",
    size: 249685,
    tags: { mood: ["energetic", "festive"], time: ["night"], season: ["summer"] },
    preview: { top: "#43c1bb", bottom: "#4db867" }
  },
  {
    id: "wp.astro-cat",
    key: "astro-cat",
    name: "\u5B87\u822A\u732B",
    poem: "\u6234\u597D\u661F\u73AF\uFF0C\u53BB\u6458\u661F\u661F",
    size: 181258,
    tags: { mood: ["warm", "energetic"], time: ["night"], season: ["autumn"] },
    preview: { top: "#dbb55c", bottom: "#d57659" }
  },
  {
    id: "wp.sky-train",
    key: "sky-train",
    name: "\u661F\u9645\u5217\u8F66",
    poem: "\u6CBF\u661F\u8F68\u9A76\u6765\uFF0C\u8F7D\u4E00\u7A0B\u94F6\u6CB3",
    size: 326216,
    tags: { mood: ["energetic", "calm"], time: ["night"], season: ["winter"] },
    preview: { top: "#2345ad", bottom: "#49a8ad" }
  },
  {
    id: "wp.cyber-samurai",
    key: "cyber-samurai",
    name: "\u673A\u68B0\u6B66\u58EB",
    poem: "\u5200\u6620\u9713\u8679\uFF0C\u72D0\u9762\u65E0\u58F0",
    size: 284504,
    tags: { mood: ["focus", "energetic"], time: ["night"], season: ["autumn"] },
    preview: { top: "#49ad8a", bottom: "#49ad79" }
  },
  {
    id: "wp.jellyfish-girl",
    key: "jellyfish-girl",
    name: "\u6C34\u6BCD\u5C11\u5973",
    poem: "\u5FAE\u5149\u5982\u6C34\uFF0C\u6D6E\u6E38\u661F\u6D77",
    size: 255955,
    tags: { mood: ["calm", "warm"], time: ["night"], season: ["summer"] },
    preview: { top: "#68aef7", bottom: "#3158ad" }
  },
  {
    id: "wp.starlight-gate",
    key: "starlight-gate",
    name: "\u4E1C\u65B9\u661F\u95E8",
    poem: "\u661F\u95E8\u6D1E\u5F00\uFF0C\u5DE8\u9CB8\u6E38\u51FA",
    size: 399380,
    tags: { mood: ["festive", "energetic"], time: ["night"], season: ["winter"] },
    preview: { top: "#49a3ad", bottom: "#2784ad" }
  }
];
var BUILTIN_WALLPAPERS = SEEDS.map((s) => {
  const kind = s.kind ?? "image";
  return {
    id: s.id,
    name: s.name,
    poem: s.poem,
    kind,
    source: "builtin",
    version: "1.0.0",
    file: `${s.key}.${kind === "video" ? "mp4" : "jpg"}`,
    thumb: `thumbs/${s.key}.jpg`,
    tags: s.tags,
    ...s.theme ? { theme: s.theme } : {},
    ...s.duration ? { duration: s.duration } : {},
    ...s.size ? { size: s.size } : {},
    credit: CREDIT,
    license: LICENSE,
    preview: s.preview
  };
});
var BUILTIN_WALLPAPER_IDS = BUILTIN_WALLPAPERS.map((w) => w.id);
function builtinWallpaper(id) {
  return BUILTIN_WALLPAPERS.find((w) => w.id === id);
}
function wallpaperSourceOf(id) {
  if (id.startsWith("wp.")) return "builtin";
  if (id.startsWith("market.")) return "market";
  if (id.startsWith("upload.")) return "user";
  return null;
}

// src/shared/state.ts
var STATE_SCHEMA_VERSION = 3;
var MAX_HISTORY = 50;
var DEFAULT_INTERVAL_MINUTES = 60;
var DEFAULT_AVOID_RECENT = 3;
var DEFAULT_WALLPAPER_OPACITY = 80;
var MAX_WALLPAPER_OPACITY = 100;
var DEFAULT_TRIGGERS = ["time", "season", "interval"];
var DEFAULT_BOOT_ANIMATION_ID = "wp.rain-window-video";
var MAX_BOOT_PLAYS = 5;
var DEFAULT_BOOT_ANIMATION = () => ({ enabled: true, id: DEFAULT_BOOT_ANIMATION_ID, plays: 1, skippable: true });
var PACK_ID_RE = /^[a-z][a-z0-9-]*(\.[a-z0-9][a-z0-9-]*)+$/;
var VERSION_RE2 = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;
var MODES = ["system", "light", "dark"];
function defaultState() {
  return {
    schemaVersion: STATE_SCHEMA_VERSION,
    active: DEFAULT_PACK_ID,
    themeMode: "system",
    wallpaperEnabled: true,
    wallpaperTakeover: true,
    // v0.4.4: fresh installs start with the bundled 5s video wallpaper pinned.
    wallpaperId: DEFAULT_WALLPAPER_ID,
    wallpaperOpacity: DEFAULT_WALLPAPER_OPACITY,
    auto: {
      enabled: true,
      triggers: [...DEFAULT_TRIGGERS],
      mood: null,
      intervalMinutes: DEFAULT_INTERVAL_MINUTES,
      avoidRecent: DEFAULT_AVOID_RECENT
    },
    lockUntil: 0,
    lastSlotKey: "",
    history: [],
    installed: {},
    installedWallpapers: {},
    moodCareEnabled: true,
    bootAnimation: DEFAULT_BOOT_ANIMATION()
  };
}
var isRecord2 = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
function normalizeHistoryEntry(raw) {
  if (!isRecord2(raw)) return null;
  if (typeof raw.at !== "string" || typeof raw.from !== "string" || typeof raw.to !== "string") return null;
  if (typeof raw.trigger !== "string" || typeof raw.ok !== "boolean") return null;
  if (raw.at.length > 40 || raw.from.length > 80 || raw.to.length > 80 || raw.trigger.length > 120) return null;
  return { at: raw.at, from: raw.from, to: raw.to, trigger: raw.trigger, ok: raw.ok };
}
var MIGRATIONS = {
  // 0 → 1: legacy (pre-rewrite) state files had unrelated shapes; keep only what maps cleanly.
  0: (raw) => ({ ...raw, schemaVersion: 1 }),
  // 1 → 2: wallpapers became a first-class catalog. v1 shipped gradients with the
  // wallpaper layer off by default, so upgrade turns the layer on (follow-the-theme).
  1: (raw) => ({
    ...raw,
    schemaVersion: 2,
    wallpaperEnabled: true,
    wallpaperId: null,
    installedWallpapers: {}
  }),
  // 2 → 3: the scrim knob (`wallpaperDim`, 0-60) was replaced by a direct wallpaper
  // opacity (`wallpaperOpacity`, 0-100): the wallpaper layer now fades itself over the
  // theme base colour instead of dimming behind a scrim.
  2: (raw) => {
    const { wallpaperDim: _legacyDim, ...rest } = raw;
    return { ...rest, schemaVersion: 3, wallpaperOpacity: DEFAULT_WALLPAPER_OPACITY };
  }
};
function normalizeState(raw) {
  const base = defaultState();
  if (!isRecord2(raw)) return base;
  let working = raw;
  let version = typeof working.schemaVersion === "number" ? working.schemaVersion : 0;
  if (version !== STATE_SCHEMA_VERSION) {
    let guard = 0;
    while (version < STATE_SCHEMA_VERSION && guard < 8) {
      const step = MIGRATIONS[version];
      if (!step) break;
      working = step(working);
      version = typeof working.schemaVersion === "number" ? working.schemaVersion : version + 1;
      guard += 1;
    }
    if (version !== STATE_SCHEMA_VERSION) return base;
  }
  const next = { ...base };
  if (typeof working.active === "string" && PACK_ID_RE.test(working.active) && working.active.length <= 64) next.active = working.active;
  if (typeof working.themeMode === "string" && MODES.includes(working.themeMode)) next.themeMode = working.themeMode;
  if (typeof working.wallpaperEnabled === "boolean") next.wallpaperEnabled = working.wallpaperEnabled;
  if (typeof working.wallpaperTakeover === "boolean") next.wallpaperTakeover = working.wallpaperTakeover;
  if (working.wallpaperId === null) next.wallpaperId = null;
  else if (typeof working.wallpaperId === "string" && PACK_ID_RE.test(working.wallpaperId) && working.wallpaperId.length <= 64) next.wallpaperId = working.wallpaperId;
  if (typeof working.wallpaperOpacity === "number" && Number.isFinite(working.wallpaperOpacity)) {
    next.wallpaperOpacity = Math.max(0, Math.min(MAX_WALLPAPER_OPACITY, Math.round(working.wallpaperOpacity)));
  }
  if (typeof working.lockUntil === "number" && Number.isFinite(working.lockUntil) && working.lockUntil >= 0) next.lockUntil = working.lockUntil;
  if (typeof working.lastSlotKey === "string" && working.lastSlotKey.length <= 200) next.lastSlotKey = working.lastSlotKey;
  if (typeof working.marketUrl === "string" && /^https?:\/\//.test(working.marketUrl) && working.marketUrl.length <= 300) next.marketUrl = working.marketUrl;
  if (isRecord2(working.auto)) {
    const a = working.auto;
    if (typeof a.enabled === "boolean") next.auto.enabled = a.enabled;
    if (Array.isArray(a.triggers)) {
      next.auto.triggers = [...new Set(a.triggers.filter(isAutoTrigger))];
    }
    if (a.mood === null || typeof a.mood === "string" && MOODS.includes(a.mood)) {
      next.auto.mood = a.mood;
    }
    if (typeof a.intervalMinutes === "number" && INTERVAL_MINUTES.includes(a.intervalMinutes)) {
      next.auto.intervalMinutes = a.intervalMinutes;
    }
    if (typeof a.avoidRecent === "number" && Number.isFinite(a.avoidRecent)) {
      next.auto.avoidRecent = Math.max(0, Math.min(20, Math.trunc(a.avoidRecent)));
    }
  }
  if (Array.isArray(working.history)) {
    next.history = working.history.map(normalizeHistoryEntry).filter((e) => e !== null).slice(-MAX_HISTORY);
  }
  if (isRecord2(working.installed)) {
    for (const [id, ver] of Object.entries(working.installed)) {
      if (PACK_ID_RE.test(id) && typeof ver === "string" && VERSION_RE2.test(ver)) next.installed[id] = ver;
    }
  }
  if (isRecord2(working.installedWallpapers)) {
    for (const [id, ver] of Object.entries(working.installedWallpapers)) {
      if (PACK_ID_RE.test(id) && typeof ver === "string" && VERSION_RE2.test(ver)) next.installedWallpapers[id] = ver;
    }
  }
  if (typeof working.moodCareEnabled === "boolean") next.moodCareEnabled = working.moodCareEnabled;
  if (isRecord2(working.bootAnimation)) {
    const b = working.bootAnimation;
    if (typeof b.enabled === "boolean") next.bootAnimation.enabled = b.enabled;
    if (typeof b.id === "string" && PACK_ID_RE.test(b.id) && b.id.length <= 64) next.bootAnimation.id = b.id;
    if (typeof b.plays === "number" && Number.isFinite(b.plays)) {
      next.bootAnimation.plays = Math.max(1, Math.min(MAX_BOOT_PLAYS, Math.round(b.plays)));
    }
    if (typeof b.skippable === "boolean") next.bootAnimation.skippable = b.skippable;
  }
  return next;
}
function pushHistory(state, entry) {
  return { ...state, history: [...state.history, entry].slice(-MAX_HISTORY) };
}
function recordInstalled(state, id, version) {
  return { ...state, installed: { ...state.installed, [id]: version } };
}
function recordUninstalled(state, id, fallbackId = DEFAULT_PACK_ID) {
  const installed = { ...state.installed };
  delete installed[id];
  return { ...state, installed, active: state.active === id ? fallbackId : state.active };
}
function resolveWallpaperId(wallpaperId, knownIds) {
  if (!wallpaperId) return null;
  const known = new Set(knownIds);
  return known.has(wallpaperId) ? wallpaperId : null;
}

// src/shared/mood-map.ts
var CARE_MOODS = {
  sad: ["melancholy", "calm"],
  anxious: ["calm", "focus"],
  tired: ["warm", "calm"],
  angry: ["melancholy", "calm"],
  happy: ["energetic", "warm"],
  calm: ["calm"],
  lonely: ["warm", "melancholy"],
  festive: ["festive", "energetic"],
  focused: ["focus", "calm"],
  morning: ["energetic", "calm"]
};
var FILENAME_RULES = [
  { re: /(海边|海|日落|晚霞|sunset|beach|sea)/i, mood: ["warm", "energetic"], time: ["dusk"] },
  { re: /(雨|rain)/i, mood: ["melancholy", "calm"], time: ["night"] },
  { re: /(夜|moon|月|星)/i, mood: ["calm", "melancholy"], time: ["night"] },
  { re: /(樱|花|春|sakura|blossom)/i, mood: ["warm", "calm"], season: ["spring"], time: ["morning"] },
  { re: /(秋|枫|稻|autumn)/i, mood: ["warm", "calm"], season: ["autumn"] },
  { re: /(雪|冬|极光|winter|snow)/i, mood: ["calm", "warm"], season: ["winter"], time: ["night"] },
  { re: /(夏|summer)/i, mood: ["warm", "energetic"], season: ["summer"] },
  { re: /(竹|专注|书房|library|focus)/i, mood: ["focus", "calm"] },
  { re: /(节|庆|灯|firework|festive)/i, mood: ["festive", "energetic"] },
  { re: /(咖啡|暖|灯火|cafe)/i, mood: ["warm", "calm"], time: ["night"] },
  { re: /(清晨|日出|morning|dawn)/i, mood: ["energetic", "calm"], time: ["morning"] }
];
function sceneKey(id) {
  if (id.startsWith("upload.")) return id;
  return id.replace(/^(wp|market)\./, "").replace(/-video$/, "");
}
function moodsForCare(emotion) {
  return CARE_MOODS[emotion] ?? ["calm"];
}
function uniq(items) {
  return [...new Set(items)];
}
function emptyTags() {
  return { mood: [], time: [], season: [] };
}
function withInferredTags(wp) {
  if (wp.tags?.mood?.length) return wp;
  const inferred = inferTagsFromFilename(`${wp.name ?? ""} ${wp.file ?? ""} ${wp.id ?? ""}`);
  return { ...wp, tags: mergeTags(wp.tags, inferred) };
}
function inferTagsFromFilename(name2) {
  const tags = emptyTags();
  const text = String(name2 ?? "");
  for (const rule of FILENAME_RULES) {
    if (!rule.re.test(text)) continue;
    if (rule.mood) tags.mood.push(...rule.mood);
    if (rule.time) tags.time.push(...rule.time);
    if (rule.season) tags.season.push(...rule.season);
  }
  tags.mood = uniq(tags.mood).filter((m) => MOODS.includes(m)).slice(0, 3);
  tags.time = uniq(tags.time).filter((t) => TIMES.includes(t));
  tags.season = uniq(tags.season).filter((s) => SEASONS.includes(s));
  return tags;
}
function mergeTags(...parts) {
  const tags = emptyTags();
  for (const part of parts) {
    if (!part) continue;
    if (part.mood) tags.mood.push(...part.mood);
    if (part.time) tags.time.push(...part.time);
    if (part.season) tags.season.push(...part.season);
  }
  tags.mood = uniq(tags.mood).filter((m) => MOODS.includes(m)).slice(0, 3);
  tags.time = uniq(tags.time).filter((t) => TIMES.includes(t));
  tags.season = uniq(tags.season).filter((s) => SEASONS.includes(s));
  if (tags.mood.length === 0) tags.mood = ["calm"];
  return tags;
}
function videoOfScene(pool, id) {
  const key = sceneKey(id);
  return pool.find((w) => w.kind === "video" && sceneKey(w.id) === key);
}
function scoreWallpaper(wp, moods, opts) {
  let score = 0;
  let moodHit = false;
  for (const mood of moods) {
    if (wp.tags.mood.includes(mood)) {
      score += 4;
      moodHit = true;
    }
  }
  if (opts.time && wp.tags.time.includes(opts.time)) score += 1;
  if (opts.season && wp.tags.season.includes(opts.season)) score += 1;
  if (opts.preferVideo !== false && wp.kind === "video" && moodHit) score += 3;
  if (wp.source === "user" && wp.tags.mood.length > 0) score += 1;
  return score;
}
function pickWallpaperForMoods(pool, moods, opts = {}) {
  if (!pool.length || !moods.length) return void 0;
  const excluded = new Set(opts.exclude ?? []);
  const usable = pool.map(withInferredTags).filter((w) => !excluded.has(w.id));
  if (opts.preferredId) {
    const preferred = usable.find((w) => w.id === opts.preferredId);
    if (opts.preferVideo !== false) {
      const video = videoOfScene(usable, opts.preferredId);
      if (video) return video;
    }
    if (preferred) return preferred;
  }
  const matched = usable.filter((wp) => moods.some((mood) => wp.tags.mood.includes(mood)));
  const rankPool = matched.length > 0 ? matched : usable;
  const ranked = rankPool.map((wp) => ({ wp, score: scoreWallpaper(wp, moods, opts) })).filter((row) => row.score > 0).sort((a, b) => b.score - a.score || a.wp.id.localeCompare(b.wp.id));
  if (ranked.length === 0) {
    const videos = rankPool.filter((w) => w.kind === "video");
    return opts.preferVideo !== false && videos[0] || rankPool[0];
  }
  const best = ranked[0].score;
  const tied = ranked.filter((row) => row.score === best).map((row) => row.wp);
  if (opts.preferVideo !== false) {
    const videos = tied.filter((w) => w.kind === "video");
    if (videos.length > 0) return videos[0];
  }
  return tied[0];
}
function narrowScenes(items, keep, min) {
  const hits = items.filter(keep);
  return hits.length >= min ? hits : items;
}
function pickRotatingWallpaper(state, pool, moods, now, seed) {
  const usable = pool.map(withInferredTags);
  const matched = usable.filter((wp) => moods.some((mood) => wp.tags.mood.includes(mood)));
  const scenes = /* @__PURE__ */ new Map();
  for (const wp of matched.length > 0 ? matched : usable) {
    const key = sceneKey(wp.id);
    const prev = scenes.get(key);
    if (!prev || prev.kind !== "video" && wp.kind === "video") scenes.set(key, wp);
  }
  const date = new Date(now);
  const time = periodOf(date);
  const season = seasonOf(date);
  let candidates = [...scenes.values()];
  const triggers = state.auto.triggers;
  if (triggers.includes("time")) candidates = narrowScenes(candidates, (wp) => wp.tags.time.includes(time), 2);
  if (triggers.includes("season")) candidates = narrowScenes(candidates, (wp) => wp.tags.season.includes(season), 3);
  const current = state.wallpaperId ? sceneKey(state.wallpaperId) : "";
  candidates = narrowScenes(candidates, (wp) => sceneKey(wp.id) !== current, 1);
  const rand = mulberry32(hashSeed(`wallpaper|${seed}|${candidates.length}`))();
  return candidates[Math.floor(rand * candidates.length)];
}
function pickAutoWallpaper(state, pool, packMoods, now) {
  if (!state.wallpaperId || state.wallpaperEnabled === false || state.wallpaperTakeover === false) return void 0;
  const moods = state.auto.mood ? [state.auto.mood] : packMoods?.length ? packMoods : ["calm"];
  return pickRotatingWallpaper(state, pool, moods, now, `${state.lastSlotKey}|${state.active}`);
}
function pickWallpaperForCare(mapping, pool, opts = {}) {
  if (!mapping) return void 0;
  return pickWallpaperForMoods(pool, moodsForCare(mapping.emotion), {
    preferVideo: true,
    preferredId: mapping.wallpaper,
    ...opts
  });
}
function resolveBootClipId(id, pool) {
  const current = pool.find((w) => w.id === id);
  if (current?.kind === "video") return current.id;
  if (id) {
    const video = videoOfScene(pool, id);
    if (video) return video.id;
  }
  const fallback = pool.find((w) => w.id === DEFAULT_BOOT_ANIMATION_ID && w.kind === "video") ?? pool.find((w) => w.kind === "video");
  return fallback?.id ?? "";
}

// src/host/paths.ts
import { existsSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve, sep } from "node:path";
var DATA_DIRS = {
  web: "dsh-vyra-free-theme",
  desktop: "vyra-free-theme-desktop"
};
var STATE_FILE = "state.json";
var MARKET_CACHE_FILE = "market-cache.json";
var PACKS_DIR = "packs";
var UPLOADS_DIR = "uploads";
var WALLPAPERS_DIR = "wallpapers";
var WALLPAPER_REGISTRY_FILE = "wallpapers.json";
function expandHomePath(path) {
  if (path === "~") return homedir();
  if (path.startsWith("~/") || path.startsWith("~\\")) return join(homedir(), path.slice(2));
  return path;
}
function dshHome() {
  const configured = process.env.DSH_HOME?.trim();
  return resolve(expandHomePath(configured || join(homedir(), ".dsh")));
}
function norm(p) {
  const r = resolve(p);
  return process.platform === "win32" ? r.toLowerCase() : r;
}
function hostProfileFor(root, cwd = process.cwd()) {
  return norm(cwd) === norm(join(expandHomePath(root), "profiles", "desktop")) ? "desktop" : "web";
}
function dataDirForProfile(root, profile) {
  return join(expandHomePath(root), DATA_DIRS[profile]);
}
function stateMtime(dir) {
  try {
    return statSync(join(dir, STATE_FILE)).mtimeMs;
  } catch {
    return -1;
  }
}
function autoProfile(root) {
  const rootAbs = expandHomePath(root);
  const desktopM = stateMtime(dataDirForProfile(rootAbs, "desktop"));
  const webM = stateMtime(dataDirForProfile(rootAbs, "web"));
  if (desktopM < 0 && webM < 0) {
    return existsSync(join(rootAbs, "profiles", "desktop")) ? "desktop" : "web";
  }
  return desktopM >= webM ? "desktop" : "web";
}
function resolveDataDir(env = process.env, cwd = process.cwd()) {
  const root = env.DSH_HOME?.trim() ? resolve(expandHomePath(env.DSH_HOME.trim())) : join(homedir(), ".dsh");
  const explicitDir = env.VFT_DATA_DIR?.trim();
  if (explicitDir) return resolve(expandHomePath(explicitDir));
  const forced = env.DSH_VYRA_THEME_PROFILE?.trim().toLowerCase();
  if (forced === "desktop" || forced === "web") return dataDirForProfile(root, forced);
  const profilesDir = norm(join(expandHomePath(root), "profiles"));
  const cwdNorm = norm(cwd);
  if (cwdNorm === profilesDir || cwdNorm.startsWith(profilesDir + sep)) {
    return dataDirForProfile(root, hostProfileFor(root, cwd));
  }
  return dataDirForProfile(root, autoProfile(root));
}

// src/host/store.ts
import { createHash, randomBytes } from "node:crypto";
import {
  existsSync as existsSync2,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync as statSync2,
  unlinkSync,
  writeFileSync
} from "node:fs";
import { dirname, join as join2, resolve as resolve2, sep as sep2 } from "node:path";

// src/host/zip.ts
import { deflateRawSync, inflateRawSync } from "node:zlib";
var ZipError = class extends Error {
  constructor(message) {
    super(message);
    this.name = "ZipError";
  }
};
var ZIP_LIMITS = {
  maxEntries: 64,
  maxEntryBytes: 20 * 1024 * 1024,
  maxTotalBytes: 40 * 1024 * 1024,
  maxNameLength: 160
};
var EOCD_SIG = 101010256;
var CENTRAL_SIG = 33639248;
var LOCAL_SIG = 67324752;
function isSafeZipName(name2) {
  if (name2.length === 0 || name2.length > ZIP_LIMITS.maxNameLength) return false;
  if (name2.startsWith("/") || name2.includes("\\") || name2.includes("\0")) return false;
  if (/^[A-Za-z]:/.test(name2)) return false;
  const segments = name2.split("/");
  if (segments.some((s) => s === "" || s === "." || s === "..")) return false;
  return true;
}
function findEocd(buf) {
  const min = Math.max(0, buf.length - 65535 - 22);
  for (let i = buf.length - 22; i >= min; i -= 1) {
    if (buf.readUInt32LE(i) === EOCD_SIG) return i;
  }
  return -1;
}
function readZip(buf, limits = {}) {
  const lim = { ...ZIP_LIMITS, ...limits };
  if (!Buffer.isBuffer(buf) || buf.length < 22) throw new ZipError("not a zip file (too small)");
  const eocd = findEocd(buf);
  if (eocd < 0) throw new ZipError("not a zip file (no end-of-central-directory record)");
  const disk = buf.readUInt16LE(eocd + 4);
  const cdDisk = buf.readUInt16LE(eocd + 6);
  if (disk !== 0 || cdDisk !== 0) throw new ZipError("multi-disk archives are not supported");
  const total = buf.readUInt16LE(eocd + 10);
  const cdSize = buf.readUInt32LE(eocd + 12);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  if (total === 65535 || cdSize === 4294967295 || cdOffset === 4294967295) throw new ZipError("ZIP64 archives are not supported");
  if (total > lim.maxEntries) throw new ZipError(`too many entries (${total} > ${lim.maxEntries})`);
  if (cdOffset + cdSize > buf.length) throw new ZipError("central directory out of bounds");
  const entries = [];
  const seen = /* @__PURE__ */ new Set();
  let totalBytes = 0;
  let p = cdOffset;
  for (let i = 0; i < total; i += 1) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== CENTRAL_SIG) throw new ZipError("corrupt central directory");
    const method = buf.readUInt16LE(p + 10);
    const compressedSize = buf.readUInt32LE(p + 20);
    const uncompressedSize = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOffset = buf.readUInt32LE(p + 42);
    const name2 = buf.subarray(p + 46, p + 46 + nameLen).toString("utf8");
    p += 46 + nameLen + extraLen + commentLen;
    if (!isSafeZipName(name2)) throw new ZipError(`unsafe entry name: ${JSON.stringify(name2.slice(0, 60))}`);
    if (seen.has(name2)) throw new ZipError(`duplicate entry: ${name2}`);
    seen.add(name2);
    if (method !== 0 && method !== 8) throw new ZipError(`unsupported compression method ${method} for ${name2}`);
    if (uncompressedSize > lim.maxEntryBytes) throw new ZipError(`entry too large: ${name2}`);
    totalBytes += uncompressedSize;
    if (totalBytes > lim.maxTotalBytes) throw new ZipError("archive expands beyond the total size limit");
    if (localOffset + 30 > buf.length || buf.readUInt32LE(localOffset) !== LOCAL_SIG) throw new ZipError(`bad local header for ${name2}`);
    const lNameLen = buf.readUInt16LE(localOffset + 26);
    const lExtraLen = buf.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + lNameLen + lExtraLen;
    if (dataStart + compressedSize > buf.length) throw new ZipError(`entry data out of bounds: ${name2}`);
    const raw = buf.subarray(dataStart, dataStart + compressedSize);
    let data;
    if (method === 0) {
      data = Buffer.from(raw);
    } else {
      try {
        data = inflateRawSync(raw, { maxOutputLength: lim.maxEntryBytes });
      } catch {
        throw new ZipError(`failed to inflate ${name2}`);
      }
    }
    if (data.length !== uncompressedSize) throw new ZipError(`size mismatch for ${name2}`);
    entries.push({ name: name2, data });
  }
  return entries;
}
var CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 3988292384 ^ c >>> 1 : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

// src/host/store.ts
var StoreError = class extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
    this.name = "StoreError";
  }
  code;
};
var PACK_ID_RE2 = /^[a-z][a-z0-9-]*(\.[a-z0-9][a-z0-9-]*)+$/;
var VERSION_RE3 = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;
var MAX_ARCHIVE_BYTES = 16 * 1024 * 1024;
var ALLOWED_EXACT = /* @__PURE__ */ new Set(["pack.json", "palette.json", "LICENSE", "CREDITS.md", "thumb.webp", "thumb.png", "thumb.jpg"]);
var WALLPAPER_ENTRY_RE = /^wallpapers\/[A-Za-z0-9][A-Za-z0-9._-]*\.(webp|png|jpe?g|mp4|webm)$/i;
function sha256(buf) {
  return createHash("sha256").update(buf).digest("hex");
}
function isAllowedPackEntry(name2) {
  return ALLOWED_EXACT.has(name2) || WALLPAPER_ENTRY_RE.test(name2);
}
var packsRoot = (dir) => join2(dir, PACKS_DIR);
var packDirName = (id, version) => `${id}@${version}`;
var statePath = (dir) => join2(dir, STATE_FILE);
var marketCachePath = (dir) => join2(dir, MARKET_CACHE_FILE);
var uploadsRoot = (dir) => join2(dir, UPLOADS_DIR);
var wallpapersRoot = (dir) => join2(dir, WALLPAPERS_DIR);
var wallpaperRegistryPath = (dir) => join2(dir, WALLPAPER_REGISTRY_FILE);
function readState(dir) {
  let raw;
  const file = statePath(dir);
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    try {
      raw = JSON.parse(readFileSync(`${file}.bak`, "utf8"));
    } catch {
      raw = void 0;
    }
  }
  const state = normalizeState(raw);
  const known = /* @__PURE__ */ new Set([...BUILTIN_BY_ID.keys(), ...SPECIAL_PACK_IDS, ...Object.keys(state.installed)]);
  if (!known.has(state.active)) state.active = DEFAULT_PACK_ID;
  const pinned = resolveWallpaperId(state.wallpaperId, localWallpapers(dir).map((w) => w.id));
  if (pinned !== state.wallpaperId) state.wallpaperId = pinned;
  const bootId = resolveBootClipId(state.bootAnimation.id, localWallpapers(dir));
  if (bootId && bootId !== state.bootAnimation.id) state.bootAnimation = { ...state.bootAnimation, id: bootId };
  migrateWallpaperTags(dir);
  return state;
}
function migrateWallpaperTags(dir) {
  const reg = readWallpaperRegistry(dir);
  let changed = false;
  const fill = (list) => list.map((wp) => {
    const next = withInferredTags(wp);
    if (next !== wp) changed = true;
    return next;
  });
  const user = fill(reg.user);
  const market = fill(reg.market);
  if (changed) writeWallpaperRegistry(dir, { user, market });
}
function applyMoodWallpaper(dir, moods, opts = {}) {
  const now = opts.now ?? Date.now();
  const current = readState(dir);
  const seed = opts.seed ?? new Date(now).toISOString().slice(0, 13);
  const picked = pickRotatingWallpaper(current, localWallpapers(dir), moods, now, `mood|${seed}`);
  if (!picked) return current;
  return patchState(dir, {
    wallpaperId: picked.id,
    wallpaperEnabled: true,
    wallpaperTakeover: current.wallpaperTakeover
  });
}
function rematchAutoWallpaper(dir, now) {
  const state = readState(dir);
  const pack = knownPacks(dir).find((p) => p.id === state.active);
  const picked = pickAutoWallpaper(state, localWallpapers(dir), pack?.tags.mood, now);
  return picked && picked.id !== state.wallpaperId ? patchState(dir, { wallpaperId: picked.id }) : state;
}
function writeState(dir, state) {
  mkdirSync(dir, { recursive: true });
  const normalized = normalizeState(state);
  const file = statePath(dir);
  const tmp = `${file}.tmp-${process.pid}-${randomBytes(2).toString("hex")}`;
  writeFileSync(tmp, `${JSON.stringify(normalized, null, 2)}
`, "utf8");
  try {
    if (existsSync2(file)) writeFileSync(`${file}.bak`, readFileSync(file));
  } catch {
  }
  renameSync(tmp, file);
  return normalized;
}
function readManifestAt(packDir) {
  try {
    const raw = JSON.parse(readFileSync(join2(packDir, "pack.json"), "utf8"));
    const result = validatePackManifest(raw);
    return result.ok ? result.value : null;
  } catch {
    return null;
  }
}
function installedPacks(dir) {
  const root = packsRoot(dir);
  if (!existsSync2(root)) return [];
  const out = [];
  for (const name2 of readdirSync(root).sort()) {
    if (name2.startsWith(".")) continue;
    const full = join2(root, name2);
    try {
      if (!statSync2(full).isDirectory()) continue;
    } catch {
      continue;
    }
    const manifest = readManifestAt(full);
    if (!manifest) continue;
    if (name2 !== packDirName(manifest.id, manifest.version)) continue;
    out.push(manifest);
  }
  return out;
}
function knownPacks(dir) {
  const map = new Map(BUILTIN_PACKS.map((p) => [p.id, p]));
  for (const pack of SPECIAL_PACKS) map.set(pack.id, pack);
  for (const pack of installedPacks(dir)) map.set(pack.id, pack);
  return [...map.values()];
}
function installPackBuffer(dir, buf, opts = {}) {
  if (buf.length > MAX_ARCHIVE_BYTES) throw new StoreError("unsafe-archive", "archive is larger than 16 MB");
  if (opts.expectedSha256 !== void 0) {
    const actual = sha256(buf);
    if (actual !== opts.expectedSha256.toLowerCase()) throw new StoreError("checksum", `sha256 mismatch (expected ${opts.expectedSha256}, got ${actual})`);
  }
  let entries;
  try {
    entries = readZip(buf);
  } catch (err) {
    throw new StoreError("unsafe-archive", err instanceof ZipError ? err.message : String(err));
  }
  for (const entry of entries) {
    if (!isAllowedPackEntry(entry.name)) throw new StoreError("unsafe-archive", `entry not allowed: ${entry.name}`);
  }
  const manifestEntry = entries.find((e) => e.name === "pack.json");
  if (!manifestEntry) throw new StoreError("invalid-manifest", "pack.json is missing");
  if (manifestEntry.data.length > LIMITS.manifestBytes) throw new StoreError("invalid-manifest", "pack.json is too large");
  let raw;
  try {
    raw = JSON.parse(manifestEntry.data.toString("utf8"));
  } catch {
    throw new StoreError("invalid-manifest", "pack.json is not valid JSON");
  }
  const validated = validatePackManifest(raw);
  if (!validated.ok) throw new StoreError("invalid-manifest", validated.errors.join("; "));
  const manifest = validated.value;
  if (BUILTIN_BY_ID.has(manifest.id)) throw new StoreError("builtin", `${manifest.id} is built in; nothing to install`);
  for (const mode of ["light", "dark"]) {
    const wp = manifest.wallpaper?.[mode];
    if (!wp || wp.type === "gradient") continue;
    if (!entries.some((e) => e.name === wp.file)) throw new StoreError("invalid-manifest", `wallpaper.${mode}.file is not in the archive: ${wp.file}`);
    const okExt = wp.type === "image" ? /\.(webp|png|jpe?g)$/i.test(wp.file) : /\.(mp4|webm)$/i.test(wp.file);
    if (!okExt) throw new StoreError("invalid-manifest", `wallpaper.${mode}: unsupported file type (${wp.file})`);
  }
  const root = packsRoot(dir);
  mkdirSync(root, { recursive: true });
  const finalName = packDirName(manifest.id, manifest.version);
  const staging = join2(root, `.staging-${randomBytes(6).toString("hex")}`);
  mkdirSync(staging, { recursive: true });
  try {
    for (const entry of entries) {
      const target = resolve2(staging, entry.name);
      if (!target.startsWith(`${resolve2(staging)}${sep2}`)) throw new StoreError("unsafe-archive", `path escapes staging: ${entry.name}`);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, entry.data);
    }
    for (const name2 of readdirSync(root)) {
      if (name2.startsWith(`${manifest.id}@`) && name2 !== finalName) rmSync(join2(root, name2), { recursive: true, force: true });
    }
    const dest = join2(root, finalName);
    if (existsSync2(dest)) rmSync(dest, { recursive: true, force: true });
    renameSync(staging, dest);
  } catch (err) {
    rmSync(staging, { recursive: true, force: true });
    if (err instanceof StoreError) throw err;
    throw new StoreError("io", err instanceof Error ? err.message : String(err));
  }
  const state = writeState(dir, recordInstalled(readState(dir), manifest.id, manifest.version));
  return { manifest, state };
}
function uninstallPack(dir, id) {
  if (BUILTIN_BY_ID.has(id)) throw new StoreError("builtin", `${id} is built in and cannot be uninstalled`);
  if (!PACK_ID_RE2.test(id)) throw new StoreError("invalid-argument", `invalid pack id: ${id}`);
  const root = packsRoot(dir);
  if (existsSync2(root)) {
    for (const name2 of readdirSync(root)) {
      if (name2.startsWith(`${id}@`)) rmSync(join2(root, name2), { recursive: true, force: true });
    }
  }
  let state = readState(dir);
  const from = state.active;
  state = recordUninstalled(state, id);
  if (from === id) state = pushHistory(state, { at: (/* @__PURE__ */ new Date()).toISOString(), from, to: state.active, trigger: "uninstall", ok: true });
  return writeState(dir, state);
}
function applyPackById(dir, spec, opts = {}) {
  const now = opts.now ?? Date.now();
  let state = readState(dir);
  const from = state.active;
  const known = knownPacks(dir);
  let id;
  let mood;
  if (spec.startsWith("mood:")) {
    const m = spec.slice(5);
    if (!MOODS.includes(m)) throw new StoreError("invalid-argument", `unknown mood "${m}" (expected one of ${MOODS.join(", ")})`);
    mood = m;
    const picked = pickByMood(known.filter((p) => !SPECIAL_PACK_IDS.includes(p.id)), mood, opts.seed ?? new Date(now).toISOString().slice(0, 13), [from]);
    if (!picked) throw new StoreError("not-installed", "no packs available");
    id = picked.id;
  } else {
    const special = SPECIAL_PACK_IDS.includes(spec);
    if (!special && !known.some((p) => p.id === spec)) throw new StoreError("not-installed", `pack is not installed: ${spec}`);
    id = spec;
  }
  const lockMinutes = Math.max(0, Math.min(24 * 60, opts.lockMinutes ?? 60));
  let next = {
    ...state,
    active: id,
    auto: mood ? { ...state.auto, mood } : state.auto,
    lockUntil: lockMinutes > 0 ? now + lockMinutes * 6e4 : 0
  };
  next.lastSlotKey = currentSlotKey(next, now);
  const trigger = opts.trigger ?? (mood ? `mood:${mood}` : "manual");
  if (id !== from) next = pushHistory(next, { at: new Date(now).toISOString(), from, to: id, trigger, ok: true });
  state = writeState(dir, next);
  if (mood) state = applyMoodWallpaper(dir, [mood], { seed: opts.seed, now });
  return { state, from, to: id, trigger };
}
function commitAuto(dir, input) {
  const now = input.now ?? Date.now();
  let state = readState(dir);
  if (state.lastSlotKey === input.slotKey) return state;
  state = { ...state, active: input.to, lastSlotKey: input.slotKey };
  if (input.to !== input.from || input.ok === false) {
    state = pushHistory(state, {
      at: new Date(now).toISOString(),
      from: input.from,
      to: input.to,
      trigger: `${input.trigger}${input.reason ? `:${input.reason}` : ""}`,
      ok: input.ok ?? true
    });
  }
  state = writeState(dir, state);
  return rematchAutoWallpaper(dir, now);
}
function patchState(dir, patch) {
  const current = readState(dir);
  const next = { ...current };
  if (patch.themeMode !== void 0) next.themeMode = patch.themeMode;
  if (patch.wallpaperOpacity !== void 0 && Number.isFinite(patch.wallpaperOpacity)) {
    next.wallpaperOpacity = Math.max(0, Math.min(100, Math.round(patch.wallpaperOpacity)));
  }
  if (patch.wallpaperId !== void 0) {
    if (patch.wallpaperId === null) {
      next.wallpaperId = null;
    } else if (localWallpapers(dir).some((w) => w.id === patch.wallpaperId)) {
      next.wallpaperId = patch.wallpaperId;
      next.wallpaperEnabled = true;
      if (patch.wallpaperTakeover === void 0) next.wallpaperTakeover = true;
    } else {
      throw new StoreError("not-installed", `wallpaper is not available: ${patch.wallpaperId}`);
    }
  }
  if (patch.wallpaperEnabled !== void 0) next.wallpaperEnabled = patch.wallpaperEnabled;
  if (typeof patch.wallpaperTakeover === "boolean") next.wallpaperTakeover = patch.wallpaperTakeover;
  if (patch.auto !== void 0) next.auto = { ...current.auto, ...patch.auto };
  if (typeof patch.moodCareEnabled === "boolean") next.moodCareEnabled = patch.moodCareEnabled;
  if (patch.bootAnimation !== void 0) {
    next.bootAnimation = { ...current.bootAnimation, ...patch.bootAnimation };
    const bootId = next.bootAnimation.id;
    if (bootId !== "") {
      const clip = localWallpapers(dir).find((w) => w.id === bootId);
      if (!clip) throw new StoreError("not-installed", `boot animation wallpaper is not available: ${bootId}`);
      if (clip.kind !== "video") throw new StoreError("invalid-argument", `boot animation requires a video clip: ${bootId}`);
    }
  }
  if (patch.marketUrl === null) delete next.marketUrl;
  else if (typeof patch.marketUrl === "string") next.marketUrl = patch.marketUrl;
  return writeState(dir, normalizeState(next));
}
function readWallpaperRegistry(dir) {
  const empty = { user: [], market: [] };
  try {
    const raw = JSON.parse(readFileSync(wallpaperRegistryPath(dir), "utf8"));
    if (typeof raw !== "object" || raw === null) return empty;
    const rec = raw;
    const pick = (list, source) => {
      if (!Array.isArray(list)) return [];
      const out = [];
      for (const item of list) {
        const v = validateWallpaperMeta(item);
        if (v.ok && v.value.source === source) out.push(v.value);
      }
      return out;
    };
    return { user: pick(rec.user, "user"), market: pick(rec.market, "market") };
  } catch {
    return empty;
  }
}
function writeWallpaperRegistry(dir, reg) {
  mkdirSync(dir, { recursive: true });
  const file = wallpaperRegistryPath(dir);
  const tmp = `${file}.tmp-${process.pid}-${randomBytes(2).toString("hex")}`;
  writeFileSync(tmp, `${JSON.stringify(reg, null, 2)}
`, "utf8");
  renameSync(tmp, file);
}
function localWallpapers(dir) {
  const reg = readWallpaperRegistry(dir);
  return [...BUILTIN_WALLPAPERS, ...reg.market, ...reg.user].map(withInferredTags);
}
function localWallpaper(dir, id) {
  return localWallpapers(dir).find((w) => w.id === id);
}
var UPLOAD_MAX_BYTES = 64 * 1024 * 1024;
var UPLOAD_IMAGE_MAX_BYTES = 24 * 1024 * 1024;
function detectWallpaperMedia(buf) {
  if (buf.length < 16) return null;
  const ascii = (start, end) => buf.subarray(start, end).toString("latin1");
  if (buf[0] === 255 && buf[1] === 216 && buf[2] === 255) return { kind: "image", ext: "jpg" };
  if (buf[0] === 137 && ascii(1, 4) === "PNG" && buf[4] === 13 && buf[5] === 10 && buf[6] === 26 && buf[7] === 10) return { kind: "image", ext: "png" };
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return { kind: "image", ext: "webp" };
  if (ascii(4, 8) === "ftyp") return { kind: "video", ext: "mp4" };
  if (buf[0] === 26 && buf[1] === 69 && buf[2] === 223 && buf[3] === 163) return { kind: "video", ext: "webm" };
  return null;
}
function cleanUploadName(name2, fallback) {
  const cleaned = (name2 ?? "").replace(/\.[A-Za-z0-9]{1,5}$/, "").replace(/[\u0000-\u001f<>:"/\\|?*]/g, " ").replace(/\s+/g, " ").trim().slice(0, 40);
  return cleaned.length > 0 ? cleaned : fallback;
}
function addUserWallpaper(dir, input) {
  const data = input.data;
  if (!Buffer.isBuffer(data) || data.length === 0) throw new StoreError("invalid-argument", "uploaded file is empty");
  if (data.length > UPLOAD_MAX_BYTES) throw new StoreError("invalid-argument", "file is larger than 64 MB");
  const media = detectWallpaperMedia(data);
  if (!media) throw new StoreError("invalid-argument", "\u4EC5\u652F\u6301 JPG / PNG / WebP \u56FE\u7247\u6216 MP4 / WebM \u89C6\u9891");
  if (media.kind === "image" && data.length > UPLOAD_IMAGE_MAX_BYTES) throw new StoreError("invalid-argument", "\u56FE\u7247\u4E0D\u80FD\u8D85\u8FC7 24 MB");
  const id = `upload.${Date.now().toString(36)}${randomBytes(3).toString("hex")}`;
  const file = `${id}.${media.ext}`;
  const root = uploadsRoot(dir);
  mkdirSync(root, { recursive: true });
  writeFileSync(join2(root, file), data);
  const meta = {
    id,
    name: cleanUploadName(input.name, media.kind === "image" ? "\u6211\u7684\u56FE\u7247\u58C1\u7EB8" : "\u6211\u7684\u89C6\u9891\u58C1\u7EB8"),
    kind: media.kind,
    source: "user",
    version: "1.0.0",
    file,
    tags: mergeTags(inferTagsFromFilename(input.name ?? "")),
    size: data.length
  };
  const reg = readWallpaperRegistry(dir);
  const next = { ...reg, user: [...reg.user, meta] };
  writeWallpaperRegistry(dir, next);
  let state = readState(dir);
  if (input.apply) state = patchState(dir, { wallpaperId: id, wallpaperEnabled: true });
  return { wallpaper: meta, state };
}
function updateWallpaperTags(dir, id, tags) {
  if (!id.startsWith("upload.")) throw new StoreError("invalid-argument", "only uploaded wallpapers can retag");
  const checked = mergeTags(tags);
  const reg = readWallpaperRegistry(dir);
  const idx = reg.user.findIndex((w) => w.id === id);
  if (idx < 0) throw new StoreError("not-installed", `wallpaper is not available: ${id}`);
  const nextMeta = { ...reg.user[idx], tags: checked };
  const user = [...reg.user];
  user[idx] = nextMeta;
  writeWallpaperRegistry(dir, { ...reg, user });
  return nextMeta;
}
function installMarketWallpaper(dir, pack) {
  const validated = validateMarketWallpaperEntry(pack.entry);
  if (!validated.ok) throw new StoreError("invalid-manifest", validated.errors.join("; "));
  const entry = validated.value;
  const media = pack.media;
  if (!Buffer.isBuffer(media) || media.length === 0 || media.length > LIMITS.wallpaperBytes) throw new StoreError("unsafe-archive", "wallpaper file size out of range");
  const actual = sha256(media);
  if (actual !== entry.sha256) throw new StoreError("checksum", `sha256 mismatch (expected ${entry.sha256}, got ${actual})`);
  const sniffed = detectWallpaperMedia(media);
  if (!sniffed || sniffed.kind !== entry.kind) throw new StoreError("unsafe-archive", "wallpaper file is not the declared media type");
  const wsDir = join2(wallpapersRoot(dir), entry.id);
  mkdirSync(wsDir, { recursive: true });
  const file = `wallpaper.${sniffed.ext}`;
  writeFileSync(join2(wsDir, file), media);
  let thumbFile;
  if (pack.thumb && pack.thumb.length > 0) {
    if (entry.thumbSha256 && sha256(pack.thumb) !== entry.thumbSha256) throw new StoreError("checksum", "wallpaper thumbnail checksum mismatch");
    const t = detectWallpaperMedia(pack.thumb);
    if (t && t.kind === "image") {
      thumbFile = `thumb.${t.ext}`;
      writeFileSync(join2(wsDir, thumbFile), pack.thumb);
    }
  }
  const meta = {
    id: entry.id,
    name: entry.name,
    ...entry.poem ? { poem: entry.poem } : {},
    kind: entry.kind,
    source: "market",
    version: entry.version,
    file,
    ...thumbFile ? { thumb: thumbFile } : {},
    tags: mergeTags(entry.tags, entry.tags.mood.length ? void 0 : inferTagsFromFilename(`${entry.name} ${entry.id}`)),
    ...entry.theme ? { theme: entry.theme } : {},
    ...entry.official ? { official: true } : {},
    ...entry.credit ? { credit: entry.credit } : {},
    ...entry.license ? { license: entry.license } : {},
    size: media.length,
    ...entry.duration ? { duration: entry.duration } : {},
    ...entry.preview ? { preview: entry.preview } : {}
  };
  const v = validateWallpaperMeta(meta);
  if (!v.ok) throw new StoreError("invalid-manifest", v.errors.join("; "));
  const reg = readWallpaperRegistry(dir);
  const market = [...reg.market.filter((w) => w.id !== meta.id), meta];
  writeWallpaperRegistry(dir, { ...reg, market });
  const current = readState(dir);
  const state = writeState(dir, { ...current, installedWallpapers: { ...current.installedWallpapers, [meta.id]: meta.version } });
  return { wallpaper: meta, state };
}
function removeWallpaper(dir, id) {
  if (!PACK_ID_RE2.test(id)) throw new StoreError("invalid-argument", `invalid wallpaper id: ${id}`);
  const reg = readWallpaperRegistry(dir);
  const isUser = reg.user.some((w) => w.id === id);
  const isMarket = reg.market.some((w) => w.id === id);
  if (!isUser && !isMarket) throw new StoreError("not-installed", `wallpaper is not installed: ${id}`);
  if (isUser) {
    for (const w of reg.user.filter((w2) => w2.id === id)) {
      try {
        unlinkSync(join2(uploadsRoot(dir), w.file));
      } catch {
      }
    }
    writeWallpaperRegistry(dir, { ...reg, user: reg.user.filter((w) => w.id !== id) });
  } else {
    rmSync(join2(wallpapersRoot(dir), id), { recursive: true, force: true });
    writeWallpaperRegistry(dir, { ...reg, market: reg.market.filter((w) => w.id !== id) });
  }
  const current = readState(dir);
  const installedWallpapers = { ...current.installedWallpapers };
  delete installedWallpapers[id];
  const next = {
    ...current,
    installedWallpapers,
    wallpaperId: current.wallpaperId === id ? null : current.wallpaperId
  };
  return writeState(dir, next);
}
var CONTENT_TYPES = {
  webp: "image/webp",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  mp4: "video/mp4",
  webm: "video/webm",
  json: "application/json; charset=utf-8",
  md: "text/markdown; charset=utf-8",
  txt: "text/plain; charset=utf-8"
};
function resolveAssetFile(baseDir, file) {
  if (!/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(file) || file.includes("..") || file.includes("//")) return null;
  const base = resolve2(baseDir);
  const target = resolve2(base, file);
  if (!target.startsWith(`${base}${sep2}`)) return null;
  try {
    const st = statSync2(target);
    if (!st.isFile()) return null;
    const ext = file.slice(file.lastIndexOf(".") + 1).toLowerCase();
    return { path: target, contentType: CONTENT_TYPES[ext] ?? "application/octet-stream", size: st.size };
  } catch {
    return null;
  }
}
function resolvePackAsset(dir, id, version, file) {
  if (!PACK_ID_RE2.test(id) || !VERSION_RE3.test(version)) return null;
  return resolveAssetFile(join2(packsRoot(dir), packDirName(id, version)), file);
}
function resolveAsset(dir, packageRoot, id, version, file) {
  if (!PACK_ID_RE2.test(id) || !VERSION_RE3.test(version)) return null;
  const source = wallpaperSourceOf(id);
  if (source === null) return resolvePackAsset(dir, id, version, file);
  const meta = localWallpaper(dir, id);
  if (!meta || meta.version !== version) return null;
  if (file !== meta.file && file !== meta.thumb) return null;
  if (source === "builtin") {
    if (!packageRoot) return null;
    if (builtinWallpaper(id)?.version !== version) return null;
    return resolveAssetFile(join2(packageRoot, "assets", "wallpapers"), file);
  }
  if (source === "user") return resolveAssetFile(uploadsRoot(dir), file);
  return resolveAssetFile(join2(wallpapersRoot(dir), id), file);
}

// src/host/market.ts
import { existsSync as existsSync3, mkdirSync as mkdirSync2, readFileSync as readFileSync2, renameSync as renameSync2, unlinkSync as unlinkSync2, writeFileSync as writeFileSync2 } from "node:fs";

// src/shared/market.ts
var MARKET_PATH = "lanxiake/dsh-vyra-plugins/master/docs/vyra-theme-market/index.json";
var MARKET_URL = `https://ghproxy.net/https://raw.githubusercontent.com/${MARKET_PATH}`;
var MARKET_FALLBACK_URLS = [
  `https://fastly.jsdelivr.net/gh/lanxiake/dsh-vyra-plugins@master/docs/vyra-theme-market/index.json`,
  `https://cdn.jsdelivr.net/gh/lanxiake/dsh-vyra-plugins@master/docs/vyra-theme-market/index.json`,
  `https://gcore.jsdelivr.net/gh/lanxiake/dsh-vyra-plugins@master/docs/vyra-theme-market/index.json`,
  "https://lanxiake.github.io/dsh-vyra-plugins/vyra-theme-market/index.json",
  `https://raw.githubusercontent.com/${MARKET_PATH}`
];
function isRevoked(revoked, id, version) {
  if (!revoked || revoked.length === 0) return false;
  if (revoked.includes(id)) return true;
  return version !== void 0 && revoked.includes(`${id}@${version}`);
}
function resolveEntryUrl(index, entry, indexUrl) {
  if (/^https?:\/\//i.test(entry.url)) return entry.url;
  let base = index.baseUrl;
  if (!base) {
    const u = new URL(indexUrl);
    u.search = "";
    u.hash = "";
    base = u.toString().replace(/[^/]*$/, "");
  }
  return new URL(entry.url, base.endsWith("/") ? base : `${base}/`).toString();
}
function marketUrlFor(state) {
  return state.marketUrl && /^https?:\/\//.test(state.marketUrl) ? state.marketUrl : MARKET_URL;
}
function marketUrlCandidates(state) {
  const url = marketUrlFor(state);
  return url === MARKET_URL ? [MARKET_URL, ...MARKET_FALLBACK_URLS] : [url];
}

// src/shared/market-official.generated.ts
var OFFICIAL_MARKET_WALLPAPERS = [
  {
    "id": "market.star-whale-video",
    "name": "\u661F\u6CB3\u9CB8\u68A6 \xB7 \u52A8\u6001",
    "poem": "\u661F\u6CB3\u4E4B\u4E0A\uFF0C\u5DE8\u9CB8\u6E38\u8FC7",
    "kind": "video",
    "version": "1.0.0",
    "tags": {
      "mood": [
        "calm",
        "warm"
      ],
      "time": [
        "night",
        "morning"
      ],
      "season": [
        "summer"
      ]
    },
    "official": true,
    "size": 2985317,
    "sha256": "5051164d5566fa8ce7f8b902cf9978636d88e3f4b2aac75725ff1890f0110190",
    "url": "wallpapers/star-whale-video.mp4",
    "thumb": "wallpapers/thumbs/star-whale-video.jpg",
    "thumbSha256": "6b768bf50ce52f356fbaaa113d13058d05d42b3e45e658c7e15827592ca86a7d",
    "thumbSize": 8717,
    "duration": 5.1,
    "license": "CC0-1.0",
    "credit": "Vyra \u753B\u5BA4 \xB7 \u539F\u521B AI \u7ED8\u4F5C",
    "preview": {
      "top": "#64b3ef",
      "bottom": "#5b89d9"
    }
  },
  {
    "id": "market.aurora-cabin-video",
    "name": "\u6781\u5149\u6728\u5C4B \xB7 \u52A8\u6001",
    "poem": "\u6781\u5149\u6D41\u8F6C\uFF0C\u6696\u706F\u957F\u660E",
    "kind": "video",
    "version": "1.0.0",
    "tags": {
      "mood": [
        "calm",
        "warm"
      ],
      "time": [
        "night"
      ],
      "season": [
        "winter"
      ]
    },
    "official": true,
    "size": 4043798,
    "sha256": "82b265200a0e9498b192936e296021d93fdf4c354f2c850812d69b55246f216c",
    "url": "wallpapers/aurora-cabin-video.mp4",
    "thumb": "wallpapers/thumbs/aurora-cabin-video.jpg",
    "thumbSha256": "73eed0ecea385687a52052e17749c4166d002e11416cc6d1d462621a2ea933c3",
    "thumbSize": 12203,
    "duration": 5.1,
    "license": "CC0-1.0",
    "credit": "Vyra \u753B\u5BA4 \xB7 \u539F\u521B AI \u7ED8\u4F5C",
    "preview": {
      "top": "#0947ad",
      "bottom": "#376ead"
    }
  },
  {
    "id": "market.seaside-train-video",
    "name": "\u6D77\u8FB9\u5217\u8F66 \xB7 \u52A8\u6001",
    "poem": "\u6D77\u98CE\u8F7B\u62C2\uFF0C\u665A\u971E\u6B63\u597D",
    "kind": "video",
    "version": "1.0.0",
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
    "official": true,
    "size": 4492161,
    "sha256": "d9fda36c6b3162bddfa3933ea8d70b2bef304055de95eb5d1a18702c01f58471",
    "url": "wallpapers/seaside-train-video.mp4",
    "thumb": "wallpapers/thumbs/seaside-train-video.jpg",
    "thumbSha256": "161ec16f870bf642fff3dcf50fd4eab7fd7d2562b4740a88c790c31577e19fde",
    "thumbSize": 13950,
    "duration": 5.1,
    "license": "CC0-1.0",
    "credit": "Vyra \u753B\u5BA4 \xB7 \u539F\u521B AI \u7ED8\u4F5C",
    "preview": {
      "top": "#fe8b6b",
      "bottom": "#4c7cb5"
    }
  },
  {
    "id": "market.sakura-stream-video",
    "name": "\u6A31\u6EAA\u6625\u6653 \xB7 \u52A8\u6001",
    "poem": "\u843D\u82B1\u9010\u6C34\uFF0C\u6625\u610F\u7F13\u7F13",
    "kind": "video",
    "version": "1.0.0",
    "tags": {
      "mood": [
        "warm",
        "calm"
      ],
      "time": [
        "morning",
        "day"
      ],
      "season": [
        "spring"
      ]
    },
    "official": true,
    "size": 4103404,
    "sha256": "5dd382ac3790956a12e0028ddd4f6b30543b5fbcde3aa114b4495f911339be96",
    "url": "wallpapers/sakura-stream-video.mp4",
    "thumb": "wallpapers/thumbs/sakura-stream-video.jpg",
    "thumbSha256": "b42269543e59770343cf241ec889289890fbd0729314a865b9270d8234614b2d",
    "thumbSize": 10193,
    "duration": 5.1,
    "license": "CC0-1.0",
    "credit": "Vyra \u753B\u5BA4 \xB7 \u539F\u521B AI \u7ED8\u4F5C",
    "preview": {
      "top": "#6bfe6b",
      "bottom": "#6bfe73"
    }
  },
  {
    "id": "market.moonlit-rooftop-video",
    "name": "\u6708\u591C\u5929\u53F0 \xB7 \u52A8\u6001",
    "poem": "\u6708\u8272\u5982\u6C34\uFF0C\u665A\u98CE\u4F5C\u4F34",
    "kind": "video",
    "version": "1.0.0",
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
    "official": true,
    "size": 2654169,
    "sha256": "fe6ea7c0471e88f66bc2085520401cd6297ba3678f8e3683ce320a5ef6ca3b9b",
    "url": "wallpapers/moonlit-rooftop-video.mp4",
    "thumb": "wallpapers/thumbs/moonlit-rooftop-video.jpg",
    "thumbSha256": "41ab9272ffd0857b89f37d21497b905537ef930dea8247d40c7e8f2f01482413",
    "thumbSize": 9115,
    "duration": 5.1,
    "license": "CC0-1.0",
    "credit": "Vyra \u753B\u5BA4 \xB7 \u539F\u521B AI \u7ED8\u4F5C",
    "preview": {
      "top": "#1626ad",
      "bottom": "#1229ad"
    }
  },
  {
    "id": "market.ink-bamboo-video",
    "name": "\u58A8\u7AF9\u4E91\u95E8 \xB7 \u52A8\u6001",
    "poem": "\u4E91\u7A7F\u6708\u6D1E\uFF0C\u7AF9\u5F71\u8F7B\u6447",
    "kind": "video",
    "version": "1.0.0",
    "tags": {
      "mood": [
        "focus",
        "calm"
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
    "official": true,
    "size": 3949545,
    "sha256": "df7a1d3fd43796ef8a472f9a4c45687cf4dec61c784bd24ebcf0e6237ba467fb",
    "url": "wallpapers/ink-bamboo-video.mp4",
    "thumb": "wallpapers/thumbs/ink-bamboo-video.jpg",
    "thumbSha256": "4dc0b73e0e61eed9d0eff34d011403099fe883f748a76ec569ed1603d8fb629a",
    "thumbSize": 9875,
    "duration": 5.1,
    "license": "CC0-1.0",
    "credit": "Vyra \u753B\u5BA4 \xB7 \u539F\u521B AI \u7ED8\u4F5C",
    "preview": {
      "top": "#49ad6e",
      "bottom": "#61c051"
    }
  },
  {
    "id": "market.deepsea-library-video",
    "name": "\u6DF1\u6D77\u4E66\u623F \xB7 \u52A8\u6001",
    "poem": "\u6C34\u6BCD\u6D6E\u6E38\uFF0C\u4E66\u9875\u751F\u5149",
    "kind": "video",
    "version": "1.0.0",
    "tags": {
      "mood": [
        "focus",
        "calm"
      ],
      "time": [
        "day",
        "night"
      ],
      "season": [
        "summer"
      ]
    },
    "official": true,
    "size": 3806791,
    "sha256": "b2b6279c464d275afbfe914f6e6cdd8dcc02c842a42c756d0e2905c71d7e3ad9",
    "url": "wallpapers/deepsea-library-video.mp4",
    "thumb": "wallpapers/thumbs/deepsea-library-video.jpg",
    "thumbSha256": "3d6512e5e3dfd918ea338c88d035d5bc0643a100cd0a73d209b042e07fdc06e6",
    "thumbSize": 15076,
    "duration": 5.1,
    "license": "CC0-1.0",
    "credit": "Vyra \u753B\u5BA4 \xB7 \u539F\u521B AI \u7ED8\u4F5C",
    "preview": {
      "top": "#0172b7",
      "bottom": "#015ead"
    }
  },
  {
    "id": "market.autumn-glasshouse-video",
    "name": "\u79CB\u65E5\u6696\u623F \xB7 \u52A8\u6001",
    "poem": "\u79CB\u5149\u843D\u5728\u65E7\u4E66\u9875\u4E0A",
    "kind": "video",
    "version": "1.0.0",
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
    "official": true,
    "size": 4562899,
    "sha256": "81a2a7d953d15dbd48d5e278695e9e99e28392f7408104182808c2c1c2432330",
    "url": "wallpapers/autumn-glasshouse-video.mp4",
    "thumb": "wallpapers/thumbs/autumn-glasshouse-video.jpg",
    "thumbSha256": "6f30b017779cfff47182ca4c870b71c2836fda5b991487ede28849906c1e8c65",
    "thumbSize": 13286,
    "duration": 5.1,
    "license": "CC0-1.0",
    "credit": "Vyra \u753B\u5BA4 \xB7 \u539F\u521B AI \u7ED8\u4F5C",
    "preview": {
      "top": "#be834d",
      "bottom": "#ad632c"
    }
  },
  {
    "id": "market.cyber-rain-cafe-video",
    "name": "\u96E8\u591C\u5496\u5561\u5C4B \xB7 \u52A8\u6001",
    "poem": "\u9713\u8679\u6620\u96E8\uFF0C\u5496\u5561\u6B63\u6696",
    "kind": "video",
    "version": "1.0.0",
    "tags": {
      "mood": [
        "warm",
        "calm"
      ],
      "time": [
        "night"
      ],
      "season": [
        "autumn",
        "winter"
      ]
    },
    "official": true,
    "size": 5134309,
    "sha256": "4dc176dc7c4bc1ee2d6e4d8d6e31114062b80da4cbdb4b3dd14b58fa5ce586c6",
    "url": "wallpapers/cyber-rain-cafe-video.mp4",
    "thumb": "wallpapers/thumbs/cyber-rain-cafe-video.jpg",
    "thumbSha256": "38ab388d65f187d0c9b3ef6350a3a334d893b246a6f0c8e86383c3aad4657f8c",
    "thumbSize": 22685,
    "duration": 5.1,
    "license": "CC0-1.0",
    "credit": "Vyra \u753B\u5BA4 \xB7 \u539F\u521B AI \u7ED8\u4F5C",
    "preview": {
      "top": "#1b6dad",
      "bottom": "#2c6fad"
    }
  },
  {
    "id": "market.whale-girl-video",
    "name": "\u9CB8\u5C3E\u5C11\u5973 \xB7 \u52A8\u6001",
    "poem": "\u661F\u5149\u70B9\u4EAE\uFF0C\u7741\u773C\u82CF\u9192",
    "kind": "video",
    "version": "1.0.0",
    "tags": {
      "mood": [
        "energetic",
        "calm"
      ],
      "time": [
        "night"
      ],
      "season": [
        "winter"
      ]
    },
    "official": true,
    "size": 6689834,
    "sha256": "450ea786284f23b13718d54e4951539016ab1549b06b6c4ed077d10f5ec0f74b",
    "url": "wallpapers/whale-girl-video.mp4",
    "thumb": "wallpapers/thumbs/whale-girl-video.jpg",
    "thumbSha256": "2beb69409937c1b85f079afb29822df455f0a70aa4c896f2aeaaa16713d31e5c",
    "thumbSize": 21805,
    "duration": 6.6,
    "license": "CC0-1.0",
    "credit": "Vyra \u753B\u5BA4 \xB7 \u539F\u521B AI \u7ED8\u4F5C",
    "preview": {
      "top": "#5a79d6",
      "bottom": "#0e30ad"
    }
  },
  {
    "id": "market.star-whale-neon-video",
    "name": "\u661F\u6CB3\u5DE8\u9CB8 \xB7 \u52A8\u6001",
    "poem": "\u661F\u4E91\u65CB\u8F6C\uFF0C\u5DE8\u9CB8\u82CF\u9192",
    "kind": "video",
    "version": "1.0.0",
    "tags": {
      "mood": [
        "energetic",
        "calm"
      ],
      "time": [
        "night"
      ],
      "season": [
        "winter"
      ]
    },
    "official": true,
    "size": 6997035,
    "sha256": "8d0943565ea76766b1ae934a4dae17e28be5af939cca29f7c67eecb5ee3b7816",
    "url": "wallpapers/star-whale-neon-video.mp4",
    "thumb": "wallpapers/thumbs/star-whale-neon-video.jpg",
    "thumbSha256": "439ca50ef4fdf8e133ec8c9b4e02580f0289299ee818971667aedae516c4093c",
    "thumbSize": 13598,
    "duration": 6.6,
    "license": "CC0-1.0",
    "credit": "Vyra \u753B\u5BA4 \xB7 \u539F\u521B AI \u7ED8\u4F5C",
    "preview": {
      "top": "#5b8ee8",
      "bottom": "#1f46ad"
    }
  },
  {
    "id": "market.mecha-koi-video",
    "name": "\u673A\u68B0\u9526\u9CA4 \xB7 \u52A8\u6001",
    "poem": "\u7535\u8DEF\u9CDE\u7247\uFF0C\u73AF\u7ED5\u6E38\u52A8",
    "kind": "video",
    "version": "1.0.0",
    "tags": {
      "mood": [
        "energetic",
        "festive"
      ],
      "time": [
        "night"
      ],
      "season": [
        "spring"
      ]
    },
    "official": true,
    "size": 8496703,
    "sha256": "3503d3f8e350057cb248539249c1d8b95fa7e2dc4f67e93b2e4f9622267b4149",
    "url": "wallpapers/mecha-koi-video.mp4",
    "thumb": "wallpapers/thumbs/mecha-koi-video.jpg",
    "thumbSha256": "c77059c27c2840b9af1e3d7e89110953b1c397c282d6f77fb0b5a15776a69798",
    "thumbSize": 10954,
    "duration": 6.6,
    "license": "CC0-1.0",
    "credit": "Vyra \u753B\u5BA4 \xB7 \u539F\u521B AI \u7ED8\u4F5C",
    "preview": {
      "top": "#77ad49",
      "bottom": "#49ad49"
    }
  },
  {
    "id": "market.cyber-swordgirl-video",
    "name": "\u8D5B\u535A\u5251\u5BA2 \xB7 \u52A8\u6001",
    "poem": "\u957F\u5251\u71C3\u5149\uFF0C\u4E00\u65A9\u591C\u8272",
    "kind": "video",
    "version": "1.0.0",
    "tags": {
      "mood": [
        "energetic",
        "focus"
      ],
      "time": [
        "night"
      ],
      "season": [
        "winter"
      ]
    },
    "official": true,
    "size": 6720557,
    "sha256": "4f3eb33748cd3205d96aef2082aa972df25785dd581080f518a26d469a0e5eb9",
    "url": "wallpapers/cyber-swordgirl-video.mp4",
    "thumb": "wallpapers/thumbs/cyber-swordgirl-video.jpg",
    "thumbSha256": "55c52b0f7d15f3124957e21e2859cfd631cda1db39d4fd2f9badd1e5d4e8d769",
    "thumbSize": 13764,
    "duration": 6.6,
    "license": "CC0-1.0",
    "credit": "Vyra \u753B\u5BA4 \xB7 \u539F\u521B AI \u7ED8\u4F5C",
    "preview": {
      "top": "#4981ad",
      "bottom": "#3a8dad"
    }
  },
  {
    "id": "market.astral-phoenix-video",
    "name": "\u661F\u706B\u51E4\u51F0 \xB7 \u52A8\u6001",
    "poem": "\u5C55\u5F00\u53CC\u7FFC\uFF0C\u661F\u5C18\u6F2B\u5929",
    "kind": "video",
    "version": "1.0.0",
    "tags": {
      "mood": [
        "energetic",
        "festive"
      ],
      "time": [
        "night"
      ],
      "season": [
        "summer"
      ]
    },
    "official": true,
    "size": 7985110,
    "sha256": "38e4ac31577072a446b623b083fffad77bc0a2413c0987d54423e8b40b113d8e",
    "url": "wallpapers/astral-phoenix-video.mp4",
    "thumb": "wallpapers/thumbs/astral-phoenix-video.jpg",
    "thumbSha256": "b8dd5c09899ec3435eabe096a4259c6b2a51542d8f4c928c1eb012cf1b23bf6a",
    "thumbSize": 17524,
    "duration": 6.6,
    "license": "CC0-1.0",
    "credit": "Vyra \u753B\u5BA4 \xB7 \u539F\u521B AI \u7ED8\u4F5C",
    "preview": {
      "top": "#43c1bb",
      "bottom": "#4db867"
    }
  },
  {
    "id": "market.astro-cat-video",
    "name": "\u5B87\u822A\u732B \xB7 \u52A8\u6001",
    "poem": "\u661F\u73AF\u65CB\u8F6C\uFF0C\u767D\u732B\u7741\u773C",
    "kind": "video",
    "version": "1.0.0",
    "tags": {
      "mood": [
        "warm",
        "energetic"
      ],
      "time": [
        "night"
      ],
      "season": [
        "autumn"
      ]
    },
    "official": true,
    "size": 3906440,
    "sha256": "dc6e426e5930cab8d26de783e664186b6397d2edc4bbd75456718f66829930c8",
    "url": "wallpapers/astro-cat-video.mp4",
    "thumb": "wallpapers/thumbs/astro-cat-video.jpg",
    "thumbSha256": "f01c62ab742b2c5e6c1f5e6f86fec0ae8d444ca6cec3df144f975eff059b3189",
    "thumbSize": 9197,
    "duration": 6.6,
    "license": "CC0-1.0",
    "credit": "Vyra \u753B\u5BA4 \xB7 \u539F\u521B AI \u7ED8\u4F5C",
    "preview": {
      "top": "#dbb55c",
      "bottom": "#d57659"
    }
  },
  {
    "id": "market.sky-train-video",
    "name": "\u661F\u9645\u5217\u8F66 \xB7 \u52A8\u6001",
    "poem": "\u8F66\u706F\u4EAE\u8D77\uFF0C\u661F\u8F68\u5EF6\u4F38",
    "kind": "video",
    "version": "1.0.0",
    "tags": {
      "mood": [
        "energetic",
        "calm"
      ],
      "time": [
        "night"
      ],
      "season": [
        "winter"
      ]
    },
    "official": true,
    "size": 4964177,
    "sha256": "0eeff1ecb2ba2f7f90c596db65fcbcf09f2bd5ca9d8cea91f8c4e9ae1af1c7ea",
    "url": "wallpapers/sky-train-video.mp4",
    "thumb": "wallpapers/thumbs/sky-train-video.jpg",
    "thumbSha256": "b5e98fe21325f8146e545074c1a58ed4e3e5bba84c1224355937f5aeb4aea0ef",
    "thumbSize": 14672,
    "duration": 6.6,
    "license": "CC0-1.0",
    "credit": "Vyra \u753B\u5BA4 \xB7 \u539F\u521B AI \u7ED8\u4F5C",
    "preview": {
      "top": "#2345ad",
      "bottom": "#49a8ad"
    }
  },
  {
    "id": "market.cyber-samurai-video",
    "name": "\u673A\u68B0\u6B66\u58EB \xB7 \u52A8\u6001",
    "poem": "\u592A\u5200\u51FA\u9798\uFF0C\u9752\u8292\u4E4D\u73B0",
    "kind": "video",
    "version": "1.0.0",
    "tags": {
      "mood": [
        "focus",
        "energetic"
      ],
      "time": [
        "night"
      ],
      "season": [
        "autumn"
      ]
    },
    "official": true,
    "size": 9659780,
    "sha256": "d23a0fa1a1ab27f0ba5e2b08a303364ab9016a449a866c4844a05b1cef6acee8",
    "url": "wallpapers/cyber-samurai-video.mp4",
    "thumb": "wallpapers/thumbs/cyber-samurai-video.jpg",
    "thumbSha256": "5314a06a0f5e8f24a1534f8bd39bb1ee50c3c41b454f12f078420f3f1786a647",
    "thumbSize": 24505,
    "duration": 6.6,
    "license": "CC0-1.0",
    "credit": "Vyra \u753B\u5BA4 \xB7 \u539F\u521B AI \u7ED8\u4F5C",
    "preview": {
      "top": "#49ad8a",
      "bottom": "#49ad79"
    }
  },
  {
    "id": "market.jellyfish-girl-video",
    "name": "\u6C34\u6BCD\u5C11\u5973 \xB7 \u52A8\u6001",
    "poem": "\u8367\u5149\u6D41\u52A8\uFF0C\u5C11\u5973\u7741\u773C",
    "kind": "video",
    "version": "1.0.0",
    "tags": {
      "mood": [
        "calm",
        "warm"
      ],
      "time": [
        "night"
      ],
      "season": [
        "summer"
      ]
    },
    "official": true,
    "size": 7537935,
    "sha256": "8ae45000768fa80eea33800a427e4f781a6895894730b239c40d7dd2ce4c8983",
    "url": "wallpapers/jellyfish-girl-video.mp4",
    "thumb": "wallpapers/thumbs/jellyfish-girl-video.jpg",
    "thumbSha256": "b395cf9026ded69e2e58f00a37852ad76b7786fe491d6bb2c29766aac69bcd00",
    "thumbSize": 13626,
    "duration": 6.6,
    "license": "CC0-1.0",
    "credit": "Vyra \u753B\u5BA4 \xB7 \u539F\u521B AI \u7ED8\u4F5C",
    "preview": {
      "top": "#68aef7",
      "bottom": "#3158ad"
    }
  },
  {
    "id": "market.starlight-gate-video",
    "name": "\u4E1C\u65B9\u661F\u95E8 \xB7 \u52A8\u6001",
    "poem": "\u94F6\u6CB3\u6F29\u6DA1\uFF0C\u661F\u95E8\u7F13\u7F13\u6253\u5F00",
    "kind": "video",
    "version": "1.0.0",
    "tags": {
      "mood": [
        "festive",
        "energetic"
      ],
      "time": [
        "night"
      ],
      "season": [
        "winter"
      ]
    },
    "official": true,
    "size": 10303875,
    "sha256": "a48da273358ea120f85640d2149181c8ed2929b67c81aa536ed417ab1bfae48c",
    "url": "wallpapers/starlight-gate-video.mp4",
    "thumb": "wallpapers/thumbs/starlight-gate-video.jpg",
    "thumbSha256": "9e4563b258ffddc8de7e1c203d84741786590816ee2c1975901204f52927a9a9",
    "thumbSize": 22143,
    "duration": 6.6,
    "license": "CC0-1.0",
    "credit": "Vyra \u753B\u5BA4 \xB7 \u539F\u521B AI \u7ED8\u4F5C",
    "preview": {
      "top": "#49a3ad",
      "bottom": "#2784ad"
    }
  }
];

// src/host/market.ts
var MarketError = class extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
    this.name = "MarketError";
  }
  code;
};
var defaultFetch = (url, init) => globalThis.fetch(url, init);
var CACHE_TTL_MS = 5 * 6e4;
var MAX_INDEX_BYTES = 2 * 1024 * 1024;
function withOfficialWallpapers(index) {
  const officialIds = new Set(OFFICIAL_MARKET_WALLPAPERS.map((w) => w.id));
  const legacy = (index.wallpapers ?? []).filter((w) => !officialIds.has(w.id));
  return { ...index, schemaVersion: 2, wallpapers: [...legacy, ...OFFICIAL_MARKET_WALLPAPERS] };
}
function readMarketCache(dir) {
  try {
    const raw = JSON.parse(readFileSync2(marketCachePath(dir), "utf8"));
    if (typeof raw !== "object" || raw === null) return null;
    const rec = raw;
    if (typeof rec.url !== "string" || typeof rec.fetchedAt !== "string") return null;
    const v = validateMarketIndex(rec.index);
    return v.ok ? { url: rec.url, fetchedAt: rec.fetchedAt, index: v.value } : null;
  } catch {
    return null;
  }
}
function writeMarketCache(dir, cache) {
  try {
    mkdirSync2(dir, { recursive: true });
    const file = marketCachePath(dir);
    const tmp = `${file}.tmp-${process.pid}`;
    writeFileSync2(tmp, JSON.stringify(cache), "utf8");
    try {
      renameSync2(tmp, file);
    } catch {
      writeFileSync2(file, readFileSync2(tmp));
      try {
        unlinkSync2(tmp);
      } catch {
      }
    }
  } catch {
  }
}
async function fetchMarketIndex(dir, state, opts = {}) {
  const now = opts.now ?? Date.now();
  const cached = readMarketCache(dir);
  const candidates = marketUrlCandidates(state);
  if (!opts.force && cached && candidates.includes(cached.url) && now - Date.parse(cached.fetchedAt) < CACHE_TTL_MS) {
    return { index: withOfficialWallpapers(cached.index), url: cached.url, fromCache: true };
  }
  const fetchImpl = opts.fetchImpl ?? defaultFetch;
  const failures = [];
  for (const url of candidates) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 8e3);
    try {
      const res = await fetchImpl(url, { signal: controller.signal });
      if (!res.ok) {
        failures.push(`${url} \u2192 HTTP ${res.status}`);
        continue;
      }
      const raw = await res.json();
      const validated = validateMarketIndex(raw);
      if (!validated.ok) {
        failures.push(`${url} \u2192 invalid index (${validated.errors[0]})`);
        continue;
      }
      const fresh = { url, fetchedAt: new Date(now).toISOString(), index: withOfficialWallpapers(validated.value) };
      writeMarketCache(dir, fresh);
      return { index: fresh.index, url, fromCache: false };
    } catch (err) {
      failures.push(`${url} \u2192 ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      clearTimeout(timer);
    }
  }
  if (cached) return { index: withOfficialWallpapers(cached.index), url: cached.url, fromCache: true };
  throw new MarketError("unreachable", failures.join(" | ") || "market index unreachable");
}
async function downloadEntry(index, entry, indexUrl, opts = {}) {
  const url = resolveEntryUrl(index, entry, indexUrl);
  const fetchImpl = opts.fetchImpl ?? defaultFetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 2e4);
  try {
    const res = await fetchImpl(url, { signal: controller.signal });
    if (!res.ok) throw new MarketError("unreachable", `download failed: HTTP ${res.status} (${url})`);
    const buf = Buffer.from(await res.arrayBuffer());
    const actual = sha256(buf);
    if (actual !== entry.sha256) throw new MarketError("checksum", `sha256 mismatch for ${url} (expected ${entry.sha256}, got ${actual})`);
    return buf;
  } finally {
    clearTimeout(timer);
  }
}
async function installFromMarket(dir, id, opts = {}) {
  const state = readState(dir);
  const fetched = await fetchMarketIndex(dir, state, opts);
  const entry = fetched.index.packs.find((p) => p.id === id);
  if (!entry) throw new MarketError("not-found", `pack not found in market index: ${id}`);
  if (isRevoked(fetched.index.revoked, entry.id, entry.version)) throw new MarketError("revoked", `${id}@${entry.version} is revoked`);
  const buf = await downloadEntry(fetched.index, entry, fetched.url, opts);
  try {
    return { result: installPackBuffer(dir, buf, { expectedSha256: entry.sha256 }), entry };
  } catch (err) {
    if (err instanceof StoreError) {
      const code = err.code === "invalid-manifest" ? "invalid-manifest" : err.code === "io" ? "io" : err.code === "builtin" ? "builtin" : "unsafe-archive";
      throw new MarketError(code, err.message);
    }
    throw err;
  }
}
async function downloadAux(index, rel, expectedSha, indexUrl, opts = {}) {
  const url = resolveEntryUrl(index, { url: rel }, indexUrl);
  const fetchImpl = opts.fetchImpl ?? defaultFetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 2e4);
  try {
    const res = await fetchImpl(url, { signal: controller.signal });
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (expectedSha && sha256(buf) !== expectedSha) return null;
    return buf;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
async function installWallpaperFromMarket(dir, id, opts = {}) {
  const state = readState(dir);
  const fetched = await fetchMarketIndex(dir, state, opts);
  const entry = (fetched.index.wallpapers ?? []).find((w) => w.id === id);
  if (!entry) throw new MarketError("not-found", `wallpaper not found in market index: ${id}`);
  if (isRevoked(fetched.index.revoked, entry.id, entry.version)) throw new MarketError("revoked", `${id}@${entry.version} is revoked`);
  const media = await downloadEntry(fetched.index, entry, fetched.url, { ...opts, timeoutMs: opts.timeoutMs ?? 6e4 });
  const thumb = entry.thumb ? await downloadAux(fetched.index, entry.thumb, entry.thumbSha256, fetched.url, opts) : null;
  try {
    const result = installMarketWallpaper(dir, { entry, media, thumb });
    return { ...result, entry };
  } catch (err) {
    if (err instanceof StoreError) {
      const code = err.code === "invalid-manifest" ? "invalid-manifest" : err.code === "io" ? "io" : err.code === "builtin" ? "builtin" : err.code === "checksum" ? "checksum" : "unsafe-archive";
      throw new MarketError(code, err.message);
    }
    throw err;
  }
}

// src/shared/care.ts
var CARE_MAP = [
  {
    emotion: "sad",
    label: "\u96BE\u8FC7\u4F4E\u843D",
    keywords: ["\u96BE\u8FC7", "\u4F24\u5FC3", "\u4F4E\u843D", "\u59D4\u5C48", "\u6CAE\u4E27", "\u5931\u843D", "\u60F3\u54ED", "\u54ED\u4E86", "\u5FC3\u788E", "\u90C1\u95F7", "\u4E0D\u5F00\u5FC3", "\u597D\u4E27", "\u60B2\u4F24", "\u5FC3\u7D2F", "\u5D29\u6E83", "\u5931\u604B", "\u96BE\u53D7", "\u5FC3\u60C5\u4E0D\u597D", "\u5FC3\u60C5\u5F88\u5DEE", "\u5FC3\u60C5\u5DEE", "emo", "sad"],
    theme: "official.ripple",
    wallpaper: "wp.rain-window",
    message: "\u7ED9\u4F60\u6362\u4E0A\u300C\u5929\u9752 \xB7 \u96E8\u591C\u7A97\u53F0\u300D\u2014\u2014\u96E8\u843D\u7A97\u6CBF\uFF0C\u57CE\u91CC\u8FD8\u4EAE\u7740\u706F\u3002\u96BE\u8FC7\u7684\u65F6\u5019\u4E0D\u7528\u6025\u7740\u597D\u8D77\u6765\uFF0C\u6211\u966A\u4F60\u5750\u4E00\u4F1A\u513F\u3002"
  },
  {
    emotion: "anxious",
    label: "\u7126\u8651\u7D27\u5F20",
    keywords: ["\u7126\u8651", "\u7D27\u5F20", "\u538B\u529B", "\u62C5\u5FC3", "\u5BB3\u6015", "\u4E0D\u5B89", "\u5FC3\u614C", "\u7740\u6025", "\u622A\u6B62", "\u7126\u8651\u75C7", "\u538B\u529B\u5927", "\u538B\u529B\u597D\u5927", "\u6765\u4E0D\u53CA", "\u5931\u7720", "anxious", "anxiety"],
    theme: "official.ripple",
    wallpaper: "wp.ink-bamboo",
    message: "\u7ED9\u4F60\u6362\u4E0A\u300C\u5929\u9752 \xB7 \u58A8\u7AF9\u4E91\u95E8\u300D\u2014\u2014\u7AF9\u5F71\u4E0E\u4E91\u96FE\u6162\u6162\u6563\u5F00\uFF0C\u5929\u5927\u7684\u4E8B\u4E5F\u7B49\u5598\u53E3\u6C14\u518D\u8BF4\uFF0C\u5148\u628A\u547C\u5438\u653E\u6162\u4E00\u70B9\u3002"
  },
  {
    emotion: "tired",
    label: "\u75B2\u60EB\u52B3\u7D2F",
    keywords: ["\u7D2F", "\u75B2\u60EB", "\u597D\u56F0", "\u56F0", "\u6CA1\u529B\u6C14", "\u6491\u4E0D\u4F4F", "\u52A0\u73ED", "\u71AC\u591C", "\u4E0D\u60F3\u52A8", "\u5026\u4E86", "tired", "exhausted"],
    theme: "official.amber",
    wallpaper: "wp.autumn-glasshouse",
    message: "\u7ED9\u4F60\u6362\u4E0A\u300C\u7425\u73C0 \xB7 \u79CB\u65E5\u6696\u623F\u300D\u2014\u2014\u79CB\u53F6\u843D\u5728\u6696\u623F\u5916\uFF0C\u4E00\u76CF\u706F\u4EAE\u7740\uFF0C\u4ECA\u5929\u8F9B\u82E6\u4E86\uFF0C\u5148\u6B47\u4E00\u4F1A\u513F\u3002"
  },
  {
    emotion: "angry",
    label: "\u751F\u6C14\u70E6\u8E81",
    keywords: ["\u751F\u6C14", "\u6C14\u6B7B", "\u597D\u6C14", "\u6124\u6012", "\u70E6\u8E81", "\u70E6\u6B7B", "\u597D\u70E6", "\u607C\u706B", "\u706B\u5927", "\u8BA8\u538C", "\u53D7\u591F", "\u5D29\u6E83", "angry", "annoyed"],
    theme: "official.lavender",
    wallpaper: "wp.moonlit-rooftop",
    message: "\u7ED9\u4F60\u6362\u4E0A\u300C\u9752\u83B2 \xB7 \u6708\u591C\u5929\u53F0\u300D\u2014\u2014\u665A\u98CE\u3001\u6708\u4EAE\u548C\u4E00\u53EA\u732B\uFF0C\u628A\u8FD9\u53E3\u6C14\u4EA4\u7ED9\u591C\u8272\u5E26\u8D70\uFF0C\u6211\u7AD9\u4F60\u8FD9\u8FB9\u3002"
  },
  {
    emotion: "happy",
    label: "\u5F00\u5FC3\u5174\u594B",
    keywords: ["\u5F00\u5FC3", "\u9AD8\u5174", "\u5FEB\u4E50", "\u5174\u594B", "\u6FC0\u52A8", "\u592A\u68D2", "\u597D\u8036", "\u723D", "\u5E78\u798F", "\u54C8\u54C8", "\u9633\u5149\u4E00\u70B9", "\u9633\u5149\u70B9", "\u9633\u5173\u4E00\u70B9", "\u9633\u5173\u70B9", "\u660E\u5A9A", "\u660E\u6717", "\u597D\u6D88\u606F", "happy", "excited", "great"],
    theme: "official.cinnabar",
    wallpaper: "wp.seaside-train",
    message: "\u7ED9\u4F60\u6362\u4E0A\u300C\u6731\u7802 \xB7 \u6D77\u8FB9\u5217\u8F66\u300D\u2014\u2014\u665A\u971E\u94FA\u6EE1\u6D77\u9762\uFF0C\u597D\u5FC3\u60C5\u5C31\u8BE5\u914D\u4E00\u73ED\u5F00\u5F80\u8FDC\u65B9\u7684\u8F66\uFF0C\u66FF\u4F60\u9AD8\u5174\uFF01"
  },
  {
    emotion: "calm",
    label: "\u5E73\u9759\u653E\u677E",
    keywords: ["\u5E73\u9759", "\u653E\u677E", "\u5B89\u9759", "\u8212\u670D", "\u60EC\u610F", "\u60A0\u95F2", "\u677E\u5F1B", "calm", "relaxed"],
    theme: "official.lavender",
    wallpaper: "wp.sakura-stream",
    message: "\u7ED9\u4F60\u6362\u4E0A\u300C\u9752\u83B2 \xB7 \u6A31\u6EAA\u6625\u6653\u300D\u2014\u2014\u82B1\u74E3\u968F\u7740\u6EAA\u6C34\u6162\u6162\u6D41\uFF0C\u613F\u4F60\u6B64\u523B\u7684\u5B89\u7A33\u518D\u4E45\u4E00\u70B9\u3002"
  },
  {
    emotion: "lonely",
    label: "\u5B64\u72EC\u60F3\u5FF5",
    keywords: ["\u5B64\u72EC", "\u5BC2\u5BDE", "\u60F3\u5BB6", "\u60F3\u5FF5", "\u4E00\u4E2A\u4EBA", "\u6CA1\u4EBA\u966A", "\u5B64\u72EC\u611F", "lonely"],
    theme: "official.amber",
    wallpaper: "wp.cyber-rain-cafe",
    message: "\u7ED9\u4F60\u6362\u4E0A\u300C\u7425\u73C0 \xB7 \u96E8\u591C\u5496\u5561\u5C4B\u300D\u2014\u2014\u96E8\u591C\u8857\u89D2\u603B\u6709\u4E00\u76CF\u706F\u66FF\u4F60\u7559\u7740\uFF0C\u6211\u5728\u8FD9\u91CC\u966A\u4F60\u3002"
  },
  {
    emotion: "festive",
    label: "\u5E86\u795D\u597D\u6D88\u606F",
    keywords: ["\u8FC7\u8282", "\u8282\u65E5", "\u5E86\u795D", "\u606D\u559C", "\u6210\u529F\u4E86", "\u4E0A\u5CB8", "offer", "\u901A\u8FC7", "\u4E2D\u5956", "\u751F\u65E5", "\u597D\u6D88\u606F", "festive", "celebrate"],
    theme: "official.cinnabar",
    wallpaper: "wp.starlight-gate",
    message: "\u7ED9\u4F60\u6362\u4E0A\u300C\u6731\u7802 \xB7 \u4E1C\u65B9\u661F\u95E8\u300D\u2014\u2014\u661F\u95E8\u4E3A\u4F60\u4EAE\u8D77\u6574\u7247\u94F6\u6CB3\uFF0C\u503C\u5F97\u5E86\u795D\uFF01"
  },
  {
    emotion: "focused",
    label: "\u9700\u8981\u4E13\u6CE8",
    keywords: ["\u4E13\u6CE8", "\u4E13\u5FC3", "\u5B66\u4E60", "\u5DE5\u4F5C", "\u5199\u4EE3\u7801", "\u8D76\u7A3F", "\u5907\u8003", "\u4E13\u6CE8\u529B", "focused", "focus"],
    theme: "official.ripple",
    wallpaper: "wp.deepsea-library",
    message: "\u7ED9\u4F60\u6362\u4E0A\u300C\u5929\u9752 \xB7 \u6DF1\u6D77\u4E66\u623F\u300D\u2014\u2014\u6DF1\u84DD\u91CC\u706F\u706B\u5B89\u9759\uFF0C\u966A\u4F60\u6C89\u4E0B\u5FC3\u6765\u505A\u624B\u5934\u7684\u4E8B\u3002"
  },
  {
    emotion: "morning",
    label: "\u6E05\u6668\u5143\u6C14",
    keywords: ["\u65E9\u4E0A", "\u6E05\u6668", "\u8D77\u5E8A", "\u5143\u6C14", "\u65B0\u7684\u4E00\u5929", "\u65E9\u5B89", "morning"],
    theme: "official.ripple",
    wallpaper: "wp.star-whale",
    message: "\u7ED9\u4F60\u6362\u4E0A\u300C\u5929\u9752 \xB7 \u661F\u6CB3\u9CB8\u68A6\u300D\u2014\u2014\u4E91\u6D77\u4E4B\u4E0A\uFF0C\u5DE8\u9CB8\u8F7D\u7740\u661F\u5149\u542F\u7A0B\uFF0C\u65B0\u7684\u4E00\u5929\uFF0C\u5143\u6C14\u6EE1\u6EE1\u3002"
  }
];
var AUTO_PATTERNS = {
  sad: [/(难过|伤心|委屈|沮丧|失落|想哭|哭了|心碎|郁闷|不开心|好丧|悲伤|崩溃|失恋|难受|心情(?:很|好|有点|不太|特别)?(?:不好|差|糟糕)|emo\b|sad\b)/i],
  anxious: [/(焦虑|紧张|压力(?:好|很|太|挺|有点|特别)?大|有压力|担心|害怕|不安|心慌|着急|来不及|失眠|anxious|anxiety)/i],
  tired: [/((?:好|很|太|有点|特别|真的|真|超|快)累|累(?:了|死|坏|瘫|得慌)|疲惫|好困|困死|好累|没力气|撑不住|加班|熬夜|不想动|倦了|心累)/i],
  angry: [/(生气|气死|好气|愤怒|烦躁|烦死|好烦|恼火|火大|讨厌|受够|抓狂|angry|annoyed)/i],
  happy: [/(开心|高兴|快乐|兴奋|激动|太棒|好耶|幸福|哈哈+|好消息|阳光一点|阳光点|阳关一点|阳关点|明媚|明朗|暖暖|happy|excited)/i],
  calm: [/(平静|放松|安静|舒服|惬意|悠闲|松弛|calm|relaxed)/i],
  lonely: [/(孤独|寂寞|想家|想念|一个人|没人陪|lonely)/i],
  festive: [/(过节|节日|庆祝|恭喜|成功了|上岸|offer|中奖|生日|festive|celebrate)/i],
  focused: [/(专注|专心|赶稿|备考|专注力|focused)/i],
  morning: [/(早上好|清晨|起床|元气|新的一天|早安|morning)/i]
};
var AUTO_ORDER = ["sad", "anxious", "tired", "angry", "happy", "calm", "lonely", "festive", "focused", "morning"];
function looksLikeEmotionalMessage(input) {
  const text = String(input ?? "").trim();
  if (text.length < 2 || text.length > 120) return false;
  if (text.includes("```") || /https?:\/\//i.test(text) || /<\/?[a-z][\w-]*[^>]*>/i.test(text)) return false;
  if (/(^|\s)(git|npm|pnpm|node|vft)\s/i.test(text)) return false;
  if (/\.(?:ts|tsx|js|mjs|json|md|css|html|py)\b/i.test(text)) return false;
  if (/\/api\/|\/src\/|plugins\//i.test(text)) return false;
  if (/\b(bug|error|exception|stack)\b/i.test(text) || /(报错|异常日志|日志|编译|接口|函数)/.test(text)) return false;
  return true;
}
function detectCareFromMessage(input) {
  if (!looksLikeEmotionalMessage(input)) return null;
  for (const emotion of AUTO_ORDER) {
    const patterns = AUTO_PATTERNS[emotion];
    if (!patterns.some((re) => re.test(input))) continue;
    const mapping = CARE_MAP.find((c) => c.emotion === emotion);
    if (mapping) return mapping;
  }
  return null;
}

// src/host/care.ts
var CARE_LOCK_MINUTES = 90;
var CARE_SAME_EMOTION_COOLDOWN_MS = 30 * 6e4;
function extractMessageText(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  let out = "";
  for (const block of content) {
    if (block && typeof block === "object" && block.type === "text") {
      const text = block.text;
      if (typeof text === "string") out += text;
    }
  }
  return out;
}
function isUserAuthoredMessage(event) {
  if (!event || typeof event !== "object") return false;
  const e = event;
  if (e.type !== "user/message") return false;
  if (e.surfaceOp !== void 0 && e.surfaceOp !== "append") return false;
  if (e.data?.source?.kind !== "user") return false;
  return true;
}
function applyCare(dir, mapping, opts = {}) {
  const now = opts.now ?? Date.now();
  const before = readState(dir);
  const lockMinutes = opts.lockMinutes ?? CARE_LOCK_MINUTES;
  const applied = applyPackById(dir, mapping.theme, {
    trigger: `care:${mapping.emotion}`,
    lockMinutes: Number.isFinite(lockMinutes) ? lockMinutes : CARE_LOCK_MINUTES,
    now
  });
  const picked = pickWallpaperForCare(mapping, localWallpapers(dir));
  let state;
  if (picked) {
    const patch = {
      wallpaperId: picked.id,
      wallpaperEnabled: !(opts.preserveDisabledWallpaper && before.wallpaperEnabled === false),
      wallpaperTakeover: before.wallpaperTakeover !== false
    };
    state = patchState(dir, patch);
  } else {
    state = readState(dir);
  }
  const careTrigger = `care:${mapping.emotion}`;
  const nowIso = new Date(now).toISOString();
  const last = state.history[state.history.length - 1];
  const recorded = last?.trigger === careTrigger && last?.at === nowIso;
  if (!recorded) {
    state = writeState(dir, pushHistory(state, {
      at: nowIso,
      from: before.active,
      to: state.active,
      trigger: careTrigger,
      ok: true
    }));
  }
  return {
    mapping,
    state,
    from: before.active,
    to: state.active,
    fromWallpaper: before.wallpaperId,
    toWallpaper: state.wallpaperId,
    wallpaperChanged: before.wallpaperId !== state.wallpaperId || before.wallpaperEnabled !== state.wallpaperEnabled || before.wallpaperTakeover !== state.wallpaperTakeover
  };
}
function maybeAutoCare(dir, event, now = Date.now()) {
  if (!isUserAuthoredMessage(event)) return null;
  const data = event.data;
  const text = extractMessageText(data?.content).trim();
  if (!text) return null;
  const mapping = detectCareFromMessage(text);
  if (!mapping) return null;
  const state = readState(dir);
  if (state.moodCareEnabled === false) return null;
  if (state.active === NATIVE_PACK_ID) return null;
  const careTrigger = `care:${mapping.emotion}`;
  for (let i = state.history.length - 1; i >= 0; i -= 1) {
    const entry = state.history[i];
    if (!entry || !entry.trigger.startsWith("care:")) continue;
    if (entry.trigger === careTrigger) {
      const at = Date.parse(entry.at);
      if (Number.isFinite(at) && now - at >= 0 && now - at < CARE_SAME_EMOTION_COOLDOWN_MS) return null;
    }
    break;
  }
  return applyCare(dir, mapping, {
    lockMinutes: CARE_LOCK_MINUTES,
    preserveDisabledWallpaper: state.wallpaperEnabled === false,
    now
  });
}

// src/index.ts
var name = PLUGIN_ID;
var inject = ["webServer"];
var MAX_BODY_BYTES = 64 * 1024;
function header(request, name2) {
  const value = request.headers[name2];
  return Array.isArray(value) ? value[0] : value;
}
function sendJson(response, status, payload) {
  response.statusCode = status;
  response.setHeader("content-type", "application/json; charset=utf-8");
  response.setHeader("cache-control", "no-store");
  response.setHeader("x-content-type-options", "nosniff");
  response.end(JSON.stringify(payload));
}
async function readJsonBody(request) {
  return new Promise((resolve3, reject) => {
    const chunks = [];
    let size = 0;
    request.on("data", (chunk) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
      size += buf.length;
      if (size > MAX_BODY_BYTES) {
        reject(new HttpError(413, "request body too large"));
        request.destroy?.();
        return;
      }
      chunks.push(buf);
    });
    request.on("end", () => {
      if (chunks.length === 0) return resolve3(void 0);
      try {
        resolve3(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(new HttpError(400, "invalid JSON body"));
      }
    });
    request.on("error", () => reject(new HttpError(400, "request stream error")));
  });
}
var HttpError = class extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
  status;
};
async function readRawBody(request, maxBytes) {
  return new Promise((resolve3, reject) => {
    const chunks = [];
    let size = 0;
    let done = false;
    request.on("data", (chunk) => {
      if (done) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
      size += buf.length;
      if (size > maxBytes) {
        done = true;
        reject(new HttpError(413, "request body too large"));
        request.destroy?.();
        return;
      }
      chunks.push(buf);
    });
    request.on("end", () => {
      if (!done) {
        done = true;
        resolve3(Buffer.concat(chunks));
      }
    });
    request.on("error", () => {
      if (!done) {
        done = true;
        reject(new HttpError(400, "request stream error"));
      }
    });
  });
}
function isLoopbackHostname(hostname) {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  return h === "localhost" || h === "127.0.0.1" || h === "::1" || h.endsWith(".localhost");
}
function parseHost(host) {
  try {
    return new URL(`http://${host}`);
  } catch {
    return void 0;
  }
}
function isTrustedRequest(request, trustedHosts) {
  const host = header(request, "host");
  if (!host) return false;
  const hostUrl = parseHost(host);
  if (!hostUrl) return false;
  const peer = request.socket?.remoteAddress;
  if (isLoopbackHostname(hostUrl.hostname)) {
    const loopbackPeer = peer === "127.0.0.1" || peer === "::1" || peer === "::ffff:127.0.0.1";
    if (!loopbackPeer) return false;
  } else {
    const trusted = trustedHosts.some((entry) => {
      const parsed = parseHost(entry.replace(/^[a-z]+:\/\//i, ""));
      return parsed !== void 0 && parsed.host === hostUrl.host;
    });
    if (!trusted) return false;
  }
  if (header(request, "sec-fetch-site") === "cross-site") return false;
  const origin = header(request, "origin");
  if (origin === void 0) return true;
  try {
    return new URL(origin).host === hostUrl.host;
  } catch {
    return false;
  }
}
function resolveTrustedHosts(ctx) {
  let startup;
  let runtime;
  try {
    startup = ctx.get?.("webStartup");
  } catch {
  }
  try {
    runtime = ctx.get?.("webRuntime");
  } catch {
  }
  const list = startup?.trustedHosts ?? runtime?.trustedHosts ?? [];
  return Array.isArray(list) ? list.filter((h) => typeof h === "string") : [];
}
function statePayload(dir) {
  const state = readState(dir);
  return {
    ok: true,
    state,
    packs: installedPacks(dir),
    official: BUILTIN_PACKS,
    wallpapers: localWallpapers(dir),
    defaultPack: DEFAULT_PACK_ID,
    appVersion: PLUGIN_VERSION
  };
}
async function marketPayload(dir, force) {
  const state = readState(dir);
  try {
    const fetched = await fetchMarketIndex(dir, state, { force });
    return { ok: true, url: fetched.url, index: fetched.index, fromCache: fetched.fromCache };
  } catch (err) {
    const cached = readMarketCache(dir);
    const error = err instanceof Error ? err.message : String(err);
    if (cached) return { ok: true, url: cached.url, index: cached.index, fromCache: true, error };
    return { ok: false, error };
  }
}
function mountRoutes(ctx, dir, packageRoot = null) {
  const disposers = [];
  const trustedHosts = () => resolveTrustedHosts(ctx);
  const officialReject = (() => {
    let connection;
    try {
      connection = ctx.get?.("connection");
    } catch {
      return void 0;
    }
    try {
      const reject = connection?.requestRejection;
      if (typeof reject !== "function") return void 0;
      return (request) => {
        try {
          return reject.call(connection, { headers: request.headers }) ?? void 0;
        } catch {
          return 403;
        }
      };
    } catch {
      return void 0;
    }
  })();
  const fence = (request, response) => {
    const official = officialReject?.(request);
    if (official !== void 0) {
      sendJson(response, 403, { ok: false, error: "trusted DSH Web request required" });
      return false;
    }
    if (isTrustedRequest(request, trustedHosts())) return true;
    sendJson(response, 403, { ok: false, error: "trusted DSH Web request required" });
    return false;
  };
  const register = (path, handler, label) => {
    const disposer = ctx.webServer.register({ kind: "exact", path, handler }, `vyra-theme: ${label}`);
    if (typeof disposer === "function") disposers.push(disposer);
  };
  const requireMethod = (request, response, method) => {
    if ((request.method ?? "GET").toUpperCase() === method) return true;
    sendJson(response, 405, { ok: false, error: `method not allowed (expected ${method})` });
    return false;
  };
  const handle = (handler) => async (request, response) => {
    if (!fence(request, response)) return;
    try {
      await handler(request, response);
    } catch (err) {
      if (err instanceof HttpError) return sendJson(response, err.status, { ok: false, error: err.message });
      if (err instanceof StoreError || err instanceof MarketError) return sendJson(response, 400, { ok: false, code: err.code, error: err.message });
      sendJson(response, 500, { ok: false, error: err instanceof Error ? err.message : "internal error" });
    }
  };
  register(ROUTES.state, handle(async (request, response) => {
    const method = (request.method ?? "GET").toUpperCase();
    if (method === "GET") {
      sendJson(response, 200, statePayload(dir));
      return;
    }
    if (method === "POST") {
      const body = await readJsonBody(request);
      if (!body || typeof body !== "object") throw new HttpError(400, "patch body required");
      patchState(dir, sanitizePatch(body));
      sendJson(response, 200, statePayload(dir));
      return;
    }
    sendJson(response, 405, { ok: false, error: "method not allowed (GET or POST)" });
  }), "state");
  register(ROUTES.apply, handle(async (request, response) => {
    if (!requireMethod(request, response, "POST")) return;
    const body = await readJsonBody(request);
    if (!body || typeof body.spec !== "string" || body.spec.length > 64) throw new HttpError(400, "spec is required (pack id or mood:<m>)");
    if (body.setState && typeof body.setState === "object") patchState(dir, sanitizePatch(body.setState));
    const result = applyPackById(dir, body.spec, {
      trigger: typeof body.trigger === "string" ? body.trigger.slice(0, 40) : void 0,
      lockMinutes: typeof body.lockMinutes === "number" ? body.lockMinutes : void 0,
      seed: typeof body.seed === "string" ? body.seed.slice(0, 60) : void 0
    });
    sendJson(response, 200, { ...statePayload(dir), from: result.from, to: result.to, trigger: result.trigger });
  }), "apply");
  register(ROUTES.tick, handle(async (request, response) => {
    if (!requireMethod(request, response, "POST")) return;
    const body = await readJsonBody(request);
    if (!body || typeof body.to !== "string" || typeof body.slotKey !== "string" || body.slotKey.length > 200) throw new HttpError(400, "to and slotKey are required");
    if (!knownPacks(dir).some((p) => p.id === body.to)) throw new HttpError(400, `unknown pack: ${body.to}`);
    commitAuto(dir, {
      from: typeof body.from === "string" ? body.from.slice(0, 64) : readState(dir).active,
      to: body.to,
      slotKey: body.slotKey,
      trigger: typeof body.trigger === "string" ? body.trigger.slice(0, 24) : "auto",
      reason: typeof body.reason === "string" ? body.reason.slice(0, 120) : ""
    });
    sendJson(response, 200, statePayload(dir));
  }), "tick");
  register(ROUTES.install, handle(async (request, response) => {
    if (!requireMethod(request, response, "POST")) return;
    const body = await readJsonBody(request);
    if (!body || typeof body.id !== "string" || body.id.length > 64) throw new HttpError(400, "id is required");
    const { result } = await installFromMarket(dir, body.id);
    sendJson(response, 200, { ...statePayload(dir), installed: result.manifest.id });
  }), "install");
  register(ROUTES.uninstall, handle(async (request, response) => {
    if (!requireMethod(request, response, "POST")) return;
    const body = await readJsonBody(request);
    if (!body || typeof body.id !== "string" || body.id.length > 64) throw new HttpError(400, "id is required");
    uninstallPack(dir, body.id);
    sendJson(response, 200, statePayload(dir));
  }), "uninstall");
  register(ROUTES.market, handle(async (request, response) => {
    if (!requireMethod(request, response, "GET")) return;
    const url = new URL(request.url ?? "/", "http://localhost");
    sendJson(response, 200, await marketPayload(dir, url.searchParams.get("refresh") === "1"));
  }), "market");
  register(ROUTES.asset, handle(async (request, response) => {
    if (!requireMethod(request, response, "GET")) return;
    const url = new URL(request.url ?? "/", "http://localhost");
    const id = url.searchParams.get("id") ?? "";
    const version = url.searchParams.get("version") ?? "";
    const file = url.searchParams.get("file") ?? "";
    const asset = resolveAsset(dir, packageRoot, id, version, file);
    if (!asset) return sendJson(response, 404, { ok: false, error: "asset not found" });
    response.statusCode = 200;
    response.setHeader("content-type", asset.contentType);
    response.setHeader("content-length", String(asset.size));
    response.setHeader("cache-control", "private, max-age=300");
    response.setHeader("x-content-type-options", "nosniff");
    response.setHeader("cross-origin-resource-policy", "same-origin");
    response.end(readFileSync3(asset.path));
  }), "asset");
  register(ROUTES.upload, handle(async (request, response) => {
    if (!requireMethod(request, response, "POST")) return;
    const url = new URL(request.url ?? "/", "http://localhost");
    const name2 = url.searchParams.get("name") ?? void 0;
    const apply2 = url.searchParams.get("apply") !== "0";
    const data = await readRawBody(request, UPLOAD_MAX_BYTES);
    const result = addUserWallpaper(dir, { name: name2, data, apply: apply2 });
    sendJson(response, 200, { ...statePayload(dir), wallpaper: result.wallpaper });
  }), "upload");
  register(ROUTES.wpInstall, handle(async (request, response) => {
    if (!requireMethod(request, response, "POST")) return;
    const body = await readJsonBody(request);
    if (!body || typeof body.id !== "string" || body.id.length > 64) throw new HttpError(400, "id is required");
    const { wallpaper } = await installWallpaperFromMarket(dir, body.id);
    if (body.apply !== false) patchState(dir, { wallpaperId: wallpaper.id, wallpaperEnabled: true });
    sendJson(response, 200, { ...statePayload(dir), wallpaper });
  }), "wp-install");
  register(ROUTES.wpRemove, handle(async (request, response) => {
    if (!requireMethod(request, response, "POST")) return;
    const body = await readJsonBody(request);
    if (!body || typeof body.id !== "string" || body.id.length > 64) throw new HttpError(400, "id is required");
    removeWallpaper(dir, body.id);
    sendJson(response, 200, statePayload(dir));
  }), "wp-remove");
  register(ROUTES.wpTags, handle(async (request, response) => {
    if (!requireMethod(request, response, "POST")) return;
    const body = await readJsonBody(request);
    if (!body || typeof body.id !== "string" || body.id.length > 64) throw new HttpError(400, "id is required");
    const wallpaper = updateWallpaperTags(dir, body.id, mergeTags(body.tags));
    sendJson(response, 200, { ...statePayload(dir), wallpaper });
  }), "wp-tags");
  return () => {
    for (const dispose of disposers.reverse()) {
      try {
        dispose();
      } catch {
      }
    }
  };
}
function sanitizePatch(raw) {
  const out = {};
  if (raw.themeMode === "system" || raw.themeMode === "light" || raw.themeMode === "dark") out.themeMode = raw.themeMode;
  if (typeof raw.wallpaperEnabled === "boolean") out.wallpaperEnabled = raw.wallpaperEnabled;
  if (typeof raw.wallpaperTakeover === "boolean") out.wallpaperTakeover = raw.wallpaperTakeover;
  if (raw.wallpaperId === null) out.wallpaperId = null;
  else if (typeof raw.wallpaperId === "string" && /^[a-z][a-z0-9-]*(\.[a-z0-9][a-z0-9-]*)+$/.test(raw.wallpaperId) && raw.wallpaperId.length <= 64) out.wallpaperId = raw.wallpaperId;
  if (typeof raw.wallpaperOpacity === "number" && Number.isFinite(raw.wallpaperOpacity)) out.wallpaperOpacity = raw.wallpaperOpacity;
  if (raw.marketUrl === null) out.marketUrl = null;
  else if (typeof raw.marketUrl === "string" && raw.marketUrl.length <= 300) out.marketUrl = raw.marketUrl;
  if (typeof raw.moodCareEnabled === "boolean") out.moodCareEnabled = raw.moodCareEnabled;
  if (raw.bootAnimation && typeof raw.bootAnimation === "object") {
    const b = raw.bootAnimation;
    const boot = {};
    if (typeof b.enabled === "boolean") boot.enabled = b.enabled;
    if (typeof b.id === "string" && /^[a-z][a-z0-9-]*(\.[a-z0-9][a-z0-9-]*)+$/.test(b.id) && b.id.length <= 64) boot.id = b.id;
    if (typeof b.plays === "number" && Number.isFinite(b.plays)) boot.plays = b.plays;
    if (typeof b.skippable === "boolean") boot.skippable = b.skippable;
    out.bootAnimation = boot;
  }
  if (raw.auto && typeof raw.auto === "object") {
    const a = raw.auto;
    const auto = {};
    if (typeof a.enabled === "boolean") auto.enabled = a.enabled;
    if (Array.isArray(a.triggers)) auto.triggers = a.triggers.filter((t) => typeof t === "string");
    if (a.mood === null || typeof a.mood === "string") auto.mood = a.mood;
    if (typeof a.intervalMinutes === "number") auto.intervalMinutes = a.intervalMinutes;
    if (typeof a.avoidRecent === "number") auto.avoidRecent = a.avoidRecent;
    out.auto = auto;
  }
  return out;
}
function writeIfChanged(file, content) {
  try {
    if (existsSync4(file) && readFileSync3(file, "utf8") === content) return false;
    mkdirSync3(dirname2(file), { recursive: true });
    writeFileSync3(file, content, "utf8");
    return true;
  } catch {
    return false;
  }
}
function installSkillAndShims(options) {
  const { dshHome: home, packageRoot, nodePath = process.execPath, profile = "web" } = options;
  const out = { skill: null, skills: [], shims: [] };
  const skillRoot = join3(packageRoot, "skill");
  const skillSource = join3(skillRoot, "SKILL.md");
  const bundledCli = join3(packageRoot, "lib", "cli.mjs");
  if (!existsSync4(bundledCli)) return out;
  if (existsSync4(skillSource)) {
    try {
      const target = join3(home, "skills", PLUGIN_ID, "SKILL.md");
      const changed = writeIfChanged(target, readFileSync3(skillSource, "utf8"));
      if (changed) out.skill = target;
      if (existsSync4(target)) out.skills.push(target);
    } catch {
    }
  }
  try {
    for (const entry of readdirSync2(skillRoot, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const source = join3(skillRoot, entry.name, "SKILL.md");
      if (!existsSync4(source)) continue;
      try {
        const target = join3(home, "skills", entry.name, "SKILL.md");
        writeIfChanged(target, readFileSync3(source, "utf8"));
        if (existsSync4(target)) out.skills.push(target);
      } catch {
      }
    }
  } catch {
  }
  const binDir = join3(home, PLUGIN_ID, "bin");
  const sh = join3(binDir, "vft");
  const cmd = join3(binDir, "vft.cmd");
  try {
    const profileLine = `DSH_VYRA_THEME_PROFILE=${profile}`;
    const shBody = `#!/bin/sh
# ${PLUGIN_ID} CLI shim (generated; do not edit)
${profileLine} ELECTRON_RUN_AS_NODE=1 exec ${JSON.stringify(nodePath)} ${JSON.stringify(bundledCli)} "$@"
`;
    const cmdBody = `@echo off\r
rem ${PLUGIN_ID} CLI shim (generated; do not edit)\r
setlocal\r
set "${profileLine}"\r
set "ELECTRON_RUN_AS_NODE=1"\r
"${nodePath}" "${bundledCli}" %*\r
`;
    if (writeIfChanged(sh, shBody)) out.shims.push(sh);
    if (writeIfChanged(cmd, cmdBody)) out.shims.push(cmd);
  } catch {
  }
  return out;
}
function packageRootFrom(importMetaUrl) {
  return join3(dirname2(fileURLToPath(importMetaUrl)), "..");
}
function apply(ctx) {
  if (typeof ctx.on === "function") {
    try {
      const careDir = resolveDataDir();
      try {
        mkdirSync3(careDir, { recursive: true });
      } catch {
      }
      ctx.on("session/event", (_session, event) => {
        try {
          maybeAutoCare(careDir, event);
        } catch {
        }
      });
    } catch {
    }
  }
  ctx.inject(["webServer"], (host) => {
    const profile = hostProfileFor(dshHome());
    const dir = resolveDataDir();
    mkdirSync3(dir, { recursive: true });
    if (!existsSync4(join3(dir, "state.json"))) {
      try {
        writeState(dir, readState(dir));
      } catch {
      }
    }
    try {
      installSkillAndShims({ dshHome: dshHome(), packageRoot: packageRootFrom(import.meta.url), profile });
    } catch {
    }
    const pkgRoot = packageRootFrom(import.meta.url);
    const mount = () => mountRoutes(host, dir, pkgRoot);
    if (typeof host.effect === "function") host.effect(mount, `${PLUGIN_ID}: routes (${profile})`);
    else mount();
  });
}
export {
  PLUGIN_ID,
  PLUGIN_VERSION,
  apply,
  dataDirForProfile,
  dshHome,
  hostProfileFor,
  inject,
  installSkillAndShims,
  isTrustedRequest,
  mountRoutes,
  name,
  resolveDataDir
};
