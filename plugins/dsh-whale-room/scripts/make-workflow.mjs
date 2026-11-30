/**
 * 把官方 H3 R2V 模板「改造」成我们的生产工作流 —— 不手拼，只改参数。
 *
 * ## 为什么必须从官方模板出发
 *
 * 前面我用自己手拼的 graph，连吃两个错：
 *   ① `widgets_values` 控件顺序凭印象写，字符串塞进 FLOAT 槽 →
 *      界面报 `t.replace is not a function`（前端不告诉你是第几个控件）
 *   ② 结构本身也和官方差很远：官方用 `SamplerCustomAdvanced + BasicScheduler +
 *      RandomNoise`、挂 `ref2v_turbo_4step` LoRA、分辨率 1344×768，我用 `KSampler`
 *      裸跑 512×512。
 *
 * 手拼的代价不只是报错——**分辨率和 LoRA 的差异会直接反映在画质上**：
 * `ref_image_size=match` 是按生成像素区域缩放参考图的，512 的像素区域只有
 * 1344×768 的 1/4，裙摆蕾丝在缩图时就糊掉了，模型只能凭先验画个大概。
 *
 * ## 做法
 *
 * 读官方 `video_minimax_h3_r2v.json`，**只替换必要的值**：
 *   · LoadImage 的图片     → 我们的大肥鱼参考图
 *   · prompt 文本          → 我们的角色/动作提示词
 *   · 分辨率 / 时长 / seed → 生产参数
 *   · 删掉第 2、3 张参考图的接线（我们只用 1 张）
 * 其余节点、连线、widgets 顺序**原样保留**——这才是"用官方模板"的意思。
 *
 * 参数通过环境变量或命令行覆盖，方便批量脚本调用。
 *
 * 用法：
 *   node scripts/make-workflow.mjs                       # 生成默认版
 *   node scripts/make-workflow.mjs --width 768 --height 768 --length 48
 *   node scripts/make-workflow.mjs --install             # 装进 ComfyUI
 *   node scripts/make-workflow.mjs --name "大肥鱼-R2V"
 */
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";

const PLUGIN = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(PLUGIN, ".comfy-workflows");
const COMFY_WF = "E:/ComfyUI_windows_portable/ComfyUI/user/default/workflows";

const TEMPLATE = join(
  "E:/ComfyUI_windows_portable/python_embeded/Lib/site-packages",
  "comfyui_workflow_templates_json/templates/video_minimax_h3_r2v.json",
);

/* ────────────────────────────── 参数 ────────────────────────────── */

function arg(name, def) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : def;
}

const WIDTH = Number(arg("width", 768));
const HEIGHT = Number(arg("height", 768));
const LENGTH = Number(arg("length", 48));
const SEED = Number(arg("seed", 4242));
const STEPS = Number(arg("steps", 20));
const REF_IMAGE = arg("ref", "C04.jpg");
const NAME = arg("name", "大肥鱼-R2V-官方模板");
const PROMPT = arg("prompt", null) ?? defaultPrompt();

/* ─────────────────────── 提示词（与生产脚本一致） ─────────────────────── */

