// 立绘 → 动作视频：调用 ComfyUI 的 MiniMax H3（Ref2VA，参考图生视频）。
//
// 为什么换掉 HunyuanVideo 1.5：那张立绘是纯白底 + 高对比线稿，
// I2V 会把白背景当内容去"生成"，从第 2 帧起就崩成彩色噪点。
// H3 的 Ref2VA 走的是**参考图**路线——图不当作首帧，而是当作"这个人长什么样"的
// 约束条件，背景和构图由 prompt 重新描述。对 2D 立绘来说这条路稳得多。
//
// 用法：
//   node scripts/gen-video-h3.mjs <参考图.png> <输出.mp4> --prompt "..." \
//     [--length 124] [--width 1024] [--height 576] [--steps 20] [--seed N]
//
// 参考图的写法见 .claude/skills/h3-prompt-writing/references/ref-en.txt：
//   subject_definitions / summary / retention_analysis / detailed_description /
//   overall_soundscape / non_diegetic_music
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { basename, dirname } from "node:path";

const BASE = "http://127.0.0.1:8188";
const AUTH = process.env.COMFYUI_AUTH;
const headers = {
  authorization: "Basic " + Buffer.from(AUTH ?? "").toString("base64"),
  "content-type": "application/json",
};

const UNET = "minimax_h3_ref2va_pruned_w4a8_mixed.safetensors";
const CLIP = "qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors";
const VAE = "minimax_h3_video_vae_fp16.safetensors";
const AUDIO_VAE = "minimax_h3_audio_vae_fp32.safetensors";

async function upload(file) {
  const form = new FormData();
  form.append("image", new Blob([readFileSync(file)]), basename(file));
  form.append("overwrite", "true");
  const res = await fetch(`${BASE}/upload/image`, {
    method: "POST",
    headers: { authorization: headers.authorization },
    body: form,
  });
  const json = await res.json();
  if (!json.name) throw new Error("上传失败: " + JSON.stringify(json));
  return json.name;
}

/**
 * 自动补全 prompt 的六个段落。
 *
 * H3 的 Ref2VA 期望结构化描述，但每次手写六段很啰嗦。
 * 这里只要求调用方给一句"动作描述"，其余段落按模板生成——
 * 对我们的用途（同一个角色、同一间房、只做待机动作）完全够用。
 */
/**
 * 角色特征描述：**逐项抄原画**，越具体越好。
 *
 * 教训：只写 "deep-blue hair" 时，H3 会按自己的审美画成灰蓝色；
 * 写 "royal blue #2f52c8" 好一些但仍不够。关键是**把每个部件都点到**——
 * 呆毛、鳍状耳、围裙上的小鲸鱼、鞋面的金蝴蝶结……模型看到细节才会跟着画，
 * 否则它会用通用的"女仆装"模板补全，结果就是"像但不是她"。
 */
