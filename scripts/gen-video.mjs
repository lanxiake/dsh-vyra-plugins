// 立绘 → 动作视频：调用 ComfyUI 的 HunyuanVideo 1.5（I2V）。
//
// 为什么用这个：角色是 2D 立绘 + 伪 3D 场景，缺的是"她在动"。
// 与其用运行时切帧（会忽大忽小、风格打架），不如离线生成**一段真正的动作视频**，
// 循环播放当成动态贴图。视频里的光、影、布料都是模型自己算的，天然连贯。
//
// 用法：
//   node scripts/gen-video.mjs <输入立绘.png> <输出.mp4> \
//     --prompt "..." [--length 33] [--width 640] [--height 960] [--steps 20] [--seed N]
//
// 注意：HunyuanVideo 1.5 是 720p I2V 模型，显存占用高。
// 先从小尺寸短时长跑通，再逐步加长。
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { basename, dirname } from "node:path";

const BASE = "http://127.0.0.1:8188";
const AUTH = process.env.COMFYUI_AUTH;
const headers = {
  authorization: "Basic " + Buffer.from(AUTH ?? "").toString("base64"),
  "content-type": "application/json",
};

const UNET = "hunyuanvideo1.5_720p_i2v_cfg_distilled_fp8_scaled.safetensors";
const CLIP = "qwen_2.5_vl_7b_fp8_scaled.safetensors";
const VAE = "hunyuanvideo15_vae_fp16.safetensors";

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
 * 工作流。
 *
 * I2V 的关键：`start_image` 接首帧，模型据此保持人物一致，
 * 然后按 prompt 生成后续帧。所以 prompt 只描述**动作**，不描述长相——
 * 长相由立绘决定，重复描述反而会让它跑偏。
 */
function buildGraph({ image, prompt, negative, width, height, length, steps, seed, prefix, fps }) {
  return {
    "1": { class_type: "UNETLoader", inputs: { unet_name: UNET, weight_dtype: "default" } },
    "2": { class_type: "CLIPLoader", inputs: { clip_name: CLIP, type: "qwen_image" } },
    "3": { class_type: "VAELoader", inputs: { vae_name: VAE } },
    "4": { class_type: "LoadImage", inputs: { image, upload: "image" } },

    "5": { class_type: "CLIPTextEncode", inputs: { clip: ["2", 0], text: prompt } },
    "6": { class_type: "CLIPTextEncode", inputs: { clip: ["2", 0], text: negative } },

    // 首帧 + 文本 → 条件
    "7": {
      class_type: "HunyuanVideo15ImageToVideo",
      inputs: {
        positive: ["5", 0],
        negative: ["6", 0],
        vae: ["3", 0],
        width, height, length, batch_size: 1,
        start_image: ["4", 0],
      },
    },

    // 用空 latent 当噪声源（长度要和工作流一致）
    "8": {
      class_type: "EmptyHunyuanVideo15Latent",
      inputs: { width, height, length, batch_size: 1 },
    },

    // cfg_distilled 模型：cfg 给 1，步数可以很低
    "9": {
      class_type: "KSampler",
      inputs: {
        model: ["1", 0],
        seed, steps, cfg: 1,
        sampler_name: "euler", scheduler: "simple",
        positive: ["7", 0],
        negative: ["7", 1],
        latent_image: ["8", 0],
        denoise: 1,
      },
    },

    "10": { class_type: "VAEDecode", inputs: { samples: ["9", 0], vae: ["3", 0] } },

    // 直接出 mp4，方便在场景里当贴图循环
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

async function waitAndDownload(promptId, outFile, timeoutMs = 1_800_000) {
  const started = Date.now();
  let lastLog = 0;
  while (Date.now() - started < timeoutMs) {
    const res = await fetch(`${BASE}/history/${promptId}`, { headers });
    const json = await res.json();
    const entry = json[promptId];
    if (entry) {
      if (entry.status?.status_str === "error") {
        throw new Error("生成失败: " + JSON.stringify(entry.status).slice(0, 2000));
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
          return { file: outFile, bytes: buf.length };
        }
      }
    }
    const now = Date.now();
    if (now - lastLog > 5000) {
      lastLog = now;
      try {
        const q = await (await fetch(`${BASE}/queue`, { headers })).json();
        console.error(
          `[gen-video] 等待中… running=${(q.queue_running ?? []).length} ` +
          `pending=${(q.queue_pending ?? []).length} elapsed=${Math.round((now - started) / 1000)}s`,
        );
      } catch { /* 查询失败不影响主流程 */ }
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error("等待超时");
}

export async function generateVideo(imageFile, outFile, opts = {}) {
  const {
    prompt = "the girl gently breathes, blinks, sways slightly, hair moves softly, subtle idle animation",
    negative = "blurry, distorted, extra limbs, changing clothes, morphing face, flicker, watermark",
    width = 640, height = 960,
    length = 33, steps = 20, seed = 8888,
    prefix = "whale/anim", fps = 16,
  } = opts;

  const image = await upload(imageFile);
  const graph = buildGraph({ image, prompt, negative, width, height, length, steps, seed, prefix, fps });

  const res = await fetch(`${BASE}/prompt`, {
    method: "POST", headers, body: JSON.stringify({ prompt: graph }),
  });
  const j = await res.json();
  if (j.node_errors && Object.keys(j.node_errors).length) {
    throw new Error("节点错误: " + JSON.stringify(j.node_errors).slice(0, 2500));
  }
  if (!j.prompt_id) throw new Error("提交失败: " + JSON.stringify(j).slice(0, 800));
  return waitAndDownload(j.prompt_id, outFile);
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("/scripts/gen-video.mjs")) {
  const argv = process.argv.slice(2);
  const [input, out] = argv;
  if (!input || !out) {
    console.error("用法: node scripts/gen-video.mjs <立绘.png> <输出.mp4> [--prompt ...] [--length 33] [--width 640] [--height 960] [--steps 20] [--seed 8888]");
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
  const r = await generateVideo(input, out, {
    prompt: str("--prompt", undefined),
    negative: str("--negative", undefined),
    width: num("--width", 640),
    height: num("--height", 960),
    length: num("--length", 33),
    steps: num("--steps", 20),
    seed: num("--seed", 8888),
    fps: num("--fps", 16),
  });
  console.log(JSON.stringify(r));
}