function defaultPrompt() {
  const CHARACTER =
    "chibi anime style, about three heads tall, large round head, small plump body, " +
    "the head, the fluffy long hair and the flared skirt together form a soft, full silhouette. " +
    "The skirt keeps a wide, round bell shape all the way down and does not taper into a narrow cone: " +
    "its widest point is around the middle of the skirt, and the hem is still wide and full when it ends, " +
    "with the layered white lace frills spreading outward all around the bottom edge; " +
    "her legs below the skirt are short and slightly plump, and the feet are small. " +
    "Deep sea-blue hair as the main color, graduating from dark blue at the roots to bright sea-blue " +
    "and pale cyan-blue at the tips; layered diagonal bangs across the forehead, several short strands " +
    "curling inward against the round face; a single curved ahoge sticking up from the crown; " +
    "the back hair is thick and very long, falling from both sides of the shoulders, the ends " +
    "spreading into slightly curling wavy strands. " +
    "Round cheeks, eyes taking up a large proportion of the face, dark blue outer ring around a " +
    "bright blue iris, pupils with white and pale-blue highlights of different sizes; tiny nose, " +
    "faint pink blush on both cheeks, small delicate mouth. " +
    "An arched white lace maid headband with layered frills, a bright blue small ribbon bow on each side; " +
    "a pair of whale-fin-like ears spreading out at the sides of the head, deep sea-blue outside " +
    "with white wavy frilled inner edges. " +
    "A thick deep-blue whale tail curving up from behind the waist, ending in two rounded tail fins, " +
    "lighter underneath with a hint of blue-purple. " +
    "A navy and white maid dress: inner white high-collar blouse with fine vertical pleats and dark buttons, " +
    "a deep-blue bow at the collar holding an oval blue gemstone in a gold setting; " +
    "the outer navy short jacket is gathered at the waist, puffed sleeves with white lace at the cuffs; " +
    "a wide white apron at the front with dense ruffled edging and a small blue whale with water-splash " +
    "motif printed in the center; the navy skirt flares outward with multiple layers of white lace beneath; " +
    "the skirt and cuffs are decorated with tiny gold cross-stars, stitching and pale-gold ribbon bows; " +
    "white lace ankle socks and round-toed navy Mary Jane shoes, each with a small pale-gold ribbon bow";

  const ACTION =
    "raises her right hand and waves cheerfully three times with a bright smile, head tilting slightly, " +
    "the whale tail swinging happily, then her hand comes back down";

  const K = "pure chroma-key green", H = "#00FF00";

  return [
    "subject_definitions:",
    `<Subject 1> is the chibi anime whale girl shown in the reference images. ` +
      `The first reference image is her front full-body view and defines her identity, proportions and ` +
      `color palette. The second reference image is her side view, which defines the profile silhouette, ` +
      `the direction her hair and skirt fall, and how the whale tail sits behind her. The third reference ` +
      `image is her back view, which defines the length and volume of her back hair and the shape of the ` +
      `tail from behind. All three images show the exact same character. She has ${CHARACTER}.`,
    "",
    "summary:",
    `[reference generation] The target video shows <Subject 1> ${ACTION}. ` +
      "The camera is locked off and the background does not change.",
    "",
    "retention_analysis:",
    "<Subject 1> (appears in [Shot 1]): fully_preserved - the girl's identity and every costume detail are " +
      "retained exactly as in the reference images. Her face, eye shape, eye color, bangs, ahoge, whale-fin " +
      "ears, lace headband, apron, layered lace skirt hem, socks, shoes and whale tail must all match the " +
      "references. Use the side and back references to keep the profile and the back of the hair consistent " +
      "when she turns or when the tail moves. The hair must stay saturated sea-blue and must not shift " +
      "toward grey, purple or black. The back hair must stay long and thick, reaching well below the waist; " +
      "do not shorten it. The body proportions must stay exactly as in the references: the same head size " +
      "relative to the body, the same skirt width and the same plumpness. " +
      "Do not redesign the outfit, do not simplify the lace, do not change the color palette.",
    "",
    "detailed_description:",
    "The target video is a clean 2D anime illustration with soft cel shading, crisp line art and vivid " +
      "saturated colors, matching the reference art exactly. It must not look like 3D or real-life footage. " +
      `The background is a completely flat, uniform ${K} (${H}) filling the whole frame behind her, ` +
      "top to bottom and edge to edge, with no gradient, no vignette, no shadow on it and no props. " +
      `The green must stay exactly ${H} in every corner of the frame for the entire shot. ` +
      "There is no floor and no ground in the frame at all: the green reaches the very bottom edge behind " +
      "her feet, so there is no white ground, no reflective surface, no light pool and no bright highlight " +
      "anywhere below her.",
    `[Shot 1] <Subject 1>, the chibi anime whale girl, ${ACTION}. ` +
      "Her long sea-blue hair moves softly with the motion, the white lace of her apron and headband " +
      "stays in place. The camera is completely static at eye level in a medium full shot. " +
      "She occupies the middle of the frame with a wide margin all around her, and there is clear empty " +
      "background space above her head. Her whole body stays the same size for the entire shot and never " +
      `fills the frame. The background stays flat ${K} (${H}) from the first frame to the last, ` +
      "with no floor and no ground under her, and the character remains fully visible from head to feet.",
    "",
    "overall_soundscape:",
    "N/A",
    "",
    "non_diegetic_music:",
    "N/A",
  ].join("\n");
}

