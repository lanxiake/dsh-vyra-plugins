#!/usr/bin/env node

// src/cli.ts
import { readFileSync as readFileSync3 } from "node:fs";
import { basename } from "node:path";

// src/host/market.ts
import { existsSync as existsSync3, mkdirSync as mkdirSync2, readFileSync as readFileSync2, renameSync as renameSync2, unlinkSync as unlinkSync2, writeFileSync as writeFileSync2 } from "node:fs";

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
function isSafeZipName(name) {
  if (name.length === 0 || name.length > ZIP_LIMITS.maxNameLength) return false;
  if (name.startsWith("/") || name.includes("\\") || name.includes("\0")) return false;
  if (/^[A-Za-z]:/.test(name)) return false;
  const segments = name.split("/");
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
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString("utf8");
    p += 46 + nameLen + extraLen + commentLen;
    if (!isSafeZipName(name)) throw new ZipError(`unsafe entry name: ${JSON.stringify(name.slice(0, 60))}`);
    if (seen.has(name)) throw new ZipError(`duplicate entry: ${name}`);
    seen.add(name);
    if (method !== 0 && method !== 8) throw new ZipError(`unsupported compression method ${method} for ${name}`);
    if (uncompressedSize > lim.maxEntryBytes) throw new ZipError(`entry too large: ${name}`);
    totalBytes += uncompressedSize;
    if (totalBytes > lim.maxTotalBytes) throw new ZipError("archive expands beyond the total size limit");
    if (localOffset + 30 > buf.length || buf.readUInt32LE(localOffset) !== LOCAL_SIG) throw new ZipError(`bad local header for ${name}`);
    const lNameLen = buf.readUInt16LE(localOffset + 26);
    const lExtraLen = buf.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + lNameLen + lExtraLen;
    if (dataStart + compressedSize > buf.length) throw new ZipError(`entry data out of bounds: ${name}`);
    const raw = buf.subarray(dataStart, dataStart + compressedSize);
    let data;
    if (method === 0) {
      data = Buffer.from(raw);
    } else {
      try {
        data = inflateRawSync(raw, { maxOutputLength: lim.maxEntryBytes });
      } catch {
        throw new ZipError(`failed to inflate ${name}`);
      }
    }
    if (data.length !== uncompressedSize) throw new ZipError(`size mismatch for ${name}`);
    entries.push({ name, data });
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
function compareSemver(a, b) {
  const pa = a.split("-");
  const pb = b.split("-");
  const na = pa[0].split(".").map(Number);
  const nb = pb[0].split(".").map(Number);
  for (let i = 0; i < Math.max(na.length, nb.length); i += 1) {
    const d = (na[i] ?? 0) - (nb[i] ?? 0);
    if (d !== 0) return d;
  }
  if (pa[1] === void 0 && pb[1] !== void 0) return 1;
  if (pa[1] !== void 0 && pb[1] === void 0) return -1;
  if (pa[1] !== void 0 && pb[1] !== void 0) return pa[1].localeCompare(pb[1]);
  return 0;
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
    const { wallpaperDim: _legacyDim, ...rest2 } = raw;
    return { ...rest2, schemaVersion: 3, wallpaperOpacity: DEFAULT_WALLPAPER_OPACITY };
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
function inferTagsFromFilename(name) {
  const tags = emptyTags();
  const text = String(name ?? "");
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
var MAX_ARCHIVE_BYTES = 16 * 1024 * 1024;
var ALLOWED_EXACT = /* @__PURE__ */ new Set(["pack.json", "palette.json", "LICENSE", "CREDITS.md", "thumb.webp", "thumb.png", "thumb.jpg"]);
var WALLPAPER_ENTRY_RE = /^wallpapers\/[A-Za-z0-9][A-Za-z0-9._-]*\.(webp|png|jpe?g|mp4|webm)$/i;
function sha256(buf) {
  return createHash("sha256").update(buf).digest("hex");
}
function isAllowedPackEntry(name) {
  return ALLOWED_EXACT.has(name) || WALLPAPER_ENTRY_RE.test(name);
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
  const out2 = [];
  for (const name of readdirSync(root).sort()) {
    if (name.startsWith(".")) continue;
    const full = join2(root, name);
    try {
      if (!statSync2(full).isDirectory()) continue;
    } catch {
      continue;
    }
    const manifest = readManifestAt(full);
    if (!manifest) continue;
    if (name !== packDirName(manifest.id, manifest.version)) continue;
    out2.push(manifest);
  }
  return out2;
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
    for (const name of readdirSync(root)) {
      if (name.startsWith(`${manifest.id}@`) && name !== finalName) rmSync(join2(root, name), { recursive: true, force: true });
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
    for (const name of readdirSync(root)) {
      if (name.startsWith(`${id}@`)) rmSync(join2(root, name), { recursive: true, force: true });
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
      const out2 = [];
      for (const item of list) {
        const v = validateWallpaperMeta(item);
        if (v.ok && v.value.source === source) out2.push(v.value);
      }
      return out2;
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
function cleanUploadName(name, fallback) {
  const cleaned = (name ?? "").replace(/\.[A-Za-z0-9]{1,5}$/, "").replace(/[\u0000-\u001f<>:"/\\|?*]/g, " ").replace(/\s+/g, " ").trim().slice(0, 40);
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
function entryStatus(entry, installedVersion, revoked) {
  if (isRevoked(revoked, entry.id, entry.version)) return "revoked";
  if (installedVersion === void 0) return "not-installed";
  return compareSemver(entry.version, installedVersion) > 0 ? "update-available" : "installed";
}
function mergeMarket(index, installed) {
  return index.packs.map((entry) => ({
    ...entry,
    status: entryStatus(entry, installed[entry.id], index.revoked),
    installedVersion: installed[entry.id]
  }));
}
function mergeWallpaperMarket(index, installedWallpapers) {
  return (index.wallpapers ?? []).map((entry) => ({
    ...entry,
    status: entryStatus(entry, installedWallpapers[entry.id], index.revoked),
    installedVersion: installedWallpapers[entry.id]
  }));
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
function pickCare(input) {
  const text = String(input ?? "").trim().toLowerCase();
  if (!text) return null;
  for (const entry of CARE_MAP) {
    if (entry.emotion === text || entry.label === input) return entry;
  }
  let best = null;
  for (const entry of CARE_MAP) {
    for (const kw of entry.keywords) {
      if (text.includes(kw.toLowerCase()) && (!best || kw.length > best.len)) best = { entry, len: kw.length };
    }
  }
  return best?.entry ?? null;
}
function careEmotionList() {
  return CARE_MAP.map((c) => c.emotion);
}

// src/host/care.ts
var CARE_LOCK_MINUTES = 90;
var CARE_SAME_EMOTION_COOLDOWN_MS = 30 * 6e4;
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

// src/meta.ts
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

// src/cli.ts
var argv = process.argv.slice(2);
var asJson = argv.includes("--json");
var args = argv.filter((a) => a !== "--json");
var [command, ...rest] = args;
var out = (line) => process.stdout.write(`${line}
`);
var fail = (message, code = 1) => {
  process.stderr.write(`${message}
`);
  process.exit(code);
};
function packLabel(p) {
  return `${p.id}  ${p.name}${p.nameEn ? ` (${p.nameEn})` : ""}`;
}
function mmhh(ts) {
  if (!ts) return "-";
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}
function autoSummary(state) {
  const a = state.auto;
  const lock = state.lockUntil > Date.now() ? `\uFF1B\u9501\u5B9A\u81F3 ${mmhh(state.lockUntil)}` : "";
  if (!a.enabled) return `\u81EA\u52A8\u5207\u6362\uFF1A\u5173${lock}`;
  const parts = [`\u89E6\u53D1=${a.triggers.join("+") || "\u65E0"}`];
  if (a.mood) parts.push(`\u5FC3\u60C5=${a.mood}`);
  if (a.triggers.includes("interval")) parts.push(`\u5468\u671F=${a.intervalMinutes}\u5206\u949F`);
  return `\u81EA\u52A8\u5207\u6362\uFF1A\u5F00\uFF08${parts.join("\uFF0C")}\uFF09${lock}`;
}
function stateLine(dir) {
  const state = readState(dir);
  const packs = knownPacks(dir);
  const active = packs.find((p) => p.id === state.active);
  return `\u5F53\u524D\u4E3B\u9898\uFF1A${active ? packLabel(active) : state.active}\uFF1B\u58C1\u7EB8\uFF1A${wallpaperSummary(dir, state)}\uFF1B${autoSummary(state)}`;
}
function effectiveWallpaper(dir, state) {
  if (state.wallpaperTakeover === false) return { id: null, mode: "off" };
  if (!state.wallpaperEnabled || state.active === NATIVE_PACK_ID) return { id: null, mode: "off" };
  const pool = localWallpapers(dir);
  if (state.wallpaperId) return { id: state.wallpaperId, mode: "pinned", wallpaper: pool.find((w) => w.id === state.wallpaperId) };
  if (state.active === AUTO_THEME_ID) {
    const fallback = pool.find((w) => w.id === DEFAULT_WALLPAPER_ID) ?? pool[0];
    return { id: fallback?.id ?? null, mode: "theme", wallpaper: fallback };
  }
  const pack = knownPacks(dir).find((p) => p.id === state.active);
  const follow = (pack?.defaultWallpaper ? pool.find((w) => w.id === pack.defaultWallpaper) : void 0) ?? pool.find((w) => w.theme === state.active);
  return { id: follow?.id ?? null, mode: "theme", wallpaper: follow };
}
function wallpaperSummary(dir, state) {
  if (state.wallpaperTakeover === false) return "\u58C1\u7EB8\u63A5\u7BA1\u5DF2\u5173\u95ED\uFF08\u4E0D\u63A5\u7BA1\u58C1\u7EB8\uFF09";
  if (state.active === NATIVE_PACK_ID) return "\u5B98\u65B9\u539F\u7248\u4E0D\u53E0\u52A0\u58C1\u7EB8";
  const eff = effectiveWallpaper(dir, state);
  if (eff.mode === "off") return "\u5173\u95ED";
  if (!eff.wallpaper) return "\u8DDF\u968F\u4E3B\u9898\uFF08\u65E0\u53EF\u7528\u63A8\u8350\u58C1\u7EB8\uFF09";
  return `${eff.wallpaper.name}\uFF08${eff.wallpaper.id}\uFF0C${eff.mode === "theme" ? "\u8DDF\u968F\u4E3B\u9898" : "\u56FA\u5B9A"}\uFF09`;
}
function help() {
  out(`vft ${PLUGIN_VERSION} \u2014 Vyra \u4E3B\u9898\u58C1\u7EB8\u5546\u5E97 CLI`);
  out("");
  out("\u7528\u6CD5\uFF1A");
  out("  vft list [--json]                     \u5217\u51FA 4 \u5957\u7CBE\u9009\u4E3B\u9898\u4E0E 2 \u79CD\u7279\u6B8A\u6A21\u5F0F");
  out("  vft current [--json]                  \u5F53\u524D\u4E3B\u9898\u4E0E\u81EA\u52A8\u5207\u6362\u72B6\u6001");
  out("  vft apply <id|mood:calm> [--lock \u5206\u949F]  \u5207\u6362\u4E3B\u9898\uFF08mood: \u7531\u5FC3\u60C5\u89C4\u5219\u9009\u4E00\u5957\uFF0C\u9ED8\u8BA4\u9501\u5B9A 60 \u5206\u949F\uFF09");
  out(`                                        \u7279\u6B8A\u6A21\u5F0F\uFF1A${NATIVE_PACK_ID}\uFF08\u5B98\u65B9\u539F\u7248\uFF09\u3001${AUTO_THEME_ID}\uFF08\u8DDF\u968F\u58C1\u7EB8\uFF09`);
  out("  vft install <id>                      \u4ECE\u5B98\u65B9\u5E02\u573A\u5B89\u88C5/\u66F4\u65B0\u4E3B\u9898\u5305");
  out("  vft uninstall <id>                    \u5378\u8F7D\u5DF2\u5B89\u88C5\u7684\u4E3B\u9898\u5305\uFF08\u5185\u7F6E\u5305\u4E0D\u53EF\u5378\u8F7D\uFF09");
  out("  vft wallpaper list                    \u5217\u51FA\u58C1\u7EB8\uFF08\u5185\u7F6E / \u5E02\u573A\u5DF2\u4E0B\u8F7D / \u6211\u7684\u4E0A\u4F20\uFF09");
  out("  vft wallpaper apply <id|auto|off>     \u5207\u6362\u58C1\u7EB8\uFF1Bauto=\u8DDF\u968F\u5F53\u524D\u4E3B\u9898\u63A8\u8350\uFF0Coff=\u5173\u95ED\u58C1\u7EB8");
  out("  vft wallpaper install <market-id>     \u4ECE\u58C1\u7EB8\u5E02\u573A\u4E0B\u8F7D\u5E76\u5E94\u7528\u4E00\u5F20\u58C1\u7EB8");
  out("  vft wallpaper upload <\u6587\u4EF6\u8DEF\u5F84>        \u4E0A\u4F20\u672C\u5730\u56FE\u7247\u6216\u89C6\u9891\u4F5C\u4E3A\u58C1\u7EB8\u5E76\u5E94\u7528");
  out("  vft wallpaper remove <id>             \u5220\u9664\u5DF2\u4E0A\u4F20/\u5DF2\u4E0B\u8F7D\u7684\u58C1\u7EB8\uFF08\u5185\u7F6E\u58C1\u7EB8\u4E0D\u53EF\u5220\uFF09");
  out("  vft wallpaper opacity <0-100>         \u8BBE\u7F6E\u58C1\u7EB8\u900F\u660E\u5EA6\uFF08\u6570\u503C\u8D8A\u5927\u58C1\u7EB8\u8D8A\u6E05\u6670\uFF0C0 \u53EA\u5269\u5F53\u524D\u4E3B\u9898\u5E95\u8272\uFF09");
  out("  vft care <\u60C5\u7EEA\u8BCD> [--lock \u5206\u949F]       \u60C5\u7EEA\u5173\u6000\uFF1A\u6309\u60C5\u7EEA\u81EA\u52A8\u6362\u4E00\u5957\u4E3B\u9898 + \u58C1\u7EB8\uFF0C\u5E76\u7ED9\u51FA\u4E00\u53E5\u5B89\u6170\uFF08\u9ED8\u8BA4\u9501\u5B9A 90 \u5206\u949F\uFF09");
  out("  vft care --list                       \u67E5\u770B\u652F\u6301\u7684\u60C5\u7EEA\u4E0E\u5BF9\u5E94\u7684\u4E3B\u9898\u58C1\u7EB8");
  out("  vft auto [status|on|off|mood <m>|interval <min>|triggers a,b]");
  out("  vft market [--refresh]                \u67E5\u770B\u5B98\u65B9\u5E02\u573A\u7D22\u5F15");
  out("  vft --json                           \u4EE5\u4E0A\u547D\u4EE4\u5747\u53EF\u52A0\uFF0C\u8F93\u51FA\u673A\u5668\u53EF\u8BFB JSON");
  out("");
  out(`\u5FC3\u60C5\u8BCD\u8868\uFF1A${MOODS.join(", ")}`);
  out(`\u89E6\u53D1\u6E90\uFF1A${AUTO_TRIGGERS.join(", ")}\uFF1B\u5468\u671F\u53EF\u9009\uFF1A${INTERVAL_MINUTES.join("/")} \u5206\u949F`);
}
async function main() {
  const dir = resolveDataDir();
  if (!command || command === "--help" || command === "-h" || command === "help") {
    help();
    return;
  }
  if (command === "--version" || command === "-v") {
    out(PLUGIN_VERSION);
    return;
  }
  if (command === "list") {
    const state = readState(dir);
    const packs = knownPacks(dir);
    if (asJson) {
      out(JSON.stringify({ dir, active: state.active, packs: packs.map((p) => ({ ...p, active: p.id === state.active, builtin: BUILTIN_BY_ID.has(p.id), special: SPECIAL_PACK_IDS.includes(p.id), installed: state.installed[p.id] ?? (BUILTIN_BY_ID.has(p.id) ? p.version : void 0) })) }, null, 2));
      return;
    }
    for (const p of packs) {
      const mark = p.id === state.active ? "*" : " ";
      const kind = SPECIAL_PACK_IDS.includes(p.id) ? "\u6A21\u5F0F" : BUILTIN_BY_ID.has(p.id) ? "\u5185\u7F6E" : `\u5DF2\u5B89\u88C5 ${state.installed[p.id] ?? ""}`.trim();
      out(`${mark} ${packLabel(p)}  [${kind}]  \u60C5\u7EEA:${p.tags.mood.join("/") || "-"}`);
    }
    return;
  }
  if (command === "current") {
    const state = readState(dir);
    const active = knownPacks(dir).find((p) => p.id === state.active);
    const eff = effectiveWallpaper(dir, state);
    if (asJson) {
      out(JSON.stringify({ active: state.active, pack: active ?? null, wallpaperEnabled: state.wallpaperEnabled, wallpaperTakeover: state.wallpaperTakeover !== false, wallpaper: eff, wallpaperOpacity: state.wallpaperOpacity, auto: state.auto, lockUntil: state.lockUntil, history: state.history.slice(-5) }, null, 2));
      return;
    }
    out(stateLine(dir));
    const last = state.history[state.history.length - 1];
    if (last) out(`\u6700\u8FD1\u4E00\u6B21\u5207\u6362\uFF1A${last.at}  ${last.from} \u2192 ${last.to}  (${last.trigger})`);
    return;
  }
  if (command === "apply") {
    const spec = rest[0];
    if (!spec) fail("\u7528\u6CD5\uFF1Avft apply <id|mood:calm> [--lock \u5206\u949F]");
    const lockIdx = rest.indexOf("--lock");
    const lockMinutes = lockIdx >= 0 ? Number(rest[lockIdx + 1]) : void 0;
    const result = applyPackById(dir, spec, {
      trigger: spec.startsWith("mood:") ? `agent:mood` : "agent",
      lockMinutes: Number.isFinite(lockMinutes) ? lockMinutes : void 0
    });
    const pack = knownPacks(dir).find((p) => p.id === result.to);
    if (asJson) {
      out(JSON.stringify({ from: result.from, to: result.to, trigger: result.trigger, state: result.state }, null, 2));
      return;
    }
    out(`\u5DF2\u5207\u6362\uFF1A${result.from} \u2192 ${pack ? packLabel(pack) : result.to}`);
    out(stateLine(dir));
    return;
  }
  if (command === "install") {
    const id = rest[0];
    if (!id) fail("\u7528\u6CD5\uFF1Avft install <id>\uFF08\u7528 vft market \u67E5\u770B\u53EF\u5B89\u88C5\u7684\u5305\uFF09");
    const { result, entry } = await installFromMarket(dir, id);
    if (asJson) {
      out(JSON.stringify({ installed: result.manifest.id, version: result.manifest.version, entry }, null, 2));
      return;
    }
    out(`\u5DF2\u5B89\u88C5\uFF1A${packLabel(result.manifest)}  v${result.manifest.version}`);
    out(`\u7528 vft apply ${result.manifest.id} \u5207\u6362\u5230\u5B83\u3002`);
    return;
  }
  if (command === "uninstall") {
    const id = rest[0];
    if (!id) fail("\u7528\u6CD5\uFF1Avft uninstall <id>");
    const state = uninstallPack(dir, id);
    if (asJson) {
      out(JSON.stringify({ removed: id, active: state.active }, null, 2));
      return;
    }
    out(`\u5DF2\u5378\u8F7D\uFF1A${id}\uFF1B\u5F53\u524D\u4E3B\u9898\uFF1A${state.active}`);
    return;
  }
  if (command === "care") {
    if (rest[0] === "--list" || rest[0] === "list") {
      if (asJson) {
        out(JSON.stringify({ emotions: CARE_MAP.map((c) => ({ emotion: c.emotion, label: c.label, theme: c.theme, wallpaper: c.wallpaper, keywords: c.keywords })) }, null, 2));
        return;
      }
      for (const c of CARE_MAP) out(`${c.emotion.padEnd(8)} ${c.label}  \u2192  ${c.theme} + ${c.wallpaper}  \uFF08${c.keywords.slice(0, 5).join("\u3001")}\u2026\uFF09`);
      return;
    }
    const word = rest[0];
    if (!word) fail(`\u7528\u6CD5\uFF1Avft care <\u60C5\u7EEA\u8BCD>\uFF08\u53EF\u9009\uFF1A${careEmotionList().join(" / ")}\uFF0C\u6216\u4E2D\u6587\u5982\u300C\u96BE\u8FC7\u300D\u300C\u7126\u8651\u300D\u300C\u5F00\u5FC3\u300D\uFF09`);
    const mapping = pickCare(word);
    if (!mapping) fail(`\u6CA1\u8BA4\u51FA\u300C${word}\u300D\u5BF9\u5E94\u7684\u60C5\u7EEA\uFF1B\u53EF\u7528\uFF1A${CARE_MAP.map((c) => `${c.emotion}(${c.label})`).join("\u3001")}`);
    const lockIdx = rest.indexOf("--lock");
    const lockMinutes = lockIdx >= 0 ? Number(rest[lockIdx + 1]) : 90;
    const applied = applyCare(dir, mapping, {
      lockMinutes: Number.isFinite(lockMinutes) ? lockMinutes : 90
    });
    const state = readState(dir);
    const pack = knownPacks(dir).find((p) => p.id === state.active);
    const wp = localWallpapers(dir).find((w) => w.id === state.wallpaperId);
    if (asJson) {
      out(JSON.stringify({
        emotion: mapping.emotion,
        label: mapping.label,
        message: mapping.message,
        theme: { id: state.active, name: pack?.name ?? state.active, poem: pack?.poem ?? "" },
        wallpaper: wp ? { id: wp.id, name: wp.name, poem: wp.poem ?? "" } : { id: state.wallpaperId },
        from: applied.from,
        state
      }, null, 2));
      return;
    }
    out(mapping.message);
    out(`\u5DF2\u5207\u6362\u4E3B\u9898\uFF1A${pack ? packLabel(pack) : state.active}\uFF1B\u58C1\u7EB8\uFF1A${wp ? wp.name : state.wallpaperId}`);
    return;
  }
  if (command === "wallpaper") {
    const sub = rest[0] ?? "list";
    const state = readState(dir);
    if (sub === "list") {
      const pool = localWallpapers(dir);
      const eff = effectiveWallpaper(dir, state);
      if (asJson) {
        out(JSON.stringify({ enabled: state.wallpaperEnabled, takeover: state.wallpaperTakeover !== false, pinned: state.wallpaperId, active: eff.id, mode: eff.mode, opacity: state.wallpaperOpacity, wallpapers: pool.map((w) => ({ id: w.id, name: w.name, kind: w.kind, source: w.source, theme: w.theme ?? null, active: w.id === eff.id })) }, null, 2));
        return;
      }
      out(`\u58C1\u7EB8\uFF1A${wallpaperSummary(dir, state)}\uFF08\u900F\u660E\u5EA6 ${state.wallpaperOpacity} / 100\uFF09`);
      for (const w of pool) {
        const mark = w.id === eff.id ? "*" : " ";
        const src = w.source === "builtin" ? "\u5185\u7F6E" : w.source === "market" ? "\u5E02\u573A" : "\u6211\u7684";
        out(`${mark} ${w.id}  ${w.name}  [${src}${w.kind === "video" ? "\xB7\u89C6\u9891" : ""}]${w.theme ? `  \u63A8\u8350\u4E3B\u9898:${w.theme}` : ""}`);
      }
      return;
    }
    if (sub === "apply") {
      const target = rest[1];
      if (!target) fail("\u7528\u6CD5\uFF1Avft wallpaper apply <id|auto|off>");
      if (target === "auto") {
        patchState(dir, { wallpaperId: null, wallpaperEnabled: true, wallpaperTakeover: true });
        out(asJson ? JSON.stringify({ mode: "theme", state: readState(dir) }) : `\u58C1\u7EB8\u5DF2\u6539\u4E3A\u8DDF\u968F\u5F53\u524D\u4E3B\u9898\uFF1A${wallpaperSummary(dir, readState(dir))}`);
        return;
      }
      if (target === "off") {
        patchState(dir, { wallpaperEnabled: false });
        out(asJson ? JSON.stringify({ mode: "off", state: readState(dir) }) : "\u58C1\u7EB8\u5DF2\u5173\u95ED\u3002");
        return;
      }
      patchState(dir, { wallpaperId: target, wallpaperEnabled: true });
      const next = readState(dir);
      out(asJson ? JSON.stringify({ mode: "pinned", active: next.wallpaperId, state: next }) : `\u58C1\u7EB8\u5DF2\u5207\u6362\uFF1A${wallpaperSummary(dir, next)}`);
      return;
    }
    if (sub === "install") {
      const id = rest[1];
      if (!id) fail("\u7528\u6CD5\uFF1Avft wallpaper install <market-id>\uFF08vft market --json \u7684 wallpapers \u91CC\u53EF\u67E5\u770B\uFF09");
      const { wallpaper } = await installWallpaperFromMarket(dir, id);
      patchState(dir, { wallpaperId: wallpaper.id, wallpaperEnabled: true });
      out(asJson ? JSON.stringify({ installed: wallpaper, state: readState(dir) }, null, 2) : `\u5DF2\u4E0B\u8F7D\u5E76\u5E94\u7528\u58C1\u7EB8\uFF1A${wallpaper.name}\uFF08${wallpaper.id}\uFF09`);
      return;
    }
    if (sub === "upload") {
      const file = rest[1];
      if (!file) fail("\u7528\u6CD5\uFF1Avft wallpaper upload <\u56FE\u7247\u6216\u89C6\u9891\u6587\u4EF6\u8DEF\u5F84>");
      let data;
      try {
        data = readFileSync3(file);
      } catch {
        fail(`\u8BFB\u4E0D\u5230\u6587\u4EF6\uFF1A${file}`);
      }
      const { wallpaper } = addUserWallpaper(dir, { name: basename(file), data, apply: true });
      out(asJson ? JSON.stringify({ uploaded: wallpaper, state: readState(dir) }, null, 2) : `\u5DF2\u4E0A\u4F20\u5E76\u5E94\u7528\u58C1\u7EB8\uFF1A${wallpaper.name}\uFF08${wallpaper.id}\uFF0C${wallpaper.kind === "video" ? "\u89C6\u9891" : "\u56FE\u7247"}\uFF09`);
      return;
    }
    if (sub === "remove") {
      const id = rest[1];
      if (!id) fail("\u7528\u6CD5\uFF1Avft wallpaper remove <id>");
      const next = removeWallpaper(dir, id);
      out(asJson ? JSON.stringify({ removed: id, state: next }) : `\u5DF2\u5220\u9664\u58C1\u7EB8\uFF1A${id}\uFF1B\u5F53\u524D\u58C1\u7EB8\uFF1A${wallpaperSummary(dir, next)}`);
      return;
    }
    if (sub === "opacity") {
      const n = Number(rest[1]);
      if (!Number.isFinite(n)) fail("\u7528\u6CD5\uFF1Avft wallpaper opacity <0-100>");
      const next = patchState(dir, { wallpaperOpacity: n });
      out(asJson ? JSON.stringify({ wallpaperOpacity: next.wallpaperOpacity }) : `\u58C1\u7EB8\u900F\u660E\u5EA6\uFF1A${next.wallpaperOpacity} / 100`);
      return;
    }
    fail(`\u672A\u77E5\u5B50\u547D\u4EE4\uFF1Awallpaper ${sub}\uFF08\u53EF\u9009\uFF1Alist | apply | install | upload | remove | opacity\uFF09`);
  }
  if (command === "market") {
    const state = readState(dir);
    const fetched = await fetchMarketIndex(dir, state, { force: rest.includes("--refresh") });
    const rows = mergeMarket(fetched.index, state.installed);
    const wpRows = mergeWallpaperMarket(fetched.index, state.installedWallpapers);
    if (asJson) {
      out(JSON.stringify({ url: fetched.url, fromCache: fetched.fromCache, generatedAt: fetched.index.generatedAt, packs: rows, wallpapers: wpRows }, null, 2));
      return;
    }
    const labels = { "not-installed": "\u672A\u5B89\u88C5", installed: "\u5DF2\u5B89\u88C5", "update-available": "\u53EF\u66F4\u65B0", revoked: "\u5DF2\u64A4\u56DE" };
    out(`\u5E02\u573A\u7D22\u5F15\uFF1A${fetched.url}${fetched.fromCache ? "\uFF08\u7F13\u5B58\uFF09" : ""}  \u751F\u6210\u4E8E ${fetched.index.generatedAt}`);
    for (const row of rows) {
      const bits = [labels[row.status] ?? row.status];
      if (row.status === "update-available" && row.installedVersion) bits.push(`${row.installedVersion} \u2192 ${row.version}`);
      if (row.status === "installed" && row.installedVersion) bits.push(row.installedVersion);
      else if (row.status === "not-installed") bits.push(row.version);
      out(`  ${row.id}  ${row.name}${row.nameEn ? ` (${row.nameEn})` : ""}  ${bits.join(" ")}  ${(row.size / 1024).toFixed(1)} KB`);
    }
    if (wpRows.length > 0) {
      out("\u58C1\u7EB8\u5E02\u573A\uFF1A");
      for (const row of wpRows) {
        const status = labels[row.status] ?? row.status;
        const kind = row.official ? "[\u5B98\u65B9\u52A8\u6001]" : row.kind === "video" ? "[\u89C6\u9891]" : "";
        const size = row.size >= 1024 * 1024 ? `${(row.size / 1024 / 1024).toFixed(1)} MB` : `${(row.size / 1024).toFixed(1)} KB`;
        out(`  ${row.id}  ${row.name}${kind ? ` ${kind}` : ""}  ${status}  ${size}`);
      }
    }
    return;
  }
  if (command === "auto") {
    const sub = rest[0] ?? "status";
    const state = readState(dir);
    if (sub === "status") {
      if (asJson) {
        out(JSON.stringify({ auto: state.auto, lockUntil: state.lockUntil }, null, 2));
        return;
      }
      out(autoSummary(state));
      return;
    }
    if (sub === "on" || sub === "off") {
      const next = patchState(dir, { auto: { enabled: sub === "on" } });
      out(asJson ? JSON.stringify({ auto: next.auto }) : autoSummary(next));
      return;
    }
    if (sub === "mood") {
      const value = rest[1];
      if (!value) fail(`\u7528\u6CD5\uFF1Avft auto mood <${MOODS.join("|")}|none>`);
      const mood = value === "none" || value === "null" ? null : value;
      if (mood !== null && !MOODS.includes(mood)) fail(`\u672A\u77E5\u5FC3\u60C5\uFF1A${value}\uFF08\u53EF\u9009\uFF1A${MOODS.join(", ")} \u6216 none\uFF09`);
      const next = patchState(dir, { auto: { mood } });
      out(asJson ? JSON.stringify({ auto: next.auto }) : autoSummary(next));
      return;
    }
    if (sub === "interval") {
      const minutes = Number(rest[1]);
      if (!INTERVAL_MINUTES.includes(minutes)) fail(`\u5468\u671F\u53EA\u80FD\u662F\uFF1A${INTERVAL_MINUTES.join(" / ")} \u5206\u949F`);
      const next = patchState(dir, { auto: { intervalMinutes: minutes } });
      out(asJson ? JSON.stringify({ auto: next.auto }) : autoSummary(next));
      return;
    }
    if (sub === "triggers") {
      const list = (rest[1] ?? "").split(",").map((s) => s.trim()).filter(Boolean);
      const bad = list.filter((t) => !AUTO_TRIGGERS.includes(t));
      if (bad.length > 0 || list.length === 0) fail(`\u89E6\u53D1\u6E90\u53EA\u80FD\u662F ${AUTO_TRIGGERS.join(", ")} \u7684\u5B50\u96C6\uFF08\u9017\u53F7\u5206\u9694\uFF09`);
      const next = patchState(dir, { auto: { triggers: list } });
      out(asJson ? JSON.stringify({ auto: next.auto }) : autoSummary(next));
      return;
    }
    fail(`\u672A\u77E5\u5B50\u547D\u4EE4\uFF1Aauto ${sub}\uFF08\u53EF\u9009\uFF1Astatus | on | off | mood | interval | triggers\uFF09`);
  }
  fail(`\u672A\u77E5\u547D\u4EE4\uFF1A${command}\uFF08\u7528 vft --help \u67E5\u770B\u7528\u6CD5\uFF09`);
}
main().catch((err) => {
  if (err instanceof StoreError || err instanceof MarketError) fail(`\u5931\u8D25\uFF08${err.code}\uFF09\uFF1A${err.message}`);
  fail(err instanceof Error ? `\u5931\u8D25\uFF1A${err.message}` : String(err));
});
export {
  DEFAULT_PACK_ID
};
