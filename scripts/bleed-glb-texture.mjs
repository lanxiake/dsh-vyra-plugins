// 给 GLB 内嵌贴图做「颜色外扩」（color bleed / dilation）。
//
// 问题：投影贴图时，落在透明区的顶点会取到 alpha=0 的像素，但那些像素的
// RGB 仍是白色。材质是 transparent:false，于是这些白像素被画出来，
// 角色轮廓上就出现一圈白色毛刺；mipmap 采样时白边还会更厉害。
//
// 做法：从实心像素出发做多源 BFS，把每个透明像素填成最近实心像素的颜色，
// 然后把 alpha 全部写成 255。这样无论 UV 落在哪，采样到的都是角色身上的颜色。
//
// 用法：node scripts/bleed-glb-texture.mjs <输入.glb> <输出.glb> [--radius 24]

import { readFileSync, writeFileSync } from "node:fs";
import { inflateSync, deflateSync } from "node:zlib";

const args = process.argv.slice(2);
const inputFile = args[0];
const outputFile = args[1];
const radiusArg = args.indexOf("--radius");
const RADIUS = radiusArg >= 0 ? Number(args[radiusArg + 1]) : 24;
const erodeArg = args.indexOf("--erode");
const ERODE = erodeArg >= 0 ? Number(args[erodeArg + 1]) : 6;

if (!inputFile || !outputFile) {
  console.error("用法: node scripts/bleed-glb-texture.mjs <输入.glb> <输出.glb> [--radius 24]");
  process.exit(1);
}

/* ---------------------------- 读 GLB ---------------------------- */
function readGlb(file) {
  const buf = readFileSync(file);
  if (buf.toString("ascii", 0, 4) !== "glTF") throw new Error("不是 GLB");
  const total = buf.readUInt32LE(8);
  let off = 12;
  let json = null;
  let bin = null;
  while (off < total) {
    const len = buf.readUInt32LE(off);
    const type = buf.toString("ascii", off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === "JSON") json = JSON.parse(data.toString("utf8"));
    else if (type === "BIN\0" || type === "BIN ") bin = Buffer.from(data);
    off += 8 + len + ((4 - (len % 4)) % 4);
  }
  return { json, bin };
}

/* ---------------------------- 读 PNG ---------------------------- */
function decodePng(buf) {
  let off = 8;
  let width = 0, height = 0, bitDepth = 0, colorType = 0;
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
    } else if (type === "IDAT") idat.push(data);
    else if (type === "IEND") break;
    off += 12 + len;
  }
  if (bitDepth !== 8) throw new Error(`只支持 8 位 PNG，实际 ${bitDepth}`);
  const raw = inflateSync(Buffer.concat(idat));
  const ch = colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 0 ? 1 : 0;
  if (!ch) throw new Error(`不支持的 PNG 颜色类型 ${colorType}`);
  // 统一成 RGBA
  const rgba = Buffer.alloc(width * height * 4);
  const stride = width * ch;
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)];
    const line = Buffer.from(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    for (let x = 0; x < stride; x++) {
      const a = x >= ch ? line[x - ch] : 0;
      const b = prev[x];
      const c = x >= ch ? prev[x - ch] : 0;
      let v = line[x];
      if (f === 1) v += a;
      else if (f === 2) v += b;
      else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      line[x] = v & 0xff;
    }
    for (let x = 0; x < width; x++) {
      const si = x * ch, di = (y * width + x) * 4;
      if (ch === 4) { rgba[di] = line[si]; rgba[di + 1] = line[si + 1]; rgba[di + 2] = line[si + 2]; rgba[di + 3] = line[si + 3]; }
      else if (ch === 3) { rgba[di] = line[si]; rgba[di + 1] = line[si + 1]; rgba[di + 2] = line[si + 2]; rgba[di + 3] = 255; }
      else { rgba[di] = rgba[di + 1] = rgba[di + 2] = line[si]; rgba[di + 3] = 255; }
    }
    prev = line;
  }
  return { width, height, rgba };
}

/* ---------------------------- 写 PNG ---------------------------- */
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
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/* ---------------------------- 主流程 ---------------------------- */
const { json, bin } = readGlb(inputFile);
if (!json.images?.length) throw new Error("GLB 里没有贴图");

// 只处理第一张（我们的投影贴图只有一张）
const img = json.images[0];
const viewIdx = img.bufferView;
const view = json.bufferViews[viewIdx];
const start = (view.byteOffset ?? 0) + (bin.byteOffset ?? 0);
const pngBuf = bin.subarray(start, start + view.byteLength);

const { width, height, rgba } = decodePng(pngBuf);
console.log(`[bleed] 贴图 ${width}×${height}`);