/* ────────────────────────── 读取并改造模板 ────────────────────────── */

if (!existsSync(TEMPLATE)) {
  throw new Error("找不到官方模板: " + TEMPLATE);
}
const raw = JSON.parse(readFileSync(TEMPLATE, "utf8"));

/** 按类型找节点（可能有多个，返回数组）。 */
function findByType(t) {
  return raw.nodes.filter((n) => n.type === t);
}
function oneByType(t) {
  const a = findByType(t);
  if (!a.length) throw new Error("模板里没有 " + t);
  return a[0];
}

const changes = [];

/**
 * 模型可用性检查与自动替换。
 *
 * 官方模板引用的模型本机不一定有。实测 `video_minimax_h3_r2v.json`：
 *   ✗ unet  minimax_h3_ref2va_pruned_int8_convrot → 本机只有 w4a8_mixed
 *   ✗ lora  minimax_h3_ref2v_turbo_4step_v0.1     → 本机只有 pdmd / turbo_v4
 *
 * 不核对就直接提交，会报 `value_not_in_list`，而错误信息是一长串 JSON，
 * 要翻半天才知道是哪个模型缺。所以**导出时**就核对并替换成同族等价物，
 * 且**每次都打印换了什么**——不能静默换掉，否则会以为在用官方模型。
 */
async function fetchOptions(key, node) {
  try {
    const H = {
      authorization: "Basic " +
        Buffer.from(process.env.COMFYUI_AUTH ?? "admin:VY2FNlrV8eoRDXd5u6").toString("base64"),
    };
    const res = await fetch(`http://127.0.0.1:8188/object_info/${node}`, { headers: H });
    const j = await res.json();
    const spec = j[node].input.required[key] ?? j[node].input.optional?.[key];
    if (!spec) return null;
    return Array.isArray(spec[0]) ? spec[0] : (spec[1]?.options ?? []);
  } catch {
    return null;   // ComfyUI 没开就跳过核对，不阻塞导出
  }
}

/** 同族优先：共同前缀最长者；其次用途相同（ref2v/r2v）。 */
function pickReplacement(wanted, options) {
  if (!options || !options.length) return wanted;
  if (options.includes(wanted)) return wanted;
  const base = wanted.replace(/\.safetensors$/, "");
  let best = null, bestScore = 0;
  for (const o of options) {
    const ob = o.replace(/\.safetensors$/, "");
    let n = 0;
    while (n < Math.min(ob.length, base.length) && ob[n] === base[n]) n++;
    const useMatch = /ref2v|r2v/i.test(o) === /ref2v|r2v/i.test(base) ? 1 : 0;
    const score = n + useMatch * 8;
    if (score > bestScore) { bestScore = score; best = o; }
  }
  return best ?? wanted;
}

const MODEL_NODES = {
  unet_name: "UNETLoader",
  vae_name: "VAELoader",
  clip_name: "CLIPLoader",
  lora_name: "LoraLoaderModelOnly",
};

const modelSwaps = [];
for (const [key, node] of Object.entries(MODEL_NODES)) {
  const options = await fetchOptions(key, node);
  if (!options) continue;
  for (const n of raw.nodes) {
    const named = n.widgets_values_named;
    if (!named || !Object.prototype.hasOwnProperty.call(named, key)) continue;
    const wanted = named[key];
    const got = pickReplacement(wanted, options);
    if (got !== wanted) {
      // setWidget 在后面定义，这里先直接改（逻辑相同）
      named[key] = got;
      const keys = Object.keys(named);
      const idx = keys.indexOf(key);
      if (Array.isArray(n.widgets_values) && idx >= 0) n.widgets_values[idx] = got;
      modelSwaps.push(`#${n.id} ${key}: ${wanted} → ${got}`);
    }
  }
}

