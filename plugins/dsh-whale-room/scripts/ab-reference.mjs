/**
 * 参考图预处理方式 A/B —— 验证"胖瘦"是不是参考图缩放/裁剪造成的。
 *
 * ## 起因
 *
 * 用户指出"应该不是提示词的原因，更多可能是图片比例和裁剪问题"。
 * 实测支持这个判断：
 *
 *   · 改提示词（加"裙摆保持宽大圆润"）后，下半段轮廓差值**反而更差**
 *     （−0.45 → −0.56），说明提示词不是主导因素
 *   · 参考图 C04 的角色原始占 874×1001 像素，画布 1024×1024
 *   · `ref_image_size=match` 会「按生成的像素区域缩放，只缩小不放大」，
 *     512×512 生成 → 参考角色被压到约 437×500
 *   · 而我之前为了"留动作空间"给参考图加边（角色压到 77.9%），
 *     再叠加这次缩放 → 只剩 349×399，**等于原图 40% 的细节**
 *
 * 细节丢失会直接影响模型对"轮廓"的判断：裙摆的多层蕾丝、褶皱
 * 在 349px 高度上根本分辨不出来，模型只能凭先验画一个"大概的裙子"，
 * 于是收窄、变简单。这解释了为什么轮廓全程偏窄且越往下越窄。
 *
 * ## 四个方案
 *
 *   A orig512    原始参考图（角色占 97.8%），512 生成 —— 最少损失
 *   B orig768    原始参考图，768 生成 —— 保留更多细节
 *   C pad512     加边参考图，512 生成 —— 当前做法（对照组）
 *   D pad768     加边参考图，768 生成
 *
 * ## 判据
 *
 * 用 profile-silhouette.py 的分段轮廓，与**原始参考图**逐段比。
 * 差值越接近 0，说明轮廓还原得越好。
 *
 * 用法：
 *   node scripts/ab-reference.mjs
 *   node scripts/ab-reference.mjs '[{"tag":"orig768","ref":"orig","size":768}]'
 */