// 多源 BFS：从「角色像素」出发逐层外扩
//
// 关键：这张贴图**没有 alpha 通道**（RGB 白底）。所以：
//   ① 从四边播种，把与边缘连通的近白色标成背景（角色身上的白围裙不与边缘连通，保留）；
//   ② 只保留**最大的连通块**作为角色——原图背景里有极淡的噪点/JPEG 伪影，
//      它们会被误判成角色，外扩后形成难看的条纹；
//   ③ 外扩用**逐层邻域平均**而不是最近邻，颜色平滑过渡，不会出现条纹带。
const W = width, H = height;
const BG_LUM = 238;
const lum = new Uint8Array(W * H);
for (let i = 0; i < W * H; i++) {
  lum[i] = ((rgba[i * 4] + rgba[i * 4 + 1] + rgba[i * 4 + 2]) / 3) | 0;
}

const isBg = new Uint8Array(W * H);
const stack = new Int32Array(W * H);
const seed = (i) => { if (!isBg[i] && lum[i] >= BG_LUM) { isBg[i] = 1; stack[sp++] = i; } };
let sp = 0;
for (let x = 0; x < W; x++) { seed(x); seed((H - 1) * W + x); }
for (let y = 0; y < H; y++) { seed(y * W); seed(y * W + W - 1); }
while (sp > 0) {
  const i = stack[--sp];
  const x = i % W;
  const y = (i - x) / W;
  if (x > 0) seed(i - 1);
  if (x < W - 1) seed(i + 1);
  if (y > 0) seed(i - W);
  if (y < H - 1) seed(i + W);
}

// ② 连通块标记：只保留最大的那块
const label = new Int32Array(W * H).fill(-1);
const sizes = [];
sp = 0;
for (let i = 0; i < W * H; i++) {
  if (isBg[i] || label[i] >= 0) continue;
  const id = sizes.length;
  label[i] = id;
  stack[sp++] = i;
  let count = 0;
  while (sp > 0) {
    const j = stack[--sp];
    count++;
    const x = j % W;
    const y = (j - x) / W;
    const push = (k) => { if (!isBg[k] && label[k] < 0) { label[k] = id; stack[sp++] = k; } };
    if (x > 0) push(j - 1);
    if (x < W - 1) push(j + 1);
    if (y > 0) push(j - W);
    if (y < H - 1) push(j + W);
  }
  sizes.push(count);
}
const keep = sizes.indexOf(Math.max(...sizes));
for (let i = 0; i < W * H; i++) {
  if (label[i] >= 0 && label[i] !== keep) isBg[i] = 1;
  if (label[i] === keep) isBg[i] = 0;
}

// ②′ 腐蚀：把角色掩码外沿再吃掉 N 像素
//
// 立绘本身的轮廓有一圈白色描边（画风的一部分，不是背景）。3D 模型比立绘"胖"，
// 外沿顶点投影后正好落在这圈白描边上，屏幕上就是一圈白毛刺。
// 把外沿判成"背景"，让这些位置从内侧取色，白边就消失了。
if (ERODE > 0) {
  let mask = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) mask[i] = isBg[i] ? 0 : 1;
  for (let pass = 0; pass < ERODE; pass++) {
    const next = Uint8Array.from(mask);
    for (let y = 1; y < H - 1; y++) {
      for (let x = 1; x < W - 1; x++) {
        const i = y * W + x;
        if (!mask[i]) continue;
        if (!mask[i - 1] || !mask[i + 1] || !mask[i - W] || !mask[i + W]) next[i] = 0;
      }
    }
    mask = next;
  }
  let eroded = 0;
  for (let i = 0; i < W * H; i++) {
    if (!mask[i] && !isBg[i]) eroded++;
    isBg[i] = mask[i] ? 0 : 1;
  }
  console.log(`[bleed] 轮廓腐蚀 ${ERODE} 像素，去掉 ${eroded} 个描边像素`);
}
// 边缘白像素可能被误保留（浅色勾勒），再兜一次：所有 label<0 的归背景
let solidCount = 0;
for (let i = 0; i < W * H; i++) if (!isBg[i]) solidCount++;
console.log(`[bleed] 角色像素 ${solidCount} / ${W * H}（${(solidCount / (W * H) * 100).toFixed(1)}%），连通块 ${sizes.length} 个，最大 ${sizes[keep]}`);

// ③ 填满整张图：BFS 最近邻 + 背景区模糊
//
// 只填几层是不够的——背景占 59%，模型外沿顶点会采样到远处仍未填的白像素，
// 屏幕上就是一圈白毛刺。必须把整张图的背景都染成角色色。
//
// 但纯最近邻会在背景上留下 Voronoi 分区（贴图上看是条纹带）。
// 所以填完之后，只对**背景像素**做几遍盒式模糊，把分区边界糊匀；
// 角色本体的像素始终保持原样。
const r = new Float32Array(W * H);
const g = new Float32Array(W * H);
const b = new Float32Array(W * H);
const nearest = new Int32Array(W * H).fill(-1);
const queue = new Int32Array(W * H);
let head = 0, tail = 0;
for (let i = 0; i < W * H; i++) {
  r[i] = rgba[i * 4]; g[i] = rgba[i * 4 + 1]; b[i] = rgba[i * 4 + 2];
  if (!isBg[i]) { nearest[i] = i; queue[tail++] = i; }
}
while (head < tail) {
  const i = queue[head++];
  const x = i % W;
  const y = (i - x) / W;
  const owner = nearest[i];
  const s = owner * 4;
  const visit = (j) => {
    if (nearest[j] >= 0) return;
    nearest[j] = owner;
    r[j] = rgba[s]; g[j] = rgba[s + 1]; b[j] = rgba[s + 2];
    queue[tail++] = j;
  };
  if (x > 0) visit(i - 1);
  if (x < W - 1) visit(i + 1);
  if (y > 0) visit(i - W);
  if (y < H - 1) visit(i + W);
}
console.log(`[bleed] 最近邻填满 ${tail - solidCount} 背景像素`);

