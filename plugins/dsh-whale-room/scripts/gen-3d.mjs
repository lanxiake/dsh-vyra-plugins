// 图 → 3D：调用 ComfyUI 的 Hunyuan3D 2.1，输出 GLB。
//
// 为什么用 Hunyuan3D 2.1：它是本机唯一能跑的"单张图出带贴图网格"的开源模型，
// 只需要一个 safetensors（内置 shape VAE + DINO 图像编码器），不像 2.0 那样
// 要分别装几份权重。米哈游/腾讯的 Tripo、Meshy、Rodin 节点在这里都是云端 API，
// 不适用（我们要离线、可复现）。
//
// 工作流照抄 ComfyUI 官方模板 3d_hunyuan3d-v2.1，只把输入图和几个参数改成变量。
//
// 用法：
//   node scripts/gen-3d.mjs <输入图> <输出.glb> [--seed N] [--steps N] [--octree 256] [--cutoff 0.6]
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { basename, dirname } from "node:path";

const BASE = "http://127.0.0.1:8188";
const AUTH = process.env.COMFYUI_AUTH;
const headers = {
  authorization: "Basic " + Buffer.from(AUTH ?? "").toString("base64"),
  "content-type": "application/json",
};

const CKPT = "hunyuan_3d_v2.1.safetensors";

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
 * 构建 API 格式的工作流。
 * 节点编号沿用官方模板，换图/换参数只动这里。
 */
function buildGraph({ imageName, seed, steps, octree, cutoff, resolution, prefix }) {
  return {
    // 单文件 checkpoint 里同时含 UNET / VAE / CLIP_VISION
    "1": { class_type: "ImageOnlyCheckpointLoader", inputs: { ckpt_name: CKPT } },
    "2": { class_type: "LoadImage", inputs: { image: imageName, upload: "image" } },

    // 采样器需要 AuraFlow 的 shift（官方模板给 1）
    "3": { class_type: "ModelSamplingAuraFlow", inputs: { model: ["1", 0], shift: 1 } },

    // 图像 → clip vision → 条件
    "13": { class_type: "CLIPVisionEncode", inputs: { clip_vision: ["1", 1], image: ["2", 0], crop: "center" } },
    "6": { class_type: "Hunyuan3Dv2Conditioning", inputs: { clip_vision_output: ["13", 0] } },

    // 空 latent：resolution 是八叉树分辨率，决定面数密度
    "4": { class_type: "EmptyLatentHunyuan3Dv2", inputs: { resolution, batch_size: 1 } },

    "7": {
      class_type: "KSampler",
      inputs: {
        model: ["3", 0],
        positive: ["6", 0],
        negative: ["6", 1],
        latent_image: ["4", 0],
        seed,
        steps,
        cfg: 5,
        sampler_name: "euler",
        scheduler: "normal",
        denoise: 1,
      },
    },

    // latent → 体素 → 网格
    "8": { class_type: "VAEDecodeHunyuan3D", inputs: { samples: ["7", 0], vae: ["1", 2], num_chunks: 8000, octree_resolution: octree } },
    "9": { class_type: "VoxelToMesh", inputs: { voxel: ["8", 0], algorithm: "surface net", threshold: cutoff } },

    "10": { class_type: "SaveGLB", inputs: { mesh: ["9", 0], filename_prefix: prefix } },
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
        throw new Error("生成失败: " + JSON.stringify(entry.status).slice(0, 1200));
      }
      for (const node of Object.values(entry.outputs ?? {})) {
        for (const f of [...(node.glb ?? []), ...(node.result ?? []), ...(node.images ?? [])]) {
          const name = f.filename ?? f;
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
    // 进度：每秒最多打一次，免得刷屏
    const now = Date.now();
    if (now - lastLog > 5000) {
      lastLog = now;
      try {
        const q = await fetch(`${BASE}/queue`, { headers });
        const qj = await q.json();
        const running = (qj.queue_running ?? []).length;
        const pending = (qj.queue_pending ?? []).length;
        console.error(`[gen-3d] 等待中… running=${running} pending=${pending} elapsed=${Math.round((now - started) / 1000)}s`);
      } catch { /* 查询失败不影响主流程 */ }
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error("等待超时");
}

export async function generate3D(imageFile, outFile, opts = {}) {
  const {
    seed = 1234567,
    steps = 30,
    octree = 256,
    cutoff = 0.6,
    resolution = 4096,
    prefix = "whale/model",
  } = opts;

  const imageName = await upload(imageFile);
  const graph = buildGraph({ imageName, seed, steps, octree, cutoff, resolution, prefix });

  const res = await fetch(`${BASE}/prompt`, {
    method: "POST", headers, body: JSON.stringify({ prompt: graph }),
  });
  const j = await res.json();
  if (j.node_errors && Object.keys(j.node_errors).length) {
    throw new Error("节点错误: " + JSON.stringify(j.node_errors).slice(0, 1600));
  }
  return waitAndDownload(j.prompt_id, outFile);
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("/scripts/gen-3d.mjs")) {
  const argv = process.argv.slice(2);
  const [input, out] = argv;
  if (!input || !out) {
    console.error("用法: node scripts/gen-3d.mjs <输入图> <输出.glb> [--seed N] [--steps N] [--octree N] [--cutoff F]");
    process.exit(1);
  }
  const num = (flag, dflt) => {
    const i = argv.indexOf(flag);
    return i === -1 ? dflt : Number(argv[i + 1]);
  };
  const r = await generate3D(input, out, {
    seed: num("--seed", 1234567),
    steps: num("--steps", 30),
    octree: num("--octree", 256),
    cutoff: num("--cutoff", 0.6),
  });
  console.log(JSON.stringify(r));
}