const CHARACTER = [
  // 比例
  //
  // ⚠ 这一段是「胖矮感」的唯一来源，改之前先看实测数据。
  //
  // profile-silhouette.py 量了分段轮廓（每段最大宽度 / 内容框宽度），
  // 参考图 C04 与生成素材的差值是：
  //
  //   高度段   0.38   0.71   0.79   0.88   0.96
  //   参考     0.81   1.00   0.94   0.80   0.51
  //   idle     0.64   0.88   0.81   0.57   0.21
  //   差值    -0.18  -0.12  -0.13  -0.23  -0.30
  //
  // **全程偏窄，越往下差得越多**——生成的裙子收得太快、腿太细，
  // 所以看着"瘦高"，而原图是"裙摆撑开、下面还是宽的"圆润轮廓。
  //
  // 光写 "small plump body" 和 "flared skirt" 不够（原稿就有这两句，仍然偏窄）。
  // 必须把**轮廓的形状**写清楚：从肩到裙摆一直保持宽度，最宽处在裙摆中部，
  // 而不是收成一个三角形。
  "chibi anime style, about three heads tall, large round head, small plump body,",
  "the head, the fluffy long hair and the flared skirt together form a soft, full silhouette",
  // 裙摆：这条是"胖矮"的关键，措辞要具体到形状
  "the skirt keeps a wide, round bell shape all the way down and does not taper into a narrow cone:",
  "its widest point is around the middle of the skirt, and the hem is still wide and full when it ends,",
  "with the layered white lace frills spreading outward all around the bottom edge;",
  "her legs below the skirt are short and slightly plump, and the feet are small",
  // 头发
  "deep sea-blue hair as the main color, graduating from dark blue at the roots to bright sea-blue",
  "and pale cyan-blue at the tips; layered diagonal bangs across the forehead, several short strands",
  "curling inward against the round face; a single curved ahoge sticking up from the crown;",
  "the back hair is thick and very long, falling from both sides of the shoulders, the ends",
  "spreading into slightly curling wavy strands",
  // 脸
  "round cheeks, eyes taking up a large proportion of the face, dark blue outer ring around a",
  "bright blue iris, pupils with white and pale-blue highlights of different sizes; tiny nose,",
  "faint pink blush on both cheeks, small delicate mouth",
  // 头部饰物
  "an arched white lace maid headband with layered frills, a bright blue small ribbon bow on each side;",
  "a pair of whale-fin-like ears spreading out at the sides of the head, deep sea-blue outside",
  "with white wavy frilled inner edges",
  // 尾巴
  "a thick deep-blue whale tail curving up from behind the waist, ending in two rounded tail fins,",
  "lighter underneath with a hint of blue-purple",
  // 服装
  "a navy and white maid dress: inner white high-collar blouse with fine vertical pleats and dark buttons,",
  "a deep-blue bow at the collar holding an oval blue gemstone in a gold setting;",
  "the outer navy short jacket is gathered at the waist, puffed sleeves with white lace at the cuffs;",
  "a wide white apron at the front with dense ruffled edging and a small blue whale with water-splash",
  "motif printed in the center; the navy skirt flares outward with multiple layers of white lace beneath;",
  "the skirt and cuffs are decorated with tiny gold cross-stars, stitching and pale-gold ribbon bows;",
  "white lace ankle socks and round-toed navy Mary Jane shoes, each with a small pale-gold ribbon bow",
  // 配色
  "the overall palette is built around deep sea-blue, cobalt blue, pale sea-blue and white,",
  "with a small amount of gold ornament for the details",
].join(" ");

/**
 * 底色（色键）。
 *
 * ## 为什么不用白色
 *
 * 角色是深蓝 + 白（围裙、蕾丝、袜子）+ 金。白底和白衣服**是同一个颜色**，
 * 逐像素判断永远分不开：要么把衣服挖穿，要么把背景留一圈白毛。
 * 分割模型也只能靠语义猜，边缘必然带白边。
 *
 * ## 为什么是绿色，怎么选的
 *
 * 不是拍脑袋。`scripts/pick-keycolor.py` 从 15 张参考图里采了 60 万个角色像素，
 * 对每个候选色算「角色最接近的颜色离它多远」：
 *
 *     候选        最小RGB距   最小色相差
 *     green       200.2      20.0°     ← 最远，选它
 *     magenta     178.3       0.0°
 *     lime        163.2       0.1°
 *     chartreuse  157.0       4.0°
 *     cyan         99.1       5.5°     ← 青蓝裙摆会漏
 *     blue        130.3       0.0°
 *
 * 绿色离角色最近的像素有 200 的距离（安全线 150），是唯一有明显余量的。
 * 洋红虽然是常用的键色，但这套配色里裙摆的蓝紫离它只有 178，且色相差为 0。
 *
 * ## 措辞要点
 *
 * 必须写成**颜色名 + hex**（`green (#00FF00)`）。只给 hex 是弱信号，
 * 模型会按自己的审美画一片"差不多绿"的底，四角漂移几十个色阶，
 * 抠图容差一放宽就穿过描边漏进角色内部。
 */
const KEY_RGB = [0, 255, 0];
const KEY_HEX = "#00FF00";
const KEY_NAME = "pure chroma-key green";

