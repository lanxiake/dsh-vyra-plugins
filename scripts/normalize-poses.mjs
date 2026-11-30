// 动作帧归一化：把一组角色序列帧裁成**同一画布、同一脚底、同一头顶**。
//
// 为什么必须做：AI 每次出的图，角色在画面里的大小和位置都略有漂移。
// 直接叠在一起播动画，角色会"一帧一跳"。归一化的判据是：
//   ① 找出每帧主体的包围盒；
//   ② 以**脚底**（包围盒底边）为统一基准，因为角色站在地上，脚不能动；
//   ③ 以**头部**（包围盒顶边）定高度，所以身高一致；
//   ④ 水平以包围盒中线对齐。
// 这样切出来的序列帧叠着播，只有姿态在变，位置不动。
//
// 用法：
//   node scripts/normalize-poses.mjs <输出目录> <帧1.png> <帧2.png> ...
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { deflateSync, inflateSync } from "node:zlib";
import { basename, extname, join, resolve } from "node:path";

/* ------------------------------ PNG 编解码 ------------------------------ */
function decodePng(buf) {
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
  if (bitDepth !== 8 || interlace !== 0) throw new Error("只支持 8 位非隔行");
  const raw = inflateSync(Buffer.concat(idat));
  const ch = colorType === 6 ? 4 : colorType === 2 ? 3 : 0;
  if (!ch) throw new Error(`不支持的 colorType=${colorType}`);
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

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
const crc32 = (b) => {
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8);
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
function encodePng(width, height, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const stride = width * 4;
  const raw = Buffer.alloc(height * (stride + 1));
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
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
if (argv.length < 2) {
  console.error("用法: node scripts/normalize-poses.mjs <输出目录> <帧...>");
  process.exit(1);
}
const outDir = resolve(argv[0]);
const frames = argv.slice(1);
mkdirSync(outDir, { recursive: true });

/** 解码每一帧，算可见区。 */
const decoded = frames.map((file) => {
  const img = decodePng(readFileSync(resolve(file)));
  const { width, height, channels, pixels } = img;
  let minX = width, minY = height, maxX = -1, maxY = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const a = channels === 4 ? pixels[(y * width + x) * channels + 3] : 255;
      if (a > 8) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }
  return { file, ...img, box: { minX, minY, maxX, maxY, w: maxX - minX + 1, h: maxY - minY + 1 } };
});

/**
 * 统一画布 + 统一身高。
 *
 * 两个必须同时做的对齐：
 *   ① **脚底**对齐——角色站在地上，脚不能动；
 *   ② **身高**统一——AI 各帧画出来的角色大小会差 10% 以上（挥手那张明显小一圈），
 *      只对齐脚、不统一身高的话，切帧时角色会"忽大忽小"。
 *
 * 身高基准取所有帧里最高的那帧，其余帧按比例缩放过去（双线性重采样）。
 */
const maxH = Math.max(...decoded.map((d) => d.box.h));
const maxW = Math.max(...decoded.map((d) => d.box.w));
const targetContentH = maxH;
// 画布：身高 + 22% 余量（头顶呆毛 / 脚下落地）
const canvasH = Math.round(targetContentH * 1.22);
const canvasW = Math.round(Math.max(maxW * 1.3, canvasH * 0.72));
// 脚底对齐线：画布底部往上留 10%
const footY = Math.round(canvasH * 0.9);
const cxCanvas = Math.round(canvasW / 2);

/** 双线性采样（源图 alpha 也要插值，避免缩放后边缘发硬）。 */
function sampleBilinear(img, sx, sy) {
  const { width, height, channels, pixels } = img;
  const x0 = Math.floor(sx), y0 = Math.floor(sy);
  const fx = sx - x0, fy = sy - y0;
  const out = [0, 0, 0, 0];
  for (let dy = 0; dy <= 1; dy++) {
    for (let dx = 0; dx <= 1; dx++) {
      const x = Math.min(width - 1, Math.max(0, x0 + dx));
      const y = Math.min(height - 1, Math.max(0, y0 + dy));
      const w = (dx ? fx : 1 - fx) * (dy ? fy : 1 - fy);
      const si = (y * width + x) * channels;
      if (channels === 4) {
        out[0] += pixels[si] * w;
        out[1] += pixels[si + 1] * w;
        out[2] += pixels[si + 2] * w;
        out[3] += pixels[si + 3] * w;
      } else {
        out[0] += pixels[si] * w;
        out[1] += pixels[si + 1] * w;
        out[2] += pixels[si + 2] * w;
        out[3] += 255 * w;
      }
    }
  }
  return out;
}

const report = [];
for (const d of decoded) {
  const out = Buffer.alloc(canvasW * canvasH * 4);
  const scale = targetContentH / d.box.h;
  const srcCx = (d.box.minX + d.box.maxX) / 2;

  for (let y = 0; y < canvasH; y++) {
    // 画布 y → 源图 y：脚底(box.maxY) 对齐 footY，其余按 scale 反向缩放
    const sy = d.box.maxY - (footY - y) / scale;
    if (sy < 0 || sy >= d.height) continue;
    for (let x = 0; x < canvasW; x++) {
      const sx = srcCx + (x - cxCanvas) / scale;
      if (sx < 0 || sx >= d.width) continue;
      const [r, g, b, a] = sampleBilinear(d, sx, sy);
      if (a < 1) continue;
      const di = (y * canvasW + x) * 4;
      out[di] = Math.round(r);
      out[di + 1] = Math.round(g);
      out[di + 2] = Math.round(b);
      out[di + 3] = Math.round(a);
    }
  }

  const name = basename(d.file).replace(/\.png$/i, "");
  const file = join(outDir, `${name}.png`);
  writeFileSync(file, encodePng(canvasW, canvasH, out));
  report.push({ frame: name, sourceBox: d.box, canvas: { w: canvasW, h: canvasH } });
}

console.log(JSON.stringify({ canvas: { w: canvasW, h: canvasH }, frames: report }, null, 2));