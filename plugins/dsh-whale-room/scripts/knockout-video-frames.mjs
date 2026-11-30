// 给动作视频逐帧抠白底，输出带 alpha 的 PNG 序列。
//
// 关键点：**蒙版必须是所有帧的并集**。
// 逐帧独立抠图会让轮廓边缘随帧抖动（这一帧这个像素算角色、下一帧算背景），
// 播放起来人物周围一圈像在"沸腾"。做法：
//   ① 每帧各算一次背景掩码
//   ② 取并集 → 只要**任何一帧**判成前景，这一帧就保留
//   ③ 用这张统一蒙版去抠每一帧
// 代价是轮廓会略微"发胖"（取了最大范围），但换来稳定的边缘。
//
// 用法：node scripts/knockout-video-frames.mjs <帧目录> <输出目录>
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

const BG_LUM = 244;
const NEUTRAL_LUM = 200;
const NEUTRAL_SPREAD = 22;

/** 从四边 BFS，把与边缘连通的近白/中性浅色标成背景。 */
function backgroundMask({ width, height, rgba }) {
  const W = width, H = height;
  const lum = new Uint8Array(W * H);
  const spread = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) {
    const r = rgba[i * 4], g = rgba[i * 4 + 1], b = rgba[i * 4 + 2];
    lum[i] = ((r + g + b) / 3) | 0;
    spread[i] = Math.max(r, g, b) - Math.min(r, g, b);
  }
  const bg = new Uint8Array(W * H);
  const stack = new Int32Array(W * H);
  let sp = 0;
  const accept = (i) => lum[i] >= BG_LUM || (lum[i] >= NEUTRAL_LUM && spread[i] <= NEUTRAL_SPREAD);
  const push = (x, y) => {
    if (x < 0 || y < 0 || x >= W || y >= H) return;
    const i = y * W + x;
    if (bg[i] === 1 || !accept(i)) return;
    bg[i] = 1;
    stack[sp++] = i;
  };
  for (let x = 0; x < W; x++) { push(x, 0); push(x, H - 1); }
  for (let y = 0; y < H; y++) { push(0, y); push(W - 1, y); }
  while (sp > 0) {
    const i = stack[--sp];
    const x = i % W, y = (i - x) / W;
    push(x - 1, y); push(x + 1, y); push(x, y - 1); push(x, y + 1);
  }
  return bg;
}

const [inDir, outDir] = process.argv.slice(2);
if (!inDir || !outDir) {
  console.error("用法: node scripts/knockout-video-frames.mjs <帧目录> <输出目录>");
  process.exit(1);
}
mkdirSync(outDir, { recursive: true });

const files = readdirSync(inDir).filter((f) => f.endsWith(".png")).sort();
if (!files.length) throw new Error(`目录里没有 PNG: ${inDir}`);

console.info(`[knockout] ${files.length} 帧，先算并集蒙版…`);
const frames = files.map((f) => decodePng(readFileSync(join(inDir, f))));
const W = frames[0].width, H = frames[0].height;

// 并集：1 = 这一帧里是前景
const union = new Uint8Array(W * H);
for (const img of frames) {
  const bg = backgroundMask(img);
  for (let i = 0; i < W * H; i++) if (!bg[i]) union[i] = 1;
}
let fgCount = 0;
for (let i = 0; i < W * H; i++) if (union[i]) fgCount++;
console.info(`[knockout] 前景 ${(fgCount / (W * H) * 100).toFixed(1)}%`);

// 羽化：前景边缘 1px 给半透明，避免硬锯齿
const soft = new Uint8Array(W * H);
for (let y = 1; y < H - 1; y++) {
  for (let x = 1; x < W - 1; x++) {
    const i = y * W + x;
    if (!union[i]) continue;
    if (!union[i - 1] || !union[i + 1] || !union[i - W] || !union[i + W]) soft[i] = 1;
  }
}

for (let n = 0; n < frames.length; n++) {
  const img = frames[n];
  for (let i = 0; i < W * H; i++) {
    if (!union[i]) {
      img.rgba[i * 4 + 3] = 0;
    } else if (soft[i]) {
      // 边缘像素按亮度给 alpha：越白越透明，压掉抗锯齿白边
      const l = (img.rgba[i * 4] + img.rgba[i * 4 + 1] + img.rgba[i * 4 + 2]) / 3;
      img.rgba[i * 4 + 3] = Math.max(60, Math.min(255, Math.round(255 - (l - 200) * 2)));
    } else {
      img.rgba[i * 4 + 3] = 255;
    }
  }
  writeFileSync(join(outDir, files[n]), encodePngRgba(W, H, img.rgba));
}
console.info(`[knockout] 已写出 ${files.length} 帧到 ${outDir}`);