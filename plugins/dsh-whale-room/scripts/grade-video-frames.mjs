// 把生成的视频帧的色彩拉回原画。
//
// 背景问题：H3 出的视频是白底，白底会把统计拉偏（a*≈0, b*≈0）。
// 这里只统计**角色像素**——判据是"与画面边缘连通的近白"之外的区域，
// 和白底抠图用的是同一套逻辑。
//
// 用法：node scripts/grade-video-frames.mjs <基准立绘.png> <帧目录> <输出目录>
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from "node:fs";
import { inflateSync, deflateSync } from "node:zlib";
import { join } from "node:path";

function decodePng(buf) {
  let off = 8, width = 0, height = 0, bitDepth = 0, colorType = 0;
  const idat = [];
  while (off < buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString("ascii", off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === "IHDR") { width = data.readUInt32BE(0); height = data.readUInt32BE(4); bitDepth = data[8]; colorType = data[9]; }
    else if (type === "IDAT") idat.push(data);
    else if (type === "IEND") break;
    off += 12 + len;
  }
  if (bitDepth !== 8) throw new Error(`只支持 8 位 PNG，实际 ${bitDepth}`);
  const raw = inflateSync(Buffer.concat(idat));
  const ch = colorType === 6 ? 4 : colorType === 2 ? 3 : 0;
  if (!ch) throw new Error(`不支持的 PNG 类型 ${colorType}`);
  const rgba = Buffer.alloc(width * height * 4);
  const stride = width * ch;
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)];
    const line = Buffer.from(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    for (let x = 0; x < stride; x++) {
      const a = x >= ch ? line[x - ch] : 0, b = prev[x], c = x >= ch ? prev[x - ch] : 0;
      let v = line[x];
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) {
        const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      line[x] = v & 0xff;
    }
    for (let x = 0; x < width; x++) {
      const si = x * ch, di = (y * width + x) * 4;
      rgba[di] = line[si]; rgba[di + 1] = line[si + 1]; rgba[di + 2] = line[si + 2];
      rgba[di + 3] = ch === 4 ? line[si + 3] : 255;
    }
    prev = line;
  }
  return { width, height, rgba };
}

const CRC = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c; }
  return t;
})();
const crc32 = (b) => { let c = -1; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ -1) >>> 0; };
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const c = Buffer.alloc(4); c.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, c]);
}
function encodePngRgba(w, h, rgba) {
  const stride = w * 4;
  const raw = Buffer.alloc(h * (stride + 1));
  for (let y = 0; y < h; y++) { raw[y * (stride + 1)] = 0; rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride); }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0)),
  ]);
}

/* ---------------------------- Lab ---------------------------- */
const toLinear = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const toSrgb = (c) => (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);

function rgbToLab(r, g, b) {
  const R = toLinear(r), G = toLinear(g), B = toLinear(b);
  const X = R * 0.4124564 + G * 0.3575761 + B * 0.1804375;
  const Y = R * 0.2126729 + G * 0.7151522 + B * 0.0721750;
  const Z = R * 0.0193339 + G * 0.1191920 + B * 0.9503041;
  const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const fx = f(X / 0.95047), fy = f(Y / 1.0), fz = f(Z / 1.08883);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}
function labToRgb(L, a, bb) {
  const fy = (L + 16) / 116, fx = fy + a / 500, fz = fy - bb / 200;
  const finv = (t) => (t ** 3 > 0.008856 ? t ** 3 : (t - 16 / 116) / 7.787);
  const X = 0.95047 * finv(fx), Y = 1.0 * finv(fy), Z = 1.08883 * finv(fz);
  const R = X * 3.2404542 + Y * -1.5371385 + Z * -0.4985314;
  const G = X * -0.9692660 + Y * 1.8760108 + Z * 0.0415560;
  const B = X * 0.0556434 + Y * -0.2040259 + Z * 1.0572252;
  return [
    toSrgb(Math.max(0, Math.min(1, R))),
    toSrgb(Math.max(0, Math.min(1, G))),
    toSrgb(Math.max(0, Math.min(1, B))),
  ];
}

