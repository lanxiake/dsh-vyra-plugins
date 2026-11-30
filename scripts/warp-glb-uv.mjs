// 按行做「轮廓约束」的 UV 重投影。
//
// 问题：平面投影用的是全局包围盒线性映射——
//   nx = 0.5 + (x - 中心x) / 模型宽
// 但立绘的轮廓不是矩形：肩、腰、裙的宽度差很多。
// 模型比立绘"胖"的地方，顶点就被投到立绘外面的白背景上，屏幕上是一块块白斑。
//
// 做法：逐行取立绘的**实际轮廓** [lo, hi]，然后把模型这一行的宽度映射进去：
//   px = lo + nx * (hi - lo)
// 模型外沿必然落在轮廓上，不会越界。
//
// 用法：node scripts/warp-glb-uv.mjs <输入.glb> <输出.glb>

import { readFileSync, writeFileSync } from "node:fs";
import { inflateSync } from "node:zlib";

const [inputFile, outputFile] = process.argv.slice(2);
if (!inputFile || !outputFile) {
  console.error("用法: node scripts/warp-glb-uv.mjs <输入.glb> <输出.glb>");
  process.exit(1);
}

/* ---------------------------- GLB ---------------------------- */
function readGlb(file) {
  const buf = readFileSync(file);
  if (buf.toString("ascii", 0, 4) !== "glTF") throw new Error("不是 GLB");
  const total = buf.readUInt32LE(8);
  let off = 12, json = null, bin = null;
  while (off < total) {
    const len = buf.readUInt32LE(off);
    const type = buf.toString("ascii", off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === "JSON") json = JSON.parse(data.toString("utf8"));
    else if (type.startsWith("BIN")) bin = Buffer.from(data);
    off += 8 + len + ((4 - (len % 4)) % 4);
  }
  return { json, bin };
}
function writeGlb(json, bin) {
  const jsonStr = Buffer.from(JSON.stringify(json), "utf8");
  const jsonChunk = Buffer.concat([jsonStr, Buffer.alloc((4 - (jsonStr.length % 4)) % 4, 0x20)]);
  const binChunk = Buffer.concat([bin, Buffer.alloc((4 - (bin.length % 4)) % 4, 0)]);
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

/* ---------------------------- PNG ---------------------------- */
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

/* ---------------------------- 主流程 ---------------------------- */
const { json, bin } = readGlb(inputFile);
const prim = json.meshes[0].primitives[0];
const P = (name) => {
  const a = json.accessors[prim.attributes[name]];
  const v = json.bufferViews[a.bufferView];
  return { acc: a, start: (v.byteOffset ?? 0) + (a.byteOffset ?? 0) };
};

const pos = P("POSITION");
const nrm = P("NORMAL");
const uv = P("TEXCOORD_0");
const count = pos.acc.count;

// 贴图
const view = json.bufferViews[json.images[0].bufferView];
const texStart = (view.byteOffset ?? 0) + (bin.byteOffset ?? 0);
const tex = decodePng(bin.subarray(texStart, texStart + view.byteLength));
const W = tex.width, H = tex.height;
console.log(`[warp] 贴图 ${W}×${H}，顶点 ${count}`);

// 背景：与边缘连通的近白（角色身上的白围裙不与边缘连通，保留）
const lum = new Uint8Array(W * H);
for (let i = 0; i < W * H; i++) {
  lum[i] = ((tex.rgba[i * 4] + tex.rgba[i * 4 + 1] + tex.rgba[i * 4 + 2]) / 3) | 0;
}
const isBg = new Uint8Array(W * H);
const stack = new Int32Array(W * H);
let sp = 0;
const seed = (i) => { if (!isBg[i] && lum[i] >= 238) { isBg[i] = 1; stack[sp++] = i; } };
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

// 只保留最大连通块（背景里的噪点不算角色）
const label = new Int32Array(W * H).fill(-1);
const sizes = [];
sp = 0;
for (let i = 0; i < W * H; i++) {
  if (isBg[i] || label[i] >= 0) continue;
  const id = sizes.length;
  label[i] = id;
  stack[sp++] = i;
  let n = 0;
  while (sp > 0) {
    const j = stack[--sp]; n++;
    const x = j % W, y = (j - x) / W;
    const push = (k) => { if (!isBg[k] && label[k] < 0) { label[k] = id; stack[sp++] = k; } };
    if (x > 0) push(j - 1);
    if (x < W - 1) push(j + 1);
    if (y > 0) push(j - W);
    if (y < H - 1) push(j + W);
  }
  sizes.push(n);
}
const keep = sizes.indexOf(Math.max(...sizes));
const solid = new Uint8Array(W * H);
for (let i = 0; i < W * H; i++) solid[i] = label[i] === keep ? 1 : 0;

// 逐行轮廓 [lo, hi]
const rowLo = new Int32Array(H).fill(-1);
const rowHi = new Int32Array(H).fill(-1);
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    if (solid[y * W + x]) { if (rowLo[y] < 0) rowLo[y] = x; rowHi[y] = x; }
  }
}
// 空行用上下最近的非空行补
for (let y = 0; y < H; y++) {
  if (rowLo[y] >= 0) continue;
  let a = y - 1, b = y + 1;
  while (a >= 0 && rowLo[a] < 0) a--;
  while (b < H && rowLo[b] < 0) b++;
  const src = a >= 0 ? a : b;
  if (src >= 0 && src < H) { rowLo[y] = rowLo[src]; rowHi[y] = rowHi[src]; }
}
// 单像素宽的行会把所有顶点挤到一条线上，最少给 2px 宽
for (let y = 0; y < H; y++) {
  if (rowLo[y] >= 0 && rowHi[y] - rowLo[y] < 2) {
    const mid = (rowLo[y] + rowHi[y]) >> 1;
    rowLo[y] = Math.max(0, mid - 1);
    rowHi[y] = Math.min(W - 1, mid + 1);
  }
}

