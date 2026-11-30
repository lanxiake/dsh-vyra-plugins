// 测速：同一动作、不同加速方案，比较耗时与画质代理指标。
//
// 为什么需要这个：100 条素材，480s/条 = 13 小时。加速度不是"优化项"，
// 它决定这件事能不能做完。
//
// 代理指标（没有视觉模型可用，只能量数字）：
//   laplacian  —— 边缘锐度，退化/糊了会明显掉
//   bgKeyable  —— 四角离洋红有多近，决定色键能不能抠干净
//   fgRatio    —— 角色占画面比例，身形是否稳定
import { mkdirSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";

const BASE = "http://127.0.0.1:8188";
const AUTH = process.env.COMFYUI_AUTH ?? "admin:VY2FNlrV8eoRDXd5u6";
const headers = {
  authorization: "Basic " + Buffer.from(AUTH).toString("base64"),
  "content-type": "application/json",
};

const UNET = "minimax_h3_ref2va_pruned_w4a8_mixed.safetensors";
const CLIP = "qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors";
const VAE = "minimax_h3_video_vae_fp16.safetensors";
const AUDIO_VAE = "minimax_h3_audio_vae_fp32.safetensors";

const LORAS = {
  none: null,
  turbo: { name: "minimax_h3_turbo_v4_step600_ema.safetensors", strength: 1.0 },
  acc8: { name: "MiniMax-H3-FL2VA-Acc-8Step_pruned_comfy.safetensors", strength: 1.0 },
  pdmd4: { name: "minimax_h3_pdmd_4step_lora_avg_rank_57_bf16.safetensors", strength: 1.0 },
};

const PROMPT = `subject_definitions:
<Subject 1> is the chibi anime whale girl in the reference image.

summary:
[reference generation] The target video shows <Subject 1> waving once. The camera is locked off and the background does not change.

retention_analysis:
<Subject 1> (appears in [Shot 1]): fully_preserved - identity and costume details retained exactly as in the reference image.

detailed_description:
The target video is a clean 2D anime illustration with soft cel shading, crisp line art and vivid saturated colors.

[Shot 1] <Subject 1> raises her right hand and waves once with a smile. The camera is completely static at eye level in a medium full shot. The background stays pure white throughout and the character remains fully visible from head to feet.

overall_soundscape:
N/A

non_diegetic_music:
N/A`;

function graph({ image, lora, steps, seed, prefix }) {
  const nodes = {
    "1": { class_type: "UNETLoader", inputs: { unet_name: UNET, weight_dtype: "default" } },
    "2": { class_type: "CLIPLoader", inputs: { clip_name: CLIP, type: "minimax" } },
    "3": { class_type: "VAELoader", inputs: { vae_name: VAE } },
    "4": { class_type: "VAELoader", inputs: { vae_name: AUDIO_VAE } },
    "5": { class_type: "LoadImage", inputs: { image, upload: "image" } },
    "7": {
      class_type: "MiniMaxH3ReferenceToVideo",
      inputs: {
        clip: ["2", 0], prompt: PROMPT, width: 512, height: 512, length: 48,
        ref_image_size: "match", vae: ["3", 0], audio_vae: ["4", 0],
        ref_images: { ref_image_0: ["5", 0] },
      },
    },
    "8": { class_type: "EmptyMiniMaxH3LatentAV", inputs: { width: 512, height: 512, length: 48 } },
    "10": { class_type: "VAEDecode", inputs: { samples: ["9", 0], vae: ["3", 0] } },
    "11": {
      class_type: "VHS_VideoCombine",
      inputs: {
        images: ["10", 0], frame_rate: 24, loop_count: 0, filename_prefix: prefix,
        format: "video/h264-mp4", pingpong: false, save_output: true,
      },
    },
  };
  let modelSrc = ["1", 0];
  if (lora) {
    nodes["12"] = {
      class_type: "LoraLoaderModelOnly",
      inputs: { model: ["1", 0], lora_name: lora.name, strength_model: lora.strength },
    };
    modelSrc = ["12", 0];
  }
  nodes["6"] = {
    class_type: "MiniMaxH3SigmaShift",
    inputs: { model: modelSrc, shift_video: 12, shift_audio: 3 },
  };
  nodes["9"] = {
    class_type: "KSampler",
    inputs: {
      model: ["6", 0], seed, steps, cfg: 5,
      sampler_name: "euler", scheduler: "simple",
      positive: ["7", 0], negative: ["7", 0],
      latent_image: ["7", 1], denoise: 1,
    },
  };
  return nodes;
}

async function upload(file, name) {
  const { readFileSync } = await import("node:fs");
  const form = new FormData();
  form.append("image", new Blob([readFileSync(file)]), name);
  form.append("overwrite", "true");
  const res = await fetch(`${BASE}/upload/image`, {
    method: "POST", headers: { authorization: headers.authorization }, body: form,
  });
  return (await res.json()).name;
}

async function wait(promptId, outFile, timeoutMs = 1_500_000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const entry = (await (await fetch(`${BASE}/history/${promptId}`, { headers })).json())[promptId];
    if (entry) {
      if (entry.status?.status_str === "error") {
        throw new Error(JSON.stringify(entry.status).slice(0, 1200));
      }
      for (const node of Object.values(entry.outputs ?? {})) {
        for (const f of [...(node.gifs ?? []), ...(node.videos ?? []), ...(node.images ?? [])]) {
          const n = f.filename ?? f;
          if (!/\.(mp4|webm)$/i.test(n)) continue;
          const url = `${BASE}/view?filename=${encodeURIComponent(n)}&subfolder=${encodeURIComponent(f.subfolder ?? "")}&type=${f.type ?? "output"}`;
          const r = await fetch(url, { headers });
          if (!r.ok) continue;
          writeFileSync(outFile, Buffer.from(await r.arrayBuffer()));
          return Math.round((Date.now() - t0) / 1000);
        }
      }
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error("timeout");
}

const WORK = process.env.BENCH_DIR ?? "E:/my-project/dsh-vyra-plugins/plugins/dsh-whale-room/.bench/h3";
mkdirSync(WORK, { recursive: true });
const REF = "E:/my-project/dsh-vyra-plugins/plugins/dsh-whale-room/.refs/C04.jpg";

const uploaded = await upload(REF, "bench_C04.jpg");
console.log("[bench] ref uploaded:", uploaded);

const plan = process.argv.slice(2).length
  ? JSON.parse(process.argv[2])
  : [
      { tag: "base16", lora: "none", steps: 16 },
      { tag: "turbo8", lora: "turbo", steps: 8 },
      { tag: "acc8", lora: "acc8", steps: 8 },
      { tag: "pdmd4", lora: "pdmd4", steps: 4 },
    ];

const results = [];
for (const p of plan) {
  const out = join(WORK, `${p.tag}.mp4`);
  rmSync(out, { force: true });
  const seed = 8888;
  const g = graph({ image: uploaded, lora: LORAS[p.lora], steps: p.steps, seed, prefix: `bench/${p.tag}` });
  const res = await fetch(`${BASE}/prompt`, {
    method: "POST", headers, body: JSON.stringify({ prompt: g }),
  });
  const j = await res.json();
  if (!j.prompt_id) {
    console.log(`[bench] ${p.tag} 提交失败`, JSON.stringify(j).slice(0, 600));
    results.push({ tag: p.tag, error: "submit failed" });
    continue;
  }
  try {
    const secs = await wait(j.prompt_id, out);
    console.log(`[bench] ${p.tag}: ${secs}s`);
    results.push({ tag: p.tag, secs, out, steps: p.steps });
  } catch (e) {
    console.log(`[bench] ${p.tag} 失败: ${e.message}`);
    results.push({ tag: p.tag, error: e.message });
  }
}

writeFileSync(join(WORK, "bench-plan.json"), JSON.stringify(results, null, 2));
console.log(JSON.stringify(results, null, 2));
