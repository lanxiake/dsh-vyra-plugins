// 把 2D 立绘（正面图）投影到 3D 模型的 UV 上，生成带贴图的 GLB。
//
// 为什么走这条路：ComfyUI 的 BakeTextureFromVoxel 在本地这份 Hunyuan3D 输出上
// 会崩（'NoneType' object has no attribute 'detach' —— 体素不含颜色数据）。
// 而 Hunyuan3D 2.1 原仓库里那套 paint 模型又要另外装一堆权重。
//
// 我们要的效果其实很简单：**角色正面看起来和立绘一样**。那就做最基本的
// **平面投影（planar projection / camera projection）**：
//   对模型每个顶点，拿它的 x（水平位置）和 y（高度）去立绘上采样颜色，
//   忽略 z（深度）。因为是正面视角，正面的点自然对上正面的像素，
//   背面的点会取到镜像的正面颜色——对 Q 版角色来说完全可以接受，
//   而且比"纯灰色"好一万倍。
//
// 这是一个**离线批处理脚本**：读 GLB → 解码 → 写带贴图的 GLB。
// 依赖 three.js 的 GLTFLoader 在 Node 里不可用，所以改成直接操作 GLB 的
// 二进制结构 + 手写 UV 与贴图。
//
// 用法：
//   node scripts/project-texture.mjs <模型.glb> <立绘.png> <输出.glb>
import { readFileSync, writeFileSync } from "node:fs";
import { inflateSync, deflateSync } from "node:zlib";

/* ============================ 读 GLB ============================ */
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

/* ============================ 读 PNG ============================ */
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
  if (bitDepth !== 8) throw new Error("只支持 8 位 PNG");
  const raw = inflateSync(Buffer.concat(idat));
  const ch = colorType === 6 ? 4 : colorType === 2 ? 3 : 0;
  if (!ch) throw new Error(`不支持的 colorType=${colorType}`);
  const stride = width * ch;
  const px = Buffer.alloc(height * stride);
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
    line.copy(px, y * stride);
    prev = line;
  }
  return { width, height, channels: ch, pixels: px };
}