/** 改具名控件值（同时改数组与具名对象，保证前端读哪个都对）。 */
function setWidget(node, name, value) {
  const named = node.widgets_values_named;
  if (named && Object.prototype.hasOwnProperty.call(named, name)) {
    const before = named[name];
    named[name] = value;
    // 同步数组里同位置的值
    const keys = Object.keys(named);
    const idx = keys.indexOf(name);
    if (Array.isArray(node.widgets_values) && idx >= 0 && idx < node.widgets_values.length) {
      node.widgets_values[idx] = value;
    }
    changes.push(`#${node.id} ${node.type}.${name}: ${trunc(before)} → ${trunc(value)}`);
    return true;
  }
  return false;
}
function trunc(v) {
  const s = typeof v === "string" ? v : JSON.stringify(v);
  return s && s.length > 46 ? s.slice(0, 46) + "…" : s;
}

/* ① 参考图：官方模板支持 3 张（ref_image_0/1/2），全部用上
 *
 * ## 为什么从 1 张改成 3 张
 *
 * 单张正面图，模型只能从正面推侧面和背面——**靠先验猜**，
 * 所以"样貌差异大"。三张图（正面 / 侧面 / 背面）把角色的三维信息补齐，
 * 侧身动作时尾巴、裙摆、发型走向都有据可依。
 *
 * ## 三张图该选哪些（按用途，不按编号）
 *
 *   主参考（ref_image_0）  必须是正面全身立绘 —— 提供身份与配色基准
 *   第二张（ref_image_1）  侧面 —— 补齐轮廓与朝向
 *   第三张（ref_image_2）  背面 —— 补齐头发长度与尾巴
 *
 * 实拍验证过这几张的分工：C04 正面全身、C05 侧身、C06 背面。
 * 表情胸像（C10/C78/C80/C84）**不适合**当主参考——
 * 它们是半身构图，喂进去会让模型把输出也画成半身。
 */
const REF_SLOTS = [
  arg("ref0", "C04.jpg"),   // 正面全身
  arg("ref1", "C05.jpg"),   // 侧身
  arg("ref2", "C06.jpg"),   // 背面
];

const loaders = findByType("LoadImage");
if (!loaders.length) throw new Error("模板里没有 LoadImage");

/** 把已有 LoadImage 复用，不够的按模板克隆一个。 */
function ensureLoader(index) {
  if (loaders[index]) return loaders[index];
  const base = loaders[0];
  const clone = JSON.parse(JSON.stringify(base));
  clone.id = Math.max(...raw.nodes.map((n) => n.id)) + 1;
  clone.pos = [base.pos[0], base.pos[1] + 380 * index];
  clone.inputs = (clone.inputs ?? []).map((i) => ({ ...i, link: null }));
  clone.outputs = (clone.outputs ?? []).map((o) => ({ ...o, links: null }));
  raw.nodes.push(clone);
  loaders[index] = clone;
  changes.push(`新增 LoadImage#${clone.id}（第 ${index + 1} 张参考图）`);
  return clone;
}

/** 建一条新连线。link id 续在最大值之后。 */
function addLink(srcId, srcSlot, dstId, dstSlot, type) {
  let id = (raw.last_link_id ?? 0) + 1;
  while (raw.links.some((l) => l[0] === id)) id++;
  raw.last_link_id = id;
  raw.links.push([id, srcId, srcSlot, dstId, dstSlot, type]);
  const src = raw.nodes.find((n) => n.id === srcId);
  if (src?.outputs?.[srcSlot]) {
    src.outputs[srcSlot].links = src.outputs[srcSlot].links ?? [];
    src.outputs[srcSlot].links.push(id);
  }
  return id;
}