function buildPrompt({ action, shot }) {
  return [
    "subject_definitions:",
    `<Subject 1> is the chibi anime whale girl in the reference image. She has ${CHARACTER}.`,
    "",
    "summary:",
    `[reference generation] The target video shows <Subject 1> ${action}. ` +
      `The camera is locked off and the background does not change.`,
    "",
    "retention_analysis:",
    `<Subject 1> (appears in [Shot 1]): fully_preserved - the girl's identity and every costume detail are ` +
      `retained exactly as in the reference image: the three-heads-tall chibi proportions, the deep sea-blue ` +
      `to pale cyan hair gradient, the layered bangs and the curved ahoge, the whale-fin ears, the arched ` +
      `white lace headband with the two bright blue bows, the navy maid dress with puffed sleeves, the wide ` +
      `white apron with the small blue whale motif, the multi-layer white lace skirt hem, the gold cross-star ` +
      `ornaments, the white lace ankle socks and the round-toed navy Mary Jane shoes with gold bows, and the ` +
      `thick deep-blue whale tail. The hair must stay saturated sea-blue and must not shift toward grey, ` +
      `purple or black. The face must keep the same eye shape, eye color and blush as the reference. ` +
      `Do not redesign the outfit, do not simplify the lace, do not change the color palette.`,
    "",
    "detailed_description:",
    `The target video is a clean 2D anime illustration with soft cel shading, crisp line art and vivid ` +
      `saturated colors, matching the reference art exactly. It must not look like 3D or real-life footage. ` +
      `The background is a completely flat, uniform ${KEY_NAME} (${KEY_HEX}) filling the whole frame behind ` +
      `her, top to bottom and edge to edge, with no gradient, no vignette, no shadow on it and no props. ` +
      `The green must stay exactly ${KEY_HEX} in every corner of the frame for the entire shot. ` +
      `There is no floor and no ground in the frame at all: the green reaches the very bottom edge ` +
      `behind her feet, so there is no white ground, no reflective surface, no light pool and no ` +
      `bright highlight anywhere below her. ` +
      `No particle effects, no glowing dots, no sparkles and no light streaks are painted into the background.`,
    `[Shot 1] ${shot}`,
    "",
    "overall_soundscape:",
    "N/A",
    "",
    "non_diegetic_music:",
    "N/A",
  ].join("\n");
}

function buildGraph({ images, prompt, width, height, length, steps, seed, prefix, fps }) {
  // 多参考图：ref_images 是 COMFY_AUTOGROW_V3，键名必须是 ref_image_N
  const refImages = {};
  const loadNodes = {};
  images.forEach((name, i) => {
    const id = String(5 + i);
    loadNodes[id] = { class_type: "LoadImage", inputs: { image: name, upload: "image" } };
    refImages[`ref_image_${i}`] = [id, 0];
  });

  return {
    ...loadNodes,
    "1": { class_type: "UNETLoader", inputs: { unet_name: UNET, weight_dtype: "default" } },
    "2": { class_type: "CLIPLoader", inputs: { clip_name: CLIP, type: "minimax" } },
    "3": { class_type: "VAELoader", inputs: { vae_name: VAE } },
    "4": { class_type: "VAELoader", inputs: { vae_name: AUDIO_VAE } },

    // 模型自带的 sigma 偏移（视频 12 / 音频 3），官方默认值
    "6": {
      class_type: "MiniMaxH3SigmaShift",
      inputs: { model: ["1", 0], shift_video: 12, shift_audio: 3 },
    },

    // 参考图 → 条件 + 空 latent
    "7": {
      class_type: "MiniMaxH3ReferenceToVideo",
      inputs: {
        clip: ["2", 0],
        prompt,
        width, height, length,
        ref_image_size: "max",
        vae: ["3", 0],
        audio_vae: ["4", 0],
        ref_images: refImages,
      },
    },

    // 参考图已经给出 latent，但仍需要一个噪声源；用空 latent 当底
    "8": {
      class_type: "EmptyMiniMaxH3LatentAV",
      inputs: { width, height, length },
    },

    "9": {
      class_type: "KSampler",
      inputs: {
        model: ["6", 0],
        seed, steps, cfg: 5,
        sampler_name: "euler", scheduler: "simple",
        positive: ["7", 0],
        negative: ["7", 0],
        latent_image: ["7", 1],
        denoise: 1,
      },
    },

    "10": { class_type: "VAEDecode", inputs: { samples: ["9", 0], vae: ["3", 0] } },

    "11": {
      class_type: "VHS_VideoCombine",
      inputs: {
        images: ["10", 0],
        frame_rate: fps,
        loop_count: 0,
        filename_prefix: prefix,
        format: "video/h264-mp4",
        pingpong: false,
        save_output: true,
      },
    },
  };
}

