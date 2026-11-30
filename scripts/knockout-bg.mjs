// 角色立绘去白底：RGB(白) → RGBA(透明)，边缘按亮度羽化并反解白边。
//
// 为什么自己写：本机没有 PNG 库，而这里只需要「8 位真彩、非隔行」这一个子集，
// 用内置 zlib 就够。脚本不读被处理文件所在目录的任何东西，只把它当输入数据。
//
// 用法：
//   node scripts/knockout-bg.mjs <输入图...> --out <输出目录>
// 输出：同名 -alpha.png；同时打印每张的内容包围盒（供定位锚点用）。
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { deflateSync, inflateSync } from "node:zlib";
import { basename, extname, join, resolve } from "node:path";

/* ------------------------------ 解码 ------------------------------ */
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
  if (bitDepth !== 8 || (colorType !== 2 && colorType !== 6) || interlace !== 0) {
    throw new Error(`只支持 8 位 RGB/RGBA 非隔行 PNG（实际 depth=${bitDepth} color=${colorType} interlace=${interlace}）`);
  }
  const raw = inflateSync(Buffer.concat(idat));
  const channels = colorType === 6 ? 4 : 3;
  const stride = width * channels;
  const out = Buffer.alloc(height * stride);
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const cur = Buffer.from(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? cur[x - channels] : 0;
      const b = prev[x];
      const c = x >= channels ? prev[x - channels] : 0;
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
  return { width, height, channels, pixels: out };
}

/* ------------------------------ 编码 ------------------------------ */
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
function encodePng(width, height, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const raw = Buffer.alloc(height * (width * 4 + 1));
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0;
    rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/* ------------------------------ 参数 ------------------------------ */
const argv = process.argv.slice(2);
const outIndex = argv.indexOf("--out");
if (outIndex === -1 || outIndex === argv.length - 1) {
  console.error("用法: node scripts/knockout-bg.mjs <输入图...> --out <输出目录>");
  process.exit(1);
}
const outDir = resolve(argv[outIndex + 1]);
const inputs = argv.filter((_, i) => i !== outIndex && i !== outIndex + 1);
if (inputs.length === 0) {
  console.error("至少要给一个输入图");
  process.exit(1);
}
mkdirSync(outDir, { recursive: true });

/**
 * 去白底：**从画面边缘做连通域填充**，而不是按亮度一刀切。
 *
 * 为什么不能用亮度阈值：这张立绘的脸、手、白围裙都是接近纯白的浅色。
 * 只要"亮度 >= X 就算背景"，这些区域就会被打穿，脸上出现黑洞。
 * 正确的判据是"**和画面边缘连在一起的白色**才是背景"——角色内部的浅色
 * 被深色轮廓包住，填不进去，于是完整保留。
 *
 * 流程：
 *   ① 从四边 BFS，标记所有与边缘连通的"接近白"像素为背景；
 *   ② 背景 alpha=0；前景 alpha=255；
 *   ③ 边缘羽化：贴着背景的前景像素按亮度给部分 alpha，并反解白边，
 *      否则角色轮廓上会镶一圈白雾。
 */
const BG_LUM = 248;   // 第一遍：判定"接近白"的阈值（背景填充用）
const SOFT_LUM = 236; // 羽化区间下界
// 第二遍：画师在脚下画了一层浅灰阴影，它是中性色（R≈G≈B），
// 亮度落在 185~248 之间，第一遍抓不到。从背景往里再BFS一次，
// 只吃"中性浅色"，吃不到蓝裙子（饱和度高的蓝）和皮肤（偏粉）。
const NEUTRAL_LUM = 185;
const NEUTRAL_SPREAD = 30; // max-min 通道差小于它算中性

function floodBackground(width, height, pixels, channels) {
  const lum = new Float32Array(width * height);
  const spread = new Float32Array(width * height);
  for (let i = 0, p = 0; i < width * height; i++, p += channels) {
    const r = pixels[p], g = pixels[p + 1], b = pixels[p + 2];
    lum[i] = (r + g + b) / 3;
    spread[i] = Math.max(r, g, b) - Math.min(r, g, b);
  }

  const mask = new Uint8Array(width * height); // 1 = 背景
  const queue = new Int32Array(width * height);
  let head = 0, tail = 0;

  // 一次遍历，两种"背景"都接受：
  //   ① 纯白区（背景本体）
  //   ② 中性浅色（画师画的脚下阴影、抗锯齿边）——必须同时满足"够亮"和"无彩度"，
  //      蓝裙（彩度高）和白围裙（被深色轮廓围住、与边缘不连通）都进不来。
  // 关键：这两种像素必须**在同一次 BFS 里**扩散。分两遍各自从边缘播种的话，
  // 第二遍永远扩不出第一遍已经吃掉的那片白区，阴影就和背景脱节、留在图上。
  const accept = (i) => lum[i] >= BG_LUM || (lum[i] >= NEUTRAL_LUM && spread[i] <= NEUTRAL_SPREAD);

  const push = (x, y) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const i = y * width + x;
    if (mask[i] === 1 || !accept(i)) return;
    mask[i] = 1;
    queue[tail++] = i;
  };

  for (let x = 0; x < width; x++) { push(x, 0); push(x, height - 1); }
  for (let y = 0; y < height; y++) { push(0, y); push(width - 1, y); }

  while (head < tail) {
    const i = queue[head++];
    const x = i % width;
    const y = (i - x) / width;
    push(x - 1, y); push(x + 1, y); push(x, y - 1); push(x, y + 1);
  }

  return { mask, lum };
}

