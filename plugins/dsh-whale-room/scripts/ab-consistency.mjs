/**
 * 一致性方案 A/B —— 同一动作，比较不同"锁定方式"下体型/尺度的稳定性。
 *
 * ## 要验的假设
 *
 * 实测发现：同一个动作、同一张参考图，**只换 seed**，体型就在 0.846~0.991 之间跳
 * （相差 17%），尺度在 89%~97% 之间跳。这不是参考图的问题（参考图只解释 10.6%
 * 的方差），是 H3 在 Ref2VA 模式下**把参考图当"风格/身份提示"而不是"构图模板"**。
 *
 * 所以怀疑：用 `MiniMaxH3AddGuide` 把参考图**锚定成具体某一帧**（keyframe），
 * 会强制模型守住那一帧的构图，体型应当明显更稳。
 *
 * ## 三个方案
 *
 *   A  ref     仅 ref_images（当前做法，基线）
 *   B  guide0  额外把参考图 + 首帧锚定（frame_idx=0）
 *   C  guide01 首帧 + 末帧都锚定（frame_idx=0 和 -1）
 *
 * ## 判据
 *
 * 每条方案跑同一动作 4 次（不同 seed），看**体型/尺度的组内标准差**。
 * 标准差越小越稳定。这是唯一能排除"这次运气好"的办法。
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
const WORK = join(PLUGIN, ".bench", "ab-consistency");

const UNET = "minimax_h3_ref2va_pruned_w4a8_mixed.safetensors";
const CLIP = "qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors";
const VAE = "minimax_h3_video_vae_fp16.safetensors";
const AUDIO_VAE = "minimax_h3_audio_vae_fp32.safetensors";

const ACTION =
  "raises her right hand and waves cheerfully three times with a bright smile, " +
  "head tilting slightly, the whale tail swinging happily, then her hand comes back down";

function characterBlock() {
  return (
    "chibi anime whale girl, three-heads-tall proportions with a large rounded head, " +
    "deep sea-blue to pale cyan gradient hair with layered bangs and a curved ahoge, " +
    "whale-fin ears, an arched white lace headband with two bright blue bows, " +
    "a navy maid dress with puffed sleeves, a wide white apron with a small blue whale motif, " +
    "a multi-layer white lace skirt hem, gold cross-star ornaments, white lace ankle socks, " +
    "round-toed navy Mary Jane shoes with gold bows, and a thick deep-blue whale tail"
  );
}

function buildPrompt() {
  const K = "pure chroma-key green";
  const H = "#00FF00";
  return [
    "subject_definitions:",
    `<Subject 1> is the chibi anime whale girl in the reference image. She has ${characterBlock()}.`,
    "",
    "summary:",
    `[reference generation] The target video shows <Subject 1> ${ACTION}. ` +
      "The camera is locked off and the background does not change.",
    "",
    "retention_analysis:",
    "<Subject 1> (appears in [Shot 1]): fully_preserved - identity and every costume detail retained " +
      "exactly as in the reference image. The body proportions must stay exactly the same as the " +
      "reference image: the same head size relative to the body, the same shoulder width, the same " +
      "arm and leg thickness. Do not make her wider, thinner, taller or shorter than the reference.",
    "",
    "detailed_description:",
    "The target video is a clean 2D anime illustration with soft cel shading, crisp line art and vivid " +
      "saturated colors, matching the reference art exactly.",
    `The background is a completely flat, uniform ${K} (${H}) filling the whole frame behind her, ` +
      "top to bottom and edge to edge, with no gradient, no vignette, no shadow and no props. " +
      "There is no floor and no ground in the frame at all.",
    `[Shot 1] <Subject 1>, the chibi anime whale girl, ${ACTION}. ` +
      "The camera is completely static at eye level in a medium full shot. " +
      "She occupies the middle of the frame with a wide margin all around her, staying exactly the " +
      "same size and at exactly the same position for the entire shot. " +
      `The background stays flat ${K} (${H}) throughout.`,
    "",
    "overall_soundscape:",
    "N/A",
    "",
    "non_diegetic_music:",
    "N/A",
  ].join("\n");
}

function graph({ image, variant, seed, length, prefix }) {
  const nodes = {
    "1": { class_type: "UNETLoader", inputs: { unet_name: UNET, weight_dtype: "default" } },
    "2": { class_type: "CLIPLoader", inputs: { clip_name: CLIP, type: "minimax" } },
    "3": { class_type: "VAELoader", inputs: { vae_name: VAE } },
    "4": { class_type: "VAELoader", inputs: { vae_name: AUDIO_VAE } },
    "5": { class_type: "LoadImage", inputs: { image, upload: "image" } },
    "7": {
      class_type: "MiniMaxH3ReferenceToVideo",
      inputs: {
        clip: ["2", 0], prompt: buildPrompt(), width: 512, height: 512, length,
        ref_image_size: "match", vae: ["3", 0], audio_vae: ["4", 0],
        ref_images: { ref_image_0: ["5", 0] },
      },
    },
    "6": {
      class_type: "MiniMaxH3SigmaShift",
      inputs: { model: ["1", 0], shift_video: 12, shift_audio: 3 },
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

  // 构图锁定：把参考图锚定到具体帧
  let condSrc = ["7", 0];
  if (variant === "guide0" || variant === "guide01") {
    nodes["20"] = {
      class_type: "MiniMaxH3AddGuide",
      inputs: {
        positive: ["7", 0], latent: ["7", 1], frame_idx: 0,
        vae: ["3", 0], image: ["5", 0],
      },
    };
    condSrc = ["20", 0];
    if (variant === "guide01") {
      nodes["21"] = {
        class_type: "MiniMaxH3AddGuide",
        inputs: {
          positive: ["20", 0], latent: ["7", 1], frame_idx: -1,
          vae: ["3", 0], image: ["5", 0],
        },
      };
      condSrc = ["21", 0];
    }
  }

  nodes["9"] = {
    class_type: "KSampler",
    inputs: {
      model: ["6", 0], seed, steps: 16, cfg: 5,
      sampler_name: "euler", scheduler: "simple",
      positive: condSrc, negative: ["7", 0],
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

async function waitFor(promptId, outFile, timeoutMs = 1_500_000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const entry = (await (await fetch(`${BASE}/history/${promptId}`, { headers })).json())[promptId];
    if (entry) {
      if (entry.status?.status_str === "error") {
        throw new Error(JSON.stringify(entry.status).slice(0, 900));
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

/* 量体型/尺度 */
function measure(mp4) {
  const raw = execFileSync("ffmpeg", [
    "-v", "error", "-i", mp4, "-frames:v", "1",
    "-pix_fmt", "rgb24", "-f", "rawvideo", "-",
  ], { maxBuffer: 1 << 24 });
  const n = 512 * 512;
  let minX = 512, maxX = -1, minY = 512, maxY = -1;
  for (let i = 0; i < n; i++) {
    const r = raw[i * 3], g = raw[i * 3 + 1], b = raw[i * 3 + 2];
    if (g - Math.max(r, b) >= 30) continue;   // 绿幕，跳过
    const y = (i / 512) | 0, x = i % 512;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  if (maxX < 0) return null;
  const bw = maxX - minX + 1, bh = maxY - minY + 1;
  return { ratio: bw / bh, fill: bh / 512 };
}

const main = async () => {
  mkdirSync(WORK, { recursive: true });
  const ref = join(PLUGIN, ".refs", "green", "C04.jpg");
  const uploaded = await upload(ref, "ab_cons_C04.jpg");
  console.log("[ab] 参考图已上传:", uploaded);

  const plans = (process.argv[2] ? JSON.parse(process.argv[2]) : null) ?? [
    { variant: "ref", seeds: [101, 102, 103, 104] },
    { variant: "guide0", seeds: [101, 102, 103, 104] },
    { variant: "guide01", seeds: [101, 102, 103, 104] },
  ];
  const length = 72;

  const results = {};
  for (const plan of plans) {
    results[plan.variant] = [];
    for (const seed of plan.seeds) {
      const tag = `${plan.variant}_${seed}`;
      const out = join(WORK, `${tag}.mp4`);
      rmSync(out, { force: true });
      console.log(`\n[ab] ── ${tag} ──`);
      try {
        const g = graph({
          image: uploaded, variant: plan.variant, seed, length,
          prefix: `abcons/${tag}`,
        });
        const res = await fetch(`${BASE}/prompt`, {
          method: "POST", headers, body: JSON.stringify({ prompt: g }),
        });
        const j = await res.json();
        if (!j.prompt_id) {
          console.error("  提交失败:", JSON.stringify(j).slice(0, 500));
          continue;
        }
        const secs = await waitFor(j.prompt_id, out);
        const m = measure(out);
        console.log(`  ${secs}s  体型${m ? m.ratio.toFixed(3) : "?"} ` +
          `尺度${m ? (m.fill * 100).toFixed(1) : "?"}%`);
        if (m) results[plan.variant].push({ seed, ...m, secs });
      } catch (e) {
        console.error("  失败:", e.message.slice(0, 300));
      }
    }
  }

  console.log("\n\n═══ 汇总 ═══");
  console.log("方案          样本  体型中位  体型标准差   尺度中位   尺度标准差");
  const summary = {};
  for (const [variant, items] of Object.entries(results)) {
    if (!items.length) continue;
    const rs = items.map((i) => i.ratio);
    const fs = items.map((i) => i.fill);
    const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
    const sd = (a) => {
      const m = mean(a);
      return Math.sqrt(mean(a.map((v) => (v - m) ** 2)));
    };
    summary[variant] = {
      n: items.length,
      ratioMean: mean(rs), ratioSd: sd(rs),
      fillMean: mean(fs), fillSd: sd(fs),
    };
    console.log(
      `${variant.padEnd(14)}${String(items.length).padStart(3)}  ` +
      `${mean(rs).toFixed(4).padStart(9)}  ${sd(rs).toFixed(4).padStart(10)}  ` +
      `${(mean(fs) * 100).toFixed(1).padStart(8)}%  ${(sd(fs) * 100).toFixed(1).padStart(9)}%`,
    );
  }

  writeFileSync(join(WORK, "ab-consistency.json"),
    JSON.stringify({ results, summary }, null, 2), "utf8");
  console.log("\n结果 → " + join(WORK, "ab-consistency.json"));
};

await main();
