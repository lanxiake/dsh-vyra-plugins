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
  "chibi anime style, about three heads tall, large round head, small plump body,",
  "the head, the fluffy long hair and the flared skirt together form a soft, full silhouette",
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

function buildPrompt({ action, shot }) {
  return [
    "subject_definitions:",
    `<Subject 1> is the chibi anime whale girl in the reference image. She has ${CHARACTER}.`,
    "",
    "summary:",
    `[reference generation] The target video shows <Subject 1> standing in place and ${action}. ` +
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
      `saturated colors, matching the reference art exactly. It must not look like 3D or real-life footage.`,
    `[Shot 1] ${shot}`,
    "",
    "overall_soundscape:",
    "N/A",
    "",
    "non_diegetic_music:",
    "N/A",
  ].join("\n");
}

function buildGraph({ image, prompt, width, height, length, steps, seed, prefix, fps }) {
  return {
    "1": { class_type: "UNETLoader", inputs: { unet_name: UNET, weight_dtype: "default" } },
    "2": { class_type: "CLIPLoader", inputs: { clip_name: CLIP, type: "minimax" } },
    "3": { class_type: "VAELoader", inputs: { vae_name: VAE } },
    "4": { class_type: "VAELoader", inputs: { vae_name: AUDIO_VAE } },
    "5": { class_type: "LoadImage", inputs: { image, upload: "image" } },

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
        ref_images: { ref_image_0: ["5", 0] },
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

export async function generateVideoH3(imageFile, outFile, opts = {}) {
  const {
    action = "breathes gently, blinks, and sways very slightly",
    subject = "a chibi anime whale girl in a navy maid dress",
    width = 1024, height = 576,
    length = 124, steps = 20, seed = 8888,
    prefix = "whale/h3", fps = 24,
  } = opts;

  const shot =
    `<Subject 1>, the chibi anime whale girl, stands centered against a plain flat white background ` +
    `with no props, no shadows on the wall, and no other characters. She ${action}. ` +
    `Her long royal-blue hair moves softly with the motion, the white lace of her apron and headband ` +
    `stays in place, and her expression shifts subtly. ` +
    `The camera is completely static at eye level in a medium full shot. ` +
    `The background stays pure white throughout and the character remains fully visible from head to feet.`;

  const prompt = buildPrompt({ action, shot });
  const image = await upload(imageFile);
  const graph = buildGraph({ image, prompt, width, height, length, steps, seed, prefix, fps });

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
  const [input, out] = argv;
  if (!input || !out) {
    console.error("用法: node scripts/gen-video-h3.mjs <参考图.png> <输出.mp4> [--action '...'] [--length 124] [--width 1024] [--height 576] [--steps 20] [--seed 8888]");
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
  const r = await generateVideoH3(input, out, {
    action: str("--action", undefined),
    subject: str("--subject", undefined),
    width: num("--width", 1024),
    height: num("--height", 576),
    length: num("--length", 124),
    steps: num("--steps", 20),
    seed: num("--seed", 8888),
    fps: num("--fps", 24),
  });
  console.log(JSON.stringify(r));
}