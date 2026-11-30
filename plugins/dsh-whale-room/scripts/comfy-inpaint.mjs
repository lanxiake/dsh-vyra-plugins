// 用 Qwen-Image 对已有图做 inpaint：抹掉指定区域，按 prompt 补画。
//
// 用途：参考图里画了"大肥鱼"本人，但房间需要空场——角色由 3D 层按真实位置
// 渲染，图里再来一个就重复了。
//
// 掩码靠 CSS 式的矩形描述（归一化坐标），由 ComfyUI 的 SolidMask +
// ImageCompositeMasked 组合出来，不需要本地画布。
//
// 用法：
//   node scripts/comfy-inpaint.mjs <输入图> <输出png> --rect x0,y0,x1,y1 --prompt "..." [--seed N]
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { basename, dirname } from "node:path";

const BASE = "http://127.0.0.1:8188";
const AUTH = process.env.COMFYUI_AUTH;
const headers = {
  authorization: "Basic " + Buffer.from(AUTH ?? "").toString("base64"),
  "content-type": "application/json",
};

const MODELS = {
  unet: "qwen_image_2.1_turbo_int8_convrot.safetensors",
  clip: "qwen3vl_8b_w4a8.safetensors",
  vae: "qwen_image_2.1_vae_bf16.safetensors",
  sigmas: "1.0, 0.978453, 0.95418, 0.926626, 0.89508, 0.845148, 0.704534, 0.414568, 0",
};

async function upload(file) {
  const buf = readFileSync(file);
  const form = new FormData();
  form.append("image", new Blob([buf]), basename(file));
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
 * 构建 inpaint 图。
 *
 * 掩码的生成方式：先用 SolidMask 造一张**全黑**的（=什么都不改），
 * 再用 ImageCompositeMasked 把一块白色实心矩形按归一化坐标贴上去。
 * 白色 = 要重画的区域。
 */
function buildGraph({ imageName, prompt, rect, width, height, seed }) {
  return {
    "10": { class_type: "LoadImage", inputs: { image: imageName } },
    "11": { class_type: "UNETLoader", inputs: { unet_name: MODELS.unet, weight_dtype: "default" } },
    "12": { class_type: "CLIPLoader", inputs: { clip_name: MODELS.clip, type: "qwen_image" } },
    "13": { class_type: "VAELoader", inputs: { vae_name: MODELS.vae } },
    "14": { class_type: "QwenImage21Cache", inputs: { model: ["11", 0], device: "auto", dtype: "default" } },

    // 白色矩形（要重画的块）
    "20": {
      class_type: "SolidMask",
      inputs: {
        value: 1,
        width: Math.round(width * (rect.x1 - rect.x0)),
        height: Math.round(height * (rect.y1 - rect.y0)),
      },
    },
    // 全黑底
    "21": { class_type: "SolidMask", inputs: { value: 0, width, height } },
    // 把白块贴到黑底上的正确位置
    "22": {
      class_type: "MaskComposite",
      inputs: {
        destination: ["21", 0],
        source: ["20", 0],
        x: Math.round(width * rect.x0),
        y: Math.round(height * rect.y0),
        operation: "add",
      },
    },

    "30": { class_type: "TextEncodeQwenImage21", inputs: { clip: ["12", 0], prompt, negative_prompt: "", resolution: Math.min(width, height) } },
    "31": { class_type: "TextEncodeQwenImage21", inputs: { clip: ["12", 0], prompt: "", negative_prompt: "", resolution: Math.min(width, height) } },

    "40": { class_type: "VAEEncodeForInpaint", inputs: { pixels: ["10", 0], vae: ["13", 0], mask: ["22", 0], grow_mask_by: 32 } },
    "41": {
      class_type: "InpaintModelConditioning",
      inputs: {
        positive: ["30", 0], negative: ["31", 0], vae: ["13", 0],
        pixels: ["10", 0], mask: ["22", 0], noise_mask: true,
      },
    },
    "42": { class_type: "KSamplerSelect", inputs: { sampler_name: "euler" } },
    "43": { class_type: "RandomNoise", inputs: { noise_seed: seed } },
    "44": { class_type: "ManualSigmas", inputs: { sigmas: MODELS.sigmas } },
    "45": {
      class_type: "SamplerCustomAdvanced",
      inputs: {
        noise: ["43", 0],
        guider: ["46", 0],
        sampler: ["42", 0],
        sigmas: ["44", 0],
        latent_image: ["47", 0],
      },
    },
    "46": { class_type: "BasicGuider", inputs: { model: ["14", 0], conditioning: ["41", 0] } },
    "47": { class_type: "VAEEncodeForInpaint", inputs: { pixels: ["10", 0], vae: ["13", 0], mask: ["22", 0], grow_mask_by: 32 } },
    "48": { class_type: "VAEDecode", inputs: { samples: ["45", 0], vae: ["13", 0] } },
    "49": { class_type: "SaveImage", inputs: { images: ["48", 0], filename_prefix: "whale/inpaint" } },
  };
}

async function waitAndDownload(promptId, outFile, timeoutMs = 600_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const res = await fetch(`${BASE}/history/${promptId}`, { headers });
    const json = await res.json();
    const entry = json[promptId];
    if (entry) {
      if (entry.status?.status_str === "error") {
        throw new Error("生成失败: " + JSON.stringify(entry.status).slice(0, 900));
      }
      for (const node of Object.values(entry.outputs ?? {})) {
        for (const img of node.images ?? []) {
          const url = `${BASE}/view?filename=${encodeURIComponent(img.filename)}&subfolder=${encodeURIComponent(img.subfolder ?? "")}&type=${img.type ?? "output"}`;
          const r = await fetch(url, { headers });
          const buf = Buffer.from(await r.arrayBuffer());
          mkdirSync(dirname(outFile), { recursive: true });
          writeFileSync(outFile, buf);
          return { file: outFile, bytes: buf.length };
        }
      }
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  throw new Error("等待超时");
}

export async function inpaint(imageFile, prompt, rect, outFile, { width, height, seed = 7 } = {}) {
  const imageName = await upload(imageFile);
  const graph = buildGraph({ imageName, prompt, rect, width, height, seed });
  const res = await fetch(`${BASE}/prompt`, {
    method: "POST", headers, body: JSON.stringify({ prompt: graph }),
  });
  const j = await res.json();
  if (j.node_errors && Object.keys(j.node_errors).length) {
    throw new Error("节点错误: " + JSON.stringify(j.node_errors).slice(0, 1400));
  }
  return waitAndDownload(j.prompt_id, outFile);
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("/scripts/comfy-inpaint.mjs")) {
  const argv = process.argv.slice(2);
  const ri = argv.indexOf("--rect");
  const pi = argv.indexOf("--prompt");
  const si = argv.indexOf("--seed");
  const [input, out] = argv;
  if (!input || !out || ri === -1 || pi === -1) {
    console.error("用法: node scripts/comfy-inpaint.mjs <输入图> <输出png> --rect x0,y0,x1,y1 --prompt \"...\" [--seed N]");
    process.exit(1);
  }
  const [x0, y0, x1, y1] = argv[ri + 1].split(",").map(Number);
  const prompt = argv[pi + 1];

  // 从图里读尺寸
  const buf = readFileSync(input);
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  const r = await inpaint(input, prompt, { x0, y0, x1, y1 }, out, {
    width, height, seed: si === -1 ? 7 : Number(argv[si + 1]),
  });
  console.log(JSON.stringify(r));
}