for (const input of inputs) {
  const { width, height, channels, pixels } = decodePng(readFileSync(resolve(input)));
  const rgba = Buffer.alloc(width * height * 4);
  const { mask, lum } = floodBackground(width, height, pixels, channels);

  // 与背景 4 邻接 / 8 邻接的前景像素：这些是轮廓上的抗锯齿边
  const nearBg = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (mask[i] === 1) continue;
      let touching = false;
      for (let dy = -1; dy <= 1 && !touching; dy++) {
        for (let dx = -1; dx <= 1 && !touching; dx++) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) { touching = true; continue; }
          if (mask[ny * width + nx] === 1) touching = true;
        }
      }
      if (touching) nearBg[i] = 1;
    }
  }

  let minX = width, minY = height, maxX = -1, maxY = -1;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const si = i * channels;
      const r = pixels[si], g = pixels[si + 1], b = pixels[si + 2];

      let alpha;
      if (mask[i] === 1) {
        alpha = 0;
      } else if (nearBg[i] === 1 && lum[i] > SOFT_LUM) {
        // 轮廓边：越白越透，线性羽化
        alpha = Math.round(Math.max(0, Math.min(1, (BG_LUM - lum[i]) / (BG_LUM - SOFT_LUM))) * 255);
      } else {
        alpha = 255;
      }

      const di = i * 4;
      if (alpha > 0 && alpha < 255) {
        const k = alpha / 255;
        rgba[di] = Math.min(255, Math.max(0, Math.round((r - 255 * (1 - k)) / k)));
        rgba[di + 1] = Math.min(255, Math.max(0, Math.round((g - 255 * (1 - k)) / k)));
        rgba[di + 2] = Math.min(255, Math.max(0, Math.round((b - 255 * (1 - k)) / k)));
      } else {
        rgba[di] = r;
        rgba[di + 1] = g;
        rgba[di + 2] = b;
      }
      rgba[di + 3] = alpha;

      if (alpha >= 128) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }

  const name = `${basename(input, extname(input))}-alpha.png`;
  const outFile = join(outDir, name);
  writeFileSync(outFile, encodePng(width, height, rgba));

  const box = maxX >= 0
    ? { left: minX, top: minY, right: maxX, bottom: maxY, w: maxX - minX + 1, h: maxY - minY + 1 }
    : null;
  console.log(JSON.stringify({ file: name, canvas: { w: width, h: height }, content: box }));
}