/* ============================ 写 PNG ============================ */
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
function encodePngRgba(width, height, rgba) {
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
    chunk("IDAT", deflateSync(raw, { level: 6 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/* ============================ 主流程 ============================ */
const argv = process.argv.slice(2);
const modelFile = argv[0];
const outFile = argv[2];
if (!modelFile || !argv[1] || !outFile) {
  console.error("用法: node scripts/project-texture.mjs <模型.glb> <正面立绘.png> <输出.glb> [--side 侧面.png] [--back 背面.png]");
  process.exit(1);
}
const flag = (name, dflt) => {
  const i = argv.indexOf(name);
  return i === -1 ? dflt : argv[i + 1];
};
const spriteFile = argv[1];
const sideFile = flag("--side", null);
const backFile = flag("--back", null);

/** 一张贴图 + 它的内容包围盒 + 实心掩码。 */
function prepareSprite(file) {
  const img = decodePng(readFileSync(file));
  let minX = img.width, minY = img.height, maxX = -1, maxY = -1;
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const si = (y * img.width + x) * img.channels;
      const a = img.channels === 4 ? img.pixels[si + 3] : 255;
      const lum = (img.pixels[si] + img.pixels[si + 1] + img.pixels[si + 2]) / 3;
      if (a > 16 && lum < 248) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) { minX = 0; minY = 0; maxX = img.width - 1; maxY = img.height - 1; }

  // 实心掩码 + 多源 BFS 距离变换（用来把透明区的点吸回角色身上）
  const solid = new Uint8Array(img.width * img.height);
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const si = (y * img.width + x) * img.channels;
      const a = img.channels === 4 ? img.pixels[si + 3] : 255;
      const lum = (img.pixels[si] + img.pixels[si + 1] + img.pixels[si + 2]) / 3;
      if (a > 16 && lum < 248) solid[y * img.width + x] = 1;
    }
  }
  const W = img.width, H = img.height;
  const nearest = new Int32Array(W * H).fill(-1);
  const queue = new Int32Array(W * H);
  let head = 0, tail = 0;
  for (let i = 0; i < solid.length; i++) {
    if (solid[i]) { nearest[i] = i; queue[tail++] = i; }
  }
  while (head < tail) {
    const i = queue[head++];
    const x = i % W;
    const y = (i - x) / W;
    const owner = nearest[i];
    if (x > 0 && nearest[i - 1] === -1) { nearest[i - 1] = owner; queue[tail++] = i - 1; }
    if (x < W - 1 && nearest[i + 1] === -1) { nearest[i + 1] = owner; queue[tail++] = i + 1; }
    if (y > 0 && nearest[i - W] === -1) { nearest[i - W] = owner; queue[tail++] = i - W; }
    if (y < H - 1 && nearest[i + W] === -1) { nearest[i + W] = owner; queue[tail++] = i + W; }
  }

  return { img, box: { minX, minY, maxX, maxY }, nearest };
}

const front = prepareSprite(spriteFile);
const side = sideFile ? prepareSprite(sideFile) : null;
const back = backFile ? prepareSprite(backFile) : null;

const { json, bin } = readGlb(modelFile);

const mesh = json.meshes?.[0];
if (!mesh) throw new Error("GLB 里没有 mesh");
const prim = mesh.primitives[0];

const posAcc = json.accessors[prim.attributes.POSITION];
const posView = json.bufferViews[posAcc.bufferView];
const posOffset = (posView.byteOffset ?? 0) + (posAcc.byteOffset ?? 0);
const posStride = posView.byteStride ?? 12;
const vertexCount = posAcc.count;

/** 读全部顶点位置，算包围盒（用于把 3D 坐标归一化到图上）。 */
const positions = new Float32Array(vertexCount * 3);
let minX = Infinity, minY = Infinity, minZ = Infinity;
let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
for (let i = 0; i < vertexCount; i++) {
  const o = posOffset + i * posStride;
  const x = bin.readFloatLE(o);
  const y = bin.readFloatLE(o + 4);
  const z = bin.readFloatLE(o + 8);
  positions[i * 3] = x;
  positions[i * 3 + 1] = y;
  positions[i * 3 + 2] = z;
  if (x < minX) minX = x;
  if (x > maxX) maxX = x;
  if (y < minY) minY = y;
  if (y > maxY) maxY = y;
  if (z < minZ) minZ = z;
  if (z > maxZ) maxZ = z;
}

/* ---- 从三角形算法线：按真实朝向决定用哪张图，而不是按位置 ---- *
 * 模型没有 NORMAL 属性，但有索引。每条三角形算一个面法线，
 * 累加到三个顶点上（面积加权），得到平滑的顶点法线。
 *
 * 为什么必须这么做：上一版按"顶点在模型中心哪一侧"判断朝向，
 * 结果脸部的顶点被判成"侧面"（因为脸在 x 方向有两个半边），
 * 贴上了侧视图的像素，脸就花了。用法线才反映"这个面朝哪边"。 */
const normals = new Float32Array(vertexCount * 3);
if (prim.indices !== undefined) {
  const idxAcc = json.accessors[prim.indices];
  const idxView = json.bufferViews[idxAcc.bufferView];
  const idxOffset = (idxView.byteOffset ?? 0) + (idxAcc.byteOffset ?? 0);
  const idxStride = idxAcc.byteStride ?? (idxAcc.componentType === 5125 ? 4 : 2);
  const readIdx = idxAcc.componentType === 5125
    ? (o) => bin.readUInt32LE(o)
    : (o) => bin.readUInt16LE(o);

  for (let t = 0; t < idxAcc.count; t += 3) {
    const ia = readIdx(idxOffset + t * idxStride);
    const ib = readIdx(idxOffset + (t + 1) * idxStride);
    const ic = readIdx(idxOffset + (t + 2) * idxStride);
    const ax = positions[ia * 3], ay = positions[ia * 3 + 1], az = positions[ia * 3 + 2];
    const bx = positions[ib * 3], by = positions[ib * 3 + 1], bz = positions[ib * 3 + 2];
    const cx = positions[ic * 3], cy = positions[ic * 3 + 1], cz = positions[ic * 3 + 2];
    // 叉积 = 未归一化的面法线（长度 = 面积×2，天然带面积权重）
    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const vx = cx - ax, vy = cy - ay, vz = cz - az;
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    for (const i of [ia, ib, ic]) {
      normals[i * 3] += nx;
      normals[i * 3 + 1] += ny;
      normals[i * 3 + 2] += nz;
    }
  }
  // 归一化
  for (let i = 0; i < vertexCount; i++) {
    const nx = normals[i * 3], ny = normals[i * 3 + 1], nz = normals[i * 3 + 2];
    const len = Math.hypot(nx, ny, nz);
    if (len > 1e-9) {
      normals[i * 3] = nx / len;
      normals[i * 3 + 1] = ny / len;
      normals[i * 3 + 2] = nz / len;
    } else {
      // 孤立点：默认朝前
      normals[i * 3 + 2] = 1;
    }
  }
}
const rangeX = maxX - minX, rangeY = maxY - minY, rangeZ = maxZ - minZ;

const ATLAS_SLOTS = [
  { spr: front, slot: 0 },
  ...(side ? [{ spr: side, slot: 1 }] : []),
  ...(back ? [{ spr: back, slot: 2 }] : []),
];

let countFront = 0, countSide = 0, countBack = 0, countFallback = 0;

/**
 * 把一个"投影平面坐标"映射成 UV。
 * @param spr  prepared sprite（含 img / box / nearest）
 * @param nx   水平归一化 [0,1]（按该视角）
 * @param ny   垂直归一化 [0,1]，0=脚底
 */
function projectTo(spr, nx, ny) {
  const { img, box, nearest } = spr;
  let px = Math.round(box.minX + nx * (box.maxX - box.minX));
  let py = Math.round(box.minY + (1 - ny) * (box.maxY - box.minY));
  px = Math.min(img.width - 1, Math.max(0, px));
  py = Math.min(img.height - 1, Math.max(0, py));
  let cell = py * img.width + px;
  if (nearest[cell] !== cell) {
    countFallback++;
    const owner = nearest[cell];
    if (owner >= 0) {
      px = owner % img.width;
      py = (owner - (owner % img.width)) / img.width;
    }
  }
  return { u: px / img.width, v: py / img.height };
}

/**
 * 槽位编号：正面=0，侧面=1，背面=2。
 * 图集是横向拼接的，所以最终 u 要缩到 1/槽数宽，再平移到对应槽位。
 */
const SLOT_COUNT = ATLAS_SLOTS.length;
const slotIndexOf = (spr) => {
  const i = ATLAS_SLOTS.findIndex((s) => s.spr === spr);
  return i < 0 ? 0 : ATLAS_SLOTS[i].slot;
};
/** 把单图 UV 映射进图集的对应槽位。 */
function toAtlas(u, v, spr) {
  const slot = slotIndexOf(spr);
  return { u: (slot + u) / SLOT_COUNT, v };
}

const uvs = new Float32Array(vertexCount * 2);

for (let i = 0; i < vertexCount; i++) {
  const x = positions[i * 3];
  const y = positions[i * 3 + 1];
  const z = positions[i * 3 + 2];

  const dx = x - (minX + maxX) / 2;
  const dz = z - (minZ + maxZ) / 2;
  const ny = (y - minY) / rangeY;

  /**
   * 用**顶点法线**判断这个面朝向哪一边：
   *   nz > 0.55        → 正面（朝镜头）
   *   nz < -0.55       → 背面
   *   其余（左右两侧）  → 侧面
   * 阈值取 0.55 而不是 0，是为了让"正面"覆盖足够大的角度
   * （脸、胸、裙前片都算正面），侧面只留给真正的左右轮廓。
   */
  const nx3 = normals[i * 3];
  const nz3 = normals[i * 3 + 2];
  let uv;
  if (side && Math.abs(nx3) > Math.abs(nz3) && Math.abs(nx3) > 0.45) {
    countSide++;
    // 侧面：水平位置用 dz（前后），左右脸镜像
    const nx = 0.5 + (dz / rangeZ) * 0.5;
    const r = projectTo(side, nx3 < 0 ? 1 - nx : nx, ny);
    uv = toAtlas(r.u, r.v, side);
  } else if (back && nz3 < -0.55) {
    countBack++;
    const nx = 0.5 - (dx / rangeX) * 0.5;
    const r = projectTo(back, nx, ny);
    uv = toAtlas(r.u, r.v, back);
  } else {
    countFront++;
    const nx = 0.5 + (dx / rangeX) * 0.5;
    const r = projectTo(front, nx, ny);
    uv = toAtlas(r.u, r.v, front);
  }

  uvs[i * 2] = uv.u;
  uvs[i * 2 + 1] = uv.v;
}

/* ---- 把 UV 追加进 BIN，并登记 accessor/bufferView ---- */
const uvBytes = Buffer.alloc(vertexCount * 8);
for (let i = 0; i < vertexCount; i++) {
  uvBytes.writeFloatLE(uvs[i * 2], i * 8);
  uvBytes.writeFloatLE(uvs[i * 2 + 1], i * 8 + 4);
}
const uvAlign = (4 - (bin.length % 4)) % 4;
const paddedBin = Buffer.concat([bin, Buffer.alloc(uvAlign), uvBytes]);

json.bufferViews = json.bufferViews ?? [];
json.bufferViews.push({
  buffer: 0,
  byteOffset: bin.length + uvAlign,
  byteLength: uvBytes.length,
  target: 34962,
});
const uvViewIndex = json.bufferViews.length - 1;

json.accessors = json.accessors ?? [];
json.accessors.push({
  bufferView: uvViewIndex,
  componentType: 5126,
  count: vertexCount,
  type: "VEC2",
  min: [0, 0],
  max: [1, 1],
});
prim.attributes.TEXCOORD_0 = json.accessors.length - 1;

/* ---- 贴图集：正面 / 侧面 / 背面 横向拼成一张，UV 按槽位偏移 ---- */

/**
 * 图集尺寸：三张图高度对齐到最大值，宽度各自按比例缩放，
 * 横向拼接。这样每个槽位是等宽的，UV 偏移就是 slot/3。
 */
const atlasH = Math.max(...ATLAS_SLOTS.map((s) => s.spr.img.height));
const slotWidths = ATLAS_SLOTS.map(({ spr }) =>
  Math.round((spr.img.width / spr.img.height) * atlasH));
const atlasW = slotWidths.reduce((a, b) => a + b, 0);

// 每个槽位在 atlas 里的 u 范围（避开 slot 0）
const slotOffsetU = [];
{
  let acc = 0;
  for (const w of slotWidths) {
    slotOffsetU.push(acc / atlasW);
    acc += w;
  }
}
const totalW = atlasW;

const atlasRgba = Buffer.alloc(atlasW * atlasH * 4);
let drawX = 0;
for (const { spr } of ATLAS_SLOTS) {
  const { img } = spr;
  const scaledW = Math.round((img.width / img.height) * atlasH);
  for (let y = 0; y < atlasH; y++) {
    const sy = Math.min(img.height - 1, Math.floor((y / atlasH) * img.height));
    for (let x = 0; x < scaledW; x++) {
      const sx = Math.min(img.width - 1, Math.floor((x / scaledW) * img.width));
      const si = (sy * img.width + sx) * img.channels;
      const di = (y * atlasW + (drawX + x)) * 4;
      atlasRgba[di] = img.pixels[si];
      atlasRgba[di + 1] = img.pixels[si + 1];
      atlasRgba[di + 2] = img.pixels[si + 2];
      atlasRgba[di + 3] = img.channels === 4 ? img.pixels[si + 3] : 255;
    }
  }
  drawX += scaledW;
}

const spritePng = encodePngRgba(atlasW, atlasH, atlasRgba);

const texAlign = (4 - (paddedBin.length % 4)) % 4;
const finalBin = Buffer.concat([paddedBin, Buffer.alloc(texAlign), spritePng]);
const texOffset = paddedBin.length + texAlign;

json.buffers = [{ byteLength: finalBin.length }];
json.bufferViews.push({
  buffer: 0,
  byteOffset: texOffset,
  byteLength: spritePng.length,
});
const imageView = json.bufferViews.length - 1;

json.images = [{ mimeType: "image/png", bufferView: imageView }];
json.textures = [{ sampler: 0, source: 0 }];
json.samplers = [{ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }];

/* ---- 材质：基础色贴图 + 轻微自发光 ---- */
json.materials = [{
  pbrMetallicRoughness: {
    baseColorTexture: { index: 0 },
    metallicFactor: 0,
    roughnessFactor: 0.75,
  },
  doubleSided: false,
}];
prim.material = 0;

/* ---- 写回 GLB ---- */
function writeGlb(json, bin) {
  const jsonStr = JSON.stringify(json);
  const jsonBuf = Buffer.from(jsonStr, "utf8");
  const jsonPad = (4 - (jsonBuf.length % 4)) % 4;
  const jsonPadded = Buffer.concat([jsonBuf, Buffer.alloc(jsonPad, 0x20)]);
  const binPad = (4 - (bin.length % 4)) % 4;
  const binPadded = Buffer.concat([bin, Buffer.alloc(binPad)]);

  const header = Buffer.alloc(12);
  const totalLen = 12 + 8 + jsonPadded.length + 8 + binPadded.length;
  header.write("glTF", 0, "ascii");
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(totalLen, 8);

  const jsonHeader = Buffer.alloc(8);
  jsonHeader.writeUInt32LE(jsonPadded.length, 0);
  jsonHeader.write("JSON", 4, "ascii");

  const binHeader = Buffer.alloc(8);
  binHeader.writeUInt32LE(binPadded.length, 0);
  binHeader.write("BIN\0", 4, "ascii");

  return Buffer.concat([header, jsonHeader, jsonPadded, binHeader, binPadded]);
}

writeFileSync(outFile, writeGlb(json, finalBin));
console.log(JSON.stringify({
  file: outFile,
  vertices: vertexCount,
  atlas: { w: atlasW, h: atlasH, slots: SLOT_COUNT },
  slots: { front: countFront, side: countSide, back: countBack, fallback: countFallback },
  modelBox: {
    minX: +minX.toFixed(3), maxX: +maxX.toFixed(3),
    minY: +minY.toFixed(3), maxY: +maxY.toFixed(3),
    minZ: +minZ.toFixed(3), maxZ: +maxZ.toFixed(3),
  },
  bytes: finalBin.length,
}, null, 2));