// 背景区盒式模糊（3 遍半径 3），把 Voronoi 边界糊掉
const BLUR_R = 3, BLUR_PASS = 3;
const tmpR = new Float32Array(W * H), tmpG = new Float32Array(W * H), tmpB = new Float32Array(W * H);
for (let pass = 0; pass < BLUR_PASS; pass++) {
  // 横向
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (!isBg[i]) { tmpR[i] = r[i]; tmpG[i] = g[i]; tmpB[i] = b[i]; continue; }
      let sr = 0, sg = 0, sb = 0, n = 0;
      const x0 = Math.max(0, x - BLUR_R), x1 = Math.min(W - 1, x + BLUR_R);
      for (let k = x0; k <= x1; k++) { const j = y * W + k; sr += r[j]; sg += g[j]; sb += b[j]; n++; }
      tmpR[i] = sr / n; tmpG[i] = sg / n; tmpB[i] = sb / n;
    }
  }
  // 纵向
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (!isBg[i]) { r[i] = tmpR[i]; g[i] = tmpG[i]; b[i] = tmpB[i]; continue; }
      let sr = 0, sg = 0, sb = 0, n = 0;
      const y0 = Math.max(0, y - BLUR_R), y1 = Math.min(H - 1, y + BLUR_R);
      for (let k = y0; k <= y1; k++) { const j = k * W + x; sr += tmpR[j]; sg += tmpG[j]; sb += tmpB[j]; n++; }
      r[i] = sr / n; g[i] = sg / n; b[i] = sb / n;
    }
  }
}
console.log(`[bleed] 背景区模糊 ${BLUR_PASS} 遍（半径 ${BLUR_R}）`);

for (let i = 0; i < W * H; i++) {
  rgba[i * 4] = r[i] | 0;
  rgba[i * 4 + 1] = g[i] | 0;
  rgba[i * 4 + 2] = b[i] | 0;
  rgba[i * 4 + 3] = 255; // 全部不透明
}

const newPng = encodePngRgba(width, height, rgba);
console.log(`[bleed] 贴图 ${(pngBuf.length / 1024).toFixed(0)}KB → ${(newPng.length / 1024).toFixed(0)}KB`);

// 重建 BIN：替换原来的贴图 bufferView，其余原样保留
const views = json.bufferViews;
const before = bin.subarray(0, view.byteOffset ?? 0);
const after = bin.subarray((view.byteOffset ?? 0) + view.byteLength);
const pad = (4 - (newPng.length % 4)) % 4;
const newBin = Buffer.concat([before, newPng, Buffer.alloc(pad), after]);
views[viewIdx].byteLength = newPng.length;
views[viewIdx].byteOffset = view.byteOffset ?? 0;

// 修正贴图之后所有 bufferView 的偏移
const delta = newPng.length + pad - view.byteLength;
for (let i = viewIdx + 1; i < views.length; i++) {
  if (views[i].byteOffset != null) views[i].byteOffset += delta;
}

// 写 GLB
function writeGlb(jsonData, binData) {
  const jsonStr = Buffer.from(JSON.stringify(jsonData), "utf8");
  const jsonPad = (4 - (jsonStr.length % 4)) % 4;
  const jsonChunk = Buffer.concat([jsonStr, Buffer.alloc(jsonPad, 0x20)]);
  const binPad = (4 - (binData.length % 4)) % 4;
  const binChunk = Buffer.concat([binData, Buffer.alloc(binPad, 0)]);
  const total = 12 + 8 + jsonChunk.length + 8 + binChunk.length;
  const header = Buffer.alloc(12);
  header.write("glTF", 0, "ascii");
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(total, 8);
  const jh = Buffer.alloc(8);
  jh.writeUInt32LE(jsonChunk.length, 0);
  jh.write("JSON", 4, "ascii");
  const bh = Buffer.alloc(8);
  bh.writeUInt32LE(binChunk.length, 0);
  bh.write("BIN\0", 4, "ascii");
  return Buffer.concat([header, jh, jsonChunk, bh, binChunk]);
}

json.buffers[0].byteLength = newBin.length;
writeFileSync(outputFile, writeGlb(json, newBin));
console.log(`[bleed] 已写出 ${outputFile}`);