async function waitAndDownload(promptId, outFile, timeoutMs = 3_600_000) {
  const started = Date.now();
  let lastLog = 0;
  while (Date.now() - started < timeoutMs) {
    const res = await fetch(`${BASE}/history/${promptId}`, { headers });
    const json = await res.json();
    const entry = json[promptId];
    if (entry) {
      if (entry.status?.status_str === "error") {
        throw new Error("生成失败: " + JSON.stringify(entry.status).slice(0, 3000));
      }
      for (const node of Object.values(entry.outputs ?? {})) {
        for (const f of [...(node.gifs ?? []), ...(node.videos ?? []), ...(node.images ?? [])]) {
          const name = f.filename ?? f;
          if (!/\.(mp4|webm|webp|gif)$/i.test(name)) continue;
          const url = `${BASE}/view?filename=${encodeURIComponent(name)}&subfolder=${encodeURIComponent(f.subfolder ?? "")}&type=${f.type ?? "output"}`;
          const r = await fetch(url, { headers });
          if (!r.ok) continue;
          const buf = Buffer.from(await r.arrayBuffer());
          mkdirSync(dirname(outFile), { recursive: true });
          writeFileSync(outFile, buf);
          return { file: outFile, bytes: buf.length, seconds: Math.round((Date.now() - started) / 1000) };
        }
      }
    }
    const now = Date.now();
    if (now - lastLog > 8000) {
      lastLog = now;
      try {
        const q = await (await fetch(`${BASE}/queue`, { headers })).json();
        console.error(
          `[h3] 等待中… running=${(q.queue_running ?? []).length} ` +
          `pending=${(q.queue_pending ?? []).length} elapsed=${Math.round((now - started) / 1000)}s`,
        );
      } catch { /* 查询失败不影响主流程 */ }
    }
    await new Promise((r) => setTimeout(r, 2500));
  }
  throw new Error("等待超时");
}