const r2vNode = oneByType("MiniMaxH3ReferenceToVideo");
for (let i = 0; i < REF_SLOTS.length; i++) {
  const node = ensureLoader(i);
  setWidget(node, "image", REF_SLOTS[i]);

  // 找到 R2V 上 ref_image_i 的输入槽
  const slot = (r2vNode.inputs ?? []).findIndex((x) => x.name === `ref_images.ref_image_${i}`);
  if (slot < 0) {
    changes.push(`⚠ R2V 没有 ref_image_${i} 槽，跳过`);
    continue;
  }

  const existing = r2vNode.inputs[slot].link;
  if (existing) {
    // 已经连着（第 0 张），连线保留，只改图片
    changes.push(`ref_image_${i} ← LoadImage#${node.id} (${REF_SLOTS[i]})，复用原有连线`);
  } else {
    const lid = addLink(node.id, 0, r2vNode.id, slot, "IMAGE");
    r2vNode.inputs[slot].link = lid;
    changes.push(`ref_image_${i} ← LoadImage#${node.id} (${REF_SLOTS[i]})，新增连线`);
  }
}

/* ② 提示词：走 `PrimitiveStringMultiline`，不是 R2V 节点
 *
 * ⚠ 第一次改错了地方（直接写 R2V 的 prompt 控件）。但 R2V 的 prompt **输入槽
 * 是被连线的**，控件值根本不参与生成——改它等于没改。
 * 真正喂给模型的是上游 PrimitiveStringMultiline 的 `value`。
 *
 * 这条经验对 width/height/length 同样成立：**凡是被连线的槽，控件值无效**。
 */
const promptNode = findByType("PrimitiveStringMultiline")[0];
if (promptNode) {
  setWidget(promptNode, "value", PROMPT);
} else {
  // 没有这个节点时才退回直接改 R2V（并提示风险）
  setWidget(oneByType("MiniMaxH3ReferenceToVideo"), "prompt", PROMPT);
  changes.push("⚠ 模板没有 PrimitiveStringMultiline，退回直接写 R2V.prompt");
}

/* ③ 分辨率：由 ResolutionSelector 输出 width/height，改它的 aspect_ratio + megapixels
 *
 * ResolutionSelector 的合法 aspect_ratio 是预设字符串（如 "1:1 (Square)"），
 * 不是 "768:768"。想精确控尺寸就靠 megapixels × multiple：
 * 正方形 1:1，0.4MP → 约 640×640；0.59MP → 约 768×768。
 */
const resSel = findByType("ResolutionSelector")[0];
if (resSel) {
  const isSquare = WIDTH === HEIGHT;
  const w = resSel.widgets_values_named ?? {};
  const options = ["1:1 (Square)", "16:9 (Widescreen)", "9:16 (Portrait)",
    "4:3 (Standard)", "3:4 (Portrait)", "3:2 (Photo)", "2:3 (Portrait)"];
  const want = isSquare ? "1:1 (Square)" : "16:9 (Widescreen)";
  if (options.includes(want) && Object.prototype.hasOwnProperty.call(w, "aspect_ratio")) {
    setWidget(resSel, "aspect_ratio", want);
  }
  if (Object.prototype.hasOwnProperty.call(w, "megapixels")) {
    const mp = Number(((WIDTH * HEIGHT) / 1e6).toFixed(3));
    setWidget(resSel, "megapixels", mp);
  }
  if (Object.prototype.hasOwnProperty.call(w, "multiple")) {
    setWidget(resSel, "multiple", 32);
  }
} else {
  // 没有 ResolutionSelector 才直接写 R2V 的宽高
  const r2vNode = oneByType("MiniMaxH3ReferenceToVideo");
  setWidget(r2vNode, "width", WIDTH);
  setWidget(r2vNode, "height", HEIGHT);
}

/* ④ 时长：由 ComfyMathExpression 从「秒」算成帧（并对齐 17k+5 网格）
 *
 * 模板表达式：max(5, round(a * 24)) + (5 - (max(5, round(a * 24)) % 17)) % 17
 * a 来自 PrimitiveFloat#132（默认 5 秒）。
 * 我们直接改那个 float 的秒数，保留官方的对齐逻辑——
 * 自己写 length 反而可能落到模型不接受的帧数上。
 */
const seconds = LENGTH / 24;
const floater = findByType("PrimitiveFloat")[0];
const mathExpr = findByType("ComfyMathExpression")[0];
if (floater && mathExpr) {
  setWidget(floater, "value", seconds);
} else {
  setWidget(oneByType("MiniMaxH3ReferenceToVideo"), "length", LENGTH);
}

