/**
 * 把生产用的 H3 工作流导出成 ComfyUI 网页界面能直接打开的格式。
 *
 * ## 为什么要导出
 *
 * 现在的生成走纯 API 路径（`gen-video-h3.mjs` 手拼 graph 直接 POST）。
 * 好处是可控、可批处理；坏处是**在界面里看不到、改不了、也没法肉眼比对**。
 * 排查"长发变短发""角色偏瘦"这类问题时，最快的办法就是在界面里换参考图、
 * 改分辨率、立刻看结果。
 *
 * ## 第一版为什么报 `t.replace is not a function`（记下来，别再犯）
 *
 * 第一版手写了 `widgets_values`，凭印象排序，写成了：
 *
 *     VHS_VideoCombine: ["whale/action", 24, 0, "video/h264-mp4", false, true]
 *
 * 而该节点真实的控件顺序是：
 *
 *     frame_rate(FLOAT) → loop_count(INT) → filename_prefix(STRING)
 *     → format(COMBO) → pingpong(BOOLEAN) → save_output(BOOLEAN)
 *
 * 于是字符串进了 FLOAT 槽、数字进了 STRING 槽，前端对字符串控件调 `.replace()`
 * 直接抛错。**前端不会告诉你"第几个控件错了"，只会给这句没头没脑的 TypeError。**
 *
 * 所以现在改成：**从 `/object_info` 读真实 schema，自动推导控件顺序**，
 * 同时输出 `widgets_values`（数组）和 `widgets_values_named`（具名对象，
 * 新版前端的首选形式）。手写顺序这条路彻底放弃。
 *
 * ## 另两个必须有的顶层字段
 *
 * 对比一个能正常打开的工作流发现，新版前端还要求：
 *   id        工作流 uuid
 *   revision  整数
 *   definitions.subgraphs  子图定义（没有子图时给空数组）
 * 缺了不一定立刻报错，但打开后行为不稳定。
 *
 * ## 输出
 *
 *   .comfy-workflows/大肥鱼-H3-动作生成.json       界面可打开
 *   .comfy-workflows/大肥鱼-H3-动作生成.api.json   纯 API（批处理用）
 *
 * 用法：
 *   node scripts/export-workflow.mjs
 *   node scripts/export-workflow.mjs --install   同时装进 ComfyUI 的 workflows 目录
 */