export async function generateVideoH3(imageFiles, outFile, opts = {}) {
  const {
    action = "breathes gently, blinks, and sways very slightly",
    expression = "",
    width = 512, height = 512,
    length = 48, steps = 16, seed = 8888,
    prefix = "whale/h3", fps = 24,
    /**
     * 构图：这个人会不会往画面顶部冲。
     *
     * 实测跑、跳、欢呼、伸懒腰这类动作，H3 会让角色**整个人升起来**，
     * 头顶直接顶到画框（run 实测头顶边距 0px）。头顶出框 = 像素已经丢了，
     * 后期缩放救不回来，只能从生成侧解决。
     *
     * 'low' 的措辞不是"缩小"，而是**把角色摆在画面下部、上面留空**——
     * 尺寸不变，只是让出上升空间。
     */
    placement = "normal",
    /** 直接替换构图句（A/B 实验用，正常生产不要传）。 */
    framingOverride = null,
  } = opts;

  // 兼容单个字符串
  const files = Array.isArray(imageFiles) ? imageFiles : [imageFiles];
  if (!files.length) throw new Error("至少需要一张参考图");
  if (files.length > 6) throw new Error("参考图最多 6 张");

  /**
   * 构图。
   *
   * 实测结论（别退回旧写法）：
   *
   * ① **参考图的留白传不过去**。原始立绘占 97~100% 画幅，加边压到 78% 后
   *    重新生成，输出仍然满框（run 顶边距 0px）。说明这条 Ref2VA 路径把角色
   *    **归一化到画框**，忽略参考图四周的留白。所以「给参考图加边」这条路
   *    对构图无效，只在需要统一角色大小时才有意义。
   *
   * ② **不能写"脚贴着画面底边"**。`placement: low` 最初的措辞是
   *    "her feet stay near the bottom edge"，结果模型把角色**拉满整个画框**
   *    好让脚真的贴到底边（实测顶边距 0、底边距 3）。它不是"摆低"，是"放大"。
   *
   * ③ **有效的措辞是「站在画面中间，头顶上方留出空的天」**——
   *    不指定边距、只说"上方有空间"，模型就会自己把角色画小。
   *    实测同一动作、同一 seed 基线：顶边距 11px、底边距 18px、占用 91%。
   *
   * 所以 `placement: low` 只表达"上方留空"，绝不再提"贴底边"。
   */
  const framing = framingOverride !== null
    ? framingOverride
    : placement === "low"
      ? `She occupies the middle of the frame with a wide margin all around her, ` +
        `and there is clear empty background space above her head. ` +
        `Her whole body stays the same size for the entire shot and never fills the frame.`
      : "";

  const shot =
    `<Subject 1>, the chibi anime whale girl, ${action}. ` +
    (expression ? `Her facial expression: ${expression} ` : "") +
    `Her long sea-blue hair moves softly with the motion, the white lace of her apron and headband ` +
    `stays in place. ` +
    `The camera is completely static at eye level in a medium full shot. ` +
    (framing ? framing + " " : "") +
    `The background stays flat ${KEY_NAME} (${KEY_HEX}) from the first frame to the last, with no floor ` +
    `and no ground under her, and the character remains fully visible from head to feet against it.`;

  const prompt = buildPrompt({ action, shot });
  const images = [];
  for (const f of files) images.push(await upload(f));
  const graph = buildGraph({ images, prompt, width, height, length, steps, seed, prefix, fps });

  const res = await fetch(`${BASE}/prompt`, {
    method: "POST", headers, body: JSON.stringify({ prompt: graph }),
  });
  const j = await res.json();
  if (j.node_errors && Object.keys(j.node_errors).length) {
    throw new Error("节点错误: " + JSON.stringify(j.node_errors).slice(0, 3000));
  }
  if (!j.prompt_id) throw new Error("提交失败: " + JSON.stringify(j).slice(0, 900));
  return waitAndDownload(j.prompt_id, outFile);
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("/scripts/gen-video-h3.mjs")) {
  const argv = process.argv.slice(2);
  // 用法：node gen-video-h3.mjs <输出.mp4> --ref a.png [--ref b.png] [--action ...] ...
  const out = argv.find((a) => /\.mp4$/i.test(a));
  const refs = [];
  for (let i = 0; i < argv.length; i++) if (argv[i] === "--ref") refs.push(argv[i + 1]);
  if (!out || !refs.length) {
    console.error(
      "用法: node scripts/gen-video-h3.mjs <输出.mp4> --ref <参考图> [--ref <参考图2>] " +
      "[--action '...'] [--expression '...'] [--length 48] [--width 512] [--height 512]",
    );
    process.exit(1);
  }
  const str = (flag, dflt) => {
    const i = argv.indexOf(flag);
    return i === -1 ? dflt : argv[i + 1];
  };
  const num = (flag, dflt) => {
    const i = argv.indexOf(flag);
    return i === -1 ? dflt : Number(argv[i + 1]);
  };
  const r = await generateVideoH3(refs, out, {
    action: str("--action", undefined),
    expression: str("--expression", ""),
    width: num("--width", 512),
    height: num("--height", 512),
    length: num("--length", 48),
    steps: num("--steps", 16),
    seed: num("--seed", 8888),
    fps: num("--fps", 24),
    placement: str("--placement", "normal"),
  });
  console.log(JSON.stringify(r));
}
