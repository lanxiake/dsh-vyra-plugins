// 把一组动作帧的色彩统一到基准帧。
//
// 问题：这些帧是 ComfyUI 逐张生成的，每张的色调都不一样——
// 招手那张头发是偏青的浅蓝，站立那张是深蓝。切帧时角色会"变色"。
//
// 做法：Reinhard 色彩迁移（在 Lab 空间匹配均值与标准差）。
// 只统计**不透明像素**，透明区不参与，避免把边缘的半透明灰拉进来。
//
// 用法：node scripts/unify-palette.mjs <基准帧.png> <输出目录> <帧1.png> <帧2.png> ...
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { inflateSync, deflateSync } from "node:zlib";
import { basename, join } from "node:path";

/* ---------------------------- PNG 读写 ---------------------------- */
function decodePng(buf) {
  let off = 8, width = 0, height = 0, bitDepth = 0, colorType = 0;
  const idat = [];
  while (off < buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString("ascii", off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === "IHDR") {
      width = data.readUInt32BE(0); height = data.readUInt32BE(4);
      bitDepth = data[8]; colorType = data[9];
    } else if (type === "IDAT") idat.push(data);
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

const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();
function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function encodePngRgba(width, height, rgba) {
  const stride = width * 4;
  const raw = Buffer.alloc(height * (stride + 1));
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/* ---------------------------- 色彩空间 ---------------------------- */
// sRGB ↔ 线性
const toLinear = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const toSrgb = (c) => (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);

// RGB(线性) → XYZ → Lab（D65）
function rgbToLab(r, g, b) {
  const R = toLinear(r), G = toLinear(g), B = toLinear(b);
  const X = R * 0.4124564 + G * 0.3575761 + B * 0.1804375;
  const Y = R * 0.2126729 + G * 0.7151522 + B * 0.0721750;
  const Z = R * 0.0193339 + G * 0.1191920 + B * 0.9503041;
  const wx = 0.95047, wy = 1.0, wz = 1.08883;
  const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const fx = f(X / wx), fy = f(Y / wy), fz = f(Z / wz);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}
function labToRgb(L, a, bb) {
  const fy = (L + 16) / 116, fx = fy + a / 500, fz = fy - bb / 200;
  const finv = (t) => (t ** 3 > 0.008856 ? t ** 3 : (t - 16 / 116) / 7.787);
  const X = 0.95047 * finv(fx), Y = 1.0 * finv(fy), Z = 1.08883 * finv(fz);
  const R = X * 3.2404542 + Y * -1.5371385 + Z * -0.4985314;
  const G = X * -0.9692660 + Y * 1.8760108 + Z * 0.0415560;
  const B = X * 0.0556434 + Y * -0.2040259 + Z * 1.0572252;
  return [toSrgb(Math.max(0, Math.min(1, R))), toSrgb(Math.max(0, Math.min(1, G))), toSrgb(Math.max(0, Math.min(1, B)))];
}

/* ---------------------------- 统计 ---------------------------- */
function labStats(img) {
  const { width, height, rgba } = img;
  const sum = [0, 0, 0], sumSq = [0, 0, 0];
  let n = 0;
  for (let i = 0; i < width * height; i++) {
    if (rgba[i * 4 + 3] < 200) continue; // 只看不透明像素
    const lab = rgbToLab(rgba[i * 4] / 255, rgba[i * 4 + 1] / 255, rgba[i * 4 + 2] / 255);
    for (let c = 0; c < 3; c++) { sum[c] += lab[c]; sumSq[c] += lab[c] * lab[c]; }
    n++;
  }
  const mean = sum.map((s) => s / n);
  const std = sumSq.map((s, c) => Math.sqrt(Math.max(1e-6, s / n - mean[c] * mean[c])));
  return { mean, std, n };
}

/* ---------------------------- 主流程 ---------------------------- */
const [refFile, outDir, ...files] = process.argv.slice(2);
if (!refFile || !outDir) {
  console.error("用法: node scripts/unify-palette.mjs <基准帧.png> <输出目录> <帧1.png> <帧2.png> ...");
  process.exit(1);
}
mkdirSync(outDir, { recursive: true });

const ref = labStats(decodePng(readFileSync(refFile)));
console.log(`[unify] 基准 ${basename(refFile)}  L*=${ref.mean[0].toFixed(1)} a*=${ref.mean[1].toFixed(1)} b*=${ref.mean[2].toFixed(1)}`);

for (const file of files) {
  const img = decodePng(readFileSync(file));
  const st = labStats(img);
  /**
   * 只对齐色相和饱和度（a* 和 b*），不动亮度 L*。
   *
   * 全通道迁移试过：把 L* 也按比例拉齐，深蓝裙摆被压成近黑——
   * 因为 std 缩放对暗部的影响是非线性的。我们要解决的只是"头发偏青"，
   * 那是色相问题，亮度本来就该各有各的（抬手那张打光不同是合理的）。
   */
  const scale = [1, ref.std[1] / st.std[1], ref.std[2] / st.std[2]];
  const shift = [
    0,
    ref.mean[1] - st.mean[1] * scale[1],
    ref.mean[2] - st.mean[2] * scale[2],
  ];

  let touched = 0;
  for (let i = 0; i < img.width * img.height; i++) {
    const a = img.rgba[i * 4 + 3];
    if (a === 0) continue;
    const lab = rgbToLab(img.rgba[i * 4] / 255, img.rgba[i * 4 + 1] / 255, img.rgba[i * 4 + 2] / 255);
    const out = labToRgb(
      lab[0] * scale[0] + shift[0],
      lab[1] * scale[1] + shift[1],
      lab[2] * scale[2] + shift[2],
    );
    img.rgba[i * 4] = Math.round(out[0] * 255);
    img.rgba[i * 4 + 1] = Math.round(out[1] * 255);
    img.rgba[i * 4 + 2] = Math.round(out[2] * 255);
    touched++;
  }

  const outFile = join(outDir, basename(file));
  writeFileSync(outFile, encodePngRgba(img.width, img.height, img.rgba));
  console.log(
    `[unify] ${basename(file)}  a* ${st.mean[1].toFixed(1)}→${ref.mean[1].toFixed(1)}` +
    `  b* ${st.mean[2].toFixed(1)}→${ref.mean[2].toFixed(1)}` +
    `  (L* 保持 ${st.mean[0].toFixed(1)})  改了 ${touched} 像素`,
  );
}