import { mkdirSync, writeFileSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const BASE = "http://127.0.0.1:8188";
const AUTH = process.env.COMFYUI_AUTH ?? "admin:VY2FNlrV8eoRDXd5u6";
const headers = {
  authorization: "Basic " + Buffer.from(AUTH).toString("base64"),
  "content-type": "application/json",
};

const PLUGIN = join(dirname(fileURLToPath(import.meta.url)), "..");
const WORK = join(PLUGIN, ".bench", "ab-ref");

const UNET = "minimax_h3_ref2va_pruned_w4a8_mixed.safetensors";
const CLIP = "qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors";
const VAE = "minimax_h3_video_vae_fp16.safetensors";
const AUDIO_VAE = "minimax_h3_audio_vae_fp32.safetensors";

const ACTION =
  "raises her right hand and waves cheerfully three times with a bright smile, " +
  "head tilting slightly, the whale tail swinging happily, then her hand comes back down";

const CHARACTER =
  "chibi anime whale girl, about three heads tall with a large round head and a small plump body, " +
  "deep sea-blue to pale cyan gradient hair with layered bangs and a curved ahoge, " +
  "whale-fin ears, an arched white lace headband with two blue bows, " +
  "a navy maid dress with puffed sleeves, a wide white apron with a small blue whale motif, " +
  "a multi-layer white lace skirt hem, gold cross-star ornaments, white lace ankle socks, " +
  "round-toed navy Mary Jane shoes with gold bows, and a thick deep-blue whale tail";

function buildPrompt() {
  const K = "pure chroma-key green", H = "#00FF00";
  return [
    "subject_definitions:",
    `<Subject 1> is the chibi anime whale girl in the reference image. She has ${CHARACTER}.`,
    "",
    "summary:",
    `[reference generation] The target video shows <Subject 1> ${ACTION}. The camera is locked off.`,
    "",
    "retention_analysis:",
    "<Subject 1> (appears in [Shot 1]): fully_preserved - identity and every costume detail retained " +
      "exactly as in the reference image, including the exact body proportions, the exact size of the " +
      "head relative to the body, and the exact width of the skirt.",
    "",
    "detailed_description:",
    "The target video is a clean 2D anime illustration with soft cel shading, crisp line art and vivid " +
      "saturated colors, matching the reference art exactly.",
    `The background is a completely flat, uniform ${K} (${H}) filling the whole frame behind her, ` +
      "with no gradient, no vignette, no shadow, no props, no floor and no ground.",
    `[Shot 1] <Subject 1>, the chibi anime whale girl, ${ACTION}. ` +
      "The camera is completely static at eye level in a medium full shot. " +
      "She occupies the middle of the frame with margin around her and stays the same size throughout. " +
      `The background stays flat ${K} (${H}) throughout.`,
    "",
    "overall_soundscape:",
    "N/A",
    "",
    "non_diegetic_music:",
    "N/A",
  ].join("\n");
}

function graph({ image, size, seed, length, prefix }) {
  return {
    "1": { class_type: "UNETLoader", inputs: { unet_name: UNET, weight_dtype: "default" } },
    "2": { class_type: "CLIPLoader", inputs: { clip_name: CLIP, type: "minimax" } },
    "3": { class_type: "VAELoader", inputs: { vae_name: VAE } },
    "4": { class_type: "VAELoader", inputs: { vae_name: AUDIO_VAE } },
    "5": { class_type: "LoadImage", inputs: { image, upload: "image" } },
    "6": {
      class_type: "MiniMaxH3SigmaShift",
      inputs: { model: ["1", 0], shift_video: 12, shift_audio: 3 },
    },
    "7": {
      class_type: "MiniMaxH3ReferenceToVideo",
      inputs: {
        clip: ["2", 0], prompt: buildPrompt(), width: size, height: size, length,
        // match：按生成的像素区域缩放参考图（只缩小不放大）
        ref_image_size: "match", vae: ["3", 0], audio_vae: ["4", 0],
        ref_images: { ref_image_0: ["5", 0] },
      },
    },
    "9": {
      class_type: "KSampler",
      inputs: {
        model: ["6", 0], seed, steps: 16, cfg: 5,
        sampler_name: "euler", scheduler: "simple",
        positive: ["7", 0], negative: ["7", 0],
        latent_image: ["7", 1], denoise: 1,
      },
    },
    "10": { class_type: "VAEDecode", inputs: { samples: ["9", 0], vae: ["3", 0] } },
    "11": {
      class_type: "VHS_VideoCombine",
      inputs: {
        images: ["10", 0], frame_rate: 24, loop_count: 0, filename_prefix: prefix,
        format: "video/h264-mp4", pingpong: false, save_output: true,
      },
    },
  };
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

async function waitFor(promptId, outFile, timeoutMs = 1_800_000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const entry = (await (await fetch(`${BASE}/history/${promptId}`, { headers })).json())[promptId];
    if (entry) {
      if (entry.status?.status_str === "error") {
        throw new Error(JSON.stringify(entry.status).slice(0, 700));
      }
      for (const node of Object.values(entry.outputs ?? {})) {
        for (const f of [...(node.gifs ?? []), ...(node.videos ?? []), ...(node.images ?? [])]) {
          const n = f.filename ?? f;
          if (!/\.(mp4|webm)$/i.test(n)) continue;
          const url = `${BASE}/view?filename=${encodeURIComponent(n)}` +
            `&subfolder=${encodeURIComponent(f.subfolder ?? "")}&type=${f.type ?? "output"}`;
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

const main = async () => {
  mkdirSync(WORK, { recursive: true });

  const refs = {
    // 原始参考图：角色占画布 97.8% 高、85.4% 宽，细节最多
    orig: await upload(join(PLUGIN, ".refs", "C04.jpg"), "abref_orig_C04.jpg"),
    // 加边参考图：角色占 77.9%（我为了让动作有空间而加的，会损失细节）
    pad: await upload(join(PLUGIN, ".refs", "padded", "C04.jpg"), "abref_pad_C04.jpg"),
  };
  console.log("[ab] 参考图已上传:", JSON.stringify(refs));

  const plans = (process.argv[2] ? JSON.parse(process.argv[2]) : null) ?? [
    { tag: "orig512", ref: "orig", size: 512 },
    { tag: "orig768", ref: "orig", size: 768 },
    { tag: "pad512", ref: "pad", size: 512 },
    { tag: "pad768", ref: "pad", size: 768 },
  ];

  const results = [];
  for (const plan of plans) {
    const out = join(WORK, `${plan.tag}.mp4`);
    rmSync(out, { force: true });
    console.log(`\n[ab] ── ${plan.tag}  ref=${plan.ref} size=${plan.size} ──`);
    try {
      const g = graph({
        image: refs[plan.ref], size: plan.size, seed: 4242, length: 56,
        prefix: `abref/${plan.tag}`,
      });
      const res = await fetch(`${BASE}/prompt`, {
        method: "POST", headers, body: JSON.stringify({ prompt: g }),
      });
      const j = await res.json();
      if (!j.prompt_id) {
        console.error("  提交失败:", JSON.stringify(j).slice(0, 400));
        continue;
      }
      const secs = await waitFor(j.prompt_id, out);
      console.log(`  完成 ${secs}s`);
      results.push({ ...plan, out, secs });
    } catch (e) {
      console.error("  失败:", e.message.slice(0, 300));
    }
  }

  writeFileSync(join(WORK, "plan.json"), JSON.stringify(results, null, 2), "utf8");
  console.log("\n产物:");
  for (const r of results) console.log(`  ${r.tag}: ${r.out}  (${r.secs}s)`);
};

await main();