/* ⑤ seed */
const noise = findByType("RandomNoise")[0];
if (noise) setWidget(noise, "noise_seed", SEED);

/* ⑦ 移除声音
 *
 * 官方模板的 `CreateVideo` 有一个 **optional** 的 `audio` 输入，连着
 * `VAEDecodeAudio`，所以出片带一条 AAC 音轨。摘掉这条线即可：
 *   · optional 输入不连也能跑
 *   · 输出只有视频流，比后期再用 ffmpeg 抽音轨少一道质量损失
 *   · H3 是音视频联合模型，音频解码也吃显存，不接能省一点
 *
 * ⚠ 只摘 `CreateVideo.audio` 这一条线，**不要删 VAEDecodeAudio 节点**——
 * 删节点会连带断掉它其它的下游连线。
 */
(function detachAudio() {
  const cv = raw.nodes.find((n) => n.type === "CreateVideo");
  if (!cv) { changes.push("⚠ 模板没有 CreateVideo，跳过移除声音"); return; }
  const slot = (cv.inputs ?? []).findIndex((i) => i.name === "audio");
  if (slot < 0) { changes.push("CreateVideo 没有 audio 输入"); return; }
  const linkId = cv.inputs[slot].link;
  if (!linkId) { changes.push("CreateVideo.audio 本来就没连"); return; }

  const link = raw.links.find((l) => l[0] === linkId);
  const srcId = link?.[1];
  raw.links = raw.links.filter((l) => l[0] !== linkId);
  cv.inputs[slot].link = null;
  // 源节点输出槽里的引用也要摘，否则前端会画出悬空连线
  for (const n of raw.nodes) {
    for (const out of n.outputs ?? []) {
      if (Array.isArray(out.links)) out.links = out.links.filter((x) => x !== linkId);
    }
  }
  changes.push(`CreateVideo.audio: 摘除 #${srcId} 的连线 → 输出无音轨`);
})();

/* ⑥ 步数：走 ComfySwitchNode，20 步/4 步二选一（PrimitiveBoolean 控制） */const sched = findByType("BasicScheduler")[0];
if (sched && Object.prototype.hasOwnProperty.call(sched.widgets_values_named ?? {}, "steps")) {
  setWidget(sched, "steps", STEPS);
}
const intNodes = findByType("PrimitiveInt");
for (const n of intNodes) {
  const v = n.widgets_values?.[0];
  if (v === 20) setWidget(n, "value", STEPS);
}

/* ⑥ 新 uuid，避免和官方模板互相覆盖 */
raw.id = randomUUID();
raw.extra = { ...(raw.extra ?? {}), dsh_export: "make-workflow.mjs (from official video_minimax_h3_r2v)" };

mkdirSync(OUT, { recursive: true });
const outPath = join(OUT, `${NAME}.json`);
writeFileSync(outPath, JSON.stringify(raw, null, 2), "utf8");

console.log("官方模板 → " + TEMPLATE);
console.log("输出 → " + outPath);
console.log(`  节点 ${raw.nodes.length} 个，连线 ${raw.links.length} 条`);
console.log(`  分辨率 ${WIDTH}×${HEIGHT}  时长 ${LENGTH} 帧 (${(LENGTH / 24).toFixed(1)}s)  ` +
  `步数 ${STEPS}  seed ${SEED}`);

if (modelSwaps.length) {
  console.log("\n⚠ 模型替换（官方模板引用的模型本机没有）:");
  for (const s of modelSwaps) console.log("  " + s);
} else {
  console.log("\n模型全部可用（未替换）");
}

console.log("\n参数改动:");
for (const c of changes) console.log("  " + c);

if (process.argv.includes("--install")) {
  const dst = join(COMFY_WF, `${NAME}.json`);
  copyFileSync(outPath, dst);
  console.log("\n✓ 已安装: " + dst);
  console.log("  刷新 ComfyUI 网页 → 左侧「工作流」");
}
