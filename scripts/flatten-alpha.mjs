// 把带透明通道的 PNG 合成到纯色背景上。
//
// 为什么需要：Hunyuan3D 的 LoadImage 只看 RGB，透明区域会变成黑色。
// 图生 3D 最稳的输入是「主体清楚、背景干净」——白底或纯色底都行，
// 但**不能是透明**（透明会被读成黑色，模型会以为角色外面包着一层黑壳）。
//
// 用法：
//   node scripts/flatten-alpha.mjs <输入.png> <输出.png> [--bg 255,255,255] [--pad 0.08]
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { deflateSync, inflateSync } from "node:zlib";
import { dirname, resolve } from "node:path";

/* ------------------------------ PNG 解码 ------------------------------ */
function decodePng(buf) {
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error("不是 PNG");
  let off = 8;
  let width = 0, height = 0, bitDepth = 0, colorType = 0, interlace = 0;
  const idat = [];
  while (off < buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString("ascii", off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === "IDAT") idat.push(data);
    else if (type === "IEND") break;
    off += 12 + len;
  }
  if (bitDepth !== 8 || interlace !== 0 || (colorType !== 2 && colorType !== 6)) {
    throw new Error(`只支持 8 位 RGB/RGBA 非隔行（depth=${bitDepth} color=${colorType} interlace=${interlace}）`);
  }
  const raw = inflateSync(Buffer.concat(idat));
  const ch = colorType === 6 ? 4 : 3;
  const stride = width * ch;
  const out = Buffer.alloc(height * stride);
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const cur = Buffer.from(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    for (let x = 0; x < stride; x++) {
      const a = x >= ch ? cur[x - ch] : 0;
      const b = prev[x];
      const c = x >= ch ? prev[x - ch] : 0;
      let v = cur[x];
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      cur[x] = v & 0xff;
    }
    cur.copy(out, y * stride);
    prev = cur;
  }
  return { width, height, channels: ch, pixels: out };
}

/* ------------------------------ PNG 编码 ------------------------------ */
const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function encodePng(width, height, rgb) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2; // RGB
  const stride = width * 3;
  const raw = Buffer.alloc(height * (stride + 1));
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    rgb.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/* ------------------------------ 主流程 ------------------------------ */
const argv = process.argv.slice(2);
const [input, out] = argv;
if (!input || !out) {
  console.error("用法: node scripts/flatten-alpha.mjs <输入.png> <输出.png> [--bg r,g,b] [--pad 0.08]");
  process.exit(1);
}
const flag = (name, dflt) => {
  const i = argv.indexOf(name);
  return i === -1 ? dflt : argv[i + 1];
};
const [bgR, bgG, bgB] = String(flag("--bg", "255,255,255")).split(",").map(Number);
const padRatio = Number(flag("--pad", "0.08"));

const { width, height, channels, pixels } = decodePng(readFileSync(resolve(input)));

// 1) 合成到纯色底，同时算出主体包围盒（alpha >= 8 的像素）
let minX = width, minY = height, maxX = -1, maxY = -1;
const flat = Buffer.alloc(width * height * 3);
for (let y = 0; y < height; y++) {
  for (let x = 0; x < width; x++) {
    const si = (y * width + x) * channels;
    const r = pixels[si], g = pixels[si + 1], b = pixels[si + 2];
    const a = channels === 4 ? pixels[si + 3] / 255 : 1;
    const di = (y * width + x) * 3;
    flat[di] = Math.round(r * a + bgR * (1 - a));
    flat[di + 1] = Math.round(g * a + bgG * (1 - a));
    flat[di + 2] = Math.round(b * a + bgB * (1 - a));
    if (a > 0.03) {
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
  }
}
if (maxX < 0) throw new Error("图里没有可见内容");

/**
 * 2) 裁成"正方形 + 留白"再输出。
 *
 * 为什么必须是正方形：Hunyuan3D 会把输入当正面视图预处理，非正方形会先被
 * 中心裁剪或拉伸，角色容易被切掉头脚。正方形 + 四周留 8% 留白是最稳的输入。
 */
const cw = maxX - minX + 1;
const chh = maxY - minY + 1;
const side = Math.max(cw, chh);
const pad = Math.round(side * padRatio);
const outSide = side + pad * 2;
const cx = Math.round((minX + maxX) / 2);
const cy = Math.round((minY + maxY) / 2);
const startX = cx - Math.round(outSide / 2);
const startY = cy - Math.round(outSide / 2);

const outRgb = Buffer.alloc(outSide * outSide * 3, 0);
for (let y = 0; y < outSide; y++) {
  for (let x = 0; x < outSide; x++) {
    const sx = startX + x;
    const sy = startY + y;
    const di = (y * outSide + x) * 3;
    if (sx < 0 || sy < 0 || sx >= width || sy >= height) {
      outRgb[di] = bgR; outRgb[di + 1] = bgG; outRgb[di + 2] = bgB;
    } else {
      const si = (sy * width + sx) * 3;
      outRgb[di] = flat[si]; outRgb[di + 1] = flat[si + 1]; outRgb[di + 2] = flat[si + 2];
    }
  }
}

mkdirSync(dirname(resolve(out)), { recursive: true });
writeFileSync(resolve(out), encodePng(outSide, outSide, outRgb));
console.log(JSON.stringify({
  file: out,
  input: { width, height },
  subject: { x: minX, y: minY, w: cw, h: chh },
  output: { width: outSide, height: outSide },
}));