// 立绘内容包围盒（垂直映射仍用它）
let minY = H, maxY = -1;
for (let y = 0; y < H; y++) if (rowLo[y] >= 0) { if (y < minY) minY = y; if (y > maxY) maxY = y; }
console.log(`[warp] 立绘纵向内容 ${minY}..${maxY}`);

// 模型包围盒
let minX = 1e9, maxX = -1e9, minVY = 1e9, maxVY = -1e9;
for (let i = 0; i < count; i++) {
  const x = bin.readFloatLE(pos.start + i * 12);
  const y = bin.readFloatLE(pos.start + i * 12 + 4);
  if (x < minX) minX = x;
  if (x > maxX) maxX = x;
  if (y < minVY) minVY = y;
  if (y > maxVY) maxVY = y;
}
const cx = (minX + maxX) / 2;
const rangeX = maxX - minX;
const rangeY = maxVY - minVY;
console.log(`[warp] 模型 x ${minX.toFixed(3)}..${maxX.toFixed(3)}，y ${minVY.toFixed(3)}..${maxVY.toFixed(3)}`);

// 重算 UV
const uvStart = uv.start;
let snapped = 0, outside = 0;
for (let i = 0; i < count; i++) {
  const x = bin.readFloatLE(pos.start + i * 12);
  const y = bin.readFloatLE(pos.start + i * 12 + 4);
  const nz = bin.readFloatLE(nrm.start + i * 12 + 8);

  const ny = (y - minVY) / rangeY;                    // 0=脚底
  let nx = 0.5 + ((x - cx) / rangeX) * 0.5;           // 0=左, 1=右
  if (nz < 0) nx = 1 - nx;                            // 背面镜像

  const py = Math.round(minY + (1 - ny) * (maxY - minY));
  const row = Math.min(H - 1, Math.max(0, py));
  const lo = rowLo[row];
  const hi = rowHi[row];
  if (lo < 0) { outside++; continue; }                // 整行没内容，保留旧 UV

  let px = Math.round(lo + nx * (hi - lo));
  px = Math.min(W - 1, Math.max(0, px));

  // 落在轮廓内部的洞里（比如头发之间的缝隙）→ 在同一行内吸附到最近实心像素
  if (!solid[row * W + px]) {
    snapped++;
    let found = -1;
    for (let d = 1; d < W; d++) {
      if (px - d >= 0 && solid[row * W + px - d]) { found = px - d; break; }
      if (px + d < W && solid[row * W + px + d]) { found = px + d; break; }
    }
    if (found >= 0) px = found;
  }

  // glTF 的 UV 原点在**左上角**（v=0 对应图片第一行），
  // 所以行号直接除以 H 就是 v，不要取反。
  bin.writeFloatLE(px / W, uvStart + i * 8);
  bin.writeFloatLE(row / H, uvStart + i * 8 + 4);
}

console.log(`[warp] 行内吸附 ${snapped}，空行跳过 ${outside}`);

writeFileSync(outputFile, writeGlb(json, bin));
console.log(`[warp] 已写出 ${outputFile}`);