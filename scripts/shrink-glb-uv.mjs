// 把 UV 朝向内容中心收缩一点点。
//
// 现象：3D 模型比立绘"胖"，模型轮廓正好投影到立绘外沿那圈**白色描边**上，
// 屏幕上就是一串白斑。把 UV 往内收 8~12%，模型边缘就采到内侧的实色（头发、裙布），
// 白描边被整体跳过。
//
// 用法：node scripts/shrink-glb-uv.mjs <输入.glb> <输出.glb> [--scale 0.9]

import { readFileSync, writeFileSync } from "node:fs";
import { inflateSync } from "node:zlib";

const args = process.argv.slice(2);
const inputFile = args[0];
const outputFile = args[1];
const sIdx = args.indexOf("--scale");
const SCALE = sIdx >= 0 ? Number(args[sIdx + 1]) : 0.9;

if (!inputFile || !outputFile) {
  console.error("用法: node scripts/shrink-glb-uv.mjs <输入.glb> <输出.glb> [--scale 0.9]");
  process.exit(1);
}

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

const { json, bin } = readGlb(inputFile);
const prim = json.meshes[0].primitives[0];

// 贴图内容包围盒（用「与边缘连通的近白 = 背景」判定）
const view = json.bufferViews[json.images[0].bufferView];
const texStart = (view.byteOffset ?? 0) + (bin.byteOffset ?? 0);
const tex = decodePng(bin.subarray(texStart, texStart + view.byteLength));
const W = tex.width, H = tex.height;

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
let bx0 = W, bx1 = -1, by0 = H, by1 = -1;
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    if (isBg[y * W + x]) continue;
    if (x < bx0) bx0 = x;
    if (x > bx1) bx1 = x;
    if (y < by0) by0 = y;
    if (y > by1) by1 = y;
  }
}
const cu = (bx0 + bx1) / 2 / W;
const cv = (by0 + by1) / 2 / H;
console.log(`[shrink] 贴图内容 u ${bx0}..${bx1}，v ${by0}..${by1}，中心 (${cu.toFixed(3)}, ${cv.toFixed(3)})`);

const uvAcc = json.accessors[prim.attributes.TEXCOORD_0];
const uvView = json.bufferViews[uvAcc.bufferView];
const uvStart = (uvView.byteOffset ?? 0) + (uvAcc.byteOffset ?? 0);
for (let i = 0; i < uvAcc.count; i++) {
  const u = bin.readFloatLE(uvStart + i * 8);
  const v = bin.readFloatLE(uvStart + i * 8 + 4);
  bin.writeFloatLE(cu + (u - cu) * SCALE, uvStart + i * 8);
  bin.writeFloatLE(cv + (v - cv) * SCALE, uvStart + i * 8 + 4);
}
console.log(`[shrink] 缩放 ${SCALE}，顶点 ${uvAcc.count}`);

writeFileSync(outputFile, writeGlb(json, bin));
console.log(`[shrink] 已写出 ${outputFile}`);