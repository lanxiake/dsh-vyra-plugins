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

// 只调 a*/b*（色相和饱和度），L* 保持不动：
// 视频的曝光是 H3 定的，拉 L* 会让高光过曝或暗部死黑。
// 目标饱和度略微超过基准（1.15 倍），因为原画的蓝是高饱和的，
// 而视频经过编码会有轻微掉色。
const SAT_BOOST = 1.15;
const scale = [1, (R.std[1] / S.std[1]) * SAT_BOOST, (R.std[2] / S.std[2]) * SAT_BOOST];
const shift = [0, R.mean[1] - S.mean[1] * scale[1], R.mean[2] - S.mean[2] * scale[2]];
console.log(`[grade] 缩放 a*×${scale[1].toFixed(2)} b*×${scale[2].toFixed(2)}，共 ${files.length} 帧`);

for (const f of files) {
  const img = decodePng(readFileSync(join(inDir, f)));
  const m = characterMask(img);
  for (let i = 0; i < img.width * img.height; i++) {
    if (m[i]) continue; // 背景保持纯白，不要染色
    const lab = rgbToLab(img.rgba[i * 4] / 255, img.rgba[i * 4 + 1] / 255, img.rgba[i * 4 + 2] / 255);
    const out = labToRgb(lab[0], lab[1] * scale[1] + shift[1], lab[2] * scale[2] + shift[2]);
    img.rgba[i * 4] = Math.round(out[0] * 255);
    img.rgba[i * 4 + 1] = Math.round(out[1] * 255);
    img.rgba[i * 4 + 2] = Math.round(out[2] * 255);
  }
  writeFileSync(join(outDir, f), encodePngRgba(img.width, img.height, img.rgba));
}
console.log(`[grade] 已写出 ${files.length} 帧到 ${outDir}`);