/* -------------------- 角色像素掩码（排除背景） -------------------- */
/**
 * 白底抠图：从画面四边做 BFS，把**与边缘连通的近白**标成背景。
 * 角色身上的白色蕾丝不与边缘连通，会被保留——这一点很重要，
 * 用亮度阈值会把围裙和发箍一起吃掉。
 */
function characterMask(img, thresh = 236) {
  const { width: W, height: H, rgba } = img;
  const lum = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) {
    lum[i] = ((rgba[i * 4] + rgba[i * 4 + 1] + rgba[i * 4 + 2]) / 3) | 0;
  }
  const isBg = new Uint8Array(W * H);
  const stack = new Int32Array(W * H);
  let sp = 0;
  const seed = (i) => { if (!isBg[i] && lum[i] >= thresh) { isBg[i] = 1; stack[sp++] = i; } };
  for (let x = 0; x < W; x++) { seed(x); seed((H - 1) * W + x); }
  for (let y = 0; y < H; y++) { seed(y * W); seed(y * W + W - 1); }
  while (sp > 0) {
    const i = stack[--sp];
    const x = i % W, y = (i - x) / W;
    if (x > 0) seed(i - 1);
    if (x < W - 1) seed(i + 1);
    if (y > 0) seed(i - W);
    if (y < H - 1) seed(i + W);
  }
  return isBg;
}

function stats(img, mask) {
  const sum = [0, 0, 0], sumSq = [0, 0, 0];
  let n = 0;
  for (let i = 0; i < img.width * img.height; i++) {
    if (mask && mask[i]) continue;                 // 跳过背景
    if (img.rgba[i * 4 + 3] < 200) continue;       // 跳过半透明
    const lab = rgbToLab(img.rgba[i * 4] / 255, img.rgba[i * 4 + 1] / 255, img.rgba[i * 4 + 2] / 255);
    for (let c = 0; c < 3; c++) { sum[c] += lab[c]; sumSq[c] += lab[c] * lab[c]; }
    n++;
  }
  const mean = sum.map((s) => s / n);
  const std = sumSq.map((s, c) => Math.sqrt(Math.max(1e-6, s / n - mean[c] * mean[c])));
  return { mean, std, n };
}

/* ---------------------------- 主流程 ---------------------------- */
const [refFile, inDir, outDir] = process.argv.slice(2);
if (!refFile || !inDir || !outDir) {
  console.error("用法: node scripts/grade-video-frames.mjs <基准立绘.png> <帧目录> <输出目录>");
  process.exit(1);
}
mkdirSync(outDir, { recursive: true });

// 基准：原画（有 alpha）直接用；白底图先抠背景
{
  const img = decodePng(readFileSync(refFile));
  const hasAlpha = img.rgba.some((v, i) => i % 4 === 3 && v < 250);
  var refImg = img;
  var refMask = hasAlpha ? null : characterMask(img);
}
const R = stats(refImg, refMask);
console.log(`[grade] 基准 ${refFile.split("/").pop()}  L*=${R.mean[0].toFixed(1)} a*=${R.mean[1].toFixed(1)} b*=${R.mean[2].toFixed(1)}  样本 ${R.n}`);

const files = readdirSync(inDir).filter((f) => f.endsWith(".png")).sort();
// 用第一帧定色调偏移，**所有帧共用同一组参数**——
// 逐帧自适应会让相邻帧的色调忽明忽暗，看起来像在闪烁。
const first = decodePng(readFileSync(join(inDir, files[0])));
const mask = characterMask(first);
const S = stats(first, mask);
console.log(`[grade] 首帧  L*=${S.mean[0].toFixed(1)} a*=${S.mean[1].toFixed(1)} b*=${S.mean[2].toFixed(1)}  样本 ${S.n}`);

/**
 * 调色两步走。
 *
 * 实测（compare-color.mjs）：视频的平均饱和度只有原画的 55%，
 * 红色通道还高 27——发灰、发暖、发闷。
 *
 * 第一步 · Lab 挪色相：把 a 分量和 b 分量的均值挪到基准上，修正"偏暖"。
 *   只挪均值、**不放大 std**——放大 std 会改变色彩关系（试过，整体发紫）。
 *
 * 第二步 · HSV 补饱和度：只乘 S，H 和 V 都不动。
 *   这是关键：Lab 里放大 b 分量会同时提亮、偏色；
 *   HSV 只改饱和度，亮度和色相保持原样，画面上就是"更鲜"而不会"变形"。
 */
const satArg = process.argv.indexOf('--sat')
const SAT_BOOST = satArg >= 0 ? Number(process.argv[satArg + 1]) : 1.45

// 第一步：只挪均值，不缩放
/**
 * 第一步只挪 b 分量（蓝-黄轴），**不挪 a 分量（红-绿轴）**。
 *
 * 为什么：实测视频比原画偏"红"（R 通道高 27），但那个偏差主要来自
 * **整体偏亮偏暖**，不是色相偏移。给 a 分量加 +4.4 会把人脸推成高原红，
 * 反而更偏。
 */
const shift = [0, 0, R.mean[2] - S.mean[2]]

/**
 * **只给"有色"的像素挪蓝轴**，白色和浅灰保持不动。
 *
 * 这是调色里最容易翻车的地方：
 *   围裙是白的（原画 rgb(188,195,212)），如果按全局把 b 分量往蓝推，
 *   白围裙会变成淡蓝——实测调完是 rgb(163,175,220)，一眼看出不对。
 *
 * 判据：用原图的彩度判断。彩度低的（白、灰、浅蕾丝）完全不挪；
 * 彩度高的（头发、裙子、尾巴）全额挪。中间线性过渡。
 *
 * 阈值 0.06 / 0.20 来自这张图的实测分布：
 *   围裙 max-min ≈ 0.09（本身带一点冷白）
 *   头发 max-min ≈ 0.38
 */
function blueShiftWeight(r, g, b) {
  const mx = Math.max(r, g, b)
  const mn = Math.min(r, g, b)
  const chroma = mx === 0 ? 0 : (mx - mn) / mx
  return Math.min(1, Math.max(0, (chroma - 0.06) / 0.14))
}

// 第二步：按 std 比例算饱和度增益（std 反映的是"色彩变化的幅度"，成正比于饱和度）
const EPS = 1e-3
const lumStdRef = Math.max(EPS, R.std[0])
const lumStdSrc = Math.max(EPS, S.std[0])
// 用 a*/b* 的 std 比来估计饱和度损失；取两者的几何平均，避免某一项过冲
const chromaGain = Math.sqrt(
  ((R.std[1] + EPS) / (S.std[1] + EPS)) * ((R.std[2] + EPS) / (S.std[2] + EPS)),
)
// 钳制：放大超过 2 倍会把噪点也放大成色块
const satGain = Math.min(2.0, Math.max(1.0, chromaGain)) * SAT_BOOST

console.log(
  `[grade] Lab 挪色相 a*${shift[1] >= 0 ? '+' : ''}${shift[1].toFixed(2)} ` +
  `b*${shift[2] >= 0 ? '+' : ''}${shift[2].toFixed(2)}；HSV 饱和度 ×${satGain.toFixed(2)}`,
)
console.log(
  `       基准 std a*=${R.std[1].toFixed(2)} b*=${R.std[2].toFixed(2)} L*=${lumStdRef.toFixed(1)}；` +
  `视频 std a*=${S.std[1].toFixed(2)} b*=${S.std[2].toFixed(2)} L*=${lumStdSrc.toFixed(1)}`,
)

/* ---------------------------- HSV ---------------------------- */

function rgbToHsv(r, g, b) {
  r /= 255; g /= 255; b /= 255
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b)
  const d = mx - mn
  let h = 0
  if (d > 0) {
    if (mx === r) h = ((g - b) / d) % 6
    else if (mx === g) h = (b - r) / d + 2
    else h = (r - g) / d + 4
    h *= 60
    if (h < 0) h += 360
  }
  return [h, mx === 0 ? 0 : d / mx, mx]
}

function hsvToRgb(h, s, v) {
  const c = v * s
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1))
  const m = v - c
  let r = 0, g = 0, b = 0
  if (h < 60) { r = c; g = x }
  else if (h < 120) { r = x; g = c }
  else if (h < 180) { g = c; b = x }
  else if (h < 240) { g = x; b = c }
  else if (h < 300) { r = x; b = c }
  else { r = c; b = x }
  return [(r + m) * 255, (g + m) * 255, (b + m) * 255]
}