import { mkdirSync, writeFileSync, copyFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";

const PLUGIN = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(PLUGIN, ".comfy-workflows");
const COMFY_WF_DIR = "E:/ComfyUI_windows_portable/ComfyUI/user/default/workflows";
const BASE = "http://127.0.0.1:8188";
const AUTH = process.env.COMFYUI_AUTH ?? "admin:VY2FNlrV8eoRDXd5u6";

const UNET = "minimax_h3_ref2va_pruned_w4a8_mixed.safetensors";
const CLIP = "qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors";
const VAE = "minimax_h3_video_vae_fp16.safetensors";
const AUDIO_VAE = "minimax_h3_audio_vae_fp32.safetensors";
// 用原始立绘（角色占画布 97.8%），不是加边版——加边会把角色压到 77.9%，
// 叠加 ref_image_size=match 的缩图后只剩原图 40% 的细节，裙摆蕾丝会糊掉。
const REF_IMAGE = "C04.jpg";

/**
 * 提示词 —— 与 gen-video-h3.mjs 的 buildPrompt 完全一致。
 *
 * ⚠ 这是完整版。曾经为了图省事压成一句话，把
 * "the back hair is thick and very long" 删掉，结果**长发变短发**，
 * 一轮 A/B 全废。角色描述的每一句都是必需的。
 */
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

const KEY_NAME = "pure chroma-key green";
const KEY_HEX = "#00FF00";

const PROMPT = [
  "subject_definitions:",
  `<Subject 1> is the chibi anime whale girl in the reference image. She has ${CHARACTER}.`,
  "",
  "summary:",
  `[reference generation] The target video shows <Subject 1> ${ACTION}. ` +
    "The camera is locked off and the background does not change.",
  "",
  "retention_analysis:",
  "<Subject 1> (appears in [Shot 1]): fully_preserved - the girl's identity and every costume detail are " +
    "retained exactly as in the reference image: the three-heads-tall chibi proportions, the deep sea-blue " +
    "to pale cyan hair gradient, the layered bangs and the curved ahoge, the whale-fin ears, the arched " +
    "white lace headband with the two bright blue bows, the navy maid dress with puffed sleeves, the wide " +
    "white apron with the small blue whale motif, the multi-layer white lace skirt hem, the gold cross-star " +
    "ornaments, the white lace ankle socks and the round-toed navy Mary Jane shoes with gold bows, and the " +
    "thick deep-blue whale tail. The hair must stay saturated sea-blue and must not shift toward grey, " +
    "purple or black. The back hair must stay long and thick, reaching well below the waist; do not shorten " +
    "it. The face must keep the same eye shape, eye color and blush as the reference. " +
    "Do not redesign the outfit, do not simplify the lace, do not change the color palette.",
  "",
  "detailed_description:",
  "The target video is a clean 2D anime illustration with soft cel shading, crisp line art and vivid " +
    "saturated colors, matching the reference art exactly. It must not look like 3D or real-life footage. " +
    `The background is a completely flat, uniform ${KEY_NAME} (${KEY_HEX}) filling the whole frame behind ` +
    "her, top to bottom and edge to edge, with no gradient, no vignette, no shadow on it and no props. " +
    `The green must stay exactly ${KEY_HEX} in every corner of the frame for the entire shot. ` +
    "There is no floor and no ground in the frame at all: the green reaches the very bottom edge behind " +
    "her feet, so there is no white ground, no reflective surface, no light pool and no bright highlight " +
    "anywhere below her.",
  `[Shot 1] <Subject 1>, the chibi anime whale girl, ${ACTION}. ` +
    "Her long sea-blue hair moves softly with the motion, the white lace of her apron and headband " +
    "stays in place. The camera is completely static at eye level in a medium full shot. " +
    "She occupies the middle of the frame with a wide margin all around her, and there is clear empty " +
    "background space above her head. Her whole body stays the same size for the entire shot and never " +
    `fills the frame. The background stays flat ${KEY_NAME} (${KEY_HEX}) from the first frame to the last, ` +
    "with no floor and no ground under her, and the character remains fully visible from head to feet.",
  "",
  "overall_soundscape:",
  "N/A",
  "",
  "non_diegetic_music:",
  "N/A",
].join("\n");

/* ══════════════════════════════════ 从 object_info 推导控件顺序 ══════════════ */

const headers = { authorization: "Basic " + Buffer.from(AUTH).toString("base64") };

async function fetchNodeSchema(type) {
  const res = await fetch(`${BASE}/object_info/${type}`, { headers });
  if (!res.ok) throw new Error(`拿不到节点 schema: ${type} (${res.status})`);
  const j = await res.json();
  const spec = j[type];
  if (!spec) throw new Error(`object_info 里没有 ${type}`);
  return spec;
}

/**
 * 推导控件的**名字与顺序**。
 *
 * ComfyUI 的约定：required 在前、optional 在后；每项若第一个元素是
 * 基础类型名（INT/FLOAT/STRING/BOOLEAN）或选项数组（COMBO），它就是一个控件。
 * CONNECTING 点（如 MODEL/LATENT）是输入槽，不是控件。
 *
 * ⚠ 下拉框有两种表示，必须都认（这条漏过一次）：
 *   · 老写法：`["euler", "dpmpp_2m", ...]`        → 第一个元素是**选项数组**
 *   · 新写法：`["COMBO", { options: [...] }]`      → 第一个元素是**字符串 "COMBO"**
 * 只判 `Array.isArray(t)` 会把新写法整个漏掉，
 * 结果 `ref_image_size` 这种控件不出现在 widgets_values 里，界面打开后参数错位。
 *
 * `control_after_generate` 例外：seed 类控件在新版前端会多一个这个附属控件，
 * 但它**不在 object_info 里**。所以只有当节点有 seed 控件时才在它后面插一个。
 */
function deriveWidgets(spec) {
  const widgets = [];
  const BASIC = ["INT", "FLOAT", "STRING", "BOOLEAN"];

  for (const section of ["required", "optional"]) {
    const inputs = spec.input?.[section];
    if (!inputs) continue;
    for (const [name, def] of Object.entries(inputs)) {
      const t = def[0];
      const opts = def[1] ?? {};
      const isOptionArray = Array.isArray(t);
      const isComboString = t === "COMBO";
      const isBasic = BASIC.includes(t);
      if (!isOptionArray && !isComboString && !isBasic) continue;  // 连接点

      let options = null;
      if (isOptionArray) options = t;
      else if (isComboString) options = opts.options ?? null;

      widgets.push({
        name,
        type: (isOptionArray || isComboString) ? "COMBO" : t,
        default: opts.default,
        options,
      });

      if (name === "seed" || name === "noise_seed") {
        widgets.push({
          name: "control_after_generate", type: "COMBO",
          default: "fixed", options: ["fixed", "increment", "decrement", "randomize"],
        });
      }
    }
  }
  return widgets;
}

/** 给每个控件填值。值表里没有的就用 schema 默认值。 */
function widgetValues(spec, wanted = {}) {
  const ws = deriveWidgets(spec);
  const values = [];
  const named = {};
  for (const w of ws) {
    let v;
    if (Object.prototype.hasOwnProperty.call(wanted, w.name)) {
      v = wanted[w.name];
    } else if (w.default !== undefined && w.default !== null) {
      v = w.default;
    } else if (w.type === "COMBO") {
      v = w.options?.[0] ?? "";
    } else if (w.type === "BOOLEAN") {
      v = false;
    } else if (w.type === "INT" || w.type === "FLOAT") {
      v = 0;
    } else {
      v = "";
    }
    // 类型兜底：避免"字符串塞进数字槽"这类会导致前端崩掉的错位
    if (w.type === "INT") v = Math.round(Number(v) || 0);
    else if (w.type === "FLOAT") v = Number(v) || 0;
    else if (w.type === "BOOLEAN") v = Boolean(v);
    else v = String(v);
    values.push(v);
    named[w.name] = v;
  }
  return { values, named, widgets: ws };
}

/* ══════════════════════════════════ 画布布局 ══════════════════════════════ */

/**
 * 节点与连线。`wanted` 里的键就是 object_info 里的控件名——
 * 名字错了会在导出一开始就抛错，不会拖到界面里才炸。
 */
const LAYOUT = [
  { id: 1, type: "UNETLoader", pos: [40, 80], size: [340, 82],
    wanted: { unet_name: UNET, weight_dtype: "default" },
    outputs: ["MODEL"] },
  { id: 2, type: "CLIPLoader", pos: [40, 200], size: [340, 106],
    wanted: { clip_name: CLIP, type: "minimax" },
    outputs: ["CLIP"] },
  { id: 3, type: "VAELoader", pos: [40, 350], size: [340, 58],
    wanted: { vae_name: VAE },
    outputs: ["VAE"] },
  { id: 4, type: "VAELoader", pos: [40, 450], size: [340, 58],
    wanted: { vae_name: AUDIO_VAE },
    outputs: ["VAE"] },
  { id: 5, type: "LoadImage", pos: [40, 550], size: [340, 360],
    wanted: { image: REF_IMAGE },
    outputs: ["IMAGE", "MASK"] },
  { id: 6, type: "MiniMaxH3SigmaShift", pos: [420, 80], size: [300, 82],
    wanted: { shift_video: 12, shift_audio: 3 },
    inputs: [{ name: "model", type: "MODEL" }],
    outputs: ["MODEL"] },
  { id: 7, type: "MiniMaxH3ReferenceToVideo", pos: [420, 210], size: [440, 420],
    wanted: {
      prompt: PROMPT, width: 512, height: 512, length: 56, ref_image_size: "match",
    },
    inputs: [
      { name: "clip", type: "CLIP" },
      { name: "vae", type: "VAE" },
      { name: "audio_vae", type: "VAE" },
      { name: "ref_image_0", type: "IMAGE" },
    ],
    outputs: ["CONDITIONING", "LATENT"] },
  { id: 9, type: "KSampler", pos: [900, 80], size: [320, 262],
    wanted: {
      seed: 4242, control_after_generate: "fixed", steps: 16, cfg: 5,
      sampler_name: "euler", scheduler: "simple", denoise: 1,
    },
    inputs: [
      { name: "model", type: "MODEL" },
      { name: "positive", type: "CONDITIONING" },
      { name: "negative", type: "CONDITIONING" },
      { name: "latent_image", type: "LATENT" },
    ],
    outputs: ["LATENT"] },
  { id: 10, type: "VAEDecode", pos: [900, 390], size: [240, 46],
    inputs: [{ name: "samples", type: "LATENT" }, { name: "vae", type: "VAE" }],
    outputs: ["IMAGE"] },
  { id: 11, type: "VHS_VideoCombine", pos: [1180, 80], size: [380, 520],
    wanted: {
      frame_rate: 24, loop_count: 0, filename_prefix: "whale/action",
      format: "video/h264-mp4", pingpong: false, save_output: true,
    },
    inputs: [{ name: "images", type: "IMAGE" }],
    outputs: ["Filenames"] },
];

/** [源节点 id, 源输出槽, 目标节点 id, 目标输入名] */
const LINKS = [
  [1, 0, 6, "model"],
  [6, 0, 9, "model"],
  [2, 0, 7, "clip"],
  [3, 0, 7, "vae"],
  [4, 0, 7, "audio_vae"],
  [5, 0, 7, "ref_image_0"],
  [7, 0, 9, "positive"],
  [7, 0, 9, "negative"],
  [7, 1, 9, "latent_image"],
  [9, 0, 10, "samples"],
  [3, 0, 10, "vae"],
  [10, 0, 11, "images"],
];

/* ══════════════════════════════════ 构建 ══════════════════════════════════ */

async function build() {
  const schemas = {};
  for (const n of LAYOUT) {
    if (!schemas[n.type]) schemas[n.type] = await fetchNodeSchema(n.type);
  }

  const nodes = [];
  const linkList = [];
  let linkId = 1;

  // 每个目标节点的输入槽顺序（界面格式里 inputs 是有序数组）
  const inputOrder = new Map();
  for (const n of LAYOUT) {
    inputOrder.set(n.id, n.inputs ? n.inputs.map((i) => i.name) : []);
  }

  // 先算连线，得到每个输入槽的 link id
  const inputLinks = new Map();   // `${nodeId}:${slot}` → linkId
  const outputLinks = new Map();  // `${nodeId}:${slot}` → [linkId]
  for (const [srcId, srcSlot, dstId, dstName] of LINKS) {
    const slotIdx = inputOrder.get(dstId)?.indexOf(dstName);
    if (slotIdx === undefined || slotIdx < 0) {
      throw new Error(`连线目标输入不存在: #${dstId}.${dstName}`);
    }
    inputLinks.set(`${dstId}:${slotIdx}`, linkId);
    const key = `${srcId}:${srcSlot}`;
    if (!outputLinks.has(key)) outputLinks.set(key, []);
    outputLinks.get(key).push(linkId);
    linkList.push([linkId, srcId, srcSlot, dstId, slotIdx, "*"]);
    linkId++;
  }

  // 连线的 type 用目标输入声明的类型回填
  for (const l of linkList) {
    const dst = LAYOUT.find((n) => n.id === l[3]);
    const t = dst.inputs?.[l[4]]?.type ?? "*";
    l[5] = t;
  }

  for (const n of LAYOUT) {
    const spec = schemas[n.type];
    const { values, named } = widgetValues(spec, n.wanted ?? {});

    const inputs = (n.inputs ?? []).map((inp, i) => ({
      name: inp.name,
      localized_name: inp.name,
      type: inp.type,
      link: inputLinks.get(`${n.id}:${i}`) ?? null,
    }));

    const outputs = (n.outputs ?? []).map((type, i) => ({
      name: type,
      localized_name: type,
      type,
      links: outputLinks.get(`${n.id}:${i}`) ?? null,
    }));

    nodes.push({
      id: n.id,
      type: n.type,
      pos: n.pos,
      size: n.size,
      flags: {},
      order: n.id,
      mode: 0,
      inputs,
      outputs,
      properties: { "Node name for S&R": n.type },
      widgets_values: values,
      widgets_values_named: named,
    });
  }

  return {
    id: randomUUID(),
    revision: 0,
    last_node_id: Math.max(...LAYOUT.map((n) => n.id)),
    last_link_id: linkList.length,
    nodes,
    links: linkList,
    groups: [],
    definitions: { subgraphs: [] },
    config: {},
    extra: { dsh_export: "dsh-whale-room/scripts/export-workflow.mjs" },
    version: 0.4,
  };
}

function buildApi() {
  return {
    "1": { class_type: "UNETLoader", inputs: { unet_name: UNET, weight_dtype: "default" } },
    "2": { class_type: "CLIPLoader", inputs: { clip_name: CLIP, type: "minimax" } },
    "3": { class_type: "VAELoader", inputs: { vae_name: VAE } },
    "4": { class_type: "VAELoader", inputs: { vae_name: AUDIO_VAE } },
    "5": { class_type: "LoadImage", inputs: { image: REF_IMAGE, upload: "image" } },
    "6": {
      class_type: "MiniMaxH3SigmaShift",
      inputs: { model: ["1", 0], shift_video: 12, shift_audio: 3 },
    },
    "7": {
      class_type: "MiniMaxH3ReferenceToVideo",
      inputs: {
        clip: ["2", 0], prompt: PROMPT, width: 512, height: 512, length: 56,
        ref_image_size: "match", vae: ["3", 0], audio_vae: ["4", 0],
        ref_images: { ref_image_0: ["5", 0] },
      },
    },
    "9": {
      class_type: "KSampler",
      inputs: {
        model: ["6", 0], seed: 4242, steps: 16, cfg: 5,
        sampler_name: "euler", scheduler: "simple",
        positive: ["7", 0], negative: ["7", 0],
        latent_image: ["7", 1], denoise: 1,
      },
    },
    "10": { class_type: "VAEDecode", inputs: { samples: ["9", 0], vae: ["3", 0] } },
    "11": {
      class_type: "VHS_VideoCombine",
      inputs: {
        images: ["10", 0], frame_rate: 24, loop_count: 0,
        filename_prefix: "whale/action", format: "video/h264-mp4",
        pingpong: false, save_output: true,
      },
    },
  };
}

/* ══════════════════════════════════ 主流程 ══════════════════════════════ */

mkdirSync(OUT, { recursive: true });

const ui = await build();
const api = buildApi();

const uiPath = join(OUT, "大肥鱼-H3-动作生成.json");
const apiPath = join(OUT, "大肥鱼-H3-动作生成.api.json");
writeFileSync(uiPath, JSON.stringify(ui, null, 2), "utf8");
writeFileSync(apiPath, JSON.stringify(api, null, 2), "utf8");

console.log("已导出:");
console.log("  界面格式 " + uiPath);
console.log("  API 格式 " + apiPath);
console.log(`  节点 ${ui.nodes.length} 个，连线 ${ui.links.length} 条`);
console.log("\n控件顺序（自动推导，与 schema 一致）:");
for (const n of ui.nodes) {
  const names = Object.keys(n.widgets_values_named ?? {});
  if (names.length) console.log(`  ${n.type.padEnd(30)} ${names.join(" → ")}`);
}

if (process.argv.includes("--install")) {
  if (!existsSync(COMFY_WF_DIR)) {
    console.log("\n⚠ workflows 目录不存在: " + COMFY_WF_DIR);
  } else {
    const dst = join(COMFY_WF_DIR, "大肥鱼-H3-动作生成.json");
    copyFileSync(uiPath, dst);
    console.log("\n✓ 已安装到 ComfyUI: " + dst);
    console.log("  刷新 ComfyUI 网页 → 左侧「工作流」即可看到");
  }
}
