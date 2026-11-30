// 诊断 GLB 网格本身：看是不是拓扑/法线/朝向的问题。
// 用法：node scripts/diag-mesh.mjs <模型.glb>
import { readFileSync } from "node:fs";

const file = process.argv[2];
const buf = readFileSync(file);
let off = 12, json = null, bin = null;
const total = buf.readUInt32LE(8);
while (off < total) {
  const len = buf.readUInt32LE(off);
  const type = buf.toString("ascii", off + 4, off + 8);
  const data = buf.subarray(off + 8, off + 8 + len);
  if (type === "JSON") json = JSON.parse(data.toString("utf8"));
  else if (type.startsWith("BIN")) bin = data;
  off += 8 + len + ((4 - (len % 4)) % 4);
}

const prim = json.meshes[0].primitives[0];
const acc = (i) => {
  const a = json.accessors[i];
  const v = json.bufferViews[a.bufferView];
  return { a, start: (v.byteOffset ?? 0) + (a.byteOffset ?? 0) };
};
const pos = acc(prim.attributes.POSITION);
const nrm = acc(prim.attributes.NORMAL);
const uv = acc(prim.attributes.TEXCOORD_0);
const idx = acc(prim.indices);

const V = pos.a.count;
const T = idx.a.count / 3;
console.log(`顶点 ${V}，三角面 ${T}`);
console.log(`索引类型 ${idx.a.componentType === 5123 ? "uint16" : "uint32"}`);

const readPos = (i) => [
  bin.readFloatLE(pos.start + i * 12),
  bin.readFloatLE(pos.start + i * 12 + 4),
  bin.readFloatLE(pos.start + i * 12 + 8),
];
const readNrm = (i) => [
  bin.readFloatLE(nrm.start + i * 12),
  bin.readFloatLE(nrm.start + i * 12 + 4),
  bin.readFloatLE(nrm.start + i * 12 + 8),
];
const readIdx = (i) => idx.a.componentType === 5123
  ? bin.readUInt16LE(idx.start + i * 2)
  : bin.readUInt32LE(idx.start + i * 4);

// 1) 朝向一致性：几何法线 · 顶点法线 < 0 的面，说明绕序和法线相反
let flipped = 0, degenerate = 0, checked = 0;
// 2) 开口边（edge 只被一个三角面用）
const edgeUse = new Map();
const key = (a, b) => (a < b ? `${a}_${b}` : `${b}_${a}`);

for (let t = 0; t < T; t++) {
  const ia = readIdx(t * 3), ib = readIdx(t * 3 + 1), ic = readIdx(t * 3 + 2);
  const A = readPos(ia), B = readPos(ib), C = readPos(ic);
  const e1 = [B[0] - A[0], B[1] - A[1], B[2] - A[2]];
  const e2 = [C[0] - A[0], C[1] - A[1], C[2] - A[2]];
  const N = [
    e1[1] * e2[2] - e1[2] * e2[1],
    e1[2] * e2[0] - e1[0] * e2[2],
    e1[0] * e2[1] - e1[1] * e2[0],
  ];
  const len = Math.hypot(N[0], N[1], N[2]);
  if (len < 1e-12) { degenerate++; continue; }
  const nA = readNrm(ia);
  const dot = (N[0] * nA[0] + N[1] * nA[1] + N[2] * nA[2]) / len;
  if (dot < 0) flipped++;
  checked++;
  for (const [p, q] of [[ia, ib], [ib, ic], [ic, ia]]) {
    const k = key(p, q);
    edgeUse.set(k, (edgeUse.get(k) ?? 0) + 1);
  }
}

let boundary = 0, nonManifold = 0;
for (const c of edgeUse.values()) {
  if (c === 1) boundary++;
  else if (c > 2) nonManifold++;
}
console.log(`绕序与法线相反的面： ${flipped} / ${checked}（${(flipped / checked * 100).toFixed(1)}%）`);
console.log(`退化面： ${degenerate}`);
console.log(`边总数 ${edgeUse.size}，开口边 ${boundary}，非流形边 ${nonManifold}`);

// 3) 顶点法线是否归一化
let badNorm = 0;
for (let i = 0; i < V; i++) {
  const n = readNrm(i);
  const L = Math.hypot(n[0], n[1], n[2]);
  if (Math.abs(L - 1) > 0.02) badNorm++;
}
console.log(`法线长度异常顶点： ${badNorm} / ${V}`);

// 4) UV 是否有重叠/越界
let uvOut = 0;
const uvSet = new Set();
for (let i = 0; i < V; i++) {
  const u = bin.readFloatLE(uv.start + i * 8);
  const v = bin.readFloatLE(uv.start + i * 8 + 4);
  if (u < 0 || u > 1 || v < 0 || v > 1) uvOut++;
  uvSet.add(`${u.toFixed(3)},${v.toFixed(3)}`);
}
console.log(`UV 越界顶点： ${uvOut}，唯一 UV 数： ${uvSet.size} / ${V}`);
console.log(`材质： ${JSON.stringify(json.materials[0])}`);