for (const f of files) {
  const img = decodePng(readFileSync(join(inDir, f)));
  const m = characterMask(img);
  for (let i = 0; i < img.width * img.height; i++) {
    if (m[i]) continue; // 背景保持纯白，不要染色

    // 第一步：Lab 挪色相（不动 L*）
    let lab = rgbToLab(img.rgba[i * 4] / 255, img.rgba[i * 4 + 1] / 255, img.rgba[i * 4 + 2] / 255)

    /**
     * 1.5 步：**皮肤去红**。
     *
     * H3 出的视频肤色普遍偏红（实测平均 R 比原画高 27）。
     * 只降低饱和度增益治标不治本——脸还是红的，只是没那么艳。
     *
     * 这里直接把皮肤像素的 a 分量（红-绿轴）**拉回接近中性**。
     * 判据和下面肤色保护一致：橙红区间、中高亮度、低饱和。
     *
     * 只做线性拉伸不做硬赋值，脸上的腮红（红色更强）会因为 a 值高而保留更多。
     */
    {
      const hsv0 = rgbToHsv(img.rgba[i * 4], img.rgba[i * 4 + 1], img.rgba[i * 4 + 2])
      const [h0, s0, v0] = hsv0
      const isSkin = h0 > 20 && h0 < 40 && v0 > 0.45 && v0 < 0.95 && s0 < 0.35
      if (isSkin) {
        // a* 在 Lab 里 0 是中性，正值偏红。皮肤保留一点点暖（+2），其余抹掉。
        const targetA = 2
        const pull = 0.78   // 往中性拉多少（0.65 时脸还偏红，提到 0.78）
        lab = [lab[0], lab[1] + (targetA - lab[1]) * pull, lab[2]]
      }
    }

    const out = labToRgb(lab[0], lab[1] + shift[1], lab[2] + shift[2] * blueShiftWeight(
      img.rgba[i * 4] / 255, img.rgba[i * 4 + 1] / 255, img.rgba[i * 4 + 2] / 255,
    ));
    let r = out[0] * 255, g = out[1] * 255, b = out[2] * 255;

    // 第二步：HSV 补饱和度（不动 H 和 V）
    if (satGain !== 1) {
      const [h, s, v] = rgbToHsv(r, g, b);
      // 已经很淡的像素（接近白/灰）不提饱和，否则会把背景噪点变成色斑
      if (s > 0.02) {
        /**
         * 肤色保护。
         *
         * 全局 ×2 的增益对头发刚好，但会把脸推成"高原红"——
         * 因为皮肤本身的饱和度低，同等倍率下相对变化更大。
         *
         * 判据要**窄**：只有"橙红区间 + 中高亮度 + 本来就是低饱和"的像素才算皮肤。
         * 之前判宽了，把蓝色的眼睛和腮红一起保护了，结果是"脸还是红、眼睛反而变淡"。
         *
         * 色相 20°~40° 是皮肤的安全区；腮红在 0°~15°，眼睛在 200°~260°，都不会命中。
         */
        const skinHue = h > 20 && h < 40
        const skinLum = v > 0.45 && v < 0.95
        const skinSat = s < 0.35
        const skinness = skinHue && skinLum && skinSat
          ? 1 - Math.min(1, Math.max(0, (s - 0.18) / 0.12))
          : 0
        const localGain = satGain * (1 - skinness * 0.9)
        if (localGain !== 1) {
          [r, g, b] = hsvToRgb(h, Math.min(1, s * localGain), v);
        }
      }
    }

    img.rgba[i * 4] = Math.round(Math.max(0, Math.min(255, r)));
    img.rgba[i * 4 + 1] = Math.round(Math.max(0, Math.min(255, g)));
    img.rgba[i * 4 + 2] = Math.round(Math.max(0, Math.min(255, b)));
  }
  writeFileSync(join(outDir, f), encodePngRgba(img.width, img.height, img.rgba));
}
console.log(`[grade] 已写出 ${files.length} 帧